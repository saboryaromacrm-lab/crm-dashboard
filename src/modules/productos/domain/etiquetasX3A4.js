/**
 * ETIQUETAS X3 EN HOJA A4 (18/12/2026, pedido de Lucas: «que me imprima ya
 * acomodado en A4, en dos columnas y 6 en cada lado, 12 etiquetas por hoja.
 * Tiene que salir el nombre del producto, su precio de lista, y bien notorio la
 * lista X3, poniendo el precio que queda cada uno, y abajo el total de las 3»).
 * ============================================================================
 * Una función pura que arma el documento entero: la misma alimenta la vista
 * previa y la impresora. La hoja deja 6 mm de margen (casi ninguna impresora
 * imprime hasta el borde) y reparte el resto en 2 × 6: 99 × 47,5 mm cada una,
 * con una línea punteada fina para cortar.
 */
/** Escapar como en imprimir.js (sin importarlo: este archivo se prueba con node, sin los alias de vite). */
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const POR_HOJA = 12;
const MARGEN_MM = 6;

const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/**
 * Lo que va en cada etiqueta, ya calculado.
 * `fila`: una fila de `filasX3` (nombre, góndola, x3 y mínimo con IVA).
 */
export function datosEtiqueta(fila, { nombre, marca } = {}) {
  const n = Math.max(1, Number(fila.minimo) || 3);
  const gondola = fila.gondola == null ? null : Number(fila.gondola);
  const x3 = Number(fila.x3);
  const total = x3 * n;
  const ahorro = gondola != null && gondola > x3 ? (gondola - x3) * n : null;
  /* El % del sello (18/12/2026, «hacele un decorado con el Ahorrás tanto %»): entero, hacia abajo, para no prometer de más. */
  const porc = ahorro != null ? Math.floor(((gondola - x3) / gondola) * 100) : null;
  return { nombre: nombre ?? fila.nombre, marca: marca ?? fila.marca ?? '', gondola, x3, n, total, ahorro, porc: porc > 0 ? porc : null };
}

function etiqueta(d) {
  if (!d) return '<div class="et vacia"></div>';
  return `<div class="et">
  <div class="nom">${esc(d.nombre)}</div>
  ${d.marca ? `<div class="marca">${esc(d.marca)}</div>` : ''}
  <div class="lista">${d.gondola != null ? `Precio de lista: <b>${plata(d.gondola)}</b>` : '&nbsp;'}</div>
  <div class="mid"><span class="x3">X${d.n}</span><span class="pu">${plata(d.x3)}<small> c/u</small></span>${d.porc != null ? `<span class="sello"><small>Ahorrás</small><b>${d.porc}%</b><small>de descuento</small></span>` : ''}</div>
  <div class="tot${d.porc != null ? ' con-sello' : ''}"><span>Llevando ${d.n}: <b>${plata(d.total)}</b></span></div>
</div>`;
}

/** Las hojas: de a 12, la última completada con lugares vacíos para que no se corra la grilla. */
export function hojas(datos) {
  const out = [];
  for (let i = 0; i < datos.length; i += POR_HOJA) {
    const h = datos.slice(i, i + POR_HOJA);
    while (h.length < POR_HOJA) h.push(null);
    out.push(h);
  }
  return out;
}

/** `previa`: achica la hoja para que entre entera en la vista previa de la pantalla (no cambia lo impreso). */
export function htmlHojasX3(datos, { titulo = 'Etiquetas ESPECIAL X3', previa = null } = {}) {
  const cuerpo = hojas(datos).map((h) => `<section class="hoja">${h.map(etiqueta).join('')}</section>`).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
<style>
@page { size: A4; margin: ${MARGEN_MM}mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.hoja { width: ${210 - 2 * MARGEN_MM}mm; height: ${297 - 2 * MARGEN_MM}mm; display: grid;
  grid-template-columns: 1fr 1fr; grid-template-rows: repeat(6, 1fr); break-after: page; page-break-after: always; overflow: hidden; }
.hoja:last-child { break-after: auto; page-break-after: auto; }
.et { position: relative; border: 0.2mm dashed #9a9a9a; padding: 2.6mm 3.2mm; display: flex; flex-direction: column; gap: 0.8mm; overflow: hidden; }
.nom { font-size: 11.5pt; font-weight: 700; line-height: 1.15; max-height: 2.3em; overflow: hidden; flex: none; }
.marca { font-size: 8pt; color: #333; text-transform: uppercase; letter-spacing: 0.3pt; margin-top: -0.4mm; }
.lista { font-size: 12.5pt; color: #111; }
.lista b { font-size: 14pt; }
.mid { flex: 1; display: flex; align-items: center; gap: 3mm; padding-right: 29mm; min-height: 0; }
.x3 { background: #000; color: #fff; font-weight: 800; font-size: 22pt; line-height: 1; padding: 1.6mm 2.2mm; border-radius: 1.2mm; letter-spacing: 0.5pt; }
.pu { font-size: 25pt; font-weight: 800; line-height: 1; white-space: nowrap; }
.pu small { font-size: 10pt; font-weight: 400; }
.sello { position: absolute; right: 3.4mm; bottom: 3.6mm; width: 26mm; height: 26mm; border-radius: 50%; border: 0.9mm solid #000;
  outline: 0.35mm dashed #000; outline-offset: 0.7mm; background: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center;
  transform: rotate(-10deg); line-height: 1; text-align: center; }
.sello b { font-size: 25pt; font-weight: 900; letter-spacing: -0.5pt; margin: 0.6mm 0 0.4mm; }
.sello small { font-size: 7.5pt; font-weight: 700; }
.sello small:first-child { text-transform: uppercase; letter-spacing: 0.4pt; font-size: 8pt; }
.tot { border-top: 0.3mm solid #000; padding-top: 0.8mm; font-size: 10pt; display: flex; justify-content: space-between; gap: 2mm; }
.tot b { font-size: 11.5pt; }
.tot.con-sello { margin-right: 31mm; }
@media screen {
  body { background: #e8e8e8; padding: 8mm 0; }
  .hoja { background: #fff; margin: 0 auto 8mm; outline: ${MARGEN_MM}mm solid #fff; box-shadow: 0 0 0 ${MARGEN_MM}mm #fff, 0 1mm 4mm ${MARGEN_MM}mm rgba(0,0,0,.15); }
}
${previa ? `@media screen { html { zoom: ${Number(previa)}; } body { padding: 4mm 0; } }` : ''}
</style></head><body>${cuerpo}</body></html>`;
}
