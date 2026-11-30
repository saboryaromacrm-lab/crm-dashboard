/**
 * DEL ESTADO DE CUENTA A CUENTAS DISPONIBLES (30/11/2026, pedido del dueño:
 * «un botón para mandar un importe o el saldo completo a cuentas disponibles
 * desde ahí»).
 *
 * Arma lo que el alta de la cuenta disponible trae cargado: el proveedor, lo
 * que falta mandarle y la última cuenta bancaria que usó. Lo que ya está en
 * cuentas disponibles ABIERTAS se descuenta: esa plata ya está pedida y
 * mandarla otra vez sería cobrarles a los clientes dos veces lo mismo.
 * El importe queda editable en el alta: se manda todo o una parte.
 *
 * `filas`: todas las cuentas disponibles del proveedor, como las da la API
 * (`estado`, `falta`, `fecha`, `cuentaId`, `titular`, `cbuAlias`).
 */
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function cuentaDesdeSaldo(proveedorId, saldo, filas = []) {
  const enCuentas = r2(filas.filter((c) => c.estado === 'abierta').reduce((a, c) => a + (Number(c.falta) || 0), 0));
  const ultima = [...filas].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || b.id - a.id)[0];
  return {
    proveedorId,
    saldo: r2(saldo),
    enCuentas,
    importe: Math.max(0, r2(saldo - enCuentas)),
    cuentaId: ultima?.cuentaId ?? null,
    titular: ultima?.titular ?? '',
    cbuAlias: ultima?.cbuAlias ?? '',
  };
}
