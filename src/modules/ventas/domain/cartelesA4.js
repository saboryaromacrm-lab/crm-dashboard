/**
 * CARTELES EN HOJA A4 CON LOS TRES PRECIOS (18/12/2026, pedido de Lucas: «que
 * me imprima los precios que tiene un producto de las listas que tenga: la
 * minorista, la X3 y la mayorista y el porcentaje de ahorro, aclarando que el
 * mayorista es solo efectivo» → «si pone efec o transf, así ponele»). 8 por hoja, en Carteles de góndola.
 * ============================================================================
 * Cada etiqueta: nombre y marca arriba, y abajo una FILA POR PRECIO, a todo el
 * ancho, con el precio alineado a la derecha: el cliente compara de un vistazo
 * cuánto paga suelto, llevando 3 y por mayor. Las filas tienen alto fijo (un
 * tercio): un producto sin X3 o sin mayorista deja el hueco abajo y los precios
 * de todas las etiquetas quedan a la misma altura en la góndola.
 *
 * La primera versión iba en tres columnas de 3 cm y los precios no entraban:
 * por eso filas. Y un precio largo achica su letra solo (ver `escalaPrecio`).
 *
 * El precio NO se tipea: sale del catálogo de la caja, con IVA. Las condiciones
 * («llevando 3», «desde 6 u.») salen de las mismas reglas que usa la caja.
 */
/** Escapar como en imprimir.js (sin importarlo: este archivo se prueba con node, sin los alias de vite). */
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const POR_HOJA = 8;
const MARGEN_MM = 6;

/** «$1.613» o «$1.613,50»: sin centavos cuando no hay. */
export const plata = (n) => Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** % de ahorro contra el precio de lista: entero y HACIA ABAJO, para no prometer de más. */
export const porcAhorro = (lista, otro) => (lista > 0 && otro > 0 && otro < lista ? Math.floor(((lista - otro) / lista) * 100) : null);

/**
 * La letra del precio según cuántos caracteres tiene: hasta 6 («12.345»)
 * entra con la letra entera —se midió en el navegador—; más largo se achica
 * en proporción, así nunca pisa el texto de la izquierda.
 */
export const escalaPrecio = (texto) => {
  const n = String(texto).length;
  return n <= 6 ? 1 : 6 / n;
};

/** Qué listas son la minorista base, la mayorista y la ESPECIAL X3, por modalidad y marca de lista (no por id). */
export function listasDelCatalogo(catalogo) {
  const ls = [...(catalogo?.listas ?? [])].sort((a, b) => (a.numero ?? 0) - (b.numero ?? 0));
  const de = (mod) => {
    const dela = ls.filter((l) => norm(l.modalidad).includes(mod) && !l.combinaMarca);
    return (dela.find((l) => l.esBase) ?? dela[0])?.listaId ?? null;
  };
  const x3 = ls.find((l) => l.combinaMarca) ?? ls.find((l) => norm(l.nombre) === 'especial x3') ?? null;
  return { listaMin: de('minorista'), listaMay: de('mayorista'), listaX3: x3?.listaId ?? null };
}

/**
 * Los tres precios de un producto del catálogo de la caja, con su condición.
 * `ctx`: { listaMin, listaMay, listaX3, reglasMarca, mayorista, montoMayorista }.
 * Devuelve null si el producto no tiene precio de lista.
 */
export function preciosCartel(item, ctx) {
  const de = (id) => (id == null ? null : (item.precios ?? []).find((p) => p.listaId === id && Number(p.precioFinal) > 0) ?? null);
  const pMin = de(ctx.listaMin);
  if (!pMin) return null;
  const lista = Number(pMin.precioFinal);

  let x3 = null;
  const pX3 = de(ctx.listaX3);
  if (pX3 && Number(pX3.unidadesMinimas) > 1 && Number(pX3.precioFinal) < lista - 0.005) {
    const n = Math.round(Number(pX3.unidadesMinimas));
    x3 = { precio: Number(pX3.precioFinal), condicion: `c/u llevando ${n}`, porc: porcAhorro(lista, Number(pX3.precioFinal)) };
  }

  let may = null;
  const pMay = de(ctx.listaMay);
  if (pMay && Number(pMay.precioFinal) < lista - 0.005) {
    /* El mismo orden que la caja (`calificacion` en listas.js): mínimo del
     * producto, regla de la marca, bulto cerrado; y si no, el monto del ticket. */
    const minProd = Math.round(Number(pMay.unidadesMinimas) || 0);
    const regla = (ctx.reglasMarca ?? []).find((r) => r.marcaId === item.marcaId && r.modalidadId === ctx.mayorista?.modalidadId);
    const bultoLista = Math.round(Number(pMay.unidades) || 1);
    const bultoProd = ctx.mayorista?.porBulto && !item.fraccionable ? Math.round(Number(item.unidadesPorBulto) || 0) : 0;
    let condicion = 'c/u';
    if (minProd > 1) condicion = `c/u desde ${minProd} u.`;
    else if (regla) condicion = `c/u llevando ${regla.unidadesMinimas} de la marca`;
    else if (bultoLista > 1) condicion = `c/u por bulto de ${bultoLista}`;
    else if (bultoProd > 1) condicion = `c/u por bulto de ${bultoProd}`;
    else if (ctx.montoMayorista?.monto > 0) condicion = `c/u comprando desde $${plata(ctx.montoMayorista.monto)}`;
    may = { precio: Number(pMay.precioFinal), condicion, porc: porcAhorro(lista, Number(pMay.precioFinal)) };
  }

  return { lista, x3, may };
}

function precioHtml(n) {
  const t = plata(n);
  const k = escalaPrecio(t);
  return `<span class="p"${k < 1 ? ` style="font-size:${(k * 100).toFixed(0)}%"` : ''}><small>$</small>${esc(t)}</span>`;
}

function etiqueta(d) {
  if (!d) return '<div class="et vacia"></div>';
  const fila = (clase, titulo, cond, precio, porc, extra = '') => `<div class="f ${clase}"><div class="izq">${titulo}<span class="s">${esc(cond)}</span>${extra}</div><div class="der"><span class="pw">${precioHtml(precio)}</span>${porc ? `<span class="pill">AHORRÁS ${porc}%</span>` : ''}</div></div>`;
  return `<div class="et">
  <div class="cab"><div class="nom">${esc(d.nombre)}</div>${d.marca ? `<div class="mar">${esc(d.marca)}</div>` : ''}</div>
  <div class="filas">
    ${fila('lis', '<span class="t">PRECIO DE LISTA</span>', 'c/u', d.lista, null)}
    ${d.x3 ? fila('x3', '<span class="t">MINORISTA ESPECIAL X3</span>', d.x3.condicion, d.x3.precio, d.x3.porc) : ''}
    ${d.may ? fila('may', '<span class="t">MAYORISTA</span>', d.may.condicion, d.may.precio, d.may.porc, '<span class="pill">EFECTIVO O TRANSF.</span>') : ''}
  </div>
</div>`;
}

/** Las hojas: de a 8, la última completada con lugares vacíos para que no se corra la grilla. */
export function hojas(datos) {
  const out = [];
  for (let i = 0; i < datos.length; i += POR_HOJA) {
    const h = datos.slice(i, i + POR_HOJA);
    while (h.length < POR_HOJA) h.push(null);
    out.push(h);
  }
  return out;
}

/**
 * El documento entero. `datos`: [{ nombre, marca, lista, x3, may }] (lo de
 * `preciosCartel` más el texto). `previa`: achica para la vista previa en
 * pantalla, sin cambiar lo impreso.
 */
export function htmlHojasPrecios(datos, { titulo = 'Carteles de góndola A4', previa = null } = {}) {
  const cuerpo = hojas(datos).map((h) => `<section class="hoja">${h.map(etiqueta).join('')}</section>`).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
<style>
@page { size: A4; margin: ${MARGEN_MM}mm; }
* { box-sizing: border-box; margin: 0; }
html, body { padding: 0; background: #fff; color: #111; font-family: Arial, Helvetica, sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.hoja { width: ${210 - 2 * MARGEN_MM}mm; height: ${297 - 2 * MARGEN_MM}mm; display: grid;
  grid-template-columns: 1fr 1fr; grid-template-rows: repeat(4, 1fr); break-after: page; page-break-after: always; overflow: hidden; }
.hoja:last-child { break-after: auto; page-break-after: auto; }
.et { border: 0.25mm dashed #999; padding: 1.9mm 2.2mm 2.5mm; display: flex; flex-direction: column; gap: 1.6mm; overflow: hidden; min-width: 0; min-height: 0; }
.cab { height: 15mm; flex: none; border-bottom: 0.45mm solid #111; padding-bottom: 1.2mm; display: flex; flex-direction: column; justify-content: flex-end; }
.nom { font-size: 12pt; font-weight: 700; line-height: 1.12; max-height: 2.24em; overflow: hidden; }
.mar { font-size: 9pt; line-height: 1.1; color: #444; text-transform: uppercase; letter-spacing: 0.4pt; margin-top: 0.3mm; }
.filas { flex: 1; min-height: 0; display: grid; grid-template-rows: repeat(3, minmax(0, 1fr)); gap: 1.25mm; }
.f { display: flex; align-items: center; justify-content: space-between; gap: 1.8mm; padding: 0 2.2mm; border: 0.47mm solid #111; border-radius: 1.6mm; min-height: 0; overflow: hidden; }
.izq, .der { display: flex; flex-direction: column; gap: 0.6mm; white-space: nowrap; }
.izq { align-items: flex-start; min-width: 0; }
.der { align-items: flex-end; flex: none; }
.t { font-size: 11pt; font-weight: 700; letter-spacing: 0.1pt; }
.s { font-size: 10pt; }
.pw { font-weight: 700; line-height: 1; letter-spacing: -0.3pt; }
.p small { font-size: 0.55em; vertical-align: 0.6em; margin-right: 0.3mm; }
.pill { font-size: 9.5pt; font-weight: 700; padding: 0.2mm 1.2mm; border-radius: 0.9mm; }
.lis { border-color: #bbb; }
.lis .pw { font-size: 21pt; }
.x3 { background: #111; color: #fff; }
.x3 .pw { font-size: 28pt; }
.x3 .pill { background: #fff; color: #111; }
.may { border-width: 0.6mm; }
.may .pw { font-size: 26.5pt; }
.may .pill { background: #111; color: #fff; }
@media screen {
  body { background: #e8e8e8; padding: 8mm 0; }
  .hoja { background: #fff; margin: 0 auto 8mm; box-shadow: 0 0 0 ${MARGEN_MM}mm #fff, 0 1mm 4mm ${MARGEN_MM}mm rgba(0,0,0,.15); }
}
${previa ? `@media screen { html { zoom: ${Number(previa)}; } body { padding: 4mm 0; } }` : ''}
</style></head><body>${cuerpo}</body></html>`;
}
