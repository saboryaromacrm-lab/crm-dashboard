/**
 * CAPA DE API DEL MÓDULO VENTAS
 * ============================================================================
 * Funciones puras contra `crm-api`: sin estado, sin React, sin caché. El estado
 * vive en el contexto (catálogos) o en `useResource` (listados bajo demanda).
 *
 * Deliberadamente NO hay un store singleton como en inventario: los datos de
 * ventas son o muy chicos (clientes, config) o ilimitados (ventas, cobranzas).
 * Los primeros se cargan una vez; los segundos se piden paginados cuando se
 * miran. Así el módulo no arrastra memoria ni tráfico que nadie usa.
 */
import { httpClient, HttpError } from '@core/services/httpClient.js';
import { exigirCajaSubida } from '../offline/cola.js';

/** Convierte cualquier fallo en el mensaje que muestra la UI. */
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

/** Serializa filtros salteando los vacíos (`?a=1&b=2`). */
function qs(params = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Contar o cerrar una caja: primero tiene que estar subido lo que se vendió sin internet. */
async function cuentaDeCaja(id, accion, data) {
  await exigirCajaSubida(id);
  return httpClient.post(`/caja/${id}/${accion}`, data);
}

/** Lo que la caja necesita para seguir vendiendo sin internet: queda una copia en la PC. */
const COPIA = { copia: true };

export const ventasApi = {
  /** ESPECIAL X3 › Ventas (18/12/2026): lo vendido con una lista. `{ listaId, desde, hasta, sucursalId }` */
  ventasDeLista: (q) => httpClient.get(`/ventas-de-lista?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null))}`),

  /* Catálogos del módulo (chicos, se cargan una vez). */
  bootstrap: () => httpClient.get('/ventas/bootstrap', COPIA),

  /* Factura a un CUIT desde la caja (0125). La consulta a ARCA puede tardar
   * unos segundos; si ARCA no contesta vuelve 503 con el motivo (y si ese CUIT
   * ya es cliente, igual lo dice en `cliente`). */
  padronCuit: (cuit, forzar = false) => httpClient.get(`/arca/padron/${cuit}${forzar ? '?forzar=1' : ''}`),
  /** «¿Agregarlo como cliente?» después de facturar a un CUIT. */
  agregarCompradorCliente: (ventaId) => httpClient.post(`/ventas/${ventaId}/agregar-cliente`, {}),

  /* Cobro con QR de Mercado Pago (0126). */
  /** El granel que quedó en negativo (para prender el control de stock a granel). */
  granelNegativo: () => httpClient.get('/stock/granel-negativo'),
  enterosNegativo: () => httpClient.get('/stock/enteros-negativo'),
  mpEstado: () => httpClient.get('/mercadopago/estado'),
  mpCrearCaja: (terminalId) => httpClient.post('/mercadopago/cajas', { terminalId }),
  mpMiCaja: (token) => httpClient.post('/mercadopago/mi-caja', { token }),
  mpCrearCobro: (datos) => httpClient.post('/mercadopago/cobros', datos),
  mpCobro: (id) => httpClient.get(`/mercadopago/cobros/${id}`),
  mpCobroDeVenta: (ventaId) => httpClient.get(`/mercadopago/cobros?ventaId=${ventaId}`),
  mpCancelar: (id) => httpClient.post(`/mercadopago/cobros/${id}/cancelar`, {}),
  mpReintentar: (id) => httpClient.post(`/mercadopago/cobros/${id}/reintentar`, {}),
  mpResolver: (id, motivo) => httpClient.post(`/mercadopago/cobros/${id}/resolver`, { motivo }),
  /* «El cliente ya pagó» (3/10/2026): pagos aprobados por el monto, y vincular uno (se verifica en Mercado Pago). */
  mpPagosCandidatos: (id) => httpClient.get(`/mercadopago/cobros/${id}/pagos`),
  mpVincular: (id, paymentId) => httpClient.post(`/mercadopago/cobros/${id}/vincular`, { paymentId }),

  /* Clientes */
  crearCliente: (data) => httpClient.post('/clientes', data),
  editarCliente: (id, data) => httpClient.patch(`/clientes/${id}`, data),
  // El crédito solo (habilitar cta. cte. + límite + plazo): pide la llave `cta_cte`.
  creditoCliente: (id, data) => httpClient.patch(`/clientes/${id}/credito`, data),
  eliminarCliente: (id) => httpClient.delete(`/clientes/${id}`),
  reactivarCliente: (id) => httpClient.post(`/clientes/${id}/reactivar`, {}),

  /* Retiros sin costo (0146): documento aparte de las ventas. */
  registrarRetiro: (data) => httpClient.post('/retiros', data),
  retirosCliente: (id, filtros) => httpClient.get(`/retiros/cliente/${id}${qs(filtros)}`),
  anularRetiro: (id, motivo) => httpClient.post(`/retiros/${id}/anular`, { motivo }),
  marcarRetiros: (id, retiroSinCosto) => httpClient.patch(`/retiros/cliente/${id}/marca`, { retiroSinCosto }),

  /* Ventas / cuenta corriente */
  ventas: (filtros) => httpClient.get(`/ventas${qs(filtros)}`),
  /**
   * El LISTADO de la pantalla Ventas: paginado de servidor (`offset`/`limit`) y
   * totales del filtro completo. Aparte de `ventas` a propósito — ese es el
   * primitivo que usan el POS y la ficha del cliente, y devuelve un array.
   */
  listadoVentas: (filtros) => httpClient.get(`/ventas/listado${qs(filtros)}`),
  /** Ventas › Variaciones: lo vendido en dos períodos (A = desde/hasta, B = bDesde/bHasta), de todas las sucursales. */
  variaciones: (periodos) => httpClient.get(`/ventas-variaciones${qs(periodos)}`),
  /* Lo cobrado con «Cargo extra» escrito a mano (5/11/2026). */
  aMano: (filtros) => httpClient.get(`/ventas-a-mano${qs(filtros)}`),
  /** Ventas › Notas de crédito: todas, detalladas (19/11/2026). */
  notasCredito: (filtros) => httpClient.get(`/ventas/notas-credito${qs(filtros)}`),
  /* Conciliación MP (18/11/2026): cobros del ERP contra lo que entró a Mercado Pago. */
  conciliacionMp: (filtros) => httpClient.get(`/mercadopago/conciliacion${qs(filtros)}`),
  conciliacionMpSueltos: (rango) => httpClient.get(`/mercadopago/conciliacion/sueltos${qs(rango)}`),
  conciliacionMpActualizar: () => httpClient.post('/mercadopago/conciliacion/actualizar', {}),
  /** `{ cobros: ['v12', 'r3'], pagos: ['123'], motivo }`: los dos lados = atar; uno solo = explicarlo. */
  conciliacionMpAtar: (dto) => httpClient.post('/mercadopago/conciliacion', dto),
  conciliacionMpDeshacer: (id) => httpClient.delete(`/mercadopago/conciliacion/${id}`),
  /** «Pasar a …»: el cobro de un atado uno con uno toma el medio que dice Mercado Pago. */
  conciliacionMpCorregirMedio: (id) => httpClient.post(`/mercadopago/conciliacion/${id}/medio`, {}),
  venta: (id) => httpClient.get(`/ventas/${id}`),
  /** El motivo es obligatorio: queda en `anuladoMotivo` junto a quién y cuándo. */
  anularVenta: (id, motivo) => httpClient.post(`/ventas/${id}/anular`, { motivo }),
  /** Emite la factura de un ticket provisorio (ARCA caído al cobrar). Inocuo si falla. */
  facturarVenta: (id) => httpClient.post(`/ventas/${id}/facturar`, {}),
  /* ---- ARCA: el panel de diagnóstico (Ventas › Configuración) ----
   *
   * Son DOS y no uno a propósito: `arcaEstado` lee entorno y disco (barato, se
   * pide al abrir la pantalla) y `arcaProbar` sale a la red contra ARCA — hasta
   * unos 10 segundos si hay que pedir un ticket de acceso nuevo, así que lo
   * dispara el usuario apretando el botón, nunca la carga de la pantalla. */
  arcaEstado: () => httpClient.get('/arca/estado'),
  arcaProbar: () => httpClient.post('/arca/probar', {}),
  /**
   * EL TRÁMITE DEL CERTIFICADO. La clave privada se genera y se queda EN EL
   * SERVIDOR: de acá solo vuelve el pedido (`.csr`), que es público — está
   * hecho para dárselo a ARCA. Una clave que pasara por el navegador quedaría
   * en el historial, en Descargas y en cualquier proxy del camino.
   */
  arcaPedido: (datos) => httpClient.post('/arca/certificado/pedido', datos),
  arcaInstalarCert: (certificado) => httpClient.post('/arca/certificado/instalar', { certificado }),

  /**
   * NOTA DE CRÉDITO: la única forma de deshacer una factura con CAE.
   * `items` vacío = nota TOTAL (toda la venta, con sus otros cargos).
   * `{ motivo, items?: [{itemId, cantidad}], devuelveMercaderia?, devolucion: 'efectivo'|'medio'|'cambio' }`
   */
  notaCredito: (id, datos) => httpClient.post(`/ventas/${id}/nota-credito`, datos),
  /**
   * DEVOLUCIÓN DE UN TICKET, total o parcial: mismo cuerpo que la nota de
   * crédito, por la puerta del cajero (`devoluciones`). Solo acepta tickets.
   */
  devolucion: (id, datos) => httpClient.post(`/ventas/${id}/devolucion`, datos),
  /** Los cambios sin terminar del local (0236): `[{ id, etiqueta, fecha, total, saldo, efectivoDisponible }]`. */
  cambiosPendientes: (sucursalId) => httpClient.get(`/ventas/cambios-pendientes${qs({ sucursalId })}`),
  /** Devolver lo que le queda a un cambio: `como` = 'efectivo' (del turno) | 'medio' (anotado). */
  devolverCambio: (ncId, como) => httpClient.post(`/ventas/${ncId}/cambio/devolver`, { como }),

  /* Ventas abiertas del punto de venta (borradores) */
  ventasAbiertas: (sucursalId) =>
    httpClient.get(`/ventas${qs({ estado: 'borrador', sucursalId, incluirItems: true, limit: 100 })}`, COPIA),
  abrirVenta: (data) => httpClient.post('/ventas', { ...data, estado: 'borrador' }, { cortaSinRed: true }),
  guardarVenta: (id, data) => httpClient.put(`/ventas/${id}`, data, { cortaSinRed: true }),
  /*
   * `paraUsuarioId` y no `usuarioId`: acá el id es de OTRO —a quién se le pasa
   * el borrador—, y el `usuarioId` del body ahora lo pisa el servidor con el de
   * la sesión. Si se llamara igual, delegar terminaría delegándose a uno mismo.
   */
  delegarVenta: (id, paraUsuarioId) => httpClient.post(`/ventas/${id}/delegar`, { paraUsuarioId }),
  descartarVenta: (id) => httpClient.delete(`/ventas/${id}`),
  cuentaCliente: (clienteId) => httpClient.get(`/ventas/cuenta/${clienteId}`),
  /** Las cuentas de proveedor abiertas para recibir transferencias de clientes (Cuentas disponibles). */
  cuentasParaCobrar: () => httpClient.get('/cuentas-disponibles/para-cobrar'),
  /* Una «Transferencia» ya cobrada que fue a una cuenta disponible (21/11/2026): solo el superadmin. */
  cuentasDisponiblesTodas: () => httpClient.get('/cuentas-disponibles?estado=todas'),
  corregirTransferencia: (cuentaId, data) => httpClient.post(`/cuentas-disponibles/${cuentaId}/corregir-transferencia`, data),
  /* La que fue directo a un proveedor, sin cuenta disponible (0246): registrarla y deshacerla. */
  transferenciaDirecta: (data) => httpClient.post('/cuentas-disponibles/transferencia-directa', data),
  deshacerTransferenciaDirecta: (data) => httpClient.post('/cuentas-disponibles/transferencia-directa/deshacer', data),
  /* Lo que se le debe a un proveedor (lo mismo que ofrece «Pagarle») y el saldo de su cuenta. */
  pendientesProveedor: (proveedorId) => httpClient.get(`/pagos-proveedor/pendientes/${proveedorId}`),
  cuentaProveedor: (proveedorId) => httpClient.get(`/pagos-proveedor/cuenta/${proveedorId}`),

  /**
   * Todo lo vendible de una sucursal:
   * `{ listas, reglasMarca, montoMayorista, items }`.
   *
   * Cada artículo trae su FORMATO DE VENTA en `precios: [{listaId, precio,
   * unidadesMinimas}]` — el precio y la condición son del producto. `listas`
   * lleva solo la identidad, y las dos reglas globales (marca y monto) viajan
   * aparte. El POS resuelve en memoria cuál aplica.
   */
  catalogo: (sucursalId) => httpClient.get(`/ventas/catalogo${qs({ sucursalId })}`, COPIA),

  /* ---- Ofertas ---- */
  ofertas: () => httpClient.get('/ofertas'),
  /** Cuánto se usó cada oferta desde que existe (unidades, descuento, última venta): solo quien administra ofertas. */
  ofertasUso: () => httpClient.get('/ofertas/uso'),
  /** El costo real de cada artículo y el margen de los últimos 30 días, para la rentabilidad de la vista previa (`ocultos` = sin permiso de ver costos). */
  ofertasCostos: () => httpClient.get('/ofertas/costos'),
  crearOferta: (o) => httpClient.post('/ofertas', o),
  /** Los precios de una promo por cantidad mientras se arma: minorista, mayorista y el de la promo por producto (0259). */
  preciosPromoCantidad: (d) => httpClient.post('/ofertas/cantidad/precios', d),
  /*
   * Puente con el vigía de fechas (Almacén › Vencimientos). Vive acá porque el
   * MOTOR de ofertas es uno solo y está en este módulo: el vencimiento manda el
   * borrador, se crea la oferta como cualquier otra y después queda atada al
   * registro. `enOferta` es el cruce al revés — qué mercadería vigilada está
   * bajo una oferta y qué se desalineó — y se muestra acá porque acá se apaga
   * una oferta que está descontando algo ya vencido.
   */
  borradorOfertaVencimiento: (id) => httpClient.get(`/vencimientos/${id}/borrador-oferta`),
  vincularOfertaVencimiento: (id, ofertaId) => httpClient.post(`/vencimientos/${id}/vincular-oferta`, { ofertaId }),
  vencimientosEnOferta: () => httpClient.get('/vencimientos/ofertas'),
  /** El interruptor de las ofertas automáticas por vencimiento (23/11/2026): lo aplica en el acto. */
  ofertasAutomaticasVencimiento: (activas) => httpClient.put('/vencimientos/reglas/automaticas', { activas }),
  editarOferta: (id, o) => httpClient.patch('/ofertas/' + id, o),
  /** El link para compartir la oferta en la tienda (5/12/2026): uno por tienda donde sale, o por qué no sale. */
  linksOferta: (id) => httpClient.post(`/web/ofertas/${id}/links`, {}),
  borrarOferta: (id) => httpClient.delete('/ofertas/' + id),

  /* ---- Formato de venta: modalidad › lista + reglas de marca ----
     El catálogo (modalidades + listas + reglas) llega con el bootstrap: acá van
     solo las escrituras. */
  crearReglaMarca: (o) => httpClient.post('/listas/reglas-marca', o),
  editarReglaMarca: (id, o) => httpClient.patch(`/listas/reglas-marca/${id}`, o),
  borrarReglaMarca: (id) => httpClient.delete(`/listas/reglas-marca/${id}`),
  crearModalidad: (o) => httpClient.post('/listas/modalidades', o),
  editarModalidad: (id, o) => httpClient.patch(`/listas/modalidades/${id}`, o),
  borrarModalidad: (id) => httpClient.delete(`/listas/modalidades/${id}`),
  crearLista: (o) => httpClient.post('/listas', o),
  editarLista: (id, o) => httpClient.patch(`/listas/${id}`, o),
  borrarLista: (id) => httpClient.delete(`/listas/${id}`),
  setListasCliente: (clienteId, listas) => httpClient.put(`/listas/cliente/${clienteId}`, { listas }),

  /* El relevo de caja (0088): quién puede tomar la registradora y su PIN.
   * `relevoId` y no `usuarioId`: ese campo lo pisa el servidor con el de la
   * sesión (AutorInterceptor) — mismo motivo que `paraUsuarioId` en delegar. */
  relevos: () => httpClient.get('/relevos'),
  verificarRelevo: (relevoId, pin, cajaSesionId) =>
    httpClient.post('/relevos/verificar', { relevoId, pin, cajaSesionId }),
  volverRelevo: (operadorNombre, cajaSesionId) =>
    httpClient.post('/relevos/volver', { operadorNombre, cajaSesionId }),

  /* Caja */
  cajaActual: (sucursalId) => httpClient.get(`/caja/actual/${sucursalId}`, COPIA),
  /** Con cuánto debería abrir: lo que dejó el último cierre, o el fondo fijo (0111). */
  cajaApertura: (sucursalId) => httpClient.get(`/caja/apertura/${sucursalId}`),
  cajaTurnos: (filtros) => httpClient.get(`/caja${qs(filtros)}`),
  /** Ingresos y egresos de caja de todos los turnos (9/10/2026). */
  cajaMovimientos: (filtros) => httpClient.get(`/caja/movimientos${qs(filtros)}`),
  cajaArqueo: (id) => httpClient.get(`/caja/${id}/arqueo`),
  abrirCaja: (data) => httpClient.post('/caja/abrir', data),
  cerrarCaja: (id, data) => cuentaDeCaja(id, 'cerrar', data),
  controlCaja: (id, data) => cuentaDeCaja(id, 'control', data),
  explicarControl: (id, controlId, data) => httpClient.patch(`/caja/${id}/control/${controlId}`, data),
  /** El conteo a ciegas del cierre: devuelve el arqueo completo (ver caja.module). */
  conteoCierre: (id, data) => cuentaDeCaja(id, 'conteo-cierre', data),
  /** El cierre del cajero (0111): billetes contados, fondo que queda y envío. */
  enviarCierreCaja: (id, data) => cuentaDeCaja(id, 'enviar', data),
  /** El arqueo del día (18/11/2026): contar y firmar sin cerrar, los días que no son de cierre. */
  arqueoDelDia: (id, data) => cuentaDeCaja(id, 'arqueo-dia', data),
  /** Quiénes pueden cerrar el turno (0229): el «¿Quién cierra la caja?», con `tienePin`. */
  cajaQuienCierra: (id) => httpClient.get(`/caja/${id}/quien-cierra`),
  movimientoCaja: (id, data) => httpClient.post(`/caja/${id}/movimiento`, data),
  /** 0192: los conceptos de la caja (la lista del Cash Flow que se usa en los locales). */
  conceptosCaja: (todos = false) => httpClient.get(`/caja/conceptos${todos ? '?todos=1' : ''}`),
  /** Superadmin (0137): lo que el cajero se olvidó, asentado en un turno YA cerrado; y su anulación. */
  movimientoPosterior: (id, data) => httpClient.post(`/caja/${id}/movimiento-posterior`, data),
  anularMovimientoPosterior: (id, movId, data) => httpClient.post(`/caja/${id}/movimiento-posterior/${movId}/anular`, data),
  /* Corregir lo que quedó en la caja de un cierre por envío (21/11/2026): solo el superadmin. */
  cajaCorreccionQueda: (id) => httpClient.get(`/caja/${id}/correccion-queda`),
  corregirQuedaCaja: (id, data) => httpClient.post(`/caja/${id}/corregir-queda`, data),

  /* Pagos a proveedores (la plata que sale, desde la caja o desde Gastos) */
  proveedoresPadron: (tipo) => httpClient.get(`/proveedores${qs({ tipo })}`),
  crearPagoProveedor: (data) => httpClient.post('/pagos-proveedor', data),

  /* Cobranzas */
  cobranzas: (filtros) => httpClient.get(`/cobranzas${qs(filtros)}`),
  cobranza: (id) => httpClient.get(`/cobranzas/${id}`),
  crearCobranza: (data) => httpClient.post('/cobranzas', data),
  anularCobranza: (id, motivo) => httpClient.post(`/cobranzas/${id}/anular`, { motivo }),

  /* Presupuestos (pedidos mayoristas: WhatsApp hoy, tienda web mañana) */
  presupuestos: () => httpClient.get('/presupuestos'),
  crearPresupuesto: (data) => httpClient.post('/presupuestos', data),
  enviarPresupuesto: (id) => httpClient.post(`/presupuestos/${id}/enviar`, {}),
  reabrirPresupuesto: (id) => httpClient.post(`/presupuestos/${id}/reabrir`, {}),
  /** `envasados`: claves «producto:paquete» de los paquetes de granel que salen de los ya envasados; el resto, del madre. */
  confirmarPresupuesto: (id, usuarioId, envasados) => httpClient.post(`/presupuestos/${id}/confirmar`, { usuarioId, envasados }),
  /** Lo armado; los paquetes armados con el granel reservado se fraccionan acá, con quién lo hizo. */
  armarPresupuesto: (id, items, usuarioId, operadorId) => httpClient.post(`/presupuestos/${id}/armar`, {
    items, usuarioId, operadorId: operadorId || undefined,
  }),
  delegarPresupuesto: (id, vendedorId) => httpClient.post(`/presupuestos/${id}/delegar`, { vendedorId }),
  cancelarPresupuesto: (id, usuarioId, motivo) => httpClient.post(`/presupuestos/${id}/cancelar`, { usuarioId, motivo }),

  /* Órdenes web (pedidos del sitio en estado pendiente).
     El CONTADOR de pendientes no está acá: lo pollea `@core/services/ordenesWeb.js`,
     que es el único que habla con ese endpoint (badge del sidebar + alerta). */
  /** Con `envasados`, la vista previa de los paquetes de granel con ese origen elegido. */
  orden: (id, envasados) => httpClient.get(`/presupuestos/${id}/orden${qs({ envasados: envasados?.join(',') })}`),
  aceptarOrden: (id, data) => httpClient.post(`/presupuestos/${id}/aceptar`, data),

  /* Configuración (la lectura viaja con el bootstrap). */
  config: () => httpClient.get('/configuracion/ventas'),
  guardarConfig: (patch) => httpClient.put('/configuracion/ventas', patch),

  /*
   * DESCUENTOS CON NOMBRE. Endpoint propio y no parte del bootstrap: la
   * pantalla de configuración los edita de a uno, y el POS los pide aparte
   * porque su vigencia se vence sola en medio de un turno — un catálogo
   * cacheado al abrir la caja seguiría ofreciendo el que venció al mediodía.
   */
  descuentos: () => httpClient.get('/descuentos', COPIA),
  crearDescuento: (data) => httpClient.post('/descuentos', data),
  editarDescuento: (id, data) => httpClient.patch(`/descuentos/${id}`, data),
  borrarDescuento: (id) => httpClient.delete(`/descuentos/${id}`),
};
