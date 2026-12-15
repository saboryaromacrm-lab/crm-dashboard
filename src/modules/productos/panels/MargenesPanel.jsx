/**
 * LISTAS DE PRECIOS (ex "Márgenes", renombrada el 29/9/2026) — todas las listas
 * con todos los markups del catálogo, de un pantallazo. Cada lista arranca plegada.
 * ============================================================================
 * Nació de un pedido del dueño (16/9/2026): *"para ver qué markup tiene cada
 * producto tengo que entrar producto por producto y no termino más, siendo que
 * muchos comparten el mismo"*.
 *
 * LA PANTALLA SON DOS MIRADAS DEL MISMO DATO, una arriba de la otra:
 *
 *   1. EL RESUMEN. No lista productos: lista los VALORES que se están usando,
 *      con cuántos artículos tiene cada uno — "en Minorista, 1.240 al 35%".
 *      Esa es la vista que hace corto el trabajo, porque aprovecha justamente
 *      que muchos comparten el número. Y de paso las excepciones saltan a la
 *      vista: los tres al 62% que nadie se acuerda por qué están ahí.
 *   2. LA GRILLA. Producto en la fila, lista en la columna, el markup en la
 *      celda. Es el "ver todos" literal, para comparar una lista contra otra.
 *
 * Y LAS DOS ESTÁN ENGANCHADAS: al hacer clic en un valor del resumen, la grilla
 * de abajo queda mostrando exactamente esos artículos. Ese es el movimiento que
 * reemplaza al "entrar producto por producto".
 *
 * NO PIDE NADA AL SERVIDOR. Todo sale del snapshot del inventario que el módulo
 * ya tiene en memoria (ver `domain/margenes.js`): abrir esta pantalla no cuesta
 * una consulta, y cambiar un filtro tampoco. Lo único que se cuida es no
 * dibujar miles de filas de una — para eso está el paginado de siempre.
 */
import { BuscadorOpcion } from '@shared/components/BuscadorOpcion.jsx';
import { deSaborYAroma } from '../domain/exclusivoCoffit.js';
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { buscarListaX3 } from '../domain/especialX3.js';
import { cx } from '@shared/utils/classNames.js';
import { descargarCsv, csvNum } from '@shared/utils/csv.js';
import { useProductos } from '../context/ProductosContext.jsx';
import { money, num } from '../domain/format.js';
import {
  filasDeMargenes, agruparMargenes, resumenPorLista, columnasDeMargenes, grillaDeMargenes,
} from '../domain/margenes.js';
import { Table, PanelHead, Btn, Stat, usePaginado, s } from '../components/ui.jsx';

/** Texto comparable: sin mayúsculas ni acentos. Igual que en Productos. */
const norm = (v) => (v || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

/**
 * Cuántos valores se muestran por lista antes de plegar el resto.
 *
 * El caso normal son unos pocos —es el sentido de esta pantalla—, pero un
 * catálogo donde cada producto tiene su propio markup generaría cientos de
 * renglones y el resumen dejaría de resumir. Se muestran los más usados, que es
 * la respuesta a "qué markups uso", y el resto queda a un clic.
 */
const TOPE_VALORES = 12;

/** Cómo se lee un grupo: "35%" o el cartel del precio puesto a mano. */
const etiquetaValor = (g) => (g.modoPrecio === 'precio' ? 'Precio definido' : `${num(g.markup, 1)}%`);

export function MargenesPanel() {
  const { store, isAdmin, openModal, toast } = useProductos();
  const [, setParams] = useSearchParams();
  /** A Ventas › ESPECIAL X3 (misma pantalla de Ventas, otra sección). */
  const irAX3 = () => { const n = new URLSearchParams(window.location.search); n.set('panel', 'especialX3'); setParams(n); };
  const [q, setQ] = useState('');
  const [marca, setMarca] = useState('');
  const [categoria, setCategoria] = useState('');
  const [proveedorId, setProveedorId] = useState('');
  const [estadoF, setEstadoF] = useState('vigentes');
  /** '' | 'granel' | 'entero' (3/11/2026, pedido del dueño). */
  const [tipo, setTipo] = useState('');
  /** El valor elegido en el resumen: filtra la grilla de abajo. */
  const [grupoSel, setGrupoSel] = useState(null);
  /** Listas cuyo resumen se desplegó entero (ver `TOPE_VALORES`). */
  const [desplegadas, setDesplegadas] = useState(() => new Set());
  /** Listas abiertas. Arrancan todas plegadas (pedido del dueño, 29/9/2026):
      son muchas y de entrada alcanza con verlas en fila. */
  const [abiertas, setAbiertas] = useState(() => new Set());

  /** Opciones de los filtros, derivadas del catálogo ya cargado (sin red). */
  const opciones = useMemo(() => {
    const marcas = new Set();
    const categorias = new Set();
    for (const p of store.state.productos) {
      if (!deSaborYAroma(p)) continue;
      if (p.marca) marcas.add(p.marca);
      if (p.categoria) categorias.add(p.categoria);
    }
    return { marcas: [...marcas].sort(), categorias: [...categorias].sort() };
  }, [store.state.productos]);

  // Mismo criterio de filtrado que el panel de Productos: si acá filtrara
  // distinto, el mismo filtro daría dos universos según la pantalla.
  const productos = useMemo(() => {
    const ql = norm(q);
    const provId = proveedorId ? Number(proveedorId) : null;
    return store.state.productos.filter((p) => {
      if (!deSaborYAroma(p)) return false;   // no se vende: no tiene lista que mirar
      const est = p.estado || 'activo';
      if (estadoF === 'vigentes' && est === 'archivado') return false;
      if (estadoF !== 'vigentes' && estadoF !== '' && est !== estadoF) return false;
      if (marca && p.marca !== marca) return false;
      if (categoria && p.categoria !== categoria) return false;
      if (tipo && (p.tipo === 'granel') !== (tipo === 'granel')) return false;
      if (provId && !(p.formatosCompra || []).some((e) => e.proveedorId === provId)) return false;
      if (!ql) return true;
      return norm(p.nombre).includes(ql) || norm(p.marca).includes(ql) || norm(p.categoria).includes(ql);
    });
  }, [store.state.productos, q, marca, categoria, proveedorId, estadoF, tipo]);

  const filas = useMemo(() => filasDeMargenes(productos), [productos]);
  const grupos = useMemo(() => agruparMargenes(filas), [filas]);
  const resumen = useMemo(() => resumenPorLista(grupos), [grupos]);
  const columnas = useMemo(() => columnasDeMargenes(filas), [filas]);

  /* Las tarjetas: las listas con artículos (el resumen) más las activas que
     todavía no tienen ninguno, para que la pantalla muestre TODAS las listas
     de precios y no solo las usadas. Van en el mismo orden de preferencia. */
  const listasCatalogo = store.state.listasCatalogo?.listas;
  const x3Id = buscarListaX3(listasCatalogo ?? [])?.id ?? null;
  const tarjetas = useMemo(() => {
    const usadas = new Set(resumen.map((l) => l.listaId));
    const vacias = (listasCatalogo ?? [])
      .filter((x) => x.activa && !usadas.has(x.id))
      .map((x) => ({
        listaId: x.id, lista: x.nombre || '', modalidad: x.modalidad || '',
        orden: Number(x.orden) || 0, total: 0, mayor: 0, grupos: [],
      }));
    return [...resumen, ...vacias].sort((a, b) => a.orden - b.orden || String(a.lista).localeCompare(String(b.lista)));
  }, [resumen, listasCatalogo]);
  const grillaTodas = useMemo(() => grillaDeMargenes(filas), [filas]);

  const seleccionado = useMemo(
    () => (grupoSel ? grupos.find((g) => g.clave === grupoSel) ?? null : null),
    [grupoSel, grupos],
  );
  /** Las filas del grupo elegido, para filtrar la grilla y para resaltar la celda. */
  const idsSel = useMemo(
    () => (seleccionado ? new Set(seleccionado.filaIds) : null),
    [seleccionado],
  );

  const grilla = useMemo(() => {
    if (!idsSel) return grillaTodas;
    return grillaTodas.filter((f) => [...f.celdas.values()].some((c) => idsSel.has(c.filaId)));
  }, [grillaTodas, idsSel]);

  const totales = useMemo(() => ({
    articulos: filas.length,
    valores: grupos.filter((g) => g.modoPrecio === 'markup').length,
    aMano: grupos.filter((g) => g.modoPrecio === 'precio').reduce((a, g) => a + g.cantidad, 0),
  }), [filas, grupos]);

  const hayFiltro = !!(q || marca || categoria || proveedorId || tipo || estadoF !== 'vigentes');
  const limpiar = () => {
    setQ(''); setMarca(''); setCategoria(''); setProveedorId(''); setTipo(''); setEstadoF('vigentes');
    setGrupoSel(null);
  };

  const pag = usePaginado(
    grilla,
    'margenes',
    `${q}|${marca}|${categoria}|${proveedorId}|${tipo}|${estadoF}|${grupoSel ?? ''}`,
  );

  /**
   * CAMBIAR TODO UN GRUPO DE UNA. El alcance viaja como los ids de las filas
   * exactas, no como "estos productos": un producto puede estar al 40% suelto
   * y al 55% en su paquete de 500 g, y mandar el producto movería las dos.
   */
  const cambiarGrupo = (g) => openModal('margenesMasivos', {
    productos,
    soloFilas: new Set(g.filaIds),
    listaInicial: g.lista,
    contexto: `${num(g.cantidad, 0)} artículo(s) al ${etiquetaValor(g)} en ${g.lista}`,
  });

  /* REDONDEAR (28/9/2026): sobre las filas FILTRADAS — lo que se ve es lo que
     se toca — o sobre una sola lista desde su tarjeta. */
  /* La base no se vacía (es la góndola): su tarjeta no ofrece mover. Misma
     regla que el servidor — sin lista base configurada, la de mejor orden. */
  const listaBaseId = Number(store.state.configVentas?.listaBaseId)
    || [...(store.state.listasCatalogo?.listas ?? [])].filter((x) => x.activa).sort((a, b) => a.orden - b.orden)[0]?.id;

  /*
   * ELIMINAR LISTAS VACÍAS (30/9/2026, pedido del dueño). Solo sin filtros
   * puestos (con filtros, «sin artículos» puede ser solo lo filtrado), nunca
   * la base, y con confirmación. El servidor vuelve a verificar que esté vacía
   * de verdad (también de artículos archivados) y que no la usen clientes,
   * descuentos ni ofertas; si alguna tiene ventas viejas, se da de baja en vez
   * de borrarse (los tickets viejos la siguen nombrando).
   */
  const vaciasBorrables = hayFiltro ? [] : tarjetas.filter((l) => !l.total && l.listaId !== listaBaseId);
  const [confirmarBorrado, setConfirmarBorrado] = useState(null); // null | { ids, texto }
  const [borrando, setBorrando] = useState(false);
  const borrandoRef = useRef(false);
  const borrarListas = async () => {
    if (borrandoRef.current || !confirmarBorrado) return;
    borrandoRef.current = true; setBorrando(true);
    try {
      const { hechas, fallidas } = await store.borrarListasVacias(confirmarBorrado.ids);
      const nombre = (id) => tarjetas.find((l) => l.listaId === id)?.lista ?? `#${id}`;
      if (hechas.length) {
        const bajas = hechas.filter((h) => h.desactivada).length;
        toast(`${hechas.length === 1 ? `«${nombre(hechas[0].id)}» eliminada` : `${hechas.length} listas eliminadas`}${bajas ? ` (${bajas} dada(s) de baja: tienen ventas viejas)` : ''}.`, 'ok');
      }
      if (fallidas.length) toast(fallidas.map((f) => f.error).join(' · '), 'err');
    } finally {
      borrandoRef.current = false; setBorrando(false); setConfirmarBorrado(null);
    }
  };

  const redondear = (listaId = null, lista = '') => openModal('redondearMarkups', {
    filas,
    listaId,
    contexto: `${lista || 'Todas las listas'}${hayFiltro ? ' · con los filtros puestos' : ''}`,
  });

  const exportar = () => descargarCsv(
    'margenes.csv',
    ['Producto', 'Forma', 'Marca', 'Categoría', 'Costo', ...columnas.map((c) => c.lista)],
    grilla.map((f) => [
      f.producto, f.forma, f.marca, f.categoria, csvNum(f.costo),
      ...columnas.map((c) => {
        const celda = f.celdas.get(c.listaId);
        if (!celda) return '';
        return celda.modoPrecio === 'precio' ? 'precio definido' : csvNum(celda.markup, 1);
      }),
    ]),
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      <PanelHead
        title="Listas de precios"
        desc="Todas las listas con sus markups. Tocá una lista para desplegarla y un valor para ver qué artículos lo tienen."
        actions={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {isAdmin && (
              <>
                <Btn variant="btn-primary" small onClick={() => openModal('ajustarMarkups')}>Ajustar markups</Btn>
                {/* La «venta de a 3» tiene su sección (15/12/2026, Lucas): Ventas › ESPECIAL X3. */}
                <Btn small onClick={irAX3}>ESPECIAL X3 →</Btn>
                <Btn small onClick={() => openModal('ajustesMarkup')}>Ajustes hechos</Btn>
                <Btn small onClick={() => redondear()} disabled={!totales.valores}>Redondear markups</Btn>
              </>
            )}
            <Btn small onClick={exportar} disabled={!grilla.length}>Exportar CSV</Btn>
          </div>
        )}
      />

      <div className={s.stats}>
        <Stat label="Artículos con precio" value={num(totales.articulos, 0)} />
        <Stat label="Listas" value={num(tarjetas.length, 0)} />
        <Stat label="Markups distintos" value={num(totales.valores, 0)} />
        {/* El precio puesto a mano no sigue ningún markup: si son muchos, el
            mapa de márgenes explica menos de lo que parece. Por eso se cuenta. */}
        <Stat label="Con precio a mano" value={num(totales.aMano, 0)} accent={totales.aMano ? 'accent-amber' : undefined} />
      </div>

      <div className={s.toolbar}>
        <input type="search" placeholder="Buscar por nombre, marca o categoría..." value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={s['select-inline']} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          <option value="">Todas las categorías</option>
          {opciones.categorias.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className={s['select-inline']} value={marca} onChange={(e) => setMarca(e.target.value)}>
          <option value="">Todas las marcas</option>
          {opciones.marcas.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <BuscadorOpcion
          ariaLabel="Proveedor" className={s['select-inline']}
          opciones={store.state.proveedores.filter((p) => p.proveeMercaderia !== false)}
          value={proveedorId} onChange={setProveedorId}
          todos="Todos los proveedores" placeholder="Escribí el proveedor…"
        />
        <select className={s['select-inline']} value={estadoF} onChange={(e) => setEstadoF(e.target.value)}>
          <option value="vigentes">En juego (activos + discontinuados)</option>
          <option value="activo">Solo activos</option>
          <option value="discontinuado">Solo discontinuados</option>
          <option value="archivado">Solo archivados</option>
          <option value="">Todos, incluso archivados</option>
        </select>
        <select className={s['select-inline']} value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Entero o a granel">
          <option value="">Enteros y a granel</option>
          <option value="entero">Solo enteros</option>
          <option value="granel">Solo a granel</option>
        </select>
        {hayFiltro && <Btn small onClick={limpiar}>Limpiar</Btn>}
      </div>

      {/* ------------------------- 1. LAS LISTAS -------------------------- */}
      {tarjetas.length === 0 ? (
        <div className={cx(s.callout, s.info)}>
          No hay ninguna lista de precios activa. Las listas se crean en
          <strong> Ventas › Configuración</strong>.
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={s.muted} style={{ flex: 1 }}>
            {num(tarjetas.length, 0)} lista(s). Tocá una para ver sus markups.
          </span>
          <Btn small onClick={() => setAbiertas(new Set(tarjetas.filter((l) => l.total).map((l) => l.listaId)))}>
            Desplegar todas
          </Btn>
          <Btn small onClick={() => setAbiertas(new Set())} disabled={!abiertas.size}>Plegar todas</Btn>
          {isAdmin && vaciasBorrables.length > 1 && (
            <Btn
              small variant="btn-delete" disabled={borrando}
              onClick={() => setConfirmarBorrado({
                ids: vaciasBorrables.map((l) => l.listaId),
                texto: `¿Eliminar las ${vaciasBorrables.length} listas vacías? ${vaciasBorrables.map((l) => l.lista).join(', ')}.`,
              })}
            >
              Eliminar las {vaciasBorrables.length} vacías
            </Btn>
          )}
        </div>
      )}
      {/* La confirmación (segunda pregunta) de eliminar listas, a la vista y con candado. */}
      {confirmarBorrado && (
        <div className={cx(s.callout, s.warn)} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: 0 }}>
          <span style={{ flex: '1 1 280px' }}>
            {confirmarBorrado.texto} Una lista con ventas viejas se da de baja en vez de borrarse; una que usen clientes, descuentos u ofertas no se toca.
          </span>
          <Btn variant="btn-delete" small disabled={borrando} onClick={borrarListas}>{borrando ? 'Eliminando…' : 'Sí, eliminar'}</Btn>
          <Btn small disabled={borrando} onClick={() => setConfirmarBorrado(null)}>No</Btn>
        </div>
      )}
      {tarjetas.map((l) => {
        const abierta = abiertas.has(l.listaId);
        const completa = desplegadas.has(l.listaId);
        const visibles = completa ? l.grupos : l.grupos.slice(0, TOPE_VALORES);
        const ocultos = l.grupos.length - visibles.length;
        const markups = l.grupos.filter((g) => g.modoPrecio === 'markup');
        /* El más usado, que es lo primero que uno quiere saber de una lista
           sin abrirla (los grupos vienen ordenados por markup, no por cantidad). */
        const principal = markups.reduce((a, g) => (!a || g.cantidad > a.cantidad ? g : a), null);
        const alternar = () => {
          if (!l.total) return;
          setAbiertas((prev) => {
            const next = new Set(prev);
            if (next.has(l.listaId)) next.delete(l.listaId); else next.add(l.listaId);
            return next;
          });
        };
        return (
          <div key={l.listaId} className={cx(s.card, s.cardPad)}>
            <div
              className={s['card-title']}
              style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: 0, cursor: l.total ? 'pointer' : 'default' }}
              onClick={alternar}
              role={l.total ? 'button' : undefined}
              tabIndex={l.total ? 0 : undefined}
              aria-expanded={l.total ? abierta : undefined}
              onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); alternar(); } }}
              title={l.total ? (abierta ? 'Plegar' : 'Ver los markups de esta lista') : undefined}
            >
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-block', width: 14, transition: 'transform .15s',
                  transform: abierta ? 'rotate(90deg)' : 'none', opacity: l.total ? 1 : 0.3,
                }}
              >
                ▸
              </span>
              <span style={{ flex: 1, minWidth: 200 }}>
                {l.lista}
                <span className={s.muted} style={{ fontWeight: 400 }}>
                  {' · '}
                  {l.total
                    ? `${num(l.total, 0)} artículo(s)`
                    : (hayFiltro ? 'sin artículos con los filtros puestos' : 'sin artículos')}
                  {l.modalidad && !String(l.lista).includes(l.modalidad) ? ` · ${l.modalidad}` : ''}
                  {l.listaId === listaBaseId ? ' · lista base' : ''}
                </span>
                {!abierta && l.total > 0 && (
                  <span className={s.hint} style={{ display: 'block', margin: '2px 0 0', fontWeight: 400 }}>
                    {markups.length
                      ? `${num(markups.length, 0)} markup(s) distinto(s) · el más usado: ${etiquetaValor(principal)} (${num(principal.cantidad, 0)})`
                      : 'Todos con precio definido a mano'}
                    {markups.length > 0 && l.grupos.length !== markups.length ? ' · algunos con precio a mano' : ''}
                  </span>
                )}
              </span>
              {isAdmin && markups.length > 0 && (
                <Btn small onClick={(e) => { e.stopPropagation(); redondear(l.listaId, l.lista); }}>Redondear esta lista</Btn>
              )}
              {isAdmin && l.listaId !== listaBaseId && (l.listaId === x3Id
                ? <Btn small onClick={(e) => { e.stopPropagation(); irAX3(); }}>Abrir ESPECIAL X3</Btn>
                : (
                  <Btn small onClick={(e) => { e.stopPropagation(); openModal('agregarPorMarca', { listaId: l.listaId }); }}>
                    Agregar por marcas
                  </Btn>
                ))}
              {isAdmin && l.total > 0 && l.listaId !== listaBaseId && (
                <Btn small onClick={(e) => { e.stopPropagation(); openModal('moverLista', { origenId: l.listaId, origen: l.lista, filas }); }}>
                  Mover a otra lista
                </Btn>
              )}
              {isAdmin && vaciasBorrables.some((v) => v.listaId === l.listaId) && (
                <Btn
                  small variant="btn-delete" disabled={borrando}
                  onClick={(e) => { e.stopPropagation(); setConfirmarBorrado({ ids: [l.listaId], texto: `¿Eliminar la lista «${l.lista}»? No tiene artículos.` }); }}
                >
                  Eliminar
                </Btn>
              )}
            </div>
            {abierta && <div style={{ marginTop: 10 }} />}
            {abierta && visibles.map((g) => {
              const activo = g.clave === grupoSel;
              const ancho = l.mayor > 0 ? Math.max(2, Math.round((g.cantidad / l.mayor) * 100)) : 0;
              return (
                <div
                  key={g.clave}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '5px 6px',
                    borderRadius: 6, cursor: 'pointer',
                    background: activo ? 'var(--crm-color-surface-2, rgba(0,0,0,.05))' : undefined,
                  }}
                  onClick={() => setGrupoSel(activo ? null : g.clave)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setGrupoSel(activo ? null : g.clave); } }}
                  title={`Ver los ${g.cantidad} artículos`}
                >
                  <strong style={{ minWidth: 104, fontVariantNumeric: 'tabular-nums' }}>
                    {etiquetaValor(g)}
                  </strong>
                  {/* La barra es comparativa DENTRO de su lista: lo que se lee
                      de un vistazo es cuál es el markup dominante. */}
                  <span style={{ flex: '0 0 42%', height: 10, borderRadius: 5, background: 'var(--crm-color-border, rgba(0,0,0,.08))', overflow: 'hidden' }}>
                    <span style={{
                      display: 'block', width: `${ancho}%`, height: '100%', borderRadius: 5,
                      background: g.modoPrecio === 'precio' ? 'var(--crm-color-accent-2)' : 'var(--crm-color-primary, #2e7d32)',
                    }}
                    />
                  </span>
                  <span style={{ minWidth: 150, fontVariantNumeric: 'tabular-nums' }}>
                    {num(g.cantidad, 0)} artículo(s)
                    {g.productos.size !== g.cantidad && (
                      <span className={s.muted}>{` · ${num(g.productos.size, 0)} producto(s)`}</span>
                    )}
                  </span>
                  {isAdmin && g.modoPrecio === 'markup' && (
                    <Btn small onClick={(e) => { e.stopPropagation(); cambiarGrupo(g); }}>
                      Cambiar estos {num(g.cantidad, 0)}
                    </Btn>
                  )}
                </div>
              );
            })}
            {abierta && ocultos > 0 && (
              <Btn
                small
                onClick={() => setDesplegadas((prev) => {
                  const next = new Set(prev);
                  next.add(l.listaId);
                  return next;
                })}
              >
                Ver los otros {num(ocultos, 0)} valores
              </Btn>
            )}
          </div>
        );
      })}

      {/* ------------------------- 2. LA GRILLA -------------------------- */}
      {seleccionado && (
        <div className={s.chipRow}>
          <span className={s.chip}>
            {seleccionado.lista} · {etiquetaValor(seleccionado)}
            <button type="button" className={s.chipX} onClick={() => setGrupoSel(null)} aria-label="Quitar el filtro del valor">×</button>
          </span>
          <span className={s.hint} style={{ margin: 0 }}>
            Mostrando solo los artículos con ese markup. El resto de la tabla vuelve al quitarlo.
          </span>
        </div>
      )}

      <Table
        cols={[
          { h: 'Producto' }, { h: 'Marca' }, { h: 'Costo', num: true },
          ...columnas.map((c) => ({ h: c.lista, num: true })),
        ]}
        empty="Sin artículos con precio cargado."
        pag={pag}
      >
        {pag.visibles.map((f) => (
          <tr key={f.clave}>
            <td>
              {f.presentacionId ? <span className={s.muted}>↳ </span> : null}
              {f.producto}
              <div className={s.hint} style={{ margin: 0 }}>{f.forma}</div>
            </td>
            <td className={s.muted}>{f.marca}</td>
            <td className={s.num}>{money(f.costo)}</td>
            {columnas.map((c) => {
              const celda = f.celdas.get(c.listaId);
              if (!celda) return <td key={c.listaId} className={cx(s.num, s.muted)}>—</td>;
              const resaltada = idsSel?.has(celda.filaId);
              return (
                <td key={c.listaId} className={s.num}>
                  {celda.modoPrecio === 'precio' ? (
                    <span className={s.badge} title={`Precio puesto a mano: ${money(celda.precioFijo)}`}>a mano</span>
                  ) : (
                    <strong style={resaltada ? { color: 'var(--crm-color-primary, #2e7d32)' } : undefined}>
                      {num(celda.markup, 1)}%
                    </strong>
                  )}
                  {/* El precio final es el control de realidad del markup: un
                      porcentaje suelto no dice si el número de la góndola cierra. */}
                  <div className={s.hint} style={{ margin: 0 }}>{money(celda.precioFinal)}</div>
                </td>
              );
            })}
          </tr>
        ))}
      </Table>
    </div>
  );
}
