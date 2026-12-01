/**
 * FORMATO DE COMPRA — cómo entra el producto
 * ============================================================================
 * Simétrico al Formato de Venta: allá se define cómo SALE (lista y markup),
 * acá cómo ENTRA (bulto, costo, escala de descuentos y flete). Se tocan en un
 * solo punto: el **costo neto unitario** del formato marcado alimenta el
 * markup, y de ahí sale el precio.
 *
 * Un producto puede tener varios formatos, incluso del mismo proveedor (caja
 * x12 y caja x24), y **uno solo** fija el precio.
 *
 * Tres decisiones de esta pantalla:
 *
 *   · El **descuento efectivo** se muestra calculado. La escala es en cascada:
 *     "30 y 10" es 37%, no 40%. Sumarlos de cabeza es el error caro y silencioso
 *     que este número existe para evitar.
 *   · El modo de carga es un **interruptor visible**. El sistema viejo cambiaba
 *     de modo cuando el costo de lista quedaba en 0: alguien lo borraba para
 *     corregir un tipeo y cambiaba el cálculo entero sin enterarse.
 *   · El **Costo Final lleva IVA y es informativo** — sirve para conciliar
 *     contra la factura. El precio se calcula desde el neto; usar el final
 *     contaría el IVA dos veces y el número resultante sería plausible.
 *   · El **% sin factura** (0072) parte el costo en dos: el REAL (valúa stock
 *     y pérdidas) y la BASE DEL PRECIO, con la parte sin factura despojada del
 *     IVA que el negocio absorbe al vender. Es el "descuento del 17,36%" del
 *     sistema viejo hecho cuenta — por alícuota, sin tipear nada. Se precarga
 *     del proveedor (su ficha declara qué emite) y acá se ajusta por producto.
 *   · El **display** (0203) es optativo y solo de los enteros: «el bulto trae
 *     12 displays de 12». Las unidades por bulto pasan a ser la cuenta (144) y
 *     no se tipean; el costo sigue siendo del bulto, así que el precio no
 *     cambia por declararlo — se ve además el costo por display.
 */
import { useEffect, useState } from 'react';
import { cx } from '@shared/utils/classNames.js';
import { useProductos } from '../../context/ProductosContext.jsx';
import { money, num } from '../../domain/format.js';
import { displaysDe } from '../../domain/bulto.js';
import { desvioDelFlete } from '../../domain/fleteReal.js';
import { Btn, s } from '../ui.jsx';
import { BuscadorProveedor } from '@shared/components/BuscadorProveedor.jsx';

/** Fila de la cadena derivada. `fuerte` marca los dos números que importan. */
function Paso({ label, valor, fuerte, tenue }) {
  return (
    <div className={cx(s.pasoFila, fuerte && s.pasoFuerte)}>
      <span className={tenue ? s.muted : undefined}>{label}</span>
      <span className={s.mono}>{valor}</span>
    </div>
  );
}

/**
 * EL COSTO FINAL UNITARIO — lo que sale del bolsillo por unidad o kilo, IVA y
 * flete incluidos (28/9/2026, pedido del dueño: es el número que compara con su
 * otro sistema, el "Unit. en $"). Con parte sin factura, esa parte no lleva IVA:
 * lo pagado es el desembolso al proveedor más el flete (que sí viene facturado).
 * En modo "costo final" es lo cargado, tal cual. La comisión del proveedor
 * (0157) se suma entera: se paga sin factura.
 */
function costoFinalUnitarioDe(c, fila, iva) {
  if (fila.modoCosto === 'final' || !(c.porcSinFactura > 0)) return c.costoFinalUnitario + c.costoComisionUnitario;
  const q = c.porcSinFactura / 100;
  const fleteNominal = c.costoBruto * ((Number(fila.flete) || 0) / 100);
  const fleteBolsillo = fleteNominal * ((1 - q) * (1 + (Number(iva) || 0) / 100) + q);
  return (c.desembolso + fleteBolsillo + c.costoComision) / (c.cantidad || 1);
}

/** «12 displays × 12 u.» del formato en pantalla, o null (sin tildar, incompleto o que no da justo). */
const displayDeFila = (fila) => (fila.conDisplay ? displaysDe(fila) : null);

/**
 * VIENE EN DISPLAYS (0203): cuántos displays trae el bulto y cuántas unidades
 * cada display. Las unidades por bulto son la cuenta, y se escriben solas.
 */
function CamposDisplay({ fila, set, disabled }) {
  const conCuenta = (patch) => {
    const n = { ...fila, ...patch };
    const total = (Number(n.displays) || 0) * (Number(n.porDisplay) || 0);
    set(total > 0 ? { ...patch, cantidad: String(total) } : patch);
  };
  return (
    <div className={s.field} style={{ gridColumn: '1 / -1' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: disabled ? 'default' : 'pointer', fontWeight: 400 }}>
        <input
          type="checkbox" checked={!!fila.conDisplay} disabled={disabled} style={{ width: 'auto' }}
          onChange={(e) => set({ conDisplay: e.target.checked })}
        />
        Viene en displays <span className={s.muted}>(el bulto trae displays y cada display, sus unidades)</span>
      </label>
      {fila.conDisplay && (
        <div className={s['form-grid']} style={{ marginTop: 6 }}>
          <div className={s.field}>
            <label>Displays por bulto</label>
            <input
              type="number" min="2" step="1" value={fila.displays} disabled={disabled} placeholder="ej. 12"
              onChange={(e) => conCuenta({ displays: e.target.value })}
            />
          </div>
          <div className={s.field}>
            <label>Unidades por display</label>
            <input
              type="number" min="1" step="1" value={fila.porDisplay} disabled={disabled} placeholder="ej. 12"
              onChange={(e) => conCuenta({ porDisplay: e.target.value })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * CUÁNTO TIENE QUE RONDAR EL FLETE (30/11/2026, pedido del dueño): el flete real del
 * proveedor, con IVA, de los fletes cargados en Gastos con «de quién trajo» (ver
 * domain/fleteReal.js). Es una referencia: si no se puede leer (sin permiso, sin
 * conexión), la línea no aparece y el formato se edita igual.
 */
function FleteReal({ proveedorId, flete }) {
  const { store } = useProductos();
  const [real, setReal] = useState(null);
  useEffect(() => {
    let vigente = true;
    setReal(null);
    if (proveedorId) store.fleteReal(proveedorId).then((r) => { if (vigente) setReal(r); }).catch(() => {});
    return () => { vigente = false; };
  }, [proveedorId, store]);
  if (!real) return null;

  const periodo = `últimos ${real.meses} meses`;
  const enSusFormatos = real.enCosto && (
    <> · sus productos cargan {num(real.enCosto.habitual, 2)} %
      {real.enCosto.min !== real.enCosto.max && ` (de ${num(real.enCosto.min, 2)} a ${num(real.enCosto.max, 2)} %)`}</>
  );
  if (!real.renglones) {
    return <div className={s.hint} style={{ margin: '6px 0 0' }}>Flete real: sin fletes cargados de este proveedor en los {periodo}{enSusFormatos}.</div>;
  }
  const desvio = desvioDelFlete(flete, real);
  return (
    <div className={s.hint} style={{ margin: '6px 0 0' }}>
      {real.pctReal == null ? (
        <>Flete real: {money(real.flete)} de flete con IVA en los {periodo}, sin compras para medirlo.</>
      ) : (
        <>
          Flete real: <strong>{num(real.pctReal, 1)} %</strong> con IVA — {money(real.flete)} de flete sobre{' '}
          {money(real.compras)} de compras, {periodo}, {real.entregas} entrega{real.entregas === 1 ? '' : 's'}
          {real.base === 'periodo'
            ? ' (aproximado: los fletes no dicen de qué factura son, se mide contra todo lo comprado)'
            : real.sinPapel > 0 && ` (${real.sinPapel} flete${real.sinPapel === 1 ? '' : 's'} sin su factura no cuentan)`}
        </>
      )}
      {enSusFormatos}.
      {desvio?.lejos && (
        <div style={{ color: 'var(--crm-color-danger)' }}>
          Este formato carga {num(Number(flete) || 0, 2)} %: {num(Math.abs(desvio.puntos), 1)} puntos{' '}
          {desvio.puntos > 0 ? 'más' : 'menos'} que el real.
        </div>
      )}
    </div>
  );
}

/** El campo de la comisión (0157): el mismo en los dos modos del costo. */
function CampoComision({ fila, set, disabled }) {
  return (
    <div className={s.field}>
      <label>Comisión %</label>
      <input
        type="number" min="0" max="100" step="0.01" value={fila.comision} placeholder="0" disabled={disabled}
        onChange={(e) => set({ comision: e.target.value })}
      />
      <div className={s.hint} style={{ margin: '6px 0 0' }}>
        Lo que el proveedor cobra <strong>aparte y sin factura</strong> (ej. su comisión de fin de mes), sobre la
        mercadería sin IVA. Va <strong>entera al costo</strong>: no tiene IVA que recuperar. No es el flete.
      </div>
    </div>
  );
}

function FormatoCard({ prod, fila, i, onChange, onQuitar, onActivar, proveedores, esAdmin, abierto, onToggle }) {
  const { store } = useProductos();
  const c = store.costosFormato(fila, prod.iva);
  const porLista = fila.modoCosto !== 'final';
  const unidad = prod.tipo === 'granel' ? '/kg' : '/u';
  const sinFactura = c.porcSinFactura > 0;
  /* Hay IVA que se absorbe al vender: el de la mercadería sin factura y/o el de la comisión (0157). */
  const absorbe = sinFactura || c.costoComision > 0;
  const finalUnitario = costoFinalUnitarioDe(c, fila, prod.iva);
  const disp = displayDeFila(fila);
  const set = (patch) => onChange(i, patch);
  /*
   * EN «PRECIO FINAL», CAMBIAR EL % SIN FACTURA CONSERVA EL NETO (9/10/2026,
   * pedido del dueño). Lo cargado es lo que se paga con los papeles del reparto
   * viejo; si solo cambiara el %, el mismo desembolso se leería con otro
   * reparto y la mercadería parecería más barata (o más cara) sin haber
   * cambiado de precio. Así que lo pagado se recalcula: neto × ((1−q)·(1+IVA)+q).
   */
  const conPorc = (porcSinFactura, extra = {}) => {
    const final = Number(fila.costoFinal) || 0;
    if (fila.modoCosto !== 'final' || !(final > 0)) return set({ ...extra, porcSinFactura });
    const factor = (q) => (1 - (Number(q) || 0) / 100) * (1 + (Number(prod.iva) || 0) / 100) + (Number(q) || 0) / 100;
    /* El neto se ANCLA la primera vez (sin redondear): tipear «30» pasa por «3»,
     * y recalcular sobre el número ya redondeado podía correr un centavo. */
    const neto = fila._netoAncla ?? final / factor(fila.porcSinFactura);
    return set({ ...extra, porcSinFactura, costoFinal: String(Math.round(neto * factor(porcSinFactura) * 100) / 100), _netoAncla: neto });
  };

  /*
   * Cambiar el proveedor precarga SU % sin factura (la ficha declara qué
   * emite: liquidación pura = 100 aunque nadie haya tipeado el número). Solo
   * al cambiar — un guardado no puede pisar lo que se ajustó a mano.
   */
  const setProveedor = (proveedorId) => {
    const pv = proveedores.find((x) => x.id === proveedorId);
    const porc = Number(pv?.porcSinFactura) || (pv?.condicionCompra === 'liquidacion' ? 100 : 0);
    conPorc(porc ? String(porc) : '', { proveedorId });
  };

  return (
    <div className={cx(s.card, s.cardPad, fila.usarParaPrecio && s.formatoActivo)}>
      {/* Cabecera: quién, con qué código, y si es el que manda. */}
      {/* Plegado, la cabecera es toda la tarjeta: sin la línea divisoria de abajo. */}
      <div className={s.formatoHead} style={abierto ? undefined : { borderBottom: 'none', paddingBottom: 0, marginBottom: 0 }}>
        <label className={s.formatoRadio} title="Este formato define el costo con el que se calcula el precio">
          <input
            type="radio"
            name="formato-precio"
            checked={!!fila.usarParaPrecio}
            onChange={() => onActivar(i)}
            disabled={!esAdmin}
          />
          <span>Fija el precio</span>
        </label>

        {/* Siempre tiene proveedor: la × no lo deja vacío. */}
        <BuscadorProveedor
          proveedores={proveedores} value={String(fila.proveedorId ?? '')} disabled={!esAdmin}
          onChange={(v) => { if (v) setProveedor(Number(v)); }}
        />

        <input
          value={fila.codigoProveedor}
          disabled={!esAdmin}
          placeholder="Código del proveedor"
          onChange={(e) => set({ codigoProveedor: e.target.value })}
        />

        <div className={s.formatoNeto}>
          {/* El grande es el COSTO FINAL UNITARIO (28/9/2026): el que el dueño
              compara con su otro sistema. Debajo, chico, el neto — que es el
              que multiplica el markup (o la base del precio, con sin factura). */}
          <div className={s['mini-label']}>Costo final unitario</div>
          <strong className={s.mono}>{money(finalUnitario)} {unidad}</strong>
          <div className={s.hint} style={{ margin: 0 }}>
            {absorbe ? 'base del precio' : 'neto'} {money(c.costoPrecioUnitario)} {unidad}
          </div>
        </div>

        {/* Desplegable (28/9/2026): con varios formatos, cerrados se ven de un
            vistazo; se abre el que se quiere revisar o editar. */}
        <Btn small onClick={onToggle}>{abierto ? '▾ Ocultar' : '▸ Ver detalle'}</Btn>

        {esAdmin && (
          <button type="button" className={s['pres-remove']} onClick={() => onQuitar(i)} title="Quitar formato">×</button>
        )}
      </div>

      {abierto && (
      <div className={s.formatoBody}>
        {/* --- Entrada --- */}
        <div>
          <div className={s['form-grid']}>
            <div className={s.field}>
              {/* El bulto de un granel se mide en kilos; el de un entero, en
                  unidades. La etiqueta lo dice para que nadie cargue 25 bolsas
                  donde van 25 kg. */}
              <label>
                {prod.tipo === 'granel' ? 'Kg por bulto' : 'Unidades por bulto'} <span className={s.req}>*</span>
              </label>
              <input
                type="number" min="0" step="any" value={fila.cantidad} disabled={!esAdmin || fila.conDisplay}
                onChange={(e) => set({ cantidad: e.target.value })}
              />
              <div className={s.hint} style={{ margin: '6px 0 0' }}>
                {prod.tipo === 'granel'
                  ? 'Kilos que trae la bolsa o el bulto (admite decimales: 22,68). Es la referencia — si una entrega viene distinta, se corrige en la factura.'
                  : fila.conDisplay
                    ? (disp ? `= ${disp.displays} displays × ${disp.porDisplay} u.` : 'Completá los displays: la cuenta da las unidades del bulto.')
                    : 'Unidades que trae. Es lo que hace comparables dos proveedores con bultos distintos.'}
              </div>
            </div>
            <div className={s.field}>
              <label>Cómo se carga el costo</label>
              <select
                value={fila.modoCosto} disabled={!esAdmin}
                onChange={(e) => set({ modoCosto: e.target.value, _netoAncla: undefined })}
              >
                <option value="lista">Costo de lista — el sistema calcula</option>
                <option value="final">Costo final con IVA — cargado directo</option>
              </select>
            </div>
            {prod.tipo !== 'granel' && <CamposDisplay fila={fila} set={set} disabled={!esAdmin} />}
          </div>

          {porLista ? (
            <>
              <div className={s.field}>
                <label>Costo de lista del bulto</label>
                <input
                  type="number" min="0" step="0.001" value={fila.costo} placeholder="0" disabled={!esAdmin}
                  onChange={(e) => set({ costo: e.target.value })}
                />
              </div>
              <div className={s['mini-label']} style={{ marginBottom: 6 }}>
                Escala de descuentos (se aplican en cascada)
              </div>
              <div className={s.escalaGrid}>
                {['descuento', 'descuento2', 'descuento3', 'descuento4'].map((k, n) => (
                  <input
                    key={k} type="number" min="0" max="100" step="0.01" disabled={!esAdmin}
                    value={fila[k]} placeholder={`% ${n + 1}`}
                    onChange={(e) => set({ [k]: e.target.value })}
                  />
                ))}
              </div>
              <div className={s['form-grid']} style={{ marginTop: 12 }}>
                <div className={s.field}>
                  <label>Flete %</label>
                  <input
                    type="number" min="0" step="0.01" value={fila.flete} placeholder="0" disabled={!esAdmin}
                    onChange={(e) => set({ flete: e.target.value })}
                  />
                  <FleteReal proveedorId={fila.proveedorId} flete={fila.flete} />
                </div>
                <div className={s.field}>
                  <label>Sin factura %</label>
                  <input
                    type="number" min="0" max="100" step="0.01" value={fila.porcSinFactura} placeholder="0" disabled={!esAdmin}
                    onChange={(e) => set({ porcSinFactura: e.target.value })}
                  />
                  <div className={s.hint} style={{ margin: '6px 0 0' }}>
                    Qué parte de la <strong>mercadería</strong> viene en liquidación: 100 = todo, 50 = mitad y mitad.
                    A esa parte el sistema le quita el IVA que vas a absorber al vender — el
                    &ldquo;{prod.iva === 21 ? '17,36' : 'X'}%&rdquo; de antes, calculado. El flete acompaña la
                    misma cuenta (25/8, como el sistema anterior): viene facturado, así que su IVA vuelve como crédito.
                  </div>
                </div>
                <CampoComision fila={fila} set={set} disabled={!esAdmin} />
              </div>
            </>
          ) : (
            <>
              <div className={s.field}>
                <label>{sinFactura ? 'Lo que pagás por el bulto (papeles sumados)' : 'Costo final del bulto (con IVA)'}</label>
                <input
                  type="number" min="0" step="0.001" value={fila.costoFinal} placeholder="0" disabled={!esAdmin}
                  onChange={(e) => set({ costoFinal: e.target.value, _netoAncla: undefined })}
                />
              </div>
              <div className={s.field}>
                <label>Sin factura %</label>
                <input
                  type="number" min="0" max="100" step="0.01" value={fila.porcSinFactura} placeholder="0" disabled={!esAdmin}
                  onChange={(e) => conPorc(e.target.value)}
                />
                <div className={s.hint} style={{ margin: '6px 0 0' }}>
                  Qué parte viene en liquidación. Solo la parte facturada trae IVA adentro del número.
                  Si lo cambiás, el costo neto se conserva y lo que pagás por el bulto se recalcula con el reparto nuevo.
                </div>
              </div>
              <CampoComision fila={fila} set={set} disabled={!esAdmin} />
              <div className={cx(s.callout, s.warn)}>
                En este modo <strong>los descuentos y el flete no se aplican</strong>: se toma el
                número tal como viene y el neto se deriva sacándole el IVA de la parte facturada. La comisión sí.
              </div>
            </>
          )}
        </div>

        {/* --- Cadena derivada --- */}
        <div className={s.cadena}>
          <div className={s['mini-label']} style={{ marginBottom: 8 }}>Cadena de costos</div>
          {porLista ? (
            <>
              <Paso label="Costo de lista" valor={money(c.costoLista)} />
              {disp && <Paso label={`Costo de lista por display (${disp.porDisplay} u.)`} valor={money(c.costoLista / disp.displays)} tenue />}
              <Paso label="Costo de lista unitario" valor={money(c.costoListaUnitario)} tenue />
              <Paso
                label={`Descuento efectivo (${num(c.descuentoEfectivo, 2)}%)`}
                valor={`− ${money(c.costoLista - c.costoBruto)}`}
              />
              <Paso label="Costo bruto (sin flete)" valor={money(c.costoBruto)} />
              {/* El aporte del flete al costo NETO. Con parte sin factura es
                  menos que lo que se le paga al fletero: el flete viene
                  facturado y su IVA vuelve como crédito (25/8, la cadena del
                  sistema anterior) — la diferencia se aclara abajo, en la fila
                  de lo que se paga aparte. */}
              <Paso
                label={`Flete (${num(fila.flete || 0, 2)}%${sinFactura ? ', en neto' : ''})`}
                valor={`+ ${money(c.costoNeto - c.costoComision - c.costoBruto)}`}
              />
            </>
          ) : (
            <Paso label="Costo final cargado" valor={money(c.costoFinal)} />
          )}

          {c.costoComision > 0 ? (
            <>
              <Paso label={porLista ? 'Costo neto (con flete)' : 'Costo neto de la mercadería'} valor={money(c.costoNeto - c.costoComision)} />
              <Paso label={`Comisión (${num(fila.comision || 0, 2)}%, sin factura)`} valor={`+ ${money(c.costoComision)}`} />
              <Paso label="Costo neto (con comisión)" valor={money(c.costoNeto)} fuerte />
            </>
          ) : <Paso label="Costo neto (con flete)" valor={money(c.costoNeto)} fuerte />}
          {absorbe ? (
            <>
              {/* El desglose del truco: el absorbido (que es SOLO de la
                  mercadería — el IVA del flete no se pierde, vuelve como
                  crédito), la base del markup, y lo que sale del bolsillo por
                  cada canilla: proveedor y fletero. La del fletero muestra lo
                  PAGADO (el bruto), no su neto — es la plata que se va, y con
                  la del proveedor reconstruyen `base × (1+IVA)`. */}
              <Paso
                label={sinFactura
                  ? `IVA que absorbés (${num(c.porcSinFactura, 2)}% sin factura${c.costoComision > 0 ? ' y la comisión' : ''})`
                  : 'IVA que absorbés (la comisión no tiene crédito)'}
                valor={`− ${money(c.ivaAbsorbido)}`}
              />
              <Paso label="Base del precio (bulto)" valor={money(c.costoPrecio)} fuerte />
              <Paso label="Le pagás al proveedor" valor={money(c.desembolso)} tenue />
              {(() => {
                /* En «costo final» el flete no entra: el que haya quedado en la fila no se paga. */
                const fleteNominal = porLista ? c.costoBruto * ((Number(fila.flete) || 0) / 100) : 0;
                if (fleteNominal <= 0.005) return null;
                const q = c.porcSinFactura / 100;
                const fleteBolsillo = fleteNominal * ((1 - q) * (1 + (Number(prod.iva) || 0) / 100) + q);
                return (
                  <Paso
                    label="Y al fletero (su IVA te vuelve)"
                    valor={money(fleteBolsillo)}
                    tenue
                  />
                );
              })()}
              {c.costoComision > 0 && <Paso label="Y la comisión (sin factura)" valor={money(c.costoComision)} tenue />}
            </>
          ) : (
            <>
              <Paso label={`IVA (${num(prod.iva, 1)}%)`} valor={`+ ${money(c.costoFinal - c.costoNeto)}`} tenue />
              <Paso label="Costo final" valor={money(c.costoFinal)} tenue />
              <Paso label="Costo final unitario" valor={money(c.costoFinalUnitario)} tenue />
            </>
          )}

          <div className={s.cadenaCierre}>
            <div className={s['mini-label']}>Costo final unitario</div>
            <strong className={s.mono}>{money(finalUnitario)} {unidad}</strong>
            {disp && (
              <div className={s.mono} style={{ marginTop: 2 }}>
                {money(finalUnitario * disp.porDisplay)} por display ({disp.porDisplay} u.)
              </div>
            )}
            <div className={s.hint} style={{ margin: '4px 0 0' }}>
              {absorbe
                ? <>Lo que pagás por {unidad === '/kg' ? 'kilo' : 'unidad'} ({['proveedor', porLista && Number(fila.flete) > 0 && 'flete', c.costoComision > 0 && 'comisión'].filter(Boolean).join(' + ')}). El precio se calcula
                  desde la <strong>base del precio: {money(c.costoPrecioUnitario)} {unidad}</strong> — el costo real es{' '}
                  {money(c.costoNetoUnitario)} {unidad} y la diferencia ({money(c.ivaAbsorbidoUnitario)} {unidad}) es IVA
                  que absorbés al vender.</>
                : <>Con IVA y flete. El precio de venta se calcula desde el <strong>costo neto unitario:{' '}
                  {money(c.costoPrecioUnitario)} {unidad}</strong> (sin IVA — el IVA se suma después, en la venta).</>}
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}

export function FormatoCompraTab({ prod: p }) {
  const { store, isAdmin, toast } = useProductos();
  const proveedores = store.state.proveedores;

  // Los números se editan como texto: forzarlos a Number en cada tecla impide
  // borrar el campo o escribir "0," mientras se tipea.
  /* EL QUE FIJA EL PRECIO VA PRIMERO (28/9/2026). Solo al abrir: si después se
   * cambia el tilde, las tarjetas no saltan de lugar mientras se edita. `_k` es
   * la clave estable de cada tarjeta (también de las nuevas, que no tienen id). */
  const [rows, setRows] = useState(() =>
    [...(p.formatosCompra || [])]
      .sort((a, b) => Number(!!b.usarParaPrecio) - Number(!!a.usarParaPrecio))
      .map((e) => ({
      _k: `f${e.id}`,
      id: e.id,
      proveedorId: e.proveedorId,
      codigoProveedor: e.codigoProveedor ?? '',
      cantidad: String(e.cantidad ?? 1),
      // El display (0203): tildado si el formato lo tiene; si ya no da justo, a completar.
      conDisplay: Number(e.porDisplay) > 0,
      displays: String(displaysDe(e)?.displays ?? ''),
      porDisplay: e.porDisplay ? String(e.porDisplay) : '',
      costo: String(e.costo ?? ''),
      descuento: String(e.descuento ?? ''),
      descuento2: String(e.descuento2 ?? ''),
      descuento3: String(e.descuento3 ?? ''),
      descuento4: String(e.descuento4 ?? ''),
      flete: String(e.flete ?? ''),
      comision: e.comision ? String(e.comision) : '',
      modoCosto: e.modoCosto ?? 'lista',
      costoFinal: String(e.costoFinal ?? ''),
      porcSinFactura: e.porcSinFactura ? String(e.porcSinFactura) : '',
      usarParaPrecio: !!e.usarParaPrecio,
    })),
  );
  /* Los formatos arrancan PLEGADOS (28/9/2026); el que se agrega, abierto. */
  const [abiertos, setAbiertos] = useState(() => new Set());
  const alternar = (k) => setAbiertos((a) => {
    const n = new Set(a);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  });

  const onChange = (i, patch) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));

  /** Al quitar el que fijaba el precio, el primero que queda toma la posta. */
  const onQuitar = (i) => setRows((r) => {
    const next = r.filter((_, j) => j !== i);
    if (next.length && !next.some((x) => x.usarParaPrecio)) next[0] = { ...next[0], usarParaPrecio: true };
    return next;
  });

  const onActivar = (i) => setRows((r) => r.map((row, j) => ({ ...row, usarParaPrecio: j === i })));

  const agregar = () => {
    if (!proveedores.length) { toast('Primero creá proveedores en el menú Proveedores.', 'err'); return; }
    // El % sin factura arranca con el del proveedor: su ficha declara qué emite.
    const pv = proveedores[0];
    const porc = Number(pv?.porcSinFactura) || (pv?.condicionCompra === 'liquidacion' ? 100 : 0);
    const k = `n${Date.now()}`;
    setAbiertos((a) => new Set(a).add(k));
    setRows((r) => [...r, {
      _k: k,
      proveedorId: pv.id, codigoProveedor: '', cantidad: '1', conDisplay: false, displays: '', porDisplay: '',
      costo: '', descuento: '', descuento2: '', descuento3: '', descuento4: '', flete: '', comision: '',
      modoCosto: 'lista', costoFinal: '', porcSinFactura: porc ? String(porc) : '',
      usarParaPrecio: r.length === 0,
    }]);
  };

  const guardar = async () => {
    if (rows.some((r) => !(Number(r.cantidad) > 0))) {
      toast('La cantidad por bulto tiene que ser mayor a cero.', 'err');
      return;
    }
    if (rows.some((r) => r.conDisplay && !displayDeFila(r))) {
      toast('Completá los displays: cuántos trae el bulto (al menos 2) y cuántas unidades trae cada uno, en números enteros.', 'err');
      return;
    }
    // `_k`, el tilde y los displays son de la pantalla: viaja el display (u. por display) o nada.
    const res = await store.guardarFormatosCompra(p.id, rows.map((r) => {
      const limpio = { ...r, porDisplay: r.conDisplay && p.tipo !== 'granel' ? Number(r.porDisplay) : null };
      delete limpio._k;
      delete limpio.conDisplay;
      delete limpio.displays;
      return limpio;
    }));
    toast(res.ok ? 'Formato de compra guardado.' : res.error, res.ok ? 'ok' : 'err');
  };

  return (
    <div className={s.form}>
      <div className={cx(s.callout, s.info)}>
        Cómo <strong>entra</strong> el producto. Puede haber varios formatos —incluso del mismo
        proveedor, como caja x12 y caja x24— y <strong>uno solo fija el precio</strong> (va primero): su costo
        neto unitario es el que multiplica el markup del Formato de Venta. Tocá <strong>Ver detalle</strong> para
        ver la cadena de costos o editar un formato.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-3)' }}>
        {rows.map((fila, i) => (
          <FormatoCard
            key={fila._k}
            prod={p} fila={fila} i={i}
            onChange={onChange} onQuitar={onQuitar} onActivar={onActivar}
            proveedores={proveedores} esAdmin={isAdmin}
            abierto={abiertos.has(fila._k)} onToggle={() => alternar(fila._k)}
          />
        ))}
        {!rows.length && (
          <div className={s['empty-state']}>
            Sin formatos de compra. Sin al menos uno, el producto no tiene costo y no se le puede
            calcular precio.
          </div>
        )}
      </div>

      {isAdmin && (
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Btn variant="btn-ghost" small onClick={agregar}>+ Agregar formato</Btn>
          <Btn variant="btn-primary" small onClick={guardar}>Guardar</Btn>
        </div>
      )}
    </div>
  );
}
