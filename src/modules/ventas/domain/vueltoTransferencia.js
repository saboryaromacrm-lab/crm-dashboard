/**
 * VUELTO EN EFECTIVO DE UNA TRANSFERENCIA (0258, 10/12/2026, pedido de Lucas).
 * ============================================================================
 * El cliente ya transfirió MÁS que lo que paga (le dijeron otro total, mandó de
 * más) y la caja le devuelve la diferencia en efectivo. El renglón de la
 * transferencia sigue pagando su parte de la venta (`importe`), y aparte dice
 * cuánto transfirió de verdad (`transfirio`, lo que figura en el comprobante):
 * la diferencia es el vuelto, que sale del cajón.
 *
 * El servidor recibe `vuelto` y lo vuelve a validar: lo transferido completo va
 * a la cuenta disponible (y es lo que se espera en Mercado Pago), y el vuelto
 * queda como un egreso del turno atado a la venta.
 */
export const MEDIOS_CON_VUELTO = ['transferencia', 'transferencia_proveedor'];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** ¿Este renglón puede llevar vuelto? Solo una transferencia: el cliente decide cuánto manda. */
export const admiteVuelto = (x) => MEDIOS_CON_VUELTO.includes(x?.medio);

/** El vuelto del renglón: lo transferido menos lo que paga de la venta (0 si no aplica o no alcanza). */
export function vueltoDeFila(x) {
  if (!admiteVuelto(x) || !x.conVuelto || x.transfirio === '' || x.transfirio == null) return 0;
  return Math.max(0, r2(Number(x.transfirio) - Number(x.importe)));
}

/** Lo que el cliente transfirió por el renglón: con vuelto, lo del comprobante; si no, su importe. */
export const transferidoDeFila = (x) => r2((Number(x?.importe) || 0) + vueltoDeFila(x));

/** Todo el efectivo que sale del cajón por vueltos de transferencias. */
export const totalVueltos = (pagos) => r2((pagos ?? []).reduce((a, x) => a + vueltoDeFila(x), 0));

/** Por qué el renglón con «transfirió de más» todavía no se puede cobrar, o null. */
export function errorVueltoFila(x) {
  if (!admiteVuelto(x) || !x.conVuelto) return null;
  if (x.transfirio === '' || x.transfirio == null || !(Number(x.transfirio) > 0)) {
    return 'Cargá cuánto transfirió el cliente (lo que dice su comprobante).';
  }
  if (!(Number(x.importe) > 0)) return 'Cargá en el importe lo que la transferencia paga de esta venta.';
  if (r2(Number(x.transfirio)) <= r2(Number(x.importe)) + 0.009) {
    return 'Lo transferido tiene que ser más que lo que paga de la venta: si no transfirió de más, no hay vuelto.';
  }
  return null;
}

/** Lo que viaja a la API por un renglón: `{ vuelto }` solo si hay. */
export const vueltoParaEnviar = (x) => {
  const v = vueltoDeFila(x);
  return v > 0 ? { vuelto: v } : {};
};
