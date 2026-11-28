/**
 * EL DESCUENTO DEL PAPEL Y EL COSTO DEL PRODUCTO: MANDA LO QUE SE PAGA (28/11/2026).
 *
 * Un proveedor puede escribir el mismo precio de dos maneras. Kony, en la
 * factura A, cobra la mermelada a $4.504,15 sin descuento; en la liquidación
 * de la misma compra, a $5.299 con 15 %. Es la misma plata. El impacto
 * comparaba LISTA contra LISTA y el descuento solo viajaba si alguien tildaba
 * «trasladar»: la liquidación pisó el costo con los $5.299 pelados y la
 * góndola subió 17,65 % sin que Kony aumentara nada (16 productos).
 *
 * Hay dos lecturas de un renglón cuyo descuento no es el del producto:
 *   · TRASLADAR: el producto queda como el papel (su lista y su descuento) y
 *     el costo es lo que se pagó. Se compara NETO contra NETO.
 *   · NO TRASLADAR: el descuento es una promo de esta vez y no baja el costo;
 *     el producto conserva el suyo. Se compara lista contra lista.
 *
 * De entrada va la lectura que MENOS mueve el costo:
 *   · neto igual al que ya tenía (Kony): trasladar, y no cambia nada;
 *   · misma lista con un descuento nuevo (una promo): no trasladar, como
 *     pidió el dueño el 26/9 («bajar la góndola por una promo es una decisión»);
 *   · el papel trae MENOS descuento que el producto, o el producto no tenía
 *     costo: trasladar, porque si no el costo queda por debajo de lo pagado.
 * Quien carga puede cambiarla con el tilde; la fila avisa cuando lo elegido
 * deja el costo lejos de lo que se pagó.
 */
const TOLERANCIA = 0.005; // medio punto: no vale molestar por un redondeo

const cambia = (antes, despues) => antes != null && despues > 0
  && Math.abs(despues - antes) >= 0.005
  && (antes <= 0 || Math.abs(despues / antes - 1) >= TOLERANCIA);

/**
 * `listaPapel` y `listaFormato`: $ por unidad (o kg), de lista, sin IVA.
 * `descPapel`: el efectivo del renglón (con la bonificación general).
 * `descFormato`: el efectivo que tiene hoy el producto con este proveedor.
 * `listaFormato` null: el producto todavía no tiene formato con este proveedor.
 */
export function lecturasDelCosto({ listaPapel, descPapel, listaFormato, descFormato }) {
  const lp = Number(listaPapel) || 0;
  const dp = Number(descPapel) || 0;
  const lf = listaFormato == null ? null : Number(listaFormato) || 0;
  const df = Number(descFormato) || 0;
  const netoPapel = lp * (1 - dp / 100);
  const netoFormato = lf == null ? null : lf * (1 - df / 100);
  const descDistinto = lf != null && Math.abs(dp - df) >= 0.05;
  const cambiaLista = cambia(lf, lp);
  const cambiaNeto = cambia(netoFormato, netoPapel);

  let trasladoSugerido = false;
  if (descDistinto) {
    if (dp < df || !(lf > 0) || !(netoFormato > 0)) trasladoSugerido = true;
    else if (lp > 0) trasladoSugerido = Math.abs(netoPapel / netoFormato - 1) + TOLERANCIA < Math.abs(lp / lf - 1);
  }

  return {
    netoPapel,
    netoFormato,
    descDistinto,
    cambiaLista,
    cambiaNeto,
    variacionLista: cambiaLista && lf > 0 ? (lp / lf - 1) * 100 : null,
    variacionNeta: cambiaNeto && netoFormato > 0 ? (netoPapel / netoFormato - 1) * 100 : null,
    trasladoSugerido,
  };
}

/**
 * Lo que queda de costo neto en el producto según se traslade o no, contra lo
 * que se pagó. `actualizaCosto`: si el costo del papel viaja (puede no viajar:
 * el producto queda como estaba).
 * Devuelve { queda, pagado, desvio } con el desvío en % (null si no hay con qué comparar).
 */
export function costoQueQueda({ listaPapel, descPapel, listaFormato, descFormato, traslada, actualizaCosto }) {
  const lp = Number(listaPapel) || 0;
  const pagado = lp * (1 - (Number(descPapel) || 0) / 100);
  const lf = listaFormato == null ? null : Number(listaFormato) || 0;
  const df = Number(descFormato) || 0;
  const comoEstaba = (lf ?? 0) * (1 - df / 100);
  const queda = !actualizaCosto && lf != null ? comoEstaba
    : traslada ? pagado : lp * (1 - df / 100);
  const desvio = pagado > 0 && queda > 0 ? (queda / pagado - 1) * 100 : null;
  return { queda, pagado, desvio };
}
