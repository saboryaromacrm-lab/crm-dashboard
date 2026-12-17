/**
 * STOCK PROMEDIO DE UN PROVEEDOR, EN UNA LÍNEA (17/12/2026, pedido del dueño:
 * «mostrámelo en una línea» en la orden de pedido y en Stock valorizado).
 * La cuenta la hace el servidor (`GET /stock-valorizado/promedio`, ver
 * crm-api/src/metricas/fotos.ts): la plata de cada noche promediada, lo vendido
 * a costo, cuántas veces rotó y para cuántos días de venta alcanza. Siempre
 * todas las sucursales. Muestra plata a costo: solo con la llave de Stock valorizado.
 */
import { httpClient } from '@core/services/httpClient.js';
import { useResource } from '@modules/ventas/hooks/useResource.js';
import { num } from '@modules/productos/domain/format.js';

/** Pesos sin centavos: en un promedio no dicen nada. */
const pesos = (v) => `$ ${num(Math.round(v), 0)}`;

export const PERMISO_STOCK_PROMEDIO = 'gerencia.stock';

const AYUDA = 'Stock promedio: la plata en stock (a costo) de cada noche, sumada y dividida por las noches. '
  + 'Rotación: lo vendido a costo ÷ el stock promedio. Alcanza para: el stock promedio ÷ lo vendido a costo por día. '
  + 'Todas las sucursales juntas (la Distribuidora surte a los locales por transferencia, que no es venta). '
  + 'Cada producto cuenta para el proveedor que fija su costo hoy.';

/**
 * `proveedorId`: '' o null = todo el stock; '0' = los productos sin proveedor;
 * otro = ese proveedor. `className`/`style` para que se vea como el resto de la pantalla.
 */
export function StockPromedio({ proveedorId, className, style }) {
  const { data } = useResource('stock-valorizado:promedio', () => httpClient.get('/stock-valorizado/promedio'));
  if (!data) return null;
  const todo = proveedorId == null || proveedorId === '';
  const x = todo ? data.total
    : data.proveedores.find((p) => (String(proveedorId) === '0' ? p.proveedorId == null : String(p.proveedorId) === String(proveedorId)));
  const periodo = `Últimos ${data.dias} días${data.fotos < data.dias ? ` (${data.fotos} noches con foto)` : ''}, todas las sucursales`;
  if (!data.fotos) return <div className={className} style={style}>{periodo}: todavía no hay fotos nocturnas del stock.</div>;
  return (
    <div className={className} style={style} title={AYUDA}>
      <strong>{todo ? 'Todo el stock' : 'Stock promedio'}</strong> · {periodo}:{' '}
      {!x || x.promedio <= 0 ? 'no tuvo stock.' : (
        <>
          {todo && 'promedio '}<strong>{pesos(x.promedio)}</strong>
          {' · vendido a costo '}<strong>{pesos(x.costoVendido)}</strong>
          {x.costoVendido > 0
            ? <> · rotó <strong>{num(x.rotacion, x.rotacion < 0.1 ? 2 : 1)} {x.rotacion === 1 ? 'vez' : 'veces'}</strong> · alcanza para <strong>{num(x.diasCobertura, 0)} días</strong> de venta</>
            : ' · sin ventas en el período'}
        </>
      )}
    </div>
  );
}
