/**
 * EL IMPACTO DE UNA OFERTA — para el cliente y para el negocio (3/12/2026,
 * pedido del dueño: «al aplicar un descuento que me salga la rentabilidad real
 * con dicho descuento… el impacto real tanto para mí como para el cliente, en
 * todas las mecánicas»).
 *
 * El descuento lo calcula EL MOTOR (`resolverOfertas`), no una copia de sus
 * reglas: lo que se mide acá es exactamente lo que va a cobrar la caja.
 *
 * LA RENTABILIDAD ES LA DE MÉTRICAS: venta SIN IVA contra el costo REAL (el que
 * se congela en el renglón al vender, con la parte sin factura entera; viene de
 * GET /ofertas/costos). Margen = ganancia ÷ venta sin IVA; markup = ganancia ÷
 * costo. Lo que el cliente ahorra es con IVA: una parte sale de la ganancia y
 * el resto es IVA que deja de cobrarse (no era plata del negocio).
 */
import { alcanzaRenglon, estadoOferta, resolverOfertas } from './ofertas.js';
import { totalesTicket } from './pos.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pct = (parte, base) => (base > 0 ? r2((parte / base) * 100) : null);
const entero = (n) => Number.isInteger(n);

/**
 * Qué le falta a la oferta para poder medirla (null = nada). Mismas reglas que
 * valida la API al guardar (REGLAS_TIPO): sin esto un 3×2 con los casilleros
 * vacíos dividía por cero y la vista previa decía «ahorra $0».
 */
export function faltaParaMedir(o) {
  const pctOk = o.porcentaje > 0 && o.porcentaje <= 100;
  switch (o.tipo) {
    case 'porcentaje':
    case 'segunda_unidad':
      return pctOk ? null : 'Poné el porcentaje de descuento (más de 0 y hasta 100).';
    case 'precio_fijo':
      return o.precio > 0 ? null : 'Poné el precio de oferta.';
    case 'nxm':
      if (entero(o.lleva) && entero(o.paga) && o.lleva >= 2 && o.paga > o.lleva) {
        // «Paga» son UNIDADES: poner ahí un precio (10 y 19000) es el error típico.
        return `«Paga» son unidades, no pesos: llevando ${o.lleva}, se pagan menos de ${o.lleva} (3 y 2 es un 3×2). `
          + `Si querés «${o.lleva} por $${o.paga.toLocaleString('es-AR')}», elegí la mecánica «Pack: N por $X».`;
      }
      return entero(o.lleva) && entero(o.paga) && o.lleva >= 2 && o.paga >= 1 && o.paga < o.lleva
        ? null : 'Completá «Llevando» y «Paga», con Llevando más grande que Paga (3 y 2 es un 3×2).';
    case 'pack':
      return entero(o.lleva) && o.lleva >= 2 && o.precio > 0 ? null : 'Completá las unidades del pack (2 o más) y su precio.';
    case 'combo':
      return (o.componentes?.length ?? 0) >= 2 && o.precio > 0 ? null : 'Agregá al menos dos productos al combo y poné su precio.';
    case 'ticket':
      return pctOk && o.montoMinimo > 0 ? null : 'Completá el porcentaje y desde qué monto de ticket corre.';
    case 'cantidad':
      if (!(entero(o.lleva) && o.lleva >= 2)) return 'Poné desde cuántas unidades (2 o más).';
      return o.precio > 0 || pctOk ? null : 'Elegí dónde cae el precio entre el minorista y el mayorista, o escribí el precio a mano.';
    default:
      return null;
  }
}

/** Las unidades justas para que la mecánica dispare (2ª unidad → 2, 3×2 → 3, pack de 6 → 6). */
export const unidadesQueDisparan = (o) => (o.tipo === 'nxm' || o.tipo === 'pack' || o.tipo === 'cantidad' ? o.lleva : o.tipo === 'segunda_unidad' ? 2 : 1);

/**
 * La oferta lista para simular: QUÉ HACE la mecánica, no dónde ni cuándo. Se
 * neutralizan vigencia, días, sucursales y listas (los renglones de ejemplo no
 * tienen lista: sin esto una oferta acotada «no descontaría nada» justo donde
 * se la está revisando).
 */
const simulable = (o) => ({ ...o, id: -1, activa: true, desde: null, hasta: null, dias: '', sucursales: '', listas: '' });

/**
 * EL PRECIO CON EL QUE SE MIDE: el de la lista elegida (la oferta puede correr
 * solo sobre Mayorista 1, y medirla con el de mostrador mentiría). `listaId`
 * null = la lista base, la de `it.precio`. null si el artículo no se vende en
 * esa lista. `minimas` = las unidades que la habilitan.
 */
export function precioEnLista(it, listaId) {
  const filas = it.precios ?? [];
  if (listaId == null) {
    if (!(Number(it.precio) > 0)) return null;
    const base = filas.find((f) => Math.abs(f.precio - it.precio) < 1e-9);
    return { listaId: base?.listaId ?? null, precio: Number(it.precio), minimas: Number(base?.unidadesMinimas) || 0 };
  }
  const f = filas.find((x) => x.listaId === listaId);
  return f && f.precio > 0 ? { listaId, precio: Number(f.precio), minimas: Number(f.unidadesMinimas) || 0 } : null;
}

/**
 * Las unidades del ejemplo: las que disparan la mecánica, y si la lista pide un
 * mínimo (mayorista: 12 u), las suficientes para habilitarla, en grupos
 * completos de la mecánica.
 */
export function unidadesDelEjemplo(o, minimas = 0) {
  const n = unidadesQueDisparan(o);
  return minimas > n ? Math.ceil(minimas / n) * n : n;
}

const renglonDe = (it, cantidad, costos, lp) => ({
  key: it.key, productoId: it.productoId, presentacionId: it.presentacionId ?? null,
  marcaId: it.marcaId, categoriaId: it.categoriaId, etiquetas: it.etiquetas ?? [],
  nombre: it.nombre, unidad: it.unidad ?? 'u', cantidad, precioUnitario: lp ? lp.precio : Number(it.precio) || 0, descuento: 0,
  iva: it.iva, listaId: lp?.listaId ?? null, costo: costos?.[it.key] ?? null,
});

/**
 * Mide renglones con su descuento (Map key → {descuento} en NETO, como lo da
 * el motor). `negocio` es null si algún renglón no tiene costo: un margen a
 * medias sería un número inventado.
 */
export function medirImpacto(renglones, descuentos) {
  let costo = 0; let unidades = 0;
  const sinCosto = [];
  /* Con la MISMA cuenta de la caja (`totalesTicket`: neto e IVA redondeados por
   * renglón y sumados): lo que dice la vista es lo que cobra, al centavo. */
  const ticket = (conOferta) => totalesTicket(renglones.map((r) => ({
    cantidad: r.cantidad, precioUnitario: r.precioUnitario, descuento: 0, iva: r.iva,
    ofertaDescuento: conOferta ? (descuentos.get(r.key)?.descuento ?? 0) : 0,
  })));
  const { neto: ventaAntes, total: antes } = ticket(false);
  const { neto: ventaDespues, total: despues } = ticket(true);
  for (const r of renglones) {
    unidades += r.cantidad;
    if (r.costo > 0) costo += r.cantidad * r.costo; else sinCosto.push(r.nombre);
  }
  const ahorro = antes - despues;
  const cliente = {
    antes: r2(antes), despues: r2(despues), ahorro: r2(ahorro), ahorroPct: pct(ahorro, antes), unidades,
    unidadAntes: unidades > 0 ? r2(antes / unidades) : null, unidadDespues: unidades > 0 ? r2(despues / unidades) : null,
  };
  if (sinCosto.length) return { cliente, negocio: null, sinCosto };
  const ganAntes = ventaAntes - costo;
  const ganDespues = ventaDespues - costo;
  const resigna = ventaAntes - ventaDespues;
  return {
    cliente,
    sinCosto,
    negocio: {
      ventaAntes: r2(ventaAntes), ventaDespues: r2(ventaDespues), costo: r2(costo),
      ganAntes: r2(ganAntes), ganDespues: r2(ganDespues),
      margenAntes: pct(ganAntes, ventaAntes), margenDespues: pct(ganDespues, ventaDespues),
      markupAntes: pct(ganAntes, costo), markupDespues: pct(ganDespues, costo),
      /** La ganancia que se deja: el descuento sin IVA. */
      resigna: r2(resigna),
      /** El resto de lo que ahorra el cliente: IVA que deja de cobrarse. */
      ivaNoCobrado: r2(ahorro - resigna),
      /** Cuántas veces más hay que vender para ganar lo mismo que sin oferta (null si no gana). */
      vecesMas: ganAntes > 0 && ganDespues > 0 ? r2(ganAntes / ganDespues) : null,
      aPerdida: ganDespues < -0.005,
    },
  };
}

/** Los medios con que vale una oferta; vacío = cualquiera. */
const mediosDe = (o) => String(o?.mediosPago ?? '').split(',').map((m) => m.trim()).filter(Boolean);
const conMedio = (o) => mediosDe(o).length > 0;

const correr = (renglones, oferta) => resolverOfertas(renglones, [simulable(oferta)], { ahora: new Date(), sucursalId: null, ticketAplicadaId: null });

/**
 * LAS OTRAS OFERTAS QUE PUEDEN COMPETIR: activas y no vencidas (las programadas
 * también: pueden coincidir). Se les neutralizan fechas, días y sucursales —si
 * coinciden, compiten— pero NO las listas: una promo solo de mostrador no le
 * compite a un renglón mayorista.
 */
export const competidorasDe = (ofertas, idPropia) => (ofertas ?? [])
  .filter((o) => o.id !== idPropia && o.tipo !== 'ticket' && estadoOferta(o).id !== 'vencida' && estadoOferta(o).id !== 'inactiva')
  .map((o) => ({ ...o, activa: true, desde: null, hasta: null, dias: '', sucursales: '' }));

/**
 * ¿LA PISA OTRA? En la caja cada renglón se queda con UNA oferta, la que más
 * descuenta, y los combos van primero. Si otra activa le gana en este artículo,
 * la nueva no corre ahí: el número de la vista previa no pasaría nunca.
 */
function quienGana(r, oferta, competidoras, idPropia) {
  // El combo no compite con un artículo suelto: necesita el conjunto entero en el ticket.
  const suyas = competidoras.filter((o) => o.tipo !== 'combo' && alcanzaRenglon(o, r));
  if (!suyas.length) return { pisada: null, compite: [] };
  /* EN EL ORDEN DE LA CAJA (por id): a igual descuento el motor se queda con la
   * primera. La nueva todavía no tiene id y va a quedar última; la que se está
   * editando conserva su lugar. */
  const propia = idPropia ?? Infinity;
  const ganadora = (lista) => {
    const todas = [...lista.map((o) => ({ o, orden: o.id })), { o: simulable(oferta), orden: propia }].sort((a, b) => a.orden - b.orden);
    const g = resolverOfertas([r], todas.map((x) => x.o), { ahora: new Date(), sucursalId: null, ticketAplicadaId: null }).get(r.key);
    return g && g.ofertaId !== -1 ? g : null;
  };
  const compite = [...new Set(suyas.map((o) => o.nombre))];   // las automáticas repiten nombre (una por local)
  const g = ganadora(suyas);
  if (!g) return { pisada: null, compite };
  /*
   * «SOLO EN EFECTIVO» (3/12/2026): la que pide un medio gana únicamente si el
   * cliente paga con él; si paga con otro, la caja la saca y entra la siguiente.
   * Si esta oferta no pide medio y la que le gana sí, la pisa A MEDIAS: con
   * otro medio corre esta (salvo que otra sin medio también le gane).
   */
  const laQueGana = suyas.find((o) => o.id === g.ofertaId);
  if (conMedio(laQueGana) && !conMedio(oferta)) {
    const sinMedio = ganadora(suyas.filter((o) => !conMedio(o)));
    if (!sinMedio) return { pisada: null, pisadaCon: { nombre: g.oferta, descuento: g.descuento, medios: mediosDe(laQueGana) }, compite };
    return { pisada: { nombre: sinMedio.oferta, descuento: sinMedio.descuento }, compite };
  }
  return { pisada: { nombre: g.oferta, descuento: g.descuento }, compite };
}

/**
 * Un artículo con las unidades del ejemplo, al precio de la lista elegida;
 * null si la oferta no le baja nada o el artículo no se vende en esa lista.
 */
export function simularArticulo(oferta, it, costos, { listaId = null, competidoras = [], idPropia = null } = {}) {
  const lp = precioEnLista(it, listaId);
  if (!lp) return null;
  const r = renglonDe(it, unidadesDelEjemplo(oferta, lp.minimas), costos, lp);
  const res = correr([r], oferta);
  if (!(res.get(r.key)?.descuento > 0)) return null;
  return { item: it, renglones: [r], ...medirImpacto([r], res), ...quienGana(r, oferta, competidoras, idPropia) };
}

/** Los artículos que la oferta alcanza (con algún precio: sin precio no se venden). */
export const articulosAlcanzados = (oferta, items) => items.filter((it) => (Number(it.precio) > 0 || (it.precios ?? []).length > 0) && alcanzaRenglon(oferta, {
  productoId: it.productoId, presentacionId: it.presentacionId ?? null, marcaId: it.marcaId,
  categoriaId: it.categoriaId, etiquetas: it.etiquetas ?? [],
}));

/**
 * Todos los artículos alcanzados, cada uno medido solo. Primero los que peor
 * quedan (a pérdida, menor margen); los sin costo al final. `noBajan` = los que
 * la oferta no toca (por ejemplo, ya salen menos que el precio de oferta).
 */
export function simularAlcance(oferta, items, costos, opts = {}) {
  const filas = [];
  let noBajan = 0; let sinPrecio = 0;
  for (const it of articulosAlcanzados(oferta, items)) {
    if (!precioEnLista(it, opts.listaId ?? null)) { sinPrecio += 1; continue; }
    const f = simularArticulo(oferta, it, costos, opts);
    if (f) filas.push(f); else noBajan += 1;
  }
  filas.sort((a, b) => {
    const ma = a.negocio?.margenDespues; const mb = b.negocio?.margenDespues;
    if (ma == null || mb == null) return ma == null ? (mb == null ? 0 : 1) : -1;
    return ma - mb;
  });
  return {
    filas, noBajan, sinPrecio,
    aPerdida: filas.filter((f) => f.negocio?.aPerdida).length,
    sinCosto: filas.filter((f) => !f.negocio).length,
    pisadas: filas.filter((f) => f.pisada).length,
    /** Los que pisa otra «solo con un medio»: con ese medio corre la otra; con otro, esta. */
    pisadasCon: filas.filter((f) => f.pisadaCon).length,
  };
}

/** El combo completo, una vez. null si falta un componente o el combo no baja nada. */
export function simularCombo(oferta, items, costos, { listaId = null } = {}) {
  const renglones = [];
  for (const c of oferta.componentes ?? []) {
    const it = items.find((i) => i.productoId === c.productoId && !i.presentacionId);
    const lp = it && precioEnLista(it, listaId);
    if (!lp) return null;
    renglones.push(renglonDe(it, c.cantidad, costos, lp));
  }
  const res = correr(renglones, oferta);
  if (![...res.values()].some((d) => d.descuento > 0)) return null;
  return { renglones, ...medirImpacto(renglones, res) };
}

/**
 * EL % AL TICKET no tiene artículo: se mide sobre un ticket del monto mínimo y,
 * para el negocio, con el margen real de lo vendido en los últimos 30 días.
 * El descuento sale entero de la ganancia: de cada $100 sin IVA que se venden,
 * el margen pasa de M a M − %.
 */
export function simularTicket(oferta, margen30) {
  const p = oferta.porcentaje / 100;
  const antes = oferta.montoMinimo;
  const cliente = { antes: r2(antes), despues: r2(antes * (1 - p)), ahorro: r2(antes * p), ahorroPct: oferta.porcentaje };
  if (margen30 == null) return { cliente, negocio: null };
  const m = margen30 / 100;
  return {
    cliente,
    negocio: {
      margenAntes: margen30,
      margenDespues: pct(m - p, 1 - p),
      cada100Antes: r2(m * 100),
      cada100Despues: r2((m - p) * 100),
      vecesMas: m > p ? r2(m / (m - p)) : null,
      aPerdida: m < p,
    },
  };
}
