/**
 * LAS VENTAS EN CURSO, CON INTERNET O SIN ÉL (29/12/2026)
 * ============================================================================
 * El ticket abierto vive en el servidor, como siempre. Si no se puede llegar, el
 * cambio queda en esta PC y se manda solo la próxima vez que se guarde ese
 * ticket. Uno que se abre sin internet vive acá hasta que se cobra.
 */
import { almacen } from '@core/offline/almacen.js';
import { conexion } from '@core/offline/conexion.js';
import { ventasApi } from '../services/ventas.api.js';
import { colaVentas } from './cola.js';
import { esLocal, mezclarAbiertas, sinSaber } from './ventaLocal.js';

const enLaPc = () => almacen.todos('tickets').catch(() => []);
const olvidar = (id) => almacen.borrar('tickets', id).catch(() => { /* ventana privada: no había nada */ });
/** Los que se abrieron sin internet otro día y no se usaron: si no, cada corte deja uno para siempre. */
const olvidarVacios = async () => {
  const antes = new Date(Date.now() - 12 * 3600e3).toISOString();
  const vacios = (await enLaPc()).filter((v) => esLocal(v.id) && v.fecha < antes && !v.items.length && !v.extras?.length);
  await Promise.all(vacios.map((v) => olvidar(v.id)));
};

export const tickets = {
  /** Abre uno vacío. `local` es cómo queda si no hay conexión. */
  async abrir(datos, local) {
    await olvidarVacios();
    try {
      return await ventasApi.abrirVenta(datos);
    } catch (e) {
      if (!sinSaber(e)) throw e;
      const venta = { ...local, id: `L-${crypto.randomUUID()}` };
      await almacen.guardar('tickets', venta.id, venta);
      return venta;
    }
  },

  /** Guarda y devuelve `{ venta, enServidor }`: si no llegó, `venta` es la de esta PC. */
  async guardar(id, datos, local) {
    if (!esLocal(id)) {
      try {
        const venta = await ventasApi.guardarVenta(id, datos);
        await olvidar(id);
        return { venta, enServidor: true };
      } catch (e) {
        if (!sinSaber(e)) throw e;
      }
    }
    /* Uno que nació acá se borra al cobrarlo: un guardado que llega tarde no lo vuelve a abrir. */
    if (esLocal(id)) await almacen.actualizar('tickets', id, local);
    else await almacen.guardar('tickets', id, local);
    return { venta: local, enServidor: false };
  },

  /** Para retomarlo: manda lo que quedó en esta PC. */
  async leer(id, abiertas) {
    const local = await almacen.leer('tickets', id).catch(() => undefined);
    if (local) return local;
    try {
      return await ventasApi.venta(id);
    } catch (e) {
      const vista = sinSaber(e) && abiertas.find((v) => v.id === id);
      if (!vista) throw e;
      return vista;
    }
  },

  /** Las de la sucursal, con lo que haya en esta PC. */
  async abiertas(sucursalId) {
    const delServidor = await ventasApi.ventasAbiertas(sucursalId);
    let locales = await enLaPc();
    if (conexion.enLinea()) {
      /* El cambio que quedó de un ticket que ya se cobró o descartó desde otra PC. */
      const viejas = locales.filter((v) => !esLocal(v.id) && v.sucursalId === sucursalId && !delServidor.some((x) => x.id === v.id));
      await Promise.all(viejas.map((v) => olvidar(v.id)));
      locales = locales.filter((v) => !viejas.includes(v));
    }
    return mezclarAbiertas({ delServidor, enLaPc: locales, cobradas: colaVentas.todas(), sucursalId });
  },

  async descartar(id) {
    if (!esLocal(id)) await ventasApi.descartarVenta(id);
    await olvidar(id);
  },
  olvidar,
};
