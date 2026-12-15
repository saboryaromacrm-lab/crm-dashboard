import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grupoSugerido, motivoNoEntra, porQueSinPromo, vendiblePorUnidad } from './promoCantidad.js';

test('por qué no le corre la promo', () => {
  assert.equal(porQueSinPromo(undefined), 'no tiene precio de mostrador');
  assert.equal(porQueSinPromo({ minorista: 1000, mayorista: null, promo: null }), 'no tiene un precio mayorista más barato');
  assert.equal(porQueSinPromo({ minorista: 1000, mayorista: 1000, promo: null }), 'no tiene un precio mayorista más barato');
  assert.equal(porQueSinPromo({ minorista: 1000, mayorista: 800, promo: null }), 'el precio de la promo no queda por debajo del minorista');
});

const it = (productoId, nombre, precioFinal, extra = {}) => ({
  key: `p${productoId}`, productoId, presentacionId: null, nombre, precioFinal, tipo: 'unidad', marcaId: null, proveedorIds: [], ...extra,
});

test('propone los del mismo precio y misma marca o proveedor, sin el elegido', () => {
  const base = it(1, 'Coca 500 Original', 1500, { marcaId: 7 });
  const items = [
    base,
    it(2, 'Coca 500 Zero', 1500, { marcaId: 7 }),
    it(3, 'Sprite 500', 1500, { proveedorIds: [4] }),
    it(4, 'Fanta 500', 1500, { marcaId: 9 }),
    it(5, 'Coca 1,5 L', 2900, { marcaId: 7 }),
    it(6, 'Coca 500 Light', 1500, { marcaId: 7, tipo: 'granel' }),
    it(7, 'Coca pack', 1500, { marcaId: 7, presentacionId: 3 }),
  ];
  base.proveedorIds = [4];
  assert.deepEqual(grupoSugerido(base, items).map((x) => x.productoId), [2, 3]);
});

test('sin marca ni proveedor no propone a nadie', () => {
  const base = it(1, 'Alfajor', 900);
  assert.deepEqual(grupoSugerido(base, [base, it(2, 'Otro alfajor', 900)]), []);
});

test('dice por qué no entra', () => {
  const base = it(1, 'Coca', 1500);
  assert.equal(motivoNoEntra(it(2, 'Coca 1,5', 2900), base), 'Tiene otro precio: en una promo por cantidad van productos que salen lo mismo.');
  assert.match(motivoNoEntra(it(3, 'Maní', 1500, { tipo: 'granel' }), base), /por kilo/);
  assert.equal(motivoNoEntra(it(4, 'Coca Zero', 1500), base), null);
  assert.equal(motivoNoEntra(it(5, 'Algo', 1500), null), null);
  assert.equal(vendiblePorUnidad(it(6, 'Sin precio', 0)), false);
});
