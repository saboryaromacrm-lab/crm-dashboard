/**
 * PROMO POR CANTIDAD — las piezas del formulario (14/12/2026, pedido del dueño)
 * ============================================================================
 * «Coca-Cola desde 3 unidades, mezclando sabores, a $tanto»: el grupo de
 * productos (al elegir el primero se proponen los del mismo precio y la misma
 * marca o proveedor, y se destilda lo que no va), desde cuántas unidades y
 * dónde cae el precio entre el minorista y el mayorista (por defecto, el
 * promedio) o un precio a mano. El resto del formulario es el de cualquier
 * oferta. Las reglas del grupo, en `domain/promoCantidad.js` (con pruebas).
 */
import { useEffect, useMemo, useState } from 'react';
import { ventasApi, errorMsg } from '../../services/ventas.api.js';
import { norm } from '../../domain/constants.js';
import { textoPosicion } from '../../domain/ofertas.js';
import { grupoSugerido, motivoNoEntra, porQueSinPromo, vendiblePorUnidad } from '../../domain/promoCantidad.js';
import { Btn, money, s } from '../ui.jsx';

const MAX_OPCIONES = 30;

/**
 * Los precios de la promo como los va a cobrar la caja (los cotiza el
 * servidor con la misma cuenta que usa al vender). Se piden un rato después de
 * dejar de tocar, no en cada tecla.
 */
export function usePreciosCantidad(productoIds, porcentaje, precio) {
  const [estado, setEstado] = useState({ precios: {}, error: '' });
  const clave = productoIds.join(',');
  useEffect(() => {
    if (!clave) { setEstado({ precios: {}, error: '' }); return undefined; }
    let vivo = true;
    const t = setTimeout(() => {
      ventasApi.preciosPromoCantidad({ productoIds: clave.split(',').map(Number), porcentaje: Number(porcentaje) || 0, precio: Number(precio) || 0 })
        .then((precios) => { if (vivo) setEstado({ precios: precios ?? {}, error: '' }); })
        .catch((e) => { if (vivo) setEstado({ precios: {}, error: errorMsg(e) }); });
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [clave, porcentaje, precio]);
  return estado;
}

const aManoDe = (f) => (f.modoPrecio ? f.modoPrecio === 'mano' : Number(f.precio) > 0);

/**
 * Lo que se guarda: a mano manda el precio (sin posición); si no, la posición
 * (sin precio). Así no queda guardado un precio «escondido» que pise al otro.
 */
export const parametrosCantidad = (f) => (aManoDe(f)
  ? { porcentaje: 0, precio: Number(f.precio) || 0 }
  : { porcentaje: Number(f.porcentaje) || 0, precio: 0 });

/** Desde cuántas unidades, y el precio: entre minorista y mayorista o a mano. */
export function CamposCantidad({ f, set }) {
  const aMano = aManoDe(f);
  return (
    <>
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label>Desde cuántas unidades <span className={s.req}>*</span></label>
          <input type="number" min="2" step="1" value={f.lleva} onChange={(e) => set({ lleva: e.target.value })} />
        </div>
        <div className={s.field}>
          <label>Precio de la promo</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Btn small variant={aMano ? 'btn-ghost' : 'btn-primary'} onClick={() => set({ modoPrecio: 'posicion', porcentaje: Number(f.porcentaje) > 0 ? f.porcentaje : '50' })}>
              Entre minorista y mayorista
            </Btn>
            <Btn small variant={aMano ? 'btn-primary' : 'btn-ghost'} onClick={() => set({ modoPrecio: 'mano' })}>
              A mano
            </Btn>
          </div>
        </div>
      </div>
      {aMano ? (
        <div className={s.field}>
          <label>Precio por unidad (final, con IVA)</label>
          <input type="number" min="0" step="1" value={f.precio} onChange={(e) => set({ precio: e.target.value })} />
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            Fijo: no se mueve si cambia el costo. Tiene que ser menor que el minorista.
          </div>
        </div>
      ) : (
        <div className={s.field}>
          <label htmlFor="promo-cantidad-pos">
            Dónde cae: <strong>{textoPosicion(Number(f.porcentaje) || 0)}</strong>
          </label>
          <input
            id="promo-cantidad-pos" type="range" min="5" max="100" step="5" value={Number(f.porcentaje) || 50}
            onChange={(e) => set({ porcentaje: e.target.value })}
            style={{ width: '100%' }}
          />
          <div className={s.hint} style={{ margin: '2px 0 0', display: 'flex', justifyContent: 'space-between' }}>
            <span>← minorista</span><span>promedio</span><span>mayorista →</span>
          </div>
          <div className={s.hint} style={{ margin: '4px 0 0' }}>
            Se recalcula solo cuando cambia el costo (como los dos precios de los que sale).
          </div>
        </div>
      )}
    </>
  );
}

/**
 * El grupo: buscador + la lista propuesta con tildes. `alcances` son los
 * tildados ({tipo:'producto', refId, nombre}); `precios` los de la promo por
 * producto, para mostrar al lado de cada uno.
 */
export function GrupoCantidad({ alcances, setAlcances, items, precios, onPrimero }) {
  const porId = useMemo(() => new Map(items.filter(vendiblePorUnidad).map((it) => [it.productoId, it])), [items]);
  /* Los que se muestran: los ya elegidos más los que el primero propone (al editar aparecen los sabores nuevos, destildados). */
  const [propuestos, setPropuestos] = useState(() => {
    const elegidos = alcances.map((a) => porId.get(a.refId)).filter(Boolean);
    return elegidos.length ? unir(elegidos, grupoSugerido(elegidos[0], items)) : [];
  });
  const [q, setQ] = useState('');
  const base = propuestos[0] ?? null;
  const tildados = new Set(alcances.map((a) => a.refId));
  const aAlcance = (it) => ({ tipo: 'producto', refId: it.productoId, nombre: it.nombre });

  const opciones = useMemo(() => {
    const n = norm(q);
    if (n.length < 2) return [];
    return items.filter((it) => !it.presentacionId && norm(it.nombre).includes(n)).slice(0, MAX_OPCIONES);
  }, [q, items]);

  const elegir = (it) => {
    setQ('');
    if (!base) {
      const grupo = [it, ...grupoSugerido(it, items)];
      setPropuestos(grupo);
      setAlcances(grupo.map(aAlcance));
      onPrimero?.(it);
      return;
    }
    if (!propuestos.some((p) => p.productoId === it.productoId)) setPropuestos([...propuestos, it]);
    if (!tildados.has(it.productoId)) setAlcances([...alcances, aAlcance(it)]);
  };
  const alternar = (it) => setAlcances(tildados.has(it.productoId)
    ? alcances.filter((a) => a.refId !== it.productoId)
    : [...alcances, aAlcance(it)]);
  const empezarDeNuevo = () => { setPropuestos([]); setAlcances([]); };

  /* Un elegido que ya no está en el catálogo de la caja (sin precio, archivado): se ve y se puede sacar. */
  const huerfanos = alcances.filter((a) => !porId.has(a.refId));

  return (
    <div className={s.field}>
      <label>Productos de la promo <span className={s.req}>*</span></label>
      {base && (
        <div style={{ border: '1px solid var(--crm-color-border)', borderRadius: 8, marginBottom: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', borderBottom: '1px solid var(--crm-color-border)', fontSize: 12.5 }}>
            <span className={s.muted}>
              {tildados.size} de {propuestos.length} · todos a {money(base.precioFinal)} en el mostrador · se suman entre sí para llegar a las unidades
            </span>
            <button type="button" className={s['btn-ghost']} style={{ padding: '3px 8px' }} onClick={empezarDeNuevo}>Empezar de nuevo</button>
          </div>
          <div style={{ maxHeight: 280, overflowY: 'auto', padding: 4 }}>
            {propuestos.map((it) => {
              const pc = precios[it.productoId];
              return (
                <label key={it.productoId} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '5px 8px', cursor: 'pointer', fontSize: 13 }}>
                  <input type="checkbox" checked={tildados.has(it.productoId)} onChange={() => alternar(it)} style={{ marginTop: 3 }} />
                  <span style={{ flex: 1 }}>
                    {it.nombre}{it.marca ? <span className={s.muted}> · {it.marca}</span> : null}
                    {tildados.has(it.productoId) && (
                      <div className={s.muted} style={{ fontSize: 12 }}>
                        {pc?.promo > 0
                          ? <>mayorista {money(pc.mayorista)} → <strong>promo {money(pc.promo)}</strong></>
                          : `la promo no le corre: ${porQueSinPromo(pc)}`}
                      </div>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
      {huerfanos.length > 0 && (
        <div className={s.hint} style={{ margin: '0 0 8px' }}>
          Fuera del catálogo de esta caja: {huerfanos.map((a) => (
            <span key={a.refId} className={s.badge} style={{ marginRight: 4 }}>
              {a.nombre}
              <button type="button" className={s['pres-remove']} style={{ marginLeft: 4 }} onClick={() => setAlcances(alcances.filter((x) => x.refId !== a.refId))}>×</button>
            </span>
          ))}
        </div>
      )}
      <input
        value={q} onChange={(e) => setQ(e.target.value)}
        placeholder={base ? 'Sumar otro producto del mismo precio…' : 'Buscá el primer producto: se proponen solos los del mismo precio y marca o proveedor…'}
      />
      {opciones.length > 0 && (
        <div style={{ marginTop: 6, border: '1px solid var(--crm-color-border)', borderRadius: 8, maxHeight: 240, overflowY: 'auto', padding: 4 }}>
          {opciones.map((it) => {
            const motivo = motivoNoEntra(it, base);
            return (
              <button
                key={it.key} type="button" disabled={!!motivo} title={motivo || undefined}
                className={s['btn-ghost']}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '5px 10px', opacity: motivo ? 0.5 : 1 }}
                onClick={() => elegir(it)}
              >
                {it.nombre} <span className={s.muted}>· {money(it.precioFinal)}{motivo ? ` · ${motivo}` : ''}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Los elegidos primero y después los propuestos que falten, sin repetir. */
function unir(primeros, otros) {
  const ya = new Set(primeros.map((x) => x.productoId));
  return [...primeros, ...otros.filter((x) => !ya.has(x.productoId))];
}
