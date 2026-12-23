import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compararIngredientes, convertirCosto } from './costoIngrediente.js';

const ing = (id, o) => ({ id, tipo: 'simple', contenido: null, contenidoUnidad: 'g', unidadCosto: 'kg', kgPorUnidad: null, ...o });

test('convertirCosto: la horma con los kilos del papel usa el peso real, no el envase', () => {
  assert.equal(convertirCosto(30000, 'simple', { contenido: 4000, contenidoUnidad: 'g', unidadCosto: 'kg' }, 3.75), 8000);
  assert.equal(convertirCosto(30000, 'simple', { contenido: 4000, contenidoUnidad: 'g', unidadCosto: '100g' }), 750);
  assert.equal(convertirCosto(9000, 'simple', { contenido: 30, contenidoUnidad: 'u', unidadCosto: 'doc' }), 3600);
  assert.equal(convertirCosto(0, 'simple', { contenido: 1, contenidoUnidad: 'kg', unidadCosto: 'kg' }), null);
});

test('compararIngredientes: tres pategras a una misma unidad aunque en CoffitCost vayan distinto', () => {
  const r = compararIngredientes([
    ing(1, { nombre: 'Pategras La Serenísima', costoBase: 36000, contenido: 4, contenidoUnidad: 'kg', unidadCosto: '100g' }),
    ing(2, { nombre: 'Pategras Santa Ana', costoBase: 30000, contenido: 4000, kgPorUnidad: 3.75 }),
    ing(3, { nombre: 'Pategras granel', tipo: 'granel', costoBase: 8800, contenidoUnidad: null, unidadCosto: 'g' }),
  ]);
  assert.equal(r.grupos.length, 1);
  const [g] = r.grupos;
  assert.equal(g.unidad, 'kg');
  assert.deepEqual(g.filas.map((x) => [x.f.id, x.precio]), [[2, 8000], [3, 8800], [1, 9000]]);
  assert.equal(g.filas[0].dif, 0);
  assert.equal(g.filas[2].dif, 1000);
  assert.equal(g.filas[2].difPct, 12.5);
  assert.deepEqual(r.sinDato, []);
});

test('compararIngredientes: kg, litro y unidad no se mezclan; los sin precio van aparte con el porqué', () => {
  const r = compararIngredientes([
    ing(1, { costoBase: 12000, contenido: 30, contenidoUnidad: 'u', unidadCosto: 'u' }),
    ing(2, { costoBase: 2000, contenido: 1, contenidoUnidad: 'l', unidadCosto: 'l' }),
    ing(3, { costoBase: 5000, contenido: 500, contenidoUnidad: 'g' }),
    ing(4, { costoBase: null, contenido: 1, contenidoUnidad: 'kg' }),
    ing(5, { costoBase: 4000, contenido: null, contenidoUnidad: 'g' }),
  ]);
  assert.deepEqual(r.grupos.map((g) => [g.unidad, g.filas.map((x) => x.precio)]), [['kg', [10000]], ['l', [2000]], ['u', [400]]]);
  assert.deepEqual(r.sinDato.map((x) => [x.f.id, x.motivo.startsWith('todavía') ? 'sin compra' : 'sin envase']), [[4, 'sin compra'], [5, 'sin envase']]);
});
