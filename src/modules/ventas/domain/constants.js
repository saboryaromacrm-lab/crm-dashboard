/**
 * VOCABULARIO DEL CIRCUITO DE VENTA
 * ============================================================================
 * Espejo exacto de los enums del backend (`crm-api/src/db/schema.ts`). Si allá
 * se agrega un valor, se agrega acá: son las dos puntas del mismo contrato.
 *
 * `pill`/`tag` son claves de clase del CSS del módulo — se resuelven con
 * `styles[key]` (ver components/ui.jsx).
 */

/**
 * Condición frente al IVA. Es el campo más importante del cliente: junto con la
 * condición propia de la empresa define la LETRA del comprobante a emitir.
 */
export const CONDICIONES_IVA = {
  responsable_inscripto: { label: 'Responsable Inscripto', corto: 'RI' },
  monotributo: { label: 'Monotributo', corto: 'MT' },
  consumidor_final: { label: 'Consumidor Final', corto: 'CF' },
  exento: { label: 'Exento', corto: 'EX' },
  no_categorizado: { label: 'No categorizado', corto: '—' },
};

/** `largo` 0 = sin validación de longitud. */
export const TIPOS_DOC = {
  cuit: { label: 'CUIT', largo: 11 },
  cuil: { label: 'CUIL', largo: 11 },
  dni: { label: 'DNI', largo: 0 },
  sin_identificar: { label: 'Sin identificar', largo: 0 },
};

export const MEDIOS_PAGO = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  // El cliente le transfiere DIRECTO a un proveedor al que se le debe
  // (Proveedores › Cuentas disponibles). Esa plata nunca entra al banco propio.
  transferencia_proveedor: 'Transf. a proveedor',
  tarjeta_debito: 'Tarjeta de débito',
  tarjeta_credito: 'Tarjeta de crédito',
  cheque: 'Cheque',
  qr: 'QR / billetera',
  otro: 'Otro',
};

/**
 * PARA MOSTRAR LO COBRADO, no para elegir: los medios más la nota de crédito de
 * un cambio (0236), que paga una venta pero no se elige ni se configura. Los
 * selectores siguen con `MEDIOS_PAGO`.
 */
export const MEDIOS_COBRADOS = { ...MEDIOS_PAGO, nota_credito: 'Nota de crédito (cambio)' };

/*
 * ARCA no tiene "nota de crédito" a secas: tiene una POR LETRA, con su código
 * y su numeración propia, y la letra tiene que ser la misma que la de la
 * factura que ajusta. Por eso son tres entradas y no una.
 */
export const TIPOS_VENTA = {
  ticket: { label: 'Ticket', tag: 'tag-venta' },
  factura_a: { label: 'Factura A', tag: 'tag-ingreso' },
  factura_b: { label: 'Factura B', tag: 'tag-ingreso' },
  factura_c: { label: 'Factura C', tag: 'tag-ingreso' },
  nota_credito_a: { label: 'N. crédito A', tag: 'tag-baja' },
  nota_credito_b: { label: 'N. crédito B', tag: 'tag-baja' },
  nota_credito_c: { label: 'N. crédito C', tag: 'tag-baja' },
  /* La devolución de un ticket: resta como una nota de crédito (mismo prefijo,
     `esNotaCredito` la reconoce) pero no es fiscal. */
  nota_credito_ticket: { label: 'Devolución', tag: 'tag-baja' },
  nota_debito_a: { label: 'N. débito A', tag: 'tag-transf' },
  nota_debito_b: { label: 'N. débito B', tag: 'tag-transf' },
  nota_debito_c: { label: 'N. débito C', tag: 'tag-transf' },
};

/** ¿Este comprobante RESTA en vez de sumar? Igual que `esNotaCredito` en la API. */
export const esNotaCredito = (tipo) => String(tipo ?? '').startsWith('nota_credito');

export const ESTADOS_VENTA = {
  borrador: { label: 'Borrador', pill: 'est-pendiente' },
  confirmada: { label: 'Confirmada', pill: 'est-recibida' },
  anulada: { label: 'Anulada', pill: 'est-cancelada' },
  pendiente_cae: { label: 'Pendiente CAE', pill: 'est-revision' },
};

export const ESTADOS_COBRANZA = {
  confirmada: { label: 'Confirmada', pill: 'est-recibida' },
  anulada: { label: 'Anulada', pill: 'est-cancelada' },
};

export const CONDICIONES_PAGO = { contado: 'Contado', cuenta_corriente: 'Cuenta corriente' };

/**
 * Redondeo del precio de góndola. Incluye "al entero" —el caso habitual— que no
 * tiene sentido para el vuelto en efectivo, por eso es una lista aparte.
 */
export const OPCIONES_REDONDEO_PRECIO = [
  { valor: 0, label: 'Sin redondeo (con centavos)' },
  { valor: 1, label: 'Al entero ($1)' },
  { valor: 10, label: 'A $10' },
  { valor: 50, label: 'A $50' },
  { valor: 100, label: 'A $100' },
];

/**
 * Mecánicas de oferta. `campos` es lo que el formulario muestra para cada una
 * (espejo de la validación del backend: la respuesta a "qué usa este tipo" es
 * un dato, no dos ifs en dos lados). `alcance` = necesita elegir a qué
 * artículos les toca.
 */
export const TIPOS_OFERTA = {
  porcentaje: {
    label: 'Descuento %', campos: ['porcentaje'], alcance: true,
    ayuda: 'Un porcentaje directo sobre los artículos del alcance.',
  },
  precio_fijo: {
    label: 'Precio de oferta', campos: ['precio'], alcance: true,
    ayuda: 'El artículo pasa a valer este precio (final, con IVA). Si es más caro que el actual, no se aplica.',
  },
  nxm: {
    label: 'Llevá N, pagá M (3×2)', campos: ['lleva', 'paga'], alcance: true,
    ayuda: 'Cada N unidades del mismo artículo, se cobran M. Se aplica sola: se mide en cantidades.',
  },
  segunda_unidad: {
    label: '2ª unidad con descuento', campos: ['porcentaje'], alcance: true,
    ayuda: 'Cada par del mismo artículo, la segunda unidad lleva este descuento.',
  },
  pack: {
    label: 'Pack: N por $X', campos: ['lleva', 'precio'], alcance: true,
    ayuda: 'N unidades del mismo artículo a un precio de conjunto (final, con IVA).',
  },
  combo: {
    label: 'Combo de productos', campos: ['precio'], alcance: false,
    ayuda: 'Productos DISTINTOS que juntos valen un precio de conjunto. Las unidades del combo no cuentan para otras promos.',
  },
  cantidad: {
    label: 'Promo por cantidad (desde N, mezclando sabores)', campos: ['lleva'], alcance: true,
    ayuda: 'Desde N unidades del grupo (se suman distintos sabores), un precio entre el minorista y el mayorista. Solo en la lista minorista.',
  },
  ticket: {
    label: '% al total del ticket', campos: ['porcentaje', 'montoMinimo'], alcance: false,
    ayuda: 'Desde un monto de compra, un % a todo el ticket. Se SUGIERE en la caja (nunca sola) y puede exigir medio de pago.',
  },
};

/** Texto comparable: sin mayúsculas ni acentos. Para los buscadores de los paneles. */
export function norm(v) {
  return (v || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

/** Nº de comprobante con el formato de plaza: 0001-00000123. */
export function nroComprobante(doc) {
  if (!doc) return '—';
  return `${doc.puntoVenta || '0001'}-${String(doc.numero ?? 0).padStart(8, '0')}`;
}

/**
 * Teléfono en formato WhatsApp: `549` + área + abonado, sin símbolos.
 *
 * Contempla lo que la gente escribe de verdad: con o sin `+54`, con el `0` de
 * larga distancia y con el viejo `15` del celular (0370 15 4621563). Ningún
 * código de área argentino empieza con 9, así que un 9 adelante solo puede ser
 * el de celular — se saca para no duplicarlo al rearmar.
 *
 * Devuelve '' si no llega a un número argentino completo (área + abonado = 10
 * dígitos): mejor sin link que con un link que abre un chat inexistente.
 */
/** «370 412-3456»: un teléfono de 10 dígitos como se lee (si no tiene 10, tal cual). */
export const telLegible = (w) => (/^\d{10}$/.test(w) ? `${w.slice(0, 3)} ${w.slice(3, 6)}-${w.slice(6)}` : w);

export function telefonoWa(tel) {
  let d = String(tel ?? '').replace(/\D/g, '');
  if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.startsWith('9')) d = d.slice(1);
  d = d.replace(/^(\d{2,4})15(\d{6,8})$/, '$1$2');
  return d.length === 10 ? `549${d}` : '';
}

/**
 * La dirección de entrega que dejó el cliente en el checkout del sitio (viaja
 * en `webCliente`, solo con envío): "Calle 123, Barrio (referencia)". Vacío si
 * es retiro o si la orden es de antes de que el sitio la pidiera. Con el
 * barrio que salió del mapa (0185): "… · B° Independencia".
 */
export function direccionOrden(p) {
  const wc = p?.webCliente ?? {};
  const calle = String(wc.direccion ?? '').trim();
  const localidad = String(wc.localidad ?? '').trim();
  const referencia = String(wc.referencia ?? '').trim();
  const barrio = String(wc.barrio ?? '').trim();
  const base = [calle, localidad].filter(Boolean).join(', ');
  if (!base) return '';
  return `${referencia ? `${base} (${referencia})` : base}${barrio ? ` · B° ${barrio}` : ''}`;
}

/**
 * EL ENVÍO DE UNA ORDEN DEL SITIO (0185): lo que se le cobra al cliente por
 * recibir en casa. 0 = gratis; null = no tiene costo cargado (se coordina).
 * Las minoristas de antes del 0185 solo traían la marca de «gratis».
 */
export function envioOrden(p) {
  const wc = p?.webCliente ?? {};
  return typeof wc.envio === 'number' ? wc.envio : wc.envioGratis ? 0 : null;
}

/** Lo que paga el cliente: la mercadería (con el descuento del barrio, si hubo) más el envío. */
export const totalConEnvio = (p) => (Number(p?.total) || 0) + (envioOrden(p) || 0);

/**
 * DE DÓNDE VINO UN PEDIDO (25/10/2026): cotizado en el POS o de cada tienda
 * online. Los pedidos web anteriores a la tienda minorista (0173) no tienen
 * `modoTienda`: eran mayoristas.
 */
export const ORIGENES_PEDIDO = {
  pos: { label: 'POS', icono: '🧾' },
  minorista: { label: 'Tienda minorista', icono: '🛒' },
  mayorista: { label: 'Tienda mayorista', icono: '🏪' },
};
/**
 * Cómo se entrega un pedido. El cadete y la camioneta son envío a domicilio;
 * `camioneta` es el id interno y se lee «Envío sin costo», como en la tienda (4/10/2026).
 */
export const ENTREGAS = { retiro: 'Retiro en local', cadete: 'Cadete', camioneta: 'Envío sin costo' };
export const esEnvio = (entrega) => entrega === 'cadete' || entrega === 'camioneta';

export const origenPedido = (p) => (p.origen === 'web' ? (p.modoTienda === 'minorista' ? 'minorista' : 'mayorista') : 'pos');

/** El punto que marcó el cliente en el mapa, para el cadete. Vacío si no marcó. */
export function mapaOrden(p) {
  const u = p?.webCliente?.ubicacion;
  return u ? `https://www.google.com/maps/search/?api=1&query=${u.lat},${u.lng}` : '';
}

/** Documento legible: "CUIT 30-71234567-8". Vacío → guion. */
export function docLegible(cliente) {
  if (!cliente?.numeroDoc) return '—';
  const t = TIPOS_DOC[cliente.tipoDoc]?.label || '';
  const n = cliente.numeroDoc;
  const fmt = n.length === 11 ? `${n.slice(0, 2)}-${n.slice(2, 10)}-${n.slice(10)}` : n;
  return `${t} ${fmt}`.trim();
}

/**
 * Por qué un renglón terminó con la lista que tiene. Es lo que hace explicable
 * el precio: el cajero ve el motivo sin tener que preguntar.
 *
 * `auto` marca la distinción que sostiene todo el motor: los orígenes que se
 * miden sobre CANTIDADES son estables (12 unidades siguen siendo 12 aunque
 * cambie el precio) y por eso se aplican solos. El de MONTO se mide sobre
 * precios, y como aplicar el beneficio baja el total, auto-aplicarlo podría
 * dejar el ticket por debajo del umbral y revertirse en un ciclo — por eso se
 * sugiere y se aplica con un clic.
 */
export const ORIGEN_LISTA = {
  base: {
    label: 'Mostrador', corto: 'Piso', pill: 'est-pendiente',
    ayuda: 'El precio de siempre: la caja cobra minorista hasta que se acepte el aviso de mayorista.',
  },
  cliente: {
    label: 'Lista del cliente', corto: 'Cliente', pill: 'est-recibida',
    ayuda: 'El cliente tiene esta lista asignada. Se aplicó al aceptar el aviso.',
  },
  auto: {
    label: 'Por cantidad del producto', corto: 'Cantidad', pill: 'est-recibida',
    ayuda: 'El ticket llegó al mínimo de unidades que pide esta lista (en la ESPECIAL X3 se suman los sabores de la misma marca y el mismo precio).',
  },
  marca: {
    label: 'Por regla de marca', corto: 'Marca', pill: 'est-recibida',
    ayuda: 'Se juntaron las unidades surtidas que pide la regla de esa marca.',
  },
  bulto: {
    label: 'Por bulto cerrado', corto: 'Bulto', pill: 'est-recibida',
    ayuda: 'El ticket lleva la caja cerrada del producto: abre su primera lista mayorista aunque no llegue al monto.',
  },
  monto: {
    label: 'Por monto de compra', corto: 'Monto', pill: 'est-revision',
    ayuda: 'El total a precio de mostrador superó el mínimo de compra mayorista.',
  },
  manual: {
    label: 'Elegida a mano', corto: 'Manual', pill: 'est-revision',
    ayuda: 'La eligió una persona. El automático no se la pisa.',
  },
  presupuesto: {
    label: 'Precio del presupuesto', corto: 'Presupuesto', pill: 'est-recibida',
    ayuda: 'El precio con el que se cotizó en el presupuesto confirmado.',
  },
};
