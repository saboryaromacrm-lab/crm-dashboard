import { useVentas } from '../context/VentasContext.jsx';
import {
  ClienteFormModal, DetalleClienteModal, EliminarClienteModal, ReactivarClienteModal,
} from './modals/ClienteModals.jsx';
import {
  CobranzaFormModal, CobranzaDetalleModal, AnularCobranzaModal,
} from './modals/CobranzaModals.jsx';
import {
  AbrirCajaModal, ArqueoDiaModal, CerrarCajaModal, ControlCajaModal, MovimientoCajaModal, ArqueoTurnoModal,
} from './modals/CajaModals.jsx';
import { CobroModal, VentaEmitidaModal } from './modals/CobroModal.jsx';
import {
  CargaRapidaModal, BusquedaMasivaModal, CargaExtraModal,
  DelegarVentaModal, DescartarVentaModal,
} from './modals/PosModals.jsx';
import {
  ModalidadFormModal, BorrarModalidadModal, ListaFormModal, BorrarListaModal, VerLogicaModal,
  ReglaMarcaFormModal, BorrarReglaMarcaModal,
} from './modals/ListaModals.jsx';
import { OfertaFormModal, BorrarOfertaModal, LinkTiendaOfertaModal } from './modals/OfertaModals.jsx';
import { DetalleVentaModal, AnularVentaModal, NotaCreditoModal } from './modals/VentaModals.jsx';
import { AtarMpModal, ExplicarMpModal } from './modals/ConciliacionMpModals.jsx';
import { TransferenciaAProveedorModal } from './modals/TransferenciaAProveedor.jsx';
import { RelevoModal } from './modals/RelevoModal.jsx';
import { MinimosMarcaModal } from './modals/MinimosMarcaModal.jsx';
import { PedirFraccionadoModal } from './modals/PedirFraccionadoModal.jsx';

/** Un solo modal a la vez: el contexto guarda `{ type, props }`. */
const REGISTRY = {
  clienteForm: ClienteFormModal,
  detalleCliente: DetalleClienteModal,
  eliminarCliente: EliminarClienteModal,
  reactivarCliente: ReactivarClienteModal,
  cobranzaForm: CobranzaFormModal,
  cobranzaDetalle: CobranzaDetalleModal,
  anularCobranza: AnularCobranzaModal,
  abrirCaja: AbrirCajaModal,
  cerrarCaja: CerrarCajaModal,
  // Los días que no son de cierre (18/11/2026): contar y firmar sin cerrar.
  arqueoDia: ArqueoDiaModal,
  controlCaja: ControlCajaModal,
  movimientoCaja: MovimientoCajaModal,
  arqueoTurno: ArqueoTurnoModal,
  modalidadForm: ModalidadFormModal,
  borrarModalidad: BorrarModalidadModal,
  listaForm: ListaFormModal,
  borrarLista: BorrarListaModal,
  reglaMarcaForm: ReglaMarcaFormModal,
  borrarReglaMarca: BorrarReglaMarcaModal,
  ofertaForm: OfertaFormModal,
  borrarOferta: BorrarOfertaModal,
  linkTiendaOferta: LinkTiendaOfertaModal,
  detalleVenta: DetalleVentaModal,
  // Conciliación MP (18/11/2026): atar a mano y explicar lo que queda de un solo lado.
  atarMp: AtarMpModal,
  explicarMp: ExplicarMpModal,
  // La «Transferencia» que fue directo a un proveedor (0246).
  transferenciaAProveedor: TransferenciaAProveedorModal,
  anularVenta: AnularVentaModal,
  notaCredito: NotaCreditoModal,
  verLogica: VerLogicaModal,
  cobro: CobroModal,
  ventaEmitida: VentaEmitidaModal,
  // El relevo de caja (0088): quién está físicamente en la registradora.
  relevo: RelevoModal,
  // Consulta del cajero: qué marcas abren lista y desde cuántas unidades.
  minimosMarca: MinimosMarcaModal,
  // La caja de la Distribuidora le pide un paquete a fraccionado (0170).
  pedirFraccionado: PedirFraccionadoModal,
  cargaRapida: CargaRapidaModal,
  busquedaMasiva: BusquedaMasivaModal,
  cargaExtra: CargaExtraModal,
  delegarVenta: DelegarVentaModal,
  descartarVenta: DescartarVentaModal,
};

export function ModalHost() {
  const { modal } = useVentas();
  if (!modal) return null;
  const Component = REGISTRY[modal.type];
  if (!Component) return null;
  return <Component {...modal.props} />;
}
