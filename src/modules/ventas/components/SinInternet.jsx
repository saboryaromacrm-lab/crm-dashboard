/**
 * EL AVISO DE «SIN INTERNET» Y LAS VENTAS POR SUBIR (29/12/2026)
 * Va arriba de todo en el ERP y también en la registradora, que lo tapa.
 */
import { useEffect, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useEnLinea } from '@core/offline/conexion.js';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { MEDIOS_PAGO } from '../domain/constants.js';
import { codigoDe } from '../offline/ventaLocal.js';
import { colaVentas, useColaVentas } from '../offline/cola.js';
import { Btn, ModalShell, Table, fmtFechaHora, money, s } from './ui.jsx';

/** Lo que tiene que saber quien está en la caja. No todos ven Info de sistema: por eso está acá. */
const QUE_HACER = [
  'Seguí igual: cargá, cobrá e imprimí como siempre.',
  'El ticket sale con un código en vez de número. Es normal.',
  'Podés cobrar en efectivo, transferencia, tarjeta o QR del posnet. Fijate en el posnet o en el celular que la plata haya entrado.',
  'Si piden factura, tocá «Facturar»: sale un comprobante provisorio y la factura se hace sola cuando vuelve internet.',
  'Hasta que vuelva no se puede: QR de Mercado Pago del sistema, cuenta corriente, pagar con nota de crédito, factura a un CUIT, ni abrir o cerrar la caja.',
  'Cuando vuelve, las ventas se suben solas. No las cargues de nuevo.',
  'Si se apaga el equipo, prendelo y abrí el ERP: las ventas siguen ahí. No borres los datos del navegador.',
  'Si dice que una venta no se pudo subir, tocá «Ver» y avisale a administración.',
];

/** Una sola vez en el ERP (MainLayout): sube lo pendiente en cualquier pantalla. */
export function SubidaDeVentas() {
  useEffect(() => colaVentas.iniciar(), []);
  return null;
}

export function AvisoSinInternet() {
  const enLinea = useEnLinea();
  const ventas = useColaVentas();
  const { can } = usePermissions();
  const [viendo, setViendo] = useState(false);
  const [ayuda, setAyuda] = useState(false);
  const rechazadas = ventas.filter((v) => v.error).length;
  if (enLinea && !ventas.length) return viendo ? <VentasPorSubir ventas={ventas} onCerrar={() => setViendo(false)} /> : null;

  const cuantas = `${ventas.length} ${ventas.length === 1 ? 'venta' : 'ventas'}`;
  let texto;
  if (!enLinea) {
    texto = ventas.length ? <><strong>Sin internet.</strong> Podés seguir vendiendo: {cuantas} en este equipo, {ventas.length === 1 ? 'se sube sola' : 'se suben solas'} cuando vuelva.</>
      : can('ventas.pos') ? <><strong>Sin internet.</strong> Podés seguir vendiendo desde el Punto de venta. El resto espera a que vuelva.</>
        : <><strong>Sin internet.</strong> Lo que quieras guardar tiene que esperar a que vuelva.</>;
  } else if (rechazadas) {
    texto = <><strong>{rechazadas === 1 ? 'Una venta hecha' : `${rechazadas} ventas hechas`} sin internet no se {rechazadas === 1 ? 'pudo' : 'pudieron'} subir.</strong> Mirá el motivo.</>;
  } else {
    texto = <><strong>Volvió internet.</strong> Subiendo {cuantas}…</>;
  }
  return (
    <>
      <div role="status" className={cx(s.callout, s.warn)} style={{ margin: 0, borderRadius: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <span>{texto}</span>
        {ventas.length > 0 && <Btn small onClick={() => setViendo(true)}>Ver</Btn>}
        {can('ventas.pos') && <Btn small onClick={() => setAyuda(true)}>¿Qué hago?</Btn>}
      </div>
      {ayuda && (
        <ModalShell title="Si se corta internet, seguí vendiendo" onClose={() => setAyuda(false)} footer={[{ texto: 'Entendido', clase: 'btn-primary', onClick: () => setAyuda(false) }]}>
          <ol style={{ margin: 0, paddingLeft: 22, display: 'grid', gap: 10, lineHeight: 1.45 }}>
            {QUE_HACER.map((x) => <li key={x}>{x}</li>)}
          </ol>
        </ModalShell>
      )}
      {viendo && <VentasPorSubir ventas={ventas} onCerrar={() => setViendo(false)} />}
    </>
  );
}

function VentasPorSubir({ ventas, onCerrar }) {
  const { esAdmin } = usePermissions();
  const enLinea = useEnLinea();
  const [subiendo, setSubiendo] = useState(false);
  const [quitando, setQuitando] = useState(null);

  const reintentar = async () => {
    setSubiendo(true);
    try { await colaVentas.subirTodo(); } finally { setSubiendo(false); }
  };

  return (
    <ModalShell
      title="Ventas hechas sin internet"
      size="lg"
      onClose={onCerrar}
      footer={[
        { texto: 'Cerrar', clase: 'btn-ghost', onClick: onCerrar },
        enLinea && ventas.length > 0 && { texto: subiendo ? 'Subiendo…' : 'Subir ahora', clase: 'btn-primary', onClick: () => !subiendo && reintentar() },
      ].filter(Boolean)}
    >
      <div className={s.hint}>
        Están guardadas en este equipo y se suben solas. No borres los datos del navegador ni las vuelvas a cargar a mano.
      </div>
      <Table
        cols={[{ h: 'Código' }, { h: 'Vendida' }, { h: 'Cliente' }, { h: 'Pago' }, { h: 'Total', num: true }, { h: 'Estado' }, ...(esAdmin ? [{ h: '' }] : [])]}
        empty="Ya están todas subidas."
      >
        {ventas.toReversed().map((v) => (
          <tr key={v.clave}>
            <td className={s.mono}>{codigoDe(v.clave)}</td>
            <td>{fmtFechaHora(v.creada)}</td>
            <td>{v.venta.clienteNombre}</td>
            <td>{v.cobro.pagos.map((x) => MEDIOS_PAGO[x.medio] ?? x.medio).join(' + ') || 'Cuenta corriente'}</td>
            <td className={s.num}><strong>{money(v.total)}</strong></td>
            <td>{v.error || 'Esperando para subir'}</td>
            {esAdmin && (
              <td>
                {quitando === v.clave ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Btn variant="btn-delete" small onClick={() => colaVentas.quitar(v.clave)}>Sí, borrarla</Btn>
                    <Btn small onClick={() => setQuitando(null)}>No</Btn>
                  </div>
                ) : <Btn small onClick={() => setQuitando(v.clave)} title="La venta no va a quedar registrada en ningún lado">Quitar</Btn>}
              </td>
            )}
          </tr>
        ))}
      </Table>
    </ModalShell>
  );
}
