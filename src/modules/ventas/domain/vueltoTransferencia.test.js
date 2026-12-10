import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admiteVuelto, errorVueltoFila, totalVueltos, transferidoDeFila, vueltoDeFila, vueltoParaEnviar } from './vueltoTransferencia.js';

const caso = { medio: 'transferencia_proveedor', importe: '72329', conVuelto: true, transfirio: '87461' };

test('el caso de la venta 8328: transfirió 87.461 por 72.329', () => {
  assert.equal(vueltoDeFila(caso), 15132);
  assert.equal(transferidoDeFila(caso), 87461);
  assert.equal(errorVueltoFila(caso), null);
  assert.deepEqual(vueltoParaEnviar(caso), { vuelto: 15132 });
});

test('solo una transferencia admite vuelto', () => {
  assert.ok(admiteVuelto({ medio: 'transferencia' }));
  assert.ok(admiteVuelto({ medio: 'transferencia_proveedor' }));
  assert.ok(!admiteVuelto({ medio: 'efectivo' }));
  assert.ok(!admiteVuelto({ medio: 'tarjeta_debito' }));
  assert.ok(!admiteVuelto({ medio: 'qr_mp' }));
  assert.equal(vueltoDeFila({ ...caso, medio: 'tarjeta_debito' }), 0);
  assert.equal(errorVueltoFila({ ...caso, medio: 'tarjeta_debito' }), null);
  assert.deepEqual(vueltoParaEnviar({ ...caso, medio: 'qr' }), {});
});

test('sin el tilde no hay vuelto, aunque quede un número cargado', () => {
  const x = { ...caso, conVuelto: false };
  assert.equal(vueltoDeFila(x), 0);
  assert.equal(transferidoDeFila(x), 72329);
  assert.equal(errorVueltoFila(x), null);
});

test('los errores con el tilde puesto', () => {
  assert.match(errorVueltoFila({ ...caso, transfirio: '' }), /cuánto transfirió/);
  assert.match(errorVueltoFila({ ...caso, transfirio: '0' }), /cuánto transfirió/);
  assert.match(errorVueltoFila({ ...caso, importe: '' }), /lo que la transferencia paga/);
  assert.match(errorVueltoFila({ ...caso, transfirio: '72329' }), /más que lo que paga/);
  assert.match(errorVueltoFila({ ...caso, transfirio: '70000' }), /más que lo que paga/);
  assert.equal(vueltoDeFila({ ...caso, transfirio: '70000' }), 0, 'nunca un vuelto negativo');
});

test('varios renglones suman su vuelto; los centavos se redondean', () => {
  const pagos = [caso, { medio: 'transferencia', importe: '100.10', conVuelto: true, transfirio: '100.35' }, { medio: 'efectivo', importe: '50' }];
  assert.equal(totalVueltos(pagos), 15132.25);
  assert.equal(totalVueltos([]), 0);
  assert.equal(totalVueltos(undefined), 0);
});
