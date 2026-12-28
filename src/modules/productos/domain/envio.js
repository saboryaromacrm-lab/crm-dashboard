/**
 * ENVIAR MERCADERÍA SIN QUE LA PIDAN (0272, 28/12/2026)
 * ============================================================================
 * El local que tiene la mercadería carga el envío, un administrador le da el
 * visto bueno y el destino lo recibe contando. A diferencia del pedido, el que
 * carga está viendo lo que tiene: se ofrece y se topa con SU stock, y los
 * paquetes ya armados viajan tal cual.
 */
import { deSaborYAroma } from './exclusivoCoffit.js';
import { buscadorDeProductos } from './pedido.js';

/** Cargado y con el stock apartado; falta que un administrador lo despache. */
export const esperaVistoBueno = (t) => !!t.esEnvio && t.estado === 'preparada';

/** El estado con el que se muestra (`ESTADOS_TRANSFER`): un envío no se «prepara», espera el visto bueno. */
export const estadoVisible = (t, estado = t.estado) => (t.esEnvio && estado === 'preparada' ? 'porAprobar' : estado);

/** Lo que se dice al aprobarlo, desde el panel o desde el detalle. */
export const OK_VISTO_BUENO = 'Visto bueno dado: ya puede salir. El local que manda imprime el remito desde «Ver».';

const clave = (productoId, presId) => `${productoId}:${presId || 0}`;

/** Lo disponible en una sucursal, en una sola pasada: `(productoId, presId) => cantidad`. */
export function disponibleEn(stock, sucursalId) {
  const m = new Map();
  for (const x of stock) {
    if (x.sucursalId === sucursalId && x.estado === 'disponible') m.set(clave(x.productoId, x.presentacionId), x.cantidad);
  }
  return (productoId, presId) => m.get(clave(productoId, presId)) ?? 0;
}

/**
 * Lo que se ofrece al buscar: la unidad del entero; del granel, cada paquete y
 * los kilos sueltos. Primero lo que hay; lo que figura en 0 va después, y solo
 * si se mueve sin control de stock (`libre`). La clave de cada fila identifica también al renglón ya agregado.
 */
export function filasParaEnviar(productos, texto, { hay, libre, tope = 10 }) {
  if (!texto.trim()) return [];
  const coincide = buscadorDeProductos(texto);
  const hayStock = [];
  const enCero = [];
  for (const p of productos) {
    if (!deSaborYAroma(p) || !coincide(p)) continue;
    for (const pres of p.tipo === 'granel' ? [...(p.presentaciones || []), null] : [null]) {
      const presId = pres?.id ?? null;
      const fila = { clave: clave(p.id, presId), p, presId };
      if (hay(p.id, presId) > 1e-9) hayStock.push(fila);
      else if (libre(p) && enCero.length < tope) enCero.push(fila);
      if (hayStock.length >= tope) return hayStock;
    }
  }
  return [...hayStock, ...enCero].slice(0, tope);
}

/** Qué está mal en la cantidad de un renglón, o '' si va. Mismas reglas que la API. */
export function problemaDeCantidad({ p, presId, cant }, { hay, libre }) {
  const n = Number(cant);
  if (!(n > 0)) return 'Poné la cantidad';
  if (!(p.tipo === 'granel' && !presId) && !Number.isInteger(n)) return 'Va entera';
  if (!libre(p) && n > hay(p.id, presId) + 1e-9) return 'No alcanza';
  return '';
}
