/**
 * EL AVISO DE LOS DEPÓSITOS (0262). Al colaborador: lo que tiene que
 * depositar. Al dueño: lo que tiene que controlar o resolver (no se pudo, se
 * depositó y el pago no entró, falta la cuenta). En la sección misma no se
 * muestra: ahí ya está todo a la vista.
 */
import { useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import { depositos } from '@core/services/depositos.js';

const COLOR = '#1e3a8a';
const boton = { border: '1px solid #93c5fd', background: '#fff', color: COLOR, borderRadius: 6, padding: '4px 10px', fontWeight: 700, cursor: 'pointer' };
const sinSuscribir = () => () => {};
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

export function DepositosBanner() {
  const { canAny } = usePermissions();
  const puede = canAny(['depositos.hacer', 'gerencia.cashflow']);
  const d = useSyncExternalStore(puede ? depositos.subscribe : sinSuscribir, depositos.datos);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!puede || !d.aviso || pathname.startsWith('/depositos')) return null;

  const texto = d.esDueno
    ? [
      d.paraControlar && plural(d.paraControlar, 'depósito hecho para controlar', 'depósitos hechos para controlar'),
      d.noPude && plural(d.noPude, 'que no se pudo hacer', 'que no se pudieron hacer'),
      d.sinRegistrar && plural(d.sinRegistrar, 'depositado sin el pago registrado', 'depositados sin el pago registrado'),
      d.sinCuenta && plural(d.sinCuenta, 'sin cuenta del proveedor', 'sin cuenta del proveedor'),
    ].filter(Boolean).join(' · ')
    : `Tenés ${plural(d.pendientes, 'depósito para hacer', 'depósitos para hacer')}.`;

  return (
    <div role="status" style={{ padding: '8px 16px', background: '#eff6ff', borderBottom: '1px solid #93c5fd', color: COLOR, fontSize: 13.5, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <strong>🏦 Depósitos: {texto}</strong>
      <button type="button" style={boton} onClick={() => navigate('/depositos')}>Ir a Depósitos</button>
    </div>
  );
}
