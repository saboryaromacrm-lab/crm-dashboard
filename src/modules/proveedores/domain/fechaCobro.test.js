import test from 'node:test';
import assert from 'node:assert/strict';
import { cobroSugerido, conPlazo, facturaMasVieja } from './fechaCobro.js';

test('el plazo corre desde la factura, no desde hoy (caso GOMEZ NOELIA)', () => {
  assert.deepEqual(cobroSugerido('2026-12-09', 30, '2026-12-26'), { fecha: '2027-01-08', vencio: '' });
});

test('con el plazo ya vencido, el echeq va para el día en que se hace', () => {
  assert.deepEqual(cobroSugerido('2026-10-15', 20, '2026-12-26'), { fecha: '2026-12-26', vencio: '2026-11-04' });
});

test('con varias facturas manda la más vieja', () => {
  assert.equal(facturaMasVieja([{ fecha: '2026-12-15T03:00:00.000Z' }, { fecha: '2026-12-09T03:00:00.000Z' }]), '2026-12-09');
  assert.equal(facturaMasVieja([]), '');
});

test('conPlazo: factura + plazo = cobro, y al tocar el cobro se recalcula el plazo', () => {
  const f = { fechaEmision: '2026-12-26', desde: '2026-12-09', plazo: '', fechaVenc: '' };
  assert.equal(conPlazo(f, { plazo: '30' }).fechaVenc, '2027-01-08');
  assert.equal(conPlazo(f, { fechaVenc: '2027-01-25' }).plazo, '47');
  /* Sin facturas, desde la emisión: como siempre. */
  assert.equal(conPlazo({ ...f, desde: '' }, { plazo: '30' }).fechaVenc, '2027-01-25');
});
