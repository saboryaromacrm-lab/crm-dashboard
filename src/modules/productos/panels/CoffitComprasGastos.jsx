/**
 * COFFIT · COMPRAS DE MERCADERÍA Y GASTOS, EN DETALLE (29/9/2026)
 * ============================================================================
 * Pedido del dueño: *"necesito tener detallado de las cosas que se compran,
 * facturas ya sea de compras o de gastos, las que son para Coffit"*, y las dos
 * cosas separadas.
 *
 *  · COMPRAS DE MERCADERÍA — las facturas de compra con renglones de Coffit
 *    (artículos de uso exclusivo, renglones tildados «para Coffit» o la factura
 *    entera), por factura o por artículo. El total es el MISMO número que
 *    «Comprado para el café» del depósito y «Directo para Coffit» de Gerencia.
 *  · GASTOS — los gastos cargados con Negocio: Coffit, con sus renglones y
 *    agrupados por rubro.
 *
 * Cada pestaña pide lo suyo recién cuando se abre y con el período de arriba:
 * abrir Coffit no suma ninguna consulta.
 */
import { useEffect, useMemo, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { descargarCsv, csvNum } from '@shared/utils/csv.js';
import { TIPOS_DOC_GASTO, ESTADOS_GASTO } from '@modules/gastos/domain/constants.js';
import { useProductos } from '../context/ProductosContext.jsx';
import { money, num, fmtFecha } from '../domain/format.js';
import { TIPOS_COMPROBANTE } from '../domain/constants.js';
import { precioPorMedida } from '../domain/alPeso.js';
import { Table, Stat, Btn, Pill, usePaginado, s } from '../components/ui.jsx';
import { PagoDeCoffitBarra } from './CoffitPagoBarra.jsx';

const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
const nroDoc = (d) => `${d.letra} ${d.puntoVenta}-${String(d.numero || d.id).padStart(8, '0')}`;
const decimalesDe = (unidad) => (unidad === 'kg' ? 3 : 0);
const EPS = 0.009;

/*
 * LO QUE SE LE DEBE AL PROVEEDOR POR CADA FACTURA (16/11/2026, pedido del
 * dueño: «que desde compras también pueda tildar las cosas que pagó
 * directamente Coffit»). Sale de la misma lista que Coffit › Proveedores
 * (`cafeteria/proveedores`, desde siempre): saldo, si es compartida y cuánto
 * pagó ya Coffit, por id de factura.
 */
function usePagosDeFacturas() {
  const { store, toast } = useProductos();
  const [porDoc, setPorDoc] = useState(() => new Map());
  const [vuelta, setVuelta] = useState(0);
  const version = store.getVersion?.() ?? 0;
  useEffect(() => {
    let vivo = true;
    store.proveedoresCoffit({})
      .then((d) => {
        if (!vivo) return;
        const m = new Map();
        for (const p of d?.proveedores ?? []) {
          for (const doc of p.docs) m.set(doc.id, { ...doc, proveedorId: p.id, proveedorNombre: p.nombre });
        }
        setPorDoc(m);
      })
      .catch(() => { if (vivo) toast('No se pudo leer qué facturas están pagadas.', 'err'); });
    return () => { vivo = false; };
  }, [store, version, vuelta, toast]);
  return [porDoc, () => setVuelta((v) => v + 1)];
}

/** El período de arriba, compartido con el resto de la sección. */
function Periodo({ desde, hasta, setDesde, setHasta, children }) {
  return (
    <div className={s.toolbar}>
      <label className={s.hint} style={{ margin: 0 }}>
        Desde <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
      </label>
      <label className={s.hint} style={{ margin: 0 }}>
        Hasta <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
      </label>
      {children}
    </div>
  );
}

/** Pide `leer(filtros)` al abrir y cada vez que cambia el período o el store versiona. */
function useDelPeriodo(leer, desde, hasta, errorTxt) {
  const { store, toast } = useProductos();
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const version = store.getVersion?.() ?? 0;
  useEffect(() => {
    let vivo = true;
    setCargando(true);
    leer({ desde: desde || undefined, hasta: hasta || undefined })
      .then((d) => { if (vivo) setDatos(d); })
      .catch(() => { if (vivo) toast(errorTxt, 'err'); })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [leer, desde, hasta, version, toast, errorTxt]);
  return { datos, cargando };
}

/** Un conjunto de ids abiertos, con su interruptor. */
function useAbiertos() {
  const [abiertos, setAbiertos] = useState(() => new Set());
  const alternar = (id) => setAbiertos((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return [abiertos, alternar];
}

/*
 * EL FLETE DE CADA COMPRA (18/12/2026, pedido de Lucas: «el flete es parte del costo de
 * la mercadería a Coffit… y que si no tiene flete cargado avise, así sé si falta cargarlo»).
 */
const fechaCorta = (v) => { const d = new Date(v); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
function FleteDelDoc({ d }) {
  if (d.flete) {
    return (
      <span style={{ whiteSpace: 'nowrap' }}>
        <strong>{num(d.flete.pct ?? 0, 2)}%</strong> <span className={s.mono}>{money(d.flete.coffit)}</span>
        {!d.flete.cobrado && <div className={s.muted} style={{ fontSize: 11.5 }}>{d.tipo === 'remito' ? 'entra con la factura' : 'no se le cobra (antes del 17/11)'}</div>}
      </span>
    );
  }
  if (!d.sinFlete) return <span className={s.muted}>—</span>;
  const esp = d.sinFlete.esperando;
  if (esp.length) {
    return (
      <span style={{ color: 'var(--crm-color-warning)', fontWeight: 600, fontSize: 12.5 }} title={esp.map((x) => `${x.transporte} ${fechaCorta(x.fecha)} ${money(x.monto)}${x.referencia ? ` (dice ${x.referencia})` : ''}`).join('\n')}>
        ⚠ Hay {esp.length === 1 ? `un flete de ${esp[0].transporte} del ${fechaCorta(esp[0].fecha)}` : `${esp.length} fletes`} sin atar
      </span>
    );
  }
  return d.sinFlete.habituales > 0
    ? <span style={{ color: 'var(--crm-color-warning)', fontWeight: 600, fontSize: 12.5 }}>⚠ Sin flete cargado</span>
    : <span className={s.muted} style={{ fontSize: 12.5 }}>Sin flete cargado</span>;
}

function DetalleFlete({ d }) {
  if (d.flete) {
    return (
      <div className={s.hint} style={{ margin: '8px 0 0' }}>
        <strong>Flete de la entrega: {money(d.flete.entrega)}</strong> ({num(d.flete.pct ?? 0, 2)}% de lo que vale con IVA)
        {' — '}{d.flete.transportes.map((x) => `${x.transporte}${x.numero ? ` ${x.letra ?? ''} ${x.numero}`.replace(/\s+/g, ' ') : ''} del ${fechaCorta(x.fecha)} (${money(x.monto)})`).join(' + ')}.
        {' '}A Coffit le toca <strong>{money(d.flete.coffit)}</strong>: el mismo % sobre lo suyo
        {d.flete.cobrado ? ', y entra solo a su cuenta.' : d.tipo === 'remito' ? '; entra a su cuenta con la factura.' : '. No se le cobra: es de antes del 17/11 (quedó en el ajuste a cero).'}
      </div>
    );
  }
  if (!d.sinFlete) return null;
  const esp = d.sinFlete.esperando;
  return (
    <div className={s.hint} style={{ margin: '8px 0 0', color: esp.length || d.sinFlete.habituales ? 'var(--crm-color-warning)' : undefined }}>
      {esp.length
        ? <>Hay {esp.length === 1 ? 'un flete' : `${esp.length} fletes`} de este proveedor esperando su factura: {esp.map((x) => `${x.transporte} del ${fechaCorta(x.fecha)} por ${money(x.monto)}${x.referencia ? ` (dice «${x.referencia}»)` : ''}`).join('; ')}. Si trajo esta, abrí ese flete en Gastos y elegí esta factura en su renglón: el costo se actualiza solo.</>
        : d.sinFlete.habituales > 0
          ? <>Esta compra no tiene flete cargado y el proveedor suele venir con flete ({num(d.sinFlete.habituales, 0)} en los últimos 6 meses). Si vino con transporte, falta cargar su factura en Gastos.</>
          : <>Esta compra no tiene flete cargado. Si vino con transporte, falta cargar su factura en Gastos; si la trajo el proveedor, está bien así.</>}
    </div>
  );
}

const flecha = (abierto) => (
  <span aria-hidden="true" style={{ display: 'inline-block', width: 12, transition: 'transform .15s', transform: abierto ? 'rotate(90deg)' : 'none' }}>▸</span>
);

/* ==================================================================== *
 * COMPRAS DE MERCADERÍA
 * ==================================================================== */
export function CoffitCompras({ desde, hasta, setDesde, setHasta }) {
  const { store, openModal, toast } = useProductos();
  /* Desde Almacén las facturas no están en memoria (solo se cargan en Compras): primero se trae (19/12/2026). */
  const verComprobante = (id) => store.asegurarComprobante(id)
    .then(() => openModal('comprobanteDetalle', { id }))
    .catch((e) => toast(e?.data?.message || 'No se pudo traer la factura.', 'err'));
  const { datos, cargando } = useDelPeriodo(store.comprasCafeteria, desde, hasta, 'No se pudieron leer las compras de Coffit.');
  const [vista, setVista] = useState('factura');
  const [q, setQ] = useState('');
  const [abiertos, alternar] = useAbiertos();
  const [porDoc, recargarPagos] = usePagosDeFacturas();
  const [tildadas, setTildadas] = useState({});
  const elegidas = useMemo(
    () => [...porDoc.values()].filter((d) => tildadas[d.id] && d.saldo > EPS),
    [porDoc, tildadas],
  );
  const quitar = (ids) => setTildadas((m) => { const n = { ...m }; ids.forEach((id) => { delete n[id]; }); return n; });
  const tildar = (id) => setTildadas((m) => ({ ...m, [id]: !m[id] }));
  /* Lo tildado es de lo que se ve: al cambiar el período se arranca de cero. */
  useEffect(() => { setTildadas({}); }, [desde, hasta]);

  const documentos = useMemo(() => {
    const ql = norm(q.trim());
    const docs = datos?.documentos ?? [];
    if (!ql) return docs;
    return docs.filter((d) => norm(d.proveedor).includes(ql) || nroDoc(d).includes(q.trim())
      || d.items.some((it) => norm(it.nombre).includes(ql) || norm(it.codigoPropio).includes(ql)));
  }, [datos, q]);
  const articulos = useMemo(() => {
    const ql = norm(q.trim());
    const arts = datos?.articulos ?? [];
    return ql ? arts.filter((a) => norm(a.nombre).includes(ql) || norm(a.codigoPropio).includes(ql)) : arts;
  }, [datos, q]);

  const pagDocs = usePaginado(documentos, 'coffit-compras', `${desde}|${hasta}|${q}`);
  const pagArts = usePaginado(articulos, 'coffit-compras-art', `${desde}|${hasta}|${q}`);

  const exportar = () => {
    if (vista === 'articulo') {
      descargarCsv('coffit-compras-por-articulo.csv',
        ['Artículo', 'Código', 'Unidad', 'Cantidad', 'Costo promedio (precio final)', 'Sin IVA', 'A su cuenta', 'Comprobantes'],
        articulos.map((a) => [a.nombre, a.codigoPropio, a.unidad, csvNum(a.cantidad, 3), csvNum(a.costoPromedio), csvNum(a.neto), csvNum(a.aCuenta), a.documentos]));
      return;
    }
    const filas = [];
    for (const d of documentos) {
      for (const it of d.items) {
        filas.push([fmtFecha(d.fecha), TIPOS_COMPROBANTE[d.tipo]?.label || d.tipo, nroDoc(d), d.proveedor, d.sucursal,
          it.nombre, it.codigoPropio, it.unidad, csvNum(it.cantidad, 3), csvNum(it.costoUnitario), csvNum(it.descuento, 2),
          csvNum(it.iva, 1), csvNum(it.subtotal), csvNum(it.aCuenta)]);
      }
    }
    descargarCsv('coffit-compras.csv',
      ['Fecha', 'Tipo', 'Número', 'Proveedor', 'Sucursal', 'Artículo', 'Código', 'Unidad', 'Cantidad', 'Costo u.', 'Desc. %', 'IVA %', 'Sin IVA', 'A su cuenta'],
      filas);
  };

  const remitos = datos?.remitos ?? [];
  const docsFactura = (datos?.documentos ?? []).filter((d) => d.tipo === 'factura' || d.tipo === 'liquidacion');
  const fleteCobrado = docsFactura.reduce((a, d) => a + (d.flete?.cobrado ? d.flete.coffit : 0), 0);
  /* Las que hay que revisar (19/12/2026): un flete de su proveedor esperando factura, o un proveedor que suele traer flete.
   * Las de proveedores que nunca traen flete no son un aviso. */
  const aRevisar = docsFactura.filter((d) => d.sinFlete && (d.sinFlete.esperando.length || d.sinFlete.habituales > 0));
  const sinFlete = docsFactura.filter((d) => d.sinFlete);
  return (
    <>
      <div className={s.stats}>
        <Stat label="Comprado para Coffit (a su cuenta, precio final)" value={money(datos?.total ?? 0)} accent="accent-amber" />
        <Stat
          label="Flete de lo suyo (a su cuenta)" value={money(fleteCobrado)}
          nota={aRevisar.length
            ? `⚠ ${num(aRevisar.length, 0)} factura(s) para revisar: su proveedor suele traer flete y no está atado`
            : sinFlete.length ? 'ninguna espera flete' : 'todas con su flete'}
        />
        <Stat label="Facturas" value={num(datos?.facturas ?? 0, 0)} />
        <Stat label="Artículos distintos" value={num(datos?.articulos?.length ?? 0, 0)} />
        <Stat label="Remitos sin factura" value={num(remitos.length, 0)} />
      </div>

      <Periodo desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta}>
        <select className={s['select-inline']} value={vista} onChange={(e) => setVista(e.target.value)}>
          <option value="factura">Por factura</option>
          <option value="articulo">Por artículo</option>
        </select>
        <input
          type="search" placeholder="Buscar proveedor, número o artículo…" value={q}
          onChange={(e) => setQ(e.target.value)} style={{ minWidth: 220 }}
        />
        <Btn small onClick={exportar} disabled={!documentos.length}>Exportar CSV</Btn>
      </Periodo>

      {datos?.limitado && (
        <div className={cx(s.callout, s.warn)}>Hay más de 2.000 comprobantes en el período: acortá las fechas para verlos todos.</div>
      )}

      {vista === 'factura' && (
        <div className={s.callout} style={{ display: 'grid', gap: 8 }}>
          <div className={s.hint} style={{ margin: 0 }}>
            <strong>¿La pagó Coffit con su plata?</strong> Tildala en la columna «Pago» y registrala acá: queda pagada en la
            cuenta del proveedor, no sale plata de la empresa y en la cuenta con Coffit entra a su favor.
          </div>
          <PagoDeCoffitBarra elegidas={elegidas} onHechas={quitar} onPagado={recargarPagos} />
        </div>
      )}

      {vista === 'factura' ? (
        <Table
          cols={[
            { h: 'Pago' }, { h: 'Fecha' }, { h: 'Comprobante' }, { h: 'Proveedor' }, { h: 'Sucursal' },
            { h: 'Qué es de Coffit' }, { h: 'Flete' }, { h: 'Sin IVA', num: true }, { h: 'A su cuenta (precio final)', num: true },
          ]}
          empty={cargando ? 'Cargando…' : 'Ninguna compra para Coffit en el período.'}
          pag={pagDocs}
        >
          {pagDocs.visibles.map((d) => {
            const abierto = abiertos.has(d.id);
            const pago = porDoc.get(d.id);
            const debe = pago && pago.saldo > EPS;
            return [
              <tr key={d.id} className={s.clickable} onClick={() => alternar(d.id)} aria-expanded={abierto}>
                <td onClick={debe ? (e) => { e.stopPropagation(); tildar(d.id); } : undefined} style={{ whiteSpace: 'nowrap' }}>
                  {debe ? (
                    <label className={s.hint} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input type="checkbox" readOnly checked={!!tildadas[d.id]} aria-label={`Lo pagó Coffit: ${nroDoc(d)}`} />
                      debe {money(pago.saldo)}
                    </label>
                  ) : pago?.pagadoCoffit > EPS
                    ? <Pill pill="est-recibida" label="Lo pagó Coffit" />
                    : pago ? <span className={s.muted}>Pagada</span> : <span className={s.muted}>—</span>}
                </td>
                <td>{flecha(abierto)} {fmtFecha(d.fecha)}</td>
                <td>
                  {TIPOS_COMPROBANTE[d.tipo]?.label || d.tipo}{' '}
                  <span className={s.mono}>{nroDoc(d)}</span>
                </td>
                <td>{d.proveedor}</td>
                <td className={s.muted}>{d.sucursal || '—'}</td>
                <td>
                  {d.todo
                    ? <span className={s.badge}>Toda la factura</span>
                    : <span className={s.muted}>{d.items.length} renglón{d.items.length === 1 ? '' : 'es'} de {money(Math.abs(d.subtotalNeto))}</span>}
                </td>
                <td><FleteDelDoc d={d} /></td>
                <td className={cx(s.num, s.mono, s.muted)}>{money(d.neto)}</td>
                <td className={cx(s.num, s.mono)} style={{ fontWeight: 700 }}>{money(d.cuenta)}</td>
              </tr>,
              abierto && (
                <tr key={`${d.id}-det`}>
                  <td colSpan={9} style={{ background: 'var(--crm-color-surface-2, rgba(0,0,0,.03))' }}>
                    <table style={{ width: '100%', fontSize: 13 }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'left' }}>Artículo</th>
                          <th style={{ textAlign: 'right' }}>Cantidad</th>
                          <th style={{ textAlign: 'right' }}>Costo u. (factura)</th>
                          <th style={{ textAlign: 'right' }}>Desc.</th>
                          <th style={{ textAlign: 'right' }}>IVA</th>
                          <th style={{ textAlign: 'right' }}>A su cuenta</th>
                          <th style={{ textAlign: 'right' }} title="Lo que le toca de flete al renglón y cuánto es sobre lo de su cuenta">Flete</th>
                          <th style={{ textAlign: 'right' }} title="A su cuenta + el flete">Costo real</th>
                          <th style={{ textAlign: 'right' }} title="El costo real dividido por las unidades y por los kilos o litros">Le queda</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.items.map((it, i) => (
                          <tr key={i}>
                            <td>{it.nombre}{it.codigoPropio && <span className={s.muted}> · {it.codigoPropio}</span>}</td>
                            <td className={cx(s.num, s.mono)}>{num(it.cantidad, decimalesDe(it.unidad))} {it.unidad}</td>
                            <td className={cx(s.num, s.mono)}>{money(it.costoUnitario)}</td>
                            <td className={cx(s.num, s.mono)}>{it.descuento ? `${num(it.descuento, 1)}%` : '—'}</td>
                            <td className={cx(s.num, s.mono)}>{it.iva ? `${num(it.iva, 1)}%` : 'sin IVA'}</td>
                            <td className={cx(s.num, s.mono)}>{money(it.aCuenta)}</td>
                            <td className={cx(s.num, s.mono)} style={{ whiteSpace: 'nowrap' }}>
                              {it.flete ? <>{money(it.flete)}<div className={s.muted} style={{ fontSize: 11.5 }}>+{num(it.aCuenta ? (it.flete / it.aCuenta) * 100 : 0, 2)}%</div></> : <span className={s.muted}>—</span>}
                            </td>
                            <td className={cx(s.num, s.mono)} style={{ fontWeight: 600 }}>{money(it.aCuenta + (it.flete || 0))}</td>
                            <td className={cx(s.num, s.mono)} style={{ whiteSpace: 'nowrap' }}>
                              {(() => {
                                const m = precioPorMedida({ importe: it.aCuenta + (it.flete || 0), cantidad: it.cantidad, unidad: it.unidad, kg: it.kg, nombre: it.nombre });
                                const partes = [
                                  m.porU != null && <div key="u">{money(m.porU)}<span className={s.muted}> /{it.unidad === 'paq.' ? 'paq.' : 'u.'}</span></div>,
                                  m.porKg != null && <div key="kg" style={{ fontWeight: 700 }}>{money(m.porKg)}<span className={s.muted}> /kg</span></div>,
                                  m.porL != null && <div key="l" style={{ fontWeight: 700 }}>{money(m.porL)}<span className={s.muted}> /litro</span></div>,
                                ].filter(Boolean);
                                return partes.length ? partes : <span className={s.muted}>—</span>;
                              })()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <DetalleFlete d={d} />
                    <div style={{ marginTop: 6 }}>
                      <Btn small onClick={() => verComprobante(d.id)}>Ver el comprobante entero</Btn>
                    </div>
                  </td>
                </tr>
              ),
            ];
          })}
        </Table>
      ) : (
        <Table
          cols={[
            { h: 'Artículo' }, { h: 'Cantidad', num: true }, { h: 'Costo promedio (precio final)', num: true },
            { h: 'A su cuenta', num: true }, { h: 'Comprobantes', num: true },
          ]}
          empty={cargando ? 'Cargando…' : 'Ninguna compra para Coffit en el período.'}
          pag={pagArts}
        >
          {pagArts.visibles.map((a) => (
            <tr key={`${a.productoId}|${a.unidad}`}>
              <td>{a.nombre}{a.codigoPropio && <div className={s.hint} style={{ margin: 0 }}>{a.codigoPropio}</div>}</td>
              <td className={cx(s.num, s.mono)}>{num(a.cantidad, decimalesDe(a.unidad))} {a.unidad}</td>
              <td className={cx(s.num, s.mono)}>{money(a.costoPromedio)}/{a.unidad.replace('.', '')}</td>
              <td className={cx(s.num, s.mono)} style={{ fontWeight: 700 }}>{money(a.aCuenta)}</td>
              <td className={s.num}>{a.documentos}</td>
            </tr>
          ))}
        </Table>
      )}

      {remitos.length > 0 && (
        <>
          <div className={s['section-title']}>Remitos con mercadería de Coffit, todavía sin factura</div>
          <div className={s.hint} style={{ marginTop: 0 }}>
            La mercadería ya entró, pero la plata llega con la factura: <strong>no suman</strong> hasta
            que se cargue con «Llegó la factura».
          </div>
          <Table cols={[{ h: 'Fecha' }, { h: 'Remito' }, { h: 'Proveedor' }, { h: 'Renglones de Coffit', num: true }, { h: 'A precio del remito', num: true }]}>
            {remitos.map((d) => (
              <tr key={d.id} className={s.clickable} onClick={() => verComprobante(d.id)}>
                <td>{fmtFecha(d.fecha)}</td>
                <td className={s.mono}>{nroDoc(d)}</td>
                <td>{d.proveedor}</td>
                <td className={s.num}>{d.items.length}</td>
                <td className={cx(s.num, s.mono)}>{money(d.items.reduce((acc, it) => acc + it.subtotal, 0))}</td>
              </tr>
            ))}
          </Table>
        </>
      )}

      <div className={s.hint}>
        Entra acá la parte de Coffit de cada factura de compra: los artículos de <strong>uso exclusivo
        de Coffit</strong> y los renglones tildados <strong>«Para Coffit»</strong> (o la factura entera) al
        cargarla. <strong>Coffit paga precio final</strong>: a su cuenta va su parte con el IVA y las percepciones
        de la factura (el total del papel), aunque el crédito fiscal siga siendo de la empresa; cada renglón muestra
        su parte. Una liquidación o factura sin IVA (X, B, C) ya es precio final: ahí «sin IVA» y «a su cuenta» dan
        lo mismo. La nota de crédito resta. <strong>Gerencia</strong> («Directo para Coffit») muestra el neto, porque
        separa las compras de la empresa.
      </div>
    </>
  );
}

/* ==================================================================== *
 * GASTOS
 * ==================================================================== */
export function CoffitGastos({ desde, hasta, setDesde, setHasta }) {
  const { store } = useProductos();
  const { datos, cargando } = useDelPeriodo(store.gastosCafeteria, desde, hasta, 'No se pudieron leer los gastos de Coffit.');
  const [q, setQ] = useState('');
  const [rubro, setRubro] = useState('');
  const [abiertos, alternar] = useAbiertos();

  const lista = useMemo(() => {
    const ql = norm(q.trim());
    return (datos?.gastos ?? []).filter((g) => {
      if (rubro && g.rubro !== rubro) return false;
      if (!ql) return true;
      return norm(g.proveedor).includes(ql) || norm(g.descripcion).includes(ql) || norm(g.numero).includes(ql)
        || g.renglones.some((r) => norm(r.concepto).includes(ql));
    });
  }, [datos, q, rubro]);
  const pag = usePaginado(lista, 'coffit-gastos', `${desde}|${hasta}|${q}|${rubro}`);
  const totalLista = lista.reduce((a, g) => a + g.total, 0);

  const exportar = () => descargarCsv('coffit-gastos.csv',
    ['Fecha', 'Tipo', 'Número', 'Proveedor', 'Rubro', 'Sucursal', 'Descripción', 'Neto', 'IVA', 'Total', 'A su cuenta', 'Estado'],
    lista.map((g) => [fmtFecha(g.fecha), TIPOS_DOC_GASTO[g.tipoDoc] || g.tipoDoc, g.numero, g.proveedor, g.rubro, g.sucursal,
      g.descripcion, csvNum(g.neto), csvNum(g.iva), csvNum(g.total), csvNum(g.paraCuenta), ESTADOS_GASTO[g.estado]?.label || g.estado]));

  return (
    <>
      <div className={s.stats}>
        <Stat label="Gastos de Coffit (con IVA)" value={money(datos?.total ?? 0)} />
        <Stat label="A su cuenta (precio final)" value={money(datos?.totalCuenta ?? 0)} accent="accent-amber" />
        <Stat label="Comprobantes" value={num(datos?.gastos?.length ?? 0, 0)} />
        <Stat label="Rubros" value={num(datos?.porRubro?.length ?? 0, 0)} />
      </div>

      {(datos?.porRubro?.length ?? 0) > 0 && (
        <div className={s.chipRow}>
          {datos.porRubro.map((r) => (
            <button
              key={r.rubro} type="button" className={s.chip}
              style={{ cursor: 'pointer', ...(rubro === r.rubro ? { background: 'var(--crm-color-primary)', color: 'var(--crm-color-primary-contrast)' } : {}) }}
              onClick={() => setRubro(rubro === r.rubro ? '' : r.rubro)}
              title={rubro === r.rubro ? 'Ver todos los rubros' : `Ver solo ${r.rubro}`}
            >
              {r.rubro} · <strong>{money(r.total)}</strong> <span style={{ opacity: 0.7 }}>({r.cantidad})</span>
            </button>
          ))}
        </div>
      )}

      <Periodo desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta}>
        <input
          type="search" placeholder="Buscar proveedor, número o concepto…" value={q}
          onChange={(e) => setQ(e.target.value)} style={{ minWidth: 220 }}
        />
        {(q || rubro) && <span className={s.hint} style={{ margin: 0 }}>Lo filtrado suma <strong>{money(totalLista)}</strong></span>}
        <Btn small onClick={exportar} disabled={!lista.length}>Exportar CSV</Btn>
      </Periodo>

      {datos?.limitado && (
        <div className={cx(s.callout, s.warn)}>Hay más de 2.000 gastos en el período: acortá las fechas para verlos todos.</div>
      )}

      <Table
        cols={[
          { h: 'Fecha' }, { h: 'Comprobante' }, { h: 'Proveedor' }, { h: 'Rubro' },
          { h: 'Descripción' }, { h: 'Estado' }, { h: 'Total', num: true }, { h: 'A su cuenta', num: true },
        ]}
        empty={cargando ? 'Cargando…' : 'Ningún gasto de Coffit en el período.'}
        pag={pag}
      >
        {pag.visibles.map((g) => {
          const abierto = abiertos.has(g.id);
          const est = ESTADOS_GASTO[g.estado] || {};
          const conDetalle = g.renglones.length > 0;
          return [
            <tr
              key={g.id} className={conDetalle ? s.clickable : undefined}
              onClick={conDetalle ? () => alternar(g.id) : undefined} aria-expanded={conDetalle ? abierto : undefined}
            >
              <td>{conDetalle ? flecha(abierto) : <span style={{ display: 'inline-block', width: 12 }} />} {fmtFecha(g.fecha)}</td>
              <td>
                {TIPOS_DOC_GASTO[g.tipoDoc] || g.tipoDoc}
                {g.numero && <span className={s.mono}> {g.letra} {g.numero}</span>}
              </td>
              <td>{g.proveedor || <span className={s.muted}>—</span>}</td>
              <td>{g.rubro}</td>
              <td className={s.muted}>{g.descripcion || '—'}{g.sucursal && <div className={s.hint} style={{ margin: 0 }}>{g.sucursal}</div>}</td>
              <td><Pill pill={est.pill} label={est.label || g.estado} /></td>
              <td className={cx(s.num, s.mono)}>{money(g.total)}</td>
              <td className={cx(s.num, s.mono)} style={{ fontWeight: 700 }}>{money(g.paraCuenta)}</td>
            </tr>,
            abierto && (
              <tr key={`${g.id}-det`}>
                <td colSpan={8} style={{ background: 'var(--crm-color-surface-2, rgba(0,0,0,.03))' }}>
                  {g.renglones.map((r, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', maxWidth: 520 }}>
                      <span>{r.concepto || '—'}</span><span className={s.mono}>{money(r.monto)}</span>
                    </div>
                  ))}
                  <div className={s.hint} style={{ margin: '4px 0 0' }}>
                    Neto {money(g.neto)} · IVA {money(g.iva)} · Total {money(g.total)}
                  </div>
                </td>
              </tr>
            ),
          ];
        })}
      </Table>

      <div className={s.hint}>
        Son los gastos cargados en <strong>Gastos</strong> con <strong>Negocio: Coffit</strong>. A su cuenta
        corriente entran por su <strong>total, con IVA y percepciones</strong>: Coffit paga precio final; la nota de
        crédito resta. Cambiar el negocio de un gasto queda registrado en la auditoría. Para que uno aparezca acá, se elige
        ese negocio al cargarlo.
      </div>
    </>
  );
}
