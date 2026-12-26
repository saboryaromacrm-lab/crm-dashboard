import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { codigoContiene } from '@shared/utils/codigos.js';
import { useProductos } from '../../context/ProductosContext.jsx';
import { money, num, fmtFecha, isoDate } from '../../domain/format.js';
import { TIPOS_COMPROBANTE, ESTADOS_COMPROBANTE, LETRAS_COMPROBANTE, CONDICIONES_PAGO, IVA_OPCIONES } from '../../domain/constants.js';
import { displaysDe, envasesDelRenglon, nombreEnvase } from '../../domain/bulto.js';
import { bultoDelRenglon, cargaDelRenglon, codigoDeFormato, nombreDelRenglon } from '../../domain/renglonPapel.js';
import { deOtraSucursal, esJefeSesion, pagoSeOfrece } from '../../domain/pagosACuenta.js';
import { emparejarPercepciones, tipoSegunNombre } from '../../domain/percepciones.js';
import { contraLaOtraMitad, porcDistintoDeLaFicha } from '../../domain/otraMitad.js';
import { dudasDelProducto, pesoDe } from '../../domain/parecidoPapel.js';
import { kgPorUnidadDe, kilosDelPapel, unidadesAlPeso, unidadesSugeridas, vieneAlPeso, yaEntraronSegunHistorial } from '../../domain/alPeso.js';
import { costoQueQueda, lecturasDelCosto } from '../../domain/descuentoPapel.js';
import { bonifComplementaria, esPapelPorMitades, notaSinStock } from '../../domain/porMitades.js';
import { preciosConIvaAdentro, sinIva } from '../../domain/ivaAdentro.js';
import { leerSesion } from '@core/auth/sesion.js';
import { verificadorEan13 } from '@core/services/barcode.js';
import { ModalShell } from '../Modal.jsx';
import { DetalleProductoModal, ProductoFormModal } from './ProductoModals.jsx';
import { LecturaIaRenglones } from './LecturaIaRenglones.jsx';
import { FleteDelComprobante, FletesSinPapel } from './FletesSinPapel.jsx';
import { DiferenciasDelPapel, FaltantesDeLaNota, LoQueLlego, usePendientes } from './LoQueLlego.jsx';
import { armarLlegada, porProducto } from '../../domain/llegada.js';
import { sucursalOptions } from '../selectOptions.jsx';
import { Table, Btn, Pill, s } from '../ui.jsx';
import { CuentaPropiaSelect, cuentaDelPago } from '@shared/components/CuentaPropiaSelect.jsx';
import { BuscadorProveedor } from '@shared/components/BuscadorProveedor.jsx';

const norm = (v) => (v || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

/*
 * EL IVA LO DECIDE LA LETRA (26/9/2026) — espejo de la API (comprobantes.module).
 * Sabor y Aroma es RI: una factura A discrimina el IVA (crédito fiscal); B y C
 * no lo discriminan, el precio del papel ya lo trae y ese IVA es costo.
 */
const LETRAS_POR_CONDICION = {
  responsable_inscripto: ['A', 'B'], monotributo: ['C'], exento: ['B', 'C'],
  consumidor_final: ['C'], no_categorizado: ['C'],
};
const CONDICION_TEXTO = {
  responsable_inscripto: 'responsable inscripto', monotributo: 'monotributista', exento: 'exento',
  consumidor_final: 'consumidor final', no_categorizado: 'no categorizado',
};
const letraPorDefecto = (cond) => (!cond || cond === 'responsable_inscripto' ? 'A' : 'C');
const ALICUOTAS = [0, 2.5, 5, 10.5, 21, 27];

/** Las columnas de un renglón de la factura en la PC (en el teléfono, tarjeta: ver `.renglon`). */
const COLS_RENGLON = '2fr .6fr .8fr .9fr .6fr .6fr 1fr auto';

/** Tres decimales: los kg de una bolsa vienen con coma (22,68 kg). */
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
/** Dos decimales: los importes de dinero. */
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Con qué se le paga a un proveedor. Mismas claves que el enum `medio_pago` de
 * la base — el que se elige acá viaja al pago que se registra.
 */
const MEDIOS_PAGO_COMPRA = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  cheque: 'Cheque',
  tarjeta_debito: 'Débito',
  tarjeta_credito: 'Crédito',
  otro: 'Otro',
};
/** En qué habla el bulto de este producto: kilos (granel) o unidades (entero). */
const unidadDe = (prod) => (prod?.tipo === 'granel' ? 'kg' : 'u.');

/** Más de este factor en el costo por unidad pide confirmación (igual que la API, SALTO_COSTO). */
const SALTO_COSTO = 3;

export function ComprobanteTag({ tipo }) {
  const m = TIPOS_COMPROBANTE[tipo] || { label: tipo, tag: 'tag-ajuste' };
  return <span className={cx(s['mov-tag'], s[m.tag])}>{m.label}</span>;
}
export function ComprobanteEstadoPill({ estado }) {
  const m = ESTADOS_COMPROBANTE[estado] || {};
  return <span className={cx(s.pill, s[m.pill])}>{m.label || estado}</span>;
}
/** Nº legible: A 0001-00001024. */
export function comprobanteNro(c) {
  return `${c.letra} ${c.puntoVenta}-${String(c.numero || c.id).padStart(8, '0')}`;
}

/* ==================================================================== *
 * Buscador de producto del renglón
 * ==================================================================== *
 * Reemplaza al <select>: busca por nombre, código interno, código de barras o
 * CÓDIGO DEL PROVEEDOR (el de su Formato de Compra, 1/10/2026: es el que trae
 * la factura en papel) SOLO entre los productos del proveedor de la factura. La compra siempre
 * ingresa el producto BASE (granel en kg, entero en unidades): las
 * presentaciones son producción propia del fraccionamiento y acá no existen.
 */
/** ¿El código del proveedor coincide? Exacto, o que lo contenga (con 3+ caracteres). */
function coincideCodigoProveedor(c, ql, soloExacto = false) {
  return (c.codigos ?? []).some((cod) => {
    const n = norm(cod);
    return n === ql || (!soloExacto && ql.length >= 3 && n.includes(ql));
  });
}

/** La búsqueda de un artículo del proveedor: nombre, código interno, barras o código del proveedor. */
function coincideBusqueda(c, texto) {
  const ql = norm(texto);
  const digitos = texto.replace(/\D/g, '');
  return norm(c.prod.nombre).includes(ql)
    || (c.prod.codigoPropio && norm(c.prod.codigoPropio).includes(ql))
    || (digitos.length >= 4 && codigoContiene(c.prod, digitos))
    || coincideCodigoProveedor(c, ql);
}

function BuscadorProducto({ candidatos, proveedorNombre, onElegir, autoFocus }) {
  const [texto, setTexto] = useState('');
  const [abierto, setAbierto] = useState(false);
  const blurTimer = useRef(null);

  const matches = useMemo(() => {
    const ql = norm(texto);
    if (!ql) return candidatos.slice(0, 12);
    /* El código exacto del proveedor va PRIMERO: tipear el 610039 del papel
     * tiene que dejar arriba ese artículo, para elegirlo con Enter. */
    const exactos = candidatos.filter((c) => coincideCodigoProveedor(c, ql, true));
    const resto = candidatos.filter((c) => !exactos.includes(c) && coincideBusqueda(c, texto));
    return [...exactos, ...resto].slice(0, 12);
  }, [candidatos, texto]);

  const elegir = (c) => {
    clearTimeout(blurTimer.current);
    setTexto('');
    setAbierto(false);
    onElegir(c.prod);
  };

  return (
    <div style={{ position: 'relative' }}>
      <input
        type="search"
        autoFocus={autoFocus}
        placeholder="Nombre, código o barras…"
        value={texto}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); }}
        onFocus={() => setAbierto(true)}
        // El blur se demora un tick: sin esto, el click en la lista muere
        // porque el desplegable se desmonta antes de que llegue el click.
        onBlur={() => { blurTimer.current = setTimeout(() => setAbierto(false), 150); }}
        // 'Enter' es el nombre estándar; 'Return' aparece en algunos drivers de
        // teclado. Aceptar los dos no cuesta nada y el escáner de barras
        // termina cada lectura justamente con esa tecla.
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === 'Return') && matches.length) { e.preventDefault(); elegir(matches[0]); }
        }}
      />
      {abierto && (
        <div
          style={{
            position: 'absolute', zIndex: 30, top: '100%', left: 0, minWidth: '130%',
            maxHeight: 300, overflowY: 'auto',
            background: 'var(--crm-color-surface)', border: '1px solid var(--crm-color-border)',
            borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.18)',
          }}
        >
          {matches.length === 0 ? (
            <div className={s.hint} style={{ margin: 0, padding: '10px 12px' }}>
              Sin coincidencias entre los productos de <strong>{proveedorNombre}</strong>. Si es la
              primera vez que viene con él, sumale el proveedor en el Formato de Compra del
              producto — o creá el producto con su proveedor.
            </div>
          ) : matches.map((c) => (
            <button
              key={c.prod.id}
              type="button"
              // mousedown gana la carrera contra el blur del input; click queda
              // de respaldo (elegir es idempotente: dos veces no hace nada raro).
              onMouseDown={(e) => { e.preventDefault(); elegir(c); }}
              onClick={() => elegir(c)}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left',
                padding: '7px 12px', border: 'none', background: 'none', cursor: 'pointer',
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>
                {c.prod.nombre}
                <span className={s.hint} style={{ margin: 0, display: 'block' }}>
                  {c.prod.codigoPropio ? `#${c.prod.codigoPropio}` : ''}
                  {c.codigos?.length ? ` · cód. prov. ${c.codigos.join(' / ')}` : ''}
                  {c.entry?.costo > 0
                    ? ` · bulto ${num(c.entry.cantidad || 1, 3)} ${unidadDe(c.prod)} · ${money(c.entry.costo)} (${money(c.entry.costo / (c.entry.cantidad || 1))}/${unidadDe(c.prod)})`
                    : ' · sin costo cargado'}
                </span>
              </span>
              {c.esActivo
                ? <span className={cx(s.badge, s['badge-entero'])}>activo</span>
                : <span className={s.hint} style={{ margin: 0 }}>activo: {c.activoNombre}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================== NUEVO COMPROBANTE ============================== */

const PASOS_WIZARD = ['Datos del comprobante', 'Ítems', 'Pago y confirmación'];

/**
 * LOS TIPOS QUE INGRESAN MERCADERÍA, SIEMPRE Y SIN PREGUNTAR (12/8/2026).
 * ============================================================================
 * Esto era un tilde ("Ingresa stock") y dejó de serlo por decisión del dueño.
 * La razón está en cómo llega la mercadería de verdad: el proveedor manda 50
 * paquetes de fideos, **25 vienen en la factura y 25 en la liquidación**.
 * Entran los 50 — mitad facturada, mitad no.
 *
 * Y ahí está la clave de por qué el tilde no hacía falta: **cada documento trae
 * SUS renglones**, los suyos y nada más. No existe el caso de contar dos veces
 * la misma mercadería, que es lo único que el tilde podía prevenir. Lo que sí
 * pasaba seguido era lo contrario: olvidarlo y quedarse con la deuda cargada y
 * la mercadería afuera del depósito, en silencio.
 *
 * EL REMITO SE QUEDA EN LA LISTA aunque el dueño lo marcó como "no aplica" —
 * para él "remito" es la liquidación, no un tipo aparte. Se deja porque
 * sacarlo reviviría la falla de siempre: alguien elige Remito, el stock no
 * entra y nada lo avisa. Un documento que lista mercadería, la ingresa.
 *
 * Tiene que coincidir con `ingresaStock` de la API (comprobantes.module.ts).
 */
const TIPOS_CON_RECEPCION = new Set(['factura', 'liquidacion', 'remito']);

/**
 * Indicador de pasos del asistente. Solo los pasos YA RECORRIDOS son
 * clickeables: avanzar por acá saltearía las validaciones de "Continuar".
 */
function PasosWizard({ paso, irA }) {
  return (
    <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
      {PASOS_WIZARD.map((label, i) => {
        const n = i + 1;
        const activo = n === paso;
        const hecho = n < paso;
        return (
          <button
            key={n}
            type="button"
            disabled={!hecho}
            onClick={hecho ? () => irA(n) : undefined}
            style={{
              flex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
              border: '1px solid ' + (activo ? 'var(--crm-color-primary)' : 'var(--crm-color-border)'),
              borderRadius: 8, background: activo ? 'var(--crm-color-primary-soft)' : 'var(--crm-color-surface)',
              cursor: hecho ? 'pointer' : 'default', textAlign: 'left', minWidth: 0,
            }}
          >
            <span
              style={{
                width: 22, height: 22, borderRadius: '50%', display: 'inline-flex', alignItems: 'center',
                justifyContent: 'center', fontSize: 12, fontWeight: 700, flex: 'none',
                background: activo || hecho ? 'var(--crm-color-primary)' : 'var(--crm-color-border)',
                color: activo || hecho ? 'var(--crm-color-primary-contrast)' : 'var(--crm-color-text-secondary)',
              }}
            >
              {hecho ? '✓' : n}
            </span>
            <span
              style={{
                fontSize: 12.5, fontWeight: activo ? 700 : 500, minWidth: 0,
                color: activo ? 'var(--crm-color-text)' : 'var(--crm-color-text-secondary)',
              }}
            >
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * @param lectura  Factura que viene de la bandeja "Por procesar". Trae el
 *   encabezado ya resuelto desde el QR del papel —tipo, letra, punto de venta,
 *   número, fecha, CAE— y sobre todo **el total que dice la factura**, que es el
 *   número contra el que se valida que los renglones cargados cierren.
 * @param remito  LLEGÓ LA FACTURA DE UN REMITO (26/8): el mismo asistente, en
 *   modo conversión. El remito ya ingresó la mercadería; acá se completa el
 *   papel (encabezado, precios reales, pie, pago) y el remito PASA A SER la
 *   factura — el stock no se vuelve a mover.
 *
 * El wrapper con `key` existe porque ModalHost no remonta al cambiar solo los
 * props (mismo tipo de modal = mismo componente montado): sin él, pasar del
 * alta normal a la conversión dejaría todo el estado inicial viejo.
 */
export function ComprobanteFormModal(props) {
  return <ComprobanteFormInner key={props.remito ? `remito-${props.remito.id}` : 'nuevo'} {...props} />;
}

/**
 * Cuántas unidades (o kg) trae UNA de lo que se tipea en el renglón: el bulto
 * del formato, el display (0203) o la unidad suelta. La cantidad y el costo del
 * renglón hablan en esa unidad; lo que entra al stock es cantidad × esto.
 */
/** Los títulos de las columnas del renglón. En el teléfono no se ven: cada casillero lleva su nombre (`data-r`). */
function CabeceraRenglon() {
  return (
    <div className={cx(s.renglon, s.renglonCabeza)} style={{ '--renglon-cols': COLS_RENGLON, marginBottom: 6 }}>
      {['Producto', 'Cantidad', 'Por bulto', 'Costo', 'Desc%', 'IVA%', 'Subtotal', ''].map((h, i) => (
        <div key={i} className={s['mini-label']}>{h}</div>
      ))}
    </div>
  );
}

function tamDelModo(it) {
  if (it.modo === 'unidad') return 1;
  /* Al peso (25/11/2026): la cantidad son kg y lo que se graba son unidades (hormas). Ver domain/alPeso.js. */
  if (it.modo === 'peso') {
    const kg = Number(it.bultos) || 0;
    const u = unidadesAlPeso(it);
    return kg > 0 && u > 0 ? u / kg : 0;
  }
  return Number(it.modo === 'display' ? it.porDisplay : it.porBulto) || 0;
}

/** Las unidades por display del formato de ESTE proveedor, para ofrecer cargar por display (0203). */
const porDisplayDe = (entry) => String(displaysDe(entry)?.porDisplay || '');

/** Un renglón del asistente a partir de un ítem YA CARGADO del remito. */
function filaDesdeItemRemito(it, entry) {
  const cant = Number(it.cantidad) || 0;
  const pb = Number(entry?.cantidad) || 0;
  // Si la cantidad ingresada se divide exacto en bultos del formato, se habla
  // en bultos como siempre; si no (entrega suelta), el "bulto" pasa a ser 1 y
  // el costo se muestra por unidad — la cuenta da igual en los dos casos.
  const entera = pb > 0 && Math.round(cant / pb) > 0 && Math.abs(cant / pb - Math.round(cant / pb)) < 1e-6;
  const porBulto = entera ? pb : 1;
  return {
    itemId: it.id,
    productoId: String(it.productoId),
    bultos: String(r3(cant / porBulto)),
    porBulto: String(porBulto),
    costoBulto: String(+((Number(it.costoUnitario) || 0) * porBulto).toFixed(4)),
    descuento: String(it.descuento || 0),
    iva: String(it.iva ?? 21),
    costoAuto: false,
    modo: 'bulto',
    codigoProveedor: '',
    descripcionPapel: '',
    // La marca de Coffit se decidió al cargar el remito: acá no se toca.
    paraCafeteria: !!it.paraCafeteria,
  };
}

/** «¿Llegó todo?» sin contestar: llegó como dice el papel (0248). */
const LLEGADA_VACIA = { hay: false, conteo: {}, extras: [], cubre: {} };

function ComprobanteFormInner({ proveedorId, tipo: tipoInit, lectura, remito }) {
  const { store, closeModal, toast, sucOperativa, can, openModal, isAdmin } = useProductos();

  /** Modo conversión: facturar un remito ya ingresado. */
  const esConversion = !!remito;

  /*
   * LA LIQUIDACIÓN SOLO APARECE CON SU PERMISO. Es la mitad que el proveedor
   * entrega sin factura: un documento no fiscal, y quién lo carga es decisión
   * del dueño. Sin el permiso `liquidaciones` el tipo no está ni en la lista.
   *
   * Ojo: esto esconde la opción, no la prohíbe — la API no valida quién llama
   * (no puede, no hay autenticación todavía).
   */
  /*
   * A propósito SIN el `isAdmin ||` que usan los otros permisos del sistema.
   * Con él, un admin vería las liquidaciones aunque se le revocara el permiso —
   * y todo el punto de este permiso es que la visibilidad se pueda decidir. El
   * superadmin queda cubierto igual porque su rol tiene el comodín `*`.
   */
  const puedeNoFiscal = can('liquidaciones');
  const tiposDisponibles = Object.keys(TIPOS_COMPROBANTE)
    .filter((k) => puedeNoFiscal || !TIPOS_COMPROBANTE[k].noFiscal);

  /**
   * El alta es un asistente de TRES pasos: datos del comprobante → ítems →
   * pago. El proveedor se elige solo en el paso 1: al pasar a los ítems ya es
   * un hecho de la factura. Antes se podía cambiar con renglones cargados y
   * los productos del proveedor anterior quedaban colgados en la factura del
   * nuevo.
   */
  const [paso, setPaso] = useState(1);
  // Abierto desde la ficha del proveedor (Operaciones): el comprobante ES de
  // ese proveedor — se muestra, pero no se puede cambiar. En la conversión el
  // proveedor es un hecho del remito.
  const provFijo = !!proveedorId || esConversion;

  /*
   * EL ENCABEZADO NO SE TIPEA CUANDO VIENE DE LA BANDEJA. Todo esto salió del QR
   * del papel (RG 4892), que es un JSON: es exacto, no una interpretación de la
   * imagen. Igual queda editable — una factura hecha a mano no tiene QR.
   */
  /* TIPO Y PROVEEDOR ARRANCAN VACÍOS a propósito (26/8, pedido del dueño):
   * precargados con "Factura" y el primer proveedor del padrón, un Continuar
   * distraído metía la compra en el proveedor equivocado — y NUEVO COSMOS no
   * es el proveedor de nada por estar primero en orden alfabético. Se
   * prellenan solo cuando SON un dato: la lectura del QR de la bandeja, o
   * abrirlo desde la ficha del proveedor. */
  // En la conversión el tipo no se elige: un remito solo se convierte en factura.
  const [tipo, setTipo] = useState(esConversion ? 'factura' : (lectura?.tipo || tipoInit || ''));
  const [letra, setLetra] = useState(lectura?.letra || 'A');
  const [puntoVenta, setPuntoVenta] = useState(lectura?.puntoVenta || '0001');
  const [numero, setNumero] = useState(lectura?.numero != null ? String(lectura.numero) : '');
  const [fecha, setFecha] = useState(lectura?.fecha ? String(lectura.fecha).slice(0, 10) : isoDate(new Date()));
  const [fechaCarga, setFechaCarga] = useState(isoDate(new Date()));
  const [provId, setProvId] = useState(remito?.proveedorId || proveedorId || '');
  // La sucursal de la conversión es la del remito: la mercadería YA entró ahí.
  const [sucId, setSucId] = useState(remito?.sucursalId ?? lectura?.sucursalId ?? sucOperativa() ?? '');
  const [venc, setVenc] = useState('');
  const [obs, setObs] = useState('');
  /* COMPROMISOS (0068): el proveedor diferido (cta cte / echeq) promete cuándo
   * paga. Se ofrecen prellenados —vencimiento = fecha + días de su ficha— y
   * editables, en cuotas si la factura viene partida. Nunca nacen en silencio:
   * el tilde permite no generar. `cuotasTocadas` congela el prellenado en
   * cuanto el usuario edita, para que el recálculo del saldo no le pise nada. */
  const [genComp, setGenComp] = useState(true);
  const [cuotasComp, setCuotasComp] = useState([]);
  const [cuotasTocadas, setCuotasTocadas] = useState(false);
  // El renglón nace VACÍO: preseleccionar el primer producto del catálogo era
  // una bomba silenciosa (un "+ ítem" distraído registraba harina en la
  // factura de gaseosas). El ítem sin producto no viaja al guardar.
  // En la CONVERSIÓN nacen del remito, con producto y cantidad clavados: son
  // lo que entró al depósito — solo el precio puede venir distinto en el papel.
  const [items, setItems] = useState(() => (esConversion
    ? (remito.items || []).map((it) => {
      const prod = store.getProducto(it.productoId);
      const entry = (prod?.formatosCompra || []).find((e) => e.proveedorId === remito.proveedorId);
      return filaDesdeItemRemito(it, entry);
    })
    : [nuevoItem()]));
  const [busquedaLote, setBusquedaLote] = useState(false);
  /* TODO EL PAPEL ES DE COFFIT (29/9/2026, pedido del dueño): tilda todos los
   * renglones, también los que se agreguen después. Destildarlo devuelve cada
   * renglón a su propio tilde. */
  const [todoCoffit, setTodoCoffit] = useState(false);

  /* ---- La lectura con IA (0153) ----
   * La IA leyó el papel en el servidor (PDF, foto o escaneo). Acá se pide la
   * PROPUESTA —renglones con su producto, candidatos de los desconocidos y lo
   * que sugirió la IA— y se precarga. La persona revisa y confirma. */
  const [propuestaIa, setPropuestaIa] = useState(null);
  /** Los precios de este papel traen el IVA adentro y ya se pasaron a netos (ver domain/ivaAdentro.js). */
  const [ivaAdentro, setIvaAdentro] = useState(false);
  /** Los renglones del papel marcados «de prueba» (0242), por número de renglón. */
  const [pruebas, setPruebas] = useState(() => new Set());
  const marcarPrueba = (i, si) => setPruebas((prev) => {
    const n = new Set(prev);
    if (si) n.add(i); else n.delete(i);
    return n;
  });
  const [cargandoIa, setCargandoIa] = useState(false);
  const [eligiendoIa, setEligiendoIa] = useState(false);
  /** CAE leído por la IA (cuando el QR no se leyó y la lectura no lo trae). */
  const [caeIa, setCaeIa] = useState('');

  /* En la conversión de un remito los renglones ya están (son lo que entró): no se leen. */
  const conIa = !!lectura?.id && !esConversion;

  /** Deriva de la MISMA lista: si el tipo INGRESA mercadería, entra siempre. */
  const permiteRecepcion = TIPOS_CON_RECEPCION.has(tipo);
  /**
   * UNA NC PUEDE SACAR MERCADERÍA, Y ESO SÍ SE PREGUNTA.
   *
   * La API lo soporta desde hace tiempo (`egresaStock`) pero ninguna pantalla lo
   * podía activar: el alta mandaba `recepcion` derivado del tipo, y para una nota
   * eso siempre daba "no". Así que la mercadería que se le devolvía a un
   * proveedor quedaba en el depósito y había que sacarla a mano por Almacén.
   *
   * Acá NO puede ser automático por tipo, y es la diferencia con la factura: una
   * NC no siempre es una devolución — también ajusta un precio mal facturado o
   * compensa un bulto roto que igual te quedaste. Solo la persona que tiene el
   * papel en la mano sabe cuál de las dos es.
   */
  const esNotaCredito = tipo === 'nota_credito';
  const [devuelveMercaderia, setDevuelveMercaderia] = useState(false);
  /* Lo que llegó distinto del papel y lo que vino de más que este papel cobra (0248); en una NC, el faltante que cubre. */
  const [llegada, setLlegada] = useState(LLEGADA_VACIA);
  const [cubreFaltantes, setCubreFaltantes] = useState({});
  const provElegido = store.getProveedor(parseInt(provId, 10));

  /**
   * REMITOS DEL PROVEEDOR ESPERANDO SU FACTURA (26/8). Si el papel que se está
   * por cargar es la factura de una de esas entregas, cargarla como documento
   * nuevo ingresa el stock DOS VECES — la factura entra mercadería siempre. El
   * camino correcto es la conversión, y este aviso lo pone a un clic.
   */
  const remitosPendientes = useMemo(() => {
    const pid = parseInt(provId, 10);
    if (esConversion || tipo !== 'factura' || !pid) return [];
    return store.state.comprobantes
      .filter((x) => x.tipo === 'remito' && x.estado === 'confirmado' && x.proveedorId === pid)
      .sort((a, b) => b.id - a.id);
  }, [store, provId, tipo, esConversion]);

  /**
   * Pagos A CUENTA del proveedor (los que la cajera hizo desde la sucursal
   * cuando llegó el pedido). Se avisan acá, mientras se carga la factura, y al
   * registrarla se ofrece tomarlos — sin este puente, la plata queda esperando
   * en la bandeja hasta que alguien se acuerde.
   */
  const [pagosACuenta, setPagosACuenta] = useState([]);
  /** Los fletes del transporte que se vinculan a este papel (0244): ver `FletesSinPapel`. */
  const [fletesTildados, setFletesTildados] = useState([]);
  useEffect(() => {
    let vivo = true;
    const pid = parseInt(provId, 10);
    if (!pid) { setPagosACuenta([]); return undefined; }
    store.pagosDisponibles(pid)
      .then((r) => { if (vivo) setPagosACuenta(Array.isArray(r) ? r : []); })
      .catch(() => { if (vivo) setPagosACuenta([]); });
    return () => { vivo = false; };
  }, [store, provId]);
  const aCuenta = pagosACuenta.reduce((a, x) => a + x.saldo, 0);

  /* ---------------- La factura que ajusta una nota ---------------- */

  /**
   * UNA NC O ND NACE DE UNA FACTURA: la mercadería que se devolvió de esa
   * entrega, el flete que no se cobró en ese remito. Atarla es lo que hace que
   * el saldo de esa factura diga la verdad — sin la referencia, la nota restaba
   * (o sumaba) en la deuda total del proveedor y la factura seguía ofreciendo su
   * importe entero para pagar.
   *
   * `''` = todavía no eligió · `'0'` = eligió explícitamente "no corresponde".
   */
  const esNota = tipo === 'nota_credito' || tipo === 'nota_debito';
  /* El número del papel es obligatorio donde hay papel del proveedor (la API
   * también lo exige): sin él no hay control de duplicado. */
  const pideNumero = ['factura', 'remito', 'nota_credito', 'nota_debito'].includes(tipo) || esConversion;
  /** Liquidación: sin IVA, sin percepciones, letra X fija (lo fuerza la API). */
  const esNoFiscal = !!TIPOS_COMPROBANTE[tipo]?.noFiscal;
  /* La letra según el proveedor, y con ella el IVA (ver LETRAS_POR_CONDICION). */
  const provSel = store.getProveedor(parseInt(provId, 10));
  const esPapelFiscal = ['factura', 'nota_credito', 'nota_debito'].includes(tipo) || esConversion;
  const letrasPermitidas = esPapelFiscal
    ? (LETRAS_POR_CONDICION[provSel?.condicionIva] ?? ['A', 'B', 'C'])
    : LETRAS_COMPROBANTE.filter((l) => l !== 'X');
  const discriminaIva = !esNoFiscal && letra === 'A';
  /* Al elegir el proveedor (o el tipo) la letra se acomoda sola a lo que ese
   * proveedor emite. Si vino del papel (la bandeja), se respeta: si no cuadra,
   * el aviso lo dice y se corrige el papel o la ficha, no se pisa en silencio. */
  useEffect(() => {
    if (!provSel || lectura?.letra || esNoFiscal) return;
    if (!letrasPermitidas.includes(letra)) setLetra(letraPorDefecto(provSel.condicionIva));
  }, [provId, tipo]); // eslint-disable-line react-hooks/exhaustive-deps
  const [refId, setRefId] = useState('');
  const [facturasRef, setFacturasRef] = useState([]);
  useEffect(() => {
    let vivo = true;
    const pid = parseInt(provId, 10);
    if (!esNota || !pid) { setFacturasRef([]); return undefined; }
    store.facturasReferenciables(pid)
      .then((r) => { if (vivo) setFacturasRef(Array.isArray(r) ? r : []); })
      .catch(() => { if (vivo) setFacturasRef([]); });
    return () => { vivo = false; };
  }, [store, provId, esNota]);
  // Cambiar de proveedor o de tipo invalida la factura elegida: era de otro padrón.
  useEffect(() => { setRefId(''); }, [provId, tipo]);

  const facturaRef = facturasRef.find((f) => String(f.id) === refId) || null;

  /* ---------------- Cómo se paga ---------------- */

  /** Cuánto se toma de cada pago de sucursal: { [pagoId]: '16575' } */
  const [tomados, setTomados] = useState({});
  /** El resto que se paga en el acto: '' = nada, queda en cuenta corriente. */
  const [pagarAhora, setPagarAhora] = useState('');
  const [medioPago, setMedioPago] = useState('efectivo');
  const [cuentaPago, setCuentaPago] = useState('');
  /** '' = plata de administración (sin caja); si no, el id del turno abierto. */
  const [origenPago, setOrigenPago] = useState('');
  const [refPago, setRefPago] = useState('');

  /** Turno abierto en la sucursal de recepción: la única caja de la que puede salir. */
  const [turno, setTurno] = useState(null);
  useEffect(() => {
    let vivo = true;
    const sid = parseInt(sucId, 10);
    if (!sid) { setTurno(null); return undefined; }
    store.cajaAbierta(sid)
      .then((r) => { if (vivo) setTurno(r && r.estado === 'abierta' ? r : null); })
      .catch(() => { if (vivo) setTurno(null); });
    return () => { vivo = false; };
  }, [store, sucId]);
  // Si la caja elegida deja de existir (cambió la sucursal), no queda apuntando
  // a un turno de otra sucursal.
  useEffect(() => {
    if (origenPago && (!turno || String(turno.id) !== origenPago)) setOrigenPago('');
  }, [turno, origenPago]);

  /* LOS ECHEQS YA HECHOS (0205, pedido del dueño): el echeq se hace antes y la
   * factura llega días después. Los de este proveedor con plata que todavía no
   * cubre ninguna factura se ofrecen acá: lo tildado cubre esa parte del saldo
   * —sin echeq automático por ella— y las cuotas, el resto.
   * Cuánto se usa de cada uno: { [echeqId]: '250000' }. */
  const [echeqsDisp, setEcheqsDisp] = useState([]);
  const [echeqsUsados, setEcheqsUsados] = useState({});
  useEffect(() => {
    let vivo = true;
    setEcheqsUsados({});
    const pid = parseInt(provId, 10);
    if (!pid || (tipo !== 'factura' && tipo !== 'liquidacion')) { setEcheqsDisp([]); return undefined; }
    store.echeqsDisponibles(pid)
      .then((r) => { if (vivo) setEcheqsDisp(r?.filas ?? []); })
      // Sin permiso de Echeqs no se ofrecen: la factura se carga igual.
      .catch(() => { if (vivo) setEcheqsDisp([]); });
    return () => { vivo = false; };
  }, [store, provId, tipo]);

  /**
   * El universo del buscador: los productos RELACIONADOS con el proveedor de
   * la factura (tienen formato de compra con él), sin importar quién esté
   * activo — que el activo sea otro no significa que este no entregue más.
   * Cada candidato lleva su entrada (para precargar el costo DE ESTE
   * proveedor) y su activo actual (para mostrarlo y poder cambiarlo).
   */
  const candidatos = useMemo(() => {
    const pid = parseInt(provId, 10);
    if (!pid) return [];
    return store.state.productos
      /* Lo dado de baja no se carga en una factura de compra: si volvió a
       * entrar, primero se reactiva (la API también lo rechaza). */
      .filter((p) => (p.estado || 'activo') === 'activo')
      .filter((p) => (p.formatosCompra || []).some((e) => e.proveedorId === pid))
      .map((p) => {
        const activo = store.formatoActivo(p);
        return {
          prod: p,
          entry: (p.formatosCompra || []).find((e) => e.proveedorId === pid),
          /** Los códigos con que ESTE proveedor identifica al producto (uno por formato). */
          codigos: [...new Set((p.formatosCompra || [])
            .filter((e) => e.proveedorId === pid && String(e.codigoProveedor ?? '').trim())
            .map((e) => String(e.codigoProveedor).trim()))],
          esActivo: activo?.proveedorId === pid,
          activoNombre: store.getProveedor(activo?.proveedorId)?.nombre || '—',
        };
      })
      .sort((a, b) => a.prod.nombre.localeCompare(b.prod.nombre));
  }, [store, provId]);

  /**
   * Cambiar el proveedor invalida todo lo cargado PARA el anterior: renglones,
   * costos a actualizar y pagos tomados hablaban de otro padrón. Se vuelve a
   * empezar con ítems vacíos — por eso el campo vive en el paso 1: para cuando
   * se cargan productos, el proveedor ya es un hecho.
   */
  const onProveedor = (valor) => {
    if (valor === provId) return;
    setProvId(valor);
    setItems([nuevoItem()]);
    setTomados({});
    setPagarAhora('');
    setCostosOmitidos(new Set());
    setActivarIds(new Set());
    setTrasladoElegido(new Map());
    setMitadesElegido(null);
    setSumaStockIgual(false);
    setLlegada(LLEGADA_VACIA);
    setCubreFaltantes({});
  };

  /** Cuánto se demoró en cargarse el comprobante. Null si alguna fecha falta. */
  const diasAtraso = fecha && fechaCarga
    ? Math.round((new Date(fechaCarga) - new Date(fecha)) / 86400000)
    : null;

  const setItem = (i, patch) => setItems((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const delItem = (i) => setItems((r) => r.filter((_, j) => j !== i));
  const addItem = () => setItems((r) => [...r, nuevoItem()]);

  /*
   * MODO DEL RENGLÓN (25/8), solo productos enteros: bultos cerrados o
   * unidades sueltas, y desde el 0203 DISPLAYS si el formato los declara
   * («llegaron 3 displays de barritas»). A veces la entrega no completa el
   * bulto ("llegaron 5 alfajores, no la caja de 12") y obligar a inventar un
   * bulto de 5 mentía dos veces: ensuciaba el tamaño del bulto del proveedor y
   * el costo por bulto. Al cambiar de modo, el costo tipeado cambia de
   * significado ($/bulto ↔ $/display ↔ $/unidad), así que se convierte solo con
   * los tamaños a la vista — el $/u. real no se mueve.
   */
  /** Lo que un renglón necesita para ir al peso: los kg de la unidad (del nombre) y si ya entraron (del historial). */
  const camposAlPeso = (row) => {
    const prod = store.getProducto(parseInt(row.productoId, 10));
    return {
      kgPorUnidad: row.kgPorUnidad || String(kgPorUnidadDe(prod?.nombre) ?? ''),
      yaEntraron: row.yaEntraron ?? yaEntraronSegunHistorial(store.state.comprobantes, row.productoId, parseInt(provId, 10)),
      unidadesPeso: '',
    };
  };
  const cambiarModo = (i, modo) => setItems((rows) => rows.map((row, j) => {
    if (j !== i || (row.modo || 'bulto') === modo) return row;
    /* Al peso, el costo tipeado es el $/kg del papel: no se convierte. */
    if (modo === 'peso' || row.modo === 'peso') return { ...row, modo, ...(modo === 'peso' ? camposAlPeso(row) : {}) };
    const antes = tamDelModo(row);
    const despues = tamDelModo({ ...row, modo });
    const c = Number(row.costoBulto) || 0;
    let costoBulto = row.costoBulto;
    if (c > 0 && antes > 0 && despues > 0) costoBulto = String(+(c / antes * despues).toFixed(4));
    return { ...row, modo, costoBulto };
  }));

  // Al elegir el producto: precarga IVA, el costo DE ESTE proveedor (no el del
  // activo) y el tamaño de su bulto. Se carga en BULTOS: "llegaron 2 bolsas".
  const onProducto = (i, prod) => {
    const entry = (prod.formatosCompra || []).find((e) => e.proveedorId === parseInt(provId, 10));
    setItem(i, {
      productoId: String(prod.id),
      iva: String(prod.iva ?? 21),
      costoBulto: entry ? String(entry.costo) : '',
      porBulto: entry ? String(entry.cantidad || 1) : (prod.tipo === 'entero' ? String(prod.unidadesPorBulto || 1) : '1'),
      porDisplay: porDisplayDe(entry),
      costoAuto: true,
      // La precarga habla en bultos: si el renglón venía en modo suelto de un
      // producto anterior, acá se resetea o el costo precargado mentiría.
      modo: 'bulto',
    });
  };

  /** Ingreso en lote desde el buscador masivo: un renglón por producto tildado. */
  const agregarLote = (elegidos) => {
    setItems((rows) => {
      const vivos = rows.filter((r) => r.productoId);
      const nuevos = elegidos.map((c) => ({
        productoId: String(c.prod.id),
        bultos: '1',
        porBulto: c.entry ? String(c.entry.cantidad || 1) : '1',
        porDisplay: porDisplayDe(c.entry),
        costoBulto: c.entry ? String(c.entry.costo) : '',
        descuento: '0',
        iva: String(c.prod.iva ?? 21),
        costoAuto: true,
      }));
      return [...vivos, ...nuevos];
    });
    setBusquedaLote(false);
    toast(`${elegidos.length} producto(s) agregados a la factura.`, 'ok');
  };

  /**
   * La cuenta del renglón. Todo sale de tres números que hablan como la
   * factura: bultos × tamaño del bulto × costo del bulto. De ahí derivan los
   * kg (o unidades) totales que entran al stock y el costo unitario ($/kg)
   * que alimenta el catálogo.
   */
  const calcRow = (it) => {
    // En modo unidad (solo productos enteros) la cantidad tipeada ES el total
    // que entra al stock y el costo es POR UNIDAD: matemáticamente, bultos de
    // tamaño 1; por display, bultos del tamaño del display — sin tocar el
    // tamaño del bulto que el proveedor tiene guardado.
    const bultos = Number(it.bultos) || 0;
    const porBulto = tamDelModo(it);
    const costoBulto = Number(it.costoBulto) || 0;
    const desc = Number(it.descuento) || 0;
    /* Al peso: el costo por unidad es el importe repartido, así unidades × costo = kg × $/kg al centavo. */
    const alPeso = it.modo === 'peso';
    const cantidadTotal = alPeso ? unidadesAlPeso(it) : r3(bultos * porBulto);
    const costoUnitario = alPeso ? (cantidadTotal > 0 ? (bultos * costoBulto) / cantidadTotal : 0)
      : porBulto > 0 ? costoBulto / porBulto : 0;
    const neto = bultos * costoBulto * (1 - desc / 100);
    return { cantidadTotal, costoUnitario, neto, iva: neto * (discriminaIva ? Number(it.iva) || 0 : 0) / 100 };
  };
  /* ------------------------- EL PIE DE LA FACTURA -------------------------
   * Se replica el papel, en su orden: los renglones dan el bruto, la
   * BONIFICACIÓN general lo baja, el IVA se calcula sobre el neto ya bonificado
   * y las PERCEPCIONES se suman al final (no son IVA: son pago a cuenta de otro
   * impuesto). Sin esto el total del sistema no cerraba con el del proveedor.
   */
  /** El neto de un renglón del papel, como lo leyó la IA (sin el IVA si el papel lo trae adentro). */
  const netoDelPapel = (x) => {
    const importe = Number(x.importe) || (Number(x.cantidad) || 0) * (Number(x.costoBulto ?? x.precioUnitario) || 0) * (1 - (Number(x.dto) || 0) / 100);
    return r2(ivaAdentro ? sinIva(importe, x.iva ?? 21) : importe);
  };
  /*
   * LOS RENGLONES DE PRUEBA (0242, pedido del dueño): lo que se pidió poco para
   * probar y no se da de alta. Suman al pie como un renglón más (neto, IVA,
   * total); no entran al stock ni tocan costos. Solo en factura o liquidación,
   * y solo mientras el renglón no tenga producto.
   */
  const papelDePrueba = (tipo === 'factura' || tipo === 'liquidacion') && propuestaIa?.estado === 'lista'
    ? (propuestaIa.renglones || []).filter((x) => pruebas.has(x.i) && !items.some((it) => it.renglonIa === x.i))
    : [];
  const idsPrueba = new Set(papelDePrueba.map((x) => x.i));
  const renglonesPrueba = papelDePrueba.map((x) => ({
    descripcion: x.descripcion || 'Renglón de prueba', codigo: String(x.codigo ?? ''),
    cantidad: Number(x.cantidad) || 0, neto: netoDelPapel(x), iva: x.iva ?? undefined,
  }));
  const bruto = items.reduce((a, it) => a + calcRow(it).neto, 0) + renglonesPrueba.reduce((a, p) => a + p.neto, 0);

  /*
   * HORMAS AL PESO QUE YA ENTRARON (25/11/2026): el papel de los kilos llega
   * después de la factura que trajo las hormas a $0. Ese papel pone el precio
   * y la deuda, pero NO vuelve a sumar las hormas. Como el stock entra por
   * comprobante, el papel tiene que ser todo de esas hormas.
   */
  const conCantidad = items.filter((it) => it.productoId && Number(it.bultos) > 0 && tamDelModo(it) > 0);
  const yaEntro = (it) => it.modo === 'peso' && !!it.yaEntraron;
  const soloPrecio = permiteRecepcion && !esConversion && conCantidad.length > 0 && conCantidad.every(yaEntro);
  const mezclaYaEntraron = !soloPrecio && conCantidad.some(yaEntro);

  /** % del papel; el importe se puede corregir porque el proveedor redondea a su modo. */
  const [bonifPct, setBonifPct] = useState('');
  const [bonifManual, setBonifManual] = useState(null);
  const bonifCalc = r2(bruto * (Number(bonifPct) || 0) / 100);
  const bonifImporte = Math.min(bonifManual != null ? bonifManual : bonifCalc, r2(bruto));
  /*
   * ¿Hay bonificación CARGADA? No es lo mismo que "el importe da más de cero":
   * si se carga el % antes de los ítems, el importe es 0 y la línea quedaba
   * invisible — el usuario no la veía ni podía quitarla, y después aparecía
   * sola al cargar el primer renglón.
   */
  const hayBonif = (Number(bonifPct) || 0) > 0 || (bonifManual ?? 0) > 0;
  const factorBonif = bruto > 0 ? 1 - bonifImporte / bruto : 1;

  /*
   * LA OTRA MITAD (21/11/2026): la factura A de esta liquidación o al revés,
   * del mismo proveedor y a ±7 días. Con ella, «Impacto en precios» avisa si
   * las dos mitades no cobran lo mismo (cada una pisaría el costo de la otra)
   * y, si el proveedor trabaja mitad y mitad, se recuerda la que falta. Sin
   * el permiso de liquidaciones no se pide: la mitad sin factura no se ve.
   */
  const claveOtraMitad = puedeNoFiscal && provId && (tipo === 'liquidacion' || (tipo === 'factura' && letra === 'A'))
    ? JSON.stringify({ proveedorId: String(provId), tipo, letra, fecha }) : '';
  const [otraMitad, setOtraMitad] = useState({ clave: '', datos: null });
  useEffect(() => {
    if (!claveOtraMitad) return undefined;
    let vigente = true;
    store.otraMitad(JSON.parse(claveOtraMitad))
      .then((r) => { if (vigente) setOtraMitad({ clave: claveOtraMitad, datos: r }); })
      .catch(() => { if (vigente) setOtraMitad({ clave: claveOtraMitad, datos: null }); });
    return () => { vigente = false; };
  }, [claveOtraMitad, store]);
  const datosOtraMitad = claveOtraMitad && otraMitad.clave === claveOtraMitad ? otraMitad.datos : null;

  /*
   * EL PAPEL POR MITADES QUE PARTE EL PRECIO (28/11/2026, Argendiet): todas las
   * unidades a precio de lista con una bonificación general igual a la parte que
   * va en la otra mitad. Esa bonificación no es un descuento (el costo se compara
   * sin ella) y las unidades entran una sola vez, con el primero de los dos papeles
   * que se carga. Ver domain/porMitades.js. De entrada se toma así; quien carga
   * puede decir que es un descuento de verdad, o que este papel sí suma stock.
   */
  const bonifEfectiva = bruto > 0 ? (bonifImporte / bruto) * 100 : 0;
  const candidatoMitades = puedeNoFiscal && !esConversion && !!provElegido && esPapelPorMitades({
    tipo, letra, porcSinFactura: provElegido.porcSinFactura, facturaMensual: provElegido.facturaMensual, bonifPct: bonifEfectiva,
  });
  const [mitadesElegido, setMitadesElegido] = useState(null);
  const porMitades = candidatoMitades && (mitadesElegido ?? true);
  /* El costo no ve la bonificación de la mitad; el pie del papel y la deuda, sí. */
  const factorBonifCosto = porMitades ? 1 : factorBonif;
  /* La otra mitad ya cargada, entera (con sus renglones): la sección trae solo los últimos papeles. */
  const idOtraMitad = datosOtraMitad?.papeles?.[0]?.id ?? null;
  useEffect(() => { if (idOtraMitad) store.asegurarComprobante(idOtraMitad).catch(() => {}); }, [idOtraMitad, store]);
  const papelOtraMitad = idOtraMitad ? store.getComprobante(idOtraMitad) : null;
  const otraPorMitades = !!papelOtraMitad && !!provElegido && esPapelPorMitades({
    tipo: papelOtraMitad.tipo, letra: papelOtraMitad.letra, porcSinFactura: provElegido.porcSinFactura,
    facturaMensual: provElegido.facturaMensual, bonifPct: papelOtraMitad.bonificacion,
  });
  const etiquetaOtraMitad = datosOtraMitad?.papeles?.[0]?.etiqueta || '';
  const [sumaStockIgual, setSumaStockIgual] = useState(false);
  const yaEntroConLaOtra = porMitades && otraPorMitades && !!papelOtraMitad.recepcion;
  const sinStockPorMitades = yaEntroConLaOtra && !sumaStockIgual;
  /* Traer los renglones de la otra mitad: mismas unidades y mismo precio, con la bonificación que completa el 100 %. */
  const puedeTraerOtraMitad = puedeNoFiscal && !esConversion && otraPorMitades && (papelOtraMitad.items || []).length > 0
    && items.every((it) => !it.productoId);
  const traerOtraMitad = () => {
    const pid = parseInt(provId, 10);
    setItems(papelOtraMitad.items.map((it) => {
      const prod = store.getProducto(it.productoId);
      const entry = (prod?.formatosCompra || []).find((e) => e.proveedorId === pid);
      const { itemId: _itemId, ...fila } = filaDesdeItemRemito(it, entry);
      return { ...fila, paraCafeteria: !!it.paraCafeteria };
    }));
    const b = bonifComplementaria(papelOtraMitad.bonificacion);
    setBonifPct(b != null ? String(b) : '');
    setBonifManual(null);
    setMitadesElegido(null);
  };
  const ingresaMercaderia = permiteRecepcion && !soloPrecio && !sinStockPorMitades;

  /*
   * LO QUE DE ESTE PAPEL ES DE COFFIT (0101 · 0119). Tres fuentes, en este
   * orden: el artículo de uso exclusivo de Coffit (la ficha manda, no se
   * destilda), «todo el comprobante es de Coffit» y el tilde de cada renglón.
   * En la conversión del remito la marca ya se congeló al cargarlo. La API
   * aplica la misma regla y congela lo mismo en la factura.
   */
  /* LA NOTA HEREDA LA MARCA DE SU FACTURA (0120): lo que en la factura era de
   * Coffit lo es también en la NC o ND que la ajusta. La API aplica lo mismo. */
  const refFactura = refId && refId !== '0' ? store.getComprobante(Number(refId)) : null;
  const heredadosRef = new Set((refFactura?.items ?? []).filter((x) => x.paraCafeteria).map((x) => Number(x.productoId)));
  const heredaDeRef = (it) => esNota && !!it.productoId && heredadosRef.has(parseInt(it.productoId, 10));
  const deCoffit = (it) => {
    if (esConversion) return !!it.paraCafeteria;
    if (todoCoffit || it.paraCafeteria || heredaDeRef(it)) return true;
    return !!(it.productoId && store.getProducto(parseInt(it.productoId, 10))?.soloCafeteria);
  };
  const delCafe = items.reduce((acc, it) => {
    if (!it.productoId) return acc;
    acc.conProducto += 1;
    if (!deCoffit(it)) return acc;
    acc.renglones += 1;
    acc.neto += calcRow(it).neto * factorBonif;
    return acc;
  }, { renglones: 0, neto: 0, conProducto: 0 });

  // El IVA se recalcula renglón por renglón sobre el neto bonificado: con dos
  // alícuotas distintas (21 y 10,5) no alcanza con prorratear el IVA total.
  /* En una liquidación el IVA es 0 acá TAMBIÉN, no solo en la API: si la pantalla
   * sumara el 21% del renglón, el total del formulario no coincidiría con el que
   * devuelve el backend y el usuario vería cambiar el número al guardar. */
  /* POR ALÍCUOTA Y AL CENTAVO, la misma cuenta que la API (26/9/2026): el neto
   * gravado de cada alícuota se redondea y su IVA sale de ese número, como en
   * el papel. En B, C o una liquidación no hay IVA que discriminar. */
  const tot = (() => {
    const porAlicuota = new Map();
    for (const it of items) {
      const neto = calcRow(it).neto * factorBonif;
      const al = discriminaIva ? (Number(it.iva) || 0) : 0;
      porAlicuota.set(al, (porAlicuota.get(al) || 0) + neto);
    }
    for (const p of renglonesPrueba) {
      const al = discriminaIva ? Number(p.iva ?? 21) : 0;
      porAlicuota.set(al, (porAlicuota.get(al) || 0) + p.neto * factorBonif);
    }
    let neto = 0;
    let iva = 0;
    for (const [al, base] of porAlicuota) {
      const gravado = r2(base);
      neto += gravado;
      iva += r2(gravado * al / 100);
    }
    return { neto: r2(neto), iva: r2(iva) };
  })();

  /** Percepciones del proveedor: se tildan las que trajo la factura. */
  const [percepciones, setPercepciones] = useState([]);
  /* Las percepciones que leyó la IA (28/11/2026): la lectura puede llegar ANTES que la
   * ficha del proveedor, y tildar sobre una lista vacía no tildaba nada (La Serenísima
   * quedó con «cargado $0»). Se guardan acá y se tildan también cuando llega la ficha. */
  const percLeidas = useRef(null);
  const tildarDelPapel = (lista) => {
    if (!percLeidas.current?.length) return lista;
    const { pares } = emparejarPercepciones(lista, percLeidas.current);
    return lista.map((p, i) => (pares.has(i) ? { ...p, aplicar: true, importeManual: pares.get(i).importe } : p));
  };
  useEffect(() => {
    let vivo = true;
    const pid = parseInt(provId, 10);
    if (!pid) { setPercepciones([]); return undefined; }
    store.percepcionesProveedor(pid)
      .then((r) => {
        if (!vivo) return;
        setPercepciones(tildarDelPapel((r ?? [])
          .filter((x) => x.activa !== false)
          .map((x) => ({ ...x, aplicar: false, importeManual: null }))));
      })
      .catch(() => { if (vivo) setPercepciones([]); });
    return () => { vivo = false; };
  }, [store, provId]);

  const conIva = tot.neto + tot.iva;
  const percCalculadas = percepciones.map((p) => {
    const base = p.base === 'total' ? conIva : tot.neto;
    const calc = r2(base * (Number(p.alicuota) || 0) / 100);
    return { ...p, calc, importe: p.importeManual != null ? p.importeManual : calc };
  });
  // Idem el IVA: una liquidación no lleva percepciones, y la API las descarta.
  const percTotal = esNoFiscal ? 0 : percCalculadas.reduce((a, p) => a + (p.aplicar ? p.importe : 0), 0);
  const percAplicadas = percCalculadas.filter((p) => p.aplicar).length;
  /** Toca UNA percepción por su índice real (lo usa la × del pie). */
  const setPerc = (i, patch) => setPercepciones((r) => r.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  /**
   * LA PERCEPCIÓN QUE EL PROVEEDOR NO TIENE EN SU FICHA (21/11/2026, pedido del
   * dueño). La factura de La Serenísima trajo «Per. IIBB Formosa» y la ficha
   * tenía solo la de IVA: no había dónde tildarla y la factura no cerraba.
   * Las que el papel trae y ninguna de la ficha empareja se ofrecen para
   * agregar con un toque: quedan en la ficha (la próxima factura ya la tiene)
   * y aplicadas en esta con el importe del papel.
   */
  const percSueltas = useMemo(
    () => (esNoFiscal ? [] : emparejarPercepciones(percepciones, propuestaIa?.pie?.percepciones).sueltas.filter((x) => Number(x.importe) > 0.009)),
    [percepciones, propuestaIa, esNoFiscal],
  );
  const [agregandoPerc, setAgregandoPerc] = useState(null);
  const agregarPercepcionDelPapel = async (x) => {
    const pid = parseInt(provId, 10);
    if (!pid || agregandoPerc) return;
    setAgregandoPerc(x.nombre);
    const nueva = { nombre: x.nombre, alicuota: Number(x.alicuota) || 0, base: 'neto', activa: true, tipo: tipoSegunNombre(x.nombre) };
    let error = '';
    try {
      // La lista FRESCA de la ficha más la nueva: guardar reemplaza la lista entera.
      const actuales = await store.percepcionesProveedor(pid);
      const res = await store.guardarPercepcionesProveedor(pid, [
        ...(actuales ?? []).map((p) => ({ nombre: p.nombre, alicuota: Number(p.alicuota) || 0, base: p.base, activa: p.activa !== false, tipo: p.tipo || '' })),
        nueva,
      ]);
      if (!res.ok) error = res.error || 'no se pudo guardar';
    } catch (err) {
      error = err?.data?.message || err?.message || 'no se pudo guardar';
    }
    setPercepciones((prev) => [...prev, { ...nueva, aplicar: true, importeManual: Number(x.importe) || 0 }]);
    setAgregandoPerc(null);
    const prov = provElegido?.nombre || 'el proveedor';
    toast(error
      ? `«${x.nombre}» quedó aplicada en esta factura, pero no se guardó en la ficha de ${prov}: ${error}.`
      : `«${x.nombre}» quedó en la ficha de ${prov} y aplicada en esta factura.`, error ? 'err' : 'ok');
  };

  /* ---- La lectura con IA: pedir la propuesta y precargar el formulario ---- */

  /** Aplica el encabezado leído a los campos del paso 1. Es un botón aparte y no
   * automático: si el QR ya llenó el encabezado (o alguien lo tipeó), pisarlo
   * sin aviso sería decidir por la persona. */
  const usarEncabezadoIa = () => {
    const e = propuestaIa?.encabezado;
    if (!e) return;
    if (e.tipo) setTipo(e.tipo);
    if (e.letra) setLetra(e.letra);
    if (e.puntoVenta) setPuntoVenta(e.puntoVenta);
    if (e.numero) setNumero(String(e.numero));
    if (e.fecha) setFecha(e.fecha);
    if (e.cae) setCaeIa(e.cae);
    toast('Encabezado tomado de lo que leyó la IA.', 'ok');
  };

  /**
   * LA FILA DEL ALTA DE UN RENGLÓN DEL PAPEL: con su número de renglón
   * (`renglonIa`, es lo que pinta el semáforo) y el código impreso, que al
   * guardar se aprende y —tildado— pasa a ser el código de proveedor del
   * producto (12/10/2026). Por defecto tildado si el papel trae un código
   * distinto del que tiene el producto.
   */
  const filaDeRenglon = (x, prod, porBulto) => {
    const codigo = String(x.codigo ?? '').trim();
    const entry = (prod.formatosCompra || []).find((e) => e.proveedorId === parseInt(provId, 10));
    /* Bultos o unidades, precio por bulto o por unidad (5/11/2026): ver domain/renglonPapel.js. */
    const carga = cargaDelRenglon(
      { cantidad: x.cantidad, costoPapel: x.costoBulto, bultosPapel: x.bultosPapel },
      { porBulto: porBulto || entry?.cantidad, costoFormato: entry?.costo },
    );
    const fila = {
      productoId: String(prod.id),
      bultos: String(carga.bultos),
      porBulto: String(carga.porBulto),
      modo: carga.modo,
      porDisplay: porDisplayDe(entry),
      // El costo vino del papel: que el catálogo no lo pise al re-elegir.
      costoBulto: carga.costoBulto == null ? ''
        : String(ivaAdentro ? sinIva(carga.costoBulto, x.iva ?? prod.iva ?? 21) : carga.costoBulto),
      descuento: String(x.dto || 0),
      iva: String(x.iva ?? prod.iva ?? 21),
      costoAuto: false,
      // Para el mapeo aprendido: si el admin cambia el producto de esta fila
      // y guarda, el código del papel queda asociado al producto NUEVO.
      codigoProveedor: x.codigoProveedor || '',
      descripcionPapel: x.descripcion || '',
      renglonIa: x.i,
      /* Los kilos del papel (16/12/2026, Paladini «Uni 3 | Kgs 3,700»): el kilo de Coffit sale del peso real. */
      kgPapel: Number(x.kgPapel) > 0 ? String(x.kgPapel) : '',
      guardarCodigo: !!codigo && codigoDeFormato(prod, parseInt(provId, 10)) !== codigo
        && !dudasDelProducto(x.descripcion, prod.nombre, [provElegido?.nombre, prod.marca]).length,
    };
    /* La horma cobrada en kilos («18,53 × $12.321,60»): al peso, con el $/kg del papel. */
    const precioKg = Number(x.costoBulto) || 0;
    if (!vieneAlPeso(prod, x, porBulto || entry?.cantidad) || !(precioKg > 0)) return fila;
    return {
      ...fila,
      modo: 'peso',
      bultos: String(Number(x.cantidad)),
      porBulto: String(entry?.cantidad || 1),
      costoBulto: String(ivaAdentro ? sinIva(precioKg, x.iva ?? prod.iva ?? 21) : precioKg),
      ...camposAlPeso({ productoId: String(prod.id) }),
    };
  };
  /** Número de renglón del papel → su fila en el alta (si la borran, el renglón vuelve a «elegir»). */
  const porRenglon = useMemo(() => new Map(items.filter((it) => it.renglonIa != null).map((it) => [it.renglonIa, it])), [items]);

  /** Precarga renglones, bonificación y percepciones con la propuesta. */
  const aplicarPropuesta = (d) => {
    const filas = (d.renglones || []).filter((x) => x.productoId)
      .map((x) => [x, store.getProducto(x.productoId)]).filter(([, prod]) => prod?.id)
      .map(([x, prod]) => filaDeRenglon(x, prod, x.porBulto));
    if (filas.length) setItems(filas);
    if (d.pie?.bonifImporte > 0 || d.pie?.bonifPct > 0) {
      setBonifPct(d.pie.bonifPct ? String(d.pie.bonifPct) : '');
      if (d.pie.bonifImporte > 0) setBonifManual(d.pie.bonifImporte);
    }
    if (d.pie?.percepciones?.length) {
      // Tildar las de la ficha del proveedor que el papel trajo (`emparejarPercepciones`:
      // por nombre o por impuesto, nunca por la alícuota sola). El importe del papel manda.
      percLeidas.current = d.pie.percepciones;
      setPercepciones(tildarDelPapel);
    }
    return filas.length;
  };

  /** Pide la propuesta; con `aplicar`, precarga (si hay renglones a mano, pregunta antes). */
  const cargarPropuesta = async ({ aplicar = false, preguntar = false } = {}) => {
    if (!conIa || cargandoIa) return;
    setCargandoIa(true);
    try {
      const d = await store.propuestaIa(lectura.id);
      setPropuestaIa(d);
      if (aplicar && d.estado === 'lista' && d.renglones?.length) {
        if (preguntar && items.some((it) => it.productoId)
          && !window.confirm('Esto reemplaza los renglones ya cargados con lo que leyó la IA. ¿Seguir?')) return;
        const n = aplicarPropuesta(d);
        toast(`${d.renglones.length} renglones leídos por la IA (${n} con producto).`, 'ok');
      }
    } catch (err) {
      toast(err?.data?.message || err?.message || 'No se pudo traer lo que leyó la IA.', 'err');
    } finally {
      setCargandoIa(false);
    }
  };

  /* Al abrir el alta desde la bandeja: si la IA ya la leyó, se precarga sola. */
  useEffect(() => {
    if (conIa) cargarPropuesta({ aplicar: lectura.iaEstado === 'lista' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* Mientras la IA la está leyendo, se pregunta cada 4 s y se precarga al terminar. */
  const iaLeyendo = propuestaIa?.estado === 'en_cola' || propuestaIa?.estado === 'leyendo';
  useEffect(() => {
    if (!iaLeyendo) return undefined;
    const t = setInterval(() => cargarPropuesta({ aplicar: true, preguntar: true }), 4000);
    return () => clearInterval(t);
  }, [iaLeyendo]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Volver a leer con la IA (o leerla por primera vez). */
  const releerIa = async () => {
    try {
      await store.leerFacturasConIa([lectura.id]);
      setPropuestaIa({ estado: 'en_cola', renglones: [], avisos: [] });
      toast('La IA la está leyendo: en unos segundos se precarga sola.', 'ok');
    } catch (err) {
      toast(err?.data?.message || 'No se pudo mandar a leer.', 'err');
    }
  };

  /** «Que la IA elija» entre los candidatos de los renglones sin producto: quedan como sugerencias. */
  const elegirIa = async () => {
    if (eligiendoIa) return;
    setEligiendoIa(true);
    try {
      const d = await store.elegirConIa(lectura.id);
      setPropuestaIa(d);
      const n = (d.renglones || []).filter((x) => x.sugerido).length;
      toast(n ? `La IA sugirió ${n} producto(s): revisalos y aceptalos.` : 'La IA no encontró ninguno que sea claramente el mismo.', n ? 'ok' : 'err');
    } catch (err) {
      toast(err?.data?.message || 'No se pudo pedir a la IA.', 'err');
    } finally {
      setEligiendoIa(false);
    }
  };

  /**
   * ASOCIAR A MANO un renglón que no se reconoció: el admin elige el producto
   * del sistema (o acepta el que sugirió la IA) y el renglón se agrega al alta
   * con el código del papel adentro. Al GUARDAR, ese par (código → producto)
   * queda aprendido y la próxima factura lo reconoce sola.
   */
  /** La fila de un renglón del papel con el producto elegido (null si el producto no existe). */
  const filaPara = (ren, prodId) => {
    const prod = store.getProducto(parseInt(prodId, 10));
    if (!prod?.id) return null;
    const entry = (prod.formatosCompra || []).find((e) => e.proveedorId === parseInt(provId, 10));
    return filaDeRenglon(ren, prod, entry ? entry.cantidad : (prod.tipo === 'entero' ? prod.unidadesPorBulto : 1));
  };
  /** Pone filas de renglones: la del renglón que ya estaba se reemplaza en su lugar; las nuevas van al final (las vacías de relleno se van). */
  const ponerFilas = (filas) => setItems((prev) => filas.reduce(
    (out, f) => (out.some((it) => it.renglonIa === f.renglonIa) ? out.map((it) => (it.renglonIa === f.renglonIa ? f : it)) : [...out, f]),
    prev.filter((it) => it.productoId),
  ));
  const asociarRenglon = (ren, prodId) => {
    /* «cambiar» en un verde: el renglón vuelve a pedir producto (se saca su fila). */
    if (prodId == null) { setItems((prev) => prev.filter((it) => it.renglonIa !== ren.i)); return; }
    const fila = filaPara(ren, prodId);
    if (!fila) return;
    ponerFilas([fila]);
    toast(`${store.getProducto(parseInt(prodId, 10)).nombre} asociado. Al guardar, queda aprendido para las próximas facturas.`, 'ok');
  };
  /*
   * CREAR EL PRODUCTO DESDE LA FACTURA (21/11/2026, pedido del dueño): el renglón
   * que no está en el sistema abre el alta ENCIMA de la factura (no se pierde
   * nada), con lo que trae el papel; creado, se completan sus formatos y, al
   * terminar, el renglón queda asociado con el producto tal como quedó (su
   * Formato de Compra decide bultos y costo, como con cualquier otro).
   */
  const [altaProducto, setAltaProducto] = useState(null); // { renglon, prodId }
  /* Editar el producto de un renglón (cambió el código de barras o el gramaje), encima de la factura. */
  const [edicion, setEdicion] = useState(null); // { renglon, prodId }
  const inicialDeEdicion = (x) => {
    const codigo = String(x.codigo ?? '').trim();
    return {
      renglon: x.descripcion || `cód ${codigo}`,
      /* Si el código impreso es un EAN-13 válido, se ofrece ponerlo como código de barras. */
      ...(verificadorEan13(codigo) ? { codigoPapel: codigo } : {}),
    };
  };
  const inicialDeRenglon = (x) => {
    const codigo = String(x.codigo ?? '').trim();
    /* El bulto y su costo, como los guarda el Formato de Compra (ver bultoDelRenglon). */
    const { bulto, costo, por } = bultoDelRenglon(x);
    /* La escala del papel tal cual; si trae más de 4 (o es una lectura vieja sin ella), su equivalente. */
    const escala = (x.descuentos ?? []).map(Number).filter((d) => d > 0);
    return {
      renglon: x.descripcion || `cód ${codigo}`,
      nombre: nombreDelRenglon(x.descripcion),
      proveedorId: provId,
      codigoProveedor: codigo,
      /* Muchos proveedores imprimen el EAN del artículo como código: si cierra el verificador, es el de barras. */
      ...(verificadorEan13(codigo) ? { codigoBarras: codigo } : {}),
      bulto, bultoPor: por, costo,
      /* Un bulto con decimales son kilos: granel (se puede destildar). */
      esGranel: !Number.isInteger(bulto),
      descuentos: escala.length && escala.length <= 4 ? escala : (Number(x.dto) > 0 ? [Number(x.dto)] : []),
      ...(IVA_OPCIONES.includes(Number(x.iva)) ? { iva: Number(x.iva) } : {}),
    };
  };
  const terminarAlta = () => {
    asociarRenglon(altaProducto.renglon, altaProducto.prodId);
    setAltaProducto(null);
  };
  /** «Aceptar las N sugerencias»: todas de una vez (siguen siendo revisables y cambiables). */
  const aceptarSugerencias = (rens) => {
    const filas = rens.map((r) => filaPara(r, r.sugerido.id)).filter(Boolean);
    ponerFilas(filas);
    toast(`${filas.length} sugerencia(s) aceptadas: ya suman en la factura.`, 'ok');
  };
  /** Los productos ya elegidos en algún renglón: no se vuelven a ofrecer para otro. */
  const usados = useMemo(() => new Set(items.filter((it) => it.productoId).map((it) => String(it.productoId))), [items]);
  const guardarCodigoRenglon = (i, valor) => setItems((prev) => prev.map((it) => (it.renglonIa === i ? { ...it, guardarCodigo: valor } : it)));
  /** Cuál de los dos modales chicos del pie está abierto: null | 'bonificacion' | 'percepciones'. */
  const [modalPie, setModalPie] = useState(null);

  const total = tot.neto + tot.iva + percTotal;

  /**
   * ¿CIERRA CON EL PAPEL?
   *
   * El total del QR es el dato más útil que trae la factura: si la suma de los
   * renglones, menos la bonificación, más el IVA, más las percepciones da ese
   * número, la carga está DEMOSTRADA — no "parece bien", cierra.
   *
   * La tolerancia no es cero a propósito: el proveedor redondea cada renglón y
   * el sistema calcula con más precisión, así que en facturas grandes queda un
   * centavo de diferencia que no es un error. Lo que sí es un error se mide en
   * pesos, no en centavos.
   *
   * OJO con lo que esto NO verifica: la plata, no las cantidades. `1 × $12.000`
   * y `12 × $1.000` cierran igual, y el segundo mete el stock 12 veces mal.
   */
  const totalPapel = Number(lectura?.total) || 0;
  const difPapel = totalPapel > 0 ? r2(total - totalPapel) : 0;
  const tolerancia = Math.max(1, items.length * 0.05);
  const cierraConPapel = totalPapel > 0 && Math.abs(difPapel) <= tolerancia;
  /*
   * FACTURA A CON LOS PRECIOS CON IVA (24/11/2026): lo cargado como neto ya da
   * el total del papel. Un clic pasa a netos los costos que vinieron del papel
   * (los del catálogo ya son netos) y los renglones que se asocien después.
   */
  const percPapel = propuestaIa?.estado === 'lista'
    ? (propuestaIa.pie?.percepciones || []).reduce((a, x) => a + (Number(x.importe) || 0), 0)
    : percTotal;
  const pareceIvaAdentro = discriminaIva && !ivaAdentro && !cierraConPapel
    && preciosConIvaAdentro({ neto: tot.neto, iva: tot.iva, percepciones: percPapel, totalPapel, tolerancia });
  const pasarANetos = () => {
    setIvaAdentro(true);
    setItems((rows) => rows.map((it) => (it.costoAuto || it.costoBulto === ''
      ? it
      : { ...it, costoBulto: String(sinIva(it.costoBulto, it.iva)) })));
    toast('Costos pasados a netos: el IVA ahora se suma una sola vez.', 'ok');
  };
  /*
   * ¿POR QUÉ NO CIERRA? (12/10/2026, pedido del dueño): con la lectura de la
   * IA se puede decir DÓNDE está la diferencia, renglón por renglón, en vez de
   * un «faltan $X» a secas: lo que no se cargó, lo cargado distinto del papel,
   * lo cargado de más, y el pie (bonificación, percepciones, IVA).
   */
  const porQueNoCierra = (() => {
    if (!conIa || propuestaIa?.estado !== 'lista' || !(totalPapel > 0) || cierraConPapel || pareceIvaAdentro) return null;
    const rs = propuestaIa.renglones || [];
    const sinCargar = rs.filter((x) => !porRenglon.has(x.i) && !idsPrueba.has(x.i));
    const distintos = rs.filter((x) => porRenglon.has(x.i))
      .map((x) => ({ x, papel: netoDelPapel(x), cargado: r2(calcRow(porRenglon.get(x.i)).neto) }))
      .filter((dif) => Math.abs(dif.cargado - dif.papel) > 1);
    const deMas = items.filter((it) => it.productoId && it.renglonIa == null);
    const pie = propuestaIa.pie || {};
    const sumaDe = (arr) => r2((arr || []).reduce((a, x) => a + (Number(x.importe) || 0), 0));
    const comparar = (nombre, papel, cargado) => (Math.abs(papel - cargado) > 1 ? { nombre, papel, cargado } : null);
    const pieDistinto = [
      comparar('Bonificación', r2(Number(pie.bonifImporte) || 0), r2(bonifImporte)),
      comparar('Percepciones', sumaDe(pie.percepciones), r2(percTotal)),
      /* El IVA distinto es consecuencia de renglones que faltan o no coinciden: solo se señala si ellos están bien. */
      !sinCargar.length && !distintos.length ? comparar('IVA', sumaDe(pie.ivas), r2(tot.iva)) : null,
    ].filter(Boolean);
    return {
      sinCargar, netoSinCargar: r2(sinCargar.reduce((a, x) => a + netoDelPapel(x), 0)),
      distintos, deMas, netoDeMas: r2(deMas.reduce((a, it) => a + calcRow(it).neto, 0)), pieDistinto,
    };
  })();

  /* ---------------- Cuánto queda debiéndose ---------------- */

  /**
   * LISTA DE TIPOS · genera deuda (tiene que coincidir con `generaDeuda` de la
   * API). La factura, la LIQUIDACIÓN y la nota de débito; el remito y la orden
   * de compra no se pagan, y la nota de crédito RESTA deuda.
   *
   * Sin la liquidación acá, el alta no ofrecía el paso de pago para la mitad no
   * facturada: la deuda quedaba creada y sin forma de saldarla desde el alta.
   */
  const generaDeuda = tipo === 'factura' || tipo === 'liquidacion' || tipo === 'nota_debito';
  const totalTomado = useMemo(
    () => Object.values(tomados).reduce((a, v) => a + (Number(v) || 0), 0),
    [tomados],
  );
  const ahora = Number(pagarAhora) || 0;
  const saldoFinal = r2(total - totalTomado - ahora);
  const totalEcheqs = r2(Object.values(echeqsUsados).reduce((a, v) => a + (Number(v) || 0), 0));
  /** Lo que queda para las cuotas: el saldo menos lo que cubren los echeqs ya hechos. */
  const saldoCuotas = r2(saldoFinal - totalEcheqs);
  const marcarEcheq = (e, si) => setEcheqsUsados((m) => {
    const n = { ...m };
    if (si) n[e.id] = String(r2(Math.min(e.sinFactura, Math.max(0, saldoCuotas))));
    else delete n[e.id];
    return n;
  });
  /**
   * La condición de pago se DERIVA del saldo en vez de ser un selector aparte:
   * antes se podía marcar "contado" sin registrar un solo peso y la factura
   * figuraba como deuda igual. Un dato que puede contradecir a los otros
   * termina mintiendo.
   */
  const condicionPago = generaDeuda && saldoFinal > 0.009 ? 'cuenta_corriente' : 'contado';

  /* El compromiso es de FACTURA o LIQUIDACIÓN de un proveedor diferido (la
   * misma regla que la API). La ND ajusta una factura: no promete nada. */
  const esDiferido = (tipo === 'factura' || tipo === 'liquidacion')
    && (provElegido?.medioHabitual === 'cta_cte' || provElegido?.medioHabitual === 'echeq');

  useEffect(() => {
    if (cuotasTocadas) return;
    if (!esDiferido || saldoCuotas <= 0.009) { setCuotasComp([]); return; }
    const base = fecha ? new Date(`${fecha}T00:00:00`) : new Date();
    base.setDate(base.getDate() + (Number(provElegido?.diasPago) || 0));
    setCuotasComp([{ importe: String(saldoCuotas), fechaVenc: isoDate(base) }]);
  }, [cuotasTocadas, esDiferido, saldoCuotas, fecha, provElegido]);

  /**
   * Se ofrecen los pagos de LA SUCURSAL DE RECEPCIÓN de esta factura y los sin
   * sucursal (los del Cash Flow); al administrador, también los de otras
   * sucursales con su origen a la vista (ver `pagoSeOfrece`, 3/11/2026). Los que
   * no se ofrecen se avisan aparte: se toman cargando la factura de su sucursal.
   */
  /*
   * LA FACTURA SE CARGA TAL CUAL DICE EL PAPEL (decisión del dueño, 18/8).
   * ------------------------------------------------------------------------
   * Los FLETES quedan fuera de lo que se ofrece tomar acá, aunque sean pagos a
   * cuenta del mismo proveedor. El circuito real es otro: la factura de
   * mercadería entra por su total, y el flete que la cajera le adelantó al
   * fletero se descuenta **al pagar la cuenta corriente**, que es cuando se
   * decide cuánto transferir. Ofrecerlo acá invitaba a mezclar dos papeles
   * distintos —la factura y el remito del flete— en un mismo renglón.
   */
  const sucDoc = parseInt(sucId, 10) || null;
  const esJefe = esJefeSesion(leerSesion());
  const pagosOfrecidos = useMemo(() => pagosACuenta
    .filter((p) => pagoSeOfrece(p, sucDoc, esJefe))
    .sort((a, b) => new Date(a.fecha) - new Date(b.fecha) || a.id - b.id), [pagosACuenta, sucDoc, esJefe]);
  const aCuentaSuc = pagosOfrecidos.reduce((a, x) => a + x.saldo, 0);
  const aCuentaOtras = r2(aCuenta - aCuentaSuc
    - pagosACuenta.filter((p) => p.esFlete).reduce((a, x) => a + x.saldo, 0));
  /** Fletes esperando: no se ofrecen, se AVISAN — para que quien carga la
   *  factura sepa que existen y no los busque. */
  const fletesEsperando = useMemo(
    () => r2(pagosACuenta.filter((p) => p.esFlete).reduce((a, x) => a + x.saldo, 0)),
    [pagosACuenta],
  );

  /**
   * Tomar un pago es una DECISIÓN, no un default: a veces la factura que se
   * está cargando se pagó por otro lado (transferencia del jueves) y el pago
   * de caja que espera es de OTRA factura (la del martes). Al tildar se
   * sugiere el importe que falta cubrir; se puede corregir a mano.
   */
  const toggleTomar = (p) => setTomados((m) => {
    if (m[p.id] != null) {
      // Quitar una clave sin mutar: el descarte no se usa, y eso es el punto.
      // eslint-disable-next-line no-unused-vars
      const { [p.id]: descartado, ...resto } = m;
      return resto;
    }
    const yaTomado = Object.values(m).reduce((a, v) => a + (Number(v) || 0), 0);
    const falta = Math.max(0, r2(total - yaTomado - (Number(pagarAhora) || 0)));
    return { ...m, [p.id]: String(r2(Math.min(falta, p.saldo))) };
  });

  /**
   * DIFERENCIAS DE COSTO
   * ------------------------------------------------------------------
   * La factura ES la lista de precios nueva del proveedor. Si lo facturado no
   * coincide con el costo cargado y nadie lo actualiza, el catálogo se queda
   * viejo en silencio y se vende con el margen equivocado. Se compara acá
   * mismo, en memoria, y se ofrece actualizar en la misma operación.
   *
   * La comparación es POR UNIDAD ($/kg o $/u.), no por bulto: comparar bolsas
   * de distinto tamaño por precio de bolsa miente — $50.000 la de 25 kg contra
   * $42.000 la de 20 kg parece una baja, pero es $2.000/kg vs $2.100/kg.
   */

  /*
   * LO QUE LLEGÓ (0248): en un papel que ingresa mercadería, lo que vino
   * distinto de lo que dice; en una NC, el faltante que cubre. Ver LoQueLlego.jsx.
   */
  const cuentaLlegada = ingresaMercaderia && !esConversion;
  const sobrantesPendientes = usePendientes(parseInt(provId, 10), 'sobrante', cuentaLlegada);
  const faltantesPendientes = usePendientes(parseInt(provId, 10), 'faltante', esNotaCredito);
  const filasLlegada = porProducto(conCantidad.map((it) => {
    const prod = store.getProducto(parseInt(it.productoId, 10));
    return { productoId: parseInt(it.productoId, 10), nombre: prod?.nombre ?? '', unidad: prod?.tipo === 'granel' ? 'kg' : 'u', cantidad: calcRow(it).cantidadTotal };
  }));
  const otraLlegada = datosOtraMitad?.llegada && !datosOtraMitad.llegada.conDiferencias
    ? { ...datosOtraMitad.llegada, porProducto: new Map(datosOtraMitad.llegada.porProducto.filter((x) => !x.presentacionId).map((x) => [x.productoId, x.entro])) }
    : null;
  /* Lo que antes vino de más y este papel cobra, por producto (solo de productos que están en el papel). */
  const cobradosDeMas = sobrantesPendientes.filter((d) => llegada.cubre[d.id] != null && filasLlegada.some((f) => f.productoId === d.productoId));
  const cubiertos = new Map();
  for (const d of cobradosDeMas) cubiertos.set(d.productoId, (cubiertos.get(d.productoId) ?? 0) + (Number(llegada.cubre[d.id]) || 0));
  const resultadoLlegada = cuentaLlegada ? armarLlegada({
    filas: filasLlegada, cubiertos,
    ...(llegada.hay ? { conteo: llegada.conteo, extras: llegada.extras, otraMitad: otraLlegada?.porProducto } : {}),
  }) : null;
  /** Lo que un papel cubre de diferencias pendientes, validado contra lo que queda de cada una. */
  const cubreDe = (pendientes, elegidas) => pendientes.filter((d) => elegidas[d.id] != null).map((d) => {
    const cantidad = Number(String(elegidas[d.id]).replace(',', '.'));
    return { diferenciaId: d.id, cantidad, error: cantidad > 0 && cantidad <= d.pendiente + 1e-6 ? '' : `${d.producto}: lo que cubre va de más de 0 a ${d.pendiente}.` };
  });
  const cubreLlegada = cuentaLlegada ? cubreDe(cobradosDeMas, llegada.cubre) : [];
  const cubreNota = esNotaCredito ? cubreDe(faltantesPendientes, cubreFaltantes) : [];
  const erroresLlegada = [...(resultadoLlegada?.errores ?? []), ...cubreLlegada.map((x) => x.error), ...cubreNota.map((x) => x.error)].filter(Boolean);

  const impactoBase = useMemo(() => {
    const pid = parseInt(provId, 10);
    if (!pid) return [];
    const preciosOtra = new Map((datosOtraMitad?.precios ?? []).map((x) => [x.productoId, x]));
    const vistos = new Set();
    const out = [];
    for (const it of items) {
      const prodId = parseInt(it.productoId, 10);
      /* Suelto o por display (0203): la entrega no dice nada del tamaño del BULTO del proveedor. */
      const sinBulto = it.modo === 'unidad' || it.modo === 'display' || it.modo === 'peso';
      const porBulto = Number(it.porBulto) || 0;
      const tam = tamDelModo(it);
      const costoBulto = Number(it.costoBulto) || 0;
      // $/kg o $/u.: lo tipeado dividido por lo que trae (en modo unidad ya es unitario).
      const costo = tam > 0 ? costoBulto / tam : 0;
      if (!prodId || vistos.has(prodId)) continue;
      const prod = store.getProducto(prodId);
      if (!prod) continue;
      vistos.add(prodId);

      const entry = (prod.formatosCompra || []).find((e) => e.proveedorId === pid) || null;
      /*
       * EL FORMATO EN MODO "PRECIO FINAL" (26/9/2026): no tiene costo de lista
       * (vale 0) ni descuentos propios — manda "lo que se paga por bulto". Se
       * compara NETO contra NETO: el que deriva el formato contra el del papel
       * (lista × descuento del renglón y la bonificación). Antes comparaba contra
       * 0, marcaba siempre "cambió" y la factura no movía nada.
       */
      const esFinal = entry?.modoCosto === 'final';
      const descFacturaRow = (1 - (1 - (Number(it.descuento) || 0) / 100) * factorBonifCosto) * 100;
      const costoCargado = !entry ? null
        // La MERCADERÍA (sin la comisión del proveedor, 0157): es lo que dice el papel.
        : esFinal ? (({ costoBruto, cantidad }) => costoBruto / cantidad)(store.costosFormato(entry, prod.iva))
          : entry.costo / Math.max(entry.cantidad || 1, 1e-9);
      const costoComparable = esFinal ? costo * (1 - descFacturaRow / 100) : costo;
      const dif = costoCargado != null && costo > 0 ? costoComparable - costoCargado : 0;
      // Medio punto de tolerancia: no vale molestar por un redondeo.
      const difRelevante = costoCargado != null && costo > 0
        && Math.abs(dif) >= 0.005
        && (costoCargado <= 0 || Math.abs(dif / costoCargado) >= 0.005);
      // El bulto también cambió: viaja junto con el costo aunque el $/kg dé igual.
      // Una entrega SUELTA (o por display) no dice nada del tamaño de la caja
      // del proveedor: el bulto del formato no se compara ni se toca.
      const bultoCambio = !sinBulto && !!entry && porBulto > 0
        && Math.abs(porBulto - (entry.cantidad || 1)) > 0.0005;
      // Para actualizar el costo del formato sin bulto en el papel: mismo $/u.,
      // trasladado al bulto que el proveedor ya tiene declarado.
      const bultoFacturado = sinBulto ? (entry?.cantidad || 1) : porBulto;
      const costoBultoFacturado = sinBulto ? +(costo * (entry?.cantidad || 1)).toFixed(4) : costoBulto;
      const variacion = difRelevante && costoCargado > 0 ? (costoComparable / costoCargado - 1) * 100 : null;

      /*
       * EL DESCUENTO DE LA FACTURA (26/9/2026, pedido del dueño): "me vino una
       * leche con 30% y lo quiero trasladar al cliente". El efectivo del papel
       * es el del renglón más la bonificación general. Si el formato tiene otro,
       * la fila ofrece TRASLADARLO: el formato queda con ese descuento, el costo
       * baja y la góndola con él. También sirve al revés: si el formato quedó
       * con un descuento viejo y esta factura no trae, trasladarlo lo vuelve a 0.
       * Los descuentos 2 a 4 del formato se conservan: se calcula el primero
       * para que la cascada dé exactamente el de la factura.
       */
      const descFactura = descFacturaRow;
      const descFormato = entry && !esFinal ? store.descuentoEfectivo(entry) : 0;
      const otros = entry && !esFinal ? store.descuentoEfectivo({ ...entry, descuento: 0 }) : 0;
      const d1Trasladado = Math.max(0, (1 - (1 - descFactura / 100) / (1 - otros / 100)) * 100);
      // En modo final no hay descuento que trasladar: el papel ya entra neto.
      const descDistinto = !!entry && !esFinal && Math.abs(descFactura - descFormato) >= 0.05;
      /* Las dos lecturas del renglón (lista contra lista, neto contra neto) y cuál va de entrada: domain/descuentoPapel.js. */
      const lect = entry && !esFinal ? lecturasDelCosto({ listaPapel: costo, descPapel: descFactura, listaFormato: costoCargado, descFormato }) : null;

      // Heurística: si la diferencia es casi exactamente una alícuota de IVA, lo
      // más probable es que el costo cargado tenga el IVA adentro.
      const pareceIva = variacion != null
        && [21, 10.5].some((a) => Math.abs(Math.abs(variacion) - a) < 0.6);
      /* UN SALTO DE MÁS DE ×3 por unidad (26/9/2026): casi siempre es un cero
       * de más o de menos en el bulto o en el costo. La API lo frena si no se
       * confirma — misma regla (SALTO_COSTO) y misma cuenta que acá. */
      const factorSalto = costoCargado > 0 && costo > 0 ? costoComparable / costoCargado : 1;
      const salto = factorSalto > SALTO_COSTO || factorSalto < 1 / SALTO_COSTO;

      /* Contra la otra mitad, neto contra neto: lo que se paga por unidad con descuento y bonificación. */
      const otra = preciosOtra.get(prodId);
      /* Lo que este papel cobra de verdad por unidad, con su bonificación (en un papel por mitades, la mitad del precio). */
      const netoDelPapelU = costo * (1 - (Number(it.descuento) || 0) / 100) * factorBonif;
      const vsOtra = otra ? contraLaOtraMitad(netoDelPapelU, otra.netoUnitario, tipo === 'liquidacion') : null;
      const papelOtra = vsOtra ? datosOtraMitad.papeles.find((p) => p.id === otra.comprobanteId) : null;

      out.push({
        productoId: prodId,
        nombre: prod.nombre,
        prod,
        entry,
        iva: prod.iva,
        unidad: unidadDe(prod),
        costoCargado,
        costoFacturado: costoComparable,
        esFinal,
        bultoFacturado,
        costoBultoFacturado,
        bultoCambio,
        difRelevante: difRelevante || bultoCambio,
        difListaRelevante: difRelevante,
        difNetoRelevante: lect ? lect.cambiaNeto : difRelevante,
        variacionLista: variacion,
        variacionNeta: lect ? lect.variacionNeta : variacion,
        trasladoSugerido: !!lect?.trasladoSugerido,
        listaPapel: costo,
        descFactura,
        descFormato,
        d1Trasladado: Math.round(d1Trasladado * 100) / 100,
        descDistinto,
        variacion,
        pareceIva,
        salto,
        factorSalto,
        saltoExplicado: it.modo === 'peso' && costoCargado > 0 && costoBulto > 0
          && costoCargado / costoBulto > 0.5 && costoCargado / costoBulto < 2,
        alPeso: it.modo === 'peso' ? {
          kgPorUnidad: Number(it.kgPorUnidad) || 0, precioKg: Number(it.costoBulto) || 0,
          kg: Number(it.bultos) || 0, unidades: unidadesAlPeso(it), yaEntraron: !!it.yaEntraron,
        } : null,
        otraMitad: vsOtra ? { ...vsOtra, netoOtra: otra.netoUnitario, etiqueta: papelOtra?.etiqueta, fecha: papelOtra?.fecha } : null,
        esActivo: store.formatoActivo(prod)?.proveedorId === pid,
        activoNombre: store.getProveedor(store.formatoActivo(prod)?.proveedorId)?.nombre || '—',
      });
    }
    return out;
  }, [items, provId, store, factorBonif, factorBonifCosto, datosOtraMitad, tipo]);

  /*
   * EL TRASLADO DEL DESCUENTO (28/11/2026): manda lo que se paga. Antes arrancaba
   * siempre destildado y el costo quedaba en la lista pelada: la liquidación de Kony
   * (lista + 15 %) pisó el neto de su factura A y la góndola subió 17,65 % sin aumento.
   * Ahora cada fila arranca con la lectura que menos mueve el costo (`trasladoSugerido`;
   * la horma al peso, siempre trasladada) y lo que elige quien carga manda sobre eso.
   * Trasladado, el producto queda como el papel y se compara neto contra neto; sin
   * trasladar, conserva su descuento y se compara lista contra lista (una promo).
   */
  const [trasladoElegido, setTrasladoElegido] = useState(() => new Map());
  const trasladarIds = useMemo(() => new Set(impactoBase
    .filter((d) => d.descDistinto && (trasladoElegido.has(d.productoId) ? trasladoElegido.get(d.productoId) : d.trasladoSugerido || !!d.alPeso))
    .map((d) => d.productoId)), [impactoBase, trasladoElegido]);
  const toggleTrasladar = (prodId) => setTrasladoElegido((prev) => new Map(prev).set(prodId, !trasladarIds.has(prodId)));
  const impacto = useMemo(() => impactoBase.map((d) => {
    if (!d.descDistinto) return d;
    const traslada = trasladarIds.has(d.productoId);
    return {
      ...d,
      traslada,
      difRelevante: (traslada ? d.difNetoRelevante : d.difListaRelevante) || d.bultoCambio,
      variacion: traslada ? d.variacionNeta : d.variacionLista,
    };
  }), [impactoBase, trasladarIds]);

  const diferencias = impacto.filter((d) => d.difRelevante);
  const conOtraMitadDistinta = impacto.filter((d) => d.otraMitad);
  /* El % sin factura de cada producto contra el del proveedor (25/11/2026): es el
   * que arma el costo, así que si quedó distinto se avisa al cargar. Sin el permiso
   * de liquidaciones no se muestra; el de «factura a fin de mes» (0158) no va por mitades. */
  const conPorcDistinto = puedeNoFiscal && provElegido && !provElegido.facturaMensual
    ? impacto.filter((d) => d.entry && porcDistintoDeLaFicha(d.entry.porcSinFactura, provElegido.porcSinFactura))
    : [];
  const cambiablesActivo = impacto.filter((d) => !d.esActivo && (d.entry || d.costoFacturado > 0));

  // El costo se tilda por defecto: olvidarse de actualizarlo es el error que
  // esto evita. El proveedor activo NO: cambia el precio de góndola y esa
  // decisión tiene que ser deliberada.
  const [costosOmitidos, setCostosOmitidos] = useState(() => new Set());
  const [activarIds, setActivarIds] = useState(() => new Set());
  const toggleEnSet = (setter) => (prodId) => setter((prev) => {
    const next = new Set(prev);
    if (next.has(prodId)) next.delete(prodId); else next.add(prodId);
    return next;
  });
  const toggleCosto = toggleEnSet(setCostosOmitidos);
  /* CAMBIÓ EL BULTO: el costo viaja sí o sí (24/11/2026). El formato no puede
   * quedar con el bulto viejo y el stock entrar con el nuevo, ni el bulto
   * nuevo con el precio de antes: el $/kg (y la góndola) mentirían. */
  const omitido = (d) => costosOmitidos.has(d.productoId) && !d.bultoCambio;
  /* Si este papel no cobra lo mismo que su otra mitad, no se sabe cuál es el
   * bueno: su costo arranca destildado (una sola vez; si se tilda, queda). */
  const omitidosPorOtraMitad = useRef(new Set());
  useEffect(() => {
    const nuevos = impacto
      .filter((d) => d.otraMitad && d.difRelevante && !omitidosPorOtraMitad.current.has(d.productoId))
      .map((d) => d.productoId);
    if (!nuevos.length) return;
    nuevos.forEach((id) => omitidosPorOtraMitad.current.add(id));
    setCostosOmitidos((prev) => new Set([...prev, ...nuevos]));
  }, [impacto]);
  const toggleActivar = toggleEnSet(setActivarIds);

  const conDescuentoDistinto = impacto.filter((d) => d.descDistinto);
  /* Lo que viaja: el costo que cambió y está tildado. Con el descuento trasladado viaja
   * el papel entero (su lista y su descuento) y «cambió» es neto contra neto: si el neto es
   * el mismo que ya tenía el producto, no viaja nada (antes viajaba el costo viejo con el
   * descuento nuevo, que sobre un costo ya neto descontaba dos veces). */
  const costosAActualizar = impacto
    .filter((d) => d.difRelevante && !omitido(d))
    .map((d) => ({ ...d, descuentoNuevo: d.traslada ? d.d1Trasladado : undefined }));
  const aActivar = cambiablesActivo.filter((d) => activarIds.has(d.productoId));
  /* Los saltos confirmados: destildados por defecto — el punto es que alguien lo mire. */
  const [saltosOk, setSaltosOk] = useState(() => new Set());
  const toggleSalto = toggleEnSet(setSaltosOk);
  /* Al peso, el salto se aprueba solo únicamente si tiene explicación: el costo anterior era el $/kg
   * guardado como si fuera la unidad (`saltoExplicado`). Cualquier otro salto pide el tilde (28/11/2026:
   * una factura mal tomada como «al peso» pasaba +314 % sin que nadie lo confirmara). */
  const saltosSinConfirmar = costosAActualizar.filter((d) => d.salto && d.difRelevante && !omitido(d) && !d.saltoExplicado && !saltosOk.has(d.productoId));
  const confirmarSaltos = costosAActualizar.filter((d) => d.salto && (d.saltoExplicado || saltosOk.has(d.productoId))).map((d) => d.productoId);
  // En B o C el costo SUBE lo que era el IVA, y es lo correcto: ese IVA no se recupera.
  const hayAvisoIva = discriminaIva && diferencias.some((d) => d.pareceIva && !omitido(d));

  /*
   * LA VENTA POR BULTO CERRADO (0243, 24/11/2026): si cambió el bulto, las
   * listas que vendían el bulto viejo (la mayorista vende la bolsa de 30 kg:
   * «unidades» = 30) pasan al nuevo. Tildadas de entrada; se destilda la que
   * tiene que seguir como estaba (si todavía quedan bolsas viejas). Los
   * paquetes fraccionados no se tocan: su costo sale del kilo.
   */
  const [ventasQueSiguen, setVentasQueSiguen] = useState(() => new Set());
  const toggleVenta = toggleEnSet(setVentasQueSiguen);
  const bultosCambiados = impacto.filter((d) => d.bultoCambio).map((d) => ({
    d,
    listas: (d.entry?.cantidad || 0) > 1
      ? (d.prod.listas || []).filter((l) => Math.abs(Number(l.unidades) - d.entry.cantidad) < 0.0005)
      : [],
  }));
  const payloadVentaPorBulto = bultosCambiados
    .map(({ d, listas }) => ({ productoId: d.productoId, listas: listas.filter((l) => !ventasQueSiguen.has(`${d.productoId}:${l.listaId}`)).map((l) => l.listaId) }))
    .filter((v) => v.listas.length);

  /*
   * LO QUE VIAJA COMO "ACTUALIZAR COSTOS", armado UNA vez: lo usan el registro
   * y la proyección de la góndola. Si fueran dos armados, la pantalla podría
   * proyectar una cosa y grabar otra.
   */
  const payloadCostos = costosAActualizar.map((d) => ({
    productoId: d.productoId, costo: d.costoBultoFacturado, cantidad: d.bultoFacturado,
    descuentoPapel: Math.round(d.descFactura * 100) / 100,
    ...(d.descuentoNuevo != null ? { descuento: d.descuentoNuevo } : {}),
  }));

  /*
   * EL PRECIO DE GÓNDOLA PROYECTADO LO CALCULA EL SERVIDOR (26/9/2026).
   *
   * Acá había una copia de la cuenta y erraba justo donde se mueve la plata:
   * sin el IVA (con "% sin factura" o en precio final daba hasta un 21% de
   * más), mostraba moverse a precios FIJOS que en la caja no se mueven,
   * deducía el margen del precio ya redondeado y usaba el redondeo general en
   * vez del del producto. Ahora la API reproduce lo que el registro va a hacer
   * y deriva el precio con la misma función que la caja: lo que se ve acá es,
   * al centavo, lo que la caja va a cobrar. Mientras se recalcula dice
   * "calculando…" — nunca un número viejo.
   */
  const cuerpoProyeccion = impacto.length && provId ? {
    proveedorId: parseInt(provId, 10),
    // Solo lo que INGRESA mercadería crea el formato que falte.
    recepcion: !esConversion && !esNotaCredito && ingresaMercaderia,
    items: esConversion ? [] : items
      .filter((it) => it.productoId)
      .map((it) => ({ productoId: parseInt(it.productoId, 10), costoUnitario: calcRow(it).costoUnitario })),
    actualizarCostos: payloadCostos,
    activarProveedor: aActivar.map((d) => d.productoId),
  } : null;
  const firmaProyeccion = cuerpoProyeccion ? JSON.stringify(cuerpoProyeccion) : '';
  const [proyeccion, setProyeccion] = useState({ firma: '', porId: new Map(), error: '' });
  useEffect(() => {
    if (!firmaProyeccion) return undefined;
    let vigente = true;
    const t = setTimeout(async () => {
      try {
        const r = await store.proyectarPrecios(JSON.parse(firmaProyeccion));
        if (vigente) setProyeccion({ firma: firmaProyeccion, porId: new Map((r || []).map((x) => [x.productoId, x])), error: '' });
      } catch (e) {
        if (vigente) setProyeccion({ firma: firmaProyeccion, porId: new Map(), error: e?.data?.message || 'No se pudo calcular.' });
      }
    }, 350);
    return () => { vigente = false; clearTimeout(t); };
  }, [firmaProyeccion, store]);
  const proyeccionAlDia = proyeccion.firma === firmaProyeccion;

  /* "REGISTRAR" SE TOMA UNA VEZ (26/9/2026): el botón no se bloqueaba mientras
   * esperaba, y un doble clic mandaba el comprobante dos veces. */
  const [registrando, setRegistrando] = useState(false);
  const registrandoRef = useRef(false);
  /*
   * EL SALTO DE COSTO SIN CONFIRMAR (5/11/2026): el aviso solo salía como un
   * cartel abajo de todo, tapado por la ventana, y al dueño no lo dejaba seguir
   * sin poder leer por qué. Ahora queda escrito arriba del paso 2 y la pantalla
   * baja sola hasta «Impacto en precios», donde se confirma o se corrige.
   */
  const impactoRef = useRef(null);
  const irAImpacto = () => setTimeout(() => impactoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  /*
   * AGREGAR A MANO CON LA LECTURA DE LA IA (26/11/2026, pedido del dueño): lo
   * que la IA no leyó del papel. El botón está arriba de la tabla de la lectura
   * (el de abajo quedaba tras todos los renglones); el renglón va en «Agregados
   * a mano» y la pantalla baja sola hasta su buscador.
   */
  const aManoRef = useRef(null);
  const agregarAMano = () => {
    addItem();
    setTimeout(() => {
      const filas = aManoRef.current?.querySelectorAll(`.${s.renglon}`);
      const nueva = filas?.[filas.length - 1];
      nueva?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      nueva?.querySelector('input')?.focus({ preventScroll: true });
    }, 50);
  };
  const nombresSalto = saltosSinConfirmar.map((d) => d.nombre).join(', ');
  const frenarPorSalto = () => {
    toast(`Confirmá el costo de ${nombresSalto} en «Impacto en precios» (el aviso en rojo).`, 'err');
    setPaso(2);
    irAImpacto();
  };
  const guardar = async () => {
    if (registrandoRef.current) return;
    registrandoRef.current = true;
    setRegistrando(true);
    try {
      await guardarUnaVez();
    } finally {
      registrandoRef.current = false;
      setRegistrando(false);
    }
  };
  const guardarUnaVez = async () => {
    if (venc && fecha && venc < fecha) { toast('El vencimiento del pago no puede ser anterior a la fecha del comprobante.', 'err'); return; }
    if (saltosSinConfirmar.length) { frenarPorSalto(); return; }
    if (mezclaYaEntraron) { frenarPorMezcla(); return; }
    if (erroresLlegada.length) { toast(erroresLlegada[0], 'err'); setPaso(2); return; }
    if (cubreNota.length && devuelveMercaderia) {
      toast('Una nota de crédito por lo que faltó no saca stock (nunca entró): destildá «Esta nota devuelve mercadería».', 'err');
      return;
    }
    const parsed = items
      .filter((it) => it.productoId && Number(it.bultos) > 0 && tamDelModo(it) > 0)
      .map((it) => {
        const r = calcRow(it);
        return {
          // La compra ingresa siempre el producto BASE: las presentaciones son
          // producción del fraccionamiento, no algo que un proveedor entregue.
          // El stock recibe los kg (o unidades) TOTALES; el costo viaja unitario.
          productoId: parseInt(it.productoId, 10), presentacionId: null,
          cantidad: r.cantidadTotal, costoUnitario: r.costoUnitario, descuento: it.descuento, iva: it.iva,
          // El código del papel viaja para que el guardado APRENDA el mapeo
          // (proveedor, código) → producto. Vacío si el ítem se cargó a mano.
          codigoProveedor: it.codigoProveedor || undefined,
          descripcionPapel: it.descripcionPapel || undefined,
          guardarCodigo: it.guardarCodigo || undefined,
          // Cómo vino (0161): el detalle lo muestra en bultos (o displays, 0203), como la factura. Suelto, ninguno.
          porBulto: (it.modo || 'bulto') === 'bulto' ? Number(it.porBulto) || undefined : undefined,
          porDisplay: it.modo === 'display' ? Number(it.porDisplay) || undefined : undefined,
          // Al peso (0250): los kg del papel, para que el kilo de Coffit salga del peso real.
          kgPapel: it.modo === 'peso' ? Number(it.bultos) || undefined : Number(it.kgPapel) > 0 ? Number(it.kgPapel) : undefined,
          paraCafeteria: deCoffit(it) || undefined,
        };
      });
    if (!parsed.length) { toast('Agregá al menos un ítem completo: cantidad y, si va por bultos, el tamaño del bulto.', 'err'); return; }

    /*
     * La nota tiene que decir a qué factura pertenece. No se elige sola: si
     * quedara vacío por defecto, la nota volvería a flotar en la cuenta del
     * proveedor y la factura seguiría ofreciendo su importe entero. Que no
     * corresponda a ninguna es una decisión válida, pero explícita.
     */
    if (esNota && !refId) {
      toast(`Elegí a qué factura ajusta esta ${tipo === 'nota_credito' ? 'nota de crédito' : 'nota de débito'}.`, 'err');
      setPaso(3);
      return;
    }

    // No se puede pagar más de lo que dice la factura: sería inventar plata.
    if (generaDeuda && saldoFinal < -0.009) {
      toast(`Estás pagando ${money(Math.abs(saldoFinal))} más de lo que dice el comprobante.`, 'err');
      return;
    }
    if (totalEcheqs - saldoFinal > 0.009) {
      toast(`Los echeqs suman ${money(totalEcheqs)} y el saldo en cuenta corriente es ${money(saldoFinal)}.`, 'err');
      return;
    }
    /* Las cuotas del compromiso tienen que cubrir EXACTO lo que queda en cuenta
     * corriente fuera de los echeqs — misma validación que la API, avisada acá. */
    const compFilas = (esDiferido && genComp && saldoCuotas > 0.009)
      ? cuotasComp.filter((k) => Number(k.importe) > 0 && k.fechaVenc)
      : [];
    if (compFilas.length) {
      const sumaK = r2(compFilas.reduce((a, k) => a + Number(k.importe), 0));
      if (Math.abs(sumaK - saldoCuotas) > 0.009) {
        toast(`Las cuotas del compromiso suman ${money(sumaK)} y lo que queda en cuenta corriente${totalEcheqs ? ' fuera de los echeqs' : ''} es ${money(saldoCuotas)}.`, 'err');
        return;
      }
    }
    const echeqs = Object.entries(echeqsUsados)
      .map(([id, v]) => ({ echeqId: Number(id), importe: r2(v) }))
      .filter((x) => x.importe > 0.009);
    const tomarPagos = generaDeuda
      ? Object.entries(tomados)
        .map(([pagoId, v]) => ({ pagoId: Number(pagoId), importe: r2(v) }))
        .filter((x) => x.importe > 0.009)
      : [];

    /*
     * LA CONVERSIÓN VIAJA POR SU ENDPOINT (26/8): el remito PASA A SER la
     * factura. Los renglones van por `itemId` y solo con lo que el papel puede
     * traer distinto (costo, descuento, IVA) — producto y cantidad los tiene
     * el remito y la API no deja tocarlos. El stock no se vuelve a mover.
     */
    if (esConversion) {
      const res = await store.facturarRemito(remito.id, {
        letra, puntoVenta, numero, fecha, fechaCarga,
        vencimientoPago: venc || null,
        observaciones: obs.trim(),
        cae: lectura?.cae || caeIa || undefined,
        lecturaId: lectura?.id,
        bonificacion: Number(bonifPct) || 0,
        bonificacionImporte: bonifImporte,
        percepciones: percCalculadas
          .filter((p) => p.aplicar && p.importe > 0.009)
          .map((p) => ({ nombre: p.nombre, alicuota: Number(p.alicuota) || 0, base: p.base, importe: r2(p.importe), tipo: p.tipo || '' })),
        actualizarCostos: payloadCostos,
        activarProveedor: aActivar.map((d) => d.productoId),
        confirmarSaltos,
        tomarPagos,
        pagoContado: ahora > 0
          ? {
            importe: r2(ahora),
            medio: medioPago,
            ...cuentaDelPago(cuentaPago),
            cajaSesionId: origenPago ? Number(origenPago) : undefined,
            referencia: refPago.trim() || undefined,
          }
          : undefined,
        compromisos: compFilas.length
          ? compFilas.map((k) => ({ importe: r2(k.importe), fechaVenc: k.fechaVenc }))
          : undefined,
        echeqs: echeqs.length ? echeqs : undefined,
        items: items.filter((it) => it.itemId).map((it) => {
          const r = calcRow(it);
          return { itemId: it.itemId, costoUnitario: r.costoUnitario, descuento: it.descuento, iva: it.iva };
        }),
      });
      if (!res.ok) { toast(res.error || 'No se pudo facturar el remito.', 'err'); return; }
      toast(`Remito facturado: pasó a ser la factura ${letra} ${puntoVenta}-${numero || remito.id}. El stock no se movió.`, 'ok');
      if (res.mezcla) openModal('mezclaCompra', { mezcla: res.mezcla }); else closeModal();
      return;
    }

    const res = await store.crearComprobante({
      tipo, letra, puntoVenta, numero, fecha, fechaCarga, proveedorId: parseInt(provId, 10),
      // Sale del TIPO, no de un tilde: factura, liquidación y remito ingresan
      // mercadería siempre (ver TIPOS_CON_RECEPCION).
      sucursalId: sucId ? parseInt(sucId, 10) : null,
      condicionPago,
      // En factura/liquidacion/remito sale del TIPO (entra siempre); en una NC es
      // la decision de quien carga el papel: `recepcion` ahi significa "esta NC
      // devuelve mercaderia" y la API la usa para SACAR stock.
      recepcion: esNotaCredito ? devuelveMercaderia : ingresaMercaderia,
      vencimientoPago: venc || null,
      observaciones: [obs.trim(), sinStockPorMitades ? notaSinStock(etiquetaOtraMitad) : ''].filter(Boolean).join(' · '),
      items: parsed,
      // De la bandeja: el CAE del QR (o el leído del PDF, si el QR no se pudo)
      // y la lectura que este comprobante cierra en la misma transacción.
      cae: lectura?.cae || caeIa || undefined,
      lecturaId: lectura?.id,
      // La factura que esta nota ajusta ('0' = el usuario dijo que no corresponde).
      refComprobanteId: esNota && refId && refId !== '0' ? Number(refId) : undefined,
      // El pie del papel: el descuento general y las percepciones que vinieron.
      bonificacion: Number(bonifPct) || 0,
      bonificacionImporte: bonifImporte,
      percepciones: percCalculadas
        .filter((p) => p.aplicar && p.importe > 0.009)
        .map((p) => ({ nombre: p.nombre, alicuota: Number(p.alicuota) || 0, base: p.base, importe: r2(p.importe), tipo: p.tipo || '' })),
      renglonesPrueba: renglonesPrueba.length ? renglonesPrueba : undefined,
      // Costo del bulto y tamaño del bulto viajan JUNTOS: son un solo hecho
      // ("la bolsa de 20 kg sale $40.000") y por separado el $/kg mentiría.
      actualizarCostos: payloadCostos,
      ventaPorBulto: payloadVentaPorBulto.length ? payloadVentaPorBulto : undefined,
      fletes: permiteRecepcion && fletesTildados.length ? fletesTildados : undefined,
      // Lo que llegó distinto del papel y las diferencias pendientes que este papel cubre (0248).
      llegaron: llegada.hay && resultadoLlegada?.llegaron.length ? resultadoLlegada.llegaron : undefined,
      otraMitadId: llegada.hay && otraLlegada && resultadoLlegada?.llegaron.length ? otraLlegada.id : undefined,
      cubreDiferencias: [...cubreLlegada, ...cubreNota].map(({ diferenciaId, cantidad }) => ({ diferenciaId, cantidad })),
      activarProveedor: aActivar.map((d) => d.productoId),
      confirmarSaltos,
      /*
       * El pago viaja CON el comprobante: aplicar un pago de sucursal es parte
       * de cargar la factura, no una acción suelta en otra pantalla.
       */
      tomarPagos,
      pagoContado: generaDeuda && ahora > 0
        ? {
          importe: r2(ahora),
          medio: medioPago,
          ...cuentaDelPago(cuentaPago),
          cajaSesionId: origenPago ? Number(origenPago) : undefined,
          referencia: refPago.trim() || undefined,
        }
        : undefined,
      // El compromiso (0068): la promesa del diferido, en cuotas que cubren
      // el saldo. Si el proveedor cobra con echeq, la API crea también el
      // echeq pendiente de confirmar en la cartera (0204).
      compromisos: compFilas.length
        ? compFilas.map((k) => ({ importe: r2(k.importe), fechaVenc: k.fechaVenc }))
        : undefined,
      // Los echeqs ya hechos que cubren parte del saldo (0205).
      echeqs: echeqs.length ? echeqs : undefined,
    });
    if (!res.ok) { toast(res.error || 'No se pudo registrar el comprobante.', 'err'); return; }

    const partes = [];
    if (costosAActualizar.length) partes.push(`${costosAActualizar.length} costo(s)`);
    if (aActivar.length) partes.push(`${aActivar.length} activo(s)`);
    if (tomarPagos.length) partes.push(`${tomarPagos.length} pago(s) de sucursal aplicado(s)`);
    if (permiteRecepcion && fletesTildados.length) partes.push(`${fletesTildados.length} flete(s) vinculado(s)`);
    if (echeqs.length) partes.push(`${echeqs.length} echeq(s) imputado(s)`);
    if (ahora > 0) partes.push(`${money(ahora)} pagados`);
    toast(partes.length ? `Comprobante registrado · ${partes.join(' · ')}.` : 'Comprobante registrado.', 'ok');
    if (res.mezcla) openModal('mezclaCompra', { mezcla: res.mezcla }); else closeModal();
  };

  /** Renglones completos: producto + cantidad (+ tamaño del bulto si va por bultos). */
  const itemsValidos = items.filter((it) => it.productoId && Number(it.bultos) > 0 && tamDelModo(it) > 0).length;

  const frenarPorMezcla = () => toast(
    'Este papel tiene hormas al peso que ya entraron y otros renglones que entran ahora. El stock entra por comprobante: '
    + 'o es todo de hormas que ya entraron (no suma nada), o destildá «ya entraron» y suma todo.', 'err',
  );
  const continuar = () => {
    if (paso === 1) {
      if (!tipo) { toast('Elegí el tipo de comprobante.', 'err'); return; }
      if (!parseInt(provId, 10)) { toast('Elegí el proveedor del comprobante.', 'err'); return; }
      if (pideNumero && !(parseInt(numero, 10) > 0)) { toast('Poné el número del comprobante, el que figura en el papel.', 'err'); return; }
      // Hasta 8 cifras, como ARCA: con el punto de venta pegado la base lo rechazaba sin explicar (1/10/2026).
      if (String(numero).trim() && Number(numero) > 99999999) { toast('El número tiene hasta 8 cifras, sin el punto de venta: en 0885-18518519 el punto de venta es 0885 y el número 18518519.', 'err'); return; }
      if (esPapelFiscal && provSel && !letrasPermitidas.includes(letra)) {
        toast(`${provSel.nombre} figura como ${CONDICION_TEXTO[provSel.condicionIva] ?? 'otra condición'}: emite factura ${letrasPermitidas.join(' o ')}, no ${letra}. Si el papel dice ${letra}, corregí su condición frente al IVA en la ficha del proveedor.`, 'err');
        return;
      }
      if (fecha && fecha > isoDate(new Date(Date.now() + 36 * 3600 * 1000))) { toast('La fecha del comprobante es futura: revisá el día y el año del papel.', 'err'); return; }
      /*
       * La sucursal pasó a ser OBLIGATORIA en estos tipos desde que la
       * mercadería entra siempre: antes se podía registrar sin ella dejando el
       * tilde vacío. La API la exige (`Indicá la sucursal de recepción.`), así
       * que sin este corte el aviso llegaba recién al confirmar, con los ítems
       * ya cargados y el pago ya elegido.
       */
      if ((permiteRecepcion || (esNotaCredito && devuelveMercaderia)) && !parseInt(sucId, 10)) {
        toast(esNotaCredito
          ? 'Elegí de qué sucursal sale la mercadería devuelta.'
          : 'Elegí a qué sucursal entra la mercadería.', 'err');
        return;
      }
      setPaso(2);
    } else if (paso === 2) {
      if (!itemsValidos) { toast('Agregá al menos un ítem completo: cantidad y, si va por bultos, el tamaño del bulto.', 'err'); return; }
      if (saltosSinConfirmar.length) { frenarPorSalto(); return; }
      if (mezclaYaEntraron) { frenarPorMezcla(); return; }
      setPaso(3);
    }
  };

  /*
   * LOS CASILLEROS DE UN RENGLÓN DEL ALTA, en piezas: los usan la fila completa
   * (lo agregado a mano, o todo cuando no hay lectura de la IA) y la tabla de
   * la lectura de la IA (`campos` y `detalle`, 24/11/2026), que los acomoda a
   * su manera. Una sola definición de cada regla.
   */
  const inputCantidad = (it, i) => (
    <input
      type="number" min="0" step="any" value={it.bultos} aria-label="Cantidad"
      disabled={esConversion}
      title={esConversion
        ? 'La cantidad es la del remito: es lo que entró al depósito'
        : { unidad: 'Cuántas unidades sueltas llegaron', display: 'Cuántos displays llegaron', peso: 'Cuántos kg dice el papel' }[it.modo] ?? 'Cuántos bultos llegaron'}
      onChange={(e) => setItem(i, { bultos: e.target.value })}
    />
  );
  /* El modo suelto es SOLO de los enteros (el dueño, 25/8): en el granel el
   * bulto es la bolsa y su tamaño ya es editable por entrega. En la conversión
   * tampoco se elige: la cantidad ya está clavada. */
  const selectModo = (it, i, prod) => (prod?.tipo === 'entero' && !esConversion ? (
    <select
      value={it.modo || 'bulto'} aria-label="Cómo vino"
      title="¿La entrega vino en bultos cerrados, en displays o suelta, sin completar el bulto?"
      onChange={(e) => cambiarModo(i, e.target.value)}
    >
      <option value="bulto">bultos</option>
      {/* Solo si el formato de este proveedor declara el display (0203). */}
      {Number(it.porDisplay) > 0 && <option value="display">displays</option>}
      <option value="unidad">u. sueltas</option>
      <option value="peso">kg (al peso)</option>
    </select>
  ) : null);
  const inputCosto = (it, i) => (
    <input
      type="number" min="0" step="any" value={it.costoBulto} aria-label="Costo"
      title={`Costo ${{ unidad: 'por unidad', display: 'del display', peso: 'por kg' }[it.modo] ?? 'del bulto'}, como figura en la factura`}
      onChange={(e) => setItem(i, { costoBulto: e.target.value, costoAuto: false })}
    />
  );
  /* EL TAMAÑO DEL BULTO DE ESTA ENTREGA (24/11/2026, pedido del dueño: la avena
   * venía en bolsa de 30 kg y llegó de 20). Si cambia, al registrar cambian el
   * formato de compra (con su costo) y la venta por bulto cerrado: ver
   * «Cambió el tamaño del bulto» en Impacto en precios. */
  const formatoDe = (prod) => (prod?.formatosCompra || []).find((e) => e.proveedorId === parseInt(provId, 10)) || null;
  const inputPorBulto = (it, i, prod) => (
    <input
      type="number" min="0" step="any" value={it.porBulto} disabled={esConversion}
      aria-label={`${unidadDe(prod) === 'kg' ? 'Kilos' : 'Unidades'} por bulto`}
      title="Lo que trae el bulto de esta entrega. Si cambió, al registrar cambia el formato de compra junto con el costo."
      onChange={(e) => setItem(i, { porBulto: e.target.value })}
    />
  );
  /** «era 30»: el bulto de esta entrega no es el del formato. */
  const bultoAntes = (it, prod) => {
    const antes = Number(formatoDe(prod)?.cantidad) || 0;
    return it.modo !== 'unidad' && it.modo !== 'display' && antes > 0 && Math.abs((Number(it.porBulto) || 0) - antes) > 0.0005 ? antes : null;
  };
  const inputDescuento = (it, i) => (
    <input type="number" min="0" step="any" value={it.descuento} aria-label="Descuento %" onChange={(e) => setItem(i, { descuento: e.target.value })} />
  );
  const campoIva = (it, i) => (discriminaIva ? (
    <select value={String(Number(it.iva) || 0)} aria-label="IVA" onChange={(e) => setItem(i, { iva: e.target.value })}>
      {ALICUOTAS.map((a) => <option key={a} value={String(a)}>{String(a).replace('.', ',')}%</option>)}
    </select>
  ) : (
    <span className={s.muted} title="Esta letra no discrimina IVA: el precio del papel ya lo incluye">incl.</span>
  ));
  /* El tilde de Coffit se ve siempre; se bloquea cuando lo decide otra cosa. */
  const marcaCoffit = (it, i, prod) => {
    const marcado = deCoffit(it);
    const motivo = esConversion ? 'marcado al cargar el remito'
      : prod.soloCafeteria ? 'uso exclusivo (ficha)'
        : heredaDeRef(it) ? 'era de Coffit en la factura que ajusta'
          : todoCoffit ? 'todo el comprobante' : '';
    return (
      <label
        style={{
          display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 2,
          cursor: motivo ? 'default' : 'pointer',
          color: marcado ? 'var(--crm-color-primary, #2e7d32)' : 'var(--crm-color-text-secondary)',
        }}
        title={motivo ? `Para Coffit: ${motivo}` : 'Este renglón se le carga a Coffit'}
      >
        <input type="checkbox" checked={marcado} disabled={!!motivo} onChange={(e) => setItem(i, { paraCafeteria: e.target.checked })} />
        <span>Para Coffit{motivo ? <span className={s.muted}> · {motivo}</span> : null}</span>
      </label>
    );
  };

  /**
   * LOS KILOS DEL PAPEL (16/12/2026, caso Paladini: «3 lomos L'Abratto, 3,700 kg»). Una pieza
   * que pesa distinto cada vez (fiambre, horma) se compra por unidad pero se cobra por kilo:
   * sin los kilos, Coffit dividía el precio de UNA pieza por el peso de las TRES y el kilo
   * daba $5.409 en vez de $16.228. Se ofrece en los renglones de Coffit o si la IA los leyó.
   */
  const campoKgPapel = (it, i, prod) => {
    if (!prod || prod.tipo === 'granel' || it.modo === 'peso') return null;
    if (!deCoffit(it) && !(Number(it.kgPapel) > 0)) return null;
    const r = calcRow(it);
    const kg = kilosDelPapel(it.kgPapel, r.cantidadTotal);
    const enGramos = kg > 0 && kg !== Number(it.kgPapel);
    const porPieza = kg > 0 && r.cantidadTotal > 0 ? kg / r.cantidadTotal : 0;
    return (
      <label className={s.iaCampo} title="Si el papel trae una columna de kilos (fiambres, hormas): con ella Coffit saca el costo del kilo real">
        <span>Kilos del papel</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <input
            type="number" min="0" step="any" value={it.kgPapel ?? ''} placeholder="si los dice" aria-label="Kilos del papel"
            style={{ width: 90 }} onChange={(e) => setItem(i, { kgPapel: e.target.value })}
          />
          {porPieza > 0 && (
            <span className={s.muted}>
              {enGramos && <strong>Son gramos: se toman {num(kg, 3)} kg · </strong>}
              {num(porPieza, 3)} kg c/u · {money((r.costoUnitario * (1 - (Number(it.descuento) || 0) / 100)) / porPieza)}/kg sin IVA
            </span>
          )}
        </span>
      </label>
    );
  };

  /** Cantidad y costo en la tabla de la lectura de la IA, con la cuenta hecha debajo (lo que entra al stock y el $/u). */
  const camposDeLectura = (it) => {
    const i = items.indexOf(it);
    const prod = store.getProducto(parseInt(it.productoId, 10));
    const r = calcRow(it);
    const u = unidadDe(prod);
    const antes = bultoAntes(it, prod);
    const como = it.modo === 'peso' ? 'kg al peso' : it.modo === 'unidad' ? 'sueltas' : it.modo === 'display' ? `displays × ${it.porDisplay || '—'}`
      : `bultos × ${it.porBulto || '—'}${antes != null ? ` (era ${num(antes, 3)})` : ''}`;
    return (
      <>
        <div>
          {inputCantidad(it, i)}
          <div className={s.iaSub} style={{ textAlign: 'right' }}>{como} = {num(r.cantidadTotal, 3)} {u}</div>
        </div>
        <div>
          {inputCosto(it, i)}
          <div className={s.iaSub} style={{ textAlign: 'right' }}>{money(r.costoUnitario)}/{u.replace('.', '')}</div>
        </div>
      </>
    );
  };
  /**
   * EL BULTO EN LA FILA DE LA LECTURA: si cambió, lo dice; si es granel y el
   * papel dice otro peso («Avena x 20 kgs» con el formato en 30 kg), lo
   * ofrece con un clic.
   */
  const avisoDeBulto = (x, it) => {
    const i = items.indexOf(it);
    const prod = store.getProducto(parseInt(it.productoId, 10));
    if (prod && it.modo === 'peso') return controlesAlPeso(it, i);
    if (!prod || it.modo === 'unidad' || it.modo === 'display') return null;
    const u = unidadDe(prod);
    const antes = bultoAntes(it, prod);
    if (antes != null) {
      return <>Bulto nuevo: {num(Number(it.porBulto), 3)} {u} (era {num(antes, 3)}): cambia el formato al registrar</>;
    }
    const peso = prod.tipo === 'granel' ? pesoDe(x.descripcion) : null;
    const kg = peso?.unidad === 'g' ? peso.valor / 1000 : null;
    if (kg == null || Math.abs(kg - (Number(it.porBulto) || 0)) < 0.0005) return null;
    return (
      <>
        El papel dice {num(kg, 3)} kg y el bulto es de {num(Number(it.porBulto) || 0, 3)} kg
        <button type="button" className={s.iaBoton} onClick={() => setItem(i, { porBulto: String(kg) })}>Usar {num(kg, 3)} kg</button>
      </>
    );
  };
  /**
   * AL PESO, A LA VISTA: los kg de cada unidad, si ya entraron (no suma stock)
   * o cuántas llegaron, y lo que queda por unidad y por kg.
   */
  const controlesAlPeso = (it, i) => {
    const kg = Number(it.bultos) || 0;
    const kgU = Number(it.kgPorUnidad) || 0;
    const r = calcRow(it);
    /* 28/11/2026: el $/kg a la vista es el del papel (con el descuento del renglón), no el
     * costo por unidad ÷ el peso del nombre: si las hormas pesan otra cosa, ese mentía. */
    const desc = Number(it.descuento) || 0;
    const precioKg = Number(it.costoBulto) || 0;
    const unidades = unidadesAlPeso(it);
    /* Las hormas tienen que cerrar con los kilos: 5 de 3,5 kg son 17,5, no los 14,97 del papel. */
    const pesoReal = unidades > 0 ? kg / unidades : 0;
    const noCierra = !it.yaEntraron && kgU > 0 && pesoReal > 0 && Math.abs(pesoReal / kgU - 1) > 0.12;
    return (
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <span>Al peso: {num(kg, 3)} kg, unidad de</span>
        <input
          type="number" min="0" step="any" value={it.kgPorUnidad ?? ''} aria-label="Kilos por unidad" style={{ width: 64 }}
          title="Lo que pesa una unidad (sale del nombre del producto)"
          onChange={(e) => setItem(i, { kgPorUnidad: e.target.value })}
        />
        <span>kg ·</span>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
          <input type="checkbox" checked={!!it.yaEntraron} onChange={(e) => setItem(i, { yaEntraron: e.target.checked, unidadesPeso: '' })} />
          <span>ya entraron (vinieron a $0 en otra factura)</span>
        </label>
        {!it.yaEntraron && kgU > 0 && (
          <>
            <span>· llegaron</span>
            <input
              type="number" min="1" step="1" value={it.unidadesPeso || String(unidadesSugeridas(kg, kgU) || '')}
              aria-label="Unidades que llegaron" style={{ width: 56 }}
              onChange={(e) => setItem(i, { unidadesPeso: e.target.value })}
            />
            <span>u.</span>
          </>
        )}
        {kgU > 0 && r.costoUnitario > 0 && (
          <span>
            → <strong>{money(r.costoUnitario * (1 - desc / 100))}</strong> por unidad
            {' '}({money(precioKg * (1 - desc / 100))}/kg{desc > 0 ? `, con el ${num(desc, 1)} % de descuento` : ''})
            {it.yaEntraron ? ' · no suma stock' : ''}
          </span>
        )}
        {noCierra && (
          <strong style={{ color: 'var(--crm-color-danger)' }}>
            {num(unidades, 0)} de {num(kgU, 3)} kg son {num(unidades * kgU, 2)} kg y el papel dice {num(kg, 2)} kg
            {' '}(serían {unidadesSugeridas(kg, kgU)}). Revisá cuántas llegaron.
          </strong>
        )}
        {!(kgU > 0) && <strong style={{ color: 'var(--crm-color-danger)' }}>Poné cuántos kg pesa una unidad</strong>}
      </span>
    );
  };
  /** Lo que se toca poco, en el detalle de la fila de la lectura: cómo vino, el bulto, descuento, IVA y Coffit. */
  const detalleDeLectura = (it) => {
    const i = items.indexOf(it);
    const prod = store.getProducto(parseInt(it.productoId, 10));
    const modo = selectModo(it, i, prod);
    return (
      <>
        {modo && <label className={s.iaCampo}><span>Vino en</span>{modo}</label>}
        {it.modo !== 'unidad' && it.modo !== 'display' && it.modo !== 'peso' && (
          <label className={s.iaCampo}><span>{unidadDe(prod) === 'kg' ? 'Kilos' : 'Unidades'} por bulto</span>{inputPorBulto(it, i, prod)}</label>
        )}
        <label className={s.iaCampo}><span>Descuento %</span>{inputDescuento(it, i)}</label>
        <label className={s.iaCampo}><span>IVA</span>{campoIva(it, i)}</label>
        {marcaCoffit(it, i, prod)}
        {campoKgPapel(it, i, prod)}
      </>
    );
  };

  /**
   * LA FILA COMPLETA DEL ALTA (producto, cantidad, bulto, costo, descuento, IVA
   * y subtotal): lo agregado a mano, o todo cuando no hay lectura de la IA.
   */
  const filaDeItem = (it, i) => {
    const prod = it.productoId ? store.getProducto(parseInt(it.productoId, 10)) : null;
    const r = calcRow(it);
    const activo = prod ? store.formatoActivo(prod) : null;
    const pid = parseInt(provId, 10);
    const u = unidadDe(prod);
    return (
      <div key={i} className={s.renglon} style={{ '--renglon-cols': COLS_RENGLON, marginBottom: 8, alignItems: 'start' }}>
        {prod ? (
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{prod.nombre}</span>
              {/* En la conversión el producto está clavado: es el que entró. */}
              {!esConversion && (
                <button
                  type="button" className={s['pres-remove']} title="Cambiar producto"
                  onClick={() => setItem(i, { productoId: '', costoBulto: '', costoAuto: true, modo: 'bulto' })}
                >×</button>
              )}
            </div>
            <div className={s.hint} style={{ margin: 0 }}>
              {activo?.proveedorId === pid
                ? 'activo con este proveedor'
                : `activo: ${store.getProveedor(activo?.proveedorId)?.nombre || 'sin activo'}`}
            </div>
            {/* La cuenta a la vista: total que entra al stock y $/kg real. */}
            {r.cantidadTotal > 0 && (
              <div className={s.hint} style={{ margin: 0 }}>
                <strong>{num(r.cantidadTotal, 3)} {u}</strong>
                {r.costoUnitario > 0 && <> · <strong>{money(r.costoUnitario)}/{u.replace('.', '')}</strong></>}
              </div>
            )}
            {marcaCoffit(it, i, prod)}
            {campoKgPapel(it, i, prod)}
          </div>
        ) : (
          <BuscadorProducto
            candidatos={candidatos}
            proveedorNombre={provElegido?.nombre || 'este proveedor'}
            onElegir={(p) => onProducto(i, p)}
            autoFocus={i > 0}
          />
        )}
        <div data-r={{ unidad: 'Unidades', display: 'Displays', peso: 'Kilos' }[it.modo] ?? 'Bultos'}>
          {inputCantidad(it, i)}
          {/* "1 · bultos · 12" se leía como tres números sueltos (el dueño,
              25/8): debajo va la cuenta YA HECHA, "= 12 u.", lo que entra al
              stock. El tamaño NO va dentro de la opción del select: en el
              ancho real de la columna se trunca. */}
          {selectModo(it, i, prod) && (
            <>
              <div style={{ marginTop: 2, fontSize: 12 }}>{selectModo(it, i, prod)}</div>
              {r.cantidadTotal > 0 && (
                <div className={s.hint} style={{ margin: 0, textAlign: 'center', whiteSpace: 'nowrap' }}>
                  = <strong>{num(r.cantidadTotal, 3)} u.</strong>
                </div>
              )}
            </>
          )}
        </div>
        {/* El tamaño del bulto es INFO, no un casillero (el dueño, 25/8): vive
            en el Formato de compra del producto y se cambia ahí. */}
        {it.modo === 'unidad' || it.modo === 'peso' ? (
          <div
            className={s.hint} data-r="Por bulto"
            style={{ margin: 0, textAlign: 'center', alignSelf: 'center' }}
            title="Vino suelto: no cambia el tamaño del bulto que tiene el proveedor"
          >—</div>
        ) : (
          <div data-r={it.modo === 'display' ? 'Por display' : 'Por bulto'} style={{ textAlign: 'center' }}>
            {prod && it.modo === 'display' && (
              <div style={{ fontWeight: 600, paddingTop: 8 }} title="El tamaño del display viene del Formato de compra del producto">{it.porDisplay || '—'}</div>
            )}
            {prod && it.modo !== 'display' && inputPorBulto(it, i, prod)}
            {prod && (
              <div className={s.hint} style={{ margin: 0 }}>
                {u}/{it.modo === 'display' ? 'display' : 'bulto'}
                {bultoAntes(it, prod) != null && <strong> · era {num(bultoAntes(it, prod), 3)}</strong>}
              </div>
            )}
          </div>
        )}
        <div data-r="Costo">
          {inputCosto(it, i)}
          {(it.modo === 'unidad' || it.modo === 'display' || it.modo === 'peso') && (
            <div className={s.hint} style={{ margin: 0, textAlign: 'center' }}>{{ display: '$/display', peso: '$/kg' }[it.modo] ?? '$/u'}</div>
          )}
        </div>
        <div data-r="Desc. %">{inputDescuento(it, i)}</div>
        <div data-r="IVA" style={discriminaIva ? undefined : { alignSelf: 'center', textAlign: 'center' }}>{campoIva(it, i)}</div>
        <div className={cx(s.mono, s.num)} data-r="Subtotal" style={{ fontWeight: 700, alignSelf: 'center' }}>{money(r.neto)}</div>
        {/* Quitar o agregar renglones cambiaría QUÉ entró — y eso ya pasó. */}
        {esConversion
          ? <span />
          : <button type="button" className={s['pres-remove']} onClick={() => delItem(i)}>×</button>}
        {/* Al peso: los kg de la unidad, si ya entraron y lo que queda por unidad, a lo ancho del renglón. */}
        {prod && it.modo === 'peso' && (
          <div className={s.hint} style={{ gridColumn: '1 / -1', margin: 0 }}>{controlesAlPeso(it, i)}</div>
        )}
      </div>
    );
  };
  /** ¿Los renglones del papel van en la tabla de la lectura? Con la lectura de la IA lista. */
  const enTarjetas = conIa && propuestaIa?.estado === 'lista' && (propuestaIa.renglones?.length ?? 0) > 0;
  const renglonesDelPapel = new Set(enTarjetas ? propuestaIa.renglones.map((x) => x.i) : []);
  /** Las filas que no están en la tabla de la lectura: todas sin IA; con IA, las agregadas a mano. */
  const filasSueltas = items.map((it, i) => ({ it, i })).filter(({ it }) => !renglonesDelPapel.has(it.renglonIa));

  const footer = paso < 3
    ? [
      paso === 1
        ? { texto: 'Cancelar', clase: 'btn-ghost', onClick: closeModal }
        : { texto: 'Volver', clase: 'btn-ghost', onClick: () => setPaso(paso - 1) },
      { texto: 'Continuar', clase: 'btn-primary', onClick: continuar },
    ]
    : [
      { texto: 'Volver', clase: 'btn-ghost', onClick: () => setPaso(2) },
      { texto: registrando ? 'Registrando…' : 'Registrar', clase: 'btn-primary', onClick: guardar, disabled: registrando },
    ];

  return (
    <>
      <ModalShell
        title={esConversion ? 'Llegó la factura — facturar el remito' : 'Nuevo comprobante de compra'}
        subtitle={`Paso ${paso} de 3 · ${PASOS_WIZARD[paso - 1]}`}
        wide
        onClose={closeModal}
        footer={footer}
      >
      <PasosWizard paso={paso} irA={setPaso} />

      {/* LA CONVERSIÓN, DICHA EN LA CARA (26/8): qué es este formulario y qué
          NO va a pasar con el stock. Es la diferencia entera con el alta. */}
      {esConversion && (
        <div className={cx(s.callout, s.info)} style={{ marginBottom: 'var(--crm-space-3)' }}>
          Esta factura nace del remito <strong>{comprobanteNro(remito)}</strong> del{' '}
          {fmtFecha(remito.fecha)} ({store.getSucursal(remito.sucursalId)?.nombre || 'sucursal'}).{' '}
          <strong>La mercadería ya ingresó con el remito y el stock no se vuelve a mover</strong>:
          acá se completa lo que dice el papel — número, precios reales, pie y pago — y el remito
          pasa a ser la factura.
        </div>
      )}

      {/* EL PAPEL, A MANO EN LOS TRES PASOS. Es lo que se mira mientras se
          tipean los renglones, así que el link tiene que estar siempre visible y
          abrir en otra pestaña — no dentro del modal, donde taparía el
          formulario que se está llenando. */}
      {lectura?.archivos?.length > 0 && (
        <div className={cx(s.callout)} style={{ marginBottom: 'var(--crm-space-3)' }}>
          <strong>Esta factura vino de la bandeja.</strong> El encabezado salió {lectura.leido ? 'del QR del papel' : 'de lo que leyó la IA'}
          {lectura.cae && <> · CAE <span className={s.mono}>{lectura.cae}</span></>}.{' '}
          {/* `window.open` con la URL blob YA BAJADA (25/8): el href crudo a la
              API recibía 401 — un link no manda el token de la sesión. */}
          {lectura.archivos.map((a, i) => (
            <a
              key={a.id}
              href="#papel"
              style={{ marginRight: 10 }}
              onClick={(e) => {
                e.preventDefault();
                store.papelFactura(a.id)
                  .then((u) => window.open(u, '_blank', 'noopener'))
                  .catch(() => {});
              }}
            >
              Ver el papel{lectura.archivos.length > 1 ? ` (${i + 1})` : ''}
            </a>
          ))}
        </div>
      )}

      {/* ==================== PASO 1 · DATOS DEL COMPROBANTE ==================== */}
      {paso === 1 && (
      <>
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label>Tipo <span className={s.req}>*</span></label>
          {/* En la conversión no hay nada que elegir: un remito solo se
              convierte en factura — es el punto del circuito. */}
          {esConversion ? (
            <input value="Factura" readOnly tabIndex={-1} />
          ) : (
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
              {/* La opción vacía queda deshabilitada: se ve mientras no se
                  eligió nada, pero no se puede volver a ella. */}
              <option value="" disabled>Elegí el tipo…</option>
              {tiposDisponibles.map((k) => <option key={k} value={k}>{TIPOS_COMPROBANTE[k].label}</option>)}
            </select>
          )}
          {esNoFiscal && (
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              Sin IVA, sin percepciones y sin CAE. Suma stock y deuda igual que una
              factura, pero <strong>no va a ningún libro</strong>.
            </div>
          )}
          {/* 0158: sus facturas van en «Facturas del mes»; la API también lo frena. */}
          {provSel?.facturaMensual && (tipo === 'factura' || esConversion) && (
            <div className={cx(s.callout, s.warn)} style={{ margin: '6px 0 0' }}>
              {provSel.nombre} junta los remitos y factura a fin de mes: sus facturas se cargan en su estado de
              cuenta › <strong>Facturas del mes</strong> (acá entrarían otra vez la mercadería y la deuda). Cada
              entrega, como remito o liquidación.
            </div>
          )}
        </div>
        <div className={s.field}>
          <label>Proveedor <span className={s.req}>*</span></label>
          {provFijo ? (
            <>
              <input value={provElegido?.nombre || '—'} readOnly tabIndex={-1} />
              <div className={s.hint} style={{ margin: '6px 0 0' }}>
                {esConversion
                  ? 'El del remito: la factura es de la misma entrega.'
                  : 'Abierto desde la ficha del proveedor: el comprobante es de él.'}
              </div>
            </>
          ) : (
            /* Solo los que traen mercadería: al plomero no se le compra stock (sus facturas van por Gastos). */
            <BuscadorProveedor proveedores={store.state.proveedores.filter((p) => p.proveeMercaderia !== false)} value={provId} onChange={onProveedor} />
          )}
        </div>
      </div>

      <div className={s.filaNumeroComprobante}>
        <div className={s.field}>
          <label>Letra</label>
          {/* La liquidación es letra X y no se elige: la A significa "discrimina
              IVA" y este comprobante no discrimina nada. */}
          {esNoFiscal ? (
            <input value="X" readOnly tabIndex={-1} />
          ) : (
            <select value={letra} onChange={(e) => setLetra(e.target.value)}>
              {[...new Set([...letrasPermitidas, letra])].map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          )}
        </div>
        <div className={s.field}>
          <label>Punto de venta</label>
          <input value={puntoVenta} onChange={(e) => setPuntoVenta(e.target.value)} placeholder="0001" />
        </div>
        <div className={s.field}>
          <label>Número {pideNumero && <span className={s.req}>*</span>}</label>
          <input type="number" min="1" max="99999999" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder={pideNumero ? 'El del papel, sin el punto de venta' : 'Opcional'} />
          {String(numero).length > 8 && <div className={s.hint} style={{ margin: '4px 0 0', color: 'var(--crm-color-danger)' }}>Hasta 8 cifras: el punto de venta va en su campo.</div>}
        </div>
        <div className={s.field}>
          <label>Fecha del comprobante</label>
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </div>
      </div>

      {/* Dos fechas distintas y las dos importan: la del papel define el
          período fiscal; la de carga dice cuándo entró de verdad al sistema. */}
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label>Fecha de carga</label>
          <input type="date" value={fechaCarga} onChange={(e) => setFechaCarga(e.target.value)} />
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            Cuándo se registra en el sistema. Por defecto hoy; cambiala si estás cargando algo atrasado.
          </div>
        </div>
        <div className={s.field}>
          <label>Días de atraso</label>
          <input value={diasAtraso === null ? '—' : `${diasAtraso} día(s)`} readOnly tabIndex={-1} />
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            Diferencia entre la fecha del comprobante y la de carga.
          </div>
        </div>
      </div>


      {(permiteRecepcion || esNotaCredito) && (
        <div className={s['form-grid']}>
          <div className={s.field}>
            {/* Obligatoria desde que el stock entra siempre: sin ella la API
                rechaza el alta. En la NC solo cuando devuelve mercadería. */}
            <label>
              {esNotaCredito ? 'Sucursal de la mercadería' : 'Sucursal de recepción'}
              {(permiteRecepcion || devuelveMercaderia) && <span className={s.req}> *</span>}
            </label>
            {/* Cambia la sucursal → cambia la bandeja de pagos que se ofrece
                en el paso 3: lo tildado hablaba de otra sucursal. */}
            {/* En la conversión no se elige: la mercadería YA entró en la
                sucursal del remito — moverla acá mentiría dos inventarios. */}
            {esConversion ? (
              <input value={store.getSucursal(parseInt(sucId, 10))?.nombre || '—'} readOnly tabIndex={-1} />
            ) : (
              <select value={sucId} onChange={(e) => { setSucId(e.target.value); setTomados({}); }}>
                {sucursalOptions(store, false)}
              </select>
            )}
          </div>
          {/*
            En factura, liquidación y remito acá había un tilde "Ingresa stock" y
            se sacó: la mercadería entra SIEMPRE, y lo único que el sistema no
            puede contestar solo es a qué depósito.
            En una NC el tilde SÍ hace falta y no puede deducirse del tipo: una
            nota de crédito a veces es una devolución y a veces solo corrige un
            precio. Hasta hoy no existía, así que la API podía descontar stock
            pero ninguna pantalla se lo pedía.
          */}
          {esNotaCredito ? (
            <label className={s['granel-toggle']} style={{ alignSelf: 'end' }}>
              <input
                type="checkbox"
                checked={devuelveMercaderia}
                onChange={(e) => setDevuelveMercaderia(e.target.checked)}
              />
              <span>
                <span className={s['t-title']}>Esta nota devuelve mercadería</span><br />
                <span className={s['t-sub']}>
                  Descuenta del stock los ítems que volvieron al proveedor. Dejalo sin tildar si la
                  nota solo corrige un precio o compensa algo que igual te quedaste.
                </span>
              </span>
            </label>
          ) : (
            <div className={s.field} style={{ alignSelf: 'end' }}>
              <div className={s.hint} style={{ margin: 0 }}>
                {esConversion
                  ? <>La mercadería <strong>ya ingresó con el remito</strong>: registrar la factura no toca el stock.</>
                  : <>La mercadería de los ítems <strong>entra al stock de esa sucursal</strong> al registrar.</>}
              </div>
            </div>
          )}
        </div>
      )}

      {!esConversion && tipo && (
        <label className={s['granel-toggle']} style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={todoCoffit} onChange={(e) => setTodoCoffit(e.target.checked)} />
          <span>
            <span className={s['t-title']}>{textoTodoCoffit(tipo)}</span><br />
            <span className={s['t-sub']}>
              Todo lo que trae se le carga a Coffit, por el neto (el IVA sigue siendo crédito fiscal
              de la empresa). La mercadería entra igual al depósito y queda guardada para Coffit
              hasta que se la mandes: ese envío ya no le vuelve a cobrar. Si es solo una parte,
              dejalo sin tildar y marcá los renglones en el paso de ítems.
            </span>
          </span>
        </label>
      )}

      {/* EL CANDADO DEL DOBLE INGRESO (26/8): la factura de un remito ya
          ingresado NO se carga como comprobante nuevo — el stock entraría dos
          veces. Se avisa y se ofrece el camino correcto con un clic. */}
      {remitosPendientes.length > 0 && (
        <div className={cx(s.callout, s.warn)}>
          <strong>
            Ojo: {provElegido?.nombre || 'este proveedor'} tiene{' '}
            {remitosPendientes.length === 1 ? 'un remito ya ingresado' : `${remitosPendientes.length} remitos ya ingresados`}{' '}
            esperando su factura.
          </strong>{' '}
          Si este papel es la factura de una de esas entregas, no la cargues acá: la mercadería
          del remito ya está en el stock y <strong>entraría dos veces</strong>. Usá
          «Llegó la factura», que completa el remito sin volver a mover mercadería.
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
            {remitosPendientes.map((r) => (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span>
                  Remito <span className={s.mono}>{comprobanteNro(r)}</span> · {fmtFecha(r.fecha)} ·{' '}
                  {store.getSucursal(r.sucursalId)?.nombre || '—'} · {money(r.total)}
                </span>
                <Btn small variant="btn-primary" onClick={() => openModal('comprobanteForm', { remito: r, lectura })}>
                  Llegó la factura de este
                </Btn>
              </div>
            ))}
          </div>
        </div>
      )}

      {aCuenta > 0.009 && (
        <div className={cx(s.callout, s.ok)}>
          <strong>{provElegido?.nombre || 'Este proveedor'}</strong> tiene{' '}
          <strong>{money(aCuenta)}</strong> pagados desde sucursal esperando factura
          ({pagosACuenta.length} pago{pagosACuenta.length === 1 ? '' : 's'}).
          {/* Mismo criterio que `generaDeuda`: si el documento genera deuda, el
              paso de pago existe y los pagos a cuenta se pueden tomar ahí. */}
          {generaDeuda
            ? ' En el paso de pago vas a poder tomarlos.'
            : ' Al registrar una factura vas a poder tomarlos.'}
        </div>
      )}
      </>
      )}

      {/* ==================== PASO 2 · ÍTEMS ==================== */}
      {paso === 2 && (
      <>
      {saltosSinConfirmar.length > 0 && (
        <div className={cx(s.callout, s.danger)} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 240 }}>
            <strong>Falta confirmar un costo.</strong> El costo por unidad de {nombresSalto} cambia más de {SALTO_COSTO} veces
            contra el cargado: casi siempre es el tamaño del bulto mal leído. En «Impacto en precios» tildá <strong>«Es correcto»</strong> si
            está bien; si no, corregí el renglón o destildá «Actualizar costo».
          </span>
          <button type="button" className={cx(s.btn, s['btn-sm'])} onClick={irAImpacto}>Ir a Impacto en precios</button>
        </div>
      )}
      {puedeTraerOtraMitad && (
        <div className={cx(s.callout, s.info)} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>
            <strong>{etiquetaOtraMitad}</strong> de {provElegido?.nombre || 'este proveedor'} se cargó por mitades: todas las unidades
            con {num(Number(papelOtraMitad.bonificacion) || 0, 1)} % de bonificación. Este papel es su otra mitad: mismos renglones, mismas
            unidades y mismo precio.
          </span>
          <button type="button" className={cx(s.btn, s['btn-sm'])} onClick={traerOtraMitad}>Traer sus renglones</button>
        </div>
      )}
      {candidatoMitades && (
        <div className={cx(s.callout, porMitades ? s.info : s.warn)}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={porMitades}
              aria-label="Es un papel por mitades"
              onChange={() => setMitadesElegido(!porMitades)}
              style={{ marginTop: 3 }}
            />
            <span>
              <strong>Papel por mitades.</strong> {provElegido?.nombre || 'Este proveedor'} trabaja mitad y mitad y este papel trae
              todas las unidades con {num(bonifEfectiva, 1)} % de bonificación: ese % es la parte que va en{' '}
              {tipo === 'liquidacion' ? 'la factura A' : 'la liquidación'}, <strong>no un descuento</strong>. El costo de los productos
              se compara sin esa bonificación. Destildá solo si es un descuento de verdad.
            </span>
          </label>
        </div>
      )}
      {yaEntroConLaOtra && (
        <div className={cx(s.callout, sinStockPorMitades ? s.info : s.warn)}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={sinStockPorMitades}
              aria-label="Las unidades ya entraron con la otra mitad"
              onChange={() => setSumaStockIgual(sinStockPorMitades)}
              style={{ marginTop: 3 }}
            />
            <span>
              <strong>El stock no se mueve</strong>: las unidades ya entraron con {etiquetaOtraMitad}
              {datosOtraMitad?.papeles?.[0]?.fecha ? ` del ${fmtFecha(datosOtraMitad.papeles[0].fecha)}` : ''}. Este papel suma la deuda de su mitad.
              Destildá solo si esta mercadería es otra y tiene que entrar.
            </span>
          </label>
        </div>
      )}
      {datosOtraMitad?.mitadYMitad && !datosOtraMitad.papeles.length && (
        <div className={cx(s.callout, s.info)}>
          <strong>{provElegido?.nombre || 'Este proveedor'}</strong> trabaja mitad y mitad
          ({num(datosOtraMitad.porcFicha, 0)}% sin factura) y no tiene cargada{' '}
          {tipo === 'liquidacion' ? 'una factura A' : 'una liquidación'} entre 7 días antes y 7 después de esta fecha.
          Acordate de cargar la otra mitad: si no, {porMitades ? 'la deuda queda' : 'la mercadería y la deuda quedan'} con la mitad.
        </div>
      )}
      {conPorcDistinto.length > 0 && (
        <div className={cx(s.callout, s.warn)}>
          <strong>
            {conPorcDistinto.length === 1 ? 'Un producto tiene' : `${conPorcDistinto.length} productos tienen`} otro «Sin factura %»
            que {provElegido.nombre} ({num(Number(provElegido.porcSinFactura) || 0, 2)} %).
          </strong>{' '}
          El costo de cada producto se arma con el % de su formato de compra, no con el de la ficha: si es un error, ese
          costo queda mal aunque cargues bien los dos papeles.
          <ul style={{ margin: '6px 0' }}>
            {conPorcDistinto.map((d) => (
              <li key={d.productoId}><strong>{d.nombre}</strong>: {num(Number(d.entry.porcSinFactura) || 0, 2)} %</li>
            ))}
          </ul>
          Para emparejarlos: ficha del proveedor › Sin factura % › <strong>Aplicar a todos sus productos</strong> (o el
          Formato de compra de cada uno). Esta factura no cambia el %.
        </div>
      )}
      <div className={s['section-title']}>Ítems</div>

      {/* LA LECTURA CON IA (0153): lo que leyó del papel, con lo que falta resolver. */}
      {conIa && (
        <LecturaIaRenglones
          propuesta={propuestaIa} cargando={cargandoIa} leyendo={iaLeyendo} eligiendo={eligiendoIa}
          porRenglon={porRenglon} usados={usados} productos={store.state.productos} proveedor={provElegido}
          onAplicar={() => cargarPropuesta({ aplicar: true, preguntar: true })}
          onReleer={releerIa} onElegir={elegirIa} onAsociar={asociarRenglon} onAceptarSugerencias={aceptarSugerencias}
          onGuardarCodigo={guardarCodigoRenglon}
          onUsarEncabezado={usarEncabezadoIa}
          onCrearProducto={isAdmin && provId ? (x) => setAltaProducto({ renglon: x, prodId: null }) : null}
          onEditarProducto={isAdmin ? (x, prodId) => setEdicion({ renglon: x, prodId }) : null}
          pruebas={idsPrueba}
          onPrueba={tipo === 'factura' || tipo === 'liquidacion' ? marcarPrueba : null}
          onAgregar={esConversion ? null : agregarAMano}
          campos={camposDeLectura}
          detalle={detalleDeLectura}
          avisoDe={avisoDeBulto}
          netoPapel={netoDelPapel}
          netoDe={(it) => calcRow(it).neto}
        />
      )}
      {esConversion ? (
        <div className={s.hint} style={{ marginTop: 0 }}>
          Los renglones son <strong>los del remito</strong>: producto y cantidad no se tocan — son
          lo que entró al depósito. Lo que sí se corrige acá es lo que el papel puede traer
          distinto: <strong>costo, descuento e IVA</strong>. Si la factura difiere en cantidades,
          eso es una diferencia de entrega y va por su circuito (ajuste de stock o nota de crédito).
        </div>
      ) : (
        <div className={s.hint} style={{ marginTop: 0 }}>
          El buscador ofrece los productos de <strong>{provElegido?.nombre || 'este proveedor'}</strong> por
          nombre, código interno o código de barras. Se carga <strong>en bultos</strong>, como habla la
          factura: llegaron 2 bolsas de 25 kg → Cantidad 2, y el sistema ingresa los 50 kg. El tamaño
          del bulto <strong>sale del Formato de compra del producto</strong> — si cambió, se corrige
          ahí, no acá. Si un producto
          entero vino <strong>suelto</strong> (unidades que no completan el bulto), el selector del
          renglón lo pasa a &ldquo;u. sueltas&rdquo;: la cantidad y el costo pasan a ser por unidad.
        </div>
      )}
      {!esConversion && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 10px', cursor: 'pointer' }}>
          <input type="checkbox" checked={todoCoffit} onChange={(e) => setTodoCoffit(e.target.checked)} />
          <span>
            <strong>{textoTodoCoffit(tipo)}</strong>
            <span className={s.muted}> · o tildá «Para Coffit» solo en los renglones que son de ella</span>
          </span>
        </label>
      )}
      {/* Con la lectura de la IA, los renglones del papel van en su tabla (arriba): acá, lo agregado a mano. */}
      <div ref={aManoRef}>
        {enTarjetas && filasSueltas.length > 0 && (
          <>
            <div className={s['section-title']}>Agregados a mano</div>
            <div className={s.hint} style={{ marginTop: 0 }}>
              Lo que la IA no leyó del papel: suma a la factura y entra al stock como cualquier renglón.
            </div>
          </>
        )}
        {(!enTarjetas || filasSueltas.length > 0) && <CabeceraRenglon />}
        {filasSueltas.map(({ it, i }) => filaDeItem(it, i))}
      </div>
      {!esConversion && (
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className={cx(s.btn, s['btn-ghost'], s['btn-sm'])} onClick={addItem}>+ Agregar ítem</button>
          <button type="button" className={cx(s.btn, s['btn-ghost'], s['btn-sm'])} onClick={() => setBusquedaLote(true)}>
            Buscar en lote (marca / categoría)
          </button>
        </div>
      )}

      {cuentaLlegada && filasLlegada.length > 0 && (
        <LoQueLlego
          filas={filasLlegada} otraMitad={otraLlegada} sobrantes={sobrantesPendientes} candidatos={candidatos}
          valor={llegada} onChange={setLlegada} resultado={resultadoLlegada}
        />
      )}
      {esNotaCredito && <FaltantesDeLaNota faltantes={faltantesPendientes} cubre={cubreFaltantes} onChange={(c) => { setCubreFaltantes(c); if (Object.keys(c).length) setDevuelveMercaderia(false); }} />}

      {/*
        IMPACTO EN PRECIOS. Las dos decisiones que mueven la góndola, juntas y
        mostrando el número que importa: el precio final que va a quedar.
      */}
      {(diferencias.length > 0 || cambiablesActivo.length > 0 || conDescuentoDistinto.length > 0 || conOtraMitadDistinta.length > 0) && (
        <>
          <div ref={impactoRef} className={s['section-title']}>Impacto en precios</div>
          <div className={cx(s.callout, s.warn)}>
            <strong>Costo anterior</strong> es el que tenía el sistema para este proveedor; <strong>costo nuevo</strong>, el
            de esta factura (sin IVA, por unidad o kilo). La variación va en rojo si subió y en verde si bajó.{' '}
            La factura es la lista nueva del proveedor. Si el costo no se actualiza, el catálogo
            queda viejo y se sigue vendiendo con el margen anterior. <strong>Pasar el proveedor a
            activo</strong> hace que su costo sea el que define el precio de venta — por eso no es
            automático.
          </div>

          {bultosCambiados.length > 0 && (
            <div className={cx(s.callout, s.info)}>
              <strong>Cambió el tamaño del bulto.</strong> Al registrar, el formato de compra queda con el bulto
              nuevo y su costo (van juntos: ese costo se actualiza sí o sí), el stock entra con lo que trae el
              bulto nuevo y los <strong>paquetes fraccionados siguen igual</strong>: su costo sale del {bultosCambiados.some(({ d }) => d.unidad === 'kg') ? 'kilo' : 'costo por unidad'}.
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {bultosCambiados.map(({ d, listas }) => (
                  <li key={d.productoId} style={{ marginBottom: 4 }}>
                    <strong>{d.nombre}</strong>: bulto de {num(d.entry.cantidad, 3)} {d.unidad} → <strong>{num(d.bultoFacturado, 3)} {d.unidad}</strong>
                    {d.costoCargado > 0 && (
                      <> · costo por {d.unidad.replace('.', '')} {money(d.costoCargado)} → <strong>{money(d.costoFacturado)}</strong>
                        {d.variacion != null && ` (${d.variacion > 0 ? '+' : ''}${num(d.variacion, 1)}%)`}</>
                    )}
                    {listas.map((l) => (
                      <label key={l.listaId} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2, cursor: 'pointer' }}>
                        <input type="checkbox" checked={!ventasQueSiguen.has(`${d.productoId}:${l.listaId}`)} onChange={() => toggleVenta(`${d.productoId}:${l.listaId}`)} />
                        <span>
                          En <strong>{l.nombre}</strong> se vende por bulto cerrado de {num(d.entry.cantidad, 3)} {d.unidad}: pasa a <strong>{num(d.bultoFacturado, 3)} {d.unidad}</strong>
                        </span>
                      </label>
                    ))}
                  </li>
                ))}
              </ul>
              {bultosCambiados.some(({ listas }) => listas.length) && (
                <div className={s.hint} style={{ margin: '4px 0 0' }}>
                  Si todavía quedan bultos del tamaño viejo para vender cerrados, destildá esa lista y cambiala cuando se
                  terminen (ficha del producto › Formatos de venta). Si se anula esta factura, todo vuelve como estaba.
                </div>
              )}
            </div>
          )}

          {hayAvisoIva && (
            <div className={cx(s.callout, s.danger)}>
              La diferencia coincide casi exactamente con una alícuota de IVA. Puede que el costo
              cargado tenga el IVA incluido: los costos se guardan <strong>netos, sin IVA</strong>.
              Verificá antes de actualizar.
            </div>
          )}

          {conOtraMitadDistinta.length > 0 && (
            <div className={cx(s.callout, s.danger)}>
              <strong>Las dos mitades no cobran lo mismo.</strong> Cada papel pisaría el costo del otro: por eso el costo de estos
              productos arranca sin actualizar. Tildalo solo si el bueno es este papel.
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {conOtraMitadDistinta.map((d) => (
                  <li key={d.productoId}>
                    <strong>{d.nombre}</strong>: {d.otraMitad.etiqueta} del {fmtFecha(d.otraMitad.fecha)} lo trajo a{' '}
                    {money(d.otraMitad.netoOtra)} neto por {d.unidad.replace('.', '')}; {tipo === 'liquidacion' ? 'esta liquidación' : 'esta factura'},
                    a {money(d.otraMitad.netoPapel)} ({d.otraMitad.variacion > 0 ? '+' : ''}{num(d.otraMitad.variacion, 1)}%).
                    {d.otraMitad.ivaAdentro && ' Es justo el IVA: ¿la liquidación viene con el IVA adentro?'}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Table
            cols={[
              { h: 'Actualizar costo' }, { h: 'Producto' },
              /* 27/11/2026: «Cargado / Facturado» no se entendía. Es el costo que tenía el sistema contra el de este papel. */
              { h: 'Costo anterior', num: true }, { h: 'Costo nuevo', num: true }, { h: 'Variación', num: true },
              { h: 'Descuento' },
              { h: 'Proveedor activo' }, { h: 'Precio góndola', num: true },
            ]}
          >
            {impacto.map((d) => {
              const incluirCosto = d.difRelevante && !omitido(d);
              const activar = activarIds.has(d.productoId);
              /* NETO CONTRA NETO (28/11/2026, pedido del dueño: «calculo que tiene que ser
               * $13.046,40/kg»): el costo nuevo es de lista y el descuento iba en otra columna,
               * así que la fila no mostraba lo que de verdad se paga. Con descuento (el que queda
               * en el formato después de guardar), se muestra el neto y la variación es neta. */
              const descQueda = d.descDistinto && trasladarIds.has(d.productoId) ? d.descFactura : d.descFormato;
              const conNeto = !d.esFinal && d.costoFacturado > 0 && (descQueda > 0.05 || d.descFormato > 0.05);
              const netoNuevo = d.costoFacturado * (1 - descQueda / 100);
              const netoAntes = d.costoCargado != null ? d.costoCargado * (1 - d.descFormato / 100) : null;
              /* EL COSTO ANTERIOR QUE ERA POR KG (28/11/2026): la horma de Danbo tenía $13.938
               * «por unidad», que era el $/kg (en octubre las hormas entraban a $0). Si el anterior
               * está cerca del $/kg del papel (entre la mitad y el doble), se compara kilo contra kilo. */
              const precioKgNeto = d.alPeso ? d.alPeso.precioKg * (1 - descQueda / 100) : 0;
              const anteriorEraKg = !!d.alPeso && d.costoCargado > 0 && d.alPeso.precioKg > 0
                && d.costoCargado / d.alPeso.precioKg > 0.5 && d.costoCargado / d.alPeso.precioKg < 2;
              const variacion = anteriorEraKg && netoAntes > 0 ? (precioKgNeto / netoAntes - 1) * 100
                : conNeto && d.variacion != null && netoAntes > 0 ? (netoNuevo / netoAntes - 1) * 100 : d.variacion;
              const subio = variacion != null && variacion > 0;
              /* Lo que queda de costo contra lo que se pagó: si lo elegido lo deja lejos, la fila lo dice. */
              const queda = d.descDistinto ? costoQueQueda({
                listaPapel: d.listaPapel, descPapel: d.descFactura, listaFormato: d.costoCargado, descFormato: d.descFormato,
                traslada: !!d.traslada, actualizaCosto: incluirCosto,
              }) : null;
              const lejos = queda && queda.desvio != null && Math.abs(queda.desvio) >= 0.5;
              /* En rojo cuando se eligió contra la lectura sugerida o el costo queda DEBAJO de lo pagado; una promo sin trasladar, en gris. */
              const lejosGrave = lejos && (queda.desvio < 0 || d.trasladoSugerido);
              const pr = proyeccionAlDia ? proyeccion.porId.get(d.productoId) : null;
              return (
                <tr key={d.productoId}>
                  <td style={{ width: 120 }}>
                    {d.difRelevante ? (
                      <input
                        type="checkbox"
                        checked={incluirCosto}
                        disabled={d.bultoCambio}
                        title={d.bultoCambio ? 'Cambió el bulto: el costo se actualiza junto con él' : undefined}
                        aria-label={`Actualizar el costo de ${d.nombre}`}
                        onChange={() => toggleCosto(d.productoId)}
                      />
                    ) : <span className={s.muted}>sin cambio</span>}
                  </td>
                  <td>
                    {d.nombre}
                    {/* El bulto cambió de tamaño: el dato viaja junto al costo. */}
                    {d.bultoCambio && (
                      <div className={s.hint} style={{ margin: 0 }}>
                        bulto: {num(d.entry?.cantidad || 1, 3)} → {num(d.bultoFacturado, 3)} {d.unidad}
                      </div>
                    )}
                    {d.otraMitad && (
                      <div className={s.hint} style={{ margin: 0, color: 'var(--crm-color-danger)' }}>no coincide con la otra mitad</div>
                    )}
                    {d.esFinal && (
                      <div className={s.hint} style={{ margin: 0 }} title="El formato se carga con lo que se paga por bulto: se compara el costo neto de los dos lados">
                        formato en precio final · se compara neto
                      </div>
                    )}
                    {d.alPeso && (
                      <div className={s.hint} style={{ margin: 0 }}>
                        al peso: {num(d.alPeso.kg, 3)} kg × {money(d.alPeso.precioKg)}/kg
                        {d.alPeso.unidades > 0 && !d.alPeso.yaEntraron ? ` en ${num(d.alPeso.unidades, 0)} u. (${num(d.alPeso.kg / d.alPeso.unidades, 2)} kg c/u)` : ''}
                      </div>
                    )}
                    {d.salto && incluirCosto && !d.saltoExplicado && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--crm-color-danger)', fontWeight: 600 }}>
                        <input
                          type="checkbox"
                          checked={saltosOk.has(d.productoId)}
                          aria-label={`Confirmar el salto de costo de ${d.nombre}`}
                          onChange={() => toggleSalto(d.productoId)}
                        />
                        <span>
                          El costo por {d.unidad.replace('.', '')} {d.factorSalto >= 1 ? `se multiplica ×${num(d.factorSalto, 1)}` : `se divide ÷${num(1 / d.factorSalto, 1)}`}: ¿el bulto está bien? Es correcto
                        </span>
                      </label>
                    )}
                  </td>
                  <td className={s.num}>
                    {d.costoCargado == null
                      ? <span className={s.muted}>nuevo</span>
                      : anteriorEraKg ? (
                        <>
                          {money(d.costoCargado)}<span className={s.muted}>/kg</span>
                          <div className={s.hint} style={{ margin: 0 }}>estaba cargado como si fuera la unidad: al guardar queda por unidad</div>
                        </>
                      ) : <>{money(d.costoCargado)}<span className={s.muted}>/{d.unidad.replace('.', '')}</span></>}
                    {conNeto && netoAntes != null && d.descFormato > 0.05 && (
                      <div className={s.hint} style={{ margin: 0 }}>neto {money(netoAntes)} (−{num(d.descFormato, 1)} %)</div>
                    )}
                  </td>
                  <td className={s.num}>
                    {/* AL PESO, EL KILO PRIMERO (28/11/2026, pedido del dueño: «muestra en grande la
                        pieza entera»): una línea clara con lo que queda sin impuestos por kg y por unidad. */}
                    {d.alPeso && d.alPeso.precioKg > 0 ? (
                      <>
                        <div className={s.hint} style={{ margin: 0, whiteSpace: 'nowrap' }}>Queda sin impuestos</div>
                        <div style={{ whiteSpace: 'nowrap' }}><strong>{money(precioKgNeto)}</strong><span className={s.muted}> por kg</span></div>
                        <div style={{ whiteSpace: 'nowrap' }}>{money(netoNuevo)}<span className={s.muted}> por unidad</span></div>
                        {descQueda > 0.05 && (
                          <div className={s.hint} style={{ margin: 0, whiteSpace: 'nowrap' }}>lista {money(d.costoFacturado)}/u − {num(descQueda, 1)} %</div>
                        )}
                      </>
                    ) : conNeto ? (
                      <>
                        <strong>{money(netoNuevo)}</strong><span className={s.muted}>/{d.unidad.replace('.', '')}</span>
                        <div className={s.hint} style={{ margin: 0 }}>
                          sin impuestos · lista {money(d.costoFacturado)}{descQueda > 0.05 ? ` − ${num(descQueda, 1)} %` : ''}
                        </div>
                      </>
                    ) : (
                      <><strong>{money(d.costoFacturado)}</strong><span className={s.muted}>/{d.unidad.replace('.', '')}</span></>
                    )}
                  </td>
                  <td className={s.num}>
                    {variacion == null ? '—' : (
                      <strong style={{ color: subio ? 'var(--crm-color-danger)' : 'var(--crm-color-success)' }}>
                        {variacion > 0 ? '+' : ''}{num(variacion, 1)}%
                      </strong>
                    )}
                  </td>
                  <td>
                    {d.descDistinto ? (
                      <>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }} title="Tildado, el producto queda como el papel (su lista y su descuento): el costo es lo que se pagó. Destildado, el descuento es una promo de esta vez y no baja el costo">
                        <input
                          type="checkbox"
                          checked={trasladarIds.has(d.productoId)}
                          aria-label={`Trasladar el descuento de ${d.nombre}`}
                          onChange={() => toggleTrasladar(d.productoId)}
                        />
                        <span className={s.hint} style={{ margin: 0 }}>
                          trasladar: {num(d.descFormato, 1)}% → <strong>{num(d.descFactura, 1)}%</strong>
                        </span>
                      </label>
                      {d.traslada && !d.difNetoRelevante && d.difListaRelevante && (
                        <div className={s.hint} style={{ margin: 0 }}>mismo precio que ya tenía, escrito con descuento: no cambia</div>
                      )}
                      {lejos && (
                        <div className={s.hint} style={{ margin: 0, ...(lejosGrave ? { color: 'var(--crm-color-danger)', fontWeight: 600 } : null) }}>
                          {d.traslada ? 'sin actualizar el costo' : 'sin trasladar'}, el costo queda en {money(queda.queda)}: pagaste {money(queda.pagado)}
                          {' '}({queda.desvio > 0 ? '+' : ''}{num(queda.desvio, 1)} %)
                        </div>
                      )}
                      </>
                    ) : (
                      <span className={s.muted}>{d.descFactura > 0.05 ? `${num(d.descFactura, 1)}% (igual)` : '—'}</span>
                    )}
                  </td>
                  <td>
                    {d.esActivo ? (
                      <span className={cx(s.badge, s['badge-entero'])}>Ya es el activo</span>
                    ) : (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input type="checkbox" checked={activar} onChange={() => toggleActivar(d.productoId)} />
                        <span className={s.hint} style={{ margin: 0 }}>hoy: {d.activoNombre}</span>
                      </label>
                    )}
                  </td>
                  <td className={s.num}>
                    {!proyeccionAlDia ? (
                      <span className={s.muted}>calculando…</span>
                    ) : proyeccion.error ? (
                      <span className={s.muted} title={proyeccion.error}>no se pudo calcular</span>
                    ) : !pr || pr.sinFormatoDeVenta ? (
                      <span className={s.muted} title="El producto no tiene formato de venta cargado">sin precio de venta</span>
                    ) : !pr.defineEsteProveedor ? (
                      <>
                        {money(pr.actual)}
                        <div className={s.hint} style={{ margin: 0 }}>sin efecto: el precio lo fija otro proveedor</div>
                      </>
                    ) : pr.precioFijo ? (
                      <>
                        {money(pr.actual)}
                        <div className={s.hint} style={{ margin: 0 }}>precio fijo: no cambia con el costo</div>
                      </>
                    ) : Math.abs(pr.proyectado - pr.actual) > 0.005 ? (
                      <>
                        <span className={s.muted}>{money(pr.actual)}</span>{' → '}
                        <strong style={{ color: pr.proyectado > pr.actual ? 'var(--crm-color-danger)' : 'var(--crm-color-success)' }}>
                          {money(pr.proyectado)}
                        </strong>
                      </>
                    ) : money(pr.actual)}
                  </td>
                </tr>
              );
            })}
          </Table>
          <div className={s.toolbar} style={{ marginBottom: 10 }}>
            <span className={s.hint} style={{ margin: 0, flex: 1 }}>
              {costosAActualizar.length} costo(s) y {aActivar.length} cambio(s) de proveedor activo.
              Todo queda en el historial y se puede deshacer.
            </span>
            {diferencias.length > 0 && (
              <>
                <Btn small onClick={() => setCostosOmitidos(new Set(diferencias.map((d) => d.productoId)))}>Ningún costo</Btn>
                <Btn small onClick={() => setCostosOmitidos(new Set())}>Todos los costos</Btn>
              </>
            )}
          </div>
        </>
      )}

      {/* ==================== EL PIE DE LA FACTURA ====================
          Mismo orden que el papel, para poder cuadrar mirando de reojo:
          subtotal → bonificación → neto → IVA → percepciones → TOTAL. */}
      {/* El pie muestra SOLO lo que la factura trajo; el resto se agrega con
          los botones de abajo. La mayoría de las facturas no traen ninguna de
          las dos cosas y no tienen por qué ocupar el formulario. */}
      <div className={cx(s.callout, s.ok)}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Subtotal de los ítems</span><strong>{money(bruto)}</strong>
        </div>
        {hayBonif && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--crm-color-success)' }}>
            <span>
              Bonificación {bonifPct ? `${num(Number(bonifPct), 2)}%` : ''}
              <button
                type="button" className={s.linkBtn} tabIndex={-1} style={{ marginLeft: 8 }}
                onClick={() => setModalPie('bonificacion')}
              >
                cambiar
              </button>
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong>− {money(bonifImporte)}</strong>
              <button
                type="button" className={s['pres-remove']} title="Quitar la bonificación"
                onClick={() => { setBonifPct(''); setBonifManual(null); }}
              >×</button>
            </span>
          </div>
        )}
        {/* "Neto gravado" e "IVA" no van en una liquidación: no hay nada gravado
            que mostrar, y una fila "IVA $0" invita a preguntarse si falta cargarlo. */}
        {!esNoFiscal && discriminaIva && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Neto gravado</span><strong>{money(tot.neto)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>IVA</span><strong>{money(tot.iva)}</strong>
            </div>
          </>
        )}
        {!esNoFiscal && !discriminaIva && (
          <div className={s.hint} style={{ margin: '4px 0' }}>
            Factura <strong>{letra}</strong>: no discrimina IVA. Los precios cargados son los <strong>finales</strong> del
            papel; ese IVA no se recupera como crédito fiscal y queda dentro del costo.
          </div>
        )}
        {/* Se recorre TODO el array (no el filtrado) para que el índice de la
            × sea el real: con el filtrado, quitar una borraba a la de al lado. */}
        {!esNoFiscal && percCalculadas.map((p, i) => (p.aplicar ? (
          <div key={p.id ?? i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              {p.nombre} <span className={s.muted}>· {num(p.alicuota, 2)}%</span>
              <button
                type="button" className={s.linkBtn} tabIndex={-1} style={{ marginLeft: 8 }}
                onClick={() => setModalPie('percepciones')}
              >
                cambiar
              </button>
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong>{money(p.importe)}</strong>
              <button
                type="button" className={s['pres-remove']} title={`Quitar ${p.nombre}`}
                onClick={() => setPerc(i, { aplicar: false, importeManual: null })}
              >×</button>
            </span>
          </div>
        ) : null))}
        <div
          style={{
            display: 'flex', justifyContent: 'space-between', marginTop: 6, paddingTop: 6,
            borderTop: '1px solid var(--crm-color-border)', fontSize: 16,
          }}
        >
          <strong>TOTAL</strong><strong>{money(total)}</strong>
        </div>

        {delCafe.renglones > 0 && (
          <div
            style={{
              display: 'flex', justifyContent: 'space-between', marginTop: 6, paddingTop: 6,
              borderTop: '1px dashed var(--crm-color-border)', color: 'var(--crm-color-text-secondary)',
            }}
            title="La factura sigue siendo de la empresa frente al proveedor y frente a ARCA; esto es a quién le pesa el costo. Se ve en Almacén › Coffit › Compras de mercadería."
          >
            <span>
              De eso, para Coffit
              {' '}({delCafe.renglones === delCafe.conProducto
                ? 'todo'
                : `${delCafe.renglones} renglón${delCafe.renglones === 1 ? '' : 'es'}`})
            </span>
            <strong>{money(delCafe.neto)}</strong>
          </div>
        )}

        {/* EL CONTROL QUE HACE QUE ESTO VALGA LA PENA: el total del QR contra el
            total de lo cargado. Si cierra, los renglones están BIEN — no
            "parecen bien". Si no cierra, falta o sobra algo y se ve cuánto. */}
        {totalPapel > 0 && (
          <div
            style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              marginTop: 6, paddingTop: 6, borderTop: '1px dashed var(--crm-color-border)',
              color: cierraConPapel ? 'var(--crm-color-success, #15803d)' : 'var(--crm-color-danger, #b91c1c)',
            }}
          >
            <span>
              {cierraConPapel ? '✓ Coincide con el papel' : 'Total que dice el papel'}
              <span className={s.muted} style={{ marginLeft: 6 }}>{money(totalPapel)}</span>
            </span>
            <strong>
              {cierraConPapel
                ? 'cierra'
                : `${difPapel > 0 ? 'sobran' : 'faltan'} ${money(Math.abs(difPapel))}`}
            </strong>
          </div>
        )}
        {pareceIvaAdentro && (
          <div className={cx(s.callout, s.danger)} style={{ marginTop: 8, fontSize: 13 }}>
            <strong>Este proveedor pone los precios con el IVA incluido.</strong> Es factura A, pero los renglones
            ya suman el total del papel ({money(totalPapel)}): el IVA se está sumando dos veces y los costos
            quedarían más caros de lo que son.
            <div style={{ marginTop: 6 }}>
              <Btn small onClick={pasarANetos}>Pasarlos a netos</Btn>
            </div>
          </div>
        )}
        {ivaAdentro && (
          <div className={s.hint} style={{ marginTop: 6 }}>
            Los precios de este papel vienen con IVA incluido: se cargaron sin IVA.
          </div>
        )}
        {porQueNoCierra && (
          <div className={cx(s.callout, s.warn)} style={{ marginTop: 8, fontSize: 13 }}>
            <strong>¿Por qué no cierra?</strong>
            <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
              {porQueNoCierra.sinCargar.length > 0 && (
                <li>
                  <strong>{porQueNoCierra.sinCargar.length} renglón(es) de la factura NO están cargados</strong> (en rojo, arriba):
                  suman {money(porQueNoCierra.netoSinCargar)} sin IVA. Aceptá las sugerencias de la IA o elegí el producto.
                </li>
              )}
              {porQueNoCierra.distintos.slice(0, 8).map(({ x, papel, cargado }) => (
                <li key={x.i}>
                  Renglón {x.i + 1} ({x.descripcion}): en la factura {money(papel)}, cargado {money(cargado)}
                  {' '}— revisá cantidad, tamaño del bulto o costo.
                </li>
              ))}
              {porQueNoCierra.distintos.length > 8 && <li>… y {porQueNoCierra.distintos.length - 8} renglón(es) más con importe distinto.</li>}
              {porQueNoCierra.deMas.length > 0 && (
                <li>{porQueNoCierra.deMas.length} renglón(es) agregados a mano, que la IA no leyó del papel: {money(porQueNoCierra.netoDeMas)}. Si no están en la factura, sacalos.</li>
              )}
              {porQueNoCierra.pieDistinto.map((p) => (
                <li key={p.nombre}>{p.nombre}: en la factura {money(p.papel)}, cargado {money(p.cargado)}.</li>
              ))}
              {percSueltas.map((x) => (
                <li key={x.nombre}>
                  La factura trae <strong>«{x.nombre}»</strong>{Number(x.alicuota) > 0 ? ` ${num(x.alicuota)} %` : ''} por {money(x.importe)}
                  {' '}y {provElegido?.nombre || 'el proveedor'} no la tiene en su ficha.{' '}
                  <button
                    type="button" className={cx(s.btn, s['btn-ghost'], s['btn-sm'])} style={{ marginTop: 4 }}
                    disabled={!!agregandoPerc} onClick={() => agregarPercepcionDelPapel(x)}
                  >
                    {agregandoPerc === x.nombre ? 'Agregando…' : 'Agregarla al proveedor y aplicarla'}
                  </button>
                </li>
              ))}
              {!porQueNoCierra.sinCargar.length && !porQueNoCierra.distintos.length && !porQueNoCierra.deMas.length && !porQueNoCierra.pieDistinto.length && (
                <li>Los renglones y el pie coinciden con lo leído: la diferencia está en el total del papel. Revisalo con «Ver el papel».</li>
              )}
            </ul>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={cx(s.btn, s['btn-ghost'], s['btn-sm'])}
          onClick={() => setModalPie('bonificacion')}
        >
          {hayBonif ? 'Editar bonificación' : '+ Bonificación'}
        </button>
        {/* Sin percepciones en una liquidación: son pago a cuenta de un impuesto,
            y en un comprobante que no existe para ARCA no hay nada a cuenta de qué.
            La API las descarta igual — el botón se esconde para no prometerlas. */}
        {!esNoFiscal && (
          <button
            type="button"
            className={cx(s.btn, s['btn-ghost'], s['btn-sm'])}
            disabled={!percepciones.length}
            title={percepciones.length
              ? 'Tildar las percepciones que trajo esta factura'
              : `${provElegido?.nombre || 'Este proveedor'} no tiene percepciones configuradas (se cargan en su ficha)`}
            onClick={() => setModalPie('percepciones')}
          >
            {percAplicadas > 0 ? `Percepciones (${percAplicadas})` : '+ Percepciones'}
          </button>
        )}
        {!esNoFiscal && !percepciones.length && (
          <span className={s.hint} style={{ margin: 0, alignSelf: 'center' }}>
            Las percepciones de un proveedor se cargan una vez en su ficha (Proveedores › abrirlo ›
            Percepciones) y desde ahí aparecen acá.
          </span>
        )}
      </div>
      </>
      )}

      {/* ==================== PASO 3 · PAGO Y CONFIRMACIÓN ==================== */}
      {paso === 3 && (
      <>
      {/* La foto de lo que se está por registrar: el pago se decide contra
          este total — tenerlo a la vista evita volver a los ítems. */}
      <div
        className={cx(s.callout, s.ok)}
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}
      >
        <span>
          <strong>{TIPOS_COMPROBANTE[tipo]?.label || tipo} {letra} {puntoVenta}-{numero || 'auto'}</strong>
          {' · '}{provElegido?.nombre || '—'} · {itemsValidos} ítem{itemsValidos === 1 ? '' : 's'}
        </span>
        <span style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          {bonifImporte > 0.009 && <span>Bonif.: <strong>−{money(bonifImporte)}</strong></span>}
          <span>Neto: <strong>{money(tot.neto)}</strong></span>
          <span>IVA: <strong>{money(tot.iva)}</strong></span>
          {percTotal > 0.009 && <span>Percep.: <strong>{money(percTotal)}</strong></span>}
          <span>Total: <strong style={{ fontSize: 16 }}>{money(total)}</strong></span>
        </span>
      </div>

      {/*
        A QUÉ DEPÓSITO ENTRA, en palabras. Ya no hay nada que decidir sobre el
        stock —entra siempre—, pero sí queda algo que se elige mal seguido: la
        SUCURSAL. Cargar en Express 3 la mercadería que llegó a la Distribuidora
        deja las dos con el inventario torcido, así que se dice acá, al lado del
        total, antes de confirmar.
      */}
      {/* La NC va en `warn` y no en `info` a propósito: descontar stock es lo
          menos esperable de las dos cosas, y el tilde que lo activa quedó en el
          paso 1 — acá es donde se confirma. */}
      {esNotaCredito && devuelveMercaderia && itemsValidos > 0 && (
        <div className={cx(s.callout, s.warn)}>
          {itemsValidos === 1 ? 'El ítem' : `Los ${itemsValidos} ítems`} de esta nota{' '}
          <strong>
            se DESCUENTAN del stock de {store.getSucursal(parseInt(sucId, 10))?.nombre || 'la sucursal'}
          </strong>: es mercadería que volvió al proveedor.
        </div>
      )}
      {soloPrecio && (
        <div className={cx(s.callout, s.info)}>
          <strong>El stock no se mueve</strong>: {conCantidad.length === 1 ? 'las unidades de este papel ya entraron' : 'las unidades de estos renglones ya entraron'}{' '}
          con la factura que las trajo a $0. Este papel pone el precio por kg y la deuda con el proveedor.
        </div>
      )}
      {sinStockPorMitades && (
        <div className={cx(s.callout, s.info)}>
          <strong>El stock no se mueve</strong>: las unidades ya entraron con {etiquetaOtraMitad}. Este papel suma la deuda de su mitad.
        </div>
      )}
      {ingresaMercaderia && itemsValidos > 0 && (
        esConversion ? (
          <div className={cx(s.callout, s.info)}>
            <strong>El stock no se mueve</strong>: la mercadería ya ingresó a{' '}
            {store.getSucursal(parseInt(sucId, 10))?.nombre || 'la sucursal'} con el remito{' '}
            {comprobanteNro(remito)}. Al registrar, ese remito pasa a ser esta factura y nace la
            deuda con el proveedor.
          </div>
        ) : (
          <div className={cx(s.callout, s.info)}>
            {itemsValidos === 1 ? 'El ítem' : `Los ${itemsValidos} ítems`} de este comprobante{' '}
            <strong>{itemsValidos === 1 ? 'entra' : 'entran'} al stock de {store.getSucursal(parseInt(sucId, 10))?.nombre || 'la sucursal elegida'}</strong>.
            {' '}Si la mercadería llegó a otra sucursal, cambiala en el paso 1.
            {renglonesPrueba.length > 0 && (
              <> {renglonesPrueba.length === 1
                ? <>El renglón de prueba ({money(renglonesPrueba[0].neto)} neto) suma al total pero <strong>no entra al stock</strong>.</>
                : <>Los {renglonesPrueba.length} renglones de prueba ({money(renglonesPrueba.reduce((a, p) => a + p.neto, 0))} neto) suman al total pero <strong>no entran al stock</strong>.</>}
              </>
            )}
          </div>
        )
      )}

      {/* ============ QUÉ FACTURA AJUSTA (solo NC y ND) ============
          Una nota nace de UNA factura. Elegirla es lo que hace que el saldo de
          esa factura diga la verdad: la NC lo baja, la ND lo sube, y la bandeja
          de pago deja de ofrecer un importe que ya no se debe. */}
      {esNota && (
        <>
          <div className={s['section-title']}>
            {tipo === 'nota_credito' ? '¿Qué factura descuenta?' : '¿Qué factura recarga?'}
          </div>

          {facturasRef.length === 0 ? (
            <div className={cx(s.callout, s.warn)}>
              {provElegido?.nombre || 'Este proveedor'} no tiene ninguna factura confirmada cargada,
              así que no hay nada que ajustar. La nota se puede registrar igual: va a mover la cuenta
              del proveedor sin tocar el saldo de ninguna factura.
            </div>
          ) : (
            <Table
              cols={[
                { h: '' }, { h: 'Factura' }, { h: 'Fecha' },
                { h: 'Total', num: true }, { h: 'Pagado', num: true }, { h: 'Saldo hoy', num: true },
                { h: tipo === 'nota_credito' ? 'Queda en' : 'Pasa a', num: true },
              ]}
            >
              {facturasRef.map((f) => {
                const elegida = String(f.id) === refId;
                const despues = r2(f.saldo + (tipo === 'nota_debito' ? total : -total));
                return (
                  <tr
                    key={f.id}
                    className={s.clickable}
                    style={elegida ? { background: 'var(--crm-color-surface-2, rgba(0,0,0,.03))' } : undefined}
                    onClick={() => setRefId(String(f.id))}
                  >
                    <td>
                      <input
                        type="radio"
                        name="refFactura"
                        checked={elegida}
                        onChange={() => setRefId(String(f.id))}
                      />
                    </td>
                    <td>
                      {f.etiqueta}
                      {f.notas > 0 && (
                        <div className={s.hint} style={{ margin: 0 }}>
                          ya tiene {f.notas} nota{f.notas === 1 ? '' : 's'} ({money(f.ajuste)})
                        </div>
                      )}
                    </td>
                    <td>{fmtFecha(f.fecha)}</td>
                    <td className={cx(s.num, s.mono)}>{money(f.total)}</td>
                    <td className={cx(s.num, s.mono)}>{f.pagado > 0.009 ? money(f.pagado) : '—'}</td>
                    <td className={cx(s.num, s.mono)}>{money(f.saldo)}</td>
                    <td className={cx(s.num, s.mono)}>
                      {elegida ? (
                        <strong style={{ color: despues < -0.009 ? 'var(--crm-color-danger, #b91c1c)' : undefined }}>
                          {money(despues)}
                        </strong>
                      ) : <span className={s.muted}>—</span>}
                    </td>
                  </tr>
                );
              })}
              <tr
                className={s.clickable}
                style={refId === '0' ? { background: 'var(--crm-color-surface-2, rgba(0,0,0,.03))' } : undefined}
                onClick={() => setRefId('0')}
              >
                <td>
                  <input type="radio" name="refFactura" checked={refId === '0'} onChange={() => setRefId('0')} />
                </td>
                <td colSpan={6}>
                  <span className={s.muted}>
                    No corresponde a una factura en particular — ajusta la cuenta del proveedor
                  </span>
                </td>
              </tr>
            </Table>
          )}

          {facturaRef && r2(facturaRef.saldo - total) < -0.009 && tipo === 'nota_credito' && (
            <div className={cx(s.callout, s.warn)}>
              La nota ({money(total)}) es mayor que el saldo de {facturaRef.etiqueta}
              {' '}({money(facturaRef.saldo)}). Se puede registrar —pasa cuando la factura ya estaba
              pagada y la mercadería se devolvió después— y el excedente queda a tu favor en la
              cuenta del proveedor.
            </div>
          )}

          {refId === '0' && (
            <div className={s.hint}>
              Sin factura, esta nota mueve la cuenta corriente del proveedor pero <strong>no</strong>
              {' '}cambia el saldo de ningún documento: al pagar factura por factura no va a aparecer
              descontada. Es lo correcto para un ajuste general — una bonificación de fin de año, un
              recargo financiero sobre varias facturas.
            </div>
          )}
        </>
      )}

      {permiteRecepcion && (
        <FletesSinPapel proveedorId={parseInt(provId, 10) || 0} puntoVenta={puntoVenta} numero={numero} onChange={setFletesTildados} />
      )}

      {!generaDeuda && (
        <div className={cx(s.callout, s.info)}>
          {TIPOS_COMPROBANTE[tipo]?.label || 'Este comprobante'} no genera deuda: no hay nada que
          pagar
          {tipo === 'nota_credito' && facturaRef && <> — descuenta {money(total)} de {facturaRef.etiqueta}</>}.
          {' '}Revisá el resumen y registrá.
        </div>
      )}

      {/* ==================== CÓMO SE PAGA ==================== */}
      {generaDeuda && total > 0 && (
        <>
          <div className={s['section-title']}>Cómo se paga</div>

          {pagosOfrecidos.length > 0 && (
            <>
              <div className={cx(s.callout, s.info)}>
                {provElegido?.nombre || 'Este proveedor'} tiene <strong>{money(aCuentaSuc)}</strong> pagados
                a cuenta y sin aplicar (desde <strong>{store.getSucursal(sucDoc)?.nombre || 'esta sucursal'}</strong>,
                sin sucursal{esJefe ? ' o de otras sucursales' : ''}). Tildá los que esta factura explica: tomarlos es lo que los{' '}
                <strong>aplica</strong> — no vuelve a mover plata. Si esta factura se pagó por otro
                lado, no tildes nada y usá «Se paga ahora».
              </div>
              <Table
                cols={[
                  { h: 'Tomar' }, { h: 'Pago en sucursal' }, { h: 'Origen' },
                  { h: 'Disponible', num: true }, { h: 'Importe a tomar', num: true },
                ]}
              >
                {pagosOfrecidos.map((p) => {
                  const tomado = tomados[p.id] != null;
                  return (
                    <tr key={p.id}>
                      <td style={{ width: 60 }}>
                        <input
                          type="checkbox"
                          checked={tomado}
                          aria-label={`Tomar el pago del ${fmtFecha(p.fecha)}`}
                          onChange={() => toggleTomar(p)}
                        />
                      </td>
                      <td>
                        {fmtFecha(p.fecha)}
                        {p.concepto && <div className={s.hint} style={{ margin: 0 }}>{p.concepto}</div>}
                      </td>
                      <td>
                        {p.sucursalNombre || <span className={s.muted}>Sin sucursal (Cash Flow o transferencia)</span>}
                        {deOtraSucursal(p, sucDoc) && <div className={s.hint} style={{ margin: 0, color: 'var(--crm-color-warning, #b45309)' }}>de otra sucursal</div>}
                        {p.cajaSesionId && (
                          <div className={s.hint} style={{ margin: 0 }}>
                            turno #{p.cajaSesionId}{p.usuarioNombre ? ` · ${p.usuarioNombre}` : ''}
                          </div>
                        )}
                      </td>
                      <td className={s.num}>{money(p.saldo)}</td>
                      <td className={s.num}>
                        {tomado ? (
                          <input
                            type="number" min="0" step="any" style={{ maxWidth: 130 }}
                            placeholder="0,00"
                            value={tomados[p.id]}
                            onChange={(e) => setTomados((m) => ({ ...m, [p.id]: e.target.value }))}
                          />
                        ) : (
                          <span className={s.muted}>sin tomar</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            </>
          )}

          {/* El flete NO se toma acá: se avisa que existe y dónde se usa. */}
          {fletesEsperando > 0.009 && (
            <div className={s.hint}>
              {provElegido?.nombre || 'El proveedor'} tiene <strong>{money(fletesEsperando)}</strong> de
              <strong> flete</strong> ya pagados de caja. <strong>No se toman acá</strong>: la factura se
              carga tal cual dice el papel, y el flete se descuenta al pagarle la cuenta corriente
              (Proveedores › Estados de cuenta › Registrar un pago).
            </div>
          )}

          {/* Pagos que esperan en OTRAS sucursales: se avisan, no se ofrecen —
              cada uno se toma cargando la factura de SU sucursal. */}
          {aCuentaOtras > 0.009 && (
            <div className={s.hint}>
              {provElegido?.nombre || 'El proveedor'} tiene además <strong>{money(aCuentaOtras)}</strong> pagados
              desde otras sucursales. Acá no se ofrecen: se toman cargando la factura cuya
              sucursal de recepción sea la que pagó.
            </div>
          )}

          {/* La cuenta a la vista: total − tomado − lo que se paga ahora. */}
          <div className={s['form-grid']}>
            <div className={s.field}>
              <label>Se paga ahora</label>
              <input
                type="number" min="0" step="any"
                placeholder="0,00 = queda en cuenta corriente"
                value={pagarAhora}
                onChange={(e) => setPagarAhora(e.target.value)}
              />
              {saldoFinal > 0.009 && totalTomado <= 0.009 && (
                <button
                  type="button" className={s.linkBtn} tabIndex={-1}
                  onClick={() => setPagarAhora(String(r2(total)))}
                >
                  Pagar el total
                </button>
              )}
            </div>
            {ahora > 0 && (
              <>
                <div className={s.field}>
                  <label>Medio</label>
                  <select value={medioPago} onChange={(e) => setMedioPago(e.target.value)}>
                    {Object.entries(MEDIOS_PAGO_COMPRA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                {medioPago === 'transferencia' && (
                  <div className={s.field}>
                    <label>¿De qué cuenta salió?</label>
                    <CuentaPropiaSelect value={cuentaPago} onChange={setCuentaPago} />
                  </div>
                )}
                <div className={s.field}>
                  <label>¿De dónde sale?</label>
                  <select value={origenPago} onChange={(e) => setOrigenPago(e.target.value)}>
                    <option value="">Administración (sin caja)</option>
                    {turno && <option value={String(turno.id)}>Caja de la sucursal · turno #{turno.id}</option>}
                  </select>
                  <div className={s.hint} style={{ margin: '6px 0 0' }}>
                    {turno
                      ? 'Con la caja elegida, el egreso queda en ese turno y el arqueo lo muestra.'
                      : 'No hay turno abierto en esa sucursal: sale de administración y no impacta en ningún arqueo.'}
                  </div>
                </div>
                {medioPago !== 'efectivo' && (
                  <div className={s.field}>
                    <label>Referencia</label>
                    <input
                      value={refPago}
                      placeholder="Nº de transferencia, cheque…"
                      onChange={(e) => setRefPago(e.target.value)}
                    />
                  </div>
                )}
              </>
            )}
          </div>

          <div
            className={cx(s.callout, saldoFinal < -0.009 ? s.danger : saldoFinal > 0.009 ? s.warn : s.ok)}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}
          >
            <span>
              Total {money(total)} − tomado {money(totalTomado)} − ahora {money(ahora)}
            </span>
            <strong style={{ fontSize: 18 }}>
              {saldoFinal < -0.009
                ? `Te pasaste por ${money(Math.abs(saldoFinal))}`
                : saldoFinal > 0.009
                  ? `Queda debiendo ${money(saldoFinal)}`
                  : 'Queda saldada'}
            </strong>
          </div>
        </>
      )}

      {/* El vencimiento solo tiene sentido si algo queda debiéndose. */}
      {generaDeuda && saldoFinal > 0.009 && (
        <div className={s['form-grid']}>
          <div className={s.field}>
            <label>Vencimiento de pago</label>
            <input type="date" value={venc} onChange={(e) => setVenc(e.target.value)} />
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              Para el saldo que queda en cuenta corriente.
            </div>
          </div>
        </div>
      )}

      {/* LOS ECHEQS YA HECHOS (0205): cubren su parte del saldo. */}
      {generaDeuda && saldoFinal > 0.009 && echeqsDisp.length > 0 && (
        <>
          <div className={s['section-title']}>Echeqs ya hechos a este proveedor</div>
          <div className={s.hint} style={{ margin: '0 0 6px' }}>
            Tildá el que paga esta factura: cubre esa parte del saldo y, cuando el banco lo debite, se aplica
            directo acá. Un mismo echeq puede cubrir varias facturas.
          </div>
          {echeqsDisp.map((e) => (
            <div key={e.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={e.id in echeqsUsados} onChange={(ev) => marcarEcheq(e, ev.target.checked)} />
                N° {e.numero}{e.banco ? ` · ${e.banco}` : ''} · se cobra el {fmtFecha(e.fechaVenc)}
              </label>
              <span className={s.hint} style={{ margin: 0 }}>sin factura {money(e.sinFactura)}</span>
              {e.id in echeqsUsados && (
                <input
                  type="number" min="0" step="0.01" value={echeqsUsados[e.id]}
                  onChange={(ev) => setEcheqsUsados((m) => ({ ...m, [e.id]: ev.target.value }))}
                  style={{ width: 140, textAlign: 'right' }}
                />
              )}
            </div>
          ))}
        </>
      )}

      {/* COMPROMISO DE PAGO (0068): la promesa con fecha del proveedor
          diferido — prellenada con los días de su ficha, editable y en
          cuotas. Nunca nace en silencio: el tilde decide. */}
      {esDiferido && saldoCuotas > 0.009 && (
        <>
          <div className={s['section-title']}>
            Compromiso de pago · {provElegido?.medioHabitual === 'echeq'
              ? 'Echeq'
              : `Cta cte${provElegido?.diasPago ? ` ${provElegido.diasPago}` : ''}`}
          </div>
          <div className={s.field}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={genComp} onChange={(e) => setGenComp(e.target.checked)} />
              Generar el compromiso por {totalEcheqs > 0.009 ? 'lo que no cubren los echeqs' : 'el saldo en cuenta corriente'}
            </label>
            <div className={s.hint} style={{ margin: '6px 0 0' }}>
              Aparece en Proveedores › Cuentas corrientes y se cierra solo cuando el pago
              salda la factura.
              {provElegido?.medioHabitual === 'echeq'
                ? ' Como cobra con echeq, nace también el echeq en la cartera, pendiente de confirmar: no cuenta como hecho hasta que lo confirmes con sus datos reales.'
                : ''}
            </div>
          </div>
          {genComp && (
            <>
              {cuotasComp.map((k, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                  <span className={s.hint} style={{ width: 70, margin: 0 }}>
                    {cuotasComp.length > 1 ? `Cuota ${i + 1}` : 'Único'}
                  </span>
                  <input
                    type="number" min="0" step="0.01" value={k.importe}
                    onChange={(e) => {
                      setCuotasTocadas(true);
                      setCuotasComp((xs) => xs.map((x, j) => (j === i ? { ...x, importe: e.target.value } : x)));
                    }}
                    style={{ width: 140, textAlign: 'right' }}
                  />
                  <input
                    type="date" value={k.fechaVenc}
                    onChange={(e) => {
                      setCuotasTocadas(true);
                      setCuotasComp((xs) => xs.map((x, j) => (j === i ? { ...x, fechaVenc: e.target.value } : x)));
                    }}
                  />
                  {cuotasComp.length > 1 && (
                    <Btn small onClick={() => {
                      setCuotasTocadas(true);
                      setCuotasComp((xs) => xs.filter((_, j) => j !== i));
                    }}>×</Btn>
                  )}
                </div>
              ))}
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}>
                <Btn small onClick={() => {
                  setCuotasTocadas(true);
                  setCuotasComp((xs) => [...xs, { importe: '', fechaVenc: xs[xs.length - 1]?.fechaVenc || '' }]);
                }}>
                  + Cuota
                </Btn>
                <span className={s.hint} style={{ margin: 0 }}>
                  Suman {money(r2(cuotasComp.reduce((a, k) => a + (Number(k.importe) || 0), 0)))} de {money(saldoCuotas)}
                </span>
              </div>
            </>
          )}
        </>
      )}

      <div className={s.field} style={{ marginTop: 14 }}>
        <label>Observaciones</label>
        <textarea rows="2" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Referencia, remito asociado, etc." />
      </div>
      </>
      )}
      </ModalShell>

      {/* Montado ENCIMA del formulario, que sigue vivo con lo ya cargado. */}
      {busquedaLote && (
        <BusquedaLoteModal
          candidatos={candidatos}
          proveedorNombre={provElegido?.nombre || 'este proveedor'}
          yaCargados={new Set(items.map((it) => parseInt(it.productoId, 10)).filter(Boolean))}
          onAgregar={agregarLote}
          onClose={() => setBusquedaLote(false)}
        />
      )}

      {/* Los dos del pie, encima del formulario, que sigue vivo con lo cargado. */}
      {modalPie === 'bonificacion' && (
        <BonificacionModal
          bruto={bruto}
          pct={bonifPct}
          importeManual={bonifManual}
          onAplicar={(p, imp) => {
            setBonifPct(p);
            setBonifManual(imp === null || imp === '' ? null : Number(imp) || 0);
            setModalPie(null);
          }}
          onQuitar={() => { setBonifPct(''); setBonifManual(null); setModalPie(null); }}
          onClose={() => setModalPie(null)}
        />
      )}
      {modalPie === 'percepciones' && (
        <PercepcionesModal
          proveedorNombre={provElegido?.nombre || 'este proveedor'}
          filas={percCalculadas}
          onAplicar={(filas) => {
            setPercepciones(filas.map((p) => ({
              ...p,
              importeManual: p.importeManual === null || p.importeManual === ''
                ? null
                : Number(p.importeManual) || 0,
            })));
            setModalPie(null);
          }}
          onClose={() => setModalPie(null)}
        />
      )}
      {/* El producto que no estaba: alta y después sus formatos, encima de la factura. */}
      {altaProducto && !altaProducto.prodId && (
        <ProductoFormModal
          inicial={inicialDeRenglon(altaProducto.renglon)}
          alCrear={(r) => setAltaProducto((a) => ({ ...a, prodId: r.id }))}
          alCerrar={() => setAltaProducto(null)}
        />
      )}
      {altaProducto?.prodId && (
        <DetalleProductoModal prodId={altaProducto.prodId} pestana="Formato de Venta" alCerrar={terminarAlta} />
      )}
      {edicion && (
        <ProductoFormModal prodId={edicion.prodId} inicial={inicialDeEdicion(edicion.renglon)} alCerrar={() => setEdicion(null)} />
      )}
    </>
  );
}

/** «Toda esta factura es de Coffit», con el nombre del papel que se carga. */
function textoTodoCoffit(tipo) {
  if (tipo === 'nota_credito') return 'Toda esta nota de crédito es de Coffit';
  if (tipo === 'nota_debito') return 'Toda esta nota de débito es de Coffit';
  if (tipo === 'remito') return 'Todo este remito es de Coffit';
  if (tipo === 'liquidacion') return 'Toda esta liquidación es de Coffit';
  return 'Toda esta factura es de Coffit';
}

function nuevoItem() {
  return {
    productoId: '', bultos: '1', porBulto: '', porDisplay: '', costoBulto: '', descuento: '0', iva: '21', costoAuto: true,
    // 'bulto' (la factura habla en bultos), 'display' (0203) o 'unidad' (entrega suelta, 25/8).
    modo: 'bulto',
    // Del renglón leído del PDF (vacíos si el ítem se cargó a mano). Viajan al
    // guardar y alimentan el mapeo aprendido de artículos del proveedor.
    codigoProveedor: '', descripcionPapel: '',
    // Tildado «para Coffit» (0119). El exclusivo de la ficha lo es siempre.
    paraCafeteria: false,
  };
}

/* ==================================================================== *
 * Pie de la factura: los dos modales chicos
 * ==================================================================== *
 * La bonificación y las percepciones son la EXCEPCIÓN, no la regla: la mayoría
 * de las facturas no traen ninguna. Por eso no viven ocupando el formulario —
 * se agregan con un botón y el pie muestra solo lo que de verdad vino.
 */

/** El descuento general del pie. El % es lo que dice el papel; el importe manda. */
function BonificacionModal({ bruto, pct, importeManual, onAplicar, onQuitar, onClose }) {
  const [p, setP] = useState(pct ?? '');
  const [imp, setImp] = useState(importeManual);
  const calc = r2(bruto * (Number(p) || 0) / 100);
  const importe = Math.min(imp != null ? Number(imp) || 0 : calc, r2(bruto));
  const hay = (Number(pct) || 0) > 0 || (importeManual ?? 0) > 0;

  return (
    <ModalShell
      title="Bonificación de la factura"
      subtitle="El descuento general del pie, aparte de los de cada renglón"
      onClose={onClose}
      footer={[
        ...(hay ? [{ texto: 'Quitar', clase: 'btn-delete', onClick: onQuitar }] : []),
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: onClose },
        { texto: 'Aplicar', clase: 'btn-primary', onClick: () => onAplicar(p, imp) },
      ]}
    >
      <div className={s['form-grid']}>
        <div className={s.field}>
          <label>Bonificación %</label>
          <input
            type="number" min="0" max="99.99" step="any" autoFocus
            placeholder="0"
            value={p}
            onChange={(e) => { setP(e.target.value); setImp(null); }}
          />
        </div>
        <div className={s.field}>
          <label>Importe</label>
          <input
            type="number" min="0" step="any"
            placeholder={money(calc)}
            value={imp != null ? imp : (p ? r2(calc) : '')}
            onChange={(e) => setImp(e.target.value === '' ? null : e.target.value)}
          />
          <div className={s.hint} style={{ margin: '6px 0 0' }}>
            Se calcula solo; corregilo si el papel dice otro número — el proveedor
            redondea a su modo y el total tiene que dar igual.
          </div>
        </div>
      </div>
      <div className={cx(s.callout, s.ok)} style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Subtotal {money(bruto)} − bonificación</span>
        <strong>{money(r2(bruto) - importe)}</strong>
      </div>
    </ModalShell>
  );
}

/**
 * Las percepciones del proveedor, para tildar las que trajo ESTA factura. Acá
 * el check tiene sentido: son una lista corta y conocida, y la pregunta es
 * "¿cuál de estas vino?".
 */
function PercepcionesModal({ proveedorNombre, filas, onAplicar, onClose }) {
  const [borrador, setBorrador] = useState(filas);
  const set = (i, patch) => setBorrador((r) => r.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const total = borrador.reduce(
    (a, p) => a + (p.aplicar ? (p.importeManual != null ? Number(p.importeManual) || 0 : p.calc) : 0),
    0,
  );

  return (
    <ModalShell
      title="Percepciones de la factura"
      subtitle={`Las que ${proveedorNombre} tiene configuradas — tildá la que vino`}
      wide
      onClose={onClose}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: onClose },
        { texto: 'Aplicar', clase: 'btn-primary', onClick: () => onAplicar(borrador) },
      ]}
    >
      <Table cols={[{ h: 'Vino' }, { h: 'Percepción' }, { h: 'Alícuota', num: true }, { h: 'Importe', num: true }]}>
        {borrador.map((p, i) => (
          <tr key={p.id ?? i}>
            <td style={{ width: 60 }}>
              <input
                type="checkbox"
                checked={p.aplicar}
                aria-label={`Aplicar ${p.nombre}`}
                onChange={(e) => set(i, { aplicar: e.target.checked })}
              />
            </td>
            <td>
              {p.nombre}
              <div className={s.hint} style={{ margin: 0 }}>
                sobre {p.base === 'total' ? 'el total con IVA' : 'el neto gravado'}
              </div>
            </td>
            <td className={s.num}>{num(p.alicuota, 2)}%</td>
            <td className={s.num}>
              {p.aplicar ? (
                <input
                  type="number" min="0" step="any" style={{ maxWidth: 140 }}
                  value={p.importeManual != null ? p.importeManual : r2(p.calc)}
                  onChange={(e) => set(i, { importeManual: e.target.value === '' ? null : e.target.value })}
                />
              ) : <span className={s.muted}>{money(p.calc)}</span>}
            </td>
          </tr>
        ))}
      </Table>
      <div className={cx(s.callout, s.ok)} style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Percepciones a sumar al total</span><strong>{money(total)}</strong>
      </div>
      <div className={s.hint}>
        El importe se calcula con la alícuota; corregilo si el papel dice otro. No son IVA: son
        pago a cuenta de otro impuesto y se declaran por separado.
      </div>
    </ModalShell>
  );
}

/* ==================================================================== *
 * Búsqueda en lote
 * ==================================================================== *
 * El Shift+Ins de la caja, versión compras: los productos del proveedor con
 * filtros por texto, marca y categoría, tildado manual y entrada de todos
 * juntos a la factura — cada uno con el costo de este proveedor precargado.
 */
function BusquedaLoteModal({ candidatos, proveedorNombre, yaCargados, onAgregar, onClose }) {
  const [texto, setTexto] = useState('');
  const [marca, setMarca] = useState('');
  const [categoria, setCategoria] = useState('');
  const [checks, setChecks] = useState(() => new Set());

  // Los filtros se arman con lo que este proveedor realmente trae, no con el
  // catálogo entero: ofrecer marcas que él no vende sería ruido.
  const marcas = useMemo(
    () => [...new Set(candidatos.map((c) => c.prod.marca).filter(Boolean))].sort(),
    [candidatos],
  );
  const categorias = useMemo(
    () => [...new Set(candidatos.map((c) => c.prod.categoria).filter(Boolean))].sort(),
    [candidatos],
  );

  const resultados = useMemo(() => {
    const ql = norm(texto);
    return candidatos.filter((c) => {
      if (marca && c.prod.marca !== marca) return false;
      if (categoria && c.prod.categoria !== categoria) return false;
      if (!ql) return true;
      return coincideBusqueda(c, texto);
    }).slice(0, 200);
  }, [candidatos, texto, marca, categoria]);

  const toggle = (id) => setChecks((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const confirmar = () => {
    onAgregar(candidatos.filter((c) => checks.has(c.prod.id)));
  };

  return (
    <ModalShell
      title={`Productos de ${proveedorNombre}`}
      subtitle="Tildá lo que vino y entra todo junto a la factura"
      size="lg"
      onClose={onClose}
      footer={[
        { texto: 'Cancelar', clase: 'btn-ghost', onClick: onClose },
        { texto: checks.size ? `Agregar ${checks.size} ítem(s)` : 'Agregar', clase: 'btn-primary', onClick: confirmar },
      ]}
    >
      <div className={s.toolbar}>
        <input
          type="search" autoFocus style={{ flex: 1, minWidth: 180 }}
          placeholder="Nombre, código interno o código de barras…"
          value={texto} onChange={(e) => setTexto(e.target.value)}
        />
        <select className={s['select-inline']} value={marca} onChange={(e) => setMarca(e.target.value)}>
          <option value="">Todas las marcas</option>
          {marcas.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select className={s['select-inline']} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          <option value="">Todas las categorías</option>
          {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <Table
        cols={[{ h: '' }, { h: 'Producto' }, { h: 'Marca' }, { h: 'Proveedor activo' }, { h: 'Costo de este prov.', num: true }]}
        empty={candidatos.length
          ? 'Sin coincidencias con esos filtros.'
          : `${proveedorNombre} todavía no tiene productos relacionados. Se suman desde el Formato de Compra de cada producto, o creando el producto con su proveedor.`}
      >
        {resultados.map((c) => {
          const ya = yaCargados.has(c.prod.id);
          return (
            <tr
              key={c.prod.id}
              className={ya ? undefined : s.clickable}
              onClick={ya ? undefined : () => toggle(c.prod.id)}
              style={ya ? { opacity: 0.55 } : undefined}
            >
              <td style={{ width: 36 }}>
                {/* En una factura, el mismo producto dos veces es casi siempre un
                    error de carga: el ya cargado no se puede volver a tildar.
                    stopPropagation: sin él, el click en el checkbox dispara
                    también el onClick de la fila y los dos toggles se anulan. */}
                <input
                  type="checkbox"
                  disabled={ya}
                  checked={ya || checks.has(c.prod.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => toggle(c.prod.id)}
                />
              </td>
              <td>
                {c.prod.nombre}
                <div className={s.hint} style={{ margin: 0 }}>
                  {c.prod.codigoPropio ? `#${c.prod.codigoPropio}` : ''}
                  {ya ? ' · ya en la factura' : ''}
                </div>
              </td>
              <td>{c.prod.marca || '—'}</td>
              <td>
                {c.esActivo
                  ? <span className={cx(s.badge, s['badge-entero'])}>este proveedor</span>
                  : c.activoNombre}
              </td>
              <td className={s.num}>
                {c.entry?.costo > 0 ? (
                  <>
                    {money(c.entry.costo)}
                    <div className={s.hint} style={{ margin: 0 }}>
                      bulto {num(c.entry.cantidad || 1, 3)} {unidadDe(c.prod)} · {money(c.entry.costo / (c.entry.cantidad || 1))}/{unidadDe(c.prod).replace('.', '')}
                    </div>
                  </>
                ) : <span className={s.muted}>sin costo</span>}
              </td>
            </tr>
          );
        })}
      </Table>
    </ModalShell>
  );
}

/* ============================== DETALLE DE COMPROBANTE ============================== */
/**
 * LA COMPRA VINO DISTINTA A LO CARGADO (9/10/2026, pedido del dueño). La
 * factura y la liquidación del mismo día se apartaron más de 10 puntos del
 * «Sin factura %» de la ficha. Solo informa: una entrega distinta no cambia el
 * % de los productos (es un promedio); si el proveedor cambió para siempre, se
 * cambia en su ficha y se aplica a todos sus productos desde ahí.
 */
export function MezclaCompraModal({ mezcla: m }) {
  const { closeModal } = useProductos();
  return (
    <ModalShell
      title="Esta compra vino distinta a lo cargado"
      subtitle={m.proveedor}
      onClose={closeModal}
      footer={[{ texto: 'Entendido', clase: 'btn-primary', onClick: closeModal }]}
    >
      <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
        Entre los papeles de ese día, en neto: <strong>{money(m.facturadoNeto)}</strong> con factura A y{' '}
        <strong>{money(m.liquidado)}</strong> en liquidación → <strong>{num(m.porcReal, 1)} % sin factura</strong>.
        Los productos de esta compra tienen cargado <strong>{num(m.porcProductos, 1)} %</strong>
        {Math.abs(m.porcProductos - m.porcFicha) > 0.05 && <> (en la ficha del proveedor: {num(m.porcFicha, 1)} %)</>}.
      </div>
      <p style={{ margin: '12px 0 0' }}>
        <strong>Si fue algo puntual, no hace falta hacer nada:</strong> el % de cada producto es un promedio y una
        entrega distinta no lo cambia. La cuenta del proveedor y el IVA ya quedaron con lo que vino en cada papel.
      </p>
      <p className={s.hint} style={{ margin: '8px 0 0' }}>
        Cuenta solo la factura A (es la que da crédito fiscal), con sus notas de débito y crédito del día; la B y la C
        no entran. Todo en neto, sin IVA ni percepciones.
      </p>
      <p className={s.hint} style={{ margin: '8px 0 0' }}>
        Si el proveedor cambió su forma de facturar: en Proveedores, abrí su ficha, cambiá el «Sin factura %», guardá
        y usá «Aplicar a todos sus productos».
      </p>
    </ModalShell>
  );
}

/** `soloLectura` (11/11/2026): abierto desde el estado de cuenta del proveedor — sin facturar ni tomar pagos.
 * Anular sí (27/11/2026, pedido del dueño): con la misma llave que en Compras, y el estado de cuenta se recarga al cerrar. */
export function ComprobanteDetalleModal({ id, soloLectura = false }) {
  const { store, closeModal, openModal, can } = useProductos();
  const c = store.getComprobante(id);
  if (!c) return null;
  const prov = store.getProveedor(c.proveedorId);
  const suc = c.sucursalId ? store.getSucursal(c.sucursalId) : null;
  const saldo = c.saldo ?? Math.round((c.total - (c.pagado ?? 0)) * 100) / 100;
  // Solo la factura y la ND generan deuda: son las únicas que se pagan.
  /* LISTA DE TIPOS · se puede pagar desde el detalle. Sin la liquidación acá, la
   * deuda de la mitad no facturada no tenía botón Pagar en ningún lado. */
  const puedePagar = c.estado === 'confirmado'
    && (c.tipo === 'factura' || c.tipo === 'liquidacion' || c.tipo === 'nota_debito');
  const puedeTomarPago = puedePagar && !soloLectura;
  /** Un remito confirmado espera SU factura (26/8): el botón vive acá. */
  const puedeFacturar = !soloLectura && can('compras.facturacion') && c.tipo === 'remito' && c.estado === 'confirmado';
  /** Anular (0106): lo que no esté anulado, con la llave de Facturación. */
  const puedeAnular = c.estado !== 'anulado' && can('compras.facturacion');

  const Di = ({ label, children }) => <div className={s.di}><div className={s.l}>{label}</div><div className={s.v}>{children}</div></div>;

  const filas = c.items.map((it, i) => {
    const p = store.getProducto(it.productoId);
    /*
     * COMO LA FACTURA (12/10/2026, pedido del dueño): con el bulto con que se
     * cargó (0161) y bultos enteros, «4 bultos × 14 u.» a $40.270,25 el
     * bulto; abajo, chico, lo que entró al stock (56 u. a $2.876,45).
     */
    const granel = p?.tipo === 'granel';
    const env = envasesDelRenglon(it.cantidad, { porBulto: it.porBulto, porDisplay: it.porDisplay, granel });
    const uni = granel ? 'kg' : 'u.';
    return (
      <tr key={i}>
        <td>
          {p ? p.nombre : '—'}
          {/* La marca CONGELADA en el renglón, no la de la ficha de hoy. */}
          {it.paraCafeteria && <span className={s.hint} style={{ margin: 0 }}> · para Coffit</span>}
        </td>
        <td>{p ? store.presLabel(p, it.presentacionId) : '—'}</td>
        {env ? (
          <>
            <td className={s.num}>
              <strong>{env.n} {nombreEnvase(env.n, env.envase)}</strong> × {num(env.tam, 3)} {uni}
              <div className={s.hint} style={{ margin: 0 }}>{num(it.cantidad, 3)} {uni}</div>
            </td>
            <td className={s.num}>
              <strong>{money(it.costoUnitario * env.tam)}</strong> /{env.envase}
              <div className={s.hint} style={{ margin: 0 }}>{money(it.costoUnitario)} /{uni}</div>
            </td>
          </>
        ) : (
          <>
            <td className={s.num}>{num(it.cantidad, 3)}</td>
            <td className={s.num}>{money(it.costoUnitario)}</td>
          </>
        )}
        <td className={s.num}>{num(it.descuento, 1)}%</td>
        <td className={s.num}>{num(it.iva, 1)}%</td>
        <td className={cx(s.num, s.mono)}>{money(it.subtotal)}</td>
      </tr>
    );
  });

  return (
    <ModalShell
      title={'Comprobante ' + comprobanteNro(c)}
      wide
      onClose={closeModal}
      footer={[
        ...(puedeAnular ? [{ texto: 'Anular', clase: 'btn-delete', onClick: () => openModal('anularComprobante', { id: c.id, soloLectura }) }] : []),
        { texto: 'Cerrar', clase: 'btn-ghost', onClick: closeModal },
        // El circuito del remito (26/8): cuando el papel llega, se convierte acá.
        ...(puedeFacturar
          ? [{ texto: 'Llegó la factura', clase: 'btn-primary', onClick: () => openModal('comprobanteForm', { remito: c }) }]
          : []),
      ]}
    >
      {c.estado === 'anulado' && (
        <div className={cx(s.callout, s.warn)}>
          <strong>Anulado</strong>
          {c.anuladoEn ? ` el ${fmtFecha(c.anuladoEn)}` : ''}
          {c.anuladoPor ? ` por ${store.getUsuario(c.anuladoPor)?.nombre ?? 'un usuario'}` : ''}
          {c.motivoAnulacion ? <>: {c.motivoAnulacion}</> : '.'} No suma stock ni deuda.
        </div>
      )}
      {/* El estado del circuito, dicho arriba de todo: este documento ingresó
          mercadería pero todavía no es deuda ni factura — está esperando. */}
      {c.tipo === 'remito' && c.estado === 'confirmado' && (
        <div className={cx(s.callout, s.warn)}>
          <strong>Remito pendiente de facturar.</strong> La mercadería ya ingresó
          {suc ? ` a ${suc.nombre}` : ''} y se puede vender; el documento no genera deuda. Cuando
          llegue la factura del proveedor, usá <strong>«Llegó la factura»</strong>: este remito pasa
          a ser la factura, sin volver a mover el stock.
        </div>
      )}
      <div className={s['detalle-grid']}>
        <Di label="Tipo"><ComprobanteTag tipo={c.tipo} /></Di>
        <Di label="Estado"><ComprobanteEstadoPill estado={c.estado} /></Di>
        <Di label="Proveedor">{prov ? prov.nombre : '—'}</Di>
        <Di label="Fecha del comprobante">{fmtFecha(c.fecha)}</Di>
        <Di label="Fecha de carga">{c.fechaCarga ? fmtFecha(c.fechaCarga) : '—'}</Di>
        <Di label="Condición">{CONDICIONES_PAGO[c.condicionPago] || c.condicionPago}</Di>
        <Di label="Recepción">{c.recepcion ? 'Sí (ingresó stock)' : 'No'}</Di>
        <Di label="Sucursal">{suc ? suc.nombre : '—'}</Di>
        <Di label="Vencimiento">{c.vencimientoPago ? fmtFecha(c.vencimientoPago) : '—'}</Di>
        <Di label="Total">{money(c.total)}</Di>
      </div>
      {c.observaciones && <div className={s.callout}>{c.observaciones}</div>}

      {/* ---- Lo que costó traerla (0244): los fletes del transporte vinculados a este papel ---- */}
      <FleteDelComprobante id={c.id} />
      {/* ---- Lo que llegó distinto del papel (0248) ---- */}
      <DiferenciasDelPapel id={c.id} />

      <h3 className={s['card-title']}>Ítems</h3>
      <Table cols={[{ h: 'Producto' }, { h: 'Present.' }, { h: 'Cant.', num: true }, { h: 'Costo', num: true }, { h: 'Desc.', num: true }, { h: 'IVA', num: true }, { h: 'Subtotal', num: true }]}>
        {filas}
        {/* Los de prueba (0242): están en el total, pero no son productos ni entraron al stock. */}
        {(c.renglonesPrueba ?? []).map((p, i) => (
          <tr key={`prueba-${i}`}>
            <td>{p.descripcion} <span className={s.hint} style={{ margin: 0 }}> · de prueba</span></td>
            <td className={s.muted}>no entró al stock</td>
            <td className={s.num}>{num(p.cantidad, 3)}</td>
            <td className={s.num}>—</td>
            <td className={s.num}>—</td>
            <td className={s.num}>{num(p.iva, 1)}%</td>
            <td className={cx(s.num, s.mono)}>{money(p.neto)}</td>
          </tr>
        ))}
      </Table>
      {/* El pie, como lo lee el papel: así se puede cuadrar contra la factura. */}
      <div className={cx(s.callout, s.ok)} style={{ marginTop: 12 }}>
        {c.bonificacionImporte > 0.009 && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Subtotal de los ítems</span>
              <strong>{money(c.subtotalNeto + c.bonificacionImporte)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--crm-color-success)' }}>
              <span>Bonificación {c.bonificacion > 0 ? `${num(c.bonificacion, 2)}%` : ''}</span>
              <strong>− {money(c.bonificacionImporte)}</strong>
            </div>
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Neto gravado</span><strong>{money(c.subtotalNeto)}</strong>
        </div>
        {c.netoCafeteria > 0.009 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--crm-color-text-secondary)' }}>
            <span>De eso, para Coffit <span className={s.muted}>· renglones marcados «para Coffit»</span></span>
            <strong>{money(c.netoCafeteria)}</strong>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>IVA</span><strong>{money(c.ivaTotal)}</strong>
        </div>
        {(c.percepciones ?? []).map((p) => (
          <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>
              {p.nombre}
              <span className={s.muted}> · {num(p.alicuota, 2)}% sobre {p.base === 'total' ? 'el total' : 'el neto'}</span>
            </span>
            <strong>{money(p.importe)}</strong>
          </div>
        ))}
        <div
          style={{
            display: 'flex', justifyContent: 'space-between', marginTop: 6, paddingTop: 6,
            borderTop: '1px solid var(--crm-color-border)', fontSize: 16,
          }}
        >
          <strong>TOTAL</strong><strong>{money(c.total)}</strong>
        </div>
        {c.finalCafeteria > 0.009 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--crm-color-text-secondary)' }}>
            <span>Coffit paga <span className={s.muted}>· su parte a precio final, con IVA y percepciones</span></span>
            <strong>{money(c.finalCafeteria)}</strong>
          </div>
        )}
      </div>
      {c.percepcionesTotal > 0.009 && (
        <div className={s.hint}>
          Las percepciones <strong>no son IVA</strong>: son pago a cuenta de otro impuesto y se
          declaran por separado. Están en el total porque hay que pagárselas al proveedor, pero no
          entran en el crédito fiscal de IVA.
        </div>
      )}

      {/* ---- De dónde salió la plata (después de la compra) ----
          Solo para documentos que GENERAN deuda: un remito o una orden de
          compra no deben nada, y un "queda debiendo" ahí mentiría. */}
      {(c.pagos?.length > 0 || (puedePagar && saldo > 0.009)) && (
        <>
          {/* 27/11/2026, pedido del dueño: el detalle es la compra; los pagos, plegados en una línea. */}
          {c.pagos?.length > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary className={s.hint} style={{ cursor: 'pointer' }}>
                Pagos aplicados: {c.pagos.length} por {money(c.pagos.reduce((a, p) => a + (Number(p.importe) || 0), 0))} · ver el detalle
              </summary>
              <Table cols={[{ h: 'Fecha' }, { h: 'Medio' }, { h: 'Origen' }, { h: 'Importe', num: true }]}>
                {c.pagos.map((p) => (
                  <tr key={p.pagoId}>
                    <td>{fmtFecha(p.fecha)}</td>
                    <td>
                      {/* Que se pueda leer de un vistazo por qué a esta factura se
                          le pagó menos: parte fue el flete adelantado al fletero. */}
                      {p.esFlete ? <Pill pill="est-recibida" label="Flete" /> : p.medio}
                    </td>
                    <td>
                      {p.cajaSesionId
                        ? `${p.sucursalNombre || 'sucursal'} · turno #${p.cajaSesionId}${p.usuarioNombre ? ` · ${p.usuarioNombre}` : ''}`
                        : 'Administración (sin caja)'}
                    </td>
                    <td className={s.num}>{money(p.importe)}</td>
                  </tr>
                ))}
              </Table>
            </details>
          )}
          {saldo > 0.009 && (
            <div className={cx(s.callout, s.warn)} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Queda debiendo <strong>{money(saldo)}</strong></span>
              {/*
                La puerta para el caso inverso: la factura ya estaba cargada y el
                pago llegó después. Aplicar SIEMPRE se hace desde el documento —
                acá o en el alta—, nunca desde la bandeja de pagos.
              */}
              {puedeTomarPago && (
                <Btn
                  variant="btn-primary"
                  small
                  onClick={() => openModal('tomarPagosComprobante', { comprobanteId: c.id, proveedorId: c.proveedorId })}
                >
                  Tomar un pago de sucursal
                </Btn>
              )}
            </div>
          )}
        </>
      )}

      {/* LAS DOS PUNTAS DEL VÍNCULO CON LAS NOTAS. El total del papel no cambia
          nunca; lo que cambia es cuánto queda debiéndose por ese documento, y eso
          hay que poder leerlo acá sin cruzar a otra pantalla. */}
      {c.refEtiqueta && (
        <div className={cx(s.callout, s.info)}>
          {c.tipo === 'nota_credito' ? 'Descuenta' : 'Recarga'} <strong>{money(c.total)}</strong>
          {' '}{c.tipo === 'nota_credito' ? 'de' : 'a'} <strong>{c.refEtiqueta}</strong>.
        </div>
      )}

      {(c.notas || []).length > 0 && (
        <>
          <div className={s['section-title']}>Notas que ajustan esta factura</div>
          <Table cols={[{ h: 'Nota' }, { h: 'Fecha' }, { h: 'Importe', num: true }]}>
            {c.notas.map((n) => (
              <tr key={n.id}>
                <td>
                  {n.tipo === 'nota_credito' ? 'NC' : 'ND'} {n.letra} {n.puntoVenta}-{n.numero ?? n.id}
                  {n.observaciones && <div className={s.hint} style={{ margin: 0 }}>{n.observaciones}</div>}
                </td>
                <td>{fmtFecha(n.fecha)}</td>
                <td className={cx(s.num, s.mono)}>
                  <strong>{n.signo > 0 ? '+' : '−'}{money(n.total)}</strong>
                </td>
              </tr>
            ))}
          </Table>
          <div
            style={{
              display: 'flex', justifyContent: 'space-between', marginTop: 8, paddingTop: 8,
              borderTop: '1px solid var(--crm-color-border)',
            }}
          >
            <span>Total del papel {money(c.total)} · ajuste de las notas {money(c.ajuste)} · pagado {money(c.pagado)}</span>
            <strong style={{ fontSize: 16 }}>Queda debiéndose {money(c.saldo)}</strong>
          </div>
          <div className={s.hint}>
            El total del papel no cambia nunca — la factura sigue diciendo {money(c.total)}. Lo que
            cambia es cuánto queda debiéndose por ella, y es lo que la bandeja de pago ofrece.
          </div>
        </>
      )}
    </ModalShell>
  );
}

/* ==================================================================== *
 * ANULAR UN COMPROBANTE (0106)
 * ==================================================================== */

/**
 * La anulación, con la VISTA PREVIA antes de confirmar: qué la frena (con el
 * botón para destrabarlo cuando se puede) y qué se va a deshacer — el stock
 * que sale o vuelve, los costos que vuelven (y los que no, porque alguien los
 * tocó después), las cuotas pendientes y el papel de la bandeja. El motivo es
 * obligatorio: queda escrito en el comprobante. `soloLectura`: viene del estado
 * de cuenta; «Volver» lo devuelve igual que estaba.
 */
export function AnularComprobanteModal({ id, soloLectura = false }) {
  const { store, act, closeModal, openModal, toast } = useProductos();
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const candado = useRef(false);

  const cargar = async () => {
    setError('');
    try { setPlan(await store.anulacionComprobante(id)); } catch (e) { setError(e?.data?.message || 'No se pudo calcular la anulación.'); }
  };
  useEffect(() => { cargar(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const desaplicar = async (imputacionId) => {
    const r = await store.quitarImputacionPago(imputacionId);
    if (!r.ok) { toast(r.error || 'No se pudo desaplicar.', 'err'); return; }
    toast('Pago desaplicado: queda a cuenta del proveedor.', 'ok');
    cargar();
  };

  const anular = async () => {
    if (candado.current || !plan?.puedeAnular || motivo.trim().length < 3) return;
    candado.current = true;
    setEnviando(true);
    try {
      await act(store.anularComprobante(id, motivo.trim()), `${plan.comprobante.etiqueta} anulado.`);
    } finally {
      candado.current = false;
      setEnviando(false);
    }
  };

  const suc = plan?.stock?.sucursalId ? store.getSucursal(plan.stock.sucursalId)?.nombre : '';
  const vuelven = (plan?.costos || []).filter((x) => x.vuelve);
  const quedan = (plan?.costos || []).filter((x) => !x.vuelve);
  const listo = plan?.puedeAnular && motivo.trim().length >= 3;

  return (
    <ModalShell
      title={plan ? `Anular ${plan.comprobante.etiqueta}` : 'Anular comprobante'}
      onClose={closeModal}
      footer={[
        { texto: 'Volver', clase: 'btn-ghost', onClick: () => openModal('comprobanteDetalle', { id, soloLectura }) },
        { texto: enviando ? 'Anulando…' : 'Sí, anular', clase: listo ? 'btn-delete' : 'btn-ghost', onClick: anular, disabled: !listo || enviando },
      ]}
    >
      {error && <div className={cx(s.callout, s.warn)}>{error}</div>}
      {!plan && !error && <div className={s['empty-state']}>Revisando qué deshace la anulación…</div>}
      {plan && (
        <>
          {plan.bloqueos.length > 0 && (
            <div className={cx(s.callout, s.warn)}>
              <strong>Todavía no se puede anular:</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {plan.bloqueos.map((b, i) => <li key={i}>{b}</li>)}
              </ul>
              {plan.pagos.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                  {plan.pagos.map((pg) => (
                    <div key={pg.imputacionId} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ flex: 1 }}>Pago de {money(pg.importe)} · {pg.medio || '—'} · {fmtFecha(pg.fecha)}</span>
                      <Btn small onClick={() => desaplicar(pg.imputacionId)}>Desaplicar</Btn>
                    </div>
                  ))}
                </div>
              )}
              {plan.notas.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                  {plan.notas.map((n) => (
                    <Btn key={n.id} small onClick={() => openModal('comprobanteDetalle', { id: n.id, soloLectura })}>Ver {n.etiqueta}</Btn>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className={s['section-title']}>Qué se deshace</div>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>
              {plan.stock.sentido === 0 && 'No mueve stock (no tuvo recepción de mercadería).'}
              {plan.stock.sentido !== 0 && (
                <>
                  {plan.stock.sentido < 0 ? `Salen de ${suc}` : `Vuelven a ${suc}`}:{' '}
                  {plan.stock.renglones.map((x, i) => (
                    <span key={i} style={x.alcanza ? undefined : { color: 'var(--crm-color-danger)' }}>
                      {i > 0 ? ' · ' : ''}{x.nombre} {num(x.cantidad, 3)} {x.unidad === 'kg' ? 'kg' : 'u.'}
                      {plan.stock.sentido < 0 && <span className={s.muted}> (hay {num(x.hay, 3)})</span>}
                    </span>
                  ))}
                </>
              )}
            </li>
            {vuelven.length > 0 && (
              <li>
                Vuelve el costo anterior: {vuelven.map((x, i) => <span key={i}>{i > 0 ? ' · ' : ''}{x.producto} {money(x.de)} → <strong>{money(x.a)}</strong>{x.bultoDe != null && <> (bulto {num(x.bultoDe, 3)} → <strong>{num(x.bultoA, 3)}</strong>)</>}</span>)}
                <span className={s.muted}> (y con él, el precio de góndola).</span>
              </li>
            )}
            {/* La venta por bulto cerrado que la factura cambió (0243): vuelve con el bulto. */}
            {(plan.ventasPorBulto ?? []).length > 0 && (
              <li>
                Vuelve la venta por bulto cerrado: {plan.ventasPorBulto.map((v, i) => (
                  <span key={i}>{i > 0 ? ' · ' : ''}{v.producto} en {store.state.listasCatalogo?.listas?.find((l) => l.id === v.listaId)?.nombre ?? `la lista ${v.listaId}`} {num(v.despues, 3)} → <strong>{num(v.antes, 3)}</strong></span>
                ))}
                <span className={s.muted}> (si su bulto vuelve).</span>
              </li>
            )}
            {quedan.length > 0 && (
              <li style={{ color: 'var(--crm-color-accent-2)' }}>
                No vuelve: {quedan.map((x, i) => <span key={i}>{i > 0 ? ' · ' : ''}{x.producto} ({x.motivo})</span>)}
              </li>
            )}
            {plan.cuotasPendientes > 0 && <li>Se borran {plan.cuotasPendientes} cuota(s) pendiente(s) de pago.</li>}
            {plan.lectura && <li>La factura vuelve a <strong>Procesamiento de facturas</strong>, para cargarla bien (el archivo se había borrado al cargarla: hay que agregarlo de nuevo).</li>}
            <li>El comprobante no se borra: queda <strong>anulado</strong>, con el motivo y quién lo anuló.</li>
          </ul>

          <div className={s.field} style={{ marginTop: 12 }}>
            <label htmlFor="anular-motivo">Motivo <span className={s.req}>*</span></label>
            <input
              id="anular-motivo"
              value={motivo}
              maxLength={300}
              placeholder="Ej.: se cargó con la cantidad equivocada"
              disabled={!plan.puedeAnular}
              onChange={(e) => setMotivo(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); anular(); } }}
            />
          </div>
        </>
      )}
    </ModalShell>
  );
}
