/**
 * VENTAS — menú interno del módulo.
 * ============================================================================
 * Es DATO, no lógica: el shell arma el sub-sidebar a partir de esta lista y
 * `VentasShell` resuelve el componente por `id`. El primer panel que el rol
 * tenga permitido es con el que abre el módulo.
 *
 * El ORDEN sigue el día del mostrador: se vende (Punto de venta), se maneja el
 * turno (Caja) y se cotiza (Presupuestos de mostrador). Los pedidos y los
 * presupuestos de la tienda online viven en su módulo (25/10/2026). Después viene lo que se consulta de vez en cuando
 * —clientes, cobranzas— y al final lo que se configura y casi no se toca.
 */
import CloudOffIcon from '@mui/icons-material/CloudOff';
import Filter3Icon from '@mui/icons-material/Filter3';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import RequestQuoteIcon from '@mui/icons-material/RequestQuote';
import PeopleAltIcon from '@mui/icons-material/PeopleAlt';
import PaymentsIcon from '@mui/icons-material/Payments';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import SettingsIcon from '@mui/icons-material/Settings';
import PercentIcon from '@mui/icons-material/Percent';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import EditNoteIcon from '@mui/icons-material/EditNote';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import AssignmentReturnIcon from '@mui/icons-material/AssignmentReturn';

/**
 * `permiso`: clave de sección del catálogo — sin ella, el panel no existe para
 * ese rol. `badge`: clave del contador que muestra el shell al lado del label.
 *
 * La administración del sitio web NO está acá: es su propio módulo (`/web`),
 * con su entrada en el sidebar y sus cinco secciones.
 */
export const VENTAS_PANELS = [
  { id: 'pos', label: 'Punto de venta', icon: PointOfSaleIcon, permiso: 'ventas.pos' },
  /* ORDEN DEL DUEÑO (3/10/2026): Punto de venta, Caja, Ventas, Clientes,
     Cobranzas y Carteles — la caja pegada al mostrador, que es donde se abre
     y se cierra el turno. Caídas por ARCA sigue al listado (son ventas). */
  { id: 'caja', label: 'Caja', icon: AccountBalanceWalletIcon, permiso: 'ventas.caja' },
  { id: 'listado', label: 'Ventas', icon: ReceiptLongIcon, permiso: 'ventas.listado' },
  /* Las cobradas que ARCA no pudo facturar (26/9/2026): misma llave que el
     listado, porque el que vende es el que tiene que dejarlas en regla. */
  { id: 'arca', label: 'Caídas por ARCA', icon: CloudOffIcon, permiso: 'ventas.listado', badge: 'arca' },
  /* Todas las notas de crédito y devoluciones de ticket, detalladas (19/11/2026): misma llave que el listado. */
  { id: 'notasCredito', label: 'Notas de crédito', icon: AssignmentReturnIcon, permiso: 'ventas.listado' },
  /* Lo cobrado con «Cargo extra» escribiendo el nombre (5/11/2026): misma llave que el listado. */
  { id: 'aMano', label: 'Cargados a mano', icon: EditNoteIcon, permiso: 'ventas.listado' },
  /* Cuánto subió o bajó lo vendido entre dos períodos (14/10/2026). Sin costos. */
  { id: 'variaciones', label: 'Variaciones', icon: CompareArrowsIcon, permiso: 'ventas.variaciones' },
  /* Los de MOSTRADOR (25/10/2026): los de la tienda están en Tienda online › Presupuestos. */
  { id: 'presupuestos', label: 'Presupuestos', icon: RequestQuoteIcon, permiso: 'ventas.presupuestos' },
  { id: 'clientes', label: 'Clientes', icon: PeopleAltIcon, permiso: 'ventas.clientes' },
  { id: 'cobranzas', label: 'Cobranzas', icon: PaymentsIcon, permiso: 'ventas.cobranzas' },
  /* Los cobros electrónicos contra lo que entró a la cuenta de Mercado Pago (18/11/2026). */
  { id: 'conciliacionMp', label: 'Conciliación MP', icon: FactCheckIcon, permiso: 'ventas.conciliacion_mp' },
  /* 14/12/2026, pedido del dueño: «Acciones de descuentos» (las ofertas y las promos por cantidad). El id no cambia: links y permisos. */
  { id: 'ofertas', label: 'Acciones de descuentos', icon: LocalOfferIcon, permiso: 'ventas.ofertas' },
  /* La IA especialista en ofertas, combos, fechas, tienda online y por vencer
     (0193, 21/10/2026): el superadmin y los administradores (`ventas.asesor`). */
  { id: 'asesorComercial', label: 'Asesor comercial', icon: AutoAwesomeIcon, permiso: 'ventas.asesor' },
  { id: 'cambiosPrecio', label: 'Cambios de precio', icon: TrendingUpIcon, permiso: 'ventas.cambios' },
  /* LISTAS DE PRECIOS (3/10/2026, pedido del dueño: estaba en Compras). Mismo
     permiso que allá —`compras.productos`— porque muestra costos. */
  { id: 'listasPrecios', label: 'Listas de precios', icon: PercentIcon, permiso: 'compras.productos' },
  /* ESPECIAL X3 (15/12/2026, pedido de Lucas): la venta de a 3, en su propia sección. Abre con la llave de Listas de
     precios o con la suya (28/12/2026, para el rol de Ori: la sección sola, sin las fichas ni los costos de Compras). */
  { id: 'especialX3', label: 'ESPECIAL X3', icon: Filter3Icon, permiso: ['compras.productos', 'ventas.especial_x3'] },
  /* `ventas.carteles` es de fábrica para todos los roles (ver `permisos-base.ts`
     en la API): rehacer el cartel de un estante es trabajo de mostrador. Pedía
     `ventas.cambios`, que es la llave de los CAMBIOS DE PRECIO — usarla para
     esto obligaba a abrir de más por la puerta de al lado. */
  { id: 'carteles', label: 'Carteles de góndola', icon: LocalOfferIcon, permiso: 'ventas.carteles' },
  /* El Formato de venta vive adentro, como primera pestaña (28/9/2026, pedido
     del dueño): por eso la sección abre con cualquiera de las dos llaves. La
     Tienda online se mudó a Tienda online › Configuración (16/10/2026). */
  { id: 'configuracion', label: 'Configuración', icon: SettingsIcon, permiso: ['ventas.configuracion', 'ventas.listas'] },
];
