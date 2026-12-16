/**
 * DEPÓSITOS DEL COLABORADOR (0262) — reglas de pantalla, sin React.
 */

/** Cómo se ve cada estado. */
export const ESTADO = {
  pendiente: { label: 'Para depositar', pill: 'st-comprometido' },
  no_pude: { label: 'No se pudo', pill: 'st-vencido' },
  depositado: { label: 'Depositado', pill: 'st-disponible' },
  controlado: { label: 'Controlado', pill: 'st-disponible' },
  cancelado: { label: 'Cancelado', pill: 'st-retenido' },
};

/** 'AAAA-MM-DD' → 'DD/MM/AAAA', sin pasar por `Date` (que lo correría un día por la zona horaria). */
export const diaVisible = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

/** El importe como lo piden los bancos de acá: sin miles y con coma decimal. */
export const paraElBanco = (n) => Number(n).toFixed(2).replace('.', ',');

const DIA = 86_400_000;
const diaDe = (iso) => new Date(`${iso}T12:00:00`);
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
/** 'AAAA-MM-DD' → «martes 15/12». */
const corto = (iso) => {
  const [, m, d] = iso.split('-');
  return `${DIAS[diaDe(iso).getDay()]} ${Number(d)}/${Number(m)}`;
};

/** «Para cuándo», contado contra hoy: atrasado, hoy, mañana o el día. */
export function cuando(paraCuando, hoy) {
  if (!paraCuando) return null;
  const dias = Math.round((diaDe(paraCuando) - diaDe(hoy)) / DIA);
  if (dias === -1) return { texto: `Atrasado: era para ayer (${corto(paraCuando)})`, urgente: true };
  if (dias < 0) return { texto: `Atrasado: era para el ${corto(paraCuando)}`, urgente: true };
  if (dias === 0) return { texto: 'Para hoy', urgente: true };
  if (dias === 1) return { texto: 'Para mañana', urgente: false };
  return { texto: `Para el ${corto(paraCuando)}`, urgente: false };
}

/** Lo que el dueño tiene que resolver de un pedido abierto, o null. */
export function problema(d) {
  if (d.estado === 'no_pude') return `No se pudo depositar: ${d.motivo}`;
  if (d.estado === 'pendiente' && !d.cuentaId) return 'Falta la cuenta: el proveedor tiene varias o ninguna en su ficha. Elegila en «Corregir».';
  if (d.estado === 'depositado' && !d.movimientoId) return `Se depositó pero el pago no se registró: ${d.errorPago}`;
  return null;
}

/**
 * Los pedidos abiertos en grupos, en el orden en que cada uno los mira. El
 * dueño: lo que tiene que resolver, lo que tiene que controlar y lo que espera.
 * El colaborador: lo que tiene que depositar, lo que no pudo y lo hecho.
 */
export function grupos(lista, esDueno) {
  const de = (f) => lista.filter(f);
  if (esDueno) {
    return [
      { id: 'resolver', titulo: 'Para resolver', items: de((d) => problema(d)) },
      { id: 'controlar', titulo: 'Depositados: mirá la foto y controlalos', items: de((d) => d.estado === 'depositado' && d.movimientoId) },
      { id: 'esperando', titulo: 'Esperando el depósito', items: de((d) => d.estado === 'pendiente' && d.cuentaId) },
    ].filter((g) => g.items.length);
  }
  return [
    { id: 'hacer', titulo: 'Para depositar', items: de((d) => d.estado === 'pendiente') },
    { id: 'no-pude', titulo: 'No los pudiste hacer', items: de((d) => d.estado === 'no_pude') },
    { id: 'hechos', titulo: 'Hechos (falta que los controlen)', items: de((d) => d.estado === 'depositado') },
  ].filter((g) => g.items.length);
}
