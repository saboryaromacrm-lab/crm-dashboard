/**
 * LAS VENTAS COBRADAS SIN INTERNET (29/12/2026, pedido de Lucas)
 * ============================================================================
 * Cobrar guarda la venta en el disco de esta PC ANTES de darla por hecha, y la
 * sube cuando hay conexión. Cada una lleva su propia `clave`: el servidor
 * reconoce la repetida y devuelve la misma, así que reenviar es siempre seguro
 * (se cortó a la mitad, se perdió la respuesta, dos pestañas a la vez).
 *
 * De acá sale una venta solo si el servidor la confirmó, o si administración la
 * quita a mano.
 */
import { useSyncExternalStore } from 'react';
import { leerSesion, seguirAbierta } from '@core/auth/sesion.js';
import { almacen } from '@core/offline/almacen.js';
import { conexion } from '@core/offline/conexion.js';
import { httpClient } from '@core/services/httpClient.js';
import { sinSaber, ventaCobradaLocal } from './ventaLocal.js';

export const ULTIMO_TICKET = 'crm_ultimo_ticket';
const REINTENTO_MS = 60_000;

let ventas = [];
const oyentes = new Set();
const suscribir = (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); };
/** Las otras pestañas del ERP miran la misma cola. */
const canal = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('erp-cola-ventas');

const leerCola = async () => (await almacen.todos('cola')).sort((a, b) => a.creada - b.creada);
async function refrescar() {
  ventas = await leerCola();
  oyentes.forEach((fn) => fn());
}
/** Escribe la cola y lo avisa. */
async function escribir(cambios) {
  await almacen.escribir(cambios);
  await refrescar();
  canal?.postMessage('cambio');
}

/** Sube una y devuelve la venta del servidor. Si la rechaza, el motivo queda anotado y se tira. `offline`: el papel ya salió con código. */
async function subirUna(v, offline) {
  let venta;
  try {
    venta = await httpClient.post('/ventas/sin-internet', {
      clave: v.clave,
      ventaId: v.ventaId,
      sucursalId: v.venta.sucursalId,
      vendedorId: v.venta.usuarioId,
      haceSegundos: (Date.now() - v.creada) / 1000,
      offline,
      total: v.total,
      ticket: v.ticket,
      cobro: v.cobro,
    }, { cortaSinRed: true });
  } catch (e) {
    if (!sinSaber(e) && e?.status !== 401) {
      const m = e?.data?.message;
      const error = (Array.isArray(m) ? m.join(' · ') : m) || `Error ${e?.status ?? ''}`;
      if (await almacen.leer('cola', v.clave)) await escribir([['cola', v.clave, { ...v, error }]]);
    }
    throw e;
  }
  /* «Reimprimir» pasa a ser la venta de verdad, con su número o su factura. */
  if (localStorage.getItem(ULTIMO_TICKET) === v.clave) localStorage.setItem(ULTIMO_TICKET, String(venta.id));
  await escribir([['cola', v.clave]]);
  return venta;
}

/** Sube todo lo pendiente, en orden y desde una sola pestaña. Lo rechazado queda con su motivo y no frena al resto. */
async function subirTodo() {
  await navigator.locks.request('erp-cola-ventas', async () => {
    for (const v of await leerCola()) {
      if (!conexion.enLinea() || !leerSesion()?.token) return;
      try { await subirUna(v, true); } catch (e) { if (sinSaber(e)) return; }
    }
  });
}

/**
 * COBRAR, con internet o sin él. Devuelve la venta del servidor o, si no se pudo
 * llegar, la que quedó guardada en la PC (con `enLaPc`).
 *
 * `directo`: el ticket está guardado en el servidor tal cual se ve, así que se
 * confirma como siempre. Si no llega la respuesta no hace falta saber qué pasó:
 * se guarda y se reenvía, y el servidor devuelve la que ya hizo o la hace ahora.
 */
export async function cobrar({ directo, venta, ticket, cobro, total, factura }) {
  seguirAbierta();
  const ventaId = typeof venta.id === 'number' ? venta.id : undefined;
  if (directo && ventaId && conexion.enLinea()) {
    try {
      return await httpClient.post(`/ventas/${ventaId}/confirmar`, cobro, { cortaSinRed: true });
    } catch (e) { if (!sinSaber(e)) throw e; }
  }
  const v = { clave: crypto.randomUUID(), ventaId, creada: Date.now(), venta, ticket, cobro, total, factura, error: '' };
  /* La venta entra a la cola y su ticket sale de «en curso» juntos: un corte de luz en el medio no la deja dos veces. */
  try {
    await escribir([['cola', v.clave, v], ['tickets', venta.id]]);
  } catch {
    throw new Error('Se cortó la conexión y esta PC no deja guardar la venta. Fijate en Ventas si quedó hecha antes de repetirla.');
  }
  localStorage.setItem(ULTIMO_TICKET, v.clave);
  if (conexion.enLinea()) {
    try {
      return await subirUna(v, false);
    } catch (e) {
      /* La rechazó con el cliente enfrente: no es una venta pendiente, es un ticket para corregir. */
      if (!sinSaber(e)) { await escribir([['cola', v.clave], ['tickets', venta.id, venta]]); throw e; }
    }
  }
  return ventaCobradaLocal(v);
}

/**
 * El cierre cuenta lo que tiene el servidor: con ventas de esa caja por subir,
 * faltarían. Primero se suben (también la que se rechazó antes: el motivo pudo
 * arreglarse). Las que siguen rechazadas no lo frenan: esperan a administración,
 * y no se puede dejar a la caja sin cerrar por eso.
 */
export async function exigirCajaSubida(cajaSesionId) {
  if ((await leerCola()).length) await subirTodo();
  const faltan = (await leerCola()).filter((v) => !v.error && v.cobro.cajaSesionId === cajaSesionId).length;
  if (faltan) {
    throw new Error(`Esta PC todavía tiene ${faltan === 1 ? 'una venta' : `${faltan} ventas`} sin internet por subir y el cierre daría mal. `
      + 'Se suben solas: probá de nuevo en unos segundos.');
  }
}

export const colaVentas = {
  /** Una vez, al entrar al ERP: sube lo que haya y sigue atento. Devuelve cómo frenarlo. */
  iniciar() {
    const subir = () => { if (ventas.length && conexion.enLinea()) subirTodo().catch(() => { /* el próximo intento */ }); };
    const alVolver = conexion.suscribir(subir);
    const reloj = setInterval(subir, REINTENTO_MS);
    if (canal) canal.onmessage = () => refrescar().catch(() => {});
    navigator.storage?.persist?.().catch(() => { /* el navegador decide */ });
    refrescar().then(subir).catch(() => { /* ventana privada: no hay dónde guardar */ });
    return () => { alVolver(); clearInterval(reloj); };
  },
  subirTodo,
  quitar: (clave) => escribir([['cola', clave]]),
  /** La venta con la forma del papel, para reimprimirla. */
  paraImprimir: (clave) => {
    const v = ventas.find((x) => x.clave === clave);
    return v ? ventaCobradaLocal(v) : null;
  },
  todas: () => ventas,
};

export const useColaVentas = () => useSyncExternalStore(suscribir, colaVentas.todas);
