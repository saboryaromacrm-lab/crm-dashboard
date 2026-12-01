import test from 'node:test';
import assert from 'node:assert/strict';
import { desvioDelFlete } from './fleteReal.js';

test('Doninas: 0 % cargado y 7,7 % real → avisa que carga de menos', () => {
  assert.deepEqual(desvioDelFlete('', { pctReal: 7.7 }), { puntos: -7.7, lejos: true });
});

test('dentro de 1 punto no avisa (ni de más ni de menos)', () => {
  assert.deepEqual(desvioDelFlete('12', { pctReal: 11 }), { puntos: 1, lejos: false });
  assert.deepEqual(desvioDelFlete('10.5', { pctReal: 11.4 }), { puntos: -0.9, lejos: false });
});

test('carga de más: Yin Yang con 25 % y real 19,8 %', () => {
  assert.deepEqual(desvioDelFlete(25, { pctReal: 19.8 }), { puntos: 5.2, lejos: true });
});

test('sin % real (sin fletes o sin compras) no hay comparación', () => {
  assert.equal(desvioDelFlete('5', { pctReal: null }), null);
  assert.equal(desvioDelFlete('5', null), null);
});
