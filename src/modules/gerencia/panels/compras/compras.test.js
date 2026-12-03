import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILTROS_VACIOS, buscar, filtrosPuestos, ordenar, queryDe, siguienteOrden, tonoCosto } from './compras.js';

test('la consulta lleva solo los filtros puestos', () => {
  assert.equal(queryDe('2026-11-01', '2026-11-30', FILTROS_VACIOS), 'desde=2026-11-01&hasta=2026-11-30');
  assert.equal(queryDe('2026-11-01', '2026-11-30', { ...FILTROS_VACIOS, proveedorId: '146', papel: 'sin' }), 'desde=2026-11-01&hasta=2026-11-30&proveedorId=146&papel=sin');
  assert.equal(filtrosPuestos({ ...FILTROS_VACIOS, marcaId: '3', tipo: 'granel' }), 2);
  assert.equal(filtrosPuestos(FILTROS_VACIOS), 0);
});

test('ordenar: números, textos y vacíos al final', () => {
  const filas = [{ nombre: 'b', neto: 10, v: null }, { nombre: 'A', neto: 30, v: 5 }, { nombre: 'c', neto: 20, v: -2 }];
  assert.deepEqual(ordenar(filas, { col: 'neto', dir: 'desc' }).map((f) => f.neto), [30, 20, 10]);
  assert.deepEqual(ordenar(filas, { col: 'nombre', dir: 'asc' }).map((f) => f.nombre), ['A', 'b', 'c']);
  assert.deepEqual(ordenar(filas, { col: 'v', dir: 'asc' }).map((f) => f.v), [-2, 5, null]);
  assert.deepEqual(ordenar(filas, { col: 'v', dir: 'desc' }).map((f) => f.v), [5, -2, null]);
  assert.deepEqual(siguienteOrden({ col: 'neto', dir: 'desc' }, 'neto'), { col: 'neto', dir: 'asc' });
  assert.deepEqual(siguienteOrden({ col: 'neto', dir: 'desc' }, 'nombre', true), { col: 'nombre', dir: 'asc' });
  assert.deepEqual(siguienteOrden({ col: 'nombre', dir: 'asc' }, 'neto'), { col: 'neto', dir: 'desc' });
});

test('buscar sin tildes ni mayúsculas, también en listas', () => {
  const filas = [{ nombre: 'Azúcar Ledesma', proveedores: ['Bavosi'] }, { nombre: 'Yerba', proveedores: ['Jotabe', 'Raosa'] }];
  assert.equal(buscar(filas, 'azucar', ['nombre']).length, 1);
  assert.equal(buscar(filas, 'raosa', ['nombre', 'proveedores'])[0].nombre, 'Yerba');
  assert.equal(buscar(filas, '  ', ['nombre']).length, 2);
});

test('el tono del costo: subir es malo', () => {
  assert.equal(tonoCosto(10), 'var(--crm-color-danger)');
  assert.equal(tonoCosto(-3), 'var(--crm-color-success)');
  assert.equal(tonoCosto(0.2), undefined);
  assert.equal(tonoCosto(null), undefined);
});
