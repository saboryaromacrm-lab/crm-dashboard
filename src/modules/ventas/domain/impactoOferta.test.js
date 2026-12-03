import { test } from 'node:test';
import assert from 'node:assert/strict';
import { competidorasDe, faltaParaMedir, precioEnLista, simularAlcance, simularArticulo, simularCombo, simularTicket, unidadesDelEjemplo } from './impactoOferta.js';

const tostada = { key: 'p1', productoId: 1, presentacionId: null, marcaId: 9, categoriaId: 5, nombre: 'Tostada', precio: 1000, iva: 21 };
const galleta = { key: 'p2', productoId: 2, presentacionId: null, marcaId: 9, categoriaId: 5, nombre: 'Galleta', precio: 500, iva: 21 };
const costos = { p1: 600, p2: 480 };

test('3×2 con los casilleros vacíos: dice qué falta en vez de «ahorra $0»', () => {
  assert.match(faltaParaMedir({ tipo: 'nxm', lleva: 0, paga: 0 }), /Llevando/);
  assert.match(faltaParaMedir({ tipo: 'nxm', lleva: 2, paga: 2 }), /Llevando/);
  assert.equal(faltaParaMedir({ tipo: 'nxm', lleva: 3, paga: 2 }), null);
  assert.match(faltaParaMedir({ tipo: 'nxm', lleva: 10, paga: 19000 }), /Pack: N por \$X/);   // puso el precio en «Paga»
  assert.match(faltaParaMedir({ tipo: 'porcentaje', porcentaje: 0 }), /porcentaje/);
  assert.match(faltaParaMedir({ tipo: 'combo', precio: 100, componentes: [{}] }), /dos productos/);
});

test('3×2: lo del cliente y lo del negocio', () => {
  const o = { tipo: 'nxm', lleva: 3, paga: 2, alcances: [{ tipo: 'producto', refId: 1 }] };
  const x = simularArticulo(o, tostada, costos);
  assert.deepEqual(x.cliente, { antes: 3630, despues: 2420, ahorro: 1210, ahorroPct: 33.33, unidades: 3, unidadAntes: 1210, unidadDespues: 806.67 });
  const n = x.negocio;
  assert.equal(n.costo, 1800);
  assert.equal(n.ganAntes, 1200);
  assert.equal(n.ganDespues, 200);
  assert.equal(n.margenAntes, 40);
  assert.equal(n.margenDespues, 10);
  assert.equal(n.markupAntes, 66.67);
  assert.equal(n.resigna, 1000);
  assert.equal(n.ivaNoCobrado, 210);
  assert.equal(n.vecesMas, 6);
  assert.equal(n.aPerdida, false);
});

test('a pérdida, sin costo y la marca entera ordenada por el peor margen', () => {
  const o = { tipo: 'porcentaje', porcentaje: 10, alcances: [{ tipo: 'marca', refId: 9 }] };
  const r = simularAlcance(o, [tostada, galleta, { ...galleta, key: 'p3', productoId: 3, nombre: 'Sin costo' }], costos);
  assert.deepEqual(r.filas.map((f) => f.item.key), ['p2', 'p1', 'p3']);
  assert.equal(r.aPerdida, 1);   // galleta: 450 de venta contra 480 de costo
  assert.equal(r.sinCosto, 1);
  assert.equal(r.filas[0].negocio.vecesMas, null);
  assert.equal(r.filas[2].negocio, null);
});

test('precio de oferta más caro que el actual: no baja, se cuenta aparte', () => {
  const o = { tipo: 'precio_fijo', precio: 1100, alcances: [{ tipo: 'marca', refId: 9 }] };
  const r = simularAlcance(o, [tostada, galleta], costos);
  assert.equal(r.noBajan, 1);   // la galleta ya sale $605
  assert.equal(r.filas[0].item.key, 'p1');
});

test('combo y % al ticket', () => {
  const c = simularCombo({ tipo: 'combo', precio: 1500, componentes: [{ productoId: 1, cantidad: 1 }, { productoId: 2, cantidad: 1 }] }, [tostada, galleta], costos);
  assert.equal(c.cliente.antes, 1815);
  assert.equal(c.cliente.despues, 1500);
  assert.equal(c.negocio.costo, 1080);
  const t = simularTicket({ tipo: 'ticket', porcentaje: 10, montoMinimo: 50000 }, 30);
  assert.equal(t.cliente.ahorro, 5000);
  assert.equal(t.negocio.cada100Despues, 20);
  assert.equal(t.negocio.margenDespues, 22.22);
  assert.equal(t.negocio.vecesMas, 1.5);
  assert.equal(simularTicket({ tipo: 'ticket', porcentaje: 10, montoMinimo: 50000 }, null).negocio, null);
});

test('la lista: se mide con SU precio, y con las unidades que pide', () => {
  const it = { ...tostada, precios: [{ listaId: 1, precio: 1000, unidadesMinimas: 0 }, { listaId: 2, precio: 800, unidadesMinimas: 12 }] };
  assert.deepEqual(precioEnLista(it, null), { listaId: 1, precio: 1000, minimas: 0 });
  assert.deepEqual(precioEnLista(it, 2), { listaId: 2, precio: 800, minimas: 12 });
  assert.equal(precioEnLista(it, 3), null);
  const o = { tipo: 'nxm', lleva: 5, paga: 4, alcances: [{ tipo: 'producto', refId: 1 }] };
  assert.equal(unidadesDelEjemplo(o, 12), 15);   // 3 grupos de 5 para llegar a las 12
  const x = simularArticulo(o, it, costos, { listaId: 2 });
  assert.equal(x.renglones[0].cantidad, 15);
  assert.equal(x.negocio.ventaAntes, 12000);   // 15 × $800, no × $1.000
  assert.equal(x.negocio.ventaDespues, 9600);  // 3 gratis
});

test('otra oferta que descuenta más (o igual) la pisa: en la caja esta no correría', () => {
  const nueva = { tipo: 'porcentaje', porcentaje: 10, alcances: [{ tipo: 'marca', refId: 9 }] };
  const vieja = { id: 7, nombre: '20% Tostada', tipo: 'porcentaje', porcentaje: 20, activa: true, listas: '', alcances: [{ tipo: 'producto', refId: 1 }] };
  const comp = competidorasDe([vieja], null);
  const r = simularAlcance(nueva, [tostada, galleta], costos, { competidoras: comp });
  const t = r.filas.find((f) => f.item.key === 'p1');
  assert.equal(t.pisada.nombre, '20% Tostada');
  assert.equal(r.filas.find((f) => f.item.key === 'p2').pisada, null);
  assert.equal(r.pisadas, 1);
  // Empate: gana la que ya estaba.
  const empate = simularArticulo(nueva, tostada, costos, { competidoras: competidorasDe([{ ...vieja, porcentaje: 10 }], null) });
  assert.equal(empate.pisada.nombre, '20% Tostada');
  // Si descuenta menos, gana la nueva y se avisa que compiten.
  const gana = simularArticulo({ ...nueva, porcentaje: 30 }, tostada, costos, { competidoras: comp });
  assert.equal(gana.pisada, null);
  assert.deepEqual(gana.compite, ['20% Tostada']);
  // La vencida o la que corre en otra lista no compiten.
  assert.equal(competidorasDe([{ ...vieja, hasta: '2020-01-01' }], null).length, 0);
  const otraLista = simularArticulo(nueva, { ...tostada, precios: [{ listaId: 1, precio: 1000 }] }, costos, { competidoras: competidorasDe([{ ...vieja, listas: '2' }], null) });
  assert.equal(otraLista.pisada, null);
  // La que se está editando no compite consigo misma.
  assert.equal(competidorasDe([vieja], 7).length, 0);
});

test('al editar, el empate se resuelve por el lugar de la oferta en la caja', () => {
  const vieja = { id: 7, nombre: 'Otra 10%', tipo: 'porcentaje', porcentaje: 10, activa: true, listas: '', alcances: [{ tipo: 'producto', refId: 1 }] };
  const editada = { tipo: 'porcentaje', porcentaje: 10, alcances: [{ tipo: 'producto', refId: 1 }] };
  assert.equal(simularArticulo(editada, tostada, costos, { competidoras: competidorasDe([vieja], 3), idPropia: 3 }).pisada, null);   // la editada es la 3: va antes
  assert.equal(simularArticulo(editada, tostada, costos, { competidoras: competidorasDe([vieja], 9), idPropia: 9 }).pisada.nombre, 'Otra 10%');
});

test('«solo en efectivo»: la que pide medio gana solo si el cliente paga con él', () => {
  const general = { tipo: 'porcentaje', porcentaje: 10, alcances: [{ tipo: 'producto', refId: 1 }] };
  const efectivo = { id: 7, nombre: '20% efectivo', tipo: 'porcentaje', porcentaje: 20, activa: true, listas: '', mediosPago: 'efectivo', alcances: [{ tipo: 'producto', refId: 1 }] };
  // La nueva general la pisa a medias: con efectivo corre la otra; con otro medio, esta.
  const x = simularArticulo(general, tostada, costos, { competidoras: competidorasDe([efectivo], null) });
  assert.equal(x.pisada, null);
  assert.deepEqual(x.pisadaCon, { nombre: '20% efectivo', descuento: 200, medios: ['efectivo'] });
  // Si además hay otra general que le gana, con otro medio corre esa: pisada entera.
  const otra = { id: 8, nombre: '15% todos', tipo: 'porcentaje', porcentaje: 15, activa: true, listas: '', alcances: [{ tipo: 'producto', refId: 1 }] };
  assert.equal(simularArticulo(general, tostada, costos, { competidoras: competidorasDe([efectivo, otra], null) }).pisada.nombre, '15% todos');
  // La nueva «solo efectivo» contra una general más grande: no corre nunca.
  const nueva = { ...general, porcentaje: 5, mediosPago: 'efectivo' };
  assert.equal(simularArticulo(nueva, tostada, costos, { competidoras: competidorasDe([otra], null) }).pisada.nombre, '15% todos');
  const r = simularAlcance(general, [tostada, galleta], costos, { competidoras: competidorasDe([efectivo], null) });
  assert.equal(r.pisadas, 0);
  assert.equal(r.pisadasCon, 1);
});
