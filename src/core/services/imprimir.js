/**
 * MOTOR DE IMPRESIÓN — el único lugar que arma un documento imprimible
 * ============================================================================
 * Cada documento del sistema (ticket del POS, presupuesto, hoja de armado,
 * listas de preparación) llama a `imprimirDocumento(tipoDoc, {...})` y el
 * motor resuelve TODO desde la configuración de Sistema:
 *
 *   - el FORMATO asignado al documento (rollo 80/58 mm · A4 · Carta), con su
 *     `@page`, tipografías y anchos;
 *   - el ENCABEZADO de la empresa (logo + nombre + CUIT/dirección/teléfono);
 *   - el color de marca (solo en A4/Carta: las térmicas son blanco y negro);
 *   - la leyenda "Documento no fiscal" y el pie configurable.
 *
 * La impresión sale por el diálogo del navegador (decisión del usuario). En la
 * PC de la caja, Chrome con `--kiosk-printing` imprime directo sin diálogo.
 */
import QRCode from 'qrcode';
import { httpClient } from './httpClient.js';
import { barcodeSvg } from './barcode.js';

/**
 * ESCAPA UN DATO PARA METERLO EN EL HTML DEL DOCUMENTO.
 *
 * Se exporta porque el `cuerpo` de cada documento lo arman los paneles, y ahí
 * es donde entran los datos de verdad: el nombre del producto, el del cliente y
 * —la que importa— las observaciones de un pedido del sitio, que las escribe
 * cualquiera desde internet. Un `<` en cualquiera de esos campos no puede
 * empezar una etiqueta.
 */
export const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const FORMATOS = {
  rollo80: { page: '80mm auto', margen: '3mm', font: '11px', chica: '9.5px', rollo: true },
  rollo58: { page: '58mm auto', margen: '2mm', font: '10px', chica: '9px', rollo: true },
  a4: { page: 'A4', margen: '14mm', font: '13px', chica: '12px', rollo: false },
  carta: { page: 'letter', margen: '14mm', font: '13px', chica: '12px', rollo: false },

  /*
   * ETIQUETAS AUTOADHESIVAS — impresora térmica de etiquetas.
   *
   * Una etiqueta ES una página: la térmica avanza el rollo por página, así que
   * el `@page` tiene que medir lo que mide la etiqueta y el margen es el borde
   * blanco que la impresora no puede pisar. No llevan membrete ni pie: en 30 mm
   * de alto, el logo se come el precio. `bcMm` es cuánto alto se le da al
   * código de barras; `anchoMm`/`margen` los usa la pantalla para avisar si el
   * código quedó demasiado fino para el lector.
   */
  etiqueta50x30: { page: '50mm 30mm', anchoMm: 50, altoMm: 30, margen: '1.5mm', bcMm: 8, font: '8.5px', chica: '7px', etiqueta: true },
  etiqueta50x25: { page: '50mm 25mm', anchoMm: 50, altoMm: 25, margen: '1.5mm', bcMm: 7, font: '8px', chica: '6.5px', etiqueta: true },
  etiqueta40x25: { page: '40mm 25mm', anchoMm: 40, altoMm: 25, margen: '1mm', bcMm: 6.5, font: '7.5px', chica: '6px', etiqueta: true },
  etiqueta60x40: { page: '60mm 40mm', anchoMm: 60, altoMm: 40, margen: '2mm', bcMm: 12, font: '10px', chica: '8px', etiqueta: true },
  /* Medidas para el CARTEL DE GÓNDOLA. La página TIENE que medir lo que mide
   * el adhesivo: si no coincide, el driver centra o escala como puede y el
   * precio termina cortado en el borde (pasó en la primera impresión real).
   * 64×32 es el rollo que el dueño tiene cargado en la Zebra (25/8). */
  etiqueta64x32: { page: '64mm 32mm', anchoMm: 64, altoMm: 32, margen: '1.5mm', bcMm: 10, font: '10px', chica: '8px', etiqueta: true },
  etiqueta80x50: { page: '80mm 50mm', anchoMm: 80, altoMm: 50, margen: '2mm', bcMm: 14, font: '12px', chica: '9px', etiqueta: true },
  etiqueta100x50: { page: '100mm 50mm', anchoMm: 100, altoMm: 50, margen: '2mm', bcMm: 14, font: '12px', chica: '9px', etiqueta: true },
  etiqueta100x60: { page: '100mm 60mm', anchoMm: 100, altoMm: 60, margen: '2.5mm', bcMm: 16, font: '13px', chica: '10px', etiqueta: true },
};

export const FORMATOS_LABEL = {
  rollo80: 'Rollo 80 mm (recomendado)',
  rollo58: 'Rollo 58 mm (posnet / portátil)',
  a4: 'Hoja A4',
  carta: 'Hoja Carta',
  etiqueta50x30: 'Etiqueta 50 × 30 mm (recomendada)',
  etiqueta50x25: 'Etiqueta 50 × 25 mm',
  etiqueta40x25: 'Etiqueta 40 × 25 mm (chica)',
  etiqueta60x40: 'Etiqueta 60 × 40 mm (grande)',
  etiqueta64x32: 'Etiqueta 64 × 32 mm (cartel — el rollo actual)',
  etiqueta80x50: 'Etiqueta 80 × 50 mm (cartel)',
  etiqueta100x50: 'Etiqueta 100 × 50 mm (cartel ancho)',
  etiqueta100x60: 'Etiqueta 100 × 60 mm (cartel grande)',
};

/** Formato de etiqueta o de papel: decide qué opciones ofrece cada documento. */
export function esFormatoEtiqueta(formato) {
  return !!FORMATOS[formato]?.etiqueta;
}

/**
 * Medidas de una etiqueta en milímetros, para quien necesite calcular sobre el
 * papel (hoy: cuán fino queda el código de barras). `null` si no es etiqueta.
 */
export function medidaEtiqueta(formato) {
  const f = FORMATOS[formato];
  if (!f?.etiqueta) return null;
  const margen = parseFloat(f.margen) || 0;
  return { anchoMm: f.anchoMm, altoMm: f.altoMm, anchoUtilMm: f.anchoMm - margen * 2 };
}

/**
 * Con qué formato sale un documento si la configuración todavía no lo tiene
 * (config vieja, o un documento nuevo). Para el papel es A4; para las etiquetas
 * NO puede ser A4 —saldría una etiqueta gigante con membrete— así que cada
 * documento de etiqueta declara acá su tamaño de arranque.
 */
const DEFECTO_DOC = { etiquetaFraccionado: 'etiqueta50x30', etiquetaGondola: 'etiqueta64x32', cierreCaja: 'rollo80' };
export function formatoPorDefecto(tipoDoc) {
  return DEFECTO_DOC[tipoDoc] || 'a4';
}

/* La config se pide una vez por minuto: cambiarla en Sistema impacta al toque. */
let _cache = null;
let _cacheAt = 0;
export async function configImpresion() {
  if (_cache && Date.now() - _cacheAt < 60000) return _cache;
  const [empresa, impresion, ventas] = await Promise.all([
    httpClient.get('/configuracion/empresa', { copia: true }),
    httpClient.get('/configuracion/impresion', { copia: true }),
    /* La condición de IVA del EMISOR vive en la config de ventas (es la que
       decide la letra): la factura la imprime de ahí, no escrita fija. */
    httpClient.get('/configuracion/ventas', { copia: true }).catch(() => ({})),
  ]);
  _cache = { empresa: { ...empresa, condicionIva: ventas?.condicionIvaEmpresa || 'responsable_inscripto' }, impresion };
  _cacheAt = Date.now();
  return _cache;
}
export function invalidarConfigImpresion() { _cache = null; }

/**
 * NADA DE LO QUE ES DATO SE INTERPOLA CRUDO.
 *
 * El documento se arma concatenando texto, así que cada valor que viene de la
 * base o de la configuración es una oportunidad de inyectar HTML. Y no es
 * teórico ni interno: el campo "observaciones" de un pedido del sitio lo
 * escribe **cualquiera desde internet, sin cuenta**, y termina en este
 * documento cuando el vendedor lo imprime. La ventana de impresión se abre con
 * `about:blank`, que HEREDA EL ORIGEN del dashboard — o sea que un script ahí
 * adentro lee el token de sesión de quien imprimió.
 *
 * Tres candados, y ninguno reemplaza a los otros:
 *   1. `esc()` en todo lo que es dato (acá y en los cuerpos que arman los paneles);
 *   2. formato validado para lo que NO se arregla escapando —el color entra
 *      adentro de `<style>`, donde las entidades HTML no protegen, y el logo
 *      entra en un `src`—;
 *   3. una CSP en el propio documento que prohíbe ejecutar script, para que un
 *      olvido futuro en (1) no vuelva a abrir esto.
 */

/** Un color de marca y nada más: `#abc` o `#aabbcc`. Cualquier otra cosa, el default. */
const colorSeguro = (v, porDefecto) => (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(String(v ?? '').trim())
  ? String(v).trim() : porDefecto);

/** «SARMIENTO 1314» → «Sarmiento 1314»: la dirección como se escribe, para el ticket. */
const comoNombre = (v) => String(v ?? '').trim().toLowerCase().replace(/(^|[\s,(-])(\p{L})/gu, (m, a, l) => a + l.toUpperCase());

/** El logo solo puede ser una imagen embebida. Un `data:text/html` no es un logo. */
const logoSeguro = (v) => (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(String(v ?? '').trim())
  ? String(v).trim() : '');

/**
 * La CSP del documento impreso. Va como `<meta>` porque el HTML no se sirve por
 * HTTP (se escribe en la ventana), y arriba de todo para que aplique desde el
 * primer byte. `script-src` no está en la lista: con `default-src 'none'`, no
 * corre ningún script — ni inline, ni de un `onerror`, ni de ningún lado.
 * Imágenes y estilos sí, que es todo lo que un impreso necesita.
 */
const CSP_IMPRESION = "default-src 'none'; img-src data: blob: https: http:; "
  + "style-src 'unsafe-inline'; font-src data:";

/**
 * Documento COMPLETO como HTML (lo usa la impresión y la vista previa de
 * Sistema). `cuerpo` es el contenido propio del documento (título, tablas…);
 * el motor pone página, empresa, estilos y pie.
 *
 * `cuerpo` es HTML A PROPÓSITO —trae tablas y filas— así que NO se escapa acá:
 * lo escapa quien lo arma, dato por dato. Es la única entrada que queda cruda,
 * y por eso existe el candado 3.
 */
export function htmlDocumento({ empresa, formato, titulo, cuerpo, pie = '', esTicket = false, direccionLocal = '' }) {
  const f = FORMATOS[formato] || FORMATOS.a4;
  // La etiqueta no es un documento chico: no lleva membrete, ni pie, ni bordes,
  // y cada una es una página del rollo. Sale por su propio camino.
  if (f.etiqueta) return htmlEtiquetas({ f, titulo, cuerpo });
  const color = f.rollo ? '#000' : colorSeguro(empresa.colorMarca, '#166534');
  /* El nombre GRANDE es el de fantasía, que es con el que el cliente conoce al
   * negocio. La razón social va abajo, en la línea de datos, y SOLO si es otra:
   * repetirla cuando coinciden es ruido en un rollo de 58 mm. En la factura la
   * razón social además figura como "Emisor", que es donde la exige la RG 1415;
   * acá está para que el papel diga quién cobra aunque no sea fiscal. */
  const razon = String(empresa.razonSocial || '').trim();
  /* `direccionLocal`: la del LOCAL que emite (ticket y factura). El membrete no
   * puede decir otro domicilio que el impreso como del emisor (2/10/2026: la
   * factura de Fontana decía Sarmiento 1314 arriba y Pringles 808 abajo). */
  const datos = [
    razon && razon !== String(empresa.nombre || '').trim() && esc(razon),
    empresa.cuit && `CUIT ${esc(empresa.cuit)}`,
    esc(direccionLocal || empresa.direccion),
    esc(empresa.telefono),
  ].filter(Boolean).join(' · ');
  // Una sola vez: la vista previa de Sistema rearma el documento en CADA tecla,
  // y el logo son ~533 KB de base64 — validarlo dos veces era regex y copia por
  // duplicado en cada pulsación.
  const src = logoSeguro(empresa.logo);
  const logo = src ? `<img class="logo" src="${src}" alt="" />` : '';
  /*
   * EL ROLLO CON SU LOGO EN BLANCO Y NEGRO (18/11/2026, pedido del dueño: «como
   * lo tengo en Coffit»). El logo ocupa el ancho y ya dice el nombre; abajo, la
   * casa central y, si el papel es de otro local, su dirección (la del emisor).
   */
  const srcTicket = f.rollo ? logoSeguro(empresa.logoTicket) : null;
  const casaCentral = comoNombre(empresa.direccion);
  const local = comoNombre(direccionLocal);
  const encabezado = srcTicket
    ? `<div class="emp empTicket"><img class="logoTicket" src="${srcTicket}" alt="" />`
      + `<div class="empDatos">${casaCentral ? `${esc(casaCentral)} - Casa central` : ''}`
      + `${local && local.toLowerCase() !== casaCentral.toLowerCase() ? `<br />Sucursal: ${esc(local)}` : ''}</div></div>`
    : `<div class="emp">${logo}<div><div class="empNombre">${esc(empresa.nombre || '')}</div>${datos ? `<div class="empDatos">${datos}</div>` : ''}</div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8" />`
    + `<meta http-equiv="Content-Security-Policy" content="${CSP_IMPRESION}" />`
    + `<title>${esc(titulo)}</title><style>
    @page { size: ${f.page}; margin: ${f.margen}; }
    * { box-sizing: border-box; }
    /*
     * POR QUE EL ROLLO VA EN NEGRITA Y EN NEGRO PURO.
     *
     * Una impresora termica no tiene tinta: quema puntos en un papel sensible.
     * Un gris no sale gris — sale con MENOS puntos quemados, o sea mas claro y
     * mas debil, y encima se desvanece con el calor y el roce (el ticket que se
     * guarda en el bolsillo o en la caja termina ilegible). El peso normal
     * (400) deja letras de un punto de ancho: la primera que se borra.
     *
     * Con font-weight 700 cada trazo son dos puntos, que es exactamente lo
     * que hacen los sistemas de punto de venta que imprimen "fuerte". Courier
     * New es monoespaciada y su variante negrita tiene el MISMO ancho de
     * avance, asi que las columnas del ticket no se corren ni un milimetro.
     *
     * La regla print-color-adjust evita que el navegador aclare los tonos
     * al mandar a imprimir.
     */
    body { font: ${f.font}/1.45 ${f.rollo ? "'Courier New', monospace" : 'system-ui, sans-serif'}; margin: 0; color: ${f.rollo ? '#000' : '#111'}; ${f.rollo ? 'font-weight: 700; -webkit-print-color-adjust: exact; print-color-adjust: exact;' : ''} }
    .emp { display: flex; align-items: center; gap: ${f.rollo ? '6px' : '14px'}; border-bottom: 2px solid ${color}; padding-bottom: ${f.rollo ? '4px' : '10px'}; margin-bottom: ${f.rollo ? '6px' : '14px'}; ${f.rollo ? 'flex-direction: column; text-align: center;' : ''} }
    .logo { max-height: ${f.rollo ? '34px' : '58px'}; max-width: ${f.rollo ? '46mm' : '70mm'}; ${f.rollo ? 'filter: grayscale(1);' : ''} }
    /* Blanco y negro puro, a lo ancho del papel y sin suavizar: la térmica quema puntos, no grises. */
    .logoTicket { width: 100%; max-width: 64mm; image-rendering: pixelated; }
    .empTicket { gap: 4px; }
    .empNombre { font-size: ${f.rollo ? '13px' : '19px'}; font-weight: 800; color: ${color}; }
    .empDatos { font-size: ${f.chica}; color: ${f.rollo ? '#000' : '#555'}; }
    h1 { font-size: ${f.rollo ? '12px' : '17px'}; margin: 0; color: ${color}; }
    .sub { color: ${f.rollo ? '#000' : '#555'}; margin: 2px 0 ${f.rollo ? '6px' : '12px'}; font-size: ${f.chica}; }
    table { width: 100%; border-collapse: collapse; font-size: ${f.rollo ? f.chica : f.font}; margin-top: 6px; }
    th, td { text-align: left; vertical-align: top; padding: ${f.rollo ? '2px 3px' : '7px 8px'}; ${f.rollo ? 'border-bottom: 1px dashed #000;' : 'border: 1px solid #999;'} }
    th { ${f.rollo ? '' : 'background: #eee;'} white-space: nowrap; ${f.rollo ? 'border-bottom: 2px solid #000; font-weight: 800;' : ''} }
    .n { text-align: right; white-space: nowrap; }
    .chica { white-space: nowrap; width: 1%; }
    .prep { width: 88px; }
    .obs { width: 34%; }
    .c { text-align: center; width: 32px; font-size: 16px; }
    .tot { margin-top: ${f.rollo ? '6px' : '12px'}; text-align: right; font-size: ${f.rollo ? '12px' : '15px'}; ${f.rollo ? 'font-weight: 800;' : ''} }
    .nota { margin-top: ${f.rollo ? '8px' : '14px'}; color: ${f.rollo ? '#000' : '#555'}; font-size: ${f.chica}; ${esTicket ? 'text-align: center;' : ''} }
    .fiscal { margin-top: 6px; text-align: center; font-size: ${f.chica}; color: ${f.rollo ? '#000' : '#555'}; letter-spacing: 0.06em; }
    /* El renglon "3 x $9.834,00" del ticket: en una HOJA el gris lo separa del
       nombre del producto y se lee igual; en TERMICA el gris es letra a medio
       quemar — justo el dato que el cliente vuelve a mirar para chequear el
       precio unitario. En rollo va negro y con el mismo peso que el resto. */
    .det { color: ${f.rollo ? '#000' : '#555'}; ${f.rollo ? 'font-weight: 700;' : ''} }

    /* ---- Comprobante fiscal (RG 1415 y RG 4892) ---- */
    /* El recuadro de la letra: es lo primero que se mira para saber qué
       comprobante es, así que va grande y centrado. */
    .letraBox {
      border: 2px solid #000; text-align: center; margin: ${f.rollo ? '4px auto 6px' : '0 auto 12px'};
      width: ${f.rollo ? '18mm' : '24mm'}; padding: ${f.rollo ? '1px 0' : '3px 0'};
    }
    .letraBox .letra { font-size: ${f.rollo ? '20px' : '30px'}; font-weight: 800; line-height: 1; }
    .letraBox .cod { font-size: ${f.chica}; }
    .fiscalDatos { font-size: ${f.chica}; ${f.rollo ? '' : 'display: flex; gap: 18px;'} }
    .fiscalDatos > div { flex: 1; }
    .fiscalDatos strong { display: inline-block; min-width: ${f.rollo ? '0' : '78px'}; }
    .cajaCae {
      margin-top: ${f.rollo ? '8px' : '14px'}; border-top: 1px solid #000; padding-top: 6px;
      ${f.rollo ? 'text-align: center;' : 'display: flex; align-items: center; gap: 14px;'}
    }
    /* EL QR TIENE QUE PODER LEERSE CON UN CELULAR (2/10/2026: la primera
       factura de Fontana no escaneaba). La URL de ARCA da un QR de 69×69
       módulos: a 26 mm cada uno medía 3 puntos de la térmica (203 dpi) y el
       calor los empastaba. A 42 mm son ~4,4 puntos por módulo. En el rollo va
       CENTRADO y solo en su renglón —antes quedaba pegado al borde izquierdo—,
       con margen blanco alrededor, que el lector necesita para encontrarlo. */
    .cajaCae .qr {
      width: ${f.rollo ? '42mm' : '34mm'}; height: ${f.rollo ? '42mm' : '34mm'}; flex: 0 0 auto;
      ${f.rollo ? 'margin: 2mm auto 3mm;' : ''}
    }
    .cajaCae .qr svg { width: 100%; height: 100%; display: block; shape-rendering: crispEdges; }
    /* ---- Cierre de caja (el papel de la rendicion) ---- */
    /*
     * EL ANCHO MANDA. Un rollo de 80 mm son ~48 caracteres: una tabla de cuatro
     * columnas con importes de seis cifras NO ENTRA, y lo que se desborda no
     * se ve chico — se CORTA. En la primera prueba se perdieron el esperado, el
     * contado y la diferencia, que es exactamente lo que se viene a leer.
     *
     * Por eso el documento se emite con las dos versiones y el papel elige:
     * la clase opAncha (el desglose ventas/cobranzas y la fecha larga) solo
     * sale en hoja; soloRollo (la hora sola, el desglose en una linea chica)
     * solo en el rollo. Mismo dato, dos anchos.
     */
    ${f.rollo ? '.opAncha { display: none; }' : '.soloRollo { display: none; }'}
    /* Cada bloque arranca con su titulo: en un rollo largo, sin estos cortes
       las tablas se leen como una sola lista y no se sabe que se esta mirando. */
    .secArqueo {
      margin: ${f.rollo ? '9px 0 2px' : '16px 0 4px'}; font-weight: 800;
      text-transform: uppercase; letter-spacing: 0.04em;
      font-size: ${f.chica}; border-bottom: 1px solid ${f.rollo ? '#000' : '#999'};
      padding-bottom: 2px;
    }
    /*
     * EL REPARTO DE COLUMNAS, FIJO. Sin esto la tabla se agranda hasta donde
     * pida su celda mas larga -un motivo como "Pago a proveedor Bavosi (remito
     * 4471)"- y como el body no tiene tope, arrastra la columna de importes
     * fuera del papel. En pantalla se ve raro; en el rollo directamente NO SALE
     * IMPRESA, y lo primero que se pierde son el esperado y la diferencia.
     *
     * Con table-layout fixed la tabla no puede pasarse del ancho, y los
     * textos largos hacen lo que corresponde: cortarse en varias lineas. Va
     * acotado a este documento para no tocar el reparto de los otros.
     */
    .arqueo table { table-layout: fixed; width: 100%; }
    .arqueo th, .arqueo td { overflow-wrap: anywhere; }
    /* El importe nunca se parte: es el dato que se lee. */
    .arqueo .n { white-space: nowrap; width: ${f.rollo ? '40%' : '20%'}; }
    /* La hora tampoco, y ocupa lo justo. */
    .arqueo .chica { white-space: nowrap; width: ${f.rollo ? '20%' : '14%'}; }
    /* El desglose de un medio (ventas + cobranzas) cuando no entra en columnas. */
    .subLinea { font-size: ${f.chica}; ${f.rollo ? '' : 'color: #555;'} }
    /* Los renglones que se firman: esperado, contado y la diferencia. Van mas
       grandes que el resto porque son los tres numeros que se discuten. */
    tr.fuerte td {
      font-weight: 800; font-size: ${f.rollo ? '12px' : '15px'};
      border-top: 1px solid ${f.rollo ? '#000' : '#999'};
    }
    /* La diferencia es EL numero del papel: doble linea arriba y abajo. */
    tr.remarcada td {
      font-weight: 800; font-size: ${f.rollo ? '13px' : '17px'};
      border-top: 3px double #000; border-bottom: 3px double #000;
    }
    /* Espacio real para firmar: si el renglon es fino, se firma encima del texto. */
    .firmasArqueo {
      margin-top: ${f.rollo ? '16px' : '26px'}; display: flex; gap: ${f.rollo ? '8px' : '24px'};
      font-size: ${f.chica};
    }
    .firmasArqueo > div {
      flex: 1; border-top: 1px solid ${f.rollo ? '#000' : '#666'};
      padding-top: 3px; text-align: center;
    }
    .caeNro { font-family: 'Courier New', monospace; font-size: ${f.rollo ? '12px' : '15px'}; font-weight: 700; letter-spacing: 0.04em; }
  </style></head><body>
    ${encabezado}
    ${cuerpo}
    ${pie ? `<div class="nota">${esc(pie)}</div>` : ''}
  </body></html>`;
}

/**
 * La hoja de etiquetas: N bloques `.et`, uno por etiqueta, cada uno del tamaño
 * exacto del adhesivo.
 *
 * El salto va con `break-before` en la etiqueta SIGUIENTE y no con
 * `break-after` en cada una: con `break-after` la última deja una página vacía
 * detrás y en un rollo eso es un adhesivo desperdiciado por cada impresión.
 */
function htmlEtiquetas({ f, titulo, cuerpo }) {
  return `<!doctype html><html><head><meta charset="utf-8" />`
    + `<meta http-equiv="Content-Security-Policy" content="${CSP_IMPRESION}" />`
    + `<title>${esc(titulo)}</title><style>
    @page { size: ${f.page}; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font: ${f.font}/1.15 system-ui, sans-serif; color: #000; }
    .et {
      width: ${f.anchoMm}mm; height: ${f.altoMm}mm; padding: ${f.margen};
      display: flex; flex-direction: column; justify-content: space-between;
      overflow: hidden; text-align: center;
    }
    .et + .et { break-before: page; page-break-before: always; }
    /* Dos líneas para el nombre, y si no entra se corta CON puntos suspensivos:
       un nombre cortado en seco parece el nombre completo del producto. */
    .nom {
      font-weight: 800; font-size: 1.15em; line-height: 1.05;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }
    .fila { display: flex; align-items: baseline; justify-content: space-between; gap: 1mm; }
    .peso { font-weight: 700; }
    .precio { font-weight: 800; font-size: 1.35em; white-space: nowrap; }
    .bc { height: ${f.bcMm}mm; }
    .cod { font-family: 'Courier New', monospace; font-size: ${f.chica}; letter-spacing: 0.08em; }
    .sincod { font-size: ${f.chica}; color: #444; padding: 1mm 0; }
    .vto { font-size: ${f.chica}; font-weight: 700; }

    /* CARTEL DE GÓNDOLA — copia el que se venía haciendo a mano en
       ZebraDesigner, porque ese ya está probado en el pasillo: identidad arriba
       dentro de un recuadro, precios abajo alineados a la izquierda.
       TODO EN MAYÚSCULAS por CSS: así se escribe normal en la pantalla y sale
       en caja alta sin que nadie tenga que acordarse.

       LOS TAMAÑOS VAN EN MILÍMETROS, PROPORCIONALES A LA ETIQUETA — no en el
       font base del formato, que es para etiquetas de texto chico. La primera
       impresión real salió con el recuadro enano flotando en el medio por eso:
       10px son 10px, mida lo que mida el adhesivo. Con la base atada al alto
       físico, la marca ocupa ~un quinto del cartel en cualquier rollo — la
       proporción del diseño de referencia. Los em que el cuerpo pone inline
       (el achique por largo de texto) multiplican sobre estas bases. */
    .cartel { justify-content: space-between; text-transform: uppercase; padding: ${Math.max(1, (f.altoMm || 30) * 0.035).toFixed(1)}mm; }
    /* EL RECUADRO. No es adorno: separa "qué producto es" de "cuánto sale", y
       es lo que hace que de lejos se lea primero la marca. A TODO EL ANCHO,
       como el de la plantilla vieja. */
    .cartel .caja {
      border: ${Math.max(0.5, (f.altoMm || 30) * 0.022).toFixed(2)}mm solid #000; border-radius: 0.5mm;
      padding: 0.6mm 1mm; text-align: center; overflow: hidden;
      font-size: ${((f.altoMm || 30) * 0.085).toFixed(2)}mm;
    }
    /* La marca manda: es lo que se busca desde el pasillo. */
    .cartel .marca { font-weight: 900; line-height: 1.02; letter-spacing: 0.04em; white-space: nowrap; }
    /* El nombre, condensado y en UN renglón: se achica solo según el largo
       (ver emParaEntrar, más arriba) en vez de cortarse con puntos suspensivos.
       Ojo con los acentos graves acá adentro: esto vive en un template literal
       y un par de ellos corta el string en dos. */
    .cartel .nomGrande {
      font-weight: 800; line-height: 1.05; white-space: nowrap;
      font-stretch: condensed; transform: scaleX(0.92); transform-origin: center;
    }
    .cartel .precios { display: flex; flex-direction: column; gap: 0.4mm; font-size: ${((f.altoMm || 30) * 0.1).toFixed(2)}mm; }
    /* A la IZQUIERDA y con el rótulo adelante, como el cartel de papel: el ojo
       baja por la columna de precios sin tener que cruzar el cartel. */
    .cartel .fila { justify-content: flex-start; align-items: baseline; gap: 1.5mm; }
    .cartel .rot { font-weight: 800; font-size: 1em; letter-spacing: 0.02em; }
    .cartel .precio { font-weight: 900; font-size: 1.2em; }
    /* PLANTILLA PROPIA (25/8): la etiqueta diseñada a mano en el editor (el
       cartel de gondola Y la del fraccionado). Cada elemento va ABSOLUTO en
       los milimetros que el dueno le dio arrastrandolo: la pantalla del
       disenador y el papel comparten estos mismos numeros. */
    .et.abs { position: relative; padding: 0; display: block; }
    .et.abs .el { position: absolute; margin: 0; line-height: 1; }
  </style></head><body>${cuerpo}</body></html>`;
}

/** Tope de una tanda: un error de tipeo no puede vaciar el rollo entero. */
export const MAX_ETIQUETAS = 500;

/**
 * ETIQUETAS de un fraccionado, `cantidad` veces.
 *
 * Es la MISMA función que alimenta la vista previa y la impresora: una etiqueta
 * que se ve distinta de la que sale del rollo es peor que no tener vista previa.
 * Recibe todo ya formateado (precio con separadores, fecha DD/MM/AAAA): acá no
 * se decide ni precio ni redondeo, eso es del catálogo.
 */
export function cuerpoEtiquetas({ nombre, peso, precio, codigo, vencimiento, cantidad = 1, plantilla = null }) {
  const svg = barcodeSvg(codigo, { alto: 30 });
  const n = Math.min(MAX_ETIQUETAS, Math.max(1, Math.round(Number(cantidad) || 1)));

  /* CON PLANTILLA (25/8): cada elemento en los milímetros del diseñador de la
   * pestaña Etiquetas. Mismas reglas de contenido que siempre: dato vacío no
   * se imprime, y el SVG del código se estira al ancho/alto que se le dio
   * (preserveAspectRatio none, ojo con barras más finas de 0,25 mm). */
  if (plantilla && typeof plantilla === 'object') {
    const mm = (v) => `${Number(v) || 0}mm`;
    let abs = '';
    const nomEl = plantilla.nombre;
    if (nombre && nomEl) {
      const fs = tamanoTextoCartel(nombre, nomEl.size, nomEl.w, 0.5);
      abs += `<div class="el" style="left:${mm(nomEl.x)};top:${mm(nomEl.y)};width:${mm(nomEl.w)};`
        + `text-align:center;white-space:nowrap;overflow:hidden;font-weight:800;font-size:${fs}mm">${esc(nombre)}</div>`;
    }
    const linea = (val, e, extra) => (val && e
      ? `<div class="el" style="left:${mm(e.x)};top:${mm(e.y)};white-space:nowrap;font-size:${mm(e.size)};${extra}">${esc(val)}</div>`
      : '');
    abs += linea(peso, plantilla.peso, 'font-weight:700;');
    abs += linea(precio, plantilla.precio, 'font-weight:800;');
    const bc = plantilla.barras;
    if (svg && bc && bc.w > 0 && bc.h > 0) {
      abs += `<div class="el" style="left:${mm(bc.x)};top:${mm(bc.y)};width:${mm(bc.w)};height:${mm(bc.h)}">${svg}</div>`;
    }
    const codEl = plantilla.codigo;
    if (svg && codigo && codEl) {
      abs += `<div class="el" style="left:${mm(codEl.x)};top:${mm(codEl.y)};width:${mm(codEl.w)};`
        + `text-align:center;white-space:nowrap;overflow:hidden;font-family:'Courier New',monospace;`
        + `letter-spacing:0.08em;font-size:${mm(codEl.size)}">${esc(codigo)}</div>`;
    }
    abs += linea(vencimiento ? `Vto ${vencimiento}` : '', plantilla.vencimiento, 'font-weight:700;');
    return `<div class="et abs">${abs}</div>`.repeat(n);
  }

  const una = `<div class="et">`
    + `<div class="nom">${esc(nombre)}</div>`
    + `<div class="fila"><span class="peso">${esc(peso)}</span><span class="precio">${esc(precio)}</span></div>`
    + (svg
      ? `<div class="bc">${svg}</div><div class="cod">${esc(codigo)}</div>`
      : '<div class="sincod">sin código de barras</div>')
    + (vencimiento ? `<div class="vto">Vto ${esc(vencimiento)}</div>` : '')
    + '</div>';
  return una.repeat(n);
}

/**
 * CARTEL DE GÓNDOLA (0083) — el que lee el CLIENTE en el estante.
 *
 * Misma familia que la etiqueta del fraccionado y a propósito: es el mismo
 * rollo, la misma impresora y el mismo tamaño de siempre. Tres diferencias, y
 * las tres salen de para quién es:
 *
 *  · **El nombre va grande.** La etiqueta del paquete se lee en la mano; el
 *    cartel, a un metro. Es la diferencia que se pidió y la razón de que esto
 *    exista aparte.
 *  · **No lleva código de barras.** Nadie escanea un cartel: sirve para que el
 *    cliente vea el precio sin preguntarle al cajero.
 *  · **Hasta dos precios.** Algunos productos tienen mayorista y minorista;
 *    otros solo minorista. La segunda línea aparece si hay dato y no si no —
 *    no hay que configurar nada por producto.
 *
 * TODA LÍNEA VACÍA DESAPARECE, y eso no es cosmético: es lo que permite el
 * cartel de la marca sola para toda una góndola. Sin eso quedaría un hueco
 * donde debería ir el nombre y el cartel saldría torcido.
 *
 * Los precios llegan YA FORMATEADOS y con IVA. Acá no se decide ni precio ni
 * redondeo: eso es del catálogo, el mismo que cobra la caja.
 */
/**
 * CUÁNTO ACHICAR EL TEXTO PARA QUE ENTRE EN UN RENGLÓN.
 *
 * El cartel de papel que se venía haciendo a mano tiene la marca y el nombre
 * **cada uno en una sola línea, ocupando todo el ancho**: es lo que lo hace
 * legible de lejos. Para imitarlo hay que achicar la letra según el largo del
 * texto — no hay CSS que lo haga solo, y `-webkit-line-clamp` cortaba con "…",
 * que en un cartel es peor que una letra más chica.
 *
 * Se calcula por CANTIDAD DE CARACTERES y no midiendo: la medición necesita el
 * documento ya renderizado, y esto arma HTML para mandar a la impresora. La
 * cuenta es aproximada a propósito y se queda corta antes que pasarse — con la
 * fuente condensada entran cómodos los caracteres del tope.
 */
const emParaEntrar = (txt, maxEm, caracteresAlTope) => {
  const n = String(txt ?? '').length;
  if (!n) return maxEm;
  const em = maxEm * (caracteresAlTope / n);
  return Math.round(Math.min(maxEm, Math.max(maxEm * 0.32, em)) * 100) / 100;
};
/**
 * PLANTILLA DEL CARTEL (25/8) — el diseño que el dueño arma arrastrando.
 * ----------------------------------------------------------------------
 * Los ajustes proporcionales de arriba nunca terminaban de calzar con la
 * plantilla física del rollo, así que el diseño dejó de adivinarse: hay un
 * editor (Ventas › Carteles › Diseñar) con el recuadro en las medidas exactas
 * del formato, y cada elemento guarda su posición EN MILÍMETROS. La impresión
 * usa esos mismos milímetros — lo que se acomoda en pantalla es lo que sale.
 *
 * La plantilla vive en la config de impresión (clave plantillaCartel, un JSON
 * por formato) y es POR FORMATO: mover los elementos del 64×32 no toca el
 * diseño de un rollo más grande. Sin plantilla guardada rige el diseño
 * estándar proporcional de siempre.
 */
export function plantillaCartelPorDefecto(formato) {
  const f = FORMATOS[formato] || FORMATOS.etiqueta64x32;
  const ancho = f.anchoMm; const alto = f.altoMm;
  const p = Math.max(1, alto * 0.035);
  const rr = (n) => Math.round(n * 100) / 100;
  const hCaja = alto * 0.44;
  /* Los precios se REPARTEN en lo que queda debajo del recuadro, con el mismo
   * aire arriba, entre líneas y abajo — pegados al recuadro dejaban un hueco
   * muerto al pie y el cartel se veía amontonado (el dueño, 25/8). */
  const sPrecio = alto * 0.1;
  const lineaPrecio = sPrecio * 1.45; // el número va 1.2em sobre el rótulo
  const finCaja = p + hCaja;
  const aire = Math.max(1, (alto - finCaja - p - 2 * lineaPrecio) / 3);
  return {
    recuadro: { x: rr(p), y: rr(p), w: rr(ancho - 2 * p), h: rr(hCaja), grosor: rr(Math.max(0.5, alto * 0.022)) },
    marca: { x: rr(p + 1), y: rr(p + 1.2), w: rr(ancho - 2 * p - 2), size: rr(alto * 0.19) },
    nombre: { x: rr(p + 1), y: rr(p + 2.2 + alto * 0.19), w: rr(ancho - 2 * p - 2), size: rr(alto * 0.105) },
    minorista: { x: rr(p + 0.5), y: rr(finCaja + aire), size: rr(sPrecio) },
    mayorista: { x: rr(p + 0.5), y: rr(finCaja + aire + lineaPrecio + aire), size: rr(sPrecio) },
  };
}

/**
 * LA ETIQUETA DEL FRACCIONADO también se diseña arrastrando (25/8, "hacelo
 * igual"): mismos milímetros, misma clave de config (plantillaFraccionado) y
 * mismo contrato — sin plantilla guardada rige el diseño flexible de siempre.
 * Sus elementos: nombre, peso, precio, código de barras (con su alto y ancho),
 * el número del código y el vencimiento.
 */
export function plantillaFraccionadoPorDefecto(formato) {
  const f = FORMATOS[formato] || FORMATOS.etiqueta50x30;
  const ancho = f.anchoMm; const alto = f.altoMm;
  const m = parseFloat(f.margen) || 1.5;
  const rr = (n) => Math.round(n * 100) / 100;
  const yBarras = alto * 0.4;
  return {
    nombre: { x: rr(m), y: rr(m), w: rr(ancho - 2 * m), size: rr(alto * 0.12) },
    peso: { x: rr(m), y: rr(m + alto * 0.17), size: rr(alto * 0.1) },
    precio: { x: rr(ancho * 0.55), y: rr(m + alto * 0.16), size: rr(alto * 0.13) },
    barras: { x: rr(m + 2), y: rr(yBarras), w: rr(ancho - 2 * m - 4), h: rr(f.bcMm || alto * 0.27) },
    codigo: { x: rr(m), y: rr(yBarras + (f.bcMm || alto * 0.27) + 0.8), w: rr(ancho - 2 * m), size: rr(alto * 0.08) },
    vencimiento: { x: rr(m), y: rr(alto - m - alto * 0.09), size: rr(alto * 0.08) },
  };
}

/** La plantilla guardada para un formato, o null si no hay (JSON en la config). */
function plantillaGuardada(impresion, clave, formato) {
  try {
    const todas = JSON.parse(impresion?.[clave] || '');
    const t = todas && typeof todas === 'object' ? todas[formato] : null;
    return t && typeof t === 'object' ? t : null;
  } catch { return null; }
}
export function plantillaCartelGuardada(impresion, formato) {
  return plantillaGuardada(impresion, 'plantillaCartel', formato);
}
export function plantillaFraccionadoGuardada(impresion, formato) {
  return plantillaGuardada(impresion, 'plantillaFraccionado', formato);
}

/**
 * Tamaño de letra (mm) para que un texto entre en un ancho dado (mm). Misma
 * filosofía que emParaEntrar pero en milímetros absolutos: el factor es el
 * ancho estimado de un carácter en proporción al tamaño de letra. Se queda
 * corto antes que pasarse — el recorte no se ve hasta que salieron cincuenta.
 */
export function tamanoTextoCartel(txt, sizeMm, anchoMm, factor) {
  const n = String(txt ?? '').length;
  const size = Number(sizeMm) || 3;
  if (!n || !(anchoMm > 0)) return size;
  const cabe = anchoMm / (n * factor);
  return Math.round(Math.min(size, Math.max(size * 0.32, cabe)) * 100) / 100;
}

/** La MARCA es lo más grande del cartel: es lo que se ve desde el pasillo. */
const emMarca = (t) => emParaEntrar(t, 2.6, 7);
/**
 * El nombre, abajo y condensado, ocupando el ancho del recuadro.
 *
 * El tope de caracteres es CONSERVADOR a propósito (se probó en 26 y "ACEITE
 * OLIVA INTENSO 500 ML" perdía la L final): entre una letra un punto más chica
 * y un cartel con el nombre cortado, gana la letra chica. El recorte no se ve
 * en la pantalla del diseñador, se ve cuando ya salieron cincuenta del rollo.
 */
const emNombre = (t) => emParaEntrar(t, 1.5, 20);

export function cuerpoCartelGondola({
  marca, nombre, precio, precioMayorista, etiquetaPrecio = 'Minorista',
  etiquetaPrecioMayorista = 'Mayorista', cantidad = 1, plantilla = null,
}) {
  const n = Math.min(MAX_ETIQUETAS, Math.max(1, Math.round(Number(cantidad) || 1)));

  /* CON PLANTILLA: cada elemento en los milímetros que le dio el dueño en el
   * editor. Las reglas de contenido no cambian: línea vacía no se imprime, y
   * mayorista solo si el producto tiene ese precio. */
  if (plantilla && typeof plantilla === 'object') {
    const mm = (v) => `${Number(v) || 0}mm`;
    let abs = '';
    const rq = plantilla.recuadro;
    if (rq && rq.w > 0 && rq.h > 0) {
      abs += `<div class="el" style="left:${mm(rq.x)};top:${mm(rq.y)};width:${mm(rq.w)};height:${mm(rq.h)};`
        + `border:${mm(Math.max(0.2, Number(rq.grosor) || 0.5))} solid #000;border-radius:0.5mm"></div>`;
    }
    const texto = (val, e, extra, factor) => {
      if (!val || !e) return '';
      const fs = tamanoTextoCartel(val, e.size, e.w, factor);
      return `<div class="el" style="left:${mm(e.x)};top:${mm(e.y)};width:${mm(e.w)};`
        + `text-align:center;white-space:nowrap;overflow:hidden;font-size:${fs}mm;${extra}">${esc(val)}</div>`;
    };
    abs += texto(marca, plantilla.marca, 'font-weight:900;letter-spacing:0.04em;', 0.68);
    abs += texto(nombre, plantilla.nombre, 'font-weight:800;font-stretch:condensed;transform:scaleX(0.92);transform-origin:center;', 0.55);
    const linea = (rot, val, e) => (val && e
      ? `<div class="el" style="left:${mm(e.x)};top:${mm(e.y)};white-space:nowrap;font-size:${mm(e.size)}">`
        + `<span class="rot" style="margin-right:1.5mm">${esc(rot)}:</span><span class="precio">${esc(val)}</span></div>`
      : '');
    abs += linea(etiquetaPrecio, precio, plantilla.minorista);
    abs += linea(etiquetaPrecioMayorista, precioMayorista, plantilla.mayorista);
    return `<div class="et cartel abs">${abs}</div>`.repeat(n);
  }

  const caja = (marca || nombre)
    ? `<div class="caja">${
      marca ? `<div class="marca" style="font-size:${emMarca(marca)}em">${esc(marca)}</div>` : ''}${
      nombre ? `<div class="nomGrande" style="font-size:${emNombre(nombre)}em">${esc(nombre)}</div>` : ''}</div>`
    : '';
  const fila = (rot, val) => (val
    ? `<div class="fila"><span class="rot">${esc(rot)}:</span><span class="precio">${esc(val)}</span></div>`
    : '');
  const una = `<div class="et cartel">${caja}<div class="precios">${
    fila(etiquetaPrecio, precio)}${fila(etiquetaPrecioMayorista, precioMayorista)}</div></div>`;
  return una.repeat(n);
}

/*
 * CUÁNTAS HOJAS OCUPA LA PLANILLA (12/10/2026, pedido del dueño: que no se
 * imprima una hoja entera por un renglón). Es la geometría de la hoja A4 de
 * abajo, en píxeles, comprobada imprimiendo a PDF con Chrome:
 *  · un renglón mide 7 + 7 de relleno + 1 de borde, más lo más alto entre la
 *    casilla ✓ (16 px × 1,45) y las líneas de texto (13 px × 1,45 cada una);
 *  · el texto se parte por palabras en sus columnas: Producto ≈ 294 px y
 *    Marca ≈ 87 px de ancho útil (con la columna N°, 12/10/2026);
 *  · entra ≈ 983 px de renglones por hoja (25 de una línea), y en la primera,
 *    con el encabezado, ≈ 770 (20 de una línea).
 * Es una estimación: el que corta de verdad es el navegador.
 */
const PLANILLA = {
  primera: 770, siguientes: 983, linea: 13 * 1.45, minimo: 16 * 1.45, extra: 15,
  anchoProducto: 0.45 * 688 - 16, anchoMarca: 0.15 * 688 - 16,
};
const ALTO_SIMPLE = PLANILLA.minimo + PLANILLA.extra;

/**
 * EL CARTEL DE LA PROMO POR CANTIDAD (14/12/2026, pedido del dueño): una hoja
 * para la góndola con lo que se lee de lejos —«Llevando 3 o más», que se pueden
 * combinar— y el precio de cada producto con el de antes tachado. `productos`:
 * `[{ nombre, normal, promo }]` con los precios ya formateados.
 */
export function cuerpoCartelPromo({ lleva, productos, condiciones = [] }) {
  const varios = productos.length > 1;
  const filas = productos.map((p) => `<tr>
      <td style="font-size:20px;font-weight:700;padding:8px 6px">${esc(p.nombre)}</td>
      <td style="text-align:right;white-space:nowrap;padding:8px 6px">
        <span style="text-decoration:line-through;color:#777;font-size:16px;margin-right:10px">${esc(p.normal)}</span>
        <span style="font-size:30px;font-weight:900">${esc(p.promo)}</span><span style="font-size:15px"> c/u</span>
      </td></tr>`).join('');
  return `<div style="text-align:center;margin:10px 0 18px">
      <div style="font-size:54px;font-weight:900;line-height:1.05;letter-spacing:-0.01em">LLEVANDO ${esc(lleva)} O MÁS</div>
      ${varios ? '<div style="font-size:22px;font-weight:700;margin-top:6px">¡Podés combinar sabores!</div>' : ''}
    </div>
    <table style="width:100%;border-collapse:collapse;border-top:2px solid #000;border-bottom:2px solid #000">${filas}</table>
    ${condiciones.length ? `<div style="margin-top:14px;font-size:16px;text-align:center">${condiciones.map(esc).join(' · ')}</div>` : ''}`;
}

/** Mide con la letra de la hoja (canvas del navegador); sin navegador, por letras. */
export function medidorPlanilla() {
  const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!ctx) return (texto, negrita) => String(texto).length * (negrita ? 7 : 6.4);
  return (texto, negrita) => { ctx.font = `${negrita ? 700 : 400} 13px system-ui, sans-serif`; return ctx.measureText(String(texto)).width; };
}

/** Cuántas líneas ocupa un texto partido por palabras en ese ancho. */
function lineasEn(trozos, ancho, medir) {
  let lineas = 1; let usado = 0;
  for (const { texto, negrita } of trozos) {
    for (const palabra of String(texto).split(/\s+/).filter(Boolean)) {
      const w = medir(palabra, negrita);
      const conEspacio = usado ? usado + medir(' ', negrita) + w : w;
      if (usado && conEspacio > ancho) { lineas += 1; usado = w; } else usado = conEspacio;
    }
  }
  return lineas;
}

/** El alto de un renglón de la planilla, en píxeles. */
export function altoRenglonPlanilla(f, medir = medidorPlanilla()) {
  const producto = [{ texto: f.nombre || '' }];
  if (f.presLabel) producto.push({ texto: `· ${f.presLabel}`, negrita: true });
  if (f.recontar) producto.push({ texto: '⟳ RECONTAR', negrita: true });
  if (f.apartados > 1e-9) producto.push({ texto: `⚠ ${f.apartados} apartado(s): NO contar`, negrita: true });
  const lineas = Math.max(
    lineasEn(producto, PLANILLA.anchoProducto, medir),
    lineasEn([{ texto: String(f.marca || '').trim() || '—' }], PLANILLA.anchoMarca, medir),
  );
  return Math.max(PLANILLA.minimo, lineas * PLANILLA.linea) + PLANILLA.extra;
}

/**
 * Las hojas que ocupan esos renglones (altos en píxeles, en el orden en que se
 * imprimen): un renglón no se parte; si no entra, pasa entero a la siguiente.
 * Devuelve cuántas hojas, cuántos renglones van en cada una y cuántos renglones
 * de una línea le entran todavía a la última.
 */
export function hojasPlanilla(altos = []) {
  if (!altos.length) return { hojas: 0, porHoja: [], libres: 0 };
  const porHoja = [0]; let capacidad = PLANILLA.primera; let usado = 0;
  for (const a of altos) {
    if (usado + a > capacidad + 1e-6) { porHoja.push(0); capacidad = PLANILLA.siguientes; usado = 0; }
    usado += a; porHoja[porHoja.length - 1] += 1;
  }
  return { hojas: porHoja.length, porHoja, libres: Math.max(0, Math.floor((capacidad - usado) / ALTO_SIMPLE + 1e-6)) };
}

/**
 * EL ORDEN DE LA PLANILLA, compartido con la pantalla de conteo (12/10/2026):
 * marca → producto → tamaño, lo sin marca al final. Así el que pasa los números
 * del papel al sistema los encuentra en el mismo orden. Cada fila trae `marca`.
 */
export function compararFilasPorMarca(a, b) {
  const ma = String(a.marca || '').trim();
  const mb = String(b.marca || '').trim();
  return (!ma - !mb)
    || ma.localeCompare(mb, 'es', { sensitivity: 'base' })
    || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es', { sensitivity: 'base' })
    || String(a.presLabel || '').localeCompare(String(b.presLabel || ''), 'es', { numeric: true });
}

/**
 * PLANILLA DEL CONTROL DE STOCK — la hoja que se lleva a la góndola.
 *
 * Es la MISMA función que alimenta la vista previa de Sistema y la impresora.
 *
 * Dos decisiones que no son cosméticas:
 *
 *  · **No lleva la cantidad del sistema. Nunca**, ni siquiera cuando el control
 *    no es ciego y la pantalla la muestra. El sentido de la hoja es escribir lo
 *    que hay en el estante; un número impreso al lado del casillero es el número
 *    que se termina copiando, y entonces el control no controla nada. La
 *    comparación la hace el sistema después, que para eso guarda el instante.
 *
 *  · **Ordenada por MARCA y con su columna** (12/10/2026, pedido del dueño):
 *    se cuenta góndola por góndola, y en la góndola los productos están por
 *    marca. Dentro de la marca, por nombre. Sin marca, al final.
 *
 *  · **Sin la columna «Apartados»** (12/10/2026, pedido del dueño): casi siempre
 *    iba vacía. Lo apartado para un envío sigue avisándose, pero solo en el
 *    renglón que lo tiene («⚠ N apartados: NO contar»): si el que cuenta los
 *    suma, la diferencia da un sobrante que no existe.
 *
 * `filas` = renglones del conteo tal como los devuelve la API, más el `codigo`
 * y la `marca` que resuelve la pantalla desde el catálogo.
 */
export function cuerpoPlanillaConteo({ titulo, alcance, sucursal, filas, impresa, hoja = '', responsable = '' }) {
  /* N° (12/10/2026, pedido del dueño): el número del renglón en el control,
   * el MISMO que muestra la pantalla de conteo al lado de cada producto. Así
   * se comprueba de un vistazo que el número del papel va al renglón correcto,
   * aunque la hoja sea solo de pendientes. Sin `n`, el orden de la hoja. */
  const rows = [...filas].sort(compararFilasPorMarca).map((f, i) => `
    <tr>
      <td class="n">${esc(f.n ?? i + 1)}</td>
      <td>${esc(String(f.marca || '').trim() || '—')}</td>
      <td>${esc(f.nombre)}${f.presLabel ? ` <strong>· ${esc(f.presLabel)}</strong>` : ''}${
        f.recontar ? ' <strong>⟳ RECONTAR</strong>' : ''}${
        f.apartados > 1e-9 ? ` <strong>⚠ ${esc(f.apartados)} apartado(s): NO contar</strong>` : ''}</td>
      <td class="prep"><span class="unidad">${esc(f.unidad || '')}</span></td>
      <td class="c">&#9744;</td>
      <td class="cod">${esc(f.codigo || '')}</td>
    </tr>`).join('');
  /* EN EL MARGEN DE ABAJO DE CADA HOJA (recuadros de @page: salen en todas sin
   * calcular nada). Los de arriba, vacíos, sacan el encabezado que agrega el
   * navegador (fecha y título): ocupando el margen, el navegador no pone el suyo.
   *  · al centro, grande y en negro: «HOJA 3 DE 5» (10/10/2026), para no mezclar
   *    ni perder hojas de una planilla larga;
   *  · a la izquierda, «SUBIDO POR:» con la raya para firmar (12/10/2026): quién
   *    pasó los números de esa hoja al sistema. Va en cada hoja porque se pueden
   *    cargar por separado.
   * (12/10/2026: «HOJA X DE Y» y el responsable arriba a la derecha se probaron
   * y se volvió atrás, a pedido del dueño.) */
  return `
    <style>
      @page {
        @top-left { content: ""; } @top-center { content: ""; } @top-right { content: ""; }
        @bottom-left {
          content: "SUBIDO POR: ____________________";
          font: 700 11pt system-ui, sans-serif; color: #000; vertical-align: middle;
        }
        @bottom-center {
          content: "HOJA " counter(page) " DE " counter(pages);
          background: #000; color: #fff; font: 800 15pt system-ui, sans-serif; letter-spacing: 0.06em;
          padding: 0 7mm; margin: 2.5mm 0;
          -webkit-print-color-adjust: exact; print-color-adjust: exact;
        }
        @bottom-right { content: ""; }
      }
      tr { break-inside: avoid; }
      /* CONTADO PEGADO AL PRODUCTO y filas cebradas (12/10/2026): el ojo va del
       * nombre al casillero sin cruzar la hoja ni saltar de renglón. Anchos
       * fijos para que el casillero quede siempre en el mismo lugar. */
      table.planilla { table-layout: fixed; }
      table.planilla tbody tr:nth-child(even) td {
        background: #ececec; -webkit-print-color-adjust: exact; print-color-adjust: exact;
      }
      table.planilla td.prep { border: 1.5px solid #000; background: #fff !important; position: relative; }
      table.planilla .unidad { position: absolute; right: 4px; bottom: 2px; font-size: 9pt; color: #777; }
      table.planilla .cod { font-size: 9pt; color: #555; white-space: nowrap; overflow: hidden; }
      table.planilla .n { padding-left: 1px; padding-right: 1px; text-align: center; font-weight: 700; font-size: 9pt; }
    </style>
    <h1>${esc(titulo)} — control de stock</h1>
    <div class="sub">${esc(alcance)} · ${esc(sucursal)} · ${filas.length} renglón(es)${
      hoja ? ` · ${esc(hoja)}` : ''} · impresa ${esc(impresa)}</div>
    <div class="sub">${responsable ? `Responsable: <strong>${esc(responsable)}</strong> &nbsp;&nbsp; ` : ''}<strong>Anotá lo que HAY en el estante.</strong>${
      filas.some((f) => f.apartados > 1e-9) ? ' Lo marcado <strong>⚠ apartado</strong> ya está separado para un envío: NO lo cuentes.' : ''}</div>
    <table class="planilla">
      <colgroup><col style="width:4%"><col style="width:15%"><col style="width:45%"><col style="width:15%"><col style="width:5%"><col style="width:16%"></colgroup>
      <thead><tr><th class="n">N°</th><th>Marca</th><th>Producto</th><th>Contado</th><th>&#10003;</th><th>Código</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
}

/* ==================================================================== *
 * LOS COMPROBANTES QUE SE REIMPRIMEN
 * ====================================================================
 * Cuatro documentos que hasta ahora no existían en papel: el remito de una
 * transferencia recibida, el vale de un movimiento de stock, la ficha de un
 * gasto y la orden de pago a un proveedor.
 *
 * TODOS SON REIMPRESIONES, y eso cambia una cosa: el papel tiene que decir
 * **cuándo se imprimió**, porque no sale en el momento del hecho. Un remito
 * sin fecha de impresión, encontrado dentro de tres meses, no se distingue de
 * uno emitido el día de la recepción — y si la transferencia cambió de estado
 * en el medio, el papel viejo miente. Por eso todos llevan el sello abajo.
 *
 * Ninguno inventa datos: se arman con lo que la pantalla ya tiene a la vista.
 * Un documento impreso que muestre algo que la pantalla no muestra es una
 * segunda fuente de verdad, y a la larga las dos divergen.
 */

/** El pie de toda reimpresión: quién la sacó y cuándo. */
function selloReimpresion(usuario, ahora) {
  return `<div class="fiscal">Reimpreso el ${esc(ahora)}${
    usuario ? ` por ${esc(usuario)}` : ''} · documento interno, sin valor fiscal</div>`;
}

/**
 * LA PLANILLA DEL QUE PREPARA (15/10/2026, pedido del dueño): la MISMA hoja
 * para el pedido entre sucursales (listas Enteros y Fraccionados) y para el
 * pedido de fraccionado de la Distribuidora. Producto · Paquete · Pedido · ✓ ·
 * Observación: se tilda lo hecho y se anota al lado lo que haya que aclarar.
 *
 * `filas`: [{ producto, nota?, paquete, pedido, detalle?, obs? }] en texto
 * (se escapa acá). `total`: el total de lo pedido para la última fila, o nada.
 */
export function cuerpoListaPreparacion({ titulo, sub, filas, total = null }) {
  const rows = filas.map((f) => `
    <tr>
      <td>${esc(f.producto)}${f.nota ? ` <em>(${esc(f.nota)})</em>` : ''}</td>
      <td class="chica">${esc(f.paquete)}</td>
      <td class="chica n">${esc(f.pedido)}${f.detalle ? `<div class="chica">${esc(f.detalle)}</div>` : ''}</td>
      <td class="c">&#9744;</td>
      <td class="obs">${esc(f.obs || '')}</td>
    </tr>`).join('');
  const pie = total == null ? '' : `
    <tr><td colspan="2"><strong>Total</strong></td><td class="chica n"><strong>${esc(total)}</strong></td><td colspan="2"></td></tr>`;
  return `
    <h1>${esc(titulo)}</h1>
    ${sub.map((x) => `<div class="sub">${esc(x)}</div>`).join('')}
    <table><thead><tr><th>Producto</th><th>Paquete</th><th>Pedido</th><th>&#10003;</th><th>Observación</th></tr></thead>
    <tbody>${rows}${pie}</tbody></table>`;
}

/**
 * REMITO DE UNA TRANSFERENCIA.
 *
 * Las tres cantidades van juntas —pedido, enviado, recibido— y no es
 * redundancia: la diferencia entre ellas ES el documento. Pedido contra
 * enviado dice qué no había en el depósito; enviado contra recibido, qué se
 * perdió en el camino. Con una sola columna no se puede reclamar nada.
 */
export function cuerpoRemitoTransferencia({
  transferencia: t, origen, destino, filas, hist, monto, moneda, ahora, usuario,
}) {
  const rows = filas.map((f) => {
    const falto = f.recibido != null && f.enviado != null && f.recibido < f.enviado - 1e-9;
    return `
    <tr>
      <td>${esc(f.nombre)}${f.presLabel ? ` <strong>· ${esc(f.presLabel)}</strong>` : ''}</td>
      <td class="n">${esc(f.pedido ?? '—')}</td>
      <td class="n">${esc(f.enviado ?? '—')}</td>
      <td class="n">${f.recibido != null ? `${falto ? '<strong>' : ''}${esc(f.recibido)}${falto ? ' ⚠</strong>' : ''}` : '—'}</td>
    </tr>`;
  }).join('');
  const pasos = (hist ?? []).map((h) => `${esc(h.estado)} ${esc(h.fecha)}${h.usuario ? ` (${esc(h.usuario)})` : ''}`).join(' · ');
  return `
    <h1>Remito ${esc(t.codigo)}</h1>
    <div class="sub"><strong>${esc(origen)}</strong> → <strong>${esc(destino)}</strong> · ${esc(t.estado)}</div>
    ${monto != null ? `<div class="sub">Monto a costo: ${esc(moneda(monto))}</div>` : ''}
    ${t.observaciones ? `<div class="sub">Observaciones: ${esc(t.observaciones)}</div>` : ''}
    <table><thead><tr>
      <th>Producto</th><th class="n">Pedido</th><th class="n">Enviado</th><th class="n">Recibido</th>
    </tr></thead><tbody>${rows}</tbody></table>
    ${pasos ? `<div class="nota">${pasos}</div>` : ''}
    <div class="nota">Recibí conforme: ______________________ &nbsp;&nbsp; Aclaración: ______________________</div>
    ${selloReimpresion(usuario, ahora)}`;
}

/**
 * VALE DE UNA OPERACIÓN DE ALMACÉN — el papel que se firma y se archiva.
 *
 * `datos` es una lista de pares `[etiqueta, valor]` en vez de campos fijos, y
 * es a propósito: lo pide **Operaciones** (el libro del almacén, una fila por
 * documento: código, concepto, monto) y también el **Historial** de Compras
 * (una fila por movimiento: producto, presentación, cantidad). Son dos formas
 * distintas de la misma hoja, y con campos fijos habría que inventarle a cada
 * una los del otro — o duplicar el markup, que es peor.
 *
 * Los pares sin valor se caen solos: una etiqueta con la raya al lado no
 * informa nada y en un rollo de 80 mm ocupa un renglón que sí sirve.
 */
export function cuerpoValeOperacion({ titulo, subtitulo, datos, ahora, usuario }) {
  const filas = (datos ?? [])
    .filter(([, valor]) => valor != null && String(valor).trim() !== '')
    .map(([etiqueta, valor]) => `
      <tr><td class="chica"><strong>${esc(etiqueta)}</strong></td><td>${esc(valor)}</td></tr>`)
    .join('');
  return `
    <h1>${esc(titulo)}</h1>
    ${subtitulo ? `<div class="sub">${esc(subtitulo)}</div>` : ''}
    <table><tbody>${filas}</tbody></table>
    <div class="nota">Firma: ______________________ &nbsp;&nbsp; Aclaración: ______________________</div>
    ${selloReimpresion(usuario, ahora)}`;
}

/**
 * FICHA DE UN GASTO — para archivar junto al papel del proveedor.
 *
 * Lleva el desglose de IVA y percepciones porque es lo que se cruza contra el
 * comprobante original cuando algo no cierra. El total va al final y en grande:
 * es el número que se compara primero.
 */
export function cuerpoComprobanteGasto({ gasto: g, filas, moneda, ahora, usuario }) {
  const fila = (etiqueta, valor) => (valor
    ? `<tr><td class="chica"><strong>${esc(etiqueta)}</strong></td><td>${esc(valor)}</td></tr>`
    : '');
  const detalle = (filas ?? []).map((f) => `
    <tr><td>${esc(f.concepto)}</td><td class="n">${esc(moneda(f.importe))}</td></tr>`).join('');
  return `
    <h1>Gasto ${esc(g.numero || '')}</h1>
    <div class="sub">${esc(g.fecha)}${g.rubro ? ` · ${esc(g.rubro)}` : ''}</div>
    <table><tbody>
      ${fila('Proveedor', g.proveedor)}
      ${fila('Comprobante', g.comprobante)}
      ${fila('Sucursal', g.sucursal)}
      ${fila('Vencimiento', g.vencimiento)}
      ${fila('Estado', g.estado)}
    </tbody></table>
    ${detalle ? `<table><thead><tr><th>Concepto</th><th class="n">Importe</th></tr></thead><tbody>${detalle}</tbody></table>` : ''}
    <div class="tot"><strong>TOTAL ${esc(moneda(g.total))}</strong></div>
    ${g.observaciones ? `<div class="nota">${esc(g.observaciones)}</div>` : ''}
    ${selloReimpresion(usuario, ahora)}`;
}

/**
 * ORDEN DE PAGO — el recibo que se le entrega al proveedor.
 *
 * ES EL ÚNICO DE LOS CUATRO QUE SALE DE LA CASA, y por eso lleva dos cosas que
 * los otros no: el detalle de **qué se está cancelando** (si no, el proveedor
 * no puede imputarlo en su cuenta) y un lugar para firmar. El total pagado va
 * separado del detalle porque pueden no coincidir: un pago a cuenta no imputa
 * a ninguna factura y sigue siendo plata que se entregó.
 */
export function cuerpoOrdenDePago({ pago: p, imputaciones, moneda, ahora, usuario }) {
  const fila = (etiqueta, valor) => (valor
    ? `<tr><td class="chica"><strong>${esc(etiqueta)}</strong></td><td>${esc(valor)}</td></tr>`
    : '');
  const detalle = (imputaciones ?? []).map((i) => `
    <tr>
      <td>${esc(i.concepto)}</td>
      <td class="chica">${esc(i.fecha || '')}</td>
      <td class="n">${esc(moneda(i.importe))}</td>
    </tr>`).join('');
  const imputado = (imputaciones ?? []).reduce((a, i) => a + (Number(i.importe) || 0), 0);
  const aCuenta = (Number(p.total) || 0) - imputado;
  return `
    <h1>Orden de pago ${esc(p.numero || '')}</h1>
    <div class="sub">${esc(p.fecha)}${p.sucursal ? ` · ${esc(p.sucursal)}` : ''}</div>
    <table><tbody>
      ${fila('Proveedor', p.proveedor)}
      ${fila('Medio de pago', p.medio)}
      ${fila('Referencia', p.referencia)}
    </tbody></table>
    ${detalle ? `
      <h1 style="font-size:inherit;margin-top:10px">Se cancela</h1>
      <table><thead><tr><th>Comprobante</th><th>Fecha</th><th class="n">Importe</th></tr></thead>
      <tbody>${detalle}</tbody></table>` : ''}
    ${Math.abs(aCuenta) > 0.009 ? `<div class="nota">A cuenta (sin imputar): ${esc(moneda(aCuenta))}</div>` : ''}
    <div class="tot"><strong>TOTAL PAGADO ${esc(moneda(p.total))}</strong></div>
    ${p.observaciones ? `<div class="nota">${esc(p.observaciones)}</div>` : ''}
    <div class="nota">Recibí conforme: ______________________ &nbsp;&nbsp; Aclaración: ______________________</div>
    ${selloReimpresion(usuario, ahora)}`;
}

/* ==================================================================== *
 * CIERRE DE CAJA - el papel con el que se rinde el dinero
 * ==================================================================== */

/** Etiquetas de los medios de pago. Si aparece uno nuevo, sale su clave cruda. */
const MEDIOS_CAJA = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  transferencia_proveedor: 'Transf. a proveedor',
  tarjeta_debito: 'Tarjeta de debito',
  tarjeta_credito: 'Tarjeta de credito',
  cheque: 'Cheque',
  qr: 'QR / billetera',
  otro: 'Otro',
  // 0236: la nota de crédito de un cambio. Se ve, pero no es plata del cajón.
  nota_credito: 'Nota de credito (cambio)',
};

/**
 * EL COMPROBANTE DEL ARQUEO.
 *
 * Con este papel el cajero le rinde la plata a quien la recibe, asi que esta
 * armado para que se pueda VERIFICAR, no solo leer: la cuenta del efectivo va
 * renglon por renglon -fondo, cobrado, ingresos, egresos- y recien al final
 * aparece el esperado. Quien recibe puede rehacer la suma sin abrir el sistema,
 * que es exactamente lo que se le pide a un comprobante de rendicion.
 *
 * TRES SEPARACIONES QUE NO SON DECORATIVAS:
 *
 *  1. Lo COBRADO por medio de pago va aparte del arqueo del cajon. En el cajon
 *     solo hay efectivo: la tarjeta y la transferencia se concilian contra el
 *     banco y no se cuentan a mano. Mezclarlos haria que el papel pida rendir
 *     plata que nunca estuvo en la caja.
 *  2. Los MOVIMIENTOS van uno por uno con su motivo, no como un total. Un
 *     retiro de $50.000 sin decir a donde fue no sirve para rendir nada, y es
 *     justo el renglon que alguien va a querer discutir.
 *  3. La CUENTA CORRIENTE va al pie y marcada como informativa. Es venta del
 *     turno pero no entro un peso: sumarla al arqueo seria pedirle al cajero
 *     que ponga de su bolsillo lo que el cliente todavia debe.
 *
 * La DIFERENCIA se escribe con la palabra -SOBRANTE o FALTANTE- y no solo con
 * el signo: un "-500" en un papel termico borroso se lee mal, y de ese numero
 * depende que alguien tenga que poner plata.
 */
export function cuerpoArqueoCaja(arqueo, { moneda, fechaHora, hora, sucursal, cajero, usuario, ahora, reimpresion = false }) {
  const a = arqueo ?? {};
  const ses = a.sesion ?? {};
  const n = (x) => Number(x) || 0;
  /* Fecha completa en hoja, hora sola en rollo: los movimientos son todos del
   * mismo turno y la fecha ya esta en el encabezado. */
  const cuando = (v) => `<span class="opAncha">${esc(fechaHora(v))}</span>`
    + `<span class="soloRollo">${esc((hora || fechaHora)(v))}</span>`;

  /* Lo cobrado, por medio. `ventas` y `cobranzas` van separadas porque son dos
   * origenes distintos de la misma plata: una venta del dia y un cliente que
   * vino a pagar una cuenta vieja. En el rollo el desglose baja a una linea
   * chica debajo del nombre, y solo cuando hay las dos cosas. */
  const medios = Object.entries(a.medios ?? {});
  const filasMedios = medios.length
    ? medios.map(([clave, m]) => {
      const dos = n(m.ventas) !== 0 && n(m.cobranzas) !== 0;
      return `
      <tr>
        <td>${esc(MEDIOS_CAJA[clave] || clave)}${dos ? `
          <div class="subLinea soloRollo">vta ${esc(moneda(n(m.ventas)))} &middot; cob ${esc(moneda(n(m.cobranzas)))}</div>` : ''}</td>
        <td class="n opAncha">${esc(moneda(n(m.ventas)))}</td>
        <td class="n opAncha">${esc(moneda(n(m.cobranzas)))}</td>
        <td class="n"><strong>${esc(moneda(n(m.total)))}</strong></td>
      </tr>`;
    }).join('')
    : '<tr><td>No entro dinero en este turno.</td><td class="n">-</td></tr>';

  /* Cada movimiento con su hora y su motivo: el signo va en el importe para
   * que la columna se lea de un vistazo. */
  /* Los anulados (0137) no van al papel: no suman. Lo asentado después del cierre, marcado. */
  const filasMovs = (a.movimientos ?? []).filter((m) => !m.anuladoEn).map((m) => {
    const egreso = m.tipo === 'egreso';
    return `
      <tr>
        <td class="chica">${cuando(m.fecha)}</td>
        <td>${esc(m.motivo || (egreso ? 'Egreso' : 'Ingreso'))}${m.posterior ? ' (después del cierre)' : ''}</td>
        <td class="n">${egreso ? '-' : '+'}${esc(moneda(n(m.importe)))}</td>
      </tr>`;
  }).join('');

  /* Los controles intermedios: conteos que se hicieron SIN cerrar. Van porque
   * si a mitad del turno ya faltaba, el faltante del cierre no nacio al final. */
  const filasCtrls = (a.controles ?? []).map((c) => `
    <tr>
      <td class="chica">${cuando(c.fecha)}</td>
      <td class="n opAncha">${esc(moneda(n(c.esperadoEfectivo)))}</td>
      <td class="n">${esc(moneda(n(c.contadoEfectivo)))}</td>
      <td class="n">${n(c.diferencia) > 0 ? '+' : ''}${esc(moneda(n(c.diferencia)))}</td>
    </tr>`).join('');

  /*
   * LA CUENTA DEL CAJON, renglon por renglon. El esperado NO se vuelve a
   * calcular aca: se muestra el que dio el servidor (`esperadoEfectivo`), que
   * es el mismo con el que se grabo el cierre. Recalcularlo en el papel abriria
   * la puerta a que el comprobante diga un numero y la base otro.
   */
  const efectivo = (a.medios ?? {}).efectivo ?? { total: 0 };
  const cerrado = ses.estado === 'cerrada';
  const contado = n(ses.declaradoEfectivo);
  const dif = n(ses.diferencia);
  const hayDif = Math.abs(dif) > 0.009;
  const ctaCte = a.ctaCte ?? {};
  /* Los billetes que se contaron al cerrar (cierre por envío): van en el papel. */
  const filasBilletes = Object.entries(ses.billetes ?? {})
    .map(([den, cant]) => [Number(den), n(cant)])
    .filter(([, c]) => c > 0)
    .sort((x, y) => y[0] - x[0])
    .map(([den, c]) => `<tr><td>$ ${esc(den.toLocaleString('es-AR'))}</td><td class="n">${esc(String(c))}</td><td class="n">${esc(moneda(den * c))}</td></tr>`)
    .join('');

  return `
    <div class="arqueo">
    <h1>Cierre de caja - Turno #${esc(String(ses.id ?? ''))}</h1>
    <div class="sub">
      ${esc(sucursal || '')}${cajero ? ` &middot; Cajero: ${esc(cajero)}` : ''}<br />
      Apertura: ${esc(fechaHora(ses.apertura))}<br />
      ${ses.cierre ? `Cierre: ${esc(fechaHora(ses.cierre))}` : 'TURNO ABIERTO'}
    </div>

    <div class="secArqueo">Cobrado por medio de pago</div>
    <table>
      <thead><tr>
        <th>Medio</th>
        <th class="n opAncha">Ventas</th>
        <th class="n opAncha">Cobranzas</th>
        <th class="n">Total</th>
      </tr></thead>
      <tbody>
        ${filasMedios}
        <tr class="fuerte"><td>TOTAL COBRADO</td>
          <td class="opAncha"></td><td class="opAncha"></td>
          <td class="n">${esc(moneda(n(a.totalCobrado)))}</td></tr>
      </tbody>
    </table>

    ${filasMovs ? `
      <div class="secArqueo">Movimientos de caja</div>
      <table>
        <thead><tr><th>Hora</th><th>Motivo</th><th class="n">Importe</th></tr></thead>
        <tbody>
          ${filasMovs}
          <tr class="fuerte"><td></td><td>Ingresos</td><td class="n">+${esc(moneda(n(a.ingresos)))}</td></tr>
          <tr class="fuerte"><td></td><td>Egresos</td><td class="n">-${esc(moneda(n(a.egresos)))}</td></tr>
        </tbody>
      </table>` : ''}

    ${filasCtrls ? `
      <div class="secArqueo">Controles durante el turno</div>
      <table>
        <thead><tr>
          <th>Hora</th><th class="n opAncha">Esperado</th><th class="n">Contado</th><th class="n">Dif.</th>
        </tr></thead>
        <tbody>${filasCtrls}</tbody>
      </table>` : ''}

    <div class="secArqueo">Arqueo del efectivo</div>
    <table><tbody>
      <tr><td>Fondo inicial</td><td class="n">${esc(moneda(n(a.montoInicial)))}</td></tr>
      <tr><td>Efectivo cobrado</td><td class="n">+${esc(moneda(n(efectivo.total)))}</td></tr>
      <tr><td>Ingresos</td><td class="n">+${esc(moneda(n(a.ingresos)))}</td></tr>
      <tr><td>Egresos</td><td class="n">-${esc(moneda(n(a.egresos)))}</td></tr>
      <tr class="fuerte"><td>ESPERADO</td><td class="n">${esc(moneda(n(a.esperadoEfectivo)))}</td></tr>
      ${cerrado ? `
        <tr class="fuerte"><td>CONTADO</td><td class="n">${esc(moneda(contado))}</td></tr>
        <tr class="remarcada">
          <td>${hayDif ? (dif > 0 ? 'SOBRANTE' : 'FALTANTE') : 'SIN DIFERENCIA'}</td>
          <td class="n">${esc(moneda(Math.abs(dif)))}</td>
        </tr>` : ''}
    </tbody></table>
    ${cerrado ? '' : '<div class="nota">Turno TODAVIA ABIERTO: el conteo y la diferencia se completan al cerrarlo.</div>'}

    ${filasBilletes ? `
      <div class="secArqueo">Billetes contados al cerrar</div>
      <table>
        <thead><tr><th>Billete</th><th class="n">Cantidad</th><th class="n">Importe</th></tr></thead>
        <tbody>${filasBilletes}
          <tr class="fuerte"><td>TOTAL CONTADO</td><td></td><td class="n">${esc(moneda(contado))}</td></tr>
        </tbody>
      </table>
      ${ses.envioEfectivo != null ? `<table><tbody>
        <tr><td>Queda de fondo en la caja</td><td class="n">${esc(moneda(n(ses.fondoQueda)))}</td></tr>
        <tr class="remarcada"><td>ENVIADO</td><td class="n">${esc(moneda(n(ses.envioEfectivo)))}</td></tr>
      </tbody></table>` : ''}` : ''}

    ${n(ctaCte.cantidad) ? `
      <div class="nota">
        Ademas ${esc(String(n(ctaCte.cantidad)))} venta(s) en CUENTA CORRIENTE por
        ${esc(moneda(n(ctaCte.total)))}: no entraron a la caja y no se rinden con este papel.
      </div>` : ''}

    ${ses.observaciones ? `<div class="nota">Observaciones: ${esc(ses.observaciones)}</div>` : ''}

    <div class="firmasArqueo">
      <div>Entrega (cajero)<br />${esc(cajero || '')}</div>
      <div>Recibe conforme</div>
    </div>
    ${reimpresion ? selloReimpresion(usuario, ahora) : ''}
    </div>`;
}

/**
 * Imprime el comprobante del arqueo. Lo usan el CIERRE (apenas se cierra el
 * turno) y la reimpresion desde el historial.
 *
 * `reimpresion` marca el papel con quien lo saco y cuando: dos copias iguales
 * de una rendicion, una sin sello, se prestan a cobrar dos veces la misma
 * diferencia.
 */
export function imprimirArqueoCaja(arqueo, opts) {
  const id = arqueo?.sesion?.id ?? '';
  return imprimirDocumento('cierreCaja', {
    titulo: `Cierre de caja - Turno ${id}`,
    cuerpo: cuerpoArqueoCaja(arqueo, opts),
  });
}

/**
 * EL COMPROBANTE DEL CIERRE POR ENVÍO (0111): lo que se lleva el cajero y lo
 * que acompaña la plata. Billete por billete, lo contado, lo que queda de
 * fondo y lo que se envía. El esperado y la diferencia van SOLO si quien cierra
 * los puede ver (`cajaVeEsperado`, 1/10/2026); a ciegas, nada del sistema.
 */
/**
 * LA SUCURSAL Y LA FECHA, GRANDES (3/10/2026, pedido del dueño): son los dos
 * datos con los que se identifica el sobre al recibirlo. El cajero va abajo, chico.
 */
function encabezadoEnvio(sucursal, cuando, cajero) {
  return `
    <div style="font-size:1.7em;font-weight:800;text-transform:uppercase;line-height:1.15;margin:6px 0 2px">${esc(sucursal || 'Sin sucursal')}</div>
    <div style="font-size:1.35em;font-weight:800;line-height:1.2;margin:0 0 4px">${esc(cuando)}</div>
    ${cajero ? `<div class="sub">Cajero: ${esc(cajero)}</div>` : ''}`;
}

export function imprimirEnvioCaja(d, { moneda, fechaHora, sucursal, cajero, usuario, reimpresion = false }) {
  const n = (x) => Number(x) || 0;
  const filas = Object.entries(d.billetes ?? {})
    .map(([den, cant]) => [Number(den), n(cant)])
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([den, c]) => `<tr><td>$ ${esc(den.toLocaleString('es-AR'))}</td><td class="n">${esc(String(c))}</td><td class="n">${esc(moneda(den * c))}</td></tr>`)
    .join('') || '<tr><td>No se contaron billetes.</td><td></td><td class="n">-</td></tr>';
  const incompleto = n(d.faltaFondo) > 0.009;
  /*
   * EL SOBRE CON SU CONTADOR (0130, pedido del dueño): «así al controlar lo
   * que me mandan corroboro las cantidades». Desde el 20/10/2026 el papel
   * lleva SOLO lo que se envía —el total y sus billetes—, no lo que queda en
   * la caja («que salga solamente lo que me envía»). Los turnos cerrados antes
   * de 0130 (sin `billetesEnvio`) salen como siempre.
   */
  if (d.billetesEnvio) {
    const sobre = d.billetesEnvio ?? {};
    const dens = Object.keys(sobre).map(Number).sort((x, y) => y - x);
    const envia = dens.map((den) => [den, n(sobre[den])]);
    /** Cuántos billetes físicos van en el sobre (3/11/2026, pedido del dueño): 3 de $20 + 5 de $2.000 = 8. */
    const cantBilletes = envia.reduce((acc, [, c]) => acc + c, 0);
    const tabla = (pares, vacio) => {
      const con = pares.filter(([, c]) => c > 0);
      const total = con.reduce((acc, [den, c]) => acc + den * c, 0);
      const filasT = con.map(([den, c]) => `<tr><td>$ ${esc(den.toLocaleString('es-AR'))}</td><td class="n">${esc(String(c))}</td><td class="n">${esc(moneda(den * c))}</td></tr>`).join('');
      return con.length
        ? `<table><thead><tr><th>Billete</th><th class="n">Cantidad</th><th class="n">Importe</th></tr></thead>
            <tbody>${filasT}<tr class="fuerte"><td>TOTAL</td><td class="n">${esc(String(cantBilletes))}</td><td class="n">${esc(moneda(total))}</td></tr></tbody></table>`
        : `<div class="nota">${vacio}</div>`;
    };
    const cuerpoNuevo = `
    <div class="arqueo">
    <h1>Envío de caja - Turno #${esc(String(d.sesionId ?? ''))}</h1>
    ${encabezadoEnvio(sucursal, fechaHora(d.cierre || new Date()), cajero)}
    <table><tbody><tr class="remarcada"><td>ENVÍO (EN EL SOBRE)</td><td class="n">${esc(moneda(n(d.envio)))}</td></tr></tbody></table>
    <div class="nota">Al recibir el sobre, contalo contra estos billetes.</div>
    ${tabla(envia, 'El sobre va vacío.')}
    ${incompleto ? `<div class="nota"><strong>FONDO INCOMPLETO:</strong> faltan ${esc(moneda(n(d.faltaFondo)))} para el fondo fijo. No se envía nada; queda avisado al administrador.</div>` : ''}
    ${d.esperadoEfectivo != null ? `
    <div class="secArqueo">Control</div>
    <table><tbody>
      <tr><td>Tenía que haber</td><td class="n">${esc(moneda(n(d.esperadoEfectivo)))}</td></tr>
      <tr><td>Contado</td><td class="n">${esc(moneda(n(d.contado)))}</td></tr>
      <tr class="remarcada"><td>${Math.abs(n(d.diferencia)) > 0.009 ? (n(d.diferencia) > 0 ? 'SOBRANTE' : 'FALTANTE') : 'SIN DIFERENCIA'}</td><td class="n">${esc(moneda(Math.abs(n(d.diferencia))))}</td></tr>
    </tbody></table>` : ''}
    <div class="firmasArqueo">
      <div>Envía (cajero)<br />${esc(cajero || '')}</div>
      <div>Recibe conforme</div>
    </div>
    ${cantBilletes > 0 ? `<div class="sub" style="margin-top:6px;text-align:center">Van ${esc(String(cantBilletes))} billete${cantBilletes === 1 ? '' : 's'} en el sobre</div>` : ''}
    ${reimpresion ? selloReimpresion(usuario, new Date()) : ''}
    </div>`;
    return imprimirDocumento('cierreCaja', { titulo: `Envío de caja - Turno ${d.sesionId ?? ''}`, cuerpo: cuerpoNuevo });
  }
  const cuerpo = `
    <div class="arqueo">
    <h1>Envío de caja - Turno #${esc(String(d.sesionId ?? ''))}</h1>
    ${encabezadoEnvio(sucursal, fechaHora(d.cierre || new Date()), cajero)}
    <div class="secArqueo">Billetes contados</div>
    <table>
      <thead><tr><th>Billete</th><th class="n">Cantidad</th><th class="n">Importe</th></tr></thead>
      <tbody>${filas}
        <tr class="fuerte"><td>TOTAL CONTADO</td><td></td><td class="n">${esc(moneda(n(d.contado)))}</td></tr>
      </tbody>
    </table>
    <div class="secArqueo">Rendición</div>
    <table><tbody>
      <tr><td>Queda de fondo en la caja</td><td class="n">${esc(moneda(n(d.fondoQueda)))}</td></tr>
      <tr class="remarcada"><td>ENVIADO</td><td class="n">${esc(moneda(n(d.envio)))}</td></tr>
    </tbody></table>
    <div class="nota">Quedan ${esc(moneda(n(d.fondoQueda)))} de fondo en la caja para el próximo turno${n(d.fondo) ? ` (fondo fijo ${esc(moneda(n(d.fondo)))})` : ''}.</div>
    ${incompleto ? `<div class="nota"><strong>FONDO INCOMPLETO:</strong> faltan ${esc(moneda(n(d.faltaFondo)))} para el fondo fijo. No se envía nada; queda avisado al administrador.</div>` : ''}
    ${d.esperadoEfectivo != null ? `
    <div class="secArqueo">Control</div>
    <table><tbody>
      <tr><td>Tenía que haber</td><td class="n">${esc(moneda(n(d.esperadoEfectivo)))}</td></tr>
      <tr><td>Contado</td><td class="n">${esc(moneda(n(d.contado)))}</td></tr>
      <tr class="remarcada"><td>${Math.abs(n(d.diferencia)) > 0.009 ? (n(d.diferencia) > 0 ? 'SOBRANTE' : 'FALTANTE') : 'SIN DIFERENCIA'}</td><td class="n">${esc(moneda(Math.abs(n(d.diferencia))))}</td></tr>
    </tbody></table>` : ''}
    <div class="firmasArqueo">
      <div>Envía (cajero)<br />${esc(cajero || '')}</div>
      <div>Recibe conforme</div>
    </div>
    ${reimpresion ? selloReimpresion(usuario, new Date()) : ''}
    </div>`;
  return imprimirDocumento('cierreCaja', { titulo: `Envío de caja - Turno ${d.sesionId ?? ''}`, cuerpo });
}

/**
 * LA VENTANA DE IMPRESIÓN SE ABRE EN EL CLIC (27/9/2026).
 *
 * Un documento que se imprime SOLO al terminar una operación (el remito de un
 * envío) se arma después de esperar a la API, y para entonces el navegador ya
 * no lo considera "respuesta a un clic": bloquea la ventana emergente y el
 * papel no sale. Abrirla en el mismo clic —con un "Preparando…"— y escribirla
 * cuando llega la respuesta lo evita. Si la operación falla, quien llama la
 * cierra.
 */
export function abrirVentanaImpresion(texto = 'Preparando el remito…') {
  const w = window.open('', '_blank', 'width=760,height=900');
  if (w) w.document.write(`<p style="font-family:sans-serif;padding:24px;color:#555">${esc(texto)}</p>`);
  return w;
}

/**
 * Abre la ventana e imprime. `tipoDoc` = clave de la config de impresión.
 * `ventana`: una ya abierta con `abrirVentanaImpresion` (ver arriba).
 *
 * Devuelve `false` si el navegador BLOQUEÓ la ventana emergente: sin eso la
 * impresión fallaba en silencio y quedaba la duda de si el ticket salió. Quien
 * llama avisa (es lo único que se puede hacer: el permiso lo da el usuario).
 */
/**
 * Imprime un documento desde un marco oculto de la página (sin ventana
 * emergente). El marco tiene tamaño real fuera de la pantalla —no 0×0 ni
 * oculto— para que el navegador lo arme igual que la ventana, y se retira
 * un rato después (algunos navegadores siguen leyéndolo mientras imprimen).
 */
function imprimirEnMarco(html) {
  if (typeof document === 'undefined') return false;
  const marco = document.createElement('iframe');
  marco.setAttribute('aria-hidden', 'true');
  marco.tabIndex = -1;
  marco.style.cssText = 'position:fixed;left:-10000px;top:0;width:760px;height:900px;border:0;';
  document.body.appendChild(marco);
  const w = marco.contentWindow;
  if (!w) { marco.remove(); return false; }
  w.document.open();
  w.document.write(html);
  w.document.close();
  setTimeout(() => {
    try { w.focus(); w.print(); } catch { /* el navegador no dejó: queda «Imprimir» en la pantalla */ }
    setTimeout(() => marco.remove(), 60_000);
  }, 250);
  return true;
}

export async function imprimirDocumento(tipoDoc, { titulo, cuerpo, pie, esTicket = false, ventana = null, direccion = '' }) {
  const { empresa, impresion } = await configImpresion();
  const formato = impresion[tipoDoc] || formatoPorDefecto(tipoDoc);
  const html = htmlDocumento({
    empresa, direccionLocal: direccion, formato, titulo, cuerpo, esTicket,
    pie: pie ?? (esTicket ? impresion.pieTicket : ''),
  });
  /*
   * SIN CLIC NO HAY VENTANA (3/10/2026). El cobro por QR se cierra solo cuando
   * entra el pago, minutos después del último clic: el navegador bloquea la
   * ventana emergente y el ticket no salía (la cajera terminaba imprimiendo la
   * pantalla del ERP). Sin un clic reciente —o si igual la bloquea— el
   * documento se imprime desde un marco oculto en la misma página, que no
   * necesita permiso de ventanas: mismo HTML, mismo formato, mismo papel.
   */
  const sinClic = typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.isActive;
  if (sinClic && !(ventana && !ventana.closed)) return imprimirEnMarco(html);
  const w = ventana && !ventana.closed ? ventana : window.open('', '_blank', 'width=760,height=900');
  if (!w) return imprimirEnMarco(html);
  // `open` explícito: una ventana abierta de antemano ya tiene el "Preparando…".
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
  return true;
}

/**
 * Imprimir un documento YA ARMADO (18/12/2026, etiquetas X3 en A4): mismo
 * camino que `imprimirDocumento` —ventana, o marco oculto si no hay clic o la
 * ventana se bloquea— para un HTML que trae su propia hoja y su propio @page.
 */
export function imprimirHtml(html) {
  const sinClic = typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.isActive;
  if (sinClic) return imprimirEnMarco(html);
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) return imprimirEnMarco(html);
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
  return true;
}

/* ==================================================================== *
 * COMPROBANTE FISCAL (RG 1415 · QR de la RG 4892)
 * ==================================================================== */

const COND_IVA_TEXTO = {
  responsable_inscripto: 'IVA Responsable Inscripto',
  monotributo: 'Responsable Monotributo',
  exento: 'IVA Sujeto Exento',
  consumidor_final: 'Consumidor Final',
  no_categorizado: 'Sujeto No Categorizado',
};

const DOC_TEXTO = { cuit: 'CUIT', cuil: 'CUIL', dni: 'DNI', sin_identificar: '' };

/** 'AAAA-MM-DD' → 'DD/MM/AAAA', sin pasar por Date (no hay huso que correr el día). */
const fechaCorta = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
};

/** Cómo se nombra un comprobante en el papel (para el "asociado" de una nota). */
const TIPO_TEXTO = {
  ticket: 'Ticket',
  factura_a: 'Factura A', factura_b: 'Factura B', factura_c: 'Factura C',
  nota_credito_a: 'Nota de crédito A',
  nota_credito_b: 'Nota de crédito B',
  nota_credito_c: 'Nota de crédito C',
  nota_credito_ticket: 'Devolución',
};

/**
 * El QR como SVG **en línea**, no como imagen.
 *
 * La CSP del documento impreso prohíbe todo script, así que no se puede
 * generar en la página: se arma acá y se pega ya dibujado. Va inline y no como
 * `<img src="data:...">` porque un SVG en el marcado escala sin perder nitidez
 * — en una térmica de 203 dpi un QR rasterizado y reescalado se lee mal.
 */
async function qrSvg(url) {
  if (!url) return '';
  try {
    return await QRCode.toString(url, {
      type: 'svg',
      // Zona blanca de 4 módulos dentro del dibujo (la que pide la norma del
      // QR): sin ella, el texto pegado le roba al lector el borde que usa
      // para ubicar el código. A 42 mm cada módulo mide ~0,55 mm.
      margin: 4,
      // 'M' tolera ~15% de daño: es el nivel que ARCA usa en sus ejemplos y
      // aguanta que la térmica imprima flojo o que el papel se manche.
      errorCorrectionLevel: 'M',
    });
  } catch {
    return '';
  }
}

/** Los medios como los lee el cliente en el papel (con acentos: la factura ya los lleva). */
const MEDIO_PAPEL = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  transferencia_proveedor: 'Transferencia',
  tarjeta_debito: 'Tarjeta de débito',
  tarjeta_credito: 'Tarjeta de crédito',
  cheque: 'Cheque',
  qr: 'QR / billetera',
  otro: 'Otro',
  nota_credito: 'Nota de crédito',
};

/**
 * LA FORMA DE PAGO, para la factura y el ticket (2/10/2026, pedido del dueño:
 * la factura no decía cómo se pagó). Un renglón por medio, con las cuotas de
 * la tarjeta si las hubo, y lo que quedó a CUENTA CORRIENTE —lo que no se
 * pagó en el momento— para que el papel cierre con el total.
 */
function bloqueFormaPago(venta, moneda) {
  const pagos = (venta.pagos ?? []).filter((p) => Number(p.importe) > 0);
  const filas = pagos.map((p) => {
    const cuotas = Number(p.cuotas) > 1 ? ` (${Number(p.cuotas)} cuotas)` : '';
    /* El cobro con el QR de Mercado Pago deja la referencia «MP <operación>»:
     * en el papel sale con su nombre y el número, que es lo que el cliente ve en su app. */
    const op = p.medio === 'qr' ? /^MP (?:orden )?(\S+)$/.exec(String(p.referencia ?? '').trim()) : null;
    /* Un cambio (0236) sale con la nota que lo pagó: la referencia es «Nota de crédito B 00032-00000002». */
    const nombre = op ? `QR Mercado Pago (op. ${op[1]})`
      : p.medio === 'nota_credito' && p.referencia ? p.referencia : (MEDIO_PAPEL[p.medio] || p.medio);
    /* Vuelto de una transferencia (0258): el papel dice lo que transfirió y lo que se le devolvió en mano. */
    const vuelto = Number(p.vuelto) || 0;
    const conVuelto = vuelto > 0.009
      ? `<tr><td>&nbsp;&nbsp;Transfirió</td><td class="n">${moneda((Number(p.importe) || 0) + vuelto)}</td></tr>`
        + `<tr><td>&nbsp;&nbsp;Vuelto en efectivo</td><td class="n">${moneda(vuelto)}</td></tr>`
      : '';
    return `<tr><td>${esc(nombre + cuotas)}</td><td class="n">${moneda(p.importe)}</td></tr>${conVuelto}`;
  });
  if (venta.condicionPago === 'cuenta_corriente') {
    const pagado = pagos.reduce((s, p) => s + (Number(p.importe) || 0), 0);
    const resto = Math.round(((Number(venta.total) || 0) - pagado) * 100) / 100;
    if (resto > 0.009) filas.push(`<tr><td>Cuenta corriente</td><td class="n">${moneda(resto)}</td></tr>`);
  }
  if (!filas.length) return '';
  return `<div class="sub" style="margin-top:6px"><strong>Forma de pago</strong></div>
    <table><tbody>${filas.join('')}</tbody></table>`;
}

/** El redondeo a centavos del servidor (`money` de la API de ventas). */
const centavos = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * El importe con IVA de un cargo: `neto + round(neto × alícuota)`. Lo usan los
 * extras de la factura y del ticket: los dos papeles tienen que decir lo mismo.
 */
const conIvaRenglon = (neto, alic) => neto + Math.round(neto * alic) / 100;

/**
 * EL RENGLÓN DE UNA VENTA EN EL PAPEL, con la MISMA cuenta que hizo el
 * servidor al cobrar (`calcularTotales`): neto = cantidad × precio × (1 − %) −
 * oferta, guardado redondeado en `subtotal`; el IVA sale del neto SIN redondear
 * y se redondea aparte. Así la suma de los renglones da exacto el total cobrado
 * — con el IVA sacado del neto ya redondeado, un ticket de 23 renglones a precio
 * redondo terminaba 6 centavos arriba (auditoría del 30/10/2026).
 *
 * Si el neto recalculado no coincide con el `subtotal` guardado (un renglón de
 * nota de crédito con la oferta prorrateada, un dato viejo), manda el guardado.
 */
function importeRenglon(it) {
  const alic = Number(it.iva ?? 21);
  const crudo = (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0)
    * (1 - (Number(it.descuento) || 0) / 100) - (Number(it.ofertaDescuento) || 0);
  const neto = it.subtotal != null ? Number(it.subtotal) || 0 : centavos(Math.max(0, crudo));
  const base = Math.abs(centavos(crudo) - neto) <= 0.011 ? crudo : neto;
  return { neto, alic, final: centavos(neto + centavos((base * alic) / 100)) };
}

/**
 * Cómo se llama la oferta en el papel. Las de «Por vencer» se guardan como
 * «Por vencer · <producto>»: en el ticket el producto ya está en la línea de
 * arriba, y repetirlo en un rollo de 58 mm son tres renglones más.
 */
function nombreOferta(it) {
  const n = String(it.oferta || '').trim();
  if (!n) return 'Oferta';
  const cola = it.nombre ? ` · ${it.nombre}` : '';
  const corto = cola && n.endsWith(cola) ? n.slice(0, -cola.length) : n;
  return `Oferta ${corto}`;
}

/**
 * LA FACTURA COMO CUERPO DE DOCUMENTO.
 *
 * LA DIFERENCIA ENTRE A Y B NO ES COSMÉTICA, es lo que manda la ley:
 *
 *  · **Factura A** (a un responsable inscripto): el IVA se DISCRIMINA. Los
 *    renglones van en NETO y al pie aparecen el neto gravado, el IVA por
 *    alícuota y el total. El cliente necesita ese desglose porque se computa
 *    el IVA como crédito fiscal.
 *  · **Factura B** (a consumidor final, monotributo o exento): el IVA **no se
 *    discrimina**. Los renglones van con el impuesto adentro y solo se muestra
 *    el total — que es, además, la regla de la casa: al público, todo con IVA.
 *
 * Es `async` porque el QR se dibuja acá (ver `qrSvg`).
 */
export async function cuerpoFactura(venta, { moneda, fecha, empresa }) {
  const letra = String(venta.tipo || '').slice(-1).toUpperCase();
  const discrimina = letra === 'A';
  /* La misma plantilla imprime la NOTA DE CRÉDITO: mismo emisor, mismo
   * receptor, mismos renglones y el mismo desglose de IVA — cambia el título,
   * y que arriba tiene que decir QUÉ COMPROBANTE AJUSTA. Sin esa línea la nota
   * queda huérfana y el cliente no sabe de qué factura le devolvieron. */
  const esNota = String(venta.tipo || '').startsWith('nota_credito');
  const titulo = esNota ? 'NOTA DE CRÉDITO' : 'FACTURA';
  const cli = venta.cliente || {};
  const nro = venta.numero != null
    ? `${esc(venta.puntoVenta)}-${String(venta.numero).padStart(8, '0')}`
    : '';

  /* Los renglones. `subtotal` es el neto del renglón (ya con descuentos y
   * ofertas); el final se deriva con la alícuota del propio renglón, que puede
   * no ser la misma en todo el comprobante. */
  /* El importe con IVA, como lo armó el sistema al cobrar (ver `conIvaRenglon`). */
  const conIva = conIvaRenglon;

  const filas = (venta.items ?? []).map((it) => {
    const { neto, alic, final } = importeRenglon(it);
    const importe = discrimina ? neto : final;
    const unit = Number(it.cantidad) ? importe / Number(it.cantidad) : importe;
    return `<tr>
      <td>${esc(it.nombre ?? `#${it.productoId}`)}</td>
      <td class="chica n">${Number(it.cantidad)}${it.unidad === 'kg' ? ' kg' : ''}</td>
      <td class="chica n">${moneda(unit)}${it.unidad === 'kg' ? '/kg' : ''}</td>
      ${discrimina ? `<td class="chica n">${Number(alic)}%</td>` : ''}
      <td class="chica n">${moneda(importe)}</td>
    </tr>`;
  }).join('');

  const extras = (venta.extras ?? []).map((e) => {
    const neto = Number(e.importe) || 0;
    const alic = e.iva ?? 21;
    const importe = discrimina ? neto : conIva(neto, alic);
    return `<tr>
      <td>${esc(e.concepto || 'Extra')}</td>
      <td class="chica n">1</td>
      <td class="chica n">${moneda(importe)}</td>
      ${discrimina ? `<td class="chica n">${Number(alic)}%</td>` : ''}
      <td class="chica n">${moneda(importe)}</td>
    </tr>`;
  }).join('');

  /* El desglose por alícuota, solo en A. Se agrupa igual que lo que se le
   * mandó a ARCA: si el papel dijera otra cosa que el comprobante emitido,
   * el que mira no podría conciliarlos. */
  let pieIva = '';
  if (discrimina) {
    const porAlic = new Map();
    /* El IVA de cada renglón, el mismo que sumó el servidor (`importeRenglon`):
     * así neto gravado + IVA da exacto el TOTAL impreso abajo. */
    for (const it of venta.items ?? []) {
      const { neto, alic, final } = importeRenglon(it);
      porAlic.set(alic, (porAlic.get(alic) ?? 0) + (final - neto));
    }
    for (const x of venta.extras ?? []) {
      const neto = Number(x.importe) || 0;
      const alic = Number(x.iva ?? 21);
      porAlic.set(alic, (porAlic.get(alic) ?? 0) + neto * alic / 100);
    }
    pieIva = [...porAlic.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([alic, imp]) => `<div>IVA ${alic}%: <strong>${moneda(imp)}</strong></div>`)
      .join('');
  }

  const docCliente = DOC_TEXTO[cli.tipoDoc]
    ? `${DOC_TEXTO[cli.tipoDoc]} ${esc(cli.numeroDoc || '')}`
    : 'Sin identificar';

  /*
   * EL DOMICILIO DE LA FACTURA ES EL DEL LOCAL QUE LA EMITIÓ (0077).
   *
   * ARCA declara cada punto de venta contra un domicilio, y el comprobante
   * lleva ESE domicilio comercial: la factura del local de Belgrano 728 no
   * puede decir el domicilio fiscal de la empresa. Si la sucursal no tiene el
   * suyo cargado se usa el de la empresa, que es lo correcto mientras haya un
   * solo local (y es como venía funcionando).
   */
  const domicilioEmisor = venta.sucursalDireccion || empresa.direccion || '';

  /*
   * RÉGIMEN DE TRANSPARENCIA FISCAL AL CONSUMIDOR (Ley 27.743). La factura B
   * no discrimina el IVA, pero tiene que informar cuánto IVA CONTIENE el
   * total, y los otros impuestos nacionales indirectos (acá no hay: van en
   * cero). En la A el IVA ya está discriminado arriba.
   */
  const transparencia = letra === 'B' ? `<div class="sub transparencia">
      <div><strong>Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)</strong></div>
      <div>IVA Contenido: <strong>${moneda(Number(venta.ivaTotal) || 0)}</strong></div>
      <div>Otros Impuestos Nacionales Indirectos: <strong>${moneda(0)}</strong></div>
    </div>` : '';

  const qr = await qrSvg(venta.qrArca);
  const caeVto = venta.caeVencimiento ? fecha(venta.caeVencimiento) : '';
  /* El motivo de la nota es la PRIMERA línea de las observaciones; la segunda
   * es el rastro interno ("[Nota de crédito de Factura B …]"), que no va al
   * papel porque ya está impreso arriba como comprobante asociado. */
  const motivo = esNota ? String(venta.observaciones || '').split('\n')[0].trim() : '';

  return `
    <div class="letraBox">
      <div class="letra">${esc(letra)}</div>
      <div class="cod">COD. ${String(venta.codigoComprobante ?? '').padStart(2, '0')}</div>
    </div>

    <h1>${titulo} ${esc(letra)} ${nro}</h1>
    <div class="sub">Fecha de emisión: ${esc(fecha(venta.facturaFecha ?? venta.fecha))}</div>
    ${esNota && venta.origen ? `<div class="sub"><strong>Comprobante asociado:</strong> ${esc(
    `${TIPO_TEXTO[venta.origen.tipo] || 'Comprobante'} ${venta.origen.puntoVenta}-${String(venta.origen.numero ?? 0).padStart(8, '0')}`,
  )} del ${esc(fecha(venta.origen.fecha))}</div>` : ''}

    <div class="fiscalDatos">
      <div>
        <div><strong>Emisor:</strong> ${esc(empresa.razonSocial || empresa.nombre || '')}</div>
        ${empresa.cuit ? `<div><strong>CUIT:</strong> ${esc(empresa.cuit)}</div>` : ''}
        ${domicilioEmisor ? `<div><strong>Domicilio:</strong> ${esc(domicilioEmisor)}</div>` : ''}
        <div><strong>Cond. IVA:</strong> ${esc(COND_IVA_TEXTO[empresa.condicionIva] || COND_IVA_TEXTO.responsable_inscripto)}</div>
        ${empresa.ingresosBrutos ? `<div><strong>Ingresos Brutos:</strong> ${esc(empresa.ingresosBrutos)}</div>` : ''}
        ${empresa.inicioActividades ? `<div><strong>Inicio de actividades:</strong> ${esc(fechaCorta(empresa.inicioActividades))}</div>` : ''}
      </div>
      <div>
        <div><strong>Cliente:</strong> ${esc(venta.clienteNombre || '')}</div>
        <div><strong>${esc(docCliente)}</strong></div>
        ${cli.direccion ? `<div><strong>Domicilio:</strong> ${esc(cli.direccion)}</div>` : ''}
        <div><strong>Cond. IVA:</strong> ${esc(COND_IVA_TEXTO[cli.condicionIva] || 'Consumidor Final')}</div>
      </div>
    </div>

    <table>
      <thead><tr>
        <th>Descripción</th><th>Cant.</th><th>P. unit.</th>
        ${discrimina ? '<th>IVA</th>' : ''}
        <th>Importe</th>
      </tr></thead>
      <tbody>${filas}${extras}</tbody>
    </table>

    <div class="tot">
      ${discrimina ? `<div>Neto gravado: <strong>${moneda(venta.subtotalNeto)}</strong></div>${pieIva}` : ''}
      <div style="font-size:1.2em">TOTAL <strong>${moneda(venta.total)}</strong></div>
    </div>

    ${esNota && motivo ? `<div class="sub"><strong>Motivo:</strong> ${esc(motivo)}</div>` : ''}

    ${esNota ? '' : bloqueFormaPago(venta, moneda)}

    ${transparencia}

    ${venta.cae ? `<div class="cajaCae">
      ${qr ? `<div class="qr">${qr}</div>` : ''}
      <div>
        <div>CAE N°</div>
        <div class="caeNro">${esc(venta.cae)}</div>
        ${caeVto ? `<div>Vencimiento del CAE: ${esc(caeVto)}</div>` : ''}
      </div>
    </div>` : `<div class="fiscal"><strong>SERVICIO DE ARCA NO DISPONIBLE</strong></div>
    <div class="fiscal">COMPROBANTE PROVISORIO — PENDIENTE DE FACTURACIÓN</div>`}
  `;
}

/**
 * IMPRIME UNA VENTA, y decide sola qué papel es.
 *
 * Existe para que la decisión viva en UN lugar. Hay tres pantallas que sacan
 * el papel de una venta —el cobro, el "Reimprimir" del punto de venta y el
 * detalle del listado— y las tres tienen que llegar al mismo resultado:
 *
 *   con CAE  →  la FACTURA, con su QR fiscal. **Reemplaza** al ticket: si
 *               salieran los dos papeles, el cliente no sabría cuál vale.
 *   sin CAE  →  el ticket interno de siempre (y si la venta quedó pendiente
 *               de facturar, con su leyenda de provisorio).
 *
 * UNA NOTA DE CRÉDITO SIEMPRE VA POR LA PLANTILLA FISCAL, tenga CAE o no: el
 * ticket del POS es el papel de una VENTA —lleva "cómo se pagó" y da un total
 * que entró— y usarlo para una devolución diría exactamente lo contrario de lo
 * que pasó. Sin CAE sale igual, con la leyenda de provisorio.
 *
 * Devuelve `false` si el navegador bloqueó la ventana emergente, igual que
 * `imprimirDocumento`.
 *
 * `ventana`: una abierta en el clic con `abrirVentanaImpresion` (7/10/2026:
 * la nota de crédito espera a ARCA varios segundos antes de tener qué
 * imprimir, y para entonces el navegador ya no lo cuenta como respuesta al
 * clic y la impresión no salía).
 */
export async function imprimirVenta(venta, { moneda, fechaHora, ventana = null }) {
  const { empresa, impresion } = await configImpresion();
  const nro = venta.enLaPc?.codigo ?? `${venta.puntoVenta}-${String(venta.numero ?? '').padStart(8, '0')}`;
  const esNota = String(venta.tipo || '').startsWith('nota_credito');
  /*
   * LA DEVOLUCIÓN DE UN TICKET es una nota de crédito por dentro, pero NO es
   * un comprobante fiscal: no tiene letra, ni CAE, ni "ARCA no disponible".
   * Por la plantilla fiscal saldría con una letra "T" en el recuadro y la
   * leyenda de servicio caído — dos cosas falsas. Sale como el ticket, que es
   * el papel que el cliente ya tiene en la mano, con su referencia y el motivo.
   */
  if (venta.tipo === 'nota_credito_ticket') {
    const o = venta.origen;
    return imprimirDocumento('ticketPos', {
      titulo: `Devolución ${nro}`,
      esTicket: true,
      ventana,
      direccion: venta.sucursalDireccion || '',
      cuerpo: cuerpoTicket(venta, {
        moneda,
        fechaHora,
        leyendaNoFiscal: impresion.leyendaNoFiscal,
        titulo: 'Devolución',
        referencia: o ? `de ${TIPO_TEXTO[o.tipo] || 'Ticket'} ${o.puntoVenta}-${String(o.numero ?? 0).padStart(8, '0')}` : '',
        motivo: String(venta.observaciones || '').split('\n')[0].trim(),
        etiquetaTotal: 'TOTAL DEVUELTO',
      }),
    });
  }
  if (venta.cae || esNota) {
    return imprimirDocumento('facturaVenta', {
      titulo: `${esNota ? 'Nota de crédito' : 'Factura'} ${nro}`,
      cuerpo: await cuerpoFactura(venta, { moneda, fecha: fechaHora, empresa }),
      pie: '',
      direccion: venta.sucursalDireccion || '',
      ventana,
    });
  }
  return imprimirDocumento('ticketPos', {
    titulo: `Ticket ${nro}`,
    esTicket: true,
    ventana,
    direccion: venta.sucursalDireccion || '',
    cuerpo: cuerpoTicket(venta, { moneda, fechaHora, leyendaNoFiscal: impresion.leyendaNoFiscal }),
  });
}

/** El ticket del POS como cuerpo de documento (lo usan cobro y reimpresión). */
export function cuerpoTicket(venta, {
  moneda, fechaHora, leyendaNoFiscal = true,
  /* Lo que cambia entre el ticket y la devolución: el título, la línea que
   * dice de qué ticket viene, el motivo, y cómo se llama el total. */
  titulo = 'Ticket', referencia = '', motivo = '', etiquetaTotal = 'TOTAL',
}) {
  /*
   * EL RENGLÓN COBRA LO QUE SE COBRÓ (30/10/2026). El importe salía de
   * `cantidad × precio × (1 − descuento %)` y la OFERTA —que la venta guarda
   * aparte, como un importe neto que se resta (`ofertaDescuento`)— no entraba:
   * el papel decía el precio de lista y el TOTAL de abajo, el cobrado, no era la
   * suma de sus renglones. Ahora el importe es el `subtotal` guardado (el neto
   * ya con descuento y oferta, el mismo que usa la factura) con su IVA, y abajo
   * del precio unitario va qué se descontó, para que el cliente vea por qué.
   */
  const filas = (venta.items ?? []).map((it) => {
    const { alic, final } = importeRenglon(it);
    const cant = Number(it.cantidad) || 0;
    const pu = Number(it.precioUnitario) || 0;
    const desc = Number(it.descuento) || 0;
    const oferta = Number(it.ofertaDescuento) || 0;
    const kg = it.unidad === 'kg';
    /* Las rebajas con IVA, y la ÚLTIMA se lleva el centavo del redondeo: así
     * «cantidad × precio − rebajas» da exacto el importe del renglón, que es lo
     * que el cliente va a sacar con la calculadora. */
    const unitario = centavos(pu * (1 + alic / 100));
    const lleno = centavos(cant * unitario);
    const rebajas = [];
    if (desc > 0) {
      const nombre = it.descuentoNombre || (Number(it.cuponDescuento) > 0 ? 'Cupón' : 'Descuento');
      const monto = oferta > 0 ? centavos(lleno * (desc / 100)) : centavos(lleno - final);
      rebajas.push({ texto: `${esc(nombre)} ${Number(desc.toFixed(2))}%`, monto });
    }
    if (oferta > 0) {
      rebajas.push({ texto: esc(nombreOferta(it)), monto: centavos(lleno - (rebajas[0]?.monto ?? 0) - final) });
    }
    return `<tr>
      <td>${esc(it.nombre ?? `#${it.productoId}`)}<br /><span class="det">${cant}${kg ? ' kg' : ''} x ${moneda(unitario)}${kg ? '/kg' : ''}</span>${
  rebajas.map((x) => `<br /><span class="det">${x.texto}: −${moneda(x.monto)}</span>`).join('')}</td>
      <td class="n">${moneda(final)}</td>
    </tr>`;
  }).join('');
  /*
   * LOS CARGOS QUE NO SON MERCADERÍA (envío, packaging…) — `venta_extras`.
   *
   * Faltaban, y era un agujero serio: el extra SÍ entra en el total —la cuenta
   * es `productos + extras + IVA` (ver `totalesTicket`)— pero no salía en
   * ningún renglón. El cliente se llevaba un papel con un aceite de $5.198 y un
   * TOTAL de $7.198, sin nada que explicara los $2.000 de diferencia. Imposible
   * de defender en el mostrador, y peor todavía para el arqueo: la caja cerraba
   * bien pero el ticket no lo justificaba.
   *
   * La factura los imprime desde siempre (`cuerpoFactura`); el que los perdía
   * era este papel, que es justo el que se lleva el 90% de los clientes.
   *
   * Van con el precio CON IVA, igual que los renglones de arriba: en el ticket
   * todo se muestra como lo paga el cliente. El `?? 21` es el mismo criterio
   * que usa la factura para un extra viejo sin alícuota cargada.
   */
  const extras = (venta.extras ?? []).map((e) => {
    const final = conIvaRenglon(Number(e.importe) || 0, Number(e.iva ?? 21));
    return `<tr>
      <td>${esc(e.concepto || 'Cargo extra')}</td>
      <td class="n">${moneda(final)}</td>
    </tr>`;
  }).join('');
  /* En la devolución no: los pagos son los de la venta original y el papel
   * diría que se cobró lo que en realidad se devuelve. */
  const pagos = etiquetaTotal === 'TOTAL' ? bloqueFormaPago(venta, moneda) : '';
  const nro = venta.numero != null ? `${esc(venta.puntoVenta)}-${String(venta.numero).padStart(8, '0')}` : '';
  /*
   * ARCA CAÍDO (0073): el ticket provisorio LO DICE, siempre — esta leyenda no
   * se apaga con la configuración, porque es la explicación que el cliente se
   * lleva de por qué no recibió su factura. Cuando la venta se facture desde
   * la pestaña Sin facturar, la reimpresión sale sin esto.
   */
  /* Va AL FINAL del ticket y dice la causa real (0109): "servicio caído"
   * solo si ARCA no respondió. Si ARCA rechazó un dato, decirle al cliente que
   * el servicio estaba caído sería mentirle. */
  const provisorio = venta.facturarPendiente
    ? (venta.facturarPorCaida === false
      ? '<div class="fiscal"><strong>NO SE PUDO FACTURAR</strong></div>'
        + '<div class="fiscal">ARCA NO ACEPTÓ LA FACTURA — SE EMITE CUANDO SE CORRIJA</div>'
      : '<div class="fiscal"><strong>SERVICIO CAÍDO DE ARCA, NO SE PUDO FACTURAR</strong></div>'
        + '<div class="fiscal">LA FACTURA SE EMITE CUANDO ARCA VUELVA</div>')
      + '<div class="fiscal">COMPROBANTE PROVISORIO</div>'
    : '';
  /* La que se hizo sin internet (29/12/2026) todavía no tiene número: se busca por este código en Ventas. */
  const sinInternet = venta.enLaPc?.codigo
    ? `<div class="fiscal"><strong>CÓDIGO ${esc(venta.enLaPc.codigo)}</strong></div>`
      + (venta.enLaPc.factura
        ? '<div class="fiscal">COMPROBANTE PROVISORIO: LA FACTURA SE EMITE CUANDO VUELVA INTERNET</div>' : '')
    : '';
  return `
    <h1>${esc(titulo)} ${nro}</h1>
    <div class="sub">${esc(fechaHora(venta.fecha))}${venta.clienteNombre ? ` · ${esc(venta.clienteNombre)}` : ''}</div>
    ${referencia ? `<div class="sub">${esc(referencia)}</div>` : ''}
    <table><tbody>${filas}${extras}</tbody></table>
    <div class="tot"><strong>${esc(etiquetaTotal)} ${moneda(venta.total)}</strong></div>
    ${motivo ? `<div class="sub"><strong>Motivo:</strong> ${esc(motivo)}</div>` : ''}
    ${pagos}
    ${leyendaNoFiscal ? '<div class="fiscal">DOCUMENTO NO FISCAL</div>' : ''}
    ${provisorio}${sinInternet}
  `;
}
