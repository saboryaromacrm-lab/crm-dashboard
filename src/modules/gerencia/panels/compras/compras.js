/**
 * GERENCIA › COMPRAS — lo de la pantalla sin componentes (3/12/2026). Los
 * números y sus reglas vienen de GET /gerencia/compras (crm-api/src/gerencia/compras.ts).
 */

/** Los filtros vacíos (período aparte). */
export const FILTROS_VACIOS = { sucursalId: '', proveedorId: '', marcaId: '', categoriaId: '', papel: '', tipo: '' };

/** La consulta de los filtros: solo los que tienen valor. */
export function queryDe(desde, hasta, f) {
  const p = new URLSearchParams({ desde, hasta });
  for (const [k, v] of Object.entries(f)) if (v !== '' && v != null) p.set(k, String(v));
  return p.toString();
}

/** Cuántos filtros (sin el período) están puestos. */
export const filtrosPuestos = (f) => Object.values(f).filter((v) => v !== '' && v != null).length;

/** Ordena por una columna: los vacíos siempre al final; a igual valor, el que más se compró primero. */
export function ordenar(filas, { col, dir }) {
  const signo = dir === 'asc' ? 1 : -1;
  return [...filas].sort((a, b) => {
    const va = a[col]; const vb = b[col];
    if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
    const c = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
    return c * signo || (b.neto ?? 0) - (a.neto ?? 0);
  });
}

/** Clic en una columna: si ya era esa, da vuelta el sentido; si no, los textos arrancan de la A y los números del más grande. */
export function siguienteOrden(actual, col, esTexto) {
  if (actual.col === col) return { col, dir: actual.dir === 'desc' ? 'asc' : 'desc' };
  return { col, dir: esTexto ? 'asc' : 'desc' };
}

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Las filas que tienen el texto buscado en alguno de los campos dados. */
export function buscar(filas, texto, campos) {
  const q = norm(texto).trim();
  if (!q) return filas;
  return filas.filter((f) => campos.some((c) => norm(Array.isArray(f[c]) ? f[c].join(' ') : f[c]).includes(q)));
}

/** El tono de una variación de COSTO: subir es malo, bajar es bueno (al revés que la venta). */
export const tonoCosto = (v) => (v == null || Math.abs(v) < 0.5 ? undefined : v > 0 ? 'var(--crm-color-danger)' : 'var(--crm-color-success)');
