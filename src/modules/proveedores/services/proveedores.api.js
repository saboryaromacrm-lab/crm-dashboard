/**
 * CAPA DE API DEL MÓDULO PROVEEDORES (0068)
 * ============================================================================
 * Funciones puras contra `crm-api`. El módulo gira alrededor de la relación
 * con el proveedor — la deuda misma nace en Compras (comprobantes) y se
 * cancela en pagos: acá se la mira (EDOC), se la promete (compromisos y
 * echeqs) y se coordina el pedirle (kanban).
 */
import { httpClient, HttpError } from '@core/services/httpClient.js';

export function errorMsg(e) {
  if (e instanceof HttpError) {
    const d = e.data;
    if (typeof d === 'string' && d) return d;
    const m = d?.message;
    if (Array.isArray(m)) return m.join(' · ');
    if (typeof m === 'string' && m) return m;
    return `Error ${e.status}`;
  }
  return e?.message || 'No se pudo conectar con la API.';
}

function qs(params = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const provApi = {
  /* El padrón (la ficha completa vive acá desde 0068) */
  proveedores: () => httpClient.get('/proveedores'),
  proveedor: (id) => httpClient.get(`/proveedores/${id}`),
  crearProveedor: (data) => httpClient.post('/proveedores', data),
  editarProveedor: (id, data) => httpClient.patch(`/proveedores/${id}`, data),
  /** El «Sin factura %» de la ficha a todos sus productos (9/10/2026): vista previa y aplicar. */
  sinFacturaProductos: (id) => httpClient.get(`/productos/sin-factura-proveedor/${id}`),
  aplicarSinFactura: (id) => httpClient.post(`/productos/sin-factura-proveedor/${id}`, {}),
  /* Comisión % a todos sus productos (0157). */
  comisionProductos: (id) => httpClient.get(`/productos/comision-proveedor/${id}`),
  aplicarComision: (id, comision) => httpClient.post(`/productos/comision-proveedor/${id}`, { comision }),
  eliminarProveedor: (id) => httpClient.delete(`/proveedores/${id}`),
  cuentas: (id) => httpClient.get(`/proveedores/${id}/cuentas`),
  /** Los rubros de gastos (0240): para fijarle a un proveedor el suyo. Sin acceso a Gastos, la ficha no lo muestra. */
  rubrosGasto: () => httpClient.get('/gastos/categorias'),
  guardarCuentas: (id, cuentas) => httpClient.put(`/proveedores/${id}/cuentas`, { cuentas }),
  /** Una cuenta suelta, desde el pago (17/12/2026): agregar no pisa las demás; editar conserva el id. */
  agregarCuenta: (id, cuenta) => httpClient.post(`/proveedores/${id}/cuentas`, cuenta),
  editarCuenta: (id, cuentaId, cuenta) => httpClient.patch(`/proveedores/${id}/cuentas/${cuentaId}`, cuenta),
  /* La migración desde el sistema viejo (26/8): el CSV del padrón entero en
   * una pasada, y el tilde manual de "terminé con este proveedor". */
  importarProveedores: (filas) => httpClient.post('/proveedores/importar', { filas }),
  marcarMigracion: (id, lista) => httpClient.post(`/proveedores/${id}/migracion`, { lista }),

  /* Pedidos (kanban + ingresos) */
  kanban: () => httpClient.get('/pedidos-proveedor'),
  /* El menú del nombre en la tarjeta (5/10/2026). */
  stockProveedor: (id) => httpClient.get(`/pedidos-proveedor/proveedor/${id}/stock`),
  ingresosProveedor: (id) => httpClient.get(`/pedidos-proveedor/proveedor/${id}/ingresos`),
  ultimoIngreso: (id) => httpClient.get(`/pedidos-proveedor/proveedor/${id}/ultimo-ingreso`),
  statsPedidos: () => httpClient.get('/pedidos-proveedor/stats'),
  solicitarPedidos: (data) => httpClient.post('/pedidos-proveedor', data),
  pedidoDirecto: (data) => httpClient.post('/pedidos-proveedor/directo', data),
  editarPedido: (id, data) => httpClient.patch(`/pedidos-proveedor/${id}`, data),
  estadoPedido: (id, estado) => httpClient.patch(`/pedidos-proveedor/${id}/estado`, { estado }),
  togglePedidoEnviado: (id) => httpClient.post(`/pedidos-proveedor/${id}/enviado`),
  marcarRevisado: (id, deshacer) => httpClient.post(`/pedidos-proveedor/${id}/revisado`, { deshacer }),
  borrarPedido: (id) => httpClient.delete(`/pedidos-proveedor/${id}`),

  /* Compromisos (Cuentas corrientes) */
  compromisos: (filtros) => httpClient.get(`/compromisos${qs(filtros)}`),
  statsCompromisos: () => httpClient.get('/compromisos/stats'),
  crearCompromiso: (data) => httpClient.post('/compromisos', data),
  editarCompromiso: (id, data) => httpClient.patch(`/compromisos/${id}`, data),
  pagarCompromiso: (id, data) => httpClient.post(`/compromisos/${id}/pagar`, data),
  borrarCompromiso: (id) => httpClient.delete(`/compromisos/${id}`),

  /* Echeqs */
  echeqs: (filtros) => httpClient.get(`/echeqs${qs(filtros)}`),
  statsEcheqs: () => httpClient.get('/echeqs/stats'),
  crearEcheq: (data) => httpClient.post('/echeqs', data),
  editarEcheq: (id, data) => httpClient.patch(`/echeqs/${id}`, data),
  estadoEcheq: (id, estado) => httpClient.post(`/echeqs/${id}/estado`, { estado }),
  confirmarEcheq: (id, data) => httpClient.post(`/echeqs/${id}/confirmar`, data),
  noSeHizoEcheq: (id) => httpClient.post(`/echeqs/${id}/no-se-hizo`),
  /** Las facturas que cubre un echeq (0205): la lista entera, [{ comprobanteId, importe }]. */
  facturasEcheq: (id, facturas) => httpClient.patch(`/echeqs/${id}/facturas`, { facturas }),
  /** Las facturas de mercadería que todavía le debemos (las mismas que ofrece la bandeja de pago). */
  facturasImpagas: (proveedorId) => httpClient.get(`/pagos-proveedor/pendientes/${proveedorId}?destino=mercaderia`),
  borrarEcheq: (id) => httpClient.delete(`/echeqs/${id}`),
  // Cambios de mercadería (0202): lo que se le manda al proveedor y lo que repone.
  reposiciones: (filtros) => httpClient.get(`/reposiciones${qs(filtros)}`),
  reposicion: (id) => httpClient.get(`/reposiciones/${id}`),
  reposicionesPorProveedor: () => httpClient.get('/reposiciones/por-proveedor'),
  productosReposicion: (filtros) => httpClient.get(`/reposiciones/productos${qs(filtros)}`),
  mandarReposicion: (data) => httpClient.post('/reposiciones', data),
  recibirReposicion: (id, data) => httpClient.post(`/reposiciones/${id}/recibir`, data),
  anularReposicion: (id) => httpClient.post(`/reposiciones/${id}/anular`, {}),
  /* Diferencias de entrega (0248): lo que faltó o vino de más en una entrega, y cómo se resolvió. */
  diferenciasEntrega: (filtros) => httpClient.get(`/diferencias-entrega${qs(filtros)}`),
  resolverDiferencia: (id, data) => httpClient.post(`/diferencias-entrega/${id}/resolver`, data),
  deshacerResolucion: (id) => httpClient.post(`/diferencias-entrega/resoluciones/${id}/deshacer`, {}),

  /* Estado de cuenta */
  edoc: () => httpClient.get('/proveedores-edoc'),
  /* Montos (14/10/2026): sin sucursal, la Distribuidora; 'todas' = todas. */
  montos: ({ sucursalId, ventana }) => httpClient.get(`/proveedores-montos?${new URLSearchParams({ ...(sucursalId && { sucursalId }), ventana })}`),
  /** Su mercadería en stock, con la cuenta de Montos (11/12/2026). */
  stockDelProveedor: (id) => httpClient.get(`/proveedores-montos/${id}`),
  edocProveedor: (id) => httpClient.get(`/proveedores-edoc/${id}`),
  crearAjuste: (data) => httpClient.post('/proveedores-edoc/ajustes', data),
  // Borrar un ajuste pide el porqué: queda en Auditoría (27/9/2026).
  borrarAjuste: (id, motivo) => httpClient.delete(`/proveedores-edoc/ajustes/${id}`, { body: { motivo } }),
  conciliar: (proveedorId) => httpClient.post(`/proveedores-edoc/${proveedorId}/conciliar`),
  desconciliar: (proveedorId) => httpClient.delete(`/proveedores-edoc/${proveedorId}/conciliar`),
  /* Las facturas del mes (0158): el proveedor que junta los remitos y factura a fin de mes. */
  facturasMes: (proveedorId, mes) => httpClient.get(`/facturas-mes/${proveedorId}${mes ? `?mes=${mes}` : ''}`),
  cargarFacturasMes: (proveedorId, data) => httpClient.post(`/facturas-mes/${proveedorId}`, data),
  anularFacturasMes: (id, motivo) => httpClient.post(`/facturas-mes/anular/${id}`, { motivo }),

  /*
   * PAGOS. No hay endpoint propio del módulo a propósito: el pago a proveedor
   * es UNO en todo el sistema (`/pagos-proveedor`), con su candado de caja, su
   * arqueo y su bandeja. Acá se lo crea desde el estado de cuenta y se lo
   * anula; imputar de más y desimputar siguen viviendo en el DOCUMENTO.
   */
  crearPago: (data) => httpClient.post('/pagos-proveedor', data),
  /** El mismo pago, más el egreso de la caja central del Cash Flow (11/12/2026). */
  crearPagoDesdeCajaCentral: (data) => httpClient.post('/cashflow/pagos', data),
  /** Los pagos con filtros (`cambio: true` = efectivo por transferencia, 0175). */
  pagos: (filtros) => httpClient.get(`/pagos-proveedor${qs(filtros)}`),
  /** `desaplicar` (18/12/2026): anula aunque esté aplicado; esos documentos vuelven a deber. */
  anularPago: (id, motivo, desaplicar = false) => httpClient.post(`/pagos-proveedor/${id}/anular`, { motivo, desaplicar }),
  /** Modificar un pago (19/11/2026): qué se puede cambiar, y guardar el cambio. */
  edicionPago: (id) => httpClient.get(`/pagos-proveedor/${id}/edicion`),
  editarPago: (id, data) => httpClient.patch(`/pagos-proveedor/${id}`, data),
  /** Aplicar lo que le queda a un pago ya registrado a sus facturas (17/11/2026). */
  aplicarPago: (id, imputaciones) => httpClient.post(`/pagos-proveedor/${id}/imputar`, { imputaciones }),
  /**
   * Los FLETES que este proveedor todavía no descontó: plata que la cajera le
   * adelantó al fletero por su cuenta. Se listan al pagarle, para restarlos de
   * lo que hay que transferir — la factura entró por su total.
   */
  fletesPendientes: (proveedorId) => httpClient.get(
    `/pagos-proveedor?proveedorId=${proveedorId}&destino=mercaderia&sinAplicar=true&esFlete=true`,
  ),
  /** Descontar fletes y notas de crédito SIN pago nuevo: lo descontado cubre todo lo que se paga. */
  descontarFletes: (data) => httpClient.post('/pagos-proveedor/descontar-fletes', data),
  /** Las notas de crédito que no ajustan ninguna factura: se aplican al pagarle (16/12/2026). */
  notasSueltas: (proveedorId) => httpClient.get(`/pagos-proveedor/notas-sueltas/${proveedorId}`),

  /*
   * CUENTAS DISPONIBLES (0095): la transferencia tercerizada. Las cuentas se
   * crean acá; los PAGOS no (nacen del cobro en la caja o del recibo).
   */
  cuentasDisponibles: (filtros) => httpClient.get(`/cuentas-disponibles${qs(filtros)}`),
  cuentaDisponible: (id) => httpClient.get(`/cuentas-disponibles/${id}`),
  resumenCuenta: (id) => httpClient.get(`/cuentas-disponibles/${id}/resumen`),
  crearCuentaDisponible: (data) => httpClient.post('/cuentas-disponibles', data),
  editarCuentaDisponible: (id, data) => httpClient.patch(`/cuentas-disponibles/${id}`, data),
  borrarCuentaDisponible: (id) => httpClient.delete(`/cuentas-disponibles/${id}`),
  pagosCuentasDisponibles: (filtros) => httpClient.get(`/cuentas-disponibles/pagos${qs(filtros)}`),
  /** Pago propio (0151): Sabor y Aroma transfiere desde su cuenta, sin pasar por la caja. */
  pagoPropioCuenta: (id, data) => httpClient.post(`/cuentas-disponibles/${id}/pagos`, data),
  anularPagoPropio: (pagoId, motivo) => httpClient.post(`/cuentas-disponibles/pagos/${pagoId}/anular`, { motivo }),
  /** La transferencia de una venta con nota de crédito por el total (21/12/2026). */
  anularPagoConNota: (pagoId, motivo) => httpClient.post(`/cuentas-disponibles/pagos/${pagoId}/anular-con-nota`, { motivo, confirmado: true }),
  reporteCuentasDisponibles: (filtros) => httpClient.get(`/cuentas-disponibles/reporte${qs(filtros)}`),

  /* La caja de la sucursal (para el pago en efectivo desde el cajón) */
  cajaActual: (sucursalId) => httpClient.get(`/caja/actual/${sucursalId}`),
};

/* Etiquetas compartidas del módulo. */
export const MEDIOS_HABITUALES = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  deposito: 'Depósito',
  echeq: 'Echeq',
  cta_cte: 'Cta cte',
};
export const CONDICIONES_COMPRA = {
  factura: 'Factura',
  liquidacion: 'Liquidación',
  mixto: 'Mixto',
};
export const MEDIOS_PAGO_REAL = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  deposito: 'Depósito',
  cheque: 'Cheque',
  echeq: 'Echeq',
  otro: 'Otro',
};
