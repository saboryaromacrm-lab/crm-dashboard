/**
 * ARREGLAR LOS RECHAZADOS DE COFFITCOST (26/12/2026, pedido del dueño: «permitime
 * poder volver a enviar o arreglar los envíos rechazados»). Por cada uno: el
 * porqué, el ingrediente de allá al que corresponde —se elige de la lista real de
 * CoffitCost— y cómo quedaría el costo. Se guarda todo junto y se vuelve a enviar.
 */
import { useMemo, useState } from 'react';
import { BuscadorOpcion } from '@shared/components/BuscadorOpcion.jsx';
import { httpClient } from '@core/services/httpClient.js';
import { useResource } from '@modules/gastos/hooks/useResource.js';
import { SE_ARREGLA_ACA, comoQueda, normNombre, sugerirNombres } from '../../domain/arreglarRechazo.js';
import { ModalShell } from '../Modal.jsx';
import { Btn, s } from '../ui.jsx';
import { cx } from '@shared/utils/classNames.js';

const NOMBRE_UNIDAD = { g: 'gramo', kg: 'kg', ml: 'ml', l: 'litro', u: 'unidad', doc: 'docena' };
const por = (u) => `por ${NOMBRE_UNIDAD[u] ?? u}`;
const precio = (n) => `$${Number(n).toLocaleString('es-AR', { maximumFractionDigits: Number(n) < 100 ? 4 : 2 })}`;

const mensajeDe = (e, si) => (e?.data?.message ? [].concat(e.data.message).join(' ') : si);

function Renglon({ f, e, motivo, nombres, cambio, onCambio, error, copiar }) {
  const comoSeManda = f.nombreCoffit || f.nombre;
  const esNombre = e.motivo === 'no_encontrados';
  const sugeridos = useMemo(() => (esNombre ? sugerirNombres(comoSeManda, nombres.libres(f.id)) : []), [esNombre, comoSeManda, nombres, f.id]);
  /* Con la unidad distinta el ingrediente de allá ya se sabe: es el del mismo nombre. */
  const alla = cambio?.alla ?? (e.motivo === 'unidad_incompatible' ? nombres.porNombre.get(normNombre(comoSeManda)) : null);
  const queda = alla ? comoQueda(f, alla, cambio?.envase) : null;
  const elegir = (x) => onCambio(x ? { alla: x } : null);
  const ponerEnvase = (v) => {
    const u = v.contenidoUnidad ?? cambio?.envase?.contenidoUnidad ?? (alla.unidad === 'doc' ? 'u' : alla.unidad);
    const texto = v.texto ?? cambio?.textoEnvase ?? '';
    onCambio({ alla, textoEnvase: texto, envase: Number(texto) > 0 ? { contenido: Number(texto), contenidoUnidad: u } : null, unidadEnvase: u });
  };
  const pideEnvase = queda && (queda.falta === 'envase' || cambio?.textoEnvase != null || (e.motivo === 'unidad_incompatible' && ['u', 'doc'].includes(alla.unidad)));
  const opcionesEnvase = !alla ? [] : ['g', 'kg'].includes(alla.unidad) ? ['g', 'kg'] : ['ml', 'l'].includes(alla.unidad) ? ['ml', 'l'] : ['u'];

  return (
    <div className={s.card} style={{ padding: 12, display: 'grid', gap: 8 }}>
      <div>
        <strong>{f.nombre}</strong>
        <div className={s.hint} style={{ margin: 0 }}>
          <span style={{ color: 'var(--crm-color-danger)', fontWeight: 600 }}>{motivo.titulo}.</span> Se manda como «{comoSeManda}».
        </div>
      </div>

      {!SE_ARREGLA_ACA.has(e.motivo) && (
        <div className={s.hint} style={{ margin: 0 }}>{motivo.por(e.datos ?? {}, e)} {motivo.hacer}</div>
      )}

      {esNombre && (nombres.ok ? (
        <>
          {sugeridos.length > 0 && !cambio && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className={s.hint} style={{ margin: 0 }}>¿Es alguno de estos?</span>
              {sugeridos.map((x) => (
                <Btn key={x.id ?? x.nombre} small onClick={() => elegir(x)}>{x.nombre}{x.costo > 0 ? ` · ${precio(x.costo)} ${por(x.unidad)}` : ''}</Btn>
              ))}
            </div>
          )}
          <BuscadorOpcion
            ariaLabel={`Ingrediente de CoffitCost para ${f.nombre}`} style={{ width: '100%' }}
            opciones={nombres.libres(f.id).map((x) => ({ id: x.nombre, nombre: x.nombre }))}
            value={cambio?.alla?.nombre ?? ''} onChange={(v) => elegir(nombres.porNombre.get(normNombre(v)))}
            todos="Buscar el ingrediente de CoffitCost…" placeholder="Escribí cómo se llama allá…"
          />
          {!cambio && (
            <div className={s.hint} style={{ margin: 0 }}>
              ¿No está? Crealo en CoffitCost con este nombre y volvé a enviar: <Btn small onClick={() => copiar(comoSeManda)}>Copiar «{comoSeManda}»</Btn>
            </div>
          )}
        </>
      ) : (
        <input
          aria-label={`Nombre en CoffitCost de ${f.nombre}`} maxLength={120} placeholder="El nombre exacto de CoffitCost"
          value={cambio?.alla?.nombre ?? ''} onChange={(ev) => elegir(ev.target.value ? { nombre: ev.target.value, unidad: '', costo: null } : null)}
        />
      ))}

      {e.motivo === 'unidad_incompatible' && !alla && (
        <div className={s.hint} style={{ margin: 0 }}>{motivo.por(e.datos ?? {}, e)} {motivo.hacer}</div>
      )}

      {pideEnvase && queda.falta !== 'granel' && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{opcionesEnvase[0] === 'u' ? '¿Cuántas unidades trae cada envase?' : '¿Cuánto trae cada envase?'}</span>
          <input
            type="number" min="0" step="any" style={{ width: 100 }} aria-label={`Contenido de ${f.nombre}`}
            value={cambio?.textoEnvase ?? ''} placeholder={opcionesEnvase[0] === 'u' ? '1' : 'ej. 500'} onChange={(ev) => ponerEnvase({ texto: ev.target.value })}
          />
          {opcionesEnvase.length > 1 && (
            <select aria-label={`Medida de ${f.nombre}`} value={cambio?.unidadEnvase ?? opcionesEnvase[0]} onChange={(ev) => ponerEnvase({ contenidoUnidad: ev.target.value })}>
              {opcionesEnvase.map((u) => <option key={u} value={u}>{u === 'l' ? 'L' : u}</option>)}
            </select>
          )}
        </label>
      )}

      {queda && alla.unidad && (
        <div className={cx(s.callout, queda.raro || queda.falta ? s.warn : s.info)} style={{ margin: 0 }}>
          {queda.falta === 'granel' && <>Allá se mide {por(alla.unidad)} y este producto se compra por kg: no se puede pasar. Cambiá la unidad en CoffitCost o elegí otro.</>}
          {queda.falta === 'envase' && <>Allá se mide {por(alla.unidad)}: falta decir cuánto trae cada envase.</>}
          {queda.costo != null && (
            <>
              «{alla.nombre}» va a recibir <strong>{precio(queda.costo)} {por(alla.unidad)}</strong>
              {alla.costo > 0 ? <> (hoy allá está en {precio(alla.costo)}).</> : '.'}
              {queda.raro && <> <strong>Es muy distinto al de hoy:</strong> fijate que sea el mismo producto y que el envase esté bien.</>}
            </>
          )}
        </div>
      )}
      {error && <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>{error}</div>}
    </div>
  );
}

/**
 * `ids`: los ingredientes que se abrieron. `ingredientes` y `estadoDe` son los de la
 * pantalla, así que después de enviar se ve cuáles quedaron. `enviar()` manda la lista
 * y devuelve el estado nuevo de cada ingrediente (Map id → estado).
 */
export function ArreglarRechazosModal({ ids, ingredientes, estadoDe, motivoDe, enviar, recargar, onClose, toast }) {
  const { data: lista, loading } = useResource('coffitcost-nombres', () => httpClient.get('/cafeteria/ingredientes/coffitcost/nombres'));
  const [cambios, setCambios] = useState({});
  const [errores, setErrores] = useState({});
  const [trabajando, setTrabajando] = useState(false);

  const filas = ids.map((id) => ({ f: ingredientes.find((x) => x.id === id), e: estadoDe.get(id) }))
    .filter(({ f, e }) => f && e?.estado === 'rechazado')
    .sort((a, b) => SE_ARREGLA_ACA.has(b.e.motivo) - SE_ARREGLA_ACA.has(a.e.motivo) || a.f.nombre.localeCompare(b.f.nombre, 'es'));

  const nombres = useMemo(() => {
    const todos = lista?.ingredientes ?? [];
    const usadoPor = new Map(ingredientes.map((f) => [normNombre(f.nombreCoffit || f.nombre), f.id]));
    return {
      ok: !!lista?.ok,
      porNombre: new Map(todos.map((x) => [normNombre(x.nombre), x])),
      /* Los que ya reciben el costo de otro ingrediente no se ofrecen: dos costos se pisarían. */
      libres: (id) => todos.filter((x) => [undefined, id].includes(usadoPor.get(normNombre(x.nombre)))),
    };
  }, [lista, ingredientes]);

  /* Lo que se va a guardar: lo elegido a mano, y las unidades distintas que se acomodan solas. */
  const listos = filas.map(({ f, e }) => {
    const c = cambios[f.id];
    const alla = c?.alla ?? (e.motivo === 'unidad_incompatible' ? nombres.porNombre.get(normNombre(f.nombreCoffit || f.nombre)) : null);
    const q = alla ? comoQueda(f, alla, c?.envase) : null;
    return q && !q.falta ? { f, cambios: q.cambios } : null;
  }).filter(Boolean);
  const incompletos = filas.filter(({ f }) => cambios[f.id] && !listos.some((x) => x.f.id === f.id)).length;

  const copiar = (t) => navigator.clipboard.writeText(t).then(() => toast('Nombre copiado.', 'ok'), () => toast('No se pudo copiar.', 'err'));

  const guardarYEnviar = async () => {
    if (trabajando) return;
    setTrabajando(true);
    const mal = {};
    const guardados = [];
    for (const { f, cambios: c } of listos) {
      try {
        await httpClient.patch(`/cafeteria/ingredientes/${f.id}`, c);
        guardados.push(f.id);
      } catch (er) { mal[f.id] = mensajeDe(er, 'No se pudo guardar.'); }
    }
    setErrores(mal);
    setCambios((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !guardados.includes(Number(id)))));
    try {
      const estados = await enviar();
      const mirados = guardados.length ? guardados : filas.map(({ f }) => f.id);
      const siguen = mirados.filter((id) => estados.get(id)?.estado === 'rechazado').length;
      const tomados = mirados.length - siguen;
      toast(
        siguen ? `CoffitCost tomó ${tomados} y sigue rechazando ${siguen}.` : tomados === 1 ? 'CoffitCost tomó el costo.' : `CoffitCost tomó los ${tomados} costos.`,
        siguen ? 'err' : 'ok',
      );
      const quedan = ids.some((id) => estados.get(id)?.estado === 'rechazado');
      if (!quedan && !Object.keys(mal).length) onClose();
    } catch (er) {
      toast(`${guardados.length ? 'Los cambios quedaron guardados, pero no se pudo enviar. ' : ''}${mensajeDe(er, 'No se pudo enviar.')}`, 'err');
      recargar();
    } finally { setTrabajando(false); }
  };

  return (
    <ModalShell
      title={ids.length === 1 ? 'Arreglar el rechazado' : `Arreglar los rechazados (${filas.length})`}
      subtitle="Elegí a qué ingrediente de CoffitCost corresponde cada uno. Podés hacer algunos y seguir después."
      size="md" onClose={onClose}
      footer={[
        { texto: 'Cerrar', clase: 'btn-ghost', onClick: onClose, disabled: trabajando },
        {
          texto: trabajando ? 'Enviando…' : listos.length ? `Guardar ${listos.length} y enviar` : 'Volver a enviar sin cambios',
          clase: 'btn-primary', onClick: guardarYEnviar, disabled: trabajando || loading || incompletos > 0,
        },
      ]}
    >
      {loading && !lista ? <div className={s['empty-state']}>Buscando los ingredientes de CoffitCost…</div> : (
        <>
          {!nombres.ok && (
            <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
              No se pudo traer la lista de CoffitCost: {lista?.motivo ?? 'no contestó.'} Podés escribir el nombre exacto a mano.
            </div>
          )}
          {!filas.length && <div className={s['empty-state']}>No queda ninguno rechazado.</div>}
          {filas.map(({ f, e }) => (
            <Renglon
              key={f.id} f={f} e={e} motivo={motivoDe(e)} nombres={nombres} copiar={copiar}
              cambio={cambios[f.id]} error={errores[f.id]}
              onCambio={(c) => setCambios((m) => { const n = { ...m }; if (c) n[f.id] = c; else delete n[f.id]; return n; })}
            />
          ))}
          {incompletos > 0 && <div className={s.hint} style={{ margin: 0 }}>Hay {incompletos} sin completar: poné lo que trae el envase o sacale lo elegido.</div>}
        </>
      )}
    </ModalShell>
  );
}
