import { useState } from 'react';
import { cuentasPropias } from '@core/services/cuentasPropias.js';
import { NOMBRE_NEGOCIO, negocioDe, useCuentasPropias } from '@shared/components/CuentaPropiaSelect.jsx';
import { errorMsg } from '@modules/ventas/services/ventas.api.js';
import { num } from '@modules/productos/domain/format.js';
import { Table, Btn, Pill, s } from '@modules/productos/components/ui.jsx';
import { Aviso, Bloque } from '../metricas/piezas.jsx';

/**
 * MIS CUENTAS (0207, 28/10/2026, pedido del dueño: «tengo varias cuentas
 * digitales, quiero elegir desde dónde sale el dinero»). Las cuentas propias de
 * las que salen las transferencias. Con al menos una activa, todo pago por
 * transferencia pide de cuál salió. Con pagos detrás no se borra: se desactiva.
 *
 * DE QUIÉN ES (0256, 10/12/2026, pedido del dueño): cada cuenta es de Sabor y
 * Aroma o de Coffit. Las de Coffit solo se ofrecen al registrar «Lo pagó
 * Coffit», y no cuentan en «¿Dónde está mi plata?».
 */
const SelectNegocio = ({ value, onChange }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="De quién es la cuenta">
    <option value="sya">De Sabor y Aroma</option>
    <option value="coffit">De Coffit</option>
  </select>
);
export function MisCuentas({ avisar }) {
  const { cuentas, error: errorLista } = useCuentasPropias();
  const [nombre, setNombre] = useState('');
  const [detalle, setDetalle] = useState('');
  const [negocio, setNegocio] = useState('sya');
  const [editando, setEditando] = useState(null); // { id, nombre, detalle, negocio }
  const [error, setError] = useState('');

  const guardar = async (fn, ok) => {
    setError('');
    try { await fn(); avisar('ok', ok); return true; } catch (e) { setError(errorMsg(e)); return false; }
  };
  const crear = async () => {
    if (!nombre.trim()) { setError('Escribí el nombre de la cuenta (por ejemplo «Mercado Pago»).'); return; }
    if (await guardar(() => cuentasPropias.crear({ nombre: nombre.trim(), detalle: detalle.trim(), negocio }), `Cuenta «${nombre.trim()}» de ${NOMBRE_NEGOCIO[negocio]} agregada.`)) {
      setNombre('');
      setDetalle('');
      setNegocio('sya');
    }
  };
  const guardarEdicion = async () => {
    if (await guardar(() => cuentasPropias.editar(editando.id, { nombre: editando.nombre.trim(), detalle: editando.detalle.trim(), negocio: editando.negocio }), 'Cuenta guardada.')) {
      setEditando(null);
    }
  };

  return (
    <Bloque
      titulo="Mis cuentas"
      sub="Las cuentas de las que salen las transferencias (Mercado Pago, bancos…). Con al menos una cargada, todo pago por transferencia pide de cuál salió; en el listado de pagos y en el estado de cuenta del proveedor se ve la cuenta y se puede filtrar por ella. Cada cuenta es de Sabor y Aroma o de Coffit: las de Coffit solo se ofrecen cuando el pago lo hace Coffit («Lo pagó Coffit») y no cuentan como plata tuya. Una cuenta con pagos no se borra: se desactiva."
    >
      <div className={s.toolbar}>
        <input value={nombre} maxLength={60} placeholder="Nombre (Mercado Pago, Galicia…)" onChange={(e) => setNombre(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && crear()} />
        <input value={detalle} maxLength={120} placeholder="Alias o CVU (opcional)" onChange={(e) => setDetalle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && crear()} />
        <SelectNegocio value={negocio} onChange={setNegocio} />
        <Btn variant="btn-primary" small onClick={crear}>Agregar</Btn>
      </div>
      {(error || errorLista) && <Aviso tono="warn">{error || errorMsg(errorLista)}</Aviso>}
      <Table cols={[{ h: 'Cuenta' }, { h: 'Alias o CVU' }, { h: 'De quién es' }, { h: 'Pagos', num: true }, { h: 'Estado' }, { h: 'Acciones', cls: 'actions-col' }]} empty={cuentas ? 'Todavía no cargaste ninguna.' : 'Cargando…'}>
        {(cuentas ?? []).map((c) => (editando?.id === c.id ? (
          <tr key={c.id}>
            <td><input value={editando.nombre} maxLength={60} autoFocus onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} /></td>
            <td><input value={editando.detalle} maxLength={120} onChange={(e) => setEditando({ ...editando, detalle: e.target.value })} /></td>
            <td><SelectNegocio value={editando.negocio} onChange={(v) => setEditando({ ...editando, negocio: v })} /></td>
            <td className={s.num}>{num(c.usos, 0)}</td>
            <td />
            <td className={s['actions-col']}>
              <div className={s['row-actions']}>
                <Btn small variant="btn-primary" onClick={guardarEdicion}>Guardar</Btn>
                <Btn small onClick={() => setEditando(null)}>Cancelar</Btn>
              </div>
            </td>
          </tr>
        ) : (
          <tr key={c.id} style={c.activa ? undefined : { opacity: 0.6 }}>
            <td>{c.nombre}</td>
            <td>{c.detalle || <span className={s.muted}>—</span>}</td>
            <td>{negocioDe(c) === 'coffit' ? <Pill pill="st-comprometido" label="Coffit" /> : 'Sabor y Aroma'}</td>
            <td className={s.num}>{num(c.usos, 0)}</td>
            <td><Pill pill={c.activa ? 'st-disponible' : 'st-retenido'} label={c.activa ? 'Activa' : 'Desactivada'} /></td>
            <td className={s['actions-col']}>
              <div className={s['row-actions']}>
                <Btn small onClick={() => setEditando({ id: c.id, nombre: c.nombre, detalle: c.detalle, negocio: negocioDe(c) })}>Editar</Btn>
                <Btn small onClick={() => guardar(() => cuentasPropias.editar(c.id, { activa: !c.activa }), c.activa ? 'Cuenta desactivada: no se ofrece más, sus pagos quedan.' : 'Cuenta activada.')}>
                  {c.activa ? 'Desactivar' : 'Activar'}
                </Btn>
              </div>
            </td>
          </tr>
        )))}
      </Table>
    </Bloque>
  );
}
