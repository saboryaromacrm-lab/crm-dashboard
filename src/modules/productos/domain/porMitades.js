/**
 * EL PAPEL «POR MITADES» QUE PARTE EL PRECIO (28/11/2026, caso Argendiet).
 *
 * Un proveedor mitad y mitad puede partir la compra de dos maneras:
 *   · LA CANTIDAD (Kony, Angiola, Cuarto Creciente): cada papel trae la mitad
 *     de las unidades al precio entero. Es lo que el alta ya entendía.
 *   · EL PRECIO (Argendiet): la factura A trae TODAS las unidades a precio de
 *     lista con una bonificación general del 50 %, y la otra mitad de la plata
 *     va en un remito sin factura por el mismo importe.
 *
 * El 22/10/2026 la segunda forma se cargó con un producto inventado («parte en
 * remito argendiet», 1 unidad a $603.978,50) para la mitad sin factura: la
 * deuda quedó bien, pero dejó una unidad fantasma en el stock. Partir las
 * cantidades a mano tampoco sirve: 1 unidad no se parte en dos.
 *
 * La forma que cierra siempre es cargar los dos papeles TAL CUAL vienen:
 *   · esa bonificación no es un descuento: es la parte que va en la otra
 *     mitad. El costo del producto se compara SIN ella (si no, alguien tilda
 *     «trasladar» y la góndola baja a la mitad);
 *   · las unidades entran una sola vez, con el primero de los dos papeles que
 *     se carga. El segundo suma su deuda y no mueve el stock.
 */

/** Medio punto de tolerancia: el proveedor redondea la bonificación a su modo. */
const TOLERANCIA = 0.5;

/** ¿Este tipo de papel puede ser una mitad? La factura A y la liquidación; B y C no (traen el IVA adentro). */
const esMitad = (tipo, letra) => tipo === 'liquidacion' || (tipo === 'factura' && (letra ?? 'A') === 'A');

/**
 * La bonificación general que trae un papel que parte el PRECIO: lo que NO va
 * en él. La factura deja afuera el «% sin factura»; la liquidación, el resto.
 * null si el proveedor no trabaja mitad y mitad.
 */
export function bonifDeLaMitad(tipo, porcSinFactura) {
  const psf = Number(porcSinFactura) || 0;
  if (!(psf > 0 && psf < 100)) return null;
  return tipo === 'liquidacion' ? 100 - psf : psf;
}

/**
 * ¿El papel parte el precio? Proveedor mitad y mitad (y no de «factura a fin
 * de mes»), papel que puede ser una mitad, y bonificación general igual a la
 * parte que va en la otra mitad.
 */
export function esPapelPorMitades({ tipo, letra, porcSinFactura, facturaMensual, bonifPct }) {
  if (facturaMensual || !esMitad(tipo, letra)) return false;
  const esperada = bonifDeLaMitad(tipo, porcSinFactura);
  const b = Number(bonifPct) || 0;
  return esperada != null && b > 0 && Math.abs(b - esperada) < TOLERANCIA;
}

/** La bonificación que le toca al papel que se carga, dada la de su otra mitad: entre las dos cubren el 100 %. */
export function bonifComplementaria(bonifOtra) {
  const b = Number(bonifOtra) || 0;
  return b > 0 && b < 100 ? Math.round((100 - b) * 100) / 100 : null;
}

/** La nota que queda en las observaciones del papel que no mueve el stock. */
export function notaSinStock(etiquetaOtra) {
  return `Papel por mitades: no suma stock, las unidades entraron con ${etiquetaOtra}.`;
}
