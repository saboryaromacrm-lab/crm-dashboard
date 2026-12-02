import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antiguedad, conSigno, diaCorto, estadoCuadre, lecturaDiferencia, mesCorrido, mesesParaElegir, nombreMes, saldoViejo } from './plata.js';

test('el cuadre del efectivo: cierra, sobra o falta', () => {
  assert.equal(estadoCuadre(0).tono, 'ok');
  assert.equal(estadoCuadre(0.6).tono, 'ok');
  assert.equal(estadoCuadre(1500).tono, 'warn');
  assert.equal(estadoCuadre(-625311.01).tono, 'danger');
});

test('la diferencia de un saldo cargado: negativa = salió plata por fuera del ERP', () => {
  assert.equal(lecturaDiferencia(null), null);
  assert.equal(lecturaDiferencia(0.3).tono, 'ok');
  assert.equal(lecturaDiferencia(-50000).tono, 'danger');
  assert.equal(lecturaDiferencia(20000).tono, 'warn');
});

test('qué tan viejo es un saldo', () => {
  const ahora = new Date(2026, 10, 26, 15, 0);
  assert.equal(antiguedad(new Date(2026, 10, 26, 9, 0), ahora), 'hoy');
  assert.equal(antiguedad(new Date(2026, 10, 25, 23, 0), ahora), 'ayer');
  assert.equal(antiguedad(new Date(2026, 10, 20, 9, 0), ahora), 'hace 6 días');
  assert.equal(saldoViejo(new Date(2026, 10, 18, 9, 0), ahora), true);
  assert.equal(saldoViejo(new Date(2026, 10, 24, 9, 0), ahora), false);
});

test('signo explícito', () => {
  const f = (v) => `$${v}`;
  assert.equal(conSigno(10, f), '+$10');
  assert.equal(conSigno(-10, f), '−$10');
  assert.equal(conSigno(0, f), '$0');
});

test('los meses para elegir: el en curso y los anteriores, cruzando el año', () => {
  const m = mesesParaElegir('2026-12-02', 12);
  assert.equal(m.length, 13);
  assert.deepEqual(m[0], { mes: '2026-12', texto: 'diciembre 2026 (en curso)' });
  assert.deepEqual(m[1], { mes: '2026-11', texto: 'noviembre 2026' });
  assert.equal(m[12].mes, '2025-12');
  assert.equal(mesCorrido('2027-01-15', -1), '2026-12');
  assert.equal(mesCorrido('2026-12-31', 1), '2027-01');
  assert.equal(nombreMes('2026-10'), 'octubre 2026');
  assert.equal(diaCorto('2026-10-31'), '31/10');
});
