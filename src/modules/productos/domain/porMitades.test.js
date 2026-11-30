import test from 'node:test';
import assert from 'node:assert/strict';
import { bonifComplementaria, bonifDeLaMitad, esPapelPorMitades, notaSinStock } from './porMitades.js';

test('Argendiet: factura A con 50 % de bonificación y proveedor 50 % sin factura → parte el precio', () => {
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, bonifPct: 50 }), true);
  assert.equal(esPapelPorMitades({ tipo: 'liquidacion', porcSinFactura: 50, bonifPct: 50 }), true);
});

test('Kony: mitad y mitad pero sin bonificación general (parte la cantidad) → no', () => {
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, bonifPct: 0 }), false);
  assert.equal(esPapelPorMitades({ tipo: 'liquidacion', porcSinFactura: 50, bonifPct: 0 }), false);
});

test('una bonificación que no es la de la mitad es un descuento de verdad', () => {
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, bonifPct: 5 }), false);
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, bonifPct: 48 }), false);
});

test('el proveedor que factura todo, el de factura a fin de mes y las facturas B o C no van por mitades', () => {
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 0, bonifPct: 50 }), false);
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 100, bonifPct: 50 }), false);
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, facturaMensual: true, bonifPct: 50 }), false);
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'B', porcSinFactura: 50, bonifPct: 50 }), false);
  assert.equal(esPapelPorMitades({ tipo: 'remito', porcSinFactura: 50, bonifPct: 50 }), false);
});

test('70 facturado / 30 sin factura: la factura deja afuera el 30 % y la liquidación el 70 %', () => {
  assert.equal(bonifDeLaMitad('factura', 30), 30);
  assert.equal(bonifDeLaMitad('liquidacion', 30), 70);
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 30, bonifPct: 30 }), true);
  assert.equal(esPapelPorMitades({ tipo: 'liquidacion', porcSinFactura: 30, bonifPct: 70 }), true);
  assert.equal(esPapelPorMitades({ tipo: 'liquidacion', porcSinFactura: 30, bonifPct: 30 }), false);
});

test('la tolerancia es de medio punto: el proveedor redondea a su modo', () => {
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, bonifPct: 49.8 }), true);
  assert.equal(esPapelPorMitades({ tipo: 'factura', letra: 'A', porcSinFactura: 50, bonifPct: 49.4 }), false);
});

test('la bonificación de la otra mitad: entre las dos cubren el 100 %', () => {
  assert.equal(bonifComplementaria(50), 50);
  assert.equal(bonifComplementaria(30), 70);
  assert.equal(bonifComplementaria(0), null);
  assert.equal(bonifComplementaria(100), null);
});

test('la nota del papel que no mueve el stock nombra al que sí', () => {
  assert.equal(notaSinStock('Factura A 0001-25716'), 'Papel por mitades: no suma stock, las unidades entraron con Factura A 0001-25716.');
});
