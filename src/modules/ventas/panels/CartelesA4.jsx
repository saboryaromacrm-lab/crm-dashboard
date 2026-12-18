/**
 * CARTELES EN HOJA A4, 8 POR HOJA, CON LOS TRES PRECIOS (18/12/2026, pedido de
 * Lucas: «colocalo en Carteles de góndola. Que desde ahí pueda seleccionar
 * marcas para la impresión, y a la vez poder desmarcar productos, por ejemplo
 * los que no están»).
 *
 * Se eligen MARCAS (salen todos sus productos enteros con precio) y después se
 * destildan los que no van. Las dos cosas se recuerdan en esta computadora: la
 * próxima vez que cambien los precios es entrar y apretar Imprimir. El diseño y
 * los precios están en `domain/cartelesA4.js`.
 */
import { useMemo, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { MAX_ETIQUETAS, imprimirHtml } from '@core/services/imprimir.js';
import { Btn, s } from '../components/ui.jsx';
import { htmlHojasPrecios, listasDelCatalogo, plata, preciosCartel, resumenHojas } from '../domain/cartelesA4.js';

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const CLAVE_MARCAS = 'cartelesA4.marcas';
const CLAVE_FUERA = 'cartelesA4.fuera';
const leer = (k) => { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch { return new Set(); } };
const guardar = (k, set) => { try { localStorage.setItem(k, JSON.stringify([...set])); } catch { /* sin almacenamiento: no se recuerda, nada más */ } };
const claveMarca = (p) => String(p.marcaId ?? 'sin');
/** El texto guardado para el cartel, si se personalizó (mismo criterio que el cartel en rollo). */
const textoMarca = (p) => (p.etiquetaMarca == null ? (p.marca || '') : p.etiquetaMarca);
const textoNombre = (p) => (p.etiquetaNombre == null ? (p.nombre || '') : p.etiquetaNombre);

export function CartelesA4({ catalogo, items, sucursalId, toast }) {
  const [marcasSel, setMarcasSel] = useState(() => leer(CLAVE_MARCAS));
  const [fuera, setFuera] = useState(() => leer(CLAVE_FUERA));
  const [qMarca, setQMarca] = useState('');

  const ctx = useMemo(() => ({
    ...listasDelCatalogo(catalogo),
    reglasMarca: catalogo?.reglasMarca ?? [],
    mayorista: catalogo?.mayorista ?? null,
    montoMayorista: catalogo?.montoMayorista ?? null,
  }), [catalogo]);

  /* Solo ENTEROS con precio de lista: el fraccionado tiene su etiqueta, y un cartel sin precio no sirve. */
  const conPrecio = useMemo(() => items
    .filter((p) => p.tipo !== 'granel' && p.presentacionId == null)
    .map((p) => ({ p, precios: preciosCartel(p, ctx) }))
    .filter((x) => x.precios), [items, ctx]);

  const marcas = useMemo(() => {
    const m = new Map();
    for (const { p } of conPrecio) {
      const k = claveMarca(p);
      const e = m.get(k) ?? { clave: k, nombre: p.marca || 'Sin marca', n: 0 };
      e.n += 1;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }, [conPrecio]);

  const marcasVisibles = useMemo(() => {
    const ql = norm(qMarca);
    return ql ? marcas.filter((m) => norm(m.nombre).includes(ql)) : marcas;
  }, [marcas, qMarca]);

  const deLasMarcas = useMemo(() => conPrecio
    .filter(({ p }) => marcasSel.has(claveMarca(p)))
    .sort((a, b) => (a.p.marca || '').localeCompare(b.p.marca || '', 'es') || a.p.nombre.localeCompare(b.p.nombre, 'es')), [conPrecio, marcasSel]);
  const elegidos = deLasMarcas.filter(({ p }) => !fuera.has(p.productoId));

  const stockAca = (p) => {
    const e = (p.stockSucursales ?? []).find((x) => x.sucursalId === sucursalId);
    return e ? Number(e.cantidad) || 0 : null;
  };

  const cambiarMarca = (k) => setMarcasSel((prev) => {
    const n = new Set(prev);
    if (n.has(k)) n.delete(k); else n.add(k);
    guardar(CLAVE_MARCAS, n);
    return n;
  });
  const ponerFuera = (ids, afuera) => setFuera((prev) => {
    const n = new Set(prev);
    for (const id of ids) { if (afuera) n.add(id); else n.delete(id); }
    guardar(CLAVE_FUERA, n);
    return n;
  });
  const sinStock = deLasMarcas.filter(({ p }) => { const st = stockAca(p); return st != null && st <= 0; });

  const datos = elegidos.map(({ p, precios }) => ({ nombre: textoNombre(p), marca: textoMarca(p), ...precios }));
  const { hojas: nHojas, detalle } = resumenHojas(datos);
  const clavePrevia = JSON.stringify(datos);
  const previa = useMemo(
    () => (datos.length ? htmlHojasPrecios(datos, { previa: 0.55 }) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clavePrevia],
  );

  const imprimir = () => {
    if (!datos.length) { toast('Elegí al menos una marca con productos tildados.', 'err'); return; }
    if (datos.length > MAX_ETIQUETAS) { toast(`Son ${datos.length} etiquetas y el tope es ${MAX_ETIQUETAS}: elegí menos marcas.`, 'err'); return; }
    if (!imprimirHtml(htmlHojasPrecios(datos))) { toast('El navegador no dejó imprimir: permitile abrir ventanas emergentes.', 'err'); return; }
    toast(`${datos.length} etiqueta(s) en ${nHojas} hoja(s) A4 a la impresora.`, 'ok');
  };

  const porMarca = useMemo(() => {
    const g = new Map();
    for (const x of deLasMarcas) {
      const k = claveMarca(x.p);
      if (!g.has(k)) g.set(k, { nombre: x.p.marca || 'Sin marca', filas: [] });
      g.get(k).filas.push(x);
    }
    return [...g.entries()];
  }, [deLasMarcas]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      <div className={s.hint} style={{ margin: 0 }}>
        Etiquetas en hoja A4 con el <strong>precio de lista</strong>, la <strong>ESPECIAL X3</strong> y
        la <strong>mayorista (efectivo o transferencia)</strong>, cada una con su % de ahorro. El tamaño va según los precios
        que tenga: con los <strong>3</strong>, 8 por hoja; con <strong>2</strong>, 10; con <strong>solo el de lista</strong>, 14.
        Los tamaños se acomodan juntos en la hoja para no gastar papel. Los precios salen del catálogo de la caja, con IVA.
      </div>

      {/* ---- 1. Las marcas ---- */}
      <div className={cx(s.card, s.cardPad)} style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <h3 className={s['card-title']} style={{ margin: 0 }}>1. Elegí las marcas</h3>
          <span className={s.muted}>{marcasSel.size ? `${marcasSel.size} elegida(s)` : 'ninguna elegida'}</span>
          <span style={{ flex: 1 }} />
          <input
            id="ca4-marca" type="search" value={qMarca} onChange={(e) => setQMarca(e.target.value)}
            placeholder="Buscar marca…" style={{ maxWidth: 240 }}
          />
        </div>
        {marcasSel.size > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {marcas.filter((m) => marcasSel.has(m.clave)).map((m) => (
              <button
                key={m.clave} type="button" className={s.badge} onClick={() => cambiarMarca(m.clave)} title="Sacar esta marca"
                style={{ cursor: 'pointer', padding: '5px 10px', background: 'var(--crm-color-primary)', color: 'var(--crm-color-primary-contrast)', border: 0 }}
              >{m.nombre} ×</button>
            ))}
          </div>
        )}
        <div style={{ maxHeight: 220, overflow: 'auto', border: '1px solid var(--crm-color-border)', borderRadius: 'var(--crm-radius-sm)', padding: '4px 8px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', columnGap: 12 }}>
          {marcasVisibles.length === 0 && <div className={s.hint}>Ninguna marca coincide.</div>}
          {marcasVisibles.map((m) => (
            <label key={m.clave} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', cursor: 'pointer' }}>
              <input type="checkbox" checked={marcasSel.has(m.clave)} onChange={() => cambiarMarca(m.clave)} />
              <span style={{ flex: 1 }}>{m.nombre}</span>
              <span className={s.muted} style={{ fontSize: 12 }}>{m.n}</span>
            </label>
          ))}
        </div>
      </div>

      {/* ---- 2. Los productos ---- */}
      {deLasMarcas.length > 0 && (
        <div className={cx(s.card, s.cardPad)} style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <h3 className={s['card-title']} style={{ margin: 0 }}>2. Destildá los que no van</h3>
            <span className={s.muted}>{elegidos.length} de {deLasMarcas.length} tildados</span>
            <span style={{ flex: 1 }} />
            {sinStock.length > 0 && (
              <Btn small onClick={() => ponerFuera(sinStock.map(({ p }) => p.productoId), true)} title="Según el stock del sistema en esta sucursal">
                Destildar los {sinStock.length} sin stock acá
              </Btn>
            )}
          </div>
          {porMarca.map(([k, g]) => {
            const ids = g.filas.map(({ p }) => p.productoId);
            const todos = ids.every((id) => !fuera.has(id));
            return (
              <div key={k}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--crm-color-border)' }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', fontWeight: 600 }}>
                    <input type="checkbox" checked={todos} onChange={() => ponerFuera(ids, todos)} />
                    {g.nombre}
                  </label>
                  <span className={s.muted} style={{ fontSize: 12 }}>{ids.filter((id) => !fuera.has(id)).length} de {ids.length}</span>
                </div>
                {g.filas.map(({ p, precios }) => {
                  const st = stockAca(p);
                  const afuera = fuera.has(p.productoId);
                  return (
                    <label
                      key={p.productoId}
                      style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr) auto', gap: 10, alignItems: 'center', padding: '5px 0 5px 22px', borderBottom: '1px solid var(--crm-color-border)', cursor: 'pointer', opacity: afuera ? 0.55 : 1 }}
                    >
                      <input type="checkbox" checked={!afuera} onChange={() => ponerFuera([p.productoId], !afuera)} />
                      <span style={{ minWidth: 0 }}>
                        {textoNombre(p)}
                        {st != null && st <= 0 && <span style={{ color: 'var(--crm-color-danger)', fontSize: 12 }}> · sin stock acá</span>}
                      </span>
                      <span className={s.mono} style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                        ${plata(precios.lista)}
                        {precios.x3 && <> · X3 ${plata(precios.x3.precio)}</>}
                        {precios.may && <> · may. ${plata(precios.may.precio)}</>}
                      </span>
                    </label>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {/* ---- 3. Imprimir ---- */}
      <div className={cx(s.card, s.cardPad)} style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <h3 className={s['card-title']} style={{ margin: 0 }}>3. Imprimir</h3>
          <span className={s.muted}>{datos.length} etiqueta(s) · {nHojas} hoja(s){detalle ? ` · ${detalle}` : ''}</span>
          <span style={{ flex: 1 }} />
          <Btn variant="btn-primary" onClick={imprimir} disabled={!datos.length}>
            Imprimir {nHojas || ''} hoja(s) A4
          </Btn>
        </div>
        <div className={s.hint} style={{ margin: 0 }}>
          Al imprimir: tamaño <strong>A4</strong> y escala <strong>100 %</strong> («Tamaño real»), sin «Ajustar a la página».
          El nombre que sale es el guardado para el cartel, si se le cargó uno más corto en la otra pestaña.
        </div>
        {previa ? (
          <iframe
            title="Vista previa de las hojas" srcDoc={previa}
            style={{ width: 470, maxWidth: '100%', height: 680, border: '1px solid var(--crm-color-border)', borderRadius: 'var(--crm-radius-sm)', background: '#e8e8e8' }}
          />
        ) : (
          <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>Elegí una marca arriba y acá aparece la vista previa de las hojas.</div>
        )}
      </div>
    </div>
  );
}
