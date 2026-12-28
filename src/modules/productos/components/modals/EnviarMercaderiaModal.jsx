/**
 * ENVIAR MERCADERÍA (0272, pedido del dueño): el local que la tiene la manda
 * sin esperar que el otro la pida. Se elige a dónde va y qué, el stock queda
 * apartado, y sale cuando un administrador le da el visto bueno. Cargado por un
 * administrador ya lo tiene: sale directo, con su remito.
 */
import { useMemo, useRef, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { abrirVentanaImpresion } from '@core/services/imprimir.js';
import { useProductos } from '../../context/ProductosContext.jsx';
import { disponibleEn, filasParaEnviar, problemaDeCantidad } from '../../domain/envio.js';
import { ModalShell } from '../Modal.jsx';
import { sucursalOptions, sucursalOptionsOtras } from '../selectOptions.jsx';
import { Table, Btn, s } from '../ui.jsx';
import { imprimirRemitoTransferencia } from './TransferModals.jsx';

export function EnviarMercaderiaModal() {
  const { store, isAdmin, act, closeModal, toast } = useProductos();
  const [origenId, setOrigenId] = useState(store.state.ctx.sucursalId);
  const [destinoId, setDestinoId] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [observaciones, setObservaciones] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // Mueve stock: el doble clic no puede mandarlo dos veces (el estado llega un render tarde).
  const enVuelo = useRef(false);

  const { productos, stock } = store.state;
  const reglas = useMemo(() => ({ hay: disponibleEn(stock, origenId), libre: store.stockLibre }), [stock, origenId, store]);
  const resultados = useMemo(() => filasParaEnviar(productos, q, reglas), [productos, q, reglas]);
  const origen = store.getSucursal(origenId);
  const destino = store.getSucursal(destinoId);

  const cambiar = (fn) => { setConfirmando(false); setItems(fn); };
  const agregar = (fila) => {
    if (!fila) return;
    cambiar((xs) => (xs.some((x) => x.clave === fila.clave)
      ? xs.map((x) => (x.clave === fila.clave ? { ...x, cant: String((Number(x.cant) || 0) + 1) } : x))
      : [{ ...fila, cant: '1' }, ...xs]));
    setQ('');
  };
  const cambiarOrigen = (id) => {
    setOrigenId(id);
    if (id === destinoId) setDestinoId('');
    setConfirmando(false);
  };

  const enviar = async () => {
    if (!destinoId) { toast('Elegí a qué local va la mercadería.', 'err'); return; }
    if (!items.length) { toast('Agregá al menos un producto.', 'err'); return; }
    const mal = items.find((x) => problemaDeCantidad(x, reglas));
    if (mal) { toast(`${mal.p.nombre}: ${problemaDeCantidad(mal, reglas).toLowerCase()}.`, 'err'); return; }
    if (!confirmando) { setConfirmando(true); return; }
    if (enVuelo.current) return;
    enVuelo.current = true;
    setEnviando(true);
    // El remito sale solo si ya sale la mercadería; la ventana se abre en el clic o el navegador la bloquea.
    const ventana = isAdmin ? abrirVentanaImpresion() : null;
    let enviado = null;
    const ok = await act(store.enviarMercaderia({
      origenId, destinoId, observaciones: observaciones.trim(),
      items: items.map((x) => ({ productoId: x.p.id, presId: x.presId, cantidad: Number(x.cant) })),
    }), (r) => {
      enviado = r;
      return isAdmin
        ? `${r.codigo} en camino a ${destino.nombre}. Sale el remito.`
        : `${r.codigo} cargado y apartado del stock. Sale cuando un administrador le dé el visto bueno.`;
    });
    enVuelo.current = false;
    if (!ok) { ventana?.close(); setEnviando(false); setConfirmando(false); return; }
    if (!isAdmin) return;
    const t = store.state.transferencias.find((x) => x.id === enviado.id);
    if (t && !(await imprimirRemitoTransferencia(store, t, ventana))) {
      toast('El navegador bloqueó la impresión del remito: reimprimilo desde «Ver».', 'err');
    }
  };

  return (
    <ModalShell
      title="Enviar mercadería"
      subtitle="Para mandarle a otro local algo que no pidió"
      wide
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        {
          texto: enviando ? 'Enviando…' : confirmando ? `Sí, enviar ${items.length} producto${items.length === 1 ? '' : 's'} a ${destino?.nombre}` : 'Enviar mercadería',
          clase: 'btn-primary',
          onClick: enviar,
          disabled: enviando,
        },
      ]}
    >
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label htmlFor="envio-origen">Sale de</label>
          {isAdmin ? (
            <select id="envio-origen" value={origenId} onChange={(e) => cambiarOrigen(Number(e.target.value))}>
              {sucursalOptions(store)}
            </select>
          ) : <input id="envio-origen" value={origen?.nombre ?? ''} readOnly />}
        </div>
        <div className={s.field}>
          <label htmlFor="envio-destino">A qué local va <span className={s.req}>*</span></label>
          <select id="envio-destino" value={destinoId} onChange={(e) => { setDestinoId(Number(e.target.value) || ''); setConfirmando(false); }}>
            <option value="">Elegí el local…</option>
            {sucursalOptionsOtras(store, origenId)}
          </select>
        </div>
      </div>

      <div className={s.field}>
        <label htmlFor="envio-buscar">Qué se manda <span className={s.req}>*</span></label>
        <input
          id="envio-buscar"
          type="search"
          autoFocus
          autoComplete="off"
          placeholder="Buscá por nombre, marca o código y agregalo con Enter…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregar(resultados[0]); } }}
        />
      </div>
      {resultados.length > 0 && (
        <div className={s.card} style={{ padding: 0, margin: '0 0 12px', overflow: 'hidden' }}>
          {resultados.map((f) => (
            <div key={f.clave} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', borderBottom: '1px solid var(--crm-color-border)' }}>
              <span style={{ flex: 1 }}>
                <strong>{f.p.nombre}{f.p.tipo === 'granel' && ` · ${store.presLabel(f.p, f.presId)}`}</strong>
                <span className={s.muted}> · {f.p.marca || 'Sin marca'}</span>
              </span>
              <span className={s.mono} style={{ fontSize: 12.5 }}>hay {store.fmtCant(f.p, f.presId, reglas.hay(f.p.id, f.presId))}</span>
              <Btn small variant="btn-primary" onClick={() => agregar(f)}>Agregar</Btn>
            </div>
          ))}
        </div>
      )}
      {q.trim() && !resultados.length && <div className={s.hint}>Nada con stock en {origen?.nombre} coincide con «{q.trim()}».</div>}

      {items.length > 0 && (
        <Table cols={[{ h: 'Producto' }, { h: 'Hay', num: true }, { h: 'Cantidad', num: true }, { h: '' }]}>
          {items.map((x) => {
            const problema = problemaDeCantidad(x, reglas);
            const hay = reglas.hay(x.p.id, x.presId);
            return (
              <tr key={x.clave}>
                <td>{x.p.nombre}{x.p.tipo === 'granel' && <span className={s.muted}> · {store.presLabel(x.p, x.presId)}</span>}</td>
                <td className={cx(s.num, s.mono)}>{store.fmtCant(x.p, x.presId, hay)}</td>
                <td className={s.num}>
                  <input
                    type="number"
                    min="0"
                    step={store.unidadDe(x.p, x.presId) === 'kg' ? '0.001' : '1'}
                    aria-label={`Cantidad de ${x.p.nombre}`}
                    value={x.cant}
                    style={{ width: 90, textAlign: 'right', ...(problema && { borderColor: 'var(--crm-color-danger)' }) }}
                    onChange={(e) => { const cant = e.target.value; cambiar((xs) => xs.map((y) => (y.clave === x.clave ? { ...y, cant } : y))); }}
                  />
                  {problema && <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--crm-color-danger)' }}>{problema}</div>}
                  {/* Sin control de stock no frena, pero un 100 por 10 se tiene que ver antes de mandarlo. */}
                  {!problema && Number(x.cant) > hay + 1e-9 && <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--crm-color-accent-2)' }}>Es más de lo que hay</div>}
                </td>
                <td><Btn small variant="btn-delete" onClick={() => cambiar((xs) => xs.filter((y) => y.clave !== x.clave))}>Quitar</Btn></td>
              </tr>
            );
          })}
        </Table>
      )}

      <div className={s.field} style={{ marginTop: 12 }}>
        <label htmlFor="envio-obs">Observación</label>
        <input id="envio-obs" maxLength={500} placeholder="Por qué se manda (opcional)" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} />
      </div>
      <div className={s.hint}>
        {isAdmin
          ? 'Sale en el momento: la mercadería queda en tránsito y el otro local la recibe contando.'
          : 'La mercadería queda apartada del stock y sale cuando un administrador le da el visto bueno. El otro local la recibe contando.'}
      </div>
    </ModalShell>
  );
}
