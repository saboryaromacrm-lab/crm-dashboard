/**
 * «¿DÓNDE ESTÁ MI PLATA?» — cómo se dicen en pantalla los números de
 * GET /gerencia/plata (crm-api/src/gerencia/plata.ts tiene las reglas).
 */

/** Hasta este importe, una diferencia se considera «cierra» (redondeos de centavos). */
export const TOLERANCIA = 1;

/** El estado del cuadre del efectivo: cierra, sobra o falta. */
export function estadoCuadre(sinExplicar) {
  const v = Number(sinExplicar) || 0;
  if (Math.abs(v) < TOLERANCIA) return { tono: 'ok', texto: 'El efectivo cierra al peso.' };
  if (v > 0) return { tono: 'warn', texto: 'Hay más efectivo del que explican los movimientos.' };
  return { tono: 'danger', texto: 'Falta efectivo que los movimientos no explican.' };
}

/** Lo que dice el historial de saldos de una cuenta: cada diferencia es plata que se movió sin pasar por el ERP. */
export function lecturaDiferencia(dif) {
  const v = Number(dif);
  if (dif == null || !Number.isFinite(v)) return null;
  if (Math.abs(v) < TOLERANCIA) return { tono: 'ok', texto: 'Coincidió con lo que calculaba el ERP.' };
  return v < 0
    ? { tono: 'danger', texto: 'Salió plata que no está cargada en el ERP (pagos, retiros, impuestos, compras con la tarjeta, pase a otra cuenta).' }
    : { tono: 'warn', texto: 'Entró plata que el ERP no conoce (una transferencia que no es venta, un pase desde otra cuenta).' };
}

/** «hace 3 días» / «hoy» desde un instante, para decir qué tan viejo es un saldo cargado. */
export function antiguedad(instante, ahora = new Date()) {
  if (!instante) return '';
  const dias = Math.floor((new Date(ahora).setHours(0, 0, 0, 0) - new Date(instante).setHours(0, 0, 0, 0)) / 86400000);
  if (dias <= 0) return 'hoy';
  if (dias === 1) return 'ayer';
  return `hace ${dias} días`;
}

/** Un saldo cargado hace más de una semana ya no sirve para decir dónde está la plata. */
export const saldoViejo = (instante, ahora = new Date()) => !!instante && (new Date(ahora) - new Date(instante)) > 7 * 86400000;

/** Signo explícito para las diferencias: «+$1.000» / «−$1.000». */
export const conSigno = (v, fmt) => `${v > 0.004 ? '+' : v < -0.004 ? '−' : ''}${fmt(Math.abs(Number(v) || 0))}`;

/* ---------------------------- ¿Cómo terminé el mes? ---------------------------- */

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** «noviembre 2026» para 'AAAA-MM'. */
export function nombreMes(mes) {
  const [a, m] = String(mes ?? '').split('-').map(Number);
  return MESES[m - 1] ? `${MESES[m - 1]} ${a}` : String(mes ?? '');
}

/** 'AAAA-MM' de un día 'AAAA-MM-DD', corrido `n` meses (negativo: para atrás). */
export function mesCorrido(dia, n = 0) {
  const [a, m] = String(dia).split('-').map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/**
 * Los meses que se pueden elegir, del más nuevo al más viejo: el que está en
 * curso (termina «ahora») y los `cuantos` anteriores. Arranca en el pasado,
 * que es el que se mira para saber cómo terminó.
 */
export function mesesParaElegir(hoy, cuantos = 12) {
  return Array.from({ length: cuantos + 1 }, (_, i) => {
    const mes = mesCorrido(hoy, -i);
    return { mes, texto: i === 0 ? `${nombreMes(mes)} (en curso)` : nombreMes(mes) };
  });
}

/** «31/10» de un día 'AAAA-MM-DD'. */
export const diaCorto = (dia) => (dia ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}` : '');
