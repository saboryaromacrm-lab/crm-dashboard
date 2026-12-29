/*
 * ERP SABOR Y AROMA · SERVICE WORKER
 * ============================================================================
 * Dos cosas: que el ERP se pueda INSTALAR como una app (30/9/2026) y que ABRA
 * SIN INTERNET (29/12/2026), para que un corte —o reiniciar la PC en el medio—
 * no deje a la caja sin vender.
 *
 *   · La pantalla se pide SIEMPRE primero a la red: un deploy llega a todas las
 *     cajas igual que en el navegador y nadie queda trabado en una versión
 *     vieja. La guardada se usa solo si la red no contesta.
 *   · Cada vez que se abre con internet se guarda esa versión COMPLETA (la
 *     página y todos sus archivos) y se borra la anterior.
 *   · La API (otro dominio) ni se toca: qué se lee y qué se guarda sin conexión
 *     lo decide el ERP (`src/core/offline`), no este archivo.
 *
 * Cambiar este archivo = subir VERSION: el navegador lo detecta, instala el
 * nuevo y borra lo del anterior.
 */
const VERSION = 'erp-v2';
const OFFLINE = '/offline.html';
const PAGINA = '/index.html';
/** Con la red colgada (hay wifi pero no internet) el navegador espera minutos. */
const ESPERA_MS = 6000;

const archivosDe = (texto) => [...new Set(texto.match(/assets\/[\w.-]+\.(?:js|css|woff2|svg|png|webp)\b/g))].map((a) => `/${a}`);

/** Guarda la versión que se está usando. La página va al final: guardada = están todos sus archivos. */
async function guardarVersion(respuesta) {
  const html = await respuesta.clone().text();
  const deLaPagina = archivosDe(html);
  if (!deLaPagina.length) return;
  const cache = await caches.open(VERSION);
  if (await cache.match(PAGINA).then((r) => r?.text()) === html) return;
  /* Los que el ERP baja recién cuando hacen falta están nombrados adentro de sus archivos. */
  const textos = await Promise.all(deLaPagina.map((a) => fetch(a).then((r) => r.text())));
  const archivos = [...new Set([...deLaPagina, ...textos.flatMap(archivosDe)])];
  await cache.addAll(archivos);
  await cache.put(PAGINA, respuesta);
  const viejos = (await cache.keys()).filter(({ url }) => {
    const { pathname } = new URL(url);
    return pathname.startsWith('/assets/') && !archivos.includes(pathname);
  });
  await Promise.all(viejos.map((r) => cache.delete(r)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll([OFFLINE, '/icons/erp-192.png']))
      .then(() => fetch(PAGINA, { cache: 'no-store' }))
      .then(guardarVersion),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function abrirPantalla(event) {
  /* Las pantallas de Sueldos van en un marco adentro del ERP: son otras páginas y necesitan internet. */
  const esElErp = event.request.destination === 'document';
  try {
    const respuesta = await fetch(event.request, { signal: AbortSignal.timeout(ESPERA_MS) });
    if (respuesta.status >= 500) throw new Error('el sitio no responde');
    if (esElErp && respuesta.ok) event.waitUntil(guardarVersion(respuesta.clone()).catch(() => { /* la próxima vez */ }));
    return respuesta;
  } catch {
    return (esElErp && await caches.match(PAGINA)) || (await caches.match(OFFLINE)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') event.respondWith(abrirPantalla(event));
  /* El nombre de cada archivo cambia con su contenido: el guardado es siempre el correcto. */
  else if (request.url.startsWith(`${self.location.origin}/assets/`)) {
    event.respondWith(caches.match(request).then((r) => r || fetch(request)));
  }
});
