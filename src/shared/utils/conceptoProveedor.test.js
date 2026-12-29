import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esDeposito, pideDestinoDeposito, pideProveedor } from './conceptoProveedor.js';

const c = (nombre, aplicaProveedor = true, tipo = 'egreso') => ({ nombre, tipo, aplicaProveedor });

test('el pago a proveedor pide el proveedor; el depósito, a quién fue', () => {
  assert.equal(pideProveedor(c('Pago proveedor')), true);
  assert.equal(pideDestinoDeposito(c('Pago proveedor')), false);
  assert.equal(pideProveedor(c('Depósito en el banco')), false);
  assert.equal(pideDestinoDeposito(c('Depósito en el banco')), true);
});

test('sin la marca, sin concepto o en un ingreso no se pide nada', () => {
  for (const x of [undefined, null, c('Otro egreso', false), c('Depósito', false), c('Pago proveedor', true, 'ingreso')]) {
    assert.equal(pideProveedor(x), false);
    assert.equal(pideDestinoDeposito(x), false);
  }
});

test('depósito con o sin tilde', () => {
  assert.equal(esDeposito('DEPÓSITO'), true);
  assert.equal(esDeposito('deposito banco'), true);
  assert.equal(esDeposito('Retiro'), false);
});
