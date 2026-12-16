import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repartirNotas } from './notasSueltas.js';

/* El caso de LOGISTICA LA SERENISIMA (16/12/2026): dos NC A sueltas y facturas A impagas. */
const clave = (d) => `${d.tipo}-${d.docId}`;
const fa = (docId, fecha, saldo, letra = 'A') => ({ tipo: 'comprobante', tipoDoc: 'factura', letra, docId, fecha, saldo });
const nc = (id, fecha, total, letra = 'A') => ({ id, fecha, total, letra });
const f1 = fa(1, '2026-12-03', 400000);
const f2 = fa(2, '2026-12-13', 9000);
const n1 = nc(286, '2026-12-04', 12955.45);
const n2 = nc(285, '2026-12-11', 9762.98);

test('las dos NC van a la factura más vieja que las cubre enteras', () => {
  const r = repartirNotas([n2, n1], [f2, f1], clave);
  assert.deepEqual(r.lineas.map((x) => [x.nota.id, x.doc.docId]), [[286, 1], [285, 1]]);
  assert.equal(r.restantePorDoc.get('comprobante-1'), 377281.57);
  assert.equal(r.restantePorDoc.get('comprobante-2'), 9000);
  assert.deepEqual(r.sinLugar, []);
});

test('una NC no se parte: si no entra en la más vieja, prueba la siguiente', () => {
  const chica = fa(3, '2026-11-01', 5000);
  const r = repartirNotas([n2], [chica, f1], clave);
  assert.deepEqual(r.lineas.map((x) => x.doc.docId), [1]);
  assert.equal(r.restantePorDoc.get('comprobante-3'), 5000);
  assert.equal(r.restantePorDoc.get('comprobante-1'), 390237.02);
});

test('la que no entra entera en ninguna factura queda sin lugar', () => {
  const r = repartirNotas([n1], [f2], clave);
  assert.deepEqual(r.lineas, []);
  assert.deepEqual(r.sinLugar.map((x) => x.id), [286]);
});

test('solo facturas de la misma letra: ni gastos, ni liquidaciones, ni otra letra', () => {
  const gasto = { tipo: 'gasto', docId: 9, fecha: '2026-12-01', saldo: 50000 };
  const liq = { ...fa(4, '2026-12-01', 50000), tipoDoc: 'liquidacion' };
  const facB = fa(5, '2026-12-01', 50000, 'B');
  const r = repartirNotas([n1], [gasto, liq, facB], clave);
  assert.deepEqual(r.sinLugar.map((x) => x.id), [286]);
});

test('justo el saldo entra: la factura queda en cero', () => {
  const justa = fa(6, '2026-12-01', 12955.45);
  const r = repartirNotas([n1], [justa], clave);
  assert.equal(r.restantePorDoc.get('comprobante-6'), 0);
});
