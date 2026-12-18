import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuantosPrecios, escalaPrecio, hojas, htmlHojasPrecios, listasDelCatalogo, plata, porcAhorro, preciosCartel, resumenHojas, POR_HOJA } from './cartelesA4.js';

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

test('hojas: renglones de dos del mismo tamaño, los tamaños comparten hoja hasta llenarla', () => {
  const tres = preciosCartel(gelatina, ctx);
  const datos = [
    ...Array.from({ length: 9 }, (_, i) => ({ nombre: `T${i} <b>`, marca: 'CC', ...tres })),
    { nombre: 'Lista y X3', marca: 'X', lista: 100, x3: tres.x3, may: null },
    ...Array.from({ length: 4 }, (_, i) => ({ nombre: `U${i}`, marca: 'X', lista: 100, x3: null, may: null })),
  ];
  const hs = hojas(datos);
  // 9 de tres precios = 5 renglones (4 llenan la hoja 1); el 5.º (T8 solo), el de dos y los 2 de uno van en la hoja 2.
  assert.deepEqual(hs.map((h) => h.map((r) => `${r.k}:${r.etiquetas.filter(Boolean).length}`)), [['3:2', '3:2', '3:2', '3:2'], ['3:1', '2:1', '1:2', '1:2']]);
  assert.equal(cuantosPrecios(datos[9]), 2);
  assert.deepEqual(resumenHojas(datos), { hojas: 2, detalle: '9 de tres precios, 1 de dos, 4 de uno' });
  // Solo de un precio: 14 por hoja.
  const unos = Array.from({ length: 15 }, (_, i) => ({ nombre: `U${i}`, lista: 1, x3: null, may: null }));
  assert.deepEqual(hojas(unos).map((h) => h.length), [7, 1]);
  assert.equal(POR_HOJA[1], 14);
  assert.equal(plata(123456.5), '123.456,50');
  assert.equal(plata(1613), '1.613');
  const html = htmlHojasPrecios(datos);
  assert.ok(html.includes('T0 &lt;b&gt;'));
  assert.ok(html.includes('MINORISTA ESPECIAL X3'));
  assert.ok(html.includes('EFECTIVO O TRANSF.'));
  assert.ok(html.includes('AHORRÁS 24%'));
  assert.equal((html.match(/<section class="hoja/g) || []).length, 2);
});
