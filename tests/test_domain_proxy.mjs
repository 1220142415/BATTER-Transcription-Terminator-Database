import assert from 'node:assert/strict';
import test from 'node:test';
import proxy from '../worker/src/domain-proxy.js';

test('domain proxy preserves requests, same-origin links and binary ranges', async t => {
  let upstreamResponse;
  let upstreamRequest;
  t.mock.method(globalThis, 'fetch', async (request, options) => {
    upstreamRequest = request;
    assert.equal(options.redirect, 'manual');
    return upstreamResponse;
  });
  const source = 'https://bted.1052596411.workers.dev';
  const publicOrigin = 'https://bted.xulab.science';
  upstreamResponse = new Response(JSON.stringify({ uri: `${source}/api/assets/example`, external: 'https://huggingface.co/example' }), {
    headers: { 'content-type': 'application/json', etag: 'origin-etag', 'content-length': '150' },
  });
  let result = await proxy.fetch(new Request(`${publicOrigin}/api/config?q=a%2Fb`, { method: 'POST', body: 'query' }));
  assert.equal(upstreamRequest.url, `${source}/api/config?q=a%2Fb`);
  assert.equal(upstreamRequest.method, 'POST');
  assert.equal(await upstreamRequest.text(), 'query');
  assert.deepEqual(await result.json(), { uri: `${publicOrigin}/api/assets/example`, external: 'https://huggingface.co/example' });
  assert.equal(result.headers.get('etag'), null);
  assert.equal(result.headers.get('content-length'), null);

  upstreamResponse = new Response(null, { status: 302, headers: { location: `${source}/experimental` } });
  result = await proxy.fetch(new Request(`${publicOrigin}/redirect-check`));
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), `${publicOrigin}/experimental`);

  const bytes = Uint8Array.of(31, 139, 8, 0);
  upstreamResponse = new Response(bytes, { status: 206, headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-3/100', etag: 'binary-etag' } });
  result = await proxy.fetch(new Request(`${publicOrigin}/api/assets/example`, { headers: { Range: 'bytes=0-3' } }));
  assert.equal(upstreamRequest.headers.get('range'), 'bytes=0-3');
  assert.equal(result.status, 206);
  assert.equal(result.headers.get('content-range'), 'bytes 0-3/100');
  assert.equal(result.headers.get('etag'), 'binary-etag');
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);

  upstreamResponse = new Response(null, { headers: { 'content-type': 'text/html' } });
  result = await proxy.fetch(new Request(publicOrigin, { method: 'HEAD' }));
  assert.equal(result.body, null);
});

test('proxy forwards AI readers to the application policy', async t => {
  let upstreamCalls = 0;
  t.mock.method(globalThis, 'fetch', async request => {
    upstreamCalls++;
    return new Response(`ok:${new URL(request.url).pathname}`, { headers: { 'content-type': 'text/plain' } });
  });
  const publicOrigin = 'https://bted.xulab.science';

  for (const path of ['/experimental', '/robots.txt', '/api/collections']) {
    const response = await proxy.fetch(new Request(`${publicOrigin}${path}`, { headers: { 'user-agent': 'ChatGPT-User/1.0' } }));
    assert.equal(await response.text(), `ok:${path}`);
  }
  assert.equal(upstreamCalls, 3);
});
