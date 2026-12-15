/**
 * PROMO POR CANTIDAD — quién entra en el grupo (14/12/2026, pedido del dueño)
 * ============================================================================
 * «Coca-Cola desde 3 unidades, mezclando sabores, a $tanto». El grupo son
 * productos que se venden de a uno y salen lo MISMO en el mostrador: con
 * precios distintos, «3 o más a $X c/u» no tiene un X honesto y no entran.
 *
 * Al elegir el primero se proponen solos los del mismo precio y de la misma
 * marca o de algún proveedor en común; el que arma la promo destilda lo que no
 * va. El precio de la promo lo cotiza el servidor (`POST /ofertas/cantidad/precios`).
 */

/** Los que pueden estar en una promo por cantidad: de a uno (no granel ni paquetes) y con precio. */
export const vendiblePorUnidad = (it) => !!it && !it.presentacionId && it.tipo !== 'granel' && Number(it.precioFinal) > 0;

export const mismoPrecio = (a, b) => Math.abs((Number(a?.precioFinal) || 0) - (Number(b?.precioFinal) || 0)) < 0.005;

/** ¿Son «de la misma familia»? Misma marca, o algún proveedor en común. */
export const mismaFamilia = (a, b) =>
  (a.marcaId != null && a.marcaId === b.marcaId)
  || (a.proveedorIds ?? []).some((p) => (b.proveedorIds ?? []).includes(p));

/** Los que se proponen junto a `base`: mismo precio y misma familia, por nombre. */
export function grupoSugerido(base, items) {
  if (!vendiblePorUnidad(base)) return [];
  return items
    .filter((it) => vendiblePorUnidad(it) && it.productoId !== base.productoId && mismoPrecio(it, base) && mismaFamilia(it, base))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/**
 * Por qué a un producto del grupo no le corre la promo (`pc` = lo que cotizó el
 * servidor, `{ minorista, mayorista, promo }`; `promo` null = no le corre).
 */
export function porQueSinPromo(pc) {
  if (!pc) return 'no tiene precio de mostrador';
  if (!(pc.mayorista > 0) || pc.mayorista >= pc.minorista) return 'no tiene un precio mayorista más barato';
  return 'el precio de la promo no queda por debajo del minorista';
}

/** Por qué un producto no puede sumarse al grupo de `base`, o null si puede. */
export function motivoNoEntra(it, base) {
  if (!it || it.presentacionId) return 'Va el producto, no un paquete.';
  if (it.tipo === 'granel') return 'Se vende por kilo: la promo es por unidades.';
  if (!(Number(it.precioFinal) > 0)) return 'No tiene precio de mostrador.';
  if (base && !mismoPrecio(it, base)) return 'Tiene otro precio: en una promo por cantidad van productos que salen lo mismo.';
  return null;
}
