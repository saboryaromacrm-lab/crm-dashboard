import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kgPorUnidadDe, vieneAlPeso, unidadesSugeridas, unidadesAlPeso, yaEntraronSegunHistorial, precioPorMedida } from './alPeso.js';

test('los kg de la horma salen del nombre', () => {
  assert.equal(kgPorUnidadDe('Queso Danbo S/lact la Serenisima Horma 3.5k Primacof'), 3.5);
  assert.equal(kgPorUnidadDe('Queso Pategras S/lact la Serenisima Horma x4kg Primacof'), 4);
  assert.equal(kgPorUnidadDe('QUESO AZUL HORMA SANTA ROSA X2.560KG'), 2.56);
  assert.equal(kgPorUnidadDe('Manteca Clasica la Serenisima x200g Primacof'), 0.2);
  assert.equal(kgPorUnidadDe('Leche Barista la Serenisima x1l Botella'), null);
  assert.equal(kgPorUnidadDe('Queso sin peso'), null);
});

test('viene al peso: una pieza de 1 kg o más, cantidad con decimales y nada que hable de bultos', () => {
  const danbo = { tipo: 'entero', nombre: 'Queso Danbo Horma 3.5k' };
  assert.equal(vieneAlPeso(danbo, 18.53), true);
  assert.equal(vieneAlPeso(danbo, { cantidad: 14.97, unidad: 'KG', descripcion: 'QUESO LS DANBO SIN LACTOSA HORMA 3.5 KG' }, 1), true);
  assert.equal(vieneAlPeso(danbo, { cantidad: 14.97, unidad: '', descripcion: 'QUESO LS DANBO SIN LACTOSA HORMA 3.5 KG' }), true);
  assert.equal(vieneAlPeso(danbo, 5), false);
  assert.equal(vieneAlPeso({ tipo: 'granel', nombre: 'Queso x 3.5kg' }, 18.53), false);
  assert.equal(vieneAlPeso({ tipo: 'entero', nombre: 'Leche x1l' }, 1.5), false);
  // El papel dice que son unidades o cajas: manda el papel.
  assert.equal(vieneAlPeso(danbo, { cantidad: 2.5, unidad: 'UN' }), false);
  assert.equal(vieneAlPeso(danbo, { cantidad: 2.5, unidad: 'CJ.' }), false);
  assert.equal(vieneAlPeso(danbo, { cantidad: 2.5, bultosPapel: 1 }), false);
  // Ni media horma no es una entrega al peso.
  assert.equal(vieneAlPeso(danbo, 1.2), false);
});

test('un bulto y medio NO es un peso (Angiola, 28/11/2026)', () => {
  const gallet = { tipo: 'entero', nombre: 'GALLET S/A DE CHOCOLATE ANGIOLA X120G' };
  const papel = { cantidad: 1.5, unidad: '', descripcion: 'Galletitas Sin Azúcar Sabor Chocolate X 120g - Bulto x 12.000u.' };
  assert.equal(vieneAlPeso(gallet, papel, 12), false);
  // Cada defensa alcanza sola: el paquete de 120 g, la descripción, el medio bulto.
  assert.equal(vieneAlPeso(gallet, 1.5), false);
  assert.equal(vieneAlPeso(gallet, { cantidad: 1.5, unidad: 'KG' }), false);
  assert.equal(vieneAlPeso({ tipo: 'entero', nombre: 'Queso Barra x3kg' }, { cantidad: 1.5, descripcion: 'QUESO BARRA 3KG - Caja x 4' }), false);
  assert.equal(vieneAlPeso({ tipo: 'entero', nombre: 'Queso Barra x3kg' }, 1.5, 4), false);
  assert.equal(vieneAlPeso({ tipo: 'entero', nombre: 'ALFAJOR DE CHOCOLATE BAÑADO SIN TACC ANGIOLA X55G' }, 1.5, 18), false);
  // Con «KG» en el papel, una pieza chica (salame de 400 g) sí puede venir al peso.
  assert.equal(vieneAlPeso({ tipo: 'entero', nombre: 'Salame Milán x400g' }, { cantidad: 2.37, unidad: 'KG' }), true);
  assert.equal(vieneAlPeso({ tipo: 'entero', nombre: 'Salame Milán x400g' }, { cantidad: 2.37 }), false);
});

test('las hormas que graba el renglón', () => {
  assert.equal(unidadesSugeridas(18.53, 3.5), 5);
  assert.equal(unidadesSugeridas(1, 3.5), 1);
  // Ya entraron: exacto, para que el $/kg quede igual al del papel.
  assert.equal(unidadesAlPeso({ bultos: '18.53', kgPorUnidad: '3.5', yaEntraron: true }), 5.294286);
  // Entran ahora: enteras, las sugeridas o las que se escribieron.
  assert.equal(unidadesAlPeso({ bultos: '18.53', kgPorUnidad: '3.5', yaEntraron: false }), 5);
  assert.equal(unidadesAlPeso({ bultos: '18.53', kgPorUnidad: '3.5', yaEntraron: false, unidadesPeso: '6' }), 6);
  assert.equal(unidadesAlPeso({ bultos: '18.53', kgPorUnidad: '3.5', unidadesPeso: '5.5' }), 5);
  assert.equal(unidadesAlPeso({ bultos: '18.53', kgPorUnidad: '' }), 0);
});

test('ya entraron si el último papel del proveedor las trajo a menos de $1', () => {
  const c = (id, fecha, costo, extra = {}) => ({
    id, fecha, proveedorId: 126, estado: 'confirmado', tipo: 'factura', items: [{ productoId: 2187, costoUnitario: costo }], ...extra,
  });
  assert.equal(yaEntraronSegunHistorial([c(1, '2026-10-21', 0)], 2187, 126), true);
  assert.equal(yaEntraronSegunHistorial([c(1, '2026-10-21', 0), c(2, '2026-11-02', 43125.6)], 2187, 126), false);
  assert.equal(yaEntraronSegunHistorial([c(1, '2026-10-21', 0, { estado: 'anulado' })], 2187, 126), false);
  assert.equal(yaEntraronSegunHistorial([c(1, '2026-10-21', 0, { proveedorId: 9 })], 2187, 126), false);
  assert.equal(yaEntraronSegunHistorial([], 2187, 126), false);
});

test('precioPorMedida: por unidad y por kilo (kilos del papel, granel, nombre) o por litro', () => {
  const bondiola = precioPorMedida({ importe: 184494.21, cantidad: 1, unidad: 'u.', kg: 20.14, nombre: 'Bondiola de cerdo paladini x20.140' });
  assert.equal(Math.round(bondiola.porU), 184494);
  assert.equal(Math.round(bondiola.porKg), 9161);
  const palta = precioPorMedida({ importe: 12979.88, cantidad: 1, unidad: 'u.', kg: null, nombre: 'Pulpa de palta pickers x450grs' });
  assert.equal(Math.round(palta.porKg), 28844);
  const crema = precioPorMedida({ importe: 1000, cantidad: 2, unidad: 'u.', kg: null, nombre: 'Crema x200ml' });
  assert.equal(crema.porL, 2500);
  const granel = precioPorMedida({ importe: 5000, cantidad: 2.5, unidad: 'kg', kg: 2.5, nombre: 'Almendras' });
  assert.deepEqual(granel, { porU: null, porKg: 2000, porL: null });
  const nc = precioPorMedida({ importe: -500, cantidad: -2, unidad: 'u.', kg: null, nombre: 'Algo' });
  assert.equal(nc.porU, 250);
  assert.deepEqual(precioPorMedida({ importe: 0, cantidad: 1, unidad: 'u.' }), { porU: null, porKg: null, porL: null });
});
