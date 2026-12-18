import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escalaPrecio, hojas, htmlHojasPrecios, listasDelCatalogo, porcAhorro, preciosCartel, POR_HOJA } from './cartelesA4.js';

const catalogo = {
  listas: [
    { listaId: 3, modalidad: 'Minorista', nombre: 'Minorista', numero: 1, esBase: true, combinaMarca: false },
    { listaId: 1, modalidad: 'Mayorista', nombre: 'Lista 1', numero: 1, esBase: false, combinaMarca: false },
    { listaId: 29, modalidad: 'Minorista', nombre: 'ESPECIAL X3', numero: 5, esBase: false, combinaMarca: true },
  ],
};
const ctx = {
  ...listasDelCatalogo(catalogo),
  reglasMarca: [{ marcaId: 145, unidadesMinimas: 6, modalidadId: 2 }],
  mayorista: { modalidadId: 2, porBulto: true },
  montoMayorista: { monto: 60000 },
};
const gelatina = {
  marcaId: 145, unidadesPorBulto: 15, fraccionable: false,
  precios: [
    { listaId: 3, precioFinal: 1613, unidadesMinimas: 0, unidades: 1 },
    { listaId: 1, precioFinal: 1222, unidadesMinimas: 0, unidades: 1 },
    { listaId: 29, precioFinal: 1418, unidadesMinimas: 3, unidades: 1 },
  ],
};

test('listasDelCatalogo: la base minorista, la mayorista y la X3 (no confunde la X3 con la minorista)', () => {
  assert.deepEqual(listasDelCatalogo(catalogo), { listaMin: 3, listaMay: 1, listaX3: 29 });
});

test('preciosCartel: los tres precios, el % hacia abajo y la regla de la marca para el mayorista', () => {
  const d = preciosCartel(gelatina, ctx);
  assert.equal(d.lista, 1613);
  assert.deepEqual(d.x3, { precio: 1418, condicion: 'c/u llevando 3', porc: 12 });
  assert.deepEqual(d.may, { precio: 1222, condicion: 'c/u llevando 6 de la marca', porc: 24 });
});

test('preciosCartel: el mínimo del producto gana a la regla de marca; sin regla, el bulto; sin nada, el monto', () => {
  const conMin = { ...gelatina, precios: gelatina.precios.map((p) => (p.listaId === 1 ? { ...p, unidadesMinimas: 12 } : p)) };
  assert.equal(preciosCartel(conMin, ctx).may.condicion, 'c/u desde 12 u.');
  const otraMarca = { ...gelatina, marcaId: 9 };
  assert.equal(preciosCartel(otraMarca, ctx).may.condicion, 'c/u por bulto de 15');
  const sinBulto = { ...otraMarca, unidadesPorBulto: 1 };
  assert.equal(preciosCartel(sinBulto, ctx).may.condicion, 'c/u comprando desde $60.000');
});

test('preciosCartel: sin X3 o con mayorista más cara no imprime esa fila; sin precio de lista, nada', () => {
  const solo = { ...gelatina, precios: [gelatina.precios[0], { listaId: 1, precioFinal: 1700, unidadesMinimas: 0, unidades: 1 }] };
  const d = preciosCartel(solo, ctx);
  assert.equal(d.x3, null);
  assert.equal(d.may, null);
  assert.equal(preciosCartel({ ...gelatina, precios: [] }, ctx), null);
});

test('porcAhorro y escalaPrecio', () => {
  assert.equal(porcAhorro(3000, 2273), 24, '24,23 % → 24');
  assert.equal(porcAhorro(1000, 1000), null);
  assert.equal(escalaPrecio('12.345'), 1);
  assert.equal(escalaPrecio('12.345,50'), 6 / 9);
});

test('hojas de a 8 y el documento escapa el nombre', () => {
  const datos = Array.from({ length: 9 }, (_, i) => ({ nombre: `P${i} <b>`, marca: 'CC', ...preciosCartel(gelatina, ctx) }));
  const hs = hojas(datos);
  assert.equal(hs.length, 2);
  assert.equal(hs[1].length, POR_HOJA);
  assert.equal(hs[1].filter(Boolean).length, 1);
  const html = htmlHojasPrecios(datos);
  assert.ok(html.includes('P0 &lt;b&gt;'));
  assert.ok(html.includes('MINORISTA ESPECIAL X3'));
  assert.ok(html.includes('EFECTIVO O TRANSF.'));
  assert.ok(html.includes('AHORRÁS 24%'));
});
