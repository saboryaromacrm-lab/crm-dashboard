import test from 'node:test';
import assert from 'node:assert/strict';
import { lecturasDelCosto, costoQueQueda } from './descuentoPapel.js';

test('Kony 25/11: la liquidación trae lista + 15 % y el producto ya tenía el neto → trasladar y no cambia nada', () => {
  const r = lecturasDelCosto({ listaPapel: 5299, descPapel: 15, listaFormato: 4504.15, descFormato: 0 });
  assert.equal(r.descDistinto, true);
  assert.equal(r.trasladoSugerido, true);
  assert.equal(r.cambiaNeto, false);
  assert.equal(r.variacionNeta, null);
  assert.ok(Math.abs(r.variacionLista - 17.65) < 0.01); // lo que pasó: subía 17,65 %
});

test('Kony al revés: el producto tiene lista + 15 % y la factura A viene neta sin descuento → trasladar, sin cambio', () => {
  const r = lecturasDelCosto({ listaPapel: 4504.15, descPapel: 0, listaFormato: 5299, descFormato: 15 });
  assert.equal(r.trasladoSugerido, true);
  assert.equal(r.cambiaNeto, false);
});

test('Kony aumenta 5 % y llega primero la liquidación: se compara neto contra neto (+5 %), no lista contra neto (+23,5 %)', () => {
  const r = lecturasDelCosto({ listaPapel: 5563.95, descPapel: 15, listaFormato: 4504.15, descFormato: 0 });
  assert.equal(r.trasladoSugerido, true);
  assert.ok(Math.abs(r.variacionNeta - 5) < 0.01);
  assert.ok(r.variacionLista > 23);
});

test('una promo (misma lista, descuento nuevo) NO se traslada sola: bajar la góndola es una decisión', () => {
  const r = lecturasDelCosto({ listaPapel: 2052, descPapel: 10, listaFormato: 2052, descFormato: 0 });
  assert.equal(r.descDistinto, true);
  assert.equal(r.trasladoSugerido, false);
  assert.equal(r.cambiaLista, false);
  assert.ok(Math.abs(r.variacionNeta + 10) < 0.01);
});

test('el papel trae menos descuento que el producto → trasladar (si no, el costo queda debajo de lo pagado)', () => {
  const r = lecturasDelCosto({ listaPapel: 100, descPapel: 0, listaFormato: 100, descFormato: 10 });
  assert.equal(r.trasladoSugerido, true);
  assert.ok(Math.abs(r.variacionNeta - 11.11) < 0.01);
});

test('producto sin costo previo: el primer costo es lo que se pagó', () => {
  const r = lecturasDelCosto({ listaPapel: 100, descPapel: 20, listaFormato: 0, descFormato: 0 });
  assert.equal(r.trasladoSugerido, true);
});

test('mismo descuento de los dos lados: no hay nada que trasladar y las dos lecturas coinciden', () => {
  const r = lecturasDelCosto({ listaPapel: 110, descPapel: 10, listaFormato: 100, descFormato: 10 });
  assert.equal(r.descDistinto, false);
  assert.equal(r.trasladoSugerido, false);
  assert.ok(Math.abs(r.variacionLista - 10) < 1e-9 && Math.abs(r.variacionNeta - 10) < 1e-9);
});

test('sin formato con este proveedor no hay descuento que comparar', () => {
  const r = lecturasDelCosto({ listaPapel: 100, descPapel: 10, listaFormato: null, descFormato: 0 });
  assert.equal(r.descDistinto, false);
  assert.equal(r.netoFormato, null);
});

test('lo que queda de costo: sin trasladar el de Kony queda 17,65 % arriba de lo pagado; trasladando, justo', () => {
  const base = { listaPapel: 5299, descPapel: 15, listaFormato: 4504.15, descFormato: 0 };
  const sin = costoQueQueda({ ...base, traslada: false, actualizaCosto: true });
  assert.ok(Math.abs(sin.queda - 5299) < 0.01 && Math.abs(sin.desvio - 17.65) < 0.01);
  const con = costoQueQueda({ ...base, traslada: true, actualizaCosto: false });
  assert.ok(Math.abs(con.desvio) < 0.01);
});

test('lo que queda de costo: sin trasladar una factura neta sobre un producto con 15 % queda debajo de lo pagado', () => {
  const r = costoQueQueda({ listaPapel: 4729, descPapel: 0, listaFormato: 5299, descFormato: 15, traslada: false, actualizaCosto: true });
  assert.ok(Math.abs(r.queda - 4019.65) < 0.01);
  assert.ok(r.desvio < -14.9);
});

test('una promo que no se traslada: el costo queda como estaba, arriba de lo pagado esta vez', () => {
  const r = costoQueQueda({ listaPapel: 2052, descPapel: 10, listaFormato: 2052, descFormato: 0, traslada: false, actualizaCosto: false });
  assert.ok(Math.abs(r.queda - 2052) < 0.01);
  assert.ok(Math.abs(r.desvio - 11.11) < 0.01);
});
