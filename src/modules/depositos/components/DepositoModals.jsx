/**
 * Las ventanas de un depósito: hacerlo (con la foto), contar por qué no se
 * pudo o por qué se cancela/anula, corregir lo pedido, ver la foto y volver a
 * registrar el pago que no entró.
 */
import { useEffect, useState } from 'react';
import { httpClient } from '@core/services/httpClient.js';
import { useResource } from '@modules/ventas/hooks/useResource.js';
import { errorMsg } from '@modules/ventas/services/ventas.api.js';
import { money } from '@modules/productos/domain/format.js';
import { s } from '@modules/productos/components/ui.jsx';
import { CuentaBancariaRapida } from '@modules/proveedores/components/CuentaBancariaRapida.jsx';
import { ModalShell } from '@modules/productos/components/Modal.jsx';
import { prepararArchivo } from '@modules/productos/domain/leerFactura.js';
import { copiarImagen, fotoAPng } from '@shared/utils/copiarImagen.js';
import { diaVisible } from '../domain/depositos.js';
import c from '../pages/DepositosPage.module.css';

const hoy = () => new Date().toLocaleDateString('sv-SE');

/** Un envío a la vez, con su error a la vista. */
function useEnvio() {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const enviar = async (fn) => {
    if (enviando) return;
    setEnviando(true);
    setError('');
    try { await fn(); } catch (e) { setError(errorMsg(e)); } finally { setEnviando(false); }
  };
  return { enviando, error, setError, enviar };
}

const MensajeError = ({ texto }) => (texto ? <div className={`${c.aviso} ${c.error}`} role="alert">{texto}</div> : null);

/** EL COLABORADOR DEPOSITÓ: la foto es obligatoria; el día y el número de comprobante, los del papel. */
export function DepositadoModal({ d, onCerrar, onHecho }) {
  const [archivo, setArchivo] = useState(null);
  const [fecha, setFecha] = useState(hoy);
  const [comprobante, setComprobante] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();

  const elegir = async (file) => {
    if (!file) return;
    setError('');
    try { setArchivo(await prepararArchivo(file)); } catch (e) { setArchivo(null); setError(e.message); }
  };
  const confirmar = () => enviar(async () => {
    const r = await httpClient.post(`/depositos/${d.id}/depositado`, {
      foto: archivo.data, fotoNombre: archivo.nombre, fecha, comprobante: comprobante.trim(),
    });
    onHecho(r.registrado
      ? `Listo: depósito de ${money(d.importe)} a ${d.proveedor} registrado y controlado.`
      : `El depósito quedó guardado con la foto, pero el pago no se pudo registrar: ${r.error} Lo resuelve quien lo pidió.`, r.registrado ? 'ok' : 'error');
  });

  return (
    <ModalShell
      title={`Depositado: ${money(d.importe)}`}
      subtitle={`A ${d.proveedor}${d.cbuAlias ? ` · ${d.cbuAlias}` : ''}`}
      onClose={onCerrar}
      footer={[
        { texto: 'Cancelar', onClick: onCerrar },
        { texto: enviando ? 'Guardando…' : 'Listo, lo deposité', clase: 'btn-primary', onClick: confirmar, disabled: !archivo || !fecha || enviando },
      ]}
    >
      <div className={c.fotoCampo}>
        <div className={c.fotoTitulo}>Foto del comprobante <span className={s.req}>*</span></div>
        {/* El input del navegador es chico y en inglés a medias: en el celular, un botón grande que abre cámara o galería. */}
        <label htmlFor="dep-foto" className={`${s.btn} ${archivo ? s['btn-ghost'] : s['btn-primary']} ${c.elegirFoto}`}>
          {archivo ? 'Cambiar la foto' : 'Sacar la foto o elegir una imagen'}
        </label>
        <input id="dep-foto" type="file" accept="image/*,application/pdf" className={c.oculto} onChange={(e) => elegir(e.target.files?.[0])} />
        {!archivo && <div className={s.hint} style={{ margin: '6px 0 0' }}>Que se lean el importe y la cuenta.</div>}
        {archivo?.data.startsWith('data:image') && <img src={archivo.data} alt="Comprobante elegido" className={c.previa} />}
        {archivo && !archivo.data.startsWith('data:image') && <div className={s.hint} style={{ margin: '6px 0 0' }}>PDF: {archivo.nombre}</div>}
      </div>
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label htmlFor="dep-fecha">Día del depósito</label>
          <input id="dep-fecha" type="date" value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <div className={s.field}>
          <label htmlFor="dep-comprobante">N.º de comprobante (si lo tiene)</label>
          <input id="dep-comprobante" value={comprobante} maxLength={80} onChange={(e) => setComprobante(e.target.value)} />
        </div>
      </div>
      <MensajeError texto={error} />
    </ModalShell>
  );
}

/** Un motivo obligatorio: «No pude», «Cancelar» o «Anular». `rapidos`: motivos frecuentes para tocar en vez de escribir. */
export function MotivoModal({ titulo, texto, rapidos = [], boton, onConfirmar, onCerrar }) {
  const [motivo, setMotivo] = useState('');
  const { enviando, error, enviar } = useEnvio();
  return (
    <ModalShell
      title={titulo}
      onClose={onCerrar}
      footer={[
        { texto: 'Volver', onClick: onCerrar },
        { texto: enviando ? 'Guardando…' : boton, clase: 'btn-primary', onClick: () => enviar(() => onConfirmar(motivo.trim())), disabled: motivo.trim().length < 3 || enviando },
      ]}
    >
      {texto && <p style={{ marginTop: 0 }}>{texto}</p>}
      {rapidos.length > 0 && (
        <div className={c.rapidos}>
          {rapidos.map((r) => (
            <button key={r} type="button" className={`${c.rapido} ${motivo === r ? c.rapidoElegido : ''}`} onClick={() => setMotivo(r)}>{r}</button>
          ))}
        </div>
      )}
      <div className={s.field}>
        <label htmlFor="dep-motivo">Motivo <span className={s.req}>*</span></label>
        <textarea id="dep-motivo" rows={3} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus={!rapidos.length} />
      </div>
      <MensajeError texto={error} />
    </ModalShell>
  );
}

/** Corregir la cuenta, el día o la nota. Si no se había podido hacer, vuelve a quedar para depositar. */
export function CorregirModal({ d, onCerrar, onHecho }) {
  const { data: cuentas, error: errorCuentas, reload: recargarCuentas } = useResource(`dep-cuentas:${d.proveedorId}`, () => httpClient.get(`/proveedores/${d.proveedorId}/cuentas`));
  const [cuentaId, setCuentaId] = useState(d.cuentaId ? String(d.cuentaId) : '');
  const [paraCuando, setParaCuando] = useState(d.paraCuando ?? '');
  const [nota, setNota] = useState(d.nota ?? '');
  const { enviando, error, enviar } = useEnvio();
  const cargada = (c) => { setCuentaId(String(c.id)); recargarCuentas(); };
  /* Con una sola cuenta en la ficha, esa. */
  useEffect(() => {
    if (!cuentaId && cuentas?.length === 1) setCuentaId(String(cuentas[0].id));
  }, [cuentas, cuentaId]);

  const guardar = () => enviar(async () => {
    await httpClient.patch(`/depositos/${d.id}`, { cuentaId: Number(cuentaId), paraCuando: paraCuando || null, nota });
    onHecho(d.estado === 'no_pude' ? 'Corregido: vuelve a estar para depositar.' : 'Pedido corregido.');
  });
  return (
    <ModalShell
      title={`Corregir el depósito a ${d.proveedor}`}
      subtitle={`${money(d.importe)}: el importe y las facturas no se cambian; para eso, cancelalo y pedilo de nuevo.`}
      onClose={onCerrar}
      footer={[
        { texto: 'Volver', onClick: onCerrar },
        { texto: enviando ? 'Guardando…' : 'Guardar', clase: 'btn-primary', onClick: guardar, disabled: !cuentaId || enviando },
      ]}
    >
      <div className={s.field}>
        <label htmlFor="dep-cuenta">Cuenta del proveedor <span className={s.req}>*</span></label>
        {cuentas?.length === 0
          ? <CuentaBancariaRapida proveedorId={d.proveedorId} cuentas={cuentas} onCargada={cargada} />
          : (
            <>
              <select id="dep-cuenta" value={cuentaId} onChange={(e) => setCuentaId(e.target.value)}>
                <option value="">Elegí la cuenta…</option>
                {(cuentas ?? []).map((x) => <option key={x.id} value={x.id}>{[x.cbuAlias, x.titular, x.descripcion].filter(Boolean).join(' · ')}</option>)}
              </select>
              {cuentas && (
                <CuentaBancariaRapida
                  proveedorId={d.proveedorId} cuentas={cuentas} onCargada={cargada}
                  seleccionada={cuentas.find((x) => String(x.id) === cuentaId) ?? null}
                />
              )}
            </>
          )}
      </div>
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label htmlFor="dep-cuando">Para cuándo</label>
          <input id="dep-cuando" type="date" value={paraCuando} onChange={(e) => setParaCuando(e.target.value)} />
        </div>
        <div className={s.field}>
          <label htmlFor="dep-nota">Nota</label>
          <input id="dep-nota" value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} />
        </div>
      </div>
      <MensajeError texto={errorCuentas || error} />
    </ModalShell>
  );
}

/**
 * La foto del depósito, con «Copiar imagen» para mandarla por donde quieras.
 * `version`: cambia si el depósito se anuló y se volvió a hacer (la foto es otra).
 */
export function FotoModal({ d, version, onCerrar }) {
  const [foto, setFoto] = useState(null);
  const [aviso, setAviso] = useState(null);
  useEffect(() => {
    let vivo = true;
    httpClient.urlProtegida(`/depositos/${d.id}/foto?v=${encodeURIComponent(version ?? '')}`)
      .then(async (url) => ({ url, pdf: (await (await fetch(url)).blob()).type === 'application/pdf' }))
      .then((f) => vivo && setFoto(f), (e) => vivo && setAviso({ tono: 'error', texto: errorMsg(e) }));
    return () => { vivo = false; };
  }, [d.id, version]);
  const url = foto?.url ?? '';
  const esPdf = !!foto?.pdf;

  const copiar = async () => {
    try {
      const r = await copiarImagen(fotoAPng(url), `deposito-${d.id}.png`);
      setAviso({ tono: 'ok', texto: r === 'copiada' ? 'Imagen copiada: pegala con Ctrl+V.' : 'Este navegador no deja copiar imágenes: se descargó.' });
    } catch (e) { setAviso({ tono: 'error', texto: e.message }); }
  };
  return (
    <ModalShell
      title={`Depósito a ${d.proveedor}: ${money(d.importe)}`}
      subtitle={[d.fechaDeposito && `Del ${diaVisible(d.fechaDeposito)}`, d.depositadoPor && `por ${d.depositadoPor}`, d.comprobante && `comprobante ${d.comprobante}`].filter(Boolean).join(' · ')}
      wide
      onClose={onCerrar}
      footer={[
        { texto: 'Cerrar', onClick: onCerrar },
        esPdf
          ? { texto: 'Abrir el PDF', clase: 'btn-primary', onClick: () => window.open(url, '_blank', 'noopener'), disabled: !url }
          : { texto: 'Copiar imagen', clase: 'btn-primary', onClick: copiar, disabled: !url },
      ]}
    >
      {!foto && !aviso && <div className={s.hint}>Cargando la foto…</div>}
      {url && !esPdf && <img src={url} alt={`Comprobante del depósito a ${d.proveedor}`} className={c.foto} />}
      {url && esPdf && <div className={s.hint}>El comprobante es un PDF: abrilo con el botón de abajo.</div>}
      {d.cuentaUsada && <div className={s.hint} style={{ margin: '8px 0 0' }}>Se depositó en: {d.cuentaUsada}</div>}
      {aviso && <div className={`${c.aviso} ${aviso.tono === 'ok' ? c.ok : c.error}`} role="status">{aviso.texto}</div>}
    </ModalShell>
  );
}

/**
 * EL PAGO QUE NO ENTRÓ: se intenta de nuevo (ya se arregló lo que faltaba) o
 * se registra a cuenta, sin facturas, si lo pedido ya no se puede aplicar.
 */
export function RegistrarModal({ d, onCerrar, onHecho }) {
  const [aCuenta, setACuenta] = useState(false);
  const { enviando, error, setError, enviar } = useEnvio();
  const registrar = () => enviar(async () => {
    const r = await httpClient.post(`/depositos/${d.id}/registrar`, { aCuenta });
    if (!r.registrado) { setError(r.error); return; }
    onHecho(`Pago registrado: ${money(d.importe)} a ${d.proveedor}${aCuenta ? ', a cuenta' : ''}. Ya figura el egreso en el Cash Flow.`);
  });
  return (
    <ModalShell
      title={`Registrar el pago del depósito a ${d.proveedor}`}
      onClose={onCerrar}
      footer={[
        { texto: 'Volver', onClick: onCerrar },
        { texto: enviando ? 'Registrando…' : `Registrar ${money(d.importe)}`, clase: 'btn-primary', onClick: registrar, disabled: enviando },
      ]}
    >
      <p style={{ marginTop: 0 }}>La plata ya se depositó. Lo que falló al registrar el pago:</p>
      <div className={c.problema}>{d.errorPago}</div>
      <p>Arreglá eso y probá de nuevo: queda el pago al proveedor y el egreso de la caja central del día del depósito.</p>
      {d.documentos > 0 && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={aCuenta} onChange={(e) => setACuenta(e.target.checked)} />
          <span>Registrarlo <strong>a cuenta</strong>, sin aplicarlo a las {d.documentos} factura(s) que se eligieron (por ejemplo, si ya se pagaron por otro lado). Después se aplica desde su estado de cuenta.</span>
        </label>
      )}
      <MensajeError texto={error} />
    </ModalShell>
  );
}
