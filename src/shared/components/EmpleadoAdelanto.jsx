import { useEffect, useState } from 'react';
import { httpClient } from '@core/services/httpClient.js';

/**
 * ¿A QUÉ EMPLEADO SE LE DIO EL ADELANTO? (0221, 6/11/2026, pedido del dueño).
 *
 * Va en todo egreso con concepto de adelanto (el concepto trae `esAdelanto`) o de
 * pago de sueldo (`esSueldo`, con el mes: ver MesSueldo abajo):
 * Cash Flow, caja del local y el asentado después del cierre. Elegir es
 * obligatorio (el servidor lo exige). La lista se carga en Sistema › Usuarios y roles
 * › Empleados. Con `sueldo` (pago de sueldo) la lista es la de los que tienen ficha en
 * Sueldos, también los de baja (cobran su último mes después de irse).
 * `value` es el id como texto ('' = sin elegir).
 */
export function EmpleadoAdelanto({ value, onChange, id = 'empleado-adelanto', sueldo = false }) {
  const [lista, setLista] = useState(null);
  useEffect(() => {
    setLista(null);
    httpClient.get(sueldo ? '/personal/sueldos' : '/personal/adelantos').then(setLista).catch(() => setLista([]));
  }, [sueldo]);
  if (lista && !lista.length) {
    return <div style={{ fontSize: 13, color: 'var(--crm-color-danger)' }}>{sueldo
      ? 'No hay empleados con ficha en Sueldos.'
      : 'No hay empleados cargados: el dueño los carga en Sistema › Usuarios y roles › Empleados.'}</div>;
  }
  const grupo = (cual, label) => {
    const de = (lista ?? []).filter(cual);
    return de.length > 0 && <optgroup label={label}>{de.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</optgroup>;
  };
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{lista ? 'Elegí el empleado' : 'Cargando…'}</option>
      {sueldo ? grupo((e) => !e.baja, 'Activos') : grupo((e) => e.usuarioId != null, 'Usan el sistema')}
      {sueldo ? grupo((e) => e.baja, 'Dados de baja') : grupo((e) => e.usuarioId == null, 'No usan el sistema')}
    </select>
  );
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * ¿DE QUÉ MES ES EL SUELDO? (9/12/2026, pedido del dueño): va con el empleado en
 * todo egreso con concepto de pago de sueldo (el concepto trae `esSueldo`).
 * Sueldos › A pagar lo cuenta como pagado. Los últimos 6 meses hasta el actual;
 * `value` 'AAAA-MM' ('' = sin elegir).
 */
export function MesSueldo({ value, onChange, id = 'mes-sueldo' }) {
  const hoy = new Date();
  const meses = Array.from({ length: 6 }, (_, i) => new Date(hoy.getFullYear(), hoy.getMonth() - i, 1))
    .map((d) => ({ v: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, t: `${MESES[d.getMonth()]} ${d.getFullYear()}` }));
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Elegí el mes que se paga</option>
      {meses.map((m) => <option key={m.v} value={m.v}>{m.t}</option>)}
    </select>
  );
}
