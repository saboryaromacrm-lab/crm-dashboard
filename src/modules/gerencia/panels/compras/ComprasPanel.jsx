/**
 * GERENCIA › COMPRAS (3/12/2026, pedido del dueño: «una subsección exclusiva
 * de COMPRAS, todas las estadísticas habidas y por haber con todos los
 * filtros, de todo lo que es compras de mercadería»).
 *
 * Arriba los filtros (período, local, proveedor, marca, categoría, con o sin
 * factura, granel o enteros) y los números del período contra el anterior;
 * después la evolución, y abajo las tablas por proveedor, producto, marca,
 * categoría, papel y local: todas ordenables, con buscador y a CSV. Los
 * números salen de GET /gerencia/compras (reglas en crm-api/src/gerencia/compras.ts).
 */
import { useMemo, useState } from 'react';
import { httpClient } from '@core/services/httpClient.js';
import { useResource } from '@modules/ventas/hooks/useResource.js';
import { cx } from '@shared/utils/classNames.js';
import { csvNum, descargarCsv } from '@shared/utils/csv.js';
import { BuscadorOpcion } from '@shared/components/BuscadorOpcion.jsx';
import { BuscadorProveedor } from '@shared/components/BuscadorProveedor.jsx';
import { money, num } from '@modules/productos/domain/format.js';
import { Btn, PanelHead, Table, usePaginado, s } from '@modules/productos/components/ui.jsx';
import { Barras, ColumnasMulti } from '../metricas/graficos.jsx';
import { PRESETS, compacto, etiquetaPeriodo, fechaLarga, parte, pctTxt, rangoDe, tituloPeriodo } from '../metricas/formato.js';
import { Aviso, Bloque, Cargando, ConParte, Grilla, Tile, Tiles } from '../metricas/piezas.jsx';
import { conSigno } from '../vista/plata.js';
import { FILTROS_VACIOS, buscar, filtrosPuestos, ordenar, queryDe, siguienteOrden, tonoCosto } from './compras.js';

const COLOR_CON = 'var(--crm-color-primary)';
const COLOR_SIN = '#ea580c';
const pesos = (v) => (v == null ? '—' : money(v));
const dia = (p) => (p ? fechaLarga(p) : '—');
const variacionTxt = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${num(v, 1)}%`);

/** Una variación de costo con su color (subir es malo). */
const Costo = ({ v }) => <span style={{ color: tonoCosto(v), fontWeight: v == null ? 400 : 600 }}>{variacionTxt(v)}</span>;

/**
 * UNA TABLA DE COMPRAS: ordenable por cualquier columna, con buscador (si
 * `campos`), paginada y a CSV. `columnas`: [{ k, h, texto?, celda?, csv? }].
 */
function TablaCompras({ filas, columnas, clave, campos, archivo, vacio = 'No hay compras con estos filtros.' }) {
  const [orden, setOrden] = useState({ col: 'neto', dir: 'desc' });
  const [q, setQ] = useState('');
  const vistas = useMemo(() => ordenar(campos ? buscar(filas, q, campos) : filas, orden), [filas, q, campos, orden]);
  const pag = usePaginado(vistas, `gerencia-compras-${clave}`, `${q}|${orden.col}|${orden.dir}`);
  const csv = () => descargarCsv(`${archivo}.csv`, columnas.map((c) => c.h),
    vistas.map((x) => columnas.map((c) => (c.csv ? c.csv(x) : c.texto ? x[c.k] ?? '' : csvNum(x[c.k] ?? 0)))));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        {campos ? (
          <input id={`compras-buscar-${clave}`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" aria-label="Buscar en la tabla" style={{ maxWidth: 280 }} />
        ) : <span />}
        <Btn small onClick={csv} disabled={!vistas.length}>Descargar CSV</Btn>
      </div>
      <Table
        cols={columnas.map((c) => ({
          h: c.h, num: !c.texto, orden: orden.col === c.k ? orden.dir : undefined,
          onOrden: () => setOrden((o) => siguienteOrden(o, c.k, c.texto)), titulo: `Ordenar por ${c.h.toLowerCase()}`,
        }))}
        empty={vacio}
        pag={pag}
      >
        {pag.visibles.map((x, i) => (
          <tr key={x.id ?? `${x.nombre}-${i}`}>
            {columnas.map((c) => (
              <td key={c.k} className={cx(!c.texto && s.num, !c.texto && s.mono)}>{c.celda ? c.celda(x) : c.texto ? x[c.k] : pesos(x[c.k])}</td>
            ))}
          </tr>
        ))}
      </Table>
    </div>
  );
}

/** Un nombre que filtra todo el panel al tocarlo. */
const Filtrar = ({ texto, onClick, titulo }) => (
  <button type="button" onClick={onClick} title={titulo}
    style={{ background: 'none', border: 0, padding: 0, color: 'var(--crm-color-primary)', cursor: 'pointer', textAlign: 'left', font: 'inherit' }}>
    {texto}
  </button>
);

const VISTAS = [
  ['proveedores', 'Proveedores'], ['productos', 'Productos'], ['marcas', 'Marcas'], ['categorias', 'Categorías'],
  ['papeles', 'Papeles y forma de pago'], ['locales', 'Locales'],
];

export function ComprasPanel() {
  const [preset, setPreset] = useState('mes');
  const [rango, setRango] = useState(() => rangoDe('mes'));
  const [f, setF] = useState(FILTROS_VACIOS);
  const [vista, setVista] = useState('proveedores');
  const [desde, hasta] = rango;
  const qs = queryDe(desde, hasta, f);
  const { data: op } = useResource('gerencia-compras-opciones', () => httpClient.get('/gerencia/compras/opciones'));
  const { data: d, loading, error } = useResource(`gerencia-compras:${qs}`, () => httpClient.get(`/gerencia/compras?${qs}`));
  const poner = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const elegirPreset = (k) => { setPreset(k); if (k !== 'otro') setRango(rangoDe(k)); };
  const t = d?.totales;
  const ant = d?.anterior;
  const comprado = t ? t.neto + t.notasCredito : 0;
  /* Las columnas que ordenan por un dato armado (el flete, los proveedores de un producto). */
  const proveedores = useMemo(() => (d?.proveedores ?? []).map((x) => ({ ...x, fleteMonto: x.flete?.monto ?? null })), [d]);
  const productos = useMemo(() => (d?.productos ?? []).map((x) => ({ ...x, proveedoresTxt: x.proveedores.join(', ') })), [d]);

  const columnasGrupo = (filtro) => [
    { k: 'nombre', h: 'Nombre', texto: true, celda: (x) => (x.id && filtro ? <Filtrar texto={x.nombre} onClick={() => poner(filtro)(String(x.id))} titulo="Ver solo esto" /> : x.nombre) },
    { k: 'neto', h: 'Comprado (neto)', celda: (x) => <ConParte p={x.participacion}>{pesos(x.neto)}</ConParte> },
    { k: 'anterior', h: 'Antes' },
    { k: 'variacion', h: 'Variación', celda: (x) => variacionTxt(x.variacion), csv: (x) => (x.variacion == null ? '' : csvNum(x.variacion, 1)) },
    { k: 'sinFactura', h: 'Sin factura' },
    ...(filtro === 'marcaId' || filtro === 'categoriaId' ? [
      { k: 'productos', h: 'Productos', celda: (x) => num(x.productos, 0), csv: (x) => x.productos },
      { k: 'proveedores', h: 'Proveedores', celda: (x) => num(x.proveedores, 0), csv: (x) => x.proveedores },
    ] : [{ k: 'papeles', h: 'Papeles', celda: (x) => num(x.papeles, 0), csv: (x) => x.papeles }]),
    { k: 'total', h: 'Con IVA y percep.' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <PanelHead title="Compras" desc="Todo lo que se compra de mercadería: a quién, qué, cuánto, con o sin factura, y cuánto subieron los costos." />

      <Bloque titulo="Filtros" sub="Valen para todo lo de abajo. Marca, categoría y tipo filtran por producto.">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 200px), 1fr))', gap: 10, alignItems: 'end' }}>
          <label className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }} htmlFor="compras-periodo">
            Período
            <select id="compras-periodo" value={preset} onChange={(e) => elegirPreset(e.target.value)}>
              {PRESETS.map(([k, txt]) => <option key={k} value={k}>{txt}</option>)}
            </select>
          </label>
          {preset === 'otro' && (
            <>
              <label className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }} htmlFor="compras-desde">
                Desde
                <input id="compras-desde" type="date" value={desde} max={hasta} onChange={(e) => setRango([e.target.value, hasta])} />
              </label>
              <label className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }} htmlFor="compras-hasta">
                Hasta
                <input id="compras-hasta" type="date" value={hasta} min={desde} onChange={(e) => setRango([desde, e.target.value])} />
              </label>
            </>
          )}
          <label className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }} htmlFor="compras-local">
            Local
            <select id="compras-local" value={f.sucursalId} onChange={poner('sucursalId')}>
              <option value="">Todos</option>
              {(op?.sucursales ?? []).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
            </select>
          </label>
          <div className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            Proveedor
            <BuscadorProveedor id="compras-proveedor" proveedores={op?.proveedores ?? []} value={f.proveedorId} onChange={poner('proveedorId')} vacio="Todos" />
          </div>
          <div className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            Marca
            <BuscadorOpcion id="compras-marca" ariaLabel="Marca" opciones={op?.marcas ?? []} value={f.marcaId} onChange={poner('marcaId')} todos="Todas" />
          </div>
          <div className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            Categoría
            <BuscadorOpcion id="compras-categoria" ariaLabel="Categoría" opciones={op?.categorias ?? []} value={f.categoriaId} onChange={poner('categoriaId')} todos="Todas" />
          </div>
          <label className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }} htmlFor="compras-papel">
            Papel
            <select id="compras-papel" value={f.papel} onChange={poner('papel')}>
              <option value="">Con y sin factura</option>
              <option value="con">Solo con factura</option>
              <option value="sin">Solo sin factura (liquidación)</option>
            </select>
          </label>
          <label className={s.hint} style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 2 }} htmlFor="compras-tipo">
            Tipo de producto
            <select id="compras-tipo" value={f.tipo} onChange={poner('tipo')}>
              <option value="">Granel y enteros</option>
              <option value="granel">Solo granel</option>
              <option value="entero">Solo enteros</option>
            </select>
          </label>
          {filtrosPuestos(f) > 0 && <div><Btn small onClick={() => setF(FILTROS_VACIOS)}>Sacar los filtros</Btn></div>}
        </div>
        {d && (
          <div className={s.hint} style={{ margin: 0 }}>
            Del {fechaLarga(d.filtro.desde)} al {fechaLarga(d.filtro.hasta)} ({d.dias} días), contra {ant.mesAnterior ? 'los mismos días del mes anterior' : 'el período anterior del mismo largo'}: del {fechaLarga(ant.desde)} al {fechaLarga(ant.hasta)}.
          </div>
        )}
      </Bloque>

      {error && <Aviso tono="warn">No se pudo cargar: {String(error)}</Aviso>}
      {!d && loading && <Cargando />}

      {d && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, opacity: loading ? 0.6 : 1 }}>
          <Tiles>
            <Tile label="Comprado (neto)" valor={pesos(t.neto)} variacion={t.variacion} detalle={`Antes: ${pesos(ant.neto)} · ${pesos(t.porDia)} por día`} />
            <Tile label="Con IVA y percepciones" valor={pesos(t.total)} detalle={`IVA ${pesos(t.iva)} · percepciones ${pesos(t.percepciones)}`} />
            <Tile label="Sin factura" valor={pctTxt(t.sinFacturaPct)} detalle={`${pesos(t.sinFactura)} en liquidaciones`} marca={COLOR_SIN} />
            <Tile label="Papeles" valor={num(t.papeles, 0)} detalle={`promedio ${pesos(t.promedioPorPapel)}${t.notas ? ` · ${t.notas} nota${t.notas === 1 ? '' : 's'} de crédito por ${pesos(t.notasCredito)}` : ''}`} />
            <Tile label="Proveedores" valor={num(t.proveedores, 0)} detalle={`los 5 más grandes se llevan ${pctTxt(t.concentracion5)} · ${num(t.productos, 0)} productos`} />
            <Tile
              label="Aumento de costos" valor={variacionTxt(t.aumentoCostos.variacion)} alerta={(t.aumentoCostos.variacion ?? 0) >= 0.5}
              detalle={t.aumentoCostos.comparados
                ? `los mismos productos que antes (${pctTxt(t.aumentoCostos.cobertura)} de lo comprado): ${conSigno(t.aumentoCostos.diferencia, pesos)} por las mismas unidades`
                : 'no hay productos comprados en los dos períodos para comparar'}
            />
            <Tile label="Pagado a proveedores" valor={pesos(t.pagado)} detalle={`en el período · lo comprado con IVA fue ${pesos(t.total)}`} />
            <Tile label="Fletes de mercadería (con IVA)" valor={pesos(t.flete)} detalle={t.flete > 0 ? `≈ ${pctTxt(parte(t.flete, comprado + t.iva))} de lo comprado con IVA · de Gastos › Fletes` : 'ninguno cargado en el período'} />
            {t.coffit > 0 && <Tile label="De eso, para Coffit" valor={pesos(t.coffit)} detalle={`${pctTxt(parte(t.coffit, t.neto))} de lo comprado`} />}
          </Tiles>
          {t.sinProducto > 0.5 && (
            <Aviso tono="info">
              {pesos(t.sinProducto)} del neto son cosas que el papel cobra y no son productos (renglones de prueba, redondeos): están en los totales, en proveedores y en papeles, pero no en productos, marcas ni categorías.
            </Aviso>
          )}

          <Grilla>
            <Bloque titulo="Lo comprado en el tiempo" sub={`Neto por ${d.paso === 'dia' ? 'día' : d.paso}, con y sin factura`}>
              <ColumnasMulti
                modo="apilado" titulo="Compras en el tiempo" formato={pesos} eje={compacto}
                series={[{ nombre: 'Con factura', color: COLOR_CON }, { nombre: 'Sin factura', color: COLOR_SIN }]}
                datos={d.evolucion.map((e) => ({
                  etiqueta: etiquetaPeriodo(e.periodo, d.paso), titulo: tituloPeriodo(e.periodo, d.paso),
                  valores: [e.neto - e.sinFactura, e.sinFactura],
                }))}
              />
            </Bloque>
            <Bloque titulo="A quién se le compra más" sub="Los 10 proveedores más grandes, contra el período anterior">
              <Barras
                formato={pesos} anterior={{ nombre: 'Período anterior', color: '#94a3b8' }}
                datos={d.proveedores.slice(0, 10).map((p) => ({ clave: p.id, etiqueta: p.nombre, valor: p.neto, anterior: p.anterior }))}
              />
            </Bloque>
          </Grilla>

          <Bloque
            titulo="El detalle"
            sub="Tocá el título de una columna para ordenar. Tocá un nombre para ver solo eso."
            acciones={(
              <div role="group" aria-label="Detalle" style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                {VISTAS.map(([k, txt]) => (
                  <button key={k} type="button" onClick={() => setVista(k)} aria-pressed={vista === k} className={cx(s.btn, vista === k ? s['btn-primary'] : s['btn-ghost'])}>{txt}</button>
                ))}
              </div>
            )}
          >
            {vista === 'proveedores' && (
              <>
                <TablaCompras
                  clave="proveedores" archivo={`compras-por-proveedor-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={proveedores} campos={['nombre']}
                  columnas={[
                    { k: 'nombre', h: 'Proveedor', texto: true, celda: (x) => <Filtrar texto={x.nombre} onClick={() => poner('proveedorId')(String(x.id))} titulo="Ver solo este proveedor" /> },
                    { k: 'neto', h: 'Comprado (neto)', celda: (x) => <ConParte p={x.participacion}>{pesos(x.neto)}</ConParte> },
                    { k: 'variacion', h: 'Contra antes', celda: (x) => variacionTxt(x.variacion), csv: (x) => (x.variacion == null ? '' : csvNum(x.variacion, 1)) },
                    { k: 'sinFacturaPct', h: 'Sin factura', celda: (x) => pctTxt(x.sinFacturaPct), csv: (x) => (x.sinFacturaPct == null ? '' : csvNum(x.sinFacturaPct, 1)) },
                    { k: 'papeles', h: 'Papeles', celda: (x) => num(x.papeles, 0), csv: (x) => x.papeles },
                    { k: 'promedio', h: 'Promedio por papel' },
                    { k: 'cadaDias', h: 'Cada cuántos días', celda: (x) => (x.cadaDias == null ? '—' : num(x.cadaDias, 1)), csv: (x) => (x.cadaDias == null ? '' : csvNum(x.cadaDias, 1)) },
                    { k: 'ultima', h: 'Última compra', texto: true, celda: (x) => dia(x.ultima) },
                    { k: 'aumento', h: 'Aumento de costos', celda: (x) => <Costo v={x.aumento} />, csv: (x) => (x.aumento == null ? '' : csvNum(x.aumento, 1)) },
                    { k: 'total', h: 'Con IVA y percep.' },
                    { k: 'pagado', h: 'Pagado en el período' },
                    { k: 'fleteMonto', h: 'Flete (con IVA)', celda: (x) => (x.flete ? <ConParte p={x.flete.pct} title="Del flete sobre lo comprado con IVA">{pesos(x.flete.monto)}</ConParte> : '—'), csv: (x) => (x.flete ? csvNum(x.flete.monto) : '') },
                  ]}
                />
                {d.dejados.length > 0 && (
                  <details style={{ fontSize: 13 }}>
                    <summary style={{ cursor: 'pointer', width: 'fit-content' }}>Antes se les compraba y en este período no ({d.dejados.length})</summary>
                    <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                      {d.dejados.map((x) => <li key={x.id}>{x.nombre}: {pesos(x.anterior)} en el período anterior</li>)}
                    </ul>
                  </details>
                )}
              </>
            )}
            {vista === 'productos' && (
              <>
                <TablaCompras
                  clave="productos" archivo={`compras-por-producto-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={productos} campos={['nombre', 'marca', 'categoria', 'proveedoresTxt']}
                  columnas={[
                    { k: 'nombre', h: 'Producto', texto: true, celda: (x) => <div>{x.nombre}<div className={s.hint} style={{ margin: 0 }}>{[x.marca, x.categoria].filter(Boolean).join(' · ')}</div></div> },
                    { k: 'proveedoresTxt', h: 'Proveedor', texto: true },
                    { k: 'unidades', h: 'Unidades', celda: (x) => num(x.unidades, 2), csv: (x) => csvNum(x.unidades) },
                    { k: 'neto', h: 'Comprado (neto)', celda: (x) => <ConParte p={x.participacion}>{pesos(x.neto)}</ConParte> },
                    { k: 'costo', h: 'Costo promedio' },
                    { k: 'costoAnterior', h: 'Antes' },
                    { k: 'variacionCosto', h: 'Variación del costo', celda: (x) => <Costo v={x.variacionCosto} />, csv: (x) => (x.variacionCosto == null ? '' : csvNum(x.variacionCosto, 1)) },
                    { k: 'papeles', h: 'Papeles', celda: (x) => num(x.papeles, 0), csv: (x) => x.papeles },
                    { k: 'ultima', h: 'Última compra', texto: true, celda: (x) => dia(x.ultima) },
                  ]}
                />
                <div className={s.hint} style={{ margin: 0 }}>
                  Costo promedio: neto (con la bonificación del papel) ÷ unidades, sin las notas de crédito. Es por la unidad con la que se cargó el papel: si un producto se cargó a veces por bulto y a veces suelto, la variación no sirve.
                </div>
              </>
            )}
            {vista === 'marcas' && (
              <TablaCompras clave="marcas" archivo={`compras-por-marca-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={d.marcas} campos={['nombre']} columnas={columnasGrupo('marcaId')} />
            )}
            {vista === 'categorias' && (
              <TablaCompras clave="categorias" archivo={`compras-por-categoria-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={d.categorias} campos={['nombre']} columnas={columnasGrupo('categoriaId')} />
            )}
            {vista === 'papeles' && (
              <Grilla>
                <TablaCompras
                  clave="papeles" archivo={`compras-por-papel-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={d.papeles}
                  columnas={[
                    { k: 'nombre', h: 'Papel', texto: true },
                    { k: 'cantidad', h: 'Cuántos', celda: (x) => num(x.papeles + x.notas, 0), csv: (x) => x.papeles + x.notas },
                    { k: 'neto', h: 'Neto' },
                    { k: 'iva', h: 'IVA' },
                    { k: 'percepciones', h: 'Percepciones' },
                    { k: 'total', h: 'Total' },
                  ]}
                />
                <TablaCompras
                  clave="condiciones" archivo={`compras-por-forma-de-pago-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={d.condiciones.map((x) => ({ ...x, nombre: x.condicion === 'contado' ? 'Contado' : 'Cuenta corriente' }))}
                  columnas={[
                    { k: 'nombre', h: 'Cómo se compró', texto: true },
                    { k: 'neto', h: 'Neto', celda: (x) => <ConParte p={x.participacion}>{pesos(x.neto)}</ConParte> },
                    { k: 'papeles', h: 'Papeles', celda: (x) => num(x.papeles, 0), csv: (x) => x.papeles },
                    { k: 'total', h: 'Total' },
                  ]}
                />
              </Grilla>
            )}
            {vista === 'locales' && (
              <TablaCompras clave="locales" archivo={`compras-por-local-${d.filtro.desde}-a-${d.filtro.hasta}`} filas={d.sucursales} columnas={columnasGrupo('sucursalId')} />
            )}
          </Bloque>

          <Bloque titulo="Cómo se cuenta" sub="Para que ningún número se lea de más.">
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, lineHeight: 1.45 }}>
              <li>Compra = factura, liquidación y nota de débito de mercadería, confirmadas; la nota de crédito resta. El remito no cuenta hasta que llega su factura o liquidación.</li>
              <li>«Sin factura» = liquidaciones (y cualquier papel con letra X).</li>
              <li>El neto de cada producto lleva la bonificación general del papel repartida; el IVA y las percepciones se reparten por el neto.</li>
              <li>«Aumento de costos» compara solo lo que se compró en los dos períodos: lo que se pagó ahora contra lo que habrían costado las mismas unidades al costo promedio de antes.</li>
              <li>«Pagado» son todos los pagos a proveedores de mercadería del período (también lo que les transfirieron los clientes), sea de lo que sea.</li>
              <li>Los fletes salen de Gastos › Fletes, con IVA, y no se filtran por marca, categoría ni local.</li>
            </ul>
          </Bloque>
        </div>
      )}
    </div>
  );
}
