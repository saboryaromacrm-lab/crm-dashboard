/**
 * AGREGAR PRODUCTOS A UNA LISTA POR MARCA (15/12/2026, pedido de Lucas)
 * ============================================================================
 * «Con la venta de a 3 no quiero una promoción nueva, sino un formato de venta
 * con cantidad mínima 3 […] seleccionar marcas y que automáticamente me cree la
 * lista para no estar poniendo una a una, con un markup que yo ponga».
 *
 * Se elige (o se crea) la lista, las marcas, el markup y desde cuántas
 * unidades. La vista previa la arma el SERVIDOR con la misma cuenta que va a
 * grabar (costo × markup, IVA y redondeo de góndola), así que lo que se ve es lo
 * que queda. Se destilda lo que no va, y recién ahí se graba, con una segunda
 * confirmación.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useProductos } from '../../context/ProductosContext.jsx';
import { deSaborYAroma } from '../../domain/exclusivoCoffit.js';
import { money, num } from '../../domain/format.js';
import { ModalShell } from '../Modal.jsx';
import { Btn, Table, usePaginado, s } from '../ui.jsx';
/* El nombre que propone para la lista nueva (15/12/2026, Lucas: «que se llame ESPECIAL X3, así diferenciamos bien»). */
import { MINIMO_X3, NOMBRE_X3, buscarListaX3 } from '../../domain/especialX3.js';
const norm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

const ESTADO = {
  nuevo: 'Se agrega',
  actualiza: 'Se actualiza',
  'ya-esta': 'Ya está (queda igual)',
  granel: 'Granel: no entra',
  'sin-costo': 'Sin costo: no entra',
  'sin-base': 'Sin precio de góndola: no entra (cargale primero el Minorista)',
};

/**
 * `modoX3` (15/12/2026, desde Ventas › ESPECIAL X3): la lista queda fija en la
 * ESPECIAL X3 (o se crea al grabar) y no se ofrece pisar lo que ya está: eso se
 * cambia desde la pantalla de la X3.
 */
export function AgregarPorMarcaModal({ listaId: listaInicial = null, modoX3 = false, marcasIniciales = [], marcaProductos = '' }) {
  const { store, closeModal, toast } = useProductos();
  const catalogo = store.state.listasCatalogo ?? { listas: [], modalidades: [] };
  const baseId = Number(store.state.configVentas?.listaBaseId) || null;
  const activas = (catalogo.listas ?? []).filter((l) => l.activa && l.id !== baseId).sort((a, b) => a.orden - b.orden);
  const modalidades = catalogo.modalidades ?? [];
  const minorista = modalidades.find((m) => norm(m.nombre).includes('minorista')) ?? modalidades[0];

  /* Si ya existe la ESPECIAL X3, viene elegida; si no, se propone crearla. */
  const x3 = buscarListaX3(activas);
  const [listaId, setListaId] = useState(listaInicial ? String(listaInicial) : x3 ? String(x3.id) : 'nueva');
  const [nueva, setNueva] = useState({ nombre: NOMBRE_X3, modalidadId: minorista ? String(minorista.id) : '' });
  /* Desde «Marcas y la X3» del panel llega la marca ya elegida. */
  const [marcasSel, setMarcasSel] = useState(() => [...new Set(marcasIniciales)]);
  const [qMarca, setQMarca] = useState('');
  const [markup, setMarkup] = useState('');
  const [minimo, setMinimo] = useState('3');
  const [pisarElegido, setPisar] = useState(false);
  const pisar = modoX3 ? false : pisarElegido;
  const [plan, setPlan] = useState(null);
  const [tildados, setTildados] = useState(() => new Set());
  const [cargando, setCargando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const enVuelo = useRef(false);
  /* Los que más van a la X3 son los que ya tienen precio Mayorista: por defecto solo esos (se puede sacar). */
  const [soloMayorista, setSoloMayorista] = useState(true);
  const [verAyuda, setVerAyuda] = useState(true);
  /*
   * ELEGIR POR PRODUCTO (19/12/2026, Lucas: «quiero la opción de filtrar por productos
   * que tienen lista mayorista, porque generalmente la X3 va a ser para los mismos
   * productos que tienen mayorista»): en vez de marcas enteras, la lista de los
   * productos con precio Mayorista que todavía no están, para tildar de a uno o todos.
   */
  /* Desde «+ Agregar» de «Marcas y la X3» (21/12/2026, Lucas: «que al apretar agregar
     ya me lleve a esa parte»): entra por producto, filtrado por esa marca y con sus
     productos tildados, para ver el markup sugerido de una. */
  /* Una marca o varias (21/12/2026: desde las tildadas de «Marcas y la X3»). */
  const marcasEntrada = useMemo(
    () => [...new Set((Array.isArray(marcaProductos) ? marcaProductos : [marcaProductos]).filter(Boolean))],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [modo, setModo] = useState(marcasEntrada.length ? 'productos' : 'marcas');
  const [marcasProd, setMarcasProd] = useState(marcasEntrada);
  /* VER POR MARCA (21/12/2026, Lucas: «que acá me muestre por marcas, y pueda marcar
     varias marcas a la vez»): la misma selección de productos, agrupada por marca. */
  const [vistaProd, setVistaProd] = useState(marcasEntrada.length ? 'productos' : 'marcas');
  const porProducto = modo === 'productos';
  const [qProd, setQProd] = useState('');
  const [prodSel, setProdSel] = useState(() => new Set());

  /* Las listas de la modalidad Mayorista y la fila Mayorista de cada producto (la de mejor orden). */
  const listasMayorista = useMemo(() => new Map(
    (catalogo.listas ?? []).filter((l) => l.activa && norm(l.modalidad).includes('mayorista')).map((l) => [l.id, l]),
  ), [catalogo.listas]);
  const filaMayorista = (p) => (p.listas ?? [])
    .filter((l) => listasMayorista.has(l.listaId))
    .sort((a, b) => (Number(listasMayorista.get(a.listaId)?.orden) || 0) - (Number(listasMayorista.get(b.listaId)?.orden) || 0))[0] ?? null;
  /* La Mayorista sin mínimo por producto se habilita por la regla de la marca, el bulto o el monto del ticket. */
  const reglaMarca = useMemo(() => new Map((catalogo.reglasMarca ?? []).filter((r) => r.activa !== false).map((r) => [norm(r.marca), Number(r.unidadesMinimas) || 0])), [catalogo.reglasMarca]);
  const productosPorId = useMemo(() => new Map(store.state.productos.map((p) => [p.id, p])), [store.state.productos]);

  /* Las marcas con productos vendibles (no archivados, no exclusivos de Coffit), con cuántos tiene cada una. */
  const productosPorMarca = useMemo(() => {
    const m = new Map();
    for (const p of store.state.productos) {
      if (!deSaborYAroma(p) || (p.estado || 'activo') === 'archivado' || !p.marca) continue;
      if (!m.has(p.marca)) m.set(p.marca, []);
      m.get(p.marca).push(p.id);
    }
    return m;
  }, [store.state.productos]);
  /*
   * LA AYUDA (15/12/2026, Lucas: «los productos que van a tener la X3 son los
   * que tienen lista mayorista; quiero ver cuáles son esas marcas y poder
   * asignarles la X3»): por marca, cuántos productos tienen Mayorista, con qué
   * markup y desde cuántas unidades, y cuántos ya están en la lista elegida.
   */
  const listaDestinoId = listaId && listaId !== 'nueva' ? Number(listaId) : null;
  /* Lo que YA está en la lista elegida no se vuelve a ofrecer (15/12/2026, Lucas:
     «ahí ya no me tienen que salir los productos o marcas que ya tienen la lista»),
     salvo que se pida pisarlo. */
  const excluirYa = !!listaDestinoId && !pisar;
  const yaEnDestino = (p) => !!listaDestinoId && (p?.listas ?? []).some((l) => l.listaId === listaDestinoId);
  /** Los productos de una marca que entrarían con la configuración de ahora. */
  const candidatosDe = (marca) => (productosPorMarca.get(marca) ?? []).filter((id) => {
    const p = productosPorId.get(id);
    if (!p) return false;
    if (soloMayorista && !filaMayorista(p)) return false;
    return !(excluirYa && yaEnDestino(p));
  });
  const marcasMayorista = useMemo(() => {
    const out = [];
    for (const [marca, ids] of productosPorMarca) {
      let con = 0; let yaEsta = 0; const mks = []; const mins = new Map();
      const conIds = [];
      for (const id of ids) {
        const p = productosPorId.get(id);
        const f = p && filaMayorista(p);
        if (!f) continue;
        con += 1; conIds.push(id);
        if (f.modoPrecio !== 'precio' && Number.isFinite(Number(f.markup))) mks.push(Number(f.markup));
        const u = Number(f.unidadesMinimas) || 0;
        mins.set(u, (mins.get(u) ?? 0) + 1);
        if (yaEnDestino(p)) yaEsta += 1;
      }
      if (!con) continue;
      /* Marca completa en la lista: ya no es ayuda, es ruido. */
      if (excluirYa && yaEsta >= con) continue;
      const minTipico = [...mins].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
      out.push({
        marca, total: ids.length, con, conIds, yaEsta, faltan: con - yaEsta,
        markupProm: mks.length ? mks.reduce((a, b) => a + b, 0) / mks.length : null,
        markupMin: mks.length ? Math.min(...mks) : null, markupMax: mks.length ? Math.max(...mks) : null,
        minTipico,
      });
    }
    return out.sort((a, b) => b.con - a.con || a.marca.localeCompare(b.marca));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productosPorMarca, productosPorId, listasMayorista, listaDestinoId, excluirYa]);
  const marcasOpciones = useMemo(() => {
    const ql = norm(qMarca.trim());
    return [...productosPorMarca.keys()].sort()
      .filter((m) => !marcasSel.includes(m) && (!ql || norm(m).includes(ql)))
      .filter((m) => candidatosDe(m).length > 0)
      .slice(0, 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productosPorMarca, qMarca, marcasSel, soloMayorista, excluirYa, listaDestinoId]);

  const invalidar = () => { setPlan(null); setConfirmando(false); };
  const esNueva = listaId === 'nueva';
  const mk = Number(String(markup).replace(',', '.'));
  const min = Number(String(minimo).replace(',', '.'));
  /* Los productos con precio Mayorista que se pueden agregar (los granel nunca entran). */
  const conMayorista = useMemo(() => store.state.productos
    .filter((p) => deSaborYAroma(p) && (p.estado || 'activo') !== 'archivado' && p.tipo !== 'granel')
    .map((p) => ({ p, f: filaMayorista(p) }))
    .filter(({ p, f }) => f && !(excluirYa && yaEnDestino(p)))
    .sort((a, b) => String(a.p.marca ?? '').localeCompare(String(b.p.marca ?? '')) || a.p.nombre.localeCompare(b.p.nombre)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [store.state.productos, listasMayorista, listaDestinoId, excluirYa]);
  const conMayoristaVisibles = useMemo(() => {
    const ql = norm(qProd.trim());
    const deMarca = marcasProd.length ? conMayorista.filter(({ p }) => marcasProd.includes(p.marca)) : conMayorista;
    if (!ql) return deMarca;
    const palabras = ql.split(/\s+/);
    return deMarca.filter(({ p }) => {
      const texto = norm(`${p.nombre} ${p.marca ?? ''} ${p.codigo ?? ''} ${p.codigoPropio ?? ''} ${p.codigoBarras ?? ''}`);
      return palabras.every((w) => texto.includes(w));
    });
  }, [conMayorista, qProd, marcasProd]);
  const pagProd = usePaginado(conMayoristaVisibles, 'x3-por-producto', `${qProd}|${marcasProd.join('|')}|${listaDestinoId}`);
  const filtrandoProd = !!(qProd.trim() || marcasProd.length);
  /* Al entrar con una marca, sus productos quedan tildados (una sola vez). */
  const tildoMarca = useRef(false);
  useEffect(() => {
    if (!marcasEntrada.length || tildoMarca.current || !conMayorista.length) return;
    tildoMarca.current = true;
    setProdSel(new Set(conMayorista.filter(({ p }) => marcasEntrada.includes(p.marca)).map(({ p }) => p.id)));
  }, [marcasEntrada, conMayorista]);
  /*
   * EL MARKUP MINORISTA Y EL SUGERIDO (19/12/2026, Lucas: «poneme columna de markup
   * minorista también y que me aconseje cuál sería el markup promedio entre el
   * mayorista y minorista»). La Minorista es la fila de la lista base (la góndola).
   * Como los tres precios salen del mismo costo, el markup del medio da el precio
   * del medio: la X3 queda a mitad de camino entre la góndola y la Mayorista.
   */
  const markupDe = (f) => (f && f.modoPrecio !== 'precio' && Number.isFinite(Number(f.markup)) ? Number(f.markup) : null);
  const filaBase = (p) => (baseId ? (p.listas ?? []).find((l) => l.listaId === baseId) ?? null : null);
  const medioDe = ({ p, f }) => {
    const mn = markupDe(filaBase(p));
    const my = markupDe(f);
    return mn != null && my != null ? (mn + my) / 2 : null;
  };
  /* El consejo: sobre los tildados; si no hay, sobre los que se ven. */
  const sugerido = useMemo(() => {
    const elegidosProd = conMayorista.filter(({ p }) => prodSel.has(p.id));
    const base = elegidosProd.length ? elegidosProd : conMayoristaVisibles;
    const medios = base.map(medioDe).filter((v) => v != null);
    if (!medios.length) return null;
    const prom = medios.reduce((a, b) => a + b, 0) / medios.length;
    return {
      prom, min: Math.min(...medios), max: Math.max(...medios),
      n: medios.length, sinDatos: base.length - medios.length, sobre: elegidosProd.length ? 'tildados' : 'que se ven',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conMayorista, conMayoristaVisibles, prodSel, baseId]);
  /* Las marcas de lo que se ve, con cuántos tildados y sus markups. */
  const marcasVisibles = useMemo(() => {
    const m = new Map();
    for (const x of conMayoristaVisibles) {
      const k = x.p.marca || '(sin marca)';
      if (!m.has(k)) m.set(k, { marca: k, ids: [], tildados: 0, mins: [], mays: [], medios: [] });
      const r = m.get(k);
      r.ids.push(x.p.id);
      if (prodSel.has(x.p.id)) r.tildados += 1;
      const mn = markupDe(filaBase(x.p)); const my = markupDe(x.f); const md = medioDe(x);
      if (mn != null) r.mins.push(mn);
      if (my != null) r.mays.push(my);
      if (md != null) r.medios.push(md);
    }
    return [...m.values()].sort((a, b) => b.ids.length - a.ids.length || a.marca.localeCompare(b.marca, 'es'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conMayoristaVisibles, prodSel, baseId]);
  const pagMarcasProd = usePaginado(marcasVisibles, 'x3-por-producto-marcas', `${qProd}|${marcasProd.join('|')}|${listaDestinoId}`);
  const todasMarcasTildadas = marcasVisibles.length > 0 && marcasVisibles.every((r) => r.tildados === r.ids.length);
  const marcasConTildados = marcasVisibles.filter((r) => r.tildados > 0).length;
  const productoIds = porProducto
    ? conMayorista.filter(({ p }) => prodSel.has(p.id)).map(({ p }) => p.id)
    : marcasSel.flatMap((m) => candidatosDe(m));
  const elegirProductos = (ids, on) => {
    invalidar();
    setProdSel((prev) => { const n = new Set(prev); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  };
  const datosOk = (esNueva ? nueva.nombre.trim() && nueva.modalidadId : listaId)
    && productoIds.length > 0 && markup !== '' && Number.isFinite(mk) && mk >= 0 && Number.isFinite(min) && min >= (modoX3 ? MINIMO_X3 : 0);
  const ayudaFiltrada = marcasMayorista.filter((x) => !qMarca.trim() || norm(x.marca).includes(norm(qMarca.trim())));
  const faltanEnSel = ayudaFiltrada.filter((x) => !marcasSel.includes(x.marca) && x.yaEsta < x.con);
  const pagAyuda = usePaginado(ayudaFiltrada, 'ayuda-x3', `${qMarca}|${listaDestinoId}`);

  /* Para la vista previa de una lista que todavía no existe se cotiza contra
     cualquier otra no base: solo importa el costo, y nada está cargado ahí con
     su id. El estado «ya está» no aplica a una lista nueva. */
  const listaParaSimular = esNueva ? (activas[0]?.id ?? null) : Number(listaId);

  const verPlan = async () => {
    if (!datosOk || !listaParaSimular) return;
    setCargando(true);
    /* Con una lista nueva se cotiza «pisando»: si no, lo que ya está en la lista
     prestada (la Mayorista) volvía con SU precio y no con el del markup nuevo. */
    const r = await store.simularAgregarALista({ listaId: listaParaSimular, productoIds, markup: mk, unidadesMinimas: min, pisar: esNueva ? true : pisar });
    setCargando(false);
    if (!r.ok) { toast(r.error || 'No se pudo armar la vista previa.', 'err'); return; }
    const filas = (esNueva
      ? r.plan.map((f) => (f.estado === 'ya-esta' || f.estado === 'actualiza' ? { ...f, estado: 'nuevo', actual: null } : f))
      : r.plan
    ).map((f) => {
      /* Al lado, el precio Mayorista: la X3 tiene que quedar ENTRE la góndola y la Mayorista. */
      const fm = productosPorId.get(f.productoId) && filaMayorista(productosPorId.get(f.productoId));
      const mayorista = fm?.precioFinalUnitario != null ? Number(fm.precioFinalUnitario) : null;
      return { ...f, mayorista, mayoristaDesde: fm ? Number(fm.unidadesMinimas) || 0 : null, bajoMayorista: mayorista != null && f.precio != null && f.precio < mayorista - 0.005 };
    });
    setPlan(filas);
    // Por defecto: lo que entra, le conviene al cliente (más barato que góndola) y no queda por debajo de la Mayorista.
    setTildados(new Set(filas.filter((f) => (f.estado === 'nuevo' || f.estado === 'actualiza') && !f.noConviene && !f.bajoMayorista).map((f) => f.productoId)));
    setConfirmando(false);
  };

  const entran = (plan ?? []).filter((f) => f.estado === 'nuevo' || f.estado === 'actualiza');
  const elegidos = entran.filter((f) => tildados.has(f.productoId));
  const caros = entran.filter((f) => f.noConviene);
  const bajoMay = entran.filter((f) => f.bajoMayorista);
  const pag = usePaginado(plan ?? [], 'agregar-por-marca', `${modo}|${marcasSel.join('|')}|${prodSel.size}|${markup}|${pisar}`);
  const tildar = (ids, on) => {
    setConfirmando(false);
    setTildados((prev) => { const n = new Set(prev); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  };

  const grabar = async () => {
    if (!confirmando) { setConfirmando(true); return; }
    if (enVuelo.current || !elegidos.length) return;
    enVuelo.current = true;
    setGuardando(true);
    let destino = Number(listaId);
    if (esNueva) {
      const orden = Math.max(0, ...(catalogo.listas ?? []).map((l) => Number(l.orden) || 0)) + 10;
      /* La ESPECIAL X3 nace combinando sabores (0260): misma marca y mismo precio suman. */
      const esX3 = modoX3 || norm(nueva.nombre) === norm(NOMBRE_X3);
      const c = await store.crearListaVenta({ modalidadId: Number(nueva.modalidadId), nombre: nueva.nombre.trim(), orden, activa: true, combinaMarca: esX3 });
      if (!c.ok) { enVuelo.current = false; setGuardando(false); setConfirmando(false); toast(c.error || 'No se pudo crear la lista.', 'err'); return; }
      destino = c.id;
      setListaId(String(c.id));
    }
    const r = await store.agregarALista({
      listaId: destino, productoIds: elegidos.map((f) => f.productoId), markup: mk, unidadesMinimas: min, pisar,
    });
    enVuelo.current = false;
    setGuardando(false);
    if (!r.ok) { setConfirmando(false); toast(r.error || 'No se pudo grabar.', 'err'); return; }
    toast(`${r.lista}: ${num(r.agregados, 0)} agregado(s)${r.actualizados ? `, ${num(r.actualizados, 0)} actualizado(s)` : ''}.`, 'ok');
    closeModal();
  };

  const footer = [
    { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
    plan
      ? {
        texto: guardando ? 'Grabando…' : confirmando ? `Sí, grabar ${num(elegidos.length, 0)}` : `Agregar ${num(elegidos.length, 0)} producto(s)…`,
        clase: 'btn-primary',
        onClick: guardando || !elegidos.length ? () => {} : grabar,
      }
      : { texto: cargando ? 'Calculando…' : 'Ver productos', clase: 'btn-primary', onClick: cargando || !datosOk ? () => {} : verPlan },
  ];

  return (
    <ModalShell
      title={modoX3 ? `Agregar productos a la ${NOMBRE_X3}` : 'Agregar productos por marca'}
      subtitle={modoX3 ? 'Solo aparecen los que todavía no están en la lista' : 'Un formato de venta para muchos productos de una vez'}
      size="lg" onClose={closeModal} footer={footer}
    >
      <div className={cx(s.callout, s.info)}>
        Cada producto de las marcas elegidas queda en la lista con <strong>el markup que pongas</strong> y
        {' '}<strong>desde cuántas unidades</strong> se vende a ese precio. En la caja funciona como la Mayorista:
        al llegar a la cantidad, aparece el aviso y el cajero lo acepta. Antes de grabar ves cada precio.
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, margin: '12px 0' }}>
        {modoX3 ? (
          <div className={s.field}>
            <label>Lista</label>
            <div style={{ padding: '8px 0', fontWeight: 700 }}>
              {NOMBRE_X3}{esNueva && <span className={s.muted} style={{ fontWeight: 400 }}> · se crea al grabar, en {modalidades.find((m) => String(m.id) === String(nueva.modalidadId))?.nombre ?? 'Minorista'}</span>}
            </div>
          </div>
        ) : (
          <div className={s.field}>
            <label htmlFor="apm-lista">Lista</label>
            <select id="apm-lista" value={listaId} onChange={(e) => { setListaId(e.target.value); invalidar(); }}>
              <option value="">— Elegí la lista —</option>
              {activas.map((l) => <option key={l.id} value={l.id}>{l.etiqueta || l.nombre}</option>)}
              <option value="nueva">+ Crear una lista nueva</option>
            </select>
          </div>
        )}
        {esNueva && !modoX3 && (
          <>
            <div className={s.field}>
              <label htmlFor="apm-nombre">Nombre de la lista nueva</label>
              <input id="apm-nombre" value={nueva.nombre} maxLength={60} onChange={(e) => { setNueva({ ...nueva, nombre: e.target.value }); invalidar(); }} />
            </div>
            <div className={s.field}>
              <label htmlFor="apm-modalidad">Modalidad</label>
              <select id="apm-modalidad" value={nueva.modalidadId} onChange={(e) => { setNueva({ ...nueva, modalidadId: e.target.value }); invalidar(); }}>
                {modalidades.filter((m) => m.activa !== false).map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
              </select>
            </div>
          </>
        )}
        <div className={s.field}>
          <label htmlFor="apm-markup">Markup (%)</label>
          <input id="apm-markup" type="number" min="0" step="0.5" placeholder="Ej.: 28" value={markup} onChange={(e) => { setMarkup(e.target.value); invalidar(); }} />
        </div>
        <div className={s.field}>
          <label htmlFor="apm-minimo">Desde cuántas unidades</label>
          <input id="apm-minimo" type="number" min="0" step="1" value={minimo} onChange={(e) => { setMinimo(e.target.value); invalidar(); }} />
        </div>
      </div>
      {esNueva && (
        <div className={s.hint} style={{ marginTop: -4 }}>
          En Minorista se cobra con cualquier medio de pago; en Mayorista, con los medios que tenga configurados la Mayorista.
          La lista nueva queda <strong>última en el orden de preferencia</strong>: si el ticket también llega a la Mayorista, gana la Mayorista.
        </div>
      )}

      <div role="group" aria-label="Cómo elegir los productos" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 8px' }}>
        <span className={s.muted}>Elegir:</span>
        <Btn small variant={!porProducto ? 'btn-primary' : 'btn-ghost'} aria-pressed={!porProducto} onClick={() => { setModo('marcas'); invalidar(); }}>Por marca</Btn>
        <Btn small variant={porProducto ? 'btn-primary' : 'btn-ghost'} aria-pressed={porProducto} onClick={() => { setModo('productos'); invalidar(); }}>
          Productos con lista Mayorista · {num(conMayorista.length, 0)}
        </Btn>
      </div>

      {porProducto ? (
        <>
          <div className={s['section-title']}>
            Productos con precio Mayorista{excluirYa ? ' que todavía no están en la lista' : ''} · {num(productoIds.length, 0)} elegido(s)
          </div>
          <input
            id="apm-buscar-producto" type="search" placeholder="Buscar producto, marca o código…"
            value={qProd} onChange={(e) => setQProd(e.target.value)} style={{ width: '100%', marginBottom: 6 }}
          />
          {marcasProd.length > 0 && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 6px' }}>
              {marcasProd.map((m) => (
                <span key={m} className={s.chip}>
                  <strong>{m}</strong> · {num(conMayorista.filter(({ p }) => p.marca === m).length, 0)}
                  <button type="button" className={s.chipX} aria-label={`Sacar ${m} del filtro`} onClick={() => setMarcasProd(marcasProd.filter((x) => x !== m))}>×</button>
                </span>
              ))}
              <span className={s.muted} style={{ fontSize: 13 }}>
                {marcasProd.length > 1 ? 'Solo se ven estas marcas. ' : 'Solo se ve esta marca. '}
                <button type="button" style={{ background: 'none', border: 0, padding: 0, color: 'var(--crm-color-primary)', cursor: 'pointer', textDecoration: 'underline' }} onClick={() => setMarcasProd([])}>Ver todas</button>
              </span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '0 0 6px' }}>
            <Btn small onClick={() => elegirProductos(conMayoristaVisibles.map(({ p }) => p.id), true)}>
              Tildar {filtrandoProd ? `los ${num(conMayoristaVisibles.length, 0)} que se ven` : `los ${num(conMayoristaVisibles.length, 0)}`}
            </Btn>
            <Btn small onClick={() => elegirProductos(conMayoristaVisibles.map(({ p }) => p.id), false)}>
              Destildar {filtrandoProd ? 'los que se ven' : 'todos'}
            </Btn>
          </div>
          <div role="group" aria-label="Cómo ver" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 6px' }}>
            <span className={s.muted}>Ver:</span>
            <Btn small variant={vistaProd === 'marcas' ? 'btn-primary' : 'btn-ghost'} aria-pressed={vistaProd === 'marcas'} onClick={() => setVistaProd('marcas')}>
              Por marca · {num(marcasVisibles.length, 0)}
            </Btn>
            <Btn small variant={vistaProd === 'productos' ? 'btn-primary' : 'btn-ghost'} aria-pressed={vistaProd === 'productos'} onClick={() => setVistaProd('productos')}>
              Por producto · {num(conMayoristaVisibles.length, 0)}
            </Btn>
            {vistaProd === 'marcas' && marcasConTildados > 0 && (
              <span className={s.muted} style={{ fontSize: 13 }}>{num(marcasConTildados, 0)} marca(s) con productos tildados</span>
            )}
          </div>
          {sugerido && (
            <div className={cx(s.callout, s.info)} style={{ margin: '0 0 8px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 320px' }}>
                Markup sugerido: <strong>{num(sugerido.prom, 1)}%</strong>, el promedio del punto medio entre la Minorista y la
                {' '}Mayorista {sugerido.n === 1 ? (sugerido.sobre === 'tildados' ? 'del tildado' : 'del que se ve') : `de los ${num(sugerido.n, 0)} ${sugerido.sobre}`}
                {sugerido.max - sugerido.min >= 0.05 && <> (van de {num(sugerido.min, 1)}% a {num(sugerido.max, 1)}%)</>}.
                {' '}Con ese markup el precio queda a mitad de camino entre la góndola y la Mayorista.
                {sugerido.sinDatos > 0 && <span className={s.muted}> {num(sugerido.sinDatos, 0)} sin cuenta: tienen precio fijo o no tienen Minorista.</span>}
              </span>
              <Btn small onClick={() => { setMarkup(String(Math.round(sugerido.prom * 10) / 10)); invalidar(); }}>
                Usar {num(sugerido.prom, 1)}%
              </Btn>
            </div>
          )}
          {vistaProd === 'marcas' ? (
            <Table
              cols={[
                { h: <CasillaMarca label="Tildar todas las marcas que se ven" tildados={todasMarcasTildadas ? 1 : marcasConTildados ? 0.5 : 0} onChange={(on) => elegirProductos(conMayoristaVisibles.map(({ p }) => p.id), on)} /> },
                { h: 'Marca' }, { h: 'Productos', num: true }, { h: 'Tildados', num: true },
                { h: 'Markup Minorista', num: true }, { h: 'Markup Mayorista', num: true }, { h: 'Del medio', num: true }, { h: '' },
              ]}
              pag={pagMarcasProd}
              empty={qProd.trim() ? 'Ninguna marca con ese nombre.' : 'Ninguna marca con productos para agregar.'}
            >
              {pagMarcasProd.visibles.map((r) => {
                const rango = (arr) => {
                  if (!arr.length) return <span className={s.muted}>—</span>;
                  const lo = Math.min(...arr); const hi = Math.max(...arr);
                  return hi - lo >= 0.05 ? `${num(lo, 1)}% a ${num(hi, 1)}%` : `${num(lo, 1)}%`;
                };
                const medio = r.medios.length ? r.medios.reduce((a, b) => a + b, 0) / r.medios.length : null;
                return (
                  <tr key={r.marca}>
                    <td>
                      <CasillaMarca
                        label={`Tildar todos los productos de ${r.marca}`}
                        tildados={r.tildados === r.ids.length ? 1 : r.tildados ? 0.5 : 0}
                        onChange={(on) => elegirProductos(r.ids, on)}
                      />
                    </td>
                    <td><strong>{r.marca}</strong></td>
                    <td className={s.num}>{num(r.ids.length, 0)}</td>
                    <td className={s.num}>{r.tildados ? <strong>{num(r.tildados, 0)}</strong> : <span className={s.muted}>0</span>}</td>
                    <td className={s.num}>{rango(r.mins)}</td>
                    <td className={s.num}>{rango(r.mays)}</td>
                    <td className={s.num}>{medio != null ? <strong>{num(medio, 1)}%</strong> : <span className={s.muted}>—</span>}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <Btn small onClick={() => { setMarcasProd([r.marca]); setVistaProd('productos'); }}>Ver sus productos</Btn>
                    </td>
                  </tr>
                );
              })}
            </Table>
          ) : (
          <Table
            cols={[{ h: '' }, { h: 'Producto' }, { h: 'Marca' }, { h: 'Minorista', num: true }, { h: 'Markup Minorista', num: true }, { h: 'Mayorista', num: true }, { h: 'Markup Mayorista', num: true }, { h: 'Mayorista desde', num: true }, { h: 'Del medio', num: true }]}
            pag={pagProd}
            empty={qProd.trim() ? 'Ningún producto con Mayorista con ese nombre.' : excluirYa ? 'Todos los productos con precio Mayorista ya están en la lista.' : 'Ningún producto con precio Mayorista.'}
          >
            {pagProd.visibles.map(({ p, f }) => {
              const desde = Number(f.unidadesMinimas) || 0;
              const fb = filaBase(p);
              const mkMin = markupDe(fb);
              const medio = medioDe({ p, f });
              return (
                <tr key={p.id}>
                  <td>
                    <input type="checkbox" aria-label={`Elegir ${p.nombre}`} checked={prodSel.has(p.id)} onChange={(e) => elegirProductos([p.id], e.target.checked)} />
                  </td>
                  <td>{p.nombre}</td>
                  <td className={s.muted}>{p.marca || '—'}</td>
                  <td className={s.num}>{fb?.precioFinalUnitario != null ? money(Number(fb.precioFinalUnitario)) : '—'}</td>
                  <td className={s.num}>{mkMin != null ? `${num(mkMin, 1)}%` : <span className={s.muted}>{fb ? 'precio fijo' : '—'}</span>}</td>
                  <td className={s.num}>{f.precioFinalUnitario != null ? money(Number(f.precioFinalUnitario)) : '—'}</td>
                  <td className={s.num}>{f.modoPrecio !== 'precio' && Number.isFinite(Number(f.markup)) ? `${num(Number(f.markup), 1)}%` : <span className={s.muted}>precio fijo</span>}</td>
                  <td className={s.num}>
                    {desde ? `${num(desde, 0)} u.` : reglaMarca.get(norm(p.marca)) ? `${num(reglaMarca.get(norm(p.marca)), 0)} u. de la marca` : 'por bulto o monto'}
                  </td>
                  <td className={s.num}>{medio != null ? <strong>{num(medio, 1)}%</strong> : <span className={s.muted}>—</span>}</td>
                </tr>
              );
            })}
          </Table>
          )}
        </>
      ) : (
      <>
      <div className={s['section-title']} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        Ayuda: marcas con precio Mayorista · {num(marcasMayorista.length, 0)}
        <Btn small onClick={() => setVerAyuda((v) => !v)}>{verAyuda ? 'Ocultar' : 'Ver'}</Btn>
      </div>
      {verAyuda && (
        <>
          <div className={s.hint} style={{ marginTop: 0 }}>
            Las marcas que tienen productos en la lista Mayorista, con su markup Mayorista para que elijas el de la X3
            (tiene que quedar <strong>más bajo que la góndola y más alto que la Mayorista</strong>). El buscador de abajo también filtra esta tabla.
          </div>
          {faltanEnSel.length > 0 && (
            <div style={{ margin: '4px 0 6px' }}>
              <Btn small onClick={() => { setMarcasSel([...new Set([...marcasSel, ...faltanEnSel.map((x) => x.marca)])]); invalidar(); }}>
                + Elegir {faltanEnSel.length === 1 ? 'esta marca' : `estas ${num(faltanEnSel.length, 0)} marcas`}
              </Btn>
            </div>
          )}
          <Table
            cols={[{ h: 'Marca' }, { h: excluirYa ? 'Para agregar' : 'Con Mayorista', num: true }, { h: 'Markup Mayorista', num: true }, { h: 'Mayorista desde', num: true }, ...(listaDestinoId && !excluirYa ? [{ h: 'Ya en la lista', num: true }] : []), { h: '' }]}
            pag={pagAyuda}
            empty={excluirYa ? 'Todas las marcas con precio Mayorista ya están completas en la lista.' : 'Ninguna marca con precio Mayorista.'}
          >
            {pagAyuda.visibles.map((x) => {
              const elegida = marcasSel.includes(x.marca);
              return (
                <tr key={x.marca}>
                  <td><strong>{x.marca}</strong></td>
                  <td className={s.num}>
                    {excluirYa ? num(x.faltan, 0) : num(x.con, 0)} <span className={s.muted}>de {num(excluirYa ? x.con : x.total, 0)}</span>
                    {excluirYa && x.yaEsta > 0 && <div className={s.muted} style={{ fontSize: 12 }}>{num(x.yaEsta, 0)} ya en la lista</div>}
                  </td>
                  <td className={s.num}>
                    {x.markupProm == null ? '—' : `${num(x.markupProm, 1)}%`}
                    {x.markupMin != null && x.markupMin !== x.markupMax && <div className={s.muted} style={{ fontSize: 12 }}>{num(x.markupMin, 1)}% a {num(x.markupMax, 1)}%</div>}
                  </td>
                  <td className={s.num}>
                    {x.minTipico ? `${num(x.minTipico, 0)} u.` : reglaMarca.get(norm(x.marca)) ? `${num(reglaMarca.get(norm(x.marca)), 0)} u. de la marca` : 'por bulto o monto'}
                  </td>
                  {listaDestinoId && !excluirYa && <td className={s.num}>{x.yaEsta >= x.con ? <strong>todos</strong> : num(x.yaEsta, 0)}</td>}
                  <td>
                    {elegida
                      ? <span className={s.muted}>elegida ✓</span>
                      : <Btn small onClick={() => { setMarcasSel([...marcasSel, x.marca]); invalidar(); }}>+ Elegir</Btn>}
                  </td>
                </tr>
              );
            })}
          </Table>
        </>
      )}

      <div className={s['section-title']}>Marcas · {num(marcasSel.length, 0)} elegida(s) · {num(productoIds.length, 0)} producto(s)</div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '0 0 8px' }}>
        <input id="apm-solo-mayorista" type="checkbox" checked={soloMayorista} onChange={(e) => { setSoloMayorista(e.target.checked); invalidar(); }} />
        Solo los productos de esas marcas que tienen precio Mayorista
      </label>
      {marcasSel.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {marcasSel.map((m) => (
            <span key={m} className={s.chip}>
              {m} ({num(candidatosDe(m).length, 0)})
              <button type="button" className={s.chipX} aria-label={`Quitar ${m}`} onClick={() => { setMarcasSel(marcasSel.filter((x) => x !== m)); invalidar(); }}>×</button>
            </span>
          ))}
        </div>
      )}
      <input id="apm-buscar-marca" type="search" placeholder="Buscar marca (filtra también la ayuda)…" value={qMarca} onChange={(e) => setQMarca(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
      {qMarca.trim() !== '' && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {marcasOpciones.length
            ? marcasOpciones.map((m) => (
              <Btn key={m} small onClick={() => { setMarcasSel([...marcasSel, m]); setQMarca(''); invalidar(); }}>
                + {m} ({num(candidatosDe(m).length, 0)})
              </Btn>
            ))
            : <span className={s.muted}>Ninguna marca con ese nombre{excluirYa ? ' que tenga productos fuera de la lista' : ''}.</span>}
        </div>
      )}
      </>
      )}

      {!modoX3 && !esNueva && listaId && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
          <input id="apm-pisar" type="checkbox" checked={pisar} onChange={(e) => { setPisar(e.target.checked); invalidar(); }} />
          Si un producto ya está en esta lista, cambiarle el markup y el mínimo por estos
        </label>
      )}

      {plan && (
        <>
          <div className={s['section-title']}>
            Vista previa · {num(elegidos.length, 0)} de {num(entran.length, 0)} tildado(s)
          </div>
          {caros.length > 0 && (
            <div className={cx(s.callout, s.warn)}>
              {num(caros.length, 0)} producto(s) quedarían <strong>igual o más caros que el precio de góndola</strong>:
              en la caja nunca se aplicarían. Quedaron destildados; si igual los querés, tildalos.
            </div>
          )}
          {bajoMay.length > 0 && (
            <div className={cx(s.callout, s.warn)}>
              {num(bajoMay.length, 0)} producto(s) quedarían <strong>más baratos que su precio Mayorista</strong>. Con eso, el que
              lleva 3 paga menos que el que lleva el bulto (la Mayorista gana cuando llega a su mínimo). Quedaron destildados;
              bajá el markup de esa marca o tildalos si es a propósito.
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
            <Btn small onClick={() => tildar(entran.map((f) => f.productoId), true)}>Todos</Btn>
            <Btn small onClick={() => tildar(entran.map((f) => f.productoId), false)}>Ninguno</Btn>
          </div>
          <Table
            cols={[{ h: '' }, { h: 'Producto' }, { h: 'Marca' }, { h: 'Góndola', num: true }, { h: `Desde ${num(min, 0)} u.`, num: true }, { h: 'Mayorista', num: true }, { h: 'Ahorro', num: true }, { h: 'Qué pasa' }]}
            pag={pag}
          >
            {pag.visibles.map((f) => {
              const entra = f.estado === 'nuevo' || f.estado === 'actualiza';
              const ahorro = f.precio != null && f.mostrador ? ((f.mostrador - f.precio) / f.mostrador) * 100 : null;
              return (
                <tr key={f.productoId} className={!entra ? s.muted : undefined}>
                  <td>
                    {entra && (
                      <input
                        type="checkbox" aria-label={`Incluir ${f.nombre}`}
                        checked={tildados.has(f.productoId)} onChange={(e) => tildar([f.productoId], e.target.checked)}
                      />
                    )}
                  </td>
                  <td>{f.nombre}</td>
                  <td className={s.muted}>{f.marca}</td>
                  <td className={s.num}>{f.mostrador != null ? money(f.mostrador) : '—'}</td>
                  <td className={s.num}><strong>{f.precio != null ? money(f.precio) : '—'}</strong></td>
                  <td className={s.num} style={f.bajoMayorista ? { color: 'var(--crm-color-danger, #b42318)' } : undefined}>
                    {f.mayorista != null ? money(f.mayorista) : <span className={s.muted}>—</span>}
                    {f.mayorista != null && f.mayoristaDesde > 0 && <div className={s.muted} style={{ fontSize: 12 }}>desde {num(f.mayoristaDesde, 0)} u.</div>}
                  </td>
                  <td className={s.num} style={f.noConviene ? { color: 'var(--crm-color-danger, #b42318)' } : undefined}>
                    {ahorro != null ? `${num(ahorro, 1)}%` : '—'}
                  </td>
                  <td>{ESTADO[f.estado] ?? f.estado}{f.estado === 'ya-esta' && f.actual ? ` · ${num(f.actual.markup, 1)}% desde ${num(f.actual.unidadesMinimas, 0)} u.` : ''}</td>
                </tr>
              );
            })}
          </Table>
          {confirmando && (
            <div className={cx(s.callout, s.warn)} style={{ marginTop: 10 }}>
              Se van a grabar <strong>{num(elegidos.length, 0)} producto(s)</strong> en
              {' '}<strong>{esNueva ? `la lista nueva «${nueva.nombre.trim()}»` : (activas.find((l) => l.id === Number(listaId))?.etiqueta ?? 'la lista')}</strong>
              {' '}al {num(mk, 1)}%, desde {num(min, 0)} unidades. Tocá «Sí, grabar» para confirmar.
            </div>
          )}
        </>
      )}
    </ModalShell>
  );
}

/** La casilla de una marca: tildada, a medias (algunos de sus productos) o sin tildar. */
function CasillaMarca({ label, tildados, onChange }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = tildados > 0 && tildados < 1; }, [tildados]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={tildados === 1} onChange={(e) => onChange(e.target.checked)} />;
}
