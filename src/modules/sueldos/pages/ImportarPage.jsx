/**
 * SUELDOS → IMPORTAR (solo el superadmin): trae todo de la app de sueldos. En la app, el dueño baja el archivo con
 * «📦 Exportar todo para el ERP» (Usuarios y permisos); acá se sube, se elige a qué empleado del ERP (el personal de los
 * adelantos de la caja) va cada ficha, y se importa. El servidor reemplaza todo lo de Sueldos y controla que el ERP
 * muestre exactamente lo mismo que la app: si algo no da igual, no queda nada hecho (crm-api/src/sueldos/importar.ts).
 * El archivo va como texto: con el Registro de cambios entero pesa más que el tope de los pedidos JSON.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mui/material';
import { PageHeader } from '@shared/components/PageHeader/PageHeader.jsx';
import { appConfig } from '@core/config/app.config.js';
import { leerSesion } from '@core/auth/sesion.js';
import s from '../styles/Sueldos.module.css';

const NOMBRES = {
  empleados: 'Fichas', movimientos: 'Meses de cada persona', movimientos_sem: 'Semanas', asistencias: 'Asistencias', adelantos: 'Adelantos',
  horas_extra: 'Horas extra', recibos: 'Recibos', sueldos: 'Sueldos', aguinaldos: 'Aguinaldos', agui_pagos: 'Pagos de aguinaldo',
  feriados: 'Feriados', vacaciones: 'Vacaciones', cierres: 'Meses cerrados', registro: 'Registro de cambios',
};

async function mandar(ruta, texto) {
  const r = await fetch(`${appConfig.api.baseUrl}/sueldos/${ruta}`, {
    method: 'POST', body: texto,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8', Authorization: `Bearer ${leerSesion()?.token ?? ''}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `El servidor contestó ${r.status}.`);
  return j;
}

export function ImportarPage() {
  const [texto, setTexto] = useState('');
  const [vista, setVista] = useState(null);
  const [enlaces, setEnlaces] = useState({});
  const [estado, setEstado] = useState({ ocupado: false, error: '', fallas: null, hecho: null });

  async function elegir(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setVista(null); setEstado({ ocupado: true, error: '', fallas: null, hecho: null });
    try {
      const t = await f.text();
      const v = await mandar('importar/ver', t);
      setTexto(t); setVista(v);
      setEnlaces(Object.fromEntries(v.fichas.map((x) => [x.id, x.propuesto])));
      setEstado((x) => ({ ...x, ocupado: false }));
    } catch (err) { setEstado({ ocupado: false, error: err.message, fallas: null, hecho: null }); }
  }

  async function importar() {
    const hay = Object.values(vista.hoy).some((n) => n > 0);
    if (!window.confirm(hay ? 'Sueldos ya tiene datos en el ERP: se REEMPLAZAN todos por los del archivo. ¿Importar?' : '¿Importar todo lo del archivo?')) return;
    setEstado({ ocupado: true, error: '', fallas: null, hecho: null });
    try {
      const r = await mandar('importar', `{"enlaces":${JSON.stringify(enlaces)},"exp":${texto}}`);
      if (!r.ok) setEstado({ ocupado: false, error: r.error, fallas: r.fallas, hecho: null });
      else { setEstado({ ocupado: false, error: '', fallas: null, hecho: r }); setVista(null); setTexto(''); }
    } catch (err) { setEstado({ ocupado: false, error: err.message, fallas: null, hecho: null }); }
  }

  const elegido = (id) => (enlaces[id] === null ? '' : String(enlaces[id]));
  /* Si se cambió a mano, el «por qué» del servidor ya no vale: queda «Elegido a mano». */
  const porque = (f) => (enlaces[f.id] === f.propuesto ? { por: f.por, detalle: f.detalle } : { por: 'mano', detalle: 'Elegido a mano' });
  const cuenta = (por) => (vista?.fichas ?? []).filter((f) => porque(f).por === por).length;
  const usado = (pid, fichaId) => Object.entries(enlaces).some(([f, p]) => p === pid && Number(f) !== fichaId);

  return (
    <div className={s.pagina}>
      <PageHeader title="Importar desde la app de sueldos" subtitle="Trae todo: fichas, liquidaciones, adelantos, asistencias, recibos, aguinaldo, feriados, vacaciones y el Registro de cambios."
        actions={<Button component={Link} to="/sueldos" variant="outlined">Volver a Sueldos</Button>} />
      <ol className={s.pasos}>
        <li>En la app de sueldos, entrá como dueño y en <b>Usuarios y permisos</b> tocá <b>📦 Exportar todo para el ERP</b>.</li>
        <li>Elegí acá ese archivo (queda en Descargas): <input type="file" accept=".json,application/json" onChange={elegir} disabled={estado.ocupado} /></li>
      </ol>
      {estado.ocupado && <p className={s.aviso}>Trabajando…</p>}
      {estado.error && <div className={s.error}><b>{estado.error}</b>
        {estado.fallas && <ul>{estado.fallas.map((f) => <li key={f}>{f}</li>)}</ul>}</div>}
      {estado.hecho && <div className={s.ok}>Listo: se importaron {estado.hecho.filas.empleados} fichas
        {estado.hecho.nuevos ? ` (y ${estado.hecho.nuevos} empleados nuevos en el personal del ERP)` : ''}, y el ERP muestra exactamente lo mismo que la app. <Link to="/sueldos">Ir a Sueldos</Link></div>}
      {vista && <>
        <h3>Exportado el {vista.exportado}</h3>
        <table className={s.tabla}>
          <thead><tr><th>Qué</th><th>En el archivo</th><th>Hoy en el ERP (se reemplaza)</th></tr></thead>
          <tbody>{Object.keys(NOMBRES).map((t) => <tr key={t}><td>{NOMBRES[t]}</td><td>{vista.filas[t]}</td><td>{vista.hoy[t] || '—'}</td></tr>)}</tbody>
        </table>
        <h3>¿Quién es cada uno en el ERP?</h3>
        <p className={s.ayuda}>Es el empleado que se elige al dar un adelanto en la caja: así Sueldos reconoce de quién es cada adelanto.
          Si no está, se crea con el nombre de la ficha (después se ve en Sistema › Usuarios y roles › Empleados).
          Lo más seguro son <b>sus adelantos</b>: los que la app trajo de la caja dicen a qué persona fueron.</p>
        <p className={s.resumen}>
          <span className={s.chipOk}>{cuenta('adelantos')} por sus adelantos</span>
          <span className={s.chipOk}>{cuenta('nombre')} por nombre igual</span>
          {cuenta('parecido') > 0 && <span className={s.chipRevisar}>{cuenta('parecido')} para revisar</span>}
          {cuenta('nuevo') > 0 && <span className={s.chipNuevo}>{cuenta('nuevo')} se crean</span>}
          {cuenta('mano') > 0 && <span className={s.chipOk}>{cuenta('mano')} elegidos a mano</span>}
        </p>
        <table className={s.tabla}>
          <thead><tr><th>Ficha de la app</th><th>Empleado del ERP</th><th>Por qué</th></tr></thead>
          <tbody>{vista.fichas.map((f) => (
            <tr key={f.id} className={[f.activo ? '' : s.baja, { parecido: s.revisar, nuevo: s.nuevo }[porque(f).por] ?? ''].join(' ')}>
              <td>{f.nombre}{f.activo ? '' : ' (de baja)'}</td>
              <td><select value={elegido(f.id)} onChange={(e) => {
                const v = e.target.value;
                setEnlaces((x) => ({ ...x, [f.id]: v === '' ? null : v === 'nuevo' ? 'nuevo' : Number(v) }));
              }}>
                <option value="nuevo">Crear «{f.nombre}»</option>
                <option value="">Sin enlazar</option>
                {vista.personal.map((p) => <option key={p.id} value={p.id} disabled={usado(p.id, f.id)}>{p.nombre}{p.activo ? '' : ' (inactivo)'}</option>)}
              </select></td>
              <td className={s.porque}>{porque(f).detalle}</td>
            </tr>))}</tbody>
        </table>
        <Button variant="contained" onClick={importar} disabled={estado.ocupado}>Importar</Button>
      </>}
    </div>
  );
}
