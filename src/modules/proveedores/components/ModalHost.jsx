import { useProveedores } from '../context/ProveedoresContext.jsx';
import { FichaProveedorModal } from './modals/FichaModals.jsx';
import { ImportarProveedoresModal } from './modals/ImportarProveedoresModal.jsx';
import { SolicitarPedidosModal, PedidoNotasModal } from './modals/PedidosModals.jsx';
import { CompromisoModal, PagarCompromisoModal } from './modals/CompromisosModals.jsx';
import { ConfirmarEcheqModal, EcheqModal, FacturasEcheqModal } from './modals/EcheqsModals.jsx';
import { AjusteModal, BorrarAjusteModal } from './modals/EdocModals.jsx';
import { FacturasMesModal } from './modals/FacturasMesModal.jsx';
import { PagoProveedorModal, AnularPagoModal, AplicarPagoModal, EditarPagoModal } from './modals/PagosModals.jsx';
import { AnularPagoConNotaModal, AnularPagoPropioModal, CuentaDisponibleModal, PagoPropioModal, ResumenCuentaModal } from './modals/CuentasDisponiblesModals.jsx';
import { StockProveedorModal, IngresosProveedorModal } from './ProveedorMenu.jsx';
import { DetalleReposicionModal, MandarReposicionModal, RecibirReposicionModal } from './modals/ReposicionesModals.jsx';
import { ResolverDiferenciaModal } from './modals/DiferenciasModals.jsx';

/** Un solo host: el contexto dice qué modal está abierto y con qué props.
 *  El estado de cuenta ya NO es un modal: es la pantalla EdocProveedorPage. */
const MODALS = {
  ficha: FichaProveedorModal,
  // El padrón del sistema viejo, en una pasada (26/8; acá desde el 27/8).
  importarProveedores: ImportarProveedoresModal,
  solicitarPedidos: SolicitarPedidosModal,
  pedidoNotas: PedidoNotasModal,
  compromiso: CompromisoModal,
  pagarCompromiso: PagarCompromisoModal,
  echeq: EcheqModal,
  confirmarEcheq: ConfirmarEcheqModal,
  facturasEcheq: FacturasEcheqModal,
  ajuste: AjusteModal,
  borrarAjuste: BorrarAjusteModal,
  // El proveedor que junta los remitos y factura a fin de mes (0158).
  facturasMes: FacturasMesModal,
  pagoProveedor: PagoProveedorModal,
  anularPago: AnularPagoModal,
  aplicarPago: AplicarPagoModal,
  // Modificar un pago desde el estado de cuenta (19/11/2026).
  editarPago: EditarPagoModal,
  // Cuentas disponibles (0095): el balde y su resumen para el proveedor.
  cuentaDisponible: CuentaDisponibleModal,
  resumenCuenta: ResumenCuentaModal,
  pagoPropio: PagoPropioModal,
  anularPagoPropio: AnularPagoPropioModal,
  anularPagoConNota: AnularPagoConNotaModal,
  // El menú del nombre en las tarjetas de Pedidos (5/10/2026).
  stockProveedor: StockProveedorModal,
  ingresosProveedor: IngresosProveedorModal,
  // Cambios de mercadería con el proveedor (0202).
  mandarReposicion: MandarReposicionModal,
  recibirReposicion: RecibirReposicionModal,
  reposicion: DetalleReposicionModal,
  resolverDiferencia: ResolverDiferenciaModal,
};

export function ModalHost() {
  const { modal } = useProveedores();
  if (!modal) return null;
  const Cmp = MODALS[modal.type];
  return Cmp ? <Cmp {...modal.props} /> : null;
}
