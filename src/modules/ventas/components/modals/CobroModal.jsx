import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useVentas } from '../../context/VentasContext.jsx';
import { useResource } from '../../hooks/useResource.js';
import { ventasApi } from '../../services/ventas.api.js';
import { MEDIOS_PAGO, nroComprobante } from '../../domain/constants.js';
import { faltaPorMedios, mediosPermitidos, r2 } from '../../domain/pos.js';
import { sugerirImporteCuenta, validarTransferenciaProveedor } from '../../domain/cuentasProveedor.js';
import { admiteVuelto, errorVueltoFila, totalVueltos, transferidoDeFila, vueltoDeFila, vueltoParaEnviar } from '../../domain/vueltoTransferencia.js';
import { CuentaProveedorPicker } from '../CuentaProveedorPicker.jsx';
import { FacturaACuit } from '../FacturaACuit.jsx';
import { Table, Btn, Di, ModalShell, VentaTag, money, fmtFechaHora, s } from '../ui.jsx';
import { configImpresion, imprimirVenta } from '@core/services/imprimir.js';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { leerTokenTerminal } from '@core/auth/terminal.js';
import { enDireccionVieja } from '@core/services/direccion.js';
import p from '../../styles/Pos.module.css';
import { horaAr } from '@shared/utils/hora.js';

/**
 * COBRO
 * ============================================================================
 * El último paso del ticket: **confirma el borrador**, no crea una venta nueva.
 * Lo que se emite es exactamente lo último que se guardó del ticket abierto, y
 * recién en ese momento se asigna número y se descuenta stock.
 *
 * Dos formas de cerrar, con su atajo:
 *  - **Liquidar (F10)**: comprobante interno (ticket), siempre al contado.
 *  - **Facturar (F8)**: comprobante fiscal; la letra la resuelve el backend
 *    según la condición de IVA de la empresa y la del cliente. Admite contado o
 *    cuenta corriente.
 *
 * Y dos condiciones de pago que no se mezclan:
 *  - **Contado**: los medios de pago tienen que sumar el total exacto (el
 *    backend lo revalida). El vuelto se calcula aparte, sobre lo que el cliente
 *    entrega en mano; no se guarda porque el cajón neto es el total.
 *  - **Cuenta corriente**: no lleva pagos. El dinero entra después con un
 *    recibo de cobranza, y ahí se imputa a este comprobante.
 *
 * DISEÑO DE CAJA: lo justo para cobrar rápido. El total grande, el foco entra
 * directo en "Con cuánto paga" (Enter cobra; vacío = pagó justo) y el vuelto
 * salta a la vista. El selector Contado/Cta.Cte. solo existe si ESTE cliente
 * tiene cuenta corriente habilitada — si no, toda venta es al contado y no hay
 * nada que elegir. Los medios de pago arrancan en efectivo por el total.
 *
 * EL CAMBIO (0236): con `cambio` (la nota de crédito de una devolución, elegida
 * en el punto de venta) la nota paga primero y los medios cubren solo la
 * diferencia. Si la nota alcanza para todo, lo que sobra se devuelve en el acto:
 * en efectivo del cajón o por el mismo medio, y hay que elegirlo.
 *
 * VUELTO DE UNA TRANSFERENCIA (0258): si el cliente ya transfirió MÁS que lo que
 * paga (le dijeron otro total), el renglón de la transferencia sigue con lo que
 * paga de la venta y se tilda «Transfirió más que esto»: se carga lo que dice
 * su comprobante y la diferencia sale del cajón como vuelto. El servidor deja
 * ese vuelto como un egreso del turno atado a la venta, y a la cuenta disponible
 * (o a Mercado Pago) le cuenta lo transferido completo.
 */
const TERC = 'transferencia_proveedor';
/** El medio de pantalla del cobro por QR de Mercado Pago (0126). */
const QR_MP = 'qr_mp';
const etiquetaMedio = (m) => (m === QR_MP ? 'QR Mercado Pago' : MEDIOS_PAGO[m] ?? m);
const CREDITO = 'tarjeta_credito';
/* Los planes que existen. Lista cerrada, igual que en la API: un campo libre
 * dejaría cobrar "en 4" sin tener % cargado para 4, y el recargo saldría 0. */
const PLANES = [1, 3, 6];

export function CobroModal({
  ventaId, totales, clienteId, cajaSesionId, onCobrado, facturaInterna = false, mayorista = null, onVolverMinorista = null,
  descuentosMedio = [], onSacarDescuentos = null, cambioDescuento = null, onCambiarDescuento = null,
  ofertasMedio = null, onSacarOfertas = null,
  cambio = null, cambioSinUsar = null,
}) {
  const { getCliente, config, ctx, closeModal, toast, operadorId } = useVentas();
  const cliente = getCliente(clienteId);
  /*
   * PRECIO MAYORISTA EN EL TICKET (1/10/2026): se cobra solo con sus medios
   * ("efectivo y transferencia") y al contado. `mayorista` = { medios,
   * articulos, modalidad } o null. El servidor lo vuelve a validar.
   */
  const soloMayorista = mayorista?.medios?.length ? mayorista.medios : null;
  /** La parte del ticket a precio mayorista (con IVA): esa va con sus medios; el resto, con cualquiera. */
  const parteMayorista = soloMayorista ? Math.min(Number(mayorista.monto) || 0, Number(totales.total) || 0) : 0;
  /** Todo el ticket es mayorista: no hay parte minorista que se pueda pagar con otro medio. */
  const todoMayorista = !!soloMayorista && r2(Number(totales.total) - parteMayorista) <= 0.02;
  /*
   * DESCUENTO CON NOMBRE QUE EXIGE UN MEDIO (8/10/2026, pedido del dueño): el
   * cobro ofrece SOLO ese medio y al contado desde que se abre, en vez de dejar
   * cargar otro y rebotar al confirmar. El servidor lo vuelve a validar.
   * Choque: dos descuentos con medios distintos, o un medio que no sirve para
   * la parte mayorista — no hay forma de cobrar sin sacar el descuento.
   */
  /* 0208: cada descuento puede aceptar varios medios; valen los que aceptan TODOS
   * (null = ninguno exige, [] = choque). */
  const permitidosDesc = mediosPermitidos(descuentosMedio);
  const mediosDescuento = permitidosDesc?.length ? permitidosDesc : null;
  const legibles = (lista) => lista.map((m) => MEDIOS_PAGO[m] || m).join(' o ');
  const nombresDescuento = descuentosMedio.map((d) => `«${d.nombre}»`).join(' y ');
  /* El otro % del mismo descuento (0149): pasar al de efectivo, o volver al general. */
  const aEfectivo = cambioDescuento?.haciaEfectivo && onCambiarDescuento ? cambioDescuento : null;
  const aGeneral = cambioDescuento && !cambioDescuento.haciaEfectivo && onCambiarDescuento ? cambioDescuento : null;
  const choqueDescuento = permitidosDesc && !permitidosDesc.length
    ? `${nombresDescuento} piden medios distintos (${descuentosMedio.map((d) => legibles(d.medios)).join(' / ')}): no se pueden cumplir los dos.`
    : mediosDescuento && soloMayorista && !mediosDescuento.some((m) => soloMayorista.includes(m))
      ? `${nombresDescuento} pide ${legibles(mediosDescuento)}, y la parte mayorista va solo con ${legibles(soloMayorista)}.`
      : '';
  /* Con qué arranca el cobro: efectivo si el descuento lo acepta (o no pide nada), si no el primero que pide. */
  const medioInicial = mediosDescuento
    ? (mediosDescuento.includes('efectivo') ? 'efectivo' : mediosDescuento[0])
    : (soloMayorista && !soloMayorista.includes('efectivo') ? soloMayorista[0] : 'efectivo');

  /* El cambio: cuánto paga la nota, y lo que sobra de ella si alcanza para todo. */
  const creditoNc = cambio ? r2(Math.min(cambio.saldo, Number(totales.total) || 0)) : 0;
  const sobraNc = cambio ? r2(cambio.saldo - creditoNc) : 0;
  const efectivoAlcanza = !!cambio && cambio.efectivoDisponible + 0.009 >= sobraNc;
  /** Cómo se devuelve lo que sobra de la nota: '' | 'efectivo' | 'medio'. */
  const [sobrante, setSobrante] = useState('');
  const pagoNc = creditoNc > 0 ? [{ medio: 'nota_credito', importe: creditoNc, ncVentaId: cambio.id }] : [];

  const [condicionPago, setCondicionPago] = useState('contado');
  const [pagos, setPagos] = useState(() => [{
    medio: medioInicial,
    importe: String(r2(totales.total - creditoNc)), cuentaDisponibleId: null,
  }]);
  const [entregado, setEntregado] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [enviando, setEnviando] = useState(false);
  /* EL CANDADO DEL DOBLE F8 VA CON useRef (26/9/2026): el `enviando` del
   * estado recién cambia en el próximo render, así que dos teclas seguidas
   * pasaban las dos. La API ya no duplica (una emisión por venta), pero el
   * segundo cobro llegaba a mostrar un error con el cliente enfrente. */
  const enviandoRef = useRef(false);
  /*
   * FACTURA A UN CUIT (0125): solo vendiendo a Consumidor Final, al contado y
   * en una sucursal que factura con ARCA. `aCuit` = null (no se usa) o
   * `{ cuit, manual, nombre, letra, listo }` (ver FacturaACuit).
   */
  const [aCuit, setACuit] = useState(null);
  const ofreceCuit = !!config.arcaHabilitado && !facturaInterna && !!cliente?.esConsumidorFinal;
  // Marcar «resuelto a mano» un cobro pagado sin venta: solo administración (la API lo exige igual).
  const { esAdmin: puedeResolver } = usePermissions();
  // Si deja de aplicar (pasó a cuenta corriente), no queda un CUIT colgado.
  useEffect(() => { if (!ofreceCuit || condicionPago !== 'contado') setACuit(null); }, [ofreceCuit, condicionPago]);

  /*
   * SIN REDONDEO DEL COBRO (se sacó el 8/9, por pedido del dueño).
   *
   * Entre el 27/8 y esa fecha, el modal ofrecía "llevar el total al próximo
   * número redondo" (los $7 de "$39.893 → $39.900") y el servidor lo
   * materializaba como un extra llamado "Redondeo". Se cobraba de más y el
   * ticket lo listaba como un renglón, que es justamente lo que molestaba:
   * el papel decía "Redondeo" sin que el cliente entendiera qué compró.
   *
   * Ahora se cobra el total EXACTO. `totalCobrar` queda porque es el número
   * que miran las validaciones, el vuelto y los pagos — solo que ya no le
   * suma nada. Con un cambio (0236) es lo que la nota no cubre.
   *
   * Los tickets viejos que ya tienen el renglón se siguen imprimiendo igual:
   * el extra quedó guardado en la venta y sacarlo del papel dejaría un total
   * que no cierra con su detalle.
   */
  const totalCobrar = r2(totales.total - creditoNc);

  // El foco entra directo en "Con cuánto paga". Diferido porque el focus-trap
  // del Dialog de MUI corre después del montaje y pisa un autoFocus normal.
  const pagaRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => pagaRef.current?.focus(), 80);
    return () => clearTimeout(t);
  }, []);

  const ctaCteDisponible = !!config.ctaCteHabilitada && !!cliente?.ctaCteHabilitada;

  // El crédito se consulta solo si el camino de cuenta corriente está en juego.
  const { data: cuenta } = useResource(
    `cobro-cuenta:${clienteId}`,
    () => ventasApi.cuentaCliente(clienteId),
    { enabled: ctaCteDisponible && condicionPago === 'cuenta_corriente' },
  );

  /*
   * COBRO CON QR DE MERCADO PAGO (0126). Solo si ESTE equipo tiene su caja de
   * Mercado Pago (Ventas › Configuración › Mercado Pago): el monto va al QR
   * pegado en este mostrador. `qr_mp` es un medio de la pantalla; la venta lo
   * guarda como «QR / billetera» con el número de operación de Mercado Pago.
   */
  const terminalToken = leerTokenTerminal();
  const { data: miCajaMp } = useResource(
    `mp-mi-caja:${terminalToken || '-'}`,
    () => ventasApi.mpMiCaja(terminalToken),
    { enabled: !!terminalToken },
  );
  const cajaMp = miCajaMp?.configurado && miCajaMp?.caja ? miCajaMp.caja : null;
  /* POR QUÉ NO ESTÁ EL QR (5/10/2026): una PC que cobraba con QR lo perdió por
   * entrar por la dirección vieja, y nadie veía por qué. Ahora se dice. */
  const sinQrMp = cajaMp ? ''
    : enDireccionVieja() ? 'estás en la dirección vieja del ERP. Entrá por erp.saboryaroma.com, donde está registrado este equipo.'
      : !terminalToken ? 'este equipo no está registrado (Sistema › Este equipo).'
        : miCajaMp?.motivo ? miCajaMp.motivo
          : miCajaMp?.caja && !miCajaMp.configurado ? 'Mercado Pago no está configurado en el servidor.' : '';

  const medios = useMemo(() => {
    const habilitados = (config.mediosPago ?? []).filter((m) => MEDIOS_PAGO[m]);
    let base = habilitados.length ? habilitados : Object.keys(MEDIOS_PAGO);
    // Todo mayorista: solo sus medios. Con parte minorista, todos (la regla la mide `faltaMayorista`).
    if (todoMayorista) {
      const permitidos = base.filter((m) => soloMayorista.includes(m));
      base = permitidos.length ? permitidos : soloMayorista.filter((m) => MEDIOS_PAGO[m]);
    }
    // El descuento que exige medios deja solo esos (aunque no estén entre los habilitados: lo pide el dueño).
    if (mediosDescuento) base = mediosDescuento.filter((m) => MEDIOS_PAGO[m]);
    // El QR de Mercado Pago se guarda como «QR / billetera».
    const qrSirve = mediosDescuento ? mediosDescuento.includes('qr') : (!todoMayorista || soloMayorista.includes('qr'));
    return cajaMp && qrSirve ? [...base, QR_MP] : base;
  }, [config.mediosPago, cajaMp, soloMayorista, todoMayorista, mediosDescuento?.join(',')]);

  /*
   * EL RECARGO POR CUOTAS (0100). El total que se cobra deja de ser el de la
   * mercadería: financiar cuesta, y ese costo se le traslada al cliente.
   *
   * LA BASE ES LO QUE QUEDA PARA LA TARJETA, no el total de la venta: si el
   * cliente paga la mitad en efectivo, el recargo corre sobre la otra mitad.
   * Cobrarle financiación a la plata que puso en mano sería cobrarle de más.
   *
   * El importe de ese renglón NO se tipea: sale de la cuenta. La cajera elige
   * el plan y el sistema dice cuánto pasa por el posnet — que es el número que
   * de verdad se aprieta en la terminal. La API lo recalcula igual: acá se
   * muestra, allá se decide.
   */
  const idxPlan = pagos.findIndex((x) => x.medio === CREDITO && x.cuotas);
  const pctRecargo = idxPlan >= 0 ? Number(config[`recargoCuotas${pagos[idxPlan].cuotas}`]) || 0 : 0;
  const baseTarjeta = idxPlan < 0 ? 0 : r2(totalCobrar - r2(pagos.reduce(
    (a, x, j) => (j === idxPlan ? a : a + (Number(x.importe) || 0)), 0,
  )));
  const recargo = pctRecargo > 0 && baseTarjeta > 0 ? r2((baseTarjeta * pctRecargo) / 100) : 0;
  /** Los pagos con el renglón financiado ya resuelto: es lo que se manda y lo que se suma. */
  const pagosReales = idxPlan < 0
    ? pagos
    : pagos.map((x, j) => (j === idxPlan ? { ...x, importe: r2(baseTarjeta + recargo) } : x));
  const totalFinal = r2(totalCobrar + recargo);

  const pagado = r2(pagosReales.reduce((a, x) => a + (Number(x.importe) || 0), 0));
  const faltante = r2(totalFinal - pagado);
  /*
   * LA PARTE MAYORISTA, CUBIERTA CON SUS MEDIOS (1/10/2026). Lo cargado con
   * efectivo o transferencia tiene que llegar a la parte mayorista; con
   * tarjeta o QR se puede cobrar, como mucho, el resto. Al contado: a cuenta
   * corriente la regla se aplica al cobrar la factura.
   */
  const conMediosMayorista = soloMayorista
    ? r2(pagosReales.filter((x) => soloMayorista.includes(x.medio === QR_MP ? 'qr' : x.medio)).reduce((a, x) => a + (Number(x.importe) || 0), 0))
    : 0;
  // Lo exigido nunca supera lo pagado: pagar TODO con efectivo siempre cumple (mismo criterio que el servidor).
  const faltaMayorista = soloMayorista && condicionPago === 'contado' ? r2(Math.min(parteMayorista, pagado) - conMediosMayorista) : 0;
  const legiblesMayorista = soloMayorista ? soloMayorista.map((m) => MEDIOS_PAGO[m] || m).join(' o ') : '';

  /*
   * OFERTAS «SOLO EN EFECTIVO» (3/12/2026, pedido del dueño). Lo que está en
   * oferta se cobra con su medio; el resto del ticket, con cualquiera. Se mide
   * junto con la parte mayorista (`faltaPorMedios`): la misma plata no cubre
   * dos partes. No va a cuenta corriente. El servidor lo vuelve a validar.
   */
  const partesOferta = ofertasMedio?.partes ?? [];
  const hayOfertasMedio = partesOferta.length > 0;
  /* Con la nota de crédito del cambio incluida, como los manda el cobro: el servidor
   * la cuenta como pago (no es efectivo), y si acá no estuviera la cuenta daría distinto. */
  const pagosPorMedio = [...pagoNc, ...pagosReales].map((x) => ({ medio: x.medio === QR_MP ? 'qr' : x.medio, importe: x.importe }));
  const faltaOferta = hayOfertasMedio && condicionPago === 'contado' ? faltaPorMedios(partesOferta, pagosPorMedio) : null;
  /** Por cada juego de medios, qué ofertas lo piden y cuánto suman sus renglones. */
  const gruposOferta = useMemo(() => {
    const m = new Map();
    for (const o of ofertasMedio?.ofertas ?? []) {
      const k = o.medios.join(',');
      const g = m.get(k) ?? { medios: o.medios, nombres: [], monto: 0 };
      g.nombres.push(`«${o.nombre}»`);
      g.monto = r2(g.monto + partesOferta.filter((x) => x.ofertaId === o.id).reduce((a, x) => a + x.monto, 0));
      m.set(k, g);
    }
    return [...m.values()];
  }, [ofertasMedio]);

  /*
   * TRANSFERENCIA A CUENTA DE PROVEEDOR: las cuentas abiertas se piden recién
   * cuando algún renglón elige ese medio, y frescas en cada cobro — el resto
   * de cada cuenta cambia con cada venta de cualquier sucursal. La API
   * revalida con candado; acá el rechazo se ve antes de apretar.
   */
  const hayTerc = condicionPago === 'contado' && pagos.some((x) => x.medio === TERC);
  const { data: cuentasTerc, loading: cargandoTerc, error: errorTerc, reload: recargarTerc } = useResource(
    'cuentas-para-cobrar', ventasApi.cuentasParaCobrar, { enabled: hayTerc },
  );
  const avisoTerc = useMemo(() => {
    if (!hayTerc) return null;
    for (const x of pagos) {
      if (x.medio !== TERC || !(Number(x.importe) > 0)) continue;
      /* Con vuelto (0258) a la cuenta le llega lo TRANSFERIDO, y la plata ya está ahí. */
      const m = validarTransferenciaProveedor(
        transferidoDeFila(x), (cuentasTerc ?? []).find((c) => c.id === x.cuentaDisponibleId), totalCobrar, x.deMas || vueltoDeFila(x) > 0,
      );
      if (m) return m;
    }
    return null;
  }, [hayTerc, pagos, cuentasTerc, totalCobrar]);

  /**
   * Medios que EXIGEN factura (configuración, 19/8/2026): un peso cobrado con
   * uno de estos bloquea "Liquidar" — la venta sale facturada sí o sí. Solo
   * cuentan los renglones con importe: una transferencia en $0 no obliga.
   * La API lo revalida al confirmar; acá se avisa ANTES de apretar.
   */
  const medioExigeFactura = useMemo(() => {
    if (condicionPago !== 'contado') return null;
    const exigen = config.mediosFacturar ?? [];
    const usado = pagos.find((x) => Number(x.importe) > 0 && exigen.includes(x.medio));
    return usado ? etiquetaMedio(usado.medio) : null;
  }, [pagos, condicionPago, config.mediosFacturar]);

  const efectivoAsignado = r2(
    pagos.filter((x) => x.medio === 'efectivo').reduce((a, x) => a + (Number(x.importe) || 0), 0),
  );
  const hayEfectivo = efectivoAsignado > 0;
  const vuelto = entregado === '' ? null : r2(Number(entregado) - efectivoAsignado);
  /* EL VUELTO DE LAS TRANSFERENCIAS (0258): lo transferido de más, que sale del cajón. */
  const vueltoTransf = condicionPago === 'contado' ? totalVueltos(pagos) : 0;
  const errorVuelto = condicionPago === 'contado' ? (pagos.map(errorVueltoFila).find(Boolean) ?? null) : null;
  /* Los medios suman de más y hay una transferencia sin vuelto: casi seguro es eso. */
  const sugerirVuelto = condicionPago === 'contado' && pagos.some((x) => admiteVuelto(x) && !x.conVuelto && Number(x.importe) > 0);

  const excedeCredito = useMemo(() => {
    if (condicionPago !== 'cuenta_corriente' || !cuenta || !cliente?.limiteCredito) return false;
    return cuenta.saldo + totales.total > cliente.limiteCredito + 1e-9;
  }, [condicionPago, cuenta, cliente, totales.total]);

  /* ------------------------------- Pagos ------------------------------- */
  // Cambiar de medio suelta la cuenta de proveedor que pudiera tener el renglón.
  const setPago = (i, campo, valor) =>
    setPagos((ps) => ps.map((x, j) => (j === i
      ? {
        ...x, [campo]: valor,
        ...(campo === 'medio' && valor !== TERC ? { cuentaDisponibleId: null, deMas: false } : {}),
        ...(campo === 'medio' && !admiteVuelto({ medio: valor }) ? { conVuelto: false, transfirio: '' } : {}),
      }
      : x)));
  /** Lo que le queda por cobrar a la venta para el renglón `i` (el total menos los otros renglones). */
  const restoPara = (ps, i) => r2(totalCobrar - ps.reduce((a, y, k) => (k === i ? a : a + (Number(y.importe) || 0)), 0));
  /** Al elegir la cuenta se propone el importe: lo que le falta, o lo que resta de la venta. */
  const elegirCuenta = (i, cuenta) => setPagos((ps) => ps.map((x, j) => {
    if (j !== i) return x;
    if (!cuenta) return { ...x, cuentaDisponibleId: null, deMas: false };
    return { ...x, cuentaDisponibleId: cuenta.id, deMas: false, importe: String(sugerirImporteCuenta(cuenta, restoPara(ps, i))) };
  }));
  /**
   * EL CLIENTE YA LE TRANSFIRIÓ DE MÁS (21/11/2026): tildado, el renglón toma
   * todo lo que le queda a la venta (se corrige a mano si transfirió menos);
   * destildado, vuelve a lo que le falta a la cuenta.
   */
  const marcarDeMas = (i, deMas, cuenta) => setPagos((ps) => ps.map((x, j) => (j !== i ? x : {
    ...x, deMas, importe: String(deMas ? restoPara(ps, i) : sugerirImporteCuenta(cuenta, restoPara(ps, i))),
  })));
  /** El renglón nuevo arranca con lo que falta: el caso típico es partir el pago. */
  const agregarPago = () => setPagos((ps) => {
    const asignado = r2(ps.reduce((a, x) => a + (Number(x.importe) || 0), 0));
    const resto = Math.max(0, r2(totalCobrar - asignado));
    return [...ps, {
      medio: medios.find((m) => m !== 'efectivo') || medios[0],
      importe: resto > 0 ? String(resto) : '',
      cuentaDisponibleId: null,
    }];
  });
  const quitarPago = (i) => setPagos((ps) => (ps.length > 1 ? ps.filter((_, j) => j !== i) : ps));
  /** Completa este renglón con lo que falta para llegar al total. */
  const completar = (i) => {
    setPago(i, 'importe', String(Math.max(0, restoPara(pagos, i))));
  };
  /** Reparte el total en partes iguales entre los medios cargados. */
  const dividir = () => setPagos((ps) => {
    const parte = r2(totalCobrar / ps.length);
    return ps.map((x, i) => ({
      ...x,
      // El último absorbe el centavo del redondeo para que sume exacto.
      importe: String(i === ps.length - 1 ? r2(totalCobrar - parte * (ps.length - 1)) : parte),
    }));
  });

  /* ------------------------------ Confirmar ------------------------------ */

  /* ------------------------ Cobro con QR de Mercado Pago ------------------------ */
  const montoQrMp = r2(pagos.filter((x) => x.medio === QR_MP).reduce((a, x) => a + (Number(x.importe) || 0), 0));
  const [cobroQr, setCobroQr] = useState(null);
  const [ocupadoQr, setOcupadoQr] = useState(false);
  const ocupadoQrRef = useRef(false);
  const cerrandoQrRef = useRef(false);
  const [motivoResuelto, setMotivoResuelto] = useState('');

  // Si la pantalla se recargó con un cobro en curso, se retoma.
  useEffect(() => {
    let vivo = true;
    ventasApi.mpCobroDeVenta(ventaId)
      .then((c) => { if (vivo && c && ['esperando', 'procesando', 'error'].includes(c.estado)) setCobroQr(c); })
      .catch(() => { /* sin Mercado Pago: nada que retomar */ });
    return () => { vivo = false; };
  }, [ventaId]);

  const iniciarCobroQr = async (tipo) => {
    if (enviandoRef.current) return;
    if (pagos.some((x) => x.medio === CREDITO && x.cuotas && Number(x.importe) > 0)) { toast('Con QR de Mercado Pago no se combina crédito en cuotas.', 'err'); return; }
    if (pagos.some((x) => x.medio === TERC && Number(x.importe) > 0)) { toast('Con QR de Mercado Pago no se combina transferencia a proveedor.', 'err'); return; }
    enviandoRef.current = true; setEnviando(true);
    try {
      const c = await ventasApi.mpCrearCobro({
        ventaId,
        terminalToken,
        montoQr: montoQrMp,
        confirmar: {
          tipo,
          cajaSesionId: cajaSesionId ?? undefined,
          operadorId: operadorId ?? undefined,
          observaciones,
          pagos: [...pagoNc, ...pagosReales.filter((x) => x.medio !== QR_MP && Number(x.importe) > 0).map((x) => ({ medio: x.medio, importe: r2(x.importe), ...vueltoParaEnviar(x) }))],
          ...(aCuit && tipo === 'factura' ? { facturaCuit: { cuit: aCuit.cuit, ...(aCuit.manual ? { manual: aCuit.manual } : {}) } } : {}),
        },
      });
      setCobroQr(c);
    } catch (e) {
      toast(e?.data?.message || 'No se pudo mandar el cobro al QR.', 'err');
    } finally {
      enviandoRef.current = false; setEnviando(false);
    }
  };

  // Mientras espera: se consulta cada 2 s (el servidor, a su vez, le pregunta a Mercado Pago).
  const cobroQrId = cobroQr?.id;
  const cobroQrVivo = !!cobroQr && ['esperando', 'procesando'].includes(cobroQr.estado);
  useEffect(() => {
    if (!cobroQrVivo) return undefined;
    let vivo = true;
    const t = setInterval(async () => {
      try { const c = await ventasApi.mpCobro(cobroQrId); if (vivo) setCobroQr(c); } catch { /* sin red un momento: sigue */ }
    }, 2000);
    return () => { vivo = false; clearInterval(t); };
  }, [cobroQrId, cobroQrVivo]);

  // Cuando cambia el estado: pagado → se imprime y se cierra; cancelado/vencido → vuelve al cobro.
  useEffect(() => {
    if (!cobroQr) return;
    if (cobroQr.estado === 'pagado' && !cerrandoQrRef.current) {
      cerrandoQrRef.current = true;
      (async () => {
        try {
          const venta = await ventasApi.venta(ventaId);
          toast(`Pago recibido por Mercado Pago: ${money(cobroQr.monto)}.`, 'ok');
          await finalizar(venta, cobroQr.tipo);
        } catch {
          toast('El pago entró y la venta quedó cerrada. Si no salió el papel, reimprimila desde Ventas.', 'ok');
          closeModal();
        }
      })();
    } else if (cobroQr.estado === 'cancelado' || cobroQr.estado === 'vencido') {
      toast(cobroQr.estado === 'vencido' ? 'El cobro por QR venció sin pago: el ticket sigue abierto.' : 'Cobro por QR cancelado: el ticket sigue abierto.', 'ok');
      setCobroQr(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cobroQr?.estado]);

  /*
   * «EL CLIENTE YA PAGÓ» (3/10/2026): el primer cobro real quedó esperando con
   * la plata acreditada. Si el aviso no aparece, la caja busca los pagos
   * aprobados por el monto, elige el del cliente y confirma; el servidor lo
   * verifica en Mercado Pago antes de cerrar. Mientras, la consulta de cada
   * 2 s sigue: si el pago aparece solo, la venta se cierra igual.
   */
  const [rescate, setRescate] = useState(null); // null | { cargando, pagos, desde, error, elegido }
  const vinculandoRef = useRef(false);
  const [vinculando, setVinculando] = useState(false);
  const buscarPagosQr = async () => {
    setRescate({ cargando: true, pagos: [], desde: null, error: '', elegido: null });
    try {
      const r = await ventasApi.mpPagosCandidatos(cobroQr.id);
      setRescate({ cargando: false, pagos: r?.pagos ?? [], desde: r?.desde ?? null, error: '', elegido: null });
    } catch (e) {
      setRescate({ cargando: false, pagos: [], desde: null, error: e?.data?.message || 'No se pudieron consultar los pagos.', elegido: null });
    }
  };
  const vincularPagoQr = async () => {
    if (vinculandoRef.current || !rescate?.elegido) return;
    vinculandoRef.current = true; setVinculando(true);
    try {
      const c = await ventasApi.mpVincular(cobroQr.id, rescate.elegido.id);
      setRescate(null);
      setCobroQr(c);
    } catch (e) {
      toast(e?.data?.message || 'No se pudo vincular el pago.', 'err');
    } finally {
      vinculandoRef.current = false; setVinculando(false);
    }
  };
  const horaDe = (iso) => (iso ? horaAr(iso, { segundos: true }) : '');

  const accionQr = async (fn) => {
    if (ocupadoQrRef.current) return;
    ocupadoQrRef.current = true; setOcupadoQr(true);
    try { setCobroQr(await fn()); } catch (e) { toast(e?.data?.message || 'No se pudo.', 'err'); } finally { ocupadoQrRef.current = false; setOcupadoQr(false); }
  };

  /** Lo que pasa DESPUÉS de cobrar: avisos de ARCA, el papel y cerrar el cobro. Lo usa también el cobro por QR. */
  const finalizar = async (venta, tipo) => {
    /*
     * ARCA CAÍDO ≠ VENTA CAÍDA (0073): si se pidió factura y el servicio no
     * contestó, la venta salió igual como ticket provisorio y quedó en la
     * pestaña Sin facturar. El cajero se entera ACÁ, con el cliente enfrente
     * — el ticket que imprime ya lleva la leyenda.
     */
    if (tipo === 'factura' && venta.facturarPendiente) {
      toast(venta.facturarPorCaida
        ? 'ARCA no respondió: la venta se cobró igual y sale el ticket con la leyenda "servicio caído de ARCA". Quedó en Ventas › Caídas por ARCA para facturarla cuando vuelva.'
        : `ARCA no aceptó la factura: ${venta.facturarMotivo || 'sin detalle'}. La venta se cobró igual con un ticket provisorio; corregí el dato y facturala desde Ventas › Caídas por ARCA.`,
      'err');
    }
    // Ticket automático (se apaga en Sistema › Impresión). El último queda
    // guardado para "Reimprimir" desde la registradora.
    try { localStorage.setItem('crm_ultimo_ticket', String(venta.id)); } catch { /* privado */ }
    /*
     * DE ACÁ EN ADELANTE LA VENTA YA ESTÁ HECHA, y lo que falla es el papel.
     *
     * `configImpresion()` es OTRA llamada HTTP: con la conexión colgada del
     * celular puede fallar sola, después de una venta perfectamente
     * registrada. Antes eso caía en el `catch` de abajo y sacaba "No se pudo
     * registrar la venta" — mentira, y la misma mentira que se acaba de
     * arreglar arriba: la cajera la rehacía. Un problema de impresora no
     * puede parecerse a una venta fallada.
     *
     * Con CAE sale la FACTURA (con su QR) y no el ticket: `imprimirVenta`
     * decide, para que las tres pantallas que sacan papel coincidan.
     */
    try {
      const { impresion } = await configImpresion();
      if (impresion.imprimirTicketAlCobrar) {
        await imprimirVenta(venta, { moneda: money, fechaHora: fmtFechaHora });
      }
    } catch {
      toast('La venta se registró bien, pero no se pudo imprimir: reimprimila desde Ventas.', 'err');
    }
    // El vuelto a entregar: el del efectivo y el de las transferencias de más (0258).
    onCobrado(venta, r2((vuelto && vuelto > 0 ? vuelto : 0) + vueltoTransf));
  };

  /** `tipo`: 'ticket' liquida, 'factura' emite comprobante fiscal. */
  const confirmar = async (tipo) => {
    if (enviandoRef.current) return;
    if (aCuit && tipo === 'ticket') {
      toast('Estás facturando a un CUIT: tocá Facturar (F8), o «Quitar» para liquidar.', 'err');
      return;
    }
    if (aCuit && !aCuit.listo) {
      toast('Buscá el CUIT en ARCA (o cargá los datos a mano) antes de facturar.', 'err');
      return;
    }
    if (tipo === 'ticket' && condicionPago !== 'contado') {
      toast('Liquidar es al contado. Para cuenta corriente, facturá (F8).', 'err');
      return;
    }
    // El botón nunca es un no-op silencioso: si Liquidar está bloqueado, acá
    // está el porqué (el mismo que muestra el aviso de abajo).
    if (tipo === 'ticket' && medioExigeFactura) {
      toast(`${medioExigeFactura} exige factura: facturá (F8) o cambiá el medio de pago.`, 'err');
      return;
    }
    if (condicionPago === 'contado' && Math.abs(faltante) > 0.01) {
      toast(faltante > 0 ? `Faltan ${money(faltante)}.` : `Sobran ${money(-faltante)}.`, 'err');
      return;
    }
    if (avisoTerc) { toast(avisoTerc, 'err'); return; }
    if (errorVuelto) { toast(errorVuelto, 'err'); return; }
    if (choqueDescuento) { toast(`${choqueDescuento} Sacá el descuento para cobrar.`, 'err'); return; }
    if (faltaMayorista > 0.01) {
      toast(`Faltan ${money(faltaMayorista)} en ${legiblesMayorista} para cubrir la parte mayorista.`, 'err');
      return;
    }
    if (hayOfertasMedio && condicionPago !== 'contado') {
      toast('Las ofertas «solo con un medio» no van a cuenta corriente: cobrá al contado o sacá la oferta.', 'err');
      return;
    }
    if (faltaOferta) {
      toast(`Faltan ${money(r2(faltaOferta.exigido - faltaOferta.cargado))} en ${legibles(faltaOferta.medios)} para cubrir ${faltaOferta.nombres.join(' y ')}.`, 'err');
      return;
    }
    if (excedeCredito && config.ctaCteBloquearSuperado) {
      toast('Supera el límite de crédito del cliente.', 'err');
      return;
    }
    if (sobraNc > 0.009 && !sobrante) {
      toast(`Sobran ${money(sobraNc)} de la nota de crédito: elegí si se devuelven en efectivo o por el mismo medio.`, 'err');
      return;
    }
    // Con QR de Mercado Pago no se confirma acá: el monto va al QR y la venta se cierra sola cuando entra el pago.
    if (montoQrMp > 0) { await iniciarCobroQr(tipo); return; }
    enviandoRef.current = true;
    setEnviando(true);
    try {
      let venta;
      try {
        venta = await ventasApi.confirmarVenta(ventaId, {
          tipo,
          condicionPago,
          cajaSesionId: cajaSesionId ?? undefined,
          usuarioId: ctx.usuarioId ?? undefined,
          // El relevo (0088): el cobro queda firmado por quien está en la caja.
          operadorId: operadorId ?? undefined,
          observaciones,
          // Factura a un CUIT (0125): solo el CUIT; los datos los pone ARCA en el servidor.
          ...(aCuit && tipo === 'factura' ? { facturaCuit: { cuit: aCuit.cuit, ...(aCuit.manual ? { manual: aCuit.manual } : {}) } } : {}),
          pagos: condicionPago === 'contado'
            ? [...pagoNc, ...pagosReales.filter((x) => Number(x.importe) > 0).map((x) => ({
              medio: x.medio, importe: r2(x.importe),
              // Lo transferido de más que sale del cajón (0258): el servidor lo vuelve a validar.
              ...vueltoParaEnviar(x),
              /* El PLAN, no el recargo ni el porcentaje: el servidor los
               * calcula con su propia configuración. Mandarle el monto sería
               * dejar que la caja declare cuánto de una venta es financiación. */
              ...(x.medio === CREDITO && x.cuotas ? { cuotas: Number(x.cuotas) } : {}),
              ...(x.medio === TERC ? { cuentaDisponibleId: x.cuentaDisponibleId, ...(x.deMas ? { deMas: true } : {}) } : {}),
            }))]
            : [],
          ...(sobraNc > 0.009 ? { sobranteCambio: sobrante } : {}),
        });
      } catch (e1) {
        /*
         * NO LLEGÓ LA RESPUESTA ≠ LA VENTA NO SE HIZO.
         *
         * El cliente corta a los 20 segundos (`timeoutMs`), y facturar llama a
         * ARCA — pedir un ticket de acceso nuevo ya son unos 10. Colgada de los
         * datos del celular, pasarse es normal. Cuando eso ocurre el navegador
         * corta pero **el servidor no se entera y termina la venta igual**, con
         * CAE incluido si alcanzó a pedirlo.
         *
         * Antes acá caía el mismo cartel que un rechazo de verdad ("No se pudo
         * registrar la venta"), así que la cajera no podía distinguir "no
         * salió" de "salió y no me enteré" — y con el cliente enfrente lo
         * natural es rehacerla, que es como se termina con la venta duplicada,
         * el stock descontado dos veces y DOS CAE para la misma compra. La
         * duplicación no era técnica sino humana, inducida por el mensaje.
         *
         * Así que no se adivina: se le PREGUNTA al servidor cómo quedó el
         * ticket. Los tres finales posibles se dicen con todas las letras, y el
         * único que pide acción es el del medio.
         */
        if (!e1?.sinRespuesta) throw e1;
        toast('Se cortó la conexión: averiguando si la venta salió. No toques nada.', 'ok');
        /*
         * SE PREGUNTA VARIAS VECES, no una.
         *
         * Que el navegador haya cortado a los 20 s no quiere decir que el
         * servidor haya terminado: puede seguir esperando a ARCA o a un candado
         * unos segundos más. Preguntando una sola vez se vería "borrador" y se
         * diría "no salió" **justo antes de que salga** — el peor momento
         * posible para mandarla a rehacer la venta.
         *
         * Cuatro intentos cada 2 s. Si igual se le escapa y la cajera rehace el
         * cobro, el candado de `confirmar` en la API es la red de abajo: el
         * segundo cobro se rechaza en vez de duplicar la venta.
         */
        let comoQuedo = null;
        for (let intento = 0; intento < 4; intento += 1) {
          try { comoQuedo = await ventasApi.venta(ventaId); } catch { comoQuedo = null; }
          if (comoQuedo && comoQuedo.estado !== 'borrador') break;
          if (intento < 3) await new Promise((r) => { setTimeout(r, 2000); });
        }

        if (!comoQuedo) {
          // Sigue sin haber conexión: NO sabemos. Es el único caso donde el
          // peor consejo posible sería "volvé a cobrarla".
          toast(
            'Se cortó la conexión y todavía no se puede averiguar si la venta salió. '
            + 'NO la rehagas: buscala en Ventas cuando vuelva internet.',
            'err',
          );
          return;
        }
        if (comoQuedo.estado === 'borrador') {
          toast('Se cortó la conexión y la venta no llegó a registrarse: el ticket sigue abierto, cobralo de nuevo.', 'err');
          return;
        }
        // Estaba hecha. Se sigue con ella como si la respuesta hubiera llegado:
        // imprime el ticket y cierra la venta en pantalla.
        venta = comoQuedo;
        toast('Se cortó la conexión, pero la venta ya se había registrado. Se sigue con esa — no la rehagas.', 'ok');
      }
      await finalizar(venta, tipo);
    } catch (e) {
      toast(e?.data?.message || 'No se pudo registrar la venta.', 'err');
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  };

  const pagosOk = condicionPago === 'cuenta_corriente'
    ? !(excedeCredito && config.ctaCteBloquearSuperado) && !hayOfertasMedio
    : Math.abs(faltante) <= 0.01 && !avisoTerc && !errorVuelto && !(faltaMayorista > 0.01) && !faltaOferta && !choqueDescuento && !(sobraNc > 0.009 && !sobrante);
  const puedeLiquidar = pagosOk && condicionPago === 'contado' && !medioExigeFactura && !enviando && !aCuit;
  const puedeFacturar = pagosOk && !enviando && (!aCuit || aCuit.listo);

  /* ------------------------------ Atajos ------------------------------ */
  useEffect(() => {
    const onKey = (e) => {
      if (cobroQr) return; // con un cobro por QR en pantalla, F8/F10 no hacen nada
      /* Con un medio que exige factura no hay ticket: F10 también factura (5/10/2026). */
      if (e.key === 'F10') { e.preventDefault(); if (medioExigeFactura) { if (puedeFacturar) confirmar('factura'); } else if (puedeLiquidar) confirmar('ticket'); }
      else if (e.key === 'F8') { e.preventDefault(); if (puedeFacturar) confirmar('factura'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puedeLiquidar, puedeFacturar, medioExigeFactura, condicionPago, pagos, observaciones, vuelto, aCuit]);

  if (cobroQr) {
    const esperando = ['esperando', 'procesando'].includes(cobroQr.estado);
    return (
      <ModalShell
        title="Cobro con QR de Mercado Pago"
        muted
        onClose={() => (esperando || cobroQr.estado === 'error'
          ? toast('Hay un cobro por QR sin terminar: esperá el pago, cancelalo o resolvelo antes de cerrar.', 'err')
          : closeModal())}
        footer={cobroQr.estado === 'error' ? [
          ...(puedeResolver ? [{ texto: 'Marcar resuelto a mano', clase: 'btn-ghost', onClick: () => (motivoResuelto.trim().length >= 5
            ? accionQr(() => ventasApi.mpResolver(cobroQr.id, motivoResuelto))
            : toast('Escribí qué se hizo con ese pago.', 'err')) }] : []),
          { texto: ocupadoQr ? 'Reintentando…' : 'Reintentar cerrar la venta', clase: 'btn-primary', onClick: () => accionQr(() => ventasApi.mpReintentar(cobroQr.id)) },
        ] : rescate && cobroQr.estado === 'esperando' ? [
          { texto: 'Volver a esperar', clase: 'btn-ghost', onClick: () => !vinculandoRef.current && setRescate(null) },
        ] : [
          { texto: ocupadoQr ? 'Cancelando…' : 'Cancelar cobro', clase: 'btn-ghost', onClick: () => cobroQr.estado === 'esperando' && accionQr(() => ventasApi.mpCancelar(cobroQr.id)) },
          ...(cobroQr.estado === 'esperando' ? [{ texto: 'El cliente ya pagó: buscar el pago', clase: 'btn-primary', onClick: buscarPagosQr }] : []),
        ]}
      >
        {cobroQr.estado === 'error' ? (
          <div style={{ display: 'grid', gap: 10 }}>
            <div className={cx(s.callout, s.warn)}><strong>El cliente pagó pero la venta no se pudo cerrar.</strong> {cobroQr.detalle}</div>
            <div className={s.hint}>
              No le vuelvas a cobrar: el pago ya está en Mercado Pago. Corregí la causa (por ejemplo, el stock) y tocá «Reintentar».
            </div>
            {puedeResolver && (
              <div className={s.field} style={{ marginBottom: 0 }}>
                <label htmlFor="mp-resuelto">Si no se va a cerrar (se le devolvió la plata desde Mercado Pago, o se hizo la venta de otra forma):</label>
                <input id="mp-resuelto" value={motivoResuelto} maxLength={300} placeholder="Qué se hizo con ese pago" onChange={(e) => setMotivoResuelto(e.target.value)} />
              </div>
            )}
          </div>
        ) : rescate && cobroQr.estado === 'esperando' ? (
          <div style={{ display: 'grid', gap: 10 }}>
            {rescate.cargando && <div className={s.hint} style={{ margin: 0 }}>Buscando en Mercado Pago los pagos de {money(cobroQr.monto)}…</div>}
            {rescate.error && <div className={cx(s.callout, s.warn)}>{rescate.error}</div>}
            {!rescate.cargando && !rescate.error && !rescate.elegido && (rescate.pagos.length ? (
              <>
                <div className={s.hint} style={{ margin: 0 }}>
                  Pagos <strong>aprobados</strong> de <strong>{money(cobroQr.monto)}</strong> recibidos desde las {horaDe(rescate.desde)}. Tocá el del cliente
                  (mirá la hora y el nombre en su comprobante).
                </div>
                <div style={{ display: 'grid', gap: 6 }}>
                  {rescate.pagos.map((x) => (
                    <button
                      key={x.id} type="button" className="btn-ghost"
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, textAlign: 'left', padding: '10px 12px', border: '1px solid var(--crm-border, #d0d5dd)', borderRadius: 8 }}
                      onClick={() => setRescate((r) => ({ ...r, elegido: x }))}
                    >
                      <span>
                        <strong>{money(x.monto)}</strong> · {horaDe(x.fecha)} · {x.pagador || 'sin nombre'}
                        <span style={{ display: 'block', fontSize: 12, opacity: 0.75 }}>Pago N° {x.id}{x.medio ? ` · ${x.medio}` : ''}</span>
                      </span>
                      {x.deEsteCobro && <strong style={{ whiteSpace: 'nowrap' }}>✓ Es el de este QR</strong>}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className={cx(s.callout, s.info)}>
                  No hay pagos aprobados de {money(cobroQr.monto)} desde las {horaDe(rescate.desde)} que no estén usados en otra venta.
                  Si el cliente te muestra el comprobante, esperá unos segundos y buscá de nuevo.
                </div>
                <div><Btn onClick={buscarPagosQr}>Buscar de nuevo</Btn></div>
              </>
            ))}
            {rescate.error && <div><Btn onClick={buscarPagosQr}>Buscar de nuevo</Btn></div>}
            {rescate.elegido && (
              <>
                <div className={cx(s.callout, s.warn)}>
                  <strong>¿Confirmás que este pago es de este ticket?</strong> Se cierra la venta con el pago N° {rescate.elegido.id}
                  {rescate.elegido.pagador ? ` de ${rescate.elegido.pagador}` : ''} por <strong>{money(rescate.elegido.monto)}</strong> ({horaDe(rescate.elegido.fecha)}).
                  Un pago se usa una sola vez.
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Btn variant="btn-primary" onClick={vincularPagoQr} disabled={vinculando}>{vinculando ? 'Cerrando la venta…' : 'Sí, cerrar la venta con este pago'}</Btn>
                  <Btn onClick={() => !vinculandoRef.current && setRescate((r) => ({ ...r, elegido: null }))} disabled={vinculando}>Elegir otro</Btn>
                </div>
              </>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12, textAlign: 'center', padding: '8px 0' }}>
            <div className={p.cobroTotal} style={{ justifyContent: 'center' }}>
              <span className={p.cobroTotalValor}>{money(cobroQr.monto)}</span>
            </div>
            <div style={{ fontSize: 17 }}>
              {cobroQr.estado === 'procesando'
                ? <strong>Pago recibido: cerrando la venta…</strong>
                : <>Esperando que el cliente pague con el <strong>QR de {cajaMp?.nombre || 'esta caja'}</strong>…</>}
            </div>
            <div className={s.hint} style={{ margin: 0 }}>
              El cliente escanea el QR del mostrador con Mercado Pago y le aparece el monto. Cuando pague, la venta se cierra sola y sale el papel.
              Si no paga en 15 minutos, el cobro vence solo.
            </div>
            {/* Lo último que contestó Mercado Pago: si el cliente pagó y esto no cambia, se ve por qué. */}
            {cobroQr.estado === 'esperando' && cobroQr.detalle && (
              <div style={{ fontSize: 12, opacity: 0.75 }}>{cobroQr.detalle}</div>
            )}
          </div>
        )}
      </ModalShell>
    );
  }

  return (
    <ModalShell
      title="Cobrar"
      muted
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        // Los botones nunca son un no-op silencioso: si no se puede cerrar,
        // `confirmar` avisa POR QUÉ (falta plata, es cta. cte., excede crédito).
        /* MEDIO QUE EXIGE FACTURA (pedido del dueño, 5/10/2026): sin aviso y sin
         * «Liquidar» — la venta se cierra facturada, con un solo botón principal. */
        {
          texto: enviando ? 'Registrando…'
            : montoQrMp > 0 ? `Facturar y mandar ${money(montoQrMp)} al QR · F8`
            : aCuit?.listo ? `Factura ${aCuit.letra} a ${aCuit.nombre.length > 22 ? `${aCuit.nombre.slice(0, 21)}…` : aCuit.nombre} · F8`
              : medioExigeFactura ? `Facturar ${money(totalFinal)} · F8`
                : 'Facturar · F8',
          clase: puedeFacturar ? (medioExigeFactura ? 'btn-primary' : 'btn-ingreso') : 'btn-ghost',
          onClick: () => confirmar('factura'),
        },
        !medioExigeFactura && {
          texto: enviando ? 'Registrando…' : montoQrMp > 0 ? `Liquidar y mandar ${money(montoQrMp)} al QR · F10` : `Liquidar ${money(totalFinal)} · F10`,
          clase: puedeLiquidar ? 'btn-primary' : 'btn-ghost',
          onClick: () => confirmar('ticket'),
        },
      ].filter(Boolean)}
    >
      <div className={p.cobroTotal}>
        <span className={p.cobroTotalLabel}>{creditoNc > 0 ? 'A cobrar' : 'Total'}</span>
        <span className={p.cobroTotalValor}>{money(totalFinal)}</span>
      </div>
      {/* 0124: esta sucursal todavía no factura con ARCA. Se dice ANTES de
          apretar, para que nadie le prometa al cliente una factura con CAE. */}
      {facturaInterna && (
        <div className={s.hint} style={{ margin: '4px 0 0' }}>
          Esta sucursal todavía no factura con ARCA: <strong>Facturar</strong> emite un comprobante interno, sin CAE.
        </div>
      )}
      {cambioSinUsar && (
        <div
          className={cx(s.callout, pagos.some((x) => x.medio === TERC || x.medio === 'transferencia') ? s.warn : s.info)}
          style={{ margin: '6px 0 var(--crm-space-3)' }}
        >
          <strong>{cambioSinUsar.clienteNombre || 'Este cliente'} tiene un cambio sin usar:</strong> la {cambioSinUsar.etiqueta} deja{' '}
          {money(cambioSinUsar.saldo)} a su favor. Si esto es lo que se lleva con esa plata, cerrá esta ventana y tocá
          {' '}«Usar en este ticket» arriba del ticket.
          {cambioSinUsar.transferidoA && (
            <> Cobrarle otra transferencia le anota a <strong>{cambioSinUsar.transferidoA}</strong> un segundo pago que no existe.</>
          )}
        </div>
      )}
      {cambio && (
        <div className={cx(s.callout, s.info)} style={{ margin: '6px 0 var(--crm-space-3)', display: 'grid', gap: 6 }}>
          <div>
            <strong>Cambio</strong> con la {cambio.etiqueta}: paga <strong>{money(creditoNc)}</strong> del ticket de {money(totales.total)}.
            {totalCobrar > 0.009 ? <> Falta cobrar <strong>{money(totalCobrar)}</strong>.</> : ' No se cobra nada más.'}
          </div>
          {sobraNc > 0.009 && (
            <>
              <div>Sobran <strong>{money(sobraNc)}</strong> de la nota: ¿cómo se los devolvés? <span className={s.req}>*</span></div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Btn
                  small variant={sobrante === 'efectivo' ? 'btn-primary' : 'btn-ghost'} disabled={!efectivoAlcanza}
                  onClick={() => setSobrante('efectivo')}
                >
                  En efectivo, del cajón
                </Btn>
                {cambio.mismoMedio && (
                  <Btn small variant={sobrante === 'medio' ? 'btn-primary' : 'btn-ghost'} onClick={() => setSobrante('medio')}>
                    Por el mismo medio con que pagó
                  </Btn>
                )}
              </div>
              {!efectivoAlcanza && (
                <div className={s.hint} style={{ margin: 0 }}>
                  En efectivo no: de la venta original quedan {money(cambio.efectivoDisponible)} cobrados en efectivo. Lo demás vuelve por el mismo medio.
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Con recargo, el total grande ya no es el de la mercadería: se muestra
          de dónde salió, para que el número no aparezca cambiado sin
          explicación justo cuando el cliente está mirando. */}
      {recargo > 0 && (
        <div className={cx(s.callout, s.info)} style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span>Mercadería</span><strong>{money(totalCobrar)}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span>Recargo {pagos[idxPlan].cuotas} cuota{pagos[idxPlan].cuotas === 1 ? '' : 's'} ({pctRecargo}%) sobre {money(baseTarjeta)}</span>
            <strong>{money(recargo)}</strong>
          </div>
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            El recargo va como un renglón propio del comprobante: el cliente ve
            qué le costó pagar en cuotas.
          </div>
        </div>
      )}


      {/*
        PRECIO MAYORISTA: el detalle por partes, en la misma operación. La parte
        mayorista va con sus medios; la minorista (y envíos, recargo) con
        cualquiera. A cuenta corriente se puede: la regla se aplica al cobrar.
      */}
      {soloMayorista && (
        <div className={cx(s.callout, faltaMayorista > 0.01 ? s.warn : s.info)} style={{ margin: '0 0 var(--crm-space-3)', display: 'grid', gap: 4 }}>
          <div>
            <strong>Parte {mayorista.modalidad}</strong> ({mayorista.articulos} artículo{mayorista.articulos === 1 ? '' : 's'}):{' '}
            <strong>{money(parteMayorista)}</strong> → con <strong>{legiblesMayorista}</strong>
            {condicionPago === 'contado' && <> · cargado {money(Math.min(conMediosMayorista, parteMayorista))}</>}
          </div>
          {!todoMayorista && (
            <div>
              <strong>Parte minorista</strong> y cargos: <strong>{money(r2(totalFinal - parteMayorista))}</strong> → con cualquier medio
            </div>
          )}
          {condicionPago === 'contado' && faltaMayorista > 0.01 && (
            <div style={{ color: 'var(--crm-color-danger)' }}>
              Faltan <strong>{money(faltaMayorista)}</strong> en {legiblesMayorista} para cubrir la parte mayorista
              {!todoMayorista && <>: con otros medios se puede cobrar hasta {money(r2(totalFinal - parteMayorista))}</>}.
            </div>
          )}
          {condicionPago === 'cuenta_corriente' && (
            <div>Va a la cuenta corriente: cuando la cobres, esta factura se cobra solo con {legiblesMayorista}.</div>
          )}
          {onVolverMinorista && condicionPago === 'contado' && (
            <div style={{ marginTop: 4 }}>
              <Btn small onClick={onVolverMinorista}>Paga todo con otro medio: volver a precio minorista</Btn>
            </div>
          )}
        </div>
      )}

      {hayOfertasMedio && (
        <div className={cx(s.callout, faltaOferta ? s.warn : s.info)} style={{ margin: '0 0 var(--crm-space-3)', display: 'grid', gap: 4 }}>
          {gruposOferta.map((g) => (
            <div key={g.medios.join(',')}>
              Oferta {g.nombres.join(' y ')}: lo que está en oferta (<strong>{money(g.monto)}</strong>) se cobra con{' '}
              <strong>{legibles(g.medios)}</strong>
              {condicionPago === 'contado' && (
                <> · cargado {money(Math.min(g.monto, r2(pagosPorMedio.filter((x) => g.medios.includes(x.medio)).reduce((a, x) => a + (Number(x.importe) || 0), 0))))}</>
              )}
              . El resto, con cualquier medio.
            </div>
          ))}
          {faltaOferta && (
            <div style={{ color: 'var(--crm-color-danger)' }}>
              Faltan <strong>{money(r2(faltaOferta.exigido - faltaOferta.cargado))}</strong> en {legibles(faltaOferta.medios)} para cubrir {faltaOferta.nombres.join(' y ')}.
            </div>
          )}
          {onSacarOfertas && (
            <div style={{ marginTop: 4 }}>
              <Btn small onClick={onSacarOfertas}>Paga con otro medio: sacar la oferta</Btn>
            </div>
          )}
        </div>
      )}

      {descuentosMedio.length > 0 && (
        <div className={cx(s.callout, choqueDescuento ? s.warn : s.info)} style={{ margin: '0 0 var(--crm-space-3)', display: 'grid', gap: 4 }}>
          <div>
            {choqueDescuento || (
              <>{descuentosMedio.every((d) => d.oferta) ? 'Oferta' : 'Descuento'} {nombresDescuento}: se cobra <strong>todo con {mediosDescuento.map(etiquetaMedio).join(' o ')}</strong> y al contado.</>
            )}
          </div>
          {aGeneral && !choqueDescuento ? (
            <div style={{ marginTop: 4 }}>
              <Btn small onClick={onCambiarDescuento}>
                Paga con otro medio: volver a «{aGeneral.nombre}» −{aGeneral.porcentaje}% ({money(aGeneral.total)})
              </Btn>
            </div>
          ) : onSacarDescuentos && (
            <div style={{ marginTop: 4 }}>
              <Btn small onClick={onSacarDescuentos}>
                {(() => {
                  const que = descuentosMedio.every((d) => d.oferta) ? 'la oferta' : 'el descuento';
                  return choqueDescuento ? `Sacar ${que}` : `Paga con otro medio: sacar ${que}`;
                })()}
              </Btn>
            </div>
          )}
        </div>
      )}

      {aEfectivo && (
        <div className={cx(s.callout, s.info)} style={{ margin: '0 0 var(--crm-space-3)', display: 'grid', gap: 4 }}>
          <div>
            Pagando todo en efectivo: <strong>«{aEfectivo.nombre}» −{aEfectivo.porcentaje}%</strong>,
            total <strong>{money(aEfectivo.total)}</strong> (ahorra {money(r2(totalCobrar - aEfectivo.total))}).
          </div>
          <div style={{ marginTop: 4 }}>
            <Btn small onClick={onCambiarDescuento}>Paga en efectivo: aplicar {aEfectivo.porcentaje}%</Btn>
          </div>
        </div>
      )}

      {/* El selector solo existe cuando hay algo que elegir: cliente con cta. cte.
          Con precio mayorista también (1/10/2026): se fía y se cobra con sus medios.
          Con un descuento que exige medio, no: ese descuento es al contado. */}
      {ctaCteDisponible && !descuentosMedio.length && !hayOfertasMedio && !cambio && (
        <div style={{ display: 'flex', gap: 10, marginBottom: 'var(--crm-space-3)' }}>
          <Btn
            variant={condicionPago === 'contado' ? 'btn-primary' : 'btn-ghost'}
            onClick={() => setCondicionPago('contado')}
          >
            Contado
          </Btn>
          <Btn
            variant={condicionPago === 'cuenta_corriente' ? 'btn-primary' : 'btn-ghost'}
            onClick={() => setCondicionPago('cuenta_corriente')}
          >
            Cuenta corriente
          </Btn>
        </div>
      )}

      {/* Factura a un CUIT (0125): al contado y vendiendo a Consumidor Final. */}
      {ofreceCuit && condicionPago === 'contado' && (
        <FacturaACuit condicionEmpresa={config.condicionIvaEmpresa} onCambio={setACuit} />
      )}

      {condicionPago === 'cuenta_corriente' ? (
        <>
          {cuenta && (
            <div className={s['detalle-grid']}>
              <Di label="Saldo actual">{money(cuenta.saldo)}</Di>
              <Di label="Con esta venta">{money(cuenta.saldo + totales.total)}</Di>
              <Di label="Límite">{cliente?.limiteCredito > 0 ? money(cliente.limiteCredito) : 'Sin tope'}</Di>
            </div>
          )}
          {/* Solo avisa (28/10/2026, pedido del dueño): se le puede seguir vendiendo. */}
          {cuenta?.vencido > 0 && (
            <div className={cx(s.callout, s.warn)}>
              {cliente?.nombre} tiene <strong>{money(cuenta.vencido)} vencido</strong> en su cuenta corriente
              (el comprobante más viejo venció hace {cuenta.diasAtraso} {cuenta.diasAtraso === 1 ? 'día' : 'días'}).
              Se puede confirmar igual; conviene recordarle que pague.
            </div>
          )}
          {excedeCredito && (
            <div className={cx(s.callout, s.warn)}>
              Esta venta <strong>supera el límite de crédito</strong> de {cliente?.nombre}.
              {config.ctaCteBloquearSuperado
                ? ' Con el bloqueo activo no se puede confirmar: cobrala al contado o pedí una cobranza.'
                : ' El bloqueo está desactivado, así que se puede confirmar igual.'}
            </div>
          )}
          <div className={s.callout}>
            No se cobra ahora: el comprobante queda impago y se salda con un recibo de cobranza.
          </div>
        </>
      ) : (
        <>
          {/* Lo primero que toca el cajero: qué le entregan. Vacío = pagó justo,
              y el placeholder muestra ESE importe (el efectivo del ticket) en
              gris: se lee el número sin tipear nada, y se puede escribir encima. */}
          {hayEfectivo && (
            <>
              <div className={cx(s.field, p.pagaGrande)}>
                <label>Con cuánto paga</label>
                <input
                  ref={pagaRef}
                  type="number" min="0" step="100"
                  placeholder={money(efectivoAsignado)}
                  value={entregado}
                  onChange={(e) => setEntregado(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    if (medioExigeFactura) { if (puedeFacturar) { e.preventDefault(); confirmar('factura'); } } else if (puedeLiquidar) { e.preventDefault(); confirmar('ticket'); }
                  }}
                />
              </div>
              {vuelto !== null && (
                <div className={cx(p.vuelto, vuelto < 0 && p.faltante)}>
                  <span>{vuelto < 0 ? 'Falta que entregue' : 'Vuelto'}</span>
                  <span className={p.vueltoValor}>{money(Math.abs(vuelto))}</span>
                </div>
              )}
            </>
          )}

          {totalCobrar > 0.009 && (
          <>
          <div className={s['section-title']}>Medios de pago</div>
          {sinQrMp && (!mediosDescuento || mediosDescuento.includes('qr')) &&<div className={s.hint} style={{ margin: '-4px 0 6px' }}>Sin QR de Mercado Pago: {sinQrMp}</div>}
          {pagos.map((x, i) => (
            <div key={i}>
            <div className={p.pagoFila}>
              <div className={s.field} style={{ marginBottom: 0 }}>
                {i === 0 && <label>Medio</label>}
                <select value={x.medio} onChange={(e) => setPago(i, 'medio', e.target.value)}>
                  {medios.map((m) => <option key={m} value={m}>{etiquetaMedio(m)}</option>)}
                </select>
              </div>
              <div className={s.field} style={{ marginBottom: 0 }}>
                {i === 0 && <label>Importe</label>}
                {/* CON PLAN, EL IMPORTE NO SE TIPEA: sale de la cuenta (lo que
                    queda para la tarjeta + el recargo). Es el número que se
                    aprieta en el posnet, y dejarlo editable invitaría a cobrar
                    uno distinto del que el comprobante va a decir. */}
                <input
                  type="number" min="0" step="0.01"
                  value={i === idxPlan && recargo > 0 ? String(r2(baseTarjeta + recargo)) : x.importe}
                  readOnly={i === idxPlan && recargo > 0}
                  title={i === idxPlan && recargo > 0 ? 'Lo calcula el plan de cuotas' : undefined}
                  onChange={(e) => setPago(i, 'importe', e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <Btn small onClick={() => completar(i)} disabled={i === idxPlan && recargo > 0}>Resto</Btn>
                <Btn variant="btn-delete" small onClick={() => quitarPago(i)} disabled={pagos.length === 1}>×</Btn>
              </div>
            </div>
            {/* EL PLAN DE CUOTAS, solo donde aplica. "Sin plan" es una opción y
                no un vacío: se puede cobrar con crédito en una sola vez sin
                que el sistema tenga que suponer nada. */}
            {x.medio === CREDITO && (
              <div className={s.field} style={{ marginTop: 6, marginBottom: 0 }}>
                <label>En cuántas cuotas</label>
                <select
                  value={x.cuotas ?? ''}
                  onChange={(e) => setPago(i, 'cuotas', e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">Sin plan (una sola vez, sin recargo)</option>
                  {PLANES.map((n) => {
                    const pct = Number(config[`recargoCuotas${n}`]) || 0;
                    return (
                      <option key={n} value={n}>
                        {n} cuota{n === 1 ? '' : 's'}{pct > 0 ? ` · +${pct}%` : ' · sin recargo'}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
            {x.medio === TERC && (
              <CuentaProveedorPicker
                cuentas={cuentasTerc} total={totalCobrar} loading={cargandoTerc && !cuentasTerc} error={errorTerc}
                cuentaId={x.cuentaDisponibleId} importe={transferidoDeFila(x)} resto={restoPara(pagos, i)} deMas={!!x.deMas}
                yaTransferido={vueltoDeFila(x) > 0}
                onDeMas={(v) => marcarDeMas(i, v, (cuentasTerc ?? []).find((c) => c.id === x.cuentaDisponibleId))}
                onSeleccionar={(c) => elegirCuenta(i, c)} onRefrescar={recargarTerc}
              />
            )}
            {/* VUELTO DE UNA TRANSFERENCIA (0258): el importe de arriba es lo que
                paga de la venta; acá va lo que dice el comprobante del cliente. */}
            {admiteVuelto(x) && (
              <div className={p.vueltoTransf}>
                <label className={p.vueltoTransfTilde}>
                  <input
                    type="checkbox" checked={!!x.conVuelto}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setPagos((ps) => ps.map((y, j) => (j === i ? { ...y, conVuelto: on, transfirio: on ? (y.transfirio ?? '') : '' } : y)));
                    }}
                  />
                  Transfirió más que esto: le doy el vuelto en efectivo
                </label>
                {x.conVuelto && (
                  <div className={p.vueltoTransfFila}>
                    <div className={s.field} style={{ marginBottom: 0 }}>
                      <label>Cuánto transfirió (lo que dice su comprobante)</label>
                      <input
                        type="number" min="0" step="0.01" autoFocus
                        value={x.transfirio ?? ''}
                        onChange={(e) => setPago(i, 'transfirio', e.target.value)}
                      />
                    </div>
                    <div className={p.vueltoTransfMonto}>
                      <span>Vuelto en efectivo</span>
                      <strong>{money(vueltoDeFila(x))}</strong>
                    </div>
                  </div>
                )}
                {x.conVuelto && errorVueltoFila(x) && <div className={s.hint} style={{ margin: '6px 0 0' }}>{errorVueltoFila(x)}</div>}
              </div>
            )}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(medios.length > 1 || !mediosDescuento) && <Btn small onClick={agregarPago}>+ Otro medio</Btn>}
            {pagos.length > 1 && <Btn small onClick={dividir}>Partes iguales</Btn>}
          </div>
          </>
          )}

          {/* El medio que exige factura ya no avisa (5/10/2026, pedido del dueño):
              «Liquidar» desaparece y la venta se cierra facturada. */}

          {/* El vuelto de las transferencias (0258), grande como el del efectivo: es plata que sale del cajón. */}
          {vueltoTransf > 0 && (
            <div className={p.vuelto} style={{ marginTop: 'var(--crm-space-3)' }}>
              <span>Vuelto en efectivo · transfirió de más</span>
              <span className={p.vueltoValor}>{money(vueltoTransf)}</span>
            </div>
          )}

          {/* Solo habla cuando algo está mal; si los pagos suman justo, silencio. */}
          {Math.abs(faltante) > 0.01 && (
            <div className={cx(s.callout, s.warn)} style={{ marginTop: 'var(--crm-space-3)' }}>
              {faltante > 0
                ? <>Falta asignar <strong>{money(faltante)}</strong> (asignado {money(pagado)} de {money(totalCobrar)}).</>
                : <>
                  Los medios suman <strong>{money(-faltante)}</strong> de más.
                  {sugerirVuelto && (
                    <> Si el cliente transfirió de más y le das el vuelto en efectivo, dejá en la transferencia lo que
                      paga de la venta y tildá <strong>«Transfirió más que esto»</strong>.</>
                  )}
                </>}
            </div>
          )}
        </>
      )}

      <div className={s.field} style={{ marginTop: 'var(--crm-space-3)' }}>
        <label>Observaciones</label>
        <input value={observaciones} placeholder="Opcional" onChange={(e) => setObservaciones(e.target.value)} />
      </div>
    </ModalShell>
  );
}

/* ==================================================================== *
 * Comprobante emitido
 * ==================================================================== */

/**
 * Confirmación posterior a la venta: qué se emitió y cuánto vuelto dar.
 * Los nombres salen de los renglones del ticket (la venta guarda ids), así que
 * el cajero lee lo mismo que acabó de cargar.
 */
/**
 * «¿AGREGARLO COMO CLIENTE?» después de facturar a un CUIT (0125). Sí = lo
 * crea con los datos de la factura y le pasa esta venta; No = nada (la factura
 * igual queda con sus datos). Con candado contra el doble clic.
 */
function AgregarComoCliente({ venta }) {
  const { toast, recargar } = useVentas();
  const [estado, setEstado] = useState('pregunta'); // pregunta | guardando | listo | no
  const enVuelo = useRef(false);
  if (estado === 'no') return null;
  const si = async () => {
    if (enVuelo.current) return;
    enVuelo.current = true; setEstado('guardando');
    try {
      const r = await ventasApi.agregarCompradorCliente(venta.id);
      setEstado('listo');
      toast(r.creado ? `${r.cliente.nombre} quedó agregado como cliente.` : `${r.cliente.nombre} ya era cliente: la venta quedó a su nombre.`, 'ok');
      recargar?.();
    } catch (e) {
      setEstado('pregunta');
      toast(e?.data?.message || 'No se pudo agregar el cliente.', 'err');
    } finally {
      enVuelo.current = false;
    }
  };
  if (estado === 'listo') {
    return <div className={cx(s.callout, s.ok)} style={{ marginBottom: 'var(--crm-space-3)' }}><strong>{venta.receptor.nombre}</strong> ya figura como cliente.</div>;
  }
  return (
    <div className={cx(s.callout, s.info)} style={{ marginBottom: 'var(--crm-space-3)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: '1 1 240px' }}>¿Agregar a <strong>{venta.receptor.nombre}</strong> como cliente? Queda con su CUIT, su condición de IVA y su domicilio.</span>
      <Btn variant="btn-primary" small disabled={estado === 'guardando'} onClick={si}>{estado === 'guardando' ? 'Agregando…' : 'Sí, agregar'}</Btn>
      <Btn small disabled={estado === 'guardando'} onClick={() => setEstado('no')}>No</Btn>
    </div>
  );
}

export function VentaEmitidaModal({ venta, vuelto = 0, renglones = [], onNuevoTicket }) {
  const { closeModal, getCliente, toast } = useVentas();
  const { can } = usePermissions();
  const clienteDeVenta = getCliente(venta.clienteId);
  // Facturada a un CUIT (0125): se muestra a quién se facturó, no «Consumidor Final».
  const cliente = venta.receptor ? { nombre: venta.receptor.nombre } : clienteDeVenta;
  const preguntarCliente = !!venta.receptor && !!clienteDeVenta?.esConsumidorFinal && can('ventas.clientes');

  const nombreDe = (it) => {
    const r = renglones.find(
      (x) => x.productoId === it.productoId && (x.presentacionId ?? null) === (it.presentacionId ?? null),
    );
    return r ? `${r.nombre} · ${r.detalle}` : `Producto #${it.productoId}`;
  };

  const cerrar = () => { closeModal(); onNuevoTicket?.(); };

  /*
   * IMPRIMIR = EL COMPROBANTE, no la pantalla (3/10/2026). Era `window.print()`
   * y sacaba esta ventana del ERP achicada al ancho del rollo («Venta
   * registrada», columnas cortadas). Ahora sale el mismo papel que al cobrar:
   * la factura con su QR si tiene CAE, el ticket si no.
   */
  const imprimiendoRef = useRef(false);
  const [imprimiendo, setImprimiendo] = useState(false);
  const imprimir = async () => {
    if (imprimiendoRef.current) return;
    imprimiendoRef.current = true; setImprimiendo(true);
    try {
      const salio = await imprimirVenta(venta, { moneda: money, fechaHora: fmtFechaHora });
      if (!salio) toast('No se pudo abrir la impresión: reimprimila desde Ventas.', 'err');
    } catch {
      toast('No se pudo imprimir: reimprimila desde Ventas.', 'err');
    } finally {
      imprimiendoRef.current = false; setImprimiendo(false);
    }
  };

  return (
    <ModalShell
      title="Venta registrada"
      wide
      onClose={cerrar}
      footer={[
        { texto: imprimiendo ? 'Imprimiendo…' : 'Imprimir', clase: 'btn-ghost', onClick: imprimir },
        { texto: 'Nuevo ticket', clase: 'btn-primary', onClick: cerrar },
      ]}
    >
      {vuelto > 0 && (
        <div className={p.vuelto} style={{ marginBottom: 'var(--crm-space-4)' }}>
          <span>Vuelto a entregar</span>
          <span className={p.vueltoValor}>{money(vuelto)}</span>
        </div>
      )}

      {preguntarCliente && <AgregarComoCliente venta={venta} />}

      <div className={s['detalle-grid']}>
        <Di label="Comprobante"><VentaTag tipo={venta.tipo} /> <span className={s.mono}>{nroComprobante(venta)}</span></Di>
        <Di label="Cliente">{cliente?.nombre || '—'}</Di>
        <Di label="Condición">{venta.condicionPago === 'contado' ? 'Contado' : 'Cuenta corriente'}</Di>
      </div>

      <Table
        cols={[{ h: 'Artículo' }, { h: 'Cant.', num: true }, { h: 'Precio', num: true }, { h: 'Subtotal', num: true }]}
      >
        {venta.items.map((it) => (
          <tr key={it.id}>
            <td>{nombreDe(it)}</td>
            <td className={s.num}>{it.cantidad}</td>
            <td className={s.num}>{money(it.precioUnitario)}</td>
            <td className={s.num}>{money(it.subtotal)}</td>
          </tr>
        ))}
        {/* Los extras (envío, packaging, y el "Redondeo" de las ventas
            anteriores al 8/9): sin ellos el total de abajo no se explicaba con
            las filas de arriba. Importe neto, igual que el subtotal. */}
        {(venta.extras ?? []).map((e) => (
          <tr key={`extra-${e.id}`}>
            <td>{e.concepto}</td>
            <td className={s.num}>—</td>
            <td className={s.num}>—</td>
            <td className={s.num}>{money(e.importe)}</td>
          </tr>
        ))}
      </Table>

      <div className={s['detalle-grid']} style={{ marginTop: 'var(--crm-space-3)' }}>
        <Di label="Neto">{money(venta.subtotalNeto)}</Di>
        <Di label="IVA">{money(venta.ivaTotal)}</Di>
        <Di label="Total"><strong style={{ fontSize: 20 }}>{money(venta.total)}</strong></Di>
      </div>
    </ModalShell>
  );
}
