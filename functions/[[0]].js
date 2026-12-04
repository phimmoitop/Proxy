const ALLOWED_ROOT_DOMAIN = "ssplay.top";
const HOST_RE = /^scontent-x([a-z0-9]{2})-fbcdn\.ssplay\.net$/i;
const ID_RE = /^[a-z0-9]+$/i;

export async function onRequest(context) {
  const { request, waitUntil } = context;

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }

  const url = new URL(request.url);

  /* =========================
1. VALIDATE HOSTNAME
     ========================= */

  const hostMatch = HOST_RE.exec(url.hostname);
  if (!hostMatch) {
    return new Response("Invalid host", { status: 403 });
  }

  const shardId = hostMatch[1];

  /* =========================
2. REFERER PROTECTION
     ========================= */

  const referer = request.headers.get("Referer");

  if (!referer) {
    return Response.redirect("https://api-zophim.blogspot.com/", 302);
  }

  let refererHost;
  try {
    refererHost = new URL(referer).hostname;
  } catch {
    return new Response("Invalid referer", { status: 403 });
  }

  if (
    refererHost !== ALLOWED_ROOT_DOMAIN &&
    !refererHost.endsWith("." + ALLOWED_ROOT_DOMAIN)
  ) {
    return new Response("Hotlink denied", { status: 403 });
  }

  /* =========================
3. PATH & ORIGIN MAPPING
     ========================= */

  const pathname = url.pathname.replace(/^\/+/, "");
  if (!pathname) {
    return new Response("Not found", { status: 404 });
  }

  const lower = pathname.toLowerCase();
  let originUrl;

  if (lower === "index.html") {
    originUrl = `https://scontent-x${shardId}-fbcdn.pages.dev/index.html`;
  } else if (lower.endsWith(".m3u8")) {
    const previewId = pathname.slice(0, -5);
    if (!ID_RE.test(previewId)) {
      return new Response("Invalid preview id", { status: 403 });
    }
    originUrl = `https://${previewId}.scontent-x${shardId}-fbcdn.pages.dev/${pathname}`;
  } else if (lower.endsWith(".png")) {
    const dashIndex = pathname.indexOf("-");
    if (dashIndex === -1) {
      return new Response("Invalid image name", { status: 403 });
    }
    const previewId = pathname.slice(0, dashIndex);
    if (!ID_RE.test(previewId)) {
      return new Response("Invalid preview id", { status: 403 });
    }
    originUrl = `https://${previewId}.scontent-x${shardId}-fbcdn.pages.dev/${pathname}`;
  } else {
    return new Response("File not allowed", { status: 403 });
  }

  /* =========================
4. WORKER CACHE LOOKUP
     ========================= */

  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cache = caches.default;

  const cachedResponse = await cache.match(cacheKey);
  if (cachedResponse) {
    return request.method === "HEAD"
      ? new Response(null, {
          status: cachedResponse.status,
          statusText: cachedResponse.statusText,
          headers: cachedResponse.headers,
        })
      : cachedResponse;
  }

  /* =========================
5. FETCH ORIGIN & STORE CACHE
     ========================= */

  const originResponse = await fetch(originUrl, {
    method: "GET",
    cf: {
      cacheEverything: true,
      cacheTtl: 31536000,
    },
  });

  if (!originResponse.ok) {
    return new Response("File not found", {
      status: originResponse.status,
    });
  }

  const headers = new Headers();
  headers.set("Content-Type", originResponse.headers.get("Content-Type") || "application/octet-stream");
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("X-Content-Type-Options", "nosniff");

  const etag = originResponse.headers.get("ETag");
  if (etag) {
    headers.set("ETag", etag);
  }

  const responseForCache = new Response(originResponse.body, {
    status: 200,
    headers,
  });

  // Clone để vừa ghi cache nền vừa trả về client
  const responseForClient = responseForCache.clone();
  waitUntil(cache.put(cacheKey, responseForCache));

  if (request.method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers,
    });
  }

  return responseForClient;
}
