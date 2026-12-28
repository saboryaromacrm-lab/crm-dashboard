import { useMemo, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useProveedores } from '../../context/ProveedoresContext.jsx';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { useResource } from '../../hooks/useResource.js';
import { provApi, MEDIOS_PAGO_REAL } from '../../services/proveedores.api.js';
import {
  Btn, EcheqsDeFactura, FilaTilde, ModalShell, cajaTildes, diasCalendario, echeqsDeFactura, hace, money, fmtFecha, s,
} from '../ui.jsx';
import { DatosParaElBanco } from './EcheqsModals.jsx';
import { facturaMasVieja } from '../../domain/fechaCobro.js';
import { AvisoSegundaConfirmacion, textoBoton, useSegundaConfirmacion } from '@modules/gastos/components/segundaConfirmacion.jsx';
import { DEPOSITO_SIN_PEDIR, QueLoDeposite, faltaParaPedir, pedirDeposito } from '@modules/depositos/components/QueLoDeposite.jsx';
import { CuentaPropiaSelect, cuentaDelPago, negocioDe, nombreCuentaElegida, useCuentasPropias } from '@shared/components/CuentaPropiaSelect.jsx';
import { cubiertoALaCuenta, repartirPago } from '../../domain/pagosSinAplicar.js';
import { repartirNotas } from '../../domain/notasSueltas.js';
import { PARTE_VACIA } from '../../domain/partesPago.js';
import { PartesPago } from '../PartesPago.jsx';
import { CuentaBancariaRapida } from '../CuentaBancariaRapida.jsx';
import { CAMBIO as EDIT_CAMBIO, cuerpoEdicion, formDesdePago, huboCambios } from '../../domain/editarPago.js';

const hoyISO = () => {
  const d = new Date(); const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const EPS = 0.009;
const claveDoc = (d) => `${d.tipo}-${d.docId}`;
/**
 * EFECTIVO POR TRANSFERENCIA (0175): se le da efectivo a otra persona y ella le
 * transfiere al proveedor. Viaja como transferencia con `cambioPor`; la plata
 * sale como efectivo (del turno, si se tilda).
 */
const CAMBIO = 'cambio';

/**
 * PAGARLE AL PROVEEDOR, desde su estado de cuenta.
 * ============================================================================
 * Es el pago de siempre del sistema (`/pagos-proveedor`): el mismo candado de
 * caja, el mismo arqueo, el mismo puente que cierra compromisos. Lo que agrega
 * esta pantalla es elegir CONTRA QUÉ se paga sin salir de la cuenta.
 *
 * La regla del importe, a propósito rígida: si se tildan documentos, el importe
 * es la SUMA EXACTA de sus saldos y no se edita. Así el pago siempre pasa el
 * candado del modo "por facturas" (saldo completo o cuota pactada) y nunca
 * puede sobrepasar lo que el documento debe. Para entregar una cifra suelta
 * —una entrega a cuenta— no se tilda nada: el pago baja el saldo del proveedor
 * y se imputa después desde la factura.
 *
 * Y ACÁ SE DESCUENTAN LOS FLETES (0069, 18/8). La factura de mercadería se
 * cargó tal cual dice el papel; el flete que la cajera le adelantó al fletero
 * por cuenta del proveedor se resta en ESTE momento, que es cuando se decide
 * cuánto transferir. Tildás la factura de $100.000 y el flete de $20.000, y lo
 * que sale de la cuenta son $80.000 — la factura igual queda saldada, porque
 * el flete se imputa contra ella en el mismo acto (y primero, para que el pago
 * caiga por el saldo exacto que queda).
 *
 * CON UN ECHEQ (28/10/2026, pedido del dueño): no sale plata hoy —el banco la
 * debita en la fecha de cobro—, así que no es un pago. Se abre el echeq con lo
 * tildado y nace cubriendo esas facturas; el pago se registra al cobrarlo. Al
 * elegirlo se ven el CUIT y el correo del proveedor que pide el home banking.
 * Elegir «Echeq» como medio real lleva al mismo lugar (26/12/2026, pedido del
 * dueño: tiene que estar en Proveedores › Echeqs): registrado como pago, daba
 * por salida hoy la plata que el banco debita en 30 días. Solo con gastos,
 * fletes o NC tildados queda como pago: un echeq de la cartera no los cubre.
 *
 * LA FACTURA QUE YA TIENE ECHEQ (7/11/2026, pedido del dueño: «le pago por
 * echeq a dos días, no llego a generarlo y le transfiero»). Cada factura dice
 * si tiene uno. El PENDIENTE de hacer no frena nada: pagarla por otro medio lo
 * da de baja solo (en parte, queda por lo que falte). El HECHO es un papel en
 * el banco: pagarla igual es pagar dos veces —cuando se debite, esa plata queda
 * a cuenta—, y se avisa antes.
 *
 * LO QUE YA CUBRE LA PLATA A FAVOR (17/11/2026, pedido del dueño con BRACEMA):
 * los pagos sin aplicar y los ajustes bajan el saldo pero no la factura. Las
 * facturas que esa plata ya cubre no se ofrecen —pagarlas era pagar dos
 * veces— y se avisa que se saldan con «Aplicar a facturas» en el renglón del pago.
 *
 * LA PARTE DE COFFIT (4/12/2026, pedido del dueño). Si lo tildado trae compras
 * de Coffit, se muestra aparte y se pregunta quién la paga: Coffit desde su
 * cuenta (nacen dos pagos en el mismo acto, el propio y «Lo pagó Coffit»; con
 * su importe y los datos para pasárselos) o Sabor y Aroma (Coffit se la debe
 * en su cuenta corriente, como siempre).
 *
 * LAS CUENTAS DE COFFIT, A LA VISTA (28/12/2026, pedido del dueño): «¿De qué
 * cuenta salió?» ofrece también las de Coffit. Elegir una convierte el pago en
 * «Lo pagó Coffit» (y elegir una propia lo devuelve a transferencia). Si lo
 * tildado tiene parte de Coffit no: ahí ya se pregunta aparte quién paga.
 *
 * ¿SALE DE LA CAJA CENTRAL? (11/12/2026, pedido del dueño: «asiento el pago
 * desde acá y me olvido de darle salida en el Cash Flow»). En efectivo, depósito
 * o efectivo por transferencia, quien ve el Cash Flow tiene que contestar si la
 * plata sale de la caja central. Con «Sí» el pago va por el Cash Flow
 * (`/cashflow/pagos`): es el mismo pago —fletes, parte de Coffit, aviso de
 * repetido— y además queda el egreso en el libro, en una sola transacción.
 *
 * LAS NOTAS DE CRÉDITO SUELTAS (16/12/2026, pedido del dueño). La NC cargada
 * sin factura bajaba el saldo pero ninguna factura, y al pagarlas se pagaba de
 * más. Se listan como los fletes: tildadas, cada una se aplica ENTERA a una de
 * las facturas tildadas (`repartirNotas`) y se resta de lo que sale.
 */
export function PagoProveedorModal({ proveedor, docs: todosLosDocs = [], preseleccion = [], saldo = null, onChange }) {
  const { ctx, proveedores, act, closeModal, openModal, toast } = useProveedores();
  const [tildados, setTildados] = useState(
    () => Object.fromEntries((preseleccion ?? []).map((k) => [k, true])),
  );
  const [fletesTildados, setFletesTildados] = useState({});
  const [notasTildadas, setNotasTildadas] = useState({});
  const [importeLibre, setImporteLibre] = useState('');
  const [modo, setModo] = useState('simple');
  const [medio, setMedio] = useState('transferencia');
  /* De qué cuenta propia sale la transferencia (0207); en un pago mixto, cada parte dice la suya. */
  const [cuentaId, setCuentaId] = useState('');
  const [formas, setFormas] = useState([PARTE_VACIA]);
  const [fecha, setFecha] = useState(hoyISO());
  /* La fecha de cobro del echeq si se cambió la de la ficha: viaja a la ventana del echeq. */
  const [fechaCobro, setFechaCobro] = useState('');
  const [concepto, setConcepto] = useState('');
  const [referencia, setReferencia] = useState('');
  const [cambioPor, setCambioPor] = useState('');
  const [desdeCaja, setDesdeCaja] = useState(true);
  /* Con la pregunta de la caja central, el turno del local arranca SIN tildar:
   * «No» suele ser «ya le di salida en el Cash Flow», y tildado de entrada lo
   * descontaría también del cajón del local. */
  const [turnoConPregunta, setTurnoConPregunta] = useState(false);
  /* Quién paga lo de Coffit de lo tildado: '' (sin elegir), 'coffit' (su parte; vos el resto), 'todo' (Coffit paga todo) o 'yo'. */
  const [quienCoffit, setQuienCoffit] = useState('');
  /* De qué cuenta DE COFFIT sale lo que paga Coffit (0256): las de Sabor y Aroma no se ofrecen ahí. */
  const [cuentaCoffitId, setCuentaCoffitId] = useState('');
  /* ¿La plata sale de la caja central (Cash Flow)? '' (sin contestar), 'si' o 'no'. */
  const [cajaCentral, setCajaCentral] = useState('');
  /* «Que lo deposite» el colaborador (0262): con la caja central y depósito, se pide en vez de registrarlo. */
  const [deposito, setDeposito] = useState(DEPOSITO_SIN_PEDIR);
  const { can } = usePermissions();
  const esCambio = modo === 'simple' && medio === CAMBIO;
  const conEcheq = modo === 'echeq';
  /* La ficha completa (CUIT, correo, días de pago) para hacer el echeq en el home banking. */
  const ficha = proveedores.find((p) => p.id === proveedor.id) ?? proveedor;
  const parteEcheq = modo === 'mixto' ? formas.find((x) => x.medio === 'echeq') : null;

  const { data: caja } = useResource(
    `caja-prov:${ctx.sucursalId}`,
    () => provApi.cajaActual(ctx.sucursalId),
    { enabled: !!ctx.sucursalId },
  );
  const hayTurno = !!caja?.id && caja.estado === 'abierta';

  /* Los fletes que este proveedor todavía no descontó. Se piden siempre: si no
   * tiene, la sección no se dibuja y nadie se entera de que existe. */
  const { data: fletesData } = useResource(
    `fletes-prov:${proveedor.id}`,
    () => provApi.fletesPendientes(proveedor.id),
  );
  const fletes = useMemo(
    () => (fletesData ?? []).filter((f) => f.saldo > EPS)
      .sort((a, b) => new Date(a.fecha) - new Date(b.fecha) || a.id - b.id),
    [fletesData],
  );

  /* Las NC sin factura: se ofrecen abajo para aplicarlas, así que no cuentan como «plata a favor». */
  const { data: notasData } = useResource(`notas-sueltas:${proveedor.id}`, () => provApi.notasSueltas(proveedor.id));
  const notas = useMemo(() => notasData ?? [], [notasData]);
  const sumaNotasSueltas = r2(notas.reduce((a, n) => a + n.total, 0));
  const aFavor = useMemo(
    () => cubiertoALaCuenta(todosLosDocs, saldo == null ? null : saldo + sumaNotasSueltas, claveDoc),
    [todosLosDocs, saldo, sumaNotasSueltas],
  );
  const cubre = (d) => aFavor.porDoc.get(claveDoc(d)) ?? 0;
  const docs = useMemo(() => todosLosDocs.filter((d) => (aFavor.porDoc.get(claveDoc(d)) ?? 0) < d.saldo - EPS), [todosLosDocs, aFavor]);
  const ocultos = todosLosDocs.length - docs.length;
  const elegidos = useMemo(() => docs.filter((d) => tildados[claveDoc(d)]), [docs, tildados]);
  /* La lista se MUESTRA de la más reciente a la más vieja (31/10/2026, pedido
   * del dueño). Solo la vista: `elegidos` sigue en el orden de `docs`, del más
   * viejo al más nuevo, que es el que usa el reparto de los fletes. */
  const docsVista = useMemo(
    () => [...docs].sort((a, b) => new Date(b.fecha) - new Date(a.fecha)),
    [docs],
  );
  const sumaElegidos = r2(elegidos.reduce((a, d) => a + d.saldo, 0));
  /* Las tildadas con echeq: el pendiente se cae solo al pagarlas; el hecho sería pagar dos veces. */
  const conEcheqPendiente = elegidos.filter((d) => echeqsDeFactura(d).pendientes.length);
  const conEcheqHecho = elegidos.filter((d) => echeqsDeFactura(d).hechos.length);
  const fletesElegidos = useMemo(() => fletes.filter((f) => fletesTildados[f.id]), [fletes, fletesTildados]);
  const sumaFletes = r2(fletesElegidos.reduce((a, f) => a + f.saldo, 0));
  const notasElegidas = useMemo(() => notas.filter((n) => notasTildadas[n.id]), [notas, notasTildadas]);
  /* Las notas van primero (como en la API): lo que les queda a las facturas es lo que reparten los fletes. */
  const repartoNotas = useMemo(() => repartirNotas(notasElegidas, elegidos, claveDoc), [notasElegidas, elegidos]);
  const sumaNotas = r2(repartoNotas.lineas.reduce((a, x) => a + x.nota.total, 0));
  const notaDe = new Map(repartoNotas.lineas.map((x) => [x.nota.id, x.doc]));

  /*
   * EL REPARTO DE LOS FLETES entre los documentos tildados, del más viejo al
   * más nuevo hasta cubrir cada uno. Se calcula acá y viaja explícito: dejar
   * que el servidor "adivine" contra qué documento va cada flete sería la clase
   * de decisión silenciosa que después nadie puede explicar mirando el mayor.
   */
  const repartoFletes = useMemo(() => {
    const restante = new Map(repartoNotas.restantePorDoc);
    const out = [];
    for (const f of fletesElegidos) {
      let falta = f.saldo;
      for (const d of elegidos) {
        if (falta <= EPS) break;
        const queda = restante.get(claveDoc(d)) ?? 0;
        if (queda <= EPS) continue;
        const toma = r2(Math.min(falta, queda));
        out.push({
          pagoId: f.id,
          ...(d.tipo === 'gasto' ? { gastoId: d.docId } : { comprobanteId: d.docId }),
          importe: toma,
        });
        restante.set(claveDoc(d), r2(queda - toma));
        falta = r2(falta - toma);
      }
    }
    return { lineas: out, restantePorDoc: restante };
  }, [elegidos, fletesElegidos, repartoNotas]);

  /** Lo que hay que cubrir: lo tildado menos las notas de crédito y los fletes ya pagados. */
  const aCubrir = elegidos.length ? r2(sumaElegidos - sumaNotas - sumaFletes) : r2(importeLibre);
  /* De cada factura tildada, lo de Coffit (topeado por lo que le queda después del flete). */
  const restanteDe = (d) => repartoFletes.restantePorDoc.get(claveDoc(d)) ?? d.saldo;
  const partesCoffit = elegidos
    .map((d) => ({ d, importe: r2(Math.min(d.coffit ?? 0, restanteDe(d))) }))
    .filter((x) => x.importe > EPS);
  const sumaCoffit = r2(partesCoffit.reduce((a, x) => a + x.importe, 0));
  /* ¿Hay algo tildado que no es de Coffit? Lo de Sabor y Aroma de lo que se paga. */
  const hayMio = aCubrir - sumaCoffit > EPS;
  const deSya = r2(Math.max(0, aCubrir - sumaCoffit));
  /* Con parte de Coffit en lo tildado, se pregunta quién paga (el echeq cubre la factura entera).
   * Elegir el medio «Lo pagó Coffit» a mano ya es la respuesta: todo lo paga Coffit. */
  const medioCoffit = modo === 'simple' && medio === 'pago_coffit';
  const preguntaCoffit = !conEcheq && !medioCoffit && sumaCoffit > EPS;
  /* Lo elegido, si sigue valiendo con lo tildado: «su parte y vos el resto» solo si hay parte tuya. */
  const quien = preguntaCoffit && (quienCoffit === 'todo' || quienCoffit === 'yo' || (quienCoffit === 'coffit' && hayMio)) ? quienCoffit : '';
  const pagaCoffit = quien === 'coffit';
  /* PAGAR TODO DESDE COFFIT (10/12/2026, pedido del dueño): un solo pago «Lo pagó Coffit» por todo lo tildado. */
  const todoCoffit = !conEcheq && (medioCoffit || quien === 'todo');
  /** Lo que sale en ESTE pago: el tuyo (si Coffit paga su parte aparte) o el de Coffit (si paga todo). */
  const importe = pagaCoffit ? r2(aCubrir - sumaCoffit) : aCubrir;
  /** Lo que transfiere Coffit: su parte, o todo. */
  const montoCoffit = todoCoffit ? importe : sumaCoffit;
  /* Los fletes no pueden superar lo tildado: sobraría flete sin documento
   * contra el cual imputarse y el pago quedaría en cero o negativo. */
  const fleteExcedido = elegidos.length > 0 && sumaFletes - (sumaElegidos - sumaNotas) > EPS;
  /* Una NC tildada que no entra entera en ninguna factura tildada de su letra: no se puede aplicar. */
  const notasSinLugar = repartoNotas.sinLugar;
  /* Un pago vive en UNA bandeja (mercadería o gastos) y solo se aplica a
   * documentos de esa bandeja: mezclar los dos termina en un rechazo de la API
   * a mitad de camino, así que se corta acá con una explicación. */
  const mezcla = elegidos.some((d) => d.tipo === 'gasto') && elegidos.some((d) => d.tipo !== 'gasto');
  const destino = elegidos.length && elegidos[0].tipo === 'gasto' ? 'gastos' : 'mercaderia';

  const usaEfectivo = !conEcheq && !todoCoffit && (modo === 'simple'
    ? medio === 'efectivo' || esCambio
    : formas.some((x) => x.medio === 'efectivo' && Number(x.importe) > 0));
  /* Si la plata sale por banco, a mano el CBU/alias del proveedor para copiarlo (10/10/2026). */
  const porBanco = (m) => m === 'transferencia' || m === 'deposito' || m === CAMBIO;
  const usaBanco = !conEcheq && (todoCoffit || (modo === 'simple' ? porBanco(medio) : formas.some((x) => porBanco(x.medio))));
  const { data: cuentasBanco, error: errorCuentas, reload: recargarCuentas } = useResource(`cuentas-banco:${proveedor.id}`, () => provApi.cuentas(proveedor.id), { enabled: usaBanco || pagaCoffit });
  const copiar = (texto, aviso) => navigator.clipboard.writeText(texto)
    .then(() => toast(aviso, 'ok'), () => toast('No se pudo copiar al portapapeles.', 'err'));
  const copiarCuenta = (c) => copiar(c.cbuAlias, `Copiado: ${c.cbuAlias}`);
  /* El importe para pegar en el home banking sin tipearlo (20/11/2026, pedido del dueño):
     sin separador de miles y con coma decimal, como lo piden los bancos de acá. */
  const paraElBanco = (n) => n.toFixed(2).replace('.', ',');
  const botonImporte = (n, titulo = 'Copiar importe') => (
    <Btn small onClick={() => copiar(paraElBanco(n), `Importe copiado: ${paraElBanco(n)}`)} title="Para pegarlo en el home banking">{titulo}</Btn>
  );
  const botonCopiar = importe > EPS && botonImporte(importe);
  /* Todo lo que Coffit necesita para transferir (su parte, o todo), en un solo texto para pasárselo. */
  const copiarParaCoffit = () => copiar([
    `Pago de Coffit a ${proveedor.nombre}`,
    `Importe: ${money(montoCoffit)}`,
    ...(cuentasBanco ?? []).map((c) => `CBU/Alias: ${c.cbuAlias}${c.titular ? ` (${c.titular})` : ''}`),
    `Por: ${(todoCoffit ? elegidos.map((d) => ({ d, importe: restanteDe(d) })) : partesCoffit).map((x) => `${x.d.etiqueta} (${money(x.importe)})`).join(' · ')}`,
  ].join('\n'), 'Copiados los datos para Coffit.');
  const sumaFormas = r2(formas.reduce((a, x) => a + (Number(x.importe) || 0), 0));
  const { cuentas: misCuentas } = useCuentasPropias();
  const nombreCuenta = nombreCuentaElegida(cuentaId, misCuentas);
  const nombreCuentaCoffit = nombreCuentaElegida(cuentaCoffitId, misCuentas);
  const hayCuentasCoffit = (misCuentas ?? []).some((c) => c.activa && negocioDe(c) === 'coffit');
  const alternar = (d) => setTildados((m) => {
    const k = claveDoc(d);
    return { ...m, [k]: !m[k] };
  });

  /* Lo tildado lo cubren las notas y los fletes: no sale plata. */
  const soloDescuentos = elegidos.length > 0 && importe <= EPS && (repartoFletes.lineas.length > 0 || repartoNotas.lineas.length > 0);
  const lineasNotas = repartoNotas.lineas.map((x) => ({ notaId: x.nota.id, comprobanteId: x.doc.docId }));
  const sumaDescuentos = r2(sumaNotas + sumaFletes);
  /** «$X de notas de crédito y $Y de flete»: lo que se descuenta de lo tildado. */
  const textoDescuentos = [sumaNotas > EPS && `${money(sumaNotas)} de notas de crédito`, sumaFletes > EPS && `${money(sumaFletes)} de flete`]
    .filter(Boolean).join(' y ');
  /* Solo se pregunta a quien maneja el Cash Flow, y con un solo medio de efectivo o depósito. */
  const preguntaCentral = can('gerencia.cashflow') && !conEcheq && !todoCoffit && !soloDescuentos
    && modo === 'simple' && (medio === 'efectivo' || medio === 'deposito' || esCambio);
  const desdeCentral = preguntaCentral && cajaCentral === 'si';
  const pideDeposito = desdeCentral && medio === 'deposito' && deposito.activo;
  const delTurno = preguntaCentral ? turnoConPregunta : desdeCaja;
  const setDelTurno = preguntaCentral ? setTurnoConPregunta : setDesdeCaja;
  /* Sale plata: segunda confirmación + candado del doble clic (27/9/2026). */
  const conf = useSegundaConfirmacion(JSON.stringify([
    Object.keys(tildados).filter((k) => tildados[k]), Object.keys(fletesTildados).filter((k) => fletesTildados[k]),
    Object.keys(notasTildadas).filter((k) => notasTildadas[k]),
    importeLibre, modo, medio, cuentaId, formas, fecha, concepto, referencia, delTurno, cambioPor, quienCoffit, cuentaCoffitId, cajaCentral, deposito,
  ]));
  const validar = () => {
    if (mezcla || fleteExcedido || notasSinLugar.length) return pagarDirecto(false, true);
    if (soloDescuentos) return true;
    if (preguntaCoffit && !quien) {
      toast(hayMio ? `Elegí quién paga la parte de Coffit (${money(sumaCoffit)}).` : 'Elegí quién paga: Coffit o vos.', 'err');
      return false;
    }
    if (!(importe > 0)) {
      toast(elegidos.length ? 'Los documentos tildados no suman nada.' : 'Poné el importe del pago.', 'err');
      return false;
    }
    if ((pagaCoffit || todoCoffit) && hayCuentasCoffit && !cuentaCoffitId) {
      toast('Elegí de qué cuenta de Coffit sale.', 'err');
      return false;
    }
    if (todoCoffit) return true;
    if (esCambio && !cambioPor.trim()) { toast('Escribí quién hizo la transferencia (a quién le diste el efectivo).', 'err'); return false; }
    if (preguntaCentral && !cajaCentral) { toast('Contestá si la plata sale de la caja central (Cash Flow).', 'err'); return false; }
    if (pideDeposito && faltaParaPedir(deposito)) { toast(faltaParaPedir(deposito), 'err'); return false; }
    if (modo !== 'simple') {
      if (!formas.some((x) => Number(x.importe) > 0)) { toast('Cargá al menos una parte del pago.', 'err'); return false; }
      if (Math.abs(sumaFormas - importe) > EPS) {
        toast(`Las partes suman ${money(sumaFormas)} y el pago es de ${money(importe)}: tienen que coincidir.`, 'err');
        return false;
      }
    }
    return true;
  };
  const pagar = () => conf.clic(validar, (confirmarDuplicado) => pagarDirecto(confirmarDuplicado));

  /* El echeq cubre facturas de mercadería; los fletes se descuentan con un pago. */
  const elegirMedio = (m) => {
    const loCubreUnEcheq = !elegidos.some((d) => d.tipo === 'gasto') && !fletesElegidos.length && !notasElegidas.length;
    if (m === 'echeq' && loCubreUnEcheq) setModo('echeq'); else setMedio(m);
  };
  /* Elegir la cuenta ya dice quién paga: una de Coffit es «Lo pagó Coffit»; una propia, transferencia. */
  const pagarDesdeCoffit = (id) => { setMedio('pago_coffit'); setCuentaCoffitId(id); };
  const pagarDesdeLaMia = (id) => { setMedio('transferencia'); setCuentaId(id); };
  const hacerEcheq = () => {
    if (elegidos.some((d) => d.tipo === 'gasto')) { toast('Un echeq cubre facturas de mercadería: los gastos se pagan con otro medio.', 'err'); return; }
    if (fletesElegidos.length) { toast('Los fletes se descuentan con un pago: destildalos para pagar con echeq.', 'err'); return; }
    if (notasElegidas.length) { toast('Las notas de crédito se aplican con un pago: destildalas para pagar con echeq.', 'err'); return; }
    openModal('echeq', {
      pagoDe: {
        proveedorId: proveedor.id,
        comprobanteIds: elegidos.map((d) => d.docId),
        desde: facturaMasVieja(elegidos),
        fechaVenc: fechaCobro || undefined,
        /* Sin facturas tildadas, lo escrito acá (va a cuenta). */
        ...(elegidos.length ? {} : { importe: r2(importeLibre) }),
      },
      onChange,
    });
  };

  const pagarDirecto = async (confirmarDuplicado, soloValidar = false) => {
    if (mezcla) {
      toast('Un pago va a facturas de mercadería O a gastos, no a los dos: son bandejas distintas. Hacé un pago para cada uno.', 'err');
      return false;
    }
    if (notasSinLugar.length) {
      toast(`${notasSinLugar.map((n) => n.etiqueta).join(', ')} no entra entera en ninguna factura tildada de su letra: tildá una que deba al menos eso, o destildala.`, 'err');
      return false;
    }
    if (fleteExcedido) {
      toast('Los fletes tildados superan lo que se está pagando: destildá alguno o sumá otra factura.', 'err');
      return false;
    }
    if (soloValidar) return true;
    /*
     * LOS FLETES SOLOS, sin plata nueva. Pasa cuando lo adelantado alcanza para
     * cubrir todo lo tildado (la factura es de $20.000 y el flete fue de
     * $20.000): no hay nada que transferir, pero la factura tiene que quedar
     * saldada igual. Va por su endpoint, que hace la misma transacción.
     */
    if (soloDescuentos) {
      const res = await act(
        provApi.descontarFletes({
          proveedorId: proveedor.id,
          fletes: repartoFletes.lineas,
          notas: lineasNotas,
          usuarioId: ctx.usuarioId ?? undefined,
        }),
        `Listo: ${textoDescuentos} aplicados. No hubo plata que transferir.`,
      );
      if (res) onChange?.();
      return;
    }
    if (!(importe > 0)) {
      toast(elegidos.length ? 'Los documentos tildados no suman nada.' : 'Poné el importe del pago.', 'err');
      return;
    }
    const body = {
      proveedorId: proveedor.id,
      destino,
      importe,
      fecha,
      concepto: concepto.trim() || (elegidos.length ? elegidos.map((d) => d.etiqueta).join(' · ') : 'Pago a cuenta'),
      referencia: referencia.trim() || undefined,
      sucursalId: ctx.sucursalId ?? undefined,
      usuarioId: ctx.usuarioId ?? undefined,
      /* Lo que cubre el pago nuevo es lo que queda de cada documento DESPUÉS de
       * los fletes: si el flete ya tapó un renglón entero, ese renglón no entra
       * (imputar 0 sería un error de la API, y con razón). */
      imputaciones: elegidos.length
        ? elegidos
          .map((d) => ({ d, importe: r2(restanteDe(d) - (pagaCoffit ? partesCoffit.find((x) => x.d === d)?.importe ?? 0 : 0)) }))
          .filter((x) => x.importe > EPS)
          .map(({ d, importe: imp }) => (d.tipo === 'gasto'
            ? { gastoId: d.docId, importe: imp }
            : { comprobanteId: d.docId, importe: imp }))
        : undefined,
      fletes: repartoFletes.lineas.length ? repartoFletes.lineas : undefined,
      notas: lineasNotas.length ? lineasNotas : undefined,
      /* Lo que transfiere Coffit: nace su pago «Lo pagó Coffit» en el mismo acto, desde su cuenta. */
      parteCoffit: pagaCoffit ? partesCoffit.map((x) => ({ comprobanteId: x.d.docId, importe: x.importe })) : undefined,
    };
    if (pagaCoffit) {
      const cc = cuentaDelPago(cuentaCoffitId);
      body.cuentaCoffitId = cc.cuentaPropiaId;
      body.cuentaCoffitAMano = cc.cuentaAMano;
    }
    if (todoCoffit) {
      /* Todo lo paga Coffit: un solo pago «Lo pagó Coffit», de una cuenta suya. */
      body.medio = 'pago_coffit';
      Object.assign(body, cuentaDelPago(cuentaCoffitId));
    } else if (esCambio) {
      body.medio = 'transferencia';
      body.cambioPor = cambioPor.trim();
    } else if (modo === 'simple') {
      body.medio = medio;
      Object.assign(body, cuentaDelPago(cuentaId));
    } else {
      const filas = formas.filter((x) => Number(x.importe) > 0);
      if (!filas.length) { toast('Cargá al menos una parte del pago.', 'err'); return; }
      if (Math.abs(sumaFormas - importe) > EPS) {
        toast(`Las partes suman ${money(sumaFormas)} y el pago es de ${money(importe)}: tienen que coincidir.`, 'err');
        return;
      }
      body.formas = filas.map((x) => ({
        medio: x.medio, importe: r2(x.importe), fecha: x.fecha || undefined, ...cuentaDelPago(x.cuentaId),
      }));
    }
    if (usaEfectivo && hayTurno && delTurno && !desdeCentral) body.cajaSesionId = caja.id;
    if (confirmarDuplicado) body.confirmarDuplicado = true;

    if (desdeCentral) {
      /* Por el Cash Flow: el mismo pago y el egreso de la caja central, juntos. */
      const pagoCentral = {
        proveedorId: body.proveedorId, destino: body.destino, importe: body.importe, fecha: body.fecha,
        medio: body.medio, cambioPor: body.cambioPor, referencia: body.referencia,
        detalle: body.concepto.slice(0, 300),
        imputaciones: body.imputaciones, fletes: body.fletes, notas: body.notas,
        parteCoffit: body.parteCoffit, cuentaCoffitId: body.cuentaCoffitId, cuentaCoffitAMano: body.cuentaCoffitAMano,
        controlarDuplicado: true, confirmarDuplicado: body.confirmarDuplicado, confirmado: true,
      };
      if (pideDeposito) {
        const res = await act(
          pedirDeposito(pagoCentral, deposito),
          `Depósito de ${money(importe)} pedido: le aparece en Depósitos. Cuando suba la foto se registra el pago${elegidos.length ? ` aplicado a ${elegidos.length} documento(s)` : ''} y sale de la caja central.`,
        );
        if (res) onChange?.();
        return;
      }
      const res = await act(
        provApi.crearPagoDesdeCajaCentral(pagoCentral),
        `${pagaCoffit ? `Listo: tu pago de ${money(importe)} y el de Coffit por ${money(sumaCoffit)}` : 'Pago registrado'}${elegidos.length ? `, aplicado a ${elegidos.length} documento(s)` : ' a cuenta'}. ${pagaCoffit ? 'Lo tuyo salió' : 'Salió'} de la caja central: ya figura como egreso en el Cash Flow.`,
        { alConflicto: conf.alConflicto },
      );
      if (res) onChange?.();
      return;
    }

    const res = await act(
      provApi.crearPago(body),
      pagaCoffit
        ? `Listo: tu pago de ${money(importe)} y el de Coffit por ${money(sumaCoffit)}, aplicados a ${elegidos.length} documento(s).`
        : todoCoffit && elegidos.length
          ? `Listo: Coffit pagó ${money(importe)}, aplicado a ${elegidos.length} documento(s).${deSya > EPS ? ` En su cuenta corriente te quedan ${money(deSya)} a su favor.` : ''}`
        : elegidos.length
          ? `Pago registrado y aplicado a ${elegidos.length} documento(s).`
          : 'Pago registrado. Queda a cuenta: se aplica desde la factura.',
      { alConflicto: conf.alConflicto },
    );
    if (res) onChange?.();
  };

  return (
    <ModalShell
      title={`Pagarle a ${proveedor.nombre}`}
      subtitle={proveedor.modoCuenta === 'libre'
        ? 'Cuenta libre: lo que no se ate a una factura va solo a lo más viejo que se le debe'
        : 'Cuenta por facturas: se pagan completas — tildá cuáles'}
      wide
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        conEcheq ? { texto: 'Hacer el echeq…', clase: 'btn-primary', onClick: hacerEcheq } : {
          texto: textoBoton(
            conf,
            soloDescuentos ? `Descontar ${money(sumaDescuentos)}…`
              : todoCoffit ? (importe > 0 ? `Lo paga Coffit: ${money(importe)}…` : 'Lo paga Coffit…')
              : pideDeposito ? `Pedir el depósito de ${money(importe)}…`
              : importe > 0 ? `Pagar ${money(importe)}…` : 'Pagar…',
            soloDescuentos ? `Sí, descontar ${money(sumaDescuentos)}` : todoCoffit ? `Sí, lo pagó Coffit: ${money(importe)}` : pideDeposito ? `Sí, pedirlo: ${money(importe)}` : `Sí, pagar ${money(importe)}`,
          ),
          clase: 'btn-primary',
          onClick: pagar,
          disabled: mezcla || fleteExcedido || notasSinLugar.length > 0,
        },
      ]}
    >
      <AvisoSegundaConfirmacion confirmando={conf.confirmando} gemelo={conf.gemelo}>
        {soloDescuentos
          ? <>Se descuentan <strong>{textoDescuentos}</strong>: lo tildado queda saldado y no sale plata nueva.</>
          : todoCoffit ? <>
            <strong>Coffit</strong> le paga <strong>{money(importe)}</strong> a <strong>{proveedor.nombre}</strong>
            {nombreCuentaCoffit ? <> desde <strong>{nombreCuentaCoffit}</strong></> : null} («Lo pagó Coffit»)
            {elegidos.length ? <>, aplicado a {elegidos.length} documento(s){sumaDescuentos > EPS ? <> y descontando {textoDescuentos}</> : null}.</> : <>, a cuenta.</>}
            {' '}No sale plata de Sabor y Aroma.
            {elegidos.length && deSya > EPS
              ? <> De eso, <strong>{money(deSya)} no eran de Coffit</strong>: en su cuenta corriente te quedan a su favor (se los debés).</>
              : !elegidos.length ? <> En su cuenta corriente entran {money(importe)} a su favor.</> : null}
          </>
          : <>
            {pideDeposito ? 'Pedís un depósito de' : 'Sale un pago de'} <strong>{money(importe)}</strong> a <strong>{proveedor.nombre}</strong>
            {pideDeposito ? null : esCambio ? <> por transferencia que hace <strong>{cambioPor.trim() || '—'}</strong> a cambio de tu efectivo</>
              : modo === 'simple' ? <> por {medio === 'pago_coffit' ? <strong>Coffit, con su plata</strong> : medio}{medio === 'transferencia' && nombreCuenta ? <> desde <strong>{nombreCuenta}</strong></> : null}</>
                : <> en {formas.filter((x) => Number(x.importe) > 0).length} partes</>}
            {pideDeposito ? <> (se lo pedís en <strong>Depósitos</strong>: el pago y el egreso de la caja central se registran cuando suba la foto)</>
              : desdeCentral ? <> (sale de la <strong>caja central</strong>: queda el egreso en el Cash Flow)</>
              : usaEfectivo && hayTurno && delTurno ? <> (el efectivo <strong>sale del cajón</strong>, turno #{caja.id})</> : null}
            {pagaCoffit ? <>, y Coffit le paga <strong>{money(sumaCoffit)}</strong> desde {nombreCuentaCoffit ? <strong>{nombreCuentaCoffit}</strong> : 'su cuenta'} («Lo pagó Coffit»)</> : null}
            {elegidos.length
              ? <>, aplicado a {elegidos.length} documento(s){sumaDescuentos > EPS ? <> y descontando {textoDescuentos}</> : null}.</>
              : <>, a cuenta.</>}
            {usaEfectivo && !desdeCentral && !(hayTurno && delTurno) ? <> <strong>Ojo: es efectivo pero NO sale de ningún turno de caja</strong>{preguntaCentral ? ' ni de la caja central' : ''}, así que no va a figurar en ningún arqueo.</> : null}
          </>}
      </AvisoSegundaConfirmacion>
      <div className={s['section-title']}>¿Qué se le paga?</div>
      {aFavor.total > EPS && (
        <div className={s.callout}>
          Tiene <strong>{money(aFavor.total)} a favor sin aplicar</strong> (pagos a cuenta o ajustes)
          {ocultos > 0 ? <>, que ya cubre {ocultos === 1 ? 'una factura: no se ofrece' : `${ocultos} facturas: no se ofrecen`} para no pagar dos veces</> : null}.
          {' '}Para dejarlas saldadas, en el estado de cuenta tocá <strong>Aplicar a facturas</strong> en el renglón del pago.
        </div>
      )}
      {docs.length ? (
        <>
          <div style={cajaTildes(210)}>
            {docsVista.map((d) => {
              const marcado = !!tildados[claveDoc(d)];
              return (
                <FilaTilde key={claveDoc(d)} marcado={marcado} onClick={() => alternar(d)} valor={money(d.saldo)}>
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <span style={{ fontWeight: marcado ? 600 : 400 }}>{d.etiqueta}</span>
                    {/* Cuántos días tiene la factura, como en la pizarra de pedidos (20/11/2026, pedido del dueño). */}
                    <span style={{ opacity: 0.65 }}>{' · '}{fmtFecha(d.fecha)}{' · '}{hace(diasCalendario(d.fecha))}</span>
                  </span>
                  <EcheqsDeFactura d={d} />
                  {cubre(d) > EPS && <span className={s.hint} style={{ display: 'block', margin: 0 }}>{money(cubre(d))} ya cubiertos con la plata a favor</span>}
                </FilaTilde>
              );
            })}
          </div>
          {!conEcheq && conEcheqPendiente.length > 0 && (
            <div className={s.callout}>
              {conEcheqPendiente.map((d) => d.etiqueta).join(', ')} {conEcheqPendiente.length === 1 ? 'tiene' : 'tienen'} un
              {' '}<strong>echeq pendiente de hacer</strong>. Si la pagás así, ese echeq <strong>se da de baja solo</strong> y no
              hay que hacerlo. Si la pagás en parte, baja a lo que falte (con varias cuotas, se descuenta primero del que vence antes).
            </div>
          )}
          {conEcheqHecho.length > 0 && (
            <div className={cx(s.callout, s.warn)}>
              <strong>Ojo, pagarías dos veces:</strong> {conEcheqHecho.map((d) => `${d.etiqueta} ya la cubre ${echeqsDeFactura(d).hechos.map((e) => `el echeq N° ${e.numero || e.id} por ${money(e.cubre)}`).join(' y ')}`).join('; ')}.
              {' '}{conEcheq ? 'Este echeq cubre solo lo que le falte.'
                : 'Si igual la pagás, cuando el banco debite ese echeq la plata queda a cuenta del proveedor. Si no lo vas a usar, anulalo en el banco y en Proveedores › Echeqs.'}
            </div>
          )}
          {mezcla && (
            <div className={cx(s.callout, s.warn)}>
              Tildaste una <strong>factura de mercadería</strong> y un <strong>gasto</strong> a la vez.
              Un pago vive en una sola bandeja: destildá uno de los dos y hacé un pago para cada uno.
            </div>
          )}
        </>
      ) : (
        <div className={s.hint} style={{ marginTop: 0 }}>
          {ocultos > 0 ? 'No queda nada por pagar: lo impago ya lo cubre la plata a favor.' : 'No tiene facturas ni gastos impagos.'}
          {' '}Lo que se registre queda <strong>a cuenta</strong>.
        </div>
      )}

      {/* ============ NOTAS DE CRÉDITO SIN FACTURA, a aplicar (16/12/2026) ==== */}
      {notas.length > 0 && (
        <>
          <div className={s['section-title']}>Notas de crédito sin aplicar</div>
          <div className={s.hint} style={{ marginTop: 0 }}>
            Se cargaron sin decir qué factura ajustan. Tildalas para aplicarlas a lo que pagás:
            cada una va <strong>entera</strong> a una factura tildada de su letra y se resta de lo que sale.
          </div>
          <div style={cajaTildes(150)}>
            {notas.map((n) => {
              const marcado = !!notasTildadas[n.id];
              const va = notaDe.get(n.id);
              return (
                <FilaTilde
                  key={n.id} marcado={marcado} disabled={!elegidos.length} valor={`− ${money(n.total)}`}
                  onClick={() => setNotasTildadas((m) => ({ ...m, [n.id]: !m[n.id] }))}
                >
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <span style={{ fontWeight: marcado ? 600 : 400 }}>{n.etiqueta}</span>
                    <span style={{ opacity: 0.65 }}>{' · '}{fmtFecha(n.fecha)}</span>
                  </span>
                  {marcado && va && <span className={s.hint} style={{ display: 'block', margin: 0 }}>Se aplica a {va.etiqueta}</span>}
                </FilaTilde>
              );
            })}
          </div>
          {!elegidos.length && (
            <div className={s.hint}>Primero tildá las facturas que pagás: la nota se aplica a una de ellas.</div>
          )}
          {notasSinLugar.length > 0 && (
            <div className={cx(s.callout, s.warn)}>
              <strong>{notasSinLugar.map((n) => `${n.etiqueta} (${money(n.total)})`).join(', ')}</strong>
              {notasSinLugar.length === 1 ? ' no entra' : ' no entran'} entera{notasSinLugar.length === 1 ? '' : 's'} en ninguna
              factura tildada de su letra. Tildá una factura que deba al menos eso, o destildala.
            </div>
          )}
        </>
      )}

      {/* ============ FLETES YA PAGADOS, a descontar de lo que se transfiere ==== */}
      {fletes.length > 0 && (
        <>
          <div className={s['section-title']}>Fletes ya pagados de caja</div>
          <div className={s.hint} style={{ marginTop: 0 }}>
            Plata que la cajera le adelantó al fletero <strong>por cuenta de este proveedor</strong>.
            Tildalos para restarlos de lo que hay que transferir: la factura igual queda saldada.
          </div>
          <div style={cajaTildes(150)}>
            {fletes.map((f) => {
              const marcado = !!fletesTildados[f.id];
              return (
                <FilaTilde
                  key={f.id} marcado={marcado} disabled={!elegidos.length} valor={`− ${money(f.saldo)}`}
                  onClick={() => setFletesTildados((m) => ({ ...m, [f.id]: !m[f.id] }))}
                >
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <span style={{ fontWeight: marcado ? 600 : 400 }}>Flete</span>
                    <span style={{ opacity: 0.65 }}>
                      {' · '}{fmtFecha(f.fecha)}
                      {f.referencia ? ` · ${f.referencia}` : ''}
                      {f.sucursalNombre ? ` · ${f.sucursalNombre}` : ''}
                    </span>
                  </span>
                </FilaTilde>
              );
            })}
          </div>
          {!elegidos.length && (
            <div className={s.hint}>
              Primero tildá contra qué factura se descuenta: un flete se resta de un documento,
              no del aire.
            </div>
          )}
          {fleteExcedido && (
            <div className={cx(s.callout, s.warn)}>
              Los fletes tildados suman <strong>{money(sumaFletes)}</strong> y lo que se está
              pagando es <strong>{money(r2(sumaElegidos - sumaNotas))}</strong>. Destildá alguno, o sumá otra
              factura para descontarlo entero.
            </div>
          )}
        </>
      )}

      {/* ============ LA PARTE DE COFFIT de lo tildado (4/12/2026) ============
       * y PAGAR TODO DESDE COFFIT (10/12/2026, pedido del dueño). Lo que paga
       * Coffit sale de una cuenta DE COFFIT (0256): acá se elige cuál. */}
      {preguntaCoffit && (
        <>
          <div className={s['section-title']}>
            ☕ {hayMio ? <>La parte de Coffit: {money(sumaCoffit)}</> : <>Todo lo tildado es de Coffit: {money(sumaCoffit)}</>}
          </div>
          <div className={s.hint} style={{ marginTop: 0 }}>
            {partesCoffit.map((x) => `${x.d.etiqueta}: ${money(x.importe)}`).join(' · ')}. ¿Quién paga?
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '4px 0 8px' }}>
            {hayMio && (
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <input type="radio" name="quien-coffit" checked={quien === 'coffit'} onChange={() => setQuienCoffit('coffit')} />
                <span>
                  <strong>Coffit paga su parte, vos el resto.</strong> Vos transferís {money(deSya)} y Coffit {money(sumaCoffit)} desde su cuenta:
                  quedan dos pagos, el tuyo y «Lo pagó Coffit», y a Coffit no se le suma a su cuenta.
                </span>
              </label>
            )}
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <input type="radio" name="quien-coffit" checked={quien === 'todo'} onChange={() => setQuienCoffit('todo')} />
              <span>
                {hayMio ? (
                  <>
                    <strong>Coffit paga todo, desde su cuenta.</strong> Coffit transfiere {money(aCubrir)} y no sale plata tuya: queda un
                    solo pago «Lo pagó Coffit». Los {money(deSya)} que no eran de Coffit te quedan como <strong>deuda con Coffit</strong> en su cuenta corriente.
                  </>
                ) : (
                  <><strong>La paga Coffit, desde su cuenta.</strong> Coffit transfiere {money(aCubrir)}: queda el pago «Lo pagó Coffit» y su parte saldada.</>
                )}
              </span>
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <input type="radio" name="quien-coffit" checked={quien === 'yo'} onChange={() => setQuienCoffit('yo')} />
              <span>
                <strong>{hayMio ? 'Pago todo yo.' : 'La pago yo.'}</strong> Transferís {money(aCubrir)} y Coffit te debe {money(sumaCoffit)} en su cuenta corriente.
              </span>
            </label>
          </div>
          {(pagaCoffit || todoCoffit) && (
            <div className={s.callout} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className={s.field} style={{ margin: 0 }}>
                <label>¿De qué cuenta de Coffit sale? <span className={s.req}>*</span></label>
                <CuentaPropiaSelect negocio="coffit" value={cuentaCoffitId} onChange={setCuentaCoffitId} />
              </div>
              {pagaCoffit && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span>Vos transferís <strong>{money(importe)}</strong></span>
                  {botonImporte(importe)}
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>Coffit transfiere <strong>{money(montoCoffit)}</strong>{pagaCoffit ? ', al mismo CBU' : ''}</span>
                {botonImporte(montoCoffit)}
                <Btn small onClick={copiarParaCoffit} title="Proveedor, importe, CBU y facturas, para mandárselo a Coffit">Copiar datos para Coffit</Btn>
              </div>
            </div>
          )}
        </>
      )}
      {conEcheq && sumaCoffit > EPS && (
        <div className={s.hint}>
          El echeq cubre las facturas enteras: lo de Coffit ({money(sumaCoffit)}) te lo debe en su cuenta corriente.
        </div>
      )}

      <div className={s['form-grid']}>
        <div className={s.field}>
          <label>{pagaCoffit ? 'Lo que transferís vos' : todoCoffit ? 'Lo que transfiere Coffit' : sumaDescuentos > EPS ? `A transferir (ya con ${sumaNotas > EPS ? 'las notas descontadas' : 'el flete descontado'})` : 'Importe'}</label>
          {elegidos.length ? (
            <>
              <input value={money(importe)} disabled />
              <div className={s.hint} style={{ margin: '6px 0 0' }}>
                {botonCopiar && <div style={{ marginBottom: 6 }}>{botonCopiar}</div>}
                {pagaCoffit && <>{money(aCubrir)} − {money(sumaCoffit)} que paga Coffit. </>}
                {sumaDescuentos > EPS ? (
                  <>
                    {money(sumaElegidos)} de documentos
                    {sumaNotas > EPS ? <> − {money(sumaNotas)} de notas de crédito</> : null}
                    {sumaFletes > EPS ? <> − {money(sumaFletes)} de flete ya pagado</> : null}.
                    Los documentos quedan saldados igual.
                  </>
                ) : pagaCoffit || quien === 'todo' ? null : (
                  <>Es la suma exacta de lo tildado. Para entregar otra cifra, destildá todo y queda a cuenta.</>
                )}
              </div>
            </>
          ) : (
            <>
              <input
                type="number" min="0" step="0.01" autoFocus
                value={importeLibre} onChange={(e) => setImporteLibre(e.target.value)}
                placeholder="Lo que se le entrega"
              />
              {/* El saldo a mano para no salir a mirarlo (30/10/2026, pedido del dueño). */}
              {(saldo != null || botonCopiar) && (
                <div className={s.hint} style={{ margin: '6px 0 0', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {saldo == null ? null : saldo > EPS ? (
                    <>
                      <span>Saldo de la cuenta: <strong>{money(saldo)}</strong></span>
                      {Math.abs(r2(importeLibre) - r2(saldo)) > EPS && (
                        <Btn small onClick={() => setImporteLibre(String(r2(saldo)))}>Pagar el saldo</Btn>
                      )}
                    </>
                  ) : saldo < -EPS ? (
                    <span>No se le debe nada: le pagamos <strong>{money(-saldo)}</strong> de más (a favor nuestro).</span>
                  ) : (
                    <span>No se le debe nada: el saldo está en cero.</span>
                  )}
                  {botonCopiar}
                </div>
              )}
            </>
          )}
        </div>
        {quien !== 'todo' && <div className={s.field}>
          <label>¿Cómo salió la plata?</label>
          <select value={modo} onChange={(e) => { setModo(e.target.value); setFechaCobro(''); }}>
            <option value="simple">Un solo medio</option>
            <option value="mixto">Mixto (se partió en varios medios)</option>
            <option value="echeq">Con un echeq (se debita después)</option>
          </select>
          {conEcheq && (
            <>
              <div className={s.hint} style={{ margin: '6px 0 0' }}>
                Hoy no sale plata: se hace el echeq{elegidos.length ? ' cubriendo lo tildado' : ' (a cuenta)'} y el pago se registra cuando el banco lo debita.
              </div>
              <DatosParaElBanco prov={ficha} desde={hoyISO()} facturas={elegidos} onCobro={setFechaCobro} />
            </>
          )}
        </div>}
        {(modo === 'simple' || quien === 'todo') && (
          <>
            {quien !== 'todo' && <div className={s.field}>
              <label>Medio real</label>
              <select value={medio} onChange={(e) => elegirMedio(e.target.value)}>
                {Object.entries(MEDIOS_PAGO_REAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                <option value={CAMBIO}>Efectivo por transferencia</option>
                <option value="pago_coffit">Lo pagó Coffit (con su plata)</option>
              </select>
              {medio === 'pago_coffit' && (
                <div className={s.hint} style={{ margin: '6px 0 0' }}>
                  No sale plata de la empresa: {elegidos.length ? 'lo tildado queda pagado' : 'queda a cuenta del proveedor'} y en la
                  cuenta con Coffit entra <strong>a su favor</strong> por este importe, así no se le cobra.{' '}
                  {elegidos.length
                    ? 'Si pagaron entre los dos, elegí acá tu medio: en las facturas con parte de Coffit se pregunta aparte quién paga esa parte.'
                    : 'Si pagaron entre los dos, registrá un pago por cada uno, con lo que puso.'}
                </div>
              )}
              {medio === 'echeq' && <DatosParaElBanco prov={ficha} desde={fecha} facturas={elegidos} />}
            </div>}
            {quien !== 'todo' && medio === 'transferencia' && (
              <div className={s.field}>
                <label>¿De qué cuenta salió?</label>
                <CuentaPropiaSelect value={cuentaId} onChange={setCuentaId} onOtroNegocio={preguntaCoffit ? undefined : pagarDesdeCoffit} />
              </div>
            )}
            {medioCoffit && (
              <div className={s.field}>
                <label>¿De qué cuenta de Coffit salió? <span className={s.req}>*</span></label>
                <CuentaPropiaSelect negocio="coffit" value={cuentaCoffitId} onChange={setCuentaCoffitId} onOtroNegocio={pagarDesdeLaMia} />
              </div>
            )}
            {quien !== 'todo' && esCambio && (
              <div className={s.field}>
                <label>¿Quién hizo la transferencia? <span className={s.req}>*</span></label>
                <input value={cambioPor} maxLength={80} onChange={(e) => setCambioPor(e.target.value)} placeholder="A quién le diste el efectivo" />
                <div className={s.hint} style={{ margin: '6px 0 0' }}>El proveedor lo ve como transferencia; la plata sale como efectivo.</div>
              </div>
            )}
            <div className={s.field}>
              <label>Fecha del pago</label>
              <input type="date" max={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </div>
          </>
        )}
      </div>

      {modo === 'mixto' && quien !== 'todo' && (
        <>
          <PartesPago formas={formas} setFormas={setFormas} total={importe} />
          {parteEcheq && <DatosParaElBanco prov={ficha} desde={parteEcheq.fecha || fecha} facturas={elegidos} />}
        </>
      )}

      {usaBanco && (
        <div className={s.field}>
          <label>Para transferirle</label>
          {errorCuentas ? <div className={s.hint} style={{ margin: 0 }}>No se pudieron traer sus cuentas: {errorCuentas}</div>
            : cuentasBanco == null ? <div className={s.hint} style={{ margin: 0 }}>Cargando sus cuentas…</div>
            : cuentasBanco.length === 0 ? (
              <CuentaBancariaRapida proveedorId={proveedor.id} cuentas={cuentasBanco} onCargada={recargarCuentas} />
            ) : cuentasBanco.map((c) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
                <span className={s.mono} style={{ fontWeight: 700, fontSize: 15 }}>{c.cbuAlias}</span>
                <Btn small onClick={() => copiarCuenta(c)}>Copiar</Btn>
                {(c.titular || c.descripcion) && (
                  <span className={s.hint} style={{ margin: 0 }}>{[c.titular, c.descripcion].filter(Boolean).join(' · ')}</span>
                )}
              </div>
            ))}
          {cuentasBanco?.length > 0 && <CuentaBancariaRapida proveedorId={proveedor.id} cuentas={cuentasBanco} onCargada={recargarCuentas} />}
        </div>
      )}

      {preguntaCentral && (
        <div className={s.field}>
          <label>¿Sale de la caja central (Cash Flow)? <span className={s.req}>*</span></label>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="radio" name="caja-central" checked={cajaCentral === 'si'} onChange={() => setCajaCentral('si')} />
              Sí, sale de la caja central
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="radio" name="caja-central" checked={cajaCentral === 'no'} onChange={() => setCajaCentral('no')} />
              No
            </label>
          </div>
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            {cajaCentral === 'si'
              ? <>Queda el egreso en el Cash Flow con este pago{medio === 'deposito' ? ' (el depósito es efectivo que se lleva al banco)' : ''}: no hay que darle salida aparte.</>
              : cajaCentral === 'no'
                ? <>No se toca el Cash Flow{usaEfectivo && hayTurno ? ': si es efectivo del local, tildá abajo el turno' : ''}. Si ya le diste salida allá, está bien así.</>
                : <>Si la plata sale de tu caja, con «Sí» queda descontada del Cash Flow y no te olvidás de darle salida.</>}
          </div>
        </div>
      )}
      {desdeCentral && medio === 'deposito' && <QueLoDeposite proveedorId={proveedor.id} valor={deposito} onChange={setDeposito} />}

      {usaEfectivo && !desdeCentral && (
        <div className={s.field}>
          <label>Caja</label>
          {hayTurno ? (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={delTurno} onChange={(e) => setDelTurno(e.target.checked)} />
                El efectivo sale del turno #{caja.id}
              </label>
              <div className={s.hint} style={{ margin: '6px 0 0' }}>
                El egreso queda en el arqueo de ese turno, con hora y nombre — solo la parte en efectivo.
              </div>
            </>
          ) : (
            <div className={s.hint} style={{ margin: 0 }}>
              No hay turno de caja abierto en tu sucursal: el pago se registra igual, sin impactar ningún arqueo.
            </div>
          )}
        </div>
      )}

      {!conEcheq && <div className={s['form-grid']}>
        <div className={s.field}>
          <label>Concepto</label>
          <input
            value={concepto} onChange={(e) => setConcepto(e.target.value)}
            placeholder={elegidos.length ? elegidos.map((d) => d.etiqueta).join(' · ') : 'Entrega a cuenta'}
          />
        </div>
        <div className={s.field}>
          <label>Referencia</label>
          <input
            value={referencia} onChange={(e) => setReferencia(e.target.value)}
            placeholder="N° de transferencia, quién recibió… (opcional)"
          />
        </div>
      </div>}
    </ModalShell>
  );
}

/**
 * APLICAR A FACTURAS (17/11/2026, pedido del dueño con BRACEMA): el pago que
 * quedó sin aplicar —el de la caja, el registrado a cuenta— se ata a las
 * facturas que pagaba y esas quedan saldadas. Lo que le queda al pago se
 * reparte de la factura más vieja a la más nueva, cada una por su saldo
 * entero; si no alcanza, la última se lleva todo lo que queda (`repartirPago`:
 * es lo que la API acepta en «por facturas»). No mueve plata: el pago ya salió.
 */
export function AplicarPagoModal({ pago, docs = [], onChange }) {
  const { act, closeModal } = useProveedores();
  const [tildados, setTildados] = useState({});
  /* Un pago de mercadería va a facturas; uno de gastos, a gastos. */
  const delMundo = useMemo(
    () => docs.filter((d) => (pago.destino === 'gastos' ? d.tipo === 'gasto' : d.tipo !== 'gasto'))
      .sort((a, b) => new Date(a.fecha) - new Date(b.fecha)),
    [docs, pago.destino],
  );
  const elegidos = delMundo.filter((d) => tildados[claveDoc(d)]);
  const reparto = repartirPago(pago.sinAplicar, elegidos);
  const aplica = new Map(reparto.lineas.map((l) => [claveDoc(l.doc), l.importe]));
  const total = r2(reparto.lineas.reduce((a, l) => a + l.importe, 0));

  const aplicar = async () => {
    const ok = await act(
      provApi.aplicarPago(pago.id, reparto.lineas.map(({ doc, importe }) => (doc.tipo === 'gasto'
        ? { gastoId: doc.docId, importe }
        : { comprobanteId: doc.docId, importe }))),
      `Pago aplicado: ${money(total)} a ${reparto.lineas.length} documento(s).`,
    );
    if (ok) onChange?.();
  };

  return (
    <ModalShell
      title={`Aplicar el pago del ${fmtFecha(pago.fecha)} a facturas`}
      subtitle={`Tiene ${money(pago.sinAplicar)} sin aplicar: tildá qué pagaba`}
      wide
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: total > 0 ? `Aplicar ${money(total)}` : 'Aplicar', clase: 'btn-primary', onClick: aplicar, disabled: !reparto.lineas.length },
      ]}
    >
      {delMundo.length ? (
        <div style={cajaTildes(260)}>
          {delMundo.map((d) => {
            const k = claveDoc(d);
            const marcado = !!tildados[k];
            const va = aplica.get(k);
            return (
              <FilaTilde
                key={k} marcado={marcado} valor={money(d.saldo)}
                disabled={!marcado && reparto.sobra <= EPS}
                onClick={() => setTildados((m) => ({ ...m, [k]: !m[k] }))}
              >
                <span style={{ display: 'block' }}>
                  <span style={{ fontWeight: marcado ? 600 : 400 }}>{d.etiqueta}</span>
                  <span style={{ opacity: 0.65 }}>{' · '}{fmtFecha(d.fecha)}</span>
                </span>
                {marcado && (
                  <span className={s.hint} style={{ display: 'block', margin: 0 }}>
                    {va == null ? 'No le alcanza: el pago ya se usó en las anteriores'
                      : va < d.saldo - EPS ? `Se le aplican ${money(va)} (todo lo que queda del pago) y sigue debiendo ${money(r2(d.saldo - va))}`
                        : 'Queda saldada'}
                  </span>
                )}
              </FilaTilde>
            );
          })}
        </div>
      ) : (
        <div className={s.hint} style={{ marginTop: 0 }}>No tiene {pago.destino === 'gastos' ? 'gastos' : 'facturas'} impagos a los que aplicarlo.</div>
      )}
      {elegidos.length > 0 && reparto.sobra > EPS && (
        <div className={s.hint}>Al pago le quedan {money(reparto.sobra)} sin aplicar.</div>
      )}
    </ModalShell>
  );
}

/**
 * Anular un pago, con motivo escrito. Si está aplicado (18/12/2026, pedido de
 * Lucas: «permitime eliminar la transferencia que hice»), se avisa a qué y se
 * desaplica en el mismo paso: esos documentos vuelven a quedar debiendo.
 */
export function AnularPagoModal({ pagoId, importe, aplicadoA = [], onChange }) {
  const { act, closeModal, toast } = useProveedores();
  const [motivo, setMotivo] = useState('');

  const anular = async () => {
    if (!motivo.trim()) { toast('Escribí por qué se anula.', 'err'); return; }
    const ok = await act(provApi.anularPago(pagoId, motivo.trim(), aplicadoA.length > 0), 'Pago anulado.');
    if (ok) onChange?.();
  };

  return (
    <ModalShell
      title={`Anular el pago #${pagoId}${importe ? ` de ${money(importe)}` : ''}`}
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: 'Anular', clase: 'btn-delete', onClick: anular },
      ]}
    >
      {aplicadoA.length > 0 && (
        <div className={cx(s.callout, s.warn)}>
          Está aplicado a <strong>{aplicadoA.join(' · ')}</strong>. Al anularlo se desaplica:
          {aplicadoA.length === 1 ? ' ese documento vuelve' : ' esos documentos vuelven'} a quedar debiendo lo que este pago cubría.
        </div>
      )}
      <div className={cx(s.callout, s.warn)}>
        Si el pago salió de un turno de caja <strong>todavía abierto</strong>, se elimina también ese
        egreso y la caja vuelve a cuadrar sola. Si el turno ya se cerró, la anulación se rechaza:
        el arqueo se firmó con ese egreso adentro y la corrección va como ingreso del turno actual.
      </div>
      <div className={s.field}>
        <label>Motivo <span className={s.req}>*</span></label>
        <input autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: se cargó dos veces" />
      </div>
    </ModalShell>
  );
}

/**
 * MODIFICAR EL PAGO (19/11/2026, pedido del dueño desde el estado de cuenta:
 * «permitime poder modificar estos registros»). Fecha, importe, cómo se pagó
 * (un medio con su cuenta, mixto o efectivo por transferencia), referencia,
 * concepto y observaciones. Lo que no se puede cambiar llega de la API con su
 * porqué (salió del Cash Flow, de un turno ya cerrado, de una cuenta
 * disponible…) y se muestra antes de que alguien lo intente. Cada cambio queda
 * en la auditoría del proveedor.
 */
export function EditarPagoModal({ pagoId, onChange }) {
  const { act, closeModal, toast, proveedores } = useProveedores();
  const { data, error, loading } = useResource(`editar-pago:${pagoId}`, () => provApi.edicionPago(pagoId));
  const [form, setForm] = useState(null);
  const [inicial, setInicial] = useState(null);
  const [guardando, setGuardando] = useState(false);
  if (data && !inicial) {
    const f = formDesdePago(data.pago, data.formas);
    setInicial(f);
    setForm(f);
  }
  const poner = (k) => (v) => setForm((f) => ({ ...f, [k]: v?.target ? v.target.value : v }));
  const setFormas = (fn) => setForm((f) => ({ ...f, formas: typeof fn === 'function' ? fn(f.formas) : fn }));

  const pago = data?.pago;
  /* Con echeq (2/12/2026, pedido del dueño): los datos para el banco y la fecha de cobro, que se puede cambiar. */
  const ficha = pago?.proveedorId ? proveedores.find((p) => p.id === pago.proveedorId) : null;
  const parteEcheq = form?.modo === 'mixto' ? form.formas.find((x) => x.medio === 'echeq') : null;
  const bloqueos = data?.bloqueos ?? {};
  const sinPlata = !!bloqueos.plata;
  const sinFecha = !!bloqueos.fecha;
  const importe = r2(form?.importe);
  const aplicado = r2(pago?.aplicado);
  const libre = data?.modoCuenta === 'libre';
  const usaEfectivo = form && (form.modo === 'mixto'
    ? form.formas.some((x) => x.medio === 'efectivo' && Number(x.importe) > 0)
    : form.medio === 'efectivo' || form.medio === EDIT_CAMBIO);

  const guardar = async () => {
    if (!form) return;
    if (!huboCambios(inicial, form)) { toast('No cambiaste nada.', 'err'); return; }
    if (!form.fecha) { toast('Poné la fecha del pago.', 'err'); return; }
    if (!(importe > 0)) { toast('Poné el importe del pago.', 'err'); return; }
    if (form.modo === 'mixto') {
      const partes = form.formas.filter((x) => Number(x.importe) > 0);
      if (partes.length < 2) { toast('Un pago mixto tiene al menos dos partes con importe.', 'err'); return; }
      const suma = r2(partes.reduce((a, x) => a + Number(x.importe), 0));
      if (Math.abs(suma - importe) > EPS) { toast(`Las partes suman ${money(suma)} y el pago es de ${money(importe)}: tienen que coincidir.`, 'err'); return; }
    }
    if (form.modo === 'simple' && form.medio === EDIT_CAMBIO && !form.cambioPor.trim()) {
      toast('Escribí quién hizo la transferencia (a quién le diste el efectivo).', 'err'); return;
    }
    if (!libre && importe < aplicado - EPS) {
      toast(`Tiene ${money(aplicado)} aplicados a facturas: no puede quedar en menos. Primero quitá esas aplicaciones.`, 'err'); return;
    }
    setGuardando(true);
    const ok = await act(provApi.editarPago(pagoId, cuerpoEdicion(form)), 'Pago modificado.');
    setGuardando(false);
    if (ok) onChange?.();
  };

  return (
    <ModalShell
      title={`Modificar el pago #${pagoId}`}
      subtitle={pago ? `${pago.proveedorNombre} · registrado por ${pago.usuarioNombre || '—'}` : undefined}
      wide
      onClose={closeModal}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal },
        { texto: guardando ? 'Guardando…' : 'Guardar cambios', clase: 'btn-primary', onClick: guardar, disabled: !form || guardando },
      ]}
    >
      {loading && !data && <div className={s.hint}>Cargando el pago…</div>}
      {error && <div className={cx(s.callout, s.warn)}>{error}</div>}
      {form && (
        <>
          {(sinPlata || sinFecha) && (
            <div className={cx(s.callout, s.warn)}>
              {sinPlata && sinFecha ? <>Solo se puede corregir el papel (referencia, concepto y observaciones). </>
                : sinPlata ? <>El importe y cómo se pagó no se pueden cambiar. </> : null}
              {bloqueos.plata || bloqueos.fecha}
            </div>
          )}
          {!sinPlata && aplicado > EPS && (
            <div className={s.hint} style={{ margin: '0 0 10px' }}>
              Tiene <strong>{money(aplicado)}</strong> aplicados a {pago.imputaciones?.length === 1 ? pago.imputaciones[0].etiqueta : `${pago.imputaciones?.length ?? 0} documentos`}.
              {libre
                ? ' Si lo bajás de eso, se vuelve a repartir solo (cuenta libre: lo más viejo primero).'
                : ' No puede quedar en menos que eso (la cuenta es «por facturas»): para bajarlo, primero quitá las aplicaciones desde la factura.'}
            </div>
          )}
          <div className={s['form-grid']}>
            <div className={s.field}>
              <label>Fecha del pago</label>
              <input type="date" max={hoyISO()} value={form.fecha} onChange={poner('fecha')} disabled={sinFecha} />
            </div>
            <div className={s.field}>
              <label>Importe</label>
              <input type="number" min="0" step="0.01" value={form.importe} onChange={poner('importe')} disabled={sinPlata} style={{ textAlign: 'right' }} />
            </div>
            <div className={s.field}>
              <label>¿Cómo salió la plata?</label>
              <select value={form.modo} onChange={poner('modo')} disabled={sinPlata}>
                <option value="simple">Un solo medio</option>
                <option value="mixto">Mixto (se partió en varios medios)</option>
              </select>
            </div>
            {form.modo === 'simple' && (
              <div className={s.field}>
                <label>Medio real</label>
                <select value={form.medio} onChange={poner('medio')} disabled={sinPlata}>
                  {Object.entries(MEDIOS_PAGO_REAL)
                    .filter(([k]) => k !== 'echeq' || pago.medio === 'echeq')
                    .map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  <option value={EDIT_CAMBIO}>Efectivo por transferencia</option>
                  {pago.medio === 'pago_coffit' && <option value="pago_coffit">Lo pagó Coffit (con su plata)</option>}
                </select>
                {form.medio === 'echeq' && ficha && <DatosParaElBanco prov={ficha} desde={form.fecha} />}
              </div>
            )}
            {form.modo === 'simple' && form.medio === 'transferencia' && (
              <div className={s.field}>
                <label>¿De qué cuenta salió?</label>
                {sinPlata ? <input value={pago.cuentaPropiaNombre || '—'} disabled /> : <CuentaPropiaSelect value={form.cuentaId} onChange={poner('cuentaId')} />}
              </div>
            )}
            {form.modo === 'simple' && form.medio === 'pago_coffit' && (
              <div className={s.field}>
                <label>¿De qué cuenta de Coffit salió?</label>
                <input value={pago.cuentaPropiaNombre || '—'} disabled />
              </div>
            )}
            {form.modo === 'simple' && form.medio === EDIT_CAMBIO && (
              <div className={s.field}>
                <label>¿Quién hizo la transferencia? <span className={s.req}>*</span></label>
                <input value={form.cambioPor} maxLength={80} onChange={poner('cambioPor')} disabled={sinPlata} placeholder="A quién le diste el efectivo" />
              </div>
            )}
          </div>
          {form.modo === 'mixto' && (sinPlata
            ? <div className={s.hint}>{data.formas.map((x) => `${MEDIOS_PAGO_REAL[x.medio] ?? x.medio}${x.cuenta ? ` desde ${x.cuenta}` : ''} ${money(x.importe)}`).join(' + ')}</div>
            : <PartesPago formas={form.formas} setFormas={setFormas} total={importe} />)}
          {parteEcheq && ficha && <DatosParaElBanco prov={ficha} desde={parteEcheq.fecha || form.fecha} />}
          {!sinPlata && usaEfectivo && (
            <div className={s.hint} style={{ margin: '0 0 10px' }}>
              {pago.cajaMovimientoId
                ? <>Salió del turno de caja #{pago.cajaSesionId} (todavía abierto): el egreso del cajón se ajusta al efectivo nuevo.</>
                : <>Es un registro: no toca ninguna caja (ni la de los locales ni el Cash Flow).</>}
            </div>
          )}
          {!sinPlata && !usaEfectivo && pago.cajaMovimientoId && (
            <div className={s.hint} style={{ margin: '0 0 10px' }}>
              Salió del turno de caja #{pago.cajaSesionId}: sin efectivo, ese egreso se borra del cajón.
            </div>
          )}
          <div className={s['form-grid']}>
            <div className={s.field}>
              <label>Concepto</label>
              <input value={form.concepto} maxLength={300} onChange={poner('concepto')} />
            </div>
            <div className={s.field}>
              <label>Referencia</label>
              <input value={form.referencia} maxLength={200} onChange={poner('referencia')} placeholder="N° de transferencia, quién recibió… (opcional)" />
            </div>
          </div>
          <div className={s.field}>
            <label>Observaciones</label>
            <textarea rows={2} value={form.observaciones} maxLength={1000} onChange={poner('observaciones')} />
          </div>
          <div className={s.field}>
            <label>¿Por qué lo corregís? (opcional)</label>
            <input value={form.motivo} maxLength={200} onChange={poner('motivo')} placeholder="Ej: era transferencia, no efectivo" />
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              Cada cambio queda en la auditoría del proveedor (antes → después, quién y cuándo).
            </div>
          </div>
        </>
      )}
    </ModalShell>
  );
}
