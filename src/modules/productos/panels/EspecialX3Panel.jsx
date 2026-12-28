/**
 * ESPECIAL X3 (15/12/2026, pedido de Lucas: «tiene que ser una sección
 * especial llamada ESPECIAL X3 […] todo enfocado en esa lista porque le voy a
 * empezar a dar manija»).
 * ============================================================================
 * Una sola lista, mirada entera:
 *   1. lo que YA tiene, con los tres precios con IVA (góndola, X3 y Mayorista)
 *      y los avisos que importan: una X3 que no es más barata que la góndola no
 *      se aplica nunca, y una más barata que la Mayorista hace que llevar 3
 *      convenga más que llevar el bulto;
 *   2. agregar más, con la ayuda de marcas Mayorista, sin volver a mostrar lo
 *      que ya está;
 *   3. cambiar el markup o sacar productos, de a muchos;
 *   4. los carteles de góndola con el precio Minorista y el de la X3, con el
 *      mismo tamaño y diseño que Ventas › Carteles de góndola.
 *
 * No pide nada nuevo al servidor para mirar: sale del inventario que el módulo
 * ya tiene en memoria. Los precios son los mismos que cobra la caja.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cx } from '@shared/utils/classNames.js';
import {
  MAX_ETIQUETAS, configImpresion, cuerpoCartelGondola, formatoPorDefecto, htmlDocumento, imprimirDocumento, plantillaCartelGuardada,
} from '@core/services/imprimir.js';
import { useProductos } from '../context/ProductosContext.jsx';
import { money, num } from '../domain/format.js';
import {
  MINIMO_X3, NOMBRE_X3, buscarListaX3, crearFilaMayorista, filasX3, marcasX3, norm, textoCartelMarca, textoCartelNombre,
} from '../domain/especialX3.js';
import { deSaborYAroma } from '../domain/exclusivoCoffit.js';
import { Table, PanelHead, Btn, Stat, Pill, usePaginado, s } from '../components/ui.jsx';
import { imprimirHtml } from '@core/services/imprimir.js';
import { POR_HOJA, datosEtiqueta, htmlHojasX3 } from '../domain/etiquetasX3A4.js';

/** En el cartel, con centavos: el mismo formato que Carteles de góndola. */
const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CLAVE_TEXTO = 'crm.x3.textoCartel';
const TEXTO_DEFECTO = 'x{n} c/u';
const leerTexto = () => { try { return localStorage.getItem(CLAVE_TEXTO) || TEXTO_DEFECTO; } catch { return TEXTO_DEFECTO; } };

export function EspecialX3Panel() {
  const { store, isAdmin, can, openModal, toast } = useProductos();
  /* Sin la llave de Compras la API no manda el markup, y Listas de precios no abre: no se muestran. */
  const veListas = can('compras.productos');
  const veMarkup = veListas || can('precios');
  const [, setParams] = useSearchParams();
  const listas = store.state.listasCatalogo?.listas;
  const x3 = useMemo(() => buscarListaX3(listas ?? []), [listas]);
  const baseId = Number(store.state.configVentas?.listaBaseId) || null;
  const filaMayorista = useMemo(() => crearFilaMayorista(listas ?? []), [listas]);
  const todas = useMemo(
    () => filasX3(store.state.productos, { x3Id: x3?.id, baseId, filaMayorista }),
    [store.state.productos, x3, baseId, filaMayorista],
  );

  const [q, setQ] = useState('');
  const [marca, setMarca] = useState('');
  const [soloAvisos, setSoloAvisos] = useState(false);
  const [verArchivados, setVerArchivados] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  /** null | 'markup' | 'sacar' */
  const [accion, setAccion] = useState(null);

  const marcas = useMemo(() => [...new Set(todas.map((f) => f.marca).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [todas]);
  const filas = useMemo(() => {
    const ql = norm(q);
    return todas.filter((f) => {
      if (!verArchivados && f.estado === 'archivado') return false;
      if (marca && f.marca !== marca) return false;
      if (soloAvisos && !(f.nuncaAplica || f.bajoMayorista || f.sinPrecio || f.sinBase)) return false;
      return !ql || norm(f.nombre).includes(ql) || norm(f.marca).includes(ql);
    });
  }, [todas, q, marca, soloAvisos, verArchivados]);
  const pag = usePaginado(filas, 'especial-x3', `${q}|${marca}|${soloAvisos}|${verArchivados}`);
  /* Cambiar el filtro deja de mostrar lo elegido: se suelta, para no sacar ni
     cambiar productos que no están a la vista. */
  useEffect(() => { setSel(new Set()); setAccion(null); }, [q, marca, soloAvisos, verArchivados]);

  /* La selección se limpia sola de lo que ya no está (se sacó o cambió el filtro de archivados). */
  useEffect(() => {
    const ids = new Set(todas.map((f) => f.productoId));
    setSel((prev) => {
      const n = new Set([...prev].filter((id) => ids.has(id)));
      return n.size === prev.size ? prev : n;
    });
  }, [todas]);
  const elegidas = useMemo(() => todas.filter((f) => sel.has(f.productoId)), [todas, sel]);
  const tildar = (ids, on) => setSel((prev) => { const n = new Set(prev); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const todasVisiblesTildadas = filas.length > 0 && filas.every((f) => sel.has(f.productoId));

  const vigentes = todas.filter((f) => f.estado !== 'archivado');
  const totales = useMemo(() => {
    const conAhorro = vigentes.filter((f) => f.ahorro != null && !f.nuncaAplica);
    return {
      productos: vigentes.length,
      marcas: new Set(vigentes.map((f) => f.marca)).size,
      ahorro: conAhorro.length ? conAhorro.reduce((a, f) => a + f.ahorro, 0) / conAhorro.length : null,
      avisos: vigentes.filter((f) => f.nuncaAplica || f.bajoMayorista || f.sinPrecio || f.sinBase).length,
    };
  }, [vigentes]);

  const agregar = (marcaProductos = '') => openModal('agregarPorMarca', { modoX3: true, marcaProductos });
  /* «Ver en la tabla» desde el cuadro de marcas: filtra la tabla por esa marca y baja hasta ella. */
  const verMarca = (m) => {
    setQ(''); setSoloAvisos(false); setMarca(m);
    setTimeout(() => document.getElementById('x3-buscar')?.scrollIntoView({ block: 'start' }), 0);
  };
  const [cambiandoComb, setCambiandoComb] = useState(false);
  /** Combinar sabores (0260): el mínimo se cuenta por marca + mismo precio X3. */
  const cambiarCombina = async (on) => {
    setCambiandoComb(true);
    const r = await store.editarListaVenta(x3.id, {
      modalidadId: x3.modalidadId, nombre: x3.nombre, orden: x3.orden, activa: x3.activa !== false, combinaMarca: on,
    });
    setCambiandoComb(false);
    if (!r.ok) { toast(r.error || 'No se pudo cambiar.', 'err'); return; }
    toast(on ? 'Ahora se combinan sabores: misma marca y mismo precio suman para las 3.' : 'Ya no se combinan: cada producto tiene que llegar solo a las 3.', 'ok');
  };
  const irAListas = () => {
    const n = new URLSearchParams(window.location.search);
    n.set('panel', 'listasPrecios');
    setParams(n);
  };

  if (!x3) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
        <PanelHead title={NOMBRE_X3} desc="El precio por llevar 3 o más unidades de un producto, entre la góndola y la Mayorista." />
        <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
          Todavía no existe la lista <strong>{NOMBRE_X3}</strong>.
          {isAdmin
            ? <> Se crea sola al grabar los primeros productos: elegí las marcas (la ayuda te muestra las que tienen precio Mayorista) y el markup.</>
            : <> La crea un administrador.</>}
          {isAdmin && (
            <div style={{ marginTop: 10 }}>
              <Btn variant="btn-primary" small onClick={() => agregar()}>Crear la {NOMBRE_X3} y agregar productos</Btn>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      <PanelHead
        title={NOMBRE_X3}
        desc={`El precio por llevar varias unidades de un mismo producto. En la caja aparece el aviso cuando el ticket llega al mínimo; si también llega a la Mayorista, gana la Mayorista.${x3.modalidad ? ` Modalidad ${x3.modalidad}.` : ''}`}
        actions={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {isAdmin && <Btn variant="btn-primary" small onClick={() => agregar()}>+ Agregar productos</Btn>}
            {veListas && <Btn small onClick={irAListas}>Todas las listas</Btn>}
          </div>
        )}
      />

      <div className={cx(s.card)} style={{ padding: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
          <input
            id="x3-combina" type="checkbox" checked={!!x3.combinaMarca} disabled={!isAdmin || cambiandoComb}
            onChange={(e) => cambiarCombina(e.target.checked)}
          />
          Se combinan sabores
        </label>
        <span className={s.muted} style={{ fontSize: 13 }}>
          {x3.combinaMarca
            ? 'Los productos de la misma marca con el mismo precio X3 suman entre sí: 2 Coca Original + 1 Zero llegan a 3. Distinto precio o distinta marca, no.'
            : 'Cada producto tiene que llegar solo al mínimo: 2 Original + 1 Zero no califican.'}
        </span>
      </div>

      <div className={s.stats}>
        <Stat label="Productos en la X3" value={num(totales.productos, 0)} />
        <Stat label="Marcas" value={num(totales.marcas, 0)} />
        <Stat label="Ahorro promedio vs. góndola" value={totales.ahorro == null ? '—' : `${num(totales.ahorro, 1)}%`} accent="accent-green" />
        <Stat
          label="Con aviso" value={num(totales.avisos, 0)} accent={totales.avisos ? 'accent-red' : undefined}
          nota={totales.avisos ? 'Tocá «Solo con aviso» para verlos' : 'Todo en orden'}
        />
      </div>

      <MarcasX3 x3Id={x3.id} filaMayorista={filaMayorista} isAdmin={isAdmin} onVer={verMarca} onAgregar={(m) => agregar(m)} />

      <div className={s.toolbar} style={{ margin: 0, flexWrap: 'wrap' }}>
        <input id="x3-buscar" type="search" placeholder="Buscar producto o marca…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select id="x3-marca" value={marca} onChange={(e) => setMarca(e.target.value)}>
          <option value="">Todas las marcas ({num(marcas.length, 0)})</option>
          {marcas.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input id="x3-avisos" type="checkbox" checked={soloAvisos} onChange={(e) => setSoloAvisos(e.target.checked)} /> Solo con aviso
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input id="x3-archivados" type="checkbox" checked={verArchivados} onChange={(e) => setVerArchivados(e.target.checked)} /> Ver archivados
        </label>
      </div>

      {/* ---- Lo elegido: qué se hace con eso ---- */}
      <div className={cx(s.card)} style={{ padding: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>{sel.size ? `${num(sel.size, 0)} elegido(s)` : 'Ninguno elegido'}</strong>
        <span className={s.muted}>{sel.size ? '' : '· los carteles salen de los que ves en la tabla'}</span>
        <span style={{ flex: 1 }} />
        {sel.size > 0 && <Btn small onClick={() => setSel(new Set())}>Deseleccionar</Btn>}
        {isAdmin && <Btn small disabled={!sel.size} onClick={() => setAccion(accion === 'markup' ? null : 'markup')}>Cambiar markup…</Btn>}
        {isAdmin && <Btn small variant="btn-delete" disabled={!sel.size} onClick={() => setAccion(accion === 'sacar' ? null : 'sacar')}>Sacar de la X3…</Btn>}
      </div>

      {accion === 'markup' && sel.size > 0 && (
        <CambiarMarkup key={[...sel].sort((a, b) => a - b).join(',')} x3={x3} elegidas={elegidas} onCerrar={() => setAccion(null)} />
      )}
      {accion === 'sacar' && sel.size > 0 && (
        <Sacar x3={x3} elegidas={elegidas} onListo={() => { setAccion(null); setSel(new Set()); }} onCerrar={() => setAccion(null)} />
      )}

      <Table
        cols={[
          { h: <input type="checkbox" aria-label="Elegir todos los que se ven" checked={todasVisiblesTildadas} onChange={(e) => tildar(filas.map((f) => f.productoId), e.target.checked)} /> },
          { h: 'Producto' }, { h: 'Marca' }, { h: 'Góndola', num: true }, { h: 'X3 c/u', num: true },
          { h: 'Mayorista', num: true }, { h: 'Ahorro', num: true }, ...(veMarkup ? [{ h: 'Markup', num: true }] : []), { h: 'Aviso' },
        ]}
        pag={pag}
        empty={todas.length ? 'Nada coincide con el filtro.' : 'La lista todavía no tiene productos. Tocá «+ Agregar productos».'}
      >
        {pag.visibles.map((f) => (
          <tr key={f.productoId} className={f.estado === 'archivado' ? s.muted : undefined}>
            <td>
              <input type="checkbox" aria-label={`Elegir ${f.nombre}`} checked={sel.has(f.productoId)} onChange={(e) => tildar([f.productoId], e.target.checked)} />
            </td>
            <td>
              {f.nombre}
              {f.estado !== 'activo' && <div className={s.muted} style={{ fontSize: 12 }}>{f.estado}</div>}
            </td>
            <td className={s.muted}>{f.marca}</td>
            <td className={s.num}>{f.gondola != null ? money(f.gondola) : '—'}</td>
            <td className={s.num}>
              <strong>{f.x3 != null ? money(f.x3) : '—'}</strong>
              <div className={s.muted} style={{ fontSize: 12 }}>desde {num(f.minimo, 0)} u.</div>
            </td>
            <td className={s.num}>
              {f.mayorista != null ? money(f.mayorista) : <span className={s.muted}>—</span>}
              {f.mayorista != null && f.mayoristaDesde > 0 && <div className={s.muted} style={{ fontSize: 12 }}>desde {num(f.mayoristaDesde, 0)} u.</div>}
            </td>
            <td className={s.num}>{f.ahorro != null ? `${num(f.ahorro, 1)}%` : '—'}</td>
            {veMarkup && <td className={s.num}>{f.markup != null ? `${num(f.markup, 1)}%` : <span className={s.muted}>precio fijo</span>}</td>}
            <td style={{ color: 'var(--crm-color-danger, #b42318)', fontSize: 13 }}>
              {f.sinBase ? 'Sin precio de góndola: la caja le cobra la X3 desde 1 unidad. Cargale el Minorista o sacalo' : f.sinPrecio ? 'Sin precio (falta el costo)' : f.nuncaAplica ? 'No es más barato que la góndola: nunca se aplica' : f.bajoMayorista ? 'Más barato que la Mayorista' : ''}
            </td>
          </tr>
        ))}
      </Table>

      <EtiquetasA4X3 filas={sel.size ? elegidas : filas} deSeleccion={sel.size > 0} toast={toast} />
      <CartelesX3 filas={sel.size ? elegidas : filas} deSeleccion={sel.size > 0} toast={toast} />
    </div>
  );
}

const ESTADOS_MARCA = {
  sin: { label: 'Sin X3', pill: 'st-defectuoso' },
  parcial: { label: 'A medias', pill: 'st-comprometido' },
  completa: { label: 'Completa', pill: 'st-disponible' },
  soloX3: { label: 'En la X3 sin Mayorista', pill: 'st-retenido' },
};
const CLAVE_VER_MARCAS = 'crm.x3.verMarcas';

/**
 * MARCAS Y LA X3 (19/12/2026, Lucas: «quiero una parte donde me diga las marcas
 * que tienen ya lista X3 y las que no, así puedo guiarme mejor, quiero ver bien
 * claro todo»). Cada marca con precio Mayorista: cuántos productos tiene con
 * Mayorista, cuántos ya están en la X3 y cuántos faltan; primero las que más
 * faltan. Desde cada fila se ven sus productos en la tabla o se agregan los que faltan.
 */
function MarcasX3({ x3Id, filaMayorista, isAdmin, onVer, onAgregar }) {
  const { store } = useProductos();
  const [abierto, setAbierto] = useState(() => { try { return localStorage.getItem(CLAVE_VER_MARCAS) !== '0'; } catch { return true; } });
  const [filtro, setFiltro] = useState('');
  const [qm, setQm] = useState('');
  const todas = useMemo(
    () => marcasX3(store.state.productos, { x3Id, filaMayorista, vendible: deSaborYAroma }),
    [store.state.productos, x3Id, filaMayorista],
  );
  const cuenta = useMemo(() => {
    const c = { sin: 0, parcial: 0, completa: 0, soloX3: 0, faltan: 0, conMayorista: 0, mayoristaEnX3: 0 };
    for (const m of todas) {
      c[m.estado] += 1; c.faltan += m.faltan; c.conMayorista += m.conMayorista; c.mayoristaEnX3 += m.mayoristaEnX3;
    }
    return c;
  }, [todas]);
  const filas = useMemo(() => {
    const ql = norm(qm);
    return todas.filter((m) => (!filtro || m.estado === filtro) && (!ql || norm(m.marca).includes(ql)));
  }, [todas, filtro, qm]);
  const pag = usePaginado(filas, 'x3-marcas', `${filtro}|${qm}`);
  /* Varias marcas de una (21/12/2026, Lucas: «permitime que pueda marcar varias
     marcas»): se tildan las que tienen algo por agregar y se abren juntas. */
  const [selMarcas, setSelMarcas] = useState(() => new Set());
  const tildables = filas.filter((m) => m.faltan > 0);
  const elegidasMarcas = todas.filter((m) => selMarcas.has(m.marca) && m.faltan > 0);
  const faltanElegidas = elegidasMarcas.reduce((a, m) => a + m.faltan, 0);
  const tildarMarcas = (lista, on) => setSelMarcas((prev) => {
    const n = new Set(prev); lista.forEach((m) => (on ? n.add(m) : n.delete(m))); return n;
  });
  const todasTildadas = tildables.length > 0 && tildables.every((m) => selMarcas.has(m.marca));
  const cambiarAbierto = () => {
    const v = !abierto; setAbierto(v);
    try { localStorage.setItem(CLAVE_VER_MARCAS, v ? '1' : '0'); } catch { /* privado */ }
  };
  const conMay = cuenta.sin + cuenta.parcial + cuenta.completa;
  const pctProductos = cuenta.conMayorista ? (cuenta.mayoristaEnX3 / cuenta.conMayorista) * 100 : 0;
  const chip = (clave, label, n) => (
    <Btn key={clave || 'todas'} small variant={filtro === clave ? 'btn-primary' : undefined} onClick={() => setFiltro(clave)}>
      {label} · {num(n, 0)}
    </Btn>
  );

  return (
    <div className={cx(s.card, s.cardPad)} style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 className={s['card-title']} style={{ margin: 0 }}>Marcas y la X3</h3>
        <span className={s.muted}>
          De {num(conMay, 0)} marca(s) con precio Mayorista: <strong style={{ color: 'var(--crm-color-success)' }}>{num(cuenta.completa, 0)} completa(s)</strong>,
          {' '}<strong style={{ color: 'var(--crm-color-warning)' }}>{num(cuenta.parcial, 0)} a medias</strong> y
          {' '}<strong style={{ color: 'var(--crm-color-danger)' }}>{num(cuenta.sin, 0)} sin X3</strong>
        </span>
        <span style={{ flex: 1 }} />
        <Btn small onClick={cambiarAbierto}>{abierto ? 'Ocultar' : 'Ver las marcas'}</Btn>
      </div>

      {abierto && (
        <>
          <div style={{ display: 'grid', gap: 4 }}>
            <div style={{ fontSize: 13 }}>
              Productos con Mayorista que ya están en la X3: <strong>{num(cuenta.mayoristaEnX3, 0)} de {num(cuenta.conMayorista, 0)}</strong>
              {' '}({num(pctProductos, 0)}%) · faltan <strong>{num(cuenta.faltan, 0)}</strong>
            </div>
            <Barra valor={pctProductos / 100} alto={10} />
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {chip('', 'Todas', todas.length)}
            {chip('sin', 'Sin X3', cuenta.sin)}
            {chip('parcial', 'A medias', cuenta.parcial)}
            {chip('completa', 'Completas', cuenta.completa)}
            {cuenta.soloX3 > 0 && chip('soloX3', 'En la X3 sin Mayorista', cuenta.soloX3)}
            <span style={{ flex: 1 }} />
            <input id="x3-marcas-buscar" type="search" placeholder="Buscar marca…" value={qm} onChange={(e) => setQm(e.target.value)} style={{ maxWidth: 220 }} />
          </div>

          {isAdmin && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>{elegidasMarcas.length ? `${num(elegidasMarcas.length, 0)} marca(s) tildada(s) · ${num(faltanElegidas, 0)} producto(s) por agregar` : 'Tildá varias marcas para agregarlas juntas'}</strong>
              <span style={{ flex: 1 }} />
              {elegidasMarcas.length > 0 && <Btn small onClick={() => setSelMarcas(new Set())}>Destildar</Btn>}
              <Btn
                small variant="btn-primary" disabled={!elegidasMarcas.length}
                onClick={() => onAgregar(elegidasMarcas.map((m) => m.marca))}
              >
                + Agregar {elegidasMarcas.length ? `las ${num(elegidasMarcas.length, 0)} marcas (${num(faltanElegidas, 0)})` : 'las tildadas'}
              </Btn>
            </div>
          )}

          <Table
            cols={[
              ...(isAdmin ? [{ h: <input type="checkbox" aria-label="Tildar las marcas que se ven" checked={todasTildadas} disabled={!tildables.length} onChange={(e) => tildarMarcas(tildables.map((m) => m.marca), e.target.checked)} /> }] : []),
              { h: 'Marca' }, { h: 'Estado' }, { h: 'Con Mayorista', num: true }, { h: 'Ya en la X3', num: true },
              { h: 'Faltan', num: true }, { h: 'Avance' }, { h: '' },
            ]}
            pag={pag}
            empty={todas.length ? 'Ninguna marca coincide.' : 'Ninguna marca tiene precio Mayorista todavía.'}
          >
            {pag.visibles.map((m) => {
              const e = ESTADOS_MARCA[m.estado];
              return (
                <tr key={m.marca}>
                  {isAdmin && (
                    <td>
                      <input
                        type="checkbox" aria-label={`Tildar ${m.marca}`} disabled={!m.faltan}
                        checked={selMarcas.has(m.marca) && m.faltan > 0} onChange={(ev) => tildarMarcas([m.marca], ev.target.checked)}
                      />
                    </td>
                  )}
                  <td><strong>{m.marca}</strong></td>
                  <td style={{ whiteSpace: 'nowrap' }}><Pill pill={e.pill} label={e.label} /></td>
                  <td className={s.num}>{m.conMayorista ? num(m.conMayorista, 0) : '—'}</td>
                  <td className={s.num}>
                    {num(m.enX3, 0)}
                    {m.enX3 > m.mayoristaEnX3 && m.conMayorista > 0 && (
                      <div className={s.muted} style={{ fontSize: 12 }}>{num(m.enX3 - m.mayoristaEnX3, 0)} sin Mayorista</div>
                    )}
                  </td>
                  <td className={s.num} style={m.faltan ? { color: 'var(--crm-color-danger)', fontWeight: 600 } : undefined}>{m.faltan ? num(m.faltan, 0) : '—'}</td>
                  <td style={{ minWidth: 110 }}>
                    {m.avance == null ? <span className={s.muted}>—</span> : (
                      <div style={{ display: 'grid', gap: 2 }}>
                        <Barra valor={m.avance} />
                        <span className={s.muted} style={{ fontSize: 12 }}>{num(m.avance * 100, 0)}%</span>
                      </div>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      {m.enX3 > 0 && <Btn small onClick={() => onVer(m.marca)}>Ver en la tabla</Btn>}
                      {isAdmin && m.faltan > 0 && <Btn small variant="btn-primary" onClick={() => onAgregar(m.marca)}>+ Agregar {num(m.faltan, 0)}</Btn>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
          <div className={s.hint} style={{ margin: 0 }}>
            Cuentan los productos a la venta (no archivados, no granel, no exclusivos de Coffit). «Completa»: todos los que tienen Mayorista ya tienen X3.
            «+ Agregar» (de una marca o de las tildadas) abre la ventana en «Productos con lista Mayorista», con los que les faltan ya tildados y su markup sugerido.
          </div>
        </>
      )}
    </div>
  );
}

function Barra({ valor, alto = 6 }) {
  const v = Math.max(0, Math.min(1, Number(valor) || 0));
  const color = v >= 0.999 ? 'var(--crm-color-success)' : v > 0 ? 'var(--crm-color-warning)' : 'var(--crm-color-danger)';
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
      style={{ height: alto, borderRadius: 999, background: 'var(--crm-color-border)', overflow: 'hidden' }}>
      <div style={{ width: `${v * 100}%`, height: '100%', background: color }} />
    </div>
  );
}

/** Cambiar el markup (y el mínimo) de los elegidos: primero se ve cómo queda, después se graba. */
function CambiarMarkup({ x3, elegidas, onCerrar }) {
  const { store, toast } = useProductos();
  const minimoComun = elegidas.every((f) => f.minimo === elegidas[0]?.minimo) ? String(elegidas[0]?.minimo ?? 3) : '3';
  const [markup, setMarkup] = useState('');
  const [minimo, setMinimo] = useState(minimoComun);
  const [plan, setPlan] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const mk = Number(String(markup).replace(',', '.'));
  const min = Number(String(minimo).replace(',', '.'));
  const ok = markup !== '' && Number.isFinite(mk) && mk >= 0 && Number.isFinite(min) && min >= MINIMO_X3;
  const porId = new Map(elegidas.map((f) => [f.productoId, f]));

  const ver = async () => {
    setOcupado(true);
    const r = await store.simularAgregarALista({ listaId: x3.id, productoIds: elegidas.map((f) => f.productoId), markup: mk, unidadesMinimas: min, pisar: true });
    setOcupado(false);
    if (!r.ok) { toast(r.error || 'No se pudo calcular.', 'err'); return; }
    setPlan(r.plan.filter((p) => p.estado === 'actualiza' || p.estado === 'ya-esta').map((p) => {
      const f = porId.get(p.productoId);
      return { ...p, antes: f?.x3 ?? null, mayorista: f?.mayorista ?? null, bajoMayorista: f?.mayorista != null && p.precio != null && p.precio < f.mayorista - 0.005 };
    }));
  };
  const grabar = async () => {
    setOcupado(true);
    const r = await store.agregarALista({ listaId: x3.id, productoIds: plan.map((p) => p.productoId), markup: mk, unidadesMinimas: min, pisar: true });
    setOcupado(false);
    if (!r.ok) { toast(r.error || 'No se pudo grabar.', 'err'); return; }
    toast(`${r.lista}: ${num(r.actualizados, 0)} producto(s) al ${num(mk, 1)}%, desde ${num(min, 0)} u.`, 'ok');
    onCerrar();
  };
  const caros = (plan ?? []).filter((p) => p.noConviene);
  const bajos = (plan ?? []).filter((p) => p.bajoMayorista);

  return (
    <div className={cx(s.card)} style={{ padding: 14, display: 'grid', gap: 10 }}>
      <strong>Cambiar el markup de {num(elegidas.length, 0)} producto(s)</strong>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div className={s.field} style={{ marginBottom: 0, width: 140 }}>
          <label htmlFor="x3-mk">Markup (%)</label>
          <input id="x3-mk" type="number" min="0" step="0.5" value={markup} onChange={(e) => { setMarkup(e.target.value); setPlan(null); }} />
        </div>
        <div className={s.field} style={{ marginBottom: 0, width: 160 }}>
          <label htmlFor="x3-min">Desde cuántas unidades</label>
          <input id="x3-min" type="number" min={MINIMO_X3} step="1" value={minimo} onChange={(e) => { setMinimo(e.target.value); setPlan(null); }} />
        </div>
        <Btn small disabled={!ok || ocupado} onClick={ver}>{ocupado && !plan ? 'Calculando…' : 'Ver cómo queda'}</Btn>
        <Btn small onClick={onCerrar}>Cancelar</Btn>
      </div>
      {plan && (
        <>
          {caros.length > 0 && <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>{num(caros.length, 0)} quedarían <strong>igual o más caros que la góndola</strong>: en la caja nunca se aplicarían.</div>}
          {bajos.length > 0 && <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>{num(bajos.length, 0)} quedarían <strong>más baratos que la Mayorista</strong>: el que lleva {num(min, 0)} pagaría menos que el que lleva el bulto.</div>}
          <Table cols={[{ h: 'Producto' }, { h: 'Góndola', num: true }, { h: 'X3 ahora', num: true }, { h: 'X3 nuevo', num: true }, { h: 'Mayorista', num: true }]}>
            {plan.slice(0, 50).map((p) => (
              <tr key={p.productoId}>
                <td>{p.nombre}</td>
                <td className={s.num}>{p.mostrador != null ? money(p.mostrador) : '—'}</td>
                <td className={s.num}>{p.antes != null ? money(p.antes) : '—'}</td>
                <td className={s.num} style={p.noConviene || p.bajoMayorista ? { color: 'var(--crm-color-danger, #b42318)' } : undefined}><strong>{p.precio != null ? money(p.precio) : '—'}</strong></td>
                <td className={s.num}>{p.mayorista != null ? money(p.mayorista) : '—'}</td>
              </tr>
            ))}
          </Table>
          {plan.length > 50 && <div className={s.hint} style={{ margin: 0 }}>Se muestran 50 de {num(plan.length, 0)}.</div>}
          <div><Btn variant="btn-primary" small disabled={ocupado || !plan.length} onClick={grabar}>{ocupado ? 'Grabando…' : `Grabar ${num(plan.length, 0)} al ${num(mk, 1)}%`}</Btn></div>
        </>
      )}
    </div>
  );
}

function Sacar({ x3, elegidas, onListo, onCerrar }) {
  const { store, toast } = useProductos();
  const [ocupado, setOcupado] = useState(false);
  const sacar = async () => {
    setOcupado(true);
    const r = await store.quitarDeLista({ listaId: x3.id, productoIds: elegidas.map((f) => f.productoId) });
    setOcupado(false);
    if (!r.ok) { toast(r.error || 'No se pudo sacar.', 'err'); return; }
    toast(`${num(r.quitados, 0)} producto(s) fuera de la ${r.lista}.`, 'ok');
    onListo();
  };
  return (
    <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
      ¿Sacar <strong>{num(elegidas.length, 0)} producto(s)</strong> de la {NOMBRE_X3}? Siguen a la venta con su precio de góndola y su Mayorista;
      solo dejan de tener el precio por cantidad. Se puede volver a agregar cuando quieras.
      <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
        <Btn small variant="btn-delete" disabled={ocupado} onClick={sacar}>{ocupado ? 'Sacando…' : 'Sí, sacarlos'}</Btn>
        <Btn small onClick={onCerrar}>Cancelar</Btn>
      </div>
    </div>
  );
}

/**
 * ETIQUETAS X3 EN A4 (18/12/2026): 12 por hoja, 2 columnas × 6, con el precio
 * de lista, el X3 c/u bien grande y el total de llevar el mínimo. La vista
 * previa es la primera hoja, con el mismo HTML que va a la impresora.
 */
function EtiquetasA4X3({ filas, deSeleccion, toast }) {
  const imprimibles = filas.filter((f) => f.x3 != null && !f.nuncaAplica && f.estado !== 'archivado');
  const datos = imprimibles.map((f) => datosEtiqueta(f, { nombre: textoCartelNombre(f), marca: textoCartelMarca(f) }));
  const nHojas = Math.ceil(datos.length / POR_HOJA);
  const previa = datos.length ? htmlHojasX3(datos.slice(0, POR_HOJA), { previa: 0.6 }) : '';
  const imprimir = () => {
    if (!datos.length) { toast('No hay etiquetas para imprimir con este filtro.', 'err'); return; }
    if (datos.length > MAX_ETIQUETAS) { toast(`Son ${datos.length} etiquetas y el tope es ${MAX_ETIQUETAS}: filtrá por marca.`, 'err'); return; }
    if (!imprimirHtml(htmlHojasX3(datos))) { toast('El navegador no dejó imprimir: permitile abrir ventanas emergentes.', 'err'); return; }
    toast(`${datos.length} etiqueta(s) en ${nHojas} hoja(s) A4 a la impresora.`, 'ok');
  };
  return (
    <div className={cx(s.card, s.cardPad)} style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 className={s['card-title']} style={{ margin: 0 }}>Etiquetas en hoja A4</h3>
        <span className={s.muted}>
          {num(datos.length, 0)} etiqueta(s) · {num(nHojas, 0)} hoja(s) de {POR_HOJA} · {deSeleccion ? 'de los elegidos' : 'de los que se ven en la tabla'}
        </span>
        <span style={{ flex: 1 }} />
        <Btn variant="btn-primary" small disabled={!datos.length} onClick={imprimir}>Imprimir {num(nHojas, 0)} hoja(s) A4</Btn>
      </div>
      <div className={s.hint} style={{ margin: 0 }}>
        2 columnas × 6 filas, 99 × 47,5 mm cada una, con la línea punteada para cortar. En la ventana de impresión elegí
        tamaño A4 y escala 100 % («Tamaño real»), sin «Ajustar a la página».
      </div>
      {previa && (
        <iframe
          title="Vista previa de la hoja de etiquetas X3" srcDoc={previa}
          style={{ width: 540, maxWidth: '100%', height: 740, border: '1px solid var(--crm-color-border)', borderRadius: 'var(--crm-radius-sm)', background: '#e8e8e8' }}
        />
      )}
    </div>
  );
}

/**
 * LOS CARTELES DE LA X3: el mismo cartel de góndola (tamaño y diseño de
 * Sistema › Impresión y de «Diseñar el cartel»), con el precio Minorista arriba
 * y el de la X3 abajo. El texto de la segunda línea se elige una vez y queda
 * en este navegador; «{n}» es el mínimo de cada producto.
 */
function CartelesX3({ filas, deSeleccion, toast }) {
  const [cfg, setCfg] = useState(null);
  const [texto, setTexto] = useState(leerTexto);
  useEffect(() => { configImpresion().then(setCfg).catch(() => { /* el shell avisa la falta de conexión */ }); }, []);
  const guardarTexto = (v) => { setTexto(v); try { localStorage.setItem(CLAVE_TEXTO, v); } catch { /* privado */ } };

  const formato = cfg?.impresion?.etiquetaGondola || formatoPorDefecto('etiquetaGondola');
  const plantilla = plantillaCartelGuardada(cfg?.impresion, formato);
  const imprimibles = filas.filter((f) => f.x3 != null && !f.nuncaAplica && f.estado !== 'archivado');
  const fuera = filas.length - imprimibles.length;
  const datos = (f) => ({
    marca: textoCartelMarca(f),
    nombre: textoCartelNombre(f),
    precio: f.gondola != null ? plata(f.gondola) : '',
    precioMayorista: plata(f.x3),
    etiquetaPrecio: 'Minorista',
    etiquetaPrecioMayorista: (texto.trim() || TEXTO_DEFECTO).replace('{n}', num(f.minimo, 0)),
    cantidad: 1,
    plantilla,
  });
  const previa = cfg && imprimibles.length
    ? htmlDocumento({ empresa: cfg.empresa, formato, titulo: 'Cartel', cuerpo: cuerpoCartelGondola(datos(imprimibles[0])) })
    : '';

  const imprimir = async () => {
    if (!imprimibles.length) { toast('No hay carteles para imprimir con este filtro.', 'err'); return; }
    if (imprimibles.length > MAX_ETIQUETAS) { toast(`Son ${imprimibles.length} carteles y el tope es ${MAX_ETIQUETAS}: filtrá por marca.`, 'err'); return; }
    const cuerpo = imprimibles.map((f) => cuerpoCartelGondola(datos(f))).join('');
    const ok = await imprimirDocumento('etiquetaGondola', { titulo: `Carteles ${NOMBRE_X3}`, cuerpo });
    if (!ok) { toast('El navegador bloqueó la ventana de impresión: permitile abrir ventanas emergentes.', 'err'); return; }
    toast(`${imprimibles.length} cartel(es) a la impresora.`, 'ok');
  };

  return (
    <div className={cx(s.card, s.cardPad)} style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 className={s['card-title']} style={{ margin: 0 }}>Carteles de góndola</h3>
        <span className={s.muted}>
          {num(imprimibles.length, 0)} cartel(es) · {deSeleccion ? 'de los elegidos' : 'de los que se ven en la tabla'}
          {fuera > 0 && ` · ${num(fuera, 0)} sin cartel (archivados, sin precio o sin ahorro)`}
        </span>
        <span style={{ flex: 1 }} />
        <Btn variant="btn-primary" small disabled={!imprimibles.length} onClick={imprimir}>Imprimir {num(imprimibles.length, 0)} cartel(es)</Btn>
      </div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div className={s.field} style={{ marginBottom: 0, minWidth: 220, flex: '1 1 220px', maxWidth: 360 }}>
          <label htmlFor="x3-texto">Texto del precio X3</label>
          <input id="x3-texto" value={texto} maxLength={30} onChange={(e) => guardarTexto(e.target.value)} />
          <div className={s.hint} style={{ margin: '4px 0 0' }}>
            «{'{n}'}» se cambia por el mínimo de cada producto. Arriba va el precio Minorista. El tamaño y el diseño son los de
            {' '}<strong>Ventas › Carteles de góndola</strong>.
          </div>
        </div>
        {previa && (
          <iframe
            title="Vista previa del cartel X3" srcDoc={previa}
            style={{ width: 320, maxWidth: '100%', height: 220, border: '1px solid var(--crm-color-border)', borderRadius: 'var(--crm-radius-sm)', background: '#fff' }}
          />
        )}
      </div>
    </div>
  );
}
