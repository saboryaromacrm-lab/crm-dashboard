/**
 * EL PROVEEDOR ES OBLIGATORIO (29/12/2026, pedido del dueño): un concepto que
 * «se aplica a un proveedor» no se registra suelto. La misma regla que
 * `exigirProveedor` del servidor, para la caja de los locales y el Cash Flow.
 */

/** Un concepto de depósito (16/10/2026): se reconoce por el nombre, igual que en el servidor (`esConceptoDeposito`). */
export const esDeposito = (nombre) => String(nombre ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes('deposito');

/** ¿Hay que elegir el proveedor sí o sí? */
export const pideProveedor = (c) => c?.tipo === 'egreso' && !!c.aplicaProveedor && !esDeposito(c.nombre);

/** ¿Hay que decir a quién fue el depósito (un proveedor o una cuenta nuestra)? */
export const pideDestinoDeposito = (c) => c?.tipo === 'egreso' && !!c.aplicaProveedor && esDeposito(c.nombre);
