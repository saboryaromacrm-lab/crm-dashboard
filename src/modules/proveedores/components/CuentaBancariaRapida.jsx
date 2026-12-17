/**
 * «NO TIENE CBU NI ALIAS» con la salida a mano (17/12/2026, pedido de Lucas).
 *
 * Antes el aviso mandaba a Proveedores › Padrón, y para ir había que cerrar el
 * pago a medio armar. Acá se carga la cuenta en el mismo lugar y queda guardada
 * en la FICHA del proveedor (no solo para este pago): la próxima vez ya está.
 *
 * Se suma a las que tenga: el `PUT /proveedores/:id/cuentas` reemplaza la lista
 * entera, así que se lee la de ahora y se manda con la nueva al final.
 * Solo para quien puede editar el padrón (las mismas llaves del `PUT`); el resto
 * ve a quién pedírselo.
 */
import { useState } from 'react';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { errorMsg } from '@modules/ventas/services/ventas.api.js';
import { s, Btn } from '@modules/productos/components/ui.jsx';
import { provApi } from '../services/proveedores.api.js';

const PERMISOS_CUENTAS_FICHA = ['compras.proveedores', 'gastos.proveedores', 'proveedores.padron'];

export function CuentaBancariaRapida({ proveedorId, onCargada, rojo = false }) {
  const { canAny } = usePermissions();
  const [abierto, setAbierto] = useState(false);
  const [f, setF] = useState({ titular: '', cbuAlias: '', descripcion: '' });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const puede = canAny(PERMISOS_CUENTAS_FICHA);
  const aviso = { margin: '0 0 8px', ...(rojo ? { color: 'var(--crm-color-danger)' } : {}) };

  if (!puede) {
    return <div className={s.hint} style={aviso}>No tiene CBU ni alias en su ficha. Pedile a quien administra proveedores que lo cargue (Proveedores › Padrón).</div>;
  }
  const poner = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const guardar = async () => {
    const cbuAlias = f.cbuAlias.trim();
    if (!cbuAlias) { setError('Escribí el CBU o el alias.'); return; }
    setGuardando(true); setError('');
    try {
      const actuales = await provApi.cuentas(proveedorId);
      if (actuales.some((c) => c.cbuAlias === cbuAlias)) { onCargada?.(); return; }
      await provApi.guardarCuentas(proveedorId, [
        ...actuales.map((c) => ({ cbuAlias: c.cbuAlias, titular: c.titular ?? '', descripcion: c.descripcion ?? '' })),
        { cbuAlias, titular: f.titular.trim(), descripcion: f.descripcion.trim() },
      ]);
      onCargada?.();
    } catch (e) {
      setError(errorMsg(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div style={{ marginBottom: 10 }}>
      <div className={s.hint} style={{ ...aviso, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span>No tiene CBU ni alias en su ficha.</span>
        {!abierto && <Btn small onClick={() => setAbierto(true)}>+ Cargarlo ahora</Btn>}
      </div>
      {abierto && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input aria-label="CBU o alias" value={f.cbuAlias} onChange={poner('cbuAlias')} placeholder="CBU de 22 dígitos o alias" style={{ flex: '1 1 200px' }} autoFocus />
            <input aria-label="Titular" value={f.titular} onChange={poner('titular')} placeholder="Titular (a nombre de quién)" style={{ flex: '1 1 180px' }} />
            <input aria-label="Banco" value={f.descripcion} onChange={poner('descripcion')} placeholder="Banco (opcional)" style={{ flex: '0 1 140px' }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
            <Btn small variant="btn-primary" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar en su ficha'}</Btn>
            <Btn small onClick={() => { setAbierto(false); setError(''); }} disabled={guardando}>Cancelar</Btn>
            <span className={s.hint} style={{ margin: 0 }}>Queda en la ficha del proveedor para las próximas veces.</span>
          </div>
          {error && <div className={s.hint} style={{ margin: '6px 0 0', color: 'var(--crm-color-danger)' }}>{error}</div>}
        </>
      )}
    </div>
  );
}
