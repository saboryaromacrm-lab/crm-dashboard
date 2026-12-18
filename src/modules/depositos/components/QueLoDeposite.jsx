/**
 * «QUE LO DEPOSITE …» (0262). En un pago que sale de la caja central como
 * depósito, en vez de registrarlo ya se le PIDE al colaborador: el mismo pago
 * (facturas, fletes, parte de Coffit) queda guardado y se registra cuando él
 * sube la foto. Lo usan Proveedores › Pagarle y el Cash Flow.
 */
import { useEffect } from 'react';
import { httpClient } from '@core/services/httpClient.js';
import { depositos } from '@core/services/depositos.js';
import { useResource } from '@modules/ventas/hooks/useResource.js';
import { s } from '@modules/productos/components/ui.jsx';
import { CuentaBancariaRapida } from '@modules/proveedores/components/CuentaBancariaRapida.jsx';

export const DEPOSITO_SIN_PEDIR = { activo: false, cuentaId: '', paraCuando: '', nota: '' };

/** Lo que falta para pedirlo, o '' si está completo. */
export const faltaParaPedir = (op) => (op.activo && !op.cuentaId ? 'Elegí a qué cuenta del proveedor se deposita.' : '');

/** Pide el depósito con el cuerpo de `/cashflow/pagos` que se iba a mandar. */
export async function pedirDeposito(pago, op) {
  const r = await httpClient.post('/depositos', {
    pago: { ...pago, medio: 'deposito', confirmado: true },
    cuentaId: Number(op.cuentaId), paraCuando: op.paraCuando || null, nota: op.nota.trim(),
  });
  depositos.refrescar();
  return r;
}

export function QueLoDeposite({ proveedorId, valor, onChange }) {
  const { data: colaboradores } = useResource('depositos:colaboradores', () => httpClient.get('/depositos/colaboradores'));
  const { data: cuentas, reload: recargarCuentas } = useResource(`dep-cuentas:${proveedorId}`, () => httpClient.get(`/proveedores/${proveedorId}/cuentas`), { enabled: valor.activo && !!proveedorId });
  const poner = (campo) => (e) => onChange({ ...valor, [campo]: e.target.value });
  /* La cuenta recién cargada o corregida queda elegida. */
  const cargada = (c) => { onChange({ ...valor, cuentaId: String(c.id) }); recargarCuentas(); };
  /* Con una sola cuenta en la ficha, esa; al cambiar de proveedor, la elegida ya no vale. */
  useEffect(() => {
    if (!cuentas) return;
    if (cuentas.length === 1 && String(cuentas[0].id) !== valor.cuentaId) onChange({ ...valor, cuentaId: String(cuentas[0].id) });
    else if (valor.cuentaId && !cuentas.some((c) => String(c.id) === valor.cuentaId)) onChange({ ...valor, cuentaId: '' });
  }, [cuentas]); // eslint-disable-line react-hooks/exhaustive-deps

  const nombres = (colaboradores ?? []).map((u) => u.nombre).join(' o ');
  if (colaboradores && !colaboradores.length) {
    return <div className={s.hint} style={{ margin: '0 0 12px' }}>Para pedirle el depósito a tu colaborador, en Sistema › Usuarios y roles editá su usuario y tildá «Hace los depósitos a proveedores».</div>;
  }
  return (
    <div className={s.field}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <input type="checkbox" checked={valor.activo} onChange={(e) => onChange({ ...valor, activo: e.target.checked })} />
        Que lo deposite {nombres || 'el colaborador'}
      </label>
      {valor.activo && (
        <>
          <div className={s.hint} style={{ margin: '6px 0 10px' }}>
            No se registra todavía: le aparece en Depósitos con la cuenta para copiar. Cuando sube la foto, se registra el pago con lo que tildaste y sale de la caja central.
          </div>
          {cuentas?.length === 0 ? (
            <CuentaBancariaRapida proveedorId={proveedorId} cuentas={cuentas} onCargada={cargada} rojo />
          ) : (
            <div className={s.field}>
              <label htmlFor="qld-cuenta">A qué cuenta <span className={s.req}>*</span></label>
              <select id="qld-cuenta" value={valor.cuentaId} onChange={poner('cuentaId')}>
                <option value="">{cuentas ? 'Elegí la cuenta…' : 'Cargando sus cuentas…'}</option>
                {(cuentas ?? []).map((c) => <option key={c.id} value={c.id}>{[c.cbuAlias, c.titular, c.descripcion].filter(Boolean).join(' · ')}</option>)}
              </select>
              {cuentas && (
                <CuentaBancariaRapida
                  proveedorId={proveedorId} cuentas={cuentas} onCargada={cargada}
                  seleccionada={cuentas.find((c) => String(c.id) === valor.cuentaId) ?? null}
                />
              )}
            </div>
          )}
          <div className={s['form-grid']}>
            <div className={s.field}>
              <label htmlFor="qld-cuando">Para cuándo</label>
              <input id="qld-cuando" type="date" value={valor.paraCuando} onChange={poner('paraCuando')} />
            </div>
            <div className={s.field}>
              <label htmlFor="qld-nota">Nota para {nombres || 'el colaborador'}</label>
              <input id="qld-nota" value={valor.nota} maxLength={300} onChange={poner('nota')} placeholder="Opcional" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
