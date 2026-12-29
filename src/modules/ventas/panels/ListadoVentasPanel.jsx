/**
 * VENTAS — el listado de lo que pasó por el mostrador
 * ============================================================================
 * Es la pantalla que responde "¿qué se vendió?". Hasta que existió, la única
 * lista de ventas del sistema vivía dentro del detalle de un cliente: no había
 * forma de mirar el día, buscar un ticket viejo ni ver cuánto vendió cada
 * cajero.
 *
 * DOS REGLAS DE FONDO:
 *
 *  1. QUIÉN VE QUÉ. Administración (admin y superadmin) ve todo y filtra por lo
 *     que quiera. El resto ve SOLO la sucursal donde está operando y solo las
 *     ventas del mostrador: el selector de sucursal ni aparece, y el cajero no
 *     puede mirar la facturación de las otras bocas. No es un adorno de la
 *     vista — la consulta sale con la sucursal clavada.
 *  2. LA PLATA NO CUENTA LO ANULADO. Una venta anulada sigue en la lista (hay
 *     que poder auditarla) pero no suma en los totales. Los totales, además,
 *     son del FILTRO ENTERO y no de la página que se está viendo: "vendí $X
 *     hoy" tiene que sumar las 300 ventas del día, no las 20 visibles.
 *
 * El paginado lo corta el servidor (`usePaginadoServidor`): la tabla de ventas
 * crece para siempre y bajarla entera para paginar en memoria es tráfico tirado.
 *
 * CON `tienda` (28/10/2026, pedido del dueño) es Tienda online › Ventas
 * online: solo lo que vino del sitio, por tienda y con su reparto.
 */
import { useMemo, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { descargarCsv, csvNum } from '@shared/utils/csv.js';
import { useVentas } from '../context/VentasContext.jsx';
import { useResource } from '../hooks/useResource.js';
import { ventasApi, errorMsg } from '../services/ventas.api.js';
import { codigoDe } from '../offline/ventaLocal.js';
import { imprimirVenta } from '@core/services/imprimir.js';
import {
  MEDIOS_COBRADOS, ESTADOS_VENTA, ENTREGAS, ORIGENES_PEDIDO, TIPOS_VENTA, esEnvio, nroComprobante, esNotaCredito,
} from '../domain/constants.js';
import {
  MarcaOffline, Table, PanelHead, Stat, Btn, Pill, VentaEstadoPill, VentaTag,
  usePaginadoServidor, money, num, fmtFechaHora, isoDate, s,
} from '../components/ui.jsx';

/** Una barra partida al 100 %: qué parte es cada una (los % van escritos al lado). */
function Reparto({ partes }) {
  const total = partes.reduce((a, x) => a + Math.max(0, Number(x.valor) || 0), 0);
  return (
    <span style={{ display: 'flex', height: 12, borderRadius: 4, overflow: 'hidden', gap: 2, background: 'var(--crm-color-surface-2, rgba(0,0,0,.05))' }}>
      {total > 0 && partes.map((x) => {
        const v = Math.max(0, Number(x.valor) || 0);
        return v > 0 ? <span key={x.clave} style={{ width: `${(v / total) * 100}%`, background: x.color }} /> : null;
      })}
    </span>
  );
}

/** Un renglón del reparto: color, nombre, importe, % y el detalle chico. */
function FilaReparto({ color, nombre, importe, pct, detalle }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: color }} />
        <span>{nombre}:</span>
        <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(importe)}</strong>
        <strong>{pct == null ? '—' : `${num(pct, 1)}%`}</strong>
      </div>
      {detalle && <div className={s.hint} style={{ margin: '0 0 0 18px' }}>{detalle}</div>}
    </div>
  );
}

/** Una fila de barra: nombre, barra al % y el importe con su % y los tickets. */
function FilaBarra({ nombre, pct, importe, ventas, color = 'var(--crm-color-primary)' }) {
  return (
    <>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={nombre}>{nombre}</span>
      <span style={{ height: 10, background: 'var(--crm-color-surface-2, rgba(0,0,0,.05))', borderRadius: 4, overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: color, borderRadius: '0 4px 4px 0' }} />
      </span>
      {/* En el teléfono los tickets bajan de renglón antes que salirse de la tarjeta. */}
      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        <span style={{ whiteSpace: 'nowrap' }}><strong>{money(importe)}</strong> · <strong>{pct == null ? '—' : `${num(pct, 1)}%`}</strong></span>
        <span className={s.hint} style={{ margin: 0, whiteSpace: 'nowrap' }}> · {num(ventas, 0)} tk</span>
      </span>
    </>
  );
}

const GRILLA_BARRA = { display: 'grid', gridTemplateColumns: 'minmax(72px, 1fr) minmax(40px, 2fr) auto', gap: 8, alignItems: 'center' };

/**
 * POR MODALIDAD (12/10/2026, pedido del dueño): cada modalidad con su % del
 * total; tocándola se despliegan sus listas, con su % DENTRO de la modalidad.
 */
function PorModalidad({ modalidades }) {
  const [abiertas, setAbiertas] = useState(() => new Set());
  const alternar = (k) => setAbiertas((xs) => { const n = new Set(xs); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  if (!modalidades?.length) return <div className={s.hint}>Sin ventas en el período.</div>;
  return modalidades.map((m) => {
    const k = m.modalidadId ?? 'sin';
    const abierta = abiertas.has(k);
    return (
      <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <button
          type="button" onClick={() => alternar(k)} aria-expanded={abierta}
          style={{ ...GRILLA_BARRA, width: '100%', padding: 0, border: 0, background: 'none', cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
          title={abierta ? 'Ocultar sus listas' : 'Ver sus listas de precios'}
        >
          <FilaBarra nombre={`${abierta ? '▾' : '▸'} ${m.nombre}`} pct={m.pct} importe={m.importe} ventas={m.ventas} />
        </button>
        {abierta && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, margin: '0 0 6px 16px', paddingLeft: 10, borderLeft: '2px solid var(--crm-color-border)' }}>
            {m.listas.map((l) => (
              <div key={l.listaId ?? 'sin'} style={GRILLA_BARRA}>
                <FilaBarra nombre={l.nombre} pct={l.pct} importe={l.importe} ventas={l.ventas} color="var(--crm-color-primary-soft, #86efac)" />
              </div>
            ))}
            <div className={s.hint} style={{ margin: 0 }}>% de cada lista dentro de {m.nombre}.</div>
          </div>
        )}
      </div>
    );
  });
}

/**
 * POR SUCURSAL (15/10/2026, pedido del dueño): lo vendido de cada local con su
 * % del total (la misma cuenta que «Vendido») y sus tickets. Tocar un local
 * filtra el listado por él; tocarlo de nuevo saca el filtro.
 */
function PorSucursal({ sucursales, elegida, elegir }) {
  if (!sucursales?.length) return <div className={s.hint}>Sin ventas en el período.</div>;
  return sucursales.map((x) => {
    const activa = String(x.sucursalId ?? '') === String(elegida);
    return (
      <button
        key={x.sucursalId ?? 'sin'} type="button" onClick={() => elegir(activa ? '' : String(x.sucursalId ?? ''))} aria-pressed={activa}
        style={{ ...GRILLA_BARRA, width: '100%', padding: 0, border: 0, background: 'none', cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
        title={`Ticket promedio ${money(x.promedio)} · ${activa ? 'tocá para ver todas' : 'tocá para ver solo esta sucursal'}`}
      >
        <FilaBarra nombre={`${activa ? '● ' : ''}${x.nombre}`} pct={x.pct} importe={x.importe} ventas={x.tickets} />
      </button>
    );
  });
}

/** Un color fijo por medio de pago: el color sigue al medio, no a su puesto en el ranking. */
const COLOR_MEDIO = {
  efectivo: '#16a34a', transferencia: '#2563eb', tarjeta_debito: '#7c3aed', tarjeta_credito: '#db2777',
  qr: '#0891b2', qr_mp: '#f97316', cheque: '#a16207', transferencia_proveedor: '#4f46e5', otro: '#64748b',
  nota_credito: '#a8a29e',
};

/*
 * LOS NOMBRES DE LOS MEDIOS EN EL LISTADO, con el QR de Mercado Pago APARTE
 * (3/10/2026, pedido del dueño). El servidor marca `qr_mp` los cobros del QR de
 * la caja (referencia «MP …»); «QR / billetera» queda para los QR cobrados por
 * fuera. No va en `MEDIOS_PAGO`: esa lista arma también los medios de la caja.
 */
const NOMBRE_MEDIO = Object.fromEntries(Object.entries(MEDIOS_COBRADOS).flatMap(([k, v]) => (k === 'qr' ? [[k, v], ['qr_mp', 'QR Mercado Pago']] : [[k, v]])));

/** Un dato de la rentabilidad: nombre arriba, número abajo. */
function DatoRenta({ nombre, valor, color }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className={s.hint} style={{ margin: 0 }}>{nombre}</div>
      <div style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color }}>{valor}</div>
    </div>
  );
}

/** `isoDate` es LOCAL (no UTC): a las 22 h de acá "hoy" sigue siendo hoy. */
const hoyIso = () => isoDate(new Date());
const diasAtras = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return isoDate(d);
};
const primeroDelMes = () => {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

/** Los atajos de fecha que se usan de verdad en el mostrador. */
const RANGOS = [
  { id: 'hoy', label: 'Hoy', calc: () => ({ desde: hoyIso(), hasta: hoyIso() }) },
  { id: 'ayer', label: 'Ayer', calc: () => ({ desde: diasAtras(1), hasta: diasAtras(1) }) },
  { id: 'semana', label: 'Últimos 7 días', calc: () => ({ desde: diasAtras(6), hasta: hoyIso() }) },
  { id: 'mes', label: 'Este mes', calc: () => ({ desde: primeroDelMes(), hasta: hoyIso() }) },
  { id: 'todo', label: 'Todo', calc: () => ({ desde: '', hasta: '' }) },
];

/*
 * CON QUÉ PAGÓ EL CLIENTE POR EL QR (0131, 3/10/2026, pedido del dueño): el
 * mismo QR de la caja se paga con dinero en cuenta, débito o crédito, y a la
 * casa no le cuesta lo mismo. El servidor trae el tipo, las cuotas y —solo a
 * administración— lo que descontó Mercado Pago y lo que quedó.
 */
const TIPO_PAGO_MP = {
  account_money: 'Dinero en cuenta', debit_card: 'Débito', credit_card: 'Crédito', prepaid_card: 'Prepaga',
  ticket: 'Efectivo (cupón)', bank_transfer: 'Transferencia', sin_datos: 'Sin datos todavía',
};
const textoPagoMp = (mp) => (mp
  ? `${TIPO_PAGO_MP[mp.tipo] || mp.tipo || 'Sin datos'}${mp.cuotas > 1 ? ` · ${mp.cuotas} cuotas` : ''}`
  : '');
const ayudaPagoMp = (mp) => [
  textoPagoMp(mp),
  mp?.comision != null && `Mercado Pago descontó ${money(mp.comision)}`,
  mp?.interesCliente > 0 && `el cliente pagó ${money(mp.interesCliente)} de interés`,
  mp?.neto != null && `te quedaron ${money(mp.neto)}`,
].filter(Boolean).join(' · ');

/** Los medios de pago de un ticket, cortitos: «Efectivo» o «Efectivo +1». */
function Medios({ medios }) {
  if (!medios?.length) return <span className={s.muted}>—</span>;
  const label = NOMBRE_MEDIO[medios[0].medio] || medios[0].medio;
  const mp = medios.find((m) => m.mp)?.mp;
  const sub = mp ? <div className={s.muted} style={{ fontSize: 12 }} title={ayudaPagoMp(mp)}>{textoPagoMp(mp)}</div> : null;
  if (medios.length === 1) return <span title={mp ? ayudaPagoMp(mp) : undefined}>{label}{sub}</span>;
  return (
    <span title={medios.map((m) => `${NOMBRE_MEDIO[m.medio] || m.medio}: ${money(m.importe)}${m.mp ? ` (${ayudaPagoMp(m.mp)})` : ''}`).join(' · ')}>
      {label} <span className={s.muted}>+{medios.length - 1}</span>{sub}
    </span>
  );
}

/** El QR de Mercado Pago del filtro, por cómo pagó el cliente (solo administración). */
function ResumenMercadoPago({ mp }) {
  if (!mp) return null;
  return (
    <div style={{ borderTop: '1px solid var(--crm-color-border, #e5e7eb)', paddingTop: 8, marginTop: 4, display: 'grid', gap: 4 }}>
      <div style={{ fontSize: 13 }}>
        <strong>Cobrado por QR de Mercado Pago: {money(mp.importe)}</strong> en {mp.cobros} cobro{mp.cobros === 1 ? '' : 's'}
        {' · '}Mercado Pago descontó <strong>{money(mp.comision)}</strong>{' · '}te quedaron <strong>{money(mp.neto)}</strong>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 18px', fontSize: 12.5 }}>
        {mp.porTipo.map((t) => (
          <span key={t.tipo}>
            {TIPO_PAGO_MP[t.tipo] || t.tipo}: <strong>{money(t.importe)}</strong>
            <span className={s.muted}>
              {' '}({t.cobros}{t.enCuotas ? `, ${t.enCuotas} en cuotas` : ''}{t.comision > 0 ? ` · descontó ${money(t.comision)}` : ''})
            </span>
          </span>
        ))}
      </div>
      {mp.sinComision > 0 && (
        <div className={s.hint} style={{ margin: 0 }}>
          {mp.sinComision} cobro{mp.sinComision === 1 ? '' : 's'} todavía sin el detalle de Mercado Pago: se completa{mp.sinComision === 1 ? '' : 'n'} solo{mp.sinComision === 1 ? '' : 's'} en unos minutos.
        </div>
      )}
    </div>
  );
}

/** Un color fijo por tienda, como los medios de pago. */
const COLOR_TIENDA = { minorista: '#db2777', mayorista: '#2563eb' };

/** Cómo se entregó el pedido de la tienda (3/11/2026): retiro en el local o envío a domicilio (cadete o sin costo). */
function Entrega({ entrega }) {
  if (!entrega) return <span className={s.muted}>—</span>;
  if (!esEnvio(entrega)) return ENTREGAS[entrega] ?? entrega;
  return (
    <>
      Envío a domicilio
      <div className={s.hint} style={{ margin: 0 }}>{ENTREGAS[entrega]}</div>
    </>
  );
}

/** Las ventas de la tienda online: las dos tiendas o una. */
const TIENDAS = [['tienda', 'Todas'], ['minorista', ORIGENES_PEDIDO.minorista.label], ['mayorista', ORIGENES_PEDIDO.mayorista.label]];

export function ListadoVentasPanel({ tienda = false }) {
  const { sucursales, usuarios, clientes, ctx, openModal, esJefe, toast } = useVentas();

  /* La sucursal del puesto manda para todos menos administración. */
  const sucursalFija = esJefe ? null : (ctx.sucursalId ?? null);
  /* Las de la tienda son menos: arrancan mostrando todo (3/11/2026, pedido del dueño; antes el mes). */
  const rangoInicial = tienda ? 'todo' : 'hoy';
  const origenInicial = tienda ? 'tienda' : '';

  const [rango, setRango] = useState(rangoInicial);
  const [desde, setDesde] = useState(() => RANGOS.find((r) => r.id === rangoInicial).calc().desde);
  const [hasta, setHasta] = useState(() => RANGOS.find((r) => r.id === rangoInicial).calc().hasta);
  const [sucursalId, setSucursalId] = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [cajaSesionId, setCajaSesionId] = useState('');
  const [estado, setEstado] = useState('');
  const [medioPago, setMedioPago] = useState('');
  const [origen, setOrigen] = useState(origenInicial);
  /* Sin permiso de jefe, solo mostrador: el pedido mayorista y la orden web los
   * trabaja administración en sus propias pantallas. La de la tienda va por su origen. */
  const origenPedido = tienda ? origen : sucursalFija ? 'pos' : (origen || undefined);
  const [conOferta, setConOferta] = useState(false);
  /** Las hechas sin internet (29/12/2026): '' | todas | revisar. */
  const [offline, setOffline] = useState('');
  /*
   * LA PESTAÑA "SIN FACTURAR" (0073): los tickets provisorios que salieron con
   * ARCA caído. Al activarla el rango salta a "Todo" — una venta pendiente
   * puede ser de la semana pasada, y la pestaña existe justamente para que no
   * se pierda detrás de un filtro de fecha.
   */
  const [soloSinFacturar, setSoloSinFacturar] = useState(false);
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');

  const aplicarRango = (id) => {
    const r = RANGOS.find((x) => x.id === id);
    if (!r) return;
    const { desde: d, hasta: h } = r.calc();
    setRango(id); setDesde(d); setHasta(h);
  };

  /* La firma de los filtros: identifica el pedido y reinicia el paginado. */
  const firma = [
    desde, hasta, sucursalFija ?? sucursalId, usuarioId, clienteId, cajaSesionId,
    estado, medioPago, origenPedido, conOferta ? '1' : '',
    soloSinFacturar ? 'sf' : '', offline, buscaAplicada,
  ].join('|');

  // El total llega en la respuesta, así que el paginado arranca sin saberlo y
  // se acomoda con el primer resultado.
  const [total, setTotal] = useState(0);
  const pag = usePaginadoServidor(total, 'ventas-listado', firma);

  const filtros = {
    desde: desde || undefined,
    hasta: hasta || undefined,
    sucursalId: sucursalFija ?? (sucursalId || undefined),
    usuarioId: usuarioId || undefined,
    clienteId: clienteId || undefined,
    cajaSesionId: cajaSesionId || undefined,
    estado: estado || undefined,
    medioPago: medioPago || undefined,
    origen: origenPedido,
    conOferta: conOferta ? 'true' : undefined,
    sinFacturar: soloSinFacturar ? 'true' : undefined,
    offline: offline || undefined,
    q: buscaAplicada || undefined,
  };

  const { data, loading, error, reload } = useResource(
    `ventas-listado:${firma}:${pag.offset}:${pag.limit}`,
    () => ventasApi.listadoVentas({ ...filtros, offset: pag.offset, limit: pag.limit })
      .then((r) => { setTotal(r.total); return r; }),
  );

  /*
   * El GLOBITO de la pestaña es GLOBAL (sin fechas ni filtros): tiene que
   * avisar que hay tickets provisorios esperando aunque se esté mirando otro
   * día. Consulta mínima (limit 1, solo el total) con su índice parcial.
   */
  const { data: badgeSF, reload: recargarBadge } = useResource(
    'ventas-sin-facturar-badge',
    () => ventasApi.listadoVentas({ sinFacturar: 'true', limit: 1 }),
    // En «Ventas concretadas» no va: cuenta todas las ventas, no las de la tienda.
    { enabled: !tienda },
  );
  const pendientesGlobal = badgeSF?.total ?? 0;

  const alternarSinFacturar = () => {
    setSoloSinFacturar((v) => {
      // Al entrar a la pestaña, el rango se abre a "Todo": lo pendiente no
      // puede esconderse detrás del filtro "Hoy".
      if (!v) aplicarRango('todo');
      return !v;
    });
  };

  const filas = data?.filas ?? [];
  const t = data?.totales;

  const hayFiltro = !!(usuarioId || clienteId || cajaSesionId || estado || medioPago
    || origen !== origenInicial || conOferta || soloSinFacturar || offline || buscaAplicada
    || (!sucursalFija && sucursalId) || rango !== rangoInicial);

  const limpiar = () => {
    setUsuarioId(''); setClienteId(''); setCajaSesionId(''); setEstado('');
    setMedioPago(''); setOrigen(origenInicial); setConOferta(false); setSoloSinFacturar(false); setOffline('');
    setBusca(''); setBuscaAplicada(''); setSucursalId('');
    aplicarRango(rangoInicial);
  };

  /* Los turnos que aparecen en el resultado: alcanza para el corte "por turno"
   * sin pedir la lista entera de sesiones de caja. */
  const turnosVisibles = useMemo(() => {
    const vistos = new Map();
    for (const v of filas) if (v.cajaSesionId) vistos.set(v.cajaSesionId, v.sucursalNombre);
    return [...vistos.entries()].sort((a, b) => b[0] - a[0]);
  }, [filas]);

  const cajeros = useMemo(
    () => usuarios.filter((u) => u.activo !== false).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [usuarios],
  );

  /**
   * El CSV exporta lo que se está viendo (la página), y lo dice. Exportar el
   * filtro entero sería pedir todo de nuevo al servidor: si hace falta, se
   * sube el tamaño de página y se vuelve a exportar.
   */
  const exportar = () => descargarCsv(
    `ventas-${desde || 'todo'}.csv`,
    ['Comprobante', 'Tipo', 'Fecha', 'Sucursal', 'Cajero', 'Cliente', 'Turno', 'Renglones',
      'Unidades', 'Medios de pago', 'Descuento', 'De ofertas', 'Neto', 'IVA', 'Total', 'Estado', 'Origen', 'Entrega', 'Offline'],
    filas.map((v) => [
      nroComprobante(v), TIPOS_VENTA[v.tipo]?.label ?? v.tipo, fmtFechaHora(v.fecha),
      v.sucursalNombre, v.cajeroNombre, v.clienteNombre, v.cajaSesionId ? `#${v.cajaSesionId}` : '',
      v.renglones, csvNum(v.unidades),
      (v.medios || []).map((m) => `${NOMBRE_MEDIO[m.medio] || m.medio} ${csvNum(m.importe)}`).join(' + '),
      csvNum(v.descuentoTotal), csvNum(v.ofertaDescuento), csvNum(v.subtotalNeto), csvNum(v.ivaTotal),
      csvNum(v.total), ESTADOS_VENTA[v.estado]?.label ?? v.estado,
      v.tienda ? ORIGENES_PEDIDO[v.tienda].label : v.origen === 'pos' ? 'Mostrador' : 'Pedido',
      v.entrega ? `${esEnvio(v.entrega) ? 'Envío a domicilio · ' : ''}${ENTREGAS[v.entrega] ?? v.entrega}` : '',
      v.sinInternet ? `${codigoDe(v.claveLocal)} · ${v.sinInternet}` : '',
    ]),
  );

  const abrirDetalle = (v) => openModal('detalleVenta', { ventaId: v.id, onCambio: reload });

  /*
   * REIMPRIMIR DESDE LA FILA.
   *
   * La fila del listado NO alcanza para armar el papel: no trae los renglones,
   * ni el cliente completo, ni el QR. Así que se pide la venta entera —la misma
   * llamada que hace la ficha— y recién ahí se imprime. Es un viaje más, pero
   * el alternativo sería engordar el listado para todos los casos por el que
   * imprime uno.
   */
  const [reimprimiendo, setReimprimiendo] = useState(null);
  const reimprimir = async (fila) => {
    setReimprimiendo(fila.id);
    try {
      const v = await ventasApi.venta(fila.id);
      // Con CAE sale la factura con su QR; sin CAE, el ticket de siempre.
      const salio = await imprimirVenta(v, { moneda: money, fechaHora: fmtFechaHora });
      if (!salio) {
        toast('El navegador bloqueó la ventana de impresión. Permitile las ventanas emergentes a este sitio y probá de nuevo.', 'err');
      }
    } catch (e) {
      toast(`No se pudo reimprimir: ${errorMsg(e)}`, 'err');
    } finally {
      setReimprimiendo(null);
    }
  };

  /** El reintento de ARCA. El error trae el motivo del servicio, y se muestra tal cual. */
  const [facturando, setFacturando] = useState(null);
  const facturarVenta = async (v) => {
    setFacturando(v.id);
    try {
      const r = await ventasApi.facturarVenta(v.id);
      toast(`Facturada: salió ${nroComprobante(r)} (${TIPOS_VENTA[r.tipo]?.label ?? r.tipo}).`, 'ok');
      reload();
      recargarBadge();
    } catch (e) {
      toast(e?.data?.message || 'ARCA sigue sin responder: la venta queda en Caídas por ARCA.', 'err');
    } finally {
      setFacturando(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      <PanelHead
        title={tienda ? 'Ventas online' : 'Ventas'}
        desc={tienda
          ? 'Los pedidos de la tienda online que ya se cobraron como venta. Clic en una fila para ver el ticket o reimprimirlo. Los totales son del filtro completo y no cuentan las anuladas.'
          : esJefe
            ? 'Todo lo que se vendió, con sus filtros. Clic en una fila para ver el ticket, reimprimirlo o anularlo. Los totales son del filtro completo y no cuentan las anuladas.'
            : 'Las ventas del mostrador de tu sucursal. Clic en una fila para ver el ticket y reimprimirlo.'}
        actions={<Btn small onClick={reload} disabled={loading}>{loading ? 'Cargando…' : 'Actualizar'}</Btn>}
      />

      {/* LAS ESTADÍSTICAS SON DE ADMINISTRACIÓN (3/10/2026, pedido del dueño):
          el cajero ve la lista de sus ventas, no las tarjetas de totales. El
          servidor tampoco se los manda (`totales: null`). */}
      {esJefe && (
      <div className={s.stats}>
        <Stat label="Tickets" value={t ? num(t.tickets, 0) : '—'} />
        <Stat label="Vendido" value={t ? money(t.plata) : '—'} accent="accent-green" />
        <Stat label="Ticket promedio" value={t ? money(t.promedio) : '—'} />
        <Stat
          label="Descuentos"
          value={t ? money(t.descuentos) : '—'}
          accent={t && t.descuentos > 0 ? 'accent-amber' : undefined}
        />
      </div>
      )}

      {/* Lo que se pregunta después del total: con qué se pagó (con su %),
          cuánto se ganó y si hubo algo anulado. La tarjeta de ofertas se sacó
          el 1/10/2026 a pedido del dueño; la rentabilidad ocupa su lugar. */}
      {esJefe && t && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {/* POR TIENDA (28/10/2026): cuánto vendió cada una, con su ticket promedio. */}
          {tienda && t.porTienda?.length > 0 && (
            <div className={s.card} style={{ padding: '10px 14px', flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className={s['mini-label']}>POR TIENDA</span>
              <Reparto partes={t.porTienda.map((x) => ({ clave: x.tienda, valor: x.importe, color: COLOR_TIENDA[x.tienda] }))} />
              {t.porTienda.map((x) => (
                <FilaReparto
                  key={x.tienda} color={COLOR_TIENDA[x.tienda]}
                  nombre={`${ORIGENES_PEDIDO[x.tienda].icono} ${ORIGENES_PEDIDO[x.tienda].label}`} importe={x.importe} pct={x.pct}
                  detalle={`${num(x.tickets, 0)} ${x.tickets === 1 ? 'venta' : 'ventas'} · promedio ${money(x.promedio)}`}
                />
              ))}
            </div>
          )}
          <div className={s.card} style={{ padding: '10px 14px', flex: '2 1 320px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className={s['mini-label']}>CÓMO SE PAGÓ</span>
            {t.porMedio.length ? (
              <>
                <Reparto partes={t.porMedio.map((m) => ({ clave: m.medio, valor: m.importe, color: COLOR_MEDIO[m.medio] || COLOR_MEDIO.otro }))} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '4px 16px' }}>
                  {t.porMedio.map((m) => (
                    <FilaReparto
                      key={m.medio} color={COLOR_MEDIO[m.medio] || COLOR_MEDIO.otro}
                      nombre={NOMBRE_MEDIO[m.medio] || m.medio} importe={m.importe} pct={m.pct}
                    />
                  ))}
                </div>
              </>
            ) : <div className={s.hint}>Sin cobros en el período.</div>}
            <ResumenMercadoPago mp={t.mercadoPago} />
          </div>
          {/* RENTABILIDAD (1/10/2026): solo llega a quien puede ver costos. */}
          {t.rentabilidad && (
            <div className={s.card} style={{ padding: '10px 14px', flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className={s['mini-label']}>RENTABILIDAD</span>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: t.rentabilidad.margen < 0 ? 'var(--crm-color-danger)' : 'var(--crm-color-success, #16a34a)' }}>
                  {money(t.rentabilidad.margen)}
                </span>
                <span className={s.hint} style={{ margin: 0 }}>de ganancia</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                <DatoRenta nombre="Venta sin IVA" valor={money(t.rentabilidad.ventaCosteada)} />
                <DatoRenta nombre="Costo" valor={money(t.rentabilidad.costo)} />
                <DatoRenta nombre="Margen s/ venta" valor={t.rentabilidad.margenPct == null ? '—' : `${num(t.rentabilidad.margenPct, 1)}%`} />
                <DatoRenta nombre="Markup s/ costo" valor={t.rentabilidad.markupPct == null ? '—' : `${num(t.rentabilidad.markupPct, 1)}%`} />
              </div>
              <div className={s.hint} style={{ margin: 0 }}>
                Mercadería sin IVA contra el costo que tenía cada producto el día que se vendió. Las notas de crédito restan.
                {t.rentabilidad.sinCosto > 0 && ` ${num(t.rentabilidad.sinCosto, 0)} de ${num(t.rentabilidad.renglones, 0)} renglones no tienen costo guardado y no entran en el margen.`}
              </div>
            </div>
          )}
          {t.anuladas > 0 && (
            <div className={s.card} style={{ padding: '10px 14px', flex: '1 1 180px' }}>
              <span className={s['mini-label']}>ANULADAS</span>
              <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--crm-color-danger)' }}>
                {t.anuladas}
              </div>
              <div className={s.hint}>{money(t.plataAnulada)} que no entraron</div>
            </div>
          )}
          {/* Las notas de crédito ya están RESTADAS de "Vendido". Se muestran
              aparte porque es el número que se pregunta solo: cuánto volvió. */}
          {t.notasCredito > 0 && (
            <div className={s.card} style={{ padding: '10px 14px', flex: '1 1 180px' }}>
              <span className={s['mini-label']}>NOTAS DE CRÉDITO</span>
              <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--crm-color-danger)' }}>
                − {money(t.plataAcreditada)}
              </div>
              <div className={s.hint}>
                {t.notasCredito} {t.notasCredito === 1 ? 'nota' : 'notas'} · ya restadas de lo vendido
              </div>
            </div>
          )}
        </div>
      )}

      {/* FACTURADO vs LIQUIDADO y POR LISTA DE PRECIOS (30/9/2026, pedido del
          dueño): qué parte de lo vendido es de cada una. Mismo filtro que el
          resto de la pantalla; las anuladas no cuentan y las NC restan. */}
      {esJefe && t?.facturacion && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div className={s.card} style={{ padding: '10px 14px', flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className={s['mini-label']}>FACTURADO Y LIQUIDADO</span>
            <Reparto partes={[
              { clave: 'f', valor: t.facturacion.facturado, color: 'var(--crm-color-primary)' },
              { clave: 'l', valor: t.facturacion.liquidado, color: '#ea580c' },
            ]} />
            <FilaReparto
              color="var(--crm-color-primary)" nombre="Facturado (F8)" importe={t.facturacion.facturado} pct={t.facturacion.pctFacturado}
              detalle={`${num(t.facturacion.facturas, 0)} ${t.facturacion.facturas === 1 ? 'factura' : 'facturas'}${t.facturacion.facturadoSinCae > 0.009 ? ` · ${money(t.facturacion.facturadoSinCae)} sin CAE (pendiente de ARCA o interno)` : ''}`}
            />
            <FilaReparto
              color="#ea580c" nombre="Liquidado (F10)" importe={t.facturacion.liquidado} pct={t.facturacion.pctLiquidado}
              detalle={`${num(t.facturacion.liquidaciones, 0)} ${t.facturacion.liquidaciones === 1 ? 'ticket' : 'tickets'}`}
            />
          </div>
          <div className={s.card} style={{ padding: '10px 14px', flex: '2 1 320px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className={s['mini-label']}>POR SUCURSAL</span>
            <PorSucursal sucursales={t.porSucursal} elegida={sucursalId} elegir={setSucursalId} />
            <div className={s.hint} style={{ margin: 0 }}>Lo vendido con IVA (igual que «Vendido»; las notas de crédito restan). Tocá una sucursal para ver solo sus ventas.</div>
          </div>
          <div className={s.card} style={{ padding: '10px 14px', flex: '2 1 320px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className={s['mini-label']}>POR MODALIDAD</span>
            <PorModalidad modalidades={t.porModalidad} />
            <div className={s.hint} style={{ margin: 0 }}>Mercadería con IVA; recargos y envíos no son de ninguna lista. Tocá una modalidad para ver sus listas de precios. Un ticket con renglones de dos modalidades cuenta en las dos.</div>
          </div>
        </div>
      )}

      {/* ---------------- Filtros ---------------- */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {RANGOS.map((r) => (
          <button
            key={r.id} type="button" className={s.badge}
            style={{
              cursor: 'pointer', padding: '5px 12px', fontSize: 12,
              borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--crm-color-border)',
              ...(rango === r.id
                ? { background: 'var(--crm-color-primary)', color: 'var(--crm-color-primary-contrast)', borderColor: 'var(--crm-color-primary)' }
                : {}),
            }}
            onClick={() => aplicarRango(r.id)}
          >
            {r.label}
          </button>
        ))}
        {/* La pestaña de los tickets provisorios (ARCA caído al cobrar). El
            globito es GLOBAL: avisa aunque se esté mirando otro día. Aparece
            solo cuando hay pendientes o la pestaña está activa — el mostrador
            normal no necesita saber que esto existe. */}
        {!tienda && (pendientesGlobal > 0 || soloSinFacturar) && (
          <button
            type="button" className={s.badge}
            style={{
              cursor: 'pointer', padding: '5px 12px', fontSize: 12, marginLeft: 'auto',
              fontWeight: 700, borderWidth: 1, borderStyle: 'solid',
              ...(soloSinFacturar
                ? { background: 'var(--crm-color-danger)', color: '#fff', borderColor: 'var(--crm-color-danger)' }
                : { color: 'var(--crm-color-danger)', borderColor: 'var(--crm-color-danger)' }),
            }}
            onClick={alternarSinFacturar}
          >
            ⚠ Sin facturar ({pendientesGlobal})
          </button>
        )}
      </div>

      {tienda && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {TIENDAS.map(([id, label]) => (
            <button
              key={id} type="button" className={s.badge}
              style={{
                cursor: 'pointer', padding: '5px 12px', fontSize: 12,
                borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--crm-color-border)',
                ...(origen === id
                  ? { background: 'var(--crm-color-primary)', color: 'var(--crm-color-primary-contrast)', borderColor: 'var(--crm-color-primary)' }
                  : {}),
              }}
              onClick={() => setOrigen(id)}
            >
              {ORIGENES_PEDIDO[id]?.icono ?? '🌐'} {label}
            </button>
          ))}
        </div>
      )}

      <div className={s.toolbar}>
        <input
          type="date" value={desde} title="Desde"
          onChange={(e) => { setDesde(e.target.value); setRango(''); }}
        />
        <input
          type="date" value={hasta} title="Hasta"
          onChange={(e) => { setHasta(e.target.value); setRango(''); }}
        />
        <input
          type="search" placeholder="Nº de ticket, código o cliente…" value={busca}
          style={{ flex: '1 1 180px', minWidth: 160 }}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') setBuscaAplicada(busca.trim()); }}
          onBlur={() => setBuscaAplicada(busca.trim())}
        />
        {/* Sin permiso de jefe no hay selector: la sucursal es la del puesto. */}
        {esJefe ? (
          <select className={s['select-inline']} value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
            <option value="">Todas las sucursales</option>
            {sucursales.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
          </select>
        ) : (
          <span className={s.badge} title="Tu puesto de trabajo">
            📍 {sucursales.find((x) => x.id === ctx.sucursalId)?.nombre ?? 'Sin sucursal'}
          </span>
        )}
        <select className={s['select-inline']} value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)}>
          <option value="">Todos los cajeros</option>
          {cajeros.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
        </select>
        <select className={s['select-inline']} value={medioPago} onChange={(e) => setMedioPago(e.target.value)}>
          <option value="">Cualquier medio de pago</option>
          {Object.entries(NOMBRE_MEDIO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className={s['select-inline']} value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Confirmadas y anuladas</option>
          <option value="confirmada">Solo confirmadas</option>
          <option value="anulada">Solo anuladas</option>
        </select>
        <select className={s['select-inline']} value={cajaSesionId} onChange={(e) => setCajaSesionId(e.target.value)}>
          <option value="">Cualquier turno</option>
          {turnosVisibles.map(([id, suc]) => <option key={id} value={id}>Turno #{id} · {suc}</option>)}
        </select>
        {esJefe && (
          <>
            <select className={s['select-inline']} value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
              <option value="">Todos los clientes</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
            {!tienda && (
              <select className={s['select-inline']} value={origen} onChange={(e) => setOrigen(e.target.value)}>
                <option value="">Mostrador y pedidos</option>
                <option value="pos">Solo mostrador (POS)</option>
                <option value="presupuesto">Solo nacidas de un pedido</option>
                <option value="tienda">Solo de la tienda online</option>
              </select>
            )}
          </>
        )}
        {!tienda && (
          <select className={s['select-inline']} value={offline} onChange={(e) => setOffline(e.target.value)} title="Las que se cobraron sin internet y se subieron después">
            <option value="">Con y sin internet</option>
            <option value="todas">Solo OFFLINE</option>
            <option value="revisar">OFFLINE para revisar</option>
          </select>
        )}
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={conOferta} onChange={(e) => setConOferta(e.target.checked)} />
          Con oferta
        </label>
        <Btn small onClick={exportar} disabled={!filas.length}>Exportar CSV</Btn>
        {hayFiltro && <Btn small onClick={limpiar}>Limpiar</Btn>}
      </div>

      {error && <div className={cx(s.callout, s.warn)}>No se pudieron cargar las ventas: <strong>{error}</strong></div>}

      <Table
        cols={[
          { h: 'Comprobante' }, { h: 'Fecha' },
          ...(esJefe ? [{ h: 'Sucursal' }] : []),
          { h: 'Cajero' }, { h: 'Cliente' }, ...(tienda ? [{ h: 'Entrega' }] : []), { h: 'Renglones', num: true },
          { h: 'Pago' }, { h: 'Descuento', num: true }, { h: 'Oferta' },
          { h: 'Total', num: true }, { h: 'Estado' }, { h: 'Acciones', cls: 'actions-col' },
        ]}
        empty={loading ? 'Cargando…' : 'No hay ventas con esos filtros.'}
        pag={pag}
      >
        {filas.map((v) => (
          <tr
            key={v.id}
            className={s.clickable}
            style={v.estado === 'anulada' ? { opacity: 0.6 } : undefined}
            onClick={() => abrirDetalle(v)}
          >
            <td>
              <VentaTag tipo={v.tipo} />{' '}
              <span className={s.mono}>{nroComprobante(v)}</span>
              {v.facturarPendiente && (
                <div className={s.hint} style={{ color: 'var(--crm-color-danger)', fontWeight: 700 }} title={v.facturarMotivo}>
                  ⚠ sin facturar
                </div>
              )}
              {v.sinInternet && <div><MarcaOffline venta={v} /></div>}
              {v.origen === 'presupuesto' && (
                <div className={s.hint}>
                  {v.tienda ? `${ORIGENES_PEDIDO[v.tienda].icono} ${ORIGENES_PEDIDO[v.tienda].label}` : 'de un pedido'}
                  {v.pedidoCodigo && ` · ${v.pedidoCodigo}`}
                </div>
              )}
            </td>
            <td>
              {fmtFechaHora(v.fecha)}
              {v.cajaSesionId ? <div className={s.hint}>turno #{v.cajaSesionId}</div> : null}
            </td>
            {esJefe && <td>{v.sucursalNombre}</td>}
            <td>{v.cajeroNombre}</td>
            <td>
              {v.clienteNombre}
              {v.condicionPago === 'cuenta_corriente' && (
                <div className={s.hint}>
                  {/* Una nota de crédito no tiene saldo: no se cobra, DESCUENTA. */}
                  {esNotaCredito(v.tipo)
                    ? `cuenta corriente · descuenta ${money(v.total)}`
                    : `cuenta corriente · saldo ${money(v.saldo)}`}
                </div>
              )}
            </td>
            {tienda && <td><Entrega entrega={v.entrega} /></td>}
            <td className={s.num}>{v.renglones}</td>
            <td><Medios medios={v.medios} /></td>
            <td className={s.num}>{v.descuentoTotal > 0 ? money(v.descuentoTotal) : <span className={s.muted}>—</span>}</td>
            <td>
              {v.ofertaDescuento > 0
                ? (
                  <span title={(v.ofertas || []).join(' · ')}>
                    <Pill pill="est-preparada" label={`🏷 ${money(v.ofertaDescuento)}`} />
                  </span>
                )
                : <span className={s.muted}>—</span>}
            </td>
            <td className={s.num}><strong>{money(v.total)}</strong></td>
            <td><VentaEstadoPill estado={v.estado} /></td>
            <td className={s['actions-col']}>
              <div className={s['row-actions']} onClick={(e) => e.stopPropagation()}>
                {/* El reintento del papel fiscal: no toca plata ni stock, así
                    que apretar de nuevo con ARCA caído no rompe nada. */}
                {/* Sobre una NOTA DE CRÉDITO no: este botón resuelve la letra
                    de una factura, y apretado ahí la convertía en Factura B con
                    CAE real — plata cobrada donde iba plata devuelta. La API
                    también lo rechaza; acá se esconde para que no se ofrezca. */}
                {v.facturarPendiente && v.estado === 'confirmada' && !esNotaCredito(v.tipo) && (
                  <Btn variant="btn-ingreso" small disabled={facturando === v.id} onClick={() => facturarVenta(v)}>
                    {facturando === v.id ? 'Facturando…' : 'Facturar'}
                  </Btn>
                )}
                {/* REIMPRIMIR, EN LA FILA. Existe desde el 19/8 pero vivía
                    solo en el pie de la ficha, y ahí no se encuentra — pasó
                    dos veces con la nota de crédito. Con CAE sale la factura
                    con su QR; sin CAE, el ticket. Las anuladas no: el papel de
                    una venta que no existe más solo puede confundir. */}
                {v.estado !== 'anulada' && (
                  <Btn small disabled={reimprimiendo === v.id} onClick={() => reimprimir(v)}>
                    {reimprimiendo === v.id ? '…' : 'Imprimir'}
                  </Btn>
                )}
                <Btn small onClick={() => abrirDetalle(v)}>Ver</Btn>
              </div>
            </td>
          </tr>
        ))}
      </Table>

      <div className={s.hint}>
        Los <strong>tickets abiertos</strong> (sin cobrar) no están acá: viven en el Punto de venta,
        que es donde se retoman.{' '}
        {esJefe
          ? 'Los totales suman el filtro completo y dejan afuera las anuladas; «Descuento» incluye lo que descontaron las ofertas.'
          : 'Ves las ventas de mostrador de tu sucursal.'}
      </div>
    </div>
  );
}
