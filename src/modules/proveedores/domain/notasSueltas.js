/**
 * LAS NOTAS DE CRÉDITO SUELTAS AL PAGAR (16/12/2026, pedido del dueño: «que se
 * muestren las NC que tengo, así le aplico y me descuenta»).
 * ============================================================================
 * Una NC cargada sin decir qué factura ajusta baja el saldo del proveedor pero
 * ninguna factura. Al pagar se tildan y se aplican a las facturas tildadas: la
 * API le pone a cada una su factura (`aplicarNotas`), con las reglas del alta de
 * una nota. Por eso cada NC va ENTERA a UNA factura de su misma letra que
 * todavía deba al menos eso; se prueba de la factura más vieja a la más nueva,
 * igual que los fletes. La que no entra en ninguna queda en `sinLugar`.
 *
 * `docs`: los documentos tildados (`{ tipo, docId, tipoDoc, letra, saldo, fecha }`).
 * Devuelve `{ lineas: [{ nota, doc }], restantePorDoc: Map(clave → lo que le queda), sinLugar: [nota] }`.
 */

const EPS = 0.009;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const masViejoPrimero = (a, b) => new Date(a.fecha) - new Date(b.fecha) || a.id - b.id;

export function repartirNotas(notas, docs, clave) {
  const restantePorDoc = new Map(docs.map((d) => [clave(d), d.saldo]));
  const facturas = [...docs]
    .filter((d) => d.tipo === 'comprobante' && d.tipoDoc === 'factura')
    .sort((a, b) => new Date(a.fecha) - new Date(b.fecha) || a.docId - b.docId);
  const lineas = [];
  const sinLugar = [];
  for (const nota of [...notas].sort(masViejoPrimero)) {
    const doc = facturas.find((d) => d.letra === nota.letra && (restantePorDoc.get(clave(d)) ?? 0) - nota.total > -EPS);
    if (!doc) { sinLugar.push(nota); continue; }
    lineas.push({ nota, doc });
    restantePorDoc.set(clave(doc), r2(restantePorDoc.get(clave(doc)) - nota.total));
  }
  return { lineas, restantePorDoc, sinLugar };
}
