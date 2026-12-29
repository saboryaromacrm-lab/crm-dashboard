import { appConfig } from '@core/config/app.config.js';
import { leerSesion, limpiarSesion } from '@core/auth/sesion.js';
import { copias } from '@core/offline/almacen.js';
import { conexion } from '@core/offline/conexion.js';

/**
 * Thin, dependency-free HTTP client built on fetch.
 *
 * Every module's service layer goes through this single client so that
 * cross-cutting concerns (base URL, auth header, timeout, error normalization,
 * future retry/telemetry) are configured in ONE place. Swapping to axios or
 * adding interceptors later means editing this file only.
 *
 * ACÁ VIAJA LA CREDENCIAL. Desde que la API se cerró, cada llamada tiene que
 * llevar el token de la sesión: es el único lugar por donde pasan todas, así
 * que es el único lugar donde hay que ponerlo.
 */

class HttpError extends Error {
  constructor(message, { status, data, sinRespuesta = false } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.data = data;
    /**
     * NO LLEGÓ RESPUESTA, que no es lo mismo que "el servidor dijo que no".
     *
     * Sin esta marca los dos casos eran indistinguibles para quien llama: un
     * 400 con su mensaje y un corte de red daban los dos `e.data.message`
     * vacío, así que el POS mostraba "No se pudo registrar la venta" en los
     * dos. Y no son lo mismo ni de cerca: si el servidor rechazó, la venta NO
     * existe; si no llegó la respuesta, **la venta pudo haberse hecho igual**
     * —el servidor no se entera de que el navegador cortó y sigue— y la cajera
     * no tiene forma de saberlo. Con la conexión colgada del celular de la
     * cajera, esto pasa de verdad.
     *
     * Lo marca el `catch` del fetch: fetch SOLO rechaza cuando no hubo
     * respuesta (red caída, DNS, o el `AbortController` del timeout). Un 4xx o
     * un 5xx no pasan por ahí — esos llegan como respuesta y se tratan abajo.
     */
    this.sinRespuesta = sinRespuesta;
  }
}

/**
 * LA FALLA DEL SERVIDOR, EN CASTELLANO Y DICIENDO QUÉ HACER (25/9/2026).
 *
 * Un 500 llegaba como "Internal server error": en inglés y sin decir si la
 * operación se hizo. Si el servidor mandó un mensaje propio (uno escrito a
 * propósito, en castellano) se respeta; el genérico de Nest se reemplaza.
 *
 * El 500 y el 504 dicen "fijate si quedó hecha" porque de verdad no se sabe:
 * el 504 es el proxy que se cansó de esperar mientras el servidor seguía, y
 * repetir un cobro a ciegas lo duplicaría. El 502/503 es el servidor caído o
 * reiniciándose (un deploy): ahí la operación no llegó.
 */
function mensajeFallaServidor(status, data) {
  const propio = typeof data?.message === 'string' ? data.message.trim() : '';
  if (propio && !/^internal server error$/i.test(propio)) return propio;
  if (status === 502 || status === 503) {
    return 'El sistema se está reiniciando o actualizando. Esperá un minuto y volvé a intentar.';
  }
  if (status === 504) {
    return 'El servidor tardó demasiado en responder. La operación pudo haberse hecho igual: fijate antes de repetirla.';
  }
  return 'Falló algo en el servidor. Antes de repetir, fijate si la operación quedó hecha (por ejemplo, en Ventas). Si vuelve a pasar, avisá al administrador.';
}

/**
 * Los endpoints que la API abre a propósito. Un 401 acá NO es una sesión
 * vencida: es "la contraseña está mal". Si no se distinguiera, escribir mal la
 * clave en el login limpiaría la sesión y recargaría la pantalla.
 */
const PUBLICOS = ['/auth/login', '/auth/opciones', '/health'];

/**
 * La sesión venció del lado del SERVIDOR (la cortaron, se desactivó el usuario,
 * pasaron las 12 h). Se limpia lo local y se recarga: el arranque ve que no hay
 * sesión y muestra el login, sin inventar una ruta ni duplicar esa lógica.
 *
 * El candado del `yaAvisado` es lo que evita el bucle: varias llamadas en vuelo
 * fallan casi juntas, y sin él cada una dispararía su propia recarga.
 */
let yaAvisado = false;
function sesionVencida() {
  if (yaAvisado) return;
  yaAvisado = true;
  limpiarSesion();
  try {
    window.dispatchEvent(new CustomEvent('crm:sesion-vencida'));
    window.location.reload();
  } catch { /* sin window (tests) */ }
}

/**
 * Encadena el `signal` del llamador al controller del timeout: si el llamador
 * cancela, se aborta; si vence el timeout, también. Antes se hacía
 * `signal ?? controller.signal`, y con eso una llamada que traía su propio
 * signal quedaba SIN timeout — el temporizador abortaba un controller que
 * nadie escuchaba.
 */
function encadenarAbort(signal, controller) {
  if (!signal) return;
  if (signal.aborted) {
    controller.abort(signal.reason);
    return;
  }
  signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
}

/**
 * `fetch` con timeout SOLO hasta que llegan los encabezados. Lo que se corta es
 * la espera de un servidor que no contesta nada; una vez que respondió, bajar
 * el cuerpo no tiene límite — un respaldo grande tarda más de 20 s y no se
 * puede matar a la mitad.
 */
async function fetchConTimeout(url, init = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), appConfig.api.timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * CUÁNTAS VECES SE REINTENTA UNA LECTURA QUE NO OBTUVO RESPUESTA.
 *
 * Un parpadeo de internet de medio segundo —el wifi del local, el proxy que
 * recicla una conexión— alcanzaba para que el cajero viera el cartel de error
 * en pantalla. No porque el sistema estuviera caído: porque nadie volvía a
 * intentar. Con dos reintentos, ese parpadeo se vuelve invisible.
 *
 * Las esperas suben (300 ms, 900 ms) y llevan un desvío al azar a propósito:
 * si se cayó algo del lado del servidor, ocho cajas reintentando todas en el
 * mismo milisegundo lo terminan de voltear justo cuando se está levantando.
 */
const REINTENTOS = 2;
const ESPERA_BASE_MS = 300;

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Un pedido que no contesta en este tiempo hace revisar la conexión (sin cortarlo). */
const SOSPECHA_MS = 4000;
const sinServicio = (e) => e?.sinRespuesta || [502, 503, 504].includes(e?.status);

/**
 * SOLO SE REINTENTA LO QUE SE PUEDE REPETIR SIN CONSECUENCIAS.
 *
 * GET y HEAD solo preguntan: repetirlos no cambia nada. Un POST puede haber
 * registrado la venta y haberse perdido la respuesta en el camino de vuelta —
 * repetirlo la cobraría dos veces. Esa distinción ya estaba razonada en el
 * comentario de `sinRespuesta` de más arriba; acá se usa.
 */
const sePuedeReintentar = (metodo) => metodo === 'GET' || metodo === 'HEAD';

async function request(method, path, opts = {}) {
  let ultimo;
  for (let intento = 0; intento <= REINTENTOS; intento += 1) {
    try {
      return await intentarRequest(method, path, opts);
    } catch (e) {
      ultimo = e;
      /* Se reintenta ÚNICAMENTE cuando no hubo respuesta (red cortada, el
       * servidor no contestó). Un 400 o un 403 son respuestas: el servidor
       * dijo que no, y repetir la pregunta va a dar lo mismo. */
      const vaDeNuevo = e?.sinRespuesta
        && sePuedeReintentar(method)
        && intento < REINTENTOS
        && conexion.enLinea()
        && !opts.signal?.aborted;
      if (!vaDeNuevo) throw e;
      const espera = ESPERA_BASE_MS * (3 ** intento);
      await dormir(espera + Math.random() * 200);
    }
  }
  throw ultimo;
}

/**
 * LEER CON COPIA (29/12/2026): lo que la caja necesita para vender sin internet
 * (precios, clientes, turno) pide `{ copia: true }`. Cada respuesta queda en la
 * PC, y si el servidor no contesta vale la última.
 */
async function leer(path, { copia = false, ...opts } = {}) {
  if (!copia) return request('GET', path, opts);
  const usuarioId = leerSesion()?.usuario?.id;
  try {
    const data = await request('GET', path, opts);
    copias.guardar(usuarioId, path, data);
    return data;
  } catch (e) {
    const guardada = sinServicio(e) ? await copias.leer(usuarioId, path) : undefined;
    if (guardada === undefined) throw e;
    return guardada;
  }
}

async function intentarRequest(method, path, {
  body, headers, signal, sinRedirigir = false, timeoutMs = null, cortaSinRed = sePuedeReintentar(method),
} = {}) {
  /* Sin conexión no se espera el plazo entero para fallar: el pedido ni sale. */
  if (!conexion.enLinea()) {
    throw new HttpError(`Sin internet: ${method} ${path}`, {
      sinRespuesta: true,
      data: { message: 'No hay internet: esto se puede hacer cuando vuelva la conexión.' },
    });
  }
  const url = path.startsWith('http')
    ? path
    : `${appConfig.api.baseUrl}${path}`;

  const controller = new AbortController();
  /*
   * EL PLAZO CORRE SOLO HASTA QUE EL SERVIDOR EMPIEZA A CONTESTAR.
   *
   * Estaba armado hasta el final —se limpiaba recién después de bajar Y
   * parsear el cuerpo—, así que una respuesta GRANDE y legítima competía
   * contra el reloj: el catálogo de Compras y Almacén son 10 MB, y bajarlos e
   * interpretarlos en la máquina del mostrador puede pasarse de los 20
   * segundos sin que nada esté roto. Ahí el navegador abortaba una descarga
   * sana y el usuario veía un error.
   *
   * Lo que el plazo tiene que cortar es al servidor que NO CONTESTA NADA. Una
   * vez que contestó, bajar el cuerpo no lleva reloj — es la misma regla que
   * ya estaba escrita en `fetchConTimeout` y que hasta ahora valía solo para
   * los binarios.
   */
  /* `timeoutMs`: un pedido que se sabe lento (las preguntas al Asesor, 0193) pide más plazo. */
  let timeout = setTimeout(() => controller.abort(), timeoutMs ?? appConfig.api.timeoutMs);
  const sospecha = setTimeout(conexion.revisar, SOSPECHA_MS);
  const yaContesto = () => { clearTimeout(timeout); clearTimeout(sospecha); timeout = null; };
  encadenarAbort(signal, controller);
  /* `cortaSinRed`: si mientras tanto se confirma que no hay conexión, deja de esperar. Para lo que se puede repetir. */
  const dejarDeEscuchar = cortaSinRed ? conexion.suscribir(() => { if (!conexion.enLinea()) controller.abort(); }) : null;

  const token = leerSesion()?.token;

  try {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : null),
          ...headers,
        },
        body: body != null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (e) {
      /* Acá SOLO se cae cuando no hubo respuesta: se cortó la red, el servidor
       * no contestó, o se agotó el timeout de arriba y abortamos nosotros. Se
       * re-tira como `HttpError` para que quien llama no tenga que distinguir
       * un `AbortError` de un `TypeError` de red — lo que necesita saber es
       * una sola cosa, y es que **no sabe si la operación se hizo o no**. */
      if (!signal?.aborted) conexion.revisar();
      throw new HttpError(`Sin respuesta del servidor: ${method} ${path}`, {
        sinRespuesta: true,
        data: { message: 'No llegó la respuesta del servidor.' },
      });
    }

    /*
     * 401 = la credencial no sirve → afuera. 403 = la credencial está bien pero
     * el rol no alcanza → NO se cierra la sesión. Confundirlos echaría a la
     * cajera al login por haber tocado algo que no le corresponde.
     */
    if (response.status === 401 && !sinRedirigir && !PUBLICOS.some((p) => path.startsWith(p))) {
      sesionVencida();
    }

    // Llegaron los encabezados: el servidor contestó y el reloj deja de correr.
    yaContesto();

    const isJson = (response.headers.get('content-type') ?? '').includes(
      'application/json',
    );
    let data;
    try {
      data = isJson ? await response.json() : await response.text();
    } catch (e) {
      /*
       * SE CORTÓ MIENTRAS BAJABA EL CUERPO — **este era el agujero** por el que
       * se colaba el error que veían las cajas en Compras y en Almacén.
       *
       * `fetch` resuelve apenas llegan los ENCABEZADOS; el cuerpo sigue
       * viajando después. Si la conexión se corta a la mitad de esa bajada, el
       * que falla es ESTE `await` y no el `fetch` de arriba — así que el error
       * salía crudo, SIN la marca `sinRespuesta`, y el reintento que existe
       * justamente para esto no se disparaba nunca. El navegador a eso lo llama
       * `TypeError: Failed to fetch`, y ese texto terminaba tal cual impreso en
       * la pantalla.
       *
       * Y pegaba SIEMPRE en las mismas dos secciones por una razón simple:
       * cuanto más grande la respuesta, más tiempo está expuesta a que la
       * corten. Las que bajan el catálogo entero viajan diez megas; las de
       * Ventas, dos kilobytes, y entran de una.
       *
       * Un cuerpo cortado es lo MISMO que una respuesta que nunca llegó: de
       * las dos se sabe igual de poco. Se marca igual, y así el reintento de
       * los GET —los únicos que se repiten, porque repetir un cobro lo
       * duplicaría— la recupera solo, sin que nadie se entere.
       *
       * Se marca cualquier falla al leer el cuerpo, incluso un JSON mal
       * formado: en los dos casos lo que hay es una respuesta que no se pudo
       * usar, y volver a pedir un GET no cuesta nada.
       */
      throw new HttpError(`Respuesta incompleta: ${method} ${path}`, {
        sinRespuesta: true,
        data: { message: 'La respuesta del servidor llegó incompleta.' },
      });
    }

    if (!response.ok) {
      const falla = new HttpError(`Request failed: ${response.status}`, {
        status: response.status,
        // El 502 de un proxy llega como página HTML (un string): no se esparce.
        data: response.status >= 500
          ? { ...(data && typeof data === 'object' ? data : {}), message: mensajeFallaServidor(response.status, data) }
          : data,
      });
      if (sinServicio(falla)) conexion.revisar();
      throw falla;
    }
    return data;
  } finally {
    clearTimeout(timeout);
    clearTimeout(sospecha);
    dejarDeEscuchar?.();
  }
}

/**
 * UN BINARIO PROTEGIDO (la foto de una factura, un adjunto). Desde que la API
 * se cerró, un `<img src>` pelado recibe 401: la etiqueta no puede mandar el
 * token. Esto lo baja CON la credencial y devuelve una **URL de objeto local**
 * (`blob:`) lista para el `src` o para `window.open`. La URL vive mientras dure
 * la SESIÓN: para modales que van y vienen es un costo aceptable y evita
 * re-bajar el mismo papel en cada render. Al salir se revocan todas
 * (`olvidarBlobs`): sin eso, las facturas del usuario anterior seguían
 * resolubles en la misma pestaña para el siguiente, y el Map crecía sin techo.
 */
const urlsDeBlob = new Map();
async function urlProtegida(path) {
  if (urlsDeBlob.has(path)) return urlsDeBlob.get(path);
  const url = path.startsWith('http') ? path : `${appConfig.api.baseUrl}${path}`;
  const token = leerSesion()?.token;
  let response;
  try {
    response = await fetchConTimeout(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  } catch {
    throw new HttpError(`Sin respuesta del servidor: GET ${path}`, {
      sinRespuesta: true,
      data: { message: 'No llegó la respuesta del servidor.' },
    });
  }
  if (response.status === 401) sesionVencida();
  if (!response.ok) {
    throw new HttpError(`Request failed: ${response.status}`, { status: response.status });
  }
  const objeto = URL.createObjectURL(await response.blob());
  urlsDeBlob.set(path, objeto);
  return objeto;
}

/** Revoca y olvida todos los binarios bajados. Se llama al entrar y al salir. */
function olvidarBlobs() {
  for (const objeto of urlsDeBlob.values()) {
    try { URL.revokeObjectURL(objeto); } catch { /* ya revocada */ }
  }
  urlsDeBlob.clear();
}

/**
 * DESCARGAR UN ARCHIVO PROTEGIDO a la máquina del usuario (el respaldo de la
 * base). Distinto de `urlProtegida` en las dos cosas que importan acá: NO
 * cachea (un respaldo viejo servido como nuevo es peor que ninguno) y dispara
 * la descarga con el nombre que mandó el servidor en Content-Disposition.
 * Con `cuerpo` va por POST (la exportación de productos manda la lista de ids,
 * que en una dirección no entra).
 */
async function descargar(path, nombrePorDefecto = 'archivo', cuerpo) {
  const url = path.startsWith('http') ? path : `${appConfig.api.baseUrl}${path}`;
  const token = leerSesion()?.token;
  const metodo = cuerpo === undefined ? 'GET' : 'POST';
  let response;
  try {
    response = await fetchConTimeout(url, {
      method: metodo,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
    });
  } catch {
    throw new HttpError(`Sin respuesta del servidor: ${metodo} ${path}`, {
      sinRespuesta: true,
      data: { message: 'No llegó la respuesta del servidor.' },
    });
  }
  if (response.status === 401) sesionVencida();
  if (!response.ok) {
    /* El porqué del servidor («Elegí al menos un producto…») viaja para que la pantalla lo muestre. */
    const data = await response.json().catch(() => null);
    throw new HttpError(`Request failed: ${response.status}`, { status: response.status, data });
  }
  const nombre =/filename="?([^";]+)"?/.exec(response.headers.get('content-disposition') || '')?.[1]
    || nombrePorDefecto;
  const objeto = URL.createObjectURL(await response.blob());
  const a = document.createElement('a');
  a.href = objeto;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Un respiro antes de revocar: el click recién disparó la descarga.
  setTimeout(() => URL.revokeObjectURL(objeto), 10_000);
  return nombre;
}

export const httpClient = {
  /** Se llama al entrar: una sesión nueva vuelve a habilitar el aviso. */
  reiniciarAvisoDeSesion: () => { yaAvisado = false; },
  get: leer,
  post: (path, body, opts) => request('POST', path, { ...opts, body }),
  put: (path, body, opts) => request('PUT', path, { ...opts, body }),
  patch: (path, body, opts) => request('PATCH', path, { ...opts, body }),
  delete: (path, opts) => request('DELETE', path, opts),
  urlProtegida,
  olvidarBlobs,
  descargar,
};

export { HttpError };
