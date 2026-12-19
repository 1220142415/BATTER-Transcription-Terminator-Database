import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../worker/src/worker.js';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36';
const untouched = () => { throw new Error('blocked or retired request must not touch D1 or ASSETS'); };

function createMockEnv(extra = {}) {
  const dbQueries = [];
  const assetFetches = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          const run = async () => {
            dbQueries.push({ sql, args });
            if (sql.includes('FROM release_versions')) {
              return { release_version: 'v0.4.0', is_current: 1, asset_origin_status: 'ok' };
            }
            if (sql.includes('FROM bted_collections')) {
              return {
                collection: args[0],
                label: String(args[0] || '').toUpperCase(),
                version: '202612050000000000000001',
                taxonomy_label: 'Taxonomy',
                taxonomy_system: 'gtdb',
                taxonomy_version: 'R207.0',
                description: 'Collection',
                source_genome_count: 1,
                partial: 0,
                summary_json: JSON.stringify({
                  total: 1,
                  feature_totals: { endpoints: 0, predictions: 1, training: 0 },
                  counts: { phylum: { Proteobacteria: 1 } },
                  storage_version: '202612050000000000000001',
                }),
              };
            }
            if (sql.includes('FROM hf_directory_genomes')) {
              return { genome_id: args[1] };
            }
            return null;
          };
          return {
            first: run,
            all: async () => {
              dbQueries.push({ sql, args });
              return { results: [] };
            },
          };
        },
      };
    },
  };
  const assets = {
    async fetch(req) {
      const path = new URL(req.url).pathname;
      assetFetches.push(path);
      const isText = path === '/robots.txt';
      return new Response(isText ? 'User-agent: *\nAllow: /\n' : '<html><body>BTED</body></html>', {
        status: 200,
        headers: { 'content-type': isText ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8' },
      });
    },
  };
  return {
    dbQueries,
    assetFetches,
    env: {
      BTED_DB: db,
      ASSETS: assets,
      BTED_API_BROWSER_GUARD: 'on',
      BTED_COLLECTION_REVISION: 'anti-ai-access-20261213',
      ...extra,
    },
  };
}

test('open mode allows search, assistants and CLI to load the public catalog', async () => {
  const { env } = createMockEnv({ BTED_API_BROWSER_GUARD: 'off' });
  for (const ua of ['OAI-SearchBot/1.0', 'ChatGPT-User/1.0', 'GPTBot/1.0', 'curl/8.0']) {
    const response = await worker.fetch(new Request('https://bted.xulab.science/api/collections', {
      headers: { 'user-agent': ua },
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-robots-tag'), null);
    assert.ok(await response.json());
  }
});

test('AI readers can access pages but not protected APIs', async () => {
  const { env, dbQueries } = createMockEnv();
  for (const bot of ['GPTBot/1.0', 'ChatGPT-User/1.0', 'ClaudeBot/1.0']) {
    for (const path of ['/', '/experimental', '/experimental/GCF_000009045.1', '/api/collections']) {
      const before = dbQueries.length;
      const res = await worker.fetch(new Request(`https://bted.xulab.science${path}`, {
        headers: { 'user-agent': bot, 'sec-fetch-site': 'same-origin' },
      }), env);
      if (path.startsWith('/api/')) assert.equal(dbQueries.length, before);
      assert.equal(res.status, path.startsWith('/api/') ? 403 : 200, `${bot} ${path}`);
    }
  }
  const beforeRobots = dbQueries.length;
  const robotsRes = await worker.fetch(new Request('https://bted.xulab.science/robots.txt', {
    headers: { 'user-agent': 'GPTBot/1.0' },
  }), env);
  assert.equal(robotsRes.status, 200);
  assert.equal(robotsRes.headers.get('x-robots-tag'), null);
  assert.equal(dbQueries.length, beforeRobots);
});

test('retired AI docs and legacy scan APIs return 410 without touching D1 or ASSETS', async () => {
  const strictEnv = {
    BTED_DB: { prepare: untouched },
    ASSETS: { fetch: untouched },
    BTED_API_BROWSER_GUARD: 'on',
  };
  for (const docPath of ['/llms.txt', '/api-guide.md']) {
    const res = await worker.fetch(new Request(`https://bted.xulab.science${docPath}`, {
      headers: { 'user-agent': BROWSER_UA },
    }), strictEnv);
    assert.equal(res.status, 410, docPath);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  }
  for (const apiPath of [
    '/api/endpoints',
    '/api/endpoints/E1',
    '/api/catalogue',
    '/api/sources',
    '/api/assemblies',
    '/api/assemblies/GCF_000009045.1',
    '/api/stats',
  ]) {
    const res = await worker.fetch(new Request(`https://bted.xulab.science${apiPath}`, {
      headers: { 'user-agent': BROWSER_UA, 'sec-fetch-site': 'same-origin' },
    }), strictEnv);
    assert.equal(res.status, 410, apiPath);
    assert.equal((await res.json()).error, 'endpoint_retired');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  }
});

test('browser API guard blocks CLI/scrapers without D1 queries and permits same-origin or browser-navigated file downloads', async () => {
  const strictEnv = {
    BTED_DB: { prepare: untouched },
    ASSETS: { fetch: untouched },
    BTED_API_BROWSER_GUARD: 'on',
  };

  for (const headers of [
    { 'user-agent': 'curl/8.0.1' },
    { 'user-agent': 'python-requests/2.32.3' },
    {},
    { 'user-agent': BROWSER_UA },
    { 'user-agent': BROWSER_UA, 'sec-fetch-site': 'cross-site' },
    { 'user-agent': 'curl/8.0.1', 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' },
  ]) {
    const res = await worker.fetch(new Request('https://bted.xulab.science/api/collections', { headers }), strictEnv);
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  }

  for (const fileUrl of [
    'https://bted.xulab.science/api/assemblies/GCF_000009045.1/metadata.tsv',
    'https://bted.xulab.science/api/assets/v0.4.0--x',
  ]) {
    const cliFile = await worker.fetch(new Request(fileUrl, { headers: { 'user-agent': 'curl/8.0.1' } }), strictEnv);
    assert.equal(cliFile.status, 403, fileUrl);
  }

  const originalCaches = globalThis.caches;
  globalThis.caches = undefined;
  try {
    const { env, dbQueries } = createMockEnv();
    const health = await worker.fetch(new Request('https://bted.xulab.science/api/health', {
      headers: { 'user-agent': 'curl/8.0.1' },
    }), env);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-robots-tag'), 'noindex, nofollow');

    const sameOrigin = await worker.fetch(new Request('https://bted.xulab.science/api/collections', {
      headers: { 'user-agent': BROWSER_UA, 'sec-fetch-site': 'same-origin' },
    }), env);
    assert.equal(sameOrigin.status, 200);
    assert.equal(sameOrigin.headers.get('x-robots-tag'), 'noindex, nofollow');

    const refererFallback = await worker.fetch(new Request('https://bted.xulab.science/api/collections', {
      headers: { 'user-agent': BROWSER_UA, referer: 'https://bted.xulab.science/gem' },
    }), env);
    assert.equal(refererFallback.status, 200);

    const beforeDownloadQueries = dbQueries.length;
    const directTsv = await worker.fetch(new Request('https://bted.xulab.science/api/assemblies/GCF_000009045.1/metadata.tsv', {
      headers: { 'user-agent': BROWSER_UA, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' },
    }), env);
    assert.notEqual(directTsv.status, 403);
    assert(dbQueries.length > beforeDownloadQueries);

    const beforeAssetQueries = dbQueries.length;
    const directAsset = await worker.fetch(new Request('https://bted.xulab.science/api/assets/v0.4.0--x', {
      headers: { 'user-agent': BROWSER_UA, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' },
    }), env);
    assert.notEqual(directAsset.status, 403);
    assert(dbQueries.length > beforeAssetQueries);
  } finally {
    globalThis.caches = originalCaches;
  }
});

test('worker attaches appropriate X-Robots-Tag headers to HTML pages and dynamic routes', async () => {
  const { env } = createMockEnv();
  const home = await worker.fetch(new Request('https://bted.xulab.science/', {
    headers: { 'user-agent': BROWSER_UA },
  }), env);
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('x-robots-tag'), null);

  const genomePage = await worker.fetch(new Request('https://bted.xulab.science/gtdb/GCA_1', {
    headers: { 'user-agent': BROWSER_UA },
  }), env);
  assert.equal(genomePage.status, 200);
  assert.equal(genomePage.headers.get('x-robots-tag'), 'noindex, nofollow');
});
