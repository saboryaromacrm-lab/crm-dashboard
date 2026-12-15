/**
 * La promo por cantidad en el motor de la caja (14/12/2026): el grupo suma
 * sabores, hasta el umbral no descuenta, y si otra oferta le gana se dice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describirOferta, faltantesPromoCantidad, resolverOfertas } from './ofertas.js';
import { simularArticulo } from './impactoOferta.js';
import { totalesTicket } from './pos.js';

const ctx = { ahora: new Date('2026-12-14T12:00:00'), sucursalId: 1, ticketAplicadaId: null };
/* Minorista $1210 final ($1000 neto), mayorista $968, promo al promedio $1089. */
const promo = {
  id: 5, nombre: '3 o más · Coca', tipo: 'cantidad', lleva: 3, porcentaje: 50, precio: 0, activa: true,
  listas: '3', mediosPago: '', alcances: [{ tipo: 'producto', refId: 1 }, { tipo: 'producto', refId: 2 }],
  preciosCantidad: { 1: { minorista: 1210, mayorista: 968, promo: 1089 }, 2: { minorista: 1210, mayorista: 968, promo: 1089 } },
};
const renglon = (key, productoId, cantidad, extra = {}) => ({
  key, productoId, presentacionId: null, cantidad, precioUnitario: 1000, iva: 21, listaId: 3, descuento: 0, ...extra,
});

test('dos sabores suman para llegar a 3: todas las unidades al precio de la promo', () => {
  const res = resolverOfertas([renglon('a', 1, 2), renglon('b', 2, 1)], [promo], ctx);
  assert.equal(res.get('a').descuento, 200);   // 2 × (1000 − 900 neto)
  assert.equal(res.get('b').descuento, 100);
  assert.equal(res.get('a').oferta, '3 o más · Coca');
});

test('el ticket cobra exacto el precio del cartel: 2 + 1 a $2.750 son $8.250, no $8.249,99', () => {
  const santa = {
    ...promo, preciosCantidad: { 1: { minorista: 3088, mayorista: 2412, promo: 2750 }, 2: { minorista: 3088, mayorista: 2412, promo: 2750 } },
  };
  const neto = 3088 / 1.21;
  const rs = [renglon('a', 1, 2, { precioUnitario: neto }), renglon('b', 2, 1, { precioUnitario: neto })];
  const res = resolverOfertas(rs, [santa], ctx);
  const t = totalesTicket(rs.map((r) => ({ ...r, ofertaDescuento: res.get(r.key).descuento })));
  assert.equal(t.total, 8250);
  assert.equal(t.ahorro, 838.02);   // neto: 3 × (3088 − 2750) / 1,21
});

test('con 2 unidades no corre', () => {
  const res = resolverOfertas([renglon('a', 1, 1), renglon('b', 2, 1)], [promo], ctx);
  assert.equal(res.size, 0);
});

test('la caja avisa cuántas faltan y a cuánto sale cada una; llegada o sin empezar, no avisa', () => {
  assert.deepEqual(faltantesPromoCantidad([renglon('a', 1, 1), renglon('b', 2, 1)], [promo], ctx), [
    { ofertaId: 5, oferta: '3 o más · Coca', faltan: 1, precio: 1089, medios: '' },
  ]);
  assert.equal(faltantesPromoCantidad([renglon('a', 1, 1)], [{ ...promo, mediosPago: 'efectivo' }], ctx)[0].faltan, 2);
  assert.equal(faltantesPromoCantidad([renglon('a', 1, 1)], [{ ...promo, mediosPago: 'efectivo' }], ctx)[0].medios, 'efectivo');
  assert.deepEqual(faltantesPromoCantidad([renglon('a', 1, 3)], [promo], ctx), []);
  assert.deepEqual(faltantesPromoCantidad([renglon('a', 9, 2)], [promo], ctx), []);
  assert.deepEqual(faltantesPromoCantidad([renglon('a', 1, 2, { listaId: 1 })], [promo], ctx), [], 'en mayorista no corre');
});

test('un renglón en otra lista (mayorista) no cuenta para el grupo ni recibe la promo', () => {
  const res = resolverOfertas([renglon('a', 1, 2), renglon('b', 2, 1, { listaId: 1 })], [promo], ctx);
  assert.equal(res.size, 0);
});

test('si otra oferta da más, gana esa y dice a cuál le ganó', () => {
  const otra = { id: 9, nombre: '20 % Coca', tipo: 'porcentaje', porcentaje: 20, activa: true, alcances: [{ tipo: 'producto', refId: 1 }] };
  const res = resolverOfertas([renglon('a', 1, 3)], [promo, otra], ctx);
  assert.equal(res.get('a').oferta, '20 % Coca');
  assert.equal(res.get('a').mejorQue, '3 o más · Coca');
});

test('la vista previa la mide con sus precios: 3 unidades, el cliente paga 3 × $1089', () => {
  const it = { key: 'p1', productoId: 1, presentacionId: null, nombre: 'Coca', precio: 1000, iva: 21 };
  const x = simularArticulo(promo, it, { p1: 700 });
  assert.equal(x.cliente.antes, 3630);
  assert.equal(x.cliente.despues, 3267);
  assert.equal(x.negocio.ganDespues, 600);   // 3 × (900 − 700)
});

test('describe la promo como la lee el cliente', () => {
  assert.equal(describirOferta(promo), 'Llevando 3 o más, a mitad de camino entre minorista y mayorista');
  assert.equal(describirOferta({ ...promo, precio: 1050 }), 'Llevando 3 o más, $1050 c/u');
});
