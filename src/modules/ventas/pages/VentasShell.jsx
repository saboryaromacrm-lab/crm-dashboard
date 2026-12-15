import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useSeccionEnUrl, useSubnavALaVista } from '@core/hooks/useSeccionEnUrl.js';
import { Button } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { PageHeader } from '@shared/components/PageHeader/PageHeader.jsx';
import { FullScreenLoader } from '@shared/components/FullScreenLoader/FullScreenLoader.jsx';
import { cx } from '@shared/utils/classNames.js';
import { arcaPendientes } from '../services/arcaPendientes.js';
import { useVentas } from '../context/VentasContext.jsx';
import { ModalHost } from '../components/ModalHost.jsx';
import { AvisoVentas } from '../components/AvisoVentas.jsx';
import { Btn, s } from '../components/ui.jsx';

import { PosPanel } from '../panels/PosPanel.jsx';
import { ListadoVentasPanel } from '../panels/ListadoVentasPanel.jsx';
import { ArcaCaidasPanel } from '../panels/ArcaCaidasPanel.jsx';
import { VariacionesPanel } from '../panels/VariacionesPanel.jsx';
import { AManoPanel } from '../panels/AManoPanel.jsx';
import { NotasCreditoPanel } from '../panels/NotasCreditoPanel.jsx';
import { PresupuestosPanel } from '../panels/PresupuestosPanel.jsx';
import { ClientesPanel } from '../panels/ClientesPanel.jsx';
import { CobranzasPanel } from '../panels/CobranzasPanel.jsx';
import { ConciliacionMpPanel } from '../panels/ConciliacionMpPanel.jsx';
import { CajaPanel } from '../panels/CajaPanel.jsx';
import { OfertasPanel } from '../panels/OfertasPanel.jsx';
import { AsesorComercialPanel } from '../panels/AsesorComercialPanel.jsx';
import { CambiosPrecioPanel } from '../panels/CambiosPrecioPanel.jsx';
import { CartelesPanel } from '../panels/CartelesPanel.jsx';
import { ConfiguracionPanel } from '../panels/ConfiguracionPanel.jsx';
import { ListasPreciosPanel, EspecialX3VentasPanel } from '../panels/ListasPreciosPanel.jsx';

/** Los `id` coinciden con `VENTAS_PANELS` (config/ventas.config.js). */
const PANEL_COMPONENTS = {
  pos: PosPanel,
  listado: ListadoVentasPanel,
  arca: ArcaCaidasPanel,
  variaciones: VariacionesPanel,
  aMano: AManoPanel,
  notasCredito: NotasCreditoPanel,
  presupuestos: PresupuestosPanel,
  clientes: ClientesPanel,
  cobranzas: CobranzasPanel,
  conciliacionMp: ConciliacionMpPanel,
  caja: CajaPanel,
  ofertas: OfertasPanel,
  asesorComercial: AsesorComercialPanel,
  cambiosPrecio: CambiosPrecioPanel,
  listasPrecios: ListasPreciosPanel,
  especialX3: EspecialX3VentasPanel,
  carteles: CartelesPanel,
  configuracion: ConfiguracionPanel,
};

/**
 * Shell del módulo Ventas: cabecera + sub-sidebar + panel activo. Misma
 * estructura que el shell de inventario para que moverse entre módulos no
 * cambie de idioma visual.
 */
export function VentasShell({ title, subtitle }) {
  const {
    loaded, loadError, recargar, panels, panel, goPanel, toast,
  } = useVentas();
  const [refrescando, setRefrescando] = useState(false);
  const subnavRef = useRef(null);
  useSeccionEnUrl(panel, goPanel, panels.map((x) => x.id));
  useSubnavALaVista(subnavRef, panel);

  /* Las caídas por ARCA: solo se consulta si el rol ve la sección (sin eso,
   * un rol sin el listado se comería un 403 por minuto). */
  const veArca = panels.some((x) => x.id === 'arca');
  const suscribirArca = useCallback((l) => (veArca ? arcaPendientes.subscribe(l) : () => {}), [veArca]);
  const caidasArca = useSyncExternalStore(suscribirArca, arcaPendientes.count, arcaPendientes.count);
  const counts = { arca: caidasArca };

  // Solo se renderiza lo PERMITIDO: si el panel pedido no está en el menú del
  // rol (link viejo, atajo, URL), cae al primero visible — nunca a uno oculto.
  const primero = panels[0]?.id;
  const visible = panels.some((x) => x.id === panel) ? panel : primero;
  const ActivePanel = (visible && PANEL_COMPONENTS[visible]) || null;

  const onRefresh = async () => {
    setRefrescando(true);
    try { await recargar(); toast('Datos actualizados.', 'ok'); }
    catch { toast('No se pudo actualizar.', 'err'); }
    finally { setRefrescando(false); }
  };

  if (!loaded) return <FullScreenLoader label="Cargando ventas…" />;

  if (loadError) {
    return (
      <div>
        <PageHeader title={title} subtitle={subtitle} />
        <div className={cx(s.callout, s.warn)} style={{ maxWidth: 640 }}>
          No se pudo cargar la información desde la API: <strong>{loadError}</strong>
          <div style={{ marginTop: 10 }}>
            <Btn variant="btn-primary" small onClick={onRefresh}>Reintentar</Btn>
          </div>
          <div className={s.hint} style={{ marginTop: 8 }}>
            {String(loadError ?? '').toLowerCase().includes('respuesta')
              ? 'Puede ser un corte momentáneo de conexión: probá “Reintentar”. Si sigue, revisá internet.'
              : 'Si el problema sigue, avisá a soporte con el mensaje de arriba.'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={onRefresh} disabled={refrescando}>
            Actualizar
          </Button>
        }
      />

      {/* El puesto de trabajo (usuario + sucursal) vive en la sesión y se ve
          arriba, al lado del perfil: acá sería repetirlo. */}
      <div className={s.shell}>
        <nav className={s.subnav} aria-label={`Secciones de ${title}`} ref={subnavRef}>
          {panels.map((p) => {
            const Icon = p.icon;
            const count = p.badge ? counts[p.badge] ?? 0 : 0;
            return (
              <button
                key={p.id}
                type="button"
                className={cx(s.subnavItem, panel === p.id && s.subnavItemActive)}
                aria-current={panel === p.id}
                onClick={() => goPanel(p.id)}
              >
                <span className={s.subnavIcon}><Icon fontSize="small" /></span>
                <span className={s.subnavLabel}>{p.label}</span>
                {count > 0 && <span className={s.subnavBadge}>{count}</span>}
              </button>
            );
          })}
        </nav>

        <div className={s.content}>
          {ActivePanel ? <ActivePanel /> : (
            <div className={cx(s.callout, s.warn)}>
              Tu rol no tiene ninguna sección habilitada en este módulo.
            </div>
          )}
        </div>
      </div>

      <ModalHost />
      <AvisoVentas />
    </div>
  );
}
