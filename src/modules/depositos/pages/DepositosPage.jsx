/**
 * DEPÓSITOS (0262, 16/12/2026, pedido de Lucas).
 * ============================================================================
 * La sección entre el dueño y el colaborador que hace los depósitos. El dueño
 * los pide desde donde paga (Proveedores › Pagarle o el Cash Flow) y acá los
 * controla; el colaborador ve la cuenta de la ficha del proveedor con cada dato
 * para copiar, deposita y sube la foto. Al subirla nacen el pago al proveedor
 * y el egreso de la caja central (lo hace la API).
 *
 * Quién ve qué: el dueño (Cash Flow) resuelve, controla, corrige y anula; quien
 * tiene «Depósitos» deposita o dice que no pudo. El superadmin hace las dos.
 */
import { useEffect, useState } from 'react';
import { Alert, Snackbar, Tabs, Tab } from '@mui/material';
import { httpClient } from '@core/services/httpClient.js';
import { depositos as contador } from '@core/services/depositos.js';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { useResource } from '@modules/ventas/hooks/useResource.js';
import { errorMsg } from '@modules/ventas/services/ventas.api.js';
import { fmtFechaHora, money } from '@modules/productos/domain/format.js';
import { PanelHead, Btn, Pill } from '@modules/productos/components/ui.jsx';
import { ESTADO, cuando, diaVisible, grupos, paraElBanco, problema } from '../domain/depositos.js';
import { CorregirModal, DepositadoModal, FotoModal, MotivoModal, RegistrarModal } from '../components/DepositoModals.jsx';
import { formatearCuit, soloDigitos } from '@modules/ventas/domain/cuit.js';
import c from './DepositosPage.module.css';

const hoy = () => new Date().toLocaleDateString('sv-SE');

/**
 * Un dato del banco con su botón «Copiar» (`copia`: lo que va al portapapeles).
 * El «✓ Copiado» queda en el mismo botón: un aviso arriba correría las tarjetas
 * y en el celular el próximo toque caería en otro lado.
 */
function Dato({ etiqueta, valor, copia, mono }) {
  const [copiado, setCopiado] = useState(null);
  useEffect(() => {
    if (!copiado) return undefined;
    const t = setTimeout(() => setCopiado(null), 2000);
    return () => clearTimeout(t);
  }, [copiado]);
  if (!valor) return null;
  const copiar = () => navigator.clipboard.writeText(copia).then(() => setCopiado('ok'), () => setCopiado('error'));
  return (
    <div className={c.dato}>
      <div className={c.datoTexto}>
        <div className={c.datoEtiqueta}>{etiqueta}</div>
        <div className={`${c.datoValor} ${mono ? c.mono : ''}`}>{valor}</div>
      </div>
      {copia && (
        <Btn small onClick={copiar} aria-label={`Copiar ${etiqueta.toLowerCase()}`}>
          {copiado === 'ok' ? '✓ Copiado' : copiado === 'error' ? 'No se pudo' : 'Copiar'}
        </Btn>
      )}
    </div>
  );
}

function Tarjeta({ d, esDueno, deposita, abrir, controlar }) {
  const abierto = ['pendiente', 'no_pude'].includes(d.estado);
  const hecho = ['depositado', 'controlado'].includes(d.estado);
  const fecha = d.estado === 'pendiente' ? cuando(d.paraCuando, hoy()) : null;
  const falla = problema(d);
  /* Los datos para el banco, solo cuando sirven: al que deposita mientras lo tiene que hacer; al dueño, también
   * en uno que no se pudo (para corregirlo). Uno hecho muestra la cuenta que se usó. */
  const cuenta = d.estado === 'pendiente' || (esDueno && d.estado === 'no_pude') ? d : null;
  return (
    <article className={c.tarjeta}>
      <div className={c.cabeza}>
        <div>
          <div className={c.proveedor}>{d.proveedor}</div>
          <div className={c.chips}>
            <Pill pill={ESTADO[d.estado]?.pill} label={ESTADO[d.estado]?.label ?? d.estado} />
            {fecha && <span className={fecha.urgente ? c.urgente : c.cuando}>{fecha.texto}</span>}
          </div>
        </div>
        <div className={c.importe}>{money(d.importe)}</div>
      </div>

      {cuenta && (
        <div className={c.datos}>
          <Dato etiqueta="CBU / alias" valor={cuenta.cbuAlias} copia={cuenta.cbuAlias} mono />
          <Dato etiqueta="Titular" valor={cuenta.titular} copia={cuenta.titular} />
          {/* Se ve con guiones y se copia sin ellos: el home banking los rechaza. */}
          <Dato etiqueta="CUIT" valor={formatearCuit(d.cuit)} copia={soloDigitos(d.cuit)} mono />
          <Dato etiqueta="Importe" valor={paraElBanco(d.importe)} copia={paraElBanco(d.importe)} mono />
          <Dato etiqueta="Banco / detalle" valor={cuenta.descripcion} />
          {cuenta.cbuAlias && !cuenta.titular && (
            <div className={c.pie}>
              El titular no está cargado: al poner el CBU, fijate que el banco muestre a <strong>{d.proveedor}</strong> (puede
              salir con su razón social). Si es otra persona u otra empresa, no deposites y apretá «No pude».
            </div>
          )}
        </div>
      )}
      {hecho && d.cuentaUsada && <div className={c.pie}>Se depositó en: {d.cuentaUsada}</div>}

      {d.nota && <div className={c.nota}>{d.nota}</div>}
      {falla && <div className={c.problema}>{falla}</div>}
      {!falla && d.motivo && <div className={c.pie}>{d.motivo}</div>}

      <div className={c.pie}>
        {[
          `Pedido ${fmtFechaHora(d.pedidoEn)}${d.pedidoPor ? ` por ${d.pedidoPor}` : ''}`,
          d.documentos > 0 && `${d.documentos} factura(s)`,
          d.fechaDeposito && `depositado el ${diaVisible(d.fechaDeposito)}${d.depositadoPor ? ` por ${d.depositadoPor}` : ''}`,
          d.controladoEn && `controlado por ${d.controladoPor || '—'}`,
        ].filter(Boolean).join(' · ')}
      </div>

      <div className={c.acciones}>
        {deposita && d.estado === 'pendiente' && d.cuentaId && (
          <>
            <Btn variant="btn-primary" onClick={() => abrir('depositado', d)}>Depositado…</Btn>
            <Btn onClick={() => abrir('noPude', d)}>No pude…</Btn>
          </>
        )}
        {hecho && d.fotoMime && <Btn onClick={() => abrir('foto', d)}>Ver la foto</Btn>}
        {esDueno && d.estado === 'depositado' && d.movimientoId && <Btn variant="btn-primary" onClick={() => controlar(d)}>Controlado</Btn>}
        {esDueno && d.estado === 'depositado' && !d.movimientoId && <Btn variant="btn-primary" onClick={() => abrir('registrar', d)}>Registrar el pago…</Btn>}
        {esDueno && abierto && <Btn onClick={() => abrir('corregir', d)}>Corregir…</Btn>}
        {esDueno && abierto && <Btn onClick={() => abrir('cancelar', d)}>Cancelar…</Btn>}
        {esDueno && hecho && <Btn onClick={() => abrir('anular', d)}>Anular…</Btn>}
      </div>
    </article>
  );
}

export function DepositosPage() {
  const { can } = usePermissions();
  const esDueno = can('gerencia.cashflow');
  const deposita = can('depositos.hacer');
  const [vista, setVista] = useState('abiertos');
  const [modal, setModal] = useState(null);
  const [aviso, setAviso] = useState(null);
  const { data, loading, error, reload } = useResource(`depositos:${vista}`, () => httpClient.get(`/depositos?vista=${vista}`));
  const lista = data ?? [];

  const avisar = (texto, tono = 'ok') => setAviso({ texto, tono });
  const listo = (texto, tono) => {
    setModal(null);
    avisar(texto, tono);
    reload();
    contador.refrescar();
  };
  const abrir = (tipo, d) => { setAviso(null); setModal({ tipo, d }); };
  const controlar = async (d) => {
    try {
      await httpClient.post(`/depositos/${d.id}/controlado`);
      listo(`Controlado: depósito de ${money(d.importe)} a ${d.proveedor}.`);
    } catch (e) { avisar(errorMsg(e), 'error'); }
  };
  const motivo = (tipo) => ({
    noPude: {
      titulo: 'No pude depositarlo',
      texto: 'Vuelve a quien lo pidió para que lo corrija. No se registra ningún pago.',
      rapidos: ['El titular que muestra el banco no coincide', 'El banco rechazó la cuenta', 'No llegué: el banco estaba cerrado', 'No me alcanzó el efectivo'],
      boton: 'Avisar que no pude', ruta: 'no-pude', ok: 'Listo: le aparece a quien lo pidió para que lo resuelva.',
    },
    cancelar: { titulo: 'Cancelar el pedido', boton: 'Cancelar el pedido', ruta: 'cancelar', ok: 'Pedido cancelado.' },
    anular: {
      titulo: 'Anular el depósito',
      texto: 'Se anula el pago al proveedor y el egreso de la caja central, y el pedido vuelve a quedar para depositar (sin la foto).',
      boton: 'Anular el depósito', ruta: 'anular', ok: 'Depósito anulado: volvió a quedar para depositar.',
    },
  })[tipo];

  const secciones = vista === 'abiertos' ? grupos(lista, esDueno) : [{ id: 'historial', titulo: '', items: lista }];
  const m = modal && motivo(modal.tipo);

  return (
    <>
      <PanelHead
        title="Depósitos"
        desc={esDueno
          ? 'Los depósitos a proveedores que le pedís a tu colaborador. Se piden desde Proveedores › Pagarle o el Cash Flow, eligiendo «Que lo deposite». Al subir la foto se registra el pago y sale de la caja central.'
          : 'Los depósitos que te pidieron: copiá cada dato, depositá y subí la foto del comprobante.'}
        actions={<Btn onClick={() => { reload(); contador.refrescar(); }} disabled={loading}>Actualizar</Btn>}
      />
      <Tabs value={vista} onChange={(_, v) => setVista(v)} sx={{ minHeight: 0 }}>
        <Tab value="abiertos" label="Abiertos" />
        <Tab value="historial" label="Historial" />
      </Tabs>
      {error && <div className={`${c.aviso} ${c.error}`} role="alert">{error}</div>}
      {!loading && !error && !lista.length && (
        <div className={c.vacio}>{vista === 'abiertos' ? 'No hay depósitos pendientes.' : 'Todavía no hay depósitos controlados ni cancelados.'}</div>
      )}
      {secciones.map((g) => (
        <section key={g.id} className={c.grupo}>
          {g.titulo && <h3 className={c.grupoTitulo}>{g.titulo} ({g.items.length})</h3>}
          <div className={c.tarjetas}>
            {g.items.map((d) => (
              <Tarjeta key={d.id} d={d} esDueno={esDueno} deposita={deposita} abrir={abrir} controlar={controlar} />
            ))}
          </div>
        </section>
      ))}

      {modal?.tipo === 'depositado' && <DepositadoModal d={modal.d} onCerrar={() => setModal(null)} onHecho={listo} />}
      {modal?.tipo === 'corregir' && <CorregirModal d={modal.d} onCerrar={() => setModal(null)} onHecho={listo} />}
      {modal?.tipo === 'registrar' && <RegistrarModal d={modal.d} onCerrar={() => setModal(null)} onHecho={listo} />}
      {modal?.tipo === 'foto' && <FotoModal d={modal.d} version={modal.d.depositadoEn} onCerrar={() => setModal(null)} />}
      {m && (
        <MotivoModal
          titulo={`${m.titulo}: ${money(modal.d.importe)} a ${modal.d.proveedor}`}
          texto={m.texto}
          rapidos={m.rapidos}
          boton={m.boton}
          onCerrar={() => setModal(null)}
          onConfirmar={async (txt) => { await httpClient.post(`/depositos/${modal.d.id}/${m.ruta}`, { motivo: txt }); listo(m.ok); }}
        />
      )}

      {/* Flotante y no arriba de la lista: al cerrar la ventana el foco vuelve a la tarjeta (abajo) y un
       * aviso en la página quedaba fuera de la vista. Más arriba en el celular para no tapar la barra de abajo.
       * El error no se va solo: hay que poder leerlo. */}
      <Snackbar
        open={!!aviso}
        autoHideDuration={aviso?.tono === 'ok' ? 4000 : null}
        onClose={(_, razon) => { if (razon !== 'clickaway') setAviso(null); }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 50, bottom: { xs: 84, sm: 24 } }}
      >
        <Alert onClose={() => setAviso(null)} severity={aviso?.tono === 'ok' ? 'success' : 'error'} variant="filled" sx={{ width: '100%' }}>
          {aviso?.texto}
        </Alert>
      </Snackbar>
    </>
  );
}
