/**
 * ALMACÉN › COFFIT › INGREDIENTES (0140, 6/10/2026, pedido del dueño)
 * ============================================================================
 * Los productos que Coffit usa como ingrediente con su costo POR UNIDAD DE
 * MEDIDA (por kg, 100 g, litro…), para costear recetas. Se configura UNA vez
 * lo que trae el envase; el costo lo calcula el servidor del último
 * comprobante con precio real (factura con IVA, remito sin IVA, saltando los
 * precios «a confirmar» como las hormas a $0,10), así se actualiza solo.
 *
 * COFFITCOST (0141, 7/10/2026): los costos viajan a la app de recetas con el
 * nombre que tiene ahí cada ingrediente; solos cuando cambia alguno, o con
 * «Enviar ahora». El recuadro de arriba dice cómo salió el último envío.
 */
import { BuscadorOpcion } from '@shared/components/BuscadorOpcion.jsx';
import { useMemo, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { httpClient } from '@core/services/httpClient.js';
import { useProductos } from '../context/ProductosContext.jsx';
import { useResource } from '@modules/gastos/hooks/useResource.js';
import { money, num, fmtFecha } from '../domain/format.js';
import { kgPorUnidadDe } from '../domain/alPeso.js';
import { SE_ARREGLA_ACA, normNombre, sugerirNombres } from '../domain/arreglarRechazo.js';
import { compararIngredientes, convertirCosto } from '../domain/costoIngrediente.js';
import { ArreglarRechazosModal } from '../components/modals/ArreglarRechazosModal.jsx';
import { BuscadorCatalogo } from '../components/modals/CafeteriaModals.jsx';
import { ModalShell } from '../components/Modal.jsx';
import { Table, Btn, Pill, s } from '../components/ui.jsx';
import { horaAr } from '@shared/utils/hora.js';

const ETIQUETA_COSTO = { kg: 'kg', g: 'g', '100g': '100 g', l: 'litro', ml: 'ml', '100ml': '100 ml', u: 'unidad', doc: 'docena' };
const OPC_MASA = [['kg', 'por kg'], ['100g', 'por 100 g'], ['g', 'por gramo']];
const OPC_VOLUMEN = [['l', 'por litro'], ['100ml', 'por 100 ml'], ['ml', 'por ml']];
const TIPO_DOC = { factura: 'Factura', liquidacion: 'Liquidación', remito: 'Remito' };
const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const nroDoc = (c) => `${TIPO_DOC[c.tipo] ?? c.tipo}${c.tipo === 'remito' ? '' : ` ${c.letra}`} ${c.numero}`;
const fmtContenido = (n, u) => `${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 3 })} ${u === 'l' ? 'L' : u === 'u' ? 'unid.' : u}`;

/** Las opciones de «costo por» que tienen sentido para ese producto y ese contenido. */
/** El valor del filtro para los ingredientes sin ninguna compra con precio. */
const SIN_COMPRA = '__sin_compra__';

function opcionesCosto(tipo, contenidoUnidad) {
  if (tipo === 'granel') return OPC_MASA;
  /* El envase trae UNIDADES (el maple de 30 huevos): el costo va por unidad o por docena. */
  if (contenidoUnidad === 'u') return [['u', 'por unidad'], ['doc', 'por docena']];
  const liquido = contenidoUnidad === 'ml' || contenidoUnidad === 'l';
  return [...(liquido ? OPC_VOLUMEN : OPC_MASA), ['u', 'por unidad (sin convertir)'], ['doc', 'por docena']];
}

function FormIngrediente({ store, inicial, onListo, onCancelar, toast }) {
  const [prod, setProd] = useState(() => (inicial ? { id: inicial.productoId, nombre: inicial.nombre, tipo: inicial.tipo } : null));
  const [contenido, setContenido] = useState(inicial?.contenido != null ? String(inicial.contenido) : '');
  const [contUnidad, setContUnidad] = useState(inicial?.contenidoUnidad ?? 'g');
  const [unidadCosto, setUnidadCosto] = useState(inicial?.unidadCosto ?? 'kg');
  const [nota, setNota] = useState(inicial?.nota ?? '');
  /* El nombre EN CoffitCost: tiene que coincidir con el de allá (sin importar mayúsculas ni tildes). */
  const [nombreCoffit, setNombreCoffit] = useState(inicial?.nombreCoffit ?? '');
  /* La lista de allá, para avisar ANTES de guardar si ese nombre no existe (26/12/2026, caso bondiola). */
  const { data: deAlla } = useResource('coffitcost-nombres', () => httpClient.get('/cafeteria/ingredientes/coffitcost/nombres'));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const seManda = nombreCoffit.trim() || prod?.nombre || '';
  const noExisteAlla = !!deAlla?.ok && !!seManda && !deAlla.ingredientes.some((x) => normNombre(x.nombre) === normNombre(seManda));
  const parecidos = noExisteAlla ? sugerirNombres(seManda, deAlla.ingredientes) : [];
  const granel = prod?.tipo === 'granel';
  const opciones = opcionesCosto(prod?.tipo, contUnidad);
  /* Si cambia la unidad del contenido (g ↔ ml), la del costo tiene que acompañar. */
  const unidadValida = opciones.some(([k]) => k === unidadCosto) ? unidadCosto : opciones[0][0];

  const guardar = async () => {
    setError('');
    if (!prod) { setError('Elegí el producto.'); return; }
    if (!granel && contUnidad === 'u' && !(Number(contenido) > 0)) { setError('Poné cuántas unidades trae el envase (por ejemplo 30 en un maple de huevos).'); return; }
    if (!granel && unidadValida !== 'u' && unidadValida !== 'doc' && !(Number(contenido) > 0)) { setError('Poné cuánto trae el envase (por ejemplo 200 g o 1 L).'); return; }
    if (guardando) return;
    setGuardando(true);
    try {
      const cuerpo = {
        contenido: granel ? undefined : (contenido === '' ? null : Number(contenido)),
        contenidoUnidad: contUnidad, unidadCosto: unidadValida, nota: nota.trim(), nombreCoffit: nombreCoffit.trim(),
      };
      if (inicial) await httpClient.patch(`/cafeteria/ingredientes/${inicial.id}`, cuerpo);
      else await httpClient.post('/cafeteria/ingredientes', { productoId: prod.id, ...cuerpo });
      toast(inicial ? 'Guardado. El costo sale solo a CoffitCost en los próximos 15 minutos, o ya con «Enviar ahora».' : `«${prod.nombre}» agregado a los ingredientes.`, 'ok');
      onListo();
    } catch (e) {
      setError(e?.data?.message ? [].concat(e.data.message).join(' ') : 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <ModalShell
      title={inicial ? `Editar «${inicial.nombre}»` : 'Agregar un ingrediente'} size="md" onClose={onCancelar}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: onCancelar, disabled: guardando },
        { texto: guardando ? 'Guardando…' : 'Guardar', clase: 'btn-primary', onClick: guardar, disabled: guardando || !prod },
      ]}
    >
      {!inicial && (
        prod
          ? <div>Producto: <strong>{prod.nombre}</strong>{granel && <span className={s.muted}> · a granel</span>} <Btn small onClick={() => setProd(null)}>Cambiar</Btn></div>
          : <BuscadorCatalogo store={store} onElegir={(p) => setProd(p)} autoFocus />
      )}
      {prod && (
        <div className={s['form-grid']}>
          {granel ? (
            <div className={s.field}>
              <label>Contenido</label>
              <div className={s.hint} style={{ margin: 0 }}>A granel: el costo ya viene por kg, no hace falta el envase.</div>
            </div>
          ) : (
            <div className={s.field}>
              <label>Qué trae el envase</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" min="0" step="any" value={contenido} onChange={(e) => setContenido(e.target.value)} placeholder="200" style={{ width: 110 }} aria-label="Contenido del envase" />
                <select value={contUnidad} onChange={(e) => setContUnidad(e.target.value)} aria-label="Unidad del contenido">
                  <option value="g">g</option><option value="kg">kg</option><option value="ml">ml</option><option value="l">L</option>
                  <option value="u">unidades</option>
                </select>
              </div>
              {contUnidad === 'u' && Number(contenido) > 0 && (
                <div className={s.hint} style={{ margin: '4px 0 0' }}>
                  El costo se divide por {Number(contenido).toLocaleString('es-AR')}: a CoffitCost va lo que sale cada unidad.
                </div>
              )}
            </div>
          )}
          <div className={s.field}>
            <label>Costo</label>
            <select value={unidadValida} onChange={(e) => setUnidadCosto(e.target.value)} aria-label="Unidad del costo">
              {opciones.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className={s.field}>
            <label>Nombre en CoffitCost</label>
            <input value={nombreCoffit} maxLength={120} onChange={(e) => setNombreCoffit(e.target.value)} placeholder={prod.nombre} aria-label="Nombre en CoffitCost" list="nombres-coffitcost" />
            <datalist id="nombres-coffitcost">{(deAlla?.ingredientes ?? []).map((x) => <option key={x.id ?? x.nombre} value={x.nombre} />)}</datalist>
            {noExisteAlla && (
              <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className={s.hint} style={{ margin: 0, color: 'var(--crm-color-danger)', fontWeight: 600 }}>
                  En CoffitCost no hay ninguno con ese nombre{parecidos.length ? '. ¿Es alguno de estos?' : ': lo va a rechazar.'}
                </span>
                {parecidos.map((x) => <Btn key={x.id ?? x.nombre} small onClick={() => setNombreCoffit(x.nombre)}>{x.nombre}</Btn>)}
              </div>
            )}
            <div className={s.hint} style={{ margin: '4px 0 0' }}>Igual que en CoffitCost (por ejemplo «Manteca»). Vacío = el nombre del producto.</div>
          </div>
          <div className={s.field}>
            <label>Nota</label>
            <input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} placeholder="Opcional (por ejemplo: para la masa de las medialunas)" />
          </div>
        </div>
      )}
      {prod && inicial?.costoBase > 0 && (() => {
        const va = convertirCosto(inicial.costoBase, prod.tipo, { contenido: Number(contenido) || null, contenidoUnidad: contUnidad, unidadCosto: unidadValida }, inicial.kgPorUnidad);
        /* EL HUEVO, NO EL MAPLE (15/12/2026): si la compra ya vino por unidad suelta en bultos
         * de N y acá se pone «N unidades», se dividiría dos veces. */
        const yaPorUnidad = !granel && contUnidad === 'u' && Number(inicial.ultimoPorBulto) > 1
          && Number(inicial.ultimoPorBulto) === Number(contenido);
        /* EL LOMO DE PALADINI (16/12/2026): 3 piezas por 3,7 kg y el envase en 3.700 g → el
         * precio de UNA pieza dividido por el peso de las TRES. Con los kilos del papel se usa
         * el peso real; sin ellos, el envase tiene que ser lo que pesa UNA. */
        const alPesoDeLaCompra = !granel && ['g', 'kg', '100g'].includes(unidadValida);
        const pesoFactura = alPesoDeLaCompra && Number(inicial.kgPorUnidad) > 0 ? Number(inicial.kgPorUnidad) : 0;
        /* Solo piezas de 1 kg o más cuyo nombre no dice el peso: la manteca de 200 g o la
         * «Harina x 25 kg» no avisan aunque se compren de a muchas. */
        const gramosEnvase = (Number(contenido) || 0) * (contUnidad === 'kg' ? 1000 : contUnidad === 'g' ? 1 : 0);
        const variasSinKilos = alPesoDeLaCompra && !pesoFactura && gramosEnvase >= 1000
          && kgPorUnidadDe(prod.nombre) == null && Number(inicial.ultimaCantidad) > 1;
        return (
          <>
            <div className={cx(s.callout)} style={{ margin: 0 }}>
              Última compra: <strong>{money(inicial.costoBase)}</strong> {granel ? 'por kg' : 'por unidad del producto'}
              {inicial.percPct || inicial.fletePct
                ? <> (con {[inicial.percPct ? `percepciones ${num(inicial.percPct, 2)}%` : null, inicial.fletePct ? `flete ${num(inicial.fletePct, 2)}%` : null].filter(Boolean).join(' y ')}{inicial.fletePct ? `; sin flete ${money(inicial.costoSinFlete)}` : ''})</>
                : null}
              {inicial.ultimaCantidad ? <> ({Number(inicial.ultimaCantidad).toLocaleString('es-AR')} u{inicial.ultimoPorBulto ? `, en bultos de ${inicial.ultimoPorBulto}` : ''})</> : null}.
              {' '}A CoffitCost va: <strong>{va != null ? `${money(va)} por ${ETIQUETA_COSTO[unidadValida] ?? unidadValida}` : '— (falta lo que trae el envase)'}</strong>.
              {pesoFactura > 0 && (
                <> Cada unidad pesó <strong>{pesoFactura.toLocaleString('es-AR', { maximumFractionDigits: 3 })} kg</strong> según los kilos de la factura: se usa ese peso, no el del envase.</>
              )}
            </div>
            {variasSinKilos && (
              <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
                Ojo: la última factura trajo <strong>{Number(inicial.ultimaCantidad).toLocaleString('es-AR')} unidades</strong> y no tiene los kilos.
                {' '}«Qué trae el envase» tiene que ser lo que pesa <strong>UNA</strong>, no todo el renglón.
                {' '}Si pesan distinto cada vez (fiambres, hormas), cargá los <strong>kilos del papel</strong> en el renglón de la factura y se usa el peso real.
              </div>
            )}
            {yaPorUnidad && (
              <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
                Ojo: este producto ya se compra <strong>por unidad suelta</strong> ({Number(inicial.ultimaCantidad).toLocaleString('es-AR')} u en bultos de {inicial.ultimoPorBulto}):
                los {money(inicial.costoBase)} ya son lo que sale <strong>cada una</strong>. Si ponés «{contenido} unidades» se divide otra vez y manda {money(va)}.
                Dejá el envase en <strong>1 unidad</strong> y el costo «por unidad».
              </div>
            )}
          </>
        );
      })()}
      {error && <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>{error}</div>}
    </ModalShell>
  );
}

/** Cómo va el envío a CoffitCost: si está configurado, el último envío y el botón «Enviar ahora». */
function EstadoCoffitcost({ version, onEnviado, toast }) {
  const { data: e, reload } = useResource(`coffitcost:${version}`, () => httpClient.get('/cafeteria/ingredientes/coffitcost'));
  const [enviando, setEnviando] = useState(false);
  if (!e) return null;
  const ultimo = e.envios?.[0];
  const enviar = async () => {
    if (enviando) return;
    setEnviando(true);
    try {
      const r = await httpClient.post('/cafeteria/ingredientes/coffitcost/enviar');
      toast(r.ok ? `${r.referencia}: ${r.cantidad} costos enviados a CoffitCost.` : `${r.referencia}: CoffitCost contestó con error (${r.estadoHttp ?? 'sin respuesta'}).`, r.ok ? 'ok' : 'err');
      reload(); onEnviado?.();
    } catch (er) {
      toast(er?.data?.message ? [].concat(er.data.message).join(' ') : 'No se pudo enviar.', 'err');
    } finally { setEnviando(false); }
  };
  const resumen = (txt) => { try { const d = JSON.parse(txt); return typeof d === 'object' ? JSON.stringify(d) : String(txt); } catch { return String(txt || ''); } };
  return (
    <div className={cx(s.callout, !e.configurado || (ultimo && !ultimo.ok) ? s.warn : s.info)} style={{ margin: 0, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 320px' }}>
        <strong>CoffitCost</strong>{' '}
        {!e.configurado ? (
          <>— falta la <strong>clave</strong> en el servidor (variable <code>COFFITCOST_API_KEY</code> en Dokploy). Hasta que esté, no se manda nada.</>
        ) : ultimo ? (
          <>
            — último envío <strong>{ultimo.referencia || '—'}</strong> el {fmtFecha(ultimo.fecha)} {horaAr(ultimo.fecha)}
            {' · '}{ultimo.cantidad} costos · {ultimo.origen === 'automatico' ? 'automático' : 'a mano'} · {ultimo.ok ? <strong>salió bien</strong> : <strong>falló</strong>}
            {!ultimo.ok && <div className={s.hint} style={{ margin: '2px 0 0' }}>{ultimo.estadoHttp ? `CoffitCost contestó ${ultimo.estadoHttp}: ` : ''}{resumen(ultimo.respuesta).slice(0, 220)}</div>}
            {ultimo.ok && ultimo.respuesta && <div className={s.hint} style={{ margin: '2px 0 0' }}>Respuesta: {resumen(ultimo.respuesta).slice(0, 220)}</div>}
          </>
        ) : <>— todavía no se mandó nada.</>}
        <div className={s.hint} style={{ margin: '2px 0 0' }}>
          {e.paraMandar} ingrediente{e.paraMandar === 1 ? '' : 's'} con costo para mandar{e.sinCosto ? ` · ${e.sinCosto} sin costo (no se mandan)` : ''}.
          {e.configurado && (e.cambiosSinMandar ? ' Hay costos nuevos sin mandar: salen solos en los próximos 15 minutos.' : ' CoffitCost tiene los costos al día.')}
        </div>
      </div>
      {e.configurado && <Btn small variant="btn-primary" onClick={enviar} disabled={enviando || !e.paraMandar}>{enviando ? 'Enviando…' : 'Enviar ahora'}</Btn>}
    </div>
  );
}

/*
 * RECHAZADOS POR COFFITCOST (15/12/2026, pedido del dueño): lo que se mandó y
 * CoffitCost no usó, con el motivo que dio y qué hacer.
 *
 * FILA POR FILA (22/12/2026, pedido del dueño: «me sale como que se enviaron
 * y se actualizaron, pero esos ingredientes no los tengo en Coffit»): el
 * recuadro de arriba es un resumen del último envío con botones que filtran,
 * y cada ingrediente dice en su columna «En CoffitCost» qué pasó con él.
 */
const MOTIVO = {
  no_encontrados: {
    titulo: 'No existe en CoffitCost',
    por: () => 'Allá no hay ningún ingrediente con ese nombre: el costo no llegó a ninguna receta.',
    hacer: 'Si Coffit lo usa: «Arreglar» y elegí cuál es allá. Si no lo usa: «Quitar».',
  },
  unidad_incompatible: {
    titulo: 'Unidad distinta',
    por: (d) => `Mandamos el costo por ${d.unidad_enviada ?? '?'} y allá el ingrediente se mide en ${d.unidad_ingrediente ?? '?'}.`,
    hacer: 'Tocá «Arreglar»: el costo pasa a la unidad de allá.',
  },
  ambiguos: {
    titulo: 'Nombre repetido allá',
    por: () => 'En CoffitCost hay más de un ingrediente con ese nombre y no sabe a cuál ponérselo.',
    hacer: 'Dejá uno solo con ese nombre en CoffitCost, o usá un nombre más preciso.',
  },
  mas_viejos: {
    titulo: 'Allá tiene uno más nuevo',
    por: () => 'CoffitCost ya tiene un costo con fecha más nueva que el que mandamos, y no lo pisa.',
    hacer: 'Mirá en CoffitCost quién cargó ese costo y si está bien.',
  },
  invalidos: {
    titulo: 'Dato inválido',
    por: () => 'CoffitCost dice que el costo o la unidad que mandamos no son válidos.',
    hacer: 'Revisá el costo convertido del ingrediente (que no sea 0 ni absurdo).',
  },
  otro: {
    titulo: 'No lo tomó',
    por: (d, x) => `CoffitCost lo puso en «${String(x.clave).replace(/_/g, ' ')}».`,
    hacer: 'Consultalo con quien maneja CoffitCost.',
  },
};
/* Las listas de CoffitCost que no son de las conocidas, con su explicación (22/12/2026). */
const MOTIVO_CLAVE = {
  con_factura: {
    titulo: 'Allá manda su factura',
    por: () => 'CoffitCost tiene para este ingrediente un costo sacado de una factura cargada allá, y no lo pisa con el nuestro.',
    hacer: 'Si el costo bueno es el nuestro, sacale esa factura en CoffitCost. Si es el de allá, no hace falta nada.',
  },
  variacion_grande: {
    titulo: 'Cambio muy grande',
    por: (d) => `El costo pasaría de ${fmtPrecio(d.costo_anterior)} a ${fmtPrecio(d.costo_nuevo)}${d.unidad ? ` /${d.unidad}` : ''}, y CoffitCost no toma solo un salto así.`,
    hacer: 'Fijate en «Editar» que el envase esté bien. Si el costo es correcto, cargalo a mano en CoffitCost.',
  },
};
const motivoDe = (x) => MOTIVO_CLAVE[x.clave] ?? MOTIVO[x.motivo] ?? MOTIVO.otro;

/** Qué pasó con cada ingrediente en el último envío: etiqueta, color y el nombre del filtro. */
const ESTADO = {
  rechazado: { label: '✗ Rechazado', pill: 'est-cancelada', filtro: 'Rechazados' },
  actualizado: { label: '✓ Actualizado', pill: 'est-recibida', filtro: 'Actualizados' },
  igual: { label: '= Ya estaba igual', pill: null, filtro: 'Ya estaban igual' },
  sin_mandar: { label: 'Sin mandar todavía', pill: 'est-pendiente', filtro: 'Sin mandar todavía' },
  sin_costo: { label: 'No se manda', pill: null, filtro: 'Sin costo (no se mandan)' },
};
const ORDEN_ESTADOS = ['rechazado', 'actualizado', 'igual', 'sin_mandar', 'sin_costo'];
const fmtPrecio = (n) => (n == null ? '—' : `$${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 4 })}`);

/** El resumen del último envío: cuántos de cada cosa, y cada número filtra la lista de abajo. */
function ResumenEnvio({ r, cuenta, filtro, setFiltro, onArreglar }) {
  if (!r || !r.envio) return null;
  const huerfanos = (r.rechazados ?? []).filter((x) => !x.ingrediente);
  return (
    <div className={cx(s.card)} style={{ padding: 14, display: 'grid', gap: 10, borderColor: cuenta.rechazado ? 'var(--crm-color-danger)' : undefined }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 15 }}>Qué pasó en el último envío a CoffitCost</strong>
        <span className={s.hint} style={{ margin: 0 }}>{r.envio.referencia} del {fmtFecha(r.envio.fecha)} {horaAr(r.envio.fecha)}</span>
        {cuenta.rechazado > 0 && (
          <div style={{ marginLeft: 'auto' }}><Btn small variant="btn-primary" onClick={onArreglar}>Arreglar los rechazados</Btn></div>
        )}
      </div>
      {!r.leida ? (
        <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
          {r.motivo === 'cortada'
            ? 'La respuesta de ese envío quedó guardada cortada (antes se guardaba solo el principio). Tocá «Enviar ahora» arriba y acá aparece el detalle completo.'
            : 'CoffitCost no devolvió el detalle en ese envío. Tocá «Enviar ahora» arriba para volver a pedirlo.'}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ORDEN_ESTADOS.filter((k) => cuenta[k] > 0).map((k) => (
              <Btn
                key={k} small variant={filtro === k ? 'btn-primary' : 'btn-ghost'}
                onClick={() => setFiltro(filtro === k ? '' : k)}
                title={filtro === k ? 'Ver todos otra vez' : `Ver solo: ${ESTADO[k].filtro.toLowerCase()}`}
              >
                <span style={k === 'rechazado' && filtro !== k ? { color: 'var(--crm-color-danger)', fontWeight: 700 } : undefined}>
                  {ESTADO[k].filtro} · {cuenta[k]}
                </span>
              </Btn>
            ))}
          </div>
          <div className={s.hint} style={{ margin: 0 }}>
            <strong>Rechazado</strong> = CoffitCost recibió el costo y no lo usó (en la lista dice por qué). <strong>Actualizado</strong> = cambió el costo allá.
            {' '}<strong>Ya estaba igual</strong> = allá tenía ese mismo costo. Tocá un número para ver solo esos.
          </div>
          {huerfanos.length > 0 && (
            <div className={s.hint} style={{ margin: 0 }}>
              Además rechazó {huerfanos.length === 1 ? 'uno que ya no está' : `${huerfanos.length} que ya no están`} en la lista (o le cambiaron el nombre):{' '}
              {huerfanos.map((x) => `${x.nombre} (${motivoDe(x).titulo.toLowerCase()})`).join(' · ')}.
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** La celda «En CoffitCost» de un ingrediente: qué pasó con él y con qué nombre se manda. */
function CeldaCoffitcost({ f, e }) {
  const como = <div className={s.hint} style={{ margin: '2px 0 0' }}>se manda como «{f.nombreCoffit || f.nombre}»</div>;
  if (!e) return como;
  const est = ESTADO[e.estado];
  const pill = <Pill pill={est.pill} label={est.label} />;
  if (e.estado === 'rechazado') {
    const m = motivoDe(e);
    return (
      <>
        {pill}
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--crm-color-danger)', marginTop: 3 }}>{m.titulo}</div>
        <div style={{ fontSize: 12.5 }}>{m.por(e.datos ?? {}, e)}</div>
        <div className={s.hint} style={{ margin: '2px 0 0' }}>Qué hacer: {m.hacer}</div>
        {e.vecesSeguidas > 1 && <div className={s.hint} style={{ margin: '2px 0 0' }}>Pasa hace {e.vecesSeguidas} envíos (desde el {fmtFecha(e.desde?.fecha)}).</div>}
        {como}
      </>
    );
  }
  return (
    <>
      {pill}
      {e.estado === 'actualizado' && (
        <div style={{ fontSize: 12.5, marginTop: 3 }}>{fmtPrecio(e.costoAnterior)} → <strong>{fmtPrecio(e.costoNuevo)}</strong>{e.unidad ? ` /${e.unidad}` : ''}</div>
      )}
      {e.estado === 'sin_mandar' && <div className={s.hint} style={{ margin: '2px 0 0' }}>Se agregó o se renombró después del último envío: sale solo en unos minutos.</div>}
      {e.estado === 'sin_costo' && <div className={s.hint} style={{ margin: '2px 0 0' }}>Sin costo todavía: no hay nada para mandar.</div>}
      {como}
    </>
  );
}

const POR = { kg: 'por kg', l: 'por litro', u: 'por unidad' };
const diasDesde = (fecha) => Math.floor((Date.now() - Date.parse(fecha)) / 86400000);
/** Más de dos meses: ese precio puede haber cambiado, y se avisa al compararlo. */
const DIAS_PRECIO_VIEJO = 60;

/**
 * COMPARAR PRECIOS (23/12/2026, pedido de Lucas: «comparar los precios de quesos
 * pategras que vienen de La Serenísima, de Santa Ana y de otro más; un buscador
 * de ingredientes y poder marcarlos»). Se tildan en la lista y acá quedan uno al
 * lado del otro, a la misma unidad, del más barato al más caro.
 */
function ComparadorIngredientes({ marcados, onQuitar, onLimpiar }) {
  const { grupos, sinDato } = useMemo(() => compararIngredientes(marcados), [marcados]);
  const comparables = grupos.reduce((a, g) => a + g.filas.length, 0);
  return (
    <div className={cx(s.card)} style={{ padding: 14, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 16 }}>Comparar precios ({marcados.length})</strong>
        <span className={s.hint} style={{ margin: 0 }}>
          El costo real de la última compra de cada uno: con IVA, percepciones y flete, igual que va a CoffitCost.
        </span>
        <div style={{ marginLeft: 'auto' }}><Btn small onClick={onLimpiar}>Dejar de comparar</Btn></div>
      </div>
      {comparables < 2 && (
        <div className={s.hint} style={{ margin: 0 }}>
          Tildá otro en la lista de abajo para compararlo. Por ejemplo: buscá «pategras» y tildá los que quieras.
        </div>
      )}
      {grupos.length > 1 && (
        <div className={s.hint} style={{ margin: 0 }}>Van separados: no se puede comparar un precio por kg con uno por litro o por unidad.</div>
      )}
      {grupos.map((g) => {
        const barato = g.filas[0];
        const caro = g.filas[g.filas.length - 1];
        return (
          <div key={g.unidad} style={{ display: 'grid', gap: 6 }}>
            {g.filas.length > 1 && (
              <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
                {caro.dif > 0
                  ? <>El más barato es <strong>{barato.f.nombre}</strong>: {money(barato.precio)} {POR[g.unidad]}. El más caro, <strong>{caro.f.nombre}</strong>, sale {money(caro.dif)} más ({num(caro.difPct, 1)} %).</>
                  : <>Salen todos lo mismo: {money(barato.precio)} {POR[g.unidad]}.</>}
              </div>
            )}
            <Table
              cols={[
                { h: 'Ingrediente' }, { h: 'Última compra' }, { h: 'Precio del envase', num: true },
                { h: `Costo real ${POR[g.unidad]}`, num: true }, { h: 'Contra el más barato', num: true }, { h: '', cls: 'actions-col' },
              ]}
            >
              {g.filas.map(({ f, precio, dif, difPct }) => {
                const c = f.comprobante;
                const dias = c ? diasDesde(c.fecha) : null;
                return (
                  <tr key={f.id}>
                    <td>
                      <strong>{f.nombre}</strong>
                      {f.marca && <div className={s.hint} style={{ margin: 0 }}>{f.marca}</div>}
                    </td>
                    <td>
                      {c?.proveedor ?? '—'}
                      {c && (
                        <div className={s.hint} style={{ margin: 0, ...(dias > DIAS_PRECIO_VIEJO ? { color: 'var(--crm-color-warning)', fontWeight: 600 } : {}) }}>
                          {fmtFecha(c.fecha)} · {dias <= 0 ? 'hoy' : `hace ${dias} día${dias === 1 ? '' : 's'}`}
                          {dias > DIAS_PRECIO_VIEJO && ': puede haber cambiado'}
                        </div>
                      )}
                    </td>
                    <td className={s.num}>{money(f.costoBase)}<span className={s.muted}>{f.tipo === 'granel' ? ' /kg' : ' /u.'}</span></td>
                    <td className={s.num}><strong style={{ fontSize: 16 }}>{money(precio)}</strong></td>
                    <td className={s.num}>
                      {dif === 0 ? <Pill pill="est-recibida" label="Más barato" /> : (
                        <>
                          +{money(dif)}
                          <div className={s.hint} style={{ margin: 0 }}>+{num(difPct, 1)} %</div>
                        </>
                      )}
                    </td>
                    <td className={s['actions-col']}><Btn small onClick={() => onQuitar(f.id)}>Quitar</Btn></td>
                  </tr>
                );
              })}
            </Table>
          </div>
        );
      })}
      {sinDato.length > 0 && (
        <div className={s.hint} style={{ margin: 0, display: 'grid', gap: 4 }}>
          {sinDato.map(({ f, motivo }) => (
            <div key={f.id}>
              No se puede comparar <strong>{f.nombre}</strong>: {motivo}. <Btn small onClick={() => onQuitar(f.id)}>Quitar</Btn>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CoffitIngredientes() {
  const { store, toast } = useProductos();
  const { data, loading, error, reload } = useResource('coffit-ingredientes', () => httpClient.get('/cafeteria/ingredientes'));
  const [q, setQ] = useState('');
  /** El proveedor de la última compra (19/10/2026): '' = todos, SIN_COMPRA = los que todavía no tienen. */
  const [prov, setProv] = useState('');
  const [form, setForm] = useState(null); // null | 'nuevo' | fila
  const [quitando, setQuitando] = useState(null);
  /* Cada cambio de la lista vuelve a pedir el estado de CoffitCost (los «cambios sin mandar»). */
  const [version, setVersion] = useState(0);
  const recargar = () => { reload(); setVersion((v) => v + 1); };
  /* Qué pasó con cada uno en el último envío (22/12/2026), y el filtro por eso: '' = todos. */
  const { data: envio } = useResource(`coffitcost-rechazados:${version}`, () => httpClient.get('/cafeteria/ingredientes/coffitcost/rechazados'));
  const [filtroEstado, setFiltroEstado] = useState('');
  const estadoDe = useMemo(() => new Map((envio?.porIngrediente ?? []).map((e) => [e.id, e])), [envio]);
  /* Lo que se ve en la tabla: arriba solo los cambios de este envío; si tiene la lista vieja (sin porIngrediente), no filtra. */
  const hayEstados = estadoDe.size > 0;
  /* Los ingredientes que coinciden con lo buscado: de acá salen la tabla y el filtro de proveedores. */
  const coinciden = useMemo(() => {
    const t = sinTildes(q.trim());
    return t ? (data ?? []).filter((f) => sinTildes(`${f.nombre} ${f.marca} ${f.codigo}`).includes(t)) : (data ?? []);
  }, [data, q]);
  /*
   * EL FILTRO DE PROVEEDORES ES DINÁMICO (25/10/2026, pedido del dueño): solo
   * los que tienen ingredientes en lo que se está mirando (la última compra de
   * cada uno), con cuántos. El elegido queda aunque la búsqueda lo deje en 0,
   * para que el desplegable no pierda lo que dice.
   */
  const proveedores = useMemo(() => {
    const n = new Map();
    let sinCompra = 0;
    for (const f of coinciden) {
      if (!f.comprobante) sinCompra += 1;
      else if (f.comprobante.proveedor) n.set(f.comprobante.proveedor, (n.get(f.comprobante.proveedor) ?? 0) + 1);
    }
    if (prov && prov !== SIN_COMPRA && !n.has(prov)) n.set(prov, 0);
    return { lista: [...n].sort(([a], [b]) => a.localeCompare(b, 'es')), sinCompra };
  }, [coinciden, prov]);
  /* Lo comprado más recientemente arriba (19/10/2026, pedido del dueño); los que no tienen compra, al final. */
  const filas = useMemo(() => {
    const fecha = (f) => (f.comprobante ? Date.parse(f.comprobante.fecha) : -Infinity);
    return coinciden
      .filter((f) => !prov || (prov === SIN_COMPRA ? !f.comprobante : f.comprobante?.proveedor === prov))
      .filter((f) => !filtroEstado || estadoDe.get(f.id)?.estado === filtroEstado)
      .sort((a, b) => fecha(b) - fecha(a) || a.nombre.localeCompare(b.nombre, 'es'));
  }, [coinciden, prov, filtroEstado, estadoDe]);
  /* Cuántos de cada estado, de toda la lista (no de lo buscado): son los números del resumen. */
  const cuenta = useMemo(() => {
    const c = {};
    for (const e of estadoDe.values()) c[e.estado] = (c[e.estado] ?? 0) + 1;
    return c;
  }, [estadoDe]);
  const conAviso = (data ?? []).filter((f) => f.aConfirmar?.length || f.costoBase == null).length;
  /* Los tildados para comparar, en el orden en que se marcaron; quedan aunque la búsqueda cambie. */
  const [marcados, setMarcados] = useState([]);
  const filasMarcadas = useMemo(() => {
    const porId = new Map((data ?? []).map((f) => [f.id, f]));
    return marcados.map((id) => porId.get(id)).filter(Boolean);
  }, [data, marcados]);
  const marcar = (id) => setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  /* «Comparar los que se ven»: con una búsqueda que deja pocos (los pategras), se tildan de una. */
  const sinMarcarVisibles = q.trim() && filas.length <= 30 ? filas.filter((f) => !marcados.includes(f.id)) : [];

  /* ARREGLAR Y REENVIAR (26/12/2026): los ids abiertos en la ventana, y el que se está reenviando. */
  const [arreglando, setArreglando] = useState(null);
  const [reenviando, setReenviando] = useState(null);
  /** Manda la lista a CoffitCost y devuelve qué pasó con cada ingrediente (id → estado). */
  const enviarLista = async () => {
    const r = await httpClient.post('/cafeteria/ingredientes/coffitcost/enviar');
    if (!r.ok) throw Object.assign(new Error('envio'), { data: { message: `CoffitCost contestó con error (${r.estadoHttp ?? 'sin respuesta'}).` } });
    const nuevo = await httpClient.get('/cafeteria/ingredientes/coffitcost/rechazados');
    recargar();
    return new Map((nuevo.porIngrediente ?? []).map((e) => [e.id, e]));
  };
  const reenviar = async (f) => {
    if (reenviando) return;
    setReenviando(f.id);
    try {
      const e = (await enviarLista()).get(f.id);
      const mal = e?.estado === 'rechazado';
      toast(mal ? `«${f.nombre}» sigue rechazado: ${motivoDe(e).titulo.toLowerCase()}.` : `CoffitCost tomó «${f.nombre}».`, mal ? 'err' : 'ok');
      /* Mandar otra vez lo mismo no lo arregla: se abre la ventana para elegir cuál es allá. */
      if (mal && SE_ARREGLA_ACA.has(e.motivo)) setArreglando([f.id]);
    } catch (er) {
      toast(er?.data?.message ? [].concat(er.data.message).join(' ') : 'No se pudo enviar.', 'err');
    } finally { setReenviando(null); }
  };

  const quitar = async (f) => {
    if (quitando !== f.id) { setQuitando(f.id); return; }
    try {
      await httpClient.delete(`/cafeteria/ingredientes/${f.id}`);
      toast(`«${f.nombre}» ya no es ingrediente (el producto no se toca).`, 'ok');
      setQuitando(null);
      recargar();
    } catch { toast('No se pudo quitar.', 'err'); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
        El costo de cada ingrediente <strong>tal cual se lo cobran a Sabor y Aroma</strong>: el último comprobante con precio
        real — factura <strong>con IVA y su parte de las percepciones</strong> (Coffit las paga en su cuenta), remito <strong>sin IVA</strong>,
        con sus descuentos — convertido a la unidad que elijas, <strong>más el flete</strong> de esa entrega (el mismo que le cobra su cuenta). Se actualiza solo con cada factura. Un precio «a confirmar» (como las hormas a $0,10) no cuenta: sigue el anterior.
      </div>
      <EstadoCoffitcost version={version} toast={toast} onEnviado={() => setVersion((v) => v + 1)} />
      <ResumenEnvio r={envio} cuenta={cuenta} filtro={filtroEstado} setFiltro={setFiltroEstado}
        onArreglar={() => setArreglando([...estadoDe.values()].filter((e) => e.estado === 'rechazado').map((e) => e.id))} />
      {arreglando && (
        <ArreglarRechazosModal
          ids={arreglando} ingredientes={data ?? []} estadoDe={estadoDe} motivoDe={motivoDe} toast={toast}
          enviar={enviarLista} recargar={recargar} onClose={() => setArreglando(null)}
        />
      )}
      {/* QUÉ ES LA LISTA (22/12/2026, pedido del dueño: «no sé qué hacen esos productos que están abajo»). */}
      <div style={{ marginTop: 6 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>
          Ingredientes de Coffit ({(data ?? []).length})
          {filtroEstado && <span style={{ fontWeight: 400, fontSize: 14 }}> · mostrando: {ESTADO[filtroEstado].filtro.toLowerCase()} ({filas.length})</span>}
        </div>
        <div className={s.hint} style={{ margin: '2px 0 0', maxWidth: 820 }}>
          Los productos de Sabor y Aroma que Coffit usa en sus recetas. El ERP calcula el costo real de cada uno con la última
          factura y se lo manda <strong>solo</strong> a CoffitCost cuando cambia. La columna <strong>«En CoffitCost»</strong> dice
          qué pasó la última vez: si allá lo tomó, si ya lo tenía igual o si lo rechazó y por qué. Esta lista no crea nada en CoffitCost.
        </div>
      </div>
      <div className={s.toolbar} style={{ margin: 0 }}>
        <input type="search" placeholder="Buscar ingrediente…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar ingrediente" />
        <BuscadorOpcion
          ariaLabel="Proveedor" className={s['select-inline']}
          extras={(proveedores.sinCompra > 0 || prov === SIN_COMPRA) ? [{ id: SIN_COMPRA, nombre: `Sin compra todavía (${proveedores.sinCompra})` }] : []}
          opciones={proveedores.lista.map(([x, n]) => ({ id: x, nombre: `${x} (${n})` }))}
          value={prov} onChange={setProv}
          todos="Todos los proveedores" placeholder="Escribí el proveedor…"
        />
        {hayEstados && (
          <select value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)} aria-label="Qué pasó en CoffitCost" className={s['select-inline']}>
            <option value="">En CoffitCost: todos</option>
            {ORDEN_ESTADOS.filter((k) => cuenta[k] > 0 || filtroEstado === k).map((k) => (
              <option key={k} value={k}>{ESTADO[k].filtro} ({cuenta[k] ?? 0})</option>
            ))}
          </select>
        )}
        {filas.length >= 2 && sinMarcarVisibles.length > 0 && (
          <Btn small onClick={() => setMarcados((m) => [...m, ...sinMarcarVisibles.map((f) => f.id)])}>
            Comparar {sinMarcarVisibles.length === filas.length ? `los ${filas.length}` : `los otros ${sinMarcarVisibles.length}`} que se ven
          </Btn>
        )}
        {conAviso > 0 && <span className={s.hint} style={{ margin: 0, color: 'var(--crm-color-warning)', fontWeight: 600 }}>{conAviso} con aviso</span>}
        <div style={{ marginLeft: 'auto' }}>
          {!form && <Btn variant="btn-primary" small onClick={() => setForm('nuevo')}>+ Agregar ingrediente</Btn>}
        </div>
      </div>
      {form && (
        <FormIngrediente
          key={form === 'nuevo' ? 'nuevo' : form.id}
          store={store} toast={toast}
          inicial={form === 'nuevo' ? null : form}
          onListo={() => { setForm(null); recargar(); }}
          onCancelar={() => setForm(null)}
        />
      )}
      {filasMarcadas.length > 0 && (
        <ComparadorIngredientes marcados={filasMarcadas} onQuitar={marcar} onLimpiar={() => setMarcados([])} />
      )}
      {error && <div className={cx(s.callout, s.warn)}>No se pudieron cargar los ingredientes: {error}</div>}
      <Table
        cols={[{ h: 'Comparar' }, { h: 'Ingrediente' }, { h: 'Costo del envase', num: true }, { h: 'Costo real (va a CoffitCost)', num: true }, { h: 'En CoffitCost' }, { h: 'De dónde sale' }, { h: '', cls: 'actions-col' }]}
        empty={loading ? 'Cargando…' : filtroEstado ? 'Ningún ingrediente con ese estado.' : 'Todavía no hay ingredientes: «+ Agregar ingrediente» para el primero.'}
      >
        {filas.map((f) => (
          <tr key={f.id}>
            <td style={{ textAlign: 'center' }}>
              <input type="checkbox" checked={marcados.includes(f.id)} onChange={() => marcar(f.id)} aria-label={`Comparar ${f.nombre}`} />
            </td>
            <td>
              <strong>{f.nombre}</strong>
              <div className={s.hint} style={{ margin: 0 }}>
                {[f.marca, f.tipo === 'granel' ? 'a granel' : (f.contenido ? `envase de ${fmtContenido(f.contenido, f.contenidoUnidad)}` : null), f.nota].filter(Boolean).join(' · ')}
              </div>
            </td>
            <td className={s.num}>
              {f.costoBase == null ? <span className={s.muted}>—</span> : (
                <>
                  {money(f.costoBase)}<span className={s.muted}>{f.tipo === 'granel' ? ' /kg' : ' /u.'}</span>
                  <div className={s.hint} style={{ margin: 0 }}>
                    {[f.conIva ? 'con IVA' : 'sin IVA', f.percPct ? `percepciones ${num(f.percPct, 2)}%` : null, f.fletePct ? 'flete' : null]
                      .filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' y $1')}
                  </div>
                </>
              )}
            </td>
            <td className={s.num}>
              {f.costoConvertido == null
                ? <span className={s.muted}>{f.costoBase == null ? 'sin costo' : '—'}</span>
                : (
                  <>
                    <strong style={{ fontSize: 16 }}>{money(f.costoConvertido)}</strong><span className={s.muted}> /{ETIQUETA_COSTO[f.unidadCosto]}</span>
                    {/* EL FLETE (18/12/2026): el costo del papel, el % de flete de esa entrega y el real. */}
                    <div className={s.hint} style={{ margin: 0, whiteSpace: 'nowrap' }}>
                      {f.fletePct
                        /* En pesos: el flete se mide sobre lo que vale con IVA (sin percepciones), así que un % sobre este número no cerraría. */
                        ? <>{money(f.convertidoSinFlete)} + flete {money(f.costoConvertido - f.convertidoSinFlete)} ({num(f.fletePct, 2)}%)</>
                        : f.comprobante?.tipo === 'liquidacion' || f.comprobante?.tipo === 'factura' || f.comprobante?.tipo === 'remito'
                          /* Informativo (gris): si falta cargarlo lo avisa Compras de mercadería, que sabe si ese proveedor suele traer flete. */
                          ? <span title="Esa entrega no tiene un flete atado. Si vino con flete, se ve en Compras de mercadería.">sin flete</span>
                          : null}
                    </div>
                  </>
                )}
            </td>
            <td style={{ minWidth: 200, maxWidth: 300 }}><CeldaCoffitcost f={f} e={estadoDe.get(f.id)} /></td>
            <td>
              {f.comprobante
                ? (
                  <>
                    {nroDoc(f.comprobante)}
                    <div className={s.hint} style={{ margin: 0 }}>{[f.comprobante.proveedor, fmtFecha(f.comprobante.fecha)].filter(Boolean).join(' · ')}</div>
                  </>
                )
                : <span className={s.hint} style={{ margin: 0 }}>Todavía no hay una compra con precio de este producto.</span>}
              {f.aConfirmar?.length > 0 && (
                <div className={s.hint} style={{ margin: '2px 0 0', color: 'var(--crm-color-warning)', fontWeight: 600 }}>
                  Precio a confirmar en {nroDoc(f.aConfirmar.at(-1))} ({money(f.aConfirmar.at(-1).precio)}): se sigue usando este.
                </div>
              )}
            </td>
            <td className={s['actions-col']}>
              <div className={s['row-actions']}>
                {estadoDe.get(f.id)?.estado === 'rechazado' && (
                  <>
                    {SE_ARREGLA_ACA.has(estadoDe.get(f.id).motivo) && (
                      <Btn small variant="btn-primary" onClick={() => setArreglando([f.id])}>Arreglar</Btn>
                    )}
                    <Btn small onClick={() => reenviar(f)} disabled={reenviando != null} title="Vuelve a mandar los costos y te dice qué pasó con este">
                      {reenviando === f.id ? 'Enviando…' : 'Volver a enviar'}
                    </Btn>
                  </>
                )}
                <Btn small onClick={() => { setQuitando(null); setForm(f); }}>Editar</Btn>
                <Btn small variant="btn-delete" onClick={() => quitar(f)}>{quitando === f.id ? 'Sí, quitar' : 'Quitar'}</Btn>
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
