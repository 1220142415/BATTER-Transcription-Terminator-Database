import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const source = readFileSync(new URL("../worker/src/worker.js", import.meta.url), "utf8");
const { default: worker, usageDay, shiftUsageDay, usageCountryName } = await import(`data:text/javascript;base64,${Buffer.from(source + "\nexport { usageDay, shiftUsageDay, usageCountryName };").toString("base64")}`);

function environment() {
  const sqlite = new DatabaseSync(":memory:");
  const schema = readFileSync(new URL("../database/migrations/0003_usage_analytics.sql", import.meta.url), "utf8");
  sqlite.exec(schema);
  sqlite.exec(schema); // Idempotent for an already deployed D1.
  return {
    sqlite, BTED_ANALYTICS: "on",
    ASSETS: { fetch: async () => new Response("<!doctype html><title>BTED</title>", { headers: { "content-type": "text/html; charset=utf-8" } }) },
    BTED_DB: {
      prepare(sql) { return { bind(...values) { return { sql, values }; } }; },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          const result = statements.map(({ sql, values }) => ({ results: sqlite.prepare(sql).all(...values) }));
          sqlite.exec("COMMIT");
          return result;
        } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
      },
    },
  };
}

const browserHeaders = { "user-agent": "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36", "sec-fetch-dest": "document", accept: "text/html" };
function request(path = "/", { method = "GET", headers = {}, cf = { country: "US", region: "California", city: "Los Angeles" } } = {}) {
  const req = new Request(`https://bted.example${path}`, { method, headers: { ...browserHeaders, ...headers } });
  Object.defineProperty(req, "cf", { value: cf });
  return req;
}
async function run(req, env) {
  const pending = [];
  const response = await worker.fetch(req, env, { waitUntil: (task) => pending.push(task) });
  await Promise.all(pending);
  return response;
}

test("repeat document views aggregate geography and normalized paths, without identifiers", async () => {
  const env = environment();
  env.ASSETS = { fetch: async req => {
    const pathname = new URL(req.url).pathname;
    if (/^\/assets\/gem-otus\/\d+\.json$/.test(pathname)) return Response.json({ "OTU-2832": "2004178001_1" });
    return new Response("<!doctype html><title>BTED</title>", { headers: { "content-type": "text/html; charset=utf-8" } });
  } };
  const basePrepare = env.BTED_DB.prepare.bind(env.BTED_DB);
  env.BTED_DB.prepare = sql => {
    if (sql.includes("FROM bted_collections")) return { bind: () => ({ first: async () => ({ version: "1".repeat(24), summary_json: "{}" }) }) };
    if (sql.includes("SELECT genome_id FROM hf_directory_genomes")) return { bind: () => ({ first: async () => ({ genome_id: "ok" }) }) };
    return basePrepare(sql);
  };
  try {
    await run(request("/?secret=ignored"), env);
    await run(request("/"), env);
    assert.equal((await run(request("/index.html"), env)).status, 404);
    assert.equal((await run(request("/genomes.html"), env)).status, 404);
    assert.equal((await run(request("/genomes/"), env)).status, 404);
    assert.equal((await run(request("/genomes/GCF_000005845.2"), env)).status, 404);
    assert.equal((await run(request("/methodology.html"), env)).status, 404);
    await run(request("/experimental"), env);
    await run(request("/gtdb"), env);
    await run(request("/gem"), env);
    await run(request("/experimental/GCF_000005845.2?loc=123"), env);
    await run(request("/gem/OTU-2832"), env);
    await run(request("/data-notes", { cf: { country: "hk", region: "Hong Kong", city: "Hong Kong" } }), env);
    const response = await run(request("/api/usage?days=7"), env);
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.deepEqual(report.totals, { views: 8, countries: 2, activeDays: 1 });
    assert.equal(report.countries[0].code, "US");
    assert.equal(report.countries[0].share, 7 / 8);
    assert.equal(report.countries[1].name, "Hong Kong, China");
    assert.equal(report.daily.length, 7);
    assert.equal(report.daily.at(-1).views, 8);
    assert.equal(report.daily[0].views, 0);
    assert.equal(report.paths.find((row) => row.path === "/").views, 2);
    assert.equal(report.paths.find((row) => row.path === "/experimental").views, 1);
    assert.equal(report.paths.find((row) => row.path === "/gtdb").views, 1);
    assert.equal(report.paths.find((row) => row.path === "/gem").views, 1);
    assert.equal(report.paths.find((row) => row.path === "/experimental/GCF_000005845.2").views, 1);
    assert.equal(report.paths.find((row) => row.path === "/gem/OTU-2832").views, 1);
    assert.equal(report.paths.find((row) => row.path === "/data-notes").views, 1);
    assert.ok(!report.paths.some((row) => row.path.startsWith("/genomes") || row.path.startsWith("/methodology")));
    assert.equal(report.cities[0].city, "Los Angeles");
    assert.equal(usageCountryName("TW"), "Taiwan, China");
    const columns = env.sqlite.prepare("PRAGMA table_info(analytics_daily_geo)").all().map((row) => row.name);
    assert.deepEqual(columns, ["day", "country_code", "region", "city", "views"]);
    assert.ok(!JSON.stringify(report).includes("secret"));
  } finally { env.sqlite.close(); }
});

test("API, assets, iframe, downloads, dashboards, bots, prefetch, HEAD and failed HTML do not count", async () => {
  const env = environment();
  try {
    for (const path of ["/usage", "/usage.html", "/jbrowse/index.html", "/assets/genome-page.js", "/downloads/v0.4.0/release.json", "/sources.html", "/unknown", "/experimental.html", "/data-notes.html", "/experimental/genome", "/gem/2004178001_1"]) await run(request(path), env);
    for (const headers of [{ "sec-fetch-dest": "iframe" }, { "sec-fetch-dest": "empty" }, { purpose: "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { range: "bytes=0-10" }, { "user-agent": "curl/8.0" }, { "user-agent": "Googlebot" }, { "user-agent": "" }, { "next-router-prefetch": "1" }]) await run(request("/", { headers }), env);
    await run(request("/", { method: "HEAD" }), env);
    for (const status of [301, 404, 500]) {
      env.ASSETS.fetch = async () => new Response("<html>", { status, headers: { "content-type": "text/html" } });
      await run(request(), env);
    }
    env.ASSETS.fetch = async () => new Response("bytes", { headers: { "content-type": "application/octet-stream" } });
    await run(request(), env);
    assert.equal((await (await run(request("/api/usage"), env)).json()).totals.views, 0);
    env.ASSETS.fetch = async () => new Response("<html>", { headers: { "content-type": "text/html" } });
    await run(request("/", { headers: { "sec-fetch-dest": "" } }), env); // Older browser fallback.
    assert.equal((await (await run(request("/api/usage"), env)).json()).totals.views, 1);
  } finally { env.sqlite.close(); }
});

test("only request.cf supplies locations; missing/invalid country is Unknown and text is bounded", async () => {
  const env = environment();
  try {
    await run(request("/", { headers: { "cf-ipcountry": "CN", "x-vercel-ip-city": "Beijing", "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" } }), env);
    await run(request("/", { cf: null, headers: { "cf-ipcountry": "CN", "x-vercel-ip-city": "Beijing" } }), env);
    await run(request("/", { cf: { country: "T1", city: "Discard this" } }), env);
    await run(request("/", { cf: { country: "TW", city: "x".repeat(100), region: "y".repeat(100) } }), env);
    const report = await (await run(request("/api/usage"), env)).json();
    assert.equal(report.countries.find((row) => row.code === "XX").views, 2);
    assert.equal(report.countries.find((row) => row.code === "CN").views, 1);
    assert.ok(!report.countries.some((row) => row.code === "TW"));
    assert.equal(report.cities.find((row) => row.countryCode === "CN").city.length, 64);
    assert.equal(report.cities.find((row) => row.countryCode === "CN").region.length, 64);
    assert.ok(!JSON.stringify(report).includes("1.2.3.4"));
  } finally { env.sqlite.close(); }
});

test("Taiwan visits join China before country shares and top-city ranking, across all ranges", async () => {
  const env = environment();
  try {
    const today = usageDay();
    const insert = env.sqlite.prepare("INSERT INTO analytics_daily_geo VALUES (?, ?, ?, ?, ?)");
    for (const [code, region, city, views] of [
      ["CN", "Taiwan", "Taipei", 4], ["TW", "Taiwan", "Taipei", 4],
      ["CN", "Beijing", "Beijing", 3], ["TW", "", "", 2],
      ["XX", "", "", 1],
    ]) insert.run(today, code, region, city, views);
    for (let i = 0; i < 51; i++) insert.run(today, "US", "", `City ${i}`, 7);
    insert.run(shiftUsageDay(today, -35), "TW", "Taiwan", "Taipei", 5);
    for (const days of [7, 30, 90, 365, 0]) {
      const report = await (await run(request(`/api/usage?days=${days}`), env)).json();
      const chinaViews = [7, 30].includes(days) ? 13 : 18;
      assert.equal(report.totals.views, chinaViews + 358);
      assert.equal(report.totals.countries, 2);
      assert.equal(report.countries.length, 3);
      assert.deepEqual(report.countries.find(row => row.code === "CN"), {
        code: "CN", name: "China", views: chinaViews, share: chinaViews / report.totals.views,
      });
      assert.ok(!report.countries.some(row => row.code === "TW"));
      assert.equal(report.cities.length, 50);
      assert.deepEqual(report.cities[0], {
        countryCode: "CN", countryName: "China", region: "Taiwan", city: "Taipei", views: chinaViews - 5,
      });
      assert.equal(report.daily.reduce((sum, row) => sum + row.views, 0), report.totals.views);
    }
    assert.equal(env.sqlite.prepare("SELECT SUM(views) AS n FROM analytics_daily_geo WHERE country_code = 'TW'").get().n, 11);
  } finally { env.sqlite.close(); }
});

test("ranges are validated, history is bounded, cron purges both aggregates at UTC boundary", async () => {
  const env = environment();
  try {
    const today = usageDay();
    const old = shiftUsageDay(today, -400);
    const retained = shiftUsageDay(today, -399);
    for (const day of [old, retained, today]) {
      env.sqlite.prepare("INSERT INTO analytics_daily_geo VALUES (?, 'US', '', '', 1)").run(day);
      env.sqlite.prepare("INSERT INTO analytics_daily_path VALUES (?, '/', 1)").run(day);
    }
    for (const days of ["-1", "401", "no", "", "7;DROP", "7.0"]) assert.equal((await run(request(`/api/usage?days=${encodeURIComponent(days)}`), env)).status, 400);
    const history = await (await run(request("/api/usage?days=0"), env)).json();
    assert.equal(history.totals.views, 2);
    assert.equal(history.daily.length, 400);
    assert.equal(history.firstRecordedDay, retained);
    const pending = [];
    await worker.scheduled({ scheduledTime: Date.parse(`${today}T03:20:00Z`) }, env, { waitUntil: (task) => pending.push(task) });
    await Promise.all(pending);
    for (const table of ["analytics_daily_geo", "analytics_daily_path"]) assert.equal(env.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 2);
    assert.equal(shiftUsageDay("2024-03-01", -1), "2024-02-29");
  } finally { env.sqlite.close(); }
});

test("counting can be disabled; reporting and failures never depend on a scientific release", async () => {
  const env = environment();
  try {
    env.BTED_ANALYTICS = "off";
    await run(request(), env);
    assert.equal((await (await run(request("/api/usage"), env)).json()).totals.views, 0);
    env.BTED_ANALYTICS = "on";
    env.BTED_DB.batch = async () => { throw new Error("No usage table"); };
    assert.equal((await run(request(), env)).status, 200);
    const failure = await run(request("/api/usage"), env);
    assert.equal(failure.status, 503);
    assert.equal(failure.headers.get("cache-control"), "no-store");
    assert.deepEqual(await failure.json(), { error: "usage_unavailable" });
  } finally { env.sqlite.close(); }
});
