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
 * ¿QUÉ SE PAGA? (9/12/2026, pedido del dueño): va con el empleado en todo egreso con concepto de pago de sueldo (el
 * concepto trae `esSueldo`). Sueldos lo cuenta como pagado: el sueldo de un mes ('AAAA-MM', en A pagar) o, desde el
 * 10/12/2026, el aguinaldo de un semestre ('AAAA-A1' / 'AAAA-A2', en 🎁 Aguinaldo como pagado en mano).
 * El MES ANTERIOR va primero (auditoría del 10/12/2026): el sueldo se paga a principio del mes siguiente y, con el mes
 * en curso arriba, el de diciembre pagado en enero quedaba como «Falta pagar». El mes en curso sigue (el que se va a
 * mitad de mes cobra ese), pero avisado. Aguinaldos: los dos últimos semestres cuyo mes de pago (junio o diciembre)
 * ya llegó. `value` '' = sin elegir.
 */
export function MesSueldo({ value, onChange, id = 'mes-sueldo' }) {
  const hoy = new Date();
  const mes = (d) => ({ v: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, t: `${MESES[d.getMonth()]} ${d.getFullYear()}` });
  const enCurso = mes(hoy);
  const anterior = mes(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1));
  const meses = [1, 0, 2, 3, 4, 5].map((i) => mes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)));
  return (
    <>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Elegí qué se paga</option>
        <optgroup label="Sueldo de">
          {meses.map((m) => <option key={m.v} value={m.v}>{m.t}{m.v === enCurso.v ? ' (el mes en curso)' : ''}</option>)}
        </optgroup>
        <optgroup label="Aguinaldo">
          {aguinaldosAPagar(hoy).map((a) => <option key={a.v} value={a.v}>{a.t}</option>)}
        </optgroup>
      </select>
      {value === enCurso.v && (
        <div style={{ fontSize: 12.5, marginTop: 4, color: 'var(--crm-color-warning, #a15c07)' }}>
          Es el sueldo del mes en curso. Si es el de {anterior.t}, elegí {anterior.t}: si no, Sueldos lo sigue mostrando sin pagar.
        </div>
      )}
    </>
  );
}

/** Los dos últimos semestres cuyo mes de pago ya llegó: el 1º se paga en junio y el 2º en diciembre. */
export function aguinaldosAPagar(hoy = new Date()) {
  const out = [];
  let anio = hoy.getFullYear(), sem = hoy.getMonth() >= 11 ? 2 : hoy.getMonth() >= 5 ? 1 : 0;
  if (!sem) { anio -= 1; sem = 2; }
  for (let i = 0; i < 2; i++) {
    out.push({ v: `${anio}-A${sem}`, t: `Aguinaldo ${sem === 1 ? '1º' : '2º'} semestre ${anio}` });
    if (sem === 2) sem = 1; else { sem = 2; anio -= 1; }
  }
  return out;
}
