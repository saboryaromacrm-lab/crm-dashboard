import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useVentas } from '../context/VentasContext.jsx';
import { useResource } from '../hooks/useResource.js';
import { errorMsg, ventasApi } from '../services/ventas.api.js';
import { CONDICIONES_IVA, CONDICIONES_PAGO, MEDIOS_PAGO, ORIGEN_LISTA, TIPOS_VENTA, nroComprobante } from '../domain/constants.js';
import { usePermissions } from '@core/permissions/PermissionContext.jsx';
import {
  buscarEnCatalogo, calcularRenglon, descuentosDisponibles, descuentosParaApi, listasEspeciales, ticketSinMayorista,
  extrasParaApi, itemsParaApi, parseEtiquetaBalanza,
  agruparDescuentos, cambioDeDescuento, descuentosConMedio, mediosDeDescuento, ofertasConMedio, problemasDelTicket, r2, ticketDesdeBorrador, ticketInicial, ticketReducer,
  bultoAbajo, bultoArriba, bultoDeFila, cantidadInicial, desgloseBulto, empujonMayorista, esPaquete, textoBulto,
  totalesTicket, ultimoArticulo, unidadesDeLista,
} from '../domain/pos.js';
import {
  avisosEspecialX3, catalogoDeSucursal, contextoResolucion, faltantesMayorista, indicePrecios, restriccionMayorista, sugerenciaMayorista,
} from '../domain/listas.js';

/** Los orígenes de una puerta al mayorista: para avisar cuando un renglón vuelve a minorista. */
const ORIGENES_PUERTA = new Set(['cliente', 'auto', 'marca', 'bulto', 'monto']);
import { faltantesPromoCantidad, sugerenciasOfertaTicket } from '../domain/ofertas.js';
import {
  Table, PanelHead, Btn, ModalShell, Paginador, usePaginado, money, num, fmtFechaHora, s,
} from '../components/ui.jsx';
import { MisPedidosFraccion } from '../components/MisPedidosFraccion.jsx';
import { CambiosPendientes } from '../components/CambiosPendientes.jsx';
import { AvisoArqueoDia, AvisoCierreCaja, CajaVencidaAviso, PlazoCajaDato } from '../components/PlazoCaja.jsx';
import { useMisPedidosFraccion } from '../hooks/useMisPedidosFraccion.js';
import { configImpresion, imprimirVenta } from '@core/services/imprimir.js';
import { useEnLinea } from '@core/offline/conexion.js';
import { colaVentas, ULTIMO_TICKET, useColaVentas } from '../offline/cola.js';
import { tickets } from '../offline/tickets.js';
import { esLocal, ventaDeTicket } from '../offline/ventaLocal.js';
import { AvisoSinInternet } from '../components/SinInternet.jsx';
import { EVENTO_PRECIOS, cambiosPrecio } from '@core/services/cambiosPrecio.js';
import p from '../styles/Pos.module.css';

/** Cada cuánto se persiste el ticket abierto mientras el cajero tipea. */
const AUTOGUARDADO_MS = 700;

/**
 * Las pestañas son una preferencia del PUESTO, no un estado del negocio: qué
 * ventas tiene el cajero a mano ahora. Cerrar una pestaña no toca la venta —
 * sigue en la tabla de ventas en curso—, así la barra no se llena.
 */
const PESTANAS_KEY = (sucursalId) => `crm_pos_pestanas_${sucursalId}`;

function leerPestanas(sucursalId) {
  try { return JSON.parse(localStorage.getItem(PESTANAS_KEY(sucursalId))) || []; } catch { return []; }
}
function guardarPestanas(sucursalId, ids) {
  try { localStorage.setItem(PESTANAS_KEY(sucursalId), JSON.stringify(ids)); } catch { /* modo privado */ }
}

/* ==================================================================== *
 * Elegir cliente
 * ==================================================================== */

const normCliente = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

/**
 * El selector de cliente es un MODAL con buscador y lista clickeable (26/8,
 * pedido del dueño): el `<select>` nativo con el padrón entero adentro no
 * dejaba buscar por fantasía ni por documento, y con la lista creciendo se
 * volvía inmanejable. El default no cambia: sin elegir nada, la venta es de
 * Consumidor Final — que va SIEMPRE primero en la lista.
 */
function ElegirClienteModal({ clientes, actualId, onElegir, onCerrar }) {
  const [busca, setBusca] = useState('');

  /* Mientras el modal está abierto, las teclas del POS no pueden llegar al
   * listener global (F2 cobraría la venta con este modal adelante). Captura +
   * stopImmediatePropagation: se ejecuta antes que el listener de burbuja del
   * POS y lo apaga del todo. Esc acá adentro cierra ESTE modal. */
  useEffect(() => {
    const parar = (e) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); onCerrar(); }
      else if (e.key === 'F2' || e.key === 'F4' || e.key === 'Insert') {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', parar, true);
    return () => window.removeEventListener('keydown', parar, true);
  }, [onCerrar]);

  const activos = useMemo(() => {
    const lista = clientes.filter((c) => c.activo);
    return [
      ...lista.filter((c) => c.esConsumidorFinal),
      ...lista.filter((c) => !c.esConsumidorFinal).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    ];
  }, [clientes]);

  const q = normCliente(busca.trim());
  const filtrados = q
    ? activos.filter((c) => normCliente(`${c.nombre} ${c.nombreFantasia || ''} ${c.numeroDoc || ''}`).includes(q))
    : activos;

  /* Paginado en memoria (previsión del dueño: el padrón va a crecer). La barra
   * recién aparece cuando la lista no entra en la página más chica, y cambiar
   * la búsqueda vuelve a la página 1 — el `q` como reinicio hace exactamente eso. */
  const pag = usePaginado(filtrados, 'posElegirCliente', q);

  const elegir = (c) => { onElegir(c.id); onCerrar(); };

  return (
    <ModalShell
      title="Elegir cliente"
      onClose={onCerrar}
      footer={[{ texto: 'Cancelar', clase: 'btn-ghost', onClick: onCerrar }]}
    >
      <div className={s.field}>
        <input
          autoFocus
          placeholder="Escribí el nombre, la fantasía o el documento…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && filtrados.length) { e.preventDefault(); elegir(filtrados[0]); }
          }}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 380, overflowY: 'auto' }}>
        {pag.visibles.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => elegir(c)}
            style={{
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2,
              padding: '8px 12px', textAlign: 'left', cursor: 'pointer', width: '100%',
              border: '1px solid var(--crm-color-border)', borderRadius: 'var(--crm-radius-sm)',
              background: c.id === actualId
                ? 'color-mix(in srgb, var(--crm-color-primary, #166534) 10%, transparent)'
                : 'transparent',
            }}
          >
            <span style={{ fontWeight: 600 }}>
              {c.nombre}
              {c.nombreFantasia && <span className={s.muted} style={{ fontWeight: 400 }}> · {c.nombreFantasia}</span>}
            </span>
            <span className={s.hint} style={{ margin: 0 }}>
              {[
                c.numeroDoc || null,
                CONDICIONES_IVA[c.condicionIva]?.corto || null,
                c.ctaCteHabilitada ? 'cta. cte.' : null,
                c.descuento > 0 ? `${c.descuento}% desc.` : null,
                c.retiroSinCosto ? 'retiros sin costo' : null,
              ].filter(Boolean).join(' · ') || '—'}
            </span>
          </button>
        ))}
        {!filtrados.length && (
          <div className={s['empty-state']}>Ningún cliente coincide con “{busca}”.</div>
        )}
      </div>

      <Paginador pag={pag} />

      <div className={s.hint} style={{ margin: '10px 0 0' }}>
        Enter elige el primero de la lista. Sin cliente elegido, la venta es de <strong>Consumidor Final</strong>.
      </div>
    </ModalShell>
  );
}

/**
 * RETIRO SIN COSTO (0146): el ticket de un cliente marcado no se cobra. Se
 * registra como retiro —documento aparte, sin caja, ventas, ARCA ni IVA— y
 * baja el stock. Esta ventana es la segunda confirmación, con candado.
 */
function ConfirmarRetiroModal({ cliente, renglones, borradorId, operadorId, onCerrar, onHecho }) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const candado = useRef(false);
  const unidades = renglones.reduce((a, x) => a + (Number(x.cantidad) || 0), 0);
  const registrar = async () => {
    if (candado.current) return;
    candado.current = true; setEnviando(true); setError('');
    try {
      const r = await ventasApi.registrarRetiro({
        clienteId: cliente.id,
        items: renglones.map((x) => ({ productoId: x.productoId, presentacionId: x.presentacionId ?? null, cantidad: Number(x.cantidad) })),
        borradorId: borradorId ?? undefined,
        operadorId: operadorId ?? undefined,
        confirmado: true,
      });
      onHecho(r);
    } catch (e) { setError(errorMsg(e)); } finally { candado.current = false; setEnviando(false); }
  };
  return (
    <ModalShell title="Registrar retiro sin costo" onClose={enviando ? undefined : onCerrar} footer={[
      { texto: 'Volver al ticket', clase: 'btn-ghost', onClick: onCerrar, disabled: enviando },
      { texto: enviando ? 'Registrando…' : 'Sí, registrar el retiro', clase: 'btn-primary', onClick: registrar, disabled: enviando },
    ]}>
      <div className={cx(s.callout, s.warn)}>
        <strong>{cliente.nombre}</strong> se lleva {renglones.length} {renglones.length === 1 ? 'artículo' : 'artículos'} ({num(unidades)} {unidades === 1 ? 'unidad' : 'unidades'}).
        {' '}<strong>No se cobra nada</strong> y no pasa por la caja. El stock baja ahora y queda en su ficha con el costo de cada producto.
      </div>
      <div style={{ maxHeight: 260, overflowY: 'auto', display: 'grid', gap: 2, fontSize: 14 }}>
        {renglones.map((x) => <div key={x.key}>{x.nombre} × {num(x.cantidad)}</div>)}
      </div>
      {error && <div className={cx(s.callout, s.warn)}>{error}</div>}
    </ModalShell>
  );
}

/* ==================================================================== *
 * Buscador en línea
 * ==================================================================== */

/**
 * Un solo campo resuelve las tres formas de cargar un artículo: escaneo,
 * código tipeado y nombre. El foco vuelve acá después de cada acción porque el
 * lector es un teclado: si el foco está en otro lado, el código se pierde.
 *
 * `onPedirFraccion` (solo en la Distribuidora, 0170): F7 sobre un paquete lo
 * pide a fraccionado; sobre otra cosa abre el pedido vacío.
 */
function Buscador({ catalogo, config, onElegir, inputRef, onPedirFraccion }) {
  const [q, setQ] = useState('');
  const [activo, setActivo] = useState(0);

  const resultados = useMemo(() => buscarEnCatalogo(catalogo, q), [catalogo, q]);

  const elegir = useCallback((item, cantidad) => {
    // El escaneo de una CAJA trae sus unidades: cargarla es cargar las N.
    onElegir(item, cantidad ?? cantidadInicial(item));
    setQ('');
    setActivo(0);
  }, [onElegir]);

  /**
   * Enter: si el texto es una etiqueta de balanza se resuelve con su peso; si
   * hay un único resultado se agrega directo (el caso del escaneo); si hay
   * varios, se toma el resaltado.
   */
  const onEnter = () => {
    const etiqueta = parseEtiquetaBalanza(q, config);
    if (etiqueta) {
      const item = catalogo.find((i) => i.codigoBarras && i.codigoBarras.endsWith(etiqueta.codigoItem));
      if (item) {
        const cantidad = etiqueta.cantidad ?? (item.precio > 0 ? r2(etiqueta.importe / item.precio) : 0);
        if (cantidad > 0) { elegir(item, cantidad); return; }
      }
    }
    if (resultados[activo]) elegir(resultados[activo]);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); onEnter(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActivo((i) => Math.min(i + 1, resultados.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((i) => Math.max(i - 1, 0)); }
    // Esc escalonado: con texto, limpia la búsqueda (y NO burbujea); vacío,
    // deja subir el evento y la registradora vuelve a la lista de ventas.
    else if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); setActivo(0); }
    // F7 con el paquete resaltado: no sube a la registradora, que abriría el pedido vacío.
    else if (e.key === 'F7' && onPedirFraccion) {
      e.preventDefault();
      e.stopPropagation();
      const it = resultados[activo];
      onPedirFraccion(esPaquete(it) ? it : null);
      setQ('');
      setActivo(0);
    }
  };

  return (
    <div className={p.buscador}>
      <input
        ref={inputRef}
        className={p.buscadorInput}
        placeholder="Escaneá un código o escribí el nombre…"
        value={q}
        onChange={(e) => { setQ(e.target.value); setActivo(0); }}
        onKeyDown={onKeyDown}
        autoFocus
        autoComplete="off"
      />
      {q && (
        <div className={p.resultados}>
          {resultados.length === 0 && (
            <div className={p.resultado}><span className={p.resultadoMeta}>Nada coincide con «{q}».</span></div>
          )}
          {resultados.map((item, i) => {
            /* Una fila = un PRODUCTO. `_bulto` solo aparece cuando se escaneó
             * el EAN de una caja, y entonces sí hay que decir que entran N y
             * cuánto sale cerrada: es lo que se está agregando. La LISTA no se
             * nombra acá — se elige en el renglón del ticket. */
            const bulto = item._bulto;
            return (
              <button
                key={item.key}
                type="button"
                className={cx(p.resultado, i === activo && p.resultadoActivo)}
                onMouseEnter={() => setActivo(i)}
                onClick={() => elegir(item)}
              >
                <span>
                  <span className={p.resultadoNombre}>{item.nombre}</span>
                  <span className={p.resultadoMeta}>
                    {' · '}{bulto ? <strong>Bulto × {num(bulto.unidades)}</strong> : (item.bolsaKg > 0 ? <strong>{item.detalle}</strong> : item.detalle)}
                    {item.marca ? ` · ${item.marca}` : ''}
                    {' · '}
                    <span className={item.stock <= 0 && !item.stockLibre ? p.sinStock : undefined}>
                      {num(item.stock)} {item.unidad}
                      {item.bolsaKg > 0 && ` (${num(Math.floor((Number(item.stock) || 0) / item.bolsaKg + 1e-9))} bolsas)`}
                    </span>
                    {onPedirFraccion && esPaquete(item) && item.stock <= 0 && !item.stockLibre && <strong>{' · '}F7: pedir a fraccionado</strong>}
                  </span>
                </span>
                <span className={p.resultadoPrecio}>
                  {/* El FINAL con IVA: acá se le contesta el precio al cliente.
                      El neto es la moneda del renglón, no la del mostrador.
                      Escaneando una caja, el número es el del BULTO CERRADO. */}
                  {bulto && bulto.precioFormato > 0
                    ? money(bulto.precioFormato)
                    : item.bolsaKg > 0 && item.precioBolsa > 0
                      ? money(item.precioBolsa)
                      : (item.precioFinal > 0
                      ? money(item.precioFinal)
                      : <span className={p.sinStock}>sin precio</span>)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ==================================================================== *
 * Descuentos con nombre (debajo del total)
 * ==================================================================== */

/**
 * El desplegable muestra el catálogo ENTERO, con los que no sirven en gris y su
 * motivo escrito. Esconderlos sería más prolijo y peor: la cajera que no
 * encuentra "Empleados" no sabe si no existe, si venció o si le falta permiso,
 * y termina llamando al encargado sin poder decirle qué pasa.
 *
 * Lo aplicado sale del desplegable y queda como chip a la vista: mientras cobra
 * es lo único de acá que necesita ver.
 */
function DescuentosConNombre({ opciones, puestos, onAlternar, habilitado }) {
  const [abierto, setAbierto] = useState(false);
  /* El descuento con su «(efectivo)» abierto (9/10/2026): un renglón por descuento y sus dos opciones al tocarlo. */
  const [grupo, setGrupo] = useState(null);
  const grupos = useMemo(() => agruparDescuentos(opciones), [opciones]);
  // Sin descuentos cargados no hay nada que ofrecer: la fila no aparece.
  if (!opciones.length) return null;
  const elegir = (d) => { onAlternar(d); setAbierto(false); setGrupo(null); };
  const opcion = (d, titulo, cls) => (
    <button key={d.id} type="button" className={cx(p.descItem, cls, d.puesto && p.descItemPuesto)} disabled={!d.aplicable} onClick={() => elegir(d)}>
      <span>{d.puesto ? '✓ ' : ''}<strong>{titulo}</strong> −{d.porcentaje}%</span>
      <span className={p.descMotivo}>
        {d.motivo || `Sobre ${d.lista}${mediosDeDescuento(d).length ? ` · solo con ${mediosDeDescuento(d).map((m) => MEDIOS_PAGO[m] || m).join(' o ')}` : ''}`}
      </span>
    </button>
  );

  return (
    <div>
      {puestos.map((d) => (
        <div key={d.id} className={p.descChip}>
          <span>
            <strong>{d.nombre}</strong> −{d.porcentaje}% · {d.lista}
            {/* Sin `toLowerCase`: el motivo lleva adentro el nombre de la lista
                y bajarle las mayúsculas la volvía otra cosa que la del combo. */}
            {d.motivo && <span className={p.descMotivo}>{d.motivo} — ya no descuenta</span>}
          </span>
          <button
            type="button"
            className={p.descChipQuitar}
            aria-label={`Quitar el descuento ${d.nombre}`}
            onClick={() => onAlternar(d)}
          >
            ×
          </button>
        </div>
      ))}

      <button
        type="button"
        className={p.descBoton}
        disabled={!habilitado}
        aria-expanded={abierto}
        onClick={() => { setAbierto((v) => !v); setGrupo(null); }}
      >
        {abierto ? 'Cerrar' : 'Aplicar descuento'}
      </button>

      {abierto && (
        <div className={p.descLista}>
          {grupos.map(({ d, pareja }) => {
            if (!pareja) return opcion(d, d.nombre);
            const desplegado = grupo === d.id;
            const puesto = d.puesto || pareja.puesto;
            return (
              <div key={d.id}>
                <button
                  type="button" className={cx(p.descItem, puesto && p.descItemPuesto)} aria-expanded={desplegado}
                  disabled={!d.aplicable && !pareja.aplicable} onClick={() => setGrupo(desplegado ? null : d.id)}
                >
                  <span>{desplegado ? '▾ ' : '▸ '}{puesto ? '✓ ' : ''}<strong>{d.nombre}</strong></span>
                  <span className={p.descMotivo}>−{d.porcentaje}% · en efectivo −{pareja.porcentaje}% · Sobre {d.lista}</span>
                </button>
                {desplegado && (
                  <>
                    {opcion(d, 'Cualquier forma de pago', p.descSub)}
                    {opcion(pareja, 'Pagando todo en efectivo', p.descSub)}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ==================================================================== *
 * Ticket
 * ==================================================================== */

/**
 * EL PRECIO POR UNIDAD DEL RENGLÓN (15/12/2026, pedido de Lucas: «ponerle el
 * mismo formato que la columna subtotal»). Se ve CON IVA y como plata
 * («$7.167,00»), igual que el subtotal y el cartel de góndola; antes mostraba
 * el neto sin IVA en un campo («5923.140») y no cerraba con el subtotal.
 *
 * Quien puede pisar el precio lo toca y lo escribe CON IVA; al salir se
 * guarda el neto (final ÷ IVA, sin cortar: el mismo criterio que `netoExacto`
 * del servidor, para que la caja cobre el número escrito).
 */
function PrecioUnitario({ neto, iva, editable, nombre, onCambiar }) {
  const factor = 1 + (Number(iva) || 0) / 100;
  const final = Math.round((Number(neto) || 0) * factor * 100) / 100;
  const [texto, setTexto] = useState(null);
  if (!editable) return <span title="Precio por unidad, con IVA">{money(final)}</span>;
  if (texto == null) {
    return (
      <button
        type="button" className={p.precioBoton} title="Precio por unidad, con IVA. Tocalo para cambiarlo."
        aria-label={`Precio de ${nombre}: ${money(final)}. Cambiar`}
        onClick={() => setTexto(final.toFixed(2))}
      >
        {money(final)}
      </button>
    );
  }
  const guardar = () => {
    const v = Number(String(texto).replace(/\./g, '').replace(',', '.'));
    const valor = String(texto).includes(',') ? v : Number(texto);
    if (Number.isFinite(valor) && valor >= 0 && Math.abs(valor - final) >= 0.005) onCambiar(valor / factor);
    setTexto(null);
  };
  return (
    <input
      className={p.inputMini} style={{ width: 96 }} autoFocus
      type="text" inputMode="decimal" aria-label={`Precio de ${nombre}, con IVA`}
      value={texto}
      onChange={(e) => setTexto(e.target.value)}
      onBlur={guardar}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); guardar(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTexto(null); }
      }}
    />
  );
}

function Ticket({ renglones, dispatch, permitirStockNegativo, descuentoMax, sinDescuentoManual, puedePisarPrecio, preciosDe, ultimoKey, listasPorId, overrideBloqueado, retiro, enEspera }) {
  if (!renglones.length) {
    return (
      <div className={p.ticket}>
        <div className={p.vacio}>
          Escaneá o buscá un artículo para empezar el ticket.
        </div>
      </div>
    );
  }

  return (
    <div className={p.ticket}>
      <table className={p.ticketTabla}>
        <thead>
          <tr>
            <th>Artículo</th>
            <th style={{ textAlign: 'right' }}>Cantidad</th>
            {/* Retiro sin costo (0146): no se cobra, así que no hay lista, precio ni subtotal que mostrar. */}
            {!retiro && (
              <>
                <th>Lista</th>
                <th style={{ textAlign: 'right' }}>Precio</th>
                <th style={{ textAlign: 'right' }}>Desc. %</th>
                <th style={{ textAlign: 'right' }}>Subtotal</th>
              </>
            )}
            <th />
          </tr>
        </thead>
        <tbody>
          {renglones.map((r) => {
            /* Lo de más de un presupuesto (6/11/2026): el renglón sin precio garantizado de un artículo que sí lo tiene. */
            const deMasCotizado = r.cotizado == null && renglones.some((x) => x.key === r.key && x.cotizado != null);
            const calc = calcularRenglon(r);
            /* Granel sin control de stock (1/10/2026): ni frena ni avisa. */
            const faltaStock = !r.stockLibre && r.cantidad > r.stock + 1e-9;
            const sinStock = !permitirStockNegativo && faltaStock;
            /* Con "vender sin stock" prendido la caja no frena, pero el cajero
             * tiene que saber que ese renglón deja una incidencia (26/9/2026). */
            const sinStockPermitido = permitirStockNegativo && faltaStock;
            /* Pedido a fraccionado (0170): «en espera» manda sobre el aviso de stock, que es justamente lo que falta. */
            const espera = r.presentacionId ? enEspera?.get(r.presentacionId) : null;
            /*
             * El tope se mide contra la BASE, no contra el descuento visible.
             * Un renglón bajo "Atención por tardanza 25%" muestra 25 y no está
             * excedido: ese porcentaje lo autorizó el dueño al crear el
             * descuento. Comparar el visible pintaría de rojo —y le avisaría al
             * cajero que hace falta un permiso— justo el caso que el descuento
             * con nombre existe para permitir. El servidor mide igual.
             */
            const descExcedido = !puedePisarPrecio
              && (Number(r.descuentoBase ?? r.descuento) || 0) > Math.max(descuentoMax, r.descuentoAutorizado || 0) + 1e-9;
            /* De a cuántas vende la lista que tiene puesta este renglón, y si
             * la cantidad cargada da bultos justos. Solo para mostrar: no
             * bloquea nada. */
            const porLista = r.fraccionable ? 1 : unidadesDeLista(preciosDe(r.key), r.listaId);
            /* De a cuánto suma el botón de bultos: el "vende por N" de la lista
             * si lo hay, si no el bulto de la ficha (mostrador). `exigido` es
             * lo que separa una REGLA de una comodidad — ver `bultoDeFila`. */
            const bulto = bultoDeFila(r, porLista);
            const partes = desgloseBulto(r.cantidad, bulto.unidades);
            const incumple = bulto.exigido && r.cantidad > 0 && !partes.exacto;
            /** − y + van al bulto redondo de abajo y de arriba (ver `bultoArriba`). */
            const irBulto = (fn) => dispatch({
              tipo: 'cantidad', uid: r.uid, valor: fn(r.cantidad, bulto.unidades),
            });
            return (
              <tr key={r.uid} className={cx(r.key === ultimoKey && p.filaUltima)}>
                <td>
                  <div className={p.nombreCol}>{r.nombre}</div>
                  <div className={p.detalleCol}>
                    {r.detalle}
                    {espera ? (
                      <span className={espera.sinStock || espera.estado === 'rechazado' ? p.sinStock : p.enEspera}>
                        {' · '}{espera.sinStock ? 'fraccionado no tiene stock: sacalo del ticket'
                          : espera.estado === 'rechazado' ? `fraccionado no puede: ${espera.motivo}`
                          : `⏳ en espera de fraccionado${espera.operador ? ` (lo arma ${espera.operador})` : ''}`}
                      </span>
                    ) : (
                      <>
                        {sinStock && <span className={p.sinStock}> · solo hay {num(r.stock)} {r.unidad}</span>}
                        {sinStockPermitido && (
                          <span style={{ color: 'var(--crm-color-warning)' }} title="Se vende igual y queda una incidencia en Almacén › Incidencias › Ventas sin stock, para ir a contar la góndola">
                            {' · '}sin stock (hay {num(Math.max(r.stock, 0))} {r.unidad}): se vende y queda registrado
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  {/* La oferta se muestra donde está el producto, con nombre e
                      importe: el cajero contesta "por qué dio ese número" sin
                      hacer cuentas. */}
                  {r.cotizado != null && (
                    <div style={{ fontSize: 12, color: 'var(--crm-color-text-secondary)' }} title="Precio del presupuesto confirmado: vale hasta esta cantidad">
                      Presupuesto · precio garantizado hasta {num(r.cotizado)} {r.unidad}
                    </div>
                  )}
                  {deMasCotizado && (
                    <div style={{ fontSize: 12, color: 'var(--crm-color-warning)', fontWeight: 600 }} title="El presupuesto no cubre esta cantidad: va al precio de hoy">
                      Más de lo cotizado · precio de hoy
                    </div>
                  )}
                  {r.ofertaDescuento > 0 && (
                    <div className={p.ofertaBadge} title={r.ofertaDetalle || r.oferta}>
                      {r.oferta} · −{money(r.ofertaDescuento)}
                      {r.ofertaMedios && <> · <strong>solo {r.ofertaMedios.split(',').map((m) => (MEDIOS_PAGO[m] || m).toLowerCase()).join(' o ')}</strong></>}
                      {r.ofertaMejorQue && <> · mejor que «{r.ofertaMejorQue}»</>}
                    </div>
                  )}
                  {/* Y el descuento con nombre, en el mismo lugar y por el
                      mismo motivo: el renglón dice de dónde salió su precio. */}
                  {r.descuentoId && (
                    <div className={p.ofertaBadge} title={`Descuento "${r.descuentoNombre}"`}>
                      {r.descuentoNombre} · −{r.descuento}%
                    </div>
                  )}
                </td>
                <td className={p.num}>
                  {/*
                    BULTOS PRIMERO, UNIDADES DESPUÉS (21/9/2026, pedido del dueño).
                    Es el orden en que se piensa la compra mayorista: "llevá dos
                    cajas" y recién después cuántas unidades son. Y cada campo
                    dice qué es — dos números pegados sin nombre se confunden, y
                    acá confundirlos es cobrar 16 en vez de 1.
                  */}
                  <div className={p.cantFila}>
                    {bulto.unidades > 1 && (
                      <div className={p.cantCampo}>
                        <div className={p.bultoStep}>
                          <button
                            type="button" className={p.bultoBtn} title={bulto.bolsa ? `Una bolsa menos (${num(bulto.unidades)} kg)` : `Bajar al bulto de abajo (${num(bulto.unidades)} u)`}
                            disabled={r.cantidad <= bulto.unidades} onClick={() => irBulto(bultoAbajo)}
                          >
                            −
                          </button>
                          <input
                            className={p.inputBulto}
                            type="number" min="0" step="1" value={partes.bultos}
                            title={bulto.bolsa ? `Bolsas de ${num(bulto.unidades)} kg` : `Bultos de ${num(bulto.unidades)} ${r.unidad}`}
                            onChange={(e) => dispatch({
                              tipo: 'bultos', uid: r.uid, unidades: bulto.unidades, bultos: e.target.value,
                            })}
                          />
                          <button
                            type="button" className={p.bultoBtn} title={bulto.bolsa ? `Una bolsa más (${num(bulto.unidades)} kg)` : `Subir al bulto de arriba (${num(bulto.unidades)} u)`}
                            onClick={() => irBulto(bultoArriba)}
                          >
                            +
                          </button>
                        </div>
                        {/* De a cuántas viene el bulto, bajo el control que lo mueve:
                            sin eso "2" no dice si son 24 o 32. */}
                        <span className={p.cantNombre}>{bulto.bolsa ? `bolsas de ${num(bulto.unidades)} kg` : `bultos de ${num(bulto.unidades)}`}</span>
                      </div>
                    )}
                    <div className={p.cantCampo}>
                      <input
                        className={cx(p.inputMini, sinStock && p.inputAlerta)}
                        type="number"
                        min="0"
                        step={r.fraccionable ? '0.001' : '1'}
                        value={r.cantidad}
                        title="Unidades: es la cantidad que se cobra"
                        onChange={(e) => dispatch({ tipo: 'cantidad', uid: r.uid, valor: e.target.value })}
                      />
                      {/* LAS UNIDADES SON LA VERDAD: el bulto es otra forma de
                          escribir este mismo número, y es este el que se cobra.
                          Por eso lleva la unidad del artículo (u / kg / paq.). */}
                      <span className={p.cantNombre}>{r.unidad === 'kg' ? 'kg' : 'unidades'}</span>
                    </div>
                  </div>
                  {/* CÓMO SE LEE ESA CANTIDAD. En rojo solo cuando el bulto es
                      una REGLA de la lista y no se cumple: el precio de a 12
                      existe porque se lleva de a 12. El bulto de la ficha no
                      obliga a nada —vender 5 sueltos de una caja de 10 en
                      mostrador es normal— así que ahí nunca se pinta. */}
                  {bulto.unidades > 1 && (
                    <div
                      className={cx(p.detalleCol, incumple && p.sinStock)}
                      title={incumple ? (bulto.bolsa ? `No se vende suelto: va de a bolsas de ${num(bulto.unidades)} kg` : `Esta lista se vende de a ${num(bulto.unidades)}`) : ''}
                    >
                      {textoBulto(r.cantidad, bulto.unidades, !!bulto.bolsa)}
                    </div>
                  )}
                </td>
                {!retiro && (
                  <>
                {/*
                  Lista del renglón. Se muestra POR QUÉ la tiene (automática
                  por condición, del cliente, o elegida a mano): si el cliente
                  pregunta el precio, el cajero tiene que poder contestar.
                  El selector aparece solo si hay más de una opción y el rol
                  puede cambiarla.
                */}
                <td>
                  {(() => {
                    // Las opciones son el FORMATO DE VENTA del artículo: las
                    // listas que ese producto tiene cargadas. No las del
                    // catálogo entero — ofrecer una lista en la que no se vende
                    // sería ofrecer un precio que no existe.
                    const precios = preciosDe(r.key) ?? [];
                    /* `unidades` viaja con la opción: es el "Vende por" del
                     * formato, y elegir la lista tiene que arrastrar la
                     * cantidad que esa lista sabe vender. */
                    const opciones = precios
                      .map((x) => ({ ...listasPorId.get(x.listaId), precio: x.precio, unidades: x.unidades }))
                      .filter((x) => x.listaId);
                    const motivo = ORIGEN_LISTA[r.listaOrigen];
                    const pie = (
                      <div className={p.detalleCol} title={motivo?.ayuda || ''}>
                        {motivo?.corto || ''}
                        {r.listaMotivo && <> · {r.listaMotivo}</>}
                      </div>
                    );
                    if (opciones.length <= 1 || overrideBloqueado) {
                      return (
                        <>
                          <div className={p.detalleCol} style={{ fontWeight: 600 }}>{r.lista || '—'}</div>
                          {pie}
                        </>
                      );
                    }
                    return (
                      <>
                        <select
                          className={p.selectMini}
                          value={r.listaId ?? ''}
                          aria-label={`Lista de precio de ${r.nombre}`}
                          onChange={(e) => {
                            const id = Number(e.target.value);
                            if (!id) { dispatch({ tipo: 'lista', uid: r.uid, manual: false }); return; }
                            const lista = opciones.find((l) => l.listaId === id);
                            if (lista) dispatch({ tipo: 'lista', uid: r.uid, lista, precio: lista.precio });
                          }}
                        >
                          {opciones.map((l) => (
                            <option key={l.listaId} value={l.listaId}>{l.etiqueta}</option>
                          ))}
                          {r.listaManual && <option value="">↺ Automática</option>}
                        </select>
                        {pie}
                      </>
                    );
                  })()}
                </td>
                <td className={p.num}>
                  <PrecioUnitario
                    neto={r.precioUnitario} iva={r.iva} editable={puedePisarPrecio} nombre={r.nombre}
                    onCambiar={(neto) => dispatch({ tipo: 'precio', uid: r.uid, valor: neto })}
                  />
                </td>
                {/*
                  Con un descuento CON NOMBRE ganando, el campo se vuelve texto.
                  Dejarlo editable mostrando 25 sería una trampa: lo que se
                  tipea encima es la base —el número de abajo—, así que escribir
                  30 sobre un 25 autorizado da un 30 que el servidor rebota por
                  el tope. Se saca el descuento y recién ahí se tipea.
                */}
                <td className={p.num}>
                  {r.descuentoId ? (
                    <span title={`Lo pone el descuento "${r.descuentoNombre}"`}>{r.descuento}%</span>
                  ) : sinDescuentoManual ? (
                    /* Sin descuento a mano (0147): se ve el del cliente, no se tipea. */
                    <span title="No tenés habilitado poner descuentos a mano: lo habilita el dueño en Usuarios.">{r.descuento}%</span>
                  ) : (
                    <input
                      className={cx(p.inputMini, descExcedido && p.inputAlerta)}
                      style={{ width: 64 }}
                      type="number" min="0" max="100" step="0.5"
                      value={r.descuento}
                      onChange={(e) => dispatch({ tipo: 'descuento', uid: r.uid, valor: e.target.value })}
                    />
                  )}
                </td>
                <td className={p.num}><strong>{money(calc.total)}</strong></td>
                  </>
                )}
                <td>
                  <button
                    type="button"
                    className={p.quitar}
                    aria-label={`Quitar ${r.nombre}`}
                    onClick={() => dispatch({ tipo: 'quitar', uid: r.uid })}
                  >
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ==================================================================== *
 * Tabla de ventas abiertas (pantalla principal)
 * ==================================================================== */

/** Las columnas que comparten la lista propia y la de las otras sucursales. */
const COLS_ABIERTA = [
  { h: 'Cliente' }, { h: 'Forma de pago' }, { h: 'Total', num: true },
  { h: 'Último producto' }, { h: 'Vendedor' }, { h: 'Abierta' },
];

/** Las celdas de `COLS_ABIERTA` para un ticket abierto. */
function CeldasAbierta({ v, catalogo }) {
  const { getCliente, usuarios } = useVentas();
  const ultimo = ultimoArticulo(v, catalogo);
  const cliente = getCliente(v.clienteId);
  return (
    <>
      <td>
        <strong>{cliente?.nombre || `Cliente #${v.clienteId}`}</strong>
        {cliente && <div className={s.hint} style={{ margin: 0 }}>{CONDICIONES_IVA[cliente.condicionIva]?.corto}</div>}
      </td>
      <td>{CONDICIONES_PAGO[v.condicionPago] || v.condicionPago}</td>
      <td className={s.num}>{cliente?.retiroSinCosto ? <span className={s.muted}>retiro sin costo</span> : <strong>{money(v.total)}</strong>}</td>
      <td>
        {ultimo
          ? <>
            {ultimo.nombre}
            <div className={s.hint} style={{ margin: 0 }}>× {num(ultimo.cantidad)} {ultimo.unidad}</div>
          </>
          : <span className={s.muted}>Ticket vacío</span>}
      </td>
      <td>{usuarios.find((u) => u.id === v.usuarioId)?.nombre || '—'}</td>
      <td>{fmtFechaHora(v.fecha)}</td>
    </>
  );
}

function VentasAbiertas({ abiertas, catalogo, onAbrir, onNueva, cargando, sucursalId }) {
  const { getCliente, openModal, esJefe } = useVentas();
  const stop = (e) => e.stopPropagation();

  const filas = abiertas.map((v) => (
    <tr key={v.id} className={s.clickable} onClick={() => onAbrir(v.id)}>
      <td className={s.mono}>{esLocal(v.id) ? <span title="Se abrió sin internet: está en esta PC hasta que se cobre">esta PC</span> : `#${v.id}`}</td>
      <CeldasAbierta v={v} catalogo={catalogo} />
      <td className={s['actions-col']}>
        <div className={s['row-actions']} onClick={stop}>
          <Btn variant="btn-primary" small onClick={() => onAbrir(v.id)}>Continuar</Btn>
          <Btn variant="btn-delete" small onClick={() => openModal('descartarVenta', { ventaId: v.id, etiqueta: getCliente(v.clienteId)?.nombre })}>
            Descartar
          </Btn>
        </div>
      </td>
    </tr>
  ));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      <div className={s['panel-head']}>
        <div>
          <h2>Ventas en curso</h2>
          <div className={s.desc}>
            Tickets abiertos esperando al cliente. Clic en una fila para continuarla donde quedó.
            Cerrar la pestaña con <strong>×</strong> solo saca la ventana de la barra: la venta
            sigue acá. Para eliminarla de verdad, usá <strong>Descartar</strong>.
          </div>
        </div>
        <div className={s['panel-actions']}>
          <Btn variant="btn-primary" onClick={onNueva}>+ Nueva venta</Btn>
        </div>
      </div>

      <Table
        cols={[{ h: '#' }, ...COLS_ABIERTA, { h: 'Acciones', cls: 'actions-col' }]}
        empty={cargando ? 'Cargando…' : 'No hay ventas abiertas. Empezá una nueva.'}
      >
        {filas}
      </Table>

      {esJefe && <AbiertasOtrasSucursales sucursalId={sucursalId} catalogo={catalogo} />}
    </div>
  );
}

/**
 * LAS OTRAS SUCURSALES, solo jefes y solo para mirar (19/11/2026, pedido del
 * dueño: «¿por qué a mí no me salen las ventas en curso de la Fontana?»). La
 * lista de arriba es la de la sucursal en la que uno está parado, porque cada
 * cajero continúa o descarta lo suyo; acá se ven los tickets abiertos del resto
 * sin cambiar de sucursal. Sin acciones: para tocar uno hay que pararse en esa
 * sucursal. Se lee al volver a la lista (o con «Actualizar»), nunca mientras se
 * vende.
 */
function AbiertasOtrasSucursales({ sucursalId, catalogo }) {
  const { sucursalesTodas } = useVentas();
  const { data, loading, error, reload } = useResource('abiertas:todas', () => ventasApi.ventasAbiertas());

  const otras = useMemo(() => {
    const nombre = (id) => sucursalesTodas.find((x) => x.id === id)?.nombre || `Sucursal #${id}`;
    return (data ?? [])
      .filter((v) => v.sucursalId !== sucursalId)
      .map((v) => ({ ...v, sucursal: nombre(v.sucursalId) }))
      .sort((a, b) => a.sucursal.localeCompare(b.sucursal) || b.id - a.id);
  }, [data, sucursalId, sucursalesTodas]);

  return (
    <>
      <div className={s['panel-head']}>
        <div>
          <h2>En las otras sucursales{otras.length > 0 && ` (${otras.length})`}</h2>
          <div className={s.desc}>
            Solo para mirar. Para continuar o descartar uno, cambiá a esa sucursal.
          </div>
        </div>
        <div className={s['panel-actions']}>
          <Btn onClick={reload} disabled={loading}>{loading ? 'Actualizando…' : 'Actualizar'}</Btn>
        </div>
      </div>
      <Table
        cols={[{ h: 'Sucursal' }, { h: '#' }, ...COLS_ABIERTA]}
        empty={loading ? 'Cargando…' : error ? `No se pudo cargar: ${error}` : 'No hay tickets abiertos en las otras sucursales.'}
      >
        {otras.map((v) => (
          <tr key={v.id}>
            <td><strong>{v.sucursal}</strong></td>
            <td className={s.mono}>#{v.id}</td>
            <CeldasAbierta v={v} catalogo={catalogo} />
          </tr>
        ))}
      </Table>
    </>
  );
}

/* ==================================================================== *
 * Panel
 * ==================================================================== */

export function PosPanel() {
  const {
    clientes, config, ctx, usuarios, sucursales, getCliente, openModal, closeModal, toast, modal,
    goPanel, operador, operadorId,
  } = useVentas();
  const { can } = usePermissions();

  const [ticket, dispatch] = useReducer(ticketReducer, ticketInicial);
  const [activaId, setActivaId] = useState(null);      // null = tabla de ventas en curso
  const [clienteId, setClienteId] = useState(null);
  const [selectorCliente, setSelectorCliente] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [pestanaIds, setPestanaIds] = useState([]);
  /**
   * Último artículo cargado (clave + tick para re-disparar el destello). Es la
   * confirmación visual del escaneo: el cajero no mira la tabla, mira ese
   * renglón grande — como el visor de una registradora de supermercado.
   */
  const [ultimoKey, setUltimoKey] = useState(null);
  const buscadorRef = useRef(null);
  const guardadoRef = useRef(null);
  const ticketScrollRef = useRef(null);
  const prevLenRef = useRef(0);

  const sucursalId = ctx.sucursalId;
  const permisosActual = usuarios.find((u) => u.id === ctx.usuarioId)?.permisos ?? [];
  const puedePresupuestar = permisosActual.includes('*') || permisosActual.includes('presupuestos');
  /*
   * PISAR EL PRECIO es un PERMISO (`precio_manual`), no el rol.
   *
   * Antes esto era `rolClave === 'admin'`, y era la única barrera que existía:
   * el tope de descuento a mano del usuario y `overrideListaRequiereAdmin` se evaluaban acá y en
   * ningún otro lado, así que un request armado a mano se los saltaba enteros.
   * Ahora la API valida lo mismo con esta misma clave — y tiene que ser LA MISMA,
   * porque si la pantalla habilita algo que el servidor rechaza, el cajero se
   * entera recién al cobrar.
   */
  const puedePisarPrecio = permisosActual.includes('*') || permisosActual.includes('precio_manual');
  /* El cargo a mano (6/11/2026): sin el permiso `cargo_extra` el botón «Cargo extra» no aparece (ni Envío ni Bolsa). El servidor manda igual. */
  const puedeCargoExtra = permisosActual.includes('*') || permisosActual.includes('cargo_extra');

  /* --------------------------- Datos del puesto --------------------------- */

  const { data: caja, loading: cargandoCaja, reload: recargarCaja } = useResource(
    `caja:${sucursalId}`,
    () => ventasApi.cajaActual(sucursalId),
    { enabled: !!sucursalId },
  );

  /*
   * EL CAMBIO (0236): las notas de crédito del local que quedaron a favor del
   * cliente («se lleva otra mercadería»), y cuál paga el ticket abierto. Se
   * releen cada vez que se cierra una ventana: la nota se emite en una y el
   * cobro que la usa termina en otra.
   */
  const { data: cambios, reload: recargarCambios } = useResource(
    `cambios:${sucursalId}`,
    () => ventasApi.cambiosPendientes(sucursalId),
    { enabled: !!sucursalId },
  );
  const habiaVentana = useRef(false);
  useEffect(() => {
    if (habiaVentana.current && !modal) recargarCambios();
    habiaVentana.current = !!modal;
  }, [modal, recargarCambios]);
  /** `{ ncId, ventaId }`: la nota vale para el ticket donde se eligió. */
  const [cambioElegido, setCambioElegido] = useState(null);
  const cambioDelTicket = cambioElegido?.ventaId === activaId
    ? (cambios ?? []).find((c) => c.id === cambioElegido.ncId) ?? null
    : null;
  /** «No se lleva nada»: devuelve lo que le queda a la nota. `true` si salió. */
  const devolverCambio = useCallback(async (nc, como) => {
    try {
      await ventasApi.devolverCambio(nc.id, como);
      toast(`Se devolvieron ${money(nc.saldo)} ${como === 'efectivo' ? 'en efectivo del cajón' : 'por el mismo medio'}: el cambio quedó resuelto.`, 'ok');
      setCambioElegido((c) => (c?.ncId === nc.id ? null : c));
      recargarCambios();
      return true;
    } catch (e) {
      toast(errorMsg(e), 'err');
      return false;
    }
  }, [toast, recargarCambios]);

  const consumidorFinal = useMemo(() => clientes.find((c) => c.esConsumidorFinal), [clientes]);
  const clienteActual = getCliente(clienteId) || consumidorFinal || null;
  /*
   * DESCUENTO A MANO (0147): el tope de quien está en la caja (el relevo firma
   * con el suyo), que fija el dueño por usuario. 0 = no puede. El del cliente
   * (su ficha) entra siempre: no es «a mano».
   */
  const topeManual = Number(usuarios.find((u) => u.id === (operadorId ?? ctx.usuarioId))?.descuentoManualMax) || 0;
  const descuentoMax = Math.max(topeManual, Number(clienteActual?.descuento) || 0);
  const sinDescuentoManual = !puedePisarPrecio && topeManual === 0;
  /* Retiros sin costo (0146): este ticket no se cobra, se registra como retiro. */
  const esRetiro = !!clienteActual?.retiroSinCosto;
  const [confirmandoRetiro, setConfirmandoRetiro] = useState(false);

  /**
   * El catálogo se pide UNA vez por sucursal y trae el precio en TODAS las
   * listas disponibles: cambiar de cliente o cruzar un umbral se resuelve en
   * memoria, sin volver a la red.
   */
  const { data: catalogoServidor, loading: cargandoCatalogo, error: errorCatalogo, reload: recargarCatalogo } = useResource(
    `catalogo:${sucursalId}`,
    () => ventasApi.catalogo(sucursalId),
    { enabled: !!sucursalId },
  );
  /* Sucursal que no vende mayorista (0150): el catálogo de la caja va sin lo mayorista. */
  const catalogoRaw = useMemo(() => catalogoDeSucursal(catalogoServidor), [catalogoServidor]);
  const catalogo = useMemo(() => catalogoRaw?.items ?? [], [catalogoRaw]);

  const listasCatalogo = useMemo(() => catalogoRaw?.listas ?? [], [catalogoRaw]);

  /**
   * "Actualizar precios" del aviso global (`PreciosAlert`) recarga el catálogo
   * de acá. Los renglones ya cargados NO se re-precian: cada uno guarda el
   * precio con el que entró al ticket, y cambiarlo por atrás sería cobrarle al
   * cliente otro número del que se le dijo. Los precios nuevos rigen para lo
   * que se agregue de ahora en más.
   */
  /**
   * DESCUENTOS CON NOMBRE. Endpoint propio y no parte del bootstrap: los edita
   * el dueño en Configuración y la caja los necesita frescos.
   *
   * Se piden UNA vez y no en cada tecla, y alcanza: lo que caduca no es la
   * lista sino la vigencia de cada uno, y eso se decide comparando su fecha
   * contra el reloj que entra con el contexto — así, el que vence al mediodía
   * se apaga solo en el desplegable, sin volver a la red. Lo que sí necesita
   * recarga es un descuento NUEVO, y para eso está el mismo botón que ya
   * refresca los precios.
   */
  const { data: descuentosRaw, reload: recargarDescuentos } = useResource(
    'descuentos-pos',
    () => ventasApi.descuentos(),
  );
  const catalogoDescuentos = useMemo(() => descuentosRaw ?? [], [descuentosRaw]);

  useEffect(() => {
    const alRecargar = () => { recargarCatalogo(); recargarDescuentos(); };
    window.addEventListener(EVENTO_PRECIOS, alRecargar);
    return () => window.removeEventListener(EVENTO_PRECIOS, alRecargar);
  }, [recargarCatalogo, recargarDescuentos]);

  /** Recarga el catálogo y da por visto el aviso de cambio de precios. */
  const actualizarPrecios = useCallback(() => {
    recargarCatalogo();
    cambiosPrecio.marcarVisto();
  }, [recargarCatalogo]);

  const { data: abiertasRaw, loading: cargandoAbiertas, reload: recargarAbiertas, mutate: pisarAbiertas } = useResource(
    `abiertas:${sucursalId}`,
    () => tickets.abiertas(sucursalId),
    { enabled: !!sucursalId },
  );
  const abiertas = useMemo(() => abiertasRaw ?? [], [abiertasRaw]);

  /*
   * SIN INTERNET (29/12/2026, ver `offline/`): la caja sigue con los precios,
   * los clientes y el turno de la última vez. Al volver la conexión —y cuando
   * terminan de subir las ventas que quedaron— se lee todo de nuevo.
   */
  const enLinea = useEnLinea();
  const porSubir = useColaVentas().length;
  const alDia = enLinea && porSubir === 0;
  const estabaAlDia = useRef(alDia);
  useEffect(() => {
    if (alDia && !estabaAlDia.current) { recargarCatalogo(); recargarDescuentos(); recargarCaja(); recargarCambios(); recargarAbiertas(); }
    estabaAlDia.current = alDia;
  }, [alDia, recargarCatalogo, recargarDescuentos, recargarCaja, recargarCambios, recargarAbiertas]);
  /* Con qué se imprime: que esté en la PC antes de que haga falta. */
  useEffect(() => { configImpresion().catch(() => { /* se vuelve a pedir al imprimir */ }); }, []);

  /* ------------------------------ Pestañas ------------------------------ */

  // Al cambiar de sucursal se recuperan las pestañas de ese puesto.
  useEffect(() => {
    if (sucursalId) setPestanaIds(leerPestanas(sucursalId));
  }, [sucursalId]);

  const abrirPestana = useCallback((id) => {
    setPestanaIds((ids) => {
      if (ids.includes(id)) return ids;
      const next = [...ids, id];
      guardarPestanas(sucursalId, next);
      return next;
    });
  }, [sucursalId]);

  const cerrarPestana = useCallback((id) => {
    setPestanaIds((ids) => {
      const next = ids.filter((x) => x !== id);
      guardarPestanas(sucursalId, next);
      return next;
    });
  }, [sucursalId]);

  /**
   * Solo se muestran las pestañas cuya venta sigue abierta: una que se cobró o
   * se descartó desaparece sola, sin dejar una pestaña rota.
   */
  const pestanas = useMemo(
    () => pestanaIds.map((id) => abiertas.find((v) => v.id === id)).filter(Boolean),
    [pestanaIds, abiertas],
  );

  const totales = useMemo(() => totalesTicket(ticket.renglones, ticket.extras), [ticket.renglones, ticket.extras]);

  /* ---------------------------- Listas de precio ---------------------------- */

  /**
   * Índice clave → formato de venta del artículo `[{listaId, precio,
   * unidadesMinimas}]`, armado UNA vez por catálogo.
   */
  const idxPrecios = useMemo(() => indicePrecios(catalogo), [catalogo]);
  const preciosDe = useCallback((key) => idxPrecios.get(key), [idxPrecios]);

  /** Identidad de cada lista, para etiquetar sin recorrer el catálogo. */
  const listasPorId = useMemo(
    () => new Map((catalogoRaw?.listas ?? []).map((l) => [l.listaId, l])),
    [catalogoRaw],
  );

  /**
   * El contexto de cotización vive en el reducer para que reasignar listas sea
   * síncrono y sin efectos. Se re-inyecta cuando cambia el catálogo o el
   * cliente, y eso recotiza todo lo que no esté fijado a mano.
   */
  useEffect(() => {
    dispatch({
      tipo: 'contexto',
      // `ahora` entra con el contexto para que el reducer siga puro. Alcanza:
      // cada carga de producto lo refresca, y una promo que vence a las 20:00
      // no necesita más precisión que la próxima tecla.
      ctx: {
        catalogo: catalogoRaw, cliente: clienteActual, precios: idxPrecios,
        sucursalId, ahora: new Date(), descuentos: catalogoDescuentos,
      },
    });
  }, [catalogoRaw, clienteActual, idxPrecios, sucursalId, catalogoDescuentos]);

  /**
   * Ofertas de ticket que el total habilita. Misma regla que el monto: se
   * sugieren, nunca se aplican solas.
   */
  const sugerenciasOferta = useMemo(
    () => sugerenciasOfertaTicket(
      catalogoRaw?.ofertas ?? [], ticket.renglones, totales.total,
      { ahora: new Date(), sucursalId }, ticket.ofertaTicket,
    ),
    [catalogoRaw, ticket.renglones, totales.total, sucursalId, ticket.ofertaTicket],
  );

  const aplicarOfertaTicket = useCallback((ofertaId) => {
    dispatch({ tipo: 'ofertaTicket', ofertaId });
    toast(ofertaId ? 'Oferta aplicada al ticket.' : 'Se retiró la oferta del ticket.', 'ok');
  }, [toast]);

  /**
   * DESCUENTOS CON NOMBRE: cuáles sirven para ESTE ticket y por qué los otros
   * no. Se recalcula con los renglones porque el conjunto cambia solo — cargar
   * un producto de Mayorista 1 habilita el descuento de Mayorista 1, y sacarlo
   * lo vuelve a apagar.
   */
  const descuentosDelTicket = useMemo(
    () => descuentosDisponibles(ticket, { esAdmin: puedePisarPrecio }),
    [ticket, puedePisarPrecio],
  );
  const descuentosPuestos = useMemo(
    () => descuentosDelTicket.filter((d) => d.puesto),
    [descuentosDelTicket],
  );

  /**
   * Aplicar o quitar. Se manda la lista ENTERA de ids y no un "toggle" en el
   * reducer: así el estado del ticket es lo único que decide, y sacar el
   * descuento devuelve cada renglón a su base sin que nadie recuerde cuál era.
   */
  const alternarDescuento = useCallback((d) => {
    const puestos = ticket.descuentos ?? [];
    const sacando = puestos.includes(d.id);
    // Uno por lista: aplicar uno desplaza al de su misma lista, si lo hubiera.
    const ids = sacando
      ? puestos.filter((x) => x !== d.id)
      : [...puestos.filter((x) => {
        const otro = catalogoDescuentos.find((c) => c.id === x);
        return !otro || otro.listaId !== d.listaId;
      }), d.id];
    dispatch({ tipo: 'descuentos', ids });
    toast(sacando ? `Se quitó "${d.nombre}".` : `${d.nombre}: ${d.porcentaje}% aplicado.`, 'ok');
  }, [ticket.descuentos, catalogoDescuentos, toast]);

  /**
   * EL AVISO DE PRECIO MAYORISTA (1/10/2026, pedido del dueño). Por defecto la
   * caja cobra minorista; cuando algún renglón califica (bulto cerrado, marca,
   * cantidad, lista del cliente o monto) se AVISA qué renglones y por qué, y el
   * cajero lo aplica con un clic. Mismo contexto que usa el reducer, así lo que
   * se ofrece es exactamente lo que después se aplica.
   */
  const ctxMayorista = useMemo(() => contextoResolucion({
    catalogo: catalogoRaw, cliente: clienteActual, renglones: ticket.renglones,
    aplicado: ticket.mayoristaAplicado, sinMayorista: ticket.sinMayorista, precios: idxPrecios,
  }), [catalogoRaw, clienteActual, ticket.renglones, ticket.mayoristaAplicado, ticket.sinMayorista, idxPrecios]);

  /** Abre la consulta de mínimos por marca con lo que ya lleva el ticket de cada una. */
  const verMinimosMarca = useCallback(() => {
    openModal('minimosMarca', {
      reglas: catalogoRaw?.reglasMarca ?? [],
      listas: listasCatalogo,
      llevadas: Object.fromEntries(ctxMayorista.agregados.porMarca),
      conVenta: ticket.renglones.length > 0,
    });
  }, [openModal, catalogoRaw, listasCatalogo, ctxMayorista, ticket.renglones.length]);

  const sugerencia = useMemo(
    () => sugerenciaMayorista(ticket.renglones, preciosDe, ctxMayorista),
    [ticket.renglones, preciosDe, ctxMayorista],
  );

  /** Con qué se paga el mayorista, para anunciarlo ANTES de cobrar. */
  const mediosMayorista = useMemo(
    () => (catalogoRaw?.mayorista?.mediosPago ?? []).map((m) => MEDIOS_PAGO[m] || m).join(' o '),
    [catalogoRaw],
  );

  /** Los descuentos con nombre aplicados que exigen un medio: el cobro ofrece solo ese. */
  const conMedio = useMemo(() => descuentosConMedio(ticket), [ticket]);
  /** Las ofertas que exigen medio (3/12/2026): la de ticket va con los descuentos (todo el ticket); las de artículos, por partes. */
  const ofertasMedio = useMemo(() => ofertasConMedio(ticket), [ticket]);
  /** El otro % del mismo descuento (general ↔ efectivo, 0149): el cobro ofrece pasar de uno al otro. */
  const cambioDesc = useMemo(() => cambioDeDescuento(ticket, { esAdmin: puedePisarPrecio }), [ticket, puedePisarPrecio]);
  /* Tras cambiar de % desde el cobro, se vuelve a abrir solo, con el total nuevo. */
  const reabrirCobro = useRef(false);

  /** Si el ticket tiene renglones a precio mayorista, el cobro ofrece solo sus medios. */
  const restriccion = useMemo(
    () => restriccionMayorista(ticket.renglones, catalogoRaw),
    [ticket.renglones, catalogoRaw],
  );
  /** Y si paga con tarjeta o QR: el total sin el mayorista, conservando la X3 (30/12/2026). */
  const sinMayorista = useMemo(() => (restriccion ? ticketSinMayorista(ticket) : null), [restriccion, ticket]);

  /**
   * El EMPUJÓN: cuánto le falta para el mayorista, mientras todavía se puede
   * hacer algo. Por monto se mide sobre el total a precio de MOSTRADOR (el mismo
   * número que mide el servidor); por unidades, los bultos y marcas a los que
   * les falta poco.
   */
  const empujon = useMemo(
    () => empujonMayorista(ctxMayorista.totalPiso, catalogoRaw),
    [ctxMayorista.totalPiso, catalogoRaw],
  );
  const faltantes = useMemo(
    () => faltantesMayorista(ticket.renglones, preciosDe, ctxMayorista),
    [ticket.renglones, preciosDe, ctxMayorista],
  );
  /*
   * EL AVISO DE LA ESPECIAL X3 (15/12/2026, pedido de Lucas): con 1 unidad,
   * «ofrecé: llevando 3 le queda un 15% menos»; con 2, «por $881 más se lleva
   * la tercera»; con 3, «aplicá la X3». «Ya lo ofrecí» lo esconde hasta que
   * cambie la cantidad de ese grupo (si el cliente agrega, vuelve con la cuenta
   * nueva).
   */
  const avisosX3Todos = useMemo(
    () => avisosEspecialX3(ticket.renglones, preciosDe, ctxMayorista),
    [ticket.renglones, preciosDe, ctxMayorista],
  );
  const [x3Ofrecidos, setX3Ofrecidos] = useState(() => new Set());
  const claveOfrecido = (a) => `${activaId}|${a.clave}|${a.llevadas}`;
  /* Con el precio especial ya aceptado, lo que llega solo pasa solo: un «listo»
   * que quedó afuera es porque otra cosa le sale más barata (la promo de góndola). */
  const avisosX3 = avisosX3Todos
    .filter((a) => !x3Ofrecidos.has(claveOfrecido(a)) && !(a.estado === 'listo' && ticket.mayoristaAplicado))
    .slice(0, 2);
  const yaOfreciX3 = (a) => setX3Ofrecidos((prev) => new Set(prev).add(claveOfrecido(a)));

  /** La promo por cantidad a la que le falta poco (sin las que el cajero sacó de este ticket). */
  const cercaPromo = useMemo(
    () => faltantesPromoCantidad(
      ticket.renglones,
      (catalogoRaw?.ofertas ?? []).filter((o) => !(ticket.ofertasQuitadas ?? []).includes(o.id)),
      { ahora: new Date(), sucursalId },
    ),
    [catalogoRaw, ticket.renglones, ticket.ofertasQuitadas, sucursalId],
  );

  /** Aplica (o quita) el precio especial: true = todo, 'x3' = solo lo que no es mayorista. El motor reasigna los renglones. */
  const aplicarMayorista = useCallback((aplicar) => {
    dispatch({ tipo: 'mayorista', aplicar });
    toast(aplicar ? 'Precio especial aplicado a los renglones que cumplen.' : 'Volvió al precio de góndola.', 'ok');
  }, [toast]);
  /** El cliente paga con otro medio: sale el mayorista y la X3 que le corresponda se queda. */
  const sacarMayorista = useCallback(() => {
    dispatch({ tipo: 'mayorista', aplicar: 'x3', soltarManual: true });
  }, []);

  /*
   * EL RENGLÓN QUE DEJA DE CUMPLIR VUELVE SOLO A MINORISTA, Y SE AVISA: si
   * sacaron unidades de un bulto, el cajero tiene que saber por qué subió el
   * precio. Se compara contra el render anterior DEL MISMO ticket (los uid
   * se repiten entre tickets).
   */
  const enMayoristaRef = useRef({ ventaId: null, uids: new Map(), sinMayorista: false });
  useEffect(() => {
    const antes = enMayoristaRef.current;
    const ahora = new Map(ticket.renglones.filter((r) => ORIGENES_PUERTA.has(r.listaOrigen)).map((r) => [r.uid, r.nombre]));
    /* Si el cajero acaba de sacar el mayorista, no es que «dejaron de cumplir». */
    if (antes.ventaId === activaId && ticket.mayoristaAplicado && antes.sinMayorista === ticket.sinMayorista) {
      const volvieron = ticket.renglones.filter((r) => antes.uids.has(r.uid) && !ahora.has(r.uid) && r.listaOrigen === 'base');
      if (volvieron.length) {
        toast(`${volvieron.map((r) => r.nombre).join(', ')}: volvió a precio minorista, ya no cumple la condición.`, 'ok');
      }
    }
    enMayoristaRef.current = { ventaId: activaId, uids: ahora, sinMayorista: ticket.sinMayorista };
  }, [ticket.renglones, ticket.mayoristaAplicado, ticket.sinMayorista, activaId, toast]);

  /* Lo de más de un presupuesto pasó a otro renglón a precio de hoy (6/11/2026): se avisa una vez por cada partición. */
  const avisoCotizadoRef = useRef(0);
  useEffect(() => {
    const a = ticket.avisoCotizado;
    if (!a || a.n === avisoCotizadoRef.current) return;
    avisoCotizadoRef.current = a.n;
    toast(a.texto, 'warn');
  }, [ticket.avisoCotizado, toast]);

  /**
   * QUÉ ESTÁ APLICADO AHORA, para que el selector lo diga en vez de volver
   * siempre a "Aplicar modalidad…" (18/9/2026, pedido del dueño).
   *
   * Son DOS niveles porque el selector aplica MODALIDAD y el renglón guarda
   * LISTA: "Mayorista" puede ser la 1 en un artículo y la 2 en otro, así que
   * exigir la misma lista exacta diría "mezclado" en tickets que están
   * perfectamente uniformes. Entonces: el selector muestra la modalidad común
   * —que es lo que se aplicó— y al lado, solo cuando además TODOS comparten la
   * misma lista, se nombra esa lista, que es el dato fino.
   *
   * Sin renglones no hay nada aplicado: el ticket vacío no está "en mostrador".
   */
  const modalidadComun = useMemo(() => {
    const rs = ticket.renglones;
    if (!rs.length) return null;
    const ids = new Set(rs.map((r) => listasPorId.get(r.listaId)?.modalidadId ?? null));
    const unica = ids.size === 1 ? [...ids][0] : null;
    return unica ?? null;
  }, [ticket.renglones, listasPorId]);

  const listaComun = useMemo(() => {
    const rs = ticket.renglones;
    if (!rs.length) return null;
    const ids = new Set(rs.map((r) => r.listaId ?? null));
    if (ids.size !== 1) return null;
    const id = [...ids][0];
    return id == null ? null : (listasPorId.get(id) ?? null);
  }, [ticket.renglones, listasPorId]);

  /** Modalidades del catálogo, para la aplicación masiva a mano. */
  const modalidades = useMemo(() => {
    const vistas = new Map();
    for (const l of catalogoRaw?.listas ?? []) {
      if (!vistas.has(l.modalidadId)) vistas.set(l.modalidadId, { id: l.modalidadId, nombre: l.modalidad });
    }
    return [...vistas.values()];
  }, [catalogoRaw]);

  /**
   * Aplica una modalidad a todo el ticket. Avisa cuántos quedaron afuera: un
   * producto sin lista en esa modalidad conserva su precio, y el cajero tiene
   * que enterarse antes de que lo pregunte el cliente.
   */
  const aplicarModalidadATodo = useCallback((valor) => {
    if (!valor) return;
    if (valor === 'auto') {
      dispatch({ tipo: 'modalidadTodos', modalidadId: null, listasPorId, preciosDe });
      toast('Los renglones volvieron al precio automático.', 'ok');
      return;
    }
    const modalidadId = Number(valor);
    const alcanza = ticket.renglones.filter(
      (r) => (preciosDe(r.key) ?? []).some((x) => listasPorId.get(x.listaId)?.modalidadId === modalidadId),
    ).length;
    if (!alcanza) {
      toast('Ningún artículo del ticket tiene una lista de esa modalidad.', 'err');
      return;
    }
    dispatch({ tipo: 'modalidadTodos', modalidadId, listasPorId, preciosDe });
    const afuera = ticket.renglones.length - alcanza;
    toast(
      afuera
        ? `Aplicada a ${alcanza} artículo(s). ${afuera} sin lista de esa modalidad, quedaron como estaban.`
        : `Aplicada a ${alcanza} artículo(s).`,
      'ok',
    );
  }, [ticket.renglones, listasPorId, preciosDe, toast]);
  const problemas = useMemo(
    () => problemasDelTicket(ticket.renglones, {
      permitirStockNegativo: !!config.permitirStockNegativo, descuentoMax, puedePisarPrecio,
    }),
    [ticket.renglones, config.permitirStockNegativo, descuentoMax, puedePisarPrecio],
  );

  /**
   * Cambiar la lista a mano esquiva el tope de descuento (pasar a mayorista
   * puede ser −40% sin registrarse como descuento). El automático por condición
   * no se toca: es una regla, no una decisión.
   */
  const overrideBloqueado = !!config.overrideListaRequiereAdmin && !puedePisarPrecio;

  const cajaAbierta = caja?.estado === 'abierta';
  /* Una caja de varios días que pasó su último día (0212): no cobra hasta cerrarla. */
  const cajaVencida = !!caja?.plazo?.bloquea;
  const requiereCaja = !!config.cajaObligatoria;
  const puedeCobrar = !!activaId && ticket.renglones.length > 0 && problemas.length === 0
    && (!requiereCaja || cajaAbierta) && !cajaVencida;

  const enfocarBuscador = useCallback(() => {
    // Se difiere un tick: el modal de MUI devuelve el foco al cerrarse.
    setTimeout(() => buscadorRef.current?.focus(), 60);
  }, []);

  /**
   * Con una venta abierta, la registradora tapa toda la pantalla (position:
   * fixed): se bloquea el scroll del documento para que no quede una página
   * "viva" scrolleando por detrás.
   */
  useEffect(() => {
    if (!activaId) return undefined;
    const previo = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previo; };
  }, [activaId]);

  // Un artículo NUEVO baja el ticket hasta el final (ahí aparece); editar uno
  // existente no mueve nada — saltarle el scroll al cajero es perder el foco.
  useEffect(() => {
    const el = ticketScrollRef.current;
    if (el && ticket.renglones.length > prevLenRef.current) el.scrollTop = el.scrollHeight;
    prevLenRef.current = ticket.renglones.length;
  }, [ticket.renglones.length]);

  /* ---------------------- Persistencia del borrador ---------------------- */

  /**
   * El ticket abierto se guarda en el servidor con un pequeño retardo: así
   * sobrevive a un refresh o a que se cierre el navegador, sin mandar una
   * petición por tecla. Al cambiar de pestaña se fuerza el guardado.
   */
  const guardarAhora = useCallback(async (id, estado, cliente) => {
    if (!id) return null;
    const datos = {
      clienteId: cliente?.id,
      items: itemsParaApi(estado.renglones),
      extras: extrasParaApi(estado.extras),
      /* Los descuentos con nombre van EN CADA GUARDADO, no solo al cobrar:
       * el borrador tiene que volver igual a como quedó. Son ids —el
       * porcentaje lo pone el servidor— y se filtran los que ya no tienen
       * efecto, que el servidor rechaza (ver `descuentosParaApi`). */
      descuentos: descuentosParaApi(estado),
      /* El relevo (0088): quien está en la caja firma lo que toca. */
      operadorId: operadorId ?? undefined,
    };
    const local = ventaDeTicket({
      id, ticket: estado, totales: totalesTicket(estado.renglones, estado.extras), cliente, usuarioId: ctx.usuarioId,
      sucursal: sucursales.find((x) => x.id === sucursalId),
    });
    let enServidor = true;
    setGuardando(true);
    try {
      /*
       * La lista de ventas abiertas se actualiza con LO QUE QUEDÓ GUARDADO,
       * sin volver a pedirla: el guardado ya contesta la venta entera
       * (renglones, total, cliente), que es lo que la pestaña y la tabla
       * muestran. Antes cada autoguardado —uno por tecla, con retardo—
       * disparaba además una relectura de todas las ventas abiertas de la
       * sucursal: con tres cajas cargando tickets, era la mitad de las
       * llamadas del mostrador. Las de otros cajeros se siguen viendo igual:
       * la lista se relee al abrir, al cobrar y al descartar, como siempre.
       */
      const guardado = await tickets.guardar(id, datos, local);
      enServidor = guardado.enServidor;
      pisarAbiertas((lista) => (Array.isArray(lista) ? lista.map((v) => (v.id === id ? guardado.venta : v)) : lista));
    } catch (e) {
      toast(e?.data?.message || 'No se pudo guardar la venta abierta.', 'err');
    } finally {
      setGuardando(false);
    }
    /* Lo que necesita el cobro. `directo`: el servidor ya tiene este ticket y alcanza con confirmarlo. */
    return { directo: enServidor, ticket: datos, venta: local };
  }, [pisarAbiertas, toast, operadorId, ctx.usuarioId, sucursales, sucursalId]);

  useEffect(() => {
    if (!activaId) return undefined;
    clearTimeout(guardadoRef.current);
    guardadoRef.current = setTimeout(() => guardarAhora(activaId, ticket, clienteActual), AUTOGUARDADO_MS);
    return () => clearTimeout(guardadoRef.current);
    // `clienteActual` se sigue por id para no reguardar en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activaId, ticket, clienteActual?.id, guardarAhora, enLinea]);

  /* ------------------------------ Navegación ------------------------------ */

  const irALista = useCallback(async () => {
    clearTimeout(guardadoRef.current);
    if (activaId) await guardarAhora(activaId, ticket, clienteActual);
    setActivaId(null);
    dispatch({ tipo: 'limpiar' });
    setClienteId(null);
  }, [activaId, ticket, clienteActual, guardarAhora]);

  const abrirVenta = useCallback(async (id) => {
    clearTimeout(guardadoRef.current);
    if (activaId && activaId !== id) await guardarAhora(activaId, ticket, clienteActual);
    try {
      const borrador = await tickets.leer(id, abiertas);
      const cargado = ticketDesdeBorrador(borrador, catalogo ?? []);
      dispatch({ tipo: 'cargar', ...cargado });
      setClienteId(borrador.clienteId);
      setActivaId(id);
      setUltimoKey(null);
      abrirPestana(id);
      enfocarBuscador();
    } catch (e) {
      toast(e?.data?.message || 'No se pudo abrir la venta.', 'err');
    }
  }, [activaId, ticket, clienteActual, catalogo, abiertas, guardarAhora, abrirPestana, enfocarBuscador, toast]);

  /**
   * Abre un borrador nuevo y deja la registradora lista para tipear. NO guarda
   * nada de lo anterior: eso es responsabilidad de quien llama.
   *
   * Está separado de `nuevaVenta` por el caso de después de cobrar. Ahí no hay
   * nada que guardar —la venta se confirmó recién— y encima `activaId` todavía
   * apunta a ella, porque `setActivaId(null)` no se aplica hasta el próximo
   * render. Llamar a `nuevaVenta` desde ese punto intentaría re-guardar una
   * venta ya cerrada.
   */
  const abrirBorradorNuevo = useCallback(async () => {
    try {
      const borrador = await tickets.abrir({
        clienteId: consumidorFinal?.id,
        sucursalId,
        usuarioId: ctx.usuarioId ?? undefined,
        // El relevo (0088): el ticket nuevo nace firmado por quien está en la caja.
        operadorId: operadorId ?? undefined,
        items: [],
      }, ventaDeTicket({
        ticket: ticketInicial, totales: totalesTicket([]), cliente: consumidorFinal, usuarioId: ctx.usuarioId,
        sucursal: sucursales.find((x) => x.id === sucursalId),
      }));
      dispatch({ tipo: 'limpiar' });
      setClienteId(borrador.clienteId);
      setActivaId(borrador.id);
      setUltimoKey(null);
      abrirPestana(borrador.id);
      recargarAbiertas();
      enfocarBuscador();
    } catch (e) {
      toast(e?.data?.message || 'No se pudo abrir una venta nueva.', 'err');
    }
  }, [consumidorFinal, sucursalId, sucursales, ctx.usuarioId, operadorId, abrirPestana, recargarAbiertas, enfocarBuscador, toast]);

  const nuevaVenta = useCallback(async () => {
    clearTimeout(guardadoRef.current);
    if (activaId) await guardarAhora(activaId, ticket, clienteActual);
    await abrirBorradorNuevo();
  }, [activaId, ticket, clienteActual, guardarAhora, abrirBorradorNuevo]);

  /**
   * Guarda el ticket actual como PRESUPUESTO (pedido mayorista): el mismo
   * motor que cotiza en caja congela renglones y precios en un PR000N, y la
   * venta en curso se descarta — era una cotización, no una venta.
   */
  const guardarPresupuesto = useCallback(async () => {
    if (!activaId || !ticket.renglones.length) { toast('El ticket está vacío.', 'err'); return; }
    if (!clienteActual || clienteActual.esConsumidorFinal) {
      toast('Elegí el CLIENTE del presupuesto (Consumidor Final no lleva presupuesto).', 'err');
      return;
    }
    try {
      const items = ticket.renglones.map((r) => ({
        productoId: r.productoId, presentacionId: r.presentacionId ?? null,
        nombre: r.nombre, detalle: r.detalle,
        cantidad: r.cantidad, precioLista: r.precioLista, descuento: r.descuento || 0,
        iva: r.iva, lista: r.lista || '',
        /* La lista por ID además del nombre: es lo que después deja demostrar que
         * el precio cotizado era el de esa lista y no uno puesto a mano. Sin
         * esto, cerrar el pedido en el POS chocaba con el portero de precios. */
        listaId: r.listaId ?? null,
        ofertaNombre: r.oferta || '',
      }));
      const res = await ventasApi.crearPresupuesto({
        clienteId: clienteActual.id, sucursalId,
        usuarioId: ctx.usuarioId ?? undefined,
        items,
      });
      // La venta en curso fue solo el lienzo de la cotización.
      await tickets.descartar(activaId);
      cerrarPestana(activaId);
      setActivaId(null);
      dispatch({ tipo: 'limpiar' });
      setClienteId(null);
      recargarAbiertas();
      toast(`Presupuesto ${res.codigo} guardado (borrador). Se envía desde Ventas › Presupuestos.`, 'ok');
    } catch (e) {
      toast(e?.data?.message || 'No se pudo guardar el presupuesto.', 'err');
    }
  }, [activaId, ticket, clienteActual, sucursalId, ctx.usuarioId, cerrarPestana, recargarAbiertas, toast]);

  /** Reimprime el último ticket cobrado en este puesto (formato de Sistema › Impresión). */
  const reimprimirTicket = useCallback(async () => {
    const id = localStorage.getItem(ULTIMO_TICKET);
    if (!id) { toast('Todavía no hay un ticket cobrado en este puesto.', 'err'); return; }
    try {
      const venta = colaVentas.paraImprimir(id) ?? await ventasApi.venta(id);
      // Con CAE sale la factura con su QR; sin CAE, el ticket de siempre.
      await imprimirVenta(venta, { moneda: money, fechaHora: fmtFechaHora });
    } catch {
      toast('No se pudo reimprimir el ticket.', 'err');
    }
  }, [toast]);

  /** Cierra la ventana sin tocar la venta: sigue en la tabla para retomarla. */
  const cerrarVentana = useCallback(async (id) => {
    if (activaId === id) {
      clearTimeout(guardadoRef.current);
      await guardarAhora(id, ticket, clienteActual);
      setActivaId(null);
      dispatch({ tipo: 'limpiar' });
      setClienteId(null);
    }
    cerrarPestana(id);
  }, [activaId, ticket, clienteActual, guardarAhora, cerrarPestana]);

  /* ------------------------------ Acciones ------------------------------ */

  const agregar = useCallback((item, cantidadPedida) => {
    /* Sin cantidad dicha: la caja escaneada trae sus N y el granel madre una bolsa (ver `cantidadInicial`). */
    const cantidad = cantidadPedida ?? cantidadInicial(item);
    // Escaneo de una CAJA: además de las unidades, se fija la lista del
    // formato — comprar la caja ES elegir el precio mayorista.
    let listaFija = null;
    if (item._escaneoListaId) {
      const precioLista = (preciosDe(item.key) ?? []).find((x) => x.listaId === item._escaneoListaId)?.precio;
      const lista = listasPorId.get(item._escaneoListaId);
      if (precioLista != null && lista) listaFija = { listaId: lista.listaId, etiqueta: lista.etiqueta, precio: precioLista };
    }
    const precioEfectivo = listaFija?.precio ?? item.precio;
    if (precioEfectivo <= 0) {
      /* El paquete fraccionado se cotiza solo (0053): si no tiene formato de
       * venta, el precio se carga en SU ficha y no en la de la madre. Decirlo
       * mal manda al cajero a una pantalla donde no está el campo. */
      toast(item.presentacionId
        ? `${item.nombre} · ${item.detalle} todavía no tiene precio: cargale su formato de venta en la ficha del fraccionado (Compras › Productos).`
        : `${item.nombre} no tiene precio cargado. Definilo en Compras › Productos.`, 'err');
      return;
    }
    dispatch({ tipo: 'agregar', item, cantidad, listaFija, descuentoCliente: clienteActual?.descuento || 0 });
    setUltimoKey(item.key);
  }, [toast, clienteActual, preciosDe, listasPorId]);

  /*
   * PEDIR A FRACCIONADO (0170): solo en la Distribuidora, que es donde se
   * fracciona. Con una venta abierta, lo pedido se suma al ticket y queda «en
   * espera» hasta que fraccionado lo termina; entonces se recarga el catálogo
   * y su stock destraba el cobro. `versionPedidos` despierta «mis pedidos».
   */
  const pideFraccion = sucursales.find((x) => x.id === sucursalId)?.tipo === 'distribuidora';
  const [versionPedidos, setVersionPedidos] = useState(0);
  const misPedidos = useMisPedidosFraccion(pideFraccion, versionPedidos, recargarCatalogo);
  const pedirAFraccionado = useCallback((inicial) => openModal('pedirFraccionado', {
    catalogo, inicial, sumaAlTicket: !!activaId,
    onPedido: (renglones) => {
      setVersionPedidos((v) => v + 1);
      if (activaId) renglones.forEach((r) => agregar(r.item, r.paquetes));
    },
  }), [catalogo, openModal, activaId, agregar]);
  /**
   * Paquete → el pedido a fraccionado que lo espera (o que no se pudo), para
   * marcar su renglón. Lo marcado sin stock (0174) no llega nunca, aunque el
   * resto del pedido esté listo: se avisa en el renglón para sacarlo.
   */
  const enEspera = useMemo(() => new Map(misPedidos.pedidos.flatMap((x) => x.items
    .filter((it) => it.sinStockEn || x.estado !== 'hecho')
    .map((it) => [it.presentacionId, { ...x, sinStock: !!it.sinStockEn }]))), [misPedidos.pedidos]);

  const trasCobrar = useCallback((idCobrado) => {
    dispatch({ tipo: 'limpiar' });
    setClienteId(null);
    setUltimoKey(null);
    if (idCobrado) { cerrarPestana(idCobrado); tickets.olvidar(idCobrado); }
    recargarCatalogo();   // el stock cambió con la venta
    recargarCaja();

    /*
     * Y ARRANCA LA SIGUIENTE VENTA SOLA.
     *
     * Antes acá iba `setActivaId(null)`, y eso hacía que `enLista` pasara a
     * true: el POS se caía de la registradora a pantalla completa a su vista de
     * lista, cuyo primer elemento es la barra de caja. El cajero lo vivía como
     * "me sacó a Caja" y tenía que apretar "+ Nueva venta" con el cliente
     * siguiente ya esperando en el mostrador.
     *
     * Una registradora siempre tiene un ticket abierto. `abrirBorradorNuevo`
     * ya deja el foco en el buscador, así que se puede escanear de una.
     *
     * Efecto lateral aceptado: si el cajero cierra el turno justo después de
     * cobrar, queda UN borrador vacío abierto. Es el ticket en curso del
     * puesto, no basura — y es uno solo, porque el siguiente cobro lo reusa.
     */
    abrirBorradorNuevo();
  }, [cerrarPestana, recargarCatalogo, recargarCaja, abrirBorradorNuevo]);

  const cobrar = useCallback(() => {
    if (!puedeCobrar) {
      toast(problemas[0] || (!activaId ? 'Abrí una venta primero.'
        : cajaVencida ? 'La caja ya se tenía que cerrar: cerrala desde Caja para seguir cobrando.'
          : 'No hay un turno de caja abierto.'), 'err');
      return;
    }
    // Se fuerza el guardado antes de cobrar: el backend confirma lo GUARDADO.
    clearTimeout(guardadoRef.current);
    guardarAhora(activaId, ticket, clienteActual).then((guardado) => {
      openModal('cobro', {
        ventaId: activaId,
        guardado,
        totales,
        clienteId: clienteActual.id,
        cajaSesionId: caja?.id ?? null,
        /* 0124: ARCA prendido pero ESTA sucursal todavía no factura con él
         * (sin punto de venta propio o apagada): «Facturar» emite un comprobante
         * interno. Lo decide el servidor; acá solo se avisa al cajero. */
        facturaInterna: !!config.arcaHabilitado
          && !(sucursales.find((x) => x.id === sucursalId)?.facturaElectronica
            && sucursales.find((x) => x.id === sucursalId)?.puntoVenta),
        /* Precio mayorista en el ticket: solo sus medios (1/10/2026). Si el
         * cliente paga con otro, vuelve a minorista y se cobra de nuevo con
         * el total nuevo a la vista. */
        mayorista: restriccion && { ...restriccion, sinMayorista },
        /* El cambio (0236): la nota de crédito que paga este ticket. */
        cambio: cambioDelTicket,
        /* Y el cambio del MISMO cliente que no se eligió (21/12/2026, caso RECALDE /
           PECANES): el cobro avisa antes de cargarle otra transferencia. */
        cambioSinUsar: !cambioDelTicket && !clienteActual.esConsumidorFinal
          ? (cambios ?? []).find((c) => c.clienteId === clienteActual.id) ?? null
          : null,
        /* Un descuento con nombre que exige un medio (8/10/2026): el cobro
         * ofrece solo ese medio. Si el cliente paga con otro, se saca el
         * descuento y se cobra de nuevo con el total nuevo a la vista. */
        descuentosMedio: [...conMedio, ...ofertasMedio.ticket],
        /* «Solo en efectivo» en ofertas de artículos (3/12/2026): lo que está
         * en oferta va con su medio; si el cliente paga con otro, se sacan esas
         * ofertas del ticket y se cobra de nuevo con el total nuevo a la vista. */
        ofertasMedio,
        onSacarOfertas: () => {
          closeModal();
          dispatch({ tipo: 'ofertasQuitadas', ids: [...(ticket.ofertasQuitadas ?? []), ...ofertasMedio.ofertas.map((o) => o.id)] });
          toast(`Se sacó ${ofertasMedio.ofertas.map((o) => `«${o.nombre}»`).join(' y ')}. Revisá el total nuevo y cobrá otra vez (F2).`, 'ok');
        },
        cambioDescuento: cambioDesc,
        onCambiarDescuento: () => {
          closeModal();
          reabrirCobro.current = true;
          dispatch({ tipo: 'descuentos', ids: cambioDesc.ids });
          toast(`${cambioDesc.nombre}: ${cambioDesc.porcentaje}% aplicado.`, 'ok');
        },
        onSacarDescuentos: () => {
          closeModal();
          const fuera = new Set(conMedio.map((d) => d.id));
          if (fuera.size) dispatch({ tipo: 'descuentos', ids: (ticket.descuentos ?? []).filter((id) => !fuera.has(id)) });
          /* La oferta de ticket que exige medio sale igual que un descuento: se retira la que el cajero aceptó. */
          if (ofertasMedio.ticket.length) dispatch({ tipo: 'ofertaTicket', ofertaId: null });
          toast(`Se sacó ${[...conMedio, ...ofertasMedio.ticket].map((d) => `«${d.nombre}»`).join(' y ')}. Revisá el total nuevo y cobrá otra vez (F2).`, 'ok');
        },
        onVolverMinorista: () => {
          closeModal();
          sacarMayorista();
          toast(`Se sacó el mayorista${sinMayorista?.listas.length ? ` y quedó ${sinMayorista.listas.join(' y ')}` : ''}. Revisá el total nuevo y cobrá otra vez (F2).`, 'ok');
        },
        onCobrado: (venta, vuelto) => {
          closeModal();
          setCambioElegido(null);
          /*
           * DIRECTO AL TICKET SIGUIENTE (6/10/2026, pedido del dueño): sin la
           * ventana «Venta registrada». El papel ya salió al cobrar (si está
           * prendido en Sistema › Impresión) y se reimprime desde la
           * registradora; el vuelto se vio en el cobro y se repite en el aviso.
           * La ventana queda SOLO si se facturó a un CUIT que todavía no es
           * cliente: ahí pregunta si se lo agrega, y eso hay que decidirlo.
           */
          const cuitNuevo = !!venta.receptor && !!getCliente(venta.clienteId)?.esConsumidorFinal && can('ventas.clientes');
          if (cuitNuevo) {
            openModal('ventaEmitida', {
              venta, vuelto, renglones: ticket.renglones,
              onNuevoTicket: () => trasCobrar(activaId),
            });
            return;
          }
          trasCobrar(activaId);
          if (venta.enLaPc) {
            toast(`Venta guardada en este equipo · código ${venta.enLaPc.codigo} · ${money(venta.total)}${vuelto > 0 ? ` · VUELTO ${money(vuelto)}` : ''}. Se sube sola cuando vuelva internet.`, 'ok');
            return;
          }
          const tipo = TIPOS_VENTA[venta.tipo]?.label ?? 'Venta';
          toast(`Venta registrada · ${tipo} ${nroComprobante(venta)} · ${money(venta.total)}${vuelto > 0 ? ` · VUELTO ${money(vuelto)}` : ''}`, 'ok');
        },
      });
    });
  }, [puedeCobrar, problemas, activaId, cajaVencida, ticket, clienteActual, totales, caja, config.arcaHabilitado, sucursales, sucursalId, guardarAhora, openModal, closeModal, trasCobrar, toast, restriccion, sinMayorista, sacarMayorista, conMedio, ofertasMedio, cambioDesc, cambioDelTicket, cambios, getCliente, can]);
  useEffect(() => {
    if (!reabrirCobro.current) return;
    reabrirCobro.current = false;
    cobrar();
  }, [cobrar]);

  /* El retiro no pide caja abierta ni medios: alcanza con un ticket con artículos. */
  const pedirRetiro = useCallback(() => {
    if (!activaId || !ticket.renglones.length) { toast('Cargá lo que se lleva antes de registrar el retiro.', 'err'); return; }
    clearTimeout(guardadoRef.current);
    setConfirmandoRetiro(true);
  }, [activaId, ticket.renglones.length, toast]);
  const retiroRegistrado = useCallback((r) => {
    setConfirmandoRetiro(false);
    trasCobrar(activaId);
    toast(`Retiro #${r.id} registrado para ${r.cliente} · costo ${money(r.costoTotal)}. No se cobró nada.`, 'ok');
  }, [activaId, trasCobrar, toast]);

  const cambiarCliente = (id) => {
    const anterior = clienteActual?.descuento || 0;
    const nuevo = getCliente(id);
    setClienteId(id);
    dispatch({ tipo: 'descuentoCliente', anterior, valor: nuevo?.descuento || 0 });
    enfocarBuscador();
  };

  /* ------------------------------ Teclado ------------------------------ */

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'F2') { e.preventDefault(); if (esRetiro) pedirRetiro(); else cobrar(); }
      else if (e.key === 'F4') { e.preventDefault(); enfocarBuscador(); }
      else if (e.key === 'F7' && pideFraccion && !modal) { e.preventDefault(); pedirAFraccionado(null); }
      else if (e.key === 'Insert') {
        e.preventDefault();
        if (!activaId) { toast('Abrí una venta para cargar productos.', 'err'); return; }
        openModal(e.shiftKey ? 'busquedaMasiva' : 'cargaRapida', {
          catalogo, listas: listasCatalogo, config, onAgregar: agregar,
        });
      }
      // Esc sale de la registradora a la lista (guardando). Con un modal
      // abierto no: ese Esc es del modal. El buscador con texto tampoco deja
      // llegar el evento (limpia y corta la propagación).
      else if (e.key === 'Escape' && activaId && !modal) {
        e.preventDefault();
        irALista();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cobrar, esRetiro, pedirRetiro, enfocarBuscador, activaId, catalogo, config, agregar, openModal, toast, modal, irALista, pideFraccion, pedirAFraccionado]);

  /* ------------------------------ Render ------------------------------ */

  if (!sucursalId) {
    return <div className={cx(s.callout, s.warn)}>Elegí la sucursal en la barra de arriba para operar la caja.</div>;
  }

  const sucursal = sucursales.find((x) => x.id === sucursalId);
  const enLista = !activaId;
  const avisoCambios = (
    <CambiosPendientes
      cambios={cambios}
      elegidoId={cambioElegido?.ventaId === activaId ? cambioElegido.ncId : null}
      puedeElegir={!!activaId}
      onElegir={(ncId) => setCambioElegido(ncId ? { ncId, ventaId: activaId } : null)}
      onDevolver={devolverCambio}
      clienteTicketId={activaId && !clienteActual?.esConsumidorFinal ? clienteActual?.id ?? null : null}
    />
  );

  /**
   * La misma barra de pestañas vive en las dos vistas: la lista (panel normal)
   * y la registradora (pantalla completa). La primera pestaña vuelve a
   * "Ventas en curso"; el × cierra la ventana SIN tocar la venta.
   */
  const barraPestanas = (enReg) => (
    <div className={cx(p.tabs, enReg && p.tabsReg)} role="tablist" aria-label="Ventas abiertas">
      <button
        type="button"
        role="tab"
        aria-selected={enLista}
        className={cx(p.tab, enLista && p.tabActiva)}
        onClick={irALista}
      >
        <span className={p.tabNombre}>Ventas en curso</span>
        {abiertas.length > 0 && <span className={p.tabBadge}>{abiertas.length}</span>}
      </button>

      {pestanas.map((v) => {
        const cli = getCliente(v.clienteId);
        const activa = v.id === activaId;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={activa}
            className={cx(p.tab, activa && p.tabActiva)}
            onClick={() => (activa ? null : abrirVenta(v.id))}
          >
            <span className={p.tabNombre}>{cli?.nombre || `Venta #${v.id}`}</span>
            <span className={p.tabTotal}>{(activa ? esRetiro : cli?.retiroSinCosto) ? 'retiro' : money(activa ? totales.total : v.total)}</span>
            <span
              className={p.tabCerrar}
              role="button"
              tabIndex={-1}
              aria-label="Cerrar la ventana (la venta queda abierta)"
              title="Cerrar la ventana — la venta queda en curso"
              onClick={(e) => { e.stopPropagation(); cerrarVentana(v.id); }}
            >
              ×
            </span>
          </button>
        );
      })}

      <button type="button" className={cx(p.tab, p.tabNueva)} onClick={nuevaVenta}>+ Nueva venta</button>
    </div>
  );

  /* ---------- Registradora: venta abierta, a pantalla completa ---------- */

  if (!enLista) {
    return (
      <div className={p.registradora}>
        {/* Barra superior: pestañas + estado del puesto. Nada más. */}
        <div className={p.regTop}>
          {barraPestanas(true)}
          <div className={p.regEstado}>
            {guardando && <span className={s.hint} style={{ margin: 0 }}>Guardando…</span>}
            {/* El relevo (0088): quién está en la caja, siempre a la vista y a
                un clic. Cuando no es el de la sesión, el BANNER de abajo lo
                canta en grande — el modo real de falla del relevo es olvidarse
                de volver, y contra eso lo único que sirve es que se vea. */}
            {/* Los mínimos por marca, a mano del cajero: cuántas unidades
                abren la lista y cuántas lleva este ticket. */}
            <Btn small onClick={verMinimosMarca}>Ver mínimos por marca</Btn>
            {pideFraccion && <Btn small onClick={() => pedirAFraccionado(null)}>Pedir a fraccionado · F7</Btn>}
            <Btn small onClick={() => openModal('relevo', { cajaSesionId: caja?.id })}>
              {operador ? `Cobrando: ${operador.nombre}` : 'Relevo'}
            </Btn>
            <span className={cx(p.cajaChip, (!cajaAbierta || cajaVencida) && p.cajaChipCerrada)}>
              {cargandoCaja ? 'Caja…' : cajaVencida ? `Caja #${caja.id} vencida` : cajaAbierta ? `Caja #${caja.id}` : 'Caja cerrada'}
            </span>
            {!cargandoCaja && (!cajaAbierta || cajaVencida) && (
              <Btn variant="btn-primary" small onClick={() => goPanel('caja')}>
                Ir a Caja
              </Btn>
            )}
            <span className={p.regSucursal}>{sucursal?.nombre}</span>
          </div>
        </div>

        {/* La registradora tapa el aviso general, así que va también acá. */}
        <AvisoSinInternet />
        <CajaVencidaAviso caja={caja} onCerrar={() => goPanel('caja')} />
        <AvisoCierreCaja caja={caja} />
        <AvisoArqueoDia caja={caja} />
        {avisoCambios}

        {/* Lo pedido a fraccionado (0170) y cómo va: a la vista del cajero. */}
        <MisPedidosFraccion pedidos={misPedidos.pedidos} onEntendido={misPedidos.entendido} onCancelar={misPedidos.cancelar} />

        {operador && (
          <div
            className={cx(s.callout, s.warn)}
            style={{ margin: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
          >
            <span>
              🧾 <strong>COBRANDO: {operador.nombre.toUpperCase()}</strong>
              {' '}(sesión de {usuarios.find((u) => u.id === ctx.usuarioId)?.nombre || '—'}) — las
              ventas quedan a su nombre.
            </span>
            <Btn small onClick={() => openModal('relevo', { cajaSesionId: caja?.id })}>
              Volvió {usuarios.find((u) => u.id === ctx.usuarioId)?.nombre || 'el titular'}
            </Btn>
          </div>
        )}

        {errorCatalogo && (
          <div className={cx(s.callout, s.warn)} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ flex: 1 }}>No se pudo cargar el catálogo: <strong>{errorCatalogo}</strong></span>
            <Btn small onClick={recargarCatalogo} disabled={cargandoCatalogo}>{cargandoCatalogo ? 'Cargando…' : 'Reintentar'}</Btn>
          </div>
        )}

        <div className={p.regMain}>
          {/* ------ Columna de trabajo: escanear → confirmar → corregir ------ */}
          <div className={p.regIzq}>
            <Buscador
              catalogo={catalogo ?? []} config={config} onElegir={agregar} inputRef={buscadorRef}
              onPedirFraccion={pideFraccion ? pedirAFraccionado : null}
            />

            {/*
              SIN "VISOR" DEL ÚLTIMO ARTÍCULO (18/9/2026, pedido del dueño:
              "no cumple ninguna función"). Repetía en grande el renglón que ya
              está en la tabla dos centímetros más abajo, y encima resaltado —
              ocupaba el lugar más valioso de la pantalla para decir algo que ya
              estaba dicho. El renglón recién tocado se sigue marcando en la
              tabla, que es donde se lo puede corregir.

              En ese lugar va ahora lo único que este punto de la pantalla
              puede aportar de verdad: algo que el cajero todavía PUEDE HACER.
            */}
            {avisosX3.map((a) => (
              <div key={a.clave} className={cx(p.avisoX3, a.estado === 'listo' && p.avisoX3Listo)} role="status">
                <div className={p.avisoX3Cabeza}>
                  <span className={p.avisoX3Titulo}>
                    {a.estado === 'listo' ? 'YA LLEVA ' + a.unidades + ': APLICÁ LA ESPECIAL X3'
                      : a.estado === 'casi' ? '¡LE FALTA 1! OFRECÉ LA ' + a.minimo + 'ª'
                        : 'OFRECÉ AL CLIENTE LA ESPECIAL X3'}
                  </span>
                  <span className={p.avisoX3Pct}>AHORRA {a.porcentaje}%</span>
                </div>
                <div className={p.avisoX3Cuerpo}>
                  {a.estado === 'ofrecer' && (
                    <>Llevando <strong>{a.minimo}</strong>{a.combina && a.marca ? <> de {a.marca} (puede combinar sabores)</> : null},
                      cada una sale <strong className={p.avisoX3Precio}>{money(a.precioX3)}</strong> en vez de <s>{money(a.gondola)}</s>.
                      {' '}En las {a.minimo} ahorra <strong>{money(a.ahorro)}</strong> (<strong>{a.porcentaje}%</strong>).</>
                  )}
                  {a.estado === 'casi' && (
                    <>Por solo <strong className={p.avisoX3Precio}>{money(a.extra)}</strong> más se lleva la {a.minimo}ª
                      {a.combina && a.marca ? <> (otro sabor de {a.marca} también vale)</> : null}.
                      {' '}Paga <strong>{money(a.pagaConX3)}</strong> por las {a.minimo} en vez de <s>{money(a.pagaSinX3)}</s>: ahorra <strong>{money(a.ahorro)}</strong> (<strong>{a.porcentaje}%</strong>).</>
                  )}
                  {a.estado === 'listo' && (
                    <>Cada una a <strong className={p.avisoX3Precio}>{money(a.precioX3)}</strong> en vez de <s>{money(a.gondola)}</s>: el cliente ahorra <strong>{money(a.ahorro)}</strong> (<strong>{a.porcentaje}%</strong>). Se paga con cualquier medio.</>
                  )}
                </div>
                <div className={p.avisoX3Pie}>
                  <span className={p.avisoX3Productos}>
                    {a.nombres.slice(0, 3).join(' · ')}{a.nombres.length > 3 ? ` y ${a.nombres.length - 3} más` : ''} — lleva {num(a.llevadas)}
                  </span>
                  {a.estado === 'listo'
                    ? <Btn variant="btn-primary" small onClick={() => aplicarMayorista('x3')}>Aplicar X3</Btn>
                    : <Btn variant="btn-ghost" small onClick={() => yaOfreciX3(a)}>Ya lo ofrecí</Btn>}
                </div>
              </div>
            ))}
            {empujon && (
              <div className={p.empujon}>
                <span className={p.empujonTexto}>
                  Incentivá al cliente para <strong>compra mayorista</strong>: le falta{' '}
                  <strong className={p.empujonFalta}>{money(empujon.falta)}</strong>
                  {empujon.modalidad ? <span className={p.empujonModalidad}> para {empujon.modalidad}</span> : null}
                </span>
                {/* La barra dice de un vistazo si está cerca o recién pasó la
                    mitad: es la diferencia entre insistir y no insistir. */}
                <span className={p.empujonBarra} aria-hidden="true">
                  <span style={{ width: `${Math.round(empujon.avance * 100)}%` }} />
                </span>
              </div>
            )}
            {/* Lo mismo por UNIDADES: el bulto o la marca a los que les falta poco. */}
            {faltantes.length > 0 && (
              <div className={p.empujon}>
                <span className={p.empujonTexto}>
                  Cerca de un <strong>precio mejor</strong>:
                </span>
                {faltantes.map((f) => (
                  <span key={f} className={p.empujonTexto}>· {f}</span>
                ))}
              </div>
            )}
            {/* Y la PROMO POR CANTIDAD: cuántas faltan y a cuánto sale cada una. */}
            {cercaPromo.length > 0 && (
              <div className={p.empujon}>
                <span className={p.empujonTexto}>
                  Cerca de la <strong>promo</strong>:
                </span>
                {cercaPromo.map((f) => (
                  <span key={f.ofertaId} className={p.empujonTexto}>
                    · {f.oferta}: con <strong>{f.faltan} más</strong> (se combinan sabores)
                    {f.precio ? <>, cada una sale <strong>{money(f.precio)}</strong></> : ', todas pasan al precio de la promo'}
                    {f.medios && <> pagando {f.medios.split(',').map((m) => (MEDIOS_PAGO[m] || m).toLowerCase()).join(' o ')}</>}
                  </span>
                ))}
              </div>
            )}

            <div className={p.regTicketScroll} ref={ticketScrollRef}>
              <Ticket
                renglones={ticket.renglones}
                dispatch={dispatch}
                permitirStockNegativo={!!config.permitirStockNegativo}
                descuentoMax={descuentoMax}
                sinDescuentoManual={sinDescuentoManual}
                puedePisarPrecio={puedePisarPrecio}
                preciosDe={preciosDe}
                ultimoKey={ultimoKey}
                enEspera={enEspera}
                listasPorId={listasPorId}
                overrideBloqueado={overrideBloqueado}
                retiro={esRetiro}
              />
            </div>

            {/* Acciones secundarias: chicas y abajo, no compiten con el escaneo. */}
            <div className={p.regAcciones}>
              <Btn small onClick={() => openModal('cargaRapida', { catalogo: catalogo ?? [], config, onAgregar: agregar })}>
                Cargar (Ins)
              </Btn>
              <Btn small onClick={() => openModal('busquedaMasiva', { catalogo, listas: listasCatalogo, onAgregar: agregar })}>
                Buscar (⇧Ins)
              </Btn>
              {puedePresupuestar && (
                <Btn small onClick={guardarPresupuesto} title="Guardar el ticket como presupuesto mayorista (no vende)">
                  Presupuesto
                </Btn>
              )}
              <Btn small onClick={reimprimirTicket} title="Reimprimir el último ticket cobrado en este puesto">
                Reimprimir
              </Btn>
              {puedeCargoExtra && (
                <Btn small onClick={() => openModal('cargaExtra', { onAgregar: (x) => dispatch({ tipo: 'extraAgregar', ...x }) })}>
                  Cargo extra
                </Btn>
              )}
              {/*
                Se elige MODALIDAD, no lista: las listas son del producto, así
                que "Mayorista" puede ser la 1 en un artículo y la 2 en otro.
                Cada renglón toma la mejor suya dentro de la modalidad.
              */}
              {/* El valor sale del TICKET, no de lo último que se tocó: si el
                  ticket entero quedó en una modalidad, el selector la muestra
                  —se aplique como se aplique, a mano o porque cada renglón
                  cayó ahí solo— y apretarlo es para cambiarla. Volvía a
                  "Aplicar modalidad…" aunque estuviera aplicada, y entonces no
                  había dónde leer con qué precios se está vendiendo. */}
              <select
                className={s['select-inline']}
                value={modalidadComun ?? ''}
                aria-label="Modalidad de precio de todo el ticket"
                disabled={!ticket.renglones.length || overrideBloqueado}
                onChange={(e) => aplicarModalidadATodo(e.target.value)}
              >
                <option value="">Aplicar modalidad…</option>
                {modalidades.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                <option value="auto">↺ Volver al automático</option>
              </select>
              {/* El dato fino, solo cuando es verdad para TODO el ticket. */}
              {listaComun && (
                <span className={s.hint} style={{ margin: 0, whiteSpace: 'nowrap' }}>
                  todo en <strong>{listaComun.etiqueta}</strong>
                </span>
              )}
              <span className={p.spacer} />
              {!esLocal(activaId) && (
                <Btn small onClick={() => openModal('delegarVenta', { ventaId: activaId, actualId: ctx.usuarioId, onChange: recargarAbiertas })}>
                  Delegar
                </Btn>
              )}
              <Btn
                variant="btn-delete"
                small
                onClick={() => dispatch({ tipo: 'limpiar' })}
                disabled={!ticket.renglones.length && !ticket.extras.length}
              >
                Vaciar
              </Btn>
            </div>
          </div>

          {/* ------ Columna de cobro: cliente, resumen y el TOTAL ------ */}
          <div className={p.regLateral}>
            <div className={p.bloque}>
              <div className={p.bloqueTitulo}>Cliente</div>
              {/* Botón, no <select>: abre el modal con buscador y lista. */}
              <button
                type="button"
                className={s['select-inline']}
                style={{
                  width: '100%', cursor: 'pointer', textAlign: 'left',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
                }}
                onClick={() => setSelectorCliente(true)}
                title="Elegir cliente"
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {clienteActual?.nombre || 'Consumidor Final'}
                </span>
                <span aria-hidden style={{ color: 'var(--crm-color-text-muted)' }}>▾</span>
              </button>
              {selectorCliente && (
                <ElegirClienteModal
                  clientes={clientes}
                  actualId={clienteActual?.id}
                  onElegir={cambiarCliente}
                  onCerrar={() => setSelectorCliente(false)}
                />
              )}
              {esRetiro && (
                <div className={cx(s.callout, s.warn)} style={{ margin: '8px 0 0' }}>
                  <strong>Retiro sin costo:</strong> no se cobra nada ni pasa por la caja. Se registra el retiro y baja el stock.
                </div>
              )}
              <div className={s.hint} style={{ margin: '8px 0 0' }}>
                {CONDICIONES_IVA[clienteActual?.condicionIva]?.label || '—'}
                {clienteActual?.descuento > 0 && ` · ${clienteActual.descuento}% de descuento`}
                {clienteActual?.ctaCteHabilitada && ' · cuenta corriente'}
              </div>
            </div>

            {/*
              EL AVISO DE PRECIO MAYORISTA. Dice qué renglones cumplen y por
              qué, cuánto ahorra el cliente y —POR ADELANTADO— con qué medio se
              paga: descubrirlo al cobrar sería descubrirlo con el cliente
              enfrente.
            */}
            {sugerencia && (
              <div className={cx(s.callout, s.ok)} style={{ margin: 0 }}>
                <strong>Califica para precio {sugerencia.modalidad}</strong> en{' '}
                {sugerencia.renglones.length} artículo{sugerencia.renglones.length === 1 ? '' : 's'}: el
                cliente ahorra <strong>{money(sugerencia.ahorro)}</strong>.
                <ul className={p.avisoMayorista}>
                  {sugerencia.renglones.slice(0, 4).map((r) => (
                    <li key={r.uid}>
                      {r.nombre} × {num(r.cantidad)} → {r.lista}
                      <span className={s.muted}> · {/combinadas/.test(r.motivo || '') ? 'sabores combinados' : (ORIGEN_LISTA[r.origen]?.label?.toLowerCase() || r.motivo)}</span>
                      {r.reemplaza && <span className={s.muted}> · sale más barato que la promo «{r.reemplaza}» y la reemplaza</span>}
                    </li>
                  ))}
                  {sugerencia.renglones.length > 4 && <li className={s.muted}>y {sugerencia.renglones.length - 4} más</li>}
                </ul>
                {mediosMayorista && sugerencia.conMediosMayorista && (
                  <div className={s.hint} style={{ margin: '4px 0 0' }}>
                    {sugerencia.renglones.every((r) => r.esMayorista) ? 'Solo' : 'Lo mayorista, solo'} pagando con {mediosMayorista}.
                  </div>
                )}
                <div style={{ marginTop: 8 }}>
                  <Btn variant="btn-primary" small onClick={() => aplicarMayorista(sugerencia.conMediosMayorista ? true : 'x3')}>
                    Aplicar {sugerencia.modalidad} a esos renglones
                  </Btn>
                </div>
              </div>
            )}

            {(ticket.mayoristaAplicado || restriccion) && (
              <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
                {restriccion
                  ? <>Precio <strong>{restriccion.modalidad}</strong> en {restriccion.articulos} artículo{restriccion.articulos === 1 ? '' : 's'} (<strong>{money(restriccion.monto)}</strong>): esa parte se cobra con <strong>{mediosMayorista}</strong>; el resto, con cualquier medio. También se puede pasar a cuenta corriente.</>
                  : ticket.sinMayorista
                    ? <>Precio <strong>{listasEspeciales(ticket).join(' y ') || 'por cantidad'}</strong> aplicado: se paga con <strong>cualquier medio</strong>. Los renglones que lleguen a la cantidad pasan solos.</>
                    : <>Precio <strong>especial</strong> aceptado (mayorista o por cantidad): los renglones que cumplan pasan solos.</>}
                {sinMayorista && (
                  <div style={{ marginTop: 6 }}>
                    Si paga con tarjeta o QR: <strong>{money(sinMayorista.total)}</strong>
                    {sinMayorista.listas.length ? <> (queda <strong>{sinMayorista.listas.join(' y ')}</strong>)</> : ' a precio minorista'}.
                  </div>
                )}
                <div style={{ marginTop: 8 }}>
                  {sinMayorista
                    ? <Btn small onClick={() => { sacarMayorista(); toast('Se sacó el precio mayorista: se puede cobrar con cualquier medio.', 'ok'); }}>Paga con otro medio</Btn>
                    : <Btn small onClick={() => aplicarMayorista(false)}>Volver a precio de góndola</Btn>}
                </div>
              </div>
            )}

            {/* Ofertas de ticket: misma mecánica que el monto — avisan, no se
                aplican solas, y anuncian el medio de pago por adelantado. */}
            {sugerenciasOferta.map((o) => (
              <div key={o.id} className={cx(s.callout, s.ok)} style={{ margin: 0 }}>
                Supera <strong>{money(o.montoMinimo)}</strong>: oferta{' '}
                <strong>{o.nombre}</strong> (−{o.porcentaje}%).
                {o.mediosPago.length > 0 && (
                  <div className={s.hint} style={{ margin: '4px 0 0' }}>
                    Solo pagando con {o.mediosPago.map((m) => MEDIOS_PAGO[m] || m).join(' o ')}.
                  </div>
                )}
                <div style={{ marginTop: 8 }}>
                  <Btn variant="btn-primary" small onClick={() => aplicarOfertaTicket(o.id)}>
                    Aplicar oferta
                  </Btn>
                </div>
              </div>
            ))}

            {(ticket.ofertasQuitadas ?? []).length > 0 && (
              <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
                Sin {(ticket.ofertasQuitadas ?? []).map((id) => `«${catalogoRaw?.ofertas?.find((o) => o.id === id)?.nombre ?? 'la oferta'}»`).join(' y ')}:
                el cliente paga con otro medio.
                <div style={{ marginTop: 8 }}>
                  <Btn small onClick={() => dispatch({ tipo: 'ofertasQuitadas', ids: [] })}>Volver a aplicarla</Btn>
                </div>
              </div>
            )}

            {ticket.ofertaTicket && (
              <div className={cx(s.callout, s.info)} style={{ margin: 0 }}>
                Oferta de ticket aplicada
                {totales.ahorro > 0 && <> · ahorra <strong>{money(totales.ahorro)}</strong></>}.
                <div style={{ marginTop: 8 }}>
                  <Btn small onClick={() => aplicarOfertaTicket(null)}>Quitar</Btn>
                </div>
              </div>
            )}

            {ticket.extras.length > 0 && (
              <div className={p.bloque}>
                <div className={p.bloqueTitulo}>Cargos extra</div>
                {ticket.extras.map((e) => (
                  <div key={e.uid} className={p.extraFila}>
                    <span>{e.concepto} <span className={s.muted}>({e.iva}%)</span></span>
                    <span>
                      <strong>{money(e.importe)}</strong>
                      <button
                        type="button"
                        className={p.quitar}
                        aria-label={`Quitar ${e.concepto}`}
                        onClick={() => dispatch({ tipo: 'extraQuitar', uid: e.uid })}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className={cx(p.bloque, p.regResumen)}>
              <div className={p.linea}><span>Artículos</span><strong>{totales.renglones}</strong></div>
              <div className={p.linea}><span>Unidades</span><strong>{num(totales.unidades)}</strong></div>
              {!esRetiro && (
                <>
              <div className={p.linea}><span>Neto</span><strong>{money(totales.neto)}</strong></div>
              {/* `descuento` incluye las ofertas; acá se separan para que el
                  cajero vea dos cosas distintas: lo que él descontó y lo que
                  descontó la promoción. */}
              {totales.descuento - totales.ahorro > 0.005 && (
                <div className={p.linea}>
                  <span>Descuentos</span>
                  <strong style={{ color: 'var(--crm-color-success)' }}>−{money(totales.descuento - totales.ahorro)}</strong>
                </div>
              )}
              {totales.ahorro > 0 && (
                <div className={p.linea}>
                  <span>Ahorro por ofertas</span>
                  <strong style={{ color: 'var(--crm-color-success)' }}>−{money(totales.ahorro)}</strong>
                </div>
              )}
              {totales.extras > 0 && (
                <div className={p.linea}><span>Cargos extra</span><strong>{money(totales.extras)}</strong></div>
              )}
              <div className={p.linea}><span>IVA</span><strong>{money(totales.iva)}</strong></div>
                </>
              )}

              <div className={p.totalCaja}>
                <div className={p.totalLabel}>{esRetiro ? 'A cobrar · retiro sin costo' : 'Total'}</div>
                <div className={p.totalValor}>{money(esRetiro ? 0 : totales.total)}</div>
              </div>

              {!esRetiro && <DescuentosConNombre
                opciones={descuentosDelTicket}
                puestos={descuentosPuestos}
                onAlternar={alternarDescuento}
                habilitado={ticket.renglones.length > 0}
              />}

              {esRetiro ? (
                <button type="button" className={p.cobrar} onClick={pedirRetiro} disabled={!activaId || !ticket.renglones.length}>
                  Registrar retiro · F2
                </button>
              ) : (
                <button type="button" className={p.cobrar} onClick={cobrar} disabled={!puedeCobrar}>
                  Cobrar · F2
                </button>
              )}
              {confirmandoRetiro && (
                <ConfirmarRetiroModal
                  cliente={clienteActual} renglones={ticket.renglones} borradorId={esLocal(activaId) ? undefined : activaId} operadorId={operadorId}
                  onCerrar={() => setConfirmandoRetiro(false)} onHecho={retiroRegistrado}
                />
              )}

              <div className={p.atajos}>
                <span className={p.tecla}><kbd>Ins</kbd> cargar</span>
                <span className={p.tecla}><kbd>⇧Ins</kbd> buscar</span>
                <span className={p.tecla}><kbd>F2</kbd> {esRetiro ? 'retiro' : 'cobrar'}</span>
                <span className={p.tecla}><kbd>F4</kbd> foco</span>
                {pideFraccion && <span className={p.tecla}><kbd>F7</kbd> fraccionado</span>}
                <span className={p.tecla}><kbd>Esc</kbd> salir</span>
              </div>
            </div>

            {problemas.length > 0 && (
              <div className={cx(s.callout, s.warn)} style={{ margin: 0 }}>
                {problemas.map((m, i) => <div key={i}>{m}</div>)}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* --------------- Lista de ventas en curso (panel normal) --------------- */

  return (
    <div>
      <PanelHead
        title="Punto de venta"
        desc={`${sucursal?.nombre || ''}. Ins carga un producto, Shift+Ins abre la búsqueda, F2 cobra.`}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {guardando && <span className={s.hint} style={{ margin: 0 }}>Guardando…</span>}
            {pideFraccion && <Btn onClick={() => pedirAFraccionado(null)}>Pedir a fraccionado · F7</Btn>}
            {/* Traer precios a mano también da por visto el aviso: el cajero que
                acaba de actualizar no tiene que ver el cartel. */}
            <Btn onClick={actualizarPrecios} disabled={cargandoCatalogo}>
              {cargandoCatalogo ? 'Cargando…' : 'Actualizar precios'}
            </Btn>
          </div>
        }
      />

      {/*
        Barra de caja MÍNIMA: la gestión del turno (abrir, movimientos, pagos a
        proveedor, controles, cierre) vive en Ventas › Caja. Acá queda solo el
        estado, porque el cajero necesita saber por qué un cobro se rechazaría.
      */}
      <div className={cx(p.cajaBar, !cajaAbierta && p.cajaBarCerrada)}>
        {cargandoCaja ? (
          <span className={s.muted}>Verificando el turno de caja…</span>
        ) : cajaAbierta ? (
          <>
            <div className={p.cajaDato}><span>Turno</span><strong>#{caja.id} abierto</strong></div>
            <div className={p.cajaDato}><span>Desde</span><strong>{fmtFechaHora(caja.apertura)}</strong></div>
            <PlazoCajaDato caja={caja} />
            <span className={p.spacer} />
            {/* El relevo (0088), también desde la lista de ventas en curso. */}
            <Btn small onClick={() => openModal('relevo', { cajaSesionId: caja?.id })}>
              {operador ? `Cobrando: ${operador.nombre}` : 'Relevo'}
            </Btn>
            <Btn small onClick={() => goPanel('caja')}>Gestionar caja</Btn>
          </>
        ) : (
          <>
            <div className={p.cajaDato}><span>Caja</span><strong>Sin turno abierto</strong></div>
            <span className={s.hint} style={{ margin: 0 }}>
              {requiereCaja
                ? 'La configuración exige un turno abierto para vender al contado. Se abre desde Caja.'
                : 'La caja no es obligatoria, pero sin turno no vas a poder arquear.'}
            </span>
            <span className={p.spacer} />
            <Btn variant="btn-primary" small onClick={() => goPanel('caja')}>Ir a Caja</Btn>
          </>
        )}
      </div>

      <CajaVencidaAviso caja={caja} onCerrar={() => goPanel('caja')} />
      <AvisoCierreCaja caja={caja} />
      <AvisoArqueoDia caja={caja} />

      {/* Lo pedido a fraccionado (0170), también desde la lista. */}
      <MisPedidosFraccion pedidos={misPedidos.pedidos} onEntendido={misPedidos.entendido} onCancelar={misPedidos.cancelar} />

      {/* El banner del relevo, también en la lista: el olvido de volver es EL
          modo de falla, y contra eso lo único que sirve es que se vea. */}
      {operador && (
        <div
          className={cx(s.callout, s.warn)}
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
        >
          <span>
            🧾 <strong>COBRANDO: {operador.nombre.toUpperCase()}</strong>
            {' '}(sesión de {usuarios.find((u) => u.id === ctx.usuarioId)?.nombre || '—'}) — las
            ventas quedan a su nombre.
          </span>
          <Btn small onClick={() => openModal('relevo', { cajaSesionId: caja?.id })}>
            Volvió {usuarios.find((u) => u.id === ctx.usuarioId)?.nombre || 'el titular'}
          </Btn>
        </div>
      )}

      {/* ---------------- Pestañas ---------------- */}
      {barraPestanas(false)}
      {avisoCambios}

      {errorCatalogo && (
        <div className={cx(s.callout, s.warn)}>No se pudo cargar el catálogo: <strong>{errorCatalogo}</strong></div>
      )}

      {/* ---------------- Contenido ---------------- */}
      <VentasAbiertas
        abiertas={abiertas}
        catalogo={catalogo ?? []}
        onAbrir={abrirVenta}
        onNueva={nuevaVenta}
        cargando={cargandoAbiertas}
        sucursalId={sucursalId}
      />
    </div>
  );
}
