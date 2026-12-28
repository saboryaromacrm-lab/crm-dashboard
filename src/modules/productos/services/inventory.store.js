/**
 * INVENTORY STORE — cliente del backend (crm-api).
 * ============================================================================
 * Reemplaza al store localStorage: ahora los datos vienen de la API REST y las
 * mutaciones llaman a los endpoints y luego refrescan el snapshot (`/bootstrap/*`).
 *
 * Mantiene la MISMA interfaz que consumían paneles y modales:
 *   - `state.*` (arrays cargados desde la API) para lecturas sincrónicas,
 *   - métodos de mutación (ahora async, devuelven `{ok}`/`{ok:false,error}`),
 *   - helpers de lectura (costoNeto, cant, suma, cuentaProveedor, …).
 *
 * El contexto (sucursal/usuario activo) es del cliente y se persiste en
 * localStorage — no hay auth todavía.
 */
import { deSaborYAroma } from '../domain/exclusivoCoffit.js';
import { httpClient, HttpError } from '@core/services/httpClient.js';
import { leerClave, escribirClave, leerSesion } from '@core/auth/sesion.js';
import { num, fmtTam } from '../domain/format.js';
import { analizarBajos } from '../domain/bajosStock.js';
import { bultoDelProveedor, indiceDisponible } from '../domain/bulto.js';

const CTX_KEY = 'crm_inv_ctx';

let state = nuevoEstado();
let _loaded = false;
let _loading = false;
let _loadError = null;

/* ---------------- Reactividad (pub/sub para React) ---------------- */
let _version = 0;
const _listeners = new Set();
function emit() {
  _version += 1;
  _listeners.forEach((l) => l());
}
function subscribe(listener) {
  _listeners.add(listener);
  return () => _listeners.delete(listener);
}
function getVersion() { return _version; }

function _loadCtx() {
  return leerClave(CTX_KEY) || { sucursalId: null, usuarioId: null };
}
function _persistCtx() { escribirClave(CTX_KEY, state.ctx); }

function nuevoEstado() {
  return {
    sucursales: [], proveedores: [], usuarios: [], productos: [],
    stock: [], movimientos: [], transferencias: [], incidencias: [], comprobantes: [],
    /** `{ total, porProveedor }` que calcula la API; ver `cuentaProveedor`. */
    saldosProveedor: { total: 0, porProveedor: {} },
    // Preferencias que afectan el cálculo de precios (llegan en el bootstrap).
    configVentas: {},
    // Catálogo del formato de venta (modalidad › lista). Se necesita para
    // ofrecer "agregar lista" en el producto: la lista existe en el catálogo,
    // lo que se carga acá es el markup de ESE producto en ella.
    listasCatalogo: { modalidades: [], listas: [], reglasMarca: [] },
    // Catálogos del producto (marca, categoría › subcategoría, etiquetas). Son
    // chicos y estables: viajan enteros en el bootstrap y los desplegables del
    // modal filtran en memoria, sin una llamada por tecla.
    catalogos: { marcas: [], categorias: [], subcategorias: [], etiquetas: [] },
    // Cuántas facturas de papel esperan que alguien las cargue (para el globito
    // del menú). Es solo el número: la bandeja la pide su panel.
    lecturasPendientes: 0,
    // Lo que apura del vigía de fechas (vencidos sin procesar + vence en ≤7 días).
    vencimientosUrgentes: 0,
    // Bajos en stock de la Distribuidora (venta de 30 días + regla), para el globito; ver `refrescarBajos`.
    bajos: null,
    bajosCoffit: null,
    ctx: _loadCtx(),
  };
}

/* ---------------- Getters ---------------- */
const getProducto = (id) => state.productos.find((x) => x.id === id);
/* Las desactivadas (0143) no se ofrecen para elegir, pero el historial las sigue nombrando. */
const esActiva = (id) => state.sucursales.some((x) => x.id === id);
const getSucursal = (id) => state.sucursales.find((x) => x.id === id) ?? (state.sucursalesInactivas || []).find((x) => x.id === id);
const getProveedor = (id) => state.proveedores.find((x) => x.id === id);
const getUsuario = (id) => state.usuarios.find((x) => x.id === id);
function presDe(prod, presId) { return prod && prod.presentaciones ? prod.presentaciones.find((p) => p.id === presId) : null; }
function distribuidora() { return state.sucursales.find((s) => s.tipo === 'distribuidora'); }

function unidadDe(prod, presId) { return (prod.tipo === 'granel' && !presId) ? 'kg' : 'u'; }
function presLabel(prod, presId) {
  if (!presId) return prod.tipo === 'granel' ? 'Granel (kg)' : 'Unidad';
  const p = presDe(prod, presId);
  return p ? fmtTam(p.tamKg) : 'Paquete';
}
function fmtCant(prod, presId, cantidad) {
  if (unidadDe(prod, presId) === 'kg') return num(cantidad, 3) + ' kg';
  /* Sin redondear (27/9/2026): "16 u." cuando había 15,5 escondía justo el
   * decimal que no tenía que existir. Entero se ve entero; si quedó media
   * unidad de antes, se ve — es la pista para corregirla. */
  const n = Math.round((Number(cantidad) || 0) * 1000) / 1000;
  return (Number.isInteger(n) ? String(n) : num(n, 3)) + (presId ? ' paq.' : ' u.');
}

/* ---------------- Lecturas de stock (sobre el estado cargado) ---------------- */
function cant(productoId, sucursalId, presId, estado) {
  presId = presId || null;
  const e = state.stock.find((s) =>
    s.productoId === productoId && s.sucursalId === sucursalId && (s.presentacionId || null) === presId && s.estado === estado);
  return e ? e.cantidad : 0;
}
/**
 * STOCK A GRANEL SIN CONTROL (1/10/2026, Ventas › Configuración › Caja y cobro).
 * Con el control apagado, lo que es a granel —la madre y sus paquetes— se vende,
 * fracciona, transfiere y da de baja sin mirar si alcanza: las pantallas no
 * frenan ni avisan «no alcanza». Es la MISMA regla que aplica el servidor
 * (`granelLibre` en inventario.service), que es el que manda.
 */
function granelLibre() { return state.configVentas?.controlStockGranel === false; }
/** Lo mismo para los enteros (1/10/2026), con su propio interruptor. */
function enterosLibre() { return state.configVentas?.controlStockEnteros === false; }

/**
 * EL CONTROL DE STOCK DE UN PRODUCTO (0129, 3/10/2026). Espejo EXACTO de
 * `stockSinControl` del servidor, que es el que manda:
 *   1. el control PROPIO del producto (`controlStock`: true = siempre,
 *      false = nunca) gana;
 *   2. si no tiene (null), decide la llave general de su tipo.
 * Devuelve también de dónde sale, para que la pantalla lo diga.
 */
function controlDe(prod) {
  const general = !(prod?.tipo === 'granel' ? granelLibre() : enterosLibre());
  const propio = prod?.controlStock === true || prod?.controlStock === false ? prod.controlStock : null;
  return { controla: propio ?? general, propio, general };
}
function stockLibre(prod) { return !!prod && !controlDe(prod).controla; }

function suma(f) {
  return state.stock.reduce((acc, s) => {
    if (f.productoId != null && s.productoId !== f.productoId) return acc;
    if (f.sucursalId != null && s.sucursalId !== f.sucursalId) return acc;
    if (f.presentacionId !== undefined && (s.presentacionId || null) !== (f.presentacionId || null)) return acc;
    if (f.estado != null && s.estado !== f.estado) return acc;
    return acc + s.cantidad;
  }, 0);
}
function movimientosDe(productoId) {
  return state.movimientos.filter((m) => m.productoId === productoId).sort((a, b) => b.id - a.id);
}

/* ---------------- Costos / precios (idéntico al backend) ---------------- */
/**
 * FORMATO DE COMPRA — espejo exacto de `costosFormato()` de `pricing.ts`.
 *
 * Está duplicado a propósito: la pantalla necesita recalcular la cadena con
 * cada tecla, y pedírsela a la API en cada pulsación sería inusable. Cualquier
 * cambio va en los dos lados o el formulario miente.
 *
 * Todos los importes son del BULTO; lo unitario se deriva con `cantidad`.
 */
function descuentoEfectivo(e) {
  if (!e) return 0;
  const factor = [e.descuento, e.descuento2, e.descuento3, e.descuento4]
    .reduce((acc, d) => acc * (1 - (Number(d) || 0) / 100), 1);
  return (1 - factor) * 100;
}

/**
 * LA COMISIÓN DEL PROVEEDOR (0157) — espejo de `conComision` de pricing.ts: %
 * SIN FACTURA sobre la mercadería sin IVA. Entra entera al costo real; a la base
 * del precio, ÷ factor (su IVA lo absorbe el negocio). No toca costoFinal ni
 * desembolso (la mercadería y su papel).
 */
function conComision(r, mercaderia, pct, factorIva) {
  const k = mercaderia * Math.min(Math.max(Number(pct) || 0, 0), 100) / 100;
  if (!(k > 0)) return r;
  const costoNeto = r.costoNeto + k;
  const costoPrecio = r.costoPrecio + k / factorIva;
  const ivaAbsorbido = r.ivaAbsorbido + k - k / factorIva;
  return {
    ...r, costoComision: k, costoComisionUnitario: k / r.cantidad,
    costoNeto, costoNetoUnitario: costoNeto / r.cantidad,
    costoPrecio, costoPrecioUnitario: costoPrecio / r.cantidad,
    ivaAbsorbido, ivaAbsorbidoUnitario: ivaAbsorbido / r.cantidad,
  };
}

function costosFormato(e, iva) {
  const vacio = {
    cantidad: 1, costoLista: 0, costoListaUnitario: 0, descuentoEfectivo: 0,
    costoBruto: 0, costoNeto: 0, costoFinal: 0, costoNetoUnitario: 0, costoFinalUnitario: 0,
    porcSinFactura: 0, costoPrecio: 0, costoPrecioUnitario: 0,
    ivaAbsorbido: 0, ivaAbsorbidoUnitario: 0, desembolso: 0, desembolsoUnitario: 0,
    costoComision: 0, costoComisionUnitario: 0,
  };
  if (!e) return vacio;
  // Una cantidad en 0 dividiría por cero y dejaría los precios en Infinity.
  const cantidad = Math.max(Number(e.cantidad) || 1, 1e-9);
  const factorIva = 1 + (Number(iva) || 0) / 100;
  /*
   * MERCADERÍA SIN FACTURA (0072): el costo se parte en dos. `costoNeto` es el
   * REAL (la parte facturada en neto porque su IVA se recupera + la parte sin
   * factura entera + el flete); `costoPrecio` es la base del markup, con la
   * parte sin factura despojada del IVA que el negocio absorbe al vender
   * (÷ factor). La diferencia es `ivaAbsorbido`.
   *
   * EL FLETE SIGUE LA CADENA DEL SISTEMA VIEJO (25/8/2026, espejo exacto de
   * `pricing.ts` del backend — ahí está el razonamiento completo). El flete
   * viene facturado y su % es el bruto: su IVA vuelve como crédito, así que a
   * la base entra × ratio, igual que la mercadería. La base queda
   * `(mercadería + flete) × ratio`, el absorbido es SOLO de la mercadería
   * (el IVA del flete no se pierde), y con q=0 el ratio es 1 y nada cambia.
   */
  const q = Math.min(Math.max(Number(e.porcSinFactura) || 0, 0), 100) / 100;
  const ratio = (1 - q) + q / factorIva;
  const partir = (mercaderia, flete) => {
    const costoPrecio = (mercaderia + flete) * ratio;
    const desembolso = mercaderia * ((1 - q) * factorIva + q);
    const absorbido = mercaderia * (1 - ratio);
    return {
      porcSinFactura: q * 100,
      costoPrecio,
      costoPrecioUnitario: costoPrecio / cantidad,
      ivaAbsorbido: absorbido,
      ivaAbsorbidoUnitario: absorbido / cantidad,
      desembolso,
      desembolsoUnitario: desembolso / cantidad,
    };
  };

  if (e.modoCosto === 'final') {
    // Lo cargado es el DESEMBOLSO al proveedor (lo que se paga): solo la parte
    // facturada trae IVA adentro. Sin flete acá: queda fuera del cálculo.
    const costoFinal = Number(e.costoFinal) || 0;
    const costoNeto = costoFinal / ((1 - q) * factorIva + q);
    return conComision({
      cantidad, costoLista: 0, costoListaUnitario: 0, descuentoEfectivo: 0,
      costoBruto: costoNeto, costoNeto, costoFinal,
      costoNetoUnitario: costoNeto / cantidad,
      costoFinalUnitario: costoFinal / cantidad,
      ...partir(costoNeto, 0),
      costoComision: 0, costoComisionUnitario: 0,
    }, costoNeto, e.comision, factorIva);
  }

  const costoLista = Number(e.costo) || 0;
  const desc = descuentoEfectivo(e);
  const costoBruto = costoLista * (1 - desc / 100);
  // El flete NOMINAL y su valor real en neto (facturado → su IVA vuelve): con
  // q=0 son el mismo número y todo queda como siempre.
  const flete = costoBruto * ((Number(e.flete) || 0) / 100);
  const costoNeto = costoBruto + flete * ratio;
  const costoFinal = costoNeto * factorIva;
  return conComision({
    cantidad,
    costoLista,
    costoListaUnitario: costoLista / cantidad,
    descuentoEfectivo: desc,
    costoBruto,
    costoNeto,
    costoFinal,
    costoNetoUnitario: costoNeto / cantidad,
    costoFinalUnitario: costoFinal / cantidad,
    // La mercadería es el bruto (post descuentos); el flete va NOMINAL — el
    // ratio se lo aplica `partir` adentro, junto con la mercadería.
    ...partir(costoBruto, flete),
    costoComision: 0, costoComisionUnitario: 0,
  }, costoBruto, e.comision, factorIva);
}

/**
 * CUÁNTOS KILOS DE GRANEL CONSUME UN PAQUETE (0110) — espejo de `escalaPaquete`
 * en pricing.ts: sus kilos más la merma del fraccionado, ÷ (1 − merma).
 */
function escalaPaquete(tamKg, mermaPct) {
  const m = Math.min(Math.max(Number(mermaPct) || 0, 0), 50) / 100;
  return (Number(tamKg) || 0) / (1 - m);
}
/** La BASE del precio de un paquete: la del kilo × sus kilos con la merma (espejo del inventario del servidor). */
function costoPrecioPaquete(prod, pres) {
  return costoPrecio(prod) * escalaPaquete(pres?.tamKg, prod?.merma);
}

/** El costo REAL unitario: valuación de stock y pérdidas. NO cotiza. */
function costoNetoEntry(e, iva) { return costosFormato(e, iva).costoNetoUnitario; }
/** La BASE del precio de venta: lo único que puede multiplicar el markup. */
function costoPrecioEntry(e, iva) { return costosFormato(e, iva).costoPrecioUnitario; }

/**
 * El formato que fija el precio. Una sola definición, igual que en el backend:
 * si cada pantalla eligiera por su cuenta, el precio de la ficha podría no
 * coincidir con el del POS.
 */
function formatoActivo(prod) {
  const arr = prod?.formatosCompra || prod?.proveedores || [];
  if (!arr.length) return null;
  // Sin ninguno marcado, el de id más bajo: el mismo que elige el servidor.
  return arr.find((e) => e.usarParaPrecio) || [...arr].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0))[0];
}
/*
 * Sin la llave del detalle de compra (25/9/2026) los formatos llegan sin
 * precios —solo quién provee— y el servidor manda el costo ya resuelto
 * (`costosOcultos`). Recalcularlo acá daría 0.
 */
/*
 * LO QUE ELABORA LA CAFETERÍA cuesta lo que ella declaró en su ficha (espejo
 * de `formatoDeCosto` del backend, 26/9/2026): no se compra, así que no tiene
 * formato de compra y sin esto valía $0 en el stock y en el envío. La ficha
 * nunca declarada no es un cero: cae al formato de compra como siempre.
 */
function costoDelCafe(prod) {
  return prod?.origenCafeteria && prod?.costoCafeteriaActualizado != null
    ? Number(prod.costoCafeteria) || 0
    : null;
}
function costoNeto(prod) {
  if (prod?.costosOcultos) return Number(prod.costoNeto) || 0;
  const cafe = costoDelCafe(prod);
  if (cafe != null) return cafe;
  return costoNetoEntry(formatoActivo(prod), prod?.iva);
}
/** La base del precio del producto (0072): con todo facturado, = costoNeto. */
function costoPrecio(prod) {
  if (prod?.costosOcultos) return Number(prod.costoPrecioNeto) || 0;
  const cafe = costoDelCafe(prod);
  if (cafe != null) return cafe;
  return costoPrecioEntry(formatoActivo(prod), prod?.iva);
}

/**
 * REDONDEO DE GÓNDOLA — espejo exacto de `pricing.ts` del backend.
 *
 * Se redondea el precio FINAL (con IVA), que es el que ve el cliente, y el neto
 * se deriva hacia atrás. Si se redondeara el neto, la góndola quedaría con
 * centavos igual. `precioFinal()` es idempotente sobre un neto ya ajustado, así
 * la etiqueta y el ticket muestran siempre el mismo número.
 *
 * El factor de redondeo llega en el bootstrap (`configVentas.redondeoPrecio`)
 * para que el frontend no tenga que pedirlo aparte ni pueda desincronizarse.
 */
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

function redondearPrecio(valor, redondeo) {
  const v = Number(valor) || 0;
  const r = Number(redondeo) || 0;
  if (r <= 0) return money(v);
  // Nunca a cero (26/9/2026): mismo criterio que `pricing.ts`.
  const red = Math.round(v / r) * r;
  return red > 0 || v <= 0 ? red : money(v);
}
/* `redondeoProd`: el de la ficha, que pisa al general (26/9/2026) — igual que
 * el servidor. Sin él, el CSV y los proyectados mostraban otro precio que la caja. */
function ajustarNeto(neto, iva, redondeoProd) {
  const r = Number(redondeoProd ?? state.configVentas?.redondeoPrecio) || 0;
  if (r <= 0) return money(neto);
  const i = Number(iva) || 0;
  return money(redondearPrecio(neto * (1 + i / 100), r) / (1 + i / 100));
}
/** Precio final con IVA, redondeado: el número de la etiqueta. */
function precioFinal(neto, iva) {
  return redondearPrecio((Number(neto) || 0) * (1 + (Number(iva) || 0) / 100), state.configVentas?.redondeoPrecio);
}

/**
 * Espejo de `precioVentaFila` (pricing.ts): la fila del formato de venta hecha
 * precio, en los dos modos. Con MARKUP el precio acompaña al costo (redondeo de
 * góndola sobre el final unitario); con PRECIO definido el final del FORMATO es
 * exacto — es la voluntad del que lo fijó — y la unidad se deriva dividiendo.
 *
 * `costo` permite cotizar un PAQUETE fraccionado con el mismo helper: su costo es
 * el del kilo × su tamaño. Sin él se usa el del producto, que es el caso normal.
 */
function ventaFormato(prod, fila, costo) {
  const unidades = Math.max(Number(fila?.unidades) || 1, 1e-9);
  const iva = Number(prod?.iva) || 0;
  const redondeo = prod?.redondeo ?? (Number(state.configVentas?.redondeoPrecio) || 0);
  if (fila?.modoPrecio === 'precio') {
    const finalFormato = money(Number(fila.precioFijo) || 0);
    return {
      unidades,
      netoUnitario: money(finalFormato / (1 + iva / 100) / unidades),
      finalUnitario: money(finalFormato / unidades),
      finalFormato,
    };
  }
  // La BASE del precio (0072), no el costo real: acá se cotiza.
  const base = costo != null ? Number(costo) || 0 : costoPrecio(prod);
  const bruto = base * (1 + (Number(fila?.markup) || 0) / 100);
  const netoUnitario = redondeo > 0 ? money(redondearPrecio(bruto * (1 + iva / 100), redondeo) / (1 + iva / 100)) : money(bruto);
  const finalUnitario = redondeo > 0 ? redondearPrecio(netoUnitario * (1 + iva / 100), redondeo) : money(netoUnitario * (1 + iva / 100));
  return { unidades, netoUnitario, finalUnitario, finalFormato: money(finalUnitario * unidades) };
}

function preciosVenta(prod) {
  // La BASE del precio (0072), no el costo real: acá se cotiza.
  const cn = costoPrecio(prod);
  // `prod.listas` es el FORMATO DE VENTA: solo las listas en las que este
  // producto se vende, cada una con SU markup. Acá solo se aplica el redondeo.
  return (prod.listas || []).map((l) => ({
    ...l,
    // El servidor ya resolvió el modo (markup o precio definido); recalcular
    // acá con markup rompería las filas de precio fijo.
    precio: l.precio != null ? l.precio : ajustarNeto(cn * (1 + (Number(l.markup) || 0) / 100), prod.iva, prod.redondeo),
  }));
}

/**
 * La fila del PISO: la lista base configurada, o —si el producto no la tiene—
 * la de peor orden, que es la más cara. Es el precio de vidriera: lo que se
 * cobra sin que el ticket habilite ninguna otra lista.
 */
function filaPiso(prod) {
  const suyas = prod.listas || [];
  if (!suyas.length) return null;
  const baseId = state.configVentas?.listaBaseId;
  return suyas.find((l) => l.listaId === baseId) || suyas[suyas.length - 1];
}

function precioBaseVenta(prod) {
  const piso = filaPiso(prod);
  // La BASE del precio (0072): sin lista cargada, "el precio" es el costo — y
  // el costo que cotiza es la base, no el real.
  if (!piso) return costoPrecio(prod);
  if (piso.precio != null) return piso.precio;
  return ajustarNeto(costoPrecio(prod) * (1 + (Number(piso.markup) || 0) / 100), prod.iva, prod.redondeo);
}

/**
 * EL PRECIO DE GÓNDOLA DEL PRODUCTO, con IVA (26/9/2026): el que calculó el
 * SERVIDOR para su fila de piso, que es exactamente el que cobra la caja. Solo
 * si no vino (producto sin formato de venta) se cae al espejo local.
 */
function precioGondola(prod) {
  const piso = filaPiso(prod);
  if (piso?.precioFinalUnitario != null) return Number(piso.precioFinalUnitario);
  return redondearPrecio(precioBaseVenta(prod) * (1 + (Number(prod?.iva) || 0) / 100), prod?.redondeo ?? state.configVentas?.redondeoPrecio);
}
/**
 * PRECIO FINAL DE UN PAQUETE, con IVA. Lo trae la API en cada presentación
 * (`precioFinal`), derivado de SU formato de venta — acá no se recalcula nada:
 * hubo una función que multiplicaba el precio de la lista de la madre por un
 * recargo y esa era la segunda forma de decir cuánto vale un paquete. Se borró
 * con la columna (0053).
 *
 * `null` significa **sin precio** (el paquete no tiene formato de venta
 * cargado), y no es lo mismo que cero: quien muestra tiene que decirlo.
 */
function precioPaquete(prod, presOrId) {
  const pr = typeof presOrId === 'object' ? presOrId : presDe(prod, presOrId);
  return pr && pr.precioFinal != null ? pr.precioFinal : null;
}
function valorEntry(s) {
  const prod = getProducto(s.productoId); if (!prod) return 0;
  const cn = costoNeto(prod);
  if (s.presentacionId) { const pr = presDe(prod, s.presentacionId); return s.cantidad * cn * (pr ? escalaPaquete(pr.tamKg, prod.merma) : 0); }
  return s.cantidad * cn;
}

/* ---------------- Comprobantes / cuenta corriente ---------------- */
function getComprobante(id) { return state.comprobantes.find((c) => c.id === id); }
/**
 * Trae UN comprobante si no está en memoria (11/11/2026): la sección carga solo
 * los últimos 300, y desde afuera de Compras (el estado de cuenta del
 * proveedor) se puede abrir una factura más vieja.
 */
async function asegurarComprobante(id) {
  if (getComprobante(id)) return;
  const c = await httpClient.get(`/comprobantes/${id}`);
  if (!getComprobante(id)) { state.comprobantes = [...state.comprobantes, c]; emit(); }
}
function comprobantesDe(proveedorId) { return state.comprobantes.filter((c) => c.proveedorId === proveedorId).sort((a, b) => b.id - a.id); }
/**
 * SALDO DEL PROVEEDOR — LO CALCULA LA API, NO ESTA PANTALLA.
 * ============================================================================
 * Antes esto sumaba sobre `state.comprobantes`, y era la CUARTA copia de la
 * fórmula de la deuda. Ya se había desalineado dos veces: le faltaba la
 * liquidación (la mitad no facturada generaba deuda invisible) y filtraba por
 * `condicionPago`, criterio que el backend había abandonado.
 *
 * Lo que la mató fue algo peor: desde que el listado esconde las liquidaciones
 * a quien no tiene el permiso, este saldo salía **más bajo que la deuda real**
 * para ese usuario, sin ningún aviso. Un saldo que depende de quién lo mira no
 * es un saldo.
 *
 * Ahora viene de `GET /comprobantes/saldos`, que suma en la base — y por eso el
 * listado pudo pasar a pedirse acotado sin dejar el saldo mal en silencio.
 */
function cuentaProveedor(proveedorId) {
  return state.saldosProveedor?.porProveedor?.[proveedorId] ?? 0;
}

/** El saldo de TODOS los proveedores, para el encabezado sin filtro. */
function saldoTotalProveedores() {
  return state.saldosProveedor?.total ?? 0;
}

/* ---------------- Métricas ---------------- */
function stockBajo() {
  return state.productos.filter((p) => {
    if (!p.stockMin || !deSaborYAroma(p)) return false;
    /* Lo que ya no se trae NO se repone: un discontinuado con stock mínimo
     * pediría reposición para siempre, y el archivado ni existe. */
    if ((p.estado || 'activo') !== 'activo') return false;
    const base = p.tipo === 'granel' ? suma({ productoId: p.id, presentacionId: null, estado: 'disponible' })
      : suma({ productoId: p.id, estado: 'disponible' });
    return base < p.stockMin;
  });
}
function incidenciasAbiertas() { return state.incidencias.filter((i) => i.estado !== 'resuelta'); }
/**
 * Lo que cuenta el globito del menú: trabajo que alguien tiene que atender.
 * El `borrador` NO entra — es el pedido que se está escribiendo, no le llegó a
 * nadie, y el contador no filtra por sucursal: sumaría los borradores de todos
 * los locales al globito de cada uno.
 */
function transferenciasPendientes() {
  return state.transferencias.filter((t) => t.estado !== 'borrador' && t.estado !== 'recibida' && t.estado !== 'cancelada');
}
/** El borrador de esa ruta si existe (uno por ruta: ver la migración 0056). */
function borradorDeRuta(origenId, destinoId) {
  return state.transferencias.find(
    (t) => t.estado === 'borrador' && t.origenId === origenId && t.destinoId === destinoId,
  ) || null;
}
/** Los pedidos que MI sucursal dejó a medio armar, para retomarlos. */
function misBorradores(sucursalId) {
  return state.transferencias.filter((t) => t.estado === 'borrador' && t.destinoId === sucursalId);
}

/* ---------------- Permisos (dinámicos: viajan con el usuario en el bootstrap) ---------------- */
function rolActual() {
  const u = getUsuario(state.ctx.usuarioId);
  return u ? u.rolClave : '';
}
function can(perm) {
  const u = getUsuario(state.ctx.usuarioId);
  const ps = (u && u.permisos) || [];
  return ps.indexOf('*') >= 0 || ps.indexOf(perm) >= 0;
}
/** Tipos de movimiento manual que el usuario puede registrar, según sus permisos. */
function tiposMovPermitidos() {
  /* La MISMA llave por tipo que la API (`LLAVE_DE_TIPO`): la devolución y el
   * ajuste suman o corrigen stock y piden `inventario`; lo vencido es una baja
   * y pide `merma`, como la merma. */
  const tipos = [];
  if (can('inventario')) tipos.push('devolucion', 'ajuste');
  if (can('merma')) tipos.push('merma', 'vencido');
  if (can('defectuoso')) tipos.push('defectuoso');
  return tipos;
}

/* ---------------- Contexto (cliente) ---------------- */
function setCtx(k, v) { state.ctx[k] = v; _persistCtx(); emit(); }

/* ---------------- Carga y sincronización con la API ---------------- */
/**
 * El resultado de una mutación que falló, igual en los cuatro caminos.
 *
 * Lleva el `status` además del texto: hay respuestas que no son un error a
 * secas —un 409 es "esto ya existe, confirmá"— y quien llama tiene que poder
 * distinguirlas sin ponerse a leer el mensaje.
 */
function _fallo(e) {
  return { ok: false, error: _errMsg(e), status: e?.status, datos: e?.data ?? null };
}

function _errMsg(e) {
  const d = e instanceof HttpError ? e.data : null;
  if (d && d.message) return Array.isArray(d.message) ? d.message.join(', ') : d.message;
  return (e && e.message) || 'No se pudo conectar con la API.';
}

function mergeState(data) {
  state.sucursales = data.sucursales || [];
  state.sucursalesInactivas = data.sucursalesInactivas || [];
  state.proveedores = data.proveedores || [];
  state.usuarios = data.usuarios || [];
  state.productos = data.productos || [];
  state.stock = data.stock || [];
  // Preferencias que el cálculo local de precios necesita para dar el mismo
  // número que la API (hoy: el redondeo de góndola).
  state.configVentas = data.configVentas || {};
  state.listasCatalogo = data.listasCatalogo || { modalidades: [], listas: [], reglasMarca: [] };
  state.catalogos = data.catalogos || { marcas: [], categorias: [], subcategorias: [], etiquetas: [] };
  // Normalización de nombres de campo que el frontend espera.
  state.transferencias = (data.transferencias || []).map((t) => ({
    ...t, items: (t.items || []).map((it) => ({ ...it, presId: it.presentacionId ?? null })),
  }));
  state.incidencias = (data.incidencias || []).map((i) => ({ ...i, presId: i.presentacionId ?? null }));
  state.lecturasPendientes = Number(data.lecturasPendientes) || 0;
  state.vencimientosUrgentes = Number(data.vencimientosUrgentes) || 0;
}

/* ================== SECCIONES PEREZOSAS ==================
 * `movimientos` y `comprobantes` crecen sin techo, así que salieron del
 * bootstrap: se cargan la primera vez que una pantalla las mira y no antes.
 * Los helpers de lectura siguen siendo sincrónicos sobre `state`, así que los
 * paneles no cambiaron: solo tienen que pedir la sección al montarse.
 *
 * `_seccion` recuerda qué se cargó para (a) no repetir el pedido y (b) que una
 * mutación refresque SOLO lo que alguien está mirando.
 */
const _seccion = { movimientos: false, comprobantes: false };
const _enVuelo = { movimientos: null, comprobantes: null };

/** Nombres derivados que el historial muestra; se calculan una vez al cargar. */
function _enriquecerMovimientos(rows) {
  return (rows || []).map((m) => {
    const p = getProducto(m.productoId);
    return {
      ...m,
      productoNombre: p ? p.nombre : '',
      sucursalNombre: (getSucursal(m.sucursalId) || {}).nombre || '',
      sucursalDestinoNombre: m.sucursalDestinoId ? (getSucursal(m.sucursalDestinoId) || {}).nombre : null,
      usuarioNombre: (getUsuario(m.usuarioId) || {}).nombre || '—',
      presLabel: m.presLabel || (p ? presLabel(p, m.presentacionId) : ''),
    };
  });
}

/**
 * Movimientos FILTRADOS EN EL SERVIDOR (27/8 fechas; 20/10/2026 producto,
 * sucursal y tipo, pedido del dueño): la sección `movimientos` carga solo los
 * últimos 300 de TODO el sistema, que son unas horas de ventas. Buscar un
 * producto ahí decía «vendió 9» cuando eran solo las ventas de hoy. Con un
 * filtro puesto se le piden al servidor los 1000 más recientes QUE LO CUMPLEN.
 * NO pisa `state.movimientos`: el panel guarda esto en su estado.
 */
async function movimientosFiltrados({ desde, hasta, productoIds, sucursalId, tipo }) {
  const q = new URLSearchParams({ limit: '1000' });
  if (desde) q.set('desde', desde);
  if (hasta) q.set('hasta', hasta);
  if (productoIds?.length) q.set('productoIds', productoIds.join(','));
  if (sucursalId) q.set('sucursalId', String(sucursalId));
  if (tipo) q.set('tipo', tipo);
  return _enriquecerMovimientos(await httpClient.get('/movimientos?' + q.toString()));
}

const _LOADERS = {
  movimientos: async () => {
    state.movimientos = _enriquecerMovimientos(await httpClient.get('/movimientos?limit=300'));
  },
  /*
   * Los comprobantes se piden ACOTADOS y con los SALDOS al lado.
   *
   * Era el único listado sin techo: traía todos los comprobantes con sus ítems,
   * percepciones, pagos y notas, y se re-pedía completo en cada `_mutate`
   * (cargar una factura recargaba la historia entera).
   *
   * Los `saldos` vienen aparte y de la base, no de sumar esta lista: si el saldo
   * se calculara con lo que llegó, acotar la lista lo dejaría MAL EN SILENCIO
   * para cualquier proveedor con más de 300 comprobantes. Van juntos en la misma
   * carga a propósito — el techo y el saldo son dos mitades de lo mismo.
   */
  comprobantes: async () => {
    /* LOS REMITOS PENDIENTES VAN TODOS (26/9/2026): con solo los últimos 300,
     * un remito viejo sin facturar desaparecía de "Remitos sin facturar" y
     * nadie reclamaba su factura. Son pocos (se convierten al llegar el
     * papel), así que traerlos aparte cuesta nada. */
    const [lista, remitos, saldos] = await Promise.all([
      httpClient.get('/comprobantes?limit=300'),
      httpClient.get('/comprobantes?tipo=remito&estado=confirmado&limit=1000'),
      httpClient.get('/comprobantes/saldos'),
    ]);
    const ya = new Set(lista.map((c) => c.id));
    state.comprobantes = [...lista, ...remitos.filter((c) => !ya.has(c.id))];
    state.saldosProveedor = saldos;
  },
};

/**
 * Carga una sección perezosa. Llamadas simultáneas comparten el mismo pedido;
 * si ya está cargada no hace nada (salvo `force`).
 */
function cargarSeccion(nombre, force = false) {
  if (_seccion[nombre] && !force) return Promise.resolve();
  if (_enVuelo[nombre]) return _enVuelo[nombre];
  _enVuelo[nombre] = _LOADERS[nombre]()
    .then(() => { _seccion[nombre] = true; emit(); })
    .catch(() => { /* el panel muestra vacío; el botón Actualizar reintenta */ })
    .finally(() => { _enVuelo[nombre] = null; });
  return _enVuelo[nombre];
}

/** Refresca solo las secciones que alguien ya abrió. */
function _refrescarSecciones() {
  return Promise.all(
    Object.keys(_seccion).filter((k) => _seccion[k]).map((k) => cargarSeccion(k, true)),
  );
}

/**
 * EL SNAPSHOT, EN TRES PEDIDOS A LA VEZ.
 *
 * Hasta el 17/9 era un solo `GET /bootstrap` de 10 MB que se bajaba entero al
 * entrar y de nuevo entero después de casi cada cambio — y era lo que se
 * cortaba a mitad de camino en el mostrador. Ahora son tres partes, cada una
 * con su versión del lado del servidor (ver `BootstrapController` en la API):
 *
 *   · si una parte no cambió, el servidor contesta 304 sin cuerpo y el
 *     navegador reutiliza la copia que guardó — después de una venta se
 *     vuelve a bajar el stock (3 MB) y no el catálogo (8 MB); después de
 *     editar un producto, al revés. Y como la copia vive en la caché del
 *     navegador, un F5 tampoco vuelve a bajar lo que no cambió.
 *   · si una se corta, se reintenta esa sola, no las tres.
 *
 * Acá no hay lógica de caché a propósito: es HTTP común (`ETag` +
 * `If-None-Match`) y lo maneja el navegador solo. `mergeState` recibe la
 * misma forma de siempre, así que el resto del store no se entera.
 */
async function cargarSnapshot() {
  const [base, catalogo, stk] = await Promise.all([
    httpClient.get('/bootstrap/base'),
    httpClient.get('/bootstrap/catalogo'),
    httpClient.get('/bootstrap/stock'),
  ]);
  return { ...base, ...catalogo, ...stk };
}

async function refetch() {
  const data = await cargarSnapshot();
  mergeState(data);
  await _refrescarSecciones();
  emit();
}

/**
 * VOLVER A MIRAR AL ENTRAR AL MÓDULO (21/9/2026).
 *
 * `init()` corre UNA vez por carga de página: después de eso, el store solo se
 * entera de lo que pasa por sus propias manos. Mientras las incidencias nacían
 * dentro de Almacén (un faltante al recibir una transferencia) eso alcanzaba —
 * la operación que las creaba refrescaba sola.
 *
 * Con las ventas sin stock dejó de alcanzar: la incidencia nace en la CAJA, que
 * es otro módulo con su propio estado. El cajero vende, entra a Almacén y no ve
 * nada, porque está mirando la foto que se bajó al abrir el navegador. "Vendí y
 * no aparece" no es un error del que mira: es que nadie le volvió a preguntar
 * al servidor.
 *
 * Preguntar es BARATO desde que el snapshot se parte en tres con su ETag: lo
 * que no cambió vuelve como 304 sin cuerpo. Entrar a Almacén con todo igual son
 * tres respuestas vacías; con una venta nueva, baja `base` (lo chico) y nada más.
 *
 * NO refresca las "secciones" (pagos, vencimientos, cafetería): esas son
 * consultas propias de cada panel, las pide el panel que se abre, y volver a
 * pedirlas todas acá sería cobrar por pantallas que quizá nadie mire.
 */
async function revalidar() {
  if (!_loaded || _loading) return;
  try {
    mergeState(await cargarSnapshot());
    emit();
  } catch { /* sin conexión: se sigue con la copia que hay, no se rompe la pantalla */ }
}

async function init() {
  if (_loaded || _loading) return;
  _loading = true;
  try {
    const data = await cargarSnapshot();
    mergeState(data);
    // LA SESIÓN MANDA: el usuario operativo es el que se LOGUEÓ — con login
    // real ya no hay selector libre de usuario. Si el logueado no es
    // admin/superadmin, tampoco cambia de sucursal: opera donde dijo al entrar.
    const sesion = leerSesion();
    const uSesion = sesion?.usuario?.id != null ? getUsuario(sesion.usuario.id) : null;
    if (uSesion) {
      state.ctx.usuarioId = uSesion.id;
      const esJefe = uSesion.rolClave === 'admin' || uSesion.rolClave === 'superadmin';
      if (!esJefe && sesion?.sucursal?.id != null && esActiva(sesion.sucursal.id)) {
        state.ctx.sucursalId = sesion.sucursal.id;
      }
    } else if (state.ctx.usuarioId == null || !getUsuario(state.ctx.usuarioId)) {
      // Sin sesión (desarrollo con la API abierta): cae al jefe para no romper.
      const activos = state.usuarios.filter((u) => u.activo !== false);
      const jefe = activos.find((u) => u.rolClave === 'superadmin')
        || activos.find((u) => u.rolClave === 'admin') || activos[0];
      state.ctx.usuarioId = jefe ? jefe.id : null;
    }
    // Solo una ACTIVA puede ser el lugar de trabajo (0143): parado en un local cerrado, se suelta.
    if (state.ctx.sucursalId != null && !esActiva(state.ctx.sucursalId)) state.ctx.sucursalId = null;
    /*
     * HAY SESIONES SIN SUCURSAL (0098) y se quedan sin ninguna.
     *
     * El servidor devuelve `sucursal: null` para los puestos que trabajan
     * fuera de los locales —la cafetería—, y caer a la distribuidora acá
     * sería volver a ponerle la que el login se ocupó de no preguntarle:
     * los formularios arrancarían apuntando al Depósito y ella mandaría las
     * medialunas ahí sin haber elegido nada. Sin sucursal, cada formulario la
     * pregunta.
     */
    const sesionSinSucursal = !!sesion && sesion.sucursal == null;
    if (state.ctx.sucursalId == null && !sesionSinSucursal && distribuidora()) {
      state.ctx.sucursalId = distribuidora().id;
    }
    if (sesionSinSucursal) state.ctx.sucursalId = null;
    _persistCtx();
    _loaded = true; _loadError = null;
  } catch (e) {
    _loadError = _errMsg(e);
  } finally {
    _loading = false; emit();
  }
}

async function reset() { await refetch(); }

/** Corre una mutación contra la API y refresca el snapshot. Devuelve {ok}/{ok:false,error}. */
async function _mutate(fn) {
  try {
    const data = await fn();
    await refetch();
    return Object.assign({ ok: true }, (data && typeof data === 'object') ? data : {});
  } catch (e) {
    return _fallo(e);
  }
}

/**
 * MUTACIÓN QUE MUEVE EL STOCK DE UN SOLO PRODUCTO (venta suelta, fraccionar,
 * corregir un fraccionado, movimiento manual).
 *
 * Estas pasaban por `_mutate`, que vuelve a bajar el inventario ENTERO
 * (`/bootstrap`: 10 MB con 2.700 productos, más el armado de precios de todos
 * ellos en el servidor) por cada tanda de paquetes que se fraccionaba. Con
 * varias personas trabajando, ese armado repetido era lo que dejaba la API
 * sin responder a las cajas.
 *
 * La API devuelve ahora, en la misma respuesta, la FOTO del producto que se
 * tocó —sus filas de stock en todas las sucursales y su estado—, leída dentro
 * de la misma transacción. Con eso la pantalla queda exactamente igual que si
 * se recargara todo, porque es la verdad del servidor y no un cálculo local.
 * Si la respuesta no la trae (una API vieja), se cae al refresco completo de
 * siempre: nunca se queda con un número inventado.
 */
async function _mutateStock(fn) {
  try {
    const data = await fn();
    // Si la operación cerró ventas sin stock (un ajuste, 0159), va la foto entera: cambiaron las incidencias.
    if (data && Array.isArray(data.stock) && data.producto && data.producto.id != null && !data.incidenciasCerradas) {
      _aplicarFotoProducto(data);
      // Lo que está mirando alguien (el historial de movimientos) se refresca
      // igual que antes: la operación acaba de escribir un movimiento nuevo.
      await _refrescarSecciones();
      emit();
    } else {
      await refetch();
    }
    return Object.assign({ ok: true }, (data && typeof data === 'object') ? data : {});
  } catch (e) {
    return _fallo(e);
  }
}

/** Reemplaza el stock de ESE producto por el que mandó el servidor, y su estado. */
function _aplicarFotoProducto({ stock: filas, producto }) {
  const id = producto.id;
  // Arrays NUEVOS, no mutados: los paneles memorizan sobre la identidad de
  // `state.stock` y `state.productos`, y así se enteran de que cambió.
  state.stock = state.stock.filter((s) => s.productoId !== id).concat(filas);
  state.productos = state.productos.map((p) => (p.id === id
    ? { ...p, estado: producto.estado, estadoDesde: producto.estadoDesde, motivoBaja: producto.motivoBaja }
    : p));
}

/* ---------------- Mutaciones (API) ---------------- */
const crearProducto = (o) => _mutate(() => httpClient.post('/productos', o));
const editarProducto = (id, o) => _mutate(() => httpClient.patch('/productos/' + id, o));
const eliminarProducto = (id) => _mutate(() => httpClient.delete('/productos/' + id));

/**
 * Cambia el control de stock de UN producto (0129): `true` controlar siempre,
 * `false` no controlar, `null` como la configuración general. Sin el refresco
 * completo (10 MB): se aplica lo que DEVUELVE el servidor, no lo que se pidió.
 */
/** Cambia campos de UN producto en memoria (sin volver a bajar el catálogo de 10 MB). */
function _ponerEnProducto(id, cambios) {
  state.productos = state.productos.map((p) => (p.id === id ? { ...p, ...cambios } : p));
  emit();
}

async function cambiarControlStock(id, controlStock) {
  try {
    const r = await httpClient.patch(`/productos/${id}/control-stock`, { controlStock });
    _ponerEnProducto(id, { controlStock: r?.controlStock === true || r?.controlStock === false ? r.controlStock : null });
    return { ok: true, ...r };
  } catch (e) {
    return _fallo(e);
  }
}

/*
 * LO DE LA TIENDA DEL PRODUCTO (19/10/2026, antes en Tienda online › Productos
 * del sitio): la foto, el destacado y el mínimo web se manejan desde Compras ›
 * Productos, y cada cambio se refleja en el producto en memoria.
 */
async function guardarTiendaProducto(id, o) {
  const r = await _directo(() => httpClient.patch(`/productos/${id}/tienda`, o));
  if (r.ok) _ponerEnProducto(id, { destacado: r.data.destacado, webStockMin: r.data.webStockMin });
  return r;
}
async function subirFotoProducto(id, data) {
  const r = await _directo(() => httpClient.post(`/web/imagenes/producto/${id}`, { data }));
  if (r.ok) _ponerEnProducto(id, { fotoUrl: r.data.url });
  return r;
}
/** Sin la subida vuelve la URL externa, si tenía (el plan B de siempre). */
async function quitarFotoProducto(id) {
  const r = await _directo(() => httpClient.delete(`/web/imagenes/producto/${id}`));
  if (r.ok) _ponerEnProducto(id, { fotoUrl: getProducto(id)?.imagenUrl || '' });
  return r;
}
/** Cómo se ve el producto en cada tienda: `{ mayorista, minorista }` (null = no aparece). */
const vistaTienda = (id) => _directo(() => httpClient.get(`/web/productos/${id}`));
/**
 * Ciclo de vida: activo | discontinuado | archivado. Un solo endpoint para dar
 * de baja y para reactivar — es el mismo movimiento en las dos direcciones.
 */
const cambiarEstadoProducto = (id, estado, motivo) => _mutate(
  () => httpClient.post(`/productos/${id}/estado`, { estado, motivo: motivo || undefined }),
);
/* Los discontinuados que ya se agotaron. Lectura directa (no vive en el
 * snapshot: es una consulta con gracia de días que el panel pide cuando entra). */
const sugerenciasArchivado = () => httpClient.get('/productos/sugerencias/archivado');
const archivarLote = (ids, motivo) => _mutate(
  () => httpClient.post('/productos/archivar-lote', { ids, motivo: motivo || undefined }),
);
/* Acciones en lote de Existencias (13/10/2026): baja del catálogo y marca / categoría. */
const bajaLote = (ids, motivo) => _mutate(() => httpClient.post('/productos/baja-lote', { ids, motivo: motivo || undefined }));
const clasificarLote = (ids, cambios) => _mutate(() => httpClient.post('/productos/clasificar-lote', { ids, ...cambios }));
const guardarPresentaciones = (prodId, presentaciones) => _mutate(() => httpClient.put('/productos/' + prodId + '/presentaciones', { presentaciones }));
const guardarFormatosCompra = (prodId, formatos) => _mutate(() => httpClient.put('/productos/' + prodId + '/formatos-compra', { formatos }));
const guardarListasProducto = (prodId, o) => _mutate(() => httpClient.put('/productos/' + prodId + '/listas', o));

/**
 * El formato de venta de UN PAQUETE fraccionado. Va por su propia ruta: la madre
 * y el paquete se cotizan por separado, y un solo PUT para los dos haría que
 * guardar uno pudiera borrar el otro.
 */
const guardarListasPresentacion = (presId, o) => _mutate(() => httpClient.put('/productos/presentaciones/' + presId + '/listas', o));

/* ---------------- Catálogos del producto ---------------- */

/**
 * `tipo` es 'marcas' | 'categorias' | 'subcategorias' | 'etiquetas'. Un solo
 * juego de métodos para los cuatro: el backend resuelve las diferencias, acá
 * no hay razón para escribir lo mismo cuatro veces.
 */
/**
 * LOS CAMBIOS DE CATÁLOGO (marcas, categorías…) no escriben movimientos ni
 * comprobantes: alcanza con volver a mirar el snapshot —que con su ETag baja
 * solo la parte que cambió— sin repedir las secciones abiertas (12/10/2026).
 */
async function _mutateCatalogo(fn) {
  try {
    const data = await fn();
    mergeState(await cargarSnapshot());
    emit();
    return Object.assign({ ok: true }, (data && typeof data === 'object') ? data : {});
  } catch (e) {
    return _fallo(e);
  }
}
const crearCatalogo = (tipo, o) => _mutateCatalogo(() => httpClient.post('/catalogos/' + tipo, o));
const editarCatalogo = (tipo, id, o) => _mutateCatalogo(() => httpClient.patch('/catalogos/' + tipo + '/' + id, o));
const eliminarCatalogo = (tipo, id) => _mutateCatalogo(() => httpClient.delete('/catalogos/' + tipo + '/' + id));
const fusionarCatalogo = (tipo, id, haciaId) =>
  _mutateCatalogo(() => httpClient.post('/catalogos/' + tipo + '/' + id + '/fusionar', { haciaId }));

/** Siguiente código propio libre, para el botón "Crear un código". */
const siguienteCodigo = () => httpClient.get('/productos/siguiente-codigo');

/**
 * Un EAN-13 propio libre, para el botón "Generar" de la presentación. `excluir`
 * son los códigos que la pantalla tiene cargados y todavía no guardó: el
 * servidor no los conoce y sin eso dos renglones nuevos salían iguales.
 */
const siguienteEan = (excluir = []) => httpClient.get(
  '/productos/siguiente-ean' + (excluir.length ? `?excluir=${encodeURIComponent(excluir.join(','))}` : ''),
);

const crearProveedor = (o) => _mutate(() => httpClient.post('/proveedores', o));
const editarProveedor = (id, o) => _mutate(() => httpClient.patch('/proveedores/' + id, o));
const eliminarProveedor = (id) => _mutate(() => httpClient.delete('/proveedores/' + id));

/* Sin `opCompra`: el ingreso de mercadería es la factura de Compras (18/8/2026). */
/**
 * Registrar fraccionado (0102): cabecera + renglones de uno o varios productos,
 * todo o nada. La respuesta trae la foto de CADA producto tocado: se aplican
 * todas y no se recarga el inventario entero.
 */
const opFraccionarRegistro = async (o) => {
  try {
    const data = await httpClient.post('/operaciones/fraccionar-registro', o);
    if (Array.isArray(data?.fotos) && data.fotos.every((f) => Array.isArray(f.stock) && f.producto?.id != null)) {
      data.fotos.forEach(_aplicarFotoProducto);
      await _refrescarSecciones();
      emit();
    } else {
      await refetch();
    }
    return Object.assign({ ok: true }, data);
  } catch (e) {
    return _fallo(e);
  }
};

/**
 * Corregir una tanda mal cargada. Manda el usuario: una corrección de stock sin
 * autor es justo la que uno quiere poder preguntar después.
 */
const opCorregirFraccionado = (o) => _mutateStock(() => httpClient.post('/operaciones/corregir-fraccionado', {
  usuarioId: state.ctx.usuarioId ?? undefined,
  ...o,
}));
const opSimple = (o) => _mutateStock(() => httpClient.post('/operaciones/movimiento', o));
/** Tirar lo que ya está como vencido o defectuoso (27/9/2026): la salida de esos estados. */
const descartarEstado = (o) => _mutateStock(() => httpClient.post('/operaciones/descartar', o));

const avanzarTransferencia = (id, desde) => _mutate(() => httpClient.post('/transferencias/' + id + '/avanzar', { usuarioId: state.ctx.usuarioId, desde }));
/** Mandar sin que lo pidan (0272): `{ origenId, destinoId, items: [{ productoId, presId, cantidad }], observaciones }`. */
const enviarMercaderia = (o) => _mutate(() => httpClient.post('/transferencias/envio', o));
const cancelarTransferencia = (id) => _mutate(() => httpClient.post('/transferencias/' + id + '/cancelar'));

/* ---------------- El pedido que se arma durante el día ----------------
 * Abre o retoma el borrador de esa ruta (uno por ruta), lo guarda solo
 * mientras se arma, y lo envía cuando está listo.
 */
const abrirBorradorPedido = (origenId, destinoId) => _mutate(
  () => httpClient.post('/transferencias/borrador', { origenId, destinoId, usuarioId: state.ctx.usuarioId }),
);
/**
 * GUARDADO AUTOMÁTICO: **no pasa por `_mutate` a propósito**. `_mutate`
 * recarga el bootstrap completo (productos, stock, listas, todo) y esto se
 * dispara cada vez que el cajero deja de tipear — sería traerse el inventario
 * entero cada dos segundos. La pantalla se refresca una sola vez, cuando el
 * pedido se envía o se descarta.
 */
const guardarBorradorPedido = async (id, o) => {
  try {
    const data = await httpClient.put(`/transferencias/${id}/borrador`, { usuarioId: state.ctx.usuarioId, ...o });
    return Object.assign({ ok: true }, data && typeof data === 'object' ? data : {});
  } catch (e) {
    return _fallo(e);
  }
};
const enviarBorradorPedido = (id) => _mutate(
  () => httpClient.post(`/transferencias/${id}/enviar`, { usuarioId: state.ctx.usuarioId }),
);
const descartarBorradorPedido = (id) => _mutate(() => httpClient.delete(`/transferencias/${id}/borrador`));

/* ---------------- Control de stock (0066) ----------------
 * Nada de esto pasa por `_mutate` SALVO aplicar, y es a propósito: abrir,
 * contar y cerrar no tocan stock, y recargar el bootstrap completo por cada
 * Enter del contador sería traerse el inventario entero renglón por renglón
 * (la lección del autosave del pedido). Aplicar sí mueve stock: ahí el
 * refresco completo es exactamente lo que corresponde.
 */
/* Siempre `{ ok, data }` — el patrón del borrador mezclaba la respuesta en el
 * objeto y eso rompe cuando la API devuelve un ARRAY (Object.assign sobre un
 * array lo convierte en {0:…,1:…}). */
const _directo = async (fn) => {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return _fallo(e);
  }
};
const listarConteos = () => _directo(() => httpClient.get('/conteos'));
const crearConteo = (o) => _directo(() => httpClient.post('/conteos', o));
/** Lo que ya se está contando en la sucursal: [producto, presentación (0 = madre), control]. */
const conteosOcupados = () => _directo(() => httpClient.get('/conteos/ocupados'));
const getConteo = (id) => _directo(() => httpClient.get(`/conteos/${id}`));
/** `contado: null` devuelve el renglón a pendiente. */
const contarItemConteo = (id, itemId, contado) => _directo(
  () => httpClient.put(`/conteos/${id}/items/${itemId}`, { contado }),
);
const cerrarConteo = (id) => _directo(() => httpClient.post(`/conteos/${id}/cerrar`, {}));
const reabrirConteo = (id) => _directo(() => httpClient.post(`/conteos/${id}/reabrir`, {}));
const marcarRecontarConteo = (id, itemId, recontar) => _directo(
  () => httpClient.post(`/conteos/${id}/items/${itemId}/recontar`, { recontar }),
);
const descartarConteo = (id) => _directo(() => httpClient.delete(`/conteos/${id}`));
const aplicarConteo = (id) => _mutate(() => httpClient.post(`/conteos/${id}/aplicar`, {}));

/* Preparación en dos listas: editar renglones, agregar/quitar y confirmar con reserva. */
const editarItemTransferencia = (id, itemId, o) => _mutate(() => httpClient.patch(`/transferencias/${id}/items/${itemId}`, o));
const agregarItemTransferencia = (id, o) => _mutate(() => httpClient.post(`/transferencias/${id}/items`, o));
const quitarItemTransferencia = (id, itemId) => _mutate(() => httpClient.delete(`/transferencias/${id}/items/${itemId}`));
/** `operadores`: los productos de granel que armó otra persona ([{ itemId, operadorId }]). */
const confirmarListaTransferencia = (id, tipo, listo, operadorId, operadores = []) => _mutate(() => httpClient.post(`/transferencias/${id}/lista`, {
  tipo, listo, usuarioId: state.ctx.usuarioId, ...(operadorId ? { operadorId } : {}), ...(operadores.length ? { operadores } : {}),
}));

/* ---------------- Historial de fraccionamiento y operadores (0102) ----------------
 * Lecturas directas: nada de esto vive en el bootstrap ni lo recarga. */
const _qs = (params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== '' && v != null) u.set(k, String(v));
  const s = u.toString();
  return s ? '?' + s : '';
};
const historialFraccionamientos = (params) => _directo(() => httpClient.get('/fraccionamientos' + _qs(params)));
/** El cuadre semanal: lo armado contra lo que salió de los paquetes (23/11/2026). Solo lectura. */
const cuadreFraccionado = (params) => _directo(() => httpClient.get('/fraccionamientos/cuadre' + _qs(params)));
const exportarFraccionamientos = (params) => _directo(() => httpClient.get('/fraccionamientos/exportar' + _qs(params)));
const operadoresFraccion = (todos = false) => _directo(() => httpClient.get('/fraccionamientos/operadores' + (todos ? '?todos=1' : '')));
const crearOperadorFraccion = (o) => _directo(() => httpClient.post('/fraccionamientos/operadores', o));
const editarOperadorFraccion = (id, o) => _directo(() => httpClient.patch('/fraccionamientos/operadores/' + id, o));
/* Pedidos de fraccionado de la Distribuidora (0169): no mueven stock; se cierran al registrar lo fraccionado con `pedidoId`. */
const pedidosFraccion = () => _directo(() => httpClient.get('/pedidos-fraccion'));
const guardarPedidoFraccion = (id, o) => _directo(() => (id ? httpClient.put('/pedidos-fraccion/' + id, o) : httpClient.post('/pedidos-fraccion', o)));
const descartarPedidoFraccion = (id) => _directo(() => httpClient.delete('/pedidos-fraccion/' + id));
/** Recepción CONTADA: items = [{itemId, cantidadRecibida}]. La diferencia genera incidencia sola. */
const recibirTransferencia = (id, o) => _mutate(() => httpClient.post('/transferencias/' + id + '/recibir', o));
/** El libro del almacén: una fila por documento, valuada a costo congelado. */
const operacionesAlmacen = (q = '') => httpClient.get('/operaciones/almacen' + q);

const crearIncidencia = (o) => _mutate(() => httpClient.post('/incidencias', o));
const avanzarIncidencia = (id) => _mutate(() => httpClient.post('/incidencias/' + id + '/avanzar'));
/* `contado` solo viaja en la resolución `ajustado` de una venta sin stock:
 * es cuánto hay EN LA GÓNDOLA, y el stock queda en ese número. */
const resolverIncidencia = (id, resolucion, contado) => _mutate(() => httpClient.post('/incidencias/' + id + '/resolver',
  contado === undefined ? { resolucion } : { resolucion, contado }));
/**
 * La orden de pedido al cerrarse (10/11/2026): la tarjeta queda en Solicitado
 * con «Pedido enviado» (o suma la nota a la que ya estaba). Los `renglones`
 * ({ productoId, cantidad, unidad }) quedan como «pedido anterior» (0235).
 */
const anotarPedidoProveedor = async (proveedorId, notas, renglones) => {
  const r = await _directo(() => httpClient.post('/pedidos-proveedor/directo', { proveedorId, notas, enviado: true, renglones }));
  /* Un pedido enviado saca a ese proveedor de Bajos en stock (y del globito) en el acto; también del de Coffit si está abierto. */
  if (r.ok) {
    refrescarBajos(true);
    if (state.bajosCoffit) refrescarBajosCoffit();
  }
  return r;
};
/** El último pedido copiado o mandado a un proveedor desde la orden de pedido (0165): uno solo, el nuevo pisa al anterior. */
const ultimoPedido = (proveedorId) => _directo(() => httpClient.get(`/orden-pedido/ultimo/${proveedorId}`));
/** Lo que entró la última vez de cada producto de este proveedor (9/12/2026): `{ productos: [{ productoId, fecha, cantidad, … }] }`. */
const ultimoIngresoPorProducto = (proveedorId) => _directo(() => httpClient.get(`/orden-pedido/ultimo-ingreso/${proveedorId}`));
/** Desde cuándo está en 0 cada artículo en cada sucursal (el mismo cálculo de Alt+F3): `{ items: [{ productoId, presentacionId, sucursalId, desde, contar }] }`. */
const sinStockDesde = () => _directo(() => httpClient.get('/movimientos/sin-stock-desde'));
const guardarUltimoPedido = (proveedorId, texto) => _directo(() => httpClient.put(`/orden-pedido/ultimo/${proveedorId}`, { texto }));
/** Los recordatorios del proveedor (0181); vacío la borra. Devuelve `{ nota }`. */
const guardarNotaPedido = (proveedorId, texto) => _directo(() => httpClient.put(`/orden-pedido/nota/${proveedorId}`, { texto }));
/*
 * BAJOS EN STOCK (12/10/2026). La venta de 30 días por producto y la regla
 * vienen de la API; el stock y los productos ya están acá. `datosBajos` pide
 * otra sucursal (o 'todas'); `refrescarBajos` guarda la de la Distribuidora
 * para el globito del menú, y no repregunta antes de 5 minutos salvo que se
 * fuerce. `analisisBajos` es la MISMA cuenta para la sección y el globito.
 * `refrescarBajosCoffit`: el de Almacén › Coffit (22/10/2026), que se pide al abrirlo.
 */
const datosBajos = (sucursalId) => _directo(() => httpClient.get('/bajos-stock' + (sucursalId ? `?sucursalId=${sucursalId}` : '')));
let _bajosEn = 0;
async function refrescarBajos(forzar = false) {
  if (!forzar && state.bajos && Date.now() - _bajosEn < 5 * 60_000) return state.bajos;
  const r = await datosBajos();
  if (r.ok) { state.bajos = r.data; _bajosEn = Date.now(); emit(); }
  return state.bajos;
}
async function refrescarBajosCoffit() {
  const r = await _directo(() => httpClient.get('/bajos-stock/coffit'));
  if (r.ok) { state.bajosCoffit = r.data; emit(); }
  return r;
}
/* La cuenta se recuerda por juego de datos (la Distribuidora del globito y la sucursal que mire la
 * sección), y vale mientras el stock y el catálogo sean los mismos. */
const _bajosMemo = new WeakMap();
function analisisBajos(datos, soloControlados = false, tipo = '', verPedidos = false) {
  if (!datos) return { proveedores: [], rojos: 0, yaPedidos: 0 };
  const vigentes = (_bajosMemo.get(datos) ?? []).filter((m) => m.stock === state.stock && m.productos === state.productos);
  const hit = vigentes.find((m) => m.solo === soloControlados && m.tipo === tipo && m.verPedidos === verPedidos);
  if (hit) return hit.valor;
  const valor = analizarBajos({
    productos: state.productos,
    disponible: indiceDisponible(state.stock, state.productos),
    datos,
    proveedorDe: (p) => formatoActivo(p)?.proveedorId ?? null,
    /* Mira TODO lo activo aunque el control general esté apagado (22/10/2026, pedido del dueño): solo
     * informa, no frena nada. Queda afuera únicamente lo marcado «nunca controlar» en la ficha. */
    controla: (p) => p.controlStock !== false,
    bultoDe: bultoDelProveedor,
    soloControlados,
    tipo,
    verPedidos,
  });
  _bajosMemo.set(datos, [...vigentes, { stock: state.stock, productos: state.productos, solo: soloControlados, tipo, verPedidos, valor }]);
  return valor;
}
/** Cuántos proveedores están en rojo en la Distribuidora (el globito). */
const bajosRojos = () => (state.bajos ? analisisBajos(state.bajos).rojos : 0);
/** El mínimo a mano de un producto (0 = automático). Se refleja en el catálogo sin recargar. */
async function guardarStockMinimo(productoId, stockMin) {
  const r = await _directo(() => httpClient.patch(`/bajos-stock/minimo/${productoId}`, { stockMin }));
  if (r.ok) {
    state.productos = state.productos.map((p) => (p.id === productoId ? { ...p, stockMin: r.data.stockMin } : p));
    emit();
  }
  return r;
}
/** Cierra en bloque las ventas sin stock anteriores al control de su producto (0159). Sin sucursal: todas. */
const cerrarIncidenciasAnteriores = (sucursalId) => _mutate(() => httpClient.post('/incidencias/cerrar-anteriores',
  sucursalId ? { sucursalId } : {}));

/**
 * Un `<input type="date">` entrega `yyyy-mm-dd`, que `new Date()` interpreta
 * como medianoche UTC. En UTC−3 eso se muestra como el día ANTERIOR. Anclarlo
 * al mediodía local deja la fecha calendario intacta en cualquier huso.
 */
function _fechaLocal(v) {
  if (!v) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00` : v;
}

/** Los echeqs ya hechos que cubren parte del saldo de la factura (0205): [{ echeqId, importe }]. */
const _echeqsImputados = (o) => (o.echeqs || [])
  .map((x) => ({ echeqId: Number(x.echeqId), importe: Number(x.importe) || 0 }))
  .filter((x) => x.echeqId && x.importe > 0);

/**
 * UN COSTO A ACTUALIZAR DESDE «IMPACTO EN PRECIOS». Hasta el 25/11/2026 acá se
 * perdían `descuento` (trasladar el descuento del papel al formato) y
 * `descuentoPapel` (el neto del papel en un formato en precio final), y también
 * `confirmarSaltos`: la pantalla los armaba y la API nunca los recibía.
 */
const _costoPedido = (x) => ({
  productoId: Number(x.productoId),
  costo: Number(x.costo) || 0,
  cantidad: Number(x.cantidad) > 0 ? Number(x.cantidad) : undefined,
  descuento: x.descuento != null && x.descuento !== '' ? Number(x.descuento) : undefined,
  descuentoPapel: Number(x.descuentoPapel) > 0 ? Number(x.descuentoPapel) : undefined,
});

function _cleanComprobante(o) {
  return {
    tipo: o.tipo, letra: o.letra, puntoVenta: o.puntoVenta,
    fecha: _fechaLocal(o.fecha), fechaCarga: _fechaLocal(o.fechaCarga),
    proveedorId: Number(o.proveedorId),
    sucursalId: o.sucursalId != null && o.sucursalId !== '' ? Number(o.sucursalId) : undefined,
    numero: o.numero != null && o.numero !== '' ? Number(o.numero) : undefined,
    condicionPago: o.condicionPago, recepcion: !!o.recepcion,
    vencimientoPago: _fechaLocal(o.vencimientoPago), observaciones: o.observaciones || '',
    /*
     * De la bandeja de facturas subidas: el CAE que salió del QR y la lectura
     * que este comprobante viene a cerrar. Sin `lecturaId` acá, el papel se
     * cargaba pero la bandeja se quedaba con la factura marcada como pendiente
     * para siempre (la lista de abajo ya se tragó cuatro campos por lo mismo).
     */
    cae: o.cae || undefined,
    lecturaId: o.lecturaId != null && o.lecturaId !== '' ? Number(o.lecturaId) : undefined,
    /*
     * La factura que esta NC/ND ajusta. Sin esto la nota quedaba flotando: restaba
     * de la deuda TOTAL del proveedor pero la factura seguía ofreciendo su importe
     * entero para pagar, y el que paga factura por factura le pagaba de más.
     */
    refComprobanteId: o.refComprobanteId != null && o.refComprobanteId !== ''
      ? Number(o.refComprobanteId) : undefined,
    /*
     * EL PIE DE LA FACTURA. El descuento general y las percepciones que trajo el
     * papel: sin estos campos acá se perdían en silencio y el total del sistema
     * quedaba distinto del de la factura (esta función ya se tragó
     * `usuarioId`, `cantidad` y `activarProveedor` por la misma razón —
     * agregar un campo al modal y olvidarse de esta lista).
     */
    bonificacion: Number(o.bonificacion) || 0,
    bonificacionImporte: Number(o.bonificacionImporte) || 0,
    percepciones: (o.percepciones || [])
      .filter((p) => (p?.nombre ?? '').trim() && Number(p.importe) > 0)
      .map((p) => ({
        nombre: String(p.nombre).trim(),
        alicuota: Number(p.alicuota) || 0,
        base: p.base === 'total' ? 'total' : 'neto',
        importe: Number(p.importe) || 0,
      })),
    /* Los renglones del papel marcados «de prueba» (0242): suman al total, no son productos. */
    renglonesPrueba: o.renglonesPrueba?.length ? o.renglonesPrueba : undefined,
    /* La venta por bulto cerrado que pasa al bulto nuevo (0243): viaja con el costo del formato. */
    ventaPorBulto: o.ventaPorBulto?.length ? o.ventaPorBulto : undefined,
    /* Los fletes del transporte que trajo esta mercadería (0244): quedan vinculados a este papel. */
    fletes: o.fletes?.length ? o.fletes.map(Number).filter(Boolean) : undefined,
    /* Lo que llegó de lo que se contó, la otra mitad que se sumó y las diferencias que este papel cubre (0248). */
    llegaron: o.llegaron?.length ? o.llegaron.map((x) => ({ productoId: Number(x.productoId), cantidad: Number(x.cantidad) })) : undefined,
    otraMitadId: o.otraMitadId ? Number(o.otraMitadId) : undefined,
    cubreDiferencias: o.cubreDiferencias?.length
      ? o.cubreDiferencias.map((x) => ({ diferenciaId: Number(x.diferenciaId), cantidad: Number(x.cantidad) })) : undefined,
    /*
     * Costos que el usuario aceptó actualizar desde "Impacto en precios".
     * `cantidad` es el tamaño del bulto de ESTA entrega (kg o unidades) y viaja
     * JUNTO al costo porque son un solo hecho: "la bolsa de 20 kg sale
     * $40.000". Mandar el precio nuevo con los kilos viejos dejaría el $/kg
     * —que es lo que fija la góndola— mintiendo.
     */
    actualizarCostos: (o.actualizarCostos || []).map(_costoPedido),
    /* Los saltos de costo de más de ×3 que se tildaron «Es correcto» (sin esto la API los frena siempre). */
    confirmarSaltos: o.confirmarSaltos?.length ? o.confirmarSaltos.map(Number).filter(Boolean) : undefined,
    /** Productos cuyo proveedor activo pasa a ser el de este comprobante. */
    activarProveedor: (o.activarProveedor || []).map(Number).filter(Boolean),
    /**
     * El pago, en el mismo acto de cargar el comprobante: los pagos de sucursal
     * que esta factura toma (así se APLICAN) y el resto que se paga ahora.
     */
    tomarPagos: (o.tomarPagos || [])
      .map((x) => ({ pagoId: Number(x.pagoId), importe: Number(x.importe) || 0 }))
      .filter((x) => x.pagoId && x.importe > 0),
    /*
     * COMPROMISOS (0068): las cuotas con que el proveedor diferido promete
     * pagar el saldo. Esta lista YA se tragó siete campos por olvidarse de
     * agregarlos acá (el séptimo, los echeqs) — que no sea el octavo.
     */
    compromisos: (o.compromisos || [])
      .map((k) => ({ importe: Number(k.importe) || 0, fechaVenc: k.fechaVenc, obs: k.obs || undefined }))
      .filter((k) => k.importe > 0 && k.fechaVenc),
    echeqs: _echeqsImputados(o),
    pagoContado: o.pagoContado && Number(o.pagoContado.importe) > 0
      ? {
        importe: Number(o.pagoContado.importe),
        medio: o.pagoContado.medio || 'efectivo',
        cuentaPropiaId: Number(o.pagoContado.cuentaPropiaId) || undefined,
        cuentaAMano: o.pagoContado.cuentaAMano,
        cajaSesionId: o.pagoContado.cajaSesionId != null ? Number(o.pagoContado.cajaSesionId) : undefined,
        referencia: o.pagoContado.referencia || undefined,
      }
      : undefined,
    /*
     * Quién lo cargó. Por defecto el usuario operativo (el de la sesión): sin
     * esto el cambio de precio que dispara la recepción queda sin autor, y ni
     * la auditoría ni el aviso a los cajeros pueden decir quién lo hizo.
     */
    usuarioId: o.usuarioId != null ? Number(o.usuarioId) : (state.ctx.usuarioId ?? undefined),
    items: (o.items || []).map((it) => ({
      productoId: Number(it.productoId),
      presentacionId: it.presentacionId != null && it.presentacionId !== '' ? Number(it.presentacionId) : undefined,
      cantidad: Number(it.cantidad) || 0, costoUnitario: Number(it.costoUnitario) || 0,
      descuento: Number(it.descuento) || 0, iva: it.iva != null ? Number(it.iva) : 21,
      /*
       * Del renglón leído del PDF: el código del artículo como lo imprime el
       * proveedor y la descripción del papel. Alimentan el MAPEO APRENDIDO
       * (la próxima factura reconoce el artículo sola). Esta lista ya se tragó
       * campos en silencio — si el ítem gana un campo, va acá también.
       */
      codigoProveedor: it.codigoProveedor ? String(it.codigoProveedor) : undefined,
      descripcionPapel: it.descripcionPapel ? String(it.descripcionPapel) : undefined,
      /* El código del papel pasa al formato del producto (12/10/2026). */
      guardarCodigo: it.guardarCodigo ? true : undefined,
      /* El renglón es para Coffit (0119). Faltaba acá: el tilde por renglón no
       * llegaba al servidor (12/10/2026). */
      paraCafeteria: it.paraCafeteria ? true : undefined,
      /* El bulto con que se cargó (0161): el detalle lo muestra como la factura. */
      porBulto: Number(it.porBulto) > 1 ? Number(it.porBulto) : undefined,
      /* O el display, si el renglón se cargó por display (0203). */
      porDisplay: Number(it.porDisplay) > 1 ? Number(it.porDisplay) : undefined,
      /* Los kg del papel si vino al peso (0250): el kilo de Coffit sale del peso real. */
      kgPapel: Number(it.kgPapel) > 0 ? Number(it.kgPapel) : undefined,
    })),
  };
}
const crearComprobante = (o) => _mutate(() => httpClient.post('/comprobantes', _cleanComprobante(o)));
/** La góndola que dejaría la factura, calculada por el servidor (26/9/2026). No graba nada. */
const proyectarPrecios = (body) => httpClient.post('/comprobantes/proyectar-precios', body);
/** La otra mitad (factura A ↔ liquidación) del papel que se carga, con sus precios (21/11/2026). No graba nada. */
const otraMitad = (q) => httpClient.get(`/comprobantes/otra-mitad?${new URLSearchParams(q)}`);
/** Facturas A y liquidaciones de proveedores mitad y mitad sin su otra mitad a ±7 días (25/11/2026). */
const mitadesSinCargar = () => httpClient.get('/comprobantes/mitades-sin-cargar');
/**
 * LLEGÓ LA FACTURA DE UN REMITO (26/8): el remito PASA A SER la factura, sin
 * volver a mover stock. Los renglones viajan por `itemId` (los del remito) y
 * solo llevan lo que el papel puede traer distinto: precio, descuento e IVA.
 */
/**
 * ANULAR UN COMPROBANTE (0106). La vista previa es una lectura: qué frena y qué
 * se deshace. La anulación vuelve a calcular todo en el servidor.
 */
const anulacionComprobante = (id) => httpClient.get(`/comprobantes/${id}/anulacion`);
const anularComprobante = (id, motivo) => _mutate(() => httpClient.post(`/comprobantes/${id}/anular`, { motivo }));
const facturarRemito = (remitoId, o) => _mutate(() => httpClient.post(`/comprobantes/${remitoId}/facturar`, {
  letra: o.letra, puntoVenta: o.puntoVenta,
  numero: o.numero != null && o.numero !== '' ? Number(o.numero) : undefined,
  fecha: _fechaLocal(o.fecha), fechaCarga: _fechaLocal(o.fechaCarga),
  vencimientoPago: _fechaLocal(o.vencimientoPago), observaciones: o.observaciones || '',
  cae: o.cae || undefined,
  lecturaId: o.lecturaId != null && o.lecturaId !== '' ? Number(o.lecturaId) : undefined,
  bonificacion: Number(o.bonificacion) || 0,
  bonificacionImporte: Number(o.bonificacionImporte) || 0,
  percepciones: (o.percepciones || [])
    .filter((p) => (p?.nombre ?? '').trim() && Number(p.importe) > 0)
    .map((p) => ({
      nombre: String(p.nombre).trim(),
      alicuota: Number(p.alicuota) || 0,
      base: p.base === 'total' ? 'total' : 'neto',
      importe: Number(p.importe) || 0,
    })),
  actualizarCostos: (o.actualizarCostos || []).map(_costoPedido),
  confirmarSaltos: o.confirmarSaltos?.length ? o.confirmarSaltos.map(Number).filter(Boolean) : undefined,
  activarProveedor: (o.activarProveedor || []).map(Number).filter(Boolean),
  tomarPagos: (o.tomarPagos || [])
    .map((x) => ({ pagoId: Number(x.pagoId), importe: Number(x.importe) || 0 }))
    .filter((x) => x.pagoId && x.importe > 0),
  compromisos: (o.compromisos || [])
    .map((k) => ({ importe: Number(k.importe) || 0, fechaVenc: k.fechaVenc, obs: k.obs || undefined }))
    .filter((k) => k.importe > 0 && k.fechaVenc),
  echeqs: _echeqsImputados(o),
  pagoContado: o.pagoContado && Number(o.pagoContado.importe) > 0
    ? {
      importe: Number(o.pagoContado.importe),
      medio: o.pagoContado.medio || 'efectivo',
      cuentaPropiaId: Number(o.pagoContado.cuentaPropiaId) || undefined,
      cuentaAMano: o.pagoContado.cuentaAMano,
      cajaSesionId: o.pagoContado.cajaSesionId != null ? Number(o.pagoContado.cajaSesionId) : undefined,
      referencia: o.pagoContado.referencia || undefined,
    }
    : undefined,
  usuarioId: o.usuarioId != null ? Number(o.usuarioId) : (state.ctx.usuarioId ?? undefined),
  items: (o.items || []).map((it) => ({
    itemId: Number(it.itemId),
    costoUnitario: Number(it.costoUnitario) || 0,
    descuento: Number(it.descuento) || 0,
    iva: it.iva != null ? Number(it.iva) : 21,
  })),
}));
/** Las facturas de este proveedor que una NC/ND puede ajustar, con su saldo real. */
const facturasReferenciables = (proveedorId) => httpClient.get('/comprobantes/referenciables/' + proveedorId);
/** Los fletes de un transporte que esperan la factura o el remito de este proveedor (0244). */
const fletesSinPapel = (proveedorId) => httpClient.get('/comprobantes/fletes-sin-papel/' + proveedorId);
/** El flete real del proveedor con IVA, de los últimos meses: la referencia del flete % de su formato de compra. */
const fleteReal = (proveedorId) => httpClient.get('/comprobantes/flete-real/' + proveedorId);
/** Las diferencias de entrega pendientes de un proveedor (0248): 'faltante' o 'sobrante'. */
const diferenciasPendientes = (proveedorId, tipo) => httpClient.get(`/comprobantes/diferencias-pendientes?proveedorId=${proveedorId}&tipo=${tipo}`);
/** Lo que llegó distinto de un papel y lo que cubrió de otros (0248). */
const diferenciasDelComprobante = (id) => httpClient.get(`/comprobantes/${id}/diferencias`);
/** Los fletes vinculados a un comprobante: lo que costó traer esa mercadería (0244). */
const fletesDelComprobante = (id) => httpClient.get(`/comprobantes/${id}/fletes`);

/* ---- Pagos en sucursal (plata a cuenta de proveedores de MERCADERÍA) ---- */
/**
 * El pago nace en la caja de una sucursal (módulo Ventas) con destino
 * "mercaderia" y espera acá a que el administrador cargue la factura y lo
 * aplique. Lecturas directas (no viven en el snapshot del store: crecen y se
 * filtran); las mutaciones pasan por `_mutate` para refrescar lo abierto —
 * aplicar un pago cambia el `pagado` de los comprobantes.
 */
const _qsPagos = (filtros = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filtros)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const q = p.toString();
  return q ? `?${q}` : '';
};
const pagosSucursal = (filtros) => httpClient.get('/pagos-proveedor' + _qsPagos({ destino: 'mercaderia', ...filtros }));
const pagoSucursal = (id) => httpClient.get('/pagos-proveedor/' + id);
/** Compras › Pagos realizados: todos los pagos a proveedores, de mercadería y de gastos. */
const pagosRealizados = (filtros) => httpClient.get('/pagos-proveedor' + _qsPagos(filtros));
const pagosDisponibles = (proveedorId) => httpClient.get(`/pagos-proveedor/disponibles/${proveedorId}?destino=mercaderia`);
/** Turno abierto de una sucursal, o null. Lo usa el pago al contado del comprobante. */
const cajaAbierta = (sucursalId) => httpClient.get(`/caja/actual/${sucursalId}`);
const pagosDocsPendientes = (proveedorId) => httpClient.get(`/pagos-proveedor/pendientes/${proveedorId}?destino=mercaderia`);
/** Los echeqs ya hechos al proveedor con plata que todavía no cubre ninguna factura (0205). */
const echeqsDisponibles = (proveedorId) => httpClient.get(`/echeqs?filtro=disponibles&proveedorId=${proveedorId}`);
const imputarPago = (id, imputaciones, usuarioId) => _mutate(() => httpClient.post(`/pagos-proveedor/${id}/imputar`, { imputaciones, usuarioId }));
const quitarImputacionPago = (imputacionId) => _mutate(() => httpClient.delete('/pagos-proveedor/imputaciones/' + imputacionId));
const anularPago = (id, motivo) => _mutate(() => httpClient.post(`/pagos-proveedor/${id}/anular`, { motivo }));
const moverDestinoPago = (id, destino) => _mutate(() => httpClient.patch(`/pagos-proveedor/${id}/destino`, { destino }));
/** El PAPEL del pago (nº de remito y concepto). No toca plata: la cajera paga
 *  el flete con el camión en la puerta y el remito lo tiene el administrativo. */
const actualizarPapelPago = (id, datos) => _mutate(() => httpClient.patch(`/pagos-proveedor/${id}/papel`, datos));

/* ---- Cafetería (coffit) ----
 * El envío es un PUNTO DE SALIDA a costo: el ERP no lleva el stock del café
 * (coffit es el dueño). Crear/anular pasan por `_mutate` porque mueven stock. */
const enviosCafeteria = (filtros) => httpClient.get('/cafeteria/envios' + _qsPagos(filtros || {}));
const envioCafeteria = (id) => httpClient.get('/cafeteria/envios/' + id);
const resumenCafeteria = (filtros) => httpClient.get('/cafeteria/resumen' + _qsPagos(filtros || {}));
/** Lo que es del café y está guardado en las sucursales (0101): artículos exclusivos, a costo. */
const depositoCafeteria = () => httpClient.get('/cafeteria/deposito');
/** Lo enviado a coffit en el período, agregado por artículo (con filtros). */
const metricaCafeteria = (filtros) => httpClient.get('/cafeteria/metrica' + _qsPagos(filtros || {}));
/** Compras y gastos de Coffit en detalle (29/9/2026): los mismos totales que el resumen. */
const comprasCafeteria = (filtros) => httpClient.get('/cafeteria/compras' + _qsPagos(filtros || {}));
const gastosCafeteria = (filtros) => httpClient.get('/cafeteria/gastos' + _qsPagos(filtros || {}));
/* LA CUENTA CORRIENTE CON COFFIT (0120). No tocan el inventario: sin recargarlo. */
const cuentaCoffit = (filtros) => httpClient.get('/cafeteria/cuenta' + _qsPagos(filtros || {}));
/** La marca de conciliación de la cuenta con Coffit (16/11/2026): lo de antes de ese día queda congelado. */
const conciliarCoffit = () => httpClient.post('/cafeteria/cuenta/conciliar', {});
const desconciliarCoffit = () => httpClient.delete('/cafeteria/cuenta/conciliar');
const movimientoCoffit = (o) => _sinRecargar(() => httpClient.post('/cafeteria/cuenta/movimientos', o));
const anularMovimientoCoffit = (id, motivo) => _sinRecargar(() => httpClient.post(`/cafeteria/cuenta/movimientos/${id}/anular`, { motivo }));
const cerrarCuentaCoffit = (o) => _sinRecargar(() => httpClient.post('/cafeteria/cuenta/cierres', o));
const reabrirCierreCoffit = (id, motivo) => _sinRecargar(() => httpClient.post(`/cafeteria/cuenta/cierres/${id}/reabrir`, { motivo }));
const cierreCoffit = (id) => httpClient.get(`/cafeteria/cuenta/cierres/${id}`);
/* LOS PROVEEDORES DE COFFIT y LO QUE PAGÓ ELLA (0228, 16/11/2026). El pago es un
 * pago a proveedor común con medio «pago_coffit»: salda las facturas y entra a su
 * favor en la cuenta. No mueve stock: sin recargar el inventario. */
const proveedoresCoffit = (filtros) => httpClient.get('/cafeteria/proveedores' + _qsPagos(filtros || {}));
const pagoDeCoffit = (o) => _sinRecargar(() => httpClient.post('/pagos-proveedor', { ...o, medio: 'pago_coffit', destino: 'mercaderia' }));
/** El costo al que va a salir cada producto hacia Coffit (última factura). */
const costosSalidaCafeteria = (ids) => httpClient.get('/cafeteria/costos-salida?ids=' + (ids || []).join(','));
/** Último costo declarado por la cafetería, por `producto-presentación`. Se
 *  propone en el formulario de entrada: es una sugerencia, no un dato. */
const costosEntradaCafeteria = () => httpClient.get('/cafeteria/costos-entrada');
/* Los productos que elabora la cafetería: su propia puerta al catálogo, con lo
 * justo (nombre, si se cuenta o se pesa, y el precio del mostrador). */
const productosCafeteria = () => httpClient.get('/cafeteria/productos');
const crearProductoCafeteria = (o) => _mutate(() => httpClient.post('/cafeteria/productos', o));
const editarProductoCafeteria = (id, o) => _mutate(() => httpClient.patch(`/cafeteria/productos/${id}`, o));
/** El precio de lo que elabora Coffit (8/10/2026): fijo o por markup, lo pone Sabor y Aroma. */
const precioProductoCafeteria = (id, o) => _mutate(() => httpClient.patch(`/cafeteria/productos/${id}/precio`, o));
const bajaProductoCafeteria = (id, activar) => _mutate(() => httpClient.post(`/cafeteria/productos/${id}/baja`, { activar }));
const crearEnvioCafeteria = (o) => _mutate(() => httpClient.post('/cafeteria/envios', { usuarioId: state.ctx.usuarioId ?? undefined, ...o }));
/**
 * Editar un envío YA ENVIADO: la API revierte el egreso viejo y aplica el
 * nuevo en una transacción. `version` viaja para que dos pantallas abiertas no
 * se pisen en silencio: la que quedó vieja recibe un error claro.
 */
const editarEnvioCafeteria = (id, o) => _mutate(() => httpClient.put(`/cafeteria/envios/${id}`, { usuarioId: state.ctx.usuarioId ?? undefined, ...o }));

/* ---- Pedidos de la cafetería (la demanda; el envío los cumple y los cierra) ---- */
const pedidosCafeteria = (filtros) => httpClient.get('/cafeteria/pedidos' + _qsPagos(filtros || {}));
const pedidoCafeteria = (id) => httpClient.get('/cafeteria/pedidos/' + id);
const crearPedidoCafeteria = (o) => _mutate(() => httpClient.post('/cafeteria/pedidos', { usuarioId: state.ctx.usuarioId ?? undefined, ...o }));
const tomarPedidoCafeteria = (id) => _mutate(() => httpClient.post(`/cafeteria/pedidos/${id}/tomar`, {}));
const anularPedidoCafeteria = (id, motivo) => _mutate(() => httpClient.post(`/cafeteria/pedidos/${id}/anular`, { motivo, usuarioId: state.ctx.usuarioId ?? undefined }));
/** Anular = reversión completa del egreso; sube la versión y coffit lo deshace. */
/** La pérdida del mes, contada en el servidor (no sobre los últimos 300 movimientos). */
const perdidasMesVencimientos = (f = {}) => {
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v != null && v !== '')).toString();
  return httpClient.get('/vencimientos/perdidas-mes' + (qs ? `?${qs}` : ''));
};
/** Controlar y recibir (0113): un número por renglón, contado contra el remito. */
const recibirEnvioCafeteria = (id, o) => _mutate(() => httpClient.post(`/cafeteria/envios/${id}/recibir`, o));
const anularEnvioCafeteria = (id, motivo) => _mutate(() => httpClient.post(`/cafeteria/envios/${id}/anular`, { motivo, usuarioId: state.ctx.usuarioId ?? undefined }));

/* ---- Vencimientos (el vigía de fechas, sin lote) ----
 *
 * Los registros NO son stock: lecturas directas, fuera del snapshot (crecen
 * con cada control). En el bootstrap viaja solo el CONTADOR de urgentes para
 * el globito. Las mutaciones SÍ pasan por `_mutate`: procesar puede bajar
 * stock de verdad (movimiento 'vencido') y el contador del globito cambia. */
const vencimientos = () => httpClient.get('/vencimientos');
const resumenVencimientos = () => httpClient.get('/vencimientos/resumen');
const reportesVencimientos = (periodo) => httpClient.get('/vencimientos/reportes?periodo=' + encodeURIComponent(periodo || 'mes'));
const crearSesionVencimientos = (o) => _mutate(() => httpClient.post('/vencimientos/sesiones', { usuarioId: state.ctx.usuarioId ?? undefined, ...o }));
const editarVencimiento = (id, o) => _mutate(() => httpClient.put(`/vencimientos/${id}`, o));
const eliminarVencimiento = (id) => _mutate(() => httpClient.delete(`/vencimientos/${id}`));
const procesarVencimiento = (id, o) => _mutate(() => httpClient.post(`/vencimientos/${id}/procesar`, { usuarioId: state.ctx.usuarioId ?? undefined, ...o }));
/* El cruce oferta ↔ mercadería vigilada. La oferta NO se crea acá: se arma en el
 * motor de Ventas (un solo lugar para crear ofertas en todo el sistema) y el
 * registro queda atado a ella. Esto es la lectura de ese cruce. */
const ofertasVencimientos = () => httpClient.get('/vencimientos/ofertas');
/* Las reglas de oferta por rango (0188): el sistema arma y escala las ofertas
 * solo. Cambian precios de la caja, no el inventario: sin bajar el snapshot. */
const reglasVencimientos = () => httpClient.get('/vencimientos/reglas');
const guardarReglasVencimientos = (reglas) => _sinRecargar(() => httpClient.put('/vencimientos/reglas', { reglas }));
const aplicarReglasVencimientos = () => _sinRecargar(() => httpClient.post('/vencimientos/reglas/aplicar', {}));
const volverAReglaVencimiento = (id) => _sinRecargar(() => httpClient.post(`/vencimientos/${id}/volver-a-regla`, {}));

/* ---- Facturas por procesar (la bandeja de papeles subidos) ----
 *
 * Lecturas directas, sin pasar por el snapshot del store: la bandeja crece y se
 * filtra, y el panel la pide con su filtro. Lo único que viaja en el bootstrap
 * es el CONTADOR de pendientes, para el globito del menú.
 *
 * Las mutaciones tampoco pasan por `_mutate`: subir o descartar un papel no
 * cambia nada del inventario, así que refrescar el store entero sería tirar
 * abajo el catálogo por nada. El que sí lo hace es `crearComprobante`, y ahí el
 * `lecturaId` cierra la bandeja del lado de la API.
 */
const lecturasFactura = (estado, q = '') => {
  const p = new URLSearchParams();
  if (estado) p.set('estado', estado);
  if (q.trim()) p.set('q', q.trim());
  const qs = p.toString();
  return httpClient.get('/facturas/lecturas' + (qs ? `?${qs}` : ''));
};
const lecturaFactura = (id) => httpClient.get('/facturas/lecturas/' + id);
const subirFactura = (o) => httpClient.post('/facturas/lecturas', {
  usuarioId: state.ctx.usuarioId ?? undefined,
  // La sucursal del que sube es la MEJOR PISTA de dónde entró la mercadería —
  // la cajera de Express 2 fotografía lo que recibió Express 2— pero sigue
  // siendo editable: el papel no dice la sucursal y nadie puede adivinarla.
  sucursalId: state.ctx.sucursalId ?? undefined,
  ...o,
});
const agregarPaginaFactura = (id, archivo) => httpClient.post(`/facturas/lecturas/${id}/archivos`, archivo);
const borrarPaginaFactura = (archivoId) => httpClient.delete('/facturas/archivos/' + archivoId);
const guardarLecturaFactura = (id, patch) => httpClient.put('/facturas/lecturas/' + id, patch);
const descartarLecturaFactura = (id, motivo) => httpClient.post(`/facturas/lecturas/${id}/descartar`, { motivo });
const recuperarLecturaFactura = (id) => httpClient.post(`/facturas/lecturas/${id}/recuperar`, {});
/** "Esta factura ya la había cargado a mano": engancha el papel al comprobante. */
const vincularLecturaFactura = (id, comprobanteId) => _mutate(() => httpClient.post(`/facturas/lecturas/${id}/vincular`, { comprobanteId }));
/** URL directa del papel: va en un <img src> o se abre en una pestaña. */
/*
 * EL PAPEL DE UNA FACTURA, con la credencial (25/8). Desde que la API se cerró,
 * la URL cruda en un `<img src>` o un `<a href>` recibía 401 — la etiqueta no
 * puede mandar el token — y la bandeja mostraba miniaturas rotas. Devuelve una
 * promesa con una URL `blob:` local, bajada con el Bearer y cacheada.
 */
const papelFactura = (archivoId) => httpClient.urlProtegida(`/facturas/archivos/${archivoId}`);
/*
 * LA LECTURA CON IA (0153): la hace el servidor (la clave de la IA nunca llega
 * al navegador). La factura se lee sola al subirla; acá se pide leer (o
 * volver a leer), la propuesta de carga y que la IA elija entre candidatos.
 */
const iaFacturas = () => httpClient.get('/facturas/ia/estado');
const iaConfigFacturas = (o) => httpClient.put('/facturas/ia/config', o);
/** Leer estas facturas con la IA; sin ids, todas las pendientes sin leer. */
const leerFacturasConIa = (ids) => httpClient.post('/facturas/ia/leer', ids?.length ? { ids } : {});
const propuestaIa = (id) => httpClient.get(`/facturas/lecturas/${id}/propuesta`);
const elegirConIa = (id) => httpClient.post(`/facturas/lecturas/${id}/elegir`, {});
const espacioFacturas = () => httpClient.get('/facturas/espacio');
const liberarFacturas = () => httpClient.post('/facturas/liberar', {});

/* ---- Costos y márgenes ----
 * La previsualización se calcula en el navegador (el store ya tiene costos y
 * márgenes), así que acá solo viajan los cambios aprobados. `historial` es
 * lectura pura; el resto refresca porque mueve todos los precios derivados. */
/* ---- Percepciones del proveedor (las que cobra al pie de sus facturas) ---- */
const percepcionesProveedor = (id) => httpClient.get(`/proveedores/${id}/percepciones`);
const guardarPercepcionesProveedor = (id, percepciones) => _mutate(() => httpClient.put(`/proveedores/${id}/percepciones`, { percepciones }));

/** Importación masiva: la API escribe el catálogo entero en una transacción.
 *  La del PADRÓN de proveedores vive en el módulo Proveedores (27/8). */
const importarCatalogo = (proveedorId, items) => _mutate(() => httpClient.post('/productos/importar', { proveedorId, items }));
/** Solo costos, sin el maestro (23/9): matchea por código contra el catálogo ya cargado. */
const importarCostos = (proveedorId, items) => _mutate(() => httpClient.post('/productos/importar-costos', { proveedorId, items }));
/** Solo el formato de venta de un proveedor (28/9/2026): ver `domain/importarFormatosVenta.js`. */
const importarFormatosVenta = (cuerpo) => _mutate(() => httpClient.post('/productos/importar-formatos-venta', cuerpo));
/** La guía por proveedor: la última importación de costos y de formatos de venta de cada uno. */
const importacionesPorProveedor = () => httpClient.get('/productos/importaciones-por-proveedor');
/** Pasar artículos de una lista a otra (28/9/2026) y quién más usa una lista. */
const moverLista = (o) => _mutate(() => httpClient.post('/productos/mover-lista', o));
const usoLista = (id) => httpClient.get(`/listas/${id}/uso`);
/**
 * Agregar productos a una lista de a muchos (15/12/2026, la «venta de a 3»).
 * La vista previa (`simular`) no toca nada y no recarga; grabar sí.
 */
const simularAgregarALista = async (o) => {
  try { return { ok: true, ...(await httpClient.post('/productos/agregar-a-lista', { ...o, simular: true })) }; } catch (e) { return _fallo(e); }
};
const agregarALista = (o) => _mutate(() => httpClient.post('/productos/agregar-a-lista', { ...o, simular: false }));
/** Sacar productos de una lista de a muchos (15/12/2026, pantalla ESPECIAL X3). */
const quitarDeLista = (o) => _mutate(() => httpClient.post('/productos/quitar-de-lista', o));
/** Una lista nueva al FINAL del orden de preferencia (así no le gana a la Mayorista). */
const crearListaVenta = (o) => _mutate(() => httpClient.post('/listas', o));
/** Editar una lista (la PATCH pide todo: nombre, orden, activa; 0260 suma `combinaMarca`). */
const editarListaVenta = (id, o) => _mutate(() => httpClient.patch(`/listas/${id}`, o));

/**
 * ELIMINAR LISTAS VACÍAS (30/9/2026, Listas de precios). De a una en el
 * servidor (`soloVacia=1`: con artículos no borra, y frena si la usan
 * clientes, descuentos u ofertas), y el catálogo se relee UNA vez al final —
 * no una por lista. Devuelve cuáles salieron y cuáles no, con el motivo.
 */
async function borrarListasVacias(ids) {
  const hechas = []; const fallidas = [];
  for (const id of ids) {
    try {
      const r = await httpClient.delete(`/listas/${id}?soloVacia=1`);
      hechas.push({ id, desactivada: !!r?.desactivada });
    } catch (e) {
      fallidas.push({ id, error: _errMsg(e) });
    }
  }
  if (hechas.length) { try { await refetch(); } catch { /* se ve al recargar */ } }
  return { hechas, fallidas };
}
/**
 * LA TANDA DE VARIOS PROVEEDORES (28/9/2026): cada `_mutate` vuelve a bajar el
 * inventario entero (~10 MB); con un archivo de 60 proveedores eran 60
 * descargas seguidas. En la tanda se llama sin recargar y la pantalla hace UN
 * `refetch()` al final.
 */
async function _sinRecargar(fn) {
  try {
    const data = await fn();
    return Object.assign({ ok: true }, (data && typeof data === 'object') ? data : {});
  } catch (e) {
    return _fallo(e);
  }
}
const importarCostosEnTanda = (proveedorId, items) => _sinRecargar(() => httpClient.post('/productos/importar-costos', { proveedorId, items }));
const crearProveedorEnTanda = (o) => _sinRecargar(() => httpClient.post('/proveedores', o));
/** Solo categoría, subcategoría y etiquetas, sin el maestro (23/9): mismo espíritu que `importarCostos`. */
const actualizarClasificacion = (items) => _mutate(() => httpClient.post('/productos/actualizar-clasificacion', { items }));

const actualizarCostos = (o) => _mutate(() => httpClient.post('/precios/costos', o));
const actualizarMargenes = (o) => _mutate(() => httpClient.post('/precios/margenes', o));
const historialPrecios = (q = '') => httpClient.get('/precios/historial' + q);
const evolucionPrecios = (productoId) => httpClient.get('/precios/evolucion?productoId=' + productoId);
const revertirLotePrecios = (lote) => _mutate(() => httpClient.post('/precios/revertir/' + lote, {}));
/* Ajustes de markup con «deshacer» (0218): el servidor guarda el antes de cada fila. */
const ajustarMarkups = (o) => _mutate(() => httpClient.post('/precios/ajustes-markup', o));
const ajustesMarkup = () => httpClient.get('/precios/ajustes-markup');
const deshacerAjusteMarkup = (id) => _mutate(() => httpClient.post(`/precios/ajustes-markup/${id}/deshacer`, {}));

export const inventoryStore = {
  get state() { return state; },
  get loaded() { return _loaded; },
  get loadError() { return _loadError; },
  subscribe, getVersion,
  init, reset, refetch, revalidar, cargarSeccion, movimientosFiltrados,
  getProducto, getSucursal, getProveedor, getUsuario, presDe, distribuidora,
  unidadDe, presLabel, fmtCant, cant, suma, movimientosDe, valorEntry, granelLibre, enterosLibre, stockLibre, controlDe,
  rolActual, can, tiposMovPermitidos, setCtx,
  opFraccionarRegistro, opCorregirFraccionado, opSimple, descartarEstado,
  avanzarTransferencia, cancelarTransferencia,
  abrirBorradorPedido, guardarBorradorPedido, enviarBorradorPedido, descartarBorradorPedido,
  listarConteos, crearConteo, conteosOcupados, getConteo, contarItemConteo, cerrarConteo, reabrirConteo,
  marcarRecontarConteo, descartarConteo, aplicarConteo,
  editarItemTransferencia, agregarItemTransferencia, quitarItemTransferencia, confirmarListaTransferencia,
  historialFraccionamientos, exportarFraccionamientos, cuadreFraccionado,
  operadoresFraccion, crearOperadorFraccion, editarOperadorFraccion,
  pedidosFraccion, guardarPedidoFraccion, descartarPedidoFraccion,
  crearIncidencia, avanzarIncidencia, resolverIncidencia, cerrarIncidenciasAnteriores, anotarPedidoProveedor, ultimoPedido, ultimoIngresoPorProducto, sinStockDesde, guardarUltimoPedido, guardarNotaPedido,
  guardarTiendaProducto, subirFotoProducto, quitarFotoProducto, vistaTienda,
  datosBajos, refrescarBajos, refrescarBajosCoffit, analisisBajos, bajosRojos, guardarStockMinimo,
  crearProducto, editarProducto, eliminarProducto, cambiarEstadoProducto, cambiarControlStock,
  sugerenciasArchivado, archivarLote, bajaLote, clasificarLote,
  guardarPresentaciones, importarCatalogo, importarCostos, importarFormatosVenta, importacionesPorProveedor, moverLista, usoLista, simularAgregarALista, agregarALista, quitarDeLista, crearListaVenta, editarListaVenta, borrarListasVacias, importarCostosEnTanda, crearProveedorEnTanda, actualizarClasificacion,
  crearCatalogo, editarCatalogo, eliminarCatalogo, fusionarCatalogo, siguienteCodigo, siguienteEan,
  crearProveedor, editarProveedor, eliminarProveedor,
  percepcionesProveedor, guardarPercepcionesProveedor,
  guardarFormatosCompra, guardarListasProducto, guardarListasPresentacion,
  proyectarPrecios, otraMitad, mitadesSinCargar, filaPiso, precioGondola, escalaPaquete, costoPrecioPaquete,
  costoNeto, costoNetoEntry, costoPrecio, costoPrecioEntry, costosFormato, descuentoEfectivo, formatoActivo, preciosVenta, ventaFormato, precioBaseVenta, precioPaquete,
  precioFinal, redondearPrecio,
  crearComprobante, facturarRemito, anulacionComprobante, anularComprobante, getComprobante, asegurarComprobante, comprobantesDe, cuentaProveedor, saldoTotalProveedores,
  facturasReferenciables, fletesSinPapel, fleteReal, fletesDelComprobante, diferenciasPendientes, diferenciasDelComprobante,
  lecturasFactura, lecturaFactura, subirFactura, agregarPaginaFactura, borrarPaginaFactura,
  guardarLecturaFactura, descartarLecturaFactura, recuperarLecturaFactura, vincularLecturaFactura,
  papelFactura, iaFacturas, iaConfigFacturas, leerFacturasConIa, propuestaIa, elegirConIa, espacioFacturas, liberarFacturas,
  pagosSucursal, pagoSucursal, pagosRealizados, pagosDisponibles, pagosDocsPendientes, echeqsDisponibles, cajaAbierta,
  enviosCafeteria, envioCafeteria, resumenCafeteria, metricaCafeteria, costosEntradaCafeteria, depositoCafeteria,
  comprasCafeteria, gastosCafeteria,
  cuentaCoffit, movimientoCoffit, anularMovimientoCoffit, cerrarCuentaCoffit, reabrirCierreCoffit, cierreCoffit,
  proveedoresCoffit, pagoDeCoffit, conciliarCoffit, desconciliarCoffit,
  costosSalidaCafeteria,
  productosCafeteria, crearProductoCafeteria, editarProductoCafeteria, precioProductoCafeteria, bajaProductoCafeteria,
  crearEnvioCafeteria, editarEnvioCafeteria, anularEnvioCafeteria, recibirEnvioCafeteria,
  perdidasMesVencimientos,
  pedidosCafeteria, pedidoCafeteria, crearPedidoCafeteria, tomarPedidoCafeteria, anularPedidoCafeteria,
  vencimientos, resumenVencimientos, reportesVencimientos, crearSesionVencimientos,
  editarVencimiento, eliminarVencimiento, procesarVencimiento, ofertasVencimientos,
  reglasVencimientos, guardarReglasVencimientos, aplicarReglasVencimientos, volverAReglaVencimiento,
  imputarPago, quitarImputacionPago, anularPago, moverDestinoPago, actualizarPapelPago,
  actualizarCostos, actualizarMargenes, historialPrecios, evolucionPrecios, revertirLotePrecios,
  ajustarMarkups, ajustesMarkup, deshacerAjusteMarkup,
  stockBajo, incidenciasAbiertas, transferenciasPendientes, borradorDeRuta, misBorradores,
  recibirTransferencia, enviarMercaderia, operacionesAlmacen,
};
