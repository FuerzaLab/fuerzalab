/*
 * Service worker de FuerzaLab — modo sin conexión.
 *
 * 1. La app: guarda una copia de todos sus archivos (lista que arma Vite en
 *    /precache-manifest.json en cada publicación), así abre aunque no haya
 *    señal. La página siempre se pide primero a la red: después de publicar,
 *    todos reciben la versión nueva apenas tienen conexión.
 * 2. Los datos: cada consulta de lectura a Supabase se pide a la red y se
 *    guarda una copia; si no hay señal (o tarda demasiado), se responde con
 *    la última copia. La copia es de cada usuario (no se mezclan cuentas en
 *    un mismo celular) y se borra al cerrar sesión.
 * 3. Lo que el alumno carga sin conexión NO pasa por aquí: lo guarda la app
 *    (src/lib/offlineQueue.ts) y lo envía al volver la señal.
 */
const SHELL = "fl-shell-v1";
const DATA = "fl-data-v1";
const VERSION_KEY = "/__precache-version";
const NET_TIMEOUT_MS = 8000;

// Funciones de Supabase de solo lectura que se pueden responder desde la copia.
const READ_RPCS = ["my_org_billing", "my_client_access", "my_client_id", "client_private_photo_count", "is_studio_owner"];

const OFFLINE_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FuerzaLab</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F1F3F0;font-family:system-ui,sans-serif;color:#14202B;text-align:center;padding:24px}
img{width:72px;height:72px;border-radius:16px}h1{font-size:22px;margin:16px 0 6px}p{color:#5E6A73;margin:0 0 18px}button{background:#1E3FA8;color:#fff;border:0;border-radius:9px;padding:12px 20px;font-size:16px;font-weight:700}</style></head>
<body><div><img src="/icon-192.png" alt=""><h1>Sin conexión</h1><p>Para usar FuerzaLab sin señal, ábrela al menos una vez con internet.</p><button onclick="location.reload()">Reintentar</button></div></body></html>`;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(precache().catch(() => null));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = [SHELL, DATA];
      for (const k of await caches.keys()) if (!keep.includes(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;
  if (type === "precache") event.waitUntil(precache().catch(() => null));
  if (type === "clear-data") event.waitUntil(caches.delete(DATA));
});

/** Guarda todos los archivos de la versión publicada y borra los de versiones viejas. */
async function precache() {
  const res = await fetch("/precache-manifest.json", { cache: "no-store" });
  if (!res.ok) return;
  const manifest = await res.json();
  const cache = await caches.open(SHELL);
  const current = await cache.match(VERSION_KEY);
  if (current && (await current.text()) === String(manifest.version)) return;

  const files = ["/", ...manifest.files];
  for (let i = 0; i < files.length; i += 6) {
    await Promise.all(
      files.slice(i, i + 6).map(async (f) => {
        if (f !== "/" && (await cache.match(f))) return; // los archivos con hash no cambian
        try {
          const r = await fetch(f, { cache: "no-store" });
          if (r.ok) await cache.put(f === "/" ? "/index.html" : f, r);
        } catch (e) {
          /* se reintenta en la próxima visita */
        }
      }),
    );
  }
  // Limpieza: lo que ya no es parte de la app publicada.
  const wanted = new Set(manifest.files);
  for (const req of await cache.keys()) {
    const p = new URL(req.url).pathname;
    if (p.startsWith("/assets/") && !wanted.has(p)) await cache.delete(req);
  }
  await cache.put(VERSION_KEY, new Response(String(manifest.version)));
}

// ------------------------------------------------------------------ helpers

function userOf(req) {
  try {
    const auth = req.headers.get("Authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.sub || "anon";
  } catch (e) {
    return "anon";
  }
}

/** Clave de la copia: misma consulta + mismo usuario + mismo formato pedido. */
function dataKey(req, body) {
  // Las fechas "desde hace 12 h" cambian en cada consulta: se ignoran para encontrar la copia.
  const url = req.url.replace(/\d{4}-\d{2}-\d{2}T\d{2}(%3A|:)\d{2}(%3A|:)[\d.]+(Z|%2B\d{2}(%3A|:)\d{2}|\+\d{2}:\d{2})?/g, "T");
  const parts = [
    "u=" + userOf(req),
    "a=" + (req.headers.get("Accept") || ""),
    "p=" + (req.headers.get("Prefer") || ""),
    "r=" + (req.headers.get("Range") || ""),
  ];
  if (body) parts.push("b=" + body);
  return "https://fl-offline.local/" + encodeURIComponent(url) + "?" + parts.map(encodeURIComponent).join("&");
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Red primero; si no hay señal o tarda, la última copia. */
async function networkFirst(req, key, fetchReq) {
  const cache = await caches.open(DATA);
  const fromNet = fetch(fetchReq || req).then(async (res) => {
    if (res.ok) await cache.put(key, res.clone());
    return res;
  });
  try {
    return await withTimeout(fromNet, NET_TIMEOUT_MS);
  } catch (e) {
    const hit = await cache.match(key);
    if (hit) {
      fromNet.catch(() => null); // si la red responde tarde, igual actualiza la copia
      return hit;
    }
    try {
      return await fromNet;
    } catch (e2) {
      return Response.error();
    }
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  const net = fetch(req)
    .then(async (res) => {
      if (res.ok || res.type === "opaque") await cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);
  return hit || (await net) || Response.error();
}

async function navigation(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await withTimeout(fetch(req), NET_TIMEOUT_MS);
    if (res.ok) await cache.put("/index.html", res.clone());
    return res;
  } catch (e) {
    const hit = (await cache.match("/index.html")) || (await cache.match("/"));
    return hit || new Response(OFFLINE_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

// -------------------------------------------------------------------- fetch

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  if (req.mode === "navigate" && sameOrigin) {
    event.respondWith(navigation(req));
    return;
  }

  // Supabase: lecturas.
  if (url.pathname.startsWith("/rest/v1/")) {
    if (req.method === "GET") {
      event.respondWith(networkFirst(req, dataKey(req)));
      return;
    }
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_0-9]+)/);
    if (req.method === "POST" && rpc && READ_RPCS.includes(rpc[1])) {
      event.respondWith(
        (async () => {
          const body = await req.clone().text();
          return networkFirst(req, dataKey(req, body), req.clone());
        })(),
      );
    }
    return; // las escrituras van directo a la red
  }

  if (req.method !== "GET") return;

  if (sameOrigin) {
    if (url.pathname === "/sw.js" || url.pathname === "/precache-manifest.json" || url.pathname.startsWith("/video/")) return;
    if (url.pathname.startsWith("/assets/")) {
      event.respondWith(cacheFirst(req));
      return;
    }
    event.respondWith(staleWhileRevalidate(req));
    return;
  }

  // Tipografías.
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(staleWhileRevalidate(req));
  }
});
