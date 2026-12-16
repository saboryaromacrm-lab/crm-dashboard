/**
 * DEPÓSITOS DEL COLABORADOR (0262) — contador vivo.
 * ============================================================================
 * Un solo poller para el número del menú y el aviso de arriba. La API decide
 * qué cuenta para quién (`aviso`): al dueño, lo que tiene que controlar o
 * resolver; al colaborador, lo que tiene que depositar. Mismo patrón que
 * `gastosPendientes`: arranca con el primer oyente, avisa solo si cambia y
 * un 403 corta el reloj (ese rol no va a tener el permiso solo).
 */
import { httpClient } from './httpClient.js';

const INTERVALO_MS = 60000;
const VACIO = { aviso: 0, pendientes: 0, sinCuenta: 0, noPude: 0, paraControlar: 0, sinRegistrar: 0, esDueno: false };

let _datos = VACIO;
const _listeners = new Set();
let _timer = null;

async function tick() {
  try {
    const d = { ...VACIO, ...(await httpClient.get('/depositos/contador')) };
    if (JSON.stringify(d) !== JSON.stringify(_datos)) {
      _datos = d;
      _listeners.forEach((l) => l());
    }
  } catch (e) {
    if (e?.status === 403) detener();
  }
}

function detener() {
  if (!_timer) return;
  clearInterval(_timer);
  _timer = null;
}

export const depositos = {
  datos: () => _datos,
  count: () => _datos.aviso,
  subscribe(listener) {
    if (!_timer) {
      tick();
      _timer = setInterval(tick, INTERVALO_MS);
    }
    _listeners.add(listener);
    return () => {
      _listeners.delete(listener);
      if (!_listeners.size) detener();
    };
  },
  /** Refresco inmediato después de pedir, depositar, controlar o anular. */
  refrescar: tick,
};
