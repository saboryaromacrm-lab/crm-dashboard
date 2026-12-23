/**
 * ESPECIAL X3 › VENTAS Y ESTADÍSTICAS (18/12/2026, pedido de Lucas: «en
 * sección VENTAS X3 quiero ver las ventas que se hicieron y estadísticas con
 * esa lista de precios X3»).
 * ============================================================================
 * Lo que se vendió con la lista, en vivo (`GET /ventas-de-lista`): cuántos
 * tickets, unidades y plata, qué parte de los tickets del período la usaron,
 * si esos tickets son más grandes que el resto, la ganancia, y el detalle por
 * producto, día, local y vendedor, más los tickets uno por uno.
 *
 * Solo cuentan los RENGLONES vendidos con la X3: si el ticket llevó otras
 * cosas, su total entero se muestra aparte. El ahorro del cliente se estima
 * con el precio de góndola de HOY (la venta no guarda el de góndola de ese día).
 */
import { useEffect, useMemo, useState } from 'react';
import { useProductos } from '@modules/productos/context/ProductosContext.jsx';
import { filasX3, crearFilaMayorista } from '@modules/productos/domain/especialX3.js';
import { useVentas } from '../context/VentasContext.jsx';
import { ventasApi } from '../services/ventas.api.js';
import { nroComprobante } from '../domain/constants.js';
import { Btn, PanelHead, Stat, Table, VentaTag, fmtFechaHora, isoDate, money, num, s, usePaginado } from '../components/ui.jsx';

const hoy = () => isoDate(new Date());
const primeroDelMes = () => `${hoy().slice(0, 8)}01`;
const pct = (v) => (v == null ? '—' : `${num(v, 1)}%`);
/** Con dos decimales: la X3 arranca con porcentajes chicos (0,04 %) y a un decimal todo sería «0 %». */
const pct2 = (v) => (v == null ? '—' : `${num(v, 2)}%`);
const diaCorto = (d) => {
  const f = new Date(`${d}T12:00:00`);
  return f.toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit' });
};
/** Hoy va marcado: el día todavía no terminó. */
const etiquetaDia = (d) => (d === hoy() ? `hoy ${diaCorto(d)} · va en curso` : diaCorto(d));

export function VentasX3({ x3 }) {
  const { store } = useProductos();
  const { sucursales = [], openModal } = useVentas();
  const [desde, setDesde] = useState(primeroDelMes);
  const [hasta, setHasta] = useState(hoy);
  const [sucursalId, setSucursalId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [vez, setVez] = useState(0);

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    setError('');
    ventasApi.ventasDeLista({ listaId: x3.id, desde, hasta, sucursalId })
      .then((d) => { if (vivo) setData(d); })
      .catch((e) => { if (vivo) setError(e?.message || 'No se pudieron traer las ventas.'); })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [x3.id, desde, hasta, sucursalId, vez]);

  /* Góndola de hoy por producto, para estimar cuánto se ahorró el cliente. */
  const listas = store.state.listasCatalogo?.listas;
  const baseId = Number(store.state.configVentas?.listaBaseId) || null;
  const gondolaDe = useMemo(() => {
    const filas = filasX3(store.state.productos, { x3Id: x3.id, baseId, filaMayorista: crearFilaMayorista(listas ?? []) });
    return new Map(filas.filter((f) => f.gondola != null).map((f) => [f.productoId, { gondola: f.gondola, x3: f.x3 }]));
  }, [store.state.productos, x3.id, baseId, listas]);

  const productos = useMemo(() => (data?.productos ?? []).map((p) => {
    const g = p.presentacionId ? null : gondolaDe.get(p.productoId)?.gondola;
    const ahorro = g != null && p.precioPromedio != null && p.unidades > 0 ? Math.max(0, (g - p.precioPromedio) * p.unidades) : null;
    return { ...p, gondola: g ?? null, ahorro };
  }), [data, gondolaDe]);
  const conAhorro = productos.filter((p) => p.ahorro != null);
  const ahorroTotal = conAhorro.length ? conAhorro.reduce((a, p) => a + p.ahorro, 0) : null;

  /* Los que llevaron el mínimo y se cobraron a góndola: el descuento que el
   * cliente no tuvo, estimado con los precios de HOY (góndola − X3). */
  const escaparon = data?.seEscaparon ?? null;
  const descuentoNoDado = useMemo(() => {
    let tot = 0;
    let alguno = false;
    for (const v of escaparon?.ventas ?? []) {
      for (const x of v.renglones) {
        const g = gondolaDe.get(x.productoId);
        if (g?.gondola != null && g.x3 != null && g.x3 < g.gondola) { tot += (g.gondola - g.x3) * x.cantidad; alguno = true; }
      }
    }
    return alguno ? tot : null;
  }, [escaparon, gondolaDe]);
  const pagEscaparon = usePaginado(escaparon?.ventas ?? [], 'x3-escaparon', `${desde}|${hasta}|${sucursalId}`);

  const r = data?.resumen;
  const maxDia = Math.max(1, ...(data?.dias ?? []).map((d) => d.total));
  const pagVentas = usePaginado(data?.ventas ?? [], 'x3-ventas', `${desde}|${hasta}|${sucursalId}`);
  const pagProductos = usePaginado(productos, 'x3-ventas-productos', `${desde}|${hasta}|${sucursalId}`);
  const verVenta = (id) => openModal('detalleVenta', { ventaId: id, onCambio: () => setVez((n) => n + 1) });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      <PanelHead
        title={`${x3.nombre} · Ventas`}
        desc="Lo que se vendió con la lista, al momento. Cuentan solo los renglones cobrados con la X3; las devoluciones restan."
      />
      <div className={s.toolbar} style={{ margin: 0, flexWrap: 'wrap', alignItems: 'center' }}>
        <label htmlFor="x3v-desde" className={s.muted}>Desde</label>
        <input id="x3v-desde" type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} />
        <label htmlFor="x3v-hasta" className={s.muted}>Hasta</label>
        <input id="x3v-hasta" type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} />
        <select id="x3v-sucursal" value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
          <option value="">Todas las sucursales</option>
          {sucursales.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
        </select>
        <Btn small onClick={() => { setDesde(hoy()); setHasta(hoy()); }}>Hoy</Btn>
        <Btn small onClick={() => { setDesde(primeroDelMes()); setHasta(hoy()); }}>Este mes</Btn>
        <Btn small onClick={() => setVez((n) => n + 1)} disabled={cargando}>{cargando ? 'Trayendo…' : 'Actualizar'}</Btn>
      </div>

      {error && <div className={`${s.callout} ${s.warn}`} style={{ margin: 0 }}>{error}</div>}

      {r && (
        <>
          <div className={s.stats}>
            <Stat label="Tickets con la X3" value={num(r.tickets, 0)} nota={r.porcTickets == null ? null : `${pct(r.porcTickets)} de los ${num(r.ticketsPeriodo, 0)} tickets del período`} />
            <Stat label="Unidades vendidas con la X3" value={num(r.unidades, 0)} nota={`${num(r.productos, 0)} producto(s) distintos`} />
            <Stat label="Vendido con la X3 (con IVA)" value={money(r.total)} accent="accent-green" nota={r.notas ? `ya restadas ${num(r.notas, 0)} devolución(es)` : null} />
            <Stat
              label="Ganancia (sin IVA)" value={r.ganancia == null ? '—' : money(r.ganancia)}
              nota={r.margen == null ? 'sin costo cargado' : `margen ${pct(r.margen)}${r.coberturaCosto != null && r.coberturaCosto < 99.5 ? ` · con costo el ${pct(r.coberturaCosto)}` : ''}`}
            />
            <Stat
              label="Ticket promedio con X3" value={r.ticketPromedioCon == null ? '—' : money(r.ticketPromedioCon)}
              nota={r.ticketPromedioSin == null ? null : `sin X3: ${money(r.ticketPromedioSin)} · el ticket entero, con todo lo que llevó`}
            />
            <Stat
              label="Ahorro del cliente (estimado)" value={ahorroTotal == null ? '—' : money(ahorroTotal)}
              nota={conAhorro.length < productos.length ? `contra la góndola de hoy · sin dato en ${num(productos.length - conAhorro.length, 0)} producto(s) que ya no están en la X3` : 'contra el precio de góndola de hoy'}
            />
          </div>

          {data.participacion && <ParticipacionX3 p={data.participacion} nombre={x3.nombre} />}

          {r.tickets === 0 && (
            <div className={`${s.callout} ${s.info}`} style={{ margin: 0 }}>
              No hubo ventas con la <strong>{x3.nombre}</strong> en este período{sucursalId ? ' y sucursal' : ''}.
            </div>
          )}

          {escaparon?.tickets > 0 && (
            <div>
              <div className={s['section-title']}>Se escapó la X3: llevaron el mínimo y se cobró a góndola</div>
              <div className={`${s.callout} ${s.warn}`} style={{ margin: '0 0 var(--crm-space-2)' }}>
                <strong>{num(escaparon.tickets, 0)} ticket(s)</strong> con {num(escaparon.unidades, 0)} unidades de productos de la X3 cobradas a precio de góndola
                ({money(escaparon.cobrado)} con IVA)
                {descuentoNoDado != null && <> · el cliente se perdió unos <strong>{money(descuentoNoDado)}</strong> de descuento (con los precios de hoy)</>}.
                {' '}La caja avisa «Ya lleva 3: aplicá la ESPECIAL X3» pero no la aplica sola: hay que tocar <strong>Aplicar X3</strong>.
                <div className={s.muted} style={{ fontSize: 12, marginTop: 4 }}>
                  Es un «posible»: toma los productos como están hoy en la lista{x3.combinaMarca ? ' y suma los sabores de la misma marca' : ''}. Ojo con el cliente que no quiso el descuento o un producto agregado a la lista después.
                </div>
              </div>
              <Table
                cols={[{ h: 'Fecha' }, { h: 'Comprobante' }, { h: 'Sucursal' }, { h: 'Cobró' }, { h: 'Qué llevó' }, { h: 'Cobrado (góndola)', num: true }, { h: '' }]}
                pag={pagEscaparon}
              >
                {pagEscaparon.visibles.map((v) => (
                  <tr key={v.id}>
                    <td>{fmtFechaHora(v.fecha)}</td>
                    <td><VentaTag tipo={v.tipo} /> {nroComprobante(v)}</td>
                    <td>{v.sucursal}</td>
                    <td>{v.usuario}</td>
                    <td style={{ fontSize: 12.5 }}>{v.renglones.map((x) => `${num(x.cantidad, 0)} × ${x.nombre}`).join(' · ')}</td>
                    <td className={s.num}>{money(v.renglones.reduce((a, x) => a + x.total, 0))}</td>
                    <td><Btn small onClick={() => verVenta(v.id)}>Ver</Btn></td>
                  </tr>
                ))}
              </Table>
              {escaparon.hayMas && <div className={s.hint}>Se muestran los 200 más nuevos; los números de arriba cuentan todos.</div>}
            </div>
          )}

          {data.dias.length > 0 && (
            <div>
              <div className={s['section-title']}>Día por día</div>
              <Table cols={[{ h: 'Día' }, { h: 'Tickets', num: true }, { h: 'Unidades', num: true }, { h: 'Vendido con IVA', num: true }, { h: '' }]} movil="tabla">
                {/* De más nuevo a más viejo (pedido de Lucas 23/12: «siempre acomodame de más nuevo a más viejo»). */}
                {[...data.dias].sort((a, b) => b.dia.localeCompare(a.dia)).map((d) => (
                  <tr key={d.dia}>
                    <td>{etiquetaDia(d.dia)}</td>
                    <td className={s.num}>{num(d.tickets, 0)}</td>
                    <td className={s.num}>{num(d.unidades, 0)}</td>
                    <td className={s.num}>{money(d.total)}</td>
                    <td style={{ width: '35%' }}>
                      <div aria-hidden style={{ height: 8, borderRadius: 4, background: 'var(--crm-color-primary)', width: `${Math.max(2, (d.total / maxDia) * 100)}%` }} />
                    </td>
                  </tr>
                ))}
              </Table>
            </div>
          )}

          {productos.length > 0 && (
            <div>
              <div className={s['section-title']}>Por producto</div>
              <Table
                cols={[
                  { h: 'Producto' }, { h: 'Tickets', num: true }, { h: 'Unidades', num: true }, { h: 'Precio X3 c/u', num: true },
                  { h: 'Góndola hoy', num: true }, { h: 'Vendido con IVA', num: true }, { h: 'Ganancia', num: true }, { h: 'Margen', num: true }, { h: 'Ahorro cliente', num: true },
                ]}
                pag={pagProductos}
              >
                {pagProductos.visibles.map((p) => (
                  <tr key={`${p.productoId}-${p.presentacionId ?? 0}`}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.nombre}</div>
                      {p.marca && <div className={s.muted} style={{ fontSize: 12 }}>{p.marca}</div>}
                    </td>
                    <td className={s.num}>{num(p.tickets, 0)}</td>
                    <td className={s.num}>{num(p.unidades, 0)}</td>
                    <td className={s.num}>{p.precioPromedio == null ? '—' : money(p.precioPromedio)}</td>
                    <td className={s.num}>{p.gondola == null ? '—' : money(p.gondola)}</td>
                    <td className={s.num}>{money(p.total)}</td>
                    <td className={s.num}>{p.ganancia == null ? '—' : money(p.ganancia)}</td>
                    <td className={s.num}>{pct(p.margen)}</td>
                    <td className={s.num}>{p.ahorro == null ? '—' : money(p.ahorro)}</td>
                  </tr>
                ))}
              </Table>
            </div>
          )}

          {(data.sucursales.length > 0 || data.vendedores.length > 0) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 'var(--crm-space-4)' }}>
              {[['Por sucursal', data.sucursales], ['Por vendedor', data.vendedores]].map(([titulo, filas]) => (
                <div key={titulo}>
                  <div className={s['section-title']}>{titulo}</div>
                  <Table cols={[{ h: '' }, { h: 'Tickets', num: true }, { h: 'Unidades', num: true }, { h: 'Vendido con IVA', num: true }]} movil="tabla">
                    {filas.map((x) => (
                      <tr key={x.nombre}>
                        <td>{x.nombre}</td>
                        <td className={s.num}>{num(x.tickets, 0)}</td>
                        <td className={s.num}>{num(x.unidades, 0)}</td>
                        <td className={s.num}>{money(x.total)}</td>
                      </tr>
                    ))}
                  </Table>
                </div>
              ))}
            </div>
          )}

          {data.ventas.length > 0 && (
            <div>
              <div className={s['section-title']}>Los tickets</div>
              <Table
                cols={[
                  { h: 'Fecha' }, { h: 'Comprobante' }, { h: 'Sucursal' }, { h: 'Vendió' }, { h: 'Con la X3' },
                  { h: 'X3 con IVA', num: true }, { h: 'Ticket entero', num: true }, { h: '' },
                ]}
                pag={pagVentas}
              >
                {pagVentas.visibles.map((v) => (
                  <tr key={v.id}>
                    <td>{fmtFechaHora(v.fecha)}</td>
                    <td>
                      <VentaTag tipo={v.tipo} /> {nroComprobante(v)}
                      {v.cliente && <div className={s.muted} style={{ fontSize: 12 }}>{v.cliente}</div>}
                    </td>
                    <td>{v.sucursal}</td>
                    <td>{v.usuario}</td>
                    <td style={{ fontSize: 12.5 }}>{v.detalle}</td>
                    <td className={s.num}>{money(v.esNota ? -v.totalLista : v.totalLista)}</td>
                    <td className={s.num}>{money(v.totalTicket)}</td>
                    <td><Btn small onClick={() => verVenta(v.id)}>Ver</Btn></td>
                  </tr>
                ))}
              </Table>
              {data.hayMas && <div className={s.hint}>Se muestran los 500 tickets más nuevos; los números de arriba cuentan todos.</div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const fechaCorta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
/** El lunes de la semana del día (para agrupar períodos largos). */
const lunesDe = (d) => {
  const f = new Date(`${d}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() - ((f.getUTCDay() + 6) % 7));
  return f.toISOString().slice(0, 10);
};
const porcDe = (a, de) => (de > 0 ? (a / de) * 100 : null);

/**
 * ¿CRECE LA X3? (18/12/2026, pedido de Lucas: «cuánto me representa de la venta
 * total, para saber si realmente está creciendo o no»). La parte de la venta
 * total que salió con la lista, contra el período anterior del mismo largo, y
 * la serie día por día (semana por semana si el período pasa de un mes) para
 * ver la tendencia. El segundo % —de lo vendido de los productos de la X3,
 * cuánto salió con la X3— dice si la promo prende donde se puede aplicar.
 */
function ParticipacionX3({ p, nombre }) {
  const ant = p.anterior;
  const largo = Math.round((Date.parse(p.hasta) - Date.parse(p.desde)) / 86400000) + 1;
  const porSemana = largo > 31;
  const filas = useMemo(() => {
    if (!porSemana) return p.serie.map((x) => ({ ...x, etiqueta: diaCorto(x.dia) }));
    const g = new Map();
    for (const x of p.serie) {
      const k = lunesDe(x.dia);
      const e = g.get(k) ?? { dia: k, total: 0, lista: 0, productos: 0 };
      e.total += x.total; e.lista += x.lista; e.productos += x.productos;
      g.set(k, e);
    }
    return [...g.values()].map((x) => ({ ...x, etiqueta: `semana del ${fechaCorta(x.dia)}`, porcVenta: porcDe(x.lista, x.total), porcProductos: porcDe(x.lista, x.productos) }));
  }, [p.serie, porSemana]);
  const maxPorc = Math.max(0.0001, ...filas.map((x) => x.porcVenta ?? 0));
  /* 23/12, Lucas: «no entiendo ese cuadro, y siempre acomodame de más nuevo a
   * más viejo». Los días de antes de la primera venta con la X3 son todos 0 y
   * tapaban lo que importa: van juntos en una línea, y se pueden abrir. */
  const [verPrevios, setVerPrevios] = useState(false);
  const inicio = filas.findIndex((x) => x.lista !== 0);
  const previos = inicio > 0 ? filas.slice(0, inicio) : [];
  const conX3 = inicio >= 0 ? filas.slice(inicio) : [];
  const visibles = [...(verPrevios || inicio < 0 ? filas : conX3)].reverse();
  /* El ejemplo para leer la tabla: el último día terminado con ventas X3. */
  const ejemplo = [...conX3].reverse().find((x) => porSemana || x.dia !== hoy()) ?? conX3[conX3.length - 1];
  const dif = p.porcVenta != null && ant?.porcVenta != null ? p.porcVenta - ant.porcVenta : null;
  const veredicto = dif == null
    ? (ant && ant.total > 0 ? `En el período anterior (${fechaCorta(ant.desde)} al ${fechaCorta(ant.hasta)}) no hubo ventas con la ${nombre}.` : null)
    : Math.abs(dif) < 0.05
      ? `Igual que el período anterior (${fechaCorta(ant.desde)} al ${fechaCorta(ant.hasta)}): ${pct(ant.porcVenta)}.`
      : `${dif > 0 ? 'Creció' : 'Bajó'} ${num(Math.abs(dif), 1)} punto(s) contra el período anterior (${fechaCorta(ant.desde)} al ${fechaCorta(ant.hasta)}: ${pct(ant.porcVenta)}).`;

  return (
    <div>
      <div className={s['section-title']}>¿Crece? La {nombre} sobre la venta total</div>
      <div className={s.stats}>
        <Stat
          label="Parte de la venta total" value={p.porcVenta == null ? '—' : pct2(p.porcVenta)} accent={dif != null && dif > 0 ? 'accent-green' : undefined}
          nota={`${money(p.lista)} de ${money(p.total)} vendidos en el período (con IVA)`}
        />
        <Stat
          label="Período anterior" value={ant?.porcVenta == null ? '—' : pct2(ant.porcVenta)}
          nota={`${fechaCorta(ant.desde)} al ${fechaCorta(ant.hasta)} · ${money(ant.lista)} de ${money(ant.total)}`}
        />
        <Stat
          label="De lo vendido de sus productos" value={p.porcProductos == null ? '—' : pct2(p.porcProductos)}
          nota={`de ${money(p.productos)} vendidos de los productos que hoy están en la ${nombre}, ${money(p.lista)} salieron con la lista`}
        />
      </div>
      {veredicto && <div className={s.hint} style={{ marginTop: 6 }}>{veredicto}</div>}
      {ejemplo && (
        <div className={`${s.callout} ${s.info}`} style={{ margin: '8px 0' }}>
          <strong>Cómo se lee, con el {ejemplo.etiqueta}:</strong> el negocio vendió <strong>{money(ejemplo.total)}</strong> en total.
          {' '}De eso, <strong>{money(ejemplo.lista)}</strong> se cobró con el precio X3: el <strong>{pct2(ejemplo.porcVenta)}</strong> de la venta.
          {ejemplo.productos > 0 && (
            <>
              {' '}De los productos que están en la X3 se vendieron <strong>{money(ejemplo.productos)}</strong>;
              {' '}el <strong>{pct2(ejemplo.porcProductos)}</strong> salió con el precio X3 y el resto a precio de góndola
              (el cliente llevó menos de 3, o en la caja no se tocó «Aplicar X3»).
            </>
          )}
        </div>
      )}
      {previos.length > 0 && (
        <div className={s.hint} style={{ margin: '0 0 6px' }}>
          Del {fechaCorta(previos[0].dia)} al {fechaCorta(previos[previos.length - 1].dia)} no hubo ventas con la X3
          {' '}<Btn small onClick={() => setVerPrevios((v) => !v)}>{verPrevios ? 'Ocultar esos días' : 'Ver esos días'}</Btn>
        </div>
      )}
      {filas.length > 0 && (
        <Table
          cols={[
            { h: porSemana ? 'Semana' : 'Día' }, { h: 'Venta total del negocio', num: true }, { h: 'Cobrado con la X3', num: true },
            { h: '% de la venta total', num: true }, { h: '' }, { h: 'Vendido de productos de la X3 (con o sin X3)', num: true }, { h: '% que salió con X3', num: true },
          ]}
          movil="tabla"
        >
          {visibles.map((x) => (
            <tr key={x.dia}>
              <td style={{ whiteSpace: 'nowrap' }}>{porSemana ? x.etiqueta : etiquetaDia(x.dia)}</td>
              <td className={s.num}>{money(x.total)}</td>
              <td className={s.num}>{money(x.lista)}</td>
              <td className={s.num}>{x.porcVenta == null ? '—' : pct2(x.porcVenta)}</td>
              <td style={{ width: '20%' }}>
                <div aria-hidden style={{ height: 8, borderRadius: 4, background: 'var(--crm-color-primary)', width: `${Math.max(x.porcVenta ? 2 : 0, ((x.porcVenta ?? 0) / maxPorc) * 100)}%` }} />
              </td>
              <td className={s.num}>{money(x.productos)}</td>
              <td className={s.num}>{x.porcProductos == null ? '—' : pct2(x.porcProductos)}</td>
            </tr>
          ))}
        </Table>
      )}
      <div className={s.hint} style={{ marginTop: 6 }}>
        Con IVA y con las devoluciones restadas, igual que arriba. «Productos de la X3» son los que están hoy en la lista:
        si se agregó uno después, cuenta también para atrás.
      </div>
    </div>
  );
}

