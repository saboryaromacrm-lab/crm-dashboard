/**
 * SUELDOS → LOCALES Y SUCURSALES (solo el superadmin): a qué sucursal de Gerencia › Resultados va el sueldo de quien
 * trabaja en cada local de Sueldos (el local de cada persona se pone en Sueldos › Registros). Sin elegir, va a la
 * sucursal que se llama igual; si no hay ninguna, se reparte entre las sucursales por ventas.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@shared/components/PageHeader/PageHeader.jsx';
import { httpClient } from '@core/services/httpClient.js';
import s from '../styles/Sueldos.module.css';

export function LocalesPage() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    httpClient.get('/sueldos/locales').then(setDatos).catch((e) => setError(e?.message || 'No se pudieron leer los locales.'));
  }, []);

  async function elegir(id, sucursalId) {
    setError('');
    try { setDatos(await httpClient.post('/sueldos/locales', { id, sucursalId: sucursalId === '' ? null : Number(sucursalId) })); }
    catch (e) { setError(e?.message || 'No se pudo guardar.'); }
  }

  const nombre = (id) => datos?.sucursales.find((x) => x.id === id)?.nombre;
  return (
    <div className={s.pagina}>
      <PageHeader title="Locales y sucursales" subtitle="A qué sucursal de Resultados va el sueldo de quien trabaja en cada local de Sueldos." />
      <p className={s.ayuda}>
        El local de cada persona se pone en Sueldos › Registros. Sin elegir, va a la sucursal que se llama igual; si no hay
        ninguna, su sueldo se reparte entre las sucursales por lo que vende cada una. Quien no tiene local, también.
      </p>
      {error && <div className={s.error}>{error}</div>}
      {!datos ? !error && <div className={s.aviso}>Cargando…</div> : !datos.locales.length ? <div className={s.aviso}>Sueldos todavía no tiene locales.</div> : (
        <table className={s.tabla}>
          <thead><tr><th>Local de Sueldos</th><th>Sucursal en Resultados</th></tr></thead>
          <tbody>
            {datos.locales.map((l) => (
              <tr key={l.id} className={l.activo ? '' : s.baja}>
                <td>{l.nombre}{l.activo ? '' : ' (dado de baja)'}</td>
                <td>
                  <select value={l.elegida ?? ''} onChange={(e) => elegir(l.id, e.target.value)} aria-label={`Sucursal de ${l.nombre}`}>
                    <option value="">{l.igual ? `${nombre(l.igual)} (se llama igual)` : 'Ninguna: se reparte por ventas'}</option>
                    {datos.sucursales.filter((x) => x.activa || x.id === l.elegida).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Link to="/sueldos">← Volver a Sueldos</Link>
    </div>
  );
}
