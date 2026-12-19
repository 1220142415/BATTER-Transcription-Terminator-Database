const UPSTREAM = "https://bted.1052596411.workers.dev";
const PUBLIC = "https://bted.xulab.science";
const rewrite = value => value.replaceAll(UPSTREAM, PUBLIC);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    url.host = new URL(UPSTREAM).host;
    url.protocol = "https:";
    let response;
    try {
      response = await fetch(new Request(url, request), { redirect: "manual" });
    } catch {
      return new Response("BTED temporarily unavailable", { status: 502 });
    }

    const headers = new Headers(response.headers);
    for (const name of ["location", "content-location", "link"]) {
      const value = headers.get(name);
      if (value) headers.set(name, rewrite(value));
    }

    // Runtime JSON contains absolute file URLs; keep browser requests same-origin.
    const rewriteBody = /^(application\/json|text\/html)\b/i.test(headers.get("content-type") || "")
      && request.method !== "HEAD" && ![204, 205, 206, 304].includes(response.status);
    let body = response.body;
    if (rewriteBody) {
      body = rewrite(await response.text());
      for (const name of ["content-length", "content-encoding", "etag", "content-md5", "digest"]) {
        headers.delete(name);
      }
    }
    return new Response(body, { status: response.status, headers });
  },
};
