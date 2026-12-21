import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { esc, imprimirDocumento } from '@core/services/imprimir.js';
import { useProveedores } from '../../context/ProveedoresContext.jsx';
import { useResource } from '../../hooks/useResource.js';
import { errorMsg, provApi } from '../../services/proveedores.api.js';
import { copiarImagenResumen } from '../../services/resumenImagen.js';
import { fmt, saldoCuenta, textoResumenCuenta } from '@modules/ventas/domain/cuentasProveedor.js';
import { Btn, Di, ModalShell, Pill, Table, fmtFecha, fmtFechaHora, money, s } from '../ui.jsx';
import { CuentaPropiaSelect } from '@shared/components/CuentaPropiaSelect.jsx';
import { avisarCuentasCompletas } from '@core/layout/components/cuentasCompletas.js';
import { BuscadorProveedor } from '@shared/components/BuscadorProveedor.jsx';

const hoyISO = () => {
  const d = new Date(); const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const NUEVA = 'nueva';

/**
 * ALTA / EDICIÓN DE UNA CUENTA DISPONIBLE
 * ============================================================================
 * "A esta cuenta bancaria de este proveedor hay que hacerle llegar $X." Al
 * crearla se elige una cuenta de la ficha del proveedor o se carga una nueva
 * (que queda guardada en la ficha para la próxima). Una vez que recibió
 * transferencias, el titular y el alias quedan congelados: el importe se puede
 * subir (nunca por debajo de lo pagado), y el resto son tildes. «Puede pasarse
 * del monto» (0177) no se saca de una cuenta que ya se pasó.
 *
 * `sugerida` (20/11/2026): viene del banner «no hay cuentas disponibles
 * abiertas» — proveedor, lo que se le debe y la última cuenta bancaria que usó.
 * Arranca cargada con eso; se revisa y se guarda. Desde el estado de cuenta
 * (30/11/2026) trae además `saldo` y `enCuentas`: el importe se puede dejar,
 * achicar o volver a lo que falta mandar (ver domain/cuentaDesdeSaldo.js).
 */
export function CuentaDisponibleModal({ cuenta, sugerida, onChange }) {
  const { proveedores, act, closeModal, toast } = useProveedores();
  const editando = !!cuenta;
  const congelada = editando && cuenta.historia > 0;

  const [f, setF] = useState({
    proveedorId: cuenta?.proveedorId ?? sugerida?.proveedorId ?? '',
    bancaria: '',
    titular: cuenta?.titular ?? '',
    cbuAlias: cuenta?.cbuAlias ?? '',
    importe: cuenta ? String(cuenta.importe) : sugerida?.importe > 0 ? String(sugerida.importe) : '',
    fecha: cuenta?.fecha ? String(cuenta.fecha).slice(0, 10) : hoyISO(),
    prioritaria: !!cuenta?.prioritaria,
    puedePasarse: !!cuenta?.puedePasarse,
    ventaMinima: Number(cuenta?.ventaMinima) > 0 ? String(cuenta.ventaMinima) : '',
    enviado: !!cuenta?.enviado,
    corte: !!cuenta?.corte,
    observaciones: cuenta?.observaciones ?? '',
  });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const setBool = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.checked }));

  // Las cuentas bancarias de la ficha, apenas hay proveedor.
  const { data: bancarias } = useResource(
    `cta-disp-bancarias:${f.proveedorId}`,
    () => provApi.cuentas(Number(f.proveedorId)),
    { enabled: !editando && !!f.proveedorId },
  );
  // Con una sola en la ficha, queda elegida; sin ninguna, directo a cargar una.
  useEffect(() => {
    if (editando || !bancarias) return;
    /* La sugerida trae la última cuenta que usó el proveedor: si sigue en la
       ficha, esa; si ya no está, se carga de nuevo con su titular y alias. */
    if (sugerida && Number(f.proveedorId) === sugerida.proveedorId && (sugerida.cuentaId || sugerida.cbuAlias)) {
      const misma = bancarias.find((b) => b.id === sugerida.cuentaId)
        ?? bancarias.find((b) => b.cbuAlias && b.cbuAlias === sugerida.cbuAlias);
      setF((x) => (misma
        ? { ...x, bancaria: String(misma.id) }
        : { ...x, bancaria: NUEVA, titular: sugerida.titular ?? '', cbuAlias: sugerida.cbuAlias ?? '' }));
      return;
    }
    setF((x) => ({ ...x, bancaria: bancarias.length === 1 ? String(bancarias[0].id) : bancarias.length ? '' : NUEVA }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bancarias, editando]);

  const proveedor = useMemo(() => proveedores.find((p) => p.id === Number(f.proveedorId)), [proveedores, f.proveedorId]);
  const elegidaBancaria = (bancarias ?? []).find((b) => String(b.id) === f.bancaria);

  const guardar = async () => {
    if (!editando && !f.proveedorId) { toast('Elegí el proveedor.', 'err'); return; }
    if (!(Number(f.importe) > 0)) { toast('El importe a cubrir tiene que ser mayor a 0.', 'err'); return; }
    if (f.ventaMinima !== '' && !(Number(f.ventaMinima) >= 0)) { toast('La venta mínima tiene que ser un número (o quedar vacía).', 'err'); return; }
    if (!editando) {
      if (!f.bancaria) { toast('Elegí la cuenta bancaria, o cargá una nueva.', 'err'); return; }
      if (f.bancaria === NUEVA && (!f.titular.trim() || !f.cbuAlias.trim())) {
        toast('Poné el titular y el alias o CBU de la cuenta.', 'err'); return;
      }
      if (f.bancaria !== NUEVA && !elegidaBancaria?.titular && !f.titular.trim()) {
        toast('Esa cuenta de la ficha no tiene titular cargado: escribilo abajo.', 'err'); return;
      }
    }
    const comunes = {
      importe: r2(f.importe), fecha: f.fecha || undefined, prioritaria: f.prioritaria,
      puedePasarse: f.puedePasarse,
      ventaMinima: f.ventaMinima === '' ? 0 : r2(f.ventaMinima),
      observaciones: f.observaciones.trim(),
    };
    const res = await act(
      editando
        ? provApi.editarCuentaDisponible(cuenta.id, {
          ...comunes, enviado: f.enviado, corte: f.corte,
          ...(congelada ? {} : { titular: f.titular.trim(), cbuAlias: f.cbuAlias.trim() }),
        })
        : provApi.crearCuentaDisponible({
          ...comunes, proveedorId: Number(f.proveedorId),
          ...(f.bancaria === NUEVA
            ? { titular: f.titular.trim(), cbuAlias: f.cbuAlias.trim() }
            : { cuentaId: Number(f.bancaria), titular: f.titular.trim() || undefined }),
        }),
      editando ? 'Cuenta actualizada.' : 'Cuenta disponible creada: ya se ofrece en la caja.',
    );
    if (res) { onChange?.(); avisarCuentasCompletas(); }
  };

  return (
    <ModalShell
      title={editando ? `Cuenta de ${cuenta.proveedorNombre} · ${cuenta.titular}` : 'Nueva cuenta disponible'}
      subtitle={editando
        ? (congelada ? 'Ya recibió transferencias: el titular y el alias quedan congelados' : 'Todavía sin transferencias')
        : 'A qué cuenta del proveedor hay que hacerle llegar plata, y cuánta'}
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: editando ? 'Guardar' : 'Crear', clase: 'btn-primary', onClick: guardar },
      ]}
    >
      {!editando && (
        <>
          <div className={s.field}>
            <label>Proveedor <span className={s.req}>*</span></label>
            <BuscadorProveedor proveedores={proveedores} value={f.proveedorId} onChange={(v) => setF((x) => ({ ...x, proveedorId: v, bancaria: '' }))} autoFocus />
            {proveedor && Number(proveedor.minimoTransferencia) > 0 && (
              <div className={s.hint} style={{ margin: '4px 0 0' }}>
                Este proveedor no recibe transferencias menores a <strong>{money(proveedor.minimoTransferencia)}</strong> (salvo la que cierra la cuenta).
              </div>
            )}
          </div>
          {!!f.proveedorId && (
            <div className={s.field}>
              <label>Cuenta bancaria <span className={s.req}>*</span></label>
              <select value={f.bancaria} onChange={set('bancaria')}>
                <option value="">Elegí…</option>
                {(bancarias ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.titular ? `${b.titular} · ` : ''}{b.cbuAlias}{b.descripcion ? ` (${b.descripcion})` : ''}
                  </option>
                ))}
                <option value={NUEVA}>+ Otra cuenta (se guarda en la ficha)</option>
              </select>
            </div>
          )}
        </>
      )}

      {(editando || f.bancaria === NUEVA || (elegidaBancaria && !elegidaBancaria.titular)) && (
        <div className={s['form-grid']}>
          <div className={s.field}>
            <label>Titular {!congelada && <span className={s.req}>*</span>}</label>
            <input value={f.titular} onChange={set('titular')} disabled={congelada} placeholder="A nombre de quién está" />
          </div>
          {(editando || f.bancaria === NUEVA) && (
            <div className={s.field}>
              <label>Alias o CBU {!congelada && <span className={s.req}>*</span>}</label>
              <input value={f.cbuAlias} onChange={set('cbuAlias')} disabled={congelada} placeholder="alias.del.proveedor o CBU" />
            </div>
          )}
        </div>
      )}

      <div className={s['form-grid']}>
        <div className={s.field}>
          <label>A cubrir <span className={s.req}>*</span></label>
          <input type="number" min="0" step="0.01" value={f.importe} onChange={set('importe')} />
          {!editando && sugerida?.saldo > 0 && Number(f.proveedorId) === sugerida.proveedorId && (
            <div className={s.hint} style={{ margin: '4px 0 0', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>
                Saldo de su cuenta: <strong>{money(sugerida.saldo)}</strong>
                {sugerida.enCuentas > 0 && <> · ya hay <strong>{money(sugerida.enCuentas)}</strong> pedidos en cuentas disponibles abiertas</>}
              </span>
              {sugerida.importe > 0 && r2(f.importe) !== sugerida.importe && (
                <Btn small onClick={() => setF((x) => ({ ...x, importe: String(sugerida.importe) }))}>
                  {sugerida.enCuentas > 0 ? 'Poner lo que falta mandar' : 'Poner el saldo completo'}
                </Btn>
              )}
            </div>
          )}
          {congelada && (
            <div className={s.hint} style={{ margin: '4px 0 0' }}>
              {cuenta.pasado > 0
                ? <>Ya transferido: {money(cuenta.pagado)}, pasada por {money(cuenta.pasado)}. Si lo cambiás, no puede quedar por debajo de lo transferido.</>
                : <>Ya transferido: {money(cuenta.pagado)} — no se puede bajar de ahí.</>}
            </div>
          )}
        </div>
        <div className={s.field}>
          <label>Fecha</label>
          <input type="date" value={f.fecha} onChange={set('fecha')} />
        </div>
      </div>
      <div className={s.field}>
        <label>Solo para ventas desde</label>
        <input type="number" min="0" step="1" value={f.ventaMinima} onChange={set('ventaMinima')} placeholder="Vacío = en cualquier venta" />
        <div className={s.hint} style={{ margin: '4px 0 0' }}>
          {Number(f.ventaMinima) > 0
            ? <>La caja ofrece esta cuenta solo en ventas (o recibos) de <strong>{money(Number(f.ventaMinima))}</strong> o más.</>
            : 'Opcional: con un monto, la caja la ofrece solo en ventas de ese total o más.'}
        </div>
      </div>
      <div className={s.field}>
        <label>Observaciones</label>
        <input value={f.observaciones} onChange={set('observaciones')} placeholder="Opcional" />
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={f.prioritaria} onChange={setBool('prioritaria')} /> ★ Prioritaria (se ofrece primero)
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }} title={editando && cuenta.pasado > 0 ? 'Ya se pasó del monto: el tilde queda puesto.' : undefined}>
          <input type="checkbox" checked={f.puedePasarse} onChange={setBool('puedePasarse')} disabled={editando && cuenta.pasado > 0} /> Puede pasarse del monto
        </label>
        {editando && (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={f.enviado} onChange={setBool('enviado')} /> Resumen enviado al proveedor
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={f.corte} onChange={setBool('corte')} /> Corte (cerrar aunque no esté completa)
            </label>
          </>
        )}
      </div>
      {f.puedePasarse && (
        <div className={s.hint} style={{ margin: '6px 0 0' }}>
          Acepta un pago aunque supere lo que falta: ese pago la cierra, y lo de más queda <strong>a favor</strong> en la
          cuenta corriente del proveedor.
        </div>
      )}
    </ModalShell>
  );
}

/* ==================================================================== *
 * El resumen: lo que se le manda al proveedor
 * ==================================================================== */

/* 7/10/2026 (pedido del dueño): sin la columna Cliente, la fecha CON hora,
 * en el orden fecha y hora · monto · comprobante · observación, y
 * «Transferido» con marcador amarillo (print-color-adjust: si no, el
 * navegador saca el fondo al imprimir). */
const MARCADOR = 'background:#fff176;-webkit-print-color-adjust:exact;print-color-adjust:exact;';

function cuerpoResumen(cuenta, pagos) {
  const fila = (k, v, resaltar = false) => `<tr${resaltar ? ` style="${MARCADOR}"` : ''}><td class="chica"${resaltar ? ` style="${MARCADOR}"` : ''}><strong>${esc(k)}</strong></td><td${resaltar ? ` style="${MARCADOR}"` : ''}>${resaltar ? `<strong>${esc(v)}</strong>` : esc(v)}</td></tr>`;
  const filas = pagos.map((p) => `
    <tr>
      <td class="chica">${esc(fmtFechaHora(p.fecha))}</td>
      <td class="n"><strong>${esc(money(p.importe))}</strong></td>
      <td>${esc(p.documento?.etiqueta || '')}</td>
      <td>${esc(p.observaciones || '')}</td>
    </tr>`).join('');
  return `
    <h1>Historial de transferencias</h1>
    <div class="sub">${esc(cuenta.proveedorNombre)}</div>
    <table><tbody>
      ${fila('Titular', cuenta.titular)}
      ${fila('Alias / CBU', cuenta.cbuAlias)}
      ${fila('A cubrir', money(cuenta.importe))}
      ${fila('Transferido', `${money(cuenta.pagado)} en ${cuenta.cant} transferencia${cuenta.cant === 1 ? '' : 's'}`, true)}
      ${fila(saldoCuenta(cuenta)[0], money(saldoCuenta(cuenta)[1]))}
    </tbody></table>
    <table>
      <thead><tr><th>Fecha y hora</th><th style="text-align:right">Monto</th><th>Comprobante</th><th>Obs.</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>`;
}

export function ResumenCuentaModal({ cuentaId, onChange }) {
  const { closeModal, toast } = useProveedores();
  const { data, error, reload } = useResource(`cta-disp-resumen:${cuentaId}`, () => provApi.resumenCuenta(cuentaId));
  const cuenta = data?.cuenta;
  const pagos = data?.pagos ?? [];

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoResumenCuenta(cuenta, pagos, fmtFecha));
      toast('Resumen copiado: pegalo en el WhatsApp del proveedor.', 'ok');
    } catch { toast('No se pudo copiar al portapapeles.', 'err'); }
  };
  const imprimir = async () => {
    const ok = await imprimirDocumento('resumenCuentaDisponible', {
      titulo: `Transferencias · ${cuenta.proveedorNombre}`, cuerpo: cuerpoResumen(cuenta, pagos),
    });
    if (!ok) toast('El navegador bloqueó la ventana de impresión.', 'err');
  };
  /* La misma hoja como imagen, para pegarla en el WhatsApp del proveedor. */
  const [armandoImagen, setArmandoImagen] = useState(false);
  const enCurso = useRef(false);
  const copiarImagen = async () => {
    if (enCurso.current || !cuenta) return;
    enCurso.current = true; setArmandoImagen(true);
    try {
      const como = await copiarImagenResumen(cuenta, pagos);
      toast(como === 'copiada'
        ? 'Imagen copiada: pegala en el WhatsApp del proveedor (Ctrl+V).'
        : 'Se descargó la imagen: adjuntala en el WhatsApp del proveedor.', 'ok');
    } catch { toast('No se pudo armar la imagen.', 'err'); } finally { enCurso.current = false; setArmandoImagen(false); }
  };
  const marcarEnviado = async () => {
    try {
      await provApi.editarCuentaDisponible(cuenta.id, { enviado: true });
      toast('Marcada como enviada.', 'ok');
      reload(); onChange?.(); avisarCuentasCompletas();
    } catch (e) { toast(errorMsg(e), 'err'); }
  };

  return (
    <ModalShell
      title="Resumen para el proveedor"
      subtitle={cuenta ? `${cuenta.proveedorNombre} · ${cuenta.titular}` : ''}
      wide
      onClose={closeModal}
      footer={[
        { texto: 'Cerrar', clase: 'btn-ghost', onClick: closeModal },
        ...(cuenta && !cuenta.enviado ? [{ texto: 'Marcar enviado', clase: 'btn-ghost', onClick: marcarEnviado }] : []),
        { texto: 'Imprimir', clase: 'btn-ghost', onClick: imprimir },
        { texto: armandoImagen ? 'Armando imagen…' : 'Copiar como imagen', clase: 'btn-ghost', onClick: copiarImagen, disabled: armandoImagen || !cuenta },
        { texto: 'Copiar para WhatsApp', clase: 'btn-primary', onClick: copiar },
      ]}
    >
      {error && <div className={cx(s.callout, s.warn)}>{error}</div>}
      {cuenta && (
        <>
          <div className={s['detalle-grid']}>
            <Di label="Proveedor">{cuenta.proveedorNombre}</Di>
            <Di label="Titular"><strong>{cuenta.titular}</strong></Di>
            <Di label="Alias / CBU"><span className={s.mono}>{cuenta.cbuAlias}</span></Di>
            <Di label="A cubrir">{money(cuenta.importe)}</Di>
            <Di label="Transferido">{money(cuenta.pagado)} · {cuenta.cant} transf.</Di>
            <Di label={saldoCuenta(cuenta)[0]}>
              {cuenta.pasado > 0
                ? <><strong>{fmt(cuenta.pasado)}</strong> <span className={s.muted}>(a favor en la cuenta corriente)</span></>
                : cuenta.estado === 'cubierta' ? <Pill pill="est-recibida" label="cubierta" /> : <strong>{fmt(cuenta.falta)}</strong>}
            </Di>
          </div>
          <Table cols={[{ h: 'Fecha' }, { h: 'Cliente' }, { h: 'Comprobante' }, { h: 'Pago', num: true }, { h: 'Cajero' }, { h: 'Obs.' }]}
            empty="Todavía no recibió transferencias.">
            {pagos.map((p) => (
              <tr key={p.id}>
                <td>{fmtFechaHora(p.fecha)}</td>
                <td>{p.clienteNombre || '—'}</td>
                <td className={s.mono}>{p.documento?.etiqueta || '—'}</td>
                <td className={s.num}><strong>{money(p.importe)}</strong></td>
                <td>{p.usuarioNombre || '—'}</td>
                <td>{p.observaciones || <span className={s.muted}>—</span>}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </ModalShell>
  );
}

/**
 * PAGO PROPIO A UNA CUENTA (0151, 9/10/2026, pedido del dueño): Sabor y Aroma
 * transfiere desde su propia cuenta a la del proveedor, sin pasar por la caja.
 * Suma a «Pagado» de la cuenta y baja la deuda con el proveedor (queda como
 * pago a cuenta para aplicar a una factura, como los de los clientes). Es plata:
 * segunda confirmación y candado contra el doble clic.
 */
export function PagoPropioModal({ cuenta: c, onChange }) {
  const { act, closeModal, toast } = useProveedores();
  const [importe, setImporte] = useState(String(r2(c.falta)));
  const [fecha, setFecha] = useState(hoyISO());
  const [cuentaId, setCuentaId] = useState('');
  /* DE UN TERCERO (0211, 2/11/2026, pedido del dueño): la transferencia la hizo
   * otra persona desde SU cuenta. Mismo efecto que el pago propio (sin caja,
   * baja la deuda con el proveedor), pero sin cuenta de Sabor y Aroma. */
  const [deTercero, setDeTercero] = useState(false);
  const [tercero, setTercero] = useState('');
  const [referencia, setReferencia] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const enCurso = useRef(false);
  const n = r2(importe);
  const cambiar = (fn) => (e) => { fn(e.target.value); setConfirmando(false); };

  const registrar = async () => {
    if (!(n > 0)) { toast('Poné el importe que se transfirió.', 'err'); return; }
    if (deTercero && tercero.trim().length < 2) { toast('Escribí quién hizo la transferencia.', 'err'); return; }
    if (!c.puedePasarse && n > r2(c.falta) + 0.004) { toast(`A esta cuenta le faltan ${money(c.falta)}: no se puede pagar de más.`, 'err'); return; }
    if (!confirmando) { setConfirmando(true); return; }
    if (enCurso.current) return;
    enCurso.current = true;
    try {
      const ok = await act(
        provApi.pagoPropioCuenta(c.id, {
          importe: n, fecha,
          ...(deTercero ? { tercero: tercero.trim() } : { cuentaPropiaId: Number(cuentaId) || undefined }),
          referencia: referencia.trim() || undefined, observaciones: observaciones.trim() || undefined,
        }),
        deTercero
          ? `Pago de ${tercero.trim()} por ${money(n)} a ${c.proveedorNombre} (${c.titular}) registrado.`
          : `Pago propio de ${money(n)} a ${c.proveedorNombre} (${c.titular}) registrado.`,
      );
      if (ok) { onChange?.(); avisarCuentasCompletas(); }
    } finally { enCurso.current = false; }
  };

  return (
    <ModalShell
      title={`${deTercero ? 'Pago de un tercero' : 'Pago propio'} a ${c.proveedorNombre}`}
      subtitle={`${c.titular} · ${c.cbuAlias}`}
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: confirmando ? 'Sí, registrar' : 'Registrar pago', clase: 'btn-primary', onClick: registrar },
      ]}
    >
      <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
        {deTercero
          ? <>Una transferencia que hizo <strong>otra persona, desde su propia cuenta</strong>, a esta cuenta del proveedor. No pasa por la caja ni por ninguna cuenta de Sabor y Aroma:</>
          : <>Una transferencia que hiciste <strong>vos, desde la cuenta de Sabor y Aroma</strong>, a esta cuenta del proveedor. No pasa por la caja:</>} suma a «Pagado» y baja lo que le debés al proveedor (queda como pago a cuenta, para aplicar a su factura).
        A cubrir <strong>{money(c.importe)}</strong> · pagado <strong>{money(c.pagado)}</strong> · falta <strong>{money(c.falta)}</strong>.
        {c.puedePasarse && <> Esta cuenta <strong>puede pasarse del monto</strong>: lo de más queda a favor en la cuenta corriente del proveedor.</>}
      </div>
      <div className={s['form-grid']} style={{ marginTop: 12 }}>
        <div className={s.field}>
          <label>Importe <span className={s.req}>*</span></label>
          <input type="number" min="0" step="0.01" value={importe} onChange={cambiar(setImporte)} autoFocus />
          <button type="button" className={s.linkBtn} style={{ marginTop: 4, alignSelf: 'flex-start' }} onClick={() => { setImporte(String(r2(c.falta))); setConfirmando(false); }}>
            Todo lo que falta ({money(c.falta)})
          </button>
        </div>
        <div className={s.field}>
          <label>Fecha de la transferencia</label>
          <input type="date" value={fecha} max={hoyISO()} onChange={cambiar(setFecha)} />
        </div>
        <div className={s.field}>
          <label>¿De qué cuenta salió?</label>
          <select
            id="pago-cuenta-quien" value={deTercero ? 'tercero' : 'propia'} style={{ marginBottom: 6 }}
            onChange={(e) => { setDeTercero(e.target.value === 'tercero'); setConfirmando(false); }}
          >
            <option value="propia">Una cuenta de Sabor y Aroma</option>
            <option value="tercero">La cuenta de un tercero</option>
          </select>
          {deTercero
            ? <input id="pago-tercero" value={tercero} maxLength={80} onChange={cambiar(setTercero)} placeholder="¿Quién transfirió? Nombre del titular" />
            : <CuentaPropiaSelect aMano={false} value={cuentaId} onChange={(v) => { setCuentaId(v); setConfirmando(false); }} />}
        </div>
        <div className={s.field}>
          <label>Nº de operación</label>
          <input value={referencia} maxLength={120} onChange={cambiar(setReferencia)} placeholder="Opcional · ej: op. 123456" />
        </div>
        <div className={s.field}>
          <label>Observaciones</label>
          <input value={observaciones} maxLength={300} onChange={cambiar(setObservaciones)} placeholder="Opcional" />
        </div>
      </div>
      {confirmando && (
        <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
          ¿Registrás la transferencia de <strong>{money(n)}</strong> {deTercero ? <>que hizo <strong>{tercero.trim()}</strong> desde su cuenta</> : 'desde tu cuenta'} a <strong>{c.proveedorNombre}</strong> ({c.titular} · {c.cbuAlias})?{' '}
          {n > r2(c.falta) + 0.004
            ? `La cuenta queda cubierta y pasada por ${money(r2(n - c.falta))}: eso queda a favor en la cuenta corriente del proveedor.`
            : n >= r2(c.falta) - 0.004 ? 'La cuenta queda cubierta.' : `Le van a quedar ${money(r2(c.falta - n))} por cubrir.`}
        </div>
      )}
    </ModalShell>
  );
}

/**
 * ANULAR LA TRANSFERENCIA DE UNA VENTA CON NOTA DE CRÉDITO (21/12/2026, caso
 * RECALDE VICTOR / PECANES): la venta se cobró con una transferencia a esta
 * cuenta, se le hizo nota de crédito por el total y se volvió a cobrar con
 * otra transferencia, cuando el cliente transfirió una sola vez. Solo el
 * superadmin; la API exige la nota por el total y frena si está aplicado.
 */
export function AnularPagoConNotaModal({ pago: p, onChange }) {
  const { act, closeModal, toast } = useProveedores();
  const [motivo, setMotivo] = useState('');
  const enCurso = useRef(false);
  const anular = async () => {
    if (motivo.trim().length < 10) { toast('Escribí el motivo: qué pasó y cómo lo sabés.', 'err'); return; }
    if (enCurso.current) return;
    enCurso.current = true;
    try {
      const ok = await act(provApi.anularPagoConNota(p.id, motivo.trim()), 'Transferencia anulada.');
      if (ok) { onChange?.(); avisarCuentasCompletas(); }
    } finally { enCurso.current = false; }
  };
  return (
    <ModalShell
      title={`Anular la transferencia de ${money(p.importe)}`}
      subtitle={`${p.proveedorNombre} · ${p.titular} · Venta ${p.documento?.etiqueta ?? ''} · ${p.clienteNombre || ''}`}
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: 'Anular la transferencia', clase: 'btn-delete', onClick: anular },
      ]}
    >
      <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
        Esa venta tiene nota de crédito por el total. Usalo cuando el cliente <strong>no</strong> recuperó la plata: por ejemplo,
        se le hizo de nuevo la venta y se cargó otra transferencia por la misma plata. Vuelve a faltar ese importe en la cuenta y
        se anula el pago en la cuenta corriente de {p.proveedorNombre}. Si ya está aplicado a una factura, primero hay que desaplicarlo.
      </div>
      <div className={s.field}>
        <label>Motivo <span className={s.req}>*</span></label>
        <input autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: el cliente transfirió una sola vez; se volvió a facturar" />
      </div>
    </ModalShell>
  );
}

/** Anular un pago propio: con su espejo en la cuenta del proveedor (si ya se aplicó a una factura, la API frena). */
export function AnularPagoPropioModal({ pago: p, onChange }) {
  const { act, closeModal, toast } = useProveedores();
  const [motivo, setMotivo] = useState('');
  const enCurso = useRef(false);
  const anular = async () => {
    if (motivo.trim().length < 3) { toast('Escribí por qué se anula.', 'err'); return; }
    if (enCurso.current) return;
    enCurso.current = true;
    try {
      const ok = await act(provApi.anularPagoPropio(p.id, motivo.trim()), 'Pago propio anulado.');
      if (ok) { onChange?.(); avisarCuentasCompletas(); }
    } finally { enCurso.current = false; }
  };
  return (
    <ModalShell
      title={`Anular el pago propio de ${money(p.importe)}`}
      subtitle={`${p.proveedorNombre} · ${p.titular}`}
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: 'Anular', clase: 'btn-delete', onClick: anular },
      ]}
    >
      <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
        Vuelve a faltar ese importe en la cuenta y se anula también el pago en la cuenta corriente del proveedor. Si ya está
        aplicado a una factura, primero hay que desaplicarlo en Proveedores.
      </div>
      <div className={s.field}>
        <label>Motivo <span className={s.req}>*</span></label>
        <input autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: la transferencia rebotó" />
      </div>
    </ModalShell>
  );
}
