/**
 * ¿HAY CONEXIÓN CON EL SISTEMA? (29/12/2026)
 * ============================================================================
 * `navigator.onLine` no alcanza: dice que hay wifi, no que haya internet. Acá se
 * le pregunta al servidor (`/health`, que no toca la base).
 *
 * No se pregunta todo el tiempo: se revisa cuando un pedido falla o tarda (ver
 * httpClient) o cuando el navegador avisa que perdió la red. Dos preguntas sin
 * respuesta = sin conexión, y desde ahí se insiste cada pocos segundos hasta que
 * vuelve. Un parpadeo no cambia nada.
 */
import { useSyncExternalStore } from 'react';
import { appConfig } from '@core/config/app.config.js';

const ESPERA_MS = 4000;
const ENTRE_INTENTOS_MS = 1000;
const CADA_MS = 5000;

let enLinea = true;
let revision = null;
const oyentes = new Set();
const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function responde() {
  try {
    const r = await fetch(`${appConfig.api.baseUrl}/health`, { cache: 'no-store', signal: AbortSignal.timeout(ESPERA_MS) });
    return r.ok;
  } catch { return false; }
}

function cambiar(valor) {
  if (enLinea === valor) return;
  enLinea = valor;
  oyentes.forEach((fn) => fn());
}

async function averiguar() {
  if (await responde()) return;
  await dormir(ENTRE_INTENTOS_MS);
  if (await responde()) return;
  cambiar(false);
  do { await dormir(CADA_MS); } while (!(await responde()));
  cambiar(true);
}

export const conexion = {
  enLinea: () => enLinea,
  /** Algo falló o tarda: averiguar si es la conexión. Llamarlo de más no hace nada. */
  revisar() { revision ??= averiguar().finally(() => { revision = null; }); },
  suscribir(fn) { oyentes.add(fn); return () => oyentes.delete(fn); },
};

if (typeof window !== 'undefined') window.addEventListener('offline', conexion.revisar);

export const useEnLinea = () => useSyncExternalStore(conexion.suscribir, conexion.enLinea);
