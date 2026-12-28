import { test } from 'node:test';
import assert from 'node:assert/strict';
import { disponibleEn, esperaVistoBueno, estadoVisible, filasParaEnviar, problemaDeCantidad } from './envio.js';

const mani = { id: 1, tipo: 'granel', nombre: 'Maní Tostado', presentaciones: [{ id: 50, tamKg: 0.5, codigoBarras: '7791' }, { id: 51, tamKg: 1 }] };
const yerba = { id: 2, tipo: 'entero', nombre: 'Yerba', marca: 'Kalena' };
const cafe = { id: 3, tipo: 'entero', nombre: 'Yerba de Coffit', soloCafeteria: true };
const productos = [mani, yerba, cafe];
const stock = [
  { productoId: 1, sucursalId: 2, presentacionId: 50, estado: 'disponible', cantidad: 4 },
  { productoId: 1, sucursalId: 2, presentacionId: null, estado: 'disponible', cantidad: 1.5 },
  { productoId: 1, sucursalId: 1, presentacionId: 51, estado: 'disponible', cantidad: 9 },
  { productoId: 2, sucursalId: 2, presentacionId: null, estado: 'comprometido', cantidad: 7 },
  { productoId: 3, sucursalId: 2, presentacionId: null, estado: 'disponible', cantidad: 7 },
];
const conControl = { hay: disponibleEn(stock, 2), libre: () => false };
const claves = (texto, o = conControl) => filasParaEnviar(productos, texto, o).map((f) => f.clave);

test('se ofrece solo lo que hay en el local que manda: paquetes armados y kilos sueltos', () => {
  assert.deepEqual(claves('mani'), ['1:50', '1:0']);
  assert.deepEqual(claves('7791'), ['1:50', '1:0'], 'por el código del paquete');
  assert.deepEqual(claves('yerba'), [], 'lo comprometido no se ofrece, y lo exclusivo de Coffit tampoco');
  assert.deepEqual(claves('  '), []);
});

test('sin control de stock se ofrece aunque diga 0, después de lo que hay, y el tope corta', () => {
  const libre = { ...conControl, libre: () => true };
  assert.deepEqual(claves('kalena', libre), ['2:0']);
  assert.deepEqual(claves('mani', libre), ['1:50', '1:0', '1:51']);
  assert.deepEqual(claves('mani', { ...libre, tope: 2 }), ['1:50', '1:0']);
  assert.deepEqual(claves('mani', { ...libre, tope: 1 }), ['1:50']);
});

test('la cantidad: hasta lo que hay, y entera salvo los kilos sueltos', () => {
  const problema = (presId, cant, o = conControl) => problemaDeCantidad({ p: mani, presId, cant }, o);
  assert.equal(problema(50, '4'), '');
  assert.equal(problema(50, '5'), 'No alcanza');
  assert.equal(problema(50, '5', { ...conControl, libre: () => true }), '');
  assert.equal(problema(50, '1.5'), 'Va entera');
  assert.equal(problema(null, '1.5'), '');
  assert.equal(problema(null, ''), 'Poné la cantidad');
  assert.equal(problema(null, '-1'), 'Poné la cantidad');
});

test('un envío preparado se muestra como que espera el visto bueno; un pedido, no', () => {
  assert.equal(esperaVistoBueno({ esEnvio: true, estado: 'preparada' }), true);
  assert.equal(esperaVistoBueno({ esEnvio: true, estado: 'transito' }), false);
  assert.equal(estadoVisible({ esEnvio: true, estado: 'preparada' }), 'porAprobar');
  assert.equal(estadoVisible({ esEnvio: true, estado: 'transito' }), 'transito');
  assert.equal(estadoVisible({ esEnvio: false, estado: 'preparada' }), 'preparada');
});
