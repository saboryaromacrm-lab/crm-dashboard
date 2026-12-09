/* El bulto en los pedidos y envíos (5-6/10/2026). Lo que se prueba es lo que
 * protege el stock: que el renglón guarde SIEMPRE unidades, que medio bulto no
 * pase, y de dónde sale el tamaño del bulto. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cuantoEntro,
  BULTO, bultoDe, bultoOfrecible, valorPresentacion, cambioPresentacion, bultosDe, unidadesDeBultos, bultosPartidos, kgBolsa,
  bultoDelProveedor, bultoTexto, unidadPedido, indiceDisponible, estimarPedido, totalesPedido, displaysDe, envasesDelRenglon, nombreEnvase,
} from './bulto.js';

const BRACEMA = { id: 1, tipo: 'entero', unidadesPorBulto: 1, formatosCompra: [{ id: 7, cantidad: 6 }, { id: 9, cantidad: 20, usarParaPrecio: true }] };
const CON_FICHA = { id: 2, tipo: 'entero', unidadesPorBulto: 12, formatosCompra: [{ id: 3, cantidad: 24, usarParaPrecio: true }] };
const SIN_BULTO = { id: 3, tipo: 'entero', unidadesPorBulto: 1, formatosCompra: [{ id: 4, cantidad: 1, usarParaPrecio: true }] };
const GRANEL = { id: 4, tipo: 'granel', unidadesPorBulto: 1, formatosCompra: [{ id: 5, cantidad: 25, usarParaPrecio: true }], presentaciones: [{ id: 50, tamKg: 0.5 }] };
const catalogo = { 1: BRACEMA, 2: CON_FICHA, 3: SIN_BULTO, 4: GRANEL };
const getProducto = (id) => catalogo[id];

test('el tamaño del bulto: la ficha gana; si no, el formato que fija el precio', () => {
  assert.equal(bultoDe(CON_FICHA), 12);
  assert.equal(bultoDe(BRACEMA), 20);
  assert.equal(bultoDe(SIN_BULTO), 0, 'caja x1 no es bulto');
  assert.equal(bultoDe(GRANEL), 0, 'el granel no tiene bulto de unidades');
  assert.equal(kgBolsa(GRANEL), 25, 'el granel tiene bolsa en kg');
});

test('el bulto se ofrece en salidas y pedidos, nunca en una ENTRADA de Coffit', () => {
  assert.equal(bultoOfrecible(BRACEMA), 20);
  assert.equal(bultoOfrecible(BRACEMA, true), 0);
  assert.equal(bultoOfrecible(GRANEL), 0);
  assert.equal(bultoOfrecible(undefined), 0);
});

test('pasar a bulto redondea PARA ARRIBA al bulto entero y guarda UNIDADES', () => {
  assert.deepEqual(cambioPresentacion({ cantidad: '25' }, BULTO, 20), { presId: null, modo: 'bulto', cantidad: '40' });
  assert.deepEqual(cambioPresentacion({ cantidad: '40' }, BULTO, 20), { presId: null, modo: 'bulto', cantidad: '40' });
  assert.deepEqual(cambioPresentacion({ cantidad: '' }, BULTO, 20), { presId: null, modo: 'bulto', cantidad: '' });
  // Volver a unidad NO toca el número: lo pedido, pedido.
  assert.deepEqual(cambioPresentacion({ cantidad: '40', modo: 'bulto' }, '', 20), { presId: null, modo: 'unidad' });
  // Una presentación (paquete de granel) sale del modo bulto.
  assert.deepEqual(cambioPresentacion({ cantidad: '3', modo: 'bulto' }, '50', 20), { presId: 50, modo: 'unidad' });
  // Sin bulto (el producto cambió con el formulario abierto): queda en unidad, nunca un id inválido.
  assert.deepEqual(cambioPresentacion({ cantidad: '5' }, BULTO, 0), { presId: null, modo: 'unidad' });
  assert.deepEqual(cambioPresentacion({ cantidad: '5' }, 'cualquier-cosa', 20), { presId: null, modo: 'unidad' });
});

test('la casilla: se tipean bultos y se guardan unidades (ida y vuelta exacta)', () => {
  assert.equal(unidadesDeBultos('2', 20), '40');
  assert.equal(unidadesDeBultos('', 20), '');
  assert.equal(bultosDe({ cantidad: '40' }, 20), '2');
  assert.equal(bultosDe({ cantidad: '' }, 20), '');
  for (const b of ['1', '3', '7', '15']) assert.equal(bultosDe({ cantidad: unidadesDeBultos(b, 12) }, 12), b);
});

test('lo que muestra el desplegable', () => {
  assert.equal(valorPresentacion({ presId: 50 }), '50');
  assert.equal(valorPresentacion({ presId: null, modo: 'bulto' }, 20), BULTO);
  assert.equal(valorPresentacion({ presId: null, modo: 'bulto' }, 0), '', 'sin bulto ofrecible se lee como unidad');
  assert.equal(valorPresentacion({ presId: null }), '');
});

test('medio bulto no pasa; unidades sueltas en modo unidad sí', () => {
  const items = [
    { prodId: 1, modo: 'bulto', cantidad: '40' }, // 2 bultos: bien
    { prodId: 1, modo: 'bulto', cantidad: '30' }, // 1,5 bultos: mal
    { prodId: 2, modo: 'unidad', cantidad: '5' }, // suelto en unidades: bien
    { prodId: 2, modo: 'bulto', cantidad: '' }, // vacío: no cuenta
  ];
  assert.equal(bultosPartidos(items, getProducto), 1);
  assert.equal(bultosPartidos([{ prodId: 1, modo: 'bulto', cantidad: unidadesDeBultos('1.5', 20) }], getProducto), 1);
  assert.equal(bultosPartidos([{ prodId: 3, modo: 'bulto', cantidad: '7' }], getProducto), 0, 'sin bulto no se mide');
});

/* La orden de pedido a un proveedor (12/10/2026). */
test('bultoDelProveedor: el formato de ESE proveedor; si no, la ficha; si no, por unidad', () => {
  const p = { tipo: 'entero', unidadesPorBulto: 6, formatosCompra: [{ id: 1, proveedorId: 7, cantidad: 10 }, { id: 2, proveedorId: 8, cantidad: 24, usarParaPrecio: true }] };
  assert.equal(bultoDelProveedor(p, 7), 10, 'el del proveedor 7, aunque el que fija el precio sea el del 8');
  assert.equal(bultoDelProveedor(p, 8), 24);
  assert.equal(bultoDelProveedor({ ...p, formatosCompra: [{ id: 1, proveedorId: 7, cantidad: 1 }] }, 7), 6, 'caja x1: la ficha');
  assert.equal(bultoDelProveedor({ tipo: 'entero', unidadesPorBulto: 0, formatosCompra: [{ id: 1, proveedorId: 7, cantidad: 1 }] }, 7), 0);
  assert.equal(bultoDelProveedor({ tipo: 'granel', formatosCompra: [{ id: 1, proveedorId: 7, cantidad: 25 }] }, 7), 25, 'granel: la bolsa en kg');
  assert.equal(bultoDelProveedor(null, 7), 0);
});

test('bultoTexto y unidadPedido: como se escribe en el pedido', () => {
  const ent = { tipo: 'entero' }; const gra = { tipo: 'granel' };
  assert.equal(bultoTexto(ent, 10), 'bulto X10Un');
  assert.equal(bultoTexto(gra, 25), 'bolsa X25Kg');
  assert.equal(bultoTexto(ent, 0), '');
  assert.equal(unidadPedido(ent, 10, 1), 'bulto');
  assert.equal(unidadPedido(ent, 10, 3), 'bultos');
  assert.equal(unidadPedido(gra, 25, 2), 'bolsas');
  assert.equal(unidadPedido(ent, 0, 5), 'u.');
  assert.equal(unidadPedido(gra, 0, 5), 'kg');
  /* Medio bulto (20/11/2026): singular hasta uno. */
  assert.equal(unidadPedido(ent, 36, 0.5), 'bulto');
  assert.equal(unidadPedido(ent, 36, 1.5), 'bultos');
});

test('indiceDisponible: solo lo disponible; el granel suma sus paquetes en kg', () => {
  const productos = [{ id: 1, tipo: 'entero', presentaciones: [] }, { id: 2, tipo: 'granel', presentaciones: [{ id: 21, tamKg: 0.5 }] }];
  const stock = [
    { productoId: 1, sucursalId: 1, presentacionId: null, estado: 'disponible', cantidad: 4 },
    { productoId: 1, sucursalId: 1, presentacionId: null, estado: 'comprometido', cantidad: 9 },
    { productoId: 1, sucursalId: 2, presentacionId: null, estado: 'disponible', cantidad: -2 },
    { productoId: 2, sucursalId: 1, presentacionId: null, estado: 'disponible', cantidad: 3 },
    { productoId: 2, sucursalId: 1, presentacionId: 21, estado: 'disponible', cantidad: 6 },
  ];
  const d = indiceDisponible(stock, productos);
  assert.equal(d(1, 1), 4, 'lo comprometido no cuenta');
  assert.equal(d(1, 2), -2, 'el negativo se ve');
  assert.equal(d(2, 1), 6, '3 kg sueltos + 6 paquetes de 0,5 kg');
  assert.equal(d(3, 1), 0, 'sin fila: 0');
});

test('estimarPedido: bultos × bulto × costo del formato de ESE proveedor; sin costo no suma', () => {
  /* Costo de mentira: el formato trae su costo unitario y lo «a pagar» es 1,21 veces. */
  const costos = (f) => ({ costoNetoUnitario: f.u, desembolsoUnitario: f.u * 1.21, costoComisionUnitario: 0 });
  const yerba = { iva: 21, formatosCompra: [{ id: 1, proveedorId: 7, cantidad: 12, u: 1000 }, { id: 2, proveedorId: 8, cantidad: 12, u: 5 }] };
  const aceite = { iva: 21, formatosCompra: [{ id: 3, proveedorId: 7, cantidad: 1, u: 500 }] };
  const sinCosto = { iva: 21, formatosCompra: [{ id: 4, proveedorId: 7, cantidad: 6, u: 0 }] };
  const r = estimarPedido([
    { p: yerba, bulto: 12, cantidad: 2 },   // 24 u. × 1000 = 24.000
    { p: aceite, bulto: 0, cantidad: 3 },   // 3 u. × 500 = 1.500
    { p: sinCosto, bulto: 6, cantidad: 1 }, // sin costo: avisa y no suma
    { p: aceite, bulto: 0, cantidad: 0 },   // nada pedido: no cuenta
  ], 7, costos);
  assert.equal(r.neto, 25500);
  assert.ok(Math.abs(r.aPagar - 25500 * 1.21) < 1e-6);
  assert.equal(r.sinCosto, 1);
});

test('totales del pedido: bultos y unidades; el granel en bolsas y kg aparte', () => {
  const e = { tipo: 'entero' }; const g = { tipo: 'granel' };
  assert.equal(totalesPedido([{ p: e, bulto: 18, cantidad: 3 }, { p: e, bulto: 24, cantidad: 1 }, { p: e, bulto: 0, cantidad: 5 }]), 'Total: 4 bultos · 83 unidades');
  assert.equal(totalesPedido([{ p: e, bulto: 18, cantidad: 1 }]), 'Total: 1 bulto · 18 unidades');
  assert.equal(totalesPedido([{ p: e, bulto: 36, cantidad: 0.5 }]), 'Total: 0,5 bulto · 18 unidades');
  assert.equal(totalesPedido([{ p: e, bulto: 36, cantidad: 0.5 }, { p: e, bulto: 36, cantidad: 1 }]), 'Total: 1,5 bultos · 54 unidades');
  assert.equal(totalesPedido([{ p: g, bulto: 25, cantidad: 2 }, { p: g, bulto: 0, cantidad: 2.5 }]), 'Total: 2 bolsas · 52,5 kg');
  assert.equal(totalesPedido([{ p: e, bulto: 12, cantidad: 0 }]), '');
});

test('envasesDelRenglon: bultos, bolsas o displays enteros como la factura; suelto o partido → null', () => {
  assert.deepEqual(envasesDelRenglon(56, { porBulto: 14 }), { n: 4, tam: 14, envase: 'bulto' });
  assert.deepEqual(envasesDelRenglon(50, { porBulto: 25, granel: true }), { n: 2, tam: 25, envase: 'bolsa' });
  assert.deepEqual(envasesDelRenglon(36, { porDisplay: 12 }), { n: 3, tam: 12, envase: 'display' });
  assert.equal(envasesDelRenglon(5, { porBulto: 12 }), null);
  assert.equal(envasesDelRenglon(30, {}), null);
  assert.equal(envasesDelRenglon(30, { porBulto: 1 }), null);
  assert.equal(nombreEnvase(1, 'bulto'), 'bulto');
  assert.equal(nombreEnvase(4, 'display'), 'displays');
  assert.equal(nombreEnvase(2, 'bolsa'), 'bolsas');
});

test('displaysDe: el display del formato solo si da justo (0203)', () => {
  assert.deepEqual(displaysDe({ cantidad: 144, porDisplay: 12 }), { displays: 12, porDisplay: 12 });
  assert.equal(displaysDe({ cantidad: 144 }), null);
  assert.equal(displaysDe({ cantidad: 140, porDisplay: 12 }), null);
  assert.equal(displaysDe({ cantidad: 12, porDisplay: 12 }), null);
});

test('cuantoEntro: como la factura, con lo bonificado aparte (9/12/2026, último ingreso en la orden de pedido)', () => {
  assert.equal(cuantoEntro({ cantidad: 42, porBulto: 21 }), '2 bultos × 21 u. (42 u.)');
  assert.equal(cuantoEntro({ cantidad: 44, sinCargo: 2, porBulto: '21' }), '2 bultos × 21 u. + 2 u. sin cargo (44 u.)');
  assert.equal(cuantoEntro({ cantidad: 50, porBulto: 25, granel: true }), '2 bolsas × 25 kg (50 kg)');
  assert.equal(cuantoEntro({ cantidad: 7, porBulto: 21 }), '7 u.');
  assert.equal(cuantoEntro({ cantidad: 18, sinCargo: 3 }), '18 u. (3 sin cargo)');
});
