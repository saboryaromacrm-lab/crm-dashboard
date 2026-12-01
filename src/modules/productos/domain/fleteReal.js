/**
 * EL FLETE REAL CONTRA EL CARGADO (30/11/2026, pedido del dueño: «abajo del flete %,
 * cuánto tiene que rondar»). El real lo da la API (`/comprobantes/flete-real/:id`):
 * lo pagado al transporte contra lo que trajo, con IVA. Acá se lee contra el flete %
 * del formato: a más de 1 punto se avisa, el mismo margen que Gastos › Fletes.
 */
export const TOLERANCIA_FLETE = 1;

/** `{ puntos, lejos }` (puntos > 0: el formato carga de más), o null si no hay % real. */
export function desvioDelFlete(cargado, real) {
  if (real?.pctReal == null) return null;
  const puntos = Math.round(((Number(cargado) || 0) - real.pctReal) * 10) / 10;
  return { puntos, lejos: Math.abs(puntos) > TOLERANCIA_FLETE };
}
