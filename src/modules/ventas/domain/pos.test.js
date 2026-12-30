/**
 * La aritmética del ticket del POS: lo que la cajera ve y lo que se cobra.
 * Mismo criterio que el backend — por eso vale la pena fijarlo con números.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agruparDescuentos, buscarEnCatalogo, descuentosDisponibles, descuentosParaApi, bultoAbajo, bultoArriba, bultoDeFila, calcularRenglon, cambioDeDescuento, descuentosConMedio, mediosDeDescuento, mediosPermitidos, desgloseBulto,
  empujonMayorista, esPaquete, listasEspeciales, porBulto, textoBulto, ticketSinMayorista, totalesTicket,
  unidadesDeLista, ticketDesdeBorrador, ticketReducer, ticketInicial, ofertasConMedio, faltaPorMedios,
} from './pos.js';
import { restriccionMayorista, sugerenciaMayorista, contextoResolucion } from './listas.js';
import { valeElDia } from './ofertas.js';

test('cantidad: lo que se vende por unidad va entero; el granel suelto admite decimales', () => {
  const base = { precioUnitario: 100, precioLista: 100, descuento: 0, ofertaDescuento: 0, iva: 21 };
  let t = {
    ...ticketInicial,
    renglones: [
      { ...base, uid: 1, key: 'p1', productoId: 1, fraccionable: false, cantidad: 1 },
      { ...base, uid: 2, key: 'p2', productoId: 2, fraccionable: true, cantidad: 1 },
    ],
  };
  t = ticketReducer(t, { tipo: 'cantidad', uid: 1, valor: '2.7' });
  t = ticketReducer(t, { tipo: 'cantidad', uid: 2, valor: '2.7' });
  assert.equal(t.renglones.find((r) => r.uid === 1).cantidad, 2, 'por unidad: se descarta el decimal');
  assert.equal(t.renglones.find((r) => r.uid === 2).cantidad, 2.7, 'granel suelto: se respeta');
});

test('ticketDesdeBorrador: un recargo de cuotas que quedó de un cobro fallido no se levanta como cargo', () => {
  const t = ticketDesdeBorrador({
    items: [],
    extras: [
      { concepto: 'Envío', importe: 1000, iva: 21 },
      { concepto: 'Recargo 3 cuotas (20%)', importe: 111.74, iva: 21 },
      { concepto: 'Recargo 1 cuota (10%)', importe: 50, iva: 21 },
    ],
  }, []);
  assert.deepEqual(t.extras.map((e) => e.concepto), ['Envío']);
});

test('calcularRenglon: bruto → descuento % → oferta (importe) → IVA', () => {
  const c = calcularRenglon({ cantidad: 3, precioUnitario: 1000, descuento: 10, ofertaDescuento: 200, iva: 21 });
  assert.equal(c.bruto, 3000);
  assert.equal(c.oferta, 200);
  assert.equal(c.neto, 2500, '3000 − 10% = 2700, − 200 de oferta');
  assert.equal(c.iva, 525, '21% sobre lo que se cobra');
  assert.equal(c.total, 3025);
});

test('calcularRenglon: la oferta nunca deja el renglón en negativo', () => {
  const c = calcularRenglon({ cantidad: 1, precioUnitario: 100, descuento: 0, ofertaDescuento: 500, iva: 21 });
  assert.equal(c.oferta, 100, 'se topea en el neto');
  assert.equal(c.neto, 0);
  assert.equal(c.total, 0);
});

test('calcularRenglon: datos sucios cuentan como 0', () => {
  const c = calcularRenglon({ cantidad: 'x', precioUnitario: null, iva: undefined });
  assert.deepEqual(c, { bruto: 0, oferta: 0, neto: 0, iva: 0, total: 0 });
});

test('totalesTicket: suma renglones y extras con su propia alícuota', () => {
  const t = totalesTicket(
    [
      { cantidad: 2, precioUnitario: 1000, descuento: 0, iva: 21 },
      { cantidad: 1, precioUnitario: 500, descuento: 20, ofertaDescuento: 50, iva: 10.5 },
    ],
    [{ importe: 300, iva: 21 }],
  );
  assert.equal(t.bruto, 2500);
  assert.equal(t.descuento, 150, '100 del 20% + 50 de la oferta');
  assert.equal(t.ahorro, 50, 'solo lo que ahorraron las ofertas');
  assert.equal(t.extras, 300);
  assert.equal(t.neto, 2650, '2000 + 350 + 300 de envío');
  assert.equal(t.iva, 519.75, '420 + 36,75 + 63');
  assert.equal(t.total, 3169.75);
  assert.equal(t.renglones, 2);
  assert.equal(t.unidades, 3);
});

test('totalesTicket: vacío es todo cero', () => {
  const t = totalesTicket([]);
  assert.equal(t.total, 0);
  assert.equal(t.renglones, 0);
});

/* ==================================================================== *
 * El bulto en el buscador (18/9/2026)
 * ==================================================================== */

/** Gaseosa que se vende suelta y en caja de 12 (Mayorista), con su EAN propio. */
const CATALOGO = [
  {
    key: 'p1', nombre: 'Gaseosa Cola 2,25 L', marca: 'Cola', detalle: 'Unidad', unidad: 'u',
    codigoBarras: '7790001', stock: 30, precio: 1000, precioFinal: 1210,
    precios: [
      { listaId: 1, precio: 1000, precioFinal: 1210, unidades: 1, unidadesMinimas: 0 },
      { listaId: 2, precio: 800, precioFinal: 968, unidades: 12, unidadesMinimas: 12 },
    ],
    formatosVenta: [{ listaId: 2, codigoBarras: '17790001', unidades: 12, precioFormato: 11616 }],
  },
  {
    key: 'p2', nombre: 'Yerba Suelta', marca: 'Nativa', detalle: 'Unidad', unidad: 'u',
    codigoBarras: '7790002', stock: 5, precio: 500, precioFinal: 605,
    precios: [{ listaId: 1, precio: 500, precioFinal: 605, unidades: 1, unidadesMinimas: 0 }],
    formatosVenta: [],
  },
];

test('buscarEnCatalogo: por nombre sale UNA fila por producto, sin sus listas', () => {
  const r = buscarEnCatalogo(CATALOGO, 'gaseosa');
  assert.equal(r.length, 1, 'el mismo artículo repetido por lista tapa a los demás productos');
  assert.equal(r[0].key, 'p1');
  assert.equal(r[0]._bulto, undefined, 'el precio se elige después, en el renglón del ticket');
});

test('buscarEnCatalogo: dos productos distintos siguen siendo dos filas', () => {
  const r = buscarEnCatalogo(CATALOGO, 'a');
  assert.deepEqual(r.map((x) => x.key), ['p1', 'p2']);
});

test('buscarEnCatalogo: escanear el EAN del artículo lo agrega suelto', () => {
  const r = buscarEnCatalogo(CATALOGO, '7790001');
  assert.equal(r.length, 1);
  assert.equal(r[0]._escaneoUnidades, undefined, 'una botella es una botella');
});

test('buscarEnCatalogo: escanear el EAN de la CAJA carga las 12 y lo dice', () => {
  const r = buscarEnCatalogo(CATALOGO, '17790001');
  assert.equal(r.length, 1, 'un escaneo resuelve en un solo resultado');
  assert.equal(r[0]._escaneoUnidades, 12);
  assert.equal(r[0]._escaneoListaId, 2, 'llevarse la caja ES elegir el precio mayorista');
  assert.deepEqual(
    r[0]._bulto, { unidades: 12, precioFormato: 11616 },
    'antes la fila decía "Unidad $1.210" mientras cargaba 12 al precio mayorista',
  );
});

test('buscarEnCatalogo: el límite cuenta productos', () => {
  const muchos = Array.from({ length: 5 }, (_, n) => ({
    ...CATALOGO[0], key: `p${n + 10}`, nombre: `Gaseosa ${n}`,
  }));
  assert.equal(buscarEnCatalogo(muchos, 'gaseosa', 3).length, 3);
});

/* ==================================================================== *
 * "Vende por 12" también vale en la caja (18/9/2026)
 * ==================================================================== */

test('porBulto: elegir una lista de a 12 nunca deja media caja', () => {
  assert.equal(porBulto(1, 12), 12, 'una sola al precio de la caja es regalar la diferencia');
  assert.equal(porBulto(0, 12), 12);
  assert.equal(porBulto(12, 12), 12, 'lo que ya es un bulto justo no se toca');
  assert.equal(porBulto(24, 12), 24);
  assert.equal(porBulto(15, 12), 24, 'sube al múltiplo de arriba: 15 no es una cantidad que sepa vender');
  assert.equal(porBulto(13, 12), 24);
});

test('porBulto: una lista que vende suelto no toca la cantidad', () => {
  assert.equal(porBulto(5, 1), 5);
  assert.equal(porBulto(5, 0), 5, 'dato sucio = suelto');
  assert.equal(porBulto(0.5, 1), 0.5, 'el granel conserva sus decimales');
});

test('unidadesDeLista: saca el "vende por" de la lista puesta', () => {
  const precios = [
    { listaId: 1, precio: 1500, unidades: 1 },
    { listaId: 2, precio: 800, unidades: 12 },
  ];
  assert.equal(unidadesDeLista(precios, 2), 12);
  assert.equal(unidadesDeLista(precios, 1), 1);
  assert.equal(unidadesDeLista(precios, 99), 1, 'lista que el artículo no tiene: suelto');
  assert.equal(unidadesDeLista(undefined, 2), 1, 'sin formato cargado: suelto');
});

/* ==================================================================== *
 * El empujón al mayorista (18/9/2026)
 * ==================================================================== */

const CAT = { montoMayorista: { monto: 100000, modalidadId: 2, modalidad: 'Mayorista' } };

test('empujonMayorista: aparece pasada la mitad y dice cuánto falta', () => {
  const e = empujonMayorista(60000, CAT);
  assert.equal(e.falta, 40000);
  assert.equal(e.modalidad, 'Mayorista');
  assert.equal(e.avance, 0.6);
});

test('empujonMayorista: callado antes de la mitad', () => {
  assert.equal(empujonMayorista(49999, CAT), null, '"te falta el 80%" no empuja a nadie');
  assert.notEqual(empujonMayorista(50000, CAT), null, 'justo en la mitad ya habla');
});

test('empujonMayorista: callado al llegar — ahí manda la sugerencia', () => {
  assert.equal(empujonMayorista(100000, CAT), null);
  assert.equal(empujonMayorista(150000, CAT), null);
});

test('empujonMayorista: sin umbral configurado no molesta', () => {
  assert.equal(empujonMayorista(60000, { montoMayorista: null }), null);
  assert.equal(empujonMayorista(60000, {}), null);
  assert.equal(empujonMayorista(60000, undefined), null);
  assert.equal(empujonMayorista(60000, { montoMayorista: { monto: 0 } }), null);
});

test('empujonMayorista: el ticket vacío no muestra nada', () => {
  assert.equal(empujonMayorista(0, CAT), null);
  assert.equal(empujonMayorista(null, CAT), null);
});

/* ==================================================================== *
 * EL BULTO DEL RENGLÓN (21/9/2026)
 * ==================================================================== */

test('el bulto de la lista gana, y es obligatorio', () => {
  const r = { fraccionable: false, unidadesPorBulto: 10 };
  assert.deepEqual(bultoDeFila(r, 16), { unidades: 16, exigido: true });
});

test('sin bulto de lista manda el de la ficha, y NO es obligatorio', () => {
  // Mostrador: vender 5 sueltos de una caja de 10 es normal, no se avisa nada.
  assert.deepEqual(bultoDeFila({ fraccionable: false, unidadesPorBulto: 10 }, 1), { unidades: 10, exigido: false });
});

test('sin ninguno de los dos, no hay bulto', () => {
  assert.deepEqual(bultoDeFila({ fraccionable: false, unidadesPorBulto: 1 }, 1), { unidades: 0, exigido: false });
  assert.deepEqual(bultoDeFila({ fraccionable: false }, 1), { unidades: 0, exigido: false });
});

test('el granel no tiene bulto: se vende por kg', () => {
  assert.deepEqual(bultoDeFila({ fraccionable: true, unidadesPorBulto: 10 }, 16), { unidades: 0, exigido: false });
});

test('el desglose parte la cantidad en bultos y sueltos', () => {
  assert.deepEqual(desgloseBulto(32, 16), { bultos: 2, sueltas: 0, exacto: true });
  assert.deepEqual(desgloseBulto(37, 16), { bultos: 2, sueltas: 5, exacto: false });
  assert.deepEqual(desgloseBulto(5, 16), { bultos: 0, sueltas: 5, exacto: false });
  assert.deepEqual(desgloseBulto(16, 16), { bultos: 1, sueltas: 0, exacto: true });
  // Cantidad 0: no es "exacto" — no hay nada cargado todavía.
  assert.deepEqual(desgloseBulto(0, 16), { bultos: 0, sueltas: 0, exacto: false });
  // Sin bulto, todo es suelto.
  assert.deepEqual(desgloseBulto(7, 1), { bultos: 0, sueltas: 7, exacto: false });
});

test('el texto dice la cantidad como la lee el cajero', () => {
  assert.equal(textoBulto(32, 16), '2 × bulto de 16');
  assert.equal(textoBulto(37, 16), '2 bultos + 5 u');
  assert.equal(textoBulto(21, 16), '1 bulto + 5 u');
  assert.equal(textoBulto(5, 16), '5 u · bulto de 16');
  // Miles con punto, como en el resto de la caja.
  assert.equal(textoBulto(16000, 16), '1.000 × bulto de 16');
});

test('el + va al bulto redondo de arriba (el primero da un bulto justo, no 17)', () => {
  assert.equal(bultoArriba(1, 16), 16);
  assert.equal(bultoArriba(16, 16), 32);
  assert.equal(bultoArriba(37, 16), 48);
  assert.equal(bultoArriba(0, 16), 16);
  assert.equal(bultoArriba(5, 1), 5);   // sin bulto no mueve nada
});

test('el − va al bulto redondo de abajo y nunca borra la cantidad', () => {
  assert.equal(bultoAbajo(37, 16), 32);
  assert.equal(bultoAbajo(32, 16), 16);
  assert.equal(bultoAbajo(17, 16), 16);
  // Piso en un bulto: bajar a 0 vaciaría un renglón cargado sin que nadie lo pida.
  assert.equal(bultoAbajo(16, 16), 16);
  assert.equal(bultoAbajo(3, 16), 16);
});

/* ------------------------------------------------------------------ *
 * Mayorista por aviso (1/10/2026): el ticket arranca minorista, el
 * cajero acepta, el que deja de cumplir vuelve solo, y "volver a
 * minorista" suelta también lo fijado a mano.
 * ------------------------------------------------------------------ */
test('mayorista por aviso: minorista por defecto → aceptar → deja de cumplir → vuelve', () => {
  const catalogo = {
    listas: [
      { listaId: 1, modalidadId: 10, esBase: true, etiqueta: 'Minorista 1' },
      { listaId: 2, modalidadId: 20, esBase: false, etiqueta: 'Mayorista 1' },
    ],
    reglasMarca: [],
    mayorista: { modalidadId: 20, modalidad: 'Mayorista', mediosPago: ['efectivo', 'transferencia'], porBulto: true },
  };
  const precios = new Map([['p5', [{ listaId: 2, precio: 90 }, { listaId: 1, precio: 100 }]]]);
  const item = { key: 'p5', productoId: 5, nombre: 'Coca 2L', unidadesPorBulto: 12, iva: 21, precio: 100, stock: 50 };
  let e = ticketReducer({ ...ticketInicial, ctx: { ...ticketInicial.ctx, catalogo, precios } }, { tipo: 'agregar', item, cantidad: 12 });
  assert.equal(e.renglones[0].listaId, 1, 'un bulto cerrado, pero arranca minorista');

  e = ticketReducer(e, { tipo: 'mayorista', aplicar: true });
  assert.equal(e.renglones[0].listaId, 2);
  assert.equal(e.renglones[0].listaOrigen, 'bulto');

  e = ticketReducer(e, { tipo: 'cantidad', uid: e.renglones[0].uid, valor: 10 });
  assert.equal(e.renglones[0].listaId, 1, 'sacaron 2: vuelve solo a minorista');
  e = ticketReducer(e, { tipo: 'cantidad', uid: e.renglones[0].uid, valor: 12 });
  assert.equal(e.renglones[0].listaId, 2, 'el aviso sigue aceptado: vuelve a entrar');

  e = ticketReducer(e, { tipo: 'lista', uid: e.renglones[0].uid, lista: { listaId: 2, etiqueta: 'Mayorista 1' }, precio: 90 });
  assert.equal(e.renglones[0].listaManual, true);
  e = ticketReducer(e, { tipo: 'mayorista', aplicar: false });
  assert.equal(e.renglones[0].listaId, 1, 'volver a minorista suelta también lo fijado a mano');
  assert.equal(e.mayoristaAplicado, false);
});

test('mayorista por aviso: al retomar un ticket, el origen de una puerta lo deja aceptado', () => {
  const e = ticketReducer(ticketInicial, {
    tipo: 'cargar', renglones: [{ uid: 1, key: 'x', productoId: 1, cantidad: 12, listaOrigen: 'bulto' }], extras: [], uid: 2,
  });
  assert.equal(e.mayoristaAplicado, true);
  const m = ticketReducer(ticketInicial, {
    tipo: 'cargar', renglones: [{ uid: 1, key: 'x', productoId: 1, cantidad: 1, listaOrigen: 'manual' }], extras: [], uid: 2,
  });
  assert.equal(m.mayoristaAplicado, false, 'lo elegido a mano no es aceptar el aviso');
});

test('ticketDesdeBorrador: el renglón de un presupuesto queda fijo con su precio cotizado', () => {
  const { renglones } = ticketDesdeBorrador({
    items: [
      { id: 1, productoId: 1, cantidad: 3, listaId: 2, listaOrigen: 'presupuesto', precioLista: 80, precioUnitario: 80, iva: 21, descuento: 0 },
      { id: 2, productoId: 2, cantidad: 1, listaId: 1, listaOrigen: 'base', precioLista: 100, precioUnitario: 100, iva: 21, descuento: 0 },
    ],
  }, []);
  assert.equal(renglones[0].listaManual, true, 'el motor no lo recotiza');
  assert.equal(renglones[1].listaManual, false);
});

test('descuentosConMedio: solo los que ganaron en un renglón y piden un medio', () => {
  const ctx = { descuentos: [
    { id: 1, nombre: 'Dcto empleado efect', medioPago: 'efectivo', listaId: 10 },
    { id: 2, nombre: 'Jubilados', medioPago: null, listaId: 10 },
    { id: 3, nombre: 'Tapado', medioPago: 'transferencia', listaId: 20 },
  ] };
  const renglones = [{ descuentoId: 1 }, { descuentoId: 2 }, { descuentoId: null }];
  assert.deepEqual(descuentosConMedio({ renglones, ctx }), [{ id: 1, nombre: 'Dcto empleado efect', medios: ['efectivo'] }]);
  // Puesto pero tapado (ningún renglón lo lleva): no condiciona el cobro.
  assert.deepEqual(descuentosConMedio({ renglones: [{ descuentoId: null }], ctx }), []);
  assert.deepEqual(descuentosConMedio({ renglones: [], ctx: {} }), []);
});

test('0208: un descuento con varios medios y los medios que quedan para cobrar', () => {
  const ctx = { descuentos: [
    { id: 1, nombre: 'SiClub', mediosPago: 'efectivo,transferencia', medioPago: null, listaId: 10 },
    { id: 2, nombre: 'Solo efectivo', mediosPago: 'efectivo', medioPago: 'efectivo', listaId: 20 },
    { id: 3, nombre: 'Solo débito', mediosPago: 'tarjeta_debito', listaId: 30 },
  ] };
  assert.deepEqual(mediosDeDescuento(ctx.descuentos[0]), ['efectivo', 'transferencia']);
  assert.deepEqual(mediosDeDescuento({ mediosPago: '', medioPago: 'qr' }), ['qr'], 'fila de antes: el medio viejo');
  assert.deepEqual(mediosDeDescuento({ mediosPago: '' }), []);

  const uno = descuentosConMedio({ renglones: [{ descuentoId: 1 }], ctx });
  assert.deepEqual(uno, [{ id: 1, nombre: 'SiClub', medios: ['efectivo', 'transferencia'] }]);
  assert.deepEqual(mediosPermitidos(uno), ['efectivo', 'transferencia']);
  // dos descuentos: vale lo que está en los dos
  assert.deepEqual(mediosPermitidos(descuentosConMedio({ renglones: [{ descuentoId: 1 }, { descuentoId: 2 }], ctx })), ['efectivo']);
  // ninguno en común: choque
  assert.deepEqual(mediosPermitidos(descuentosConMedio({ renglones: [{ descuentoId: 1 }, { descuentoId: 3 }], ctx })), []);
  assert.equal(mediosPermitidos([]), null);
});

test('cambioDeDescuento: del general al de efectivo y de vuelta, solo si el otro gana', () => {
  const catalogo = { listas: [{ listaId: 1, modalidadId: 10, esBase: true, etiqueta: 'Minorista 1' }], reglasMarca: [] };
  const precios = new Map([['p5', [{ listaId: 1, precio: 100 }]]]);
  const descuentos = [
    { id: 1, nombre: 'Empleados', porcentaje: 10, listaId: 1, medioPago: null, activo: true, efectivoDeId: null },
    { id: 2, nombre: 'Empleados (efectivo)', porcentaje: 15, listaId: 1, medioPago: 'efectivo', activo: true, efectivoDeId: 1 },
  ];
  const item = { key: 'p5', productoId: 5, nombre: 'Coca 2L', iva: 21, precio: 100, stock: 50 };
  let e = ticketReducer({ ...ticketInicial, ctx: { ...ticketInicial.ctx, catalogo, precios, descuentos } }, { tipo: 'agregar', item, cantidad: 1 });
  e = ticketReducer(e, { tipo: 'descuentos', ids: [1] });
  const a = cambioDeDescuento(e);
  assert.equal(a.haciaEfectivo, true);
  assert.deepEqual(a.ids, [2]);
  assert.equal(a.total, totalesTicket(ticketReducer(e, { tipo: 'descuentos', ids: [2] }).renglones).total);
  assert.ok(a.total < totalesTicket(e.renglones).total, 'en efectivo sale menos');

  const b = cambioDeDescuento(ticketReducer(e, { tipo: 'descuentos', ids: [2] }));
  assert.equal(b.haciaEfectivo, false);
  assert.deepEqual(b.ids, [1]);

  // La pareja vencida, desactivada o que pide admin: no se ofrece.
  const conOtro = (cambios) => ({ ...e, ctx: { ...e.ctx, descuentos: [descuentos[0], { ...descuentos[1], ...cambios }] } });
  assert.equal(cambioDeDescuento(conOtro({ vence: '2020-01-01T00:00:00Z' })), null);
  assert.equal(cambioDeDescuento(conOtro({ activo: false })), null);
  assert.equal(cambioDeDescuento(conOtro({ requiereAdmin: true })), null);
  assert.ok(cambioDeDescuento(conOtro({ requiereAdmin: true }), { esAdmin: true }));
  // Un descuento sin pareja: nada que ofrecer.
  assert.equal(cambioDeDescuento({ ...e, ctx: { ...e.ctx, descuentos: [descuentos[0]] } }), null);
});

test('agruparDescuentos: el general con su «(efectivo)» adentro, los demás solos', () => {
  const ops = [
    { id: 1, nombre: 'Empleados', efectivoDeId: null },
    { id: 2, nombre: 'Empleados (efectivo)', efectivoDeId: 1 },
    { id: 3, nombre: 'Jubilados', efectivoDeId: null },
    { id: 5, nombre: 'Huérfano (efectivo)', efectivoDeId: 4 },
  ];
  const g = agruparDescuentos(ops);
  assert.deepEqual(g.map((x) => [x.d.id, x.pareja?.id ?? null]), [[1, 2], [3, null], [5, null]]);
});

test('descuentosDisponibles: el general y su «(efectivo)» se cambian entre sí; otro de la misma lista sigue bloqueado', () => {
  const catalogo = { listas: [{ listaId: 1, modalidadId: 10, esBase: true, etiqueta: 'Minorista 1' }], reglasMarca: [] };
  const precios = new Map([['p5', [{ listaId: 1, precio: 100 }]]]);
  const descuentos = [
    { id: 1, nombre: 'Empleados', porcentaje: 5, listaId: 1, activo: true, efectivoDeId: null },
    { id: 2, nombre: 'Empleados (efectivo)', porcentaje: 10, listaId: 1, medioPago: 'efectivo', activo: true, efectivoDeId: 1 },
    { id: 3, nombre: 'Jubilados', porcentaje: 8, listaId: 1, activo: true, efectivoDeId: null },
  ];
  const item = { key: 'p5', productoId: 5, nombre: 'Coca 2L', iva: 21, precio: 100, stock: 50 };
  let e = ticketReducer({ ...ticketInicial, ctx: { ...ticketInicial.ctx, catalogo, precios, descuentos } }, { tipo: 'agregar', item, cantidad: 1 });
  e = ticketReducer(e, { tipo: 'descuentos', ids: [2] });
  const d = descuentosDisponibles(e);
  assert.equal(d.find((x) => x.id === 1).aplicable, true, 'el general del mismo descuento se puede elegir');
  assert.equal(d.find((x) => x.id === 3).aplicable, false, 'otro descuento de la misma lista, no');
});

test('descuentos con días (24/10/2026): otro día se ve con el motivo, no descuenta y no viaja a la API', () => {
  const catalogo = { listas: [{ listaId: 1, modalidadId: 10, esBase: true, etiqueta: 'Minorista 1' }], reglasMarca: [] };
  const precios = new Map([['p5', [{ listaId: 1, precio: 100 }]]]);
  const miercoles = new Date(2026, 9, 21, 12).toISOString();
  const jueves = new Date(2026, 9, 22, 12).toISOString();
  const descuentos = [{ id: 7, nombre: 'Miércoles', porcentaje: 10, listaId: 1, activo: true, efectivoDeId: null, dias: '0010000' }];
  const item = { key: 'p5', productoId: 5, nombre: 'Coca 2L', iva: 21, precio: 100, stock: 50 };
  const armar = (ahora) => {
    const e = ticketReducer({ ...ticketInicial, ctx: { ...ticketInicial.ctx, catalogo, precios, descuentos, ahora } }, { tipo: 'agregar', item, cantidad: 1 });
    return ticketReducer(e, { tipo: 'descuentos', ids: [7] });
  };
  const mie = armar(miercoles);
  assert.equal(descuentosDisponibles(mie)[0].motivo, '');
  assert.deepEqual(descuentosParaApi(mie), [7]);
  const jue = armar(jueves);
  assert.equal(descuentosDisponibles(jue)[0].motivo, 'Hoy no: es solo los miércoles');
  assert.deepEqual(descuentosParaApi(jue), [], 'no viaja: el servidor lo rechazaría');
  assert.equal(valeElDia('', new Date(jueves)), true, 'sin días = todos');
});

test('esPaquete: solo el paquete de un granel se le pide a fraccionado (0170)', () => {
  assert.equal(esPaquete({ presentacionId: 21, tipo: 'granel' }), true);
  assert.equal(esPaquete({ presentacionId: null, tipo: 'granel' }), false, 'el granel madre no: ningún granel se vende suelto');
  assert.equal(esPaquete({ presentacionId: null, tipo: 'entero' }), false);
  assert.equal(esPaquete(undefined), false);
});

test('contexto: el renglón toma el stock del catálogo nuevo (lo que fraccionado terminó deja de frenar el cobro)', () => {
  const estado = { ...ticketInicial, renglones: [{ uid: 1, key: 's21', stock: 0 }, { uid: 2, key: 'p9', stock: 5 }] };
  const nuevo = ticketReducer(estado, { tipo: 'contexto', ctx: { catalogo: { items: [{ key: 's21', stock: 3 }] } } });
  assert.equal(nuevo.renglones[0].stock, 3);
  assert.equal(nuevo.renglones[1].stock, 5, 'lo que no está en el catálogo nuevo queda como estaba');
});

test('una venta abierta sin el catálogo en memoria se completa cuando el catálogo llega (26/11/2026)', () => {
  const borrador = { items: [{ id: 7, productoId: 2553, presentacionId: null, cantidad: 1, precioLista: 100, precioUnitario: 100, iva: 21, listaOrigen: 'manual' }] };
  const { renglones } = ticketDesdeBorrador(borrador, []);
  assert.equal(renglones[0].nombre, 'Producto #2553');
  assert.equal(renglones[0].sinCatalogo, true);
  const cat = { key: 'k2553', productoId: 2553, presentacionId: null, nombre: 'Pasta de maní', detalle: '450 g', unidad: 'u', stock: 4 };
  const t = ticketReducer({ ...ticketInicial, renglones }, { tipo: 'contexto', ctx: { catalogo: { items: [cat], listas: [] } } });
  assert.equal(t.renglones[0].nombre, 'Pasta de maní');
  assert.equal(t.renglones[0].stock, 4);
  assert.equal(t.renglones[0].key, 'k2553');
  assert.equal(t.renglones[0].sinCatalogo, false);
  assert.equal(t.renglones[0].precioUnitario, 100, 'el precio guardado no se toca');
});

/* ------------------------------------------------------------------ *
 * Ofertas «solo en efectivo» (3/12/2026): lo que está en oferta va con
 * su medio; si el cliente paga con otro, se saca y entra la siguiente.
 * ------------------------------------------------------------------ */
test('oferta solo en efectivo: se aplica, pide su medio por partes y se puede sacar', () => {
  const catalogo = {
    listas: [{ listaId: 1, modalidadId: 10, esBase: true, etiqueta: 'Minorista 1' }],
    reglasMarca: [],
    ofertas: [
      { id: 1, nombre: '10% todos', tipo: 'porcentaje', porcentaje: 10, activa: true, listas: '', mediosPago: '', alcances: [{ tipo: 'producto', refId: 5 }] },
      { id: 2, nombre: '30% efectivo', tipo: 'porcentaje', porcentaje: 30, activa: true, listas: '', mediosPago: 'efectivo', alcances: [{ tipo: 'producto', refId: 5 }] },
    ],
  };
  const precios = new Map([['p5', [{ listaId: 1, precio: 1000 }]], ['p6', [{ listaId: 1, precio: 500 }]]]);
  const ctx = { ...ticketInicial.ctx, catalogo, precios, ahora: new Date('2026-12-03T12:00:00') };
  let e = ticketReducer({ ...ticketInicial, ctx }, { tipo: 'agregar', item: { key: 'p5', productoId: 5, nombre: 'Tostada', iva: 21, precio: 1000, stock: 50 }, cantidad: 1 });
  e = ticketReducer(e, { tipo: 'agregar', item: { key: 'p6', productoId: 6, nombre: 'Yerba', iva: 21, precio: 500, stock: 50 }, cantidad: 1 });
  const tostada = () => e.renglones.find((r) => r.key === 'p5');
  assert.equal(tostada().ofertaId, 2, 'gana la de efectivo: descuenta más');
  assert.equal(tostada().ofertaMedios, 'efectivo');

  const m = ofertasConMedio(e);
  assert.deepEqual(m.ofertas, [{ id: 2, nombre: '30% efectivo', medios: ['efectivo'] }]);
  assert.equal(m.partes.length, 1);
  assert.equal(m.partes[0].monto, 847);   // 700 + IVA
  // La yerba va con cualquier medio: $847 en efectivo y el resto con débito cumple.
  assert.equal(faltaPorMedios(m.partes, [{ medio: 'efectivo', importe: 847 }, { medio: 'tarjeta_debito', importe: 605 }]), null);
  assert.equal(faltaPorMedios(m.partes, [{ medio: 'tarjeta_debito', importe: 1452 }]).exigido, 847);

  // Paga con débito: se saca y entra la general.
  e = ticketReducer(e, { tipo: 'ofertasQuitadas', ids: [2] });
  assert.equal(tostada().ofertaId, 1);
  assert.equal(tostada().ofertaMedios, '');
  assert.equal(ofertasConMedio(e).partes.length, 0);
  // Y vuelve.
  e = ticketReducer(e, { tipo: 'ofertasQuitadas', ids: [] });
  assert.equal(tostada().ofertaId, 2);
  // Vaciar el ticket la olvida.
  assert.deepEqual(ticketReducer(e, { tipo: 'limpiar' }).ofertasQuitadas, []);
});

test('oferta solo en efectivo sobre un renglón mayorista: sirve el medio que vale para las dos', () => {
  const e = {
    ...ticketInicial,
    ctx: { ...ticketInicial.ctx, catalogo: {
      listas: [{ listaId: 1, modalidadId: 10 }, { listaId: 2, modalidadId: 20 }],
      mayorista: { modalidadId: 20, mediosPago: ['efectivo', 'transferencia'] },
      ofertas: [{ id: 2, nombre: 'Efvo', tipo: 'nxm', mediosPago: 'efectivo' }, { id: 3, nombre: 'Tk', tipo: 'ticket', mediosPago: 'efectivo' }],
    } },
    renglones: [
      { key: 'a', listaId: 2, cantidad: 1, precioUnitario: 100, descuento: 0, iva: 0, ofertaId: 2, ofertaDescuento: 10 },
      { key: 'b', listaId: 2, cantidad: 1, precioUnitario: 50, descuento: 0, iva: 0, ofertaId: null, ofertaDescuento: 0 },
      { key: 'c', listaId: 1, cantidad: 1, precioUnitario: 40, descuento: 0, iva: 0, ofertaId: null, ofertaDescuento: 0 },
    ],
  };
  const m = ofertasConMedio(e);
  assert.deepEqual(m.partes.map((p) => [p.medios.join('+'), p.monto]), [['efectivo', 90], ['efectivo+transferencia', 50]]);
  // $90 en efectivo + $50 transferencia + $40 débito: alcanza para todo.
  assert.equal(faltaPorMedios(m.partes, [{ medio: 'efectivo', importe: 90 }, { medio: 'transferencia', importe: 50 }, { medio: 'tarjeta_debito', importe: 40 }]), null);
  // $90 en efectivo y $90 con débito: la parte mayorista sin oferta queda sin cubrir.
  assert.ok(faltaPorMedios(m.partes, [{ medio: 'efectivo', importe: 90 }, { medio: 'tarjeta_debito', importe: 90 }]));
  // La de ticket va aparte, con los descuentos (todo el ticket), y no arma partes sola.
  const t = ofertasConMedio({ ...e, renglones: [{ key: 'c', listaId: 1, cantidad: 1, precioUnitario: 40, iva: 0, ofertaId: 3, ofertaDescuento: 4 }] });
  assert.deepEqual(t.ticket, [{ id: 3, nombre: 'Tk', medios: ['efectivo'], oferta: true }]);
  assert.equal(t.partes.length, 0);
});

/* ESPECIAL X3 (15/12/2026): aceptar el aviso no le saca a un renglón una promo que le da más. */
test('aplicar la X3: el que tiene una promo de mostrador mejor se queda en el mostrador', () => {
  const catalogo = {
    listas: [
      { listaId: 1, modalidadId: 10, esBase: true, etiqueta: 'Minorista 1' },
      { listaId: 2, modalidadId: 20, esBase: false, etiqueta: 'Mayorista 1' },
      { listaId: 9, modalidadId: 10, esBase: false, etiqueta: 'ESPECIAL X3' },
    ],
    reglasMarca: [],
    mayorista: { modalidadId: 20, modalidad: 'Mayorista', mediosPago: ['efectivo'], porBulto: true },
    ofertas: [{
      id: 40, nombre: '3 o más · C', tipo: 'cantidad', lleva: 3, porcentaje: 0, precio: 0, activa: true,
      listas: '1', mediosPago: '', alcances: [{ tipo: 'producto', refId: 2 }],
      preciosCantidad: { 2: { minorista: 1210, mayorista: 968, promo: 1089 } },
    }],
  };
  const fila = [{ listaId: 2, precio: 800, unidadesMinimas: 12 }, { listaId: 1, precio: 1000 }, { listaId: 9, precio: 950, unidadesMinimas: 3 }];
  const precios = new Map([['p1', fila], ['p2', fila]]);
  const item = (id) => ({ key: `p${id}`, productoId: id, nombre: `P${id}`, iva: 21, precio: 1000, stock: 50 });
  let e = { ...ticketInicial, ctx: { ...ticketInicial.ctx, catalogo, precios, ahora: new Date('2026-12-14T12:00:00'), sucursalId: 1 } };
  e = ticketReducer(e, { tipo: 'agregar', item: item(1), cantidad: 3 });
  e = ticketReducer(e, { tipo: 'agregar', item: item(2), cantidad: 3 });
  const de = (id) => e.renglones.find((r) => r.productoId === id);
  assert.equal(de(2).ofertaDescuento, 300, 'la promo de C: 3 × (1000 − 900)');

  e = ticketReducer(e, { tipo: 'mayorista', aplicar: true });
  assert.equal(de(1).listaId, 9, 'A no tiene promo: pasa a la X3');
  assert.equal(de(2).listaId, 1, 'C paga 2700 con su promo y 2850 en la X3: se queda');
  assert.equal(de(2).ofertaDescuento, 300);
});

/*
 * LA X3 NO ARRASTRA AL MAYORISTA (30/12/2026, reclamo de un cajero): con el ticket
 * arriba del monto, «Aplicar X3» pasaba TODO a mayorista y el cliente que quería
 * pagar con tarjeta no podía. P1 está en la X3; P2 solo tiene mayorista.
 */
const catalogoX3 = {
  listas: [
    { listaId: 3, modalidadId: 1, esBase: true, nombre: 'Minorista', etiqueta: 'Minorista 1' },
    { listaId: 1, modalidadId: 2, esBase: false, nombre: 'Lista 1', etiqueta: 'Mayorista 1', modalidad: 'Mayorista' },
    { listaId: 24, modalidadId: 1, esBase: false, nombre: 'ESPECIAL X3', etiqueta: 'Minorista 4', combinaMarca: true },
  ],
  reglasMarca: [],
  mayorista: { modalidadId: 2, modalidad: 'Mayorista', mediosPago: ['efectivo', 'transferencia'], porBulto: true },
  montoMayorista: { monto: 60000, modalidadId: 2, modalidad: 'Mayorista', mediosPago: ['efectivo', 'transferencia'] },
};
const preciosX3 = new Map([
  ['p1', [{ listaId: 3, precio: 1000, precioFinal: 1210 }, { listaId: 1, precio: 800, precioFinal: 968 }, { listaId: 24, precio: 900, precioFinal: 1089, unidadesMinimas: 3 }]],
  ['p2', [{ listaId: 3, precio: 10000, precioFinal: 12100 }, { listaId: 1, precio: 8000, precioFinal: 9680 }]],
]);
const ticketX3 = (deP2) => {
  const item = (id, precio) => ({ key: `p${id}`, productoId: id, nombre: `P${id}`, marcaId: id, marca: `M${id}`, iva: 21, precio, stock: 500 });
  let e = { ...ticketInicial, ctx: { ...ticketInicial.ctx, catalogo: catalogoX3, precios: preciosX3 } };
  e = ticketReducer(e, { tipo: 'agregar', item: item(1, 1000), cantidad: 3 });
  return ticketReducer(e, { tipo: 'agregar', item: item(2, 10000), cantidad: deP2 });
};
const listasDe = (e) => e.renglones.map((r) => r.listaId);
const aplicarX3 = (e) => ticketReducer(e, { tipo: 'mayorista', aplicar: 'x3' });

test('aplicar la X3 con el ticket arriba del monto: solo la X3, y se paga con cualquier medio', () => {
  const e = aplicarX3(ticketX3(6));
  assert.deepEqual(listasDe(e), [24, 3], 'P1 a la X3; P2 sigue minorista');
  assert.equal(restriccionMayorista(e.renglones, catalogoX3), null, 'sin parte mayorista: tarjeta permitida');
  assert.equal(totalesTicket(e.renglones).total, 3 * 1089 + 6 * 12100);

  const ctx = contextoResolucion({ catalogo: catalogoX3, renglones: e.renglones, aplicado: e.mayoristaAplicado, sinMayorista: e.sinMayorista, precios: preciosX3 });
  const sug = sugerenciaMayorista(e.renglones, (k) => preciosX3.get(k), ctx);
  assert.equal(sug.modalidad, 'Mayorista', 'el mayorista se sigue ofreciendo aparte');
  assert.equal(sug.ahorro, 3 * (1089 - 968) + 6 * (12100 - 9680));

  assert.deepEqual(listasDe(ticketReducer(e, { tipo: 'mayorista', aplicar: true })), [1, 1], 'y si paga en efectivo, se aplica');
});

test('con la X3 aplicada, pasar el monto no convierte el ticket en mayorista', () => {
  let e = aplicarX3(ticketX3(1));
  assert.deepEqual(listasDe(e), [24, 3]);
  e = ticketReducer(e, { tipo: 'cantidad', uid: e.renglones[1].uid, valor: 10 });
  assert.deepEqual(listasDe(e), [24, 3], 'llegó a $124.000 y sigue igual');
  e = ticketReducer(e, { tipo: 'cantidad', uid: e.renglones[0].uid, valor: 2 });
  assert.deepEqual(listasDe(e), [3, 3], 'con 2 pierde la X3');
});

test('paga con otro medio: sale el mayorista (también el puesto a mano) y se queda la X3', () => {
  let e = ticketReducer(ticketX3(6), { tipo: 'mayorista', aplicar: true });
  assert.deepEqual(listasDe(e), [1, 1]);
  e = ticketReducer(e, { tipo: 'lista', uid: e.renglones[1].uid, lista: { listaId: 1, etiqueta: 'Mayorista 1' }, precio: 8000 });
  const antes = JSON.stringify(e.renglones);
  assert.deepEqual(ticketSinMayorista(e), { total: 3 * 1089 + 6 * 12100, listas: ['ESPECIAL X3'] });
  assert.equal(JSON.stringify(e.renglones), antes, 'anunciarlo no toca el ticket');
  e = ticketReducer(e, { tipo: 'mayorista', aplicar: 'x3', soltarManual: true });
  assert.deepEqual(listasDe(e), [24, 3]);

  /* Sin nada en la X3, vuelve a ser un ticket de góndola común. */
  let s = ticketReducer(ticketX3(6), { tipo: 'cantidad', uid: 1, valor: 1 });
  s = ticketReducer(s, { tipo: 'mayorista', aplicar: true });
  s = ticketReducer(s, { tipo: 'mayorista', aplicar: 'x3', soltarManual: true });
  assert.deepEqual([listasDe(s), s.mayoristaAplicado, s.sinMayorista], [[3, 3], false, false]);
});

test('aplicar la X3 no le saca el mayorista a lo que se puso a mano', () => {
  let e = ticketX3(1);
  e = ticketReducer(e, { tipo: 'lista', uid: e.renglones[1].uid, lista: { listaId: 1, etiqueta: 'Mayorista 1' }, precio: 8000 });
  assert.deepEqual(listasDe(aplicarX3(e)), [24, 1]);
});

test('al reabrir el ticket se acuerda de si era solo la X3 o el mayorista, aunque el catálogo llegue después', () => {
  const x3 = aplicarX3(ticketX3(6));
  const may = ticketReducer(ticketX3(6), { tipo: 'mayorista', aplicar: true });
  const ctx = x3.ctx;
  for (const [guardado, listas] of [[x3, [24, 3]], [may, [1, 1]]]) {
    const cargar = { tipo: 'cargar', renglones: guardado.renglones, extras: [], uid: 9 };
    const conCatalogo = ticketReducer({ ...ticketInicial, ctx }, cargar);
    assert.deepEqual(listasDe(conCatalogo), listas);
    const despues = ticketReducer(ticketReducer(ticketInicial, cargar), { tipo: 'contexto', ctx });
    assert.deepEqual(listasDe(despues), listas);
  }
  assert.deepEqual(listasEspeciales(x3), ['ESPECIAL X3']);
});
