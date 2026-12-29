import { Outlet } from 'react-router-dom';
import { Sidebar } from './components/Sidebar/Sidebar.jsx';
import { Topbar } from './components/Topbar/Topbar.jsx';
import { Breadcrumbs } from './components/Breadcrumbs/Breadcrumbs.jsx';
import { MobileNavDrawer } from './components/Sidebar/MobileNavDrawer.jsx';
import { OrdenesWebAlert } from './components/OrdenesWebAlert.jsx';
import { PedidosCafeAlert } from './components/PedidosCafeAlert.jsx';
import { PreciosAlert } from './components/PreciosAlert.jsx';
import { AvisoStock } from './components/AvisoStock.jsx';
import { CajasAbiertasBanner } from './components/CajasAbiertasBanner.jsx';
import { FeriadosBanner } from './components/FeriadosBanner.jsx';
import { ID_AVISOS_IMPORTANTES, RecordatoriosBanner } from './components/RecordatoriosBanner.jsx';
import { AccesosTiendaBanner } from './components/AccesosTiendaBanner.jsx';
import { CuentasVencidasBanner } from './components/CuentasVencidasBanner.jsx';
import { FacturasSinCargarBanner } from './components/FacturasSinCargarBanner.jsx';
import { CuentasCompletasBanner } from './components/CuentasCompletasBanner.jsx';
import { SinCuentasDisponiblesBanner } from './components/SinCuentasDisponiblesBanner.jsx';
import { DireccionViejaBanner } from './components/DireccionViejaBanner.jsx';
import { DepositosBanner } from './components/DepositosBanner.jsx';
import { EnviosPorAprobarBanner } from './components/EnviosPorAprobarBanner.jsx';
import { AvisosArriba } from './components/AvisosArriba.jsx';
import { BarraInferior } from './components/BarraInferior/BarraInferior.jsx';
import { ConsultasRapidas } from '@modules/consultas/ConsultasRapidas.jsx';
import { AvisoPedidosCaja } from '@modules/productos/components/AvisoPedidosCaja.jsx';
import { AvisoSinInternet, SubidaDeVentas } from '@modules/ventas/components/SinInternet.jsx';
import { useUI } from '@core/context/UIContext.jsx';
import { useBreakpoint } from '@core/hooks/useBreakpoint.js';
import { cx } from '@shared/utils/classNames.js';
import styles from './MainLayout.module.css';

/**
 * MAIN LAYOUT (application shell)
 * ============================================================================
 * Mobile-first, responsive shell composed of three regions:
 *   - Sidebar   (fixed on desktop, off-canvas drawer on mobile/tablet)
 *   - Topbar    (header with hamburger, breadcrumbs trigger, user menu)
 *   - Content   (breadcrumbs + routed module page via <Outlet/>)
 *
 * The layout owns NO business logic. Pages are injected by the router; the
 * sidebar is generated from the module registry. This file rarely changes.
 */
export function MainLayout() {
  const { sidebarCollapsed } = useUI();
  const { isDesktop, isMobile } = useBreakpoint();

  return (
    <div
      className={cx(
        styles.layout,
        isDesktop && sidebarCollapsed && styles.collapsed,
        !isDesktop && styles.mobile,
        isMobile && styles.conBarraInferior,
      )}
    >
      {/* Desktop / tablet persistent sidebar */}
      {isDesktop && (
        <aside className={styles.sidebar}>
          <Sidebar />
        </aside>
      )}

      {/* Mobile / tablet off-canvas drawer */}
      {!isDesktop && <MobileNavDrawer />}

      <div className={styles.main}>
        <header className={styles.topbar}>
          <Topbar />
        </header>
        {/* Sin internet, o con ventas hechas sin internet por subir (29/12/2026): a la vista siempre, también en el teléfono. */}
        <SubidaDeVentas />
        <AvisoSinInternet />
        {/* Los avisos IMPORTANTES de una anotación (0227) van acá, FUERA de los
            plegados: en el teléfono no pueden quedar escondidos en «3 avisos».
            RecordatoriosBanner los dibuja en este lugar (portal). */}
        <div id={ID_AVISOS_IMPORTANTES} />
        {/* En el teléfono van plegados en un renglón (AvisosArriba). */}
        <AvisosArriba>
          {/* Los recordatorios de una anotación que le avisaron a ESTE usuario (0219): cualquiera. */}
          <RecordatoriosBanner />
          {/* Depósitos a proveedores (0262): al colaborador, los que tiene que hacer; al dueño, los que tiene que controlar. */}
          <DepositosBanner />
          {/* Mercadería que un local quiere mandarle a otro y espera el visto bueno (0272): administración. */}
          <EnviosPorAprobarBanner />
          {/* Persistente (no se va solo): una caja de un local olvidada abierta. Solo el superadmin lo ve. */}
          <DireccionViejaBanner />
          <CajasAbiertasBanner />
          {/* Pedidos de ingreso a la tienda mayorista esperando (0155). */}
          <AccesosTiendaBanner />
          {/* Clientes que pasaron el plazo de su cuenta corriente y deben (28/10/2026): administración. */}
          <CuentasVencidasBanner />
          {/* Mercadería recibida (tarjeta de Pedidos) sin su factura cargada (7/11/2026): administración. */}
          <FacturasSinCargarBanner />
          {/* Una cuenta disponible de un proveedor quedó cubierta (0238): administración, hasta «Entendido». */}
          <CuentasCompletasBanner />
          {/* Ninguna cuenta disponible abierta, con sugerencias de a quién abrirle una (20/11/2026): administración. */}
          <SinCuentasDisponiblesBanner />
          {/* El próximo feriado, de hoy a 10 días (0182): administración. */}
          <FeriadosBanner />
        </AvisosArriba>

        <main className={styles.content} id="main-content">
          <div className={styles.contentInner}>
            <Breadcrumbs />
            <Outlet />
          </div>
        </main>
      </div>

      {/* Teléfono: Inicio, los módulos más usados y el menú, al alcance del pulgar. */}
      {isMobile && <BarraInferior />}

      {/*
        Dependencia del layout hacia un módulo, deliberada (como el aviso de
        pedidos de la caja, más abajo): son consultas con atajo de teclado
        global (Alt+F5 / Alt+F3) y un atajo global no tiene ninguna ruta de la
        cual colgarse. Montarlo en un módulo lo dejaba muerto en el resto del
        sistema.
      */}
      <ConsultasRapidas />

      {/* Aviso vivo de pedidos del sitio web: suena y avisa en CUALQUIER pantalla. */}
      <OrdenesWebAlert />
      <PedidosCafeAlert />

      {/* Idem para los cambios de precio: el cajero tiene el catálogo en memoria
          y sin este aviso seguiría cobrando el precio viejo. */}
      <PreciosAlert />

      {/* La caja de la Distribuidora le pide a fraccionado (0170): el aviso
          tiene que llegar en cualquier pantalla, como el de órdenes web. */}
      <AvisoPedidosCaja />

      {/* El cartel rojo del stock: al abrir y cada 2 h, para todos menos el superadmin. */}
      <AvisoStock />
    </div>
  );
}
