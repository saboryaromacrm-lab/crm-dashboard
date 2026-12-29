/**
 * LO QUE EL ERP GUARDA EN LA PC PARA TRABAJAR SIN INTERNET (29/12/2026).
 * ============================================================================
 * IndexedDB y no localStorage: entra el catálogo entero, sobrevive a cerrar el
 * navegador o apagar la PC, y varias escrituras entran juntas o no entra ninguna.
 *
 *   copias   lo último que contestó el servidor (precios, clientes, caja). Se
 *            borran al cerrar la sesión.
 *   tickets  las ventas en curso con cambios que el servidor todavía no tiene.
 *   cola     las ventas COBRADAS sin internet. Solo se borran cuando el servidor
 *            confirma que las tiene; ni cerrar la sesión las toca.
 */
const TIENDAS = ['copias', 'tickets', 'cola'];

let abierta = null;
function abrir() {
  abierta ??= new Promise((ok, mal) => {
    const pedido = indexedDB.open('erp-sin-internet', 1);
    pedido.onupgradeneeded = () => TIENDAS.forEach((t) => pedido.result.createObjectStore(t));
    pedido.onsuccess = () => {
      pedido.result.onclose = () => { abierta = null; };
      ok(pedido.result);
    };
    pedido.onerror = () => { abierta = null; mal(pedido.error); };
  });
  return abierta;
}

/** `strict`: no se da por guardado hasta que está en el disco. Un corte de luz no se lleva una venta. */
async function operar(tiendas, modo, hacer, durability = 'strict') {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const tx = db.transaction(tiendas, modo, { durability });
    const pedido = hacer(tx);
    tx.oncomplete = () => ok(pedido?.result);
    tx.onabort = () => mal(tx.error ?? new Error('No se pudo guardar en esta PC.'));
  });
}

export const almacen = {
  leer: (tienda, clave) => operar(tienda, 'readonly', (tx) => tx.objectStore(tienda).get(clave)),
  todos: (tienda) => operar(tienda, 'readonly', (tx) => tx.objectStore(tienda).getAll()),
  guardar: (tienda, clave, valor) => almacen.escribir([[tienda, clave, valor]]),
  borrar: (tienda, clave) => almacen.escribir([[tienda, clave]]),
  /** Como `guardar`, pero solo si todavía está: lo que ya se borró no vuelve. */
  actualizar: (tienda, clave, valor) => operar(tienda, 'readwrite', (tx) => {
    const t = tx.objectStore(tienda);
    const esta = t.getKey(clave);
    esta.onsuccess = () => { if (esta.result !== undefined) t.put(valor, clave); };
  }),
  /** Varias escrituras juntas, `[tienda, clave, valor]`: entran todas o ninguna. Sin valor, borra. */
  escribir: (cambios) => operar([...new Set(cambios.map(([t]) => t))], 'readwrite', (tx) => {
    for (const [tienda, clave, valor] of cambios) {
      if (valor === undefined) tx.objectStore(tienda).delete(clave);
      else tx.objectStore(tienda).put(valor, clave);
    }
  }),
};

/* ---------------------------- Copias de lectura ---------------------------- */

const claveCopia = (usuarioId, ruta) => `${usuarioId}|${ruta}`;

export const copias = {
  leer: (usuarioId, ruta) => almacen.leer('copias', claveCopia(usuarioId, ruta)).catch(() => undefined),
  /** Si no entra (disco lleno, ventana privada) no pasa nada: el dato ya se está mostrando. */
  guardar: (usuarioId, ruta, valor) => operar(
    'copias', 'readwrite', (tx) => { tx.objectStore('copias').put(valor, claveCopia(usuarioId, ruta)); }, 'relaxed',
  ).catch(() => {}),
  borrarDe: (usuarioId) => operar('copias', 'readwrite', (tx) => {
    tx.objectStore('copias').delete(IDBKeyRange.bound(claveCopia(usuarioId, ''), claveCopia(usuarioId, '\uffff')));
  }).catch(() => {}),
};
