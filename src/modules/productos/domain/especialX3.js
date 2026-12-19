/**
 * LA LISTA ESPECIAL X3 (15/12/2026, pedido de Lucas: «todo enfocado en esa
 * lista, le voy a empezar a dar manija»). Cuentas puras, sin red: cuál es la
 * lista, qué productos tiene y cómo queda cada precio contra la góndola y la
 * Mayorista. Las usan la pantalla Ventas › ESPECIAL X3 y la ventana de agregar.
 */

export const NOMBRE_X3 = 'ESPECIAL X3';

export const norm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();

/** La lista ESPECIAL X3 activa (por nombre, sin mayúsculas ni acentos), o null. */
export function buscarListaX3(listas = []) {
  /* Si hubiera dos con el mismo nombre, siempre la misma: la de mejor orden. */
  return [...listas]
    .filter((l) => l.activa !== false && norm(l.nombre) === norm(NOMBRE_X3))
    .sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0) || a.id - b.id)[0] ?? null;
}

/** La X3 es «llevando varias»: con menos de 2 unidades sería un precio más barato para cualquiera. */
export const MINIMO_X3 = 2;

/**
 * La fila Mayorista de un producto: entre sus listas de modalidad Mayorista,
 * la de mejor orden (la que gana en la caja). `listas`: el catálogo de listas.
 */
export function crearFilaMayorista(listas = []) {
  const may = new Map(listas.filter((l) => l.activa !== false && norm(l.modalidad).includes('mayorista')).map((l) => [l.id, l]));
  return (p) => (p?.listas ?? [])
    .filter((l) => may.has(l.listaId))
    .sort((a, b) => (Number(may.get(a.listaId)?.orden) || 0) - (Number(may.get(b.listaId)?.orden) || 0))[0] ?? null;
}

const precio = (fila) => {
  const v = Number(fila?.precioFinalUnitario);
  return fila && Number.isFinite(v) && v > 0 ? v : null;
};

/**
 * Los productos que están en la X3, cada uno con los tres precios con IVA (los
 * mismos que cobra la caja) y sus avisos:
 *  · `nuncaAplica`: la X3 no es más barata que la góndola, la caja no la usa;
 *  · `bajoMayorista`: el que lleva 3 paga menos que el que lleva el bulto.
 */
export function filasX3(productos = [], { x3Id, baseId, filaMayorista }) {
  if (!x3Id) return [];
  const out = [];
  for (const p of productos) {
    const fx = (p.listas ?? []).find((l) => l.listaId === x3Id);
    if (!fx) continue;
    const fb = (p.listas ?? []).find((l) => l.listaId === baseId) ?? null;
    const fm = filaMayorista ? filaMayorista(p) : null;
    const gondola = precio(fb);
    const x3 = precio(fx);
    const mayorista = precio(fm);
    out.push({
      productoId: p.id,
      nombre: p.nombre || '',
      marca: p.marca || '',
      estado: p.estado || 'activo',
      tipo: p.tipo,
      etiquetaMarca: p.etiquetaMarca ?? null,
      etiquetaNombre: p.etiquetaNombre ?? null,
      modoPrecio: fx.modoPrecio,
      markup: fx.modoPrecio === 'precio' ? null : Number(fx.markup),
      minimo: Number(fx.unidadesMinimas) || 0,
      gondola,
      x3,
      mayorista,
      mayoristaDesde: fm ? Number(fm.unidadesMinimas) || 0 : null,
      ahorro: gondola && x3 != null ? ((gondola - x3) / gondola) * 100 : null,
      nuncaAplica: gondola != null && x3 != null && x3 >= gondola - 0.005,
      bajoMayorista: mayorista != null && x3 != null && x3 < mayorista - 0.005,
      sinPrecio: x3 == null,
      /* Sin góndola, la caja toma la última lista (la X3) como mostrador: se cobra desde 1 u. */
      sinBase: gondola == null,
    });
  }
  return out.sort((a, b) => a.marca.localeCompare(b.marca, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
}

/** Lo que dice el cartel: el texto guardado para el cartel si lo hay (vacío = no imprimir), si no el del producto. */
export const textoCartelMarca = (f) => (f.etiquetaMarca == null ? f.marca : f.etiquetaMarca);
export const textoCartelNombre = (f) => (f.etiquetaNombre == null ? f.nombre : f.etiquetaNombre);

/**
 * LAS MARCAS CONTRA LA X3 (19/12/2026, Lucas: «quiero una parte donde me diga
 * las marcas que tienen ya lista X3 y las que no, así puedo guiarme mejor»).
 * Por marca, de sus productos vendibles (no archivados, no granel, de Sabor y
 * Aroma): cuántos tienen precio Mayorista, cuántos de esos ya están en la X3 y
 * cuántos faltan. El estado:
 *  · 'completa': todos los que tienen Mayorista ya están en la X3;
 *  · 'parcial': algunos sí y otros no;
 *  · 'sin': tiene productos con Mayorista y ninguno en la X3;
 *  · 'soloX3': está en la X3 pero ningún producto suyo tiene Mayorista.
 * `vendible(p)`: el filtro de quién cuenta (por defecto, todos los no archivados).
 */
export function marcasX3(productos = [], { x3Id, filaMayorista, vendible = () => true }) {
  const m = new Map();
  for (const p of productos) {
    if (!p?.marca || (p.estado || 'activo') === 'archivado' || p.tipo === 'granel' || !vendible(p)) continue;
    const conMay = !!(filaMayorista && filaMayorista(p));
    const enX3 = !!x3Id && (p.listas ?? []).some((l) => l.listaId === x3Id);
    if (!conMay && !enX3) continue;
    if (!m.has(p.marca)) m.set(p.marca, { marca: p.marca, conMayorista: 0, enX3: 0, mayoristaEnX3: 0, faltanIds: [] });
    const r = m.get(p.marca);
    if (conMay) r.conMayorista += 1;
    if (enX3) r.enX3 += 1;
    if (conMay && enX3) r.mayoristaEnX3 += 1;
    if (conMay && !enX3) r.faltanIds.push(p.id);
  }
  return [...m.values()].map((r) => {
    const faltan = r.faltanIds.length;
    const estado = !r.conMayorista ? 'soloX3' : !faltan ? 'completa' : r.enX3 ? 'parcial' : 'sin';
    return { ...r, faltan, estado, avance: r.conMayorista ? r.mayoristaEnX3 / r.conMayorista : null };
  }).sort((a, b) => b.faltan - a.faltan || b.conMayorista - a.conMayorista || a.marca.localeCompare(b.marca, 'es'));
}
