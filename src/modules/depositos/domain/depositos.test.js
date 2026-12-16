import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuando, grupos, paraElBanco, problema } from './depositos.js';

const d = (id, estado, extra = {}) => ({ id, estado, cuentaId: 1, movimientoId: null, motivo: '', errorPago: '', ...extra });

test('paraElBanco: sin miles y con coma', () => {
  assert.equal(paraElBanco(150000), '150000,00');
  assert.equal(paraElBanco(1234.5), '1234,50');
});

test('cuando: atrasado, hoy, mañana o el día', () => {
  assert.equal(cuando(null, '2026-12-16'), null);
  assert.equal(cuando('2026-12-16', '2026-12-16').texto, 'Para hoy');
  assert.equal(cuando('2026-12-16', '2026-12-16').urgente, true);
  assert.equal(cuando('2026-12-17', '2026-12-16').texto, 'Para mañana');
  assert.match(cuando('2026-12-14', '2026-12-16').texto, /^Atrasado/);
  assert.equal(cuando('2026-12-14', '2026-12-16').urgente, true);
  assert.equal(cuando('2026-12-15', '2026-12-16').texto, 'Atrasado: era para ayer (martes 15/12)');
  assert.equal(cuando('2026-12-14', '2026-12-16').texto, 'Atrasado: era para el lunes 14/12');
  assert.equal(cuando('2026-12-20', '2026-12-16').texto, 'Para el domingo 20/12');
});

test('problema: lo que el dueño tiene que resolver', () => {
  assert.match(problema(d(1, 'no_pude', { motivo: 'banco cerrado' })), /banco cerrado/);
  assert.match(problema(d(2, 'pendiente', { cuentaId: null })), /Falta la cuenta/);
  assert.match(problema(d(3, 'depositado', { errorPago: 'No alcanza' })), /No alcanza/);
  assert.equal(problema(d(4, 'depositado', { movimientoId: 9 })), null);
  assert.equal(problema(d(5, 'pendiente')), null);
});

test('grupos del dueño y del colaborador', () => {
  const lista = [
    d(1, 'pendiente'), d(2, 'pendiente', { cuentaId: null }), d(3, 'no_pude', { motivo: 'x' }),
    d(4, 'depositado', { movimientoId: 7 }), d(5, 'depositado', { errorPago: 'x' }),
  ];
  const dueno = grupos(lista, true);
  assert.deepEqual(dueno.map((g) => [g.id, g.items.map((x) => x.id)]), [['resolver', [2, 3, 5]], ['controlar', [4]], ['esperando', [1]]]);
  const colab = grupos(lista, false);
  assert.deepEqual(colab.map((g) => [g.id, g.items.map((x) => x.id)]), [['hacer', [1, 2]], ['no-pude', [3]], ['hechos', [4, 5]]]);
  assert.deepEqual(grupos([], true), []);
});
