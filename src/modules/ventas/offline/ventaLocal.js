/**
 * LA VENTA HECHA SIN INTERNET: las cuentas, sin red ni pantalla.
 * El circuito está en `cola.js`; del lado del servidor, `registrarSinInternet`.
 */
import { r2 } from '../domain/pos.js';

/** Un ticket abierto sin internet lleva el nombre que le puso la PC; los del servidor, un número. */
export const esLocal = (id) => typeof id === 'string';

/** Lo que va en el papel y con lo que se busca la venta después (Ventas › Listado). */
export const codigoDe = (clave) => String(clave).slice(0, 6).toUpperCase();

/** El servidor no contestó, o contestó el proxy por él: no se sabe si el pedido llegó. */
export const sinSaber = (e) => !!e?.sinRespuesta || [502, 503, 504].includes(e?.status);

/**
 * El ticket de la pantalla con la forma de una venta de la API: es lo que se
 * guarda en la PC, lo que muestra «Ventas en curso» y lo que se imprime.
 */
export function ventaDeTicket({ id, ticket, totales, cliente, sucursal, usuarioId, fecha = new Date() }) {
  return {
    id,
    clienteId: cliente?.id,
    clienteNombre: cliente?.nombre ?? '',
    sucursalId: sucursal?.id,
    sucursalDireccion: sucursal?.direccion ?? '',
    usuarioId,
    fecha: fecha.toISOString(),
    estado: 'borrador',
    condicionPago: 'contado',
    total: totales.total,
    items: ticket.renglones.map((r) => ({
      productoId: r.productoId,
      presentacionId: r.presentacionId ?? null,
      nombre: r.detalle && r.detalle !== '—' ? `${r.nombre} · ${r.detalle}` : r.nombre,
      unidad: r.unidad,
      cantidad: r.cantidad,
      iva: r.iva,
      listaId: r.listaId ?? null,
      lista: r.lista,
      listaOrigen: r.listaOrigen,
      precioLista: r.precioLista,
      precioUnitario: r.precioUnitario,
      descuento: r.descuento,
      descuentoBase: r.descuentoBase,
      descuentoId: r.descuentoId ?? null,
      descuentoNombre: r.descuentoNombre,
      ofertaId: r.ofertaId ?? null,
      oferta: r.oferta,
      ofertaDescuento: r.ofertaDescuento,
    })),
    extras: ticket.extras.map(({ concepto, importe, iva }) => ({ concepto, importe, iva })),
  };
}

/** La venta cobrada que quedó en la PC, lista para el papel (`factura`: ARCA la emite al subirla). El recargo por cuotas va como lo guarda el servidor. */
export function ventaCobradaLocal({ clave, venta, cobro, total, factura }) {
  const recargo = r2(total - venta.total);
  const plan = cobro.pagos.find((x) => x.cuotas);
  return {
    ...venta,
    enLaPc: { codigo: codigoDe(clave), factura },
    condicionPago: cobro.condicionPago,
    pagos: cobro.pagos,
    total,
    extras: plan && recargo > 0.009
      ? [...venta.extras, { concepto: `Recargo ${plan.cuotas} cuota${plan.cuotas === 1 ? '' : 's'}`, importe: r2(recargo / 1.21), iva: 21 }]
      : venta.extras,
  };
}

/**
 * Las ventas en curso de la pantalla: las del servidor con los cambios que
 * quedaron en esta PC, más las que nacieron acá, menos las ya cobradas.
 */
export function mezclarAbiertas({ delServidor, enLaPc, cobradas, sucursalId }) {
  const local = new Map(enLaPc.map((v) => [v.id, v]));
  const cobrada = new Set(cobradas.map((c) => c.venta.id));
  return [
    ...enLaPc.filter((v) => esLocal(v.id) && v.sucursalId === sucursalId),
    ...delServidor.map((v) => local.get(v.id) ?? v),
  ].filter((v) => !cobrada.has(v.id));
}
