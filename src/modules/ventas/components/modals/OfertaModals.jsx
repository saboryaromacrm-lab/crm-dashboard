/**
 * OFERTAS — alta/edición con vista previa EN VIVO
 * ============================================================================
 * El formulario cambia según la mecánica elegida (cada tipo muestra SOLO sus
 * campos), y abajo una vista previa corre el MOTOR REAL sobre un ticket de
 * ejemplo: lo que se ve ahí es exactamente lo que va a pasar en la caja,
 * porque es el mismo código — no una imitación.
 */
import { useEffect, useMemo, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useVentas } from '../../context/VentasContext.jsx';
import { ventasApi, errorMsg } from '../../services/ventas.api.js';
import { MEDIOS_PAGO, TIPOS_OFERTA, norm } from '../../domain/constants.js';
import { describirOferta } from '../../domain/ofertas.js';
import { competidorasDe, faltaParaMedir, simularAlcance, simularCombo, simularTicket, unidadesQueDisparan } from '../../domain/impactoOferta.js';
import { Btn, ModalShell, money, s } from '../ui.jsx';
import { DiasSemana } from '../DiasSemana.jsx';
import { CamposCantidad, GrupoCantidad, parametrosCantidad, usePreciosCantidad } from './PromoCantidad.jsx';
import { env } from '@core/config/env.js';

/** «efectivo» / «efectivo o transferencia», como lo dice la caja. */
const textoMedios = (csv) => String(csv || '').split(',').map((m) => m.trim()).filter(Boolean)
  .map((m) => (MEDIOS_PAGO[m] || m).toLowerCase()).join(' o ');


/* ------------------------------------------------------------------ *
 * Alcance: buscador + fichas
 * ------------------------------------------------------------------ */

/**
 * Un solo buscador para las cuatro dimensiones: se tipea y se TILDAN productos,
 * marcas, categorías o etiquetas (3/12/2026, pedido del dueño: «un check para
 * ir marcando los que voy a elegir»). La búsqueda queda escrita mientras se
 * tilda, y destildar saca la ficha. La unión de fichas es el alcance.
 */
const MAX_OPCIONES = 40;
const claveAlcance = (a) => `${a.tipo}:${a.refId}`;

function AlcancePicker({ alcances, setAlcances, universo }) {
  const [q, setQ] = useState('');

  const { opciones, hayMas } = useMemo(() => {
    const n = norm(q);
    if (n.length < 2) return { opciones: [], hayMas: false };
    const out = [];
    for (const u of universo) {
      if (!norm(u.nombre).includes(n)) continue;
      if (out.length >= MAX_OPCIONES) return { opciones: out, hayMas: true };
      out.push(u);
    }
    return { opciones: out, hayMas: false };
  }, [q, universo]);

  const elegidas = new Set(alcances.map(claveAlcance));
  const alternar = (u) => setAlcances(elegidas.has(claveAlcance(u))
    ? alcances.filter((a) => claveAlcance(a) !== claveAlcance(u))
    : [...alcances, u]);
  const productosVisibles = opciones.filter((u) => u.tipo === 'producto');
  const faltanProductos = productosVisibles.filter((u) => !elegidas.has(claveAlcance(u)));

  const etiquetaTipo = {
    producto: 'Producto', marca: 'Marca', categoria: 'Categoría', etiqueta: 'Etiqueta',
    presentacion: 'Paquete',
  };

  return (
    <div className={s.field}>
      <label>Alcanza a <span className={s.req}>*</span></label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: alcances.length ? 8 : 0 }}>
        {alcances.map((a) => (
          <span key={claveAlcance(a)} className={s.badge}>
            {etiquetaTipo[a.tipo]}: <strong>{a.nombre}</strong>
            <button
              type="button" className={s['pres-remove']} style={{ marginLeft: 4 }}
              onClick={() => alternar(a)}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        value={q}
        placeholder="Buscá y tildá productos, paquetes fraccionados, marcas, categorías o etiquetas…"
        onChange={(e) => setQ(e.target.value)}
      />
      {opciones.length > 0 && (
        <div style={{ marginTop: 6, border: '1px solid var(--crm-color-border)', borderRadius: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px', borderBottom: '1px solid var(--crm-color-border)', fontSize: 12.5 }}>
            <span className={s.muted}>
              {opciones.filter((u) => elegidas.has(claveAlcance(u))).length} tildados de {opciones.length}{hayMas ? '+ (escribí más para achicar)' : ''}
            </span>
            <span style={{ display: 'flex', gap: 6 }}>
              {faltanProductos.length > 1 && (
                <button type="button" className={s['btn-ghost']} style={{ padding: '3px 8px' }} onClick={() => setAlcances([...alcances, ...faltanProductos])}>
                  Tildar los {faltanProductos.length} productos
                </button>
              )}
              <button type="button" className={s['btn-ghost']} style={{ padding: '3px 8px' }} onClick={() => setQ('')}>Listo</button>
            </span>
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto', padding: 4 }}>
            {opciones.map((u) => (
              <label
                key={claveAlcance(u)}
                style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '5px 8px', cursor: 'pointer', fontSize: 13, borderRadius: 6 }}
              >
                <input type="checkbox" checked={elegidas.has(claveAlcance(u))} onChange={() => alternar(u)} />
                <span><span className={s.muted}>{etiquetaTipo[u.tipo]} · </span>{u.nombre}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Vista previa en vivo: el impacto para el cliente y para el negocio
 * ------------------------------------------------------------------ */

/*
 * El descuento lo calcula el MOTOR real sobre un ticket de ejemplo (las
 * unidades justas para que la mecánica dispare) y la rentabilidad es la de
 * Métricas: venta sin IVA contra el costo real (domain/impactoOferta.js).
 */

const pctTxt = (v) => (v == null ? '—' : `${Number(v).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %`);
const vecesTxt = (v) => Number(v).toLocaleString('es-AR', { maximumFractionDigits: 2 });
const ROJO = 'var(--crm-color-danger)';
const VERDE = 'var(--crm-color-success)';

/** Una línea «etiqueta … antes → después». Sin `antes`, solo el valor. */
function Linea({ label, antes, despues, fmt = money, tono }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '2px 0', fontSize: 13 }}>
      <span className={s.muted}>{label}</span>
      <span className={s.mono} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
        {antes != null && <><span style={{ opacity: 0.6 }}>{fmt(antes)}</span> → </>}
        <strong style={{ color: tono }}>{fmt(despues)}</strong>
      </span>
    </div>
  );
}

const Columna = ({ titulo, children }) => (
  <div style={{ flex: '1 1 260px', minWidth: 0 }}>
    <div className={s['mini-label']} style={{ marginBottom: 6 }}>{titulo}</div>
    {children}
  </div>
);

/** Lo que más importa del lado del negocio, en una frase y con su color. */
function Veredicto({ n }) {
  if (n.aPerdida) {
    return (
      <div className={cx(s.callout, s.danger)} style={{ margin: '8px 0 0' }}>
        <strong>Vendés a pérdida:</strong> con la oferta el precio sin IVA no cubre el costo real.
      </div>
    );
  }
  if (n.vecesMas == null) {
    return (
      <div className={cx(s.callout, s.warn)} style={{ margin: '8px 0 0' }}>
        Con la oferta no queda ganancia: se vende al costo.
      </div>
    );
  }
  return (
    <div className={cx(s.callout, n.vecesMas >= 2 ? s.warn : s.ok)} style={{ margin: '8px 0 0' }}>
      Cada venta te deja <strong>{vecesTxt(n.vecesMas)} veces menos ganancia</strong>: por cada 10 que vendés hoy,
      tenés que vender <strong>{Math.ceil(10 * n.vecesMas - 1e-9)}</strong> para ganar lo mismo.
      {n.vecesMas >= 2 && ' Difícil que se pague sola: sirve para rematar o atraer clientes, no para ganar más.'}
    </div>
  );
}

/** El lado del negocio cuando no se puede medir: por qué. */
function SinRentabilidad({ costos, sinCosto }) {
  const texto = costos.estado === 'cargando' ? 'Cargando los costos…'
    : costos.estado === 'ocultos' ? 'La rentabilidad la ve solo quien puede ver costos.'
      : costos.estado === 'error' ? 'No se pudieron traer los costos: la rentabilidad no se puede calcular ahora.'
        : `${sinCosto.join(', ')} no tiene costo cargado: sin costo no hay ganancia que medir.`;
  return <div className={s.hint} style={{ margin: 0 }}>{texto}</div>;
}

/** Cliente y negocio de un ticket de ejemplo (un artículo o el combo). */
function Impacto({ x, costos, detalle }) {
  const { cliente: c, negocio: n } = x;
  const unidad = x.renglones.length === 1 ? x.renglones[0].unidad : 'u';
  const varias = c.unidades > 1;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 24px' }}>
      <Columna titulo="Para el cliente">
        {detalle}
        <Linea label="Precio normal" despues={c.antes} />
        <Linea label="Paga con la oferta" despues={c.despues} />
        <Linea label="Ahorra" despues={c.ahorro} tono={VERDE} fmt={(v) => `${money(v)} (${pctTxt(c.ahorroPct)})`} />
        {varias && <Linea label={`Le sale cada ${unidad === 'kg' ? 'kg' : 'una'}`} antes={c.unidadAntes} despues={c.unidadDespues} />}
      </Columna>
      <Competencia x={x} />
      <Columna titulo="Para el negocio (sin IVA, costo real)">
        {n ? (
          <>
            <Linea label="Venta" antes={n.ventaAntes} despues={n.ventaDespues} />
            <Linea label="Costo real" despues={n.costo} />
            <Linea label="Ganancia" antes={n.ganAntes} despues={n.ganDespues} tono={n.aPerdida ? ROJO : undefined} />
            {varias && (
              <Linea label={`Ganancia por ${unidad === 'kg' ? 'kg' : 'unidad'}`} antes={n.ganAntes / c.unidades} despues={n.ganDespues / c.unidades} tono={n.aPerdida ? ROJO : undefined} />
            )}
            <Linea label="Margen sobre la venta" antes={n.margenAntes} despues={n.margenDespues} fmt={pctTxt} tono={n.aPerdida ? ROJO : undefined} />
            <Linea label="Markup sobre el costo" antes={n.markupAntes} despues={n.markupDespues} fmt={pctTxt} tono={n.aPerdida ? ROJO : undefined} />
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              De los {money(c.ahorro)} que ahorra el cliente, <strong>{money(n.resigna)}</strong> salen de tu
              ganancia{n.ivaNoCobrado > 0.005 ? <> y {money(n.ivaNoCobrado)} son IVA que no se cobra</> : null}.
            </div>
            <Veredicto n={n} />
          </>
        ) : <SinRentabilidad costos={costos} sinCosto={x.sinCosto ?? []} />}
      </Columna>
    </div>
  );
}

/**
 * OTRA OFERTA EN EL MISMO ARTÍCULO: la caja aplica UNA por renglón, la que más
 * descuenta. Si la pisa otra, lo de arriba no pasaría nunca mientras coincidan.
 */
function Competencia({ x }) {
  if (x.pisada) {
    return (
      <div className={cx(s.callout, s.danger)} style={{ margin: 0, flexBasis: '100%' }}>
        <strong>Acá no correría:</strong> a este artículo ya lo alcanza «{x.pisada.nombre}», que descuenta igual o
        más. Mientras coincidan, la caja cobra esa y esta oferta no se aplica. Lo de arriba es lo que pasaría sin ella.
      </div>
    );
  }
  if (x.pisadaCon) {
    return (
      <div className={cx(s.callout, s.warn)} style={{ margin: 0, flexBasis: '100%' }}>
        <strong>Pagando con {textoMedios(x.pisadaCon.medios.join(','))} corre «{x.pisadaCon.nombre}»</strong>, que descuenta
        más; esta oferta corre cuando el cliente paga con otro medio. Lo de arriba es pagando con otro medio.
      </div>
    );
  }
  if (!x.compite?.length) return null;
  return (
    <div className={s.hint} style={{ margin: 0, flexBasis: '100%' }}>
      A este artículo también lo alcanza {x.compite.map((n) => `«${n}»`).join(', ')}: si coinciden, la caja aplica
      esta (descuenta más) y no se suman.
    </div>
  );
}

/** El % al ticket: sobre un ticket del monto mínimo y el margen real de los últimos 30 días. */
function ImpactoTicket({ oferta, costos }) {
  const { cliente: c, negocio: n } = simularTicket(oferta, costos.margen30 ?? null);
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 24px' }}>
      <Columna titulo="Para el cliente (un ticket del monto mínimo)">
        <Linea label="Ticket" despues={c.antes} />
        <Linea label="Paga con la oferta" despues={c.despues} />
        <Linea label="Ahorra" despues={c.ahorro} tono={VERDE} fmt={(v) => `${money(v)} (${pctTxt(c.ahorroPct)})`} />
        <div className={s.hint} style={{ margin: '6px 0 0' }}>
          Los artículos que ya tienen otra promo no suman este %.
          {oferta.mediosPago && <> Solo si paga <strong>todo</strong> con {textoMedios(oferta.mediosPago)}.</>}
        </div>
      </Columna>
      <Columna titulo="Para el negocio (margen real de los últimos 30 días)">
        {n ? (
          <>
            <Linea label="De cada $100 vendidos sin IVA ganás" antes={n.cada100Antes} despues={n.cada100Despues} tono={n.aPerdida ? ROJO : undefined} />
            <Linea label="Margen sobre la venta" antes={n.margenAntes} despues={n.margenDespues} fmt={pctTxt} tono={n.aPerdida ? ROJO : undefined} />
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              Es el margen promedio de todo lo vendido: en los artículos de margen bajo el % pega más.
            </div>
            <Veredicto n={n} />
          </>
        ) : costos.estado === 'ok'
          ? <div className={s.hint} style={{ margin: 0 }}>Todavía no hay ventas con costo para medir el margen.</div>
          : <SinRentabilidad costos={costos} sinCosto={[]} />}
      </Columna>
    </div>
  );
}

const VISIBLES = 8;

/**
 * Una oferta por marca, categoría o etiqueta alcanza a muchos artículos y cada
 * uno queda distinto: la tabla los mide a todos, el peor primero, y el detalle
 * de arriba es el de la fila elegida.
 */
function TablaAlcance({ alcance, elegida, onElegir }) {
  const [todos, setTodos] = useState(false);
  const filas = todos ? alcance.filas : alcance.filas.slice(0, VISIBLES);
  return (
    <div style={{ marginTop: 12 }}>
      <div className={s.hint} style={{ margin: '0 0 6px' }}>
        Alcanza a <strong>{alcance.filas.length}</strong> artículo{alcance.filas.length === 1 ? '' : 's'}
        {alcance.aPerdida > 0 && <> · <strong style={{ color: ROJO }}>{alcance.aPerdida} a pérdida</strong></>}
        {alcance.sinCosto > 0 && <> · {alcance.sinCosto} sin costo cargado</>}
        {alcance.pisadas > 0 && <> · <strong style={{ color: ROJO }}>{alcance.pisadas} los pisa otra oferta</strong></>}
        {alcance.pisadasCon > 0 && <> · {alcance.pisadasCon} los pisa otra pagando con un medio</>}
        {alcance.noBajan > 0 && <> · {alcance.noBajan} no bajan (ya salen menos)</>}
        {alcance.sinPrecio > 0 && <> · {alcance.sinPrecio} no se venden en esta lista</>}
        . Tocá uno para ver su detalle.
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className={s.table} style={{ fontSize: 12.5 }}>
          <thead>
            <tr><th>Artículo</th><th>Paga el cliente</th><th>Ahorra</th><th>Margen</th><th>Ganancia</th></tr>
          </thead>
          <tbody>
            {filas.map((f) => {
              const n = f.negocio;
              return (
                <tr
                  key={f.item.key} onClick={() => onElegir(f.item.key)}
                  style={{ cursor: 'pointer', fontWeight: f.item.key === elegida ? 600 : undefined, background: f.item.key === elegida ? 'color-mix(in srgb, var(--crm-color-success) 10%, transparent)' : undefined }}
                >
                  <td>
                    {f.renglones[0].cantidad > 1 ? `${f.renglones[0].cantidad}× ` : ''}{f.item.nombre}{f.item.detalle && f.item.presentacionId ? ` · ${f.item.detalle}` : ''}
                    {f.pisada && <div style={{ color: ROJO, fontSize: 11.5 }}>No corre: la pisa «{f.pisada.nombre}»</div>}
                    {f.pisadaCon && <div style={{ fontSize: 11.5, opacity: 0.8 }}>Con {textoMedios(f.pisadaCon.medios.join(','))} corre «{f.pisadaCon.nombre}»</div>}
                  </td>
                  <td className={s.mono}>{money(f.cliente.despues)}</td>
                  <td className={s.mono} style={{ color: VERDE }}>{pctTxt(f.cliente.ahorroPct)}</td>
                  <td className={s.mono} style={{ color: n?.aPerdida ? ROJO : undefined, whiteSpace: 'nowrap' }}>
                    {n ? <><span style={{ opacity: 0.6 }}>{pctTxt(n.margenAntes)}</span> → {pctTxt(n.margenDespues)}</> : 'sin costo'}
                  </td>
                  <td className={s.mono} style={{ color: n?.aPerdida ? ROJO : undefined }}>{n ? money(n.ganDespues) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {alcance.filas.length > VISIBLES && (
        <button type="button" className={s['btn-ghost']} style={{ marginTop: 6 }} onClick={() => setTodos(!todos)}>
          {todos ? 'Ver menos' : `Ver los ${alcance.filas.length}`}
        </button>
      )}
    </div>
  );
}

function VistaPrevia({ oferta, items, costos, listas, competidoras, idPropia }) {
  const [elegida, setElegida] = useState(null);
  const [listaVer, setListaVer] = useState(null);
  const falta = faltaParaMedir(oferta);
  const mapa = costos.costos;

  /* Con qué precio se mide: una de las listas sobre las que corre la oferta
   * (todas si no se acotó). Por defecto la base, si está entre ellas. */
  const idsOferta = String(oferta.listas || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
  const idDe = (l) => l.listaId ?? l.id;
  const corre = listas.filter((l) => !idsOferta.length || idsOferta.includes(idDe(l)));
  const lista = corre.find((l) => idDe(l) === listaVer) ?? corre.find((l) => l.esBase) ?? corre[0] ?? null;
  const listaId = lista ? idDe(lista) : null;

  const sim = useMemo(() => {
    if (falta || oferta.tipo === 'ticket') return null;
    if (oferta.tipo === 'combo') return { combo: simularCombo(oferta, items, mapa, { listaId }) };
    return { alcance: simularAlcance(oferta, items, mapa, { listaId, competidoras, idPropia }) };
  }, [oferta, items, mapa, falta, listaId, competidoras, idPropia]);

  const titulo = (
    <>
      <div className={s['mini-label']} style={{ marginBottom: 8 }}>
        Así queda en la caja — {describirOferta(oferta)}
      </div>
      {oferta.tipo !== 'ticket' && corre.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 10, fontSize: 12.5 }}>
          <span className={s.muted}>Medido con el precio de:</span>
          {corre.map((l) => (
            <button
              key={idDe(l)} type="button" className={s.badge}
              style={{ cursor: 'pointer', opacity: idDe(l) === listaId ? 1 : 0.4 }}
              onClick={() => setListaVer(idDe(l))}
            >
              {l.etiqueta || l.nombre}
            </button>
          ))}
        </div>
      )}
    </>
  );
  const caja = (contenido) => (
    <div className={cx(s.card, s.cardPad)} style={{ background: 'color-mix(in srgb, var(--crm-color-success) 6%, transparent)' }}>
      {titulo}{contenido}
    </div>
  );

  if (falta) return <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>{falta} Con eso acá se ve cuánto ahorra el cliente y cuánto gana el negocio.</div>;
  if (oferta.tipo === 'ticket') return caja(<ImpactoTicket oferta={oferta} costos={costos} />);

  const vacio = (oferta.tipo === 'combo' ? !oferta.componentes.length : !oferta.alcances.length);
  if (vacio || (sim.alcance && !sim.alcance.filas.length && !sim.alcance.noBajan && !sim.alcance.sinPrecio)) {
    return (
      <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
        Elegí {oferta.tipo === 'combo' ? 'los componentes' : 'a qué alcanza'} y acá se muestra el resultado con
        precios y costos reales del catálogo.
      </div>
    );
  }
  const x = sim.combo ?? sim.alcance.filas.find((f) => f.item.key === elegida) ?? sim.alcance.filas[0];
  if (!x) {
    return caja(
      <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
        {sim.alcance?.sinPrecio && !sim.alcance.noBajan
          ? <>Lo que alcanza no se vende con el precio de <strong>{lista?.etiqueta || lista?.nombre}</strong>: elegí otra lista.</>
          : <>Con estos valores la oferta <strong>no descuenta nada</strong> — revisá los números (¿el precio de oferta es más caro que el actual?).</>}
      </div>,
    );
  }

  const detalle = (
    <div style={{ fontSize: 13, marginBottom: 4 }}>
      {x.renglones.map((r) => (
        <div key={r.key}><strong>{r.cantidad}{r.unidad === 'kg' ? ' kg' : '×'}</strong> {r.nombre}</div>
      ))}
    </div>
  );
  return caja(
    <>
      <Impacto x={x} costos={costos} detalle={detalle} />
      {sim.alcance && (sim.alcance.filas.length > 1 || sim.alcance.noBajan > 0) && (
        <TablaAlcance alcance={sim.alcance} elegida={x.item.key} onElegir={setElegida} />
      )}
      <div className={s.hint} style={{ margin: '10px 0 0' }}>
        Con el precio de {lista ? <strong>{lista.etiqueta || lista.nombre}</strong> : 'lista base'} y las unidades justas para que
        la oferta se aplique{x.renglones.some((r) => r.cantidad > unidadesQueDisparan(oferta)) ? ' (las que pide esa lista para darle su precio)' : ''}.
        No incluye el descuento propio de un cliente ni cupones.
        {oferta.mediosPago && <> Es <strong>pagando con {textoMedios(oferta.mediosPago)}</strong>: con otro medio, el cliente no la tiene y paga sin ella.</>}
      </div>
    </>,
  );
}

/* ------------------------------------------------------------------ *
 * Formulario
 * ------------------------------------------------------------------ */

/**
 * De dónde viene esta oferta cuando la manda el vigía de fechas: la ficha que
 * justifica el descuento. Sin esto habría que decidir el porcentaje a ciegas —
 * lo que está en juego es la plata que se pierde si no se vende.
 */
function FichaVencimiento({ v }) {
  const dias = v.diasParaVencer;
  return (
    <div className={cx(s.callout, s.info)} style={{ margin: '0 0 12px' }}>
      📅 Viene del <strong>control de vencimientos</strong>: {v.cantidad} {v.unidad} de{' '}
      <strong>{v.nombre}</strong> en {v.sucursalNombre} vencen el{' '}
      <strong>{v.fechaVencimiento.split('-').reverse().join('/')}</strong>{' '}
      ({dias === 0 ? 'HOY' : `en ${dias} día${dias === 1 ? '' : 's'}`}) — si no se venden se
      pierden <strong>{money(v.perdidaPotencial)}</strong>.
      <div className={s.hint} style={{ marginTop: 4 }}>
        Ya viene cargado el producto, la fecha de fin (el día que vence) y la sucursal del lote.
        Cambiá lo que quieras: es una oferta como cualquier otra. Al crearla queda atada a este registro.
      </div>
    </div>
  );
}

export function OfertaFormModal({ oferta, items = [], universo = [], ofertasActivas = [], onListo, vencimiento = null }) {
  const { closeModal, openModal, act, toast, sucursales, listasCatalogo, config } = useVentas();
  const editando = !!oferta?.id;
  /* Las listas del formato de venta, para elegir sobre cuáles corre (0065). */
  const listas = listasCatalogo?.listas ?? [];
  /* Las otras ofertas que la caja tiene cargadas: pueden pisar a esta en un artículo. */
  const competidoras = useMemo(() => competidorasDe(ofertasActivas, oferta?.id), [ofertasActivas, oferta?.id]);

  const [f, setF] = useState(() => ({
    nombre: oferta?.nombre ?? '',
    tipo: oferta?.tipo ?? 'porcentaje',
    porcentaje: String(oferta?.porcentaje || ''),
    precio: String(oferta?.precio || ''),
    lleva: String(oferta?.lleva || ''),
    paga: String(oferta?.paga || ''),
    montoMinimo: String(oferta?.montoMinimo || ''),
    desde: oferta?.desde ? oferta.desde.slice(0, 10) : '',
    hasta: oferta?.hasta ? oferta.hasta.slice(0, 10) : '',
    dias: oferta?.dias || '',
    sucursales: oferta?.sucursales || '',
    mediosPago: oferta?.mediosPago || '',
    listas: oferta?.listas || '',
    incluyeFraccionados: oferta?.incluyeFraccionados ?? false,
    activa: oferta?.activa ?? true,
    porVencer: oferta?.porVencer ?? false,
  }));
  const [alcances, setAlcances] = useState(() => (oferta?.alcances ?? []).map((a) => ({
    ...a,
    // El catálogo del POS primero; si el producto todavía no tiene precio de
    // mostrador no está ahí, y entonces vale el nombre que trajo el borrador.
    nombre: universo.find((u) => u.tipo === a.tipo && u.refId === a.refId)?.nombre
      ?? a.nombre ?? `#${a.refId}`,
  })));
  const [componentes, setComponentes] = useState(() => (oferta?.componentes ?? []).map((c) => ({
    productoId: c.productoId,
    cantidad: String(c.cantidad),
    nombre: items.find((i) => i.productoId === c.productoId && !i.presentacionId)?.nombre ?? `#${c.productoId}`,
  })));
  const [qComp, setQComp] = useState('');
  /** «Elegir medios…» abierto aunque lo tildado sea solo efectivo. */
  const [verMedios, setVerMedios] = useState(false);

  /* El costo real de cada artículo, para la rentabilidad de la vista previa:
   * se pide una vez al abrir (no viaja con el catálogo de la caja). */
  const [costos, setCostos] = useState({ estado: 'cargando', costos: {}, margen30: null });
  useEffect(() => {
    let vivo = true;
    ventasApi.ofertasCostos()
      .then((r) => { if (vivo) setCostos({ estado: r?.ocultos ? 'ocultos' : 'ok', costos: r?.costos ?? {}, margen30: r?.margen30 ?? null }); })
      .catch(() => { if (vivo) setCostos({ estado: 'error', costos: {}, margen30: null }); });
    return () => { vivo = false; };
  }, []);

  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const meta = TIPOS_OFERTA[f.tipo];

  /*
   * LA PROMO POR CANTIDAD (14/12/2026): corre solo sobre la lista minorista (el
   * servidor la fuerza igual) y su precio lo cotiza el servidor; la vista previa
   * de siempre la mide con esos precios, como la va a cobrar la caja.
   */
  const deCantidad = f.tipo === 'cantidad';
  const listaBase = listas.find((l) => (l.listaId ?? l.id) === config?.listaBaseId) ?? null;
  const pc = deCantidad ? parametrosCantidad(f) : null;
  const { precios: preciosCantidad, error: errorPrecios } = usePreciosCantidad(
    deCantidad ? alcances.map((a) => a.refId) : [], pc?.porcentaje ?? 0, pc?.precio ?? 0,
  );

  /** La oferta como la ve el MOTOR, armada en vivo para la vista previa. */
  const enVivo = useMemo(() => ({
    id: -1,
    nombre: f.nombre || 'Oferta',
    tipo: f.tipo,
    porcentaje: Number(f.porcentaje) || 0,
    precio: Number(f.precio) || 0,
    lleva: Number(f.lleva) || 0,
    paga: Number(f.paga) || 0,
    montoMinimo: Number(f.montoMinimo) || 0,
    listas: f.listas,
    mediosPago: f.mediosPago,
    incluyeFraccionados: f.incluyeFraccionados,
    alcances: alcances.map(({ tipo, refId }) => ({ tipo, refId })),
    componentes: componentes.map((c) => ({ productoId: c.productoId, cantidad: Number(c.cantidad) || 1 })),
    ...(deCantidad && {
      ...pc, listas: String(listaBase?.listaId ?? listaBase?.id ?? ''), incluyeFraccionados: false, preciosCantidad,
    }),
  }), [f, alcances, componentes, deCantidad, pc?.porcentaje, pc?.precio, listaBase, preciosCantidad]);

  const toggleMedio = (m) => {
    const ya = f.mediosPago.split(',').map((x) => x.trim()).filter(Boolean);
    const next = ya.includes(m) ? ya.filter((x) => x !== m) : [...ya, m];
    set({ mediosPago: next.join(',') });
  };

  const opcionesComp = useMemo(() => {
    const n = norm(qComp);
    if (n.length < 2) return [];
    const ya = new Set(componentes.map((c) => c.productoId));
    return items
      .filter((i) => !i.presentacionId && !ya.has(i.productoId) && norm(i.nombre).includes(n))
      .slice(0, 6);
  }, [qComp, items, componentes]);

  /**
   * VACÍO SIGNIFICA TODAS, ASÍ QUE UN CLIC SOBRE "TODAS" APAGA ESA — no deja
   * solo esa.
   *
   * Es como se comportan los Días desde siempre, y como NO se comportaban las
   * Sucursales: ahí, con el campo vacío (todas tildadas, todas encendidas),
   * hacer clic en una la dejaba sola y apagaba las otras cuatro de golpe. Tres
   * controles pegados, con la misma pinta y la misma promesa escrita abajo, no
   * pueden responder distinto al mismo clic. Se unificó con el de Días, que es
   * el que hace lo que la pantalla dice.
   *
   * Apagar la última vuelve a "todas": es la lectura honesta de un conjunto
   * vacío y se ve al instante —los chips se encienden de nuevo—, así que no
   * hace falta trabarlo con un error.
   */
  const toggleCsv = (csv, id, universo) => {
    const todos = universo.map(String);
    const ya = csv ? csv.split(',').map((x) => x.trim()).filter(Boolean) : todos;
    const next = ya.includes(String(id)) ? ya.filter((x) => x !== String(id)) : [...ya, String(id)];
    return next.length === todos.length ? '' : next.join(',');
  };
  const enCsv = (csv, id) => !csv || csv.split(',').map((x) => x.trim()).includes(String(id));

  const toggleSucursal = (id) => set({ sucursales: toggleCsv(f.sucursales, id, sucursales.map((x) => x.id)) });
  const sucActiva = (id) => enCsv(f.sucursales, id);

  /* Sobre qué listas corre (0065): misma mecánica que Sucursales y Días, y a
   * propósito — son tres preguntas del mismo tipo (cuándo, dónde y sobre qué
   * precios) y aprender una tiene que alcanzar para las tres. */
  const toggleLista = (id) => set({ listas: toggleCsv(f.listas, id, listas.map((l) => l.listaId ?? l.id)) });
  const listaActiva = (id) => enCsv(f.listas, id);

  const guardar = async () => {
    const dto = {
      nombre: f.nombre.trim(),
      tipo: f.tipo,
      porcentaje: Number(f.porcentaje) || 0,
      precio: Number(f.precio) || 0,
      lleva: Number(f.lleva) || 0,
      paga: Number(f.paga) || 0,
      montoMinimo: Number(f.montoMinimo) || 0,
      desde: f.desde || undefined,
      hasta: f.hasta ? `${f.hasta}T23:59:59` : undefined,
      dias: f.dias,
      sucursales: f.sucursales,
      mediosPago: f.mediosPago,
      listas: f.listas,
      incluyeFraccionados: f.incluyeFraccionados,
      activa: f.activa,
      porVencer: f.porVencer,
      alcances: alcances.map(({ tipo, refId }) => ({ tipo, refId })),
      componentes: componentes.map((c) => ({ productoId: c.productoId, cantidad: Number(c.cantidad) || 1 })),
      ...(deCantidad && { ...pc, porVencer: false }),
    };
    const promesa = editando ? ventasApi.editarOferta(oferta.id, dto) : ventasApi.crearOferta(dto);
    const res = await act(promesa, editando ? 'Oferta actualizada.' : 'Oferta creada.', { recargar: false });
    if (!res) return;

    /*
     * El vínculo con el registro de vencimiento: es lo que hace que el vigía
     * sepa que ese lote ya tiene su oferta y pueda avisar después si algo se
     * desalinea. Si falla, la oferta YA está creada y sigue siendo válida — se
     * dice lo que pasó en vez de fingir que no pasó nada.
     */
    if (vencimiento?.id && res?.id) {
      try {
        await ventasApi.vincularOfertaVencimiento(vencimiento.id, res.id);
        toast('Oferta creada y atada al vencimiento: el registro ya figura «en oferta».', 'ok');
      } catch (e) {
        toast(`La oferta se creó, pero NO quedó atada al vencimiento: ${errorMsg(e)}`, 'err');
      }
    }
    onListo?.();
    /* Recién creada, el link para compartirla en la tienda (5/12/2026), si puede salir ahí. */
    if (!editando && res?.id && !vencimiento && puedeIrALaTienda(res)) openModal('linkTiendaOferta', { oferta: res });
  };

  return (
    <ModalShell
      title={editando ? `Editar — ${oferta.nombre}` : deCantidad ? 'Nueva promo por cantidad' : 'Nueva oferta'}
      onClose={closeModal}
      size="md"
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: editando ? 'Guardar' : 'Crear', clase: 'btn-primary', onClick: guardar },
      ]}
    >
      <div className={s.form}>
        {vencimiento && <FichaVencimiento v={vencimiento} />}
        {oferta?.autoVencimiento && (
          <div className={cx(s.callout, s.info)} style={{ margin: '0 0 12px' }}>
            <strong>La maneja la regla de vencimientos:</strong> el sistema la armó y la ajusta solo cuando el
            producto cambia de rango. Si la guardás, pasa a <strong>manual</strong> y la regla deja de tocarla.
            Para devolvérsela: Almacén › Vencimientos › Registros, «Volver a la regla».
          </div>
        )}
        <div className={s['form-grid']}>
          <div className={s.field}>
            <label>Nombre <span className={s.req}>*</span></label>
            <input value={f.nombre} placeholder="3×2 en yerbas" onChange={(e) => set({ nombre: e.target.value })} />
          </div>
          {!deCantidad && (
            <div className={s.field}>
              <label>Mecánica</label>
              <select value={f.tipo} onChange={(e) => set({ tipo: e.target.value })}>
                {/* La promo por cantidad tiene su sección y su botón: acá no se elige. */}
                {Object.entries(TIPOS_OFERTA).filter(([id]) => id !== 'cantidad').map(([id, t]) => <option key={id} value={id}>{t.label}</option>)}
              </select>
            </div>
          )}
        </div>
        {meta?.ayuda && <div className={s.hint} style={{ margin: '-6px 0 10px' }}>{meta.ayuda}</div>}

        {deCantidad && <CamposCantidad f={f} set={set} />}

        {/* --- Parámetros de la mecánica elegida --- */}
        {!deCantidad && <div className={s['form-grid']}>
          {meta.campos.includes('porcentaje') && (
            <div className={s.field}>
              <label>{f.tipo === 'segunda_unidad' ? 'Descuento en la 2ª unidad (%)' : 'Descuento (%)'}</label>
              <input type="number" min="0" max="100" step="0.5" value={f.porcentaje} onChange={(e) => set({ porcentaje: e.target.value })} />
            </div>
          )}
          {meta.campos.includes('lleva') && (
            <div className={s.field}>
              <label>{f.tipo === 'pack' ? 'Unidades del pack' : 'Llevando (unidades)'}</label>
              <input type="number" min="2" step="1" value={f.lleva} onChange={(e) => set({ lleva: e.target.value })} />
            </div>
          )}
          {meta.campos.includes('paga') && (
            <div className={s.field}>
              <label>Paga (unidades)</label>
              <input type="number" min="1" step="1" value={f.paga} onChange={(e) => set({ paga: e.target.value })} />
            </div>
          )}
          {meta.campos.includes('precio') && (
            <div className={s.field}>
              <label>{f.tipo === 'pack' ? 'Precio del pack (final, con IVA)' : f.tipo === 'combo' ? 'Precio del combo (final, con IVA)' : 'Precio de oferta (final, con IVA)'}</label>
              <input type="number" min="0" step="0.01" value={f.precio} onChange={(e) => set({ precio: e.target.value })} />
            </div>
          )}
          {meta.campos.includes('montoMinimo') && (
            <div className={s.field}>
              <label>Desde qué monto de ticket ($)</label>
              <input type="number" min="0" step="100" value={f.montoMinimo} onChange={(e) => set({ montoMinimo: e.target.value })} />
            </div>
          )}
        </div>}

        {/* --- Alcance / componentes --- */}
        {deCantidad && (
          <GrupoCantidad
            alcances={alcances} setAlcances={setAlcances} items={items} precios={preciosCantidad}
            onPrimero={(it) => { if (!f.nombre.trim()) set({ nombre: `${Number(f.lleva) || 3} o más · ${it.marca || it.nombre}` }); }}
          />
        )}
        {deCantidad && errorPrecios && <div className={cx(s.callout, s.warn)} style={{ margin: '0 0 10px' }}>No se pudieron calcular los precios: {errorPrecios}</div>}
        {meta.alcance && !deCantidad && <AlcancePicker alcances={alcances} setAlcances={setAlcances} universo={universo} />}

        {f.tipo === 'combo' && (
          <div className={s.field}>
            <label>Componentes del combo <span className={s.req}>*</span></label>
            {componentes.map((c, i) => (
              <div key={c.productoId} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                <input
                  type="number" min="1" step="1" style={{ width: 70 }}
                  value={c.cantidad}
                  onChange={(e) => setComponentes(componentes.map((x, j) => (j === i ? { ...x, cantidad: e.target.value } : x)))}
                />
                <span style={{ flex: 1 }}>{c.nombre}</span>
                <button type="button" className={s['pres-remove']} onClick={() => setComponentes(componentes.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <input value={qComp} placeholder="Agregar producto al combo…" onChange={(e) => setQComp(e.target.value)} />
            {opcionesComp.map((it) => (
              <button
                key={it.key} type="button" className={s['btn-ghost']} style={{ textAlign: 'left', padding: '5px 10px', marginTop: 4 }}
                onClick={() => { setComponentes([...componentes, { productoId: it.productoId, cantidad: '1', nombre: it.nombre }]); setQComp(''); }}
              >
                {it.nombre} <span className={s.muted}>· {money(it.precio)}</span>
              </button>
            ))}
          </div>
        )}

        {/* --- Con qué se paga (3/12/2026: en todas las mecánicas, no solo la de ticket) --- */}
        <div className={s.field}>
          <label>¿Con qué se paga?</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {[
              ['', 'Con cualquier medio'],
              ['efectivo', 'Solo en efectivo'],
              ['otros', 'Elegir medios…'],
            ].map(([k, label]) => {
              const elegidos = f.mediosPago.split(',').map((x) => x.trim()).filter(Boolean);
              const actual = verMedios ? 'otros' : !elegidos.length ? '' : (elegidos.join(',') === 'efectivo' ? 'efectivo' : 'otros');
              return (
                <Btn
                  key={k || 'cualquiera'} small variant={actual === k ? 'btn-primary' : 'btn-ghost'}
                  onClick={() => {
                    setVerMedios(k === 'otros');
                    if (k !== 'otros') set({ mediosPago: k });
                  }}
                >
                  {label}
                </Btn>
              );
            })}
          </div>
          {(verMedios || (f.mediosPago && f.mediosPago !== 'efectivo')) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
              {Object.entries(MEDIOS_PAGO).map(([id, label]) => (
                <label key={id} style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={f.mediosPago.split(',').map((x) => x.trim()).includes(id)}
                    onChange={() => toggleMedio(id)}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}
          {f.mediosPago && (
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              {f.tipo === 'ticket'
                ? <>Con esta oferta, <strong>todo el ticket</strong> se cobra con {textoMedios(f.mediosPago)} y al contado.</>
                : <>En la caja, <strong>lo que está en oferta</strong> se cobra con {textoMedios(f.mediosPago)}; el resto del ticket, con cualquier medio. Si el cliente paga con otro, el cobro tiene un botón para sacar la oferta: se le cobra sin ella (precio normal, u otra oferta que le toque).</>}
              {' '}No va a cuenta corriente{f.tipo === 'ticket' ? '' : ' y no se muestra en la tienda online (allá el descuento por medio de pago se hace con cupones)'}.
            </div>
          )}
        </div>

        {/* --- Vigencia --- */}
        <div className={s['form-grid']}>
          <div className={s.field}>
            <label>Desde</label>
            <input type="date" value={f.desde} onChange={(e) => set({ desde: e.target.value })} />
          </div>
          <div className={s.field}>
            <label>Hasta</label>
            <input type="date" value={f.hasta} onChange={(e) => set({ hasta: e.target.value })} />
          </div>
        </div>
        <div className={s.field}>
          <label>Días</label>
          <DiasSemana value={f.dias} onChange={(dias) => set({ dias })} />
        </div>

        {/* Dónde corre. Existía en el dato y en la tabla, pero no había forma de
            elegirlo: una promo para rematar un lote de UNA sucursal no tiene por
            qué regalar margen en las otras cuatro. */}
        <div className={s.field}>
          <label>Sucursales</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {sucursales.map((x) => (
              <button
                key={x.id} type="button"
                className={cx(s.badge)}
                style={{ cursor: 'pointer', opacity: sucActiva(x.id) ? 1 : 0.35, userSelect: 'none' }}
                onClick={() => toggleSucursal(x.id)}
              >
                {x.nombre}
              </button>
            ))}
          </div>
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            {f.sucursales ? 'Solo en las tildadas.' : 'Todas tildadas = corre en todas.'}
          </div>
        </div>

        {/* Sobre qué precios corre (0065). Reemplazó a la tilde "solo sobre el
            precio de mostrador", que era un sí/no: la protección contra el doble
            beneficio se sigue armando igual —se deja tildada solo la lista de
            mostrador— y ahora además se puede una promo SOLO para Mayorista 1,
            que con la tilde no había forma de expresar. */}
        {deCantidad ? (
          <div className={s.hint} style={{ margin: 0 }}>
            Corre sobre el precio de <strong>{listaBase?.etiqueta || listaBase?.nombre || 'mostrador'}</strong>, en las cajas y en la tienda online.
            Si el cliente llega al precio mayorista o le toca otra oferta, la caja le cobra lo más barato y lo dice.
          </div>
        ) : (
        <div className={s.field}>
          <label>Listas de precio</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {listas.map((l) => (
              <button
                key={l.listaId ?? l.id} type="button"
                className={cx(s.badge)}
                style={{ cursor: 'pointer', opacity: listaActiva(l.listaId ?? l.id) ? 1 : 0.35, userSelect: 'none' }}
                onClick={() => toggleLista(l.listaId ?? l.id)}
              >
                {l.etiqueta || l.nombre}
              </button>
            ))}
          </div>
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            {f.listas
              ? 'Solo sobre las tildadas: un renglón cotizado con otra lista no recibe la promo.'
              : 'Todas tildadas = corre sobre cualquier precio. Dejá solo la de mostrador para que un mayorista no reciba además la promo (el doble beneficio).'}
          </div>
        </div>
        )}

        {/* Por vencimiento (0187): Ventas › Ofertas la filtra así. La que sale de
            Almacén › Vencimientos ya viene tildada. */}
        {!deCantidad && <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
          <input type="checkbox" checked={f.porVencer} onChange={(e) => set({ porVencer: e.target.checked })} style={{ marginTop: 2 }} />
          <span>
            Oferta <strong>por vencimiento</strong>: para rematar mercadería que está por vencer. Sirve para
            encontrarla con el filtro de Ofertas; no cambia cómo descuenta.
          </span>
        </label>}

        {/* El paquete fraccionado se cotiza solo, así que una oferta a la madre
            no lo alcanza salvo que se diga. Antes lo alcanzaba siempre, sin que
            nadie lo hubiera decidido. */}
        {meta.alcance && !deCantidad && alcances.some((a) => a.tipo !== 'presentacion') && (
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
            <input
              type="checkbox" checked={f.incluyeFraccionados}
              onChange={(e) => set({ incluyeFraccionados: e.target.checked })}
              style={{ marginTop: 2 }}
            />
            <span>
              Incluir también los <strong>paquetes fraccionados</strong> de esos productos — el
              paquete tiene su propio precio, así que por defecto la oferta no lo toca. Para poner
              en oferta UN tamaño puntual, elegilo arriba como <strong>Paquete</strong>.
            </span>
          </label>
        )}

        {/* --- EN VIVO --- */}
        <VistaPrevia oferta={enVivo} items={items} costos={costos} listas={listas} competidoras={competidoras} idPropia={oferta?.id ?? null} />
      </div>
    </ModalShell>
  );
}

/**
 * ¿Se ofrece el link? Combos y ofertas al ticket son de caja por definición: ni se ofrecen.
 * Las «solo en efectivo» sí (5/12/2026, Lucas: «yo quiero que efectivo igual se cree el link»): link con aviso de que la tienda no muestra su precio.
 */
export const puedeIrALaTienda = (o) => !!o && o.tipo !== 'combo' && o.tipo !== 'ticket';

const NOMBRE_TIENDA = { minorista: 'Tienda minorista', mayorista: 'Tienda mayorista' };

/**
 * EL LINK DE LA OFERTA PARA COMPARTIR (5/12/2026, pedido del dueño). Uno por
 * tienda donde sale: si queda en un solo producto lleva a su página; si en
 * varios, a la sección con solo esos. Es un link medible: deja la tienda en su
 * modo y lo que entra por él se ve en Tienda online › Métricas › Links.
 */
export function LinkTiendaOfertaModal({ oferta }) {
  const { closeModal } = useVentas();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [copiado, setCopiado] = useState('');
  useEffect(() => {
    ventasApi.linksOferta(oferta.id).then(setR).catch((e) => setError(errorMsg(e)));
  }, [oferta.id]);
  const urlDe = (l) => `${env.tiendaUrl}/l/${l.codigo}`;
  const copiar = async (l) => {
    try { await navigator.clipboard.writeText(urlDe(l)); setCopiado(l.codigo); } catch { setError('No se pudo copiar: seleccioná el link y copialo a mano.'); }
  };
  return (
    <ModalShell title={`Link para la tienda — ${oferta.nombre}`} onClose={closeModal} size="sm" footer={[{ texto: 'Listo', clase: 'btn-primary', onClick: closeModal }]}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {!r && !error && <div className={s.muted}>Armando el link…</div>}
        {error && <div className={cx(s.callout, s.warn)}>{error}</div>}
        {r?.motivo && <div className={cx(s.callout, s.warn)}><strong>No sale en la tienda.</strong> {r.motivo}</div>}
        {r?.aviso && <div className={cx(s.callout, s.warn)}>{r.aviso}</div>}
        {r?.links.map((l) => (
          <div key={l.modo} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <strong>{NOMBRE_TIENDA[l.modo]}</strong>
            <span className={s.muted} style={{ fontSize: 12 }}>
              {l.producto ? <>Lleva directo a <strong>{l.producto}</strong>.</> : <>Lleva a una sección con los <strong>{l.productos} productos</strong> de la oferta.</>}
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input readOnly value={urlDe(l)} onFocus={(e) => e.target.select()} aria-label={`Link de la ${NOMBRE_TIENDA[l.modo]}`} style={{ flex: '1 1 220px', minWidth: 0 }} />
              <Btn small variant="btn-primary" onClick={() => copiar(l)}>{copiado === l.codigo ? '✓ Copiado' : 'Copiar'}</Btn>
              <Btn small onClick={() => window.open(urlDe(l), '_blank', 'noopener')}>Abrir</Btn>
            </div>
          </div>
        ))}
        {r?.links.length > 0 && (
          <div className={s.hint} style={{ margin: 0 }}>
            Las visitas y los pedidos que entren por este link se ven en Tienda online › Métricas › Links.
            Cuando la oferta termine, el link sigue abriendo la tienda, ya sin la oferta.
          </div>
        )}
      </div>
    </ModalShell>
  );
}

export function BorrarOfertaModal({ oferta, onListo }) {
  const { closeModal, act } = useVentas();
  return (
    <ModalShell
      title={`Eliminar — ${oferta.nombre}`}
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        {
          texto: 'Eliminar',
          clase: 'btn-delete',
          onClick: () => act(ventasApi.borrarOferta(oferta.id), 'Oferta eliminada.', { recargar: false })
            .then((ok) => { if (ok) onListo?.(); }),
        },
      ]}
    >
      <p>
        Si ya se usó en alguna venta, se <strong>desactiva</strong> en vez de borrarse: los tickets
        viejos la referencian y tienen que seguir siendo explicables.
      </p>
    </ModalShell>
  );
}

