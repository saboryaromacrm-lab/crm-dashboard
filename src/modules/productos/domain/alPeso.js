/**
 * LA HORMA QUE SE FACTURA AL PESO (25/11/2026, pedido del dueño: «es para
 * Coffit, yo no lo vendo… que me quede bien el precio por kg»).
 *
 * El queso Danbo o el Pategras de La Serenísima están dados de alta por
 * unidad (la horma de 3,5 kg, la de 4 kg): el stock se cuenta en hormas. Pero
 * el papel los cobra en kilos («18,53 × $12.321,60») y la API frena una
 * cantidad con decimales en un producto por unidad. En octubre las hormas
 * entraban en una factura a $0 y la plata se cargaba aparte en «QUESOS A
 * COBRAR COFFIT», así que el costo por kg de Coffit nunca se enteraba.
 *
 * En el modo «al peso» el renglón habla como el papel: la cantidad son los kg
 * y el costo es el $ por kg. Lo que se graba sigue siendo en hormas:
 *   · si las hormas YA ENTRARON (la factura a $0 de antes), este papel no
 *     suma stock y se graba exacto: kg ÷ kg por horma (5,294 hormas), así el
 *     costo por kg que ve Coffit es el del papel al centavo;
 *   · si entran AHORA, se graban hormas enteras (las que llegaron; de entrada
 *     kg ÷ kg por horma redondeado) y el costo por horma es el importe dividido
 *     por ellas: el $/kg de Coffit puede variar un poco según el peso real.
 * El importe del renglón es siempre kg × $/kg, igual al del papel.
 */
import { pesoDe } from './parecidoPapel.js';

/** Los kg de UNA unidad, sacados del nombre («Horma 3.5k», «x4kg», «X2.560KG»); null si no lo dice. */
export function kgPorUnidadDe(nombre) {
  const p = pesoDe(nombre);
  return p?.unidad === 'g' && p.valor > 0 ? p.valor / 1000 : null;
}

/*
 * ¿ESTE RENGLÓN DEL PAPEL VIENE AL PESO? (regla estricta, 28/11/2026)
 *
 * La primera regla (producto por unidad + kg en el nombre + cantidad con
 * decimales) tomó como «al peso» una factura de Angiola con «1,5 bultos» de
 * galletitas «X120G»: 1,5 kg de un paquete de 0,12 kg. Un bulto y medio no es
 * un peso. Ahora TODO esto tiene que cumplirse:
 *
 *   · el producto es por unidad y su nombre dice cuánto pesa;
 *   · es una PIEZA que se pesa: 1 kg o más (una horma, un fiambre). Un paquete
 *     de 120 g no se factura por kilo; desde 250 g solo si el papel dice «KG»;
 *   · la cantidad tiene decimales y alcanza al menos para media pieza;
 *   · el papel NO habla en bultos: ni su unidad (CJ, BU, PQ, DIS…), ni su
 *     descripción («Bulto x 12u.», «Caja x 6»), ni una columna de bultos aparte;
 *   · la cantidad NO es una fracción de bulto del formato: 1,5 × 12 = 18
 *     unidades justas es un bulto y medio, no 1,5 kg;
 *   · si el papel dice que la unidad es «UN», manda el papel: no es al peso.
 *
 * Ante la duda NO es al peso: el renglón se carga en bultos como siempre y
 * quien carga puede pasarlo a «kg (al peso)» con el selector.
 * `renglon`: { cantidad, unidad, descripcion, bultosPapel } como lo leyó la IA
 * (o solo la cantidad). `bulto`: unidades por bulto del formato del proveedor.
 */
const UNIDAD_KG = /^(kg|kgs|k|kilo|kilos|kgr|kilogramo|kilogramos)$/;
const UNIDAD_BULTO = /^(cj|caj|caja|cajas|bu|bto|btos|bul|bulto|bultos|pq|paq|pack|packs|dis|disp|display|displays|fd|fardo|fardos|doc|docena)$/;
const UNIDAD_UNIDAD = /^(u|un|uni|unid|und|unidad|unidades|pza|pieza|piezas)$/;
const HABLA_DE_BULTOS = /\b(bultos?|cajas?|packs?|displays?|fardos?)\b|\bx\s*\d{1,4}(?:[.,]\d+)?\s*(?:u|un|und|unid|unidades)\b/i;
const esEntero = (n) => Math.abs(n - Math.round(n)) < 1e-6;

export function vieneAlPeso(prod, renglon, bulto = 0) {
  const r = renglon != null && typeof renglon === 'object' ? renglon : { cantidad: renglon };
  const q = Number(r.cantidad) || 0;
  const kgU = prod?.tipo === 'entero' ? kgPorUnidadDe(prod.nombre) : null;
  if (kgU == null || !(q > 0) || esEntero(q)) return false;

  const unidad = String(r.unidad ?? '').trim().toLowerCase().replace(/[.\s]/g, '');
  const diceKg = UNIDAD_KG.test(unidad);
  if (UNIDAD_BULTO.test(unidad) || UNIDAD_UNIDAD.test(unidad)) return false;
  if (Number(r.bultosPapel) > 0) return false;
  if (HABLA_DE_BULTOS.test(String(r.descripcion ?? ''))) return false;

  const n = Number(bulto) || 0;
  if (n > 1 && esEntero(q * n)) return false; // un bulto y medio de 12 = 18 unidades
  if (kgU < (diceKg ? 0.25 : 1)) return false; // un paquete no se pesa
  if (q < kgU * 0.5) return false; // ni media pieza
  return true;
}

/** Los kilos del papel escritos en gramos (12.000 por 12 kg): nada que se compra por unidad pesa 100 kg. Misma regla que la API (`kilos-papel.ts`). */
export function kilosDelPapel(kg, cantidad) {
  const k = Number(kg) || 0;
  return Number(cantidad) > 0 && k / Number(cantidad) >= 100 ? k / 1000 : k;
}

/** Las unidades sugeridas para `kg`: redondeado, al menos una. */
export function unidadesSugeridas(kg, kgPorUnidad) {
  const k = Number(kg) || 0;
  const p = Number(kgPorUnidad) || 0;
  return k > 0 && p > 0 ? Math.max(1, Math.round(k / p)) : 0;
}

/** Las unidades que graba el renglón al peso (decimales solo si ya entraron: no mueve stock). */
export function unidadesAlPeso(it) {
  const kg = Number(it.bultos) || 0;
  const p = Number(it.kgPorUnidad) || 0;
  if (!(kg > 0) || !(p > 0)) return 0;
  if (it.yaEntraron) return Math.round((kg / p) * 1e6) / 1e6;
  const n = Number(it.unidadesPeso);
  return Number.isInteger(n) && n > 0 ? n : unidadesSugeridas(kg, p);
}

/**
 * ¿Las hormas de este producto ya entraron? Sí si el último papel de este
 * proveedor que lo trae lo cobró a menos de $1 (la horma a $0 o $0,10 «con
 * confirmación de peso»). `comprobantes`: los que tiene la pantalla.
 */
export function yaEntraronSegunHistorial(comprobantes, productoId, proveedorId) {
  const pid = Number(productoId);
  const ultimo = (comprobantes || [])
    .filter((c) => c.proveedorId === Number(proveedorId) && c.estado === 'confirmado'
      && ['factura', 'liquidacion', 'remito'].includes(c.tipo)
      && (c.items || []).some((x) => Number(x.productoId) === pid))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || b.id - a.id)[0];
  if (!ultimo) return false;
  const renglon = ultimo.items.find((x) => Number(x.productoId) === pid);
  return (Number(renglon.costoUnitario) || 0) < 1;
}

/**
 * CUÁNTO LE QUEDA A COFFIT POR UNIDAD Y POR KILO (18/12/2026, pedido de Lucas
 * en Almacén › Coffit: «quiero ver cuánto queda precio por kg o por unidad»).
 * `importe` es lo del renglón a su cuenta (precio final). Los kilos, en orden:
 * los del renglón (papel, granel o paquete) o los del nombre × la cantidad
 * («x450grs»); un líquido («x1lt», «x200ml») da el precio por litro.
 * → { porU, porKg, porL }, cada uno null si no se puede saber.
 */
export function precioPorMedida({ importe, cantidad, unidad, kg, nombre }) {
  const imp = Math.abs(Number(importe) || 0);
  const cant = Math.abs(Number(cantidad) || 0);
  const out = { porU: null, porKg: null, porL: null };
  if (!(imp > 0) || !(cant > 0)) return out;
  if (unidad !== 'kg') out.porU = imp / cant;
  if (Number(kg) > 0) { out.porKg = imp / Math.abs(Number(kg)); return out; }
  if (unidad === 'kg') { out.porKg = imp / cant; return out; }
  const p = pesoDe(nombre);
  if (p?.valor > 0 && p.unidad === 'g') out.porKg = imp / (cant * p.valor / 1000);
  if (p?.valor > 0 && p.unidad === 'ml') out.porL = imp / (cant * p.valor / 1000);
  return out;
}
