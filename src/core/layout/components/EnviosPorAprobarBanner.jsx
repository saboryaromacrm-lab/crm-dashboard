/**
 * UN LOCAL QUIERE MANDAR MERCADERÍA Y ESPERA EL VISTO BUENO (0272).
 * Administración: es la que lo da, desde Almacén › Transferencias. Ahí no se
 * muestra porque ya está arriba de todo; al salir de ahí se vuelve a leer.
 */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { httpClient } from '@core/services/httpClient.js';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';

const CADA_MS = 2 * 60_000;
const COLOR = '#92400e';

export function EnviosPorAprobarBanner() {
  const { esAdmin } = usePermissions();
  const { search } = useLocation();
  const navigate = useNavigate();
  const [envios, setEnvios] = useState([]);
  const leer = esAdmin && new URLSearchParams(search).get('panel') !== 'transferencias';

  useEffect(() => {
    if (!leer) return undefined;
    let vivo = true;
    const pedir = () => httpClient.get('/transferencias/por-aprobar')
      .then((d) => { if (vivo) setEnvios(d ?? []); }).catch(() => { /* el próximo intento */ });
    pedir();
    const t = setInterval(pedir, CADA_MS);
    return () => { vivo = false; clearInterval(t); };
  }, [leer]);

  if (!leer || !envios.length) return null;
  return (
    <div role="status" style={{ padding: '8px 16px', background: '#fffbeb', borderBottom: '1px solid #fcd34d', color: COLOR, fontSize: 13.5, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <strong>
        📦 {envios.length === 1
          ? `${envios[0].origen} quiere enviarle mercadería a ${envios[0].destino} y espera el visto bueno.`
          : `${envios.length} envíos entre locales esperan el visto bueno.`}
      </strong>
      <button
        type="button"
        style={{ border: '1px solid #fcd34d', background: '#fff', color: COLOR, borderRadius: 6, padding: '4px 10px', fontWeight: 700, cursor: 'pointer' }}
        onClick={() => navigate('/almacen?panel=transferencias')}
      >
        Revisar
      </button>
    </div>
  );
}
