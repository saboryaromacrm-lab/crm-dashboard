/**
 * SUELDOS — el marco. Las pantallas de la app de sueldos (public/sueldos-pantallas: index.html y asistencia.html, con
 * su app.js, registros.js y estilos; nacieron como copia de la app, retirada el 9/12/2026: ahora son del ERP) viven en este iframe, en
 * el mismo sitio que el panel. Sus pedidos a api.php & cía. los pasa public/sueldos-pantallas/puente.js a la API del
 * ERP (/api/sueldos/…) con la sesión de este panel, que se le presta acá (window.__erpSueldos): hay UNA sola sesión
 * y se cierra con el panel. Quien solo tiene la planilla de asistencias, o llega con ?planilla=1 (el botón de la app
 * que la abre aparte), entra a la planilla. Irse a otra pantalla del ERP con renglones de la Liq. semanal sin guardar
 * pregunta antes, como la app al cerrar la página (window.__sinGuardar lo agrega el parche de la copia).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { Button } from '@mui/material';
import { httpClient } from '@core/services/httpClient.js';
import { appConfig } from '@core/config/app.config.js';
import { leerSesion } from '@core/auth/sesion.js';
import { useAuth } from '@core/auth/AuthContext.jsx';
import s from '../styles/Sueldos.module.css';

export function SueldosPage() {
  const { logout } = useAuth();
  const [params] = useSearchParams();
  const [yo, setYo] = useState(null);
  const [error, setError] = useState('');
  const marco = useRef(null);
  const alto = useAltoHastaAbajo(marco);
  const bloqueo = useBlocker(({ currentLocation, nextLocation }) =>
    currentLocation.pathname !== nextLocation.pathname && !!marco.current?.contentWindow?.__sinGuardar?.());
  useEffect(() => {
    if (bloqueo.state !== 'blocked') return;
    if (window.confirm('Hay renglones de la Liq. semanal sin guardar. Si salís, se pierden. ¿Salir igual?')) bloqueo.proceed();
    else bloqueo.reset();
  }, [bloqueo]);

  useEffect(() => {
    let vivo = true;
    httpClient.get('/sueldos/yo').then((r) => {
      if (!vivo) return;
      window.__erpSueldos = {
        api: `${appConfig.api.baseUrl}/sueldos/`,
        token: () => leerSesion()?.token ?? '',
        sinSesion: () => logout(),
        yo: r,
      };
      setYo(r);
    }).catch((e) => { if (vivo) setError(e?.message || 'No se pudo abrir Sueldos.'); });
    return () => { vivo = false; delete window.__erpSueldos; };
  }, [logout]);

  if (error) return <div className={s.aviso}>{error}</div>;
  if (!yo) return <div className={s.aviso}>Cargando…</div>;
  if (!yo.entra) return <div className={s.aviso}>No tenés acceso a Sueldos. Lo da el dueño (superadmin) en Sueldos → Usuarios y permisos.</div>;
  const planilla = yo.soloPlanilla || params.get('planilla') === '1';
  if (planilla && !yo.planilla) return <div className={s.aviso}>No tenés permiso para la planilla de asistencias.</div>;
  return (
    <>
      {/* «Importar desde la app de sueldos» ya no va a la vista (9/12/2026): la app se retiró y lo importado está acá;
          volver a importar REEMPLAZA todo lo cargado en el ERP. La pantalla sigue en /sueldos/importar por si hiciera falta. */}
      {yo.dueno && !planilla && (
        <div className={s.barra}>
          <Button component={Link} to="/sueldos/locales" size="small" variant="outlined">Locales y sucursales</Button>
        </div>
      )}
      <iframe ref={marco} className={s.marco} style={alto ? { height: alto } : undefined} title="Sueldos"
        src={`/sueldos-pantallas/${planilla ? 'asistencia' : 'index'}.html`} />
    </>
  );
}

/**
 * EL MARCO VA HASTA ABAJO DE LA PANTALLA, NI MÁS NI MENOS (9/12/2026): así hay UNA sola barra para bajar (la de
 * Sueldos), no la de la página y la del marco una adentro de la otra. El alto sale de dónde empieza el marco (cambia
 * con los avisos de arriba, que aparecen y se cierran) hasta el borde de abajo, menos el margen de la página y la
 * barra del teléfono. No crece con lo de adentro: las ventanas de Sueldos se centran en lo que se ve.
 */
function useAltoHastaAbajo(ref) {
  const [alto, setAlto] = useState(null);
  useLayoutEffect(() => {
    const medir = () => {
      const el = ref.current;
      if (!el) return;
      const arriba = el.getBoundingClientRect().top + window.scrollY;
      const css = getComputedStyle(el);
      const abajo = 24 + (parseFloat(css.getPropertyValue('--crm-barra-inferior')) || 0);
      setAlto(Math.max(480, Math.floor(window.innerHeight - arriba - abajo)));
    };
    medir();
    window.addEventListener('resize', medir);
    const ro = new ResizeObserver(medir);
    ro.observe(document.body);
    return () => { window.removeEventListener('resize', medir); ro.disconnect(); };
  });
  return alto;
}
