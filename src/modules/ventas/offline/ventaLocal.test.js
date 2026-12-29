/** Vender sin internet: la venta que queda en la PC tiene que decir lo mismo que la que se cobró. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketDesdeBorrador, itemsParaApi, totalesTicket } from '../domain/pos.js';
import { codigoDe, esLocal, mezclarAbiertas, sinSaber, ventaCobradaLocal, ventaDeTicket } from './ventaLocal.js';

const catalogo = [{ key: 'p7', productoId: 7, presentacionId: null, nombre: 'Yerba', detalle: 'x 500 g', unidad: 'u', stock: 9 }];
const renglon = {
  uid: 1, key: 'p7', productoId: 7, presentacionId: null, nombre: 'Yerba', detalle: 'x 500 g', unidad: 'u', cantidad: 3, iva: 21,
  listaId: 3, lista: 'Minorista', listaOrigen: 'base', precioLista: 100, precioUnitario: 100, descuento: 25, descuentoBase: 5,
  descuentoId: 8, descuentoNombre: 'Tardanza', ofertaId: null, oferta: '', ofertaDescuento: 0,
};
const ticket = { renglones: [renglon], extras: [{ uid: 2, concepto: 'Envío', importe: 1000, iva: 21 }] };
const totales = totalesTicket(ticket.renglones, ticket.extras);
const venta = ventaDeTicket({
  id: 'L-1', ticket, totales, cliente: { id: 1, nombre: 'Consumidor Final' }, sucursal: { id: 4, direccion: 'Fontana 100' }, usuarioId: 9,
});

test('el ticket guardado en la PC vuelve a abrirse igual, y manda lo mismo al servidor', () => {
  const vuelto = ticketDesdeBorrador(venta, catalogo);
  assert.deepEqual(totalesTicket(vuelto.renglones, vuelto.extras), totales);
  assert.deepEqual(itemsParaApi(vuelto.renglones), itemsParaApi(ticket.renglones));
});

test('la venta cobrada lleva lo que necesita el papel: código, pagos y si va factura', () => {
  const clave = 'ab12cd34-0000-4000-8000-000000000000';
  const cobro = { tipo: 'factura', condicionPago: 'contado', pagos: [{ medio: 'transferencia', importe: totales.total }] };
  const v = ventaCobradaLocal({ clave, venta, cobro, total: totales.total, factura: true });
  assert.deepEqual(v.enLaPc, { codigo: 'AB12CD', factura: true });
  assert.equal(v.total, totales.total);
  assert.deepEqual(v.pagos, cobro.pagos);
  assert.equal(v.extras.length, 1, 'sin cuotas no hay recargo');
  assert.equal(codigoDe(clave), 'AB12CD');
});

test('en cuotas, el recargo es un renglón más: el papel tiene que sumar el total', () => {
  const cobro = { tipo: 'factura', condicionPago: 'contado', pagos: [{ medio: 'tarjeta_credito', importe: totales.total * 1.2, cuotas: 3 }] };
  const v = ventaCobradaLocal({ clave: 'x', venta, cobro, total: Math.round(totales.total * 120) / 100 });
  assert.ok(Math.abs(totalesTicket(ticket.renglones, v.extras).total - v.total) <= 0.02);
});

test('ventas en curso: lo de esta PC pisa lo del servidor y lo cobrado no aparece', () => {
  const lista = mezclarAbiertas({
    delServidor: [{ id: 10, total: 1 }, { id: 11, total: 1 }, { id: 12, total: 1 }],
    enLaPc: [{ id: 11, sucursalId: 4, total: 5 }, { id: 'L-a', sucursalId: 4 }, { id: 'L-b', sucursalId: 2 }, { id: 99, sucursalId: 4 }],
    cobradas: [{ venta: { id: 12 } }],
    sucursalId: 4,
  });
  assert.deepEqual(lista, [{ id: 'L-a', sucursalId: 4 }, { id: 10, total: 1 }, { id: 11, sucursalId: 4, total: 5 }]);
});

test('no saber si llegó no es lo mismo que un rechazo', () => {
  assert.equal(sinSaber({ sinRespuesta: true }), true);
  for (const status of [502, 503, 504]) assert.equal(sinSaber({ status }), true);
  for (const status of [400, 401, 403, 500]) assert.equal(sinSaber({ status }), false);
  assert.equal(esLocal('L-1'), true);
  assert.equal(esLocal(1), false);
});
