/**
 * LA FECHA DE COBRO DE UN ECHEQ (26/12/2026, pedido del dueño): los días de la
 * ficha corren desde la FECHA DE LA FACTURA, no desde el día en que se hace el
 * echeq —igual que el pendiente que nace con ella—. Con varias facturas manda
 * la más vieja, así ninguna se paga fuera de plazo. Sin facturas (a cuenta)
 * corre desde la emisión. Un echeq no se puede debitar antes de hacerse: si el
 * plazo ya venció, la fecha es la de emisión.
 */

/* Días de calendario en UTC: sin horas ni husos que corran el día. */
const DIA = 86_400_000;
const sumarDias = (dia, n) => new Date(Date.parse(dia) + n * DIA).toISOString().slice(0, 10);

/** El día (AAAA-MM-DD) de la factura más vieja, o '' si no hay ninguna. */
export const facturaMasVieja = (docs) => (docs ?? [])
  .map((d) => String(d.fecha ?? '').slice(0, 10)).filter(Boolean).sort()[0] ?? '';

/** Desde `base`, a `dias`, sin quedar antes de `emision`. `vencio`: el día en que se cumplió, si ya pasó. */
export function cobroSugerido(base, dias, emision) {
  const fecha = sumarDias(base, dias);
  return fecha < emision ? { fecha: emision, vencio: fecha } : { fecha, vencio: '' };
}

/** De cuántos días es `cobro` contando desde `base` (0 = el mismo día). */
export const plazoDe = (base, cobro) => Math.round((Date.parse(cobro) - Date.parse(base)) / DIA);

/**
 * LA CALCULADORA DE DÍAS (27/10/2026, pedido del dueño) de la ventana del
 * echeq: factura más vieja (`desde`; sin facturas, la emisión) + plazo = fecha
 * de cobro. Cambiar el plazo mueve el cobro; tocar el cobro recalcula el plazo.
 */
export function conPlazo(f, patch) {
  const n = { ...f, ...patch };
  if (!n.fechaEmision) return n;
  const base = n.desde || n.fechaEmision;
  if ('fechaVenc' in patch) return { ...n, plazo: n.fechaVenc ? String(plazoDe(base, n.fechaVenc)) : '' };
  return n.plazo !== '' && Number(n.plazo) >= 0
    ? { ...n, fechaVenc: cobroSugerido(base, Number(n.plazo), n.fechaEmision).fecha } : n;
}
