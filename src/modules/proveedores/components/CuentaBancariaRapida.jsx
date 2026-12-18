/**
 * LAS CUENTAS DEL PROVEEDOR, DESDE EL PAGO (17/12/2026, pedidos de Lucas).
 *
 * Antes el aviso mandaba a Proveedores › Padrón, y para ir había que cerrar el
 * pago a medio armar. Acá se carga una cuenta nueva o se corrige la elegida en
 * el mismo lugar, y queda guardada en la FICHA (no solo para este pago).
 *
 *  - Sin cuentas: el aviso «No tiene CBU ni alias» con «+ Cargarlo ahora».
 *  - Con cuentas: «+ Otra cuenta» y, si hay una elegida, «Editar esta cuenta».
 *
 * Agregar va por `POST /proveedores/:id/cuentas` (no pisa las demás) y editar
 * por `PATCH …/cuentas/:cuentaId`, que conserva el id: el depósito pedido o la
 * cuenta disponible que la usan siguen apuntando a ella. `onCargada(cuenta)`
 * avisa cuál quedó, para elegirla.
 *
 * Solo para quien puede editar el padrón (las mismas llaves de la API); el
 * resto, sin cuentas, ve a quién pedírselo, y con cuentas no ve nada de esto.
 */
import { useState } from 'react';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { errorMsg } from '@modules/ventas/services/ventas.api.js';
import { s, Btn } from '@modules/productos/components/ui.jsx';
import { provApi } from '../services/proveedores.api.js';

const PERMISOS_CUENTAS_FICHA = ['compras.proveedores', 'gastos.proveedores', 'proveedores.padron'];
const VACIA = { titular: '', cbuAlias: '', descripcion: '' };

export function CuentaBancariaRapida({ proveedorId, cuentas = [], seleccionada = null, onCargada, rojo = false }) {
  const { canAny } = usePermissions();
  /* null = cerrado; 'nueva'; o la cuenta que se edita. */
  const [editando, setEditando] = useState(null);
  const [f, setF] = useState(VACIA);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const puede = canAny(PERMISOS_CUENTAS_FICHA);
  const sinCuentas = !cuentas?.length;
  const aviso = { margin: '0 0 8px', ...(rojo ? { color: 'var(--crm-color-danger)' } : {}) };

  if (!puede) {
    return sinCuentas
      ? <div className={s.hint} style={aviso}>No tiene CBU ni alias en su ficha. Pedile a quien administra proveedores que lo cargue (Proveedores › Padrón).</div>
      : null;
  }
  const abrir = (cuenta) => {
    setError('');
    setEditando(cuenta ?? 'nueva');
    setF(cuenta ? { titular: cuenta.titular ?? '', cbuAlias: cuenta.cbuAlias ?? '', descripcion: cuenta.descripcion ?? '' } : VACIA);
  };
  const cerrar = () => { setEditando(null); setError(''); };
  const poner = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const guardar = async () => {
    if (!f.cbuAlias.trim()) { setError('Escribí el CBU o el alias.'); return; }
    setGuardando(true); setError('');
    try {
      const datos = { cbuAlias: f.cbuAlias.trim(), titular: f.titular.trim(), descripcion: f.descripcion.trim() };
      const cuenta = editando === 'nueva'
        ? await provApi.agregarCuenta(proveedorId, datos)
        : await provApi.editarCuenta(proveedorId, editando.id, datos);
      setEditando(null);
      onCargada?.(cuenta);
    } catch (e) {
      setError(errorMsg(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div style={{ margin: sinCuentas ? '0 0 10px' : '6px 0 10px' }}>
      {!editando && (
        sinCuentas ? (
          <div className={s.hint} style={{ ...aviso, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span>No tiene CBU ni alias en su ficha.</span>
            <Btn small onClick={() => abrir(null)}>+ Cargarlo ahora</Btn>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn small onClick={() => abrir(null)}>+ Otra cuenta</Btn>
            {seleccionada && <Btn small onClick={() => abrir(seleccionada)}>Editar esta cuenta</Btn>}
          </div>
        )
      )}
      {editando && (
        <>
          <div className={s.hint} style={{ margin: '0 0 6px', fontWeight: 600 }}>
            {editando === 'nueva' ? (sinCuentas ? 'Cuenta del proveedor' : 'Otra cuenta del proveedor') : 'Corregir esta cuenta'}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input aria-label="CBU o alias" value={f.cbuAlias} onChange={poner('cbuAlias')} placeholder="CBU de 22 dígitos o alias" style={{ flex: '1 1 200px' }} autoFocus />
            <input aria-label="Titular" value={f.titular} onChange={poner('titular')} placeholder="Titular (a nombre de quién)" style={{ flex: '1 1 180px' }} />
            <input aria-label="Banco" value={f.descripcion} onChange={poner('descripcion')} placeholder="Banco (opcional)" style={{ flex: '0 1 140px' }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
            <Btn small variant="btn-primary" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar en su ficha'}</Btn>
            <Btn small onClick={cerrar} disabled={guardando}>Cancelar</Btn>
            <span className={s.hint} style={{ margin: 0 }}>Queda en la ficha del proveedor para las próximas veces.</span>
          </div>
          {error && <div className={s.hint} style={{ margin: '6px 0 0', color: 'var(--crm-color-danger)' }}>{error}</div>}
        </>
      )}
    </div>
  );
}
