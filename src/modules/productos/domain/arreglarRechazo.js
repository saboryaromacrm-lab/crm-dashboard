/**
 * ARREGLAR LO QUE COFFITCOST RECHAZÓ (26/12/2026, pedido del dueño: «permitime
 * volver a enviar o arreglar los envíos rechazados»).
 *
 * Casi siempre es el nombre (allá se llama distinto) o la unidad (mandamos por ml
 * y allá se mide por unidad). Con la lista de ingredientes de CoffitCost se elige
 * el de allá y la unidad se acomoda sola a la suya.
 */
import { convertirCosto } from './costoIngrediente.js';

/** Estos se arreglan desde el ERP; el resto (factura de allá, nombre repetido…) es en CoffitCost. */
export const SE_ARREGLA_ACA = new Set(['no_encontrados', 'unidad_incompatible']);

const FAMILIA = { g: 'masa', kg: 'masa', '100g': 'masa', ml: 'volumen', l: 'volumen', '100ml': 'volumen', u: 'unidad', doc: 'unidad' };
const EN_BASE = { g: 1, kg: 1000, '100g': 100, ml: 1, l: 1000, '100ml': 100, u: 1, doc: 12 };

/** Igual que compara CoffitCost: sin mayúsculas, tildes ni espacios de más. */
export const normNombre = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export const familiaDe = (unidad) => FAMILIA[unidad] ?? null;

/** Palabras que dicen qué es: sin medidas («x20.140», «500ml», «x5kg»). */
const palabras = (t) => [...new Set(normNombre(t).split(/[^a-z0-9ñ.]+/).filter((p) => p.length > 2 && !/^x?\d/.test(p)))];
const parecidas = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/**
 * Los ingredientes de allá que más se parecen al nombre, del más parecido al
 * menos. Una palabra rara («bondiola») pesa más que una repetida («paladini»), y
 * la primera, que dice qué es, más que el resto. Son sugerencias: elige la persona.
 */
export function sugerirNombres(nombre, lista, max = 3) {
  const deAlla = lista.map((x) => ({ x, p: palabras(x.nombre) }));
  const nuestras = palabras(nombre);
  const peso = (w) => Math.log(1 + lista.length / (1 + deAlla.filter(({ p }) => p.some((z) => parecidas(z, w))).length));
  const pesos = new Map(nuestras.map((w, i) => [w, peso(w) * (i === 0 ? 1.5 : 1)]));
  const total = [...pesos.values()].reduce((a, n) => a + n, 0);
  if (!(total > 0)) return [];
  return deAlla
    .map(({ x, p }) => {
      const comunes = nuestras.filter((w) => p.some((z) => parecidas(z, w)));
      const sobran = p.filter((z) => !nuestras.some((w) => parecidas(z, w))).length;
      return { x, puntaje: comunes.reduce((a, w) => a + pesos.get(w), 0) / total - sobran * 0.05 };
    })
    .filter((r) => r.puntaje >= 0.3)
    .sort((a, b) => b.puntaje - a.puntaje || a.x.nombre.localeCompare(b.x.nombre, 'es'))
    .slice(0, max)
    .map((r) => r.x);
}

/** Un costo «por `de`» pasado a «por `a`» ($12.000 por kg → $12 por g); null si no se puede. */
export function pasarCosto(costo, de, a) {
  return costo != null && FAMILIA[de] && FAMILIA[de] === FAMILIA[a] ? (costo / EN_BASE[de]) * EN_BASE[a] : null;
}

/**
 * Cómo queda el ingrediente `f` al mandarlo a `alla` ({nombre, unidad, costo}).
 * `envase` ({contenido, contenidoUnidad}) es lo que se corrigió a mano, si hizo falta.
 *  · `cambios`: lo que hay que guardar (nombre, unidad del costo y envase);
 *  · `costo`: lo que va a recibir CoffitCost, por la unidad de allá (null = no se puede);
 *  · `falta`: 'envase' si hay que decir cuánto trae, 'granel' si no hay forma;
 *  · `raro`: el costo da menos de la mitad o más del doble que el de allá.
 */
export function comoQueda(f, alla, envase = null) {
  const cont = envase ?? { contenido: f.contenido, contenidoUnidad: f.contenidoUnidad };
  const familia = familiaDe(alla.unidad);
  const unidadCosto = !familia || familiaDe(f.unidadCosto) === familia ? f.unidadCosto : alla.unidad;
  const cambios = { nombreCoffit: alla.nombre };
  if (unidadCosto !== f.unidadCosto) cambios.unidadCosto = unidadCosto;
  if (envase) Object.assign(cambios, envase);
  if (f.tipo === 'granel' && familia && familia !== 'masa') return { cambios, costo: null, falta: 'granel', raro: false };
  const familiaEnvase = familiaDe(cont.contenidoUnidad);
  const sirve = f.tipo === 'granel' || familia === 'unidad' || !familia || (familiaEnvase === familia && Number(cont.contenido) > 0);
  if (!sirve) return { cambios, costo: null, falta: 'envase', raro: false };
  const nuestro = convertirCosto(f.costoBase, f.tipo, { ...cont, unidadCosto }, f.kgPorUnidad);
  const costo = familia ? pasarCosto(nuestro, unidadCosto, alla.unidad) : nuestro;
  const raro = costo > 0 && alla.costo > 0 && (costo > alla.costo * 2 || costo < alla.costo / 2);
  return { cambios, costo, falta: null, raro };
}
