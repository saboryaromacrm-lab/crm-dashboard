/**
 * LÓGICA DEL PUNTO DE VENTA (pura, sin React)
 * ============================================================================
 * Todo lo que el POS calcula vive acá: parseo de códigos, aritmética del
 * renglón y del ticket, y el reducer del ticket en curso. Separado de la vista
 * porque es lo que hay que poder razonar (y algún día testear) sin pantalla.
 *
 * Criterio de importes, igual que en el backend: los precios son NETOS y el
 * IVA se suma aparte.
 */
import { norm } from './constants.js';
import { codigoTerminaEn, tieneCodigo } from '../../../shared/utils/codigos.js';
import { contextoResolucion, resolverRenglon, totalRenglon } from './listas.js';

/** Los orígenes que dicen "el cajero aceptó el aviso": al retomar un ticket, el mayorista sigue aceptado. */
const ORIGENES_ACEPTADOS = new Set(['cliente', 'auto', 'marca', 'bulto', 'monto']);
import { resolverOfertas, textoDias, valeElDia } from './ofertas.js';

export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** Miles con punto, como en toda la caja. Enteros: el bulto no existe en el granel. */
const ent = (n) => Math.round(Number(n) || 0).toLocaleString('es-AR');

/* ------------------------------------------------------------------ *
 * Códigos de barras
 * ------------------------------------------------------------------ */

/**
 * Etiqueta de balanza (peso variable). Formato EAN-13 de plaza:
 *
 *     PP  IIIII  VVVVV  C
 *     │   │      │      └ dígito verificador
 *     │   │      └ valor: peso en GRAMOS, o importe con 2 decimales
 *     │   └ código interno del artículo (5 dígitos)
 *     └ prefijo configurable (por defecto 20)
 *
 * Convención de vinculación: el artículo se busca por un `codigoBarras` que
 * *termine* con esos 5 dígitos, que es como se etiquetan en la balanza.
 *
 * Devuelve `null` si no es una etiqueta de balanza; así el llamador sigue con
 * la búsqueda normal sin ramificar.
 */
export function parseEtiquetaBalanza(codigo, config) {
  if (!config?.balanzaHabilitada) return null;
  const c = String(codigo || '').trim();
  const prefijo = String(config.balanzaPrefijo || '20');
  if (c.length !== 13 || !/^\d+$/.test(c) || !c.startsWith(prefijo)) return null;

  const codigoItem = c.slice(2, 7);
  const bruto = Number(c.slice(7, 12));
  return config.balanzaModo === 'importe'
    ? { codigoItem, importe: r2(bruto / 100) }
    : { codigoItem, cantidad: r2(bruto / 1000) }; // gramos → kg
}

/**
 * EL BULTO ESCANEADO, MARCADO PARA QUE LA FILA NO MIENTA.
 *
 * Escanear el EAN de la caja carga las N unidades y fija la lista del formato.
 * Eso siempre funcionó — lo que no acompañaba era lo que se leía: la fila
 * decía "Unidad · $1.815" mientras por dentro entraban 12 al precio mayorista.
 * Hacía lo correcto y se explicaba mal.
 *
 * Se marca de a UNO y solo en el escaneo. El buscador por nombre lista
 * PRODUCTOS y nada más (18/9/2026, corrección del dueño): abrir ahí una fila
 * por cada lista llenaba la pantalla con el mismo artículo repetido, y la
 * lista se elige después, en el renglón del ticket, que es donde vive esa
 * decisión.
 */
function comoBulto(item, f) {
  return {
    ...item,
    _escaneoUnidades: f.unidades,
    _escaneoListaId: f.listaId,
    /** Solo la cantidad: la lista es del renglón, no del buscador. */
    _bulto: { unidades: f.unidades, precioFormato: f.precioFormato ?? 0 },
  };
}

/**
 * EL EMPUJÓN AL MAYORISTA: cuánto le falta a este ticket para el precio por
 * monto (18/9/2026, pedido del dueño).
 *
 * La venta mayorista por monto la habilita un umbral que se configura en
 * Ventas › Configuración. Hasta ahora el cajero se enteraba SOLO cuando el
 * ticket ya lo había superado —ahí aparece la sugerencia para aplicarlo—, o
 * sea justo cuando ya no hay nada que hacer. El momento en que sirve decirlo
 * es ANTES: con el cliente enfrente y el changuito a mitad de camino.
 *
 * Aparece pasada la MITAD del mínimo y desaparece al llegar. Los dos bordes
 * son a propósito:
 *
 *   · Antes de la mitad, "te falta el 80%" no es un empujón, es un número
 *     desalentador que encima ocupa pantalla en cada ticket chico.
 *   · Pasado el mínimo ya no falta nada: ahí manda la sugerencia, que además
 *     tiene el botón para aplicarla. Dos carteles diciendo cosas distintas
 *     sobre lo mismo es peor que ninguno.
 *
 * Devuelve `null` —y entonces no se muestra nada— si el umbral no está
 * configurado, si el ticket está vacío, o fuera de esa ventana.
 */
export function empujonMayorista(total, catalogo, umbral = 0.5) {
  // `total` es el del ticket a precio de MOSTRADOR con IVA (`totalPiso`): el
  // mismo número contra el que el servidor mide el monto (1/10/2026).
  const cfg = catalogo?.montoMayorista;
  const monto = Number(cfg?.monto) || 0;
  const t = Number(total) || 0;
  if (monto <= 0 || t <= 0) return null;
  if (t >= monto) return null;
  if (t < monto * umbral) return null;
  return {
    falta: r2(monto - t),
    monto,
    modalidad: cfg.modalidad || '',
    /** 0–1, para la barrita: cuánto del camino lleva hecho. */
    avance: Math.min(t / monto, 1),
  };
}

/**
 * LA CANTIDAD QUE ESA LISTA SABE VENDER.
 *
 * `unidades` es el "Vende por" del formato: 1 suelto, 12 la caja. Devuelve el
 * múltiplo de N igual o mayor a lo que había, con piso en N — media caja no es
 * una cantidad que exista. Con N = 1 no toca nada, que es el caso de siempre.
 */
export function porBulto(cantidad, unidades) {
  const n = Math.max(Number(unidades) || 1, 1);
  if (n <= 1) return cantidad;
  const c = Number(cantidad) || 0;
  return Math.max(n, Math.ceil((c - 1e-9) / n) * n);
}

/** Cuántas unidades vende la lista que tiene puesta el renglón (1 = suelto). */
export function unidadesDeLista(precios, listaId) {
  const f = (precios ?? []).find((x) => x.listaId === listaId);
  return Math.max(Number(f?.unidades) || 1, 1);
}

/**
 * DE A CUÁNTO SUMA EL BOTÓN DE BULTOS, y si esa cantidad es OBLIGATORIA.
 * ============================================================================
 * Hay dos bultos distintos y no significan lo mismo:
 *
 *   · el "vende por N" de la LISTA — es una regla: el precio de a 12 existe
 *     porque se lleva de a 12, así que 15 no es una cantidad que esa lista
 *     sepa vender y el renglón lo avisa;
 *   · el bulto de la FICHA (el que identifica el DUN) — es una comodidad para
 *     cargar: vender 5 sueltos de una caja de 10 en mostrador es normal.
 *
 * La lista gana cuando existe, porque manda sobre el precio. El granel no
 * tiene bulto: se vende por kg.
 */
export function bultoDeFila(renglon, porLista) {
  /* El granel madre se vende como su formato (3/10/2026): de a una BOLSA de
   * N kg, y es regla — no se vende suelto. Va antes que el «se vende por kg». */
  if (Number(renglon?.bolsaKg) > 0) return { unidades: Number(renglon.bolsaKg), exigido: true, bolsa: true };
  if (renglon?.fraccionable) return { unidades: 0, exigido: false };
  if (porLista > 1) return { unidades: porLista, exigido: true };
  const ficha = Number(renglon?.unidadesPorBulto) || 0;
  return ficha > 1 ? { unidades: ficha, exigido: false } : { unidades: 0, exigido: false };
}

/** En cuántos bultos y cuántos sueltos se parte una cantidad. */
export function desgloseBulto(cantidad, unidades) {
  const n = Number(unidades) || 0;
  const c = Math.max(0, Number(cantidad) || 0);
  if (n <= 1) return { bultos: 0, sueltas: c, exacto: false };
  const bultos = Math.floor((c + 1e-9) / n);
  return { bultos, sueltas: r2(c - bultos * n), exacto: c > 0 && r2(c % n) === 0 };
}

/**
 * EL SALTO DE LOS BOTONES − y +: al bulto redondo de abajo y al de arriba.
 *
 * Es lo único que se comporta como espera quien aprieta. El renglón nace en 1
 * unidad, así que "conservar los sueltos" haría que el primer + diera 17 en vez
 * de 16 — y el botón existe justamente para no tener que pensar en 16. Sobre
 * una cantidad con sueltos (37 = 2 bultos + 5) el + lleva a 3 bultos justos y
 * el − a 2: redondea hacia donde apunta la flecha, como cualquier escalón.
 */
export function bultoArriba(cantidad, unidades) {
  const n = Number(unidades) || 0;
  if (n <= 1) return Math.max(0, Number(cantidad) || 0);
  return (Math.floor((Math.max(0, Number(cantidad) || 0) + 1e-9) / n) + 1) * n;
}

export function bultoAbajo(cantidad, unidades) {
  const n = Number(unidades) || 0;
  const c = Math.max(0, Number(cantidad) || 0);
  if (n <= 1) return c;
  // Nunca por debajo de un bulto: el − se apaga ahí, y bajar a 0 borraría la
  // cantidad de un renglón cargado sin que nadie lo haya pedido.
  return Math.max(n, (Math.ceil(c / n - 1e-9) - 1) * n);
}

/** "2 bultos + 5 u" — cómo se lee esa cantidad en la caja. */
export function textoBulto(cantidad, unidades, bolsa = false) {
  const { bultos, sueltas, exacto } = desgloseBulto(cantidad, unidades);
  if (bolsa) {
    const kg = (n) => `${String(Math.round(Number(n) * 1000) / 1000).replace('.', ',')} kg`;
    if (exacto) return `${ent(bultos)} × bolsa de ${kg(unidades)}`;
    if (!bultos) return `${kg(sueltas)} sueltos · bolsa de ${kg(unidades)}`;
    return `${ent(bultos)} bolsa${bultos === 1 ? '' : 's'} + ${kg(sueltas)} sueltos`;
  }
  if (exacto) return `${ent(bultos)} × bulto de ${ent(unidades)}`;
  if (!bultos) return `${ent(sueltas)} u · bulto de ${ent(unidades)}`;
  return `${ent(bultos)} bulto${bultos === 1 ? '' : 's'} + ${ent(sueltas)} u`;
}

/**
 * CUÁNTO CARGA UN ARTÍCULO CUANDO NADIE DIJO CUÁNTO (3/10/2026): la caja
 * escaneada trae sus N; el granel madre, UNA BOLSA de su formato (no se vende
 * suelto); lo demás, 1. Lo usan todos los caminos de carga (buscador, carga
 * rápida, búsqueda masiva): antes la carga rápida cargaba 1 aunque se
 * escaneara el código de una caja.
 */
export function cantidadInicial(item) {
  if (Number(item?._escaneoUnidades) > 0) return Number(item._escaneoUnidades);
  if (Number(item?.bolsaKg) > 0) return Number(item.bolsaKg);
  return 1;
}

/**
 * Busca en el catálogo lo que el cajero tipeó o escaneó.
 * Prioridad: código exacto → código que termina igual → nombre/marca.
 * El orden importa: un escaneo tiene que resolver en un solo resultado.
 */
/** Un paquete de granel: lo único que la caja le pide a fraccionado (0170). */
export const esPaquete = (item) => !!item?.presentacionId && item.tipo === 'granel';

export function buscarEnCatalogo(catalogo, texto, limite = 8) {
  const q = String(texto || '').trim();
  if (!q) return [];

  /* El código actual o uno ANTERIOR (0241): la tanda vieja sigue en la góndola con el de antes. */
  const exacto = catalogo.filter((i) => tieneCodigo(i, q));
  if (exacto.length) return exacto;

  /*
   * Código de un FORMATO de venta (el EAN de la caja): devuelve el producto
   * marcado con las unidades del formato — escanear la caja carga las N de
   * una, y el motor de listas resuelve solo el precio mayorista.
   *
   * Se marca con `comoBulto`, el MISMO marcado que usa el buscador por nombre.
   * Antes solo llevaba las dos banderas internas, así que hacía lo correcto
   * —12 unidades, precio mayorista— mientras la fila en pantalla seguía
   * diciendo "Unidad · $1.815": el cajero escaneaba una caja y leía el precio
   * de una botella. Hacía lo mismo y se explicaba distinto.
   */
  for (const i of catalogo) {
    const f = (i.formatosVenta ?? []).find((x) => x.codigoBarras && x.codigoBarras === q);
    if (f) return [comoBulto(i, f)];
  }

  if (/^\d{3,}$/.test(q)) {
    const parcial = catalogo.filter((i) => codigoTerminaEn(i, q));
    if (parcial.length) return parcial.slice(0, limite);
  }

  /*
   * UNA FILA POR PRODUCTO. El buscador contesta "cuál artículo", no "a qué
   * precio": el mismo alfajor repetido una vez por lista llena la pantalla de
   * duplicados y esconde a los demás productos, que es justo lo que el cajero
   * está buscando. El precio se elige después, en el renglón del ticket.
   */
  const ql = norm(q);
  return catalogo
    .filter((i) => norm(i.nombre).includes(ql) || norm(i.marca).includes(ql))
    .slice(0, limite);
}

/* ------------------------------------------------------------------ *
 * Aritmética
 * ------------------------------------------------------------------ */

/**
 * Neto, IVA y total de un renglón. El descuento porcentual va sobre el bruto;
 * la oferta resta un IMPORTE después (con tope en el neto: una promo jamás
 * puede dejar un renglón negativo). El IVA se calcula sobre lo que de verdad
 * se cobra — mismo criterio que el backend.
 */
export function calcularRenglon(r) {
  const bruto = (Number(r.cantidad) || 0) * (Number(r.precioUnitario) || 0);
  const sinOferta = bruto * (1 - (Number(r.descuento) || 0) / 100);
  const oferta = Math.min(Math.max(0, Number(r.ofertaDescuento) || 0), sinOferta);
  const neto = sinOferta - oferta;
  const iva = (neto * (Number(r.iva) || 0)) / 100;
  return { bruto: r2(bruto), oferta: r2(oferta), neto: r2(neto), iva: r2(iva), total: r2(neto + iva) };
}

/**
 * Totales del ticket. Los extras (envío, packaging) entran como un renglón más
 * con su propia alícuota: es lo que hace el backend, y un solo criterio evita
 * que la pantalla y el comprobante muestren números distintos.
 */
export function totalesTicket(renglones, extras = []) {
  let neto = 0; let iva = 0; let bruto = 0; let unidades = 0; let ahorro = 0;
  for (const r of renglones) {
    const c = calcularRenglon(r);
    bruto += c.bruto; neto += c.neto; iva += c.iva; ahorro += c.oferta;
    unidades += Number(r.cantidad) || 0;
  }
  let netoExtras = 0;
  for (const e of extras) {
    const imp = Number(e.importe) || 0;
    netoExtras += imp;
    iva += (imp * (Number(e.iva) || 0)) / 100;
  }
  return {
    bruto: r2(bruto),
    descuento: r2(bruto - neto),
    /** Lo que las OFERTAS le ahorraron al cliente (ya incluido en `descuento`). */
    ahorro: r2(ahorro),
    extras: r2(netoExtras),
    neto: r2(neto + netoExtras),
    iva: r2(iva),
    total: r2(neto + netoExtras + iva),
    renglones: renglones.length,
    unidades: r2(unidades),
  };
}

/* ------------------------------------------------------------------ *
 * Ticket en curso (reducer)
 * ------------------------------------------------------------------ */

/**
 * `ctx` es lo que hace falta para cotizar: el catálogo (listas, reglas de marca
 * y la regla de monto), el cliente y el índice de precios por artículo. Vive en
 * el estado (y no se lee de afuera) para que el reducer siga siendo **puro** y
 * pueda recalcular las listas de forma síncrona, sin efectos.
 *
 * `mayoristaAplicado` es lo único de esto que es del TICKET y no del puesto:
 * el cajero aceptó el aviso de precio mayorista (1/10/2026 — antes solo el
 * monto se sugería; ahora ninguna puerta se aplica sola).
 *
 * `sinMayorista`: lo aceptado es solo lo que se paga con cualquier medio (la
 * ESPECIAL X3), no el mayorista. Null = se abrió sin el catálogo en memoria y
 * todavía no se puede deducir.
 */
export const ticketInicial = {
  renglones: [], extras: [], uid: 1, mayoristaAplicado: false, sinMayorista: false,
  /** Oferta de ticket ("10% desde $30.000") que el cajero aceptó. Id o null. */
  ofertaTicket: null,
  /**
   * Ofertas que exigen medio de pago («solo en efectivo», 3/12/2026) y el
   * cajero sacó de ESTE ticket porque el cliente paga con otro medio. Ids. Se
   * descartan al recalcular, así que entra la siguiente que le corresponda.
   */
  ofertasQuitadas: [],
  /**
   * Descuentos con nombre aplicados, por ID. Uno por lista de precios: es la
   * regla del negocio y la que hace que dos descuentos no compitan por los
   * mismos renglones. Solo ids — el porcentaje lo dice el catálogo y lo
   * REVALIDA el servidor.
   */
  descuentos: [],
  ctx: {
    catalogo: null, cliente: null, precios: new Map(), sucursalId: null, ahora: null,
    /** Catálogo de descuentos con nombre disponibles (lo trae el POS). */
    descuentos: [],
  },
};

/** La modalidad de la lista de un renglón es la mayorista (la que se paga solo con sus medios). */
function esRenglonMayorista(r, catalogo) {
  const may = catalogo?.mayorista?.modalidadId ?? null;
  return may != null && (catalogo.listas ?? []).find((l) => l.listaId === r.listaId)?.modalidadId === may;
}

/**
 * Al reabrir un ticket: ¿lo aceptado era solo la X3? No se guarda como bandera,
 * se deduce de las listas que quedaron puestas (igual que `mayoristaAplicado`).
 */
function deducirSinMayorista(renglones, catalogo) {
  if (!catalogo?.listas?.length) return null;
  const aceptados = renglones.filter((r) => ORIGENES_ACEPTADOS.has(r.listaOrigen));
  return aceptados.length > 0 && !aceptados.some((r) => esRenglonMayorista(r, catalogo));
}

/**
 * CÓMO QUEDARÍA SIN EL MAYORISTA, para decírselo al cliente que quiere pagar con
 * tarjeta ANTES de tocar nada: el total y qué listas especiales conserva.
 */
export function ticketSinMayorista(estado) {
  const t = ticketReducer(estado, { tipo: 'mayorista', aplicar: 'x3', soltarManual: true });
  return { total: totalesTicket(t.renglones, t.extras).total, listas: listasEspeciales(t) };
}

/** Nombres de las listas que entraron por el aviso (sin repetir). */
export function listasEspeciales(estado) {
  const nombre = new Map((estado.ctx.catalogo?.listas ?? []).map((l) => [l.listaId, l.nombre || l.etiqueta]));
  return [...new Set(estado.renglones.filter((r) => ORIGENES_ACEPTADOS.has(r.listaOrigen))
    .map((r) => nombre.get(r.listaId) || r.lista).filter(Boolean))];
}

/**
 * Reasigna la lista de cada renglón que NO fue elegido a mano.
 *
 * Se corre después de toda acción que cambie cantidades, porque las puertas de
 * acceso se miden sobre cantidades. Sin el aviso aceptado todo va a mostrador;
 * aceptado, agregar la 20ª unidad de una marca pasa a mayorista TODOS sus
 * renglones, y sacarla los devuelve a minorista.
 *
 * El contexto se arma UNA vez por recálculo (los agregados y las reglas de
 * marca son del ticket entero, no de cada renglón) y después cada renglón sale
 * en O(sus listas).
 *
 * Si nada cambia devuelve el MISMO estado (misma referencia): sin eso, cada
 * tecla dispararía un re-render y un autoguardado inútiles.
 */
/*
 * LO DE MÁS DE UN PRESUPUESTO VA AL PRECIO DE HOY (6/11/2026, decisión del dueño).
 *
 * El renglón que cierra un presupuesto confirmado trae `cotizado`: cuánto de ese
 * artículo cubre el precio garantizado (lo cotizado, o lo armado si la casa armó
 * más). Si el cliente lleva más —sube la cantidad o vuelve a escanearlo—, el
 * renglón queda en lo cotizado y lo de más pasa a OTRO renglón del mismo
 * artículo, sin precio fijo, que el motor cotiza a precio de hoy. Y se avisa.
 * El servidor mide lo mismo (`resolverRenglones`).
 */
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export function partirCotizados(estado) {
  const cupo = new Map();
  for (const r of estado.renglones) if (r.cotizado != null && !cupo.has(r.key)) cupo.set(r.key, Number(r.cotizado) || 0);
  if (!cupo.size) return estado;

  const exceso = new Map();
  const renglones = [];
  let partio = false;
  for (const r of estado.renglones) {
    if (r.cotizado == null) { renglones.push(r); continue; }
    const queda = cupo.get(r.key);
    const cant = Number(r.cantidad) || 0;
    if (cant <= queda + 1e-9) { cupo.set(r.key, r3(queda - cant)); renglones.push(r); continue; }
    partio = true;
    const entra = Math.max(0, r3(queda));
    cupo.set(r.key, 0);
    exceso.set(r.key, { r, cant: r3((exceso.get(r.key)?.cant ?? 0) + cant - entra) });
    if (entra > 1e-9) renglones.push({ ...r, cantidad: entra });
  }
  if (!partio) return estado;

  let uid = estado.uid;
  const avisos = [];
  for (const [key, { r, cant }] of exceso) {
    const i = renglones.findIndex((x) => x.key === key && x.cotizado == null);
    if (i >= 0) {
      renglones[i] = { ...renglones[i], cantidad: r3(renglones[i].cantidad + cant) };
    } else {
      renglones.push({
        ...r,
        uid: uid++,
        cotizado: undefined,
        excedeCotizado: true,
        cantidad: cant,
        /* Sin nada del presupuesto: lista y precio los pone el motor, sin descuentos heredados. */
        listaId: null, lista: '', listaOrigen: 'base', listaManual: false, listaMotivo: '',
        descuentoBase: 0, descuento: 0, descuentoAutorizado: 0, descuentoId: null, descuentoNombre: '',
        ofertaId: null, oferta: '', ofertaDescuento: 0, ofertaDetalle: '',
      });
    }
    const tope = Number(r.cotizado) || 0;
    avisos.push(`${r.nombre}: el presupuesto cotizó ${String(tope).replace('.', ',')} ${r.unidad || 'u'}; lo de más va en otro renglón al precio de hoy.`);
  }
  return {
    ...estado,
    renglones,
    uid,
    avisoCotizado: { n: (estado.avisoCotizado?.n ?? 0) + 1, texto: avisos.join(' ') },
  };
}

function recalcular(estado) {
  return recalcularPrecios(partirCotizados(estado));
}

function recalcularPrecios(estado) {
  const { catalogo, cliente, precios } = estado.ctx;
  if (!catalogo?.listas?.length) return estado;

  const ctx = contextoResolucion({
    catalogo,
    cliente,
    renglones: estado.renglones,
    aplicado: estado.mayoristaAplicado,
    sinMayorista: estado.sinMayorista,
    precios,
  });
  let cambio = false;

  const conLista = (r, c) => {
    if (r.listaManual) return r;                 // la decisión de una persona manda
    const res = resolverRenglon(r, precios.get(r.key), c);
    if (!res) return r;
    // Compara también el precio: con el mismo `listaId` puede haber cambiado el
    // catálogo por detrás (una actualización de costos, otro cliente).
    if (res.lista.listaId === r.listaId && res.precio === r.precioLista) return r;
    return {
      ...r,
      listaId: res.lista.listaId,
      lista: res.lista.etiqueta,
      listaOrigen: res.origen,
      listaMotivo: res.detalle ?? '',
      precioLista: res.precio,
      precioUnitario: res.precio,
    };
  };
  let renglones = estado.renglones.map((r) => conLista(r, ctx));

  /* OFERTAS — segunda pasada, sobre los precios YA resueltos. El orden no es
   * casual: la promo descuenta sobre lo que el renglón efectivamente paga
   * (incluida una lista mayorista, si la oferta lo permite). */
  const quitadas = new Set(estado.ofertasQuitadas ?? []);
  const ofertasVivas = (catalogo.ofertas ?? []).filter((o) => !quitadas.has(o.id));
  const ctxOfertas = { ahora: estado.ctx.ahora, sucursalId: estado.ctx.sucursalId, ticketAplicadaId: estado.ofertaTicket };
  let promos = resolverOfertas(renglones, ofertasVivas, ctxOfertas);

  /*
   * ACEPTAR EL AVISO NO LE SACA A NADIE UNA PROMO MEJOR (15/12/2026, revisión
   * de la ESPECIAL X3). El aviso deja afuera al renglón que, pasándose, pierde
   * una promo que le da más (la de cantidad corre solo en el mostrador); pero
   * «Aplicar» es del ticket entero y antes lo pasaba igual. Ahora cada renglón
   * se compara contra cómo quedaría en el mostrador, con su promo, y se queda
   * con lo que el cliente paga menos (a igualdad, el mostrador).
   */
  if (estado.mayoristaAplicado) {
    const ctxBase = contextoResolucion({ catalogo, cliente, renglones: estado.renglones, aplicado: false, precios });
    const enBase = estado.renglones.map((r) => conLista(r, ctxBase));
    const promosBase = resolverOfertas(enBase, ofertasVivas, ctxOfertas);
    const paga = (r, p) => (Number(r.precioLista) || 0) * (Number(r.cantidad) || 0) - (Number(p?.descuento) || 0);
    let volvio = false;
    renglones = renglones.map((r, i) => {
      const b = enBase[i];
      if (r.listaManual || r.listaId === b.listaId) return r;
      if (paga(b, promosBase.get(b.key)) <= paga(r, promos.get(r.key)) + 1e-6) { volvio = true; return b; }
      return r;
    });
    if (volvio) promos = resolverOfertas(renglones, ofertasVivas, ctxOfertas);
  }
  renglones.forEach((r, i) => { if (r !== estado.renglones[i]) cambio = true; });
  /* Un artículo en dos renglones (lo cotizado y lo de más, 6/11/2026): la promo es por artículo y va UNA vez. */
  const conPromo = new Set();
  /* Con qué se paga la oferta («solo en efectivo», 3/12/2026): el renglón lo dice, para avisarlo antes de cobrar. */
  const mediosDe = new Map((catalogo.ofertas ?? []).map((o) => [o.id, mediosDeOferta(o).join(',')]));
  renglones = renglones.map((r) => {
    const p = conPromo.has(r.key) ? null : (promos.get(r.key) ?? null);
    if (p) conPromo.add(r.key);
    const medios = p ? (mediosDe.get(p.ofertaId) ?? '') : '';
    const igual = p
      ? r.ofertaId === p.ofertaId && r.ofertaDescuento === p.descuento && (r.ofertaMedios ?? '') === medios
        && (r.ofertaMejorQue ?? '') === (p.mejorQue ?? '')
      : !r.ofertaId && !(r.ofertaDescuento > 0);
    if (igual) return r;
    cambio = true;
    /* `ofertaMejorQue`: otra promo también le tocaba y ganó esta (la caja lo dice, 14/12/2026). */
    return p
      ? { ...r, ofertaId: p.ofertaId, oferta: p.oferta, ofertaDescuento: p.descuento, ofertaDetalle: p.detalle ?? '', ofertaMedios: medios, ofertaMejorQue: p.mejorQue ?? '' }
      : { ...r, ofertaId: null, oferta: '', ofertaDescuento: 0, ofertaDetalle: '', ofertaMedios: '', ofertaMejorQue: '' };
  });

  /*
   * DESCUENTOS CON NOMBRE — tercera pasada, y va última por las mismas dos
   * razones que en el servidor (`resolverDescuentos` en ventas.module.ts):
   * después de resolver la lista, porque el descuento cae sobre los renglones
   * de SU lista; y después de las ofertas, porque no toca un renglón que ya
   * tiene promo.
   *
   * ESTO ES LO QUE HACE QUE EL DESCUENTO SEA ESTADO DEL TICKET Y NO UN AJUSTE.
   * `recalcular` corre en cada cambio, así que agregar un producto de esa lista
   * lo mete solo, cambiar un renglón de lista lo saca, y sacar el último lo deja
   * sin efecto — sin que nadie tenga que acordarse de recalcular.
   *
   * `descuentoBase` guarda lo que el renglón trae por su cuenta (el descuento
   * del cliente o el que puso el vendedor a mano). Se conserva aparte porque
   * "gana el mayor" tiene que poder DESHACERSE: si el nombrado se quita, el
   * renglón vuelve a su descuento propio, no a cero.
   *
   * Y ES `descuentoBase` LO QUE VIAJA A LA API, no el combinado — ver
   * `itemsParaApi`. Mandar el 25% del nombrado como si fuera manual lo haría
   * rebotar contra el tope de descuento a mano del usuario antes de que el servidor llegue a
   * aplicarlo.
   */
  const aplicados = (estado.ctx.descuentos ?? [])
    .filter((d) => (estado.descuentos ?? []).includes(d.id));
  const porLista = new Map(aplicados.map((d) => [d.listaId, d]));

  renglones = renglones.map((r) => {
    const base = Number(r.descuentoBase ?? r.descuento) || 0;
    const d = r.ofertaDescuento > 0 ? null : (porLista.get(r.listaId) ?? null);
    const gana = d && Number(d.porcentaje) > base + 1e-9 ? d : null;
    const desc = gana ? Number(gana.porcentaje) : base;
    if (r.descuento === desc && r.descuentoBase === base
      && (r.descuentoId ?? null) === (gana?.id ?? null)) return r;
    cambio = true;
    return {
      ...r,
      descuentoBase: base,
      descuento: desc,
      descuentoId: gana?.id ?? null,
      descuentoNombre: gana?.nombre ?? '',
    };
  });

  return cambio ? { ...estado, renglones } : estado;
}

/**
 * `uid` es la identidad del renglón en la UI (no viaja al backend). Se usa un
 * contador y no la posición del array para que editar una fila no reordene el
 * foco ni pierda el input a medio tipear.
 */
export function ticketReducer(estado, accion) {
  switch (accion.tipo) {
    /**
     * Cambió el catálogo o el cliente: se recotiza todo lo no manual, y el
     * stock de cada renglón pasa a ser el del catálogo nuevo (16/10/2026: lo
     * que fraccionado terminó para esta venta deja de frenar el cobro).
     */
    case 'contexto': {
      const items = accion.ctx.catalogo?.items ?? [];
      const porKey = new Map(items.map((i) => [i.key, i]));
      const porClave = new Map(items.map((i) => [claveCatalogo(i), i]));
      const renglones = estado.renglones.map((r) => {
        /* La venta se abrió sin el catálogo en memoria (26/11/2026: «Producto #2553 · sin stock» en la caja):
         * cuando llega, el renglón toma nombre, unidad y stock. */
        const cat = r.sinCatalogo ? porClave.get(claveCatalogo(r)) : null;
        if (cat) return { ...r, ...datosDeCatalogo(cat), sinCatalogo: false };
        const stock = porKey.get(r.key)?.stock;
        return stock == null || stock === r.stock ? r : { ...r, stock };
      });
      const sinMayorista = estado.sinMayorista ?? deducirSinMayorista(renglones, accion.ctx.catalogo);
      return recalcular({ ...estado, renglones, sinMayorista, ctx: accion.ctx });
    }

    case 'agregar': {
      const { item, cantidad = 1, descuentoCliente = 0, listaFija = null } = accion;
      // Repetir un artículo suma cantidad en vez de abrir otro renglón. Si la
      // carga viene de escanear una CAJA, la lista del formato queda FIJADA
      // (manual): el cliente compró la caja, no seis sueltas — y el motor no
      // se la recotiza a mostrador.
      const existente = estado.renglones.find((r) => r.key === item.key);
      if (existente) {
        return recalcular({
          ...estado,
          renglones: estado.renglones.map((r) =>
            r.key === item.key
              ? {
                ...r,
                cantidad: r2(r.cantidad + cantidad),
                ...(listaFija ? {
                  listaId: listaFija.listaId, lista: listaFija.etiqueta, listaOrigen: 'manual',
                  listaManual: true, precioLista: listaFija.precio, precioUnitario: listaFija.precio,
                } : {}),
              }
              : r),
        });
      }
      const renglon = {
        uid: estado.uid,
        key: item.key,
        productoId: item.productoId,
        presentacionId: item.presentacionId,
        nombre: item.nombre,
        detalle: item.detalle,
        // Ids de clasificación: contra esto matchean la regla de marca y el
        // alcance de las ofertas. El nombre viaja aparte, solo para mostrar.
        marca: item.marca,
        marcaId: item.marcaId ?? null,
        categoriaId: item.categoriaId ?? null,
        etiquetas: item.etiquetas ?? [],
        unidad: item.unidad,
        fraccionable: item.fraccionable,
        /** El bulto de la ficha, para el botón de bultos (0 = no tiene). */
        unidadesPorBulto: item.unidadesPorBulto ?? 0,
        /** Granel madre: los kg de la bolsa de su formato (se vende de a esto). */
        bolsaKg: item.bolsaKg ?? 0,
        /** Granel sin control de stock: no se frena por stock (lo decide el servidor). */
        stockLibre: !!item.stockLibre,
        iva: item.iva,
        stock: item.stock,
        listaId: listaFija?.listaId ?? null,
        lista: listaFija?.etiqueta ?? '',
        listaOrigen: listaFija ? 'manual' : 'base',
        listaManual: !!listaFija,
        precioLista: listaFija?.precio ?? item.precio,
        precioUnitario: listaFija?.precio ?? item.precio,
        // Los dos, y el mismo valor: `descuentoBase` es lo que decidió una
        // persona y `descuento` lo que se cobra. Recién si un nombrado le gana
        // se separan (tercera pasada de `recalcular`).
        descuentoBase: descuentoCliente,
        descuento: descuentoCliente,
        descuentoId: null,
        descuentoNombre: '',
        ofertaId: null,
        oferta: '',
        ofertaDescuento: 0,
        cantidad: r2(cantidad),
      };
      return recalcular({ ...estado, renglones: [...estado.renglones, renglon], uid: estado.uid + 1 });
    }
    /* Lo que se vende por unidad va ENTERO (25/9/2026): solo el granel suelto
     * (`fraccionable`) admite decimales. La parte decimal se descarta al
     * tipear; la API igual la rechaza si llegara por otro lado. */
    case 'cantidad':
      return recalcular({
        ...estado,
        renglones: estado.renglones.map((r) => {
          if (r.uid !== accion.uid) return r;
          const v = Math.max(0, Number(accion.valor) || 0);
          return { ...r, cantidad: r.fraccionable ? v : Math.trunc(v) };
        }),
      });
    /**
     * CANTIDAD ESCRITA EN BULTOS: `n` bultos son EXACTAMENTE `n × unidades`.
     *
     * Sin arrastrar los sueltos que hubiera: quien escribe "10" en bultos está
     * pidiendo diez bultos, no diez más lo que había. Los botones − y + no
     * pasan por acá — mandan la cantidad ya redondeada por `bultoArriba` /
     * `bultoAbajo`, que es lo que hace que el primer + dé un bulto justo.
     */
    case 'bultos':
      return recalcular({
        ...estado,
        renglones: estado.renglones.map((r) => (r.uid === accion.uid
          ? { ...r, cantidad: Math.max(0, r2((Number(accion.bultos) || 0) * (Number(accion.unidades) || 1))) }
          : r)),
      });

    /**
     * Descuento puesto A MANO por el vendedor. Escribe la BASE, no el que se
     * ve: si el renglón está bajo un descuento con nombre más grande, tipear un
     * 5% no tiene que bajarle el precio al cliente — el nombrado sigue ganando,
     * y el 5% queda anotado para cuando el nombrado se saque.
     *
     * `descuento` se escribe igual, para que el número sea correcto aunque el
     * catálogo todavía no esté cargado y `recalcular` se corte en la primera
     * línea. Con catálogo, la tercera pasada lo recalcula y manda ella.
     */
    case 'descuento': {
      const v = Math.min(100, Math.max(0, Number(accion.valor) || 0));
      return recalcular({
        ...estado,
        renglones: estado.renglones.map((r) =>
          r.uid === accion.uid ? { ...r, descuentoBase: v, descuento: v } : r),
      });
    }
    case 'precio':
      return {
        ...estado,
        renglones: estado.renglones.map((r) =>
          r.uid === accion.uid ? { ...r, precioUnitario: Math.max(0, Number(accion.valor) || 0) } : r),
      };
    /**
     * Elección MANUAL de lista en un renglón. Queda marcado con `listaManual`
     * para que el automático no se la pise en la próxima tecla: la decisión de
     * una persona siempre gana. `manual: false` la devuelve al automático.
     */
    case 'lista':
      return recalcular({
        ...estado,
        renglones: estado.renglones.map((r) => {
          if (r.uid !== accion.uid) return r;
          if (accion.manual === false) return { ...r, listaManual: false };
          return {
            ...r,
            /*
             * "VENDE POR 12" TAMBIÉN VALE ACÁ.
             *
             * El formato de venta dice en cuántas unidades se vende esa lista,
             * y hasta ahora ese número solo se respetaba por un camino: el
             * escaneo del código de la caja. Eligiendo la lista a mano —que es
             * como se hace cuando el cliente pide por mayor— la cantidad
             * quedaba como estaba, así que se cobraba UNA unidad al precio de
             * la caja. El precio de a 12 existe PORQUE se lleva de a 12: darlo
             * por una sola es regalar la diferencia.
             *
             * Sube al múltiplo de arriba, nunca baja: el que ya cargó 24 se
             * queda con 24, y el que cargó 15 pasa a 24 porque 15 no es una
             * cantidad que esa lista sepa vender.
             */
            cantidad: r.fraccionable ? r.cantidad : porBulto(r.cantidad, accion.lista?.unidades),
            listaId: accion.lista.listaId,
            lista: accion.lista.etiqueta,
            listaOrigen: 'manual',
            listaManual: true,
            precioLista: accion.precio,
            precioUnitario: accion.precio,
          };
        }),
      });

    /**
     * El cajero aceptó (o quitó) el aviso de PRECIO MAYORISTA (1/10/2026). No se
     * toca ningún renglón a mano: se anota la decisión y el motor reparte, así
     * solo cambian los renglones que califican y quitar lo revierte todo solo.
     *
     * Quitar es "volver a minorista" de verdad: también suelta los renglones
     * fijados a mano en una lista mayorista (la caja escaneada), que si no
     * seguirían exigiendo efectivo o transferencia en el cobro.
     *
     * `aplicar: 'x3'` acepta SOLO lo que no es mayorista (30/12/2026). Con
     * `soltarManual` es «sacar el mayorista»: lo fijado a mano también vuelve, y
     * la X3 que le corresponda al cliente se conserva.
     */
    case 'mayorista': {
      const soltar = !accion.aplicar || accion.soltarManual;
      const e = recalcular({
        ...estado,
        mayoristaAplicado: !!accion.aplicar,
        sinMayorista: accion.aplicar === 'x3',
        renglones: soltar
          ? estado.renglones.map((r) => (r.listaManual && esRenglonMayorista(r, estado.ctx.catalogo) ? { ...r, listaManual: false } : r))
          : estado.renglones,
      });
      // Sin nada que conservar, es un ticket de góndola común.
      return e.sinMayorista && !listasEspeciales(e).length ? { ...e, mayoristaAplicado: false, sinMayorista: false } : e;
    }

    /**
     * El cajero aceptó (o retiró) una OFERTA DE TICKET. Igual que el monto: no
     * se toca ningún renglón a mano, se anota la decisión y el recálculo
     * reparte — así quitar la oferta revierte todo solo.
     */
    case 'ofertaTicket':
      return recalcular({ ...estado, ofertaTicket: accion.ofertaId ?? null });

    /** El cliente paga con otro medio: se sacan (o vuelven) las ofertas que exigen uno. */
    case 'ofertasQuitadas':
      return recalcular({ ...estado, ofertasQuitadas: [...new Set(accion.ids ?? [])] });

    /**
     * Aplicación MASIVA a mano: el vendedor elige una MODALIDAD y cada renglón
     * toma la mejor lista suya dentro de ella. Se elige modalidad y no lista
     * porque las listas son del producto: "Mayorista" puede ser la 1 en un
     * artículo y la 2 en otro, y pedir una lista puntual dejaría afuera al
     * segundo. El que no tenga ninguna de esa modalidad queda como estaba.
     */
    case 'modalidadTodos': {
      const { modalidadId, listasPorId, preciosDe } = accion;
      let tocados = 0;
      const renglones = estado.renglones.map((r) => {
        if (modalidadId == null) return r.listaManual ? { ...r, listaManual: false } : r;
        // Ya vienen ordenados por preferencia: la primera de la modalidad gana.
        const elegido = (preciosDe(r.key) ?? [])
          .find((x) => listasPorId.get(x.listaId)?.modalidadId === modalidadId);
        if (!elegido) return r;
        tocados += 1;
        const lista = listasPorId.get(elegido.listaId);
        return {
          ...r,
          listaId: lista.listaId,
          lista: lista.etiqueta,
          listaOrigen: 'manual',
          listaMotivo: '',
          listaManual: true,
          precioLista: elegido.precio,
          precioUnitario: elegido.precio,
        };
      });
      // Volver al automático tiene que recotizar; fijar a mano, no.
      return modalidadId == null
        ? recalcular({ ...estado, renglones })
        : (tocados ? { ...estado, renglones } : estado);
    }

    case 'quitar':
      return recalcular({ ...estado, renglones: estado.renglones.filter((r) => r.uid !== accion.uid) });
    case 'limpiar':
      return { ...estado, renglones: [], extras: [], mayoristaAplicado: false, sinMayorista: false, ofertaTicket: null, ofertasQuitadas: [], descuentos: [] };

    /* ---- Cargos que no son mercadería (envío, packaging) ---- */
    case 'extraAgregar':
      return {
        ...estado,
        extras: [...estado.extras, {
          uid: estado.uid,
          concepto: accion.concepto,
          importe: r2(accion.importe),
          iva: Number(accion.iva) || 0,
        }],
        uid: estado.uid + 1,
      };
    case 'extraQuitar':
      return { ...estado, extras: estado.extras.filter((e) => e.uid !== accion.uid) };

    /** Carga un borrador traído de la API (al abrir una venta en curso). */
    case 'cargar': {
      // El ctx (catálogo y precios) es del PUESTO, no del ticket: sobrevive a
      // cambiar de venta. Y se recotiza, porque las puertas dependen de las
      // cantidades que acaban de cargarse.
      //
      // El aviso aceptado no se guarda como bandera: se deduce de los renglones
      // que quedaron con el origen de una puerta (el servidor lo escribe). Una
      // verdad sola, la que ya viaja.
      const aceptado = accion.renglones.some((r) => ORIGENES_ACEPTADOS.has(r.listaOrigen));
      // La oferta de ticket aceptada se deduce igual: del renglón que la lleva.
      const conOfertaTicket = accion.renglones.find((r) => r.ofertaId
        && estado.ctx.catalogo?.ofertas?.find((o) => o.id === r.ofertaId)?.tipo === 'ticket');
      /*
       * Y los descuentos con nombre, por el mismo camino: salen de los
       * renglones que los llevan. Una verdad sola, la que ya viaja.
       *
       * Consecuencia asumida: un descuento que no ganó en NINGÚN renglón —
       * porque todos tenían uno propio más grande— no vuelve marcado al
       * reabrir. Es coherente con la regla: si no bajó ni un peso, no está
       * aplicado a nada. Y en cuanto entre un renglón donde sí gane, la cajera
       * lo aplica de nuevo con un clic.
       */
      const idsDescuento = [...new Set(accion.renglones.map((r) => r.descuentoId).filter(Boolean))];
      return recalcular({
        ...estado,
        renglones: accion.renglones, extras: accion.extras, uid: accion.uid,
        mayoristaAplicado: aceptado,
        sinMayorista: deducirSinMayorista(accion.renglones, estado.ctx.catalogo),
        ofertaTicket: conOfertaTicket?.ofertaId ?? null,
        /* No viaja en el borrador: al reabrir vuelve la oferta y el cobro vuelve a pedir su medio. */
        ofertasQuitadas: [],
        descuentos: idsDescuento,
      });
    }
    /**
     * Cambió el cliente: se re-aplica su descuento a los renglones que no se
     * tocaron.
     *
     * "No se tocaron" se mide contra la BASE y no contra el descuento visible,
     * y ahí había una trampa: un renglón donde ganó un nombrado del 25% muestra
     * 25 aunque su base siga siendo el 10% del cliente anterior. Comparando el
     * visible, ese renglón no coincidía con `anterior` y se quedaba con el
     * descuento del cliente VIEJO escondido debajo — que reaparecía al quitar
     * el nombrado, o al confirmar si el nombrado dejaba de aplicar.
     */
    case 'descuentoCliente':
      return recalcular({
        ...estado,
        renglones: estado.renglones.map((r) => {
          const base = Number(r.descuentoBase ?? r.descuento) || 0;
          if (base !== (accion.anterior || 0)) return r;
          const v = accion.valor || 0;
          return { ...r, descuentoBase: v, descuento: v };
        }),
      });

    /**
     * El cajero aplicó (o quitó) DESCUENTOS CON NOMBRE. Mismo criterio que la
     * sugerencia por monto y la oferta de ticket: no se toca ningún renglón a
     * mano, se anota la decisión y `recalcular` reparte. Por eso quitar uno
     * revierte solo, sin que nadie tenga que acordarse de qué traía cada
     * renglón antes.
     *
     * Viajan IDS. El porcentaje lo dice el catálogo para mostrar, y lo vuelve a
     * decidir el servidor al guardar.
     */
    case 'descuentos':
      return recalcular({ ...estado, descuentos: accion.ids ?? [] });
    default:
      return estado;
  }
}

/**
 * QUÉ DESCUENTOS CON NOMBRE SIRVEN PARA ESTE TICKET, y por qué los otros no.
 *
 * Devuelve el catálogo entero —no solo los que se pueden— porque en el
 * mostrador "no está" y "está pero no se puede, por esto" son cosas distintas:
 * lo primero manda a la cajera a buscar al encargado sin saber qué preguntar.
 *
 * El orden de los motivos va del más permanente al más circunstancial, para que
 * el que se muestre sea el que de verdad hay que resolver: si venció, no
 * importa que además ningún renglón use su lista.
 *
 * Un descuento YA APLICADO se devuelve siempre clickeable aunque tenga motivo:
 * hay que poder sacarlo. Ahí el motivo pasa a ser un aviso —"lo aplicaste y ya
 * no descuenta nada"— que es exactamente lo que la cajera necesita ver.
 */
export function descuentosDisponibles(estado, { esAdmin = false } = {}) {
  const catalogo = estado.ctx.catalogo;
  const t = estado.ctx.ahora ? new Date(estado.ctx.ahora).getTime() : Date.now();
  const sucursalId = estado.ctx.sucursalId ?? null;
  const puestos = estado.descuentos ?? [];

  const etiqueta = (listaId) => catalogo?.listas
    ?.find((l) => l.listaId === listaId)?.etiqueta || 'esa lista';

  /* Dos conjuntos y no uno: un renglón en oferta USA su lista (así que el
   * descuento no está "fuera del ticket") pero no la deja descontar. */
  const conRenglon = new Set();
  const sinOferta = new Set();
  for (const r of estado.renglones) {
    if (r.listaId == null) continue;
    conRenglon.add(r.listaId);
    if (!(r.ofertaDescuento > 0)) sinOferta.add(r.listaId);
  }

  /* La lista ocupada y POR CUÁL: el general y su «(efectivo)» (0149) se
   * reemplazan entre sí, no se bloquean (es cambiar de % del mismo descuento). */
  const ocupadas = new Map(
    (estado.ctx.descuentos ?? []).filter((d) => puestos.includes(d.id)).map((d) => [d.listaId, d]),
  );
  const pareja = (a, b) => a.efectivoDeId === b.id || b.efectivoDeId === a.id;

  return (estado.ctx.descuentos ?? [])
    .filter((d) => d.activo !== false)
    .map((d) => {
      const puesto = puestos.includes(d.id);
      let motivo = '';
      if (d.vence && new Date(d.vence).getTime() < t) motivo = 'Venció';
      else if (!valeElDia(d.dias, new Date(t))) motivo = `Hoy no: es solo ${textoDias(d.dias)}`;
      else if (d.sucursalId != null && sucursalId != null && d.sucursalId !== sucursalId) {
        motivo = 'Es de otra sucursal';
      } else if (d.requiereAdmin && !esAdmin) motivo = 'Lo aplica un administrador';
      else if (!conRenglon.has(d.listaId)) motivo = `Ningún renglón usa ${etiqueta(d.listaId)}`;
      else if (!sinOferta.has(d.listaId)) motivo = `Lo de ${etiqueta(d.listaId)} ya está en oferta`;
      else if (!puesto && ocupadas.has(d.listaId) && !pareja(d, ocupadas.get(d.listaId))) motivo = `Ya hay uno de ${etiqueta(d.listaId)}`;
      return { ...d, lista: etiqueta(d.listaId), puesto, motivo, aplicable: puesto || !motivo };
    });
}

/**
 * LOS DESCUENTOS QUE VIAJAN A LA API — que no son todos los que el POS muestra.
 *
 * El ticket conserva el id de un descuento que dejó de tener efecto (porque su
 * lista se cayó del ticket, o porque venció mientras estaba abierto) y lo
 * muestra con el aviso: si vuelve a entrar un renglón de esa lista, el
 * descuento se reactiva solo. Eso es del POS.
 *
 * El servidor no puede razonar así — RECHAZA un descuento cuya lista no está en
 * el ticket, y con razón: es la defensa contra colgarle a una venta un
 * descuento que no le corresponde. Si el POS mandara el id igual, el
 * autoguardado devolvería 400 EN CADA TECLA y el ticket quedaría sin poder
 * guardarse, con un error sobre algo que la cajera ya ve marcado en pantalla.
 *
 * Así que se manda lo que el servidor acepta, y el aviso queda del lado de acá.
 * Descubierto guardando un ticket de verdad, no en las pruebas de API.
 */
export function descuentosParaApi(estado) {
  const listas = new Set(estado.renglones.map((r) => r.listaId).filter((x) => x != null));
  const ahora = estado.ctx.ahora ? new Date(estado.ctx.ahora).getTime() : Date.now();
  return (estado.descuentos ?? []).filter((id) => {
    const d = (estado.ctx.descuentos ?? []).find((x) => x.id === id);
    if (!d || !listas.has(d.listaId)) return false;
    return !(d.vence && new Date(d.vence).getTime() < ahora) && valeElDia(d.dias, new Date(ahora));
  });
}

/**
 * EL DESPLEGABLE DE LA CAJA, AGRUPADO (9/10/2026, pedido del dueño): un
 * renglón por descuento. El que tiene su pareja «(efectivo)» (0149) va con
 * ella adentro: al tocarlo se abren las dos opciones. Con varios descuentos,
 * los dos % del mismo dejan de mezclarse con los demás.
 * Devuelve [{ d, pareja }] — `pareja` es el de efectivo o null. Un «(efectivo)»
 * cuyo general no está en la lista va solo.
 */
export function agruparDescuentos(opciones) {
  const ids = new Set(opciones.map((d) => d.id));
  return opciones
    .filter((d) => !(d.efectivoDeId != null && ids.has(d.efectivoDeId)))
    .map((d) => ({ d, pareja: opciones.find((x) => x.efectivoDeId === d.id) ?? null }));
}

/**
 * CON QUÉ SE PUEDE PAGAR UN DESCUENTO (0208, 30/10/2026): la lista nueva
 * («efectivo,transferencia») o, si está vacía, el único medio de antes.
 * Vacío = cualquier forma de pago.
 */
export function mediosDeDescuento(d) {
  const lista = String(d?.mediosPago ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  return lista.length ? lista : (d?.medioPago ? [d.medioPago] : []);
}

/**
 * LOS DESCUENTOS CON NOMBRE QUE OBLIGAN A UN MEDIO DE PAGO (8/10/2026).
 *
 * Solo los que GANARON en algún renglón, el mismo criterio del servidor
 * (`validarMediosPagoDescuentos`): uno tapado por el descuento del cliente no
 * bajó un peso y no condiciona con qué se paga. El cobro los usa para ofrecer
 * solo esos medios desde el principio, en vez de rebotar recién al confirmar.
 * Desde 0208 cada uno trae `medios` (uno o varios).
 */
export function descuentosConMedio(estado) {
  const ganaron = new Set(estado.renglones.map((r) => r.descuentoId).filter(Boolean));
  return (estado.ctx.descuentos ?? [])
    .map((d) => ({ d, medios: mediosDeDescuento(d) }))
    .filter(({ d, medios }) => medios.length && ganaron.has(d.id))
    .map(({ d, medios }) => ({ id: d.id, nombre: d.nombre, medios }));
}

/** Los medios de una oferta («efectivo,transferencia» → lista). Vacío = cualquiera. */
export const mediosDeOferta = (o) => String(o?.mediosPago ?? '').split(',').map((m) => m.trim()).filter(Boolean);

/**
 * LAS OFERTAS DEL TICKET QUE EXIGEN MEDIO DE PAGO (3/12/2026, «solo en
 * efectivo»). Solo las que de verdad descuentan en algún renglón, como el
 * servidor (`validarMediosPagoOfertas`):
 *
 *   · `ticket`: la de ticket. El descuento es sobre todo el ticket, así que TODO
 *     se paga con sus medios: va con los descuentos con nombre (`descuentosMedio`).
 *   · `partes`: las de artículos. Lo que está en oferta se paga con sus medios y
 *     el resto con cualquiera, como la parte mayorista; por eso los renglones
 *     mayoristas entran también (comparten la plata — ver `faltaPorMedios`).
 *   · `ofertas`: las de artículos, para nombrarlas y para sacarlas.
 */
export function ofertasConMedio(estado) {
  const catalogo = estado.ctx?.catalogo ?? {};
  const porId = new Map((catalogo.ofertas ?? []).map((o) => [o.id, o]));
  const ticket = [];
  const ofertas = new Map();
  const partes = [];
  const may = catalogo.mayorista?.modalidadId && catalogo.mayorista?.mediosPago?.length ? catalogo.mayorista : null;
  const modalidadDe = new Map((catalogo.listas ?? []).map((l) => [l.listaId, l.modalidadId]));
  for (const r of estado.renglones ?? []) {
    const o = r.ofertaId && r.ofertaDescuento > 0 ? porId.get(r.ofertaId) : null;
    const medios = o ? mediosDeOferta(o) : [];
    if (o && medios.length && o.tipo === 'ticket') {
      if (!ticket.some((t) => t.id === o.id)) ticket.push({ id: o.id, nombre: o.nombre, medios, oferta: true });
      continue;
    }
    if (o && medios.length) ofertas.set(o.id, { id: o.id, nombre: o.nombre, medios });
    const esMay = !!may && modalidadDe.get(r.listaId) === may.modalidadId;
    if (!(o && medios.length) && !esMay) continue;
    let suyos = o && medios.length ? medios : may.mediosPago;
    if (o && medios.length && esMay) suyos = suyos.filter((m) => may.mediosPago.includes(m));
    partes.push({ medios: suyos, monto: totalRenglon(r), nombre: o && medios.length ? `«${o.nombre}»` : 'la parte mayorista', ofertaId: o && medios.length ? o.id : null });
  }
  // Sin ofertas de artículos con medio, la parte mayorista sola ya la mide su propio aviso.
  return { ticket, ofertas: [...ofertas.values()], partes: ofertas.size ? partes : [] };
}

/**
 * ¿ALCANZA LO CARGADO PARA CADA PARTE CON SU MEDIO? Copia de la del servidor
 * (`crm-api/src/ventas/medios-descuento.ts`): para cada grupo de medios U, lo
 * que solo se puede pagar con medios de U no supera lo cargado con medios de U
 * (Hall). Devuelve la cuenta que más falla, o null si se puede cobrar.
 */
const ORDEN_MEDIOS = ['efectivo', 'transferencia', 'transferencia_proveedor', 'tarjeta_debito', 'tarjeta_credito', 'cheque', 'qr', 'otro'];
export function faltaPorMedios(partes, pagos) {
  const conPlata = (pagos ?? []).filter((p) => Number(p.importe) > 0);
  const pagado = conPlata.reduce((a, p) => a + Number(p.importe), 0);
  const todos = new Set((partes ?? []).flatMap((p) => p.medios));
  const universo = ORDEN_MEDIOS.filter((m) => todos.has(m));
  let peor = null;
  for (let mask = 1; mask < (1 << universo.length); mask += 1) {
    const U = universo.filter((_, i) => mask & (1 << i));
    const dentro = partes.filter((p) => p.monto > 0 && p.medios.every((m) => U.includes(m)));
    if (!dentro.length) continue;
    const exigido = r2(Math.min(dentro.reduce((a, p) => a + p.monto, 0), pagado));
    const cargado = r2(conPlata.filter((p) => U.includes(p.medio)).reduce((a, p) => a + Number(p.importe), 0));
    const falta = exigido - cargado;
    if (falta > 0.01 && (!peor || falta > peor.exigido - peor.cargado + 0.001)) {
      peor = { medios: U, exigido, cargado, nombres: [...new Set(dentro.map((p) => p.nombre))] };
    }
  }
  return peor;
}

/**
 * LOS MEDIOS CON QUE SE PUEDE COBRAR UN TICKET CON ESOS DESCUENTOS (0208).
 * Cada descuento exige que TODO se pague con sus medios, así que valen los que
 * están en todos (la intersección). `null` = ningún descuento exige medio;
 * `[]` = choque, no hay medio que cumpla con todos.
 */
export function mediosPermitidos(conMedio) {
  if (!conMedio?.length) return null;
  return conMedio.reduce((acc, d) => acc.filter((m) => d.medios.includes(m)), [...conMedio[0].medios]);
}

/**
 * EL OTRO PORCENTAJE DEL MISMO DESCUENTO (0149, 8/10/2026).
 *
 * Un descuento puede tener su pareja «(efectivo)» con un % mayor. Al cobrar se
 * ofrece el cambio que corresponde: del general al de efectivo (si paga todo
 * en efectivo) o de vuelta al general (si paga con otro medio). Devuelve
 * `{ haciaEfectivo, desde, nombre, porcentaje, ids, total }` o null.
 *
 * Solo si el otro de verdad GANARÍA en algún renglón (activo, vigente, de esta
 * sucursal, que lo pueda aplicar quien está en la caja y que no lo tape el
 * descuento propio del renglón): ofrecer uno que no cambia nada es ruido.
 */
export function cambioDeDescuento(estado, { esAdmin = false } = {}) {
  const catalogo = estado.ctx.descuentos ?? [];
  const puestos = estado.descuentos ?? [];
  const ganaron = new Set(estado.renglones.map((r) => r.descuentoId).filter(Boolean));
  const ahora = estado.ctx.ahora ? new Date(estado.ctx.ahora).getTime() : Date.now();
  const sucursalId = estado.ctx.sucursalId ?? null;
  for (const id of puestos) {
    if (!ganaron.has(id)) continue;
    const d = catalogo.find((x) => x.id === id);
    if (!d) continue;
    const otro = d.efectivoDeId != null
      ? catalogo.find((x) => x.id === d.efectivoDeId)
      : catalogo.find((x) => x.efectivoDeId === d.id);
    if (!otro || otro.activo === false) continue;
    if (otro.vence && new Date(otro.vence).getTime() < ahora) continue;
    if (!valeElDia(otro.dias, new Date(ahora))) continue;
    if (otro.sucursalId != null && sucursalId != null && otro.sucursalId !== sucursalId) continue;
    if (otro.requiereAdmin && !esAdmin) continue;
    const ids = puestos.map((x) => (x === id ? otro.id : x));
    const hip = ticketReducer(estado, { tipo: 'descuentos', ids });
    if (!hip.renglones.some((r) => r.descuentoId === otro.id)) continue;
    return {
      haciaEfectivo: d.efectivoDeId == null,
      desde: d.nombre,
      nombre: otro.nombre,
      porcentaje: Number(otro.porcentaje),
      ids,
      total: totalesTicket(hip.renglones, hip.extras).total,
    };
  }
  return null;
}

/**
 * Renglones en el formato que espera `POST/PUT /ventas`.
 *
 * NO viaja `iva`: la alícuota es del PRODUCTO y la pone el servidor
 * (`resolverRenglones`). `VentaItemDto` no lo declara, así que el `whitelist` de
 * la API lo descartaba en silencio — mandarlo hacía creer que la pantalla decide
 * el IVA del renglón.
 */
export function itemsParaApi(renglones) {
  return renglones.map((r) => ({
    productoId: r.productoId,
    presentacionId: r.presentacionId ?? undefined,
    cantidad: r.cantidad,
    listaId: r.listaId ?? undefined,
    lista: r.lista || undefined,
    listaOrigen: r.listaOrigen || undefined,
    precioLista: r.precioLista,
    precioUnitario: r.precioUnitario,
    /*
     * VIAJA EL DESCUENTO BASE, no el que se ve en pantalla.
     *
     * El de pantalla puede ser el de un descuento CON NOMBRE que ganó (25% de
     * "Atención por tardanza"), y ese porcentaje lo pone el servidor a partir
     * del id — no lo acepta del navegador. Si se mandara el combinado, el
     * servidor lo leería como un descuento puesto a mano y lo rebotaría contra
     * el tope a mano del usuario (0147) antes de llegar a aplicar el nombrado.
     *
     * O sea: el cliente manda lo que decidió una persona, el servidor suma lo
     * que autorizó el dueño. Cada uno pone lo que le corresponde.
     */
    descuento: Number(r.descuentoBase ?? r.descuento) || 0,
    ofertaId: r.ofertaId ?? undefined,
    oferta: r.oferta || undefined,
    ofertaDescuento: r.ofertaDescuento > 0 ? r.ofertaDescuento : undefined,
  }));
}

export function extrasParaApi(extras) {
  return extras.map((e) => ({ concepto: e.concepto, importe: e.importe, iva: e.iva }));
}

/**
 * Reconstruye el ticket a partir de un borrador de la API.
 *
 * El borrador guarda ids y precios, no nombres: el catálogo (que el POS ya
 * tiene en memoria) aporta nombre, detalle, unidad y stock. Si un artículo dejó
 * de existir en el catálogo, el renglón igual se muestra —con lo que se sabe—
 * en vez de desaparecer sin aviso.
 */
const claveCatalogo = (x) => `${x.productoId}:${x.presentacionId ?? ''}`;

/** Lo que un renglón toma del catálogo: el borrador guarda ids y precios, no esto. */
function datosDeCatalogo(cat) {
  return {
    key: cat.key,
    nombre: cat.nombre,
    detalle: cat.detalle ?? '—',
    unidad: cat.unidad ?? 'u',
    fraccionable: cat.fraccionable ?? false,
    /** El bulto de la ficha, para el botón de bultos en mostrador (0 = no tiene). */
    unidadesPorBulto: cat.unidadesPorBulto ?? 0,
    bolsaKg: cat.bolsaKg ?? 0,
    stockLibre: !!cat.stockLibre,
    stock: cat.stock ?? 0,
    marca: cat.marca ?? '',
    marcaId: cat.marcaId ?? null,
    categoriaId: cat.categoriaId ?? null,
    etiquetas: cat.etiquetas ?? [],
  };
}

/** Un artículo que no está en el catálogo en memoria: se muestra con lo que se sabe, y lo completa el catálogo cuando llega. */
const sinDatosDeCatalogo = (it) => ({
  key: `x${it.id}`, nombre: `Producto #${it.productoId}`, detalle: '—', unidad: 'u', fraccionable: false,
  unidadesPorBulto: 0, bolsaKg: 0, stockLibre: false, stock: 0, marca: '', marcaId: null, categoriaId: null, etiquetas: [],
  sinCatalogo: true,
});

export function ticketDesdeBorrador(borrador, catalogo) {
  const porClave = new Map(catalogo.map((c) => [claveCatalogo(c), c]));
  /* Lo que cubre el precio garantizado de un presupuesto, por artículo (6/11/2026). */
  const cotizados = new Map((borrador.cotizados ?? []).map((c) => [c.clave, Number(c.cantidad) || 0]));
  let uid = 1;

  const renglones = (borrador.items ?? []).map((it) => {
    const cat = porClave.get(claveCatalogo(it));
    return {
      uid: uid++,
      productoId: it.productoId,
      presentacionId: it.presentacionId ?? null,
      ...(cat ? datosDeCatalogo(cat) : sinDatosDeCatalogo(it)),
      iva: it.iva,
      listaId: it.listaId ?? null,
      lista: it.lista || '',
      listaOrigen: it.listaOrigen || 'base',
      // Al retomar una venta se respeta lo que se había decidido a mano, y el
      // precio COTIZADO de un presupuesto (1/10/2026): si el motor lo
      // recotizara, la venta que cierra el presupuesto perdería el precio que
      // la casa prometió por escrito.
      listaManual: it.listaOrigen === 'manual' || it.listaOrigen === 'presupuesto',
      cotizado: it.listaOrigen === 'presupuesto' ? cotizados.get(`${it.productoId}:${it.presentacionId ?? ''}`) : undefined,
      precioLista: it.precioLista,
      precioUnitario: it.precioUnitario,
      descuento: it.descuento,
      /*
       * LA BASE VIENE DE LA BASE. El `??` es para los renglones anteriores a la
       * migración 0064, donde la columna no existía y el descuento cobrado ERA
       * el propio (no había descuentos con nombre todavía).
       */
      descuentoBase: it.descuentoBase ?? it.descuento,
      /* El que ya traía el ticket guardado lo autorizó quien podía (0147):
       * seguir trabajando el ticket no lo vuelve a pedir. El servidor mide igual. */
      descuentoAutorizado: Number(it.descuentoBase ?? it.descuento) || 0,
      descuentoId: it.descuentoId ?? null,
      descuentoNombre: it.descuentoNombre || '',
      ofertaId: it.ofertaId ?? null,
      oferta: it.oferta || '',
      ofertaDescuento: it.ofertaDescuento || 0,
      cantidad: it.cantidad,
    };
  });

  /* El recargo por cuotas no es un cargo del ticket: lo agrega el cobro. Uno
   * que haya quedado de un cobro fallido (antes del 25/9/2026) no se levanta,
   * o se mostraría y se cobraría como un "cargo extra" más. */
  const extras = (borrador.extras ?? [])
    .filter((e) => !esRecargoCuotas(e.concepto))
    .map((e) => ({
      uid: uid++, concepto: e.concepto, importe: e.importe, iva: e.iva,
    }));

  return { renglones, extras, uid };
}

/** El renglón que agrega el plan de cuotas: "Recargo 3 cuotas (20%)". Mismo patrón que la API. */
export function esRecargoCuotas(concepto) {
  return /^Recargo \d+ cuotas? \(/.test(String(concepto ?? ''));
}

/** Etiqueta del último artículo cargado, para la tabla de ventas abiertas. */
export function ultimoArticulo(borrador, catalogo) {
  const items = borrador.items ?? [];
  if (!items.length) return null;
  const it = items[items.length - 1];
  const cat = catalogo.find(
    (c) => c.productoId === it.productoId && (c.presentacionId ?? null) === (it.presentacionId ?? null),
  );
  const nombre = cat ? `${cat.nombre} · ${cat.detalle}` : `Producto #${it.productoId}`;
  return { nombre, cantidad: it.cantidad, unidad: cat?.unidad ?? 'u' };
}

/**
 * Motivos por los que el ticket todavía no se puede cobrar. Se devuelven todos
 * juntos para que el cajero vea de una qué arreglar, no de a uno.
 */
export function problemasDelTicket(renglones, { permitirStockNegativo, descuentoMax, puedePisarPrecio }) {
  const problemas = [];
  if (!renglones.length) problemas.push('El ticket está vacío.');
  for (const r of renglones) {
    const etiqueta = `${r.nombre} (${r.detalle})`;
    if (r.cantidad <= 0) problemas.push(`${etiqueta}: la cantidad tiene que ser mayor a 0.`);
    if (r.precioUnitario <= 0) problemas.push(`${etiqueta}: no tiene precio cargado.`);
    if (!permitirStockNegativo && !r.stockLibre && r.cantidad > r.stock + 1e-9) {
      problemas.push(`${etiqueta}: hay ${r.stock} ${r.unidad} y estás vendiendo ${r.cantidad}.`);
    }
    /* Contra la BASE (lo puesto a mano o el del cliente), como el servidor: el
     * de un descuento con nombre lo autorizó el dueño. `descuentoMax` ya trae
     * el tope del usuario y el descuento del cliente (0147). */
    const base = Number(r.descuentoBase ?? r.descuento) || 0;
    if (!puedePisarPrecio && base > Math.max(descuentoMax, r.descuentoAutorizado || 0) + 1e-9) {
      problemas.push(`${etiqueta}: el descuento de ${base}% no está permitido (lo máximo para vos acá es ${descuentoMax}%).`);
    }
  }
  return problemas;
}
