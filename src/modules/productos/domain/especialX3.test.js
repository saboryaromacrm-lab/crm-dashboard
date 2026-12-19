import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buscarListaX3, crearFilaMayorista, filasX3, textoCartelMarca } from './especialX3.js';

const listas = [
  { id: 3, nombre: 'Minorista', modalidad: 'Minorista', orden: 10, activa: true },
  { id: 1, nombre: 'Lista 1', modalidad: 'Mayorista', orden: 20, activa: true },
  { id: 30, nombre: 'Especial x3', modalidad: 'Minorista', orden: 70, activa: true },
];

test('encuentra la X3 sin importar mayúsculas y la ignora dada de baja', () => {
  assert.equal(buscarListaX3(listas)?.id, 30);
  assert.equal(buscarListaX3([{ ...listas[2], activa: false }]), null);
});

test('arma las filas con góndola, X3, Mayorista y avisos', () => {
  const filaMayorista = crearFilaMayorista(listas);
  const productos = [
    { id: 1, nombre: 'Coca 500', marca: 'COCA', listas: [
      { listaId: 3, precioFinalUnitario: 1578 },
      { listaId: 1, precioFinalUnitario: 1300, unidadesMinimas: 12 },
      { listaId: 30, precioFinalUnitario: 1415, markup: 30, unidadesMinimas: 3, modoPrecio: 'markup' },
    ] },
    { id: 2, nombre: 'Barata', marca: 'ACME', listas: [
      { listaId: 3, precioFinalUnitario: 1000 },
      { listaId: 1, precioFinalUnitario: 900 },
      { listaId: 30, precioFinalUnitario: 850, markup: 10, unidadesMinimas: 3, modoPrecio: 'markup' },
    ] },
    { id: 3, nombre: 'Cara', marca: 'ACME', listas: [
      { listaId: 3, precioFinalUnitario: 1000 },
      { listaId: 30, precioFinalUnitario: 1000, markup: 50, unidadesMinimas: 3, modoPrecio: 'markup' },
    ] },
    { id: 4, nombre: 'Fuera', marca: 'ACME', listas: [{ listaId: 3, precioFinalUnitario: 1000 }] },
  ];
  const f = filasX3(productos, { x3Id: 30, baseId: 3, filaMayorista });
  assert.deepEqual(f.map((x) => x.productoId), [2, 3, 1]);
  const coca = f.find((x) => x.productoId === 1);
  assert.equal(coca.gondola, 1578);
  assert.equal(coca.x3, 1415);
  assert.equal(coca.mayorista, 1300);
  assert.equal(coca.minimo, 3);
  assert.equal(coca.nuncaAplica, false);
  assert.equal(coca.bajoMayorista, false);
  assert.equal(f.find((x) => x.productoId === 2).bajoMayorista, true);
  assert.equal(f.find((x) => x.productoId === 3).nuncaAplica, true);
});

test('el cartel usa el texto guardado; vacío es no imprimir', () => {
  assert.equal(textoCartelMarca({ marca: 'COCA', etiquetaMarca: null }), 'COCA');
  assert.equal(textoCartelMarca({ marca: 'COCA', etiquetaMarca: '' }), '');
});

test('marcasX3: completa, a medias, sin X3 y en la X3 sin Mayorista', async () => {
  const { marcasX3 } = await import('./especialX3.js');
  const filaMayorista = crearFilaMayorista(listas);
  const may = { listaId: 1, precioFinalUnitario: 900 };
  const x3 = { listaId: 30, precioFinalUnitario: 950 };
  const productos = [
    { id: 1, marca: 'COCA', listas: [may, x3] },
    { id: 2, marca: 'COCA', listas: [may, x3] },
    { id: 3, marca: 'ACME', listas: [may, x3] },
    { id: 4, marca: 'ACME', listas: [may] },
    { id: 5, marca: 'ACME', listas: [may], estado: 'archivado' },
    { id: 6, marca: 'NADA', listas: [may] },
    { id: 7, marca: 'NADA', listas: [may], tipo: 'granel' },
    { id: 8, marca: 'SUELTA', listas: [x3] },
    { id: 9, marca: 'SINLISTA', listas: [{ listaId: 3, precioFinalUnitario: 1 }] },
    { id: 10, marca: 'COFFIT', listas: [may], soloCafeteria: true },
  ];
  const r = marcasX3(productos, { x3Id: 30, filaMayorista, vendible: (p) => !p.soloCafeteria });
  const por = Object.fromEntries(r.map((x) => [x.marca, x]));
  assert.deepEqual(Object.keys(por).sort(), ['ACME', 'COCA', 'NADA', 'SUELTA']);
  assert.equal(por.COCA.estado, 'completa');
  assert.equal(por.COCA.avance, 1);
  assert.equal(por.ACME.estado, 'parcial');
  assert.deepEqual(por.ACME.faltanIds, [4]);
  assert.equal(por.NADA.estado, 'sin');
  assert.equal(por.NADA.conMayorista, 1);
  assert.equal(por.SUELTA.estado, 'soloX3');
  assert.equal(por.SUELTA.avance, null);
  /* Primero las que más faltan. */
  assert.equal(r[0].faltan >= r[r.length - 1].faltan, true);
});
