import test from 'node:test';
import assert from 'node:assert/strict';
import { comoQueda, pasarCosto, sugerirNombres } from './arreglarRechazo.js';

const lista = ['Bondiola de cerdo', 'Jamon cocido clasico paladini', 'Lomo de cerdo cocido paladini clasico', 'Queso danbo', 'Queso crema casancrem', 'Palta hass', 'Agua vidrio Benedictino x500ml']
  .map((nombre, id) => ({ id, nombre, unidad: 'g', costo: 9 }));

test('sugiere por lo que es, no por la marca ni la medida', () => {
  assert.equal(sugerirNombres('Bondiola de cerdo paladini x20.140', lista)[0].nombre, 'Bondiola de cerdo');
  assert.equal(sugerirNombres('Queso danbo paladini x3.650kg', lista)[0].nombre, 'Queso danbo');
  assert.deepEqual(sugerirNombres('Smoothie Surtido x150grs', lista), []);
  assert.deepEqual(sugerirNombres('x500', lista), []);
});

test('misma familia: cambia solo el nombre y el costo se ve en la unidad de allá', () => {
  const f = { tipo: 'entero', contenido: 20.14, contenidoUnidad: 'kg', unidadCosto: 'kg', costoBase: 184494.2, kgPorUnidad: 20.14 };
  const r = comoQueda(f, { nombre: 'Bondiola de cerdo', unidad: 'g', costo: 8.9 });
  assert.deepEqual(r.cambios, { nombreCoffit: 'Bondiola de cerdo' });
  assert.ok(Math.abs(r.costo - 9.1606) < 0.001);
  assert.equal(r.raro, false);
  assert.equal(comoQueda(f, { nombre: 'x', unidad: 'g', costo: 0.01 }).raro, true);
});

test('allá se mide por unidad: el agua pasa de ml a unidad y va el envase entero', () => {
  const agua = { tipo: 'entero', contenido: 500, contenidoUnidad: 'ml', unidadCosto: 'ml', costoBase: 865, kgPorUnidad: null };
  const r = comoQueda(agua, { nombre: 'Agua', unidad: 'u', costo: 800 });
  assert.deepEqual(r.cambios, { nombreCoffit: 'Agua', unidadCosto: 'u' });
  assert.equal(r.costo, 865);
  assert.equal(comoQueda(agua, { nombre: 'Agua', unidad: 'u', costo: 800 }, { contenido: 5, contenidoUnidad: 'u' }).costo, 173);
});

test('allá se mide por peso y acá no se sabe cuánto trae: lo pide', () => {
  const f = { tipo: 'entero', contenido: 1, contenidoUnidad: 'u', unidadCosto: 'u', costoBase: 1000, kgPorUnidad: null };
  const g = { nombre: 'x', unidad: 'g', costo: null };
  assert.equal(comoQueda(f, g).falta, 'envase');
  const r = comoQueda(f, g, { contenido: 500, contenidoUnidad: 'g' });
  assert.equal(r.costo, 2);
  assert.deepEqual(r.cambios, { nombreCoffit: 'x', unidadCosto: 'g', contenido: 500, contenidoUnidad: 'g' });
  assert.equal(comoQueda({ ...f, tipo: 'granel' }, { nombre: 'x', unidad: 'u' }).falta, 'granel');
});

test('pasar un costo de unidad', () => {
  assert.equal(pasarCosto(12000, 'kg', 'g'), 12);
  assert.equal(pasarCosto(2348, '100g', 'kg'), 23480);
  assert.equal(pasarCosto(10, 'ml', 'g'), null);
});
