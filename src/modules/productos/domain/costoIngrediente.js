/**
 * EL COSTO DE UN INGREDIENTE DE COFFIT, CONVERTIDO
 * ============================================================================
 * `convertirCosto` es el MISMO cálculo que el servidor (`convertir` en
 * ingredientes.module.ts): el costo de la última compra llevado a la unidad que
 * va a CoffitCost.
 *
 * EL COMPARADOR (23/12/2026, pedido de Lucas: «comparar los precios de quesos
 * pategras que vienen de La Serenísima, de Santa Ana y de otro más»): cada
 * ingrediente marcado se lleva a una unidad común —por kg, por litro o por
 * unidad, según lo que trae su envase— para que se puedan poner uno al lado del
 * otro aunque en CoffitCost uno vaya por kg y otro por 100 g.
 */

const BASE_G = { g: 1, kg: 1000, ml: 1, l: 1000, '100g': 100, '100ml': 100 };

export function convertirCosto(costoBase, tipo, { contenido, contenidoUnidad, unidadCosto }, kgPorUnidad = null) {
  if (!(Number(costoBase) > 0)) return null;
  const porEnvase = contenidoUnidad === 'u' && Number(contenido) > 0 ? Number(contenido) : 1;
  if (unidadCosto === 'u') return tipo === 'granel' ? null : costoBase / porEnvase;
  if (unidadCosto === 'doc') return tipo === 'granel' ? null : (costoBase / porEnvase) * 12;
  const masa = ['g', 'kg', '100g'].includes(unidadCosto);
  const pesoReal = tipo !== 'granel' && masa && Number(kgPorUnidad) > 0 ? Number(kgPorUnidad) * 1000 : 0;
  const gramos = tipo === 'granel' ? 1000 : pesoReal || (Number(contenido) || 0) * (BASE_G[contenidoUnidad] ?? 0);
  return gramos > 0 ? (costoBase / gramos) * BASE_G[unidadCosto] : null;
}

/** La unidad común de un ingrediente: por kg (granel, g, kg), por litro (ml, l) o por unidad. */
const unidadComun = (f) => {
  if (f.tipo === 'granel' || f.contenidoUnidad === 'g' || f.contenidoUnidad === 'kg') return 'kg';
  if (f.contenidoUnidad === 'ml' || f.contenidoUnidad === 'l') return 'l';
  return f.contenidoUnidad === 'u' ? 'u' : null;
};

const ORDEN_UNIDAD = ['kg', 'l', 'u'];

/**
 * Los marcados, listos para comparar: agrupados por unidad común (no se
 * compara un kg con una unidad), del más barato al más caro, con cuánto más
 * sale cada uno que el más barato. Los que no tienen precio comparable van
 * aparte con el porqué.
 */
export function compararIngredientes(lista) {
  const grupos = new Map();
  const sinDato = [];
  for (const f of lista) {
    const unidad = unidadComun(f);
    if (!(Number(f.costoBase) > 0)) { sinDato.push({ f, motivo: 'todavía no tiene una compra con precio' }); continue; }
    const precio = unidad ? convertirCosto(f.costoBase, f.tipo, { contenido: f.contenido, contenidoUnidad: f.contenidoUnidad, unidadCosto: unidad }, f.kgPorUnidad) : null;
    if (precio == null) { sinDato.push({ f, motivo: 'falta cargar lo que trae el envase (Editar)' }); continue; }
    if (!grupos.has(unidad)) grupos.set(unidad, []);
    grupos.get(unidad).push({ f, precio });
  }
  return {
    grupos: ORDEN_UNIDAD.filter((u) => grupos.has(u)).map((unidad) => {
      const filas = grupos.get(unidad).sort((a, b) => a.precio - b.precio);
      const min = filas[0].precio;
      return {
        unidad,
        filas: filas.map((x) => ({ ...x, dif: x.precio - min, difPct: ((x.precio - min) / min) * 100 })),
      };
    }),
    sinDato,
  };
}
