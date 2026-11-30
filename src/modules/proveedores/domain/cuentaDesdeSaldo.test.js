import test from 'node:test';
import assert from 'node:assert/strict';
import { cuentaDesdeSaldo } from './cuentaDesdeSaldo.js';

const cuenta = (x) => ({ estado: 'cubierta', falta: 0, ...x });

test('San Lucas: sin cuentas abiertas, se propone el saldo completo y la última cuenta que usó', () => {
  const r = cuentaDesdeSaldo(144, 715679.75, [
    cuenta({ id: 30, fecha: '2026-10-17', cuentaId: 26, titular: 'ESTEBAN GIDEKEL', cbuAlias: 'CARDO.PERNO.PUERTO' }),
    cuenta({ id: 52, fecha: '2026-11-25', cuentaId: 36, titular: 'JORGE HECTOR ALCIDES / BRIZZIO', cbuAlias: 'TARTA.CACTUS.PAGINA' }),
    cuenta({ id: 31, fecha: '2026-10-19', cuentaId: 27, titular: 'MEDIADOR SRL', cbuAlias: 'MEDIADORSRL' }),
  ]);
  assert.deepEqual(r, {
    proveedorId: 144, saldo: 715679.75, enCuentas: 0, importe: 715679.75,
    cuentaId: 36, titular: 'JORGE HECTOR ALCIDES / BRIZZIO', cbuAlias: 'TARTA.CACTUS.PAGINA',
  });
});

test('lo que ya está pedido en cuentas abiertas se descuenta del saldo', () => {
  const r = cuentaDesdeSaldo(7, 1000000, [
    cuenta({ id: 1, fecha: '2026-11-01', estado: 'abierta', falta: 300000.5, cuentaId: 5 }),
    cuenta({ id: 2, fecha: '2026-11-02', estado: 'cortada', falta: 90000, cuentaId: 6 }),
  ]);
  assert.equal(r.enCuentas, 300000.5);
  assert.equal(r.importe, 699999.5);
  assert.equal(r.cuentaId, 6);
});

test('si las cuentas abiertas ya cubren el saldo, no queda nada por mandar', () => {
  const r = cuentaDesdeSaldo(7, 500000, [cuenta({ id: 1, fecha: '2026-11-01', estado: 'abierta', falta: 800000, cuentaId: 5 })]);
  assert.equal(r.importe, 0);
});

test('proveedor que nunca tuvo cuenta disponible: solo el saldo, sin cuenta bancaria', () => {
  const r = cuentaDesdeSaldo(9, 250000);
  assert.deepEqual(r, { proveedorId: 9, saldo: 250000, enCuentas: 0, importe: 250000, cuentaId: null, titular: '', cbuAlias: '' });
});

test('dos cuentas del mismo día: gana la que se creó última', () => {
  const r = cuentaDesdeSaldo(9, 100, [
    cuenta({ id: 4, fecha: '2026-11-20', cuentaId: 1 }),
    cuenta({ id: 9, fecha: '2026-11-20', cuentaId: 2 }),
  ]);
  assert.equal(r.cuentaId, 2);
});
