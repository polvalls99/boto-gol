/* Service worker — fa que el comandament funcioni sense connexió.
   Precacha tota l'app i els himnes; després serveix des de la memòria.
   Si canvies fitxers (o afegeixes himnes), puja el número de CACHE. */
const CACHE = "boto-gol-v20";

const ASSETS = [
  "./",
  "index.html",
  "logo.png",
  "style.css",
  "app.js",
  "sounds.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
  "sounds/dup-dup.mp3",
  "sounds/kernkraft-400.mp3",
  "sounds/piu-piu.mp3",
  "sounds/prova.wav",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS);
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== CACHE) await caches.delete(key);
    }
    self.clients.claim();
  })());
});

// Safari demana l'àudio a trossos (capçalera Range) i vol una resposta 206.
async function rangeResponse(request, res) {
  const range = request.headers.get("range");
  if (!range || !res || res.status !== 200) return res;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return res;
  const buf = await res.arrayBuffer();
  const size = buf.byteLength;
  let start = m[1] === "" ? NaN : Number(m[1]);
  let end = m[2] === "" ? size - 1 : Number(m[2]);
  if (isNaN(start)) { start = Math.max(0, size - end); end = size - 1; }
  end = Math.min(end, size - 1);
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": res.headers.get("content-type") || "audio/mpeg",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return rangeResponse(request, cached);
    try {
      const res = await fetch(request);
      if (res.ok && res.status === 200 && new URL(request.url).origin === location.origin) {
        (await caches.open(CACHE)).put(request, res.clone());
      }
      return res;
    } catch (_) {
      return new Response("offline", { status: 503 });
    }
  })());
});
