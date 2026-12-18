import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datosEtiqueta, hojas, htmlHojasX3, POR_HOJA } from './etiquetasX3A4.js';

test('datosEtiqueta: total del mínimo y ahorro contra la góndola', () => {
  const d = datosEtiqueta({ nombre: 'Gelatina', marca: 'Coffit', gondola: 1450, x3: 1180, minimo: 3 });
  assert.equal(d.n, 3);
  assert.equal(d.total, 3540);
  assert.equal(d.ahorro, 810);
  assert.equal(d.porc, 18, '270 de 1450 = 18,6 % → 18');
});

test('datosEtiqueta: sin góndola o con X3 que no ahorra, no hay «Ahorrás»', () => {
  assert.equal(datosEtiqueta({ nombre: 'a', gondola: null, x3: 100, minimo: 3 }).ahorro, null);
  assert.equal(datosEtiqueta({ nombre: 'a', gondola: 100, x3: 100, minimo: 3 }).ahorro, null);
});

test('hojas: de a 12 y la última se completa con vacíos', () => {
  const h = hojas(Array.from({ length: 13 }, (_, i) => ({ i })));
  assert.equal(h.length, 2);
  assert.equal(h[0].length, POR_HOJA);
  assert.equal(h[1].filter(Boolean).length, 1);
  assert.equal(h[1].length, POR_HOJA);
});

test('htmlHojasX3: escapa el nombre y pone el precio X3 por unidad', () => {
  const html = htmlHojasX3([datosEtiqueta({ nombre: '<Té> & co', gondola: 2900, x3: 2450, minimo: 3 })]);
  assert.match(html, /&lt;Té&gt; &amp; co/);
  assert.match(html, /\$2\.450<small> c\/u/);
  assert.match(html, /Llevando 3: <b>\$7\.350/);
  assert.match(html, /size: A4/);
  assert.match(html, /<b>15%<\/b><small>de descuento/);
  assert.doesNotMatch(html, /Ahorrás \$/, 'el ahorro en pesos ya no va');
});
