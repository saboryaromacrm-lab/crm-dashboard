/* ============================================================
   EMPLEADOS — lógica de la app (vanilla JS)
   Cálculos portados del prototipo. Persistencia vía api.php.
   ============================================================ */
(function () {
  "use strict";

  /* ---------- Formato ---------- */
  const ars = (n) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(isFinite(n) ? n : 0);
  const arsExact = (n) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(isFinite(n) ? n : 0);
  const SEMANAS_MES = 4;
  const DIAS_LABORALES = 6;
  const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
  const tipoLabel = { mensual: "Mensual", semanal: "Semanal", porhora: "Por hora", libre: "Libre", refuerzo: "Refuerzo", servicio: "Servicio" };
  // Situación de pago: eje independiente del tipo de acuerdo
  // "En negro" (antes "A prueba": en la ley, período de prueba es un empleado registrado; confundía)
  const regLabel = { negro: "En negro", mixto: "Mixto", blanco: "En blanco" };
  const regClase = { negro: "bgr", mixto: "bb", blanco: "bg" };
  const enBlanco = (emp) => emp.registracion === "mixto" || emp.registracion === "blanco";
  function regHintTexto(reg, pctFijo) {
    if (reg === "mixto" && pctFijo) return `<b>Mixto con % fijo:</b> la parte <b>en blanco</b> sale del recibo y <b>en negro</b> cobra el <b>${String(pctFijo).replace(".", ",")}%</b> de ese recibo (más extras y plus). No hace falta cargarle sueldo: el total es recibo + ${String(pctFijo).replace(".", ",")}%.`;
    if (reg === "mixto")  return `<b>Mixto:</b> el sueldo que cargás es el <b>TOTAL</b> que cobra (blanco + negro). La parte <b>en blanco</b> sale del recibo, y la app calcula sola la parte <b>en negro</b>: total − recibo.`;
    if (reg === "blanco") return `<b>Todo en blanco:</b> el sueldo sale íntegro del recibo importado. No se le carga nada a mano.`;
    return "";
  }
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[c]));

  /* ============================================================
     LECTURA DE NÚMEROS ESCRITOS A LA ARGENTINA

     El campo numérico del navegador NO entiende cómo se escribe acá:
       "600.000"   -> lo guardaba como 600      (el punto como decimal)
       "1.200.000" -> lo guardaba como 1,2      (se comía un punto)
       "1,5" hs    -> lo guardaba como 15       (se comía la coma)
     Por eso los montos y las horas se escriben en campos de texto y se
     leen SIEMPRE con estas dos funciones. Devuelven:
       número  si se entiende · null si está vacío · NaN si es basura
     ============================================================ */

  /* Montos: el punto agrupa miles y la coma separa los centavos.
       "600000" · "600.000" · "$ 600.000" -> 600000
       "1.234,50" -> 1234.5   ·   "600,5" -> 600.5
     Un punto suelto que NO agrupa de a tres ("1250.5") se toma como decimal,
     por si alguien lo escribe a la inglesa. */
  function leerMonto(txt) {
    let s = String(txt == null ? "" : txt).trim().replace(/\s/g, "").replace(/^\$/, "");
    if (s === "") return null;
    if (s.includes(",")) {
      if ((s.match(/,/g) || []).length > 1) return NaN;
      // "1,000.50" (formato inglés) o "1,000" (coma de miles): no se adivina, se marca
      if (s.lastIndexOf(".") > s.indexOf(",") || /,\d{3}$/.test(s)) return NaN;
      s = s.replace(/\./g, "").replace(",", ".");
    } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, "");
    } else if ((s.match(/\./g) || []).length > 1) {
      return NaN;
    }
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  /* Horas: acá no hay miles (nadie trabaja mil horas), así que la coma y el
     punto son lo mismo: "1,5" = "1.5" = una hora y media. */
  function leerHoras(txt) {
    const s = String(txt == null ? "" : txt).trim().replace(",", ".");
    if (s === "") return null;
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  // Monto para mostrar adentro de un campo: "600.000" o "1.234,5"
  const fmtMonto = (n) => (n == null || n === "" || !isFinite(+n)) ? ""
    : new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(+n);
  const fmtHoras = (n) => (n == null || n === "" || !isFinite(+n)) ? "" : String(+n).replace(".", ",");

  /* Todos los campos de monto/horas llevan class="in-monto" o "in-horas".
     Al salir del campo se reescribe prolijo ("600000" -> "600.000"): es la
     confirmación visual de que se entendió lo que escribiste. Si no se
     entiende, se marca en rojo y NO se toca lo que tipeaste. */
  document.addEventListener("focusout", (e) => {
    const el = e.target;
    if (!el || !el.classList) return;
    const esMonto = el.classList.contains("in-monto"), esHoras = el.classList.contains("in-horas");
    if (!esMonto && !esHoras) return;
    const v = esMonto ? leerMonto(el.value) : leerHoras(el.value);
    // Montos y horas nunca negativos: un "descuento" negativo SUMABA plata
    const neg = v != null && !Number.isNaN(v) && v < 0;
    el.classList.toggle("in-error", Number.isNaN(v) || neg);
    if (neg) { toast("No se aceptan números negativos. Lo que se descuenta va en Descuentos, en positivo.", true); return; }
    /* MONTO DUDOSO: "1.50", "12.5", "150.00" se leen con centavos (1,50 / 12,50 /
       150). En sueldos casi siempre es un punto de miles mal puesto: se avisa
       con el monto que probablemente quisiste, sin bloquear (puede ser real). */
    const crudo = String(el.value).trim().replace(/^\$/, "");
    const dudoso = esMonto && !Number.isNaN(v) && /^\d{1,3}\.\d{1,2}$/.test(crudo);
    el.classList.toggle("in-duda", dudoso);
    if (dudoso) {
      const [ent, dec] = crudo.split(".");
      const quizas = Number(ent + dec.padEnd(3, "0"));
      toast(`Ojo: "${crudo}" se lee como ${arsExact(v)} (con centavos). Si quisiste decir ${fmtMonto(quizas)}, escribilo ${fmtMonto(quizas)} o ${quizas}.`, true);
    }
    if (v != null && !Number.isNaN(v)) el.value = esMonto ? fmtMonto(v) : fmtHoras(v);
  });
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el && el.classList && (el.classList.contains("in-monto") || el.classList.contains("in-horas"))) {
      const v = el.classList.contains("in-monto") ? leerMonto(el.value) : leerHoras(el.value);
      el.classList.toggle("in-error", Number.isNaN(v) || (v != null && v < 0));
      el.classList.remove("in-duda");          // se vuelve a evaluar al salir del campo
    }
  });

  /* ---------- Cálculos (idénticos al prototipo) ---------- */
  function calcAcuerdo(emp) {
    let valorHora = 0, horasMes = 0;
    if (emp.tipo === "libre") return { valorHora: 0, horasMes: 0 };
    if (emp.tipo === "refuerzo") return { valorHora: emp.valorHora || 0, horasMes: 0 };
    if (emp.tipo === "servicio") return { valorHora: 0, horasMes: 0 };   // acuerdo fijo, sin horas
    const hp = +emp.horasPactadas || 0;
    const he = horasEfectivas(emp);              // pactadas menos francos (= hp si no tiene)
    if (emp.tipo === "mensual") { valorHora = he > 0 ? emp.monto / he : 0; horasMes = he; }
    else if (emp.tipo === "semanal") { valorHora = he > 0 ? emp.monto / he : 0; horasMes = he * SEMANAS_MES; }
    else { valorHora = emp.valorHora || 0; horasMes = hp; }
    return { valorHora, horasMes };
  }
  function liquidar(emp, mov) {
    const { valorHora, horasMes } = calcAcuerdo(emp);
    const m = mov || { extra: 0, adelantos: 0, descuentos: 0 };
    const pagoBase = horasMes * valorHora;
    const pagoExtra = (m.extra || 0) * valorHora;
    const bruto = pagoBase + pagoExtra;
    const neto = bruto - (m.adelantos || 0) - (m.descuentos || 0);
    return { valorHora, horasMes, pagoBase, pagoExtra, bruto, neto };
  }
  function horasEntre(desde, hasta) {
    if (!desde || !hasta) return 0;
    const [hd, md] = desde.split(":").map(Number);
    const [hh, mh] = hasta.split(":").map(Number);
    let mins = (hh * 60 + mh) - (hd * 60 + md);
    if (mins < 0) mins += 24 * 60;
    return mins / 60;
  }
  const tieneHorario = (emp) => Boolean(emp.horaDesde && emp.horaHasta && +emp.diasSemana > 0);
  // Horas por día: franja 1 + franja 2 (la segunda es opcional)
  function horasDia(emp) {
    return horasEntre(emp.horaDesde, emp.horaHasta) + horasEntre(emp.horaDesde2, emp.horaHasta2);
  }
  /* Un mes tiene 52 semanas ÷ 12 = 4,33 semanas (no 4): 8 hs × 6 días son
     208 hs por mes, no 192. Con 192 el valor hora salía un 8% más alto. */
  const SEMANAS_POR_MES = 52 / 12;
  function sugerirHoras(emp, semanas) {
    if (!tieneHorario(emp)) return null;
    const horasSemana = horasDia(emp) * (+emp.diasSemana);
    const horas = emp.tipo === "semanal" ? horasSemana : horasSemana * (semanas || SEMANAS_POR_MES);
    return Math.round(horas * 100) / 100;
  }
  /* Texto de la sugerencia, con un aviso si las horas cargadas son justo las de
     la cuenta vieja (× 4 semanas): se muestra cómo cambiaría el valor hora. */
  function sugHorasHTML(f) {
    const sug = sugerirHoras(f);
    if (sug == null) return "";
    let h = `${fmtHoras(sug)} hs ${f.tipo === "semanal" ? "por semana" : `por mes <span class="mut">(× 4,33 semanas)</span>`}`;
    const vieja = sugerirHoras(f, 4), hp = +f.horasPactadas || 0;
    if (f.tipo !== "semanal" && hp > 0 && Math.abs(hp - vieja) < 0.01 && Math.abs(hp - sug) > 0.01) {
      const m = f.tipo === "mensual" ? (+acuerdoForm(f) || 0) : 0;
      h += `<div class="sub adel-neg" style="margin-top:4px">Sus ${fmtHoras(hp)} hs salieron de contar 4 semanas por mes.${m > 0
        ? ` Con ${fmtHoras(sug)} hs su valor hora pasa de ${arsExact(m / hp)} a ${arsExact(m / sug)} (extras, feriados y faltas se calculan con ese valor).` : ""} Si corresponde, tocá «Usar estas horas».</div>`;
    }
    return h;
  }
  const r2 = (n) => Math.round((+n || 0) * 100) / 100;
  // Desglose de horas por franja, con aviso si alguna quedó incompleta
  function detalleHorasHTML(emp) {
    const h1 = horasEntre(emp.horaDesde, emp.horaHasta);
    const h2 = horasEntre(emp.horaDesde2, emp.horaHasta2);
    const inc = (a, b) => (!!a && !b) || (!a && !!b);
    const parts = [`Franja 1: <b>${r2(h1)}</b> hs`];
    if (emp.horaDesde2 || emp.horaHasta2) {
      parts.push(inc(emp.horaDesde2, emp.horaHasta2)
        ? `<span style="color:var(--c-danger)">Franja 2 incompleta (cargá Desde y Hasta)</span>`
        : `Franja 2: <b>${r2(h2)}</b> hs`);
    }
    parts.push(`Total: <b>${r2(h1 + h2)}</b> hs/día · ${emp.diasSemana} días`);
    return parts.join(" &nbsp;·&nbsp; ");
  }
  function isoDate(d) {
    const y = d.getFullYear(), m = String(d.getMonth()+1).padStart(2,"0"), day = String(d.getDate()).padStart(2,"0");
    return `${y}-${m}-${day}`;
  }
  function getLunes(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = d.getDay(); const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff); return d;
  }
  function addDias(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  const fmtDia = (d) => `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}`;
  const ks = (empId, lunesISO) => `${empId}|${lunesISO}`;
  const k = (empId, anio, mes) => `${empId}-${anio}-${mes}`;

  function semanasDelMes(anio, mes) {
    const ultimo = new Date(anio, mes + 1, 0);
    let lunes = getLunes(new Date(anio, mes, 1));
    const out = [];
    while (lunes.getTime() <= ultimo.getTime()) {
      let diasEnMes = 0;
      for (let i = 0; i < DIAS_LABORALES; i++) {
        const d = addDias(lunes, i);
        if (d.getFullYear() === anio && d.getMonth() === mes) diasEnMes++;
      }
      if (diasEnMes > 0) out.push({ lunes: new Date(lunes), diasEnMes });
      lunes = addDias(lunes, 7);
    }
    return out;
  }
  // ¿El empleado debe contar en una fecha dada? (estado activo + fecha de cierre)
  function empCuentaFecha(emp, refDate) {
    if (+emp.activo !== 0) return true;          // activo => siempre cuenta
    if (!emp.fechaCierre) return false;          // inactivo sin cierre => no cuenta
    const fc = new Date(emp.fechaCierre + "T00:00:00");
    return refDate.getTime() <= fc.getTime();    // inactivo con cierre => hasta esa fecha
  }
  const empCuentaMes = (emp, anio, mes) => empCuentaFecha(emp, new Date(anio, mes, 1));
  const empCuentaSemana = (emp, lunes) => empCuentaFecha(emp, lunes);

  /* ---------- Valor del acuerdo VARIABLE por período (con arrastre) ---------- */
  const tieneInicio = (emp) => emp.vigAnio != null && emp.vigMes != null;
  function antesDelInicioMes(emp, anio, mes) {
    if (!tieneInicio(emp)) return false;
    return (anio * 12 + mes) < (emp.vigAnio * 12 + emp.vigMes);
  }
  /* Una semana es de antes del acuerdo si empieza antes del mes de arranque: lo de antes se pagaba por fuera. Salvo
     (10/12/2026, auditoría) la que cruza al mes de arranque de quien entró esa misma semana o después (un semanal
     nuevo, o una etapa semanal que arranca a mitad de semana): no tiene nada pagado de antes, así que se le pagan los
     días desde que entró y desde el día 1 del mes de arranque (diasSemanaEmp). Antes perdía la semana entera: el que
     entraba el miércoles 2/12 con el acuerdo desde diciembre, sus 4 días de la semana del 30/11. */
  function antesDelInicioSemana(emp, lunes) {
    if (!tieneInicio(emp)) return false;
    const ini = new Date(emp.vigAnio, emp.vigMes, 1);
    if (lunes.getTime() >= ini.getTime()) return false;
    const cruza = addDias(lunes, DIAS_LABORALES - 1).getTime() >= ini.getTime();
    return !(cruza && emp.ingreso && emp.ingreso >= isoDate(lunes));
  }
  /* Sueldo acordado que regía en un mes según el HISTORIAL: el último cambio
     con vigencia anterior o igual a ese mes. null = sin acuerdo para ese mes. */
  function sueldoVigente(emp, anio, mes) {
    const lista = sueldos[emp.id];
    if (!lista || !lista.length) return null;
    const idx = anio * 12 + mes, et = emp._etapa;
    let val = null;
    for (const s of lista) {
      const i = s.anio * 12 + s.mes;
      if (et && (i < et.idxDesde || (et.idxHasta != null && i > et.idxHasta))) continue;   // de otra etapa
      if (i <= idx) val = +s.monto; else break;
    }
    return val;
  }

  /* Valor base de un mes, en orden de prioridad:
       1. lo cargado a mano en ESE mes (siempre manda)
       2. mes en curso o futuro sin cargar => null (no se inventa nada;
          está el botón "Cargar sueldos" para completarlo a propósito)
       3. mes CERRADO => el sueldo del historial que regía ese mes. Así un
          aumento "desde septiembre" nunca cambia lo que muestran julio o junio.
       4. sin historial (fichas viejas) => el monto de la ficha, como siempre. */
  function valorBaseMes(emp, anio, mes) {
    const rec = mov[k(emp.id, anio, mes)];
    if (rec && rec.valor != null && rec.valor !== "") return +rec.valor;
    if (mesEnCursoOFuturo(anio, mes)) return null;
    const h = sueldoVigente(emp, anio, mes);
    if (h != null) return h;
    return (emp.tipo === "porhora" || emp.tipo === "refuerzo") ? emp.valorHora : emp.monto;
  }
  // Valor base vigente en una semana: último valor cargado <= esa semana; si no, el de la ficha
  function valorBaseSemana(emp, lunes) {
    const targetISO = isoDate(lunes);
    const startISO = tieneInicio(emp) ? isoDate(new Date(emp.vigAnio, emp.vigMes, 1)) : "0000-00-00";
    let val = emp.monto, bestISO = null;
    for (const key in movSem) {
      const bar = key.indexOf("|");
      if (+key.slice(0, bar) !== emp.id) continue;
      const rec = movSem[key];
      if (rec.valor == null || rec.valor === "") continue;
      const iso = key.slice(bar + 1);
      if (iso <= targetISO && iso >= startISO && (bestISO === null || iso > bestISO)) { bestISO = iso; val = +rec.valor; }
    }
    return val;
  }
  const pct = (v, vp) => (vp && vp !== 0) ? (v - vp) / vp * 100 : null;
  function variacionMes(emp, anio, mes) {
    let pa = anio, pm = mes - 1; if (pm < 0) { pm = 11; pa--; }
    if (antesDelInicioMes(emp, pa, pm)) return null;
    const act = valorBaseMes(emp, anio, mes), ant = valorBaseMes(emp, pa, pm);
    if (act == null || ant == null) return null;      // sin cargar: no hay con qué comparar
    return pct(act, ant);
  }
  function variacionSemana(emp, lunes) {
    const prev = addDias(lunes, -7);
    if (antesDelInicioSemana(emp, prev)) return null;
    return pct(valorBaseSemana(emp, lunes), valorBaseSemana(emp, prev));
  }
  /* ============================================================
     PLUS — un % extra sobre el sueldo EN NEGRO.
       · Vive en la ficha con vigencia por mes (plusHist), igual que el
         sueldo: cambiarlo "desde octubre" no toca septiembre.
         pct 0 en un renglón = desactivado desde ese mes.
       · Por defecto se paga todos los meses; un mes puntual (o una semana,
         en los semanales) se puede apagar: plusOff en el movimiento.
       · Base = el sueldo del período en negro, SIN horas extra y sin restar
         adelantos ni descuentos (un adelanto no achica el plus):
           En negro  base = pago base del mes
           Mixto      base = pago base − neto del recibo. Sin recibo no se
                      sabe: queda pendiente, igual que todo el Mixto.
           En blanco  no hay parte en negro, no hay plus.
       · Semanales (solo En negro): base = monto de la semana. Rige el % del
         mes del LUNES.
     ============================================================ */
  function plusPctMes(emp, anio, mes) {
    const lista = plusHist[emp.id];
    if (!lista || !lista.length) return 0;
    const idx = anio * 12 + mes;
    let v = 0;
    for (const p of lista) { if (p.anio * 12 + p.mes <= idx) v = +p.pct || 0; else break; }
    return v > 0 ? v : 0;
  }
  /* SITUACIÓN DE PAGO DE UN MES. Con historial (se cargó un cambio "desde tal
     mes"), cada mes usa la que regía entonces: pasar a alguien de En negro a
     Mixto en octubre no toca sus meses en negro de antes. Sin historial, la de
     la ficha para todos los meses (como siempre). */
  function regMes(emp, anio, mes) {
    if (emp.tipo === "servicio") return "negro";            // un servicio no tiene recibo
    const h = regHist[emp.id];
    if (!h || !h.length) return emp.registracion || "negro";
    const idx = anio * 12 + mes;
    let r = h[0].registracion;
    for (const x of h) { if (x.anio * 12 + x.mes <= idx) r = x.registracion; else break; }
    return r || "negro";
  }
  /* MIXTO CON % FIJO (solo mensuales): en negro cobra un % FIJO de lo que cobra
     por recibo, en vez de "sueldo total − recibo". Ej. 50% → recibo 600.000,
     en negro 300.000, total 900.000. Tiene fecha igual que la situación de
     pago (va en el mismo renglón del historial). null = Mixto común. */
  function negroPctMes(emp, anio, mes) {
    if (emp.tipo !== "mensual" || regMes(emp, anio, mes) !== "mixto") return null;
    const h = regHist[emp.id];
    let p;
    if (!h || !h.length) p = emp.negroPct;
    else {
      const idx = anio * 12 + mes;
      let x0 = h[0];
      for (const x of h) { if (x.anio * 12 + x.mes <= idx) x0 = x; else break; }
      p = x0.negroPct;
    }
    return +p > 0 ? +p : null;
  }
  /* ============================================================
     ETAPAS DEL ACUERDO — tipo (mensual / semanal / por hora), monto y horas
     con vigencia POR FECHA. Un cambio "desde el 15/10" parte ese mes: hasta
     el 14 se liquida con el acuerdo viejo (proporcional, días ÷ 30) y desde
     el 15 con el nuevo (la primera semana, por días). La persona es una
     sola: aguinaldo, vacaciones, francos y asistencias siguen iguales.

     Cada etapa se liquida con una ficha "virtual": la misma ficha con el
     acuerdo de esa etapa, acotada a sus fechas como si fueran su ingreso y
     su baja. Así todo lo que ya sabe de ingresos y bajas a mitad de mes
     (proporcional, semanas parciales) sirve sin tocarlo. Sin etapas, la
     ficha rige para siempre, como siempre. Lo que cruza etapas (el
     aguinaldo de una baja) se calcula una sola vez con la ficha entera.
     ============================================================ */
  const TIPOS_ETAPA = ["mensual", "semanal", "porhora"];
  const etapasDe = (emp) => acuerdoHist[emp.id] || [];
  // Índice de la etapa que rige una fecha (-1 sin etapas). Antes de la primera rige la primera.
  function etapaIdx(emp, iso) {
    const h = etapasDe(emp);
    let r = h.length ? 0 : -1;
    for (let i = 0; i < h.length; i++) { if (h[i].desde <= iso) r = i; else break; }
    return r;
  }
  const tipoEn = (emp, iso) => { const i = etapaIdx(emp, iso); return i < 0 ? emp.tipo : etapasDe(emp)[i].tipo; };
  const idxISO = (iso) => +iso.slice(0, 4) * 12 + +iso.slice(5, 7) - 1;
  const diaAntes = (iso) => isoDate(addDias(new Date(iso + "T00:00:00"), -1));
  /* La ficha virtual de una etapa: su acuerdo, vigente desde su primer día
     (como un ingreso) y hasta el último (como una baja). _real es la persona
     entera; _etapa acota el historial de sueldos a sus meses. */
  function empEtapa(emp, i) {
    const h = etapasDe(emp), et = h[i], sig = h[i + 1];
    const hasta = sig ? diaAntes(sig.desde) : "";
    const v = { ...emp, tipo: et.tipo, monto: +et.monto, horasPactadas: +et.horasPactadas, valorHora: +et.valorHora, _real: emp,
                vigAnio: +et.desde.slice(0, 4), vigMes: +et.desde.slice(5, 7) - 1,
                _etapa: { desde: et.desde, hasta, idxDesde: i ? idxISO(et.desde) : 0, idxHasta: hasta ? idxISO(hasta) : null } };
    if (!emp.ingreso || et.desde > emp.ingreso) v.ingreso = et.desde;
    if (hasta && (+emp.activo !== 0 || !emp.fechaCierre || hasta < emp.fechaCierre)) { v.activo = 0; v.fechaCierre = hasta; }
    return v;
  }
  /* Etapas que tocan un mes, cada una con su ficha virtual y su tramo del mes.
     Sin etapas: una sola, la ficha tal cual (et = null). */
  function etapasMes(emp, anio, mes) {
    const h = etapasDe(emp);
    const ini = isoDate(new Date(anio, mes, 1)), fin = isoDate(new Date(anio, mes + 1, 0));
    if (!h.length) return [{ emp, et: null, tipo: emp.tipo, desde: ini, hasta: fin }];
    const out = [];
    for (let i = 0; i < h.length; i++) {
      const v = empEtapa(emp, i), d = h[i].desde, ha = v._etapa.hasta;
      if (d > fin || (ha && ha < ini)) continue;
      out.push({ emp: v, et: h[i], tipo: h[i].tipo, desde: d > ini ? d : ini, hasta: ha && ha < fin ? ha : fin });
    }
    return out.length ? out : [{ emp: empEtapa(emp, 0), et: h[0], tipo: h[0].tipo, desde: ini, hasta: fin }];
  }
  // La ficha con la que se liquida una semana: la etapa SEMANAL que la toca (null si esa semana no es semanal)
  function empSemana(emp, lunes) {
    const h = etapasDe(emp);
    if (!h.length) return emp.tipo === "semanal" ? emp : null;
    for (const iso of [isoDate(addDias(lunes, 5)), isoDate(lunes)]) {
      const i = etapaIdx(emp, iso);
      if (h[i].tipo === "semanal") return empEtapa(emp, i);
    }
    return null;
  }
  // "Mensual → Semanal desde el 15/10" (o el tipo a secas si el mes no cambia)
  function tipoMesLabel(emp, anio, mes) {
    const ets = etapasMes(emp, anio, mes);
    return ets.map((e, i) => i ? `→ ${tipoLabel[e.tipo]} desde el ${e.desde.slice(8, 10)}/${e.desde.slice(5, 7)}` : tipoLabel[e.tipo]).join(" ");
  }

  /* ============================================================
     RECIBO BASE (Mixto). Hay recibos que traen conceptos que NO son el sueldo
     del mes: el mes en que empiezan las vacaciones (vacaciones legales) y el de
     la baja (liquidación final). Hasta noviembre 2026 también junio y diciembre
     (aguinaldo legal); desde diciembre 2026 el aguinaldo viene en su propio
     recibo y el de diciembre es un mes común. Si con
     ese neto se calculara "lo que va en mano", el efectivo se achicaría justo
     en esos meses. Por eso, para el efectivo se usa el recibo de un MES COMÚN
     (el último anterior con recibo), o la base que se cargue a mano ese mes.
     Lo que cobra por recibo sigue siendo el recibo real.
     ============================================================ */
  function mesExtraRecibo(emp, anio, mes) {
    // La baja primero: aunque sea junio o diciembre, la base se prorratea por los días
    const r0 = emp._real || emp, fin = +r0.activo === 0 && r0.fechaCierre ? r0.fechaCierre : "";
    if (fin && +fin.slice(0, 4) === anio && +fin.slice(5, 7) - 1 === mes) return "baja";
    if ((mes === 5 || mes === 11) && anio * 12 + mes < AGUI_APARTE) return "aguinaldo";
    // Vacaciones que tocan el mes (también las que vienen del mes anterior: ese
    // recibo viene más chico porque esos días se pagaron por adelantado)
    const ini = isoDate(new Date(anio, mes, 1)), finM = isoDate(new Date(anio, mes + 1, 0));
    if (vacaciones.some(v => v.empId === emp.id && v.desde <= finM && v.hasta >= ini)) return "vacaciones";
    return "";
  }
  const AGUI_APARTE = 2026 * 12 + 11;      // diciembre 2026: el aguinaldo ya no viene en el recibo del mes
  const MOTIVO_REC = { vacaciones: "trae las vacaciones", baja: "trae la liquidación final" };
  /** { neto, real, motivo, auto, manual, de:{anio,mes}, sinBase } o null si no hay recibo. */
  function reciboBase(emp, anio, mes) {
    const r = reciboDe(emp.id, anio, mes);
    if (!r) return null;
    const real = +r.neto || 0;
    const m = mov[k(emp.id, anio, mes)];
    // Lo automático rige desde PROP_DESDE (como el proporcional): lo ya pagado antes no cambia
    const motivo = anio * 12 + mes >= PROP_DESDE ? mesExtraRecibo(emp, anio, mes) : "";
    if (m && m.recBase != null && m.recBase !== "") return { neto: +m.recBase, netoMes: +m.recBase, real, motivo, manual: true };
    if (!motivo) return { neto: real, real, motivo: "" };
    for (let i = 1; i <= 6; i++) {                      // el último mes común con recibo
      const d = new Date(anio, mes - i, 1), a = d.getFullYear(), ms = d.getMonth();
      if (mesExtraRecibo(emp, a, ms)) continue;
      const rp = reciboDe(emp.id, a, ms);
      if (!rp) continue;
      // Si ese mes entró a mitad de mes, su recibo vino prorrateado: se lleva a mes entero
      const dp = diasTrabajadosMes(emp, a, ms);
      const netoMes = r2((+rp.neto || 0) * (dp > 0 && dp < 30 ? 30 / dp : 1));
      // Mes de la baja: el mismo factor que el sueldo (proporcional apagado = mes entero).
      // Con % fijo el recibo del contador ya viene proporcional: por los días.
      let f = 1;
      if (motivo === "baja") {
        if (negroPctMes(emp, anio, mes) != null) f = diasTrabajadosMes(emp, anio, mes) / 30;
        else { const pr = proporcionalMes(emp, anio, mes, m); f = pr && !pr.off ? pr.factor : 1; }
      }
      return { neto: r2(netoMes * f), netoMes, real, motivo, auto: true, de: { anio: a, mes: ms } };
    }
    return { neto: real, real, motivo, sinBase: true };  // no hay con qué separar: se avisa
  }

  /* Acuerdo TOTAL de un mes mensual (o valor hora de un por hora). En Mixto con
     % fijo NO sale del sueldo cargado: sale del recibo de ese mes, recibo × (1 + %).
     Sin recibo, null: no se inventa (igual que todo el Mixto). */
  function acuerdoMes(emp, anio, mes) {
    const p = negroPctMes(emp, anio, mes);
    if (p == null) return valorBaseMes(emp, anio, mes);
    const rb = reciboBase(emp, anio, mes);             // sin vacaciones ni liquidación final
    return rb ? r2(rb.neto * (1 + p / 100)) : null;
  }
  // Situación de pago para mostrar: "Mixto · en negro 50% del recibo"
  const sitLabel = (reg, p) => reg === "mixto" && +p > 0 ? `Mixto · en negro ${fmtPct(p)} del recibo` : (regLabel[reg] || "En negro");

  // ¿Puede llevar plus ese mes? Mismo criterio en la ficha y en todas las cuentas.
  // Sin año/mes (la ficha), mira la situación de pago de la ficha.
  function plusPermitido(emp, anio, mes) {
    const reg = anio == null ? (emp.registracion || "negro") : regMes(emp, anio, mes);
    if (emp.tipo === "mensual" || emp.tipo === "porhora") return reg !== "blanco";
    if (emp.tipo === "semanal") return reg === "negro";
    return false;
  }
  /* Plus de un mes (mensual / por hora). Devuelve { pct, off, base, monto, pendiente }.
     pct 0 = ese mes no tiene plus (no se muestra nada). */
  function plusDelMes(emp, anio, mes, pagoBase, m) {
    const pct = plusPermitido(emp, anio, mes) ? plusPctMes(emp, anio, mes) : 0;
    const off = !!(m && +m.plusOff);
    if (!pct) return { pct: 0, off, base: 0, monto: 0, pendiente: false };
    let base = pagoBase;
    if (regMes(emp, anio, mes) === "mixto") {
      const rb = reciboBase(emp, anio, mes);
      if (!rb) return { pct, off, base: null, monto: 0, pendiente: true };
      base = Math.max(0, pagoBase - rb.neto);
    }
    return { pct, off, base, monto: off ? 0 : r2(base * pct / 100), pendiente: false };
  }
  // Plus de una semana (semanales En negro): sobre el monto de esa semana
  function plusDeSemana(emp, lunes, m, monto) {
    const pct = emp.tipo === "semanal" && plusPermitido(emp, lunes.getFullYear(), lunes.getMonth()) ? plusPctMes(emp, lunes.getFullYear(), lunes.getMonth()) : 0;
    const off = !!(m && +m.plusOff);
    if (!pct) return { pct: 0, off, base: 0, monto: 0, pendiente: false };
    return { pct, off, base: monto, monto: off ? 0 : r2(monto * pct / 100), pendiente: false };
  }
  const fmtPct = (p) => String(+(+p).toFixed(2)).replace(".", ",") + "%";

  /* ============================================================
     REEMPLAZOS — se asientan en Registros. El que cubre a alguien que
     tiene franco o está de vacaciones cobra esas horas como HORAS EXTRA,
     solas (las del turno del que falta, o las que se corrijan ahí).
     Se suman aparte de las Hs extra tipeadas a mano, así nunca se pisan
     ni se cuentan dos veces. Una sola cuenta: la usan la Liq. mensual,
     la semanal, el recibo y el Resumen.
     ============================================================ */
  const reempPagos = (empId) => reemplazosReg.filter(r => r.reemplazoId === empId && r.extra && r.horas > 0);
  function horasReempRango(empId, desdeISO, hastaISO) {
    return r2(reempPagos(empId).filter(r => r.fecha >= desdeISO && r.fecha <= hastaISO).reduce((s, r) => s + r.horas, 0));
  }
  const horasReempMes = (empId, anio, mes) => horasReempRango(empId, isoDate(new Date(anio, mes, 1)), isoDate(new Date(anio, mes + 1, 0)));
  /* Un tramo de fechas acotado a la etapa del acuerdo de esa ficha (sin
     etapas, tal cual). Feriados y reemplazos se cuentan por día: en un mes
     partido cada etapa toma solo los suyos. */
  function tramoEtapa(emp, desdeISO, hastaISO) {
    const et = emp._etapa;
    if (!et) return [desdeISO, hastaISO];
    return [et.desde > desdeISO ? et.desde : desdeISO, et.hasta && et.hasta < hastaISO ? et.hasta : hastaISO];
  }
  const tramoMes = (emp, anio, mes) => tramoEtapa(emp, isoDate(new Date(anio, mes, 1)), isoDate(new Date(anio, mes + 1, 0)));
  const horasReempDia = (empId, fi) => horasReempRango(empId, fi, fi);
  // "cubrió a Ana el 12/10 (8 hs) · a Juan el 15/10 (4 hs)" — para los recibos y los títulos
  function reempTexto(empId, desdeISO, hastaISO) {
    return reempPagos(empId).filter(r => r.fecha >= desdeISO && r.fecha <= hastaISO).map(r => {
      const a = empleados.find(e => e.id === r.ausenteId);
      return `${a ? a.nombre : "—"} el ${r.fecha.slice(8, 10)}/${r.fecha.slice(5, 7)} (${fmtHoras(r.horas)} hs${r.motivo === "vacaciones" ? ", vacaciones" : ""})`;
    }).join(" · ");
  }
  // Rengloncito debajo de las Hs extra: lo que suman los reemplazos, solo
  const reempSubHTML = (hs, tip) => hs > 0
    ? `<div class="sub reemp-sub" title="Horas extra por reemplazos (se cargan en Registros): ${esc(tip || "")}">+${fmtHoras(hs)} hs reemplazos</div>` : "";

  /* ============================================================
     FERIADOS — se cargan en la sección Feriados.
       · tipo 'feriado': el que lo TRABAJÓ cobra sus horas otra vez (horas de
         su turno × su valor hora: el día "doble"), SIEMPRE EN NEGRO, aunque
         esté todo en blanco. O, en vez de la plata, un franco a favor
         (modo 'franco'). O las dos cosas (modo 'ambos'): el franco y además
         se le pagan doble 'horasPago' de esas horas. El que no vino no
         pierde nada: no es falta.
       · tipo 'no_laborable': día normal (si no viene, es falta).
     Igual que las horas extra: no entra en aguinaldo, plus ni vacaciones.
     ============================================================ */
  const feriadoDe = (fi) => feriados.find(f => f.fecha === fi) || null;
  const esFeriado = (fi) => { const f = feriadoDe(fi); return !!f && f.tipo === "feriado"; };
  // Horas que se le pagan doble por un feriado: todas (cobra doble), las elegidas (franco y pago) o ninguna (franco)
  const horasPagoFer = (t) => t.modo === "pago" ? +t.horas || 0 : t.modo === "ambos" ? +t.horasPago || 0 : 0;
  // Los feriados que se le pagan, cada uno con 'horas' = las que se pagan doble
  const ferPagos = (empId, desdeISO, hastaISO) => feriadoTrab.filter(t => t.empId === empId && horasPagoFer(t) > 0
    && t.fecha >= desdeISO && t.fecha <= hastaISO && esFeriado(t.fecha)).map(t => ({ ...t, horas: horasPagoFer(t) }));
  const horasFerRango = (empId, desdeISO, hastaISO) => r2(ferPagos(empId, desdeISO, hastaISO).reduce((s, t) => s + t.horas, 0));
  // "Día de la Diversidad 12/10 (8 hs)" — para recibos y títulos
  const ferTexto = (empId, desdeISO, hastaISO) => ferPagos(empId, desdeISO, hastaISO)
    .map(t => `${(feriadoDe(t.fecha) || {}).nombre || "Feriado"} ${t.fecha.slice(8, 10)}/${t.fecha.slice(5, 7)} (${fmtHoras(t.horas)} hs${t.modo === "ambos" ? " + franco" : ""})`).join(" · ");
  const ferSubHTML = (hs, monto, tip) => hs > 0
    ? `<div class="sub fer-sub" title="Feriados trabajados, se pagan doble y en negro (se cargan en Feriados): ${esc(tip || "")}">+${fmtHoras(hs)} hs feriado${monto ? ` · ${ars(monto)}` : ""}</div>` : "";

  /* FRANCOS POR FERIADO TRABAJADO — cada feriado trabajado "a franco" le da
     un crédito: 1 (día entero) o ½ (un turno), que elige el dueño. Se usa con
     francos PUESTOS en el mapa y marcados con ese feriado: [0,"","",0,1,idFeriado].
     Esos francos no gastan el cupo del mes de su ficha y caen siempre después
     del feriado. Misma cuenta que fer_creditos() / fer_elegir() del servidor. */
  const asistFerId = (v) => (Array.isArray(v) && +v[4] === 1 && +v[5]) || 0;
  /* LA UNIDAD DE LOS FRANCOS: 1 franco = 1 TURNO = medio día = 4,5 hs.
     Un día entero libre son 2 francos. Para las cuentas (horas que no se
     trabajan, valor hora, lo que se descuenta si se pasa del cupo) cada franco
     vale SIEMPRE 4,5 hs, dure lo que dure el turno en la ficha. */
  const HORAS_FRANCO = 4.5;
  const APP_V = 106;        // versión de esta pantalla: el servidor no acepta guardados de una más vieja (ver api.php)
  const NEGOCIO = "SABOR Y AROMA";   // el nombre que va arriba de los recibos
  /* Rige desde OCTUBRE 2026 (mes trabajado). Hasta septiembre un franco valía
     medio día de SU ficha (como se calculaba entonces): así lo ya trabajado y
     pagado no cambia. La cantidad de francos sí es la misma (8 turnos = 4 días). */
  const FRANCO_TURNO_DESDE = 2026 * 12 + 9;
  const horasFrancoMes = (emp, anio, mes) => anio == null || anio * 12 + mes >= FRANCO_TURNO_DESDE ? HORAS_FRANCO : horasPorDia(emp) / 2;
  // Francos que gasta UN turno marcado: 1 con horario cortado; 2 si trabaja de corrido (su turno es el día entero)
  const francosPorFranja = (emp) => 2 / franjasEmp(emp);
  const frTxt = (n) => `${fmtHoras(n)} franco${n === 1 ? "" : "s"}`;
  const diasDeFrancos = (n) => { const d = r2(n / 2); return d === 0.5 ? "medio día" : `${fmtHoras(d)} día${d === 1 ? "" : "s"}`; };
  // Cartel que acompaña todo lo que toca francos: la regla, siempre a la vista
  const FRANCO_INFO_HTML = `<div class="banner-franco">🌴 <b>1 franco = 1 turno</b> (medio día · <b>4,5 hs</b>) · <b>2 francos = un día entero</b> libre</div>`;
  const ferPorId = (id) => feriados.find(f => f.id === +id) || null;
  const ferFrancoTxt = (fid) => { const f = ferPorId(fid); return f ? `${f.nombre} ${f.fecha.slice(8, 10)}/${f.fecha.slice(5, 7)}` : "un feriado trabajado"; };
  const fmtFr = (n) => fmtHoras(n);
  /** [{id, fecha, nombre, credito, usado, queda, puestos:[{fecha, fr}]}] en orden de fecha */
  function ferCreditos(emp) {
    const lista = feriadoTrab.filter(t => t.empId === emp.id && t.modo !== "pago" && +t.francos > 0 && esFeriado(t.fecha))
      .map(t => ({ id: t.feriadoId, fecha: t.fecha, nombre: (feriadoDe(t.fecha) || {}).nombre || "Feriado", credito: +t.francos, usado: 0, queda: 0, puestos: [] }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
    if (!lista.length) return lista;
    const porId = new Map(lista.map(c => [c.id, c])), valor = francosPorFranja(emp), pref = emp.id + "|";
    for (const k in asist) {
      if (!k.startsWith(pref)) continue;
      const c = porId.get(asistFerId(asist[k]));
      if (c) { const p = k.split("|"); c.puestos.push({ fecha: p[1], fr: +p[2] }); }
    }
    for (const c of lista) {
      c.puestos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.fr - b.fr);
      c.usado = r2(c.puestos.length * valor);
      c.queda = r2(Math.max(0, c.credito - c.usado));
    }
    return lista;
  }
  // ¿Un franco común que se pasa del cupo ese día lo cubre algún feriado? (el más viejo, antes de esa fecha)
  const ferElegir = (emp, fechaISO) => { const v = francosPorFranja(emp); return ferCreditos(emp).find(c => c.fecha < fechaISO && c.queda + 1e-9 >= v) || null; };
  const compSaldo = (emp) => r2(ferCreditos(emp).reduce((s, c) => s + c.queda, 0));

  // Cartel fijo con la regla de los francos (Empleados y Liq. mensual)
  const avisoFrancosHTML = () => `<div class="banner-franco grande"><span class="bf-ico">🌴</span><span><b>1 franco = 1 turno</b> (medio día · <b>4,5 hs</b>)<br><b>2 francos = un día entero</b> libre</span></div>`;

  // Renglón de la ficha: francos por feriados trabajados que todavía no se pusieron
  function favorHTML(emp) {
    const q = compSaldo(emp);
    return q > 0 ? `<div class="emp-row"><dt>A favor</dt><dd><b class="fer-queda">${frTxt(q)}</b> (${diasDeFrancos(q)}) por feriados trabajados, sin poner todavía</dd></div>` : "";
  }

  /* ============================================================
     ADELANTOS REGISTRADOS — cargados uno por uno con "Registrar
     adelantos". Cada uno sabe a qué período se descuenta:
       mensual / por hora / refuerzo  → un MES trabajado (anio, mes)
       semanal                        → una SEMANA (lunes)
     El total de adelantos de un período = lo tipeado en la celda (a mano)
     + lo registrado. Se suma en UN solo lugar (acá) y todas las cuentas
     lo leen de estas funciones: nunca dos números distintos.
     ============================================================ */
  const adelRegMes = (empId, anio, mes) => adelantosReg.filter(a => a.empId === empId && !a.lunes && a.anio === anio && a.mes === mes);
  const adelRegSem = (empId, lunesISO) => adelantosReg.filter(a => a.empId === empId && a.lunes === lunesISO);
  const sumaMontos = (lista) => r2(lista.reduce((s, a) => s + (+a.monto || 0), 0));
  /* HORAS EXTRA REGISTRADAS — una por una, con fecha y observación. Van a la
     liquidación de la FECHA trabajada (semanal: su semana, lunes a domingo; el
     resto: ese mes) y se SUMAN a las tipeadas en la casilla "Hs extra" (donde
     caen también las de la planilla). Se pagan al valor hora de ese período. */
  // Se decide al leer, con la fecha y el acuerdo de ESE día: si el acuerdo cambia después, van a donde corresponda
  const hsxSemanal = (emp, x) => tipoEn(emp, x.fecha) === "semanal";
  const extraRegMes = (emp, anio, mes) => horasExtraReg.filter(x => x.empId === emp.id && idxISO(x.fecha) === anio * 12 + mes && !hsxSemanal(emp, x));
  function extraRegSem(emp, lunesISO) {
    const fin = isoDate(addDias(new Date(lunesISO + "T00:00:00"), 6));
    return horasExtraReg.filter(x => x.empId === emp.id && x.fecha >= lunesISO && x.fecha <= fin && hsxSemanal(emp, x));
  }
  const sumaHoras = (lista) => r2(lista.reduce((s, x) => s + x.horas, 0));
  // "Horas extra (2 hs + 12/10 3 hs: cierre de caja + 4 hs por reemplazos: …)" — recibos y detalle semanal
  function extraDetalleTxt(manual, lista, hsReemp, reempTxt) {
    const p = [];
    if (manual) p.push(`${fmtHoras(manual)} hs`);
    for (const x of lista) p.push(`${x.fecha.slice(8, 10)}/${x.fecha.slice(5, 7)} ${fmtHoras(x.horas)} hs${x.nota ? ": " + esc(x.nota) : ""}`);
    if (hsReemp) p.push(`${fmtHoras(hsReemp)} hs por reemplazos: ${reempTxt}`);
    return `Horas extra (${p.join(" + ")})`;
  }
  /* Semana a la que va un adelanto semanal dado en 'fecha': la que contiene
     esa fecha (lunes a sábado). Un domingo ya cerró la semana: va a la próxima. */
  // Texto de la línea "Adelantos" en recibos: cada registrado con su fecha + lo escrito a mano
  function adelDetalleTxt(lista, manual) {
    if (!lista.length) return "Adelantos";
    const partes = lista.map(a => { const [, m, d] = String(a.fecha).split("-"); return `${d}/${m} ${ars(a.monto)}`; });
    if (manual) partes.push(`a mano ${ars(manual)}`);
    return `Adelantos (${partes.join(" · ")})`;
  }
  function lunesDeAdelanto(fechaISO) {
    const d = new Date(fechaISO + "T00:00:00");
    return isoDate(d.getDay() === 0 ? addDias(d, 1) : getLunes(d));
  }

  function pctBadge(p) {
    if (p == null || Math.abs(p) < 0.005) return "";
    const up = p > 0;
    return `<span class="pctb ${up ? "pct-up" : "pct-down"}">${up ? "▲" : "▼"} ${Math.abs(p).toFixed(1)}%</span>`;
  }

  /* ---------- Asistencias (informativo en liquidación) ---------- */
  const franjasEmp = (emp) => (emp.horaDesde2 && emp.horaHasta2) ? 2 : 1;

  /* ============================================================
     DESVÍO DE HORAS — fuente única.

     Un registro de asistencia puede venir de dos formas:
       1              -> vino, hizo su turno normal
       [1,"07:00","13:00",0] -> vino, pero ese día cumplió ESE horario
       [1,"","",3]           -> vino y se le cargaron +3 hs A MANO

     Hay entonces DOS maneras de decir que un día no fue igual al pactado:
       · el horario real (desde–hasta), que se compara contra la franja
       · las horas a mano (+3 / −2), el atajo rápido cuando no vale la pena
         cargar el horario completo
     Las dos conviven y se suman: son cosas distintas.

     Contra el turno pactado de su franja sale el desvío. Los acumuladores
     del período son tres y NO se pisan entre sí, así nada se cuenta dos veces:
       faltas   el turno entero (estado 0)
       hsMas    horario propio MAYOR al pactado, u horas a mano en positivo
       hsMenos  horario propio MENOR al pactado, u horas a mano en negativo
     ============================================================ */
  const asistEstado = (v, porDefecto) =>
    v === undefined ? porDefecto : (Array.isArray(v) ? v[0] : v);
  const asistRango = (v) =>
    (Array.isArray(v) && v[1] && v[2]) ? { desde: v[1], hasta: v[2] } : null;
  // Horas cargadas a mano en ese turno (0 si no hay). Firmadas: + de más, − de menos.
  const asistAjuste = (v) => (Array.isArray(v) ? r2(+v[3] || 0) : 0);
  /* Franco: [0,"","",0,1]. Va con estado 0 a propósito: cualquier parte de la
     app que todavía no sepa de francos lo lee como "no vino", jamás como "vino". */
  const asistFranco = (v) => Array.isArray(v) && +v[4] === 1;

  /* ============================================================
     FRANCOS — días libres que le corresponden por acuerdo, POR MES.

     La ficha dice el cupo EN FRANCOS = TURNOS (ej. 8 = ocho turnos libres =
     cuatro días) y la encargada marca en la planilla qué día se lo tomó. Cada
     turno marcado consume 1 franco; quien trabaja de corrido (un solo turno)
     gasta 2 por día. Cada franco vale 4,5 hs para las cuentas.

     Se consumen en ORDEN de fecha: si en el mes se marcan más de los que
     corresponden, los últimos son los que se pasan del cupo, y esa parte
     cuenta como FALTA (se descuenta como cualquier otra). Si una franja se
     pasa solo en parte (quedaba medio día y es un día entero), se descuenta
     solo la parte que se pasa.
     ============================================================ */
  /* Los francos POR FERIADO trabajado (marcados con su feriado) no gastan el
     cupo de la ficha y nunca son falta: el feriado ya los pagó. */
  function francosDelMes(emp, anio, mes) {
    const cupo = +emp.francosMes || 0;
    const nf = franjasEmp(emp);
    const valor = francosPorFranja(emp);         // francos que consume un turno marcado
    const ultimo = new Date(anio, mes + 1, 0).getDate();
    const items = [];
    let usado = 0, porFeriado = 0;
    for (let dia = 1; dia <= ultimo; dia++) {
      const fi = isoDate(new Date(anio, mes, dia));
      for (let fr = 1; fr <= nf; fr++) {
        const v = asist[`${emp.id}|${fi}|${fr}`];
        if (!asistFranco(v)) continue;
        const fer = asistFerId(v);
        if (fer) { porFeriado = r2(porFeriado + valor); items.push({ fecha: fi, fr, valor, exceso: 0, fer }); continue; }
        const queda = Math.max(0, cupo - usado);
        const cubierto = Math.min(valor, queda);
        usado = r2(usado + valor);
        // exceso = qué fracción de ESTA franja no entra en el cupo (0 a 1)
        items.push({ fecha: fi, fr, valor, exceso: r2((valor - cubierto) / valor) });
      }
    }
    return { cupo, usado, porFeriado, items, quedan: r2(Math.max(0, cupo - usado)), pasados: r2(Math.max(0, usado - cupo)) };
  }
  /* Qué parte de un franco marcado se pasa del cupo del mes (0 = todo
     cubierto, 1 = todo es falta). Se mira el MES de esa fecha, aunque se esté
     liquidando una semana: el cupo es mensual. */
  function excesoFranco(emp, fechaISO, fr) {
    const d = new Date(fechaISO + "T00:00:00");
    const it = francosDelMes(emp, d.getFullYear(), d.getMonth()).items.find(x => x.fecha === fechaISO && x.fr === fr);
    return it ? it.exceso : 0;
  }
  /* ¿Este turno es una falta, y de qué tamaño? Única regla para toda la app.
       vino                       -> no es falta (null)
       franco dentro del cupo     -> no es falta (null)
       franco que se pasa del cupo-> falta por la parte que se pasa (factor 0..1)
       no vino, sin franco        -> falta entera (factor 1) */
  function faltaDe(emp, fechaISO, fr, t) {
    if (t.estado) return null;
    if (esFeriado(fechaISO) && !t.franco) return null;    // feriado: el que no vino no pierde nada
    if (t.franco) {
      const ex = excesoFranco(emp, fechaISO, fr);
      return ex > 0 ? { fecha: fechaISO, fr, factor: ex, franco: true } : null;
    }
    return { fecha: fechaISO, fr, factor: 1 };
  }
  /* Horas que se descuentan por una lista de faltas (respeta las parciales).
     Un turno que no vino: las horas de ese turno. Un FRANCO que se pasa del
     cupo: 4,5 hs por franco (la regla de los francos), no las del turno. */
  const horasDeFaltas = (emp, faltas) => r2(faltas.reduce((s, f) => s + (f.franco && +f.fecha.slice(0, 4) * 12 + +f.fecha.slice(5, 7) - 1 >= FRANCO_TURNO_DESDE
    ? HORAS_FRANCO * francosPorFranja(emp) : horasTurno(emp, f.fr)) * (f.factor ?? 1), 0));

  /* Horas por día de trabajo según el horario de la ficha (todas sus franjas).
     Es lo que "vale" un franco de día entero. */
  function horasPorDia(emp) {
    let h = 0;
    for (let fr = 1; fr <= franjasEmp(emp); fr++) h += horasTurno(emp, fr);
    return h;
  }
  /* HORAS EFECTIVAS del período que se paga: las pactadas menos lo que se
     descansa en francos. El sueldo no cambia, así que el valor hora sube:
     es lo que realmente cobra por hora trabajada.
       mensual  horas del mes − francos × 4,5 hs (1 franco = 1 turno = 4,5 hs)
       semanal  el cupo es mensual: se reparte en las ~4 semanas del mes
     Por hora, libre y refuerzo no se tocan (cobran lo que trabajan).
     Con 0 francos devuelve EXACTAMENTE las horas pactadas: nadie sin francos
     ve un número distinto al de antes. */
  // (anio, mes): el mes trabajado (en semanales, el del lunes). Sin mes: la regla de hoy.
  function horasEfectivas(emp, anio, mes) {
    if (emp.tipo === "servicio") return 0;                   // servicio: no tiene horas
    const hp = +emp.horasPactadas || 0;
    const f = +emp.francosMes || 0;
    if (!f || hp <= 0 || (emp.tipo !== "mensual" && emp.tipo !== "semanal")) return hp;
    const desc = f * horasFrancoMes(emp, anio, mes) / (emp.tipo === "semanal" ? SEMANAS_MES : 1);
    // Un cupo que se come todas las horas es un error de carga: se ignora
    // (la ficha lo avisa) antes que dividir por cero o dar un valor hora absurdo.
    return desc > 0 && desc < hp ? r2(hp - desc) : hp;
  }

  // Horas pactadas de una franja según la ficha. 0 = sin horario configurado.
  function horasPactadasFranja(emp, fr) {
    return fr === 2 ? horasEntre(emp.horaDesde2, emp.horaHasta2)
                    : horasEntre(emp.horaDesde,  emp.horaHasta);
  }
  const turnoTexto = (emp, fr) => fr === 2
    ? (emp.horaDesde2 && emp.horaHasta2 ? `${emp.horaDesde2}–${emp.horaHasta2}` : "")
    : (emp.horaDesde  && emp.horaHasta  ? `${emp.horaDesde}–${emp.horaHasta}`   : "");

  /**
   * Cómo estuvo un turno puntual.
   * @returns {estado, rango, base, horas, desvio, ajuste, total, comparable}
   *   base       horas pactadas de la franja (0 si no tiene horario cargado)
   *   horas      horas realmente hechas
   *   desvio     horas − base  (0 si no hay con qué comparar)
   *   ajuste     horas cargadas a mano ese día (+3 / −2)
   *   total      desvio + ajuste — lo que se ve en el chip del casillero
   *   comparable false cuando el empleado no tiene turno configurado
   */
  function turnoDelDia(emp, fechaISO, fr) {
    const v = asist[`${emp.id}|${fechaISO}|${fr}`];
    const estado = asistEstado(v, emp.asistDefault);
    const rango = asistRango(v);
    const base = horasPactadasFranja(emp, fr);
    const comparable = base > 0;
    // Ausente = no hizo horas: ni de más ni de menos, ni siquiera a mano.
    // 'franco' distingue el día libre del cupo de una falta.
    if (!estado) return { estado: 0, franco: asistFranco(v), rango: null, base, horas: 0, desvio: 0, ajuste: 0, total: 0, comparable };
    const horas = rango ? horasEntre(rango.desde, rango.hasta) : base;
    const desvio = (comparable && rango) ? r2(horas - base) : 0;
    const ajuste = asistAjuste(v);
    return { estado: 1, rango, base, horas, desvio, ajuste, total: r2(desvio + ajuste), comparable };
  }

  /* TURNO EXTRA: un día puntual trabajado FUERA del pactado (ej. la de la
     mañana que un viernes también vino de 17 a 21). Se guarda en la franja 2
     de un empleado que NO la tiene configurada. Como no había obligación,
     no existe "falta" ni "de menos" posibles: todas sus horas son de más. */
  function turnoExtraDelDia(emp, fechaISO) {
    if (franjasEmp(emp) !== 1) return null;      // con 2 franjas pactadas no hay lugar libre
    const rg = asistRango(asist[`${emp.id}|${fechaISO}|2`]);
    return rg ? { ...rg, horas: r2(horasEntre(rg.desde, rg.hasta)) } : null;
  }

  /* Horarios cargados un DOMINGO. El domingo nadie tiene turno pactado, así
     que no existe presente/ausente ni falta posible: si alguien trabajó,
     se carga el horario y TODAS sus horas cuentan como de más. También vale
     el atajo: cargar las horas a mano sin poner desde–hasta. */
  function turnosDomingo(emp, fechaISO) {
    const out = [];
    for (const fr of [1, 2]) {
      const v = asist[`${emp.id}|${fechaISO}|${fr}`];
      const rg = asistRango(v);
      const ajuste = asistAjuste(v);
      if (!rg && !ajuste) continue;
      const horas = rg ? r2(horasEntre(rg.desde, rg.hasta)) : 0;
      out.push({ fr, desde: rg ? rg.desde : "", hasta: rg ? rg.hasta : "",
                 horas, ajuste, total: r2(horas + ajuste) });
    }
    return out;
  }

  /** Recorre el período y arma los tres acumuladores, sin superposición. */
  function desviosPeriodo(emp, desde, hasta) {
    const rango = rangoAsistencia(emp, desde, hasta);
    const nf = franjasEmp(emp);
    const faltas = [], conRango = [];
    let hsMas = 0, hsMenos = 0, yaPorReemp = 0;
    /* Reparte horas firmadas al acumulador que corresponde. Nunca se netean
       entre sí: +3 y −2 el mismo día son "3 de más" y "2 de menos", dos
       sugerencias distintas, no "+1". */
    const repartir = (hs) => { if (hs > 0) hsMas += hs; else if (hs < 0) hsMenos += -hs; };

    for (let d = new Date(rango.desde); d.getTime() <= rango.hasta.getTime(); d = addDias(d, 1)) {
      const fiDom = isoDate(d);
      if (d.getDay() === 0) {
        // Domingo: sin obligación. Suman enteras las horas del horario cargado
        // y también las que se hayan puesto a mano.
        for (const t of turnosDomingo(emp, fiDom)) {
          conRango.push({ fecha: fiDom, fr: t.fr, extra: true, domingo: true, estado: 1,
                          rango: t.desde ? { desde: t.desde, hasta: t.hasta } : null,
                          base: 0, horas: t.horas, desvio: t.horas, ajuste: t.ajuste, total: t.total });
          repartir(t.horas);
          repartir(t.ajuste);
        }
        continue;
      }
      const fi = fiDom;
      if (enVacaciones(emp.id, fi)) continue;          // de vacaciones: ni falta ni horas
      const masAntes = hsMas;
      for (let fr = 1; fr <= nf; fr++) {
        const t = turnoDelDia(emp, fi, fr);
        if (!t.estado) { const fa = faltaDe(emp, fi, fr, t); if (fa) faltas.push(fa); continue; }
        const midePorRango = !!t.rango && t.comparable;
        if (!midePorRango && !t.ajuste) continue;
        conRango.push({ fecha: fi, fr, ...t });
        if (midePorRango) repartir(t.desvio);
        repartir(t.ajuste);
      }
      /* Turno extra del día: suma entero como horas de más. Se le suman las
         horas a mano que pudieran haber quedado en esa franja 2 (pasa si al
         empleado le sacaron el segundo turno de la ficha después de cargarlas:
         no se pierden, siguen contando). */
      const ex  = turnoExtraDelDia(emp, fi);
      const aj2 = nf === 1 ? asistAjuste(asist[`${emp.id}|${fi}|2`]) : 0;
      if (ex || aj2) {
        const hEx = ex ? ex.horas : 0;
        conRango.push({ fecha: fi, fr: 2, extra: true, estado: 1, rango: ex || null, base: 0,
                        horas: hEx, desvio: hEx, ajuste: aj2, total: r2(hEx + aj2) });
        hsMas += hEx;
        repartir(aj2);
      }
      /* Si ese día CUBRIÓ a alguien, esas horas ya se le pagan solas como
         extra (Registros). Lo de más cargado en la planilla ese día se
         descuenta hasta esas horas, para no sugerirlas de nuevo. */
      const hR = horasReempDia(emp.id, fi);
      if (hR > 0) { const ded = Math.min(hsMas - masAntes, hR); if (ded > 0) { hsMas -= ded; yaPorReemp += ded; } }
    }
    return { faltas, conRango, hsMas: r2(hsMas), hsMenos: r2(hsMenos), yaPorReemp: r2(yaPorReemp) };
  }

  /**
   * Días que REALMENTE cuentan para asistencia dentro de un período.
   * Recorta por tres lados, porque contar de más termina en un descuento
   * de plata que no corresponde:
   *   - no antes de la fecha de ingreso del empleado
   *   - no después de su fecha de cierre (si está dado de baja)
   *   - NUNCA después de hoy: un día que no pasó no puede ser una falta
   */
  function rangoAsistencia(emp, desde, hasta) {
    const hoy0 = new Date(HOY.getFullYear(), HOY.getMonth(), HOY.getDate());
    let d0 = new Date(desde), d1 = new Date(hasta);
    if (emp.ingreso) {
      const ing = new Date(emp.ingreso + "T00:00:00");
      if (!isNaN(ing) && ing.getTime() > d0.getTime()) d0 = ing;
    }
    if (+emp.activo === 0 && emp.fechaCierre) {
      const fc = new Date(emp.fechaCierre + "T00:00:00");
      if (!isNaN(fc) && fc.getTime() < d1.getTime()) d1 = fc;
    }
    if (hoy0.getTime() < d1.getTime()) d1 = hoy0;
    return { desde: d0, hasta: d1 };
  }
  const cuentaDia = (rango, d) => d.getTime() >= rango.desde.getTime() && d.getTime() <= rango.hasta.getTime();

  // Cuenta turnos presentes/total entre dos fechas (lun a sáb), usando el default del perfil
  function resumenAsistencia(emp, desde, hasta) {
    if (!emp.enAsistencia) return null;
    const rango = rangoAsistencia(emp, desde, hasta);
    const nf = franjasEmp(emp);
    /* Un franco DENTRO del cupo no es un turno que tenía que venir: no suma al
       total ni es ausencia, se cuenta aparte. El que se pasa del cupo sí es
       ausencia (y se descuenta). */
    let presentes = 0, total = 0, francos = 0, vac = 0, fer = 0;
    for (let d = new Date(rango.desde); d.getTime() <= rango.hasta.getTime(); d = addDias(d, 1)) {
      if (d.getDay() === 0) continue;            // domingos no cuentan
      const fi = isoDate(d);
      if (enVacaciones(emp.id, fi)) { vac++; continue; }   // de vacaciones: no tenía que venir
      // Feriado: no tenía que venir (se cuenta aparte). Lo que sí vino, cuenta.
      const diaFer = esFeriado(fi);
      let vinoFer = false;
      for (let fr = 1; fr <= nf; fr++) {
        const t = turnoDelDia(emp, fi, fr);
        if (diaFer && !t.estado && !t.franco) continue;
        if (diaFer && t.estado) vinoFer = true;
        if (t.franco && !faltaDe(emp, fi, fr, t)) { francos++; continue; }
        total++;
        if (t.estado) presentes++;
      }
      if (diaFer && !vinoFer) fer++;
    }
    const dv = desviosPeriodo(emp, desde, hasta);
    return { presentes, total, ausencias: total - presentes, francos, vac, fer, hsMas: dv.hsMas, hsMenos: dv.hsMenos };
  }
  function asistBadge(res, detKey) {
    if (!res || !res.total) return "";
    const hayDesvio = res.hsMas > 0 || res.hsMenos > 0;
    const cls = res.ausencias > 0 ? "bo" : (hayDesvio ? "bb" : "bg");
    const aus = (res.ausencias > 0 ? ` · ${res.ausencias} aus.` : "")
              + (res.francos > 0 ? ` · ${res.francos} franco${res.francos === 1 ? "" : "s"}` : "")
              + (res.vac > 0 ? ` · ${res.vac} día${res.vac === 1 ? "" : "s"} de vac.` : "")
              + (res.fer > 0 ? ` · ${res.fer} feriado${res.fer === 1 ? "" : "s"}` : "");
    const dsv = res.hsMas > 0 && res.hsMenos > 0 ? ` · +${res.hsMas}/−${res.hsMenos} hs`
              : res.hsMas   > 0 ? ` · +${res.hsMas} hs`
              : res.hsMenos > 0 ? ` · −${res.hsMenos} hs` : "";
    const abierto = detOpen.has(detKey);
    return ` <button class="badge ${cls} asist-btn" data-det="${detKey}">${res.presentes}/${res.total} turnos${aus}${dsv} ${abierto ? "▴" : "▾"}</button>`;
  }

  // Detalle de turnos abiertos (por vista+empleado)
  const detOpen = new Set();

  // Horas que dura un turno (franja). Si no hay horario cargado, se reparte lo pactado.
  function horasTurno(emp, fr) {
    const h = fr === 1 ? horasEntre(emp.horaDesde, emp.horaHasta) : horasEntre(emp.horaDesde2, emp.horaHasta2);
    if (h > 0) return h;
    if (emp.tipo === "semanal") return emp.horasPactadas / DIAS_LABORALES;
    return emp.horasPactadas / (DIAS_LABORALES * SEMANAS_MES);
  }

  // Días con sus semáforos + lista de faltas del período.
  // Cada punto es un botón: se toca y cambia presente/ausente.
  function detalleTurnos(emp, desde, hasta) {
    const nf = franjasEmp(emp);
    const faltas = [];
    const rango = rangoAsistencia(emp, desde, hasta);
    let html = `<div class="det-dias">`;
    for (let d = new Date(desde); d.getTime() <= hasta.getTime(); d = addDias(d, 1)) {
      const fi = isoDate(d);
      // Domingo: día sin obligación. No hay presente/ausente ni falta posible;
      // si trabajó, se cargó un horario y se muestra en azul con sus horas.
      if (d.getDay() === 0) {
        const doms = turnosDomingo(emp, fi);
        const hsDom = r2(doms.reduce((s, t) => s + t.total, 0));
        const tipDom = doms.length
          ? doms.map(t => [t.desde ? `${t.desde}–${t.hasta} · ${t.horas} hs` : "",
                           t.ajuste ? `${t.ajuste > 0 ? "+" : ""}${t.ajuste} hs a mano` : ""]
                          .filter(Boolean).join(" · ")).join("\n")
            + "\n(domingo: todas de más) — tocá para editar"
          : "Domingo — sin turno pactado. Tocá para cargar horas trabajadas";
        html += `<div class="det-dia dom${doms.length ? " mas" : ""}">
          <span class="det-f">D ${String(d.getDate()).padStart(2, "0")}</span>
          <span class="det-dots">${doms.length
            ? `<button type="button" class="ddot ex" data-horario="${emp.id}|${fi}" title="${tipDom}"></button>`
            : `<span class="ddot off"></span>`}</span>
          <button type="button" class="det-h${doms.length ? " on" : ""}" data-horario="${emp.id}|${fi}" title="${tipDom}">${doms.length ? (hsDom > 0 ? "+" : "") + hsDom : "🕐"}</button>
        </div>`;
        continue;
      }
      // Vacaciones: no tenía que venir (no es falta ni tiene horas)
      if (enVacaciones(emp.id, fi)) {
        html += `<div class="det-dia vac" title="De vacaciones">
          <span class="det-f">${["D","L","M","X","J","V","S"][d.getDay()]} ${String(d.getDate()).padStart(2, "0")}</span>
          <span class="det-dots"><span class="ddot-vac">🏖</span></span><span class="det-h off">vac.</span></div>`;
        continue;
      }
      // Los días fuera de rango se DIBUJAN igual (podés adelantar una falta),
      // pero no se cuentan como ausencia ni se descuentan.
      const cuenta = cuentaDia(rango, d);
      const motivo = !cuenta
        ? (d.getTime() > rango.hasta.getTime() ? "Todavía no pasó — no cuenta como falta"
                                               : "Fuera del período del empleado — no cuenta")
        : "";
      let dots = "", marca = "", netDesvio = 0, hayCarga = false;
      const lineasHorario = [];
      for (let fr = 1; fr <= nf; fr++) {
        const t = turnoDelDia(emp, fi, fr);
        if (!t.estado && cuenta) { const fa = faltaDe(emp, fi, fr, t); if (fa) faltas.push(fa); }
        const pedazos = [];
        if (t.rango) pedazos.push(`${t.rango.desde}–${t.rango.hasta} · ${r2(t.horas)} hs${t.desvio ? ` (${t.desvio > 0 ? "+" : ""}${t.desvio})` : ""}`);
        if (t.ajuste) pedazos.push(`${t.ajuste > 0 ? "+" : ""}${t.ajuste} hs a mano`);
        const exF = t.franco ? excesoFranco(emp, fi, fr) : 0;
        const detalle = pedazos.length ? pedazos.join(" · ")
          : t.estado ? "Vino"
          : t.franco ? (asistFerId(asist[`${emp.id}|${fi}|${fr}`]) ? `Franco por feriado trabajado (${ferFrancoTxt(asistFerId(asist[`${emp.id}|${fi}|${fr}`]))})`
            : exF > 0 ? "Franco que se pasa del cupo del mes: cuenta como falta" : "Franco")
          : "Se ausentó";
        if (t.rango || t.ajuste) {
          hayCarga = true;
          netDesvio += t.total;
          lineasHorario.push(`${nf === 2 ? (fr === 1 ? "Mañana " : "Tarde ") : ""}${detalle}`);
          if (t.total) marca = t.total > 0 ? " mas" : " menos";
          else if (!marca) marca = " propio";
        }
        const ferNo = !t.estado && !t.franco && esFeriado(fi);     // feriado sin venir: gris, no es falta
        dots += `<button type="button" class="ddot ${t.estado ? "v" : (t.franco ? (exF > 0 ? "f fx" : "f") : ferNo ? "fer" : "r")}${t.rango || t.ajuste ? " conh" : ""}" data-mark="${emp.id}|${fi}|${fr}"
          title="${motivo || ((ferNo ? `Feriado (${esc(feriadoDe(fi).nombre)}): no vino, no es falta` : detalle) + (nf === 2 ? " · franja " + fr : "") + " — tocá para cambiar")}"
          aria-label="${fi} ${t.estado ? "presente" : (t.franco ? "franco" : "ausente")}"></button>`;
      }
      // Turno EXTRA del día (fuera del pactado): punto azul aparte.
      // Cuenta entero como horas de más.
      const ex = turnoExtraDelDia(emp, fi);
      if (ex) {
        hayCarga = true;
        netDesvio += ex.horas;
        marca = " mas";
        lineasHorario.push(`Turno extra ${ex.desde}–${ex.hasta} · ${ex.horas} hs`);
        dots += `<button type="button" class="ddot ex" data-horario="${emp.id}|${fi}"
          title="Turno extra ${ex.desde}–${ex.hasta} · ${ex.horas} hs fuera del pactado — tocá para editar"
          aria-label="${fi} turno extra"></button>`;
      }
      // El reloj muestra lo cargado ese día: chip con el desvío neto (horario
      // propio + horas a mano) y el detalle al pasar el mouse. Sin nada
      // cargado, sigue siendo el 🕐 para cargar.
      netDesvio = r2(netDesvio);
      const chip = !hayCarga ? "🕐" : (netDesvio !== 0 ? (netDesvio > 0 ? "+" : "") + netDesvio : "✓");
      const tipReloj = hayCarga
        ? lineasHorario.join("\n") + "\n— tocá para editar"
        : "Cargar horas a mano (+3 / −2) o el horario que realmente hizo";
      html += `<div class="det-dia${cuenta ? "" : " fuera"}${marca}"${motivo ? ` title="${motivo}"` : ""}>
        <span class="det-f">${["D","L","M","X","J","V","S"][d.getDay()]} ${String(d.getDate()).padStart(2,"0")}${esFeriado(fi) ? ` <span class="det-fer" title="${esc(feriadoDe(fi).nombre)}">🎉</span>` : ""}</span>
        <span class="det-dots">${dots}</span>
        <button type="button" class="det-h${hayCarga ? " on" : ""}" data-horario="${emp.id}|${fi}" title="${esc(tipReloj)}">${chip}</button>
      </div>`;
    }
    html += `</div>`;
    return { html, faltas };
  }

  /* Cambia presente/ausente. Se actualiza la pantalla al instante y se
     guarda en segundo plano; si el servidor rechaza, se revierte. */
  /* Ciclo del puntito al tocarlo. Quien tiene cupo de francos pasa por tres
     estados: vino → se ausentó → franco → vino. Quien no tiene, por dos, como
     siempre. Un franco que quedó marcado de antes (y ya no tiene cupo) vuelve a
     "vino". El domingo no hay franco: nadie tiene obligación ese día. */
  function siguienteEstado(emp, v, fechaISO) {
    const actual = asistFranco(v) ? "franco" : (asistEstado(v, emp.asistDefault) ? "vino" : "ausente");
    // Franco solo si todavía entra en el cupo del mes (no se puede pasar)
    const dF = new Date(fechaISO + "T00:00:00");
    const fm = francosDelMes(emp, dF.getFullYear(), dF.getMonth());
    // Entra en el cupo de su ficha, o lo cubre un feriado trabajado antes de ese día
    const conFranco = dF.getDay() !== 0 && ((fm.cupo > 0 && fm.usado + francosPorFranja(emp) <= fm.cupo + 1e-9) || !!ferElegir(emp, fechaISO));
    if (actual === "vino") return "ausente";
    if (actual === "ausente") return conFranco ? "franco" : "vino";
    return "vino";
  }

  async function toggleAsistencia(empId, fecha, franja) {
    const emp = empleados.find(e => e.id === empId);
    if (!emp) return;
    const key = `${empId}|${fecha}|${franja}`;
    const previo = asist[key];
    const sig = siguienteEstado(emp, previo, fecha);
    // Cambiar el semáforo borra el horario propio y las horas a mano,
    // igual que hace el servidor.
    asist[key] = sig === "franco" ? [0, "", "", 0, 1] : (sig === "vino" ? 1 : 0);
    render();                                   // recalcula badge, faltas, montos y totales
    const r = await api("marcar_asistencia", { empId, fecha, franja, estado: sig === "vino" ? 1 : 0,
                                               desde: "", hasta: "", ajuste: 0, franco: sig === "franco" ? 1 : 0 });
    if (!r || r.error) {
      if (previo === undefined) delete asist[key]; else asist[key] = previo;
      render();
      const mot = { cupo_francos: "no le quedan francos este mes", de_vacaciones: "ese día está de vacaciones",
        cubre_ese_dia: "ese día cubre a otra persona (cambialo en Registros)", franco_domingo: "el domingo no hace falta franco" };
      toast("No se pudo guardar la asistencia" + (r && mot[r.error] ? ": " + mot[r.error] : r && r.detalle ? ": " + r.detalle : "."), true);
      return;
    }
    // Si el franco salió de un feriado trabajado, queda marcado así
    if (sig === "franco" && +r.ferId > 0) {
      asist[key] = [0, "", "", 0, 1, +r.ferId]; render();
      toast(`Franco marcado. Ya usó los de su ficha este mes: sale de ${ferFrancoTxt(r.ferId)}.`);
    }
    // Si dejó de ser franco, su reemplazo se borró en el servidor: se relee
    if (asistFranco(previo) && sig !== "franco") { await cargar(); render(); }
  }

  /* Guarda lo cargado en un turno: el horario realmente cumplido y/o las horas
     puestas a mano. Rango vacío y ajuste 0 = vuelve a "hizo su turno normal".
     Cargar cualquiera de los dos marca presente.
     El guardado REEMPLAZA el día entero, así que el ajuste va SIEMPRE explícito:
     quien no quiera tocarlo tiene que mandar el que ya estaba. */
  async function guardarHorario(empId, fecha, franja, desde, hasta, ajuste) {
    const key = `${empId}|${fecha}|${franja}`;
    const previo = asist[key];
    const limpiar = !desde || !hasta;
    const aj = r2(ajuste || 0);
    asist[key] = (limpiar && !aj) ? 1 : [1, limpiar ? "" : desde, limpiar ? "" : hasta, aj];
    render();
    const r = await api("marcar_asistencia", { empId, fecha, franja, estado: 1,
                                               desde: limpiar ? "" : desde, hasta: limpiar ? "" : hasta,
                                               ajuste: aj });
    if (!r || r.error) {
      if (previo === undefined) delete asist[key]; else asist[key] = previo;
      render();
      toast("No se pudo guardar: " + ((r && r.error) === "ajuste_fuera_rango"
        ? "las horas a mano tienen que estar entre −24 y +24." : "revisá los datos."), true);
      return false;
    }
    return true;
  }

  // Plata que representan las faltas (horas del turno x valor hora del período)
  function montoFaltas(emp, faltas, valorHora) {
    return horasDeFaltas(emp, faltas) * valorHora;
  }

  /* ============================================================
     SUGERENCIAS CON MEMORIA
     La app recuerda cuánto se aplicó (o descartó) de cada sugerencia,
     por empleado, período y tipo. Con eso:
       - aplicada y sin cambios  -> "ya aplicado ✓" con Deshacer
       - aparecieron faltas/horas nuevas -> ofrece SOLO la diferencia
       - ahora hay MENOS que lo aplicado -> avisa y ofrece devolver
       - "No" descarta ese ítem, no los tres; con Reactivar
     El período identifica el mes ('aaaa-mes') o la semana (lunes ISO).
     ============================================================ */
  const sugKey = (scope, empId, periodo, tipo) => `${scope}|${empId}|${periodo}|${tipo}`;

  /* DEBE DEL MES ANTERIOR: si en el mes anterior los adelantos superaron lo
     que le tocaba en mano, esa diferencia se puede descontar en este mes (con
     un toque, nunca sola). Queda anotado como una sugerencia más ('debe'):
     aplicada (monto) o descartada. */
  function debeAnterior(emp, anio, mes) {
    const d = new Date(anio, mes - 1, 1), a = d.getFullYear(), m = d.getMonth();
    if (emp.tipo === "libre" || tipoEn(emp, isoDate(new Date(a, m + 1, 0))) === "semanal") return null;   // el acuerdo con que cerró ese mes
    const q = cuadroMes(emp, a, m);
    const monto = Math.round(+q.debe || 0);
    if (!(monto > 0)) return null;
    return { monto, anio: a, mes: m, st: sugMap[sugKey("m", emp.id, `${anio}-${mes}`, "debe")] || null };
  }
  function debeTagHTML(emp, anio, mes) {
    const d = debeAnterior(emp, anio, mes);
    if (!d) return "";
    if (d.st && d.st.descartado) return ` <button type="button" class="badge bgr" data-debedes="${emp.id}" title="Se decidió no descontarlo. Tocá para volver a verlo.">debe de ${MESES[d.mes]} · no se descuenta</button>`;
    if (d.st) return ` <button type="button" class="badge bg" data-debedes="${emp.id}" title="Ya sumado a Descuentos de este mes. Tocá para deshacerlo.">✓ descontado el debe de ${MESES[d.mes]} (${ars(d.st.monto)})</button>`;
    return ` <button type="button" class="badge bo" data-debe="${emp.id}" title="En ${MESES[d.mes]} recibió en adelantos ${ars(d.monto)} más de lo que le tocaba en mano. Tocá para descontarlo de este mes.">⚠ debe ${ars(d.monto)} de ${MESES[d.mes]} · descontar</button>`;
  }
  async function saveSug(scope, empId, periodo, tipo, rec) {
    sugMap[sugKey(scope, empId, periodo, tipo)] = rec;
    const r = await api("save_sug", { scope, empId, periodo, tipo, ...rec });
    if (!r || r.error) toast("No se pudo guardar el estado de la sugerencia.", true);
  }
  async function delSug(scope, empId, periodo, tipo) {
    delete sugMap[sugKey(scope, empId, periodo, tipo)];
    const r = await api("delete_sug", { scope, empId, periodo, tipo });
    if (!r || r.error) toast("No se pudo guardar el estado de la sugerencia.", true);
  }

  /* Arma el bloque HTML de UNA sugerencia según su estado guardado.
     q = { tipo, cant (horas actuales), n (turnos), esExtra, titulo, tituloNuevo } */
  function sugBloqueHTML(q, st, valorHora, scope, empId) {
    const eps = 0.005;
    const btn = (p, cls, texto) =>
      `<button class="${cls} sug-btn" data-p="${esc(JSON.stringify(p))}" style="padding:5px 12px;min-height:28px">${texto}</button>`;
    // Lo que hace cada acción con la plata lo resuelve el handler del scope;
    // acá solo se describen los deltas.
    const base = { t: q.tipo, e: empId };

    // ---- Sin registro guardado: sugerencia completa ----
    if (!st) {
      if (q.cant <= eps) return "";
      const monto = Math.round(q.cant * valorHora);
      const dh = q.esExtra ? q.cant : 0;
      return `<div class="det-sug${q.esExtra ? " mas" : ""}">
        <span>${q.titulo(q.n, q.cant, monto)}</span>
        ${btn({ ...base, a: "aplicar", c: q.cant, n: q.n, dm: q.esExtra ? 0 : monto, dh }, "btn-primary",
              q.esExtra ? `Sí, sumar ${q.cant} hs` : `Sí, descontar ${ars(monto)}`)}
        ${btn({ ...base, a: "descartar", c: q.cant, n: q.n }, "btn-sec", "No")}
      </div>`;
    }

    const stCant = +st.cant || 0, stMonto = +st.monto || 0;
    const delta = r2(q.cant - stCant);

    // ---- Descartada ----
    if (+st.descartado) {
      if (delta > eps) {
        // apareció algo nuevo después del descarte: se ofrece solo eso
        const monto = Math.round(delta * valorHora);
        return `<div class="det-sug${q.esExtra ? " mas" : ""}">
          <span>${q.tituloNuevo(q.n - (+st.n || 0), delta, monto)} <span class="det-nota">(lo anterior lo descartaste)</span></span>
          ${btn({ ...base, a: "aplicar", c: q.cant, n: q.n, dm: q.esExtra ? 0 : monto, dh: q.esExtra ? delta : 0 }, "btn-primary",
                q.esExtra ? `Sí, sumar ${delta} hs` : `Sí, descontar ${ars(monto)}`)}
          ${btn({ ...base, a: "descartar", c: q.cant, n: q.n }, "btn-sec", "No")}
        </div>`;
      }
      return `<div class="det-sug mut"><span>Descartaste la sugerencia de ${q.nombre}.</span>
        ${btn({ ...base, a: "reactivar" }, "btn-sec", "Reactivar")}</div>`;
    }

    // ---- Aplicada, sin cambios ----
    if (Math.abs(delta) <= eps) {
      const det = q.esExtra ? `${stCant} hs sumadas a Hs extra` : `${q.detAplicado(st)} = ${ars(stMonto)} descontados`;
      return `<div class="det-sug ok"><span>✓ ${q.nombre[0].toUpperCase() + q.nombre.slice(1)} ya aplicado: ${det}.</span>
        ${btn({ ...base, a: "deshacer" }, "btn-sec", "Deshacer")}</div>`;
    }

    // ---- Aplicada y apareció MÁS: ofrecer la diferencia ----
    if (delta > eps) {
      const monto = Math.round(delta * valorHora);
      return `<div class="det-sug${q.esExtra ? " mas" : ""}">
        <span><span class="det-nota">Ya aplicaste ${q.esExtra ? `${stCant} hs` : ars(stMonto)}.</span>
        ${q.tituloNuevo(q.n - (+st.n || 0), delta, monto)}</span>
        ${btn({ ...base, a: "aplicar", c: q.cant, n: q.n, dm: q.esExtra ? 0 : monto, dh: q.esExtra ? delta : 0 }, "btn-primary",
              q.esExtra ? `Sí, sumar ${delta} hs` : `Sí, descontar ${ars(monto)}`)}
        ${btn({ ...base, a: "descartar", c: q.cant, n: q.n }, "btn-sec", "No")}
      </div>`;
    }

    // ---- Aplicada y ahora hay MENOS (se corrigieron asistencias): devolver ----
    const sobraHs = r2(Math.min(-delta, stCant));
    const devolver = q.esExtra ? 0 : Math.round(stMonto * (stCant > 0 ? sobraHs / stCant : 0));
    return `<div class="det-sug warn">
      <span>Aplicaste por <b>${stCant} hs</b> pero ahora el período tiene <b>${q.cant} hs</b> de ${q.nombre}
      (¿se corrigieron asistencias?).</span>
      ${btn({ ...base, a: "devolver", c: q.cant, n: q.n, dm: devolver, dh: q.esExtra ? sobraHs : 0 }, "btn-primary",
            q.esExtra ? `Restar ${sobraHs} hs` : `Devolver ${ars(devolver)}`)}
      ${btn({ ...base, a: "dejar", c: q.cant, n: q.n }, "btn-sec", "Dejar así")}
    </div>`;
  }

  /* Fila desplegable: los días + hasta TRES sugerencias separadas y con memoria.
     Las tres no se pisan: una falta es el turno entero, y las horas de más
     o de menos salen sólo de días en que vino con horario propio cargado. */
  function filaDetalleHTML(emp, desde, hasta, valorHora, colspan, aplicable, scope, periodo) {
    const det = detalleTurnos(emp, desde, hasta);
    const dv  = desviosPeriodo(emp, desde, hasta);
    const faltasHs = horasDeFaltas(emp, det.faltas);     // respeta francos pasados del cupo

    const tipos = [
      { tipo: "faltas", cant: faltasHs, n: det.faltas.length, esExtra: false, nombre: "faltas",
        titulo: (n, c, m) => `Faltó <b>${n} turno${n === 1 ? "" : "s"}</b> = <b>${ars(m)}</b> · ¿Se lo descontás del neto?`,
        tituloNuevo: (n, c, m) => `Faltó <b>${Math.max(n, 1)} turno${n === 1 ? "" : "s"} más</b> = <b>${ars(m)}</b> · ¿lo descontás también?`,
        detAplicado: (st) => `${st.n} turno${+st.n === 1 ? "" : "s"}` },
      { tipo: "hsmas", cant: dv.hsMas, n: 0, esExtra: true, nombre: "horas de más",
        titulo: (n, c, m) => `Hizo <b>${c} hs de más</b> sobre lo pactado = <b>${ars(m)}</b> · ¿se las sumás a Hs extra?`,
        tituloNuevo: (n, c, m) => `Hizo <b>${c} hs más</b> = <b>${ars(m)}</b> · ¿se las sumás también?`,
        detAplicado: (st) => `${st.cant} hs` },
      { tipo: "hsmenos", cant: dv.hsMenos, n: 0, esExtra: false, nombre: "horas de menos",
        titulo: (n, c, m) => `Hizo <b>${c} hs de menos</b> que lo pactado = <b>${ars(m)}</b> · ¿se las descontás?`,
        tituloNuevo: (n, c, m) => `Hizo <b>${c} hs de menos más</b> = <b>${ars(m)}</b> · ¿las descontás también?`,
        detAplicado: (st) => `${st.cant} hs` },
    ];

    let bloques = "";
    if (!aplicable) {
      // Semanales vistos desde la Liq. mensual: solo informa, se aplica en su pantalla
      for (const q of tipos) {
        if (q.cant > 0.005) bloques += `<div class="det-sug"><span>${q.titulo(q.n, q.cant, Math.round(q.cant * valorHora))}
          <span class="det-nota">· se aplica desde la <b>Liq. semanal</b></span></span></div>`;
      }
    } else if (valorHora <= 0 && (faltasHs > 0.005 || dv.hsMenos > 0.005)) {
      // Sin acuerdo cargado no hay valor hora: no se puede poner plata
      bloques += `<div class="det-sug warn"><span>Cargá el <b>Acuerdo del mes</b> para poder calcular descuentos y extras en pesos.</span></div>`;
    } else {
      for (const q of tipos) {
        bloques += sugBloqueHTML(q, sugMap[sugKey(scope, emp.id, periodo, q.tipo)], valorHora, scope, emp.id);
      }
    }
    if (dv.yaPorReemp > 0) bloques += `<div class="det-sug"><span>🔁 <b>${fmtHoras(dv.yaPorReemp)} hs</b> de más de la planilla son de días en que <b>cubrió a alguien</b>: ya se le pagan como extra (se tildó en Registros), no se sugieren de nuevo.</span></div>`;
    if (!bloques) bloques = `<div class="det-sug ok"><span>Sin ausencias ni desvíos de horario en el período ✔</span></div>`;
    return `<tr class="det-row"><td colspan="${colspan}">${det.html}${bloques}</td></tr>`;
  }

  /* Ejecuta una acción de sugerencia. ctx aísla lo único que difiere entre
     mensual y semanal: dónde viven los movimientos y cómo se guardan.
     ctx = { scope, periodo, getMov(empId), setMov(empId, patch) -> Promise } */
  async function accionSug(ctx, p) {
    const { scope, periodo } = ctx;
    const st = sugMap[sugKey(scope, p.e, periodo, p.t)];
    const m = ctx.getMov(p.e);
    const esExtra = p.t === "hsmas";

    if (p.a === "aplicar") {
      await ctx.setMov(p.e, esExtra
        ? { extra:      r2((+m.extra || 0) + (p.dh || 0)) }
        : { descuentos: (+m.descuentos || 0) + (p.dm || 0) });
      await saveSug(scope, p.e, periodo, p.t, {
        cant: p.c, n: p.n || 0,
        monto: (st ? +st.monto || 0 : 0) + (p.dm || 0),
        descartado: 0,                       // aplicar "despierta" un ítem descartado
      });
      toast(esExtra ? `Sumadas ${p.dh} hs a Hs extra.` : `Descuento aplicado: ${ars(p.dm)}.`);
    } else if (p.a === "descartar") {
      // "No": este ítem queda cubierto hasta acá, sin plata. No toca los otros dos.
      await saveSug(scope, p.e, periodo, p.t, {
        cant: p.c, n: p.n || 0,
        monto: st ? +st.monto || 0 : 0,
        descartado: st ? +st.descartado || 0 : 1,
      });
      toast("Sugerencia descartada. Si aparece algo nuevo, te vuelve a avisar.");
    } else if (p.a === "deshacer") {
      if (!st) return;
      await ctx.setMov(p.e, esExtra
        ? { extra:      r2(Math.max(0, (+m.extra || 0) - (+st.cant || 0))) }
        : { descuentos: Math.max(0, (+m.descuentos || 0) - (+st.monto || 0)) });
      await delSug(scope, p.e, periodo, p.t);
      toast(esExtra ? "Horas extra revertidas." : `Descuento revertido: ${ars(+st.monto || 0)}.`);
    } else if (p.a === "devolver") {
      if (!st) return;
      await ctx.setMov(p.e, esExtra
        ? { extra:      r2(Math.max(0, (+m.extra || 0) - (p.dh || 0))) }
        : { descuentos: Math.max(0, (+m.descuentos || 0) - (p.dm || 0)) });
      await saveSug(scope, p.e, periodo, p.t, {
        cant: p.c, n: p.n || 0,
        monto: Math.max(0, (+st.monto || 0) - (p.dm || 0)),
        descartado: 0,
      });
      toast(esExtra ? `Restadas ${p.dh} hs de Hs extra.` : `Devuelto al neto: ${ars(p.dm)}.`);
    } else if (p.a === "dejar") {
      if (!st) return;
      await saveSug(scope, p.e, periodo, p.t, { cant: p.c, n: p.n || 0, monto: +st.monto || 0, descartado: +st.descartado || 0 });
      toast("Listo, queda como está.");
    } else if (p.a === "reactivar") {
      await delSug(scope, p.e, periodo, p.t);
      toast("Sugerencia reactivada.");
    }
  }

  // Wiring común de los detalles (toggle del badge + acciones de sugerencia)
  function wireDetalles(rerender, ctx) {
    content().querySelectorAll(".asist-btn").forEach(b => {
      b.onclick = () => {
        const kk = b.dataset.det;
        detOpen.has(kk) ? detOpen.delete(kk) : detOpen.add(kk);
        rerender();
      };
    });
    content().querySelectorAll(".sug-btn").forEach(b => {
      b.onclick = async () => {
        b.disabled = true;                   // evita el doble click mientras guarda
        try { await accionSug(ctx, JSON.parse(b.dataset.p)); }
        catch (e) { /* no se guardó: ya se avisó y se volvió atrás */ }
        rerender();                          // el panel queda abierto mostrando el estado nuevo
      };
    });
    // Puntitos del calendario: marcar / desmarcar
    content().querySelectorAll("[data-mark]").forEach(b => {
      b.onclick = () => {
        const [e, fecha, fr] = b.dataset.mark.split("|");
        toggleAsistencia(+e, fecha, +fr);
      };
    });
    // Botón del reloj: cargar el horario realmente cumplido
    content().querySelectorAll("[data-horario]").forEach(b => {
      b.onclick = () => {
        const [e, fecha] = b.dataset.horario.split("|");
        abrirModalHorario(+e, fecha);
      };
    });
  }

  /* PAGADO por defecto: una semana ya empezada se considera pagada salvo
     que se destilde a propósito (el destilde queda guardado y manda).
     Las semanas FUTURAS no: nada se paga por adelantado solo. */
  function pagadaSem(lunes, m) {
    if (m && m.pagado != null) return !!m.pagado;
    return lunes.getTime() <= HOY.getTime();
  }

  /* Las semanas de un empleado que tocan un mes, una por una. Es la ÚNICA
     cuenta semana a semana de la app: la liquidación mensual las suma y el
     detalle del Resumen las muestra, así nunca pueden decir cosas distintas.
     Una semana que cruza de mes se reparte por días: la parte que cae en
     este mes es 'p' (días del mes / 6). */
  /* SEMANA PARCIAL (semanales): cuántos días de lun a sáb le corresponden según
     su ingreso y su baja (6 = la semana entera). Con anio/mes, solo los de ese
     mes. Rige desde PROP_DESDE, igual que el proporcional de los mensuales: lo
     ya pagado antes no se recalcula. */
  function diasSemanaEmp(emp, lunes, anio, mes) {
    const viejo = lunes.getFullYear() * 12 + lunes.getMonth() < PROP_DESDE;
    const ing = viejo ? "" : (emp.ingreso || "");
    const fin = !viejo && +emp.activo === 0 && emp.fechaCierre ? emp.fechaCierre : "";
    // Los días de antes del mes de arranque no (la semana que cruza a ese mes: ver antesDelInicioSemana)
    const arranque = tieneInicio(emp) ? isoDate(new Date(emp.vigAnio, emp.vigMes, 1)) : "";
    let n = 0;
    for (let i = 0; i < DIAS_LABORALES; i++) {
      const d = addDias(lunes, i), fi = isoDate(d);
      if (anio != null && (d.getFullYear() !== anio || d.getMonth() !== mes)) continue;
      if ((ing && fi < ing) || (fin && fi > fin) || fi < arranque) continue;
      n++;
    }
    return n;
  }
  // ¿La semana se le liquida? (después del cierre no; antes del acuerdo no; ningún día trabajado, no)
  const aplicaSemana = (emp, lunes) => empCuentaSemana(emp, lunes) && !antesDelInicioSemana(emp, lunes) && diasSemanaEmp(emp, lunes) > 0;

  function semanasDelMesEmp(emp, anio, mes) {
    return semanasDelMes(anio, mes).map(s => {
      const crudo = movSem[ks(emp.id, isoDate(s.lunes))];
      const m = crudo || { extra: 0, adelantos: 0, descuentos: 0 };
      const pagada = pagadaSem(s.lunes, crudo);       // default: semana ya empezada
      const aplica = aplicaSemana(emp, s.lunes);       // ni después del cierre, ni antes del acuerdo/ingreso
      const monto = valorBaseSemana(emp, s.lunes);      // lo acordado por semana entera
      const he = horasEfectivas(emp, s.lunes.getFullYear(), s.lunes.getMonth());
      const vh = he > 0 ? monto / he : 0;
      /* Semana parcial (entró o se fue a mitad de semana): se paga por los días
         que le tocan (fSem). 'p' = qué parte de ESA semana cae en este mes. */
      const dSem = diasSemanaEmp(emp, s.lunes), dMes = diasSemanaEmp(emp, s.lunes, anio, mes);
      const fSem = dSem / DIAS_LABORALES;
      const p = dSem > 0 ? dMes / dSem : 0;
      const plus = plusDeSemana(emp, s.lunes, crudo, monto * fSem);
      const adelantos = (m.adelantos || 0) + sumaMontos(adelRegSem(emp.id, isoDate(s.lunes)));   // a mano + registrados
      const [rIni, rFin] = tramoEtapa(emp, isoDate(s.lunes), isoDate(addDias(s.lunes, 6)));   // la semana, acotada a la etapa
      const hsReemp = horasReempRango(emp.id, rIni, rFin);   // cubrió a alguien esa semana
      const hsReg = sumaHoras(extraRegSem(emp, isoDate(s.lunes)));   // horas extra registradas
      /* Feriado trabajado: la semana lo paga entero; en la cuenta del mes va
         SOLO al mes del feriado (no se reparte por días como lo demás). */
      const ini = isoDate(s.lunes), fin = isoDate(addDias(s.lunes, 6));
      const iniMes = isoDate(new Date(anio, mes, 1)), finMes = isoDate(new Date(anio, mes + 1, 0));
      const hsFer = horasFerRango(emp.id, rIni, rFin);
      const hsFerMes = horasFerRango(emp.id, rIni > iniMes ? rIni : iniMes, rFin < finMes ? rFin : finMes);
      return { lunes: s.lunes, diasEnMes: s.diasEnMes, p, fSem, dSem, pagada, aplica, cuenta: pagada && aplica,
               monto, vh, extra: m.extra || 0, hsReg, hsReemp, hsFer, hsFerMes, adelantos, descuentos: m.descuentos || 0, plus,
               netoSemana: monto * fSem + ((m.extra || 0) + hsReg + hsReemp + hsFer) * vh + plus.monto - adelantos - (m.descuentos || 0),
               aporteMes: (monto * fSem + ((m.extra || 0) + hsReg + hsReemp) * vh + plus.monto - adelantos - (m.descuentos || 0)) * p + hsFerMes * vh };
    });
  }

  function costoMensualSemanal(emp, anio, mes) {
    let horasMes=0,pagoBase=0,hsExtra=0,hsReg=0,hsReemp=0,pagoExtra=0,adelantos=0,descuentos=0,valorHora=0,hsFer=0,pagoFer=0;
    let plusMonto = 0, plusPct = 0;
    for (const s of semanasDelMesEmp(emp, anio, mes)) {
      if (!s.cuenta) continue;
      valorHora = s.vh;
      // horas efectivas × valor hora efectivo = el monto de la semana, exacto
      horasMes += horasEfectivas(emp, s.lunes.getFullYear(), s.lunes.getMonth()) * s.fSem * s.p;
      pagoBase += s.monto * s.fSem * s.p;               // lo acordado por la semana (aunque no tenga horas cargadas)
      hsExtra += s.extra * s.p;
      hsReg += s.hsReg * s.p;
      hsReemp += s.hsReemp * s.p;
      pagoExtra += (s.extra + s.hsReg + s.hsReemp) * s.vh * s.p;
      hsFer += s.hsFerMes;
      pagoFer += s.hsFerMes * s.vh;
      adelantos += s.adelantos * s.p;
      descuentos += s.descuentos * s.p;
      plusMonto += s.plus.monto * s.p;
      if (s.plus.pct) plusPct = s.plus.pct;
    }
    const neto = pagoBase + pagoExtra + plusMonto + pagoFer - adelantos - descuentos;
    // El plus de un semanal se prende/apaga semana a semana (en la Liq. semanal):
    // acá llega ya sumado, prorrateado igual que todo lo demás.
    const plus = plusPct ? { pct: plusPct, off: false, base: null, monto: plusMonto, pendiente: false, semanal: true } : null;
    return { valorHora,horasMes,pagoBase,hsExtra,hsReg:r2(hsReg),hsReemp:r2(hsReemp),pagoExtra,adelantos,descuentos,neto,plus,
             hsFer:r2(hsFer), pagoFer:r2(pagoFer), ferPend:false };
  }
  /* Pagos sueltos de un empleado libre dentro de un mes. */
  function pagosDelMes(empId, anio, mes) {
    const pref = `${anio}-${String(mes + 1).padStart(2, "0")}-`;
    return pagos.filter(p => p.empId === empId && p.fecha.startsWith(pref));
  }
  /* Pagos a gente circunstancial (empId 0, con nombre suelto). No pertenecen
     a ningún empleado, pero son plata que sale igual: se suman aparte en la
     liquidación del mes y en las métricas. La fecha manda para el mes. */
  const esPagoSuelto = (p) => !p.empId;
  function pagosSueltosDelMes(anio, mes) {
    const pref = `${anio}-${String(mes + 1).padStart(2, "0")}-`;
    return pagos.filter(p => esPagoSuelto(p) && p.fecha.startsWith(pref));
  }
  const totalSueltosMes = (anio, mes) =>
    pagosSueltosDelMes(anio, mes).reduce((s, p) => s + p.monto, 0);
  const nombrePago = (p) => p.empId
    ? ((empleados.find(e => e.id === p.empId) || {}).nombre || "—")
    : (p.nombre || "Sin nombre");
  // Turnos de refuerzo dentro de un mes (con horas calculadas)
  function turnosDelMes(empId, anio, mes) {
    const pref = `${anio}-${String(mes + 1).padStart(2, "0")}-`;
    return turnos.filter(t => t.empId === empId && t.fecha.startsWith(pref))
      .map(t => ({ ...t, horas: horasEntre(t.desde, t.hasta) }));
  }

  /* ============================================================
     PROPORCIONAL POR INGRESO O BAJA — mensual y por hora, MES DE 30 DÍAS
     (como los recibos de comercio):
         días   = días corridos trabajados en el mes: desde el ingreso
                  y/o hasta la fecha de baja (“liquidado hasta”), tope 30
         factor = días ÷ 30        → un mes completo es SIEMPRE el sueldo entero
     Entra el 20/9 → 11/30 · se va el 15/9 → 15/30 · entra el 20/10 → 12/30.
     Rige desde PROP_DESDE (el mes que se liquidaba al activarlo): lo ya
     pagado antes no se recalcula. Se apaga en un mes puntual (propOff) si
     el monto proporcional ya se cargó a mano, para no aplicarlo dos veces.
     Los semanales no: se liquidan semana por semana.
     ============================================================ */
  const PROP_DESDE = 2026 * 12 + 8;          // septiembre 2026
  /* MES COMERCIAL DE 30 DÍAS (como los recibos), igual para todos los meses:
       entra el día d  → cobra desde d hasta el 30   (30 − d + 1)
       se va el día d  → cobra hasta d; si es el ÚLTIMO día del mes, hasta el 30
     Febrero: entra el 15 → 16 días; se va el 28 → mes completo. Meses de 31:
     el 31 no suma (entra el 31 → 1 día). Devuelve los días (0 a 30). */
  function dias30(desdeDia, hastaDia, diasDelMes) {
    const ini = Math.min(desdeDia, 30);
    const fin = hastaDia >= diasDelMes ? 30 : Math.min(hastaDia, 30);
    return Math.max(0, fin - ini + 1);
  }
  function proporcionalMes(emp, anio, mes, m) {
    if (emp.tipo !== "mensual" && emp.tipo !== "porhora") return null;
    if (anio * 12 + mes < PROP_DESDE) return null;
    const dm = new Date(anio, mes + 1, 0).getDate();
    let desde = 1, hasta = dm, motivo = [];
    const ing = emp.ingreso ? new Date(emp.ingreso + "T00:00:00") : null;
    if (ing && !isNaN(ing) && ing.getFullYear() === anio && ing.getMonth() === mes && ing.getDate() > 1) {
      desde = ing.getDate(); motivo.push(emp._etapa && emp._etapa.desde === emp.ingreso ? `acuerdo nuevo desde el ${fmtDia(ing)}` : `ingresó el ${fmtDia(ing)}`);
    }
    const fc = +emp.activo === 0 && emp.fechaCierre ? new Date(emp.fechaCierre + "T00:00:00") : null;
    if (fc && !isNaN(fc) && fc.getFullYear() === anio && fc.getMonth() === mes && fc.getDate() < dm) {
      hasta = fc.getDate(); motivo.push(emp._etapa && emp._etapa.hasta === emp.fechaCierre ? `acuerdo anterior hasta el ${fmtDia(fc)}` : `baja el ${fmtDia(fc)}`);
    }
    if (!motivo.length) return null;                       // mes completo
    const dias = dias30(desde, hasta, dm);
    if (dias >= 30) return null;
    const off = !!(m && +m.propOff);
    return { dias, factor: dias / 30, off, motivo: motivo.join(" · ") };
  }

  /* ============================================================
     AGUINALDO (SAC) DE LA PARTE EN NEGRO
       El de cada semestre se carga a mano en 🎁 Aguinaldo (ver renderAguinaldo).
       Solo el de quien SE VA sale solo, en la liquidación del MES DE LA BAJA
       (proporcional del semestre), salvo que en 🎁 Aguinaldo se le haya
       asignado a mano o destildado ese semestre.
       Cuenta de ley (también la referencia de la pantalla):
               ½ × MEJOR SUELDO EN NEGRO del semestre × días trabajados ÷ 180
               - sueldo en negro: el del acuerdo del mes, SIN horas extra ni
                 plus. Mixto: sueldo − recibo de ese mes (lo del recibo lo
                 calcula el contador). En blanco: no hay parte en negro.
               - días: mes de 30 días, desde el ingreso y hasta la baja.
       Quiénes: mensual, por hora y semanal con «Cobra aguinaldo» en la ficha.
       Se apaga en un mes puntual (sacOff) si ya se pagó por fuera.
       Rige desde SAC_DESDE: lo de antes no se recalcula.
     ============================================================ */
  const SAC_DESDE = 2026 * 12 + 8;          // septiembre 2026
  const TIPOS_AGUI = ["mensual", "semanal", "porhora"];
  // Lo cargado a mano en 🎁 Aguinaldo para esa persona y semestre (1 o 2), o undefined
  const aguiDe = (empId, anio, sem) => aguinaldos.find(a => a.empId === empId && a.anio === anio && a.sem === sem);
  // Días trabajados en un mes, con mes de 30 días (desde el ingreso, hasta la baja)
  function diasTrabajadosMes(emp, anio, mes) {
    const dm = new Date(anio, mes + 1, 0).getDate();
    const d0 = new Date(anio, mes, 1), d1 = new Date(anio, mes, dm);
    const ing = emp.ingreso ? new Date(emp.ingreso + "T00:00:00") : null;
    const ini = ing && !isNaN(ing) ? ing : (tieneInicio(emp) ? new Date(emp.vigAnio, emp.vigMes, 1) : null);
    const fin = +emp.activo === 0 && emp.fechaCierre ? new Date(emp.fechaCierre + "T00:00:00") : null;
    if (ini && ini > d1) return 0;
    if (fin && !isNaN(fin) && fin < d0) return 0;
    const desde = ini && ini >= d0 ? ini.getDate() : 1;
    const hasta = fin && !isNaN(fin) && fin <= d1 ? fin.getDate() : dm;
    if (desde === 1 && hasta === dm) return 30;
    return dias30(desde, hasta, dm);
  }
  /* Sueldo EN NEGRO de un mes (sin extras ni plus). null = no se sabe (sin
     sueldo o Mixto sin recibo). Con un cambio de acuerdo a mitad de mes, la
     suma de lo que paga cada etapa en su tramo. */
  function sueldoNegroMes(emp, anio, mes) {
    const reg = regMes(emp, anio, mes);
    if (reg === "blanco") return 0;
    const ets = etapasMes(emp, anio, mes);
    let s = 0;
    for (const e of ets) { const x = sueldoBrutoEtapa(e.emp, anio, mes, ets.length > 1); if (x == null) return null; s += x; }
    if (reg === "mixto") {                                 // el recibo es del mes entero: se resta una sola vez
      const rb = reciboBase(emp, anio, mes);
      if (!rb) return null;
      const nm = reciboMesEntero(emp, anio, mes, rb);
      const pf = negroPctMes(emp, anio, mes);
      s = pf != null ? nm * pf / 100 : s - nm;
    }
    return Math.max(0, s);
  }
  /* El recibo llevado a MES ENTERO, para compararlo con un sueldo de mes entero:
     en la baja, el común sin prorratear; si entró a mitad de mes, el contador lo
     hizo proporcional y se lleva a 30 días (si no, el negro de ese mes salía inflado). */
  function reciboMesEntero(emp, anio, mes, rb) {
    if (rb.netoMes != null) return rb.netoMes;
    const d = diasTrabajadosMes(emp._real || emp, anio, mes);
    return d > 0 && d < 30 ? r2(rb.neto * 30 / d) : rb.neto;
  }
  // Lo acordado de una etapa en el mes, sin mirar el recibo. parcial: solo su tramo (días ÷ 30)
  function sueldoBrutoEtapa(emp, anio, mes, parcial) {
    let s = null;
    if (emp.tipo === "mensual") s = acuerdoMes(emp, anio, mes);
    else if (emp.tipo === "porhora") { const vh = valorBaseMes(emp, anio, mes); s = vh == null ? null : vh * horasEfectivas(emp, anio, mes); }
    else if (emp.tipo === "semanal") { const cs = costoMensualSemanal(emp, anio, mes); s = cs.pagoBase > 0 ? cs.pagoBase : null; }
    if (s == null) return null;
    if (parcial && emp.tipo !== "semanal") { const pr = proporcionalMes(emp, anio, mes, mov[k(emp.id, anio, mes)]); if (pr && !pr.off) s = s * pr.factor; }
    return s;
  }
  // Cuenta de ley del semestre (1 o 2), con los meses hasta 'hasta' (0-11). null = sin sueldo en negro
  function sacLegal(emp, anio, sem, hasta) {
    let mejor = 0, mejorMes = null, dias = 0;
    const faltan = [];
    for (let i = sem === 1 ? 0 : 6; i <= hasta; i++) {
      // Los meses TODO en blanco no cuentan: ese aguinaldo lo paga el contador por recibo
      if (regMes(emp, anio, i) === "blanco") continue;
      const d = diasTrabajadosMes(emp, anio, i);
      if (!d) continue;
      dias += d;
      const sn = sueldoNegroMes(emp, anio, i);
      if (sn == null) { faltan.push(i); continue; }
      if (sn > mejor) { mejor = sn; mejorMes = i; }
    }
    if (!dias || !(mejor > 0)) return null;
    dias = Math.min(180, dias);
    return { semestre: sem, mejor, mejorMes, dias, faltan, calc: r2(mejor / 2 * dias / 180) };
  }
  function sacDelMes(emp, anio, mes, m) {
    if (emp._etapa) return null;                           // lo calcula la persona entera (ver costoMensualEmpleado)
    if (!TIPOS_AGUI.includes(emp.tipo) || !+emp.cobraAgui || anio * 12 + mes < SAC_DESDE) return null;
    const fin = +emp.activo === 0 && emp.fechaCierre ? new Date(emp.fechaCierre + "T00:00:00") : null;
    if (!(fin && !isNaN(fin) && fin.getFullYear() === anio && fin.getMonth() === mes)) return null;
    const sem = mes <= 5 ? 1 : 2, a = aguiDe(emp.id, anio, sem);
    if (a && (!a.corresponde || a.monto > 0)) return null;   // en 🎁 Aguinaldo: asignado a mano o no le corresponde
    const s = sacLegal(emp, anio, sem, mes);
    if (!s) return null;
    const off = !!(m && +m.sacOff);
    return { ...s, off, monto: off ? 0 : s.calc };
  }

  /* ============================================================
     VACACIONES
       Cuántos días le corresponden en cada período (año) lo carga el dueño a
       mano en la ficha (vacCorr). Cada vacación tomada dice a qué período
       cuenta: se elige al cargarla; si no se eligió, enero a abril cuentan
       para el año anterior.
     ============================================================ */
  const temporadaDe = (iso) => { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return m <= 4 ? y - 1 : y; };
  const periodoVac = (v) => +v.periodo || temporadaDe(v.desde);
  // Días que le corresponden en ese período (cargados a mano), o null si no se cargó
  const vacCorrDe = (empId, per) => { const d = vacCorr[`${empId}|${per}`]; return d == null ? null : +d; };
  // ¿Está de vacaciones ese día? Un día de vacaciones no es falta ni tiene horas.
  const enVacaciones = (empId, fi) => vacaciones.some(v => v.empId === empId && v.desde <= fi && v.hasta >= fi);
  const vacTomadas = (empId, per) => vacaciones.filter(v => v.empId === empId && periodoVac(v) === per);
  /* Años para elegir: desde el ingreso (o lo más viejo cargado) hasta el que viene */
  function periodosVac(emp, per) {
    const y = HOY.getFullYear();
    let desde = Math.min(y - 1, per);
    const ing = emp.ingreso ? +emp.ingreso.slice(0, 4) : 0;
    if (ing >= 2000 && ing < desde) desde = ing;
    for (const v of vacaciones) if (v.empId === emp.id) desde = Math.min(desde, periodoVac(v));
    for (const k of Object.keys(vacCorr)) if (k.startsWith(emp.id + "|")) desde = Math.min(desde, +k.split("|")[1]);
    for (const v of vacManual) if (v.empId === emp.id) desde = Math.min(desde, v.periodo);
    const hasta = Math.max(y + 1, per), out = [];
    for (let a = hasta; a >= Math.max(2000, desde); a--) out.push(a);
    return out;
  }
  /* Feriados trabajados de un mes (mensual / por hora): horas × valor hora.
     En blanco: si su acuerdo no tiene valor hora, sale del neto del recibo
     ÷ sus horas del mes (igual se le paga en negro). Sin con qué calcularlo,
     queda pendiente (ferPend): se ven las horas, no se inventa la plata. */
  // Valor hora sacado del recibo (en blanco sin sueldo en la ficha)
  function vhRecibo(emp, anio, mes) {
    const he = horasEfectivas(emp, anio, mes), rb = reciboBase(emp, anio, mes);
    return rb && he > 0 ? reciboMesEntero(emp, anio, mes, rb) / he : 0;
  }
  function feriadoDelMes(emp, anio, mes, vh) {
    if (emp.tipo === "servicio") return { hsFer: 0, pagoFer: 0, ferPend: false };
    const hsFer = horasFerRango(emp.id, ...tramoMes(emp, anio, mes));
    if (!hsFer) return { hsFer: 0, pagoFer: 0, ferPend: false };
    let v = +vh || 0;
    if (!(v > 0) && regMes(emp, anio, mes) !== "negro") v = vhRecibo(emp, anio, mes);
    return { hsFer, pagoFer: r2(hsFer * v), ferPend: !(v > 0) };
  }

  function costoMensualEmpleado(emp, anio, mes) {
    const ets = etapasMes(emp, anio, mes);
    if (!ets[0].et) return costoMensualEtapa(emp, anio, mes);          // sin etapas: la ficha, como siempre
    const partes = ets.map(e => ({ ...e, c: costoMensualEtapa(e.emp, anio, mes) }));
    // El aguinaldo cruza etapas: una sola vez, con la persona entera
    const m = mov[k(emp.id, anio, mes)];
    const persona = { ...emp, tipo: ets[ets.length - 1].tipo };
    const sac = sacDelMes(persona, anio, mes, m);
    const sum = (f, filtro) => r2(partes.filter(filtro || (() => true)).reduce((t, p) => t + (+p.c[f] || 0), 0));
    const mensual = partes.find(p => p.tipo !== "semanal"), ult = partes[partes.length - 1].c;
    const conPlus = partes.filter(p => p.c.plus && p.c.plus.pct);
    const plus = conPlus.length ? { pct: conPlus[conPlus.length - 1].c.plus.pct, off: conPlus.some(p => p.c.plus.off), pendiente: conPlus.some(p => p.c.plus.pendiente),
      base: r2(conPlus.reduce((t, p) => t + (+p.c.plus.base || 0), 0)), monto: r2(conPlus.reduce((t, p) => t + (+p.c.plus.monto || 0), 0)) } : (ult.plus || null);
    return { ...ult,
      valorHora: ult.valorHora, horasMes: sum("horasMes"), pagoBase: sum("pagoBase"), hsReemp: sum("hsReemp"), pagoExtra: sum("pagoExtra"),
      hsFer: sum("hsFer"), pagoFer: sum("pagoFer"), ferPend: partes.some(p => p.c.ferPend),
      // Lo que se tipea en la fila del mes (extras, descuentos) es del tramo mensual: lo de las semanas vive en la Liq. semanal
      hsExtra: sum("hsExtra", p => p.tipo !== "semanal"), hsReg: sum("hsReg", p => p.tipo !== "semanal"), descuentos: sum("descuentos", p => p.tipo !== "semanal"), adelantos: sum("adelantos"),
      neto: r2(sum("neto") + (sac ? sac.monto : 0)),
      cuenta: partes.some(p => p.c.cuenta), sac, plus, variacion: null,
      editable: mensual ? mensual.c.editable : false, sinCargar: !!(mensual && mensual.c.sinCargar),
      valorMes: mensual ? mensual.c.valorMes : null, negroPct: mensual ? mensual.c.negroPct : null, prop: mensual ? mensual.c.prop : null,
      semanalNeto: sum("neto", p => p.tipo === "semanal"),            // se paga cada semana, no en el sobre del mes
      etapas: partes.map(p => ({ tipo: p.tipo, desde: p.desde, hasta: p.hasta, emp: p.emp, c: p.c })) };
  }
  function costoMensualEtapa(emp, anio, mes) {
    if (emp.tipo === "libre") {
      const cuentaL = empCuentaMes(emp, anio, mes);
      const lista = cuentaL ? pagosDelMes(emp.id, anio, mes) : [];
      const tot = lista.reduce((s, p) => s + p.monto, 0);
      return { valorHora:0, horasMes:0, pagoBase:0, hsExtra:0, pagoExtra:0, adelantos:0,
        descuentos:0, neto:tot, editable:false, cuenta:cuentaL, libre:true, nPagos:lista.length, valorMes:null, variacion:null };
    }
    if (emp.tipo === "refuerzo") {
      const cuentaR = empCuentaMes(emp, anio, mes);
      const lista = cuentaR ? turnosDelMes(emp.id, anio, mes) : [];
      const horas = r2(lista.reduce((s, t) => s + t.horas, 0));
      const m = mov[k(emp.id, anio, mes)] || { extra:0,adelantos:0,descuentos:0 };
      const valorMes = valorBaseMes(emp, anio, mes);   // $/hora cargado en ESTE mes (null = sin cargar)
      const vh = valorMes ?? 0;
      const pagoBase = horas * vh;
      const hsR = horasReempMes(emp.id, anio, mes);   // cubrió a alguien: horas extra solas
      const hsRegR = sumaHoras(extraRegMes(emp, anio, mes));
      const pagoExtra = ((m.extra||0) + hsRegR + hsR) * vh;
      const adelR = (m.adelantos||0) + sumaMontos(adelRegMes(emp.id, anio, mes));   // a mano + registrados
      const hsFerR = horasFerRango(emp.id, isoDate(new Date(anio, mes, 1)), isoDate(new Date(anio, mes + 1, 0)));
      const pagoFerR = r2(hsFerR * vh);                // feriado trabajado: sus horas otra vez
      const neto = cuentaR ? pagoBase + pagoExtra + pagoFerR - adelR - (m.descuentos||0) : 0;
      return { valorHora:vh, horasMes:horas, pagoBase, hsExtra:m.extra||0, hsReg:hsRegR, hsReemp:hsR, pagoExtra, hsFer:hsFerR, pagoFer:pagoFerR, ferPend:false,
        adelantos:adelR, descuentos:m.descuentos||0, neto, editable:cuentaR, cuenta:cuentaR,
        sinCargar: valorMes == null,
        valorMes, variacion: variacionMes(emp, anio, mes), refuerzo:true, nTurnos:lista.length };
    }
    const cuentaFin = empCuentaMes(emp, anio, mes);
    const antesIni = emp.tipo !== "semanal" && antesDelInicioMes(emp, anio, mes);
    if (!cuentaFin || antesIni) {
      return { valorHora:0, horasMes:0, pagoBase:0, hsExtra:0, pagoExtra:0, adelantos:0,
        descuentos:0, neto:0, editable: emp.tipo !== "semanal", cuenta:false, valorMes:null, variacion:null };
    }
    if (emp.tipo === "semanal") {
      const cs = costoMensualSemanal(emp, anio, mes);
      const sacS = sacDelMes(emp, anio, mes, mov[k(emp.id, anio, mes)]);
      return { ...cs, neto: cs.neto + (sacS ? sacS.monto : 0), sac: sacS, editable:false, cuenta:true, valorMes:null, variacion:null };
    }
    const m = mov[k(emp.id, anio, mes)] || { extra:0,adelantos:0,descuentos:0 };
    const adelM = (m.adelantos||0) + sumaMontos(adelRegMes(emp.id, anio, mes));   // a mano + registrados
    const hsReg = emp.tipo === "servicio" ? 0 : sumaHoras(extraRegMes(emp, anio, mes));   // horas extra registradas
    const negroPct = negroPctMes(emp, anio, mes);      // Mixto con % fijo: el total sale del recibo
    const valorMes = acuerdoMes(emp, anio, mes);   // monto (mensual) o valor hora (porhora); null = sin cargar
    // Mes en curso o futuro sin nada cargado: no se inventa ningún importe.
    if (valorMes == null) {
      return { valorHora:0, horasMes:horasEfectivas(emp, anio, mes), pagoBase:0, hsExtra:m.extra||0, hsReg, pagoExtra:0,
        adelantos:adelM, descuentos:m.descuentos||0, neto:0, editable:true, cuenta:true,
        sinCargar:true, valorMes:null, variacion:null, negroPct,
        hsReemp: emp.tipo === "servicio" ? 0 : horasReempRango(emp.id, ...tramoMes(emp, anio, mes)),   // se ven aunque falte el sueldo
        ...feriadoDelMes(emp, anio, mes, 0) };
    }
    // Mensual: el sueldo se reparte en las horas EFECTIVAS (sin los francos),
    // así horasMes × valorHora sigue dando exacto el sueldo del mes.
    // Ingreso o baja a mitad de mes: horas y sueldo × días ÷ 30 (el valor hora no cambia).
    // Mixto con % fijo: el recibo YA viene proporcional (lo hace el contador), así
    // que el total no se vuelve a achicar; solo las horas, para el valor hora.
    const propCalc = proporcionalMes(emp, anio, mes, m);
    const prop = negroPct != null ? null : propCalc;
    const fProp = propCalc && !propCalc.off ? propCalc.factor : 1;
    const hEf = horasEfectivas(emp, anio, mes);
    const horasMes = fProp === 1 ? hEf : r2(hEf * fProp);          // para mostrar
    const valorHora = emp.tipo === "porhora" ? valorMes
                    : negroPct != null ? (hEf * fProp > 0 ? valorMes / (hEf * fProp) : 0)
                    : (hEf > 0 ? valorMes / hEf : 0);
    // El sueldo proporcional sale DIRECTO (sueldo × días ÷ 30), no de las horas
    // redondeadas: 73,33 hs × valor hora perdía $20 en un ingreso del 20/9.
    // Servicio: el acuerdo del mes y nada más (sin horas, sin proporcional)
    // Mensual: el sueldo del mes es el sueldo (× días ÷ 30 si entró o se fue a mitad
    // de mes), tenga o no horas cargadas. Antes, con 0 horas daba $0.
    const pagoBase = emp.tipo === "servicio" ? valorMes
                   : negroPct != null ? valorMes
                   : emp.tipo === "mensual" ? (fProp === 1 ? valorMes : valorMes * fProp)
                   : fProp === 1 ? horasMes * valorHora
                   : hEf * fProp * valorHora;
    // Horas extra = las tipeadas + las registradas + las de los reemplazos que hizo (un servicio no cubre a nadie)
    const hsReemp = emp.tipo === "servicio" ? 0 : horasReempRango(emp.id, ...tramoMes(emp, anio, mes));
    const pagoExtra = ((m.extra||0) + hsReg + hsReemp) * valorHora;
    const plus = plusDelMes(emp, anio, mes, pagoBase, m);
    const sac = sacDelMes(emp, anio, mes, m);
    const fer = feriadoDelMes(emp, anio, mes, valorHora);
    const neto = pagoBase + pagoExtra + plus.monto + (sac ? sac.monto : 0) + fer.pagoFer - adelM - (m.descuentos||0);
    return { valorHora, horasMes, pagoBase, hsExtra:m.extra||0, hsReg, hsReemp, pagoExtra, adelantos:adelM, ...fer,
      descuentos:m.descuentos||0, neto, editable:true, cuenta:true, sinCargar:false, plus, prop, sac,
      sinHoras: emp.tipo !== "servicio" && !(hEf > 0),
      valorMes, variacion: negroPct != null ? null : variacionMes(emp, anio, mes), negroPct };
  }

  /* ---------- Parte en blanco de un empleado en un mes ----------
     Devuelve null si el empleado no cobra nada en blanco.
     'falta' = está marcado en blanco pero todavía no se cargó el recibo. */
  function blancoDelMes(emp, anio, mes) {
    if (regMes(emp, anio, mes) === "negro") return null;
    const r = reciboDe(emp.id, anio, mes);
    if (!r) return { falta: true, neto: 0, bruto: 0, costo: 0, cargas: 0 };
    const bruto = +r.bruto || 0, costo = +r.costo_total || 0;
    return { falta: false, neto: +r.neto || 0, bruto, costo, cargas: costo - bruto };
  }

  /* ============================================================
     CUADRO DEL MES — única fuente de verdad de cuánto cobra alguien
     y cuánto sale. Todas las pantallas leen de acá, así no puede
     haber dos lugares que digan cosas distintas.

     La regla cambia según la situación de pago:

       En negro   El acuerdo del mes es lo que cobra en mano. Nada en blanco.

       Mixto      El acuerdo del mes es el TOTAL pactado con la persona.
                  La parte en blanco la manda el recibo, y lo que se le da
                  en mano es LO QUE QUEDA:
                      en negro = (acuerdo + extras − adelantos − descuentos) − recibo
                  Sin recibo cargado NO se calcula nada: mostrar el acuerdo
                  entero como "en negro" haría que le pagues de más.

       En blanco  Todo va por recibo. No hay acuerdo que despejar.

     ADELANTOS: ya se pagaron durante el mes. Por eso:
       negro  = lo que FALTA darle en mano al cierre (ya descontados)
       cobra  = todo lo que cobra por ese mes = negro + blanco + adelantos
       costo  = lo que te sale = cobra + cargas sociales
     Así la liquidación dice cuánto falta pagar y las métricas el costo real
     completo. Un mes en curso sin el sueldo puesto no los suma todavía
     (igual que el resto de ese mes: se cuenta cuando se liquida).

     Campos que devuelve:
       negro/blanco/cobra/costo  null = no se puede saber todavía (falta recibo)
       adel                      adelantos ya pagados que entran en cobra/costo
       base                      negro + blanco, denominador de los porcentajes
       total                     neto según el acuerdo (el 100% pactado)
     ============================================================ */
  function cuadroMes(emp, anio, mesN) {
    const c   = costoMensualEmpleado(emp, anio, mesN);
    const b   = blancoDelMes(emp, anio, mesN);
    const reg = regMes(emp, anio, mesN);
    const netoAcuerdo = c.cuenta ? c.neto : 0;
    const adel = reg !== "blanco" && c.cuenta && !c.sinCargar ? (+c.adelantos || 0) : 0;
    /* DEBE: cuando los adelantos superan lo que le tocaba en mano ese mes.
       En negro nunca queda "menos de cero": no se le entrega nada y la
       diferencia se muestra aparte. Mismo criterio en En negro y en Mixto. */
    const debeDe = (dueAntes) => r2(Math.max(0, adel - Math.max(0, dueAntes)));
    /* EN PESOS ENTEROS: lo que va en mano se redondea al peso acá, en el único
       lugar donde se calcula, así la liquidación, A pagar, el recibo, la foto y
       el Resumen dicen exactamente lo mismo. Desde PROP_DESDE; un mes ya cerrado
       con la foto vieja (sin redondear) se queda como estaba. */
    const ci = cierres[`${anio}-${mesN}`];
    const redondear = anio * 12 + mesN >= PROP_DESDE && (!ci || (ci.foto && +ci.foto.version >= 2));
    const arma = (o) => {
      if (redondear && o.negro != null) {
        const nr = Math.round(o.negro), dif = nr - o.negro;
        o.negro = nr;
        if (o.cobra != null) o.cobra = r2(o.cobra + dif);
        if (o.costo != null) o.costo = r2(o.costo + dif);
      }
      if (redondear && o.debe) o.debe = Math.round(o.debe);
      return { c, b, reg, adel, debe: 0, base: (o.negro || 0) + (o.blanco || 0), ...o };
    };

    if (reg === "blanco") {
      // Todo por recibo, salvo los feriados trabajados: esos van siempre en negro
      const fer = c.cuenta ? r2(+c.pagoFer || 0) : 0;
      if (!b || b.falta) return arma({ negro: fer, blanco: null, cobra: null, costo: null, total: fer, faltaRecibo: true, derivado: false });
      return arma({ negro: fer, blanco: b.neto, cobra: b.neto + fer, costo: b.costo + fer, total: b.neto + fer, faltaRecibo: false, derivado: false });
    }

    if (reg === "mixto") {
      if (!b || b.falta) {
        // No se inventa la parte en mano: sin recibo no hay forma de saberla.
        return arma({ negro: null, blanco: null, cobra: null, costo: null, total: netoAcuerdo, faltaRecibo: true, derivado: true });
      }
      // El feriado trabajado va siempre en negro, aunque el recibo supere al acuerdo
      // (hasta lo que le queda después de los adelantos)
      const ferM = c.cuenta ? (+c.pagoFer || 0) : 0;
      /* Lo que va en mano se calcula con el recibo BASE (sin vacaciones ni
         liquidación final); lo que cobra por recibo es el recibo real. */
      const rb = reciboBase(emp, anio, mesN) || { neto: b.neto, real: b.neto, motivo: "" };
      const negro = Math.max(0, netoAcuerdo - rb.neto, Math.min(ferM, Math.max(0, netoAcuerdo)));
      return arma({ negro, blanco: b.neto, cobra: negro + b.neto + adel, costo: negro + b.costo + adel, rb,
                    total: netoAcuerdo, faltaRecibo: false, derivado: true, debe: debeDe(netoAcuerdo + adel - rb.neto),
                    excede: rb.neto > netoAcuerdo && netoAcuerdo > 0 });
    }

    const negroN = Math.max(0, netoAcuerdo);
    return arma({ negro: negroN, blanco: 0, cobra: negroN + adel, costo: negroN + adel,
                  total: netoAcuerdo, faltaRecibo: false, derivado: false, debe: debeDe(netoAcuerdo + adel),
                  sinCargar: !!c.sinCargar });
  }

  /* ============================================================
     CÓMO COBRA — el cuadro de la FICHA para Mixto / En blanco.

     La liquidación (cuadroMes) mira el recibo de CADA mes. La ficha, en
     cambio, quiere una foto de "hoy": cuánto cobra en total, cuánto de eso
     va por recibo y cuánto en mano, para poder comparar el valor hora con
     cualquier otro empleado en las mismas unidades.

     ¿De dónde sale la parte en blanco?
       1. del ÚLTIMO recibo cargado (el de mes más reciente), si hay alguno
       2. si no hay ninguno, del aproximado cargado a mano en la ficha
       3. si tampoco, no se puede saber — y se dice, no se inventa
     El aproximado es SOLO para esta foto: nunca entra en la liquidación ni
     en el Resumen, que trabajan con plata real.

     Misma regla que en todo el resto de Mixto: el acuerdo es el TOTAL y
     lo que va en mano es lo que queda después del recibo.
     ============================================================ */
  // El último recibo de un MES COMÚN (sin aguinaldo, vacaciones ni baja); si no hay, el último que haya
  function ultimoRecibo(empId) {
    const emp = empleados.find(e => e.id === empId);
    let mejor = null, comun = null;
    const nuevo = (a, r) => !a || r.anio * 12 + r.mes > a.anio * 12 + a.mes;
    for (const r of recibos) {
      if (r.empId !== empId) continue;
      if (nuevo(mejor, r)) mejor = r;
      if ((!emp || !mesExtraRecibo(emp, r.anio, r.mes)) && nuevo(comun, r)) comun = r;
    }
    return comun || mejor;
  }

  function composicionFicha(emp) {
    if (!enBlanco(emp)) return null;
    const rec = ultimoRecibo(emp.id);
    const aprox = +emp.blancoAprox > 0 ? +emp.blancoAprox : 0;
    const fuente = rec ? "recibo" : (aprox ? "aprox" : null);
    const blanco = rec ? (+rec.neto || 0) : aprox;
    const ca = calcAcuerdo(emp);
    const horas = ca.horasMes;
    const soloBlanco = emp.registracion === "blanco";

    // Mixto con % fijo: el total es recibo + %, no el sueldo cargado
    const pctFijo = !soloBlanco && emp.tipo === "mensual" && emp.registracion === "mixto" && +emp.negroPct > 0 ? +emp.negroPct : null;
    // Acuerdo del mes llevado a mensual: así un semanal se compara igual
    const acuerdo = soloBlanco ? 0 : pctFijo != null ? r2(blanco * (1 + pctFijo / 100))
                  : (emp.tipo === "mensual" ? +emp.monto || 0 : ca.valorHora * horas);
    const total = soloBlanco ? blanco : acuerdo;
    const negro = soloBlanco ? 0 : Math.max(0, acuerdo - blanco);
    const costo = rec ? negro + (+rec.costo_total || 0) : null;   // sin recibo no hay cargas reales

    return {
      fuente, rec, soloBlanco, horas, acuerdo, total, blanco, negro, costo, banco: cobraPorBanco(emp), pctFijo,
      pctBlanco: total > 0 && fuente ? blanco / total * 100 : null,
      pctNegro:  total > 0 && fuente ? negro  / total * 100 : null,
      valorHora: horas > 0 && total > 0 ? total / horas : null,
      costoHora: horas > 0 && costo ? costo / horas : null,
      // El recibo no puede ser más grande que el total pactado: si pasa, el
      // acuerdo seguramente se cargó solo con la parte en mano.
      excede: !soloBlanco && fuente && acuerdo > 0 && blanco > acuerdo,
      /* Un aproximado ridículamente chico casi siempre es un "600" que quiso
         ser "600.000" (el error que tenía el campo antes de leer bien los
         puntos de miles). Se avisa, no se corrige solo: puede ser real. */
      sospechoso: fuente === "aprox" && (blanco < 1000 || (!soloBlanco && total > 0 && blanco < total * 0.1)),
    };
  }

  /* El cuadro "Cómo cobra" de la ficha. Siempre dice DE DÓNDE sale el número
     de blanco (recibo de tal mes, o aproximado a mano): un aproximado que se
     lee como si fuera un recibo es justo el error que hay que evitar. */
  /* El cuadro "Cómo cobra" de la ficha. Reglas de lectura:
       - el TOTAL aparece UNA sola vez, y sus dos partes justo abajo, con %.
         blanco + negro = total, siempre, a la vista.
       - siempre dice de dónde sale el blanco (recibo de tal mes o aproximado)
       - el costo para vos va aparte, separado por una línea: es otra cosa
         (incluye cargas sociales que el empleado no cobra) */
  function cuadroFichaHTML(c) {
    const pctTxt = (p) => p == null ? "" : `<span class="cc-pct">${p.toFixed(0)}%</span>`;
    const origen = c.fuente === "recibo"
      ? `recibo de ${MESES[c.rec.mes]} ${c.rec.anio}`
      : c.fuente === "aprox" ? `<b>aproximado</b>` : "";
    const totalLbl = c.soloBlanco ? "Cobra por mes (todo en blanco)" : "Cobra por mes (total)";

    if (!c.fuente) {
      return `<div class="cc-box cc-falta">
        <div class="cc-tit">Cómo cobra</div>
        ${c.soloBlanco || c.pctFijo != null ? "" : `<div class="cc-row cc-tot"><span>${totalLbl}</span><b>${ars(c.total)}</b></div>`}
        ${c.pctFijo != null ? `<p class="cc-nota">En negro cobra el <b>${fmtPct(c.pctFijo)}</b> de lo que cobra por recibo.</p>` : ""}
        <p class="cc-nota">Falta saber cuánto ${c.soloBlanco ? "cobra" : "de eso es"} en blanco: no hay ningún
          recibo cargado. Mientras tanto podés poner un <b>aproximado</b> en su ficha (<b>Editar</b>).</p>
      </div>`;
    }
    return `<div class="cc-box${c.fuente === "aprox" ? " cc-aprox" : ""}">
      <div class="cc-tit">Cómo cobra <span class="cc-src">${origen}</span></div>
      <div class="cc-row cc-tot"><span>${totalLbl}</span><b>${ars(c.total)}</b></div>
      ${c.soloBlanco ? "" : `
      <div class="cc-row cc-sub"><span>↳ en blanco <span class="mut">(${c.fuente === "recibo" ? "recibo" : "aprox."}${c.banco ? " · 🏦 por banco" : " · en efectivo"})</span></span><span>${ars(c.blanco)} ${pctTxt(c.pctBlanco)}</span></div>
      <div class="cc-row cc-sub"><span>↳ en negro <span class="mut">(en mano${c.pctFijo != null ? ` · ${fmtPct(c.pctFijo)} del recibo` : ""})</span></span><span>${ars(c.negro)} ${pctTxt(c.pctNegro)}</span></div>`}
      ${c.costo != null ? `
      <div class="cc-row cc-costo"><span>Te cuesta por mes <span class="mut">(+ cargas sociales)</span></span><b>${ars(c.costo)}</b></div>
      <div class="cc-row cc-costo"><span>Te cuesta por hora</span><b>${c.costoHora ? arsExact(c.costoHora) : "—"}</b></div>`
      : `<p class="cc-nota">Lo que te cuesta con cargas sociales se ve cuando cargues el primer recibo.</p>`}
      ${c.sospechoso ? `<p class="cc-alerta">⚠ El blanco aproximado (${ars(c.blanco)}) parece muy chico.
        ¿No será ${ars(c.blanco * 1000)}? Corregilo en <b>Editar</b>.</p>` : ""}
      ${c.excede ? `<p class="cc-alerta">⚠ El blanco (${ars(c.blanco)}) es más que el total (${ars(c.acuerdo)}).
        En Mixto el sueldo es el <b>TOTAL</b>: revisá si cargaste solo la parte en mano.</p>` : ""}
      ${c.fuente === "aprox" ? `<p class="cc-nota">Aproximado: se reemplaza solo cuando cargues el primer recibo.
        No entra en la liquidación ni en el Resumen.</p>` : ""}
    </div>`;
  }

  // Porcentaje de una parte sobre el total efectivamente repartido
  const pctParte = (q, valor) => (q.base > 0 && valor != null) ? (valor / q.base * 100) : null;
  const pctChip  = (p, cls) => p == null ? "" : `<div class="pct-parte ${cls || ""}">${p.toFixed(1)}%</div>`;

  /* ---------- Estado (fechas dinámicas: toman el día de hoy) ---------- */
  const HOY = new Date();
  const ANIO = HOY.getFullYear();      // año actual (ej. 2026)

  /* El negocio liquida el mes que terminó: en agosto se trabaja sobre julio.
     De ahí salen dos reglas que valen para toda la app:
       MES_TRABAJO          mes que se abre por defecto en cada pantalla
       mesEnCursoOFuturo()  meses que NO se autocompletan con nada */
  /* En enero el mes que se liquida es DICIEMBRE DEL AÑO ANTERIOR: por eso cada
     pantalla con mes tiene también su propio año (antes quedaba trabado en
     enero del año nuevo y diciembre no se podía abrir). */
  const MES_TRABAJO  = new Date(ANIO, HOY.getMonth() - 1, 1).getMonth();
  const ANIO_TRABAJO = new Date(ANIO, HOY.getMonth() - 1, 1).getFullYear();
  const ANIO_MIN = 2020;                        // hasta dónde se puede ir para atrás
  // Mes anterior / siguiente cruzando de año. lim = {min, max} en índice anio*12+mes
  function moverMes(anio, m, paso) { const d = new Date(anio, m + paso, 1); return { anio: d.getFullYear(), mes: d.getMonth() }; }
  const idxMes = (anio, m) => anio * 12 + m;
  const IDX_MIN = idxMes(ANIO_MIN, 0), IDX_MAX = idxMes(ANIO, 11);   // hasta diciembre del año actual
  // Años para los desplegables: los que tienen datos + el actual + el que se liquida
  const aniosElegibles = () => [...new Set([...aniosConDatos(), ANIO, ANIO_TRABAJO])].filter(a => a >= ANIO_MIN).sort((a, b) => b - a);
  const mesEnCursoOFuturo = (anio, mes) => (anio * 12 + mes) >= (ANIO * 12 + HOY.getMonth());

  let empleados = [], mov = {}, movSem = {}, asist = {}, pagos = [], turnos = [], recibos = [];
  let sugMap = {};   // sugerencias ya aplicadas/descartadas: "scope|emp|periodo|tipo" -> {cant,n,monto,descartado}
  let sueldos = {};  // historial de acuerdos: empId -> [{anio, mes, monto}] ordenado por vigencia
  let regHist = {};  // historial de situación de pago: empId -> [{anio, mes, registracion}] por vigencia
  let plusHist = {}; // historial del plus: empId -> [{anio, mes, pct}] ordenado por vigencia (pct 0 = desactivado)
  let cierres = {};      // meses cerrados: "anio-mes" -> {cerrado, quien, foto}
  let vacaciones = [];   // períodos de vacaciones tomadas: [{id, empId, desde, hasta, dias, nota, periodo}]
  let vacCorr = {};      // días que le corresponden por período, cargados a mano: {"empId|año": días}
  let vacManual = [];    // ya tomadas SIN fechas, cargadas a mano en la ficha: [{id, empId, periodo, dias, nota}]
  let acuerdoHist = {};  // etapas del acuerdo con fecha: {empId: [{desde, tipo, monto, horasPactadas, valorHora, nota}]} (ver ETAPAS)
  let apTildes = {};     // "A pagar": "anio-mes" -> [empId] con el sobre ya preparado (en el servidor)
  let adelantosReg = []; // adelantos registrados uno por uno: [{id, empId, fecha, monto, nota, anio, mes, lunes, extId}]
  let adelCajaPend = []; // ERP: adelantos de la caja que no pudieron entrar solos [{extId, empId, nombre, dia, monto, lugar, motivo}]
  let horasExtraReg = []; // horas extra registradas una por una: [{id, empId, fecha, horas, nota, anio, mes, lunes}]
  let reemplazosReg = []; // quién cubre a quién (Registros): [{id, fecha, franja, ausenteId, reemplazoId, motivo, vacId, horas, extra}]
  let locales = [];       // locales: [{id, nombre, activo}]
  let empLocal = {};      // local de cada empleado con fecha: empId -> [{desde, localId}]
  let feriados = [];      // días feriados / no laborables: [{id, fecha, nombre, tipo}]
  let aguinaldos = [];    // cargado a mano por semestre: [{empId, anio, sem, corresponde, monto, cuotas: [{fecha, monto}]}]
  let aguiPagos = [];     // lo pagado de aguinaldo: [{id, empId, anio, sem, medio: "mano"|"banco", fecha, monto, quien}]
  let aguiRecibos = [];   // recibos de aguinaldo (lo por banco): [{empId, anio, sem, neto, bruto, costo, nombrePdf}]
  let pagosCaja = null;   // solo en el ERP: los pagos de sueldo de su caja [{empId, anio, mes, dia, monto, lugar, cargadoPor}]; en la app, null
  let feriadoTrab = [];   // quién trabajó cada feriado: [{feriadoId, empId, fecha, modo: "pago"|"franco"|"ambos", horas, francos, horasPago}]

  let tab = "empleados";

  /* ============================================================
     QUIÉN SOY Y QUÉ PUEDO — lo manda el servidor en cada carga.
     Con esto se arma el menú y el modo "solo ver". Es
     comodidad: el servidor controla cada acción igual (403 si no).
       nivel 0 = sin acceso · 1 = solo ver · 2 = ver y editar
     ============================================================ */
  let YO = { id: 0, nombre: "Dueño", dueno: true, montos: true, permisos: {} };
  let SECCIONES_META = {};
  // Pantalla del menú -> sección de permisos (null = la ven todos; "dueno" = solo el dueño)
  const SECCION_DE_TAB = { empleados: "empleados", liquidacion: "liquidacion", semanal: "semanal", adelantos: "adelantos", pagoslibres: "pagoslibres",
    blanco: "blanco", recibos: "recibos", resumen: "resumen", locales: "registros", feriados: "feriados", aguinaldo: "aguinaldo", registro: "registro", info: null, usuarios: "dueno" };
  function nivel(sec) {
    if (!sec) return 2;
    if (sec === "dueno") return YO.dueno ? 2 : 0;
    return YO.dueno ? 2 : (+(YO.permisos || {})[sec] || 0);
  }
  const nivelTab = (t) => t === "empleados" ? Math.max(nivel("empleados"), Math.min(nivel("vacaciones"), 1))
    : nivel(SECCION_DE_TAB[t] === undefined ? null : SECCION_DE_TAB[t]);
  const puede = (sec) => nivel(sec) >= 2;
  let mes = MES_TRABAJO, anioL = ANIO_TRABAJO;   // Liq. mensual: arranca en el mes (y año) que se liquida
  // Misma idea que MES_TRABAJO pero en semanas: se abre la última que cerró,
  // que es la que se está por pagar. La semana en curso queda a un clic (▶).
  let anclaSem = getLunes(addDias(HOY, -7));
  let editId = null, form = null;      // edición de empleado
  let calOpen = false;                 // calendario de semanas abierto/cerrado
  let calMes = MES_TRABAJO, calAnio = ANIO_TRABAJO;   // mes (y año) mostrado en el calendario

  /* ---------- API ---------- */
  async function api(accion, payload) {
    const res = await fetch("api.php?accion=" + accion, {
      method: payload ? "POST" : "GET",
      headers: { "Content-Type": "application/json", "X-App-V": String(APP_V) },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (res.status === 401) { location.href = "index.php"; return {}; }
    if (res.status === 403) {
      const j = await res.json().catch(() => ({}));
      toast(j.detalle || "No tenés permiso para hacer eso.", true);
      return { error: "sin_permiso", detalle: j.detalle || "No tenés permiso para hacer eso." };
    }
    return res.json();
  }
  /* UN CLIC = UN GUARDADO. Mientras el servidor contesta, un segundo clic (el
     doble clic de siempre, o un clic impaciente) no vuelve a mandar lo mismo:
     así no se crean fichas, pagos ni turnos repetidos. El botón queda
     deshabilitado hasta la respuesta, y se libera aunque algo falle. */

  /* ============================================================
     ANTI-DUPLICADOS. Cada alta (pago, turno, adelantos) viaja con una
     clave hecha con lo que se carga. Si la conexión se corta y se vuelve
     a tocar Guardar con lo MISMO, el servidor se da cuenta y no lo carga
     dos veces. Después de guardar bien, la clave se renueva: cargar a
     propósito otro igual sigue siendo posible.
     ============================================================ */
  let idemSemilla = Math.random().toString(36).slice(2, 10);
  function claveIdem(accion, datos) {
    let h = 2166136261;
    for (const ch of accion + JSON.stringify(datos)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    return `${idemSemilla}-${h.toString(36)}`;
  }
  const idemRenovar = () => { idemSemilla = Math.random().toString(36).slice(2, 10); };
  const AVISO_DUP = "Ya estaba guardado (la conexión se había cortado): no se cargó dos veces.";
  // Turnos: errores del servidor en castellano
  const ERR_TURNO = { hora_invalida: "el horario no es válido", turno_vacio: "el turno empieza y termina a la misma hora",
    turno_largo: "un turno no puede durar más de 16 horas", turno_superpuesto: "se pisa con otro turno de esa persona ese día" };
  /* Guarda un turno. Si termina antes de empezar (14:00 a 13:00) pregunta si
     cruza la medianoche: casi siempre es un error de tipeo, no un turno de 23 hs. */
  async function guardarTurnoRefuerzo(datos) {
    let r = await api("save_turno_refuerzo", { ...datos, idem: claveIdem("turno", datos) });
    if (r && r.error === "turno_cruza") {
      if (!confirm(`El turno termina (${datos.hasta}) antes de empezar (${datos.desde}).\n\n¿Termina al día siguiente (cruza la medianoche)? Serían ${r2(horasEntre(datos.desde, datos.hasta))} horas.\n\nSi fue un error de tipeo, tocá Cancelar y corregilo.`)) return { cancelado: true };
      r = await api("save_turno_refuerzo", { ...datos, cruzaMedianoche: 1, idem: claveIdem("turno", { ...datos, cruza: 1 }) });
    }
    if (r && r.error && ERR_TURNO[r.error]) r.detalle = ERR_TURNO[r.error];
    if (r && r.ok) idemRenovar();
    return r;
  }

  const enCurso = new Set();
  function conCandado(clave, fn) {
    return async function (ev) {
      if (enCurso.has(clave)) return;
      enCurso.add(clave);
      const btn = ev && ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
      if (btn) btn.disabled = true;
      try { return await fn(); }
      finally { enCurso.delete(clave); if (btn && btn.isConnected) btn.disabled = false; }
    };
  }

  async function cargar() {
    const d = await api("list");
    // Si el servidor devolvió un error, NO seguir con listas vacías: la app
    // se vería "sin empleados" y parecería que se borraron los datos.
    if (!d || d.error) throw new Error(d && (d.detalle || d.error) ? (d.detalle || d.error) : "respuesta vacía del servidor");
    if (!Array.isArray(d.empleados)) throw new Error("el servidor no devolvió la lista de empleados");
    empleados = (d.empleados || []).map(e => ({ ...e, monto:+e.monto, valorHora:+e.valorHora, horasPactadas:+e.horasPactadas, diasSemana:+e.diasSemana, activo: e.activo == null ? 1 : +e.activo, fechaCierre: e.fechaCierre || "", enAsistencia: +e.enAsistencia || 0, asistDefault: e.asistDefault == null ? 1 : +e.asistDefault, registracion: e.registracion || "negro", banco: +e.banco || 0, cobraAgui: e.cobraAgui == null ? 1 : +e.cobraAgui }));
    mov = d.mov || {}; movSem = d.movSem || {}; asist = d.asist || {};
    pagos = (d.pagos || []).map(p => ({ ...p, monto: +p.monto }));
    turnos = (d.turnos || []).map(t => ({ ...t, empId: +t.empId }));
    recibos = (d.recibos || []).map(r => ({ ...r, empId: +r.empId, anio: +r.anio, mes: +r.mes }));
    sugMap = d.sug || {};
    sueldos = d.sueldos || {};
    plusHist = d.plusHist || {};
    regHist = d.regHist || {};
    apTildes = d.apTildes || {};
    vacaciones = (d.vacaciones || []).map(v => ({ ...v, empId: +v.empId, dias: +v.dias, periodo: +v.periodo || 0 }));
    vacCorr = d.vacCorr && typeof d.vacCorr === "object" && !Array.isArray(d.vacCorr) ? d.vacCorr : {};
    vacManual = (d.vacManual || []).map(v => ({ ...v, id: +v.id, empId: +v.empId, periodo: +v.periodo, dias: +v.dias }));
    acuerdoHist = {};
    for (const id in (d.acuerdoHist || {})) acuerdoHist[id] = (d.acuerdoHist[id] || [])
      .map(x => ({ desde: x.desde, tipo: x.tipo, monto: +x.monto || 0, horasPactadas: +x.horasPactadas || 0, valorHora: +x.valorHora || 0, nota: x.nota || "" }))
      .sort((a, b) => a.desde.localeCompare(b.desde));
    cierres = d.cierres || {};
    reemplazosReg = (d.reemplazos || []).map(r => ({ ...r, ausenteId: +r.ausenteId, reemplazoId: +r.reemplazoId, horas: +r.horas, extra: +r.extra }));
    locales = (d.locales || []).map(l => ({ ...l, id: +l.id }));
    empLocal = d.empLocal || {};
    feriados = (d.feriados || []).map(f => ({ ...f, id: +f.id }));
    feriadoTrab = (d.feriadoTrab || []).map(t => ({ ...t, feriadoId: +t.feriadoId, empId: +t.empId, horas: +t.horas, francos: +t.francos, horasPago: +t.horasPago || 0 }));
    aguinaldos = (d.aguinaldos || []).map(a => ({ empId: +a.empId, anio: +a.anio, sem: +a.sem, corresponde: +a.corresponde,
      monto: a.monto == null ? null : +a.monto, cuotas: (a.cuotas || []).map(c => ({ fecha: c.fecha, monto: +c.monto })) }));
    aguiPagos = (d.aguiPagos || []).map(p => ({ ...p, id: +p.id, empId: +p.empId, anio: +p.anio, sem: +p.sem, monto: +p.monto }));
    aguiRecibos = (d.aguiRecibos || []).map(r => ({ ...r, empId: +r.empId, anio: +r.anio, sem: +r.sem, neto: +r.neto, bruto: +r.bruto, costo: +r.costo }));
    pagosCaja = d.pagosCaja ? d.pagosCaja.map(p => ({ ...p, empId: +p.empId, anio: +p.anio, mes: +p.mes, monto: +p.monto })) : null;
    adelCajaPend = (d.adelantosCaja || []).map(a => ({ ...a, empId: +a.empId, monto: +a.monto }));
    cacheMesDatos = new Map();
    adelantosReg = (d.adelantos || []).map(a => ({ ...a, empId: +a.empId, monto: +a.monto,
      anio: a.anio == null ? null : +a.anio, mes: a.mes == null ? null : +a.mes, lunes: a.lunes || null }));
    horasExtraReg = (d.horasExtra || []).map(a => ({ ...a, empId: +a.empId, horas: +a.horas,
      anio: a.anio == null ? null : +a.anio, mes: a.mes == null ? null : +a.mes, lunes: a.lunes || null }));
    if (d.yo) {
      YO = d.yo; SECCIONES_META = d.secciones || {};
      // Igual que el servidor: la plata solo llega si además tiene alguna sección que la muestre
      if (!YO.dueno) YO.montos = !!YO.montos && ["empleados", "liquidacion", "semanal", "adelantos", "blanco", "recibos", "resumen", "registro", "aguinaldo"].some(sec => +(YO.permisos || {})[sec] > 0);
    }
  }

  let toastT;
  function toast(msg, err) {
    const t = document.getElementById("toast");
    t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
    clearTimeout(toastT); toastT = setTimeout(() => t.className = "toast", 2500);
  }

  /* ---------- Render: contenedor ---------- */
  const content = () => document.getElementById("content");
  const TITULOS = { empleados:"Empleados", liquidacion:"Liquidación mensual", semanal:"Liquidación semanal", adelantos:"Adelantos", pagoslibres:"Pagos libres", blanco:"Sueldos en blanco", recibos:"Recibos", info:"Cómo funciona", resumen:"Resumen", registro:"Registro de cambios", locales:"Registros", feriados:"Feriados", aguinaldo:"Aguinaldo", usuarios:"Usuarios y permisos" };

  function render() {
    if (nivelTab(tab) < 1) aplicarPermisosMenu();      // nunca dibujar una sección sin permiso: va a la primera que sí
    document.getElementById("topbarTitle").textContent = TITULOS[tab];
    document.querySelectorAll(".sb-link").forEach(a => a.classList.toggle("active", a.dataset.tab === tab));
    document.body.classList.remove("ficha-abierta");    // la ficha (y su bloqueo del scroll) es solo de Empleados
    document.body.classList.remove("rg-grande");        // la pantalla grande es solo de Registros (al volver ahí se pone sola)
    if (tab === "empleados") renderEmpleados();
    else if (tab === "liquidacion") renderLiquidacion();
    else if (tab === "semanal") renderSemanal();
    else if (tab === "adelantos") renderAdelantos();
    else if (tab === "pagoslibres") renderPagosLibres();
    else if (tab === "blanco") renderBlanco();
    else if (tab === "recibos") renderRecibos();
    else if (tab === "info") renderInfo();
    else if (tab === "registro") renderRegistro();
    else if (tab === "locales") renderRegistrosUI();
    else if (tab === "usuarios") renderUsuarios();
    else if (tab === "feriados") renderFeriados();
    else if (tab === "aguinaldo") renderAguinaldo();
    else renderResumen();
    if (nivelTab(tab) === 1 && tab !== "locales" && tab !== "registro" && tab !== "feriados") aplicarSoloVer();
  }

  /* SOLO VER: la pantalla se ve entera, pero nada que escriba se puede tocar.
     (Es para que se entienda; el servidor igual rechaza cualquier cambio.) */
  function aplicarSoloVer() {
    const c = content();
    c.querySelectorAll("table input, table select, table textarea, .form-panel input, .form-panel select, .form-panel textarea, .recibo-card input, .recibo-card select, .rec-form input, .rec-form select")
      .forEach(el => { el.disabled = true; });
    c.querySelectorAll("button.btn-primary:not(#btnAPagar), button.btn-danger, button.link-danger, .sug-btn, #btnCargarSueldos, #btnCerrarMes, #btnReabrir,"
      + " [data-edit], [data-del], [data-dup], [data-recmano], [data-guardarfila], [data-delturno], [data-delpago], [data-delrecibo], [data-mark], [data-horario], [data-prop], [data-debe], [data-debedes], [data-recbase]")
      .forEach(b => { b.disabled = true; b.title = "Tenés esta sección solo para ver"; });
    if (!c.querySelector(".banner-solover")) {
      const ph = c.querySelector(".page-head");
      const h = `<div class="banner-solover">👁 Tenés <b>${esc(TITULOS[tab] || "esta sección")}</b> solo para ver: podés mirar todo, pero no cambiar nada.${
        tab === "empleados" && puede("vacaciones") ? ` Las <b>vacaciones</b> sí: botón <b>🏖 Vacaciones</b> de cada empleado.` : ""}</div>`;
      if (ph) ph.insertAdjacentHTML("afterend", h); else c.insertAdjacentHTML("afterbegin", h);
    }
  }

  /* Menú, botones rápidos y nombre según los permisos. Si la pantalla
     abierta no se puede ver, va a la primera que sí. */
  function aplicarPermisosMenu() {
    document.querySelectorAll(".sb-link[data-tab]").forEach(a => { a.hidden = nivelTab(a.dataset.tab) < 1; });
    const pl = document.getElementById("sbPlanilla"); if (pl) pl.hidden = nivel("planilla") < 1;
    const vis = (id, ok) => { const b = document.getElementById(id); if (b) b.hidden = !ok; };
    vis("btnPagoRapido", puede("pagoslibres"));
    vis("btnAdelantoRapido", puede("adelantos"));
    vis("btnTurnoRapido", puede("refuerzos"));
    vis("btnHsExtraRapido", puedeHsx());
    const u = document.getElementById("sbUser");
    if (u) u.innerHTML = `<span class="sb-user-ico">👤</span> ${esc(YO.nombre)}`;
    if (nivelTab(tab) < 1) {
      const primera = [...document.querySelectorAll(".sb-link[data-tab]")].find(a => !a.hidden && a.dataset.tab !== "info");
      tab = primera ? primera.dataset.tab : "info";
    }
  }

  /* ============================================================
     USUARIOS Y PERMISOS (solo el dueño)
     Cada usuario: nombre + PIN de 4 dígitos, si ve montos y el
     nivel por sección. Las reglas (qué necesita montos, qué niveles hay)
     vienen del servidor (SECCIONES_META): una sola definición.
     ============================================================ */
  let usuariosLista = null;   // null = sin leer
  let usrForm = null;         // formulario abierto
  const NIVEL_TXT = ["Sin acceso", "Solo ver", "Ver y editar"];
  const PRESETS = {
    encargada: { nombre: "Encargada de planilla", montos: false, p: { planilla: 2, registros: 2, feriados: 2, refuerzos: 2, empleados: 1 } },
    encargadaPagos: { nombre: "Encargada + pagos libres", montos: false, p: { planilla: 2, registros: 2, feriados: 2, refuerzos: 2, pagoslibres: 2, empleados: 1 } },
    contador: { nombre: "Contador (solo ver)", montos: true, p: { empleados: 1, liquidacion: 1, semanal: 1, adelantos: 1, pagoslibres: 1, blanco: 1, recibos: 1, resumen: 1, feriados: 1, registro: 1 } },
    todo: { nombre: "Todo", montos: true, p: null },
  };
  // Mismas reglas que el servidor (permisos_limpios): nada de plata sin "ver montos"
  function permisosLimpios(p, montos) {
    const out = {};
    for (const [sec, m] of Object.entries(SECCIONES_META)) {
      let n = +(p[sec] || 0);
      if (!m.niveles.includes(n)) n = n > 0 ? Math.max(...m.niveles) : 0;
      if (!montos && m.montos) n = 0;
      if (!montos && sec === "empleados") n = Math.min(n, 1);
      out[sec] = n;
    }
    return out;
  }
  const usrNuevo = () => ({ id: 0, nombre: "", pin: "", montos: false, activo: 1, permisos: permisosLimpios(PRESETS.encargada.p, false) });
  function resumenPermisos(u) {
    const tiene = Object.entries(u.permisos || {}).filter(([, n]) => n > 0);
    if (!tiene.length) return `<span class="mut">sin acceso a nada</span>`;
    return tiene.map(([sec, n]) => `<span class="perm-chip n${n}" title="${NIVEL_TXT[n]}">${n === 2 ? "✎" : "👁"} ${esc((SECCIONES_META[sec] || {}).nombre || sec)}</span>`).join("");
  }
  async function renderUsuarios() {
    if (!YO.dueno) { content().innerHTML = `<div class="empty-state">Solo el dueño administra usuarios.</div>`; return; }
    if (!usuariosLista) {
      content().innerHTML = `<div class="page-head"><h3>Usuarios y permisos</h3></div><div class="loader">Cargando…</div>`;
      const r = await api("usuarios");
      usuariosLista = (r && r.usuarios) || [];
      if (tab !== "usuarios") return;
    }
    pintarUsuarios();
  }
  function pintarUsuarios() {
    let h = `<div class="page-head"><h3>Usuarios y permisos</h3>
      ${usrForm ? "" : `<button class="btn-primary" id="usrNuevo">+ Nuevo usuario</button>`}</div>
      <p class="hist-ayuda" style="margin:-4px 0 14px">Son los usuarios del ERP: se crean en <b>Sistema › Usuarios y roles</b> y entran con su clave de siempre. Acá se les da el acceso a Sueldos: cada uno ve solo las secciones que le habilites. Los cambios valen desde su próximo clic; a quien recién le das acceso, Sueldos le aparece en el menú al recargar el ERP.</p>`;
    if (usrForm) h += usrFormHTML(usrForm);
    h += `<div class="tbl-wrap"><table class="tbl usr-tbl"><thead><tr><th>Usuario</th><th class="c">Montos</th><th>Qué puede hacer</th><th class="c">Estado</th><th></th></tr></thead><tbody>
      <tr class="ro"><td><b>Superadmin</b><div class="sub">del ERP: es el dueño</div></td><td class="c">✔</td><td><span class="perm-chip n2">✎ Todo, y administra usuarios</span></td><td class="c"><span class="badge bg">Activo</span></td><td></td></tr>
      ${usuariosLista.map(u => `<tr class="${u.activo ? "" : "baja"}">
        <td><b>${esc(u.nombre)}</b></td><td class="c">${u.montos ? "✔" : "—"}</td>
        <td class="usr-perms">${resumenPermisos(u)}</td>
        <td class="c">${u.activo ? `<span class="badge bg">Activo</span>` : u.sinAcceso ? `<span class="badge bgr">Sin acceso</span>` : `<span class="badge bgr">Desactivado</span>`}</td>
        <td class="r usr-acc"><button class="btn-sec" data-usredit="${u.id}">${u.sinAcceso ? "Dar acceso" : "Editar"}</button>
          ${u.sinAcceso ? "" : `<button class="btn-sec" data-usract="${u.id}">${u.activo ? "Desactivar" : "Activar"}</button>`}
          <button class="btn-icon" data-usrdel="${u.id}" title="Borrar este usuario">✕</button></td></tr>`).join("")}
      </tbody></table></div>
      ${usuariosLista.length ? "" : `<div class="empty-state" style="margin-top:12px">No hay otros usuarios en el ERP. Se crean en <b>Sistema › Usuarios y roles</b>.</div>`}
      <div class="toolbar" id="usrExportarWrap" style="margin-top:18px"><button class="btn-sec" id="usrExportar">📦 Exportar todo para el ERP</button>
        <span class="hist-ayuda">Baja un archivo con todos los datos de la app (sin los PIN), para importarlo en el ERP.</span></div>`;
    content().innerHTML = h;
    wireUsuarios();
  }
  function usrFormHTML(f) {
    // Se muestra lo que va a quedar; lo elegido se recuerda aunque se destilde "montos" un momento
    const pv = permisosLimpios(f.permisos, f.montos);
    const filas = Object.entries(SECCIONES_META).map(([sec, m]) => {
      const bloqueo = (n) => (n > 0 && m.montos && !f.montos) ? "Necesita «Ve sueldos y montos»"
        : (n === 2 && sec === "empleados" && !f.montos) ? "Editar una ficha necesita «Ve sueldos y montos»"
        : !m.niveles.includes(n) ? "No aplica" : "";
      return `<tr><td>${esc(m.nombre)}${m.montos ? ` <span class="mut" title="Muestra sueldos o montos">💲</span>` : ""}</td>
        ${[0, 1, 2].map(n => { const b = bloqueo(n); return `<td class="c"><label class="usr-nivel${b ? " dis" : ""}" title="${esc(b || NIVEL_TXT[n])}">
          <input type="radio" name="usr_${sec}" value="${n}" data-usrperm="${sec}"${+pv[sec] === n ? " checked" : ""}${b ? " disabled" : ""}>
          <span>${b && n > 0 ? "—" : NIVEL_TXT[n]}</span></label></td>`; }).join("")}</tr>`;
    }).join("");
    return `<div class="form-panel usr-form">
      <h4>${f.id ? `Acceso a Sueldos: ${esc(f.nombre)}` : "Nuevo usuario"}</h4>
      <div class="grid3">
        <div class="field"><label>Nombre de usuario</label><input id="usrNombre" maxlength="40" value="${esc(f.nombre)}" placeholder="Ej. Laura"></div>
        <div class="field"><label>PIN de 4 dígitos ${f.id ? `<span class="lbl-ayuda">— vacío = no se cambia</span>` : ""}</label>
          <input id="usrPin" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]*" value="${esc(f.pin)}" placeholder="${f.id ? "• • • •" : "Ej. 4821"}" autocomplete="new-password"></div>
      </div>
      <label class="usr-montos"><input type="checkbox" id="usrMontos"${f.montos ? " checked" : ""}> <b>Ve sueldos y montos</b>
        <span class="mut">— sin esto no ve ningún sueldo ni liquidación (como hoy la encargada en su planilla)</span></label>
      <div class="usr-presets"><span class="mut">Arrancar desde:</span>${Object.entries(PRESETS).map(([k, pr]) => `<button type="button" class="btn-sec" data-usrpreset="${k}">${esc(pr.nombre)}</button>`).join("")}</div>
      <div class="tbl-wrap" style="margin-top:10px"><table class="tbl usr-grid"><thead><tr><th>Sección</th><th class="c">Sin acceso</th><th class="c">Solo ver</th><th class="c">Ver y editar</th></tr></thead><tbody>${filas}</tbody></table></div>
      <div class="usr-resumen" id="usrResumen">${resumenPermisos({ permisos: pv })}</div>
      <div class="form-actions"><button class="btn-primary" id="usrGuardar">${f.id ? "Guardar cambios" : "Crear usuario"}</button><button class="btn-sec" id="usrCancelar">Cancelar</button></div>
    </div>`;
  }
  function wireUsuarios() {
    const c = content(), q = (id) => c.querySelector("#" + id);
    q("usrExportar").onclick = conCandado("exportar", async () => {
      const r = await api("exportar");
      if (!r || !r.ok) { toast("NO se exportó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(r)], { type: "application/json" }));
      a.download = `sueldos-${r.exportado.slice(0, 10)}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast("Listo: el archivo quedó en Descargas.");
    });
    if (q("usrNuevo")) q("usrNuevo").onclick = () => { usrForm = usrNuevo(); pintarUsuarios(); q("usrNombre") && c.querySelector("#usrNombre").focus(); };
    c.querySelectorAll("[data-usredit]").forEach(b => b.onclick = () => {
      const u = usuariosLista.find(x => x.id === +b.dataset.usredit);
      usrForm = { ...u, pin: "", permisos: { ...u.permisos } }; pintarUsuarios(); window.scrollTo(0, 0);
    });
    c.querySelectorAll("[data-usract]").forEach(b => b.onclick = conCandado("usuario", async () => {
      const u = usuariosLista.find(x => x.id === +b.dataset.usract);
      if (u.activo && !confirm(`¿Desactivar a ${u.nombre}? No va a poder entrar (si está adentro, sale en su próximo clic). Se puede volver a activar.`)) return;
      const r = await api("usuario_guardar", { id: u.id, nombre: u.nombre, montos: u.montos, permisos: u.permisos, activo: u.activo ? 0 : 1 });
      if (!r || !r.ok) { toast("NO se guardó: " + msgUsr(r), true); return; }
      usuariosLista = null; await renderUsuarios(); toast(u.activo ? `${u.nombre} desactivado.` : `${u.nombre} activado.`);
    }));
    c.querySelectorAll("[data-usrdel]").forEach(b => b.onclick = conCandado("usuario", async () => {
      const u = usuariosLista.find(x => x.id === +b.dataset.usrdel);
      if (!confirm(`¿Borrar el usuario ${u.nombre}? Lo que ya hizo queda en el Registro de cambios con su nombre.`)) return;
      const r = await api("usuario_borrar", { id: u.id });
      if (!r || !r.ok) { toast("NO se borró: " + msgUsr(r), true); return; }
      usuariosLista = null; await renderUsuarios(); toast(`Usuario ${u.nombre} borrado.`);
    }));
    if (!usrForm) return;
    const f = usrForm;
    const refrescar = () => { const pos = window.scrollY; pintarUsuarios(); window.scrollTo(0, pos); };
    q("usrNombre").oninput = (e) => { f.nombre = e.target.value; };
    q("usrPin").oninput = (e) => { e.target.value = e.target.value.replace(/\D/g, "").slice(0, 4); f.pin = e.target.value; };
    q("usrMontos").onchange = (e) => { f.montos = e.target.checked; refrescar(); };
    c.querySelectorAll("[data-usrperm]").forEach(r => r.onchange = () => {
      f.permisos[r.dataset.usrperm] = +r.value;
      c.querySelector("#usrResumen").innerHTML = resumenPermisos({ permisos: permisosLimpios(f.permisos, f.montos) });
    });
    c.querySelectorAll("[data-usrpreset]").forEach(b => b.onclick = () => {
      const pr = PRESETS[b.dataset.usrpreset];
      f.montos = pr.montos;
      f.permisos = pr.p ? { ...pr.p } : Object.fromEntries(Object.entries(SECCIONES_META).map(([sec, m]) => [sec, Math.max(...m.niveles)]));
      refrescar();
    });
    q("usrCancelar").onclick = () => { usrForm = null; pintarUsuarios(); };
    q("usrGuardar").onclick = conCandado("usuario", async () => {
      f.nombre = f.nombre.trim().replace(/\s+/g, " ");
      if (f.nombre.length < 2) { toast("Poné el nombre de usuario (al menos 2 letras).", true); return; }
      if (f.pin && !/^\d{4}$/.test(f.pin)) { toast("El PIN tiene que ser de 4 números.", true); return; }
      if (!f.id && !f.pin) { toast("Poné el PIN de 4 números.", true); return; }
      const perm = permisosLimpios(f.permisos, f.montos);
      if (!Object.values(perm).some(n => n > 0)) { toast("Habilitale al menos una sección.", true); return; }
      const r = await api("usuario_guardar", { id: f.id, nombre: f.nombre, pin: f.pin, montos: f.montos, permisos: perm, activo: f.activo });
      if (!r || !r.ok) { toast("NO se guardó: " + msgUsr(r), true); return; }
      const nuevo = !f.id;
      usrForm = null; usuariosLista = null;
      await renderUsuarios();
      toast(nuevo ? `Usuario ${f.nombre} creado. Ya puede entrar con su PIN.` : `Usuario ${f.nombre} guardado.`);
    });
  }
  function msgUsr(r) {
    const m = { nombre_largo: "el nombre tiene que tener entre 2 y 40 letras", nombre_invalido: "el nombre solo puede tener letras, números y espacios",
      nombre_reservado: "«Dueño» está reservado", nombre_repetido: "ya hay un usuario con ese nombre", pin_invalido: "el PIN tiene que ser de 4 números",
      pin_falta: "falta el PIN", sin_secciones: "habilitale al menos una sección (para que no entre, usá Desactivar)" };
    return (r && (m[r.error] || r.detalle || r.error)) || "sin respuesta del servidor";
  }

  /* ============================================================
     FERIADOS — la sección.
       · Lista del año: cada día con su nombre y tipo (Feriado / No laborable).
       · Tocar un feriado abre quién trabajó, por local: se tilda y se elige
         "cobra doble" (sus horas otra vez, en negro), "franco a favor" o
         "franco y pago" (el franco y además una parte de las horas, o todas, doble).
         Cada cambio se guarda solo y la fila dice si quedó guardado.
       · "Traer feriados nacionales": propone la lista del año para revisar
         (sacar, renombrar, cambiar el tipo) antes de guardar.
     ============================================================ */
  const TIPOS_FER = ["mensual", "semanal", "porhora", "refuerzo"];
  const TIPOS_FER_FRANCO = ["mensual", "semanal", "porhora"];
  /* Feriados nacionales para proponer. 'nota' = cosas a confirmar (los
     trasladables y los puentes los fija un decreto cada año). */
  const FERIADOS_NAC = {
    2026: [
      ["2026-01-01", "Año Nuevo", "feriado"], ["2026-02-16", "Carnaval", "feriado"], ["2026-02-17", "Carnaval", "feriado"],
      ["2026-03-23", "Puente turístico", "no_laborable"], ["2026-03-24", "Día de la Memoria por la Verdad y la Justicia", "feriado"],
      ["2026-04-02", "Malvinas (y Jueves Santo)", "feriado"], ["2026-04-03", "Viernes Santo", "feriado"],
      ["2026-05-01", "Día del Trabajador", "feriado"], ["2026-05-25", "Revolución de Mayo", "feriado"],
      ["2026-06-15", "Paso a la Inmortalidad de Güemes (17/6)", "feriado", "trasladable"],
      ["2026-06-20", "Paso a la Inmortalidad de Belgrano", "feriado"], ["2026-07-09", "Día de la Independencia", "feriado"],
      ["2026-07-10", "Puente turístico", "no_laborable"], ["2026-08-17", "Paso a la Inmortalidad de San Martín", "feriado", "trasladable"],
      ["2026-10-12", "Día del Respeto a la Diversidad Cultural", "feriado", "trasladable"],
      ["2026-11-09", "Visita del Papa León XIV", "feriado", "decretado aparte: confirmalo"],
      ["2026-11-23", "Día de la Soberanía Nacional (20/11)", "feriado", "trasladable"],
      ["2026-12-07", "Puente turístico", "no_laborable"], ["2026-12-08", "Inmaculada Concepción de María", "feriado"],
      ["2026-12-25", "Navidad", "feriado"],
    ],
    2027: [
      ["2027-01-01", "Año Nuevo", "feriado"], ["2027-02-08", "Carnaval", "feriado"], ["2027-02-09", "Carnaval", "feriado"],
      ["2027-03-24", "Día de la Memoria por la Verdad y la Justicia", "feriado"], ["2027-03-25", "Jueves Santo", "no_laborable"],
      ["2027-03-26", "Viernes Santo", "feriado"], ["2027-04-02", "Día del Veterano y de los Caídos en Malvinas", "feriado"],
      ["2027-05-01", "Día del Trabajador", "feriado"], ["2027-05-25", "Revolución de Mayo", "feriado"],
      ["2027-06-21", "Paso a la Inmortalidad de Güemes (17/6)", "feriado", "trasladable: fecha según la ley, confirmala"],
      ["2027-06-20", "Paso a la Inmortalidad de Belgrano", "feriado"], ["2027-07-09", "Día de la Independencia", "feriado"],
      ["2027-08-16", "Paso a la Inmortalidad de San Martín (17/8)", "feriado", "trasladable: fecha según la ley, confirmala"],
      ["2027-10-11", "Día del Respeto a la Diversidad Cultural (12/10)", "feriado", "trasladable: fecha según la ley, confirmala"],
      ["2027-11-20", "Día de la Soberanía Nacional", "feriado", "trasladable: confirmala"],
      ["2027-12-08", "Inmaculada Concepción de María", "feriado"], ["2027-12-25", "Navidad", "feriado"],
    ],
  };
  const DSEM_L = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  let ferAnio = HOY.getFullYear();
  let ferSel = null;          // id del feriado abierto
  let ferForm = null;         // alta / edición de un día
  let ferImport = null;       // lista propuesta para revisar
  const ferEstado = new Map();   // "feriadoId|empId" -> { e: "guardando"|"ok"|"error", msg }
  let ferPoner = null;           // "feriadoId|empId": formulario para poner su franco abierto
  let ferPonerFecha = "";
  /* BUSCAR POR EMPLEADO (14/12/2026, pedido del dueño: «ver qué feriados trabajó
     el empleado que busco y no estar buscando feriado por feriado»). Con alguien
     elegido quedan solo los feriados que trabajó, cada uno con lo suyo; la casilla
     muestra también los que no trabajó (para marcarlo en alguno). */
  let ferEmp = 0;
  let ferEmpTodos = false;
  const fechaLarga = (fi) => { const d = new Date(fi + "T00:00:00"); return `${DSEM_L[d.getDay()]} ${fi.slice(8, 10)}/${fi.slice(5, 7)}`; };
  const ferCerrado = (fi) => !!cierreDe(+fi.slice(0, 4), +fi.slice(5, 7) - 1);
  const ferMarca = (fid, empId) => feriadoTrab.find(t => t.feriadoId === fid && t.empId === empId) || null;
  // Horas de su día (todas sus franjas). Refuerzo: las del turno cargado ese día.
  function horasDiaFer(emp, fi) {
    if (emp.tipo === "refuerzo") return r2(turnos.filter(t => t.empId === emp.id && t.fecha === fi).reduce((s, t) => s + horasEntre(t.desde, t.hasta), 0));
    return r2(horasPorDia(emp));
  }
  /* Cuánto trabajó ese feriado, para elegir de un toque: [etiqueta, horas]. Horario cortado: el día, la mañana o la
     tarde (las horas de cada turno de su ficha); de corrido: el día o la mitad. Refuerzo: las de su turno cargado. */
  function duracionesFer(emp, fi) {
    const hDia = horasDiaFer(emp, fi);
    if (emp.tipo === "refuerzo" || !(hDia > 0)) return [];
    if (franjasEmp(emp) === 2) {
      const m = r2(horasTurno(emp, 1)), t = r2(horasTurno(emp, 2));
      if (m !== t) return [["Día entero", hDia], ["Mañana", m], ["Tarde", t]];
    }
    return [["Día entero", hDia], ["Medio día", r2(hDia / 2)]];
  }
  // Valor hora con el que se le paga un feriado (0 = todavía no se sabe)
  function vhFeriado(emp0, fi) {
    const d = new Date(fi + "T00:00:00");
    const i = etapaIdx(emp0, fi), emp = i < 0 ? emp0 : empEtapa(emp0, i);     // el acuerdo que regía ese día
    if (emp.tipo === "semanal") { const l = getLunes(d), he = horasEfectivas(emp, l.getFullYear(), l.getMonth()); return he > 0 ? valorBaseSemana(emp, l) / he : 0; }
    const c = costoMensualEtapa(emp, d.getFullYear(), d.getMonth());
    if (c.valorHora > 0) return c.valorHora;
    return emp.tipo !== "refuerzo" && regMes(emp, d.getFullYear(), d.getMonth()) !== "negro" ? vhRecibo(emp, d.getFullYear(), d.getMonth()) : 0;
  }
  /* Sugerencia de francos por un feriado trabajado (el dueño elige): si trabajó
     su día entero, 2; medio día, 1. Sin horario en la ficha, en turnos de 4,5 hs. */
  const francosValor = (horas, hDia) => Math.max(1, Math.min(2, Math.round((+horas || 0) / (hDia > 0 ? hDia / 2 : HORAS_FRANCO))));
  // ¿Puede figurar ese día? Tipo que cobra feriados y vigente
  const empFerOk = (e, fi) => TIPOS_FER.includes(e.tipo) && (!e.ingreso || e.ingreso <= fi)
    && (+e.activo !== 0 || (e.fechaCierre && fi <= e.fechaCierre));

  /* Lo de UN empleado en UN feriado, en una línea: cómo se le compensó. */
  function ferEmpTxt(f, e) {
    const mk = ferMarca(f.id, e.id);
    if (!mk) return `<span class="mut">No trabajó</span>`;
    const hDia = horasDiaFer(e, f.fecha), vh = vhFeriado(e, f.fecha);
    const plata = (hs) => (YO.montos && vh > 0 ? ` (+ ${ars(hs * vh)})` : "");
    if (mk.modo === "pago") return `<b>Trabajó ${fmtHoras(mk.horas)} hs</b> · 💵 cobra doble${plata(mk.horas)}`;
    const fv = +mk.francos || francosValor(mk.horas, hDia), cr = ferCreditos(e).find(c => c.id === f.id);
    let t = `<b>Trabajó ${fmtHoras(mk.horas)} hs</b> · 🌴 ${frTxt(fv)}${cr && cr.usado ? (cr.queda > 0 ? ` · queda ${fmtFr(cr.queda)}` : " · ✓ puesto") : " · sin poner"}`;
    if (mk.modo === "ambos") t += ` · 💵 ${fmtHoras(+mk.horasPago || 0)} hs doble${plata(+mk.horasPago || 0)}`;
    return t;
  }
  /* El resumen del año de un empleado: cuántos feriados trabajó y cómo se le compensaron. */
  function ferEmpResumenHTML(e, lista) {
    const suyos = lista.filter(f => f.tipo === "feriado" && ferMarca(f.id, e.id));
    if (!suyos.length) return `<div class="fer-emp-res"><b>${esc(e.nombre)}</b> no trabajó ningún feriado en ${ferAnio}.</div>`;
    let nPago = 0, hsPago = 0, plata = 0, sinValor = 0, frGan = 0, frQueda = 0;
    for (const f of suyos) {
      const mk = ferMarca(f.id, e.id), vh = vhFeriado(e, f.fecha);
      const hp = mk.modo === "pago" ? +mk.horas || 0 : mk.modo === "ambos" ? +mk.horasPago || 0 : 0;
      if (hp > 0) { nPago++; hsPago += hp; if (vh > 0) plata += hp * vh; else sinValor++; }
      if (mk.modo !== "pago") {
        frGan += +mk.francos || francosValor(mk.horas, horasDiaFer(e, f.fecha));
        const cr = ferCreditos(e).find(c => c.id === f.id); frQueda += cr ? cr.queda : 0;
      }
    }
    const partes = [];
    if (nPago) partes.push(`💵 ${nPago} a cobrar doble: ${fmtHoras(r2(hsPago))} hs${YO.montos ? ` · ${ars(plata)}${sinValor ? ` <span class="mut">(${sinValor} sin valor hora aún)</span>` : ""}` : ""}`);
    if (frGan) partes.push(`🌴 ${frTxt(r2(frGan))} ganados${frQueda > 0 ? ` · <b class="fer-queda">${fmtFr(r2(frQueda))} sin poner</b>` : " · todos puestos"}`);
    return `<div class="fer-emp-res"><b>${esc(e.nombre)}</b> trabajó <b>${suyos.length} feriado${suyos.length > 1 ? "s" : ""}</b> en ${ferAnio}${partes.length ? ` — ${partes.join(" · ")}` : ""}.</div>`;
  }

  function renderFeriados() {
    const todosDelAnio = feriados.filter(f => +f.fecha.slice(0, 4) === ferAnio);
    const empSel = ferEmp ? empleados.find(e => e.id === ferEmp) || null : null;
    if (ferEmp && !empSel) ferEmp = 0;
    const lista = empSel && !ferEmpTodos ? todosDelAnio.filter(f => f.tipo === "feriado" && ferMarca(f.id, empSel.id)) : todosDelAnio;
    /* A quién se puede buscar: los que cobran feriados o tienen alguno marcado. */
    const buscables = empleados.filter(e => TIPOS_FER.includes(e.tipo) || feriadoTrab.some(t => t.empId === e.id))
      .sort((a, b) => (+a.activo === 0) - (+b.activo === 0) || a.nombre.localeCompare(b.nombre, "es"));
    const hoyISO = isoDate(HOY);
    const anios = [...new Set([...feriados.map(f => +f.fecha.slice(0, 4)), HOY.getFullYear(), HOY.getFullYear() + 1])].sort();
    const soloVer = !puede("feriados");
    let h = `<div class="page-head"><div class="head-nav"><h3>Feriados</h3>
        <div class="mes-nav"><button class="nav-btn" id="ferPrev" aria-label="Año anterior"${ferAnio <= Math.min(...anios) ? " disabled" : ""}>◀</button>
          <div class="mes-box"><div class="l">Año</div><div class="d">${ferAnio}</div></div>
          <button class="nav-btn" id="ferNext" aria-label="Año siguiente"${ferAnio >= Math.max(...anios) ? " disabled" : ""}>▶</button></div>
        ${puede("feriados") ? `<button class="btn-sec" id="ferTraer" title="Propone los feriados nacionales de ${ferAnio}: los revisás antes de guardar">⬇ Traer feriados nacionales</button>
          <button class="btn-primary" id="ferNuevo">+ Agregar día</button>` : ""}
        <label class="fer-buscar">Empleado <select id="ferEmp"><option value="0">Todos</option>${buscables.map(e =>
          `<option value="${e.id}"${e.id === ferEmp ? " selected" : ""}>${esc(e.nombre)}${+e.activo === 0 ? " (de baja)" : ""}</option>`).join("")}</select></label>
        ${empSel ? `<label class="fer-buscar-todos"><input type="checkbox" id="ferEmpTodos"${ferEmpTodos ? " checked" : ""}> Ver también los que no trabajó</label>` : ""}</div></div>
      <div class="fer-ley"><span class="fer-chip t-feriado">Feriado</span> el que trabaja <b>cobra sus horas doble</b> (en negro, aunque esté en blanco) o se le da <b>franco</b>: <b>2 francos</b> si trabajó el día entero, <b>1</b> si fue un turno. O <b>franco y pago</b>: el franco y además se le paga doble una parte de las horas (o todas). A cada uno elegile si trabajó el <b>día entero</b> o <b>medio día</b> (o escribí las horas): se le paga o se le da franco por lo que trabajó. El que no viene <b>no pierde nada</b>: no es falta.
        <span class="fer-chip t-no_laborable">No laborable</span> día normal: se paga simple y si no viene es falta.</div>
      ${FRANCO_INFO_HTML}
      ${soloVer ? `<div class="banner-solover">👁 Tenés <b>Feriados</b> solo para ver: podés mirar todo, pero no cambiar nada.</div>` : ""}`;
    if (ferImport) h += ferImportHTML();
    if (ferForm) h += ferFormHTML(ferForm);
    if (empSel) h += ferEmpResumenHTML(empSel, todosDelAnio);

    if (empSel && !lista.length) {
      h += todosDelAnio.length ? "" : `<div class="empty-state">No hay feriados cargados en ${ferAnio}.</div>`;
    } else if (!lista.length) {
      h += `<div class="empty-state">No hay feriados cargados en ${ferAnio}.${puede("feriados") ? ` Tocá <b>⬇ Traer feriados nacionales</b> para cargarlos de una, o <b>+ Agregar día</b>.` : ""}</div>`;
    } else {
      const prox = lista.find(f => f.fecha >= hoyISO);
      const desdePend = isoDate(new Date(ANIO_TRABAJO, MES_TRABAJO, 1));
      h += `<div class="fer-lista">`;
      for (const f of lista) {
        const marcas = feriadoTrab.filter(t => t.feriadoId === f.id);
        const nPago = marcas.filter(t => t.modo === "pago").length, nFr = marcas.filter(t => t.modo === "franco").length, nAmb = marcas.filter(t => t.modo === "ambos").length;
        const abierto = ferSel === f.id && f.tipo === "feriado";
        const estado = f.tipo !== "feriado" ? `<span class="mut">Día normal</span>`
          : empSel ? ferEmpTxt(f, empSel)
          : marcas.length ? `<b>${marcas.length} trabajaron</b>${nPago ? ` · ${nPago} cobra${nPago > 1 ? "n" : ""} doble` : ""}${nFr ? ` · ${nFr} franco${nFr > 1 ? "s" : ""} a favor` : ""}${nAmb ? ` · ${nAmb} franco y pago` : ""}`
          // Pendiente solo desde el mes que se está liquidando (lo anterior ya se pagó)
          : f.fecha <= hoyISO && f.fecha >= desdePend && !ferCerrado(f.fecha) ? `<span class="fer-pend">Marcá quién trabajó</span>` : `<span class="mut">Nadie marcado</span>`;
        h += `<div class="fer-dia${abierto ? " abierto" : ""}${f.fecha < hoyISO ? " paso" : ""}${prox && prox.id === f.id ? " prox" : ""}" data-ferdia="${f.id}">
          <button type="button" class="fer-fila" data-feropen="${f.id}"${f.tipo !== "feriado" ? " disabled" : ""} aria-expanded="${abierto}">
            <span class="fer-fecha">${fechaLarga(f.fecha)}</span>
            <span class="fer-nom">${esc(f.nombre)}${prox && prox.id === f.id ? ` <span class="fer-prox">${f.fecha === hoyISO ? "hoy" : "próximo"}</span>` : ""}</span>
            <span class="fer-chip t-${f.tipo}">${f.tipo === "feriado" ? "Feriado" : "No laborable"}</span>
            <span class="fer-est">${ferCerrado(f.fecha) ? "🔒 " : ""}${estado}</span>
            ${f.tipo === "feriado" ? `<span class="fer-flecha">${abierto ? "▴" : "▾"}</span>` : `<span class="fer-flecha"></span>`}
          </button>
          ${puede("feriados") && !ferCerrado(f.fecha) ? `<span class="fer-acc"><button class="btn-icon" data-feredit="${f.id}" title="Cambiar fecha, nombre o tipo">✎</button>
            <button class="btn-icon" data-ferdel="${f.id}" title="Borrar este día">✕</button></span>` : `<span class="fer-acc"></span>`}
        </div>`;
        if (abierto) h += ferPanelHTML(f);
      }
      h += `</div>`;
    }
    h += ferSaldosHTML();
    content().innerHTML = h;
    wireFeriados();
  }

  /* Panel de un feriado: la gente de ese día, por local */
  function ferPanelHTML(f) {
    const fi = f.fecha, cerrado = ferCerrado(fi), soloVer = !puede("feriados");
    const gente = empleados.filter(e => (empFerOk(e, fi) || ferMarca(f.id, e.id)) && (!ferEmp || e.id === ferEmp));
    if (!gente.length) return `<div class="fer-panel"><div class="empty-state">No hay empleados que trabajen por horas o sueldo ese día.</div></div>`;
    const grupos = new Map();
    for (const e of gente) { const l = localDeEmp(e.id, fi); if (!grupos.has(l)) grupos.set(l, []); grupos.get(l).push(e); }
    const orden = [...grupos.keys()].sort((a, b) => (a === 0) - (b === 0) || String((locales.find(l => l.id === a) || {}).nombre).localeCompare(String((locales.find(l => l.id === b) || {}).nombre), "es"));
    let totPlata = 0, totFr = 0, sinValor = 0;
    let h = `<div class="fer-panel">${cerrado ? `<div class="banner-cerrado">🔒 ${MESES[+fi.slice(5, 7) - 1]} está cerrado: no se puede cambiar.</div>` : ""}`;
    for (const lid of orden) {
      const loc = lid ? (locales.find(l => l.id === lid) || {}).nombre || "Local" : "Sin local asignado";
      const emps = grupos.get(lid).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
      const libres = emps.filter(e => !ferMarca(f.id, e.id) && !enVacaciones(e.id, fi) && empFerOk(e, fi) && horasDiaFer(e, fi) > 0);
      h += `<div class="fer-grupo"><div class="fer-gt"><span>${esc(loc)}</span>${!cerrado && !soloVer && libres.length > 1
        ? `<button type="button" class="link-btn" data-fertodos="${f.id}|${libres.map(e => e.id).join(",")}">✓ Todos trabajaron (${libres.length})</button>` : ""}</div>`;
      for (const e of emps) {
        const mk = ferMarca(f.id, e.id), vac = enVacaciones(e.id, fi);
        const hDia = horasDiaFer(e, fi);
        const horas = mk ? mk.horas : hDia;
        const vh = vhFeriado(e, fi);
        const est = ferEstado.get(`${f.id}|${e.id}`);
        let res = "";
        if (mk && mk.modo === "pago") {
          if (YO.montos) { if (vh > 0) { res = `+ ${ars(horas * vh)}`; totPlata += horas * vh; } else { res = `<span class="mut" title="Falta el sueldo o valor hora de ese mes: se calcula cuando lo cargues">sin valor hora aún</span>`; sinValor++; } }
          else res = `cobra ${fmtHoras(horas)} hs más`;
        } else if (mk) {
          const fv = +mk.francos || francosValor(horas, hDia), cr = ferCreditos(e).find(c => c.id === f.id);
          res = `${frTxt(fv)}${cr && cr.usado ? (cr.queda > 0 ? ` · queda ${fmtFr(cr.queda)}` : " · ✓ puesto") : " · sin poner"}`;
          totFr += fv;
          if (mk.modo === "ambos") {           // y además se le pagan doble sus horasPago
            const hp = +mk.horasPago || 0;
            if (YO.montos && vh > 0) { res += `<br>+ ${ars(hp * vh)}`; totPlata += hp * vh; }
            else { res += `<br>+ ${fmtHoras(hp)} hs doble`; if (YO.montos) sinValor++; }
          }
        }
        const dis = cerrado || soloVer || vac || (est && est.e === "guardando");   // mientras guarda, la fila espera
        h += `<div class="fer-emp${mk ? " on" : ""}${vac ? " vac" : ""}" data-feremp="${f.id}|${e.id}">
          <label class="fer-chk"><input type="checkbox" data-fertrab${mk ? " checked" : ""}${dis ? " disabled" : ""}>
            <span><b>${esc(e.nombre)}</b><small>${tipoLabel[e.tipo]}${e.cargo ? " · " + esc(e.cargo) : ""}${vac ? " · 🏖 de vacaciones" : ""}</small></span></label>
          <div class="fer-modo" role="radiogroup" aria-label="Cómo se le compensa">
            <button type="button" data-fermodo="pago" class="${mk && mk.modo === "pago" ? "sel" : ""}"${!mk || dis ? " disabled" : ""}>💵 Cobra doble</button>
            <button type="button" data-fermodo="franco" class="${mk && mk.modo === "franco" ? "sel" : ""}"${!mk || dis || !TIPOS_FER_FRANCO.includes(e.tipo) ? " disabled" : ""}
              title="${TIPOS_FER_FRANCO.includes(e.tipo) ? "No se le paga: suma un franco a favor para tomarse otro día" : "Este tipo de acuerdo no tiene francos"}">🌴 Franco a favor</button>
            <button type="button" data-fermodo="ambos" class="${mk && mk.modo === "ambos" ? "sel" : ""}"${!mk || dis || !TIPOS_FER_FRANCO.includes(e.tipo) ? " disabled" : ""}
              title="${TIPOS_FER_FRANCO.includes(e.tipo) ? "Las dos cosas: un franco a favor y además se le paga doble una parte de las horas (o todas)" : "Este tipo de acuerdo no tiene francos"}">🌴+💵 Franco y pago</button>
          </div>
          <div class="fer-dur">${duracionesFer(e, fi).length ? `<div class="fer-modo" role="radiogroup" aria-label="Cuánto trabajó">${duracionesFer(e, fi).map(([l, hs]) =>
              `<button type="button" data-ferdur="${hs}" class="${mk && r2(mk.horas) === hs ? "sel" : ""}"${dis ? " disabled" : ""} title="${l}: ${fmtHoras(hs)} hs">${l}</button>`).join("")}</div>` : ""}
            <label class="fer-hs" title="Horas que trabajó ese feriado: elegí arriba o escribí otra cantidad"><input type="text" inputmode="decimal" class="in-horas" data-ferhs value="${mk || hDia ? fmtHoras(horas) : ""}" placeholder="hs"${dis ? " disabled" : ""}> hs</label></div>
          <span class="fer-res">${res}</span>
          <span class="fer-st">${est ? (est.e === "guardando" ? `<span class="est-g">guardando…</span>` : est.e === "ok" ? `<span class="est-ok">✓ guardado</span>` : `<span class="est-err" title="${esc(est.msg || "")}">✕ no se guardó</span>`) : ""}</span>
        </div>${mk && mk.modo !== "pago" ? ferFrancoLineaHTML(f, e, mk, dis, soloVer || (est && est.e === "guardando"), vh) : ""}`;
      }
      h += `</div>`;
    }
    h += `<div class="fer-tot">${YO.montos ? `Se suma a la liquidación de ${MESES[+fi.slice(5, 7) - 1]}: <b>${ars(totPlata)}</b> en negro` : ""}${totFr ? `${YO.montos ? " · " : ""}<b>${frTxt(totFr)}</b> (${diasDeFrancos(totFr)}) por este feriado` : ""}${sinValor ? ` · <span class="mut">${sinValor} sin valor hora todavía</span>` : ""}</div></div>`;
    return h;
  }

  /* Franco por un feriado: cuánto le corresponde (2 o 1), los ya puestos en
     el mapa y "+ Poner franco" (el día y el turno, después del feriado).
     Franco y pago: además, cuántas de sus horas se le pagan doble. */
  // dis: no se cambia cuánto le corresponde (ej. el mes del feriado está cerrado). disPoner: no se pone ni saca el franco
  function ferFrancoLineaHTML(f, e, mk, dis, disPoner, vh) {
    const nf = franjasEmp(e), fv = +mk.francos;
    const cr = ferCreditos(e).find(c => c.id === f.id) || { puestos: [], usado: 0, queda: fv };
    const turno = (fr) => nf === 2 ? (fr === 1 ? " mañana" : " tarde") : "";
    const porDia = new Map();
    for (const p of cr.puestos) { if (!porDia.has(p.fecha)) porDia.set(p.fecha, []); porDia.get(p.fecha).push(p.fr); }
    const chips = [...porDia].map(([fi, frs]) => {
      const entero = frs.length >= nf, cerr = ferCerrado(fi);
      return `<span class="fer-pu" title="Franco por este feriado: ya figura en el mapa del mes">🌴★ ${fechaLarga(fi)}${entero ? "" : turno(frs[0])}${disPoner || cerr ? "" : ` <button type="button" class="btn-icon" data-fersacar="${fi}|${entero ? 0 : frs[0]}" title="Sacar este franco del mapa">✕</button>`}</span>`;
    }).join("");
    const abierto = ferPoner === `${f.id}|${e.id}` && cr.queda > 0 && !disPoner;
    let h = `<div class="fer-fr" data-ferfr="${f.id}|${e.id}">
      <span class="fer-fr-l">Le corresponde</span>
      <div class="fer-modo" role="radiogroup" aria-label="Cuánto franco le corresponde">
        <button type="button" data-fercant="2" class="${fv === 2 ? "sel" : ""}"${dis ? " disabled" : ""} title="Día entero libre: mañana y tarde (9 hs)">2 francos · día entero</button>
        <button type="button" data-fercant="1" class="${fv === 1 ? "sel" : ""}"${dis || nf < 2 ? " disabled" : ""} title="${nf < 2 ? "Trabaja de corrido: el franco es de día entero (2)" : "Un turno libre, mañana o tarde (4,5 hs)"}">1 franco · un turno</button>
      </div>
      ${mk.modo === "ambos" ? `<label class="fer-hs fer-hp" title="Cuántas de las ${fmtHoras(mk.horas)} hs que trabajó se le pagan doble, además del franco">y se le pagan doble
        <input type="text" inputmode="decimal" class="in-horas" data-ferhp value="${fmtHoras(+mk.horasPago || 0)}"${dis ? " disabled" : ""}> hs${YO.montos && vh > 0 ? ` <b>(+ ${ars((+mk.horasPago || 0) * vh)})</b>` : ""}</label>` : ""}
      ${chips}
      ${cr.queda > 0 && !disPoner && !abierto ? `<button type="button" class="btn-sec fer-pon-btn" data-ferponer>+ Poner franco${cr.puestos.length ? ` (queda ${frTxt(cr.queda)})` : ""}</button>` : ""}`;
    if (abierto) {
      const min = isoDate(addDias(new Date(f.fecha + "T00:00:00"), 1));
      const opc = [];
      if (cr.queda + 1e-9 >= 2) opc.push([0, "Día entero (2 francos)"]);
      if (nf === 2) { opc.push([1, "Mañana (1 franco)"]); opc.push([2, "Tarde (1 franco)"]); }
      h += `<span class="fer-poner"><label>Día <input type="date" data-ferpfecha min="${min}" value="${esc(ferPonerFecha)}"></label>
        <label>Turno <select data-ferpfr>${opc.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
        <button type="button" class="btn-primary" data-ferpok>Poner</button><button type="button" class="btn-sec" data-ferpno>Cancelar</button></span>`;
    }
    return h + `</div>`;
  }

  /* Francos por feriados trabajados: lo que dio cada feriado, lo puesto y lo que queda */
  function ferSaldosHTML() {
    const filas = empleados.filter(e => !ferEmp || e.id === ferEmp).map(e => {
      const cr = ferCreditos(e);
      if (!cr.length) return null;
      const sum = (k) => r2(cr.reduce((s, c) => s + c[k], 0));
      return { e, gan: sum("credito"), usado: sum("usado"), queda: sum("queda"), pend: cr.filter(c => c.queda > 0) };
    }).filter(Boolean);
    if (!filas.length) return "";
    return `<div class="fer-saldos"><h4>🌴 Francos por feriados trabajados</h4>
      ${FRANCO_INFO_HTML}<p class="hist-ayuda">Cada feriado trabajado a franco le da <b>2 francos</b> (día entero) o <b>1</b> (un turno). Se pone desde el feriado con <b>+ Poner franco</b>, siempre después del feriado,
        y en el mapa del mes figura como <b>🌴★ franco por feriado</b>: no gasta los francos de su ficha. Si en Registros o en la planilla se le marca un franco y ya usó los de su ficha, sale solo del feriado más viejo que tenga pendiente.</p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Empleado</th><th class="c">Le dieron</th><th class="c">Puestos</th><th class="c">Sin poner</th><th>De qué feriado</th></tr></thead><tbody>
      ${filas.map(x => `<tr><td><b>${esc(x.e.nombre)}</b></td><td class="c">${fmtFr(x.gan)}</td><td class="c">${fmtFr(x.usado)}</td>
        <td class="c"><b class="${x.queda > 0 ? "fer-queda" : "mut"}">${fmtFr(x.queda)}</b></td>
        <td class="sub">${x.pend.map(c => `${esc(c.nombre)} ${c.fecha.slice(8, 10)}/${c.fecha.slice(5, 7)}: ${fmtFr(c.queda)}`).join(" · ") || "—"}</td></tr>`).join("")}
      </tbody></table></div></div>`;
  }

  function ferFormHTML(f) {
    return `<div class="form-panel fer-form"><h4>${f.id ? "Cambiar el día" : "Agregar un día"}</h4>
      <div class="grid3">
        <div class="field"><label>Fecha</label><input type="date" id="ferFecha" value="${esc(f.fecha)}"></div>
        <div class="field"><label>Nombre</label><input id="ferNombre" maxlength="120" value="${esc(f.nombre)}" placeholder="Ej. Día de la Independencia"></div>
        <div class="field"><label>Tipo</label><div class="fer-tipos">
          <label><input type="radio" name="ferTipo" value="feriado"${f.tipo === "feriado" ? " checked" : ""}> <b>Feriado</b> <span class="mut">— cobra doble o franco</span></label>
          <label><input type="radio" name="ferTipo" value="no_laborable"${f.tipo === "no_laborable" ? " checked" : ""}> <b>No laborable</b> <span class="mut">— día normal</span></label></div></div>
      </div>
      <div class="form-actions"><button class="btn-primary" id="ferGuardar">${f.id ? "Guardar cambios" : "Agregar"}</button><button class="btn-sec" id="ferCancelar">Cancelar</button></div></div>`;
  }

  function ferImportHTML() {
    const ya = new Set(feriados.map(f => f.fecha));
    const n = ferImport.filter(x => x.on && !ya.has(x.fecha)).length;
    return `<div class="form-panel fer-imp"><h4>Feriados nacionales ${ferImport.anio} — revisá antes de guardar</h4>
      <p class="hist-ayuda">Destildá los que no correspondan y corregí nombre o tipo. Los <b>trasladables</b> y los <b>puentes</b> los fija un decreto cada año: si cambió la fecha, guardalo y después corregila con ✎.</p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th class="c">✓</th><th>Fecha</th><th>Nombre</th><th>Tipo</th><th></th></tr></thead><tbody>
      ${ferImport.map((x, i) => { const est = ya.has(x.fecha); return `<tr class="${est ? "ro" : ""}">
        <td class="c"><input type="checkbox" data-impon="${i}"${x.on && !est ? " checked" : ""}${est ? " disabled" : ""}></td>
        <td>${fechaLarga(x.fecha)}/${x.fecha.slice(2, 4)}</td>
        <td><input class="cell" data-impnom="${i}" value="${esc(x.nombre)}" maxlength="120" style="width:100%"${est ? " disabled" : ""}></td>
        <td><select data-imptipo="${i}"${est ? " disabled" : ""}><option value="feriado"${x.tipo === "feriado" ? " selected" : ""}>Feriado</option><option value="no_laborable"${x.tipo === "no_laborable" ? " selected" : ""}>No laborable</option></select></td>
        <td>${est ? `<span class="badge bg">ya está</span>` : x.nota ? `<span class="badge bo" title="${esc(x.nota)}">${esc(x.nota)}</span>` : ""}</td></tr>`; }).join("")}
      </tbody></table></div>
      <div class="form-actions"><button class="btn-primary" id="impGuardar"${n ? "" : " disabled"}>Guardar ${n} día${n === 1 ? "" : "s"}</button><button class="btn-sec" id="impCancelar">Cancelar</button></div></div>`;
  }

  const ERR_FER = { fecha_invalida: "revisá la fecha", nombre_vacio: "poné el nombre", fecha_repetida: "ya hay un día cargado en esa fecha",
    mes_cerrado: "ese mes está cerrado (reabrilo desde la Liq. mensual)", no_laborable: "un no laborable no se paga: es un día normal",
    tipo_sin_feriado: "este tipo de acuerdo no cobra feriados", empleado_inactivo: "ese día no trabajaba (ingreso o baja)",
    de_vacaciones: "ese día está de vacaciones", tipo_sin_francos: "no tiene francos en su acuerdo", horas_invalidas: "las horas tienen que ser más de 0 y hasta 24", horas_pago_invalidas: "las horas que se pagan tienen que ser más de 0 y hasta las que trabajó",
    francos_invalidos: "son 2 francos (día entero) o 1 (un turno)", sin_franco_feriado: "ese feriado no le da franco (cobra doble o no lo trabajó)",
    franco_antes_feriado: "el franco tiene que ser después del feriado", franco_domingo: "el domingo no hace falta franco", no_trabaja_ese_dia: "ese día de la semana no trabaja",
    cubre_ese_dia: "ese día cubre a otra persona (cambialo en Registros)", franja_invalida: "ese turno no existe en su horario",
    feriado_inexistente: "ese día ya no existe (recargá)", empleado_inexistente: "ese empleado ya no existe", datos_invalidos: "revisá los datos" };
  const msgFer = (r) => (r && ((r.error !== "server" && r.detalle) || ERR_FER[r.error] || r.detalle || r.error)) || "sin respuesta del servidor";


  async function ferGuardarMarca(fid, empId, cambio) {
    const f = feriados.find(x => x.id === fid), emp = empleados.find(e => e.id === empId);
    if (!f || !emp) return;
    if ((ferEstado.get(`${fid}|${empId}`) || {}).e === "guardando") return;      // un cambio por vez en cada fila
    const previa = ferMarca(fid, empId);
    const hDia = horasDiaFer(emp, f.fecha);
    const nueva = cambio.trabajo === false ? null : {
      feriadoId: fid, empId, fecha: f.fecha, modo: cambio.modo || (previa ? previa.modo : "pago"),
      horas: cambio.horas != null ? cambio.horas : (previa ? previa.horas : hDia) };
    if (nueva && !(nueva.horas > 0)) { toast(`${emp.nombre}: poné cuántas horas trabajó ese feriado.`, true); if (!previa) renderFeriados(); return; }
    // A franco: lo que eligió el dueño (2 o 1); si no, el que ya tenía, salvo que cambien las horas (medio día da 1,
    // el día entero 2); si no, la sugerencia por horas
    // Franco y pago: si no se eligió, 1 franco (un turno; de corrido, el día) y se paga lo que el franco no cubre;
    // si el franco ya cubre lo que trabajó (ej. medio día), se le pagan igual todas sus horas: franco Y pago
    if (nueva) nueva.francos = nueva.modo === "pago" ? 0
      : cambio.francos != null ? +cambio.francos
      : cambio.horas == null && previa && previa.modo === nueva.modo && +previa.francos ? +previa.francos
      : nueva.modo === "ambos" ? 1 : francosValor(nueva.horas, hDia);
    if (nueva && nueva.francos === 1 && franjasEmp(emp) < 2) nueva.francos = 2;        // de corrido: día entero
    if (nueva) {
      const cubre = r2(nueva.francos * (hDia > 0 ? hDia / 2 : HORAS_FRANCO)), resto = r2(nueva.horas - cubre);
      nueva.horasPago = nueva.modo !== "ambos" ? 0
        : cambio.horasPago != null ? cambio.horasPago
        : cambio.horas == null && cambio.francos == null && previa && previa.modo === "ambos" && +previa.horasPago > 0 ? +previa.horasPago
        : resto > 0 ? resto : nueva.horas;
    }
    const key = `${fid}|${empId}`;
    // Se ve al instante; si el servidor no lo acepta, vuelve atrás
    const sinEsta = feriadoTrab.filter(t => !(t.feriadoId === fid && t.empId === empId));
    feriadoTrab = nueva ? [...sinEsta, { ...nueva }] : sinEsta;
    ferEstado.set(key, { e: "guardando" });
    renderFeriados();
    const body = { feriadoId: fid, empId, trabajo: !!nueva, modo: nueva ? nueva.modo : "pago", horas: nueva ? nueva.horas : 0,
                   ...(nueva && nueva.modo !== "pago" ? { francos: nueva.francos, unidad: "turno" } : {}),
                   ...(nueva && nueva.modo === "ambos" ? { horasPago: nueva.horasPago } : {}) };
    let r = await api("feriado_marcar", body);
    /* Ya tiene puesto en el mapa el franco de este feriado y con el cambio sobra
       (pasa a cobrar doble, se desmarca o baja a ½): se pregunta y se saca. */
    if (r && r.error === "tiene_francos") {
      const que = !nueva ? "Si lo desmarcás" : nueva.modo === "pago" ? "Si pasa a cobrar doble" : "Si le corresponde 1 franco (un turno)";
      r = confirm(`${emp.nombre} ya tiene puesto el franco por este feriado: ${r.txt}.\n\n${que}, ${r.n === 1 ? "ese franco se saca" : "esos francos se sacan"} del mapa del mes (vuelve a ser un día de trabajo).\n\n¿Seguís?`)
        ? await api("feriado_marcar", { ...body, borrarFrancos: 1 }) : { cancelado: true };
    }
    // Al volver se rehace sobre lo que hay AHORA (otras filas pudieron guardarse mientras tanto)
    const sinEstaHoy = () => feriadoTrab.filter(t => !(t.feriadoId === fid && t.empId === empId));
    if (!r || !r.ok) {
      feriadoTrab = previa ? [...sinEstaHoy(), previa] : sinEstaHoy();
      if (r && r.cancelado) ferEstado.delete(key);
      else { ferEstado.set(key, { e: "error", msg: msgFer(r) }); toast(`NO se guardó ${emp.nombre}: ${msgFer(r)}`, true); }
    } else {
      feriadoTrab = r.fila ? [...sinEstaHoy(), { ...r.fila, horas: +r.fila.horas, francos: +r.fila.francos, horasPago: +r.fila.horasPago || 0 }] : sinEstaHoy();
      ferEstado.set(key, { e: "ok" });
      cacheMesDatos = new Map();
      if (r.quitados) { await cargar(); toast(`${emp.nombre}: se sacó del mapa el franco que tenía puesto por este feriado.`); }
      else if (r.cubiertos && r.cubiertos.length) { await cargar(); toast(`${emp.nombre} tenía franco de más (falta) el ${r.cubiertos.map(x => fechaLarga(x)).join(", ")}: ahora lo cubre este feriado.`); }
    }
    if (tab === "feriados") renderFeriados();
  }

  function wireFeriados() {
    const c = content(), q = (id) => c.querySelector("#" + id);
    const anios = [...new Set([...feriados.map(f => +f.fecha.slice(0, 4)), HOY.getFullYear(), HOY.getFullYear() + 1])];
    if (q("ferPrev")) q("ferPrev").onclick = () => { ferAnio = Math.max(Math.min(...anios), ferAnio - 1); ferSel = null; renderFeriados(); };
    if (q("ferNext")) q("ferNext").onclick = () => { ferAnio = Math.min(Math.max(...anios), ferAnio + 1); ferSel = null; renderFeriados(); };
    if (q("ferEmp")) q("ferEmp").onchange = (ev) => { ferEmp = +ev.target.value || 0; ferEmpTodos = false; ferSel = null; renderFeriados(); };
    if (q("ferEmpTodos")) q("ferEmpTodos").onchange = (ev) => { ferEmpTodos = ev.target.checked; renderFeriados(); };
    c.querySelectorAll("[data-feropen]").forEach(b => b.onclick = () => { const id = +b.dataset.feropen; ferSel = ferSel === id ? null : id; renderFeriados(); });
    if (q("ferNuevo")) q("ferNuevo").onclick = () => { ferForm = { id: 0, fecha: `${ferAnio}-01-01`, nombre: "", tipo: "feriado" }; ferImport = null; renderFeriados(); q("ferFecha") && c.querySelector("#ferFecha").focus(); };
    c.querySelectorAll("[data-feredit]").forEach(b => b.onclick = () => { const f = feriados.find(x => x.id === +b.dataset.feredit); ferForm = { ...f }; ferImport = null; renderFeriados(); window.scrollTo(0, 0); });
    c.querySelectorAll("[data-ferdel]").forEach(b => b.onclick = conCandado("feriado", async () => {
      const f = feriados.find(x => x.id === +b.dataset.ferdel);
      const n = feriadoTrab.filter(t => t.feriadoId === f.id).length;
      const nFr = Object.values(asist).filter(v => asistFerId(v) === f.id).length;
      if (!confirm(`¿Borrar ${f.nombre} (${fechaLarga(f.fecha)})?${n ? `\n\nTiene ${n} persona${n > 1 ? "s" : ""} marcada${n > 1 ? "s" : ""} como que trabajó: se borra${n > 1 ? "n" : ""} también y deja${n > 1 ? "n" : ""} de pagarse.` : ""}${nFr ? `\n\nY se sacan del mapa los francos puestos por este feriado (${nFr} turno${nFr > 1 ? "s" : ""}).` : ""}`)) return;
      const r = await api("feriado_borrar", { id: f.id });
      if (!r || !r.ok) { toast("NO se borró: " + msgFer(r), true); return; }
      await cargar(); renderFeriados(); toast(`${f.nombre} borrado.`);
    }));
    // Alta / edición de un día
    if (ferForm) {
      q("ferCancelar").onclick = () => { ferForm = null; renderFeriados(); };
      q("ferGuardar").onclick = conCandado("feriado", async () => {
        const fecha = q("ferFecha").value, nombre = q("ferNombre").value.trim();
        const tipo = (c.querySelector("input[name=ferTipo]:checked") || {}).value || "feriado";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { toast("Elegí la fecha.", true); return; }
        if (!nombre) { toast("Poné el nombre del día.", true); return; }
        const body = { id: ferForm.id, fecha, nombre, tipo };
        let r = await api("feriado_guardar", body);
        if (r && r.error === "tiene_marcas") {
          if (!confirm(`Pasarlo a No laborable borra a las ${r.n} persona${r.n > 1 ? "s" : ""} marcada${r.n > 1 ? "s" : ""} como que trabajó (dejan de cobrar el feriado o el franco)${r.francos ? ` y saca del mapa los francos ya puestos por este feriado (${r.francos} turno${r.francos > 1 ? "s" : ""})` : ""}.\n\n¿Seguís?`)) return;
          r = await api("feriado_guardar", { ...body, borrarMarcas: 1 });
        }
        if (!r || !r.ok) { toast("NO se guardó: " + msgFer(r), true); return; }
        ferForm = null; ferAnio = +fecha.slice(0, 4);
        await cargar(); renderFeriados(); toast("Guardado.");
      });
    }
    // Traer los nacionales
    if (q("ferTraer")) q("ferTraer").onclick = () => {
      const base = FERIADOS_NAC[ferAnio];
      if (!base) { toast(`No tengo la lista de ${ferAnio}: cargalos con + Agregar día.`, true); return; }
      ferImport = base.map(([fecha, nombre, tipo, nota]) => ({ fecha, nombre, tipo, nota: nota || "", on: true })).sort((a, b) => a.fecha.localeCompare(b.fecha));
      ferImport.anio = ferAnio; ferForm = null; renderFeriados();
    };
    if (ferImport) {
      const repintar = () => { const btn = q("impGuardar"); const ya = new Set(feriados.map(f => f.fecha)); const n = ferImport.filter(x => x.on && !ya.has(x.fecha)).length;
        btn.disabled = !n; btn.textContent = `Guardar ${n} día${n === 1 ? "" : "s"}`; };
      c.querySelectorAll("[data-impon]").forEach(el => el.onchange = () => { ferImport[+el.dataset.impon].on = el.checked; repintar(); });
      c.querySelectorAll("[data-impnom]").forEach(el => el.oninput = () => { ferImport[+el.dataset.impnom].nombre = el.value; });
      c.querySelectorAll("[data-imptipo]").forEach(el => el.onchange = () => { ferImport[+el.dataset.imptipo].tipo = el.value; });
      q("impCancelar").onclick = () => { ferImport = null; renderFeriados(); };
      q("impGuardar").onclick = conCandado("feriado", async () => {
        const ya = new Set(feriados.map(f => f.fecha));
        const dias = ferImport.filter(x => x.on && !ya.has(x.fecha)).map(x => ({ fecha: x.fecha, nombre: x.nombre.trim(), tipo: x.tipo }));
        if (dias.some(d => !d.nombre)) { toast("Hay un día sin nombre.", true); return; }
        const r = await api("feriados_importar", { dias });
        if (!r || !r.ok) { toast("NO se guardó: " + msgFer(r), true); return; }
        ferImport = null;
        await cargar(); renderFeriados();
        toast(`Listo: ${r.agregados} día${r.agregados === 1 ? "" : "s"} cargado${r.agregados === 1 ? "" : "s"}${r.cerrados && r.cerrados.length ? ` (${r.cerrados.length} de meses cerrados no se cargaron)` : ""}.`);
      });
    }
    // Quién trabajó
    c.querySelectorAll("[data-feremp]").forEach(row => {
      const [fid, empId] = row.dataset.feremp.split("|").map(Number);
      const chk = row.querySelector("[data-fertrab]");
      const hs = row.querySelector("[data-ferhs]");
      // Al tildar se usan las horas del casillero (las de su turno, o las que se escribieron)
      if (chk) chk.onchange = () => { const v = hs ? leerHoras(hs.value) : null;
        ferGuardarMarca(fid, empId, chk.checked ? { trabajo: true, ...(v > 0 ? { horas: r2(v) } : {}) } : { trabajo: false }); };
      row.querySelectorAll("[data-fermodo]").forEach(b => b.onclick = () => { const mk = ferMarca(fid, empId); if (mk && mk.modo !== b.dataset.fermodo) ferGuardarMarca(fid, empId, { modo: b.dataset.fermodo }); });
      // Día entero / medio día: si no estaba marcado, lo marca como que trabajó
      row.querySelectorAll("[data-ferdur]").forEach(b => b.onclick = () => { const mk = ferMarca(fid, empId), v = +b.dataset.ferdur;
        if (!mk || r2(mk.horas) !== v) ferGuardarMarca(fid, empId, { trabajo: true, horas: v }); });
      if (hs) {
        const guardarHs = () => { const v = leerHoras(hs.value); const mk = ferMarca(fid, empId);
          if (!mk) return;
          if (v == null || isNaN(v) || !(v > 0) || v > 24) { toast("Las horas tienen que ser más de 0 y hasta 24.", true); hs.value = fmtHoras(mk.horas); return; }
          if (r2(v) !== r2(mk.horas)) ferGuardarMarca(fid, empId, { horas: r2(v) }); };
        hs.onchange = guardarHs;
        hs.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); hs.blur(); } };
      }
    });
    c.querySelectorAll("[data-ferfr]").forEach(box => {
      const [fid, empId] = box.dataset.ferfr.split("|").map(Number);
      const f = feriados.find(x => x.id === fid), emp = empleados.find(x => x.id === empId);
      box.querySelectorAll("[data-fercant]").forEach(b => b.onclick = () => {
        const mk = ferMarca(fid, empId), v = +b.dataset.fercant;
        if (mk && +mk.francos !== v) ferGuardarMarca(fid, empId, { francos: v });
      });
      // Franco y pago: cuántas horas se le pagan doble (más de 0 y hasta las que trabajó)
      const hp = box.querySelector("[data-ferhp]");
      if (hp) {
        hp.onchange = () => { const v = leerHoras(hp.value), mk = ferMarca(fid, empId);
          if (!mk) return;
          if (v == null || isNaN(v) || !(v > 0) || r2(v) > r2(mk.horas)) { toast(`Las horas que se pagan tienen que ser más de 0 y hasta las ${fmtHoras(mk.horas)} que trabajó.`, true); hp.value = fmtHoras(+mk.horasPago || 0); return; }
          if (r2(v) !== r2(+mk.horasPago || 0)) ferGuardarMarca(fid, empId, { horasPago: r2(v) }); };
        hp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); hp.blur(); } };
      }
      const pon = box.querySelector("[data-ferponer]");
      if (pon) pon.onclick = () => { ferPoner = `${fid}|${empId}`; ferPonerFecha = ""; renderFeriados(); const i = content().querySelector(`[data-ferfr="${fid}|${empId}"] [data-ferpfecha]`); if (i) i.focus(); };
      const no = box.querySelector("[data-ferpno]");
      if (no) no.onclick = () => { ferPoner = null; renderFeriados(); };
      const inF = box.querySelector("[data-ferpfecha]");
      if (inF) inF.onchange = () => { ferPonerFecha = inF.value; };
      const ok = box.querySelector("[data-ferpok]");
      if (ok) ok.onclick = conCandado("ferfranco", async () => {
        const fecha = box.querySelector("[data-ferpfecha]").value, franja = +box.querySelector("[data-ferpfr]").value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { toast("Elegí el día del franco.", true); return; }
        if (fecha <= f.fecha) { toast(`El franco tiene que ser después del feriado (${fechaLarga(f.fecha)}).`, true); return; }
        ok.disabled = true;
        const r = await api("feriado_franco", { feriadoId: fid, empId, fecha, franja, on: 1 });
        ok.disabled = false;
        if (!r || !r.ok) { toast("NO se puso el franco: " + msgFer(r), true); return; }
        ferPoner = null; ferPonerFecha = "";
        await cargar(); if (tab === "feriados") renderFeriados();
        toast(`${emp.nombre}: franco el ${fechaLarga(fecha)}${franja ? (franja === 1 ? " a la mañana" : " a la tarde") : ""} por ${f.nombre}. Ya figura en el mapa del mes.`);
      });
      box.querySelectorAll("[data-fersacar]").forEach(b => b.onclick = conCandado("ferfranco", async () => {
        const [fecha, fr] = b.dataset.fersacar.split("|");
        if (!confirm(`¿Sacar del mapa el franco de ${emp.nombre} del ${fechaLarga(fecha)}?\n\nEse día vuelve a ser de trabajo y el franco de ${f.nombre} queda para ponerlo otro día.`)) return;
        const r = await api("feriado_franco", { feriadoId: fid, empId, fecha, franja: +fr, on: 0 });
        if (!r || !r.ok) { toast("NO se sacó: " + msgFer(r), true); return; }
        await cargar(); if (tab === "feriados") renderFeriados();
        toast("Franco sacado del mapa.");
      }));
    });
    c.querySelectorAll("[data-fertodos]").forEach(b => b.onclick = conCandado("fertodos", async () => {
      const [fid, ids] = b.dataset.fertodos.split("|");
      for (const id of ids.split(",").map(Number)) await ferGuardarMarca(+fid, id, { trabajo: true });
    }));
  }

  /* ============================================================
     🎁 AGUINALDO — cargado a mano, por semestre. Una fila por cada uno que
     lo cobra (casilla de la ficha) y trabajó en el semestre: si le
     corresponde (se destilda solo para ese semestre), el monto EN MANO que
     escribe el dueño (la cuenta de ley queda en gris, de referencia) y en
     cuántas cuotas se paga: los sábados de junio o diciembre, repartido al
     peso, la última con el redondeo. Las fechas y los montos se cambian; la
     última cuota se ajusta sola para que sumen el total.
     POR BANCO (Mixto y en blanco): el neto del RECIBO DE AGUINALDO, que se
     importa del PDF y se guarda aparte del recibo del mes.
     Cada pago (en mano o por banco) queda con el día, el monto y quién lo
     cargó; nunca más de lo que falta.
     El que se va en el semestre cobra el proporcional en su liquidación
     final (sacDelMes), salvo que acá se le asigne a mano.
     ============================================================ */
  const AGUI_MIN = 2026 * 2 + 1;           // el primero a mano: 2do semestre 2026 (año × 2 + semestre − 1)
  let agIdx = HOY.getFullYear() * 2 + (HOY.getMonth() <= 5 ? 0 : 1);
  let agPago = null;                       // formulario de pago abierto: { empId, medio: "mano" | "banco" }
  let agRecPrev = null;                    // recibos de aguinaldo leídos del PDF, todavía sin guardar
  const ERR_AGUI = { datos_invalidos: "faltan datos", monto_invalido: "el monto no es válido", cuota_fecha: "una cuota no tiene una fecha válida",
    cuota_monto: "cada cuota tiene que ser de más de $0", cuotas_cantidad: "son de 1 a 4 cuotas", cuotas_suma: "las cuotas no suman el monto",
    tiene_pagos: "ya tiene pagos este semestre: anulalos antes de destildarlo", sin_asignar: "no tiene monto en mano asignado",
    sin_recibo: "todavía no tiene el recibo de aguinaldo", neto_invalido: "el neto no es válido",
    tiene_pagos_banco: "ya tiene pagos por banco: anulalos antes de borrar el recibo", no_existe: "ya no estaba",
    fecha_invalida: "la fecha no es válida", medio_invalido: "falta si es en mano o por banco" };
  const errAgui = (r) => ERR_AGUI[r && r.error] || (r && (r.detalle || r.error)) || "sin respuesta del servidor";
  /* Cuotas propuestas: los sábados del mes de pago (junio o diciembre) que
     todavía no pasaron (si no alcanzan, los últimos n), con el total
     repartido al peso y el redondeo en la última. */
  function aguiCuotas(anio, sem, n, total) {
    const mes = sem === 1 ? 5 : 11, sab = [];
    for (let d = new Date(anio, mes, 1); d.getMonth() === mes; d = addDias(d, 1)) if (d.getDay() === 6) sab.push(isoDate(d));
    const prox = sab.filter(f => f >= isoDate(HOY));
    const fechas = prox.length >= n ? prox.slice(0, n) : sab.slice(-n);
    const base = Math.floor(total / n);
    return fechas.map((fecha, i) => ({ fecha, monto: i < n - 1 ? base : r2(total - base * (n - 1)) }));
  }
  /* Quiénes van en la pantalla del semestre, y quiénes se fueron y lo cobran en
     su liquidación final (sacDelMes: bajas desde SAC_DESDE; las de antes, acá) */
  function aguiFilas(anio, sem) {
    const meses = [0, 1, 2, 3, 4, 5].map(i => i + (sem === 1 ? 0 : 6)), fin = isoDate(new Date(anio, meses[5] + 1, 0));
    const filas = [], bajas = [];
    for (const e of empleados) {
      const a = aguiDe(e.id, anio, sem), trab = meses.filter(i => diasTrabajadosMes(e, anio, i) > 0);
      if (!a && !(TIPOS_AGUI.includes(e.tipo) && +e.cobraAgui && trab.length)) continue;
      if (!a && +e.activo === 0 && e.fechaCierre && e.fechaCierre <= fin
          && +e.fechaCierre.slice(0, 4) * 12 + +e.fechaCierre.slice(5, 7) - 1 >= SAC_DESDE) { bajas.push(e); continue; }
      const pagos = aguiPagos.filter(p => p.empId === e.id && p.anio === anio && p.sem === sem);
      const rec = aguiRecibos.find(r => r.empId === e.id && r.anio === anio && r.sem === sem);
      const fa = a || { corresponde: +e.cobraAgui, monto: null, cuotas: [] };
      filas.push({ emp: e, a: fa, pagos, rec, est: aguiEstado(fa, pagos, rec),
        mano: !trab.length || trab.some(i => regMes(e, anio, i) !== "blanco"),     // en blanco todo el semestre: va todo por recibo
        banco: !!rec || trab.some(i => regMes(e, anio, i) !== "negro"),          // Mixto o en blanco: tiene recibo de aguinaldo
        reg: regMes(e, anio, trab.length ? trab[trab.length - 1] : meses[5]), ley: sacLegal(e, anio, sem, meses[5]) });
    }
    const porNombre = (x, y) => x.nombre.localeCompare(y.nombre, "es");
    filas.sort((x, y) => porNombre(x.emp, y.emp));
    bajas.sort(porNombre);
    return { filas, bajas };
  }
  /* Lo pagado y el saldo, en mano y por banco. Las cuotas se van cubriendo en
     orden: una está paga (✓) cuando lo pagado en mano alcanza a cubrirla con
     las anteriores. */
  function aguiEstado(a, pagos, rec) {
    const pagadoDe = (medio) => r2(pagos.filter(p => p.medio === medio).reduce((t, p) => t + p.monto, 0));
    const pagado = pagadoDe("mano"), pagadoB = pagadoDe("banco");
    let acum = 0;
    const cuotas = (a.cuotas || []).map(c => { acum = r2(acum + c.monto); return { ...c, paga: pagado >= acum - 0.005, falta: r2(Math.min(c.monto, Math.max(0, acum - pagado))) }; });
    return { pagado, saldo: r2(Math.max(0, (+a.monto || 0) - pagado)), cuotas, pagadoB, saldoB: rec ? r2(Math.max(0, rec.neto - pagadoB)) : 0 };
  }
  function renderAguinaldo() {
    agIdx = Math.max(AGUI_MIN, agIdx);
    const anio = Math.floor(agIdx / 2), sem = agIdx % 2 + 1, edita = puede("aguinaldo"), mesPago = sem === 1 ? "junio" : "diciembre";
    const agMax = HOY.getFullYear() * 2 + (HOY.getMonth() <= 5 ? 1 : 2);   // hasta el semestre que viene
    const { filas, bajas } = aguiFilas(anio, sem);
    let h = `<div class="page-head"><div class="head-nav"><h3>🎁 Aguinaldo</h3>
        <div class="mes-nav"><button class="nav-btn" id="agPrev" aria-label="Semestre anterior"${agIdx <= AGUI_MIN ? " disabled" : ""}>◀</button>
          <div class="mes-box"><div class="l">${sem === 1 ? "1er" : "2do"} semestre</div><div class="d">${anio}</div></div>
          <button class="nav-btn" id="agNext" aria-label="Semestre siguiente"${agIdx >= agMax ? " disabled" : ""}>▶</button></div></div>
        ${edita && filas.some(f => f.banco) ? `<div class="toolbar"><button class="btn-sec" id="agRecImportar">⬆ Importar recibo de aguinaldo (PDF)</button></div>
          <input type="file" id="agRecFile" accept="application/pdf,.pdf" style="display:none">` : ""}</div>
      <div class="ag-ayuda">Escribí cuánto le das <b>en mano</b> a cada uno. En gris, la <b>cuenta de ley</b> de la parte en negro
        (½ del mejor sueldo en negro del semestre × días trabajados ÷ 180)${edita ? ": tocala para usarla" : ""}. Elegí en cuántas <b>cuotas</b>:
        se proponen los sábados de ${mesPago}, repartido al peso. Podés cambiar las fechas y los montos; la última cuota se ajusta sola
        para que sumen el total. Lo <b>por banco</b> (Mixto y en blanco) es el neto del <b>recibo de aguinaldo</b> del contador: importalo del PDF.
        Cada vez que le das plata, tocá <b>💵 Pagar</b> o <b>🏦 Pagar</b>: queda el día, el monto y quién lo cargó.
        Quién lo cobra se marca en la ficha («Cobra aguinaldo»); acá se lo sacás solo para este semestre.</div>`;
    if (agRecPrev) h += aguiRecPrevHTML(anio, sem, filas);
    if (!filas.length) h += `<div class="empty-state">Nadie cobra aguinaldo el ${sem === 1 ? "1er" : "2do"} semestre ${anio}. Se marca en la ficha de cada empleado («Cobra aguinaldo»).</div>`;
    else {
      const les = filas.filter(f => f.a.corresponde), sum = (fn) => les.reduce((t, f) => t + fn(f), 0);
      h += `<div class="tbl-wrap"><table class="tbl ag-tbl"><thead><tr><th>Empleado</th><th class="c">Le corresponde</th>
          <th class="r">Cuenta de ley</th><th class="r">En mano</th><th>Cuotas (sábados de ${mesPago})</th><th>Pagado en mano</th><th>Por banco</th></tr></thead><tbody>
        ${filas.map(f => aguiFilaHTML(f, edita)).join("")}</tbody>
        <tfoot><tr><td colspan="3">${filas.length} persona${filas.length === 1 ? "" : "s"} · le corresponde a ${les.length}</td>
          <td class="r">${ars(sum(f => +f.a.monto || 0))}</td><td></td>
          <td>Pagado ${ars(sum(f => f.est.pagado))} · falta ${ars(sum(f => f.est.saldo))}</td>
          <td>Neto ${ars(sum(f => f.rec ? f.rec.neto : 0))} · falta ${ars(sum(f => f.est.saldoB))}</td></tr></tfoot></table></div>`;
    }
    if (bajas.length) h += `<p class="hist-ayuda">Se fueron en el semestre: cobran el proporcional en su liquidación final — ${bajas.map(e => esc(e.nombre)).join(", ")}.</p>`;
    content().innerHTML = h;
    wireAguinaldo(anio, sem, filas);
  }
  function aguiFilaHTML(f, edita) {
    const e = f.emp, a = f.a, est = f.est, off = !a.corresponde, dis = off || !edita ? " disabled" : "", ley = f.ley;
    const leyTxt = !f.mano ? `<span class="mut">—</span>` : !ley ? `<span class="mut">sin sueldo en negro</span>`
      : `${edita && !off ? `<button type="button" class="ag-ley" data-agley="${ley.calc}"` : `<span class="ag-ley"`} title="½ de ${ars(ley.mejor)} (mejor sueldo en negro, ${MESES[ley.mejorMes]}) × ${ley.dias}/180 días">${ars(ley.calc)}${edita && !off ? "</button>" : "</span>"}
        ${ley.faltan.length ? `<div class="sub">sin datos de ${ley.faltan.map(i => MESES[i]).join(", ")}</div>` : ""}`;
    const ult = est.cuotas.length - 1;
    // Con pagos, la cantidad de cuotas queda fija y las cuotas pagas no se tocan
    const cuotasTxt = !f.mano || !(a.monto > 0) ? `<span class="mut">—</span>`
      : `<select data-agn${est.pagado > 0 ? " disabled" : dis}>${[1, 2, 3, 4].map(n => `<option value="${n}"${n === est.cuotas.length ? " selected" : ""}>${n} cuota${n > 1 ? "s" : ""}</option>`).join("")}</select>
        <div class="ag-cuotas">${est.cuotas.map((c, i) => { const d = c.paga ? " disabled" : dis; return `<div class="ag-cuota${c.paga ? " paga" : ""}"><input type="date" data-agfecha="${i}" value="${esc(c.fecha)}"${d}>
          ${i < ult ? `<input type="text" inputmode="decimal" class="in-monto" data-agcm="${i}" value="${fmtMonto(c.monto)}"${d}>` : `<b>$ ${fmtMonto(c.monto)}</b>`}${c.paga ? ` <span class="ag-ok" title="Paga">✓</span>` : c.falta < c.monto ? ` <span class="mut">falta ${ars(c.falta)}</span>` : ""}</div>`; }).join("")}</div>`;
    // Lo pagado de un lado (en mano o por banco), con su botón para pagar lo que falta
    const pagosHTML = (medio, pagado, saldo, btn) => {
      // Los pagados desde la caja del ERP (egreso «Sueldos» con este aguinaldo) se anulan en la caja, no acá
      const lista = f.pagos.filter(p => p.medio === medio).map(p => `<div>${fechaDMA(p.fecha)} · <b>${ars(p.monto)}</b> · ${esc(p.quien)}${p.caja
        ? ` <span class="mut" title="Salió de la caja como pago de aguinaldo: si está mal, se anula en la caja">· de la caja</span>`
        : edita ? ` <button type="button" class="btn-icon" data-aganular="${p.id}" title="Anular este pago${medio === "mano" ? " (la cuota vuelve a quedar pendiente)" : ""}">✕</button>` : ""}</div>`).join("");
      return `<div>${saldo > 0 ? `Pagado <b>${ars(pagado)}</b> · falta <b>${ars(saldo)}</b>` : `<span class="ag-ok">✓ Todo pago</span>`}</div>
        ${lista ? `<div class="ag-pagos">${lista}</div>` : ""}
        ${edita && !off && saldo > 0 && !(agPago && agPago.empId === e.id && agPago.medio === medio) ? `<button type="button" class="btn-sec ag-pagar" data-agpagar="${medio}">${btn} Pagar</button>` : ""}`;
    };
    const manoTxt = !f.mano || !(a.monto > 0) ? `<span class="mut">—</span>` : pagosHTML("mano", est.pagado, est.saldo, "💵");
    const bancoTxt = !f.banco ? `<span class="mut">—</span>` : !f.rec ? `<span class="mut">falta el recibo</span>`
      : `<div>Neto del recibo <b>${ars(f.rec.neto)}</b>${edita && !est.pagadoB ? ` <button type="button" class="btn-icon" data-agrecborrar title="Borrar el recibo de aguinaldo">✕</button>` : ""}</div>
        ${pagosHTML("banco", est.pagadoB, est.saldoB, "🏦")}`;
    const prox = est.cuotas.find(c => !c.paga), enForm = agPago && agPago.empId === e.id ? agPago.medio : "";
    return `<tr data-agemp="${e.id}"${off ? ` class="ag-off"` : ""}>
      <td><b>${esc(e.nombre)}</b><div class="sub">${esc(regLabel[f.reg] || "")}</div></td>
      <td class="c"><input type="checkbox" data-agcorr${a.corresponde ? " checked" : ""}${edita ? "" : " disabled"}></td>
      <td class="r ag-gris">${leyTxt}</td>
      <td class="r">${f.mano ? `<input type="text" inputmode="decimal" class="in-monto ag-monto" data-agmonto value="${fmtMonto(a.monto)}" placeholder="$"${dis}>` : `<span class="mut">todo por recibo</span>`}</td>
      <td>${cuotasTxt}</td><td class="ag-estado">${manoTxt}</td><td class="ag-estado">${bancoTxt}</td></tr>
      ${enForm ? `<tr class="ag-pago-form" data-agpagoform="${e.id}"><td colspan="7">
        <span>Pago ${enForm === "mano" ? "en mano" : "por banco"} a <b>${esc(e.nombre)}</b>:</span>
        <input type="date" data-agpfecha value="${isoDate(HOY)}">
        <input type="text" inputmode="decimal" class="in-monto" data-agpmonto value="${fmtMonto(enForm === "mano" ? (prox ? prox.falta : est.saldo) : est.saldoB)}">
        <span class="mut">falta ${ars(enForm === "mano" ? est.saldo : est.saldoB)}</span>
        <button type="button" class="btn-primary" data-agpok>Registrar pago</button>
        <button type="button" class="btn-sec" data-agpno>Cancelar</button></td></tr>` : ""}`;
  }
  // Revisión de los recibos de aguinaldo leídos del PDF: a quién va cada uno y su neto
  function aguiRecPrevHTML(anio, sem, filas) {
    const mesSem = sem === 1 ? 5 : 11;
    const opciones = (sel) => `<option value="0">— Elegí a quién va —</option>` + filas.filter(f => f.banco)
      .map(f => `<option value="${f.emp.id}"${f.emp.id === sel ? " selected" : ""}>${esc(f.emp.nombre)}</option>`).join("");
    return `<div class="form-panel ag-rec-prev"><div class="sub-head"><span>Recibos de aguinaldo del PDF → ${sem === 1 ? "1er" : "2do"} semestre ${anio}. <b>Todavía no se guardó nada.</b></span></div>
      <table class="tbl"><thead><tr><th>En el PDF</th><th>Va a</th><th class="r">Neto</th><th class="r">Costo total</th></tr></thead><tbody>
      ${agRecPrev.map((r, i) => `<tr data-agrp="${i}"><td><b>${esc(r.nombre_pdf)}</b><div class="sub">${r.mes >= 0 ? `${MESES[r.mes]} ${r.anio}` : "sin período"}${r.mes >= 0 && (+r.anio !== anio || r.mes !== mesSem) ? ` · ⚠ no es ${MESES[mesSem]} ${anio}` : ""}${(r.avisos || []).length ? ` · ${esc(r.avisos.join(" "))}` : ""}</div></td>
        <td><select data-agrpemp>${opciones(r.empId)}</select>${aguiRecibos.some(x => x.empId === r.empId && x.anio === anio && x.sem === sem) ? `<div class="sub">ya tiene uno: se reemplaza</div>` : ""}</td>
        <td class="r"><input type="text" inputmode="decimal" class="in-monto" data-agrpneto value="${fmtMonto(r.neto)}"></td><td class="r">${ars(r.costo_total)}</td></tr>`).join("")}
      </tbody></table>
      <div class="form-actions"><button type="button" class="btn-sec" id="agRecNo">Cancelar</button><button type="button" class="btn-primary" id="agRecOk">Guardar recibos</button></div></div>`;
  }
  // Guarda lo de una persona en el semestre: lo que ya tenía + los cambios
  async function aguiGuardar(emp, anio, sem, cambios) {
    const a = aguiDe(emp.id, anio, sem) || { corresponde: +emp.cobraAgui, monto: null, cuotas: [] };
    const r = await api("agui_guardar", { empId: emp.id, anio, sem, corresponde: a.corresponde, monto: a.monto, cuotas: a.cuotas, ...cambios });
    if (!r || !r.ok) toast(`${emp.nombre}: NO se guardó: ${errAgui(r)}`, true);
    else await cargar();
    if (tab === "aguinaldo") renderAguinaldo();
  }
  async function aguiLeerPDF(archivo, filas) {
    const fd = new FormData();
    fd.append("archivo", archivo);
    const res = await fetch("api.php?accion=import_recibo", { method: "POST", body: fd, headers: { "X-App-V": String(APP_V) } });
    if (res.status === 401) { location.href = "index.php"; return; }
    const d = await res.json().catch(() => ({ error: "respuesta inválida del servidor" }));
    if (d.error) { toast(d.detalle || "No se pudo leer el PDF: " + d.error, true); return; }
    const ok = new Set(filas.filter(f => f.banco).map(f => f.emp.id));
    agRecPrev = d.recibos.map(r => ({ ...r, empId: ok.has(r.empIdSugerido) ? r.empIdSugerido : 0 }));
    renderAguinaldo();
  }
  async function aguiGuardarRecibos(anio, sem) {
    const listos = agRecPrev.filter(r => r.empId > 0);
    if (!listos.length) { toast("Elegí a quién va cada recibo.", true); return; }
    if (new Set(listos.map(r => r.empId)).size < listos.length) { toast("Hay dos recibos para la misma persona: dejá uno solo.", true); return; }
    const guardados = [], errores = [];
    for (const r of listos) {
      const resp = await api("agui_recibo_guardar", { empId: r.empId, anio, sem, neto: r.neto, bruto: r.bruto, costo_total: r.costo_total, nombre_pdf: r.nombre_pdf });
      if (resp && resp.ok) guardados.push(r);
      else errores.push(`${(empleados.find(e => e.id === r.empId) || {}).nombre}: ${errAgui(resp)}`);
    }
    // Si alguno falla, lo que no se guardó queda en pantalla para corregirlo (sin volver a subir el PDF)
    agRecPrev = errores.length ? agRecPrev.filter(r => !guardados.includes(r)) : null;
    await cargar(); renderAguinaldo();
    if (errores.length) toast(`Guardé ${guardados.length}. Fallaron: ${errores.join(" · ")}`, true);
    else toast(`${listos.length} recibo${listos.length === 1 ? "" : "s"} de aguinaldo guardado${listos.length === 1 ? "" : "s"}.`);
  }
  function wireAguinaldo(anio, sem, filas) {
    const c = content();
    c.querySelector("#agPrev").onclick = () => { agIdx--; agPago = agRecPrev = null; renderAguinaldo(); };
    c.querySelector("#agNext").onclick = () => { agIdx++; agPago = agRecPrev = null; renderAguinaldo(); };
    const file = c.querySelector("#agRecFile");
    if (file) {
      c.querySelector("#agRecImportar").onclick = () => file.click();
      file.onchange = () => { if (file.files[0]) conCandado("aguipdf", () => aguiLeerPDF(file.files[0], filas))(); };
    }
    if (agRecPrev) {
      c.querySelectorAll("tr[data-agrp]").forEach(tr => {
        const r = agRecPrev[+tr.dataset.agrp];
        tr.querySelector("[data-agrpemp]").onchange = (ev) => { r.empId = +ev.target.value; renderAguinaldo(); };
        tr.querySelector("[data-agrpneto]").onchange = (ev) => {
          const v = leerMonto(ev.target.value);
          if (v > 0) r.neto = v; else { toast("Revisá el neto: no se entiende.", true); renderAguinaldo(); }
        };
      });
      c.querySelector("#agRecNo").onclick = () => { agRecPrev = null; renderAguinaldo(); };
      c.querySelector("#agRecOk").onclick = conCandado("aguirec", () => aguiGuardarRecibos(anio, sem));
    }
    c.querySelectorAll("tr[data-agemp]").forEach(tr => {
      const { emp, a, est } = filas.find(f => f.emp.id === +tr.dataset.agemp);
      const guardar = (cambios) => conCandado("agui" + emp.id, () => aguiGuardar(emp, anio, sem, cambios))();
      // Cambia una cuota (o el total): la última se ajusta para que sigan sumando el total
      const conUltima = (cuotas, total) => {
        const ult = cuotas.length - 1, resto = r2(total - cuotas.slice(0, ult).reduce((t, x) => t + x.monto, 0));
        if (!(resto > 0)) { toast(`Las cuotas pasan el total (${ars(total)}): la última quedaría en ${ars(resto)}.`, true); renderAguinaldo(); return null; }
        cuotas[ult].monto = resto;
        return cuotas;
      };
      // Monto nuevo: sin pagos, las cuotas se proponen de nuevo; con pagos, se ajusta la última
      const ponerMonto = (v) => {
        if (!(v > 0) || !est.pagado) { guardar({ monto: v, cuotas: v > 0 ? aguiCuotas(anio, sem, Math.max(1, a.cuotas.length), v) : [] }); return; }
        const cuotas = conUltima(a.cuotas.map(x => ({ ...x })), v);
        if (cuotas) guardar({ monto: v, cuotas });
      };
      const el = (s) => tr.querySelector(s);
      if (el("[data-agcorr]")) el("[data-agcorr]").onchange = (ev) => guardar({ corresponde: ev.target.checked ? 1 : 0 });
      if (el("[data-agley]")) el("[data-agley]").onclick = (ev) => ponerMonto(+ev.currentTarget.dataset.agley);
      if (el("[data-agmonto]")) el("[data-agmonto]").onchange = (ev) => {
        const v = leerMonto(ev.target.value);
        if (Number.isNaN(v) || v < 0) { toast("Revisá el monto: no se entiende.", true); return; }
        ponerMonto(v);
      };
      if (el("[data-agn]")) el("[data-agn]").onchange = (ev) => guardar({ cuotas: aguiCuotas(anio, sem, +ev.target.value, a.monto) });
      tr.querySelectorAll("[data-agfecha]").forEach(i => i.onchange = () => {
        if (!i.value) { toast("Poné la fecha de la cuota.", true); renderAguinaldo(); return; }
        guardar({ cuotas: a.cuotas.map((x, j) => j === +i.dataset.agfecha ? { ...x, fecha: i.value } : x) });
      });
      tr.querySelectorAll("[data-agcm]").forEach(i => i.onchange = () => {
        const v = leerMonto(i.value), cuotas = a.cuotas.map(x => ({ ...x }));
        if (!(v > 0)) { toast("Cada cuota tiene que ser de más de $0.", true); renderAguinaldo(); return; }
        cuotas[+i.dataset.agcm].monto = v;
        if (conUltima(cuotas, a.monto)) guardar({ cuotas });
      });
      tr.querySelectorAll("[data-agpagar]").forEach(b => b.onclick = () => { agPago = { empId: emp.id, medio: b.dataset.agpagar }; renderAguinaldo(); });
      tr.querySelectorAll("[data-aganular]").forEach(b => b.onclick = conCandado("aguianular", async () => {
        const p = aguiPagos.find(x => x.id === +b.dataset.aganular);
        if (!p || !confirm(`¿Anular el pago de ${ars(p.monto)} ${p.medio === "mano" ? "en mano" : "por banco"} del ${fechaDMA(p.fecha)} a ${emp.nombre}?${p.medio === "mano" ? "\n\nLa cuota vuelve a quedar pendiente." : ""}`)) return;
        const r = await api("agui_anular", { id: p.id });
        if (!r || !r.ok) { toast("NO se anuló: " + errAgui(r), true); return; }
        await cargar(); renderAguinaldo(); toast("Pago anulado.");
      }));
      if (el("[data-agrecborrar]")) el("[data-agrecborrar]").onclick = conCandado("aguirecborrar", async () => {
        if (!confirm(`¿Borrar el recibo de aguinaldo de ${emp.nombre}? Lo podés volver a importar del PDF.`)) return;
        const r = await api("agui_recibo_borrar", { empId: emp.id, anio, sem });
        if (!r || !r.ok) { toast("NO se borró: " + errAgui(r), true); return; }
        await cargar(); renderAguinaldo(); toast("Recibo de aguinaldo borrado.");
      });
    });
    const form = c.querySelector("tr[data-agpagoform]");
    if (!form) return;
    const emp = empleados.find(e => e.id === +form.dataset.agpagoform);
    form.querySelector("[data-agpno]").onclick = () => { agPago = null; renderAguinaldo(); };
    form.querySelector("[data-agpok]").onclick = conCandado("aguipagar", async () => {
      const fecha = form.querySelector("[data-agpfecha]").value, monto = leerMonto(form.querySelector("[data-agpmonto]").value);
      if (!fecha) { toast("Poné el día del pago.", true); return; }
      if (!(monto > 0)) { toast("Poné cuánto le pagaste.", true); return; }
      const datos = { empId: emp.id, anio, sem, medio: agPago.medio, fecha, monto };
      const r = await api("agui_pagar", { ...datos, idem: claveIdem("agui_pagar", datos) });
      if (!r || !r.ok) { toast(`NO se registró: ${errAgui(r)}`, true); return; }
      idemRenovar(); agPago = null;
      await cargar(); renderAguinaldo();
      toast(r.duplicado ? AVISO_DUP : `Pago de ${ars(monto)} ${datos.medio === "mano" ? "en mano" : "por banco"} a ${emp.nombre} registrado.`);
    });
  }

  /* ============================================================
     REGISTROS — locales, francos, reemplazos y vacaciones.
     La pantalla es el módulo compartido (assets/js/registros.js), el
     mismo que usa la encargada desde su planilla. Cuando cambia algo,
     se recargan los datos de acá: los reemplazos son horas extra.
     ============================================================ */
  function renderRegistrosUI() {
    content().innerHTML = `<div class="page-head"><h3>Registros: locales, francos y vacaciones</h3></div>
      <div id="rgMount"></div>`;
    const el = document.getElementById("rgMount");
    if (!window.Registros) { el.innerHTML = `<div class="banner-warn">No se pudo cargar la pantalla de Registros. Recargá la página.</div>`; return; }
    window.Registros.montar(el, { toast, soloVer: !puede("registros"), alCambiar: async () => { await cargar(); } });
  }
  // Local de un empleado en una fecha (el último cambio <= esa fecha). 0 = sin local.
  function localDeEmp(empId, fi) {
    let v = 0; for (const x of (empLocal[empId] || [])) { if (x.desde <= fi) v = +x.localId || 0; else break; }
    return v;
  }

  /* ============================================================
     EMPLEADOS
     ============================================================ */
  /* Filtro de la pantalla Empleados por TIPO DE ACUERDO (se recuerda en este
     navegador) y buscador por nombre. */
  const TIPOS_ORDEN = ["mensual", "semanal", "porhora", "servicio", "refuerzo", "libre"];
  let empTipoFiltro = "todos", empBusca = "";
  try { const g = localStorage.getItem("empTipoFiltro"); if (g && (g === "todos" || tipoLabel[g])) empTipoFiltro = g; } catch (e) { /* sin storage */ }
  /* DADOS DE BAJA: no se ven en Empleados ni en las liquidaciones (cuando ese
     período no les toca nada, así que ocultarlos no cambia ningún total).
     Un botón los muestra. */
  let verBajas = false;
  const esBaja = (emp) => +(emp._real || emp).activo === 0;
  const bajasBtnHTML = (n) => n ? `<button type="button" class="adel-rango${verBajas ? " sel" : ""}" data-verbajas>${verBajas ? "Ocultar dados de baja" : "Ver dados de baja"} <span class="emp-fcount">${n}</span></button>` : "";
  const wireVerBajas = () => content().querySelectorAll("[data-verbajas]").forEach(b => b.onclick = () => { verBajas = !verBajas; render(); });

  function filtroTiposHTML(base, nBajas) {
    const n = {}; for (const e of base) n[e.tipo] = (n[e.tipo] || 0) + 1;
    const chip = (t, lbl, c) => `<button type="button" class="adel-rango${empTipoFiltro === t ? " sel" : ""}" data-etipo="${t}">${lbl} <span class="emp-fcount">${c}</span></button>`;
    return `<div class="adel-filtro emp-filtro">
      ${chip("todos", "Todos", base.length)}
      ${TIPOS_ORDEN.filter(t => n[t]).map(t => chip(t, tipoLabel[t], n[t])).join("")}
      <input type="search" id="empBusca" value="${esc(empBusca)}" placeholder="Buscar nombre…">
      <button type="button" class="adel-rango" id="empTodas">${empAbiertos.size ? "Cerrar todas" : "Abrir todas"}</button>
      ${bajasBtnHTML(nBajas)}
    </div>`;
  }

  /* FILA DE UN EMPLEADO, plegada por defecto: arriba (siempre a la vista)
     quién es, sus etiquetas y el número que importa; al abrirla, el detalle,
     "Cómo cobra" y las acciones. Se recuerda cuáles quedaron abiertas. */
  const empAbiertos = new Set();
  const iniciales = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map(p => p[0]).join("").toUpperCase();
  const horarioTxt = (emp) => `${esc(emp.horaDesde)}–${esc(emp.horaHasta)}${emp.horaDesde2 && emp.horaHasta2 ? ` · ${esc(emp.horaDesde2)}–${esc(emp.horaHasta2)}` : ""} · ${emp.diasSemana} días`;
  function empItemHTML(emp, o) {
    const inactivo = +emp.activo === 0;
    const loc = localDeEmp(emp.id, isoDate(HOY)), locN = loc ? (locales.find(l => l.id === loc) || {}).nombre : "";
    return `<details class="emp-item${inactivo ? " inactivo" : ""}" data-nombre="${esc(sinTildes(emp.nombre))}" data-emp="${emp.id}"${empAbiertos.has(emp.id) ? " open" : ""}>
      <summary class="emp-sum">
        <span class="emp-av">${esc(iniciales(emp.nombre))}</span>
        <span class="emp-id"><span class="emp-name">${esc(emp.nombre)}</span><span class="emp-cargo">${esc([emp.cargo, locN].filter(Boolean).join(" · ") || "—")}</span></span>
        <span class="emp-tags"><span class="badge bo">${tipoLabel[emp.tipo]}</span>${inactivo ? `<span class="badge bgr">Inactivo</span>` : ""}${o.tags || ""}</span>
        <span class="emp-key">${o.key ? `<small>${o.key[0]}</small><b>${o.key[1]}</b>` : ""}</span>
        <span class="emp-chev" aria-hidden="true"></span>
      </summary>
      <div class="emp-body">
        <div class="emp-cols"><dl class="emp-dl">${o.filas}</dl>${o.cuadro || ""}</div>
        ${o.acciones ? `<div class="emp-actions">${o.acciones}</div>` : ""}
      </div>
    </details>`;
  }
  /* Para quien NO ve montos: quién es, dónde y cuándo trabaja. Ni sueldo, ni valor hora, ni cómo cobra. */
  function empSinMontosHTML(emp) {
    const inactivo = +emp.activo === 0;
    return empItemHTML(emp, { key: tieneHorario(emp) ? ["Horario", horarioTxt(emp)] : null, acciones: vacBtnHTML(emp), filas: `
        <div class="emp-row"><dt>Ingreso</dt><dd>${emp.ingreso ? fechaDMA(emp.ingreso) : "—"}</dd></div>
        ${tieneHorario(emp) ? `<div class="emp-row"><dt>Horario</dt><dd>${horarioTxt(emp)}</dd></div>` : ""}
        ${+emp.francosMes > 0 ? `<div class="emp-row"><dt>Francos</dt><dd>${frTxt(+emp.francosMes)} por mes <span class="mut">(${diasDeFrancos(+emp.francosMes)})</span></dd></div>` : ""}
        ${favorHTML(emp)}
        ${inactivo && emp.fechaCierre ? `<div class="emp-row"><dt>Hasta</dt><dd>${fechaDMA(emp.fechaCierre)}</dd></div>` : ""}` });
  }

  function renderEmpleados() {
    let html = `<div class="page-head"><h3>Fichas de empleados</h3>
      ${puede("empleados") ? `<button class="btn-primary" id="btnNuevo">+ Nuevo empleado</button>` : ""}</div>${avisoFrancosHTML()}`;

    // La ficha se abre en una ventana encima de la lista (la lista no se mueve)
    if (editId !== null) html += `<div class="ficha-back"><div class="ficha-modal" role="dialog" aria-modal="true">${formEmpleadoHTML()}</div></div>`;

    // Los dados de baja van aparte: con "Ver dados de baja" se ven solo ellos
    const nBajas = empleados.filter(esBaja).length;
    if (!nBajas) verBajas = false;
    const base = empleados.filter(e => esBaja(e) === verBajas);
    // Un tipo que ya no tiene a nadie (ej. se borró el último) vuelve a "Todos"
    if (empTipoFiltro !== "todos" && !base.some(e => e.tipo === empTipoFiltro)) empTipoFiltro = "todos";
    const lista = base.filter(e => empTipoFiltro === "todos" || e.tipo === empTipoFiltro).sort((a, z) => a.nombre.localeCompare(z.nombre, "es"));
    if (verBajas) html += `<div class="banner-cerrado">Estás viendo los <b>dados de baja</b>. Para volver a los que trabajan, tocá «Ocultar dados de baja».</div>`;
    html += filtroTiposHTML(base, nBajas);

    html += `<div class="emp-list">`;
    for (const emp of lista) {
      if (!YO.montos) { html += empSinMontosHTML(emp); continue; }
      const { valorHora, horasMes } = calcAcuerdo(emp);
      const inactivo = +emp.activo === 0;
      const comp = ["libre", "servicio", "refuerzo"].includes(emp.tipo) ? null : composicionFicha(emp);
      // El número que se ve con la fila cerrada
      const key = emp.tipo === "libre" ? ["Pagado este mes", ars(pagosDelMes(emp.id, ANIO, HOY.getMonth()).reduce((t, p) => t + p.monto, 0))]
        : emp.tipo === "refuerzo" ? ["Horas este mes", `${fmtHoras(r2(turnosDelMes(emp.id, ANIO, HOY.getMonth()).reduce((t, x) => t + x.horas, 0)))} hs`]
        : emp.tipo === "servicio" ? ["Por mes", ars(emp.monto)]
        : comp ? ["Cobra por mes", ars(comp.total)]
        : emp.tipo === "semanal" ? ["Por semana", ars(montoSemActual(emp))]
        : emp.tipo === "porhora" ? ["Valor hora", arsExact(valorHora)]
        : ["Por mes", ars(emp.monto)];
      const tags = `${emp.tipo === "servicio" ? "" : `<span class="badge ${regClase[emp.registracion] || "bgr"}">${emp.registracion === "mixto" && emp.tipo === "mensual" && +emp.negroPct > 0 ? `Mixto · ${fmtPct(emp.negroPct)} en negro` : regLabel[emp.registracion] || "En negro"}</span>`}
            ${cobraPorBanco(emp) ? `<span class="badge bb" title="Lo del recibo se le paga por banco">🏦 Banco</span>` : ""}
            ${+emp.enAsistencia ? `<span class="badge ${+emp.asistDefault ? "bg" : "br"}" title="Está en la planilla de asistencias">Planilla ${+emp.asistDefault ? "🟢" : "🔴"}</span>` : ""}`;
      html += empItemHTML(emp, { key, tags, cuadro: comp ? cuadroFichaHTML(comp) : "", filas: `
          <div class="emp-row"><dt>Ingreso</dt><dd>${emp.ingreso ? fechaDMA(emp.ingreso) : `<span class="mut">sin cargar</span>`}</dd></div>
          ${locales.length && !["libre", "servicio"].includes(emp.tipo) ? `<div class="emp-row"><dt>Local</dt><dd>${
            localDeEmp(emp.id, isoDate(HOY)) ? esc((locales.find(l => l.id === localDeEmp(emp.id, isoDate(HOY))) || {}).nombre || "—") : `<span class="mut">sin asignar</span>`}</dd></div>` : ""}
          ${emp.vigMes != null && emp.vigAnio != null ? `<div class="emp-row"><dt>Acuerdo desde</dt><dd>${MESES[emp.vigMes]} ${emp.vigAnio}</dd></div>` : ""}
          ${inactivo && emp.fechaCierre ? `<div class="emp-row"><dt>Liquidado hasta</dt><dd>${fechaDMA(emp.fechaCierre)}</dd></div>` : ""}
          ${tieneHorario(emp) ? `<div class="emp-row"><dt>Horario</dt><dd>${horarioTxt(emp)}</dd></div>` : ""}
          ${emp.tipo === "libre" ? `
          <div class="emp-row"><dt>Modalidad</dt><dd>Pagos sueltos</dd></div>
          ${+emp.monto > 0 ? `<div class="emp-row"><dt>Acuerdo simbólico</dt><dd>${ars(emp.monto)}${+emp.horasPactadas > 0 ? ` · ${emp.horasPactadas} hs` : ""}</dd></div>` : ""}
          ${+emp.monto > 0 && +emp.horasPactadas > 0 ? `<div class="emp-row"><dt>Precio/hora ref.</dt><dd>${arsExact(emp.monto / emp.horasPactadas)}</dd></div>` : ""}
          <div class="emp-row hl"><dt>Pagado este mes</dt><dd>${ars(pagosDelMes(emp.id, ANIO, HOY.getMonth()).reduce((s, p) => s + p.monto, 0))}</dd></div>
          ` : emp.tipo === "servicio" ? `
          <div class="emp-row"><dt>Modalidad</dt><dd>Servicio · acuerdo fijo, sin horas</dd></div>
          <div class="emp-row hl"><dt>Acuerdo mensual</dt><dd>${ars(emp.monto)}</dd></div>
          <div class="emp-row"><dt>Se le paga</dt><dd>${+emp.banco ? "🏦 por transferencia" : "💵 en efectivo"}</dd></div>
          ` : emp.tipo === "refuerzo" ? `
          <div class="emp-row"><dt>Modalidad</dt><dd>Por turnos</dd></div>
          ${+emp.valorHora > 0 ? `<div class="emp-row"><dt>Valor hora ref.</dt><dd>${arsExact(emp.valorHora)}</dd></div>` : ""}
          <div class="emp-row"><dt>Turnos este mes</dt><dd>${turnosDelMes(emp.id, ANIO, HOY.getMonth()).length}</dd></div>
          <div class="emp-row hl"><dt>Horas este mes</dt><dd>${r2(turnosDelMes(emp.id, ANIO, HOY.getMonth()).reduce((s, t) => s + t.horas, 0))} hs</dd></div>
          ` : (() => {
            // En blanco puro el valor hora sale del recibo, no de un acuerdo
            const vhFicha = comp && comp.soloBlanco ? comp.valorHora : valorHora;
            return `
          ${/* Mixto / En blanco: el total y su reparto viven SOLO en el cuadro de
               abajo. Repetirlo acá arriba era lo que hacía que no cerrara nada. */ ""}
          ${emp.tipo === "mensual" && !comp
              ? `<div class="emp-row"><dt>Acuerdo mensual</dt><dd>${ars(emp.monto)}</dd></div>`
            : emp.tipo === "semanal" ? `<div class="emp-row"><dt>Acuerdo semanal (actual)</dt><dd>${ars(montoSemActual(emp))}${cambiosSemanaEmp(emp).length ? ` <span class="mut" style="font-size:11px">· base ${ars(emp.monto)}</span>` : ""}</dd></div>` : ""}
          <div class="emp-row"><dt>${emp.tipo === "semanal" ? "Horas/semana" : "Horas/mes"}</dt><dd>${emp.horasPactadas} hs</dd></div>
          ${+emp.francosMes > 0 ? `<div class="emp-row"><dt>Francos</dt><dd>${frTxt(+emp.francosMes)} por mes (${diasDeFrancos(+emp.francosMes)})${
              horasEfectivas(emp) !== +emp.horasPactadas ? ` · ${fmtHoras(horasEfectivas(emp))} hs efectivas` : ""}</dd></div>` : ""}
          ${favorHTML(emp)}
          ${(() => {
            // Plus: lo último del historial (lo mismo que muestra la ficha al editar)
            const pa = plusActualForm({ _plusHist: plusHist[emp.id] || [] });
            if (!pa.hay) return "";
            return `<div class="emp-row"><dt>Plus</dt><dd>${pa.activo
              ? `${fmtPct(pa.pct)} sobre el negro${emp.tipo === "semanal" ? " · por semana" : ""}${plusPermitido(emp) ? "" : " <span class=\"mut\">(no aplica)</span>"}`
              : `<span class="mut">desactivado</span>`}</dd></div>`;
          })()}
          <div class="emp-row"><dt>Horas/mes (cálculo)</dt><dd>${horasMes} hs</dd></div>
          <div class="emp-row hl"><dt>Valor hora${comp && !comp.soloBlanco ? " <span style=\"font-weight:400;font-size:10px\">(todo junto)</span>" : ""}</dt><dd>${vhFicha ? arsExact(vhFicha) : "—"}</dd></div>
`;
          })()}`, acciones: `${vacBtnHTML(emp)}
          <button class="btn-primary" data-edit="${emp.id}">✎ Abrir ficha</button>
          <button class="btn-sec" data-dup="${emp.id}" title="Cargar otro empleado con este mismo trato: solo cambiás el nombre">Duplicar</button>
          <button class="btn-sec btn-danger" data-del="${emp.id}">Eliminar</button>` });
    }
    html += `</div><div class="empty-state" id="empVacio" style="display:none"></div>`;
    // Al redibujar con la ficha abierta, la ventana queda donde estaba (no vuelve arriba)
    const fm = content().querySelector(".ficha-modal"), fmTop = fm ? fm.scrollTop : 0;
    content().innerHTML = html;
    document.body.classList.toggle("ficha-abierta", editId !== null);
    if (fm && content().querySelector(".ficha-modal")) content().querySelector(".ficha-modal").scrollTop = fmTop;

    wireVerBajas();
    // Filtro por tipo: redibuja (el formulario abierto no se pierde: vive en 'form')
    content().querySelectorAll("[data-etipo]").forEach(b => b.onclick = () => {
      empTipoFiltro = b.dataset.etipo;
      try { localStorage.setItem("empTipoFiltro", empTipoFiltro); } catch (e) { /* sin storage */ }
      renderEmpleados();
    });
    // Buscador: oculta tarjetas sin redibujar, así no se pierde el foco
    const aplicarBusca = () => {
      const b = sinTildes(empBusca.trim());
      let vis = 0;
      content().querySelectorAll(".emp-list > .emp-item").forEach(c => {
        const ok = !b || c.dataset.nombre.includes(b);
        c.style.display = ok ? "" : "none"; if (ok) vis++;
      });
      const v = document.getElementById("empVacio");
      v.style.display = vis ? "none" : "";
      v.textContent = empTipoFiltro === "todos" && !b ? "Todavía no hay empleados cargados."
        : `No hay empleados${empTipoFiltro !== "todos" ? ` de tipo ${tipoLabel[empTipoFiltro]}` : ""}${b ? ` que se llamen "${empBusca.trim()}"` : ""}.`;
    };
    const ib = document.getElementById("empBusca");
    if (ib) ib.oninput = () => { empBusca = ib.value; aplicarBusca(); };
    aplicarBusca();
    const bn = document.getElementById("btnNuevo");
    if (bn) bn.onclick = nuevoEmpleado;
    content().querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editarEmpleado(+b.dataset.edit));
    content().querySelectorAll(".emp-item").forEach(d => d.ontoggle = () => {
      if (d.open) empAbiertos.add(+d.dataset.emp); else empAbiertos.delete(+d.dataset.emp);
      const t = document.getElementById("empTodas"); if (t) t.textContent = empAbiertos.size ? "Cerrar todas" : "Abrir todas";
    });
    const et = document.getElementById("empTodas");
    if (et) et.onclick = () => {
      const abrir = !empAbiertos.size;
      content().querySelectorAll(".emp-item").forEach(d => { if (d.style.display !== "none") d.open = abrir; });
    };
    content().querySelectorAll("[data-vacemp]").forEach(b => b.onclick = () => abrirVacEmp(+b.dataset.vacemp));
    content().querySelectorAll("[data-del]").forEach(b => b.onclick = () => eliminarEmpleado(+b.dataset.del));
    content().querySelectorAll("[data-dup]").forEach(b => b.onclick = () => duplicarEmpleado(+b.dataset.dup));
    if (editId !== null) wireForm();
  }

  /* ============================================================
     REGISTRO DE CAMBIOS DEL MONTO SEMANAL — derivado, no guardado.
     Cada monto tipeado en una semana de la Liq. semanal ES un cambio
     de acuerdo (rige de esa semana en adelante, por arrastre). Acá
     solo se leen esos valores y se arma la cronología con su %.
     Una sola fuente de verdad: movSem. Nada que pueda desincronizarse.
     ============================================================ */
  function cambiosSemanaEmp(emp) {
    const brutos = [];
    for (const key in movSem) {
      const bar = key.indexOf("|");
      if (+key.slice(0, bar) !== emp.id) continue;
      const rec = movSem[key];
      if (rec.valor == null || rec.valor === "") continue;
      brutos.push({ lunesISO: key.slice(bar + 1), monto: +rec.valor });
    }
    brutos.sort((a, b) => (a.lunesISO < b.lunesISO ? -1 : 1));
    // Solo los CAMBIOS: semanas que repiten el monto vigente no son un cambio
    const out = [];
    let prev = +emp.monto || null;
    for (const c of brutos) {
      if (prev != null && Math.abs(c.monto - prev) < 0.005) continue;
      c.pct = prev ? pct(c.monto, prev) : null;
      out.push(c);
      prev = c.monto;
    }
    return out;
  }
  // Monto semanal vigente HOY (último cambio, o la base de la ficha)
  function montoSemActual(emp) {
    const c = cambiosSemanaEmp(emp);
    return c.length ? c[c.length - 1].monto : +emp.monto;
  }

  /* Historial inicial del formulario: el guardado del empleado, o un primer
     renglón armado con el acuerdo actual de la ficha (fichas anteriores). */
  function histInicial(f) {
    const propio = editId !== "nuevo" && sueldos[editId] ? sueldos[editId].map(s => ({ ...s })) : [];
    if (propio.length) return propio;
    const monto = (f.tipo === "porhora" || f.tipo === "refuerzo") ? +f.valorHora : +f.monto;
    return [{ anio: +f.vigAnio || ANIO_TRABAJO, mes: f.vigMes != null ? +f.vigMes : MES_TRABAJO, monto: monto || "" }];
  }
  const tieneHistorial = (tipo) => tipo === "mensual" || tipo === "porhora" || tipo === "refuerzo" || tipo === "servicio";

  /* ============================================================
     A MES VENCIDO — la regla que atraviesa toda la app.

     Se trabaja un mes y ese mes se cobra al principio del siguiente.
     Por eso, cuando en cualquier lado se pide "el mes", es SIEMPRE el
     mes TRABAJADO (el devengado), nunca el mes en que se entrega la
     plata. Un aumento "desde septiembre" se paga recién en octubre.
     ============================================================ */

  /* El mes que se está liquidando hoy: el anterior al actual. Cruza bien el
     año — en enero se está liquidando diciembre del año pasado. */
  function mesLiquidando() {
    const d = new Date(ANIO, HOY.getMonth() - 1, 1);
    return { anio: d.getFullYear(), mes: d.getMonth() };
  }
  /* "Septiembre 2026" trabajado -> "Octubre 2026", que es cuando se paga. */
  function mesDeCobro(anio, mes) {
    const d = new Date(+anio, +mes + 1, 1);
    return `${MESES[d.getMonth()]} ${d.getFullYear()}`;
  }

  /* Sueldo vigente hoy según el historial del formulario: el último renglón
     cronológico con monto. Es lo que muestra el campo "Sueldo actual". */
  function sueldoActualForm(f) {
    const con = (f._hist || []).filter(h => +h.monto > 0)
      .sort((a, b) => (a.anio * 12 + +a.mes) - (b.anio * 12 + +b.mes));
    return con.length ? +con[con.length - 1].monto : 0;
  }
  const etiquetaSueldo = (tipo) => (tipo === "porhora" || tipo === "refuerzo") ? "valor hora" : "sueldo";

  /* Campo "Sueldo actual": es EDITABLE y es el camino normal para cargar un
     aumento. Al escribir un monto distinto aparece debajo el bloque que
     pregunta desde qué mes TRABAJADO rige — sin esa fecha no se guarda nada,
     porque un aumento sin mes no se sabe a qué liquidación pertenece. */
  function sueldoActualHTML(f) {
    const esHora = f.tipo === "porhora" || f.tipo === "refuerzo";
    const actual = sueldoActualForm(f);
    const lbl = esHora ? "Valor hora actual" : f.tipo === "servicio" ? "Acuerdo mensual actual" : "Sueldo actual";
    const p = f._nuevoSueldo;
    const valorCampo = p ? p.monto : (actual > 0 ? actual : "");
    return `<div class="field">
      <label>${lbl} <span class="lbl-ayuda">${pctFijoForm(f) ? "— con % fijo no se usa: el total sale del recibo" : "— escribilo acá para cargar un aumento"}</span></label>
      <input id="f_sueldoActual" type="text" inputmode="decimal" value="${fmtMonto(valorCampo)}"
             class="in-monto${p ? " campo-pendiente" : ""}"
             placeholder="${esHora ? "Ej. 6.250" : "Ej. 1.250.000"}">
    </div>`;
  }

  /* El bloque del aumento va a ANCHO COMPLETO, fuera de la columna: adentro
     del campo quedaba todo apilado y apretado, y este es justamente el
     momento en que hay que leer bien antes de guardar. */
  function sueldoCambioHTML(f) {
    const p = f._nuevoSueldo;
    if (!p) return "";
    const esHora = f.tipo === "porhora" || f.tipo === "refuerzo";
    const actual = sueldoActualForm(f);
    const plata = (v) => esHora ? arsExact(v) : ars(v);
    const variacion = actual > 0 ? pct(+p.monto, actual) : null;
    return `<div class="sueldo-cambio">
      <div class="sc-head">
        <span class="sc-tag">${+p.monto >= actual ? "Aumento" : "Baja"}</span>
        <span>${plata(actual)} <b>→</b> ${plata(+p.monto)}</span>
        ${pctBadge(variacion)}
      </div>
      <div class="sc-row">
        <span class="sc-lbl">¿Desde qué mes <b>trabajado</b> rige?</span>
        <select id="f_ncMes">${MESES.map((mm, j) => `<option value="${j}"${j === +p.mes ? " selected" : ""}>${mm}</option>`).join("")}</select>
        <input type="number" id="f_ncAnio" value="${p.anio}" min="2000" max="2100">
        <span class="sc-nota">Se trabaja a mes vencido: lo de <b>${MESES[+p.mes]} ${p.anio}</b>
          se paga a principios de <b>${mesDeCobro(p.anio, p.mes)}</b>.</span>
        <button type="button" class="link-danger" id="f_ncCancel">Cancelar el cambio</button>
      </div>
    </div>`;
  }

  /* BANCARIZADO: lo del recibo (la parte en blanco) se paga por banco. Solo
     cambia CÓMO se paga, no cuánto: separa la plata en mano que hay que
     preparar de las transferencias. Lo en negro siempre es en efectivo. */
  const cobraPorBanco = (emp, reg) => +emp.banco === 1 && ((reg || emp.registracion || "negro") !== "negro");
  const medioBlancoHTML = (emp, reg) => cobraPorBanco(emp, reg)
    ? `<div class="sub medio-banco">🏦 por banco</div>` : `<div class="sub medio-efvo">💵 en efectivo</div>`;
  function bancoHTML(f) {
    const visible = f.registracion === "mixto" || f.registracion === "blanco";
    return `<div class="grid3" id="f_bancoWrap" style="margin-top:14px;${visible ? "" : "display:none"}">
      <div class="field"><label>Lo del recibo se lo pagás</label>
        <select id="f_banco">
          <option value="0"${+f.banco ? "" : " selected"}>💵 En efectivo</option>
          <option value="1"${+f.banco ? " selected" : ""}>🏦 Por banco (bancarizado)</option>
        </select></div>
      <div class="field" style="grid-column:span 2"><label>&nbsp;</label>
        <div class="ba-ayuda">Solo cambia <b>cómo</b> se paga, no cuánto. En la liquidación se separa la plata
          <b>en efectivo</b> que tenés que preparar de la que va <b>por banco</b>. Lo en negro siempre es en efectivo.</div></div>
    </div>`;
  }

  /* Campo "En blanco aproximado": solo para Mixto / En blanco. Si ya hay un
     recibo cargado, se avisa que la ficha usa el recibo y esto queda de
     respaldo — no se esconde, para que no parezca que se perdió el dato. */
  function blancoAproxHTML(f) {
    const visible = f.registracion === "mixto" || f.registracion === "blanco";
    return `<div class="grid3" id="f_blancoWrap" style="margin-top:14px;${visible ? "" : "display:none"}">
      <div class="field"><label>En blanco aproximado (neto) <span class="lbl-ayuda">— opcional</span></label>
        <input id="f_blancoAprox" type="text" inputmode="decimal" class="in-monto" value="${+f.blancoAprox > 0 ? fmtMonto(f.blancoAprox) : ""}" placeholder="Ej. 450.000"></div>
      <div class="field" style="grid-column:span 2"><label>&nbsp;</label>
        <div class="ba-ayuda" id="f_blancoAyuda">${blancoAyudaTexto(f)}</div></div>
    </div>`;
  }
  // Acuerdo que se está viendo en el formulario: el aumento a medio cargar manda
  const acuerdoForm = (f) => f._nuevoSueldo ? +f._nuevoSueldo.monto : (sueldoActualForm(f) || +f.monto || 0);
  function blancoAyudaTexto(f) {
    const rec = (editId !== "nuevo" && editId != null) ? ultimoRecibo(editId) : null;
    if (rec) return `La ficha ya usa el <b>recibo de ${MESES[rec.mes]} ${rec.anio}</b> (neto ${ars(+rec.neto)}).
      Este aproximado queda de respaldo y no se usa.`;
    const ba = +f.blancoAprox || 0;
    let txt = `Lo que cobra <b>por recibo</b>, más o menos, mientras no cargues ninguno. Sirve solo para el
      cuadro de la ficha: <b>no entra en la liquidación</b>. Cuando cargues el primer recibo, se reemplaza solo.`;
    const ac = acuerdoForm(f);
    if (pctFijoForm(f) && ba > 0) {
      txt += ` Con el ${fmtPct(pctFijoForm(f))} fijo, en mano serían <b>${ars(r2(ba * pctFijoForm(f) / 100))}</b>.`;
    } else if (f.registracion === "mixto" && f.tipo === "mensual" && ba > 0 && ac > 0) {
      const neg = ac - ba;
      txt += neg >= 0
        ? ` Con un acuerdo total de ${ars(ac)}, en mano serían <b>${ars(neg)}</b>.`
        : ` <span class="ba-alerta"><b>Ojo:</b> es más que el acuerdo (${ars(ac)}). En Mixto el acuerdo es el TOTAL (blanco + negro).</span>`;
    }
    return txt;
  }

  /* Ayuda del campo "Francos por mes": qué significa y, si cambia las horas,
     cuánto — con el valor hora de antes y de después, para que se vea el efecto
     antes de guardar. */
  function francosAyudaTexto(f) {
    const fr = +f.francosMes || 0;
    let t = `${FRANCO_INFO_HTML}La encargada marca en la planilla cada turno libre (1 franco cada uno). Si en el mes se marcan más
      de los que tiene, los que se pasan <b>se descuentan como falta</b>: 4,5 hs por franco.`;
    if (!fr) return t;
    t += ` <b>${frTxt(fr)}</b> = ${diasDeFrancos(fr)} libres por mes.`;
    if (franjasEmp(f) < 2 && fr % 2) t += ` <span class="ba-alerta"><b>Ojo:</b> trabaja de corrido (un solo turno): cada día libre gasta 2 francos, así que con ${fr} uno queda sin usar.</span>`;
    if (f.tipo === "porhora") return t + ` <b>Por hora:</b> cobra lo que trabaja, así que sus horas no cambian; los francos solo hacen que esos turnos no cuenten como falta.`;
    const hp = +f.horasPactadas || 0, he = horasEfectivas(f), hpd = r2(horasPorDia(f));
    if (hp <= 0) return t + ` Cargá las horas pactadas para ver cómo cambia el valor hora.`;
    if (he === hp) return t + ` <span class="ba-alerta"><b>Ojo:</b> ${frTxt(fr)} × 4,5 hs se comen todas las horas pactadas: así no se descuentan. Revisá el número.</span>`;
    const vhAntes = hp > 0 ? +f.monto / hp : 0, vhAhora = he > 0 ? +f.monto / he : 0;
    const per = f.tipo === "semanal" ? "por semana" : "por mes";
    return t + ` Trabaja <b>${fmtHoras(he)} hs ${per}</b> en vez de ${fmtHoras(hp)}
      (${frTxt(fr)} × 4,5 hs${f.tipo === "semanal" ? ", repartido en las 4 semanas" : ""}).
      ${+f.monto > 0 ? `El sueldo no cambia, así que el valor hora pasa de ${arsExact(vhAntes)} a <b>${arsExact(vhAhora)}</b>.` : ""}
      ${hpd > 0 && Math.abs(hpd - 2 * HORAS_FRANCO) > 0.01 ? `<span class="ba-alerta">Su día dura ${fmtHoras(hpd)} hs, pero cada franco se cuenta como 4,5 hs (9 hs el día entero).</span>` : ""}`;
  }

  /* ---------- SITUACIÓN DE PAGO con fecha ----------
     Cambiarla en un empleado que ya existe pide desde qué mes TRABAJADO rige
     (por defecto el que se está liquidando). Los meses anteriores siguen con
     la que tenían: lo ya liquidado no cambia. */
  const regOrden = (a, b) => (a.anio * 12 + +a.mes) - (b.anio * 12 + +b.mes);

  /* ---------- MIXTO CON % FIJO en la ficha ----------
     Solo Mixto + Mensual. Elegir "% fijo" (o cambiar el %) es un cambio de
     situación de pago: en un empleado que ya existe pide desde qué mes rige. */
  const pctFijoForm = (f) => (f.registracion === "mixto" && f.tipo === "mensual" && +f.negroPct > 0) ? +f.negroPct : null;
  // Clave de la situación: dos fichas con la misma clave cobran igual
  const sitKey = (reg, p) => (reg || "negro") + ((reg === "mixto" && +p > 0) ? ":" + (+p) : "");
  function evaluarCambioSit() {
    const orig = editId !== "nuevo" ? empleados.find(e => e.id === editId) : null;
    if (orig && sitKey(form.registracion, pctFijoForm(form)) !== sitKey(orig.registracion, orig.tipo === "mensual" ? orig.negroPct : null)) {
      if (!form._regCambio) { const ml = mesLiquidando(); form._regCambio = { anio: ml.anio, mes: ml.mes }; }
    } else form._regCambio = null;
  }
  function mixtoPctAyuda(f) {
    const p = pctFijoForm(f);
    if (p == null) return `En negro cobra lo que queda del <b>sueldo total</b> después del recibo (sueldo − recibo).`;
    const rec = editId !== "nuevo" && editId != null ? ultimoRecibo(editId) : null;
    const bl = rec ? +rec.neto || 0 : (+f.blancoAprox > 0 ? +f.blancoAprox : 0);
    const ej = bl > 0 ? bl : 600000;
    const neg = r2(ej * p / 100);
    return `${bl > 0 ? `Con ${rec ? `el recibo de ${MESES[rec.mes]} ${rec.anio}` : "el blanco aproximado"}` : "Ejemplo"}: recibo <b>${ars(ej)}</b> →
      en negro <b>${ars(neg)}</b> → total <b>${ars(ej + neg)}</b>. Cada mes sale del recibo de ese mes: sin recibo cargado, no se calcula.
      Las horas extra se pagan sobre el total; el plus, el aguinaldo y las vacaciones, sobre la parte en negro.`;
  }
  function mixtoPctHTML(f) {
    if (f.registracion !== "mixto" || f.tipo !== "mensual") return "";
    const p = pctFijoForm(f);
    return `<div class="grid3" id="f_pctWrap" style="margin-top:14px">
      <div class="field"><label>Cómo se calcula lo que cobra en negro</label>
        <select id="f_mixtoModo">
          <option value="total"${p == null ? " selected" : ""}>Sueldo total − recibo</option>
          <option value="pct"${p != null ? " selected" : ""}>Un % fijo de lo que cobra en blanco</option>
        </select></div>
      ${p != null ? `<div class="field"><label>En negro = este % del neto del recibo</label>
        <div class="pct-in"><input id="f_negroPct" type="text" inputmode="decimal" value="${String(p).replace(".", ",")}" style="width:90px;text-align:right"> <b>%</b>
          <span class="mut" style="font-size:12px">50 = la mitad</span></div></div>` : `<div class="field"></div>`}
      <div class="field"></div>
    </div>
    <div class="ba-ayuda" id="f_pctAyuda" style="margin-top:6px">${mixtoPctAyuda(f)}</div>`;
  }

  function regCambioHTML(f) {
    if (editId === "nuevo" || editId == null || f.tipo === "servicio") return "";
    const emp = empleados.find(e => e.id === editId);
    if (!emp) return "";
    const p = f._regCambio;
    const hist = (f._regHist || []).slice().sort(regOrden);
    const antes = sitLabel(emp.registracion, emp.tipo === "mensual" ? emp.negroPct : null), ahora = sitLabel(f.registracion, pctFijoForm(f));
    let h = "";
    if (p) h += `<div class="sueldo-cambio">
        <div class="sc-head"><span class="sc-tag">Cambio de situación de pago</span>
          <span>${antes} <b>→</b> ${ahora}</span></div>
        <div class="sc-row">
          <span class="sc-lbl">¿Desde qué mes <b>trabajado</b> rige?</span>
          <select id="f_regMes">${MESES.map((mm, j) => `<option value="${j}"${j === +p.mes ? " selected" : ""}>${mm}</option>`).join("")}</select>
          <input type="number" id="f_regAnio" value="${p.anio}" min="2000" max="2100">
          <span class="sc-nota">Hasta ${MESES[(+p.mes + 11) % 12]} sigue como <b>${antes}</b>: lo ya liquidado no cambia.
            Desde <b>${MESES[+p.mes]} ${p.anio}</b> es <b>${ahora}</b>.</span>
        </div></div>`;
    if (hist.length > 1) h += `<div class="plus-hist"><span class="mut" style="font-size:12px">Situación de pago:</span>${hist.map((r, i) =>
        `<span class="ph-it">${i === 0 ? "Antes" : `Desde ${MESES[r.mes]} ${r.anio}`}: <b>${sitLabel(r.registracion, r.negroPct)}</b>${i > 0
          ? `<button type="button" class="btn-icon" data-rdel="${i}" title="Quitar este cambio">✕</button>` : ""}</span>`).join("")}</div>`;
    return h;
  }

  /* ---------- ETAPAS DEL ACUERDO en la ficha ----------
     Cambiar el tipo (mensual / semanal / por hora), el monto o las horas
     DESDE UN DÍA. Se aplica al formulario y se guarda con Guardar, como
     todo lo demás. Una etapa guardada no se borra: para corregirla se
     carga otra desde la fecha correcta (queda todo en el registro). */
  const acuerdoDesc = (r) => `${tipoLabel[r.tipo]} · ${r.tipo === "porhora" ? `${arsExact(+r.valorHora)} la hora` : `${ars(+r.monto)}${r.tipo === "semanal" ? " por semana" : ""}`} · ${fmtHoras(+r.horasPactadas)} hs ${r.tipo === "semanal" ? "por semana" : "por mes"}`;
  function acuerdoPanelHTML(f) {
    const emp = empleados.find(e => e.id === editId);
    const hist = f._acuerdoHist || etapasDe(emp), p = f._acNuevo, ult = hist.length - 1;
    let h = `<div class="sub-panel ac-panel"><div class="sub-head"><span>Etapas del acuerdo</span>
      ${p ? "" : `<button type="button" class="btn-sec" id="f_acNuevo">+ Cambiar el acuerdo desde una fecha</button>`}</div>`;
    h += hist.length ? `<div class="ac-lista">${hist.map((r, i) => `<div class="ac-item${i === ult ? " actual" : ""}">
        <span class="ac-desde">${i === 0 && r.desde <= "2000-01-01" ? "Desde el inicio" : `Desde el ${fechaDMA(r.desde)}`}</span><span>${acuerdoDesc(r)}</span>${r.nota ? `<span class="mut">· ${esc(r.nota)}</span>` : ""}
        ${i === ult ? (f._acCambio && !f._acCambio.quitado ? `<span class="badge bo">sin guardar</span><button type="button" class="btn-icon" id="f_acQuitar" title="Deshacer este cambio">✕</button>`
          : `<span class="badge bg">actual</span>${i > 0 && !f._acCambio && !cierreDe(+r.desde.slice(0, 4), +r.desde.slice(5, 7) - 1)
            ? `<button type="button" class="btn-icon" id="f_acBorrar" title="Quitar este cambio (por ejemplo, para cargarlo con otra fecha)">✕</button>` : ""}`) : ""}
      </div>`).join("")}</div>`
      : "";
    if (f._acCambio && f._acCambio.quitado) h += `<div class="banner-warn" style="margin-top:8px">Se quita el cambio a ${tipoLabel[f._acCambio.deTipo]} desde el ${fechaDMA(f._acCambio.desde)}: vuelve a ${tipoLabel[f._acCambio.tipo]}. Se aplica al tocar <b>Guardar</b>.
      <button type="button" class="link-btn" id="f_acQuitar">Deshacer</button></div>`;
    if (!hist.length) h += `<p class="hist-ayuda">Un solo acuerdo desde siempre: <b>${acuerdoDesc({ tipo: f.tipo, monto: f.tipo === "semanal" ? montoSemActual(emp) : sueldoActualForm(f), valorHora: sueldoActualForm(f), horasPactadas: f.horasPactadas })}</b>.</p>`;
    if (p) h += `<div class="sueldo-cambio ac-form">
      <div class="sc-head"><span class="sc-tag">Cambio de acuerdo</span><span>${tipoLabel[f.tipo]} <b>→</b> ${tipoLabel[p.tipo]}</span></div>
      <div class="grid3 end">
        <div class="field"><label>Rige desde el día</label><input type="date" id="f_acDesde" value="${esc(p.desde)}"></div>
        <div class="field"><label>Nuevo acuerdo</label><select id="f_acTipo">${TIPOS_ETAPA.map(t => `<option value="${t}"${t === p.tipo ? " selected" : ""}>${tipoLabel[t]}</option>`).join("")}</select></div>
        <div class="field"><label>Nota (opcional)</label><input id="f_acNota" maxlength="160" value="${esc(p.nota)}" placeholder="Ej. pasa a cobrar por semana"></div>
      </div>
      <div class="grid3 end" style="margin-top:10px">
        ${p.tipo === "porhora"
          ? `<div class="field"><label>Valor hora ($)</label><input id="f_acVh" type="text" inputmode="decimal" class="in-monto" value="${fmtMonto(p.valorHora)}" placeholder="Ej. 6.250"></div>`
          : `<div class="field"><label>${p.tipo === "semanal" ? "Monto semanal acordado ($)" : "Sueldo mensual ($)"}</label><input id="f_acMonto" type="text" inputmode="decimal" class="in-monto" value="${fmtMonto(p.monto)}" placeholder="${p.tipo === "semanal" ? "Ej. 220.000" : "Ej. 1.250.000"}"></div>`}
        <div class="field"><label>${p.tipo === "semanal" ? "Horas por semana" : "Horas por mes"}</label><input id="f_acHoras" type="text" inputmode="decimal" class="in-horas" value="${fmtHoras(p.horasPactadas)}" placeholder="${p.tipo === "semanal" ? "Ej. 48" : "Ej. 200"}"></div>
        <div class="field"><label>&nbsp;</label><div class="sc-row"><button type="button" class="btn-primary" id="f_acAplicar">Aplicar</button><button type="button" class="btn-sec" id="f_acCancelar">Cancelar</button></div></div>
      </div>
      <p class="hist-ayuda" style="margin-top:8px">Hasta el día anterior sigue con el acuerdo de hoy. El mes del cambio se paga <b>partido</b>: lo mensual o por hora, proporcional (días ÷ 30);
        lo semanal, por semanas (la primera, por los días que le tocan). Entre mensual y por hora el cambio rige desde el <b>1°</b> de un mes (comparten el casillero del mes).
        Después de <b>Aplicar</b>, revisá horario y francos y tocá <b>Guardar</b>.</p>
    </div>`;
    return h + `<p class="hist-ayuda" style="margin-top:8px">${hist.length
      ? "Cada etapa se liquida con su acuerdo en sus fechas; el aguinaldo, las vacaciones y los francos siguen siendo de la persona entera. El último cambio se puede quitar con su ✕ (por ejemplo, para cargarlo con otra fecha)."
      : "Si pasa a cobrar de otra forma desde un día (ej. de mensual a semanal), cargalo acá: lo ya liquidado no se toca."}</p></div>`;
  }
  function aplicarEtapa() {
    const p = form._acNuevo, emp = empleados.find(e => e.id === editId);
    if (!p || !emp) return;
    const hist = (form._acuerdoHist || etapasDe(emp)).map(r => ({ ...r })), ult = hist[hist.length - 1];
    const anio = +p.desde.slice(0, 4), mesN = +p.desde.slice(5, 7) - 1;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.desde) || anio < 2000 || anio > 2100) { toast("Elegí desde qué día rige el acuerdo nuevo.", true); return; }
    if (form.ingreso && p.desde < form.ingreso) { toast("El cambio no puede ser antes de la fecha de ingreso.", true); return; }
    if (ult && p.desde <= ult.desde) { toast(`Ya hay una etapa desde el ${fechaDMA(ult.desde)}: el cambio tiene que ser después.`, true); return; }
    if (cierreDe(anio, mesN)) { toast(`${MESES[mesN]} ${anio} está cerrado: reabrilo desde la Liq. mensual o elegí otra fecha.`, true); return; }
    if (p.tipo !== "semanal" && form.tipo !== "semanal" && p.desde.slice(8) !== "01") { toast("Entre mensual y por hora el cambio rige desde el 1° de un mes: los dos usan el casillero del mes.", true); return; }
    const dow = new Date(p.desde + "T00:00:00").getDay();
    if (dow === 0) { toast("El domingo no se trabaja: poné el cambio desde el lunes.", true); return; }
    if (p.tipo === "semanal" && form.tipo === "semanal" && dow !== 1) { toast("Entre dos acuerdos semanales el cambio rige desde un lunes: la semana se paga entera.", true); return; }
    if (p.desde < "2026-09-01") { toast("Los cambios de acuerdo con fecha rigen desde septiembre 2026.", true); return; }
    const monto = p.tipo === "porhora" ? 0 : +p.monto || 0, vh = p.tipo === "porhora" ? +p.valorHora || 0 : 0, hs = +p.horasPactadas || 0;
    if (p.tipo === "porhora" ? !(vh > 0) : !(monto > 0)) { toast(p.tipo === "porhora" ? "Poné el valor hora del acuerdo nuevo." : p.tipo === "semanal" ? "Poné el monto semanal del acuerdo nuevo." : "Poné el sueldo del acuerdo nuevo.", true); return; }
    if (!(hs > 0)) { toast(`Poné las horas ${p.tipo === "semanal" ? "por semana" : "por mes"} del acuerdo nuevo.`, true); return; }
    // A semanal desde un día que no es lunes: esa semana se paga solo por los días desde el cambio
    if (p.tipo === "semanal" && dow !== 1) {
      const d = new Date(p.desde + "T00:00:00"), lun = getLunes(d), n = 7 - dow, DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
      if (!confirm(`El cambio rige desde el ${DIAS[dow]} ${fechaDMA(p.desde)}.\n\nLa semana del lunes ${fmtDia(lun)} se paga en la Liq. semanal solo por ${n} de 6 días (${ars(monto * n / 6)}), y de lunes a ${DIAS[dow - 1]} se liquida con el acuerdo anterior en la Liq. mensual.\n\nSi ya era semanal toda esa semana, cancelá y poné desde el lunes ${fmtDia(lun)}. ¿Seguís con el ${fechaDMA(p.desde)}?`)) return;
    }
    const hoyMonto = form.tipo === "semanal" ? montoSemActual(emp) : sueldoActualForm(form);
    if (p.tipo === form.tipo && Math.abs(hs - +form.horasPactadas) < 0.005 && Math.abs((p.tipo === "porhora" ? vh : monto) - hoyMonto) < 0.005) { toast("Es el mismo acuerdo que ya tiene: no hay nada que cambiar.", true); return; }
    // Primera etapa: el acuerdo de siempre, desde que rige (vigencia de la ficha o ingreso)
    if (!hist.length) {
      const vig = tieneInicio(emp) ? isoDate(new Date(emp.vigAnio, emp.vigMes, 1)) : "";
      const d0 = [emp.ingreso || "", vig].filter(Boolean).sort().pop() || "2000-01-01";
      const base = emp.tipo === "semanal" ? +emp.monto : (sueldoVigente(emp, +d0.slice(0, 4), +d0.slice(5, 7) - 1) ?? +(emp.tipo === "porhora" ? emp.valorHora : emp.monto));
      hist.push({ desde: d0, tipo: emp.tipo, monto: emp.tipo === "porhora" ? 0 : base, horasPactadas: +emp.horasPactadas, valorHora: emp.tipo === "porhora" ? base : 0, nota: "" });
    }
    hist.push({ desde: p.desde, tipo: p.tipo, monto, horasPactadas: hs, valorHora: vh, nota: (p.nota || "").trim() });
    form._acAntes = { tipo: form.tipo, monto: form.monto, valorHora: form.valorHora, horasPactadas: form.horasPactadas, vigAnio: form.vigAnio, vigMes: form.vigMes,
                      _hist: form._hist, _nuevoSueldo: form._nuevoSueldo, _acuerdoHist: form._acuerdoHist, _acCambio: form._acCambio };
    form._acuerdoHist = hist;
    form._acCambio = { desde: p.desde, deTipo: form.tipo, tipo: p.tipo, nota: (p.nota || "").trim() };
    form.tipo = p.tipo; form.horasPactadas = hs; form.monto = monto; form.valorHora = vh;
    form.vigAnio = anio; form.vigMes = mesN;
    form._nuevoSueldo = null; form._acNuevo = null;
    /* Mensual / por hora: el acuerdo nuevo es un renglón más del historial desde
       ese mes. Los renglones viejos quedan: los usa la etapa anterior. */
    form._hist = tieneHistorial(p.tipo)
      ? [...(sueldos[editId] || []).map(x => ({ ...x })).filter(x => !(+x.anio === anio && +x.mes === mesN)), { anio, mes: mesN, monto: p.tipo === "porhora" ? vh : monto }]
      : null;
    evaluarCambioSit();
    renderEmpleados();
  }

  /* ---------- VACACIONES en la ficha ----------
     Se guardan al momento (no esperan al Guardar de la ficha): son hechos,
     no parte del trato. */
  const TIPOS_VAC = ["mensual", "porhora", "semanal"];
  function vacFichaHTML(emp, per) {
    if (!TIPOS_VAC.includes(emp.tipo)) return "";
    const corr = vacCorrDe(emp.id, per);
    const tom = vacTomadas(emp.id, per);
    const man = vacManual.filter(v => v.empId === emp.id && v.periodo === per);
    const usados = tom.reduce((t, v) => t + v.dias, 0) + man.reduce((t, v) => t + v.dias, 0);
    const quedan = corr != null ? corr - usados : null;
    const anios = periodosVac(emp, per);
    return `<div class="sub-panel" id="f_vacPanel">
      <div class="sub-head"><span>Vacaciones</span></div>
      <div class="grid3 end">
        <div class="field"><label>Le corresponden (días)</label>
          <input type="text" inputmode="numeric" id="f_vacCorr" value="${corr != null ? corr : ""}" placeholder="Ej. 14" autocomplete="off"></div>
        <div class="field"><label>Período</label>
          <select id="f_vacPer">${anios.map(a => `<option value="${a}"${a === per ? " selected" : ""}>${a}</option>`).join("")}</select></div>
        <div class="vac-res" style="margin:0 0 8px">
          <span>Tomadas <b>${usados}</b></span>
          ${quedan != null ? `<span class="${quedan < 0 ? "adel-neg" : ""}">${quedan < 0 ? `Se pasó <b>${-quedan}</b>` : `Quedan <b>${quedan}</b>`}</span>`
            : `<span class="mut">Poné cuántos le corresponden en ${per}.</span>`}
        </div>
      </div>
      ${tom.length ? `<div class="plus-hist">${tom.map(v => `<span class="ph-it">${fechaDMA(v.desde)} → ${fechaDMA(v.hasta)}: <b>${v.dias} días</b>${v.nota ? ` · ${esc(v.nota)}` : ""}
          <select class="vac-mover" data-vper="${v.id}" title="A qué período cuentan">${periodosVac(emp, periodoVac(v)).filter(a => a >= +v.desde.slice(0, 4) - 2 && a <= +v.desde.slice(0, 4) + 1).map(a => `<option value="${a}"${a === periodoVac(v) ? " selected" : ""}>cuenta para ${a}</option>`).join("")}</select>
          <button type="button" class="btn-icon" data-vdel="${v.id}" title="Borrar estas vacaciones">✕</button></span>`).join("")}</div>` : ""}
      ${man.length ? `<div class="plus-hist">${man.map(v => `<span class="ph-it vac-man">✓ <b>${v.dias} día${v.dias === 1 ? "" : "s"}</b> ya tomado${v.dias === 1 ? "" : "s"}${v.nota ? ` · ${esc(v.nota)}` : ""}
          <button type="button" class="btn-icon" data-vmdel="${v.id}" title="Borrar esta carga">✕</button></span>`).join("")}</div>` : ""}
      <div class="grid3 end" style="margin-top:12px">
        <div class="field"><label>Ya se tomó (días)</label>
          <input type="text" inputmode="numeric" id="f_vacManDias" placeholder="Ej. 7" autocomplete="off"${corr == null || quedan <= 0 ? " disabled" : ""}></div>
        <div class="field"><label>Nota (opcional)</label>
          <input type="text" id="f_vacManNota" maxlength="160" placeholder="Ej. antes del sistema"${corr == null || quedan <= 0 ? " disabled" : ""}></div>
        <div class="field"><button type="button" class="btn-sec" id="f_vacManOk" style="width:100%;justify-content:center"${corr == null || quedan <= 0 ? " disabled" : ""}
          title="${corr == null ? `Primero poné cuántos días le corresponden en ${per}` : quedan <= 0 ? `Ya usó los ${corr} días de ${per}` : ""}">✓ Ya se tomó${quedan > 0 ? ` (le quedan ${quedan})` : ""}</button></div>
      </div>
      <p class="hist-ayuda" style="margin-top:8px"><b>Le corresponden</b> es el tope del período (${per}): ni acá ni en Registros se pueden cargar más días que esos.
        <b>✓ Ya se tomó</b> es para días que ya se tomaron (por ejemplo, antes del sistema): solo se descuentan de lo que le queda, sin fechas.
        Las vacaciones con <b>fechas</b> se cargan en <b>Registros → 🏖 Vacaciones</b>: ahí aparecen en el mapa, se elige quién las cubre.</p>
    </div>`;
  }

  /* Manejadores del panel de Vacaciones (ficha o ventana). Se guardan al momento. */
  function wireVacPanel(c, empId, per, alCambiar, setPer) {
    const q = (id) => c.querySelector("#" + id);
    if (q("f_vacPer")) q("f_vacPer").onchange = (e) => setPer(+e.target.value);
    /* Días que le corresponden: se guardan al salir del campo (vacío = sin cargar) */
    if (q("f_vacCorr")) {
      const inp = q("f_vacCorr");
      inp.oninput = () => { inp.classList.toggle("in-error", inp.value.trim() !== "" && !/^\d{1,2}$/.test(inp.value.trim())); };
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } };
      inp.onchange = conCandado("vacacion", async () => {
        const txt = inp.value.trim(), antes = vacCorrDe(empId, per);
        if (txt !== "" && (!/^\d{1,2}$/.test(txt) || +txt > 60)) { toast("Poné un número entero de días, de 0 a 60.", true); inp.value = antes != null ? antes : ""; inp.classList.remove("in-error"); return; }
        const dias = txt === "" ? null : +txt;
        if (dias === antes) return;
        const r = await api("vac_corresponde", { empId: empId, periodo: per, dias: dias == null ? "" : dias });
        if (!r || !r.ok) { toast("NO se guardó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); inp.value = antes != null ? antes : ""; return; }
        await cargar(); alCambiar();
        toast(dias == null ? `Se quitaron los días que le correspondían en ${per}.` : `Le corresponden ${dias} días en ${per}.`);
      });
    }
    c.querySelectorAll("[data-vper]").forEach(s => s.onchange = conCandado("vacacion", async () => {
      const v = vacaciones.find(x => x.id === +s.dataset.vper), per = +s.value;
      if (!v) return;
      const r = await api("vac_periodo", { id: v.id, periodo: per });
      if (!r || !r.ok) { toast("NO se cambió: " + ((r && (r.detalle || (r.error === "periodo_invalido" ? "ese período no tiene sentido para esas fechas" : r.error))) || "sin respuesta del servidor"), true); alCambiar(); return; }
      await cargar(); alCambiar();
      toast(`Las vacaciones del ${fechaDMA(v.desde)} ahora cuentan para ${per}.`);
    }));
    /* Ya se tomó (sin fechas): cantidad de días del período elegido, con nota */
    if (q("f_vacManDias")) q("f_vacManDias").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); q("f_vacManOk").click(); } };
    if (q("f_vacManOk")) q("f_vacManOk").onclick = conCandado("vacacion", async () => {
      const txt = q("f_vacManDias").value.trim(), nota = q("f_vacManNota").value.trim();
      if (!/^\d{1,2}$/.test(txt) || +txt < 1 || +txt > 60) { toast("Poné cuántos días ya se tomó (un número entero, de 1 a 60).", true); q("f_vacManDias").focus(); return; }
      const dias = +txt, corr = vacCorrDe(empId, per);
      if (corr == null) { toast(`Primero poné cuántos días le corresponden en ${per}.`, true); q("f_vacCorr").focus(); return; }
      const usados = vacTomadas(empId, per).reduce((t, v) => t + v.dias, 0) + vacManual.filter(v => v.empId === empId && v.periodo === per).reduce((t, v) => t + v.dias, 0);
      if (usados + dias > corr) { toast(`En ${per} le corresponden ${corr} días y ya tiene ${usados}: le quedan ${Math.max(0, corr - usados)}.`, true); return; }
      const r = await api("vac_manual_guardar", { empId: empId, periodo: per, dias, nota });
      if (!r || !r.ok) { if (r && (r.error === "excede_corresponden" || r.error === "sin_corresponden")) await cargar();
        toast("NO se guardó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); alCambiar(); return; }
      await cargar(); alCambiar();
      toast(`Anotado: ${dias} día${dias === 1 ? "" : "s"} ya tomado${dias === 1 ? "" : "s"} en ${per}. Le quedan ${corr - usados - dias}.`);
    });
    c.querySelectorAll("[data-vmdel]").forEach(b => b.onclick = conCandado("vacacion", async () => {
      const v = vacManual.find(x => x.id === +b.dataset.vmdel);
      if (!v || !confirm(`¿Borrar la carga de ${v.dias} día${v.dias === 1 ? "" : "s"} ya tomado${v.dias === 1 ? "" : "s"} en ${v.periodo}${v.nota ? ` (${v.nota})` : ""}?`)) return;
      const r = await api("vac_manual_borrar", { id: v.id });
      if (!r || !r.ok) { toast("NO se borró: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      await cargar(); alCambiar();
      toast("Carga borrada: esos días vuelven a quedarle.");
    }));
    c.querySelectorAll("[data-vdel]").forEach(b => b.onclick = conCandado("vacacion", async () => {
      const v = vacaciones.find(x => x.id === +b.dataset.vdel);
      if (!v || !confirm(`¿Borrar las vacaciones del ${fechaDMA(v.desde)} al ${fechaDMA(v.hasta)} (${v.dias} días)?`)) return;
      const r = await api("delete_vacacion", { id: v.id });
      if (!r || !r.ok) { toast("NO se borró: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      await cargar(); alCambiar();
      toast("Vacaciones borradas.");
    }));
  }
  // Vacaciones de UN empleado en una ventana: para quien tiene el permiso de Vacaciones pero no edita la ficha
  function abrirVacEmp(empId, per) {
    const emp = empleados.find(e => e.id === empId);
    if (!emp) return;
    per = per || temporadaDe(isoDate(HOY));
    const card = document.getElementById("modalPagoCard");
    card.innerHTML = `<h4>🏖 Vacaciones de ${esc(emp.nombre)}</h4>${vacFichaHTML(emp, per)}
      <div class="modal-actions"><button class="btn-sec" id="vm_cerrar" style="margin-left:auto">Cerrar</button></div>`;
    document.getElementById("modalPago").classList.add("show");
    card.querySelector("#vm_cerrar").onclick = cerrarModalPago;
    if (!puede("vacaciones")) card.querySelectorAll("#f_vacPanel input, #f_vacPanel button, #f_vacPanel .vac-mover").forEach(el => { el.disabled = true; });
    wireVacPanel(card, empId, per, () => { render(); abrirVacEmp(empId, per); }, (p) => abrirVacEmp(empId, p));
  }
  // Botón de cada tarjeta para quien no edita la ficha pero tiene Vacaciones
  const vacBtnHTML = (emp) => !puede("empleados") && nivel("vacaciones") > 0 && TIPOS_VAC.includes(emp.tipo)
    ? `<button class="btn-sec" style="flex:1" data-vacemp="${emp.id}">🏖 Vacaciones</button>` : "";

  /* ---------- PLUS en la ficha ----------
     Mismo camino que el sueldo: lo que se ve es lo ÚLTIMO del historial, y
     cualquier cambio (otro %, activar, desactivar) pide desde qué mes
     TRABAJADO rige. Los meses anteriores quedan como estaban. */
  const plusOrden = (a, b) => (a.anio * 12 + +a.mes) - (b.anio * 12 + +b.mes);
  function plusActualForm(f) {
    const lista = (f._plusHist || []).slice().sort(plusOrden);
    const ult = lista[lista.length - 1];
    const activo = !!(ult && +ult.pct > 0);
    // Desactivado: se muestra el último % que tuvo, para reactivarlo sin volver a tipear
    const ultPos = lista.slice().reverse().find(r => +r.pct > 0);
    return { activo, pct: ultPos ? +ultPos.pct : 0, hay: lista.length > 0 };
  }
  function plusAyudaTexto(f, pct, activo) {
    if (!activo) return `Desactivado: el plus <b>no aparece</b> en las liquidaciones desde el mes que elijas.`;
    let t = f.tipo === "semanal"
      ? `Se paga <b>cada semana</b> sobre el monto de esa semana (sin horas extra).`
      : `Se paga <b>todos los meses</b> sobre el sueldo en negro del mes (sin horas extra; los adelantos no lo achican).`;
    if (pctFijoForm(f)) t += ` En Mixto con % fijo, la base es lo que va en negro: el ${fmtPct(pctFijoForm(f))} del recibo.`;
    else if ((f.registracion || "negro") === "mixto") t += ` En Mixto, la base es lo que va en negro: sueldo − recibo.`;
    const s = f.tipo === "semanal" ? +f.monto : (f.tipo === "mensual" ? acuerdoForm(f) : 0);
    if (pct > 0 && s > 0 && (f.registracion || "negro") === "negro")
      t += ` Hoy serían <b>${ars(r2(s * pct / 100))}</b> ${f.tipo === "semanal" ? "por semana" : "por mes"}.`;
    return t + ` En la liquidación lo podés destildar el ${f.tipo === "semanal" ? "semana" : "mes"} que no corresponda.`;
  }
  function plusFichaHTML(f) {
    if (f.tipo !== "mensual" && f.tipo !== "porhora" && f.tipo !== "semanal") return "";
    const act = plusActualForm(f);
    const p = f._plusNuevo;
    const pct = p ? p.pct : act.pct;
    const activo = p ? p.activo : act.activo;
    const reg = f.registracion || "negro";
    const motivo = plusPermitido(f) ? "" : (reg === "blanco"
      ? "Todo en blanco no tiene parte en negro: el plus no se aplica."
      : "En los semanales el plus es solo para los que están <b>En negro</b>: no se aplica.");
    const hist = (f._plusHist || []).slice().sort(plusOrden);
    return `<div class="sub-panel">
      <div class="sub-head"><span>Plus sobre el sueldo en negro</span></div>
      ${motivo ? `<p class="hist-ayuda" style="color:var(--c-warn)">${motivo}</p>` : ""}
      <div class="grid3">
        <div class="field"><label>Plus (%)</label>
          <input id="f_plusPct" type="text" inputmode="decimal" class="in-horas${p ? " campo-pendiente" : ""}" value="${pct > 0 ? fmtHoras(pct) : ""}" placeholder="Ej. 10"></div>
        <div class="field"><label>Estado</label>
          <select id="f_plusEstado">
            <option value="1"${activo ? " selected" : ""}>Activo — se paga todos los ${f.tipo === "semanal" ? "períodos" : "meses"}</option>
            <option value="0"${activo ? "" : " selected"}>Desactivado — no aparece</option>
          </select></div>
        <div class="field"><label>&nbsp;</label><div class="ba-ayuda" id="f_plusAyuda">${plusAyudaTexto(f, pct, activo)}</div></div>
      </div>
      ${p ? `<div class="sueldo-cambio">
        <div class="sc-head"><span class="sc-tag">${!p.activo ? "Desactivar" : act.activo ? "Cambio de plus" : "Activar plus"}</span>
          <span>${act.activo ? fmtPct(act.pct) : "sin plus"} <b>→</b> ${p.activo ? fmtPct(p.pct || 0) : "sin plus"}</span></div>
        <div class="sc-row">
          <span class="sc-lbl">¿Desde qué mes <b>trabajado</b> rige?</span>
          <select id="f_plusMes">${MESES.map((mm, j) => `<option value="${j}"${j === +p.mes ? " selected" : ""}>${mm}</option>`).join("")}</select>
          <input type="number" id="f_plusAnio" value="${p.anio}" min="2000" max="2100">
          <span class="sc-nota">Se trabaja a mes vencido: lo de <b>${MESES[+p.mes]} ${p.anio}</b> se paga a principios de
            <b>${mesDeCobro(p.anio, p.mes)}</b>. Los meses anteriores no cambian.</span>
          <button type="button" class="link-danger" id="f_plusCancel">Cancelar el cambio</button>
        </div></div>` : ""}
      ${hist.length ? `<div class="plus-hist">${hist.map((r, i) => `<span class="ph-it">Desde ${MESES[r.mes]} ${r.anio}: <b>${+r.pct > 0 ? fmtPct(r.pct) : "desactivado"}</b>
          <button type="button" class="btn-icon" data-pdel="${i}" title="Quitar este renglón del historial">✕</button></span>`).join("")}</div>` : ""}
    </div>`;
  }

  /* Historial plegado. Cerrado por defecto: el aumento se carga arriba, esto
     es para mirar los tramos viejos o corregir alguno. */
  function histColapsableHTML(f) {
    const esHora = f.tipo === "porhora" || f.tipo === "refuerzo";
    const lbl = esHora ? "valor hora" : "sueldos";
    const con = (f._hist || []).filter(h => +h.monto > 0)
      .sort((a, b) => (a.anio * 12 + +a.mes) - (b.anio * 12 + +b.mes));
    const prim = con[0];
    const abierto = !!f._histOpen;
    const hEt = f._acuerdoHist || (editId !== "nuevo" ? acuerdoHist[editId] : null) || [];
    const desdeIdx = hEt.length ? idxISO(hEt[hEt.length - 1].desde) : null;        // desde cuándo rige la etapa actual
    const viejo = (h) => desdeIdx != null && +h.anio * 12 + +h.mes < desdeIdx;
    const resumen = con.length
      ? `${con.length} ${con.length === 1 ? "tramo" : "tramos"}${prim ? ` · desde ${MESES[prim.mes]} ${prim.anio}` : ""}`
      : "sin cargar";
    return `<div class="sub-panel">
      <button type="button" class="hist-toggle" id="f_histToggle" aria-expanded="${abierto}">
        <span class="ht-ico">${abierto ? "▾" : "▸"}</span>
        <span class="ht-tit">Historial de ${lbl}</span>
        <span class="ht-res">${resumen}</span>
      </button>
      ${abierto ? `
      <p class="hist-ayuda" style="margin-top:12px">El mes de cada renglón es el <b>mes trabajado</b>,
        no el de cobro: lo de marzo se paga a principios de abril. Los meses anteriores se liquidan con
        el renglón que les corresponde, así que tocar esto <b>no cambia lo ya liquidado a mano</b>.</p>
      <div class="hist-tabla">
        <div class="hist-row hist-head"><span>Desde (mes trabajado)</span><span>Año</span><span>${esHora ? "Valor hora ($)" : "Sueldo ($)"}</span><span>Variación</span><span></span></div>
        ${f._hist.map((h, i) => `<div class="hist-row${viejo(h) ? " hist-ro" : ""}">
          <select data-hmes="${i}"${viejo(h) ? " disabled" : ""}>${MESES.map((mm, j) => `<option value="${j}"${j === +h.mes ? " selected" : ""}>${mm}</option>`).join("")}</select>
          <input type="number" data-hanio="${i}" value="${h.anio}" min="2000" max="2100"${viejo(h) ? " disabled" : ""}>
          <input type="text" inputmode="decimal" class="in-monto" data-hmonto="${i}" value="${fmtMonto(h.monto)}" placeholder="Ej. 1.250.000"${viejo(h) ? " disabled" : ""}>
          <span class="hist-pct" data-hpct="${i}"></span>
          ${viejo(h) ? `<span class="mut" style="font-size:11px" title="De una etapa anterior del acuerdo: lo usa esa etapa, no se toca">etapa anterior</span>` : `<button type="button" class="btn-icon" data-hdel="${i}" title="Quitar este cambio">✕</button>`}
        </div>`).join("")}
      </div>
      <button type="button" class="btn-sec" id="f_addHist" style="margin-top:10px">+ Agregar cambio con otra fecha</button>` : ""}
    </div>`;
  }

  function formEmpleadoHTML() {
    const f = form;
    if (tieneHistorial(f.tipo) && !f._hist) f._hist = histInicial(f);
    if (!f._plusHist) f._plusHist = editId !== "nuevo" && plusHist[editId] ? plusHist[editId].map(r => ({ ...r })) : [];
    if (!f._regHist) f._regHist = editId !== "nuevo" && regHist[editId] ? regHist[editId].map(r => ({ ...r })) : [];
    const sug = sugerirHoras(f);
    const ca = calcAcuerdo(f);
    const showF2 = !!(f.horaDesde2 || f.horaHasta2) || f._franja2;
    const horasLabel = f.tipo === "mensual" ? "Horas por mes" : "Horas por semana";
    const histLabel = f.tipo === "mensual" ? "sueldo" : "valor hora";
    const esEtapa = editId !== "nuevo" && TIPOS_ETAPA.includes(f.tipo);
    const empV = editId !== "nuevo" && empleados.find(e => e.id === editId);
    const vacHTML = empV ? vacFichaHTML({ ...empV, tipo: f.tipo }, f._vacTemp || temporadaDe(isoDate(HOY))) : "";
    const pane = f._tab && (f._tab !== "vacaciones" || vacHTML) ? f._tab : "datos";
    const tabs = [["datos", "Datos"], ["acuerdo", "Acuerdo y horario"], ...(vacHTML ? [["vacaciones", "Vacaciones"]] : [])];
    return `<div class="form-panel">
      <div class="ficha-head">
        <div><h4>${editId !== "nuevo" ? "Ficha del empleado" : f._copiaDe ? `Nuevo empleado — copia de ${esc(f._copiaDe.nombre)}` : "Cargar nuevo empleado"}</h4>
          <div class="ficha-tit">${esc(f.nombre || (editId !== "nuevo" ? "Sin nombre" : "Nuevo empleado"))}</div></div>
        <button type="button" class="btn-icon ficha-x" id="f_cerrar" title="Cerrar sin guardar">✕</button>
      </div>
      ${copiaAvisoHTML(f)}
      <div class="rg-tabs ficha-tabs">${tabs.map(([k2, l]) => `<button type="button" class="rg-tab${pane === k2 ? " sel" : ""}" data-ftab="${k2}">${l}</button>`).join("")}</div>
      <div data-fpane="datos"${pane !== "datos" ? " hidden" : ""}>
      <div class="grid3">
        <div class="field"><label>Nombre y apellido</label><input id="f_nombre" value="${esc(f.nombre)}" placeholder="Ej. Juan Pérez"></div>
        <div class="field"><label>Cargo</label><input id="f_cargo" value="${esc(f.cargo)}" placeholder="Ej. Vendedor"></div>
        <div class="field"><label>Fecha de ingreso</label><input id="f_ingreso" type="date" value="${esc(f.ingreso)}"
          title="Si entra a mitad de mes, ese mes se paga proporcional: días trabajados ÷ 30 (mensual y por hora)"></div>
      </div>
      <div class="grid3 end" style="margin-top:14px">
        <div class="field"><label>Estado del empleado</label>
          <select id="f_activo">
            <option value="1"${+f.activo !== 0 ? " selected" : ""}>Activo</option>
            <option value="0"${+f.activo === 0 ? " selected" : ""}>Inactivo (dado de baja)</option>
          </select></div>
        <div class="field" id="f_cierreWrap" style="${+f.activo === 0 ? "" : "display:none"}">
          <label>Liquidado hasta (fecha de cierre)</label>
          <input id="f_fechaCierre" type="date" value="${esc(f.fechaCierre)}">
          ${f.tipo === "mensual" || f.tipo === "porhora" ? `<small class="mut" style="display:block;margin-top:4px">El mes de la baja se paga <b>proporcional</b>: días trabajados ÷ 30.</small>` : ""}
        </div>
        <div class="field"></div>
      </div>
      ${f.tipo === "servicio" ? "" : `<div class="grid3" style="margin-top:14px">
        <div class="field"><label>Aparece en planilla de asistencias</label>
          <select id="f_enAsistencia">
            <option value="0"${+f.enAsistencia ? "" : " selected"}>No</option>
            <option value="1"${+f.enAsistencia ? " selected" : ""}>Sí</option>
          </select></div>
        <div class="field" id="f_asistDefWrap" style="${+f.enAsistencia ? "" : "display:none"}">
          <label>Asistencia por defecto</label>
          <select id="f_asistDefault">
            <option value="1"${+f.asistDefault !== 0 ? " selected" : ""}>🟢 Verde — fijo (presente salvo que se marque falta)</option>
            <option value="0"${+f.asistDefault === 0 ? " selected" : ""}>🔴 Rojo — temporal (ausente salvo que se marque presente)</option>
          </select></div>
        <div class="field"></div>
      </div>`}
      ${editId === "nuevo" ? `<p class="hist-ayuda" style="margin-top:12px">Después completá <b>Acuerdo y horario</b>: tipo de acuerdo, sueldo, horario y francos. Se guarda todo junto con <b>Guardar</b>.</p>` : ""}
      </div>
      <div data-fpane="acuerdo"${pane !== "acuerdo" ? " hidden" : ""}>
      ${esEtapa ? acuerdoPanelHTML(f) : ""}
      <div class="grid3 end">
        <div class="field"><label>Tipo de acuerdo${esEtapa ? ` <span class="lbl-ayuda">— cambiarlo pide desde qué día</span>` : ""}</label>
          <select id="f_tipo">
            <option value="mensual"${f.tipo==="mensual"?" selected":""}>Mensual</option>
            <option value="semanal"${f.tipo==="semanal"?" selected":""}>Semanal</option>
            <option value="porhora"${f.tipo==="porhora"?" selected":""}>Por hora (directo)</option>
            <option value="libre"${f.tipo==="libre"?" selected":""}>Libre (pagos sueltos)</option>
            <option value="refuerzo"${f.tipo==="refuerzo"?" selected":""}>Refuerzo (por turnos)</option>
            <option value="servicio"${f.tipo==="servicio"?" selected":""}>Servicio (acuerdo fijo, sin horas)</option>
          </select></div>
        ${f.tipo === "libre"
          ? `<div class="field"><label>Acuerdo simbólico ($) — referencia</label><input id="f_monto" type="text" inputmode="decimal" class="in-monto" value="${fmtMonto(f.monto)}" placeholder="Ej. 25.000"></div>
             <div class="field"><label>Horas de trabajo (referencia)</label><input id="f_horasPactadas" type="text" inputmode="decimal" class="in-horas" value="${fmtHoras(f.horasPactadas)}" placeholder="Ej. 5"></div>`
          : f.tipo === "refuerzo"
          ? `${sueldoActualHTML(f)}
             <div class="field"><label>&nbsp;</label>
             <div style="padding:8px 0;font-size:12px;color:var(--c-muted)">Los turnos (día y horario) se registran con el botón <b>+ Turno refuerzo</b>. A fin de mes se suman las horas × el valor hora del mes.</div></div>`
          : f.tipo === "servicio"
          ? `${sueldoActualHTML(f)}
             <div class="field"><label>&nbsp;</label>
             <div style="padding:8px 0;font-size:12px;color:var(--c-muted)">Cobra <b>el acuerdo del mes</b> y nada más: sin horas, extras, asistencias, aguinaldo ni vacaciones. Ej.: community manager.</div></div>`
          : f.tipo === "porhora"
          ? `<div class="field"><label>Horas por mes (acuerdo)</label><input id="f_horasPactadas" type="text" inputmode="decimal" class="in-horas" value="${fmtHoras(f.horasPactadas)}"></div>
             ${sueldoActualHTML(f)}`
          : f.tipo === "semanal"
          ? `<div class="field"><label>Monto semanal acordado ($)</label><input id="f_monto" type="text" inputmode="decimal" class="in-monto" value="${fmtMonto(f.monto)}" placeholder="Ej. 150.000"></div>
             <div class="field"><label>${horasLabel}</label><input id="f_horasPactadas" type="text" inputmode="decimal" class="in-horas" value="${fmtHoras(f.horasPactadas)}"></div>`
          : `<div class="field"><label>${horasLabel}</label><input id="f_horasPactadas" type="text" inputmode="decimal" class="in-horas" value="${fmtHoras(f.horasPactadas)}"></div>
             ${sueldoActualHTML(f)}`}
      </div>
      ${sueldoCambioHTML(f)}
      ${tieneHistorial(f.tipo) ? histColapsableHTML(f) : ""}
      ${f.tipo === "semanal" && editId !== "nuevo" ? (() => {
        const cambios = cambiosSemanaEmp(f);
        const filas = cambios.map(c => {
          const [y, m2, d2] = c.lunesISO.split("-");
          return `<div class="hist-row hist-ro">
            <span>Semana del ${d2}/${m2}/${y}</span><span></span>
            <span class="r"><b>${ars(c.monto)}</b></span>
            <span class="hist-pct">${pctBadge(c.pct) || ""}</span><span></span>
          </div>`;
        }).join("");
        return `<div class="sub-panel">
          <div class="sub-head"><span>Registro de cambios del monto semanal</span></div>
          <div class="hist-tabla">
            <div class="hist-row hist-ro"><span class="mut">Base de la ficha</span><span></span>
              <span class="r mut">${ars(f.monto)}</span><span></span><span></span></div>
            ${filas || ""}
          </div>
          ${cambios.length ? "" : `<p class="hist-ayuda" style="margin-top:8px">Todavía sin cambios: cobra siempre la base.</p>`}
          <p class="hist-ayuda" style="margin-top:8px">Los cambios se cargan en la <b>Liq. semanal</b>: escribí el
          monto nuevo en la semana en que empieza a regir y se arrastra solo a las siguientes. Las semanas
          anteriores no se tocan.</p>
        </div>`;
      })() : ""}
      ${f.tipo === "libre" ? `<div class="preview-box" style="margin-top:14px">
        <span>Precio por hora de referencia: <b id="pv_libre">${(+f.monto > 0 && +f.horasPactadas > 0) ? arsExact(f.monto / f.horasPactadas) + " /h" : "—"}</b></span>
        <span style="color:var(--c-muted)">Solo orientativo: se muestra al registrar un pago. No se liquida solo.</span>
      </div>` : ""}
      <div class="grid3 end" style="margin-top:14px">
        ${f.tipo === "servicio" ? `<div class="field"><label>Se le paga</label>
          <select id="f_banco">
            <option value="0"${+f.banco ? "" : " selected"}>💵 En efectivo (entra en A pagar)</option>
            <option value="1"${+f.banco ? " selected" : ""}>🏦 Por transferencia</option>
          </select></div>` : `<div class="field"><label>Situación de pago</label>
          <select id="f_registracion">
            <option value="negro"${f.registracion === "negro"  ? " selected" : ""}>En negro — sin recibo</option>
            <option value="mixto"${f.registracion === "mixto"  ? " selected" : ""}>Mixto — recibo + parte en negro</option>
            <option value="blanco"${f.registracion === "blanco" ? " selected" : ""}>Todo en blanco — solo recibo</option>
          </select></div>`}
        ${TIPOS_AGUI.includes(f.tipo) ? `<div class="field"><label>Cobra aguinaldo</label>
          <select id="f_cobraAgui" title="Si va en 🎁 Aguinaldo (ahí se lo podés sacar solo para un semestre)">
            <option value="1"${+f.cobraAgui ? " selected" : ""}>Sí</option>
            <option value="0"${+f.cobraAgui ? "" : " selected"}>No</option>
          </select></div>` : `<div class="field"></div>`}
        <div class="field"></div>
      </div>
      <div class="preview-box" id="regHint" style="${f.registracion === "negro" ? "display:none" : ""}">
        <span id="regHintTxt">${regHintTexto(f.registracion, pctFijoForm(f))}</span>
      </div>
      ${mixtoPctHTML(f)}
      ${regCambioHTML(f)}
      ${blancoAproxHTML(f)}
      ${f.tipo === "servicio" ? "" : bancoHTML(f)}
      ${f.tipo === "semanal" ? `<div class="grid3" style="margin-top:14px">
        <div class="field"><label>Acuerdo vigente desde (mes)</label>
          <select id="f_vigMes">${MESES.map((mm, i) => `<option value="${i}"${i === +f.vigMes ? " selected" : ""}>${mm}</option>`).join("")}</select></div>
        <div class="field"><label>Año del acuerdo</label>
          <input id="f_vigAnio" type="number" value="${f.vigAnio}"></div>
        <div class="field"></div>
      </div>` : ""}
      ${(f.tipo === "libre" || f.tipo === "refuerzo" || f.tipo === "servicio") ? "" : `<div class="sub-panel">
        <div class="sub-head"><span>Horario (opcional)</span>
          <button class="link-danger" id="f_quitarHorario" style="${tieneHorario(f) ? "" : "display:none"}">Quitar horario</button></div>

        <div class="franja-label">Franja 1 (turno mañana)</div>
        <div class="grid3">
          <div class="field"><label>Desde</label><input id="f_horaDesde" type="time" value="${esc(f.horaDesde)}"></div>
          <div class="field"><label>Hasta</label><input id="f_horaHasta" type="time" value="${esc(f.horaHasta)}"></div>
          <div class="field"><label>Días por semana</label><input id="f_diasSemana" type="number" min="0" max="7" value="${f.diasSemana}"></div>
        </div>

        ${showF2 ? `
        <div class="franja-label">Franja 2 (turno tarde) <button class="link-danger" id="f_quitarFranja2" style="margin-left:8px;font-weight:400">Quitar franja</button></div>
        <div class="grid3">
          <div class="field"><label>Desde</label><input id="f_horaDesde2" type="time" value="${esc(f.horaDesde2)}"></div>
          <div class="field"><label>Hasta</label><input id="f_horaHasta2" type="time" value="${esc(f.horaHasta2)}"></div>
          <div class="field"></div>
        </div>` : `
        <button class="btn-sec" id="f_addFranja2" style="margin-top:12px">+ Agregar segunda franja (horario cortado)</button>`}

        <div class="preview-box" id="prevHorario" style="${tieneHorario(f) ? "" : "display:none"}">
          <span id="pv_detalle">${detalleHorasHTML(f)}</span>
          <span>Sugerido: <b id="pv_sug">${sugHorasHTML(f)}</b></span>
          <button class="btn-primary" id="f_usarHoras" style="padding:6px 12px;min-height:30px">Usar estas horas</button>
        </div>
      </div>
      <div class="grid3" style="margin-top:14px">
        <div class="field"><label>Francos por mes <span class="lbl-ayuda">— en turnos (1 = medio día · 4,5 hs)</span></label>
          <input id="f_francos" type="text" inputmode="numeric" class="in-horas"
                 value="${+f.francosMes ? fmtHoras(f.francosMes) : ""}" placeholder="Ej. 8 (= 4 días)"></div>
        <div class="field" style="grid-column:span 2"><label>&nbsp;</label>
          <div class="ba-ayuda" id="f_francosAyuda">${francosAyudaTexto(f)}</div></div>
      </div>
      <div class="preview-box">
        <span>Valor hora calculado: <b id="pv_valor">${arsExact(ca.valorHora)}</b></span>
        <span>Horas/mes según acuerdo: <b id="pv_horasmes">${ca.horasMes} hs</b></span>
      </div>`}
      ${plusFichaHTML(f)}
      </div>
      ${vacHTML ? `<div data-fpane="vacaciones"${pane !== "vacaciones" ? " hidden" : ""}>${vacHTML}</div>` : ""}
      <div class="form-actions">
        <button class="btn-primary" id="f_guardar">Guardar</button>
        <button class="btn-sec" id="f_cancelar">Cancelar</button>
      </div>
    </div>`;
  }

  // Actualiza SOLO los textos de preview (sin reconstruir inputs => no se pierde el foco)
  function refrescarPreview() {
    const c = content();
    const q = (id) => c.querySelector("#" + id);
    const ca = calcAcuerdo(form);
    if (q("pv_valor")) q("pv_valor").textContent = arsExact(ca.valorHora);
    if (q("pv_horasmes")) q("pv_horasmes").textContent = ca.horasMes + " hs";
    if (q("f_francosAyuda")) q("f_francosAyuda").innerHTML = francosAyudaTexto(form);
    if (q("pv_libre")) q("pv_libre").textContent = (+form.monto > 0 && +form.horasPactadas > 0) ? arsExact(form.monto / form.horasPactadas) + " /h" : "—";

    const box = q("prevHorario");
    const ok = tieneHorario(form);
    if (box) box.style.display = ok ? "" : "none";
    if (q("f_quitarHorario")) q("f_quitarHorario").style.display = (form.horaDesde || form.horaHasta || +form.diasSemana > 0) ? "" : "none";
    if (ok) {
      q("pv_detalle").innerHTML = detalleHorasHTML(form);
      q("pv_sug").innerHTML = sugHorasHTML(form);
    }
  }

  function wireForm() {
    const c = content();
    const q = (id) => c.querySelector("#" + id);

    // Inputs que actualizan el preview EN VIVO, sin re-render (no se pierde el foco)
    /* Tipo de cada campo: "t" texto · "n" entero · "m" monto · "h" horas.
       Montos y horas pasan por su lector: un campo que todavía no se entiende
       (en rojo) NO pisa el último valor bueno. */
    const live = [
      ["f_nombre","nombre","t"],["f_cargo","cargo","t"],["f_ingreso","ingreso","t"],
      ["f_monto","monto","m"],["f_valorHora","valorHora","m"],["f_horasPactadas","horasPactadas","h"],
      ["f_francos","francosMes","h"],
      ["f_horaDesde","horaDesde","t"],["f_horaHasta","horaHasta","t"],
      ["f_horaDesde2","horaDesde2","t"],["f_horaHasta2","horaHasta2","t"],
      ["f_diasSemana","diasSemana","n"],
      ["f_vigMes","vigMes","n"],["f_vigAnio","vigAnio","n"],
    ];
    for (const [id, campo, tipoCampo] of live) {
      const el = q(id);
      if (!el) continue;
      const handler = () => {
        if (tipoCampo === "m" || tipoCampo === "h") {
          const v = tipoCampo === "m" ? leerMonto(el.value) : leerHoras(el.value);
          if (Number.isNaN(v)) return;
          form[campo] = v == null ? 0 : v;
        } else {
          form[campo] = tipoCampo === "n" ? (+el.value || 0) : el.value;
        }
        refrescarPreview();
      };
      el.oninput = handler;   // mientras escribís
      el.onchange = handler;  // al confirmar (clave para los <input type=time>)
      el.onblur = handler;    // al salir del campo
    }

    // El tipo SÍ re-renderiza (cambian etiquetas y la estructura del bloque de
    // monto). El historial se re-siembra: sueldo mensual y valor hora no son
    // el mismo número, no tiene sentido arrastrar los renglones de uno al otro.
    c.querySelectorAll("[data-ftab]").forEach(b => b.onclick = () => {
      form._tab = b.dataset.ftab;
      c.querySelectorAll("[data-ftab]").forEach(x => x.classList.toggle("sel", x === b));
      c.querySelectorAll("[data-fpane]").forEach(p => { p.hidden = p.dataset.fpane !== form._tab; });
    });
    // Etapas del acuerdo (cambio con fecha)
    if (q("f_acNuevo")) q("f_acNuevo").onclick = () => {
      form._acNuevo = { desde: isoDate(HOY), tipo: form.tipo === "semanal" ? "mensual" : "semanal", monto: "", horasPactadas: "", valorHora: "", nota: "" };
      renderEmpleados(); const i = content().querySelector("#f_acDesde"); if (i) i.focus();
    };
    if (q("f_acCancelar")) q("f_acCancelar").onclick = () => { form._acNuevo = null; renderEmpleados(); };
    if (q("f_acTipo")) q("f_acTipo").onchange = (e) => { form._acNuevo.tipo = e.target.value; renderEmpleados(); };
    for (const [id, campo, tc] of [["f_acDesde", "desde", "t"], ["f_acNota", "nota", "t"], ["f_acMonto", "monto", "m"], ["f_acVh", "valorHora", "m"], ["f_acHoras", "horasPactadas", "h"]]) {
      const el = q(id); if (!el) continue;
      el.oninput = el.onchange = () => {
        if (tc === "t") { form._acNuevo[campo] = el.value; return; }
        const v = tc === "m" ? leerMonto(el.value) : leerHoras(el.value);
        if (!Number.isNaN(v)) form._acNuevo[campo] = v == null ? "" : v;
      };
    }
    if (q("f_acAplicar")) q("f_acAplicar").onclick = aplicarEtapa;
    if (q("f_acQuitar")) q("f_acQuitar").onclick = () => { Object.assign(form, form._acAntes); form._acAntes = null; evaluarCambioSit(); renderEmpleados(); };
    // Quitar el último cambio guardado: vuelve el acuerdo anterior (y se puede cargar de nuevo con otra fecha)
    if (q("f_acBorrar")) q("f_acBorrar").onclick = () => {
      const hist = (form._acuerdoHist || etapasDe(empleados.find(e => e.id === editId))).map(r => ({ ...r }));
      const ult = hist.pop(), ant = hist[hist.length - 1];
      if (!confirm(`¿Quitar el cambio a ${tipoLabel[ult.tipo]} desde el ${fechaDMA(ult.desde)}?\n\nVuelve a ${acuerdoDesc(ant)}. Las liquidaciones desde esa fecha se recalculan con ese acuerdo. Si era la fecha lo que estaba mal, después cargá el cambio de nuevo con la fecha correcta.`)) return;
      form._acAntes = { tipo: form.tipo, monto: form.monto, valorHora: form.valorHora, horasPactadas: form.horasPactadas, vigAnio: form.vigAnio, vigMes: form.vigMes,
                        _hist: form._hist, _nuevoSueldo: form._nuevoSueldo, _acuerdoHist: form._acuerdoHist, _acCambio: form._acCambio };
      form._acuerdoHist = hist;
      form._acCambio = { quitado: true, desde: ult.desde, deTipo: ult.tipo, tipo: ant.tipo };
      form.tipo = ant.tipo; form.horasPactadas = +ant.horasPactadas; form.monto = +ant.monto; form.valorHora = +ant.valorHora;
      form.vigAnio = +ant.desde.slice(0, 4); form.vigMes = +ant.desde.slice(5, 7) - 1;
      form._nuevoSueldo = null;
      // Mensual / por hora: su historial sin los renglones del cambio que se quita
      const iUlt = idxISO(ult.desde);
      form._hist = tieneHistorial(ant.tipo) ? (sueldos[editId] || []).map(x => ({ ...x })).filter(x => +x.anio * 12 + +x.mes < iUlt) : null;
      evaluarCambioSit();
      renderEmpleados();
    };
    if (q("f_tipo")) q("f_tipo").onchange = (e) => {
      // Entre mensual / semanal / por hora en una ficha existente: con fecha (etapas)
      if (editId !== "nuevo" && TIPOS_ETAPA.includes(form.tipo) && TIPOS_ETAPA.includes(e.target.value)) {
        form._acNuevo = { desde: isoDate(HOY), tipo: e.target.value, monto: "", horasPactadas: "", valorHora: "", nota: "" };
        renderEmpleados(); const i = content().querySelector("#f_acDesde"); if (i) i.focus(); return;
      }
      form.tipo = e.target.value; form._hist = null; form._nuevoSueldo = null;
      // Servicio: sin recibo, sin horas, sin planilla (el servidor también lo fuerza)
      if (form.tipo === "servicio") { form.registracion = "negro"; form._regCambio = null; form.enAsistencia = 0; form.negroPct = null; }
      else evaluarCambioSit();
      renderEmpleados();
    };

    // Copia: desde qué mes cobra (re-arma su historial de sueldo desde ese mes)
    const cambioCopia = () => {
      const anio = +q("f_copiaAnio").value;
      if (!(anio >= 2000 && anio <= 2100)) return;
      fijarInicioCopia({ anio, mes: +q("f_copiaMes").value });
      renderEmpleados();
    };
    if (q("f_copiaMes")) q("f_copiaMes").onchange = cambioCopia;
    if (q("f_copiaAnio")) q("f_copiaAnio").onchange = cambioCopia;

    /* ---- Plus: cualquier cambio respecto de lo vigente pide el mes desde el
       que rige. onchange (no oninput), igual que el sueldo: el cartel no
       salta a mitad de tipear. ---- */
    const evalPlus = (desdePct) => {
      const act = plusActualForm(form);
      const v = leerHoras(q("f_plusPct").value);
      if (Number.isNaN(v)) return;                     // en rojo: no se toca nada
      const pct = v == null ? 0 : r2(v);
      let activo = q("f_plusEstado").value === "1";
      // Escribir un % cuando nunca tuvo plus = activarlo (no hace falta tocar el estado)
      if (desdePct && pct > 0 && !activo && !act.hay) activo = true;
      const igual = activo === act.activo && (!activo || Math.abs(pct - act.pct) < 0.005);
      if (igual) { if (form._plusNuevo) { form._plusNuevo = null; renderEmpleados(); } return; }
      const prev = form._plusNuevo, ml = mesLiquidando();
      form._plusNuevo = { pct, activo, anio: prev ? prev.anio : ml.anio, mes: prev ? prev.mes : ml.mes };
      renderEmpleados();
    };
    if (q("f_plusPct")) q("f_plusPct").onchange = () => evalPlus(true);
    if (q("f_plusEstado")) q("f_plusEstado").onchange = () => evalPlus(false);
    if (q("f_plusMes")) q("f_plusMes").onchange = (e) => { form._plusNuevo.mes = +e.target.value; renderEmpleados(); };
    if (q("f_plusAnio")) q("f_plusAnio").onchange = (e) => { const a = +e.target.value; if (a >= 2000 && a <= 2100) { form._plusNuevo.anio = a; renderEmpleados(); } };
    if (q("f_plusCancel")) q("f_plusCancel").onclick = () => { form._plusNuevo = null; renderEmpleados(); };
    c.querySelectorAll("[data-pdel]").forEach(b => b.onclick = () => {
      const lista = (form._plusHist || []).slice().sort(plusOrden);
      const r = lista[+b.dataset.pdel];
      if (!r || !confirm(`¿Quitar "desde ${MESES[r.mes]} ${r.anio}: ${+r.pct > 0 ? fmtPct(r.pct) : "desactivado"}" del historial del plus? Cambia lo que se liquida desde ese mes.`)) return;
      form._plusHist = lista.filter(x => x !== r);
      renderEmpleados();
    });

    /* ---- Sueldo actual: el camino normal para cargar un aumento ----
       Al salir del campo con un monto distinto al vigente, aparece el bloque
       que pide el mes. Se usa onchange/onblur y no oninput a propósito: con
       oninput saltaría el cartel a mitad de tipear ("15" ya es distinto de
       "1.500.000") y sería insoportable. */
    const elSueldo = q("f_sueldoActual");
    if (elSueldo) {
      const evaluar = () => {
        const actual = sueldoActualForm(form);
        const nuevo = leerMonto(elSueldo.value);
        if (nuevo == null) { form._nuevoSueldo = null; renderEmpleados(); return; }
        if (Number.isNaN(nuevo) || nuevo <= 0) return;      // queda en rojo, no se toca nada
        if (Math.abs(nuevo - actual) < 0.005) {
          // Volvió al mismo monto: no hay cambio que fechar
          if (form._nuevoSueldo) { form._nuevoSueldo = null; renderEmpleados(); }
          return;
        }
        // Se propone el mes que se está liquidando (el vencido), que es
        // cuando normalmente se acuerda y se aplica un aumento.
        const ml = mesLiquidando();
        const antes = form._nuevoSueldo;
        form._nuevoSueldo = { monto: nuevo, anio: antes ? antes.anio : ml.anio, mes: antes ? antes.mes : ml.mes };
        renderEmpleados();
      };
      elSueldo.onchange = evaluar;
      elSueldo.onblur = evaluar;
    }
    if (q("f_ncMes"))  q("f_ncMes").onchange  = (e) => { if (form._nuevoSueldo) { form._nuevoSueldo.mes = +e.target.value; renderEmpleados(); } };
    if (q("f_ncAnio")) q("f_ncAnio").onchange = (e) => { if (form._nuevoSueldo) { form._nuevoSueldo.anio = +e.target.value || ANIO; renderEmpleados(); } };
    if (q("f_ncCancel")) q("f_ncCancel").onclick = () => { form._nuevoSueldo = null; renderEmpleados(); };

    // Plegar / desplegar el historial
    if (q("f_histToggle")) q("f_histToggle").onclick = () => { form._histOpen = !form._histOpen; renderEmpleados(); };

    // Estado activo/inactivo: muestra u oculta la fecha de cierre en vivo
    if (q("f_activo")) q("f_activo").onchange = (e) => {
      form.activo = +e.target.value;
      const w = q("f_cierreWrap");
      if (w) w.style.display = form.activo === 0 ? "" : "none";
    };

    // Asistencias: habilitar en planilla + default verde/rojo
    if (q("f_enAsistencia")) q("f_enAsistencia").onchange = (e) => {
      form.enAsistencia = +e.target.value;
      const w = q("f_asistDefWrap");
      if (w) w.style.display = form.enAsistencia ? "" : "none";
    };
    if (q("f_asistDefault")) q("f_asistDefault").onchange = (e) => { form.asistDefault = +e.target.value; };

    // Situación de pago: sin re-render, solo se actualiza la ayuda de abajo
    // En blanco aproximado: se actualiza la ayuda en vivo (sin re-render, no se pierde el foco)
    if (q("f_blancoAprox")) q("f_blancoAprox").oninput = (e) => {
      const v = leerMonto(e.target.value);
      if (Number.isNaN(v)) return;                        // queda en rojo hasta que se entienda
      form.blancoAprox = v > 0 ? v : null;
      const ay = q("f_blancoAyuda"); if (ay) ay.innerHTML = blancoAyudaTexto(form);
    };
    if (q("f_banco")) q("f_banco").onchange = (e) => { form.banco = +e.target.value; };
    if (q("f_cobraAgui")) q("f_cobraAgui").onchange = (e) => { form.cobraAgui = +e.target.value; };
    if (q("f_registracion")) q("f_registracion").onchange = (e) => {
      form.registracion = e.target.value;
      const bw = q("f_blancoWrap");
      if (bw) bw.style.display = (form.registracion === "mixto" || form.registracion === "blanco") ? "" : "none";
      const bk = q("f_bancoWrap");
      if (bk) bk.style.display = (form.registracion === "mixto" || form.registracion === "blanco") ? "" : "none";
      const ay = q("f_blancoAyuda"); if (ay) ay.innerHTML = blancoAyudaTexto(form);
      const box = q("regHint"), txt = q("regHintTxt");
      if (box) box.style.display = form.registracion === "negro" ? "none" : "";
      if (txt) txt.innerHTML = regHintTexto(form.registracion, pctFijoForm(form));
      // Empleado existente: el cambio pide desde qué mes rige (si vuelve a la de antes, no hay cambio)
      evaluarCambioSit();
      // El plus depende de la situación de pago (En blanco no lleva): se redibuja todo
      renderEmpleados();
    };
    // Mixto con % fijo: elegir el modo o cambiar el % también es un cambio con fecha
    if (q("f_mixtoModo")) q("f_mixtoModo").onchange = (e) => {
      if (e.target.value === "pct") form.negroPct = form._ultPct || 50;
      else { form._ultPct = pctFijoForm(form); form.negroPct = null; }
      evaluarCambioSit();
      renderEmpleados();
    };
    if (q("f_negroPct")) {
      const inp = q("f_negroPct");
      const leerPct = () => { const v = leerMonto(inp.value); return v == null || Number.isNaN(v) ? NaN : v; };
      inp.oninput = () => {
        const v = leerPct();
        const ok = v > 0 && v <= 200;
        inp.classList.toggle("in-error", !ok);
        if (!ok) return;
        form.negroPct = r2(v);
        const ay = q("f_pctAyuda"); if (ay) ay.innerHTML = mixtoPctAyuda(form);
      };
      inp.onchange = () => { if (!inp.classList.contains("in-error")) { evaluarCambioSit(); renderEmpleados(); } };
    }
    // Vacaciones: se guardan al momento
    wireVacPanel(c, editId, form._vacTemp || temporadaDe(isoDate(HOY)), renderEmpleados, (p) => { form._vacTemp = p; renderEmpleados(); });
    if (q("f_regMes")) q("f_regMes").onchange = (e) => { form._regCambio.mes = +e.target.value; renderEmpleados(); };
    if (q("f_regAnio")) q("f_regAnio").onchange = (e) => { const a = +e.target.value; if (a >= 2000 && a <= 2100) { form._regCambio.anio = a; renderEmpleados(); } };
    c.querySelectorAll("[data-rdel]").forEach(b => b.onclick = () => {
      const lista = (form._regHist || []).slice().sort(regOrden);
      const r = lista[+b.dataset.rdel];
      if (!r || !confirm(`¿Quitar el cambio a "${sitLabel(r.registracion, r.negroPct)}" desde ${MESES[r.mes]} ${r.anio}? Esos meses vuelven a liquidarse con la situación anterior.`)) return;
      form._regHist = lista.filter(x => x !== r);
      form._regHistTocado = true;
      renderEmpleados();
    });
    if (q("f_fechaCierre")) {
      const h = () => { form.fechaCierre = q("f_fechaCierre").value; };
      q("f_fechaCierre").oninput = h; q("f_fechaCierre").onchange = h;
    }

    /* ---- Historial de sueldos: edición en vivo + % de variación ---- */
    const syncHist = () => {
      if (!form._hist) return;
      // renglones con monto, en orden cronológico (el índice original se conserva)
      const orden = form._hist.map((h, i) => ({ ...h, i })).filter(h => +h.monto > 0)
        .sort((a, b) => (a.anio * 12 + +a.mes) - (b.anio * 12 + +b.mes));
      c.querySelectorAll("[data-hpct]").forEach(s => s.innerHTML = "");
      for (let j = 1; j < orden.length; j++) {
        const el = c.querySelector(`[data-hpct="${orden[j].i}"]`);
        if (el) el.innerHTML = pctBadge(pct(+orden[j].monto, +orden[j - 1].monto)) || `<span class="hist-igual">=</span>`;
      }
      // la ficha refleja el ÚLTIMO acuerdo (alimenta el preview del valor hora)
      if (orden.length) {
        const ult = +orden[orden.length - 1].monto;
        if (form.tipo === "porhora" || form.tipo === "refuerzo") form.valorHora = ult;
        else form.monto = ult;
      }
      /* El campo "Sueldo actual" sigue al último renglón — pero solo si no
         hay un aumento a medio cargar, para no pisarle lo que está tipeando. */
      const act = q("f_sueldoActual");
      if (act && !form._nuevoSueldo) act.value = orden.length ? fmtMonto(+orden[orden.length - 1].monto) : "";
      refrescarPreview();
    };
    c.querySelectorAll("[data-hmes],[data-hanio],[data-hmonto]").forEach(el => {
      const h = () => {
        const i = +(el.dataset.hmes ?? el.dataset.hanio ?? el.dataset.hmonto);
        const row = form._hist && form._hist[i];
        if (!row) return;
        if (el.dataset.hmes != null) row.mes = +el.value;
        else if (el.dataset.hanio != null) row.anio = +el.value || 0;
        else {
          const v = leerMonto(el.value);
          if (Number.isNaN(v)) return;               // en rojo: no se toca el renglón
          row.monto = v == null ? "" : v;
        }
        syncHist();
      };
      el.oninput = h; el.onchange = h;
    });
    c.querySelectorAll("[data-hdel]").forEach(b => b.onclick = () => {
      form._hist.splice(+b.dataset.hdel, 1);
      if (!form._hist.length) { const ml = mesLiquidando(); form._hist.push({ anio: ml.anio, mes: ml.mes, monto: "" }); }
      renderEmpleados();
    });
    if (q("f_addHist")) q("f_addHist").onclick = () => {
      const ml = mesLiquidando();
      form._hist.push({ anio: ml.anio, mes: ml.mes, monto: "" });
      renderEmpleados();
    };
    if (c.querySelector("[data-hmonto]")) syncHist();   // % iniciales

    // Acciones estructurales (re-render)
    if (q("f_addFranja2")) q("f_addFranja2").onclick = () => { form._franja2 = true; renderEmpleados(); };
    if (q("f_quitarFranja2")) q("f_quitarFranja2").onclick = () => { form.horaDesde2 = ""; form.horaHasta2 = ""; form._franja2 = false; renderEmpleados(); };
    if (q("f_quitarHorario")) q("f_quitarHorario").onclick = () => { form.horaDesde=""; form.horaHasta=""; form.horaDesde2=""; form.horaHasta2=""; form.diasSemana=0; form._franja2=false; renderEmpleados(); };
    if (q("f_usarHoras")) q("f_usarHoras").onclick = () => { form.horasPactadas = sugerirHoras(form); renderEmpleados(); };
    q("f_guardar").onclick = conCandado("empleado", guardarEmpleado);
    q("f_cancelar").onclick = q("f_cerrar").onclick = () => { editId = null; form = null; renderEmpleados(); };
  }

  const fichaVacia = () => ({ nombre:"", cargo:"", ingreso:"", tipo:"mensual", monto:0, horasPactadas:0, valorHora:0, horaDesde:"", horaHasta:"", horaDesde2:"", horaHasta2:"", diasSemana:0, activo:1, fechaCierre:"", vigMes: HOY.getMonth(), vigAnio: ANIO, enAsistencia:0, asistDefault:1, registracion:"negro", blancoAprox:null, francosMes:0, banco:0, cobraAgui:1 });
  function nuevoEmpleado() {
    editId = "nuevo";
    form = fichaVacia();
    renderEmpleados();
  }

  /* DUPLICAR: abre "Nuevo empleado" con el TRATO de otro ya cargado. Nada se
     guarda hasta tocar Guardar, y se guarda por el mismo camino que un alta
     común. Se arma campo por campo desde una ficha vacía (NUNCA con un
     {...emp}): si se colara el id del original, el Guardar lo pisaría. */
  const CAMPOS_TRATO = ["cargo", "tipo", "monto", "horasPactadas", "valorHora", "horaDesde", "horaHasta",
    "horaDesde2", "horaHasta2", "diasSemana", "enAsistencia", "asistDefault", "registracion", "francosMes", "banco", "negroPct", "cobraAgui"];
  function duplicarEmpleado(id) {
    const orig = empleados.find(e => e.id === id);
    if (!orig) return;
    editId = "nuevo";
    const f = fichaVacia();
    for (const k of CAMPOS_TRATO) if (orig[k] != null) f[k] = orig[k];
    if (!f.registracion) f.registracion = "negro";
    // Semanal: la base es lo que cobra HOY (incluye los cambios de la Liq. semanal)
    if (f.tipo === "semanal") f.monto = montoSemActual(orig);
    // En blanco aproximado: lo mismo que muestra la ficha del original (su recibo o su aproximado)
    if (f.registracion !== "negro") {
      const comp = composicionFicha(orig);
      f.blancoAprox = comp && comp.blanco > 0 ? comp.blanco : (+orig.blancoAprox > 0 ? +orig.blancoAprox : null);
    }
    f._copiaDe = { id: orig.id, nombre: orig.nombre };
    form = f;
    fijarInicioCopia(mesLiquidando());
    renderEmpleados();
    const panel = content().querySelector(".form-panel");
    if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
    const nom = content().querySelector("#f_nombre");
    if (nom) nom.focus({ preventScroll: true });
  }

  /* Desde qué mes TRABAJADO cobra la copia. Arranca en el mes que se está
     liquidando (a mes vencido) y se puede cambiar desde el aviso de arriba.
     El sueldo se copia como regía en ESE mes, más los aumentos posteriores
     del original: mismo trato, desde ese mes en adelante. */
  function fijarInicioCopia(ini) {
    const orig = form._copiaDe && empleados.find(e => e.id === form._copiaDe.id);
    form.vigAnio = ini.anio; form.vigMes = ini.mes;
    form._nuevoSueldo = null;
    // Plus: el que regía ese mes + los cambios posteriores del original
    if (orig) {
      const lp = (plusHist[orig.id] || []).slice().sort(plusOrden);
      const tP = ini.anio * 12 + ini.mes;
      const pIni = plusPctMes(orig, ini.anio, ini.mes);
      form._plusHist = [...(pIni > 0 ? [{ anio: ini.anio, mes: ini.mes, pct: pIni }] : []),
        ...lp.filter(r => r.anio * 12 + r.mes > tP).map(r => ({ anio: +r.anio, mes: +r.mes, pct: +r.pct }))];
      form._plusNuevo = null;
    }
    if (!orig || !tieneHistorial(form.tipo) || form.tipo !== orig.tipo) { form._hist = null; return; }
    const lista = (sueldos[orig.id] || []).filter(s => +s.monto > 0)
      .sort((a, b) => (a.anio * 12 + a.mes) - (b.anio * 12 + b.mes));
    const t = ini.anio * 12 + ini.mes;
    const esHora = form.tipo === "porhora" || form.tipo === "refuerzo";
    // El que regía ese mes; si el original arrancó después, su primer sueldo
    const base = sueldoVigente(orig, ini.anio, ini.mes) ?? (lista[0] ? +lista[0].monto : +(esHora ? orig.valorHora : orig.monto) || 0);
    const hist = base > 0 ? [{ anio: ini.anio, mes: ini.mes, monto: base }] : [];
    for (const s of lista) if (s.anio * 12 + s.mes > t) hist.push({ anio: +s.anio, mes: +s.mes, monto: +s.monto });
    form._hist = hist.length ? hist : null;
    if (hist.length) { if (esHora) form.valorHora = hist[hist.length - 1].monto; else form.monto = hist[hist.length - 1].monto; }
  }

  /* Aviso arriba del formulario de una copia: qué se copió, qué no, y desde
     cuándo cobra — esto último bien a la vista, porque define en qué
     liquidaciones aparece la persona nueva. */
  function copiaAvisoHTML(f) {
    if (!f._copiaDe) return "";
    const desde = f.tipo === "semanal"
      ? `Desde qué mes cobra: abajo, en <b>"Acuerdo vigente desde"</b> (arranca en el mes que se está liquidando).`
      : f.tipo === "libre" ? "" : `<span class="sc-lbl">Cobra desde (mes <b>trabajado</b>):</span>
        <select id="f_copiaMes">${MESES.map((mm, j) => `<option value="${j}"${j === +f.vigMes ? " selected" : ""}>${mm}</option>`).join("")}</select>
        <input type="number" id="f_copiaAnio" value="${f.vigAnio}" min="2000" max="2100">
        <span class="sc-nota">Lo de ${MESES[+f.vigMes]} se paga a principios de ${mesDeCobro(f.vigAnio, f.vigMes)}.
          Los meses anteriores no le cuentan.</span>`;
    return `<div class="copia-aviso">
      <div>📋 Copia del trato de <b>${esc(f._copiaDe.nombre)}</b>. Escribí el <b>nombre</b> y revisá lo que cambie.
        Se copió: tipo, sueldo, plus, horas, horario, francos, situación de pago y planilla.
        <b>No</b> se copian ingreso, recibos, pagos, adelantos ni asistencias.</div>
      ${desde ? `<div class="sc-row" style="margin-top:8px">${desde}</div>` : ""}
    </div>`;
  }
  function editarEmpleado(id) {
    const emp = empleados.find(e => e.id === id);
    editId = id; form = { ...emp };
    if (!form.registracion) form.registracion = "negro";   // fichas viejas
    // Defaults de vigencia para empleados viejos sin definir
    if (form.vigMes == null) form.vigMes = form.ingreso ? new Date(form.ingreso + "T00:00:00").getMonth() : HOY.getMonth();
    if (form.vigAnio == null) form.vigAnio = form.ingreso ? new Date(form.ingreso + "T00:00:00").getFullYear() : ANIO;
    renderEmpleados();
  }
  async function guardarEmpleado() {
    // El aviso de error abre la pestaña donde está el campo
    const falla = (tab, msg) => { if (form._tab !== tab) { form._tab = tab; renderEmpleados(); } toast(msg, true); };
    // Un monto que no se entiende NO se guarda con el último valor bueno a escondidas
    if (content().querySelector(".form-panel .in-error")) {
      falla("acuerdo", "Hay un monto u horas que no se entiende (marcado en rojo). Escribilo así: 600.000 o 600000."); return;
    }
    if (form._acNuevo) { falla("acuerdo", "Hay un cambio de acuerdo sin aplicar: tocá Aplicar o Cancelar."); return; }
    if (!form.nombre.trim()) { falla("datos", "El nombre es obligatorio."); return; }
    {
      const fr = +form.francosMes || 0;
      if (fr < 0 || fr > 62) { falla("acuerdo", "Los francos por mes van de 0 a 62 (son turnos: 1 franco = medio día)."); return; }
      if (Math.abs(fr - Math.round(fr)) > 1e-9) { falla("acuerdo", "Los francos van en turnos enteros: 1 franco = medio día (4,5 hs). Ej.: 8 = 4 días libres."); return; }
    }
    if (+form.activo === 0 && !form.fechaCierre) { falla("datos", "Para dar de baja, cargá la fecha hasta la que se liquidó."); return; }
    // Sin horas no hay valor hora: ni extras, ni feriados, ni faltas se pueden calcular
    if (["mensual", "semanal", "porhora"].includes(form.tipo) && !(+form.horasPactadas > 0)) {
      falla("acuerdo", form.tipo === "semanal" ? "Poné las horas por semana (más de 0): sin eso no hay valor hora." : "Poné las horas por mes (más de 0): sin eso no hay valor hora para extras, feriados ni faltas."); return; }
    if (+form.monto < 0 || +form.horasPactadas < 0 || +form.valorHora < 0) { falla("acuerdo", "Sueldo, horas y valor hora no pueden ser negativos."); return; }
    // Datos sin los que se liquida mal: la fecha de ingreso (proporcional, aguinaldo, vacaciones) y lo que cobra
    if (editId === "nuevo" && form.tipo !== "libre" && !form.ingreso) { falla("datos", "Poné la fecha de ingreso: se usa para el proporcional, el aguinaldo y las vacaciones."); return; }
    if (form.tipo === "semanal" && !(+form.monto > 0)) { falla("acuerdo", "Poné el monto semanal acordado."); return; }
    if (form.ingreso && form.fechaCierre && form.fechaCierre < form.ingreso) { falla("datos", "La fecha de baja es anterior a la de ingreso."); return; }
    {
      // Dos fichas con el mismo nombre se confunden en todas las listas (típico al duplicar)
      const nom = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
      const antes = editId !== "nuevo" ? empleados.find(e => e.id === editId) : null;
      const cambioNombre = !antes || nom(antes.nombre) !== nom(form.nombre);
      const otro = cambioNombre && empleados.find(e => e.id !== editId && nom(e.nombre) === nom(form.nombre));
      if (otro && !confirm(`Ya hay un empleado llamado "${otro.nombre}". ¿Guardar igual con el mismo nombre?`)) return;
    }
    /* Historial del plus: el cambio pendiente (si hay) se integra acá, igual
       que el aumento de sueldo — pisa el renglón de ese mes o agrega uno. */
    const plusFilas = (form._plusHist || []).map(r => ({ anio: +r.anio, mes: +r.mes, pct: +r.pct }));
    {
      const p = form._plusNuevo;
      if (p) {
        if (p.activo && !(p.pct > 0)) { toast("Poné el % del plus (mayor a 0), o elegí Desactivado.", true); return; }
        if (p.pct > 100) { toast("El plus no puede ser más del 100%.", true); return; }
        if (p.anio < 2000 || p.anio > 2100) { toast("Revisá el año desde el que rige el plus.", true); return; }
        const nuevo = { anio: +p.anio, mes: +p.mes, pct: p.activo ? r2(p.pct) : 0 };
        const i = plusFilas.findIndex(r => r.anio === nuevo.anio && r.mes === nuevo.mes);
        if (i >= 0) plusFilas[i] = nuevo; else plusFilas.push(nuevo);
      }
      plusFilas.sort(plusOrden);
    }
    /* Situación de pago con fecha: el cambio pendiente se integra al historial.
       Si no había historial, el primer renglón ("Antes") guarda la de siempre. */
    // Mixto con % fijo: solo Mixto mensual, entre 1 y 200
    if (form.registracion === "mixto" && form.tipo === "mensual" && form.negroPct != null && form.negroPct !== "") {
      if (!(+form.negroPct > 0 && +form.negroPct <= 200)) { toast("El % de la parte en negro tiene que estar entre 1 y 200.", true); return; }
    }
    form.negroPct = pctFijoForm(form);
    let regFilas = null;
    if (editId !== "nuevo" && (form._regCambio || form._regHistTocado)) {
      const antesE = empleados.find(e => e.id === editId);
      regFilas = (form._regHist || []).map(r => ({ anio: +r.anio, mes: +r.mes, registracion: r.registracion, negroPct: +r.negroPct > 0 ? +r.negroPct : null }));
      const p = form._regCambio;
      if (p) {
        if (p.anio < 2000 || p.anio > 2100) { toast("Revisá el año desde el que rige la situación de pago.", true); return; }
        if (!regFilas.length) regFilas.push({ anio: 2000, mes: 0, registracion: antesE.registracion || "negro",
          negroPct: antesE.registracion === "mixto" && antesE.tipo === "mensual" && +antesE.negroPct > 0 ? +antesE.negroPct : null });
        const nuevo = { anio: +p.anio, mes: +p.mes, registracion: form.registracion, negroPct: form.negroPct };
        const i = regFilas.findIndex(r => r.anio === nuevo.anio && r.mes === nuevo.mes);
        if (i >= 0) regFilas[i] = nuevo; else regFilas.push(nuevo);
      }
      regFilas.sort(regOrden);
      // La ficha queda con la situación vigente HOY según el historial
      if (regFilas.length && !form._regCambio) {
        const t = ANIO * 12 + HOY.getMonth();
        let vig = regFilas[0];
        for (const r of regFilas) if (r.anio * 12 + r.mes <= t) vig = r;
        form.registracion = vig.registracion;
        form.negroPct = vig.negroPct;
      }
    }

    /* AVISO DE IMPACTO: tipo, horas pactadas, francos y horario NO tienen fecha,
       así que cambiarlos recalcula meses ya liquidados. Antes de guardar se
       muestra qué meses cambian y en cuánto (no se esconde nada). */
    if (editId !== "nuevo") {
      const antesE = empleados.find(e => e.id === editId);
      const despues = { ...antesE };
      // Con etapas, el tipo, las horas y el monto ya tienen fecha: no tocan lo anterior
      const sinFecha = form._acuerdoHist ? [] : ["tipo", "horasPactadas"];
      for (const kk of [...sinFecha, "francosMes", "horaDesde", "horaHasta", "horaDesde2", "horaHasta2", "diasSemana"]) despues[kk] = form[kk];
      if (form.tipo === "semanal" && !form._acuerdoHist) despues.monto = form.monto;
      const cambios = impactoEnMeses(antesE, despues);
      if (cambios.length) {
        const lin = cambios.slice(0, 8).map(x => `· ${MESES[x.mes]} ${x.anio}: ${x.antes} → ${x.despues}`).join("\n");
        if (!confirm(`Ojo: tipo de acuerdo, horas pactadas, francos y horario no tienen fecha, así que este cambio también recalcula ${cambios.length} mes${cambios.length === 1 ? "" : "es"} ya liquidado${cambios.length === 1 ? "" : "s"} (costo del mes):\n\n${lin}${cambios.length > 8 ? `\n· …y ${cambios.length - 8} más` : ""}\n\nSi esos meses ya están pagados, puede que no quieras cambiarlos. ¿Guardar igual?`)) return;
      }
    }

    const payload = { ...form };
    // Lo que empieza con "_" es estado del formulario, no va a la base
    for (const k of Object.keys(payload)) if (k.startsWith("_")) delete payload[k];
    payload.francosUnidad = "turno";        // el servidor rechaza francos de una pantalla vieja (en días)
    // Un alta NUNCA lleva id: si viajara uno, el servidor pisaría a ese empleado
    if (editId === "nuevo") delete payload.id;
    payload.plusHistorial = plusFilas;

    /* Historial de sueldos: validar y ordenar antes de mandar */
    if (tieneHistorial(form.tipo)) {
      /* El aumento cargado arriba (campo "Sueldo actual") recién se integra
         acá: si ya existe un renglón para ese mes lo pisa, si no agrega uno.
         Así lo que se tipea no reescribe el historial en vivo mientras se
         está a mitad de cargar. */
      const p = form._nuevoSueldo;
      if (p && +p.monto > 0) {
        const i = (form._hist || []).findIndex(h => +h.anio === +p.anio && +h.mes === +p.mes);
        if (i >= 0) form._hist[i].monto = +p.monto;
        else form._hist.push({ anio: +p.anio, mes: +p.mes, monto: +p.monto });
      }
      const filas = [];
      const claves = new Set();
      for (const h of (form._hist || [])) {
        if (h.monto === "" || h.monto == null) continue;          // renglón sin completar: se ignora
        const fila = { anio: +h.anio, mes: +h.mes, monto: +h.monto };
        if (!(fila.monto > 0)) { toast("El monto de un renglón del historial tiene que ser mayor a 0.", true); return; }
        if (fila.anio < 2000 || fila.anio > 2100) { toast("Revisá el año de un renglón del historial.", true); return; }
        const kk = `${fila.anio}-${fila.mes}`;
        if (claves.has(kk)) { toast(`Hay dos cambios desde ${MESES[fila.mes]} ${fila.anio}. Dejá uno solo.`, true); return; }
        claves.add(kk);
        filas.push(fila);
      }
      filas.sort((a, b) => (a.anio * 12 + a.mes) - (b.anio * 12 + b.mes));
      if (form.tipo === "servicio" && !filas.length) { toast("Poné el acuerdo mensual del servicio (lo que se le paga por mes).", true); return; }
      // Sin sueldo cargado la liquidación no puede calcular nada: es obligatorio
      if (!filas.length) { toast(form.tipo === "mensual" ? "Poné el sueldo (en «Sueldo actual»)." : "Poné el valor hora.", true); return; }
      payload.historial = filas;
      // la ficha viaja sincronizada con el último renglón
      if (filas.length) {
        const ult = filas[filas.length - 1].monto;
        if (form.tipo === "porhora" || form.tipo === "refuerzo") payload.valorHora = ult;
        else payload.monto = ult;
        payload.vigAnio = filas[0].anio; payload.vigMes = filas[0].mes;
      }
    }

    if (editId !== "nuevo") payload.id = editId;
    if (regFilas) payload.regHistorial = regFilas;
    if (form._acuerdoHist) { payload.acuerdoHistorial = form._acuerdoHist; payload.acuerdoCambio = form._acCambio; }
    const r = await api("save_empleado", payload);
    if (r.error) {
      const motivos = {
        nombre_vacio: "El nombre es obligatorio.",
        francos_invalidos: "Los francos por mes van en turnos enteros, de 0 a 62 (1 franco = medio día).",
        plus_invalido: "El plus tiene que estar entre 0 y 100%.",
        plus_fecha: "Revisá el mes/año desde el que rige el plus.",
        plus_duplicado: "Hay dos cambios de plus en el mismo mes.",
        reg_fecha: "Revisá el mes/año desde el que rige la situación de pago.",
        reg_invalida: "Hay una situación de pago que no existe.",
        reg_duplicado: "Hay dos cambios de situación de pago en el mismo mes.",
        negro_pct_invalido: "El % de la parte en negro tiene que estar entre 1 y 200.",
        acuerdo_fecha: "Revisá la fecha desde la que rige una etapa del acuerdo.", acuerdo_duplicado: "Hay dos etapas del acuerdo desde el mismo día.",
      };
      toast("No se pudo guardar: " + (motivos[r.error] || r.detalle || r.error), true);
      return;
    }
    editId = null; form = null;
    await cargar(); renderEmpleados();
    toast("Empleado guardado.");
  }
  /* Meses CERRADOS (hasta el que se está liquidando, máx. 3 años atrás) cuyo
     costo cambia entre dos versiones de la ficha. */
  function impactoEnMeses(antes, despues) {
    const out = [];
    const fin = mesLiquidando();
    const fmt = (q) => q.faltaRecibo ? "falta recibo" : ars(q.costo || 0);
    for (let i = 0; i < 36; i++) {
      const d = new Date(fin.anio, fin.mes - i, 1), a = d.getFullYear(), m = d.getMonth();
      const qa = cuadroMes(antes, a, m), qd = cuadroMes(despues, a, m);
      if (!qa.c.cuenta && !qd.c.cuenta) continue;
      if (qa.faltaRecibo !== qd.faltaRecibo || Math.abs((qa.costo || 0) - (qd.costo || 0)) > 1)
        out.push({ anio: a, mes: m, antes: fmt(qa), despues: fmt(qd) });
    }
    return out;
  }

  /* ¿Tiene historia? Cualquier cosa cargada a su nombre o algún mes ya
     liquidado con plata (aunque salga solo del historial de sueldos). */
  function historiaEmpleado(emp) {
    const id = emp.id;
    let registros = 0;
    for (const kk in mov) if (kk.startsWith(id + "-")) registros++;
    for (const kk in movSem) if (kk.startsWith(id + "|")) registros++;
    for (const kk in asist) if (kk.startsWith(id + "|")) registros++;
    registros += pagos.filter(p => p.empId === id).length + turnos.filter(t => t.empId === id).length
               + recibos.filter(r => r.empId === id).length + adelantosReg.filter(a => a.empId === id).length
               + horasExtraReg.filter(x => x.empId === id).length;
    let meses = 0;
    const fin = mesLiquidando();
    for (let i = 0; i < 36; i++) {
      const d = new Date(fin.anio, fin.mes - i, 1);
      const q = cuadroMes(emp, d.getFullYear(), d.getMonth());
      if (!q.faltaRecibo && (q.costo || 0) > 0.5) meses++;
    }
    return { registros, meses, tiene: registros > 0 || meses > 0 };
  }

  /* ELIMINAR es para errores de carga (una ficha sin nada). A alguien con
     historia se lo da de BAJA: si se lo borra, se van con él todos sus pagos,
     recibos y asistencias, y cambian los totales de meses ya pagados. */
  async function eliminarEmpleado(id) {
    const emp = empleados.find(e => e.id === id);
    if (!emp) return;
    const h = historiaEmpleado(emp);
    if (!h.tiene) {
      if (!confirm(`¿Eliminar a ${emp.nombre}? No tiene nada cargado, así que no se pierde nada.`)) return;
      const r = await api("delete_empleado", { id });
      if (r && r.error === "tiene_historia") { abrirEliminarConHistoria(emp, { registros: r.registros || 1, meses: 0 }); return; }
      if (!r || !r.ok) { toast("NO se eliminó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      await cargar(); renderEmpleados();
      toast("Empleado eliminado.");
      return;
    }
    abrirEliminarConHistoria(emp, h);
  }
  function abrirEliminarConHistoria(emp, h) {
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    card.innerHTML = `<h4>${esc(emp.nombre)} tiene historia</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">${h.meses ? `Tiene <b>${h.meses} mes${h.meses === 1 ? "" : "es"} liquidado${h.meses === 1 ? "" : "s"}</b>` : "Tiene datos cargados"}${
        h.registros ? ` y <b>${h.registros} registro${h.registros === 1 ? "" : "s"}</b> (movimientos, pagos, recibos, asistencias o adelantos)` : ""}.
        Si la eliminás, <b>se borra todo eso</b> y cambian los totales de meses que ya pagaste.</p>
      <p class="hist-ayuda" style="margin:0 0 12px">Lo correcto es <b>darla de baja</b>: deja de aparecer desde la fecha que elijas
        y todo lo anterior queda como estaba.</p>
      <div class="modal-actions">
        <button class="btn-primary" id="el_baja">Dar de baja (recomendado)</button>
        <button class="btn-sec btn-danger" id="el_borrar">Eliminar igual</button>
        <button class="btn-sec" id="el_cancelar">Cancelar</button>
      </div>`;
    back.classList.add("show");
    card.querySelector("#el_cancelar").onclick = cerrarModalPago;
    card.querySelector("#el_baja").onclick = () => {
      cerrarModalPago();
      editarEmpleado(emp.id);
      form.activo = 0;
      if (!form.fechaCierre) form.fechaCierre = isoDate(HOY);
      renderEmpleados();
      const el = content().querySelector("#f_fechaCierre");
      if (el) { el.scrollIntoView({ block: "center" }); el.focus(); }
      toast("Revisá la fecha hasta la que se liquidó y tocá Guardar.");
    };
    card.querySelector("#el_borrar").onclick = conCandado("eliminar", async () => {
      const t = prompt(`Esto borra a ${emp.nombre} y TODO su historial, sin vuelta atrás.\nPara confirmar, escribí ELIMINAR:`);
      if ((t || "").trim().toUpperCase() !== "ELIMINAR") { toast("No se eliminó nada."); return; }
      const r = await api("delete_empleado", { id: emp.id, forzar: true });
      if (!r || !r.ok) { toast("NO se eliminó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      cerrarModalPago();
      await cargar(); renderEmpleados();
      toast(`${emp.nombre} eliminado, con todo su historial.`);
    });
  }

  /* ============================================================
     LIQUIDACIÓN MENSUAL
     ============================================================ */
  // Por qué un empleado no liquida en negro este mes. Decirlo concreto evita
  // el clásico "no me habilita nada y no sé por qué".
  function motivoNoAplica(emp, anio, mesN) {
    if (+emp.activo === 0) return emp.fechaCierre ? `liquidado hasta ${emp.fechaCierre}` : "dado de baja";
    if (antesDelInicioMes(emp, anio, mesN) && emp.vigMes != null && emp.vigAnio != null)
      return `acuerdo recién desde ${MESES[emp.vigMes]} ${emp.vigAnio}`;
    return "no aplica";
  }

  /* Las 4 celdas de la derecha: en negro / en blanco / total que cobra / costo real.
     Los dos primeros llevan debajo el % que representan del acuerdo. */
  const GUION = `<span style="color:var(--c-muted)">—</span>`;

  /* Contenido de las 4 celdas derivadas. Se calcula aparte del HTML para que
     el dibujado inicial y el refresco en vivo usen exactamente lo mismo. */
  function contenidoPago(q, emp) {
    const falta = `<span class="badge br">falta recibo</span>`;
    // Sin recibo: la celda de En blanco es un botón para cargarlo a mano ahí mismo
    const faltaBtn = emp
      ? `<button type="button" class="badge br rec-mano" data-recmano="${emp.id}" title="Cargar a mano lo que cobra por recibo este mes">falta recibo · cargar ✎</button>`
      : falta;
    if (q.faltaRecibo) {
      return { negro:  q.reg === "mixto" ? falta : GUION,
               blanco: faltaBtn, cobra: GUION, costo: GUION };
    }
    if (q.sinCargar && !q.blanco) {
      return { negro: GUION, blanco: GUION, cobra: GUION, costo: GUION };
    }
    const pN = pctParte(q, q.negro), pB = pctParte(q, q.blanco);
    // Un recibo cargado A MANO se puede corregir desde acá; el del PDF, en Sueldos en blanco
    const rec = emp && q.b && !q.b.falta ? reciboDe(emp.id, anioL, mes) : null;
    const editar = rec && rec.origen !== "pdf"
      ? ` <button type="button" class="btn-icon rec-edit" data-recmano="${emp.id}" title="Recibo cargado a mano: tocá para corregirlo">✎</button>` : "";
    return {
      negro:  q.reg === "blanco" ? (q.negro > 0 ? ars(q.negro) + `<div class="sub">feriados</div>` : GUION) : q.sinCargar ? GUION : ars(q.negro) + (q.derivado ? pctChip(pN, "neg") : "") + (q.debe ? `<div class="sub adel-neg" title="Los adelantos superan lo que le tocaba en mano este mes">debe ${ars(q.debe)}</div>` : ""),
      blanco: q.blanco ? ars(q.blanco) + editar + pctChip(pB, "bla") + (emp ? medioBlancoHTML(emp, q.reg) : "") + recBaseHTML(q, emp) : GUION,
      // Total que cobra = en mano al cierre + recibo + adelantos ya pagados
      cobra:  ars(q.cobra) + (q.adel ? `<div class="sub">incl. ${ars(q.adel)} de adelantos</div>` : ""),
      costo:  ars(q.costo),
    };
  }

  /* Debajo del recibo de un Mixto, cuando ese recibo trae vacaciones o la
     liquidación final: con qué base se calculó lo que va en mano (✎ la cambia). */
  function recBaseHTML(q, emp) {
    const rb = q.rb;
    if (!emp || !rb || (!rb.motivo && !rb.manual)) return "";
    const txt = rb.manual ? `en mano con base ${ars(rb.neto)} (a mano)`
      : rb.sinBase ? `⚠ ${MOTIVO_REC[rb.motivo]} y no hay recibo anterior: cargá la base`
      : `en mano con base ${ars(rb.neto)} (recibo de ${MESES[rb.de.mes]})`;
    const tip = `El recibo de este mes ${MOTIVO_REC[rb.motivo] || "es especial"} (${ars(rb.real)}): lo que va en mano se calcula con el recibo de un mes común. Tocá para corregir la base (por ejemplo, si este mes hubo aumento).`;
    return `<button type="button" class="link-btn rb-sub${rb.sinBase ? " adel-neg" : ""}" data-recbase="${emp.id}" title="${esc(tip)}">${txt} ✎</button>`;
  }
  // Las celdas SIEMPRE llevan su data-*, aunque muestren "—": así el refresco
  // en vivo las encuentra cuando el mes pasa de vacío a cargado.
  function celdasPagoHTML(q, emp) {
    const t = contenidoPago(q, emp);
    return `<td class="r neto" data-negro>${t.negro}</td>
            <td class="r" data-blanco>${t.blanco}</td>
            <td class="r" data-cobra>${t.cobra}</td>
            <td class="r neto" data-costoreal style="color:var(--c-pri)">${t.costo}</td>`;
  }

  // Celda "Neto a pagar" (cuando nadie cobra en blanco): lo que se le entrega, con el "debe" aparte
  const netoCeldaHTML = (q) => q.c.sinCargar ? GUION : ars(q.negro) + (q.debe ? `<div class="sub adel-neg" title="Los adelantos superan lo que le tocaba en mano este mes">debe ${ars(q.debe)}</div>` : "");

  // Refresca las celdas derivadas de una fila sin redibujar la tabla entera.
  function refrescarPagoFila(tr, emp) {
    const q = cuadroMes(emp, anioL, mes);
    const t = contenidoPago(q, emp);
    const put = (sel, html) => { const el = tr.querySelector(sel); if (el) el.innerHTML = html; };
    put("[data-negro]", t.negro);
    put("[data-blanco]", t.blanco);
    put("[data-cobra]", t.cobra);
    put("[data-costoreal]", t.costo);
    // columnas del acuerdo (valor hora / horas / pago base)
    const c = q.c;
    put("[data-vh]", c.sinCargar || emp.tipo === "servicio" ? GUION : arsExact(c.valorHora));
    put("[data-hs]", c.sinCargar || emp.tipo === "servicio" ? GUION : (c.editable ? c.horasMes : (+c.horasMes).toFixed(1)));
    put("[data-pb]", c.sinCargar ? GUION : ars(c.pagoBase));
    put("[data-neto]", netoCeldaHTML(q));
    put("[data-pluscel]", plusCeldaHTML(c.plus, !c.editable));   // el plus depende del pago base y del recibo
    put("[data-saccel]", sacCeldaHTML(c.sac));                   // el aguinaldo depende del sueldo del mes
    put("[data-fercel]", ferCeldaHTML(emp, c));                  // el feriado depende del valor hora
  }

  function renderLiquidacion() {
    const todas = empleados.map(emp => ({ emp, c: costoMensualEmpleado(emp, anioL, mes), q: cuadroMes(emp, anioL, mes) }));
    // Dado de baja y sin nada este mes (no suma nada): no se ve, salvo con "Ver dados de baja"
    const ocultable = ({ emp, c, q }) => esBaja(emp) && !c.cuenta && !q.faltaRecibo && !(q.negro || q.blanco || q.cobra || q.costo || q.adel);
    const nBajas = todas.filter(ocultable).length;
    const filas = verBajas ? todas : todas.filter(f => !ocultable(f));
    const hayProrr = filas.some(f => !f.c.editable);
    const hayBlanco = filas.some(f => f.q.reg !== "negro");     // la situación de ESE mes
    // Columna Plus: solo si alguien tiene plus vigente este mes (aunque esté apagado)
    const hayPlus = filas.some(f => f.c.cuenta && f.c.plus && f.c.plus.pct);
    const hayAgui = filas.some(f => f.c.cuenta && f.c.sac);   // aguinaldo: solo el mes de una baja
    const hayFer = filas.some(f => f.c.cuenta && f.c.hsFer > 0);   // feriados trabajados (doble, en negro)
    // celdas vacías de Plus / Aguinaldo / Feriados para las filas que no los llevan
    const PC = (hayPlus ? `<td class="c">—</td>` : "") + (hayAgui ? `<td class="c">—</td>` : "") + (hayFer ? `<td class="c">—</td>` : "");
    const NCOLS = (hayBlanco ? 12 : 9) + (hayPlus ? 1 : 0) + (hayAgui ? 1 : 0) + (hayFer ? 1 : 0);
    const ferCelda = (emp, c) => `<td class="c" data-fercel>${ferCeldaHTML(emp, c)}</td>`;

    // Totales del mes, siempre desde el cuadro. Lo que no se puede saber
    // todavía (mixto sin recibo) no se suma: se avisa aparte.
    let totNegro = 0, totBlanco = 0, totCosto = 0, totCobra = 0, totAdel = 0, faltanRecibos = 0;
    for (const { q } of filas) {
      if (q.faltaRecibo) { faltanRecibos++; continue; }
      totNegro  += q.negro  || 0;
      totBlanco += q.blanco || 0;
      totCobra  += q.cobra  || 0;
      totCosto  += q.costo  || 0;
      totAdel   += q.adel   || 0;
    }
    // Pagos a gente suelta: no son de ningún empleado, pero salen del bolsillo
    const sueltosMes = totalSueltosMes(anioL, mes);
    totNegro += sueltosMes; totCosto += sueltosMes; totCobra += sueltosMes;
    const totalMes = totNegro;

    let html = `<div class="page-head">
      <div class="head-nav">
        <h3>Liquidación de sueldos</h3>
        <div class="mes-nav">
          <button class="nav-btn" id="mesPrev" aria-label="Mes anterior"${idxMes(anioL, mes) <= IDX_MIN ? " disabled" : ""}>◀</button>
          <div class="mes-box" title="Se trabaja a mes vencido: lo de ${MESES[mes]} se paga a principios de ${mesDeCobro(anioL, mes)}">
            <div class="l">Mes trabajado</div><div class="d">${MESES[mes]} ${anioL}</div>
            <div class="l" style="margin-top:2px">se paga en ${mesDeCobro(anioL, mes).split(" ")[0]}</div></div>
          <button class="nav-btn" id="mesNext" aria-label="Mes siguiente"${idxMes(anioL, mes) >= IDX_MAX ? " disabled" : ""}>▶</button>
        </div>
        <button class="btn-sec" id="btnCargarSueldos"
          title="Completa el Acuerdo del mes con el sueldo del historial de cada empleado. Solo llena los casilleros vacíos.">⬇ Cargar sueldos</button>
        <button class="btn-primary" id="btnAPagar"
          title="Lista de lo que hay que pagar en efectivo a cada uno al cierre de este mes, para preparar los sobres">💵 A pagar</button>
        ${mesEnCursoOFuturo(anioL, mes) ? "" : cierreDe(anioL, mes)
          ? `<button class="btn-sec" id="btnReabrir" title="Permite volver a modificar este mes (pide un motivo y queda registrado)">🔓 Reabrir mes</button>`
          : `<button class="btn-sec" id="btnCerrarMes" title="Guarda la foto de lo pagado y bloquea el mes">🔒 Cerrar mes</button>`}
      </div></div>`;


    const cierreMes = cierreDe(anioL, mes);
    if (cierreMes) {
      // ¿Los números de hoy siguen siendo los de la foto?
      const viva = armarFoto(anioL, mes), dif = r2(viva.totales.costo - (cierreMes.foto ? cierreMes.foto.totales.costo : 0));
      html += `<div class="banner-cerrado">🔒 <b>${MESES[mes]} ${anioL} está CERRADO</b> desde el ${fechaHoraCorta(cierreMes.cerrado)}. No se puede modificar nada de este mes.
        El Resumen usa la foto del cierre (costo ${ars(cierreMes.foto ? cierreMes.foto.totales.costo : 0)}).${Math.abs(dif) > 1
          ? `<br><b>⚠ Los números de hoy no coinciden con la foto</b> (hoy dan ${ars(viva.totales.costo)}, ${dif > 0 ? "+" : ""}${ars(dif)}): algo de una ficha cambió después del cierre. Si el cambio es correcto, reabrí y volvé a cerrar.` : ""}</div>`;
    }

    if (mesEnCursoOFuturo(anioL, mes)) {
      html += `<div class="banner-warn">${anioL === ANIO && mes === HOY.getMonth()
        ? `<b>${MESES[mes]} todavía está en curso.</b> No se completa ningún monto solo: cargalo cuando cierres el mes. El mes que se está liquidando es <b>${MESES[MES_TRABAJO]} ${ANIO_TRABAJO}</b>.`
        : `<b>${MESES[mes]} todavía no pasó.</b> No se completa ningún monto solo. Podés adelantar datos si querés, pero nada se carga por su cuenta.`}</div>`;
    }

    if (nBajas) html += `<div class="bajas-bar">${bajasBtnHTML(nBajas)}</div>`;
    html += `<div class="tbl-wrap"><table class="tbl"><thead><tr>
      <th>Empleado</th><th class="r">Acuerdo del mes</th><th class="r">Valor hora</th><th class="r">Hs mes</th><th class="r">Pago base</th>
      <th class="c">Hs extra</th><th class="c">Adelantos</th><th class="c">Descuentos</th>${hayPlus ? `<th class="c">Plus</th>` : ""}${hayAgui ? `<th class="c">Aguinaldo</th>` : ""}${hayFer ? `<th class="c" title="Feriados trabajados: sus horas otra vez, siempre en negro">Feriados</th>` : ""}
      <th class="r">${hayBlanco ? "En negro" : "Neto a pagar"}</th>
      ${hayBlanco ? `<th class="r">En blanco</th><th class="r">Total que cobra</th><th class="r">Costo real</th>` : ""}
      </tr></thead><tbody>`;

    for (const { emp, c, q } of filas) {
      // Empleado libre => fila con el total de pagos sueltos del mes
      if (c.libre && c.cuenta) {
        html += `<tr class="ro"><td class="emp-cell"><strong>${esc(emp.nombre)}</strong>
          <div class="sub">Libre · ${esc(emp.cargo)} · ${c.nPagos ? c.nPagos + " pago" + (c.nPagos > 1 ? "s" : "") + " este mes" : "sin pagos este mes"} <span class="tag-prorr">· se carga en Pagos libres</span></div></td>
          <td class="r">—</td><td class="r">—</td><td class="r">—</td><td class="r">—</td>
          <td class="c">—</td><td class="c">—</td><td class="c">—</td>${PC}
          ${hayBlanco ? celdasPagoHTML(q, emp) : `<td class="r neto">${c.nPagos ? ars(c.neto) : "—"}</td>`}</tr>`;
        continue;
      }
      // Empleado inactivo / cerrado / antes del inicio => fila en gris, sin sumar
      if (!c.cuenta) {
        // Sin acuerdo en negro este mes, pero el recibo (si existe) igual cuenta.
        const celdasBl = !hayBlanco
          ? `<td class="r" style="color:var(--c-muted)">—</td>`
          : celdasPagoHTML(q, emp);
        html += `<tr class="ro baja" data-emp="${emp.id}"><td class="emp-cell"><strong>${esc(emp.nombre)}</strong>
          <div class="sub">${tipoMesLabel(emp, anioL, mes)} · ${esc(emp.cargo)} <span class="tag-prorr">· ${esc(motivoNoAplica(emp, anioL, mes))}</span></div></td>
          <td class="r">—</td><td class="r">—</td><td class="r">—</td><td class="r">—</td>
          <td class="c">—</td><td class="c">—</td><td class="c">—</td>${PC}
          ${celdasBl}</tr>`;
        continue;
      }
      const soloBlanco = q.reg === "blanco";
      const esServ = emp.tipo === "servicio";
      const ro = !c.editable;
      const resAsist = resumenAsistencia(emp, new Date(anioL, mes, 1), new Date(anioL, mes + 1, 0));
      // Celda de acuerdo: editable en mensual/porhora; en semanal viene de la semana
      const acuerdoCell = ro
        ? `<span style="color:var(--c-muted)">según semana</span>`
        : c.negroPct != null
        ? `<span class="acuerdo-pct" title="Mixto con % fijo: el total sale del recibo de este mes. En negro = ${fmtPct(c.negroPct)} de lo del recibo.">${
            c.sinCargar ? `<span class="mut">sale del recibo</span>` : `<b>${ars(c.valorMes)}</b>`}</span>
           <div class="sub">recibo + ${fmtPct(c.negroPct)}</div>`
        : `<input class="cell acuerdo in-monto" type="text" inputmode="decimal" data-acuerdo value="${fmtMonto(c.valorMes)}"
             placeholder="sin cargar" style="width:120px;text-align:right">
           <span class="acuerdo-meta" data-pct>${pctBadge(c.variacion)}</span>`;
      const turnoBadge = c.refuerzo
        ? ` <button class="badge bb asist-btn" data-det="t:${emp.id}">${c.nTurnos} turno${c.nTurnos === 1 ? "" : "s"} · ${c.horasMes} hs ${detOpen.has("t:" + emp.id) ? "▴" : "▾"}</button>`
        : "";
      // Proporcional por ingreso/baja: se ve y se puede apagar en este mes
      const propTag = c.prop ? ` <button type="button" class="badge ${c.prop.off ? "bgr" : "bo"} prop-btn" data-prop="${emp.id}"
          title="${c.prop.off ? "Proporcional APAGADO: se paga el mes completo. Tocá para volver a aplicarlo." : `Se paga ${c.prop.dias} de 30 días (${c.prop.motivo}). Tocá para pagar el mes completo (por ejemplo, si ya cargaste el monto proporcional a mano).`}">${
          c.prop.off ? "mes completo · proporcional apagado" : `proporcional ${c.prop.dias}/30 días · ${c.prop.motivo}`}</button>` : "";
      const sinHorasTag = c.sinHoras ? ` <span class="badge br" title="Sin horas por mes en la ficha no hay valor hora: las extras, feriados y faltas no se pueden calcular. Cargalas en su ficha.">sin horas en la ficha</span>` : "";
      const etiqueta = sinHorasTag + (soloBlanco ? `<span class="tag-prorr">· todo en blanco</span>`
                     : q.reg === "mixto" && c.negroPct != null ? `<span class="tag-mixto">· en negro ${fmtPct(c.negroPct)} del recibo</span>`
                     : q.reg === "mixto" ? `<span class="tag-mixto">· acuerdo total: blanco + negro</span>`
                     : esServ     ? `<span class="tag-prorr">· acuerdo fijo${+emp.banco ? " · 🏦 por transferencia" : ""}</span>`
                     : ro         ? `<span class="tag-prorr">· prorrateado</span>` : "")
                     + (c.semanalNeto && c.etapas.length > 1 ? `<span class="tag-prorr" title="Esas semanas se pagaron en la Liq. semanal: en A pagar va solo la parte mensual">· incl. ${ars(c.semanalNeto)} ya pagados por semana</span>` : "");
      html += `<tr class="${ro || soloBlanco ? "ro" : ""}" data-emp="${emp.id}">
        <td class="emp-cell"><strong>${esc(emp.nombre)}</strong><div class="sub">${tipoMesLabel(emp, anioL, mes)} · ${esc(emp.cargo)}${etiqueta}${propTag}${asistBadge(resAsist, "m:" + emp.id)}${turnoBadge}${debeTagHTML(emp, anioL, mes)}</div></td>`;
      if (soloBlanco) {
        // No hay parte en negro: todo sale del recibo (salvo los feriados trabajados, que van en negro)
        html += `<td class="r">—</td><td class="r">—</td><td class="r">—</td><td class="r">—</td>
          <td class="c">—</td><td class="c">—</td><td class="c">—</td>${(hayPlus ? `<td class="c">—</td>` : "") + (hayAgui ? `<td class="c">—</td>` : "")}${hayFer ? ferCelda(emp, c) : ""}`;
      } else {
        html += `<td class="r">${acuerdoCell}</td>
          <td class="r" data-vh>${c.sinCargar || esServ ? GUION : arsExact(c.valorHora)}</td>
          <td class="r" data-hs>${c.sinCargar || esServ ? GUION : (ro ? c.horasMes.toFixed(1) : c.horasMes)}</td>
          <td class="r" data-pb>${c.sinCargar ? GUION : ars(c.pagoBase)}</td>`;
        if (ro) {
          const hx = r2((c.hsExtra || 0) + (c.hsReg || 0));
          html += `<td class="c">${hx ? fmtHoras(hx) : (c.hsReemp ? "" : "—")}${reempSubHTML(c.hsReemp, "ver la Liq. semanal")}</td>
            <td class="c">${c.adelantos ? ars(c.adelantos) : "—"}</td>
            <td class="c">${c.descuentos ? ars(c.descuentos) : "—"}</td>`;
        } else {
          html += `<td class="c">${esServ ? GUION : `<input class="cell sm in-horas" type="text" inputmode="decimal" data-campo="extra" value="${fmtHoras(c.hsExtra)}">${
              hsxCeldaHTML(extraRegMes(emp, anioL, mes), `m|${emp.id}|${anioL}|${mes}`, !cierreDe(anioL, mes))}`}${
              reempSubHTML(c.hsReemp, reempTexto(emp.id, isoDate(new Date(anioL, mes, 1)), isoDate(new Date(anioL, mes + 1, 0))))}</td>
            <td class="c">${adelCeldaHTML(adelRegMes(emp.id, anioL, mes), (mov[k(emp.id, anioL, mes)] || {}).adelantos, `m|${emp.id}|${anioL}|${mes}`)}</td>
            <td class="c"><input class="cell in-monto" type="text" inputmode="decimal" data-campo="descuentos" value="${fmtMonto(c.descuentos)}"></td>`;
        }
        // Plus: casilla del mes (semanal: viene sumado de sus semanas, solo lectura)
        if (hayPlus) html += `<td class="c" data-pluscel>${plusCeldaHTML(c.plus, ro)}</td>`;
        if (hayAgui) html += `<td class="c" data-saccel>${sacCeldaHTML(c.sac)}</td>`;
        if (hayFer) html += ferCelda(emp, c);
      }
      html += `${hayBlanco ? celdasPagoHTML(q, emp) : `<td class="r neto" data-neto>${netoCeldaHTML(q)}</td>`}</tr>`;
      if (resAsist && detOpen.has("m:" + emp.id)) {
        html += filaDetalleHTML(emp, new Date(anioL, mes, 1), new Date(anioL, mes + 1, 0), c.valorHora, NCOLS, c.editable, "m", `${anioL}-${mes}`);
      }
      if (c.refuerzo && detOpen.has("t:" + emp.id)) {
        const lista = turnosDelMes(emp.id, anioL, mes);
        let det = `<tr class="det-row"><td colspan="${NCOLS}">`;
        if (!lista.length) {
          det += `<div class="det-sug ok"><span>Sin turnos registrados este mes.</span></div>`;
        } else {
          det += `<div class="det-dias">` + lista.map(t => {
            const d = new Date(t.fecha + "T00:00:00");
            return `<div class="det-dia" style="min-width:auto;padding:6px 10px">
              <span class="det-f">${["D","L","M","X","J","V","S"][d.getDay()]} ${fmtDia(d)}</span>
              <span style="font-size:11px;font-weight:600">${esc(t.desde)}–${esc(t.hasta)} · ${r2(t.horas)} hs</span>
              <button class="link-danger" data-delturno="${t.id}" style="font-size:10px">Eliminar</button>
            </div>`;
          }).join("") + `</div>
          <div class="det-sug"><span>Total: <b>${c.nTurnos} turno${c.nTurnos === 1 ? "" : "s"} · ${c.horasMes} hs</b> × ${arsExact(c.valorMes)} /h = <b>${ars(c.pagoBase)}</b></span></div>`;
        }
        det += `</td></tr>`;
        html += det;
      }
    }
    // Fila de pagos a gente suelta: para que la plata del pie tenga su explicación
    if (sueltosMes > 0) {
      const nSueltos = pagosSueltosDelMes(anioL, mes).length;
      html += `<tr class="ro"><td class="emp-cell"><strong>Pagos sueltos</strong>
        <div class="sub">Gente circunstancial · ${nSueltos} pago${nSueltos > 1 ? "s" : ""} este mes
        <span class="tag-prorr">· se cargan en Pagos sueltos</span></div></td>
        <td class="r">—</td><td class="r">—</td><td class="r">—</td><td class="r">—</td>
        <td class="c">—</td><td class="c">—</td><td class="c">—</td>${PC}
        <td class="r neto">${ars(sueltosMes)}</td>
        ${hayBlanco ? `<td class="r" style="color:var(--c-muted)">—</td>
          <td class="r">${ars(sueltosMes)}</td>
          <td class="r neto" style="color:var(--c-pri)">${ars(sueltosMes)}</td>` : ""}</tr>`;
    }
    html += `</tbody><tfoot><tr><td colspan="${8 + (hayPlus ? 1 : 0) + (hayAgui ? 1 : 0) + (hayFer ? 1 : 0)}">${hayBlanco ? "Totales" : "Total a pagar al cierre"} — ${MESES[mes]} ${anioL}</td>
      <td class="r" id="totalMes" style="font-size:15px">${ars(totalMes)}</td>
      ${hayBlanco ? `<td class="r" id="totalBlanco">${ars(totBlanco)}</td>
        <td class="r" id="totalCobra">${ars(totCobra)}</td>
        <td class="r" id="totalCosto" style="font-size:15px;color:var(--c-pri)">${ars(totCosto)}</td>` : ""}
      </tr></tfoot></table></div>`;

    const apMes = resumenAPagar(anioL, mes);
    /* Recuadro de cierre: lo que falta pagar NO es lo que cuesta el mes —
       los adelantos ya salieron del bolsillo y son parte del costo. */
    html += `<div class="preview-box" style="margin-top:14px">
      <span title="Lo que hay que preparar en efectivo al cierre (sin semanales ni pagos ya hechos). Detalle en 💵 A pagar">Efectivo a preparar <b id="rsPagar">${ars(apMes.totEfvo)}</b></span>
      ${hayBlanco || apMes.totBanco > 0 ? `<span>Por banco <b id="rsBanco">${ars(apMes.totBanco)}</b></span>` : ""}
      <span>Adelantos ya pagados <b id="rsAdel">${ars(totAdel)}</b></span>
      ${hayBlanco ? `<span>Tus empleados cobran <b id="rsCobra">${ars(totCobra)}</b></span>` : ""}
      <span>${hayBlanco ? "A vos te sale" : "El mes te cuesta"} <b id="rsCosto" style="color:var(--c-pri)">${ars(totCosto)}</b></span>
      ${hayBlanco ? `<span style="color:var(--c-warn);font-weight:600"><span id="rsCargas">${ars(totCosto - totCobra)}</span> son cargas sociales que pagás por fuera</span>` : ""}
    </div>`;
    if (hayBlanco) {
      if (faltanRecibos) {
        html += `<div class="banner-warn">Hay <b>${faltanRecibos}</b> empleado${faltanRecibos > 1 ? "s" : ""} en blanco sin el recibo de ${MESES[mes]} cargado. Hasta que lo cargues, el costo real de ${MESES[mes]} está incompleto. Tocá <b>falta recibo · cargar ✎</b> en su fila para ponerlo a mano, o subí el PDF en <b>Sueldos en blanco</b>.</div>`;
      }
    }

    html += `<p class="note"><b>Todo acá es a mes vencido:</b> esta pantalla liquida lo <b>trabajado en ${MESES[mes]}</b>, que se paga a principios de <b>${mesDeCobro(anioL, mes)}</b>. El <b>Acuerdo del mes</b> se carga mes por mes: lo que escribís queda guardado <b>solo en ${MESES[mes]}</b> y no se copia a los meses siguientes. Si dejás vacío un mes <b>ya cerrado</b>, se usa el sueldo del <b>historial</b> que regía ese mes; el mes en curso y los que vienen <b>no se completan solos</b> — usá <b>⬇ Cargar sueldos</b> para llenarlos con lo acordado. El % al lado compara contra el mes anterior. Las horas extra se pagan al mismo valor hora.${hayPlus ? " El <b>Plus</b> es el % de la ficha sobre el sueldo en negro (sin horas extra, y los adelantos no lo achican); se paga todos los meses: <b>destildalo</b> en el mes que no corresponda y queda guardado." : ""}${hayProrr ? " Los empleados semanales se prorratean por días: su valor se carga en la pestaña Liq. semanal." : ""}${hayBlanco ? " En los empleados <b>Mixtos</b> el <b>Acuerdo del mes</b> es el <b>total pactado</b>: la app toma el neto del recibo como parte en blanco y calcula sola lo que va <b>En negro</b> (acuerdo − recibo). Debajo de cada importe ves qué porcentaje del acuerdo representa. <b>Costo real</b> suma además las cargas sociales que pagás a los organismos." : ""}${faltanRecibos ? ` <b style="color:var(--c-danger)">Hay ${faltanRecibos} empleado${faltanRecibos > 1 ? "s" : ""} sin el recibo del mes cargado: hasta que lo subas no se calcula su parte en mano ni entra en los totales.</b>` : ""}</p>`;
    content().innerHTML = avisoFrancosHTML() + html;
    wireVerBajas();
    // Delegado en la tabla: las celdas de pago se re-dibujan en vivo y el botón con ellas
    const tblLiq = content().querySelector("table.tbl");
    if (tblLiq) tblLiq.addEventListener("click", (e) => {
      const b = e.target.closest("[data-recmano]");
      if (b) abrirReciboMano(+b.dataset.recmano);
      const a = e.target.closest("[data-adel]");
      if (a) abrirListaAdelantos(a.dataset.adel);
      const hx = e.target.closest("[data-hsx]");
      if (hx) abrirHorasExtra(hx.dataset.hsx);
      const dbB = e.target.closest("[data-debe],[data-debedes]");
      if (dbB && !dbB.disabled) {
        const empId = +(dbB.dataset.debe || dbB.dataset.debedes), emp = empleados.find(x => x.id === empId);
        const d = debeAnterior(emp, anioL, mes), key = k(empId, anioL, mes), per = `${anioL}-${mes}`;
        if (!d) return;
        (async () => {
          const desc = +((mov[key] || {}).descuentos || 0);
          if (dbB.dataset.debe) {
            const ok = confirm(`${emp.nombre}: en ${MESES[d.mes]} recibió en adelantos ${ars(d.monto)} más de lo que le tocaba en mano.\n\n`
              + `Aceptar = descontarlos de ${MESES[mes]} (se suman a Descuentos).\nCancelar = no descontarlos (queda anotado).`);
            mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), ...(ok ? { descuentos: r2(desc + d.monto) } : {}) };
            if (ok) guardarMov(empId, anioL, mes, ["descuentos"]);
            await saveSug("m", empId, per, "debe", ok ? { cant: 0, n: 0, monto: d.monto, descartado: 0 } : { cant: 0, n: 0, monto: 0, descartado: 1 });
            toast(ok ? `Descontado: ${ars(d.monto)} del debe de ${MESES[d.mes]}.` : "Anotado: no se descuenta.");
          } else {
            if (d.st && !d.st.descartado) {             // deshacer: se saca de Descuentos lo que se había sumado
              if (!confirm(`¿Deshacer el descuento del debe de ${MESES[d.mes]} (${ars(d.st.monto)})?`)) return;
              mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), descuentos: r2(Math.max(0, desc - (+d.st.monto || 0))) };
              guardarMov(empId, anioL, mes, ["descuentos"]);
            }
            await delSug("m", empId, per, "debe");
          }
          renderLiquidacion();
        })();
        return;
      }
      const rbB = e.target.closest("[data-recbase]");
      if (rbB) {
        const empId = +rbB.dataset.recbase, emp = empleados.find(x => x.id === empId), key = k(empId, anioL, mes);
        const rb = reciboBase(emp, anioL, mes);
        const auto = (() => { const g = mov[key] && mov[key].recBase; if (mov[key]) delete mov[key].recBase; const x = reciboBase(emp, anioL, mes); if (mov[key] && g != null) mov[key].recBase = g; return x; })();
        const txt = prompt(`${emp.nombre} — ${MESES[mes]} ${anioL}\n\nEl recibo de este mes ${MOTIVO_REC[rb.motivo] || "es especial"} (${ars(rb.real)}).\n`
          + `¿Cuál sería su neto de un mes COMÚN (sin vacaciones ni liquidación final)? Con eso se calcula lo que va en mano.\n\n`
          + `Vacío = automático${auto && auto.auto ? ` (recibo de ${MESES[auto.de.mes]}: ${ars(auto.neto)})` : ""}.`, rb.manual ? fmtMonto(rb.neto) : "");
        if (txt === null) return;
        const v = txt.trim() === "" ? null : leerMonto(txt);
        if (v != null && (Number.isNaN(v) || v < 0)) { toast("No se entiende el monto: escribilo así 600.000", true); return; }
        mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), recBase: v };
        guardarMov(empId, anioL, mes, ["recBase"]);
        renderLiquidacion();
        return;
      }
      const pr = e.target.closest("[data-prop]");
      if (pr) {
        const empId = +pr.dataset.prop, key = k(empId, anioL, mes);
        mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), propOff: +((mov[key] || {}).propOff) ? 0 : 1 };
        guardarMov(empId, anioL, mes, ["propOff"]);          // primero asegurar la plata
        renderLiquidacion();
      }
    });
    if (tblLiq) tblLiq.addEventListener("change", (e) => {
      if (e.target.matches("input[data-plus]")) onPlusMensualToggle(e.target);
      if (e.target.matches("input[data-sac]")) {
        const tr = e.target.closest("tr"), empId = +tr.dataset.emp, key = k(empId, anioL, mes);
        mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), sacOff: e.target.checked ? 0 : 1 };
        guardarMov(empId, anioL, mes, ["sacOff"]);          // primero asegurar la plata
        refrescarPagoFila(tr, empleados.find(x => x.id === empId));
        recalcTotalMensual();
      }
    });

    const mesPrev = document.getElementById("mesPrev"), mesNext = document.getElementById("mesNext");
    const irMes = (paso) => { const d = moverMes(anioL, mes, paso); if (idxMes(d.anio, d.mes) < IDX_MIN || idxMes(d.anio, d.mes) > IDX_MAX) return;
      anioL = d.anio; mes = d.mes; renderLiquidacion(); };
    if (mesPrev) mesPrev.onclick = () => irMes(-1);
    if (mesNext) mesNext.onclick = () => irMes(1);
    const bcs = document.getElementById("btnCargarSueldos");
    if (bcs) bcs.onclick = cargarSueldosDelMes;
    const bap = document.getElementById("btnAPagar");
    if (bap) bap.onclick = abrirAPagar;
    const bcm = document.getElementById("btnCerrarMes");
    if (bcm) bcm.onclick = abrirCerrarMes;
    const bra = document.getElementById("btnReabrir");
    if (bra) bra.onclick = reabrirMes;
    // Mes cerrado: todo lo que modifica queda deshabilitado (el servidor igual lo rechaza)
    if (cierreDe(anioL, mes)) {
      if (bcs) bcs.disabled = true;
      content().querySelectorAll("table.tbl input, table.tbl button:not([data-adel]):not([data-hsx]):not([data-det]):not(.asist-btn)").forEach(el => { el.disabled = true; });
    }

    content().querySelectorAll("tr[data-emp] input.cell").forEach(inp => {
      inp.oninput = () => onMovMensualInput(inp);
    });
    content().querySelectorAll("tr[data-emp] input.acuerdo").forEach(inp => {
      inp.oninput = () => onAcuerdoMensualInput(inp);
    });

    content().querySelectorAll("[data-delturno]").forEach(b => {
      b.onclick = async () => {
        const id = +b.dataset.delturno;
        if (!confirm("¿Eliminar este turno registrado?")) return;
        const r = await api("delete_turno_refuerzo", { id });
        if (!r || r.error) { toast("NO se eliminó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
        turnos = turnos.filter(t => t.id !== id);
        renderLiquidacion();
        toast("Turno eliminado.");
      };
    });

    wireDetalles(renderLiquidacion, {
      scope: "m", periodo: `${anioL}-${mes}`,
      getMov: (empId) => mov[k(empId, anioL, mes)] || { extra:0, adelantos:0, descuentos:0 },
      setMov: async (empId, patch) => {
        const key = k(empId, anioL, mes);
        const antes = mov[key];
        mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), ...patch };
        const r = await api("save_mov", { empId, anio: anioL, mes, campos: Object.fromEntries(Object.keys(patch).map(c => [c, mov[key][c]])) });
        if (!r || r.error) {                              // no se guardó: se vuelve atrás y NO se marca aplicada
          if (antes === undefined) delete mov[key]; else mov[key] = antes;
          toast("NO se guardó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true);
          throw new Error("no_guardado");
        }
      },
    });
  }

  /* Botón "Cargar sueldos": completa el Acuerdo del mes de cada empleado con
     el sueldo del historial que rige ese mes. Reglas de seguridad:
       - SOLO llena casilleros vacíos: lo tipeado a mano nunca se pisa
       - solo empleados que liquidan ese mes (activos, dentro de vigencia)
       - muestra la lista completa y pide confirmación antes de escribir */
  async function cargarSueldosDelMes() {
    const cands = [];
    for (const emp of empleados) {
      if (emp.tipo === "libre" || !etapasMes(emp, anioL, mes).some(p => p.tipo !== "semanal")) continue;
      if (!empCuentaMes(emp, anioL, mes) || antesDelInicioMes(emp, anioL, mes)) continue;
      if (negroPctMes(emp, anioL, mes) != null) continue;           // Mixto con % fijo: el total sale del recibo
      const rec = mov[k(emp.id, anioL, mes)];
      if (rec && rec.valor != null && rec.valor !== "") continue;    // ya tiene monto puesto
      const s = sueldoVigente(etapasMes(emp, anioL, mes).find(p => p.tipo !== "semanal").emp, anioL, mes);   // el historial de ESA etapa
      if (s == null || s <= 0) continue;                             // sin historial para ese mes
      cands.push({ emp, s });
    }
    if (!cands.length) {
      toast(`Nada para cargar en ${MESES[mes]}: los sueldos ya están puestos o no hay acuerdos en el historial.`);
      return;
    }
    const lineas = cands.map(c => `· ${c.emp.nombre}: ${ars(c.s)}`).join("\n");
    if (!confirm(`Se va a cargar el sueldo acordado de ${MESES[mes]} ${anioL} para:\n\n${lineas}\n\n¿Confirmás?`)) return;
    for (const cnd of cands) {
      const key = k(cnd.emp.id, anioL, mes);
      mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), valor: cnd.s };
      const r = await api("save_mov", { empId: cnd.emp.id, anio: anioL, mes, campos: { valor: cnd.s } });
      if (!r || r.error) { toast(`No se pudo guardar el sueldo de ${cnd.emp.nombre}.`, true); break; }
    }
    renderLiquidacion();
    toast(`Sueldos cargados: ${cands.length}.`);
  }

  function onAcuerdoMensualInput(inp) {
    const tr = inp.closest("tr");
    const empId = +tr.dataset.emp;
    const emp = empleados.find(e => e.id === empId);
    const key = k(empId, anioL, mes);
    const v = leerMonto(inp.value);             // null = vacío (sin cargar)
    if (Number.isNaN(v) || (v != null && v < 0)) return;   // en rojo: no se guarda
    mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), valor: v };
    guardarMov(empId, anioL, mes, ["valor"]);               // primero asegurar la plata
    const c = costoMensualEmpleado(emp, anioL, mes);
    const pe = tr.querySelector("[data-pct]"); if (pe) pe.innerHTML = pctBadge(c.variacion);
    refrescarPagoFila(tr, emp);                 // valor hora, horas, pago base, neto y columnas de pago
    recalcTotalMensual();
  }

  // Recalcula el pie de la tabla sin volver a dibujarla (no se pierde el foco).
  function recalcTotalMensual() {
    let negro = 0, blanco = 0, costo = 0, cobra = 0, adel = 0;
    for (const emp of empleados) {
      const q = cuadroMes(emp, anioL, mes);
      if (q.faltaRecibo) continue;
      negro  += q.negro  || 0;
      blanco += q.blanco || 0;
      cobra  += q.cobra  || 0;
      costo  += q.costo  || 0;
      adel   += q.adel   || 0;
    }
    const sueltos = totalSueltosMes(anioL, mes);
    negro += sueltos; costo += sueltos; cobra += sueltos;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = ars(v); };
    set("totalMes", negro);
    set("totalBlanco", blanco);
    set("totalCobra", cobra);
    set("totalCosto", costo);
    // caja de resumen bajo la tabla
    const ap = resumenAPagar(anioL, mes);
    set("rsPagar", ap.totEfvo);
    set("rsBanco", ap.totBanco);
    set("rsAdel", adel);
    set("rsCobra", cobra);
    set("rsCosto", costo);
    set("rsCargas", costo - cobra);
  }

  const debouncers = {};
  function debounce(key, fn, ms) {
    if (debouncers[key]) clearTimeout(debouncers[key].t);
    const d = { fn, t: setTimeout(() => { delete debouncers[key]; fn(); }, ms || 450) };
    debouncers[key] = d;
  }
  /* Lo que está esperando para guardarse (lo tipeado hace menos de medio
     segundo) se guarda YA. Lo usa el cierre de mes antes de sacar la foto. */
  async function guardarPendientes() {
    const lista = Object.entries(debouncers);
    for (const [key, d] of lista) { clearTimeout(d.t); delete debouncers[key]; await d.fn(); }
    await Promise.allSettled([...enVuelo]);           // y los que ya estaban viajando
    if ([...movCampos.values()].some(s => s.size)) throw new Error("hay cambios que no se pudieron guardar (revisá la conexión)");
  }
  const enVuelo = new Set();                           // guardados que salieron y todavía no volvieron
  /* Campos de cada fila que cambiaron y todavía no viajaron: se mandan SOLO
     esos, así dos personas que tocan la misma fila no se pisan. */
  const movCampos = new Map();

  /* ============================================================
     GUARDADO DE MOVIMIENTOS — dos reglas, las dos aprendidas a los golpes:

     1. El guardado se agenda ANTES de refrescar la pantalla. Si algo del
        dibujado falla, la plata ya quedó guardada igual. Al revés, un error
        de pantalla se comía el guardado sin que nadie se enterara.
     2. Se mira la respuesta del servidor. Decir "Guardado." sin fijarse es
        peor que no decir nada: mostrás que se guardó algo que se perdió.
     ============================================================ */
  /* Valor de un casillero de movimiento: "extra" son HORAS, el resto PLATA.
     Vacío = 0. NaN = no se entiende (el casillero queda en rojo). */
  function valorCampoMov(inp) {
    const v = inp.dataset.campo === "extra" ? leerHoras(inp.value) : leerMonto(inp.value);
    return v == null ? 0 : (v < 0 ? NaN : v);        // negativo = no se entiende (no se guarda)
  }

  function guardarMov(empId, anio, mesN, campos) {
    const key = k(empId, anio, mesN);
    const set = movCampos.get(key) || new Set();
    for (const c of (campos || [])) set.add(c);
    movCampos.set(key, set);
    debounce("mov-" + key, async () => {
      const cs = [...(movCampos.get(key) || [])];
      movCampos.delete(key);
      if (!cs.length) return;
      // Si no se pudo guardar (sin conexión, error), esos campos vuelven a quedar pendientes
      const devolver = () => { const s2 = movCampos.get(key) || new Set(); cs.forEach(c => s2.add(c)); movCampos.set(key, s2); };
      let r;
      const vuelo = api("save_mov", { empId, anio, mes: mesN, campos: Object.fromEntries(cs.map(c => [c, (mov[key] || {})[c] ?? null])) });
      enVuelo.add(vuelo);
      try { r = await vuelo; } catch (e) { r = null; } finally { enVuelo.delete(vuelo); }
      if ((!r || r.error) && !(r && r.error === "mes_cerrado")) devolver();
      if (!r || r.error) {
        toast("NO se guardó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true);
        // Mes cerrado: lo de la pantalla no quedó guardado → se vuelve a lo que hay en el servidor
        if (r && r.error === "mes_cerrado") { await cargar(); render(); }
        return;
      }
      toast("Guardado.");
    });
  }
  // Prende/apaga el plus de ESTE mes. Por defecto se paga; el apagado queda guardado.
  function onPlusMensualToggle(chk) {
    const tr = chk.closest("tr");
    const empId = +tr.dataset.emp;
    const emp = empleados.find(e => e.id === empId);
    const key = k(empId, anioL, mes);
    mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), plusOff: chk.checked ? 0 : 1 };
    guardarMov(empId, anioL, mes, ["plusOff"]);               // primero asegurar la plata
    refrescarPagoFila(tr, emp);
    recalcTotalMensual();
  }

  function onMovMensualInput(inp) {
    const tr = inp.closest("tr");
    const empId = +tr.dataset.emp;
    const emp = empleados.find(e => e.id === empId);
    const campo = inp.dataset.campo;
    const key = k(empId, anioL, mes);
    const v = valorCampoMov(inp);
    if (Number.isNaN(v)) return;                // en rojo: no se guarda algo que no se entiende
    mov[key] = { extra:0, adelantos:0, descuentos:0, ...(mov[key] || {}), [campo]: v };
    guardarMov(empId, anioL, mes, [campo]);               // primero asegurar la plata
    refrescarPagoFila(tr, emp);
    recalcTotalMensual();
  }

  /* ============================================================
     LIQUIDACIÓN SEMANAL
     ============================================================ */
  // Estado de pago de una semana (cuántos semanales activos están pagados)
  function estadoSemana(lunes) {
    const sem = empleados.map(e => empSemana(e, lunes)).filter(e => e && aplicaSemana(e, lunes));
    const pagadas = sem.filter(e => pagadaSem(lunes, movSem[ks(e.id, isoDate(lunes))])).length;
    return { total: sem.length, pagadas };
  }

  // Panel calendario: lista las semanas del mes elegido para seleccionarlas
  function calendarioSemanasHTML() {
    const semanas = semanasDelMes(calAnio, calMes);
    const selISO = isoDate(getLunes(anclaSem));
    let h = `<div class="cal-panel">
      <div class="cal-head">
        <button class="nav-btn" id="calPrev" aria-label="Mes anterior"${idxMes(calAnio, calMes) <= IDX_MIN ? " disabled" : ""}>◀</button>
        <div class="cal-title">${MESES[calMes]} ${calAnio}</div>
        <button class="nav-btn" id="calNext" aria-label="Mes siguiente"${idxMes(calAnio, calMes) >= IDX_MAX ? " disabled" : ""}>▶</button>
      </div>
      <div class="cal-weeks">`;
    if (semanas.length === 0) {
      h += `<div class="empty-state" style="grid-column:1/-1;border:0">Sin semanas laborales en este mes.</div>`;
    }
    for (const s of semanas) {
      const lunes = s.lunes, sab = addDias(lunes, 5), iso = isoDate(lunes);
      const est = estadoSemana(lunes);
      const cls = est.total === 0 ? "g" : (est.pagadas === est.total ? "ok" : (est.pagadas > 0 ? "part" : "g"));
      const sel = iso === selISO ? " sel" : "";
      const status = est.total ? `${est.pagadas}/${est.total} pagadas` : "sin semanales";
      h += `<button class="cal-week${sel}" data-iso="${iso}">
        <span class="cal-dot ${cls}"></span>
        <span class="cal-range">${fmtDia(lunes)} → ${fmtDia(sab)}</span>
        <span class="cal-status">${status}</span>
      </button>`;
    }
    h += `</div></div>`;
    return h;
  }

  function renderSemanal() {
    const lunes = getLunes(anclaSem);
    const sabado = addDias(lunes, 5);
    const lunesISO = isoDate(lunes);
    const semanales = empleados.map(e => empSemana(e, lunes)).filter(Boolean);
    const cruzaMes = lunes.getMonth() !== sabado.getMonth();

    // Etiqueta de mes (y año) de la semana visible
    const mA = MESES[lunes.getMonth()], mB = MESES[sabado.getMonth()];
    const yA = lunes.getFullYear(), yB = sabado.getFullYear();
    const mesLabel = (mA === mB && yA === yB) ? `${mA} ${yB}`
      : (yA === yB ? `${mA} / ${mB} ${yB}` : `${mA} ${yA} / ${mB} ${yB}`);

    let html = `<div class="page-head">
      <div class="head-nav">
        <h3>Liquidación semanal</h3>
        <div class="mes-nav sem-nav">
          <button class="nav-btn" id="semPrev" aria-label="Semana anterior">◀</button>
          <div class="week-box">
            <div class="l">${mesLabel}</div>
            <div class="d">lun ${fmtDia(lunes)} → sáb ${fmtDia(sabado)}</div>
          </div>
          <button class="nav-btn" id="semNext" aria-label="Semana siguiente">▶</button>
        </div>
        <button class="btn-sec" id="calToggle">📅 ${calOpen ? "Ocultar" : "Elegir"} semana</button>
      </div>
      ${nivel("planilla") < 1 ? "" : `<div class="toolbar"><a class="btn-sec btn-ext" href="/sueldos?planilla=1" target="_top"
         title="Abre la planilla de asistencias en otra pestaña, sin salir de la liquidación">👥 Planilla de asistencias <span class="ext-ico">↗</span></a></div>`}
    </div>`;

    if (calOpen) html += calendarioSemanasHTML();


    if (cruzaMes) html += `<div class="banner-warn">Esta semana cruza el cambio de mes y se liquida completa una sola vez.</div>`;
    const semCerrada = semanaCerrada(lunes);
    if (semCerrada) html += `<div class="banner-cerrado">🔒 Esta semana cae en un <b>mes cerrado</b>: no se puede modificar. Para cambiarla, reabrí el mes en la Liq. mensual.</div>`;

    if (semanales.length === 0) {
      html += `<div class="empty-state">No hay empleados con acuerdo semanal. Cargá uno desde <b>Empleados</b> y aparecerá acá automáticamente.</div>`;
      content().innerHTML = html;
      wireSemNav(lunes);
      wireCalendario();
      return;
    }

    const todas = semanales.map(emp => {
      const aplica = aplicaSemana(emp, lunes);
      return { emp, cuenta: aplica, pagado: pagadaSem(lunes, movSem[ks(emp.id, lunesISO)]) };
    });
    // Dado de baja y esta semana no le toca: no se ve, salvo con "Ver dados de baja"
    const nBajas = todas.filter(f => !f.cuenta && esBaja(f.emp)).length;
    const filas = verBajas ? todas : todas.filter(f => f.cuenta || !esBaja(f.emp));
    if (nBajas) html += `<div class="bajas-bar">${bajasBtnHTML(nBajas)}</div>`;
    const hayPlus = filas.some(f => f.cuenta && vistaFilaSem(f.emp, lunesISO).plus.pct);
    const NCS = hayPlus ? 9 : 8;

    html += `<div class="tbl-wrap sem-wrap"><table class="tbl tbl-sem"><thead><tr>
      <th>Empleado</th><th class="c">Pagada</th><th class="r">Monto semana</th>
      <th class="c">Hs extra</th><th class="c">Adelantos</th><th class="c">Descuentos</th>${hayPlus ? `<th class="c">Plus</th>` : ""}
      <th class="r">Neto semana</th><th class="c">Guardar</th>
      </tr></thead><tbody>`;
    for (const f of filas) {
      if (!f.cuenta) {
        html += `<tr class="ro baja"><td class="emp-cell"><strong>${esc(f.emp.nombre)}</strong>
          <div class="sub">${esc(f.emp.cargo)} <span class="tag-prorr">· no aplica esta semana</span></div></td>
          <td class="c">—</td><td class="r">—</td><td class="c">—</td><td class="c">—</td><td class="c">—</td>${hayPlus ? `<td class="c">—</td>` : ""}<td class="r">—</td><td></td></tr>`;
        continue;
      }
      // La ventana de asistencia de la semana llega hasta el DOMINGO: un
      // domingo trabajado suma sus horas a esta misma semana.
      const resAsist = resumenAsistencia(f.emp, lunes, addDias(lunes, 6));
      const v = vistaFilaSem(f.emp, lunesISO);
      const key = ks(f.emp.id, lunesISO);
      const pend = semPend.get(key) || {};
      // Lo que se ve en los casilleros: lo pendiente si hay, si no lo guardado
      const valCampo = (c) => (c in pend ? pend[c] : (movSem[key] || {})[c]);
      const extraV = valCampo("extra"), descV = valCampo("descuentos");
      html += `<tr data-emp="${f.emp.id}" class="${f.pagado ? "" : "nopay"}${semPend.has(key) ? " dirty" : ""}">
        <td class="emp-cell"><strong>${esc(f.emp.nombre)}</strong><button type="button" class="btn-icon mini-pdf" data-pdf="${f.emp.id}" title="Mini PDF: detalle de la semana, día por día">📄</button>
          <div class="sub">${esc(f.emp.cargo)}${asistBadge(resAsist, "s:" + f.emp.id)}</div></td>
        <td class="c"><input type="checkbox" class="chk-pago" data-pagado ${f.pagado ? "checked" : ""} title="Tildada = esta semana ya se pagó (se guarda al tocarla)"></td>
        <td class="r"><input class="cell acuerdo in-monto" type="text" inputmode="decimal" data-monto value="${fmtMonto("valor" in pend ? pend.valor : v.monto)}">
          <div class="sub sem-vh" data-vh>${fmtHoras(v.horas)} hs · ${arsExact(v.vh)}/h <span data-pct>${pctBadge(v.variacion)}</span></div>${
            v.dSem < DIAS_LABORALES ? `<div class="sub adel-neg" title="Entró o se fue a mitad de semana: se paga por los días que le tocan">semana parcial: ${v.dSem} de ${DIAS_LABORALES} días</div>` : ""}</td>
        <td class="c"><input class="cell sm in-horas" type="text" inputmode="decimal" data-campo="extra" value="${+extraV ? fmtHoras(extraV) : ""}" placeholder="0">
          <div class="sub" data-exmon>${v.pagoExtra ? "+ " + ars(v.pagoExtra) : ""}</div>${
            hsxCeldaHTML(extraRegSem(f.emp, lunesISO), `s|${f.emp.id}|${lunesISO}`, !semCerrada)}${reempSubHTML(v.hsReemp, reempTexto(f.emp.id, lunesISO, isoDate(addDias(lunes, 6))))}${
            ferSubHTML(v.hsFer, v.pagoFer, ferTexto(f.emp.id, lunesISO, isoDate(addDias(lunes, 6))))}</td>
        <td class="c">${adelCeldaHTML(adelRegSem(f.emp.id, lunesISO), (movSem[key] || {}).adelantos, `s|${f.emp.id}|${lunesISO}`)}</td>
        <td class="c"><input class="cell in-monto" type="text" inputmode="decimal" data-campo="descuentos" value="${+descV ? fmtMonto(descV) : ""}" placeholder="0"></td>
        ${hayPlus ? `<td class="c" data-pluscel>${plusCeldaHTML(v.plus)}</td>` : ""}
        <td class="r neto" data-neto>${ars(v.neto)}</td>
        <td class="c sem-est" data-est>${estadoFilaSemHTML(key)}</td></tr>`;
      if (resAsist && detOpen.has("s:" + f.emp.id)) {
        html += filaDetalleHTML(f.emp, lunes, addDias(lunes, 6), v.vh, NCS, true, "s", lunesISO);
      }
    }
    html += `</tbody><tfoot><tr><td colspan="${NCS - 2}">Total semana (solo pagadas) · lun ${fmtDia(lunes)} → sáb ${fmtDia(sabado)}</td>
      <td class="r" id="totalSem" style="font-size:16px">${ars(totalSemanaVista(lunes))}</td><td></td></tr></tfoot></table></div>
      <div class="sem-bar" id="semBar" hidden></div>`;
    html += `<p class="note">Escribís las <b>Hs extra</b>, los <b>Descuentos</b> o el <b>Monto semana</b> y tocás <b>Guardar</b> en esa fila (o Enter). La fila queda en naranja hasta que se guarda; <b>Esc</b> deshace lo que no guardaste. Si te vas de la semana con algo sin guardar, te avisa.
      La casilla <b>Pagada</b> se guarda al tocarla. Las semanas ya empezadas vienen pagadas por defecto; el Monto semana se arrastra de la semana anterior.</p>`;

    content().innerHTML = html;
    wireVerBajas();
    wireSemNav(lunes);
    wireCalendario();
    pintarBarraSem();
    if (semCerrada) content().querySelectorAll("table.tbl input, table.tbl button:not([data-adel]):not([data-hsx]):not([data-det]):not(.asist-btn):not([data-pdf])").forEach(el => { el.disabled = true; });

    const tblSem = content().querySelector("table.tbl-sem");
    if (tblSem) {
      // Casilleros: se marcan "sin guardar"; se guardan con el botón de la fila o con Enter
      tblSem.addEventListener("input", (e) => {
        const inp = e.target;
        if (inp.matches("input[data-campo], input[data-monto]")) onCampoSemInput(inp, lunesISO);
      });
      tblSem.addEventListener("keydown", (e) => {
        const inp = e.target;
        if (!inp.matches("input[data-campo], input[data-monto]")) return;
        const empId = +inp.closest("tr").dataset.emp;
        if (e.key === "Enter") { e.preventDefault(); inp.blur(); guardarFilaSem(empId, lunesISO); }
        if (e.key === "Escape") { e.preventDefault(); descartarFilaSem(empId, lunesISO); }
      });
      tblSem.addEventListener("change", (e) => {
        if (e.target.matches("input[data-plus]")) onPlusSemToggle(e.target, lunesISO);
        if (e.target.matches("input.chk-pago")) onPagadoToggle(e.target, lunesISO);
      });
      tblSem.addEventListener("click", (e) => {
        const a = e.target.closest("[data-adel]");
        if (a) { abrirListaAdelantos(a.dataset.adel); return; }
        const hx = e.target.closest("[data-hsx]");
        if (hx) { abrirHorasExtra(hx.dataset.hsx); return; }
        const g = e.target.closest("[data-guardarfila]");
        if (g) guardarFilaSem(+g.closest("tr").dataset.emp, lunesISO);
      });
    }

    // Mini PDF de la semana por empleado
    content().querySelectorAll("[data-pdf]").forEach(b => {
      b.onclick = () => abrirDetalleSemana(+b.dataset.pdf, lunes);
    });

    wireDetalles(renderSemanal, {
      scope: "s", periodo: lunesISO,
      getMov: (empId) => movSem[ks(empId, lunesISO)] || { extra:0, adelantos:0, descuentos:0, pagado:0 },
      setMov: async (empId, patch) => {
        const key = ks(empId, lunesISO);
        const antes = movSem[key];
        movSem[key] = { extra:0, adelantos:0, descuentos:0,
          pagado: pagadaSem(new Date(lunesISO + "T00:00:00"), movSem[key]) ? 1 : 0,
          ...(movSem[key] || {}), ...patch };
        const r = await api("save_mov_sem", { empId, lunes: lunesISO, campos: Object.fromEntries(Object.keys(patch).map(c => [c, movSem[key][c]])) });
        if (!r || r.error) {                              // no se guardó: se vuelve atrás y NO se marca aplicada
          if (antes === undefined) delete movSem[key]; else movSem[key] = antes;
          toast("NO se guardó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true);
          throw new Error("no_guardado");
        }
      },
    });
  }

  /* ============================================================
     LIQ. SEMANAL — GUARDADO POR FILA
     Antes cada casillero se guardaba solo, medio segundo después de dejar
     de tipear. Si en ese medio segundo se cambiaba de semana o se recargaba,
     se perdía, y no había forma de saberlo. Ahora:
       · lo tipeado queda PENDIENTE (fila en naranja, "sin guardar")
       · se guarda con el botón de la fila, con Enter, o con "Guardar todo"
       · recién cuando el servidor dice que sí, pasa a ✓ Guardado
       · si falla, la fila queda en rojo con "Reintentar" (no se pierde)
       · salir de la semana / pantalla / página con pendientes pregunta
     Lo pendiente vive acá aparte: los datos guardados (movSem) no se tocan
     hasta que el servidor confirma, así nunca se muestra como guardado
     algo que no lo está.
     ============================================================ */
  const semPend = new Map();     // "empId|lunesISO" -> { extra?, descuentos?, valor? } sin guardar
  const semEstado = new Map();   // "empId|lunesISO" -> { e: "guardando"|"ok"|"error", hora, msg }

  // Corre una cuenta con lo pendiente aplicado, y deja movSem como estaba
  function conPendienteSem(key, fn) {
    const p = semPend.get(key);
    if (!p) return fn();
    const orig = movSem[key];
    movSem[key] = { extra:0, adelantos:0, descuentos:0, ...(orig || {}), ...p };
    try { return fn(); } finally { if (orig === undefined) delete movSem[key]; else movSem[key] = orig; }
  }
  // Todo lo que muestra una fila (con lo pendiente aplicado): misma cuenta que el mes y el total
  function vistaFilaSem(emp0, lunesISO) {
    const key = ks(emp0.id, lunesISO), lunes = new Date(lunesISO + "T00:00:00");
    const emp = empSemana(emp0, lunes) || emp0;
    return conPendienteSem(key, () => {
      const m = movSem[key];
      const monto = valorBaseSemana(emp, lunes);
      const horas = horasEfectivas(emp, lunes.getFullYear(), lunes.getMonth());
      const vh = horas > 0 ? monto / horas : 0;
      const [rIni, rFin] = tramoEtapa(emp, lunesISO, isoDate(addDias(lunes, 6)));
      const hsReemp = horasReempRango(emp.id, rIni, rFin);
      const hsReg = sumaHoras(extraRegSem(emp, lunesISO));
      const hsFer = horasFerRango(emp.id, rIni, rFin);
      const dSem = diasSemanaEmp(emp, lunes);
      return { monto, horas, vh, hsReemp, hsReg, hsFer, pagoFer: hsFer * vh, pagoExtra: (((m && +m.extra) || 0) + hsReg + hsReemp) * vh, dSem,
               plus: plusDeSemana(emp, lunes, m, monto * dSem / DIAS_LABORALES), variacion: variacionSemana(emp, lunes),
               neto: netoSemanaEmp(emp, m, lunes) };
    });
  }
  function totalSemanaVista(lunes) {
    const lISO = isoDate(lunes);
    return empleados.map(e => empSemana(e, lunes)).filter(Boolean).reduce((s, e) => {
      if (!pagadaSem(lunes, movSem[ks(e.id, lISO)])) return s;
      if (!empCuentaSemana(e, lunes) || antesDelInicioSemana(e, lunes)) return s;
      return s + vistaFilaSem(e, lISO).neto;
    }, 0);
  }
  function estadoFilaSemHTML(key) {
    const st = semEstado.get(key);
    if (st && st.e === "guardando") return `<button type="button" class="btn-fila" disabled>Guardando…</button>`;
    if (semPend.has(key)) {
      const err = st && st.e === "error";
      return `<button type="button" class="btn-fila${err ? " err" : ""}" data-guardarfila title="Guardar esta fila (o Enter)">${err ? "Reintentar" : "Guardar"}</button>
        <div class="sub ${err ? "adel-neg" : "est-pend"}" title="${esc(err ? st.msg || "" : "Escribiste algo que todavía no se guardó")}">${err ? "✗ no se guardó" : "● sin guardar"}</div>`;
    }
    return `<span class="est-ok" title="Lo que ves es lo que está guardado">✓ Guardado</span>${st && st.e === "ok" ? `<div class="sub">${st.hora}</div>` : ""}`;
  }
  // Barra de abajo: cuántas filas faltan guardar, con "Guardar todo"
  function pintarBarraSem() {
    const bar = document.getElementById("semBar");
    if (!bar) return;
    const lunesISO = isoDate(getLunes(anclaSem));
    const pend = [...semPend.keys()].filter(k2 => k2.endsWith("|" + lunesISO));
    bar.hidden = !pend.length;
    if (!pend.length) { bar.innerHTML = ""; return; }
    const nombres = pend.map(k2 => (empleados.find(e => e.id === +k2.split("|")[0]) || {}).nombre || "—");
    bar.innerHTML = `<span>● <b>${pend.length} fila${pend.length === 1 ? "" : "s"} sin guardar</b>: ${esc(nombres.join(", "))}</span>
      <button type="button" class="btn-sec" id="semDescartar">Deshacer</button>
      <button type="button" class="btn-primary" id="semGuardarTodo">Guardar ${pend.length === 1 ? "" : "todo "}(${pend.length})</button>`;
    bar.querySelector("#semGuardarTodo").onclick = async () => {
      let ok = 0;
      for (const k2 of pend) if (await guardarFilaSem(+k2.split("|")[0], lunesISO, true)) ok++;
      toast(ok === pend.length ? `Guardado: ${ok} fila${ok === 1 ? "" : "s"}.` : `Se guardaron ${ok} de ${pend.length}. Revisá las que quedaron en rojo.`, ok !== pend.length);
    };
    bar.querySelector("#semDescartar").onclick = () => {
      if (!confirm(`¿Deshacer lo que no guardaste en ${pend.length} fila${pend.length === 1 ? "" : "s"}? Vuelven a lo que estaba guardado.`)) return;
      for (const k2 of pend) { semPend.delete(k2); semEstado.delete(k2); }
      renderSemanal();
    };
  }
  // Repinta una fila (montos, extra, neto, plus, estado) y el total, sin redibujar la tabla
  function pintarFilaSem(empId, lunesISO) {
    const tr = content().querySelector(`table.tbl-sem tr[data-emp="${empId}"]`);
    const emp = empleados.find(e => e.id === empId);
    if (!tr || !emp) return;
    const key = ks(empId, lunesISO);
    const v = vistaFilaSem(emp, lunesISO);
    const put = (sel, h) => { const el = tr.querySelector(sel); if (el) el.innerHTML = h; };
    put("[data-vh]", `${fmtHoras(v.horas)} hs · ${arsExact(v.vh)}/h <span data-pct>${pctBadge(v.variacion)}</span>`);
    put("[data-exmon]", v.pagoExtra ? "+ " + ars(v.pagoExtra) : "");
    put("[data-pluscel]", plusCeldaHTML(v.plus));
    put("[data-neto]", ars(v.neto));
    put("[data-est]", estadoFilaSemHTML(key));
    tr.classList.toggle("dirty", semPend.has(key));
    tr.classList.toggle("err", (semEstado.get(key) || {}).e === "error" && semPend.has(key));
    const tot = document.getElementById("totalSem");
    if (tot) tot.textContent = ars(totalSemanaVista(new Date(lunesISO + "T00:00:00")));
    pintarBarraSem();
  }

  // Se tipeó en un casillero: queda pendiente (si vuelve a lo guardado, deja de estarlo)
  function onCampoSemInput(inp, lunesISO) {
    const empId = +inp.closest("tr").dataset.emp;
    const key = ks(empId, lunesISO);
    const campo = inp.matches("[data-monto]") ? "valor" : inp.dataset.campo;
    let v;
    if (campo === "valor") { v = leerMonto(inp.value); if (v != null && v < 0) v = NaN; }   // null = vacío: vuelve al arrastre
    else { v = valorCampoMov(inp); }                                              // vacío = 0
    if (Number.isNaN(v)) return;                // en rojo: no se toma algo que no se entiende
    const guardado = movSem[key] || {};
    const igual = campo === "valor"
      ? ((guardado.valor == null || guardado.valor === "") ? v == null : v != null && Math.abs(+guardado.valor - v) < 0.005)
      : Math.abs((+guardado[campo] || 0) - v) < 0.005;
    const p = { ...(semPend.get(key) || {}) };
    if (igual) delete p[campo]; else p[campo] = v;
    if (Object.keys(p).length) semPend.set(key, p); else semPend.delete(key);
    semEstado.delete(key);
    pintarFilaSem(empId, lunesISO);
  }

  // Guarda lo pendiente de una fila. Devuelve true si quedó guardado.
  async function guardarFilaSem(empId, lunesISO, silencioso) {
    const key = ks(empId, lunesISO);
    const p = semPend.get(key);
    if (!p) return true;
    const tr = content().querySelector(`table.tbl-sem tr[data-emp="${empId}"]`);
    if (tr && tr.querySelector("input.in-error")) {
      if (!silencioso) toast("Hay un número que no se entiende (en rojo). Escribilo así: 1,5 hs o 15.000.", true);
      semEstado.set(key, { e: "error", msg: "Hay un número que no se entiende" }); pintarFilaSem(empId, lunesISO);
      return false;
    }
    if ((semEstado.get(key) || {}).e === "guardando") return false;
    const lunes = new Date(lunesISO + "T00:00:00");
    const fila = { extra:0, adelantos:0, descuentos:0, pagado: pagadaSem(lunes, movSem[key]) ? 1 : 0, ...(movSem[key] || {}), ...p };
    semEstado.set(key, { e: "guardando" });
    pintarFilaSem(empId, lunesISO);
    const r = await api("save_mov_sem", { empId, lunes: lunesISO, campos: p });       // solo lo que se cambió
    const emp = empleados.find(e => e.id === empId);
    if (!r || r.error || !r.ok) {
      const msg = (r && (r.detalle || r.error)) || "sin respuesta del servidor";
      semEstado.set(key, { e: "error", msg });
      pintarFilaSem(empId, lunesISO);
      if (!silencioso) toast(`NO se guardó ${emp ? emp.nombre : ""}: ${msg}`, true);
      if (r && r.error === "mes_cerrado") { semPend.delete(key); semEstado.delete(key); await cargar(); render(); }
      return false;
    }
    // Recién ahora es dato guardado
    movSem[key] = fila;
    semPend.delete(key);
    const h = new Date();
    semEstado.set(key, { e: "ok", hora: `${String(h.getHours()).padStart(2, "0")}:${String(h.getMinutes()).padStart(2, "0")}` });
    // Un monto nuevo cambia el arrastre de las semanas siguientes y la variación
    if ("valor" in p) { renderSemanal(); }
    else pintarFilaSem(empId, lunesISO);
    if (!silencioso) {
      const partes = [];
      if ("extra" in p) partes.push(`${fmtHoras(p.extra || 0)} hs extra`);
      if ("descuentos" in p) partes.push(`descuentos ${ars(p.descuentos || 0)}`);
      if ("valor" in p) partes.push(p.valor == null ? "monto: vuelve al de la semana anterior" : `monto ${ars(p.valor)}`);
      toast(`Guardado ${emp ? emp.nombre : ""}: ${partes.join(", ")}.`);
    }
    return true;
  }
  function descartarFilaSem(empId, lunesISO) {
    const key = ks(empId, lunesISO);
    if (!semPend.has(key)) return;
    semPend.delete(key); semEstado.delete(key);
    renderSemanal();
    toast("Se deshizo lo que no estaba guardado en esa fila.");
  }
  /* ¿Se puede salir de la semana / pantalla? Si hay filas sin guardar,
     pregunta. Sí = se descartan. */
  function puedeSalirSemanal() {
    if (!semPend.size) return true;
    const nombres = [...semPend.keys()].map(k2 => (empleados.find(e => e.id === +k2.split("|")[0]) || {}).nombre || "—");
    if (!confirm(`En la Liq. semanal hay ${semPend.size} fila${semPend.size === 1 ? "" : "s"} SIN GUARDAR (${nombres.join(", ")}).\n\nSi salís, eso se pierde. ¿Salir sin guardar?`)) return false;
    semPend.clear(); semEstado.clear();
    return true;
  }
  window.addEventListener("beforeunload", (e) => { if (semPend.size) { e.preventDefault(); e.returnValue = ""; } }); window.__sinGuardar = () => semPend.size > 0;

  function wireSemNav(lunes) {
    const p = document.getElementById("semPrev"), n = document.getElementById("semNext");
    if (p) p.onclick = () => { if (!puedeSalirSemanal()) return; anclaSem = addDias(lunes, -7); renderSemanal(); };
    if (n) n.onclick = () => { if (!puedeSalirSemanal()) return; anclaSem = addDias(lunes, 7); renderSemanal(); };
  }

  function wireCalendario() {
    const t = document.getElementById("calToggle");
    if (t) t.onclick = () => { calOpen = !calOpen; if (calOpen) { calMes = getLunes(anclaSem).getMonth(); calAnio = getLunes(anclaSem).getFullYear(); } renderSemanal(); };
    if (!calOpen) return;
    const p = document.getElementById("calPrev"), n = document.getElementById("calNext");
    const irCal = (paso) => { const d = moverMes(calAnio, calMes, paso); if (idxMes(d.anio, d.mes) < IDX_MIN || idxMes(d.anio, d.mes) > IDX_MAX) return;
      calAnio = d.anio; calMes = d.mes; renderSemanal(); };
    if (p) p.onclick = () => irCal(-1);
    if (n) n.onclick = () => irCal(1);
    content().querySelectorAll(".cal-week").forEach(b => {
      b.onclick = () => { if (!puedeSalirSemanal()) return; anclaSem = new Date(b.dataset.iso + "T00:00:00"); renderSemanal(); };
    });
  }

  /* Neto de una semana. 'm' puede venir SIN CARGAR (undefined): una semana a
     la que nadie le tocó nada es una semana sin extras ni descuentos, no un
     error. Antes reventaba acá y, como el recálculo corre antes de guardar,
     se comía el guardado entero de la pantalla. */
  function netoSemanaEmp(emp0, m, lunes) {
    const emp = empSemana(emp0, lunes) || emp0, mm = m || {};
    const monto = valorBaseSemana(emp, lunes);
    const heS = horasEfectivas(emp, lunes.getFullYear(), lunes.getMonth());
    const vh = heS > 0 ? monto / heS : 0;
    const fSem = diasSemanaEmp(emp, lunes) / DIAS_LABORALES;          // semana parcial: entró o se fue a mitad
    const plus = plusDeSemana(emp, lunes, m, monto * fSem);
    const adel = (mm.adelantos||0) + sumaMontos(adelRegSem(emp.id, isoDate(lunes)));   // a mano + registrados
    const [rIni, rFin] = tramoEtapa(emp, isoDate(lunes), isoDate(addDias(lunes, 6)));
    const hsR = horasReempRango(emp.id, rIni, rFin);                                   // reemplazos de esa semana
    const hsF = horasFerRango(emp.id, rIni, rFin);                                     // feriados trabajados
    const hsX = sumaHoras(extraRegSem(emp, isoDate(lunes)));                       // horas extra registradas
    return monto * fSem + ((mm.extra||0) + hsX + hsR + hsF) * vh + plus.monto - adel - (mm.descuentos||0);
  }
  // Celda de feriados trabajados: plata y horas (de dónde sale, al pasar el mouse)
  function ferCeldaHTML(emp, c) {
    if (!c || !c.cuenta || !(c.hsFer > 0)) return GUION;
    const per = ferTexto(emp.id, isoDate(new Date(anioL, mes, 1)), isoDate(new Date(anioL, mes + 1, 0)));
    return `<span title="${esc(per || "Feriados trabajados")}">${c.ferPend ? `<span class="mut">sin valor hora</span>` : `<b>${ars(c.pagoFer)}</b>`}</span><div class="sub">${fmtHoras(c.hsFer)} hs · doble</div>`;
  }
  // Celda del aguinaldo: casilla para no pagarlo ese mes + monto + de dónde sale
  function sacCeldaHTML(sc) {
    if (!sc) return GUION;
    const monto = sc.off ? `<span class="mut">no se paga</span>` : `<b>${ars(sc.calc)}</b>`;
    const sub = `½ de ${ars(sc.mejor)} (${MESES[sc.mejorMes].slice(0, 3)}) · ${sc.dias}/180 días${sc.porBaja ? " · por baja" : ""}`;
    const aviso = sc.faltan.length ? `<div class="sub adel-neg" title="Esos meses no tienen sueldo o recibo cargado: no se pudieron comparar">sin datos: ${sc.faltan.map(i => MESES[i].slice(0, 3)).join(", ")}</div>` : "";
    return `<label class="plus-cel" title="Aguinaldo de la parte en negro. Destildá si ya lo pagaste por fuera (queda guardado).">
        <input type="checkbox" data-sac${sc.off ? "" : " checked"}> ${monto}</label><div class="sub">${sub}</div>${aviso}`;
  }
  // Celda del plus (semanal y mensual): casilla para apagarlo ese período + el monto
  function plusCeldaHTML(pl, soloLectura) {
    if (!pl || !pl.pct) return GUION;
    if (soloLectura) return `${ars(pl.monto)}<div class="sub">${fmtPct(pl.pct)} · por semana</div>`;
    const monto = pl.pendiente ? `<span class="mut">falta recibo</span>` : pl.off ? `<span class="mut">no se paga</span>` : `<b>${ars(pl.monto)}</b>`;
    const sub = pl.pendiente ? `${fmtPct(pl.pct)} del negro` : `${fmtPct(pl.pct)} de ${ars(pl.base)}`;
    return `<label class="plus-cel" title="Destildá para NO pagar el plus en este período (queda guardado)">
        <input type="checkbox" data-plus${pl.off ? "" : " checked"}> ${monto}</label><div class="sub">${sub}</div>`;
  }
  // Prende/apaga el plus de ESTA semana. Se guarda al tocarlo (solo eso: lo tipeado sigue pendiente).
  async function onPlusSemToggle(chk, lunesISO) {
    const empId = +chk.closest("tr").dataset.emp;
    const r = await guardarCampoSem(empId, lunesISO, { plusOff: chk.checked ? 0 : 1 });
    if (!r) { chk.checked = !chk.checked; return; }
    pintarFilaSem(empId, lunesISO);
    toast(chk.checked ? "Plus de la semana: se paga." : "Plus de la semana: NO se paga.");
  }
  /* Guarda UN dato de la fila al instante (Pagada, plus), sobre lo YA
     guardado: lo tipeado y no guardado no viaja escondido con esto. */
  async function guardarCampoSem(empId, lunesISO, patch) {
    const key = ks(empId, lunesISO);
    const lunes = new Date(lunesISO + "T00:00:00");
    const fila = { extra:0, adelantos:0, descuentos:0, pagado: pagadaSem(lunes, movSem[key]) ? 1 : 0, ...(movSem[key] || {}), ...patch };
    const r = await api("save_mov_sem", { empId, lunes: lunesISO, campos: patch });     // solo ese dato
    if (!r || r.error || !r.ok) {
      toast("NO se guardó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true);
      if (r && r.error === "mes_cerrado") { await cargar(); render(); }
      return false;
    }
    movSem[key] = fila;
    return true;
  }

  async function onPagadoToggle(chk, lunesISO) {
    const tr = chk.closest("tr");
    const empId = +tr.dataset.emp;
    // Destildar una semana con adelantos registrados los deja fuera de todo: se pregunta
    const regS = adelRegSem(empId, lunesISO);
    if (!chk.checked && regS.length && !confirm(`Esta semana tiene ${regS.length} adelanto${regS.length === 1 ? "" : "s"} registrado${regS.length === 1 ? "" : "s"} por ${ars(sumaMontos(regS))}. Si la marcás SIN PAGAR, la semana y esos adelantos no se cuentan en ningún lado. ¿Marcarla sin pagar igual?`)) {
      chk.checked = true; return;
    }
    const marcado = chk.checked;
    chk.disabled = true;
    const ok = await guardarCampoSem(empId, lunesISO, { pagado: marcado ? 1 : 0 });
    chk.disabled = false;
    if (!ok) { chk.checked = !marcado; return; }
    tr.classList.toggle("nopay", !marcado);
    pintarFilaSem(empId, lunesISO);
    toast(marcado ? "Semana marcada como pagada." : "Semana sin pagar (no se contabiliza).");
  }

  /* ============================================================
     PAGOS LIBRES
     ============================================================ */
  let plMes = MES_TRABAJO, plAnio = ANIO_TRABAJO;
  let plModo = "suelto";        // "suelto" = nombre a mano · "emp" = empleado libre cargado

  // Nombres sueltos ya usados, para autocompletar al que vuelve seguido
  function nombresSueltosUsados() {
    const set = new Set();
    for (const p of pagos) if (esPagoSuelto(p) && p.nombre) set.add(p.nombre);
    return [...set].sort();
  }

  function renderPagosLibres() {
    const libres = empleados.filter(e => e.tipo === "libre");
    const libresActivos = libres.filter(e => +e.activo !== 0);
    const hoyISO = isoDate(HOY);

    let html = `<div class="page-head"><h3>Pagos sueltos</h3></div>`;

    /* Dos formas de pagar, un solo formulario:
         "suelto"  -> escribís el nombre, no hace falta dar de alta a nadie
         "emp"     -> elegís un empleado tipo Libre ya cargado          */
    const modoEmp = plModo === "emp" && libresActivos.length > 0;
    html += `<div class="form-panel">
      <h4>Registrar un pago</h4>
      <div class="modo-tabs">
        <button type="button" class="modo-tab${modoEmp ? "" : " act"}" data-modo="suelto">Persona suelta</button>
        <button type="button" class="modo-tab${modoEmp ? " act" : ""}" data-modo="emp"${libresActivos.length ? "" : " disabled title='No hay empleados Libres cargados'"}>Empleado libre</button>
      </div>
      <div class="grid3 end">
        <div class="field"><label>${modoEmp ? "Empleado" : "Nombre de la persona"}</label>
          ${modoEmp
            ? `<select id="pl_emp">${libresActivos.map(e => `<option value="${e.id}">${esc(e.nombre)}${e.cargo ? " · " + esc(e.cargo) : ""}</option>`).join("")}</select>`
            : `<input id="pl_nombre" placeholder="Ej. Martín (ayudó el sábado)" maxlength="160" list="pl_sugeridos">
               <datalist id="pl_sugeridos">${nombresSueltosUsados().map(n => `<option value="${esc(n)}">`).join("")}</datalist>`}
        </div>
        <div class="field"><label>Monto ($)</label><input id="pl_monto" type="text" inputmode="decimal" class="in-monto" placeholder="Ej. 25.000"></div>
        <div class="field"><label>Fecha del pago</label><input id="pl_fecha" type="date" value="${hoyISO}"></div>
      </div>
      <div class="grid3 end" style="margin-top:14px">
        <div class="field" style="grid-column:span 2"><label>Nota (opcional)</label><input id="pl_nota" placeholder="Ej. Pintó la vereda, ayudó en el evento…" maxlength="255"></div>
        <div class="field"><button class="btn-primary" id="pl_guardar" style="width:100%;justify-content:center">+ Registrar pago</button></div>
      </div>
      <p class="note">${modoEmp ? "" : "Para gente de un día no hace falta darla de alta: alcanza con el nombre. "}Se imputa al mes de la <b>fecha del pago</b>.</p>
    </div>`;

    // ---- Historial del mes: empleados libres + personas sueltas ----
    const pref = `${plAnio}-${String(plMes + 1).padStart(2, "0")}-`;
    const delMes = pagos.filter(p => p.fecha.startsWith(pref) &&
      (esPagoSuelto(p) || libres.some(e => e.id === p.empId)));
    const totalMes = delMes.reduce((s, p) => s + p.monto, 0);

    html += `<div class="page-head" style="margin-top:6px"><h3 style="font-size:15px">Historial</h3>
      <div class="toolbar">
        <select id="pl_mes">${MESES.map((m, i) => `<option value="${i}"${i === plMes ? " selected" : ""}>${m}</option>`).join("")}</select>
        <select id="pl_anio">${aniosElegibles().map(a => `<option value="${a}"${a === plAnio ? " selected" : ""}>${a}</option>`).join("")}</select>
      </div></div>`;

    if (!delMes.length) {
      html += `<div class="empty-state">Sin pagos registrados en ${MESES[plMes]} ${plAnio}.</div>`;
    } else {
      html += `<div class="tbl-wrap"><table class="tbl"><thead><tr>
        <th>Fecha</th><th>Persona</th><th>Nota</th><th class="r">Monto</th><th class="c"></th>
        </tr></thead><tbody>`;
      for (const p of delMes) {
        const [yy, mm2, dd] = p.fecha.split("-");
        html += `<tr>
          <td>${dd}/${mm2}/${yy}</td>
          <td><strong>${esc(nombrePago(p))}</strong>${esPagoSuelto(p) ? ` <span class="badge bgr">suelto</span>` : ""}</td>
          <td style="color:var(--c-text-2)">${esc(p.nota || "—")}</td>
          <td class="r neto">${ars(p.monto)}</td>
          <td class="c"><button class="btn-icon" data-delpago="${p.id}" title="Eliminar pago">✕</button></td></tr>`;
      }
      html += `</tbody><tfoot><tr><td colspan="3">Total pagado — ${MESES[plMes]} ${plAnio}</td>
        <td class="r" style="font-size:15px">${ars(totalMes)}</td><td></td></tr></tfoot></table></div>`;
      html += `<p class="note">Estos pagos se suman automáticamente al total de la <b>Liq. mensual</b> de cada mes.</p>`;
    }

    content().innerHTML = html;

    const selMes = document.getElementById("pl_mes");
    if (selMes) selMes.onchange = (e) => { plMes = +e.target.value; renderPagosLibres(); };
    const selAnio = document.getElementById("pl_anio");
    if (selAnio) selAnio.onchange = (e) => { plAnio = +e.target.value; renderPagosLibres(); };
    content().querySelectorAll("[data-modo]").forEach(b => {
      b.onclick = () => { plModo = b.dataset.modo; renderPagosLibres(); };
    });
    const btn = document.getElementById("pl_guardar");
    if (btn) btn.onclick = conCandado("pago", async () => {
      const selEmp = document.getElementById("pl_emp");
      const inpNom = document.getElementById("pl_nombre");
      const empId = selEmp ? +selEmp.value : 0;
      const nombre = inpNom ? inpNom.value.trim() : "";
      const monto = leerMonto(document.getElementById("pl_monto").value);
      if (Number.isNaN(monto)) { toast("No entiendo el monto. Escribilo así: 25.000 o 25000.", true); return; }
      const fecha = document.getElementById("pl_fecha").value;
      const nota = document.getElementById("pl_nota").value.trim();
      if (selEmp && !empId) { toast("Elegí un empleado.", true); return; }
      if (inpNom && !nombre) { toast("Escribí el nombre de la persona.", true); return; }
      if (monto <= 0) { toast("Poné un monto mayor a 0.", true); return; }
      if (!fecha) { toast("Poné la fecha del pago.", true); return; }
      const datosP = { empId, nombre, monto, fecha, nota };
      const r = await api("save_pago_libre", { ...datosP, idem: claveIdem("pago", datosP) });
      if (!r || r.error) {
        const motivo = !r ? "sin respuesta del servidor" : r.error === "falta_nombre" ? "Falta el nombre de la persona."
                     : r.error === "fecha_invalida" ? "La fecha no es válida." : (r.detalle || r.error);
        toast("No se pudo guardar: " + motivo, true); return;
      }
      idemRenovar();
      if (r.duplicado) toast(AVISO_DUP);
      // mostrar el mes (y año) del pago recién cargado
      plMes = new Date(fecha + "T00:00:00").getMonth();
      plAnio = new Date(fecha + "T00:00:00").getFullYear();
      await cargar(); renderPagosLibres();
      toast(`Pago registrado a ${nombre || (empleados.find(e => e.id === empId) || {}).nombre || ""}: ${ars(monto)}`);
    });
    content().querySelectorAll("[data-delpago]").forEach(b => {
      b.onclick = async () => {
        if (!confirm("¿Eliminar este pago del registro?")) return;
        const r = await api("delete_pago_libre", { id: +b.dataset.delpago });
        if (!r || r.error) { toast("NO se eliminó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
        await cargar(); renderPagosLibres();
        toast("Pago eliminado.");
      };
    });
  }

  /* ============================================================
     BLOQUE "HORAS A MANO" — el atajo rápido.
     En vez de cargar el horario completo (desde–hasta) se escribe directo
     cuántas horas de más o de menos hizo ese día: +3, −2, 1.5. Es un número
     firmado y va derecho a los acumuladores, igual que un desvío medido.
     ============================================================ */
  const AJ_CHIPS = [-3, -2, -1, 1, 2, 3, 4];
  function ajusteHTML(valor, id) {
    return `<div class="aj-box" data-ajbox="${id}">
      <div class="aj-head"><span class="aj-tit">⚡ Horas a mano</span>
        <span class="aj-sub">Lo rápido: sumá o restá horas sin cargar el horario</span></div>
      <div class="aj-row">
        <div class="aj-chips">${AJ_CHIPS.map(n =>
          `<button type="button" class="aj-chip" data-aj="${n}">${n > 0 ? "+" : "−"}${Math.abs(n)}</button>`).join("")}</div>
        <input type="text" class="aj-input" id="${id}"
               inputmode="decimal" placeholder="0" value="${valor ? valor : ""}"
               aria-label="Horas de más o de menos a mano">
        <button type="button" class="aj-cero" data-ajcero>Sin ajuste</button>
      </div>
      <div class="aj-res" data-ajres></div>
    </div>`;
  }
  /* Conecta un bloque. leer() devuelve el número puesto, o NaN si es basura:
     un valor inválido NUNCA se guarda, se avisa antes. */
  function wireAjuste(cont, id, alCambiar) {
    const caja = cont.querySelector(`[data-ajbox="${id}"]`);
    if (!caja) return { leer: () => 0, inp: null };
    const inp = caja.querySelector("input");
    const res = caja.querySelector("[data-ajres]");
    const chips = Array.prototype.slice.call(caja.querySelectorAll(".aj-chip"));
    const leer = () => {
      // Un input type=number devuelve "" cuando lo tipeado no es un número
      // ("3-", "1.2.3"). Sin esto se guardaría 0 en silencio mientras la
      // persona ve otra cosa escrita en el campo.
      if (inp.validity && inp.validity.badInput) return NaN;
      const t = String(inp.value).replace(",", ".").trim();
      if (t === "") return 0;
      const n = Number(t);
      return Number.isFinite(n) ? r2(n) : NaN;
    };
    const pintar = () => {
      const v = leer();
      if (Number.isNaN(v))        { res.className = "aj-res err";   res.textContent = "Poné un número: 3, -2, 1.5…"; }
      else if (v > 24 || v < -24) { res.className = "aj-res err";   res.textContent = "Tiene que estar entre −24 y +24 hs"; }
      else if (v > 0)             { res.className = "aj-res mas";   res.textContent = `Suma ${v} hs de más ese día`; }
      else if (v < 0)             { res.className = "aj-res menos"; res.textContent = `Descuenta ${-v} hs ese día`; }
      else                        { res.className = "aj-res cero";  res.textContent = "Sin horas a mano"; }
      chips.forEach(c => c.classList.toggle("on", !Number.isNaN(v) && v !== 0 && +c.dataset.aj === v));
      if (alCambiar) alCambiar();
    };
    // El chip PONE el valor (no lo acumula): lo que se ve es lo que se guarda.
    chips.forEach(c => { c.onclick = () => { inp.value = c.dataset.aj; pintar(); }; });
    caja.querySelector("[data-ajcero]").onclick = () => { inp.value = ""; pintar(); };
    inp.oninput = pintar; inp.onchange = pintar;
    pintar();
    return { leer, inp };
  }
  // Renglón "Total del día": la suma de todo lo cargado, a la vista.
  const totalDiaHTML = () => `<div class="aj-total"><span>Total del día</span><span class="v" data-tot>—</span></div>`;
  function pintarTotalDia(cont, neto, hayCarga) {
    const el = cont.querySelector("[data-tot]");
    if (!el) return;
    if (!hayCarga) { el.className = "v cero"; el.textContent = "turno normal"; return; }
    el.className = "v " + (neto > 0 ? "mas" : neto < 0 ? "menos" : "cero");
    el.textContent = neto > 0 ? `+${neto} hs de más`
                   : neto < 0 ? `${-neto} hs de menos`
                   : "igual a lo pactado";
  }

  /* ============================================================
     MODAL: horas de un día
     Arriba el atajo (horas a mano) y abajo, por franja, el horario
     realmente cumplido con el turno pactado de referencia. Todo se
     recalcula mientras escribís.
     ============================================================ */
  function abrirModalHorario(empId, fechaISO) {
    const emp = empleados.find(e => e.id === empId);
    if (!emp) return;
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    const nf = franjasEmp(emp);
    const d = new Date(fechaISO + "T00:00:00");
    const fechaTxt = `${["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"][d.getDay()]} ${fmtDia(d)}`;
    const nombreFranja = (fr) => nf === 1 ? "Turno" : (fr === 1 ? "Turno mañana" : "Turno tarde");

    /* DOMINGO: sin turno pactado para nadie. Modal reducido: un solo rango,
       todas las horas cuentan como de más. */
    if (d.getDay() === 0) {
      const doms = turnosDomingo(emp, fechaISO);
      const rg = doms.length ? doms[0] : null;
      const frDom = rg ? rg.fr : 1;
      card.innerHTML = `<h4>Domingo trabajado — ${esc(emp.nombre)}</h4>
        <p class="hor-fecha">${fechaTxt}</p>
        ${ajusteHTML(rg ? rg.ajuste : 0, "dom_aj")}
        <div class="hor-franja hor-extra">
          <div class="hor-head"><span>O el horario completo</span>
            <span class="hor-pact">Sin turno pactado: <b>todas</b> sus horas cuentan como de más</span></div>
          <div class="grid3">
            <div class="field"><label>Desde</label><input type="time" id="dom_d" value="${rg ? esc(rg.desde) : ""}"></div>
            <div class="field"><label>Hasta</label><input type="time" id="dom_h" value="${rg ? esc(rg.hasta) : ""}"></div>
            <div class="field"><label>&nbsp;</label><div class="hor-calc" id="dom_calc"></div></div>
          </div>
          ${rg && rg.desde ? `<button class="link-danger" id="dom_quitar">Quitar el horario del domingo</button>` : ""}
        </div>
        ${totalDiaHTML()}
        <p class="hor-ayuda">Dejá todo vacío si no trabajó ese domingo.</p>
        <div class="modal-actions">
          <button class="btn-primary" id="dom_guardar">Guardar</button>
          <button class="btn-sec" id="dom_cancelar">Cancelar</button>
        </div>`;
      back.classList.add("show");
      const dd = card.querySelector("#dom_d"), dh = card.querySelector("#dom_h");
      const boxD = card.querySelector("#dom_calc");
      let ajDom;
      const calcD = () => {
        let hs = 0;
        if (!dd.value || !dh.value)     boxD.innerHTML = `<span class="hor-mut">—</span>`;
        else if (dd.value === dh.value) boxD.innerHTML = `<span class="hor-err">No pueden ser iguales</span>`;
        else {
          hs = r2(horasEntre(dd.value, dh.value));
          boxD.innerHTML = `<b>${hs} hs</b> <span class="hor-dv mas">+${hs} hs de más</span>`;
        }
        const aj = ajDom ? ajDom.leer() : 0;
        const ajOk = !Number.isNaN(aj);
        pintarTotalDia(card, r2(hs + (ajOk ? aj : 0)), !!hs || (ajOk && aj !== 0));
      };
      [dd, dh].forEach(el => { el.oninput = calcD; el.onchange = calcD; });
      ajDom = wireAjuste(card, "dom_aj", calcD);
      calcD();
      setTimeout(() => { if (ajDom.inp) ajDom.inp.focus(); }, 60);
      const qk = card.querySelector("#dom_quitar");
      if (qk) qk.onclick = () => { dd.value = ""; dh.value = ""; calcD(); };
      card.querySelector("#dom_cancelar").onclick = cerrarModalPago;
      card.querySelector("#dom_guardar").onclick = async () => {
        const de = dd.value, ha = dh.value;
        const aj = ajDom.leer();
        if (Number.isNaN(aj)) { toast("Horas a mano: poné un número (3, -2, 1.5) o dejalo vacío.", true); return; }
        if (aj > 24 || aj < -24) { toast("Horas a mano: tiene que estar entre −24 y +24.", true); return; }
        if (!de !== !ha) { toast("Cargá desde y hasta, o dejá los dos vacíos.", true); return; }
        if (de && de === ha) { toast("Desde y hasta no pueden ser iguales.", true); return; }
        if (de || aj) {
          if (!(await guardarHorario(empId, fechaISO, frDom, de, ha, aj))) return;
        } else if (rg) {
          // Se quitó todo: registro ausente sin horas, invisible para un domingo
          asist[`${empId}|${fechaISO}|${frDom}`] = 0;
          const r = await api("marcar_asistencia", { empId, fecha: fechaISO, franja: frDom, estado: 0, desde: "", hasta: "", ajuste: 0 });
          if (!r || r.error) { toast("No se pudo quitar.", true); return; }
          render();
        }
        cerrarModalPago();
        toast(de || aj ? "Domingo guardado: las horas cuentan como de más." : "Domingo sin horas.");
      };
      return;
    }

    // Horario pactado de una franja (para precargar los campos)
    const pactDe = (fr) => fr === 2 ? (emp.horaDesde2 || "") : (emp.horaDesde || "");
    const pactHa = (fr) => fr === 2 ? (emp.horaHasta2 || "") : (emp.horaHasta || "");

    let campos = "", hayPactado = false;
    for (let fr = 1; fr <= nf; fr++) {
      const t = turnoDelDia(emp, fechaISO, fr);
      const pactado = turnoTexto(emp, fr);
      if (pactado) hayPactado = true;
      // Se precarga el pactado: lo normal es tocar solo la hora que cambió
      const vd = t.rango ? t.rango.desde : pactDe(fr);
      const vh = t.rango ? t.rango.hasta : pactHa(fr);
      campos += `<div class="hor-franja" data-fr="${fr}">
        <div class="hor-head">
          <span>${nombreFranja(fr)}</span>
          <span class="hor-pact">${pactado ? `Pactado: <b>${esc(pactado)}</b> · ${r2(t.base)} hs` : "Sin turno configurado en la ficha"}</span>
        </div>
        ${ajusteHTML(t.ajuste, `aj_${fr}`)}
        <div class="grid3">
          <div class="field"><label>Desde</label><input type="time" data-hd="${fr}" value="${esc(vd)}"></div>
          <div class="field"><label>Hasta</label><input type="time" data-hh="${fr}" value="${esc(vh)}"></div>
          <div class="field"><label>&nbsp;</label><div class="hor-calc" data-calc="${fr}"></div></div>
        </div>
        ${t.rango ? `<button class="link-danger" data-limpiar="${fr}">Quitar horario y volver al turno normal</button>` : ""}
      </div>`;
    }

    /* Turno EXTRA (solo con una franja pactada: la 2 queda libre para esto).
       Es un turno agregado fuera del pactado: cuenta entero como horas de más. */
    const extra = nf === 1 ? turnoExtraDelDia(emp, fechaISO) : null;
    const conExtra = nf === 1;
    if (conExtra) {
      campos += `<div class="hor-franja hor-extra" id="hor_extraSec" style="${extra ? "" : "display:none"}">
        <div class="hor-head">
          <span>Turno extra</span>
          <span class="hor-pact">Fuera del pactado: <b>todas</b> sus horas cuentan como de más</span>
        </div>
        <div class="grid3">
          <div class="field"><label>Desde</label><input type="time" data-hd="2" value="${extra ? esc(extra.desde) : ""}"></div>
          <div class="field"><label>Hasta</label><input type="time" data-hh="2" value="${extra ? esc(extra.hasta) : ""}"></div>
          <div class="field"><label>&nbsp;</label><div class="hor-calc" data-calc="2"></div></div>
        </div>
        <button class="link-danger" id="hor_quitarExtra">Quitar el turno extra</button>
      </div>
      <button class="btn-sec" id="hor_addExtra" style="${extra ? "display:none" : ""};margin-bottom:12px">+ Agregar otro turno este día (ej. vino también de 17 a 21)</button>`;
    }

    card.innerHTML = `<h4>Horas del día — ${esc(emp.nombre)}</h4>
      <p class="hor-fecha">${fechaTxt}</p>
      ${campos}
      ${totalDiaHTML()}
      <p class="note" style="margin:4px 0 12px">Lo más rápido es poner las <b>horas a mano</b>. El horario completo es para dejar registrado a qué hora entró y salió${hayPactado
        ? ": ya está puesto su turno pactado, cambiá solo la hora que fue distinta"
        : ""}. Cargar cualquiera de los dos marca el día como presente.</p>
      <div class="modal-actions">
        <button class="btn-primary" id="hor_guardar">Guardar</button>
        <button class="btn-sec" id="hor_cancelar">Cancelar</button>
      </div>`;
    back.classList.add("show");

    // Cálculo en vivo del desvío, por franja. La sección extra no compara
    // contra nada: todas sus horas son de más.
    const esExtra = (fr) => conExtra && fr === 2;
    const ajFranja = {};                         // fr -> bloque de horas a mano
    const valor = (sel) => { const el = card.querySelector(sel); return el ? el.value : ""; };
    const hsDe = (a, b) => (a && b && a !== b) ? r2(horasEntre(a, b)) : 0;

    /* Total del día: junta el desvío de cada franja, las horas a mano de cada
       una y el turno extra. Es lo que va a terminar sumando o restando en la
       liquidación, así que se muestra antes de guardar. */
    const recalcTotal = () => {
      let neto = 0, hayCarga = false;
      for (let fr = 1; fr <= nf; fr++) {
        const de = valor(`[data-hd="${fr}"]`), ha = valor(`[data-hh="${fr}"]`);
        const hs = hsDe(de, ha);
        const base = horasPactadasFranja(emp, fr);
        // El horario viene precargado con el pactado: eso es el turno normal,
        // no una carga. Recién cuenta cuando se lo cambia.
        const igualPactado = !!de && de === pactDe(fr) && ha === pactHa(fr);
        if (hs && !igualPactado) { hayCarga = true; if (base > 0) neto += r2(hs - base); }
        const aj = ajFranja[fr] ? ajFranja[fr].leer() : 0;
        if (!Number.isNaN(aj) && aj !== 0) { hayCarga = true; neto += aj; }
      }
      if (conExtra) {
        const hsEx = hsDe(valor('[data-hd="2"]'), valor('[data-hh="2"]'));
        if (hsEx) { hayCarga = true; neto += hsEx; }
      }
      pintarTotalDia(card, r2(neto), hayCarga);
    };

    const recalc = (fr) => {
      const de = card.querySelector(`[data-hd="${fr}"]`).value;
      const ha = card.querySelector(`[data-hh="${fr}"]`).value;
      const box = card.querySelector(`[data-calc="${fr}"]`);
      if (!box) return;
      if (!de || !ha)     box.innerHTML = `<span class="hor-mut">—</span>`;
      else if (de === ha) box.innerHTML = `<span class="hor-err">Desde y hasta no pueden ser iguales</span>`;
      else {
        const hs = r2(horasEntre(de, ha));
        const base = horasPactadasFranja(emp, fr);
        if (esExtra(fr))     box.innerHTML = `<b>${hs} hs</b> <span class="hor-dv mas">+${hs} hs de más</span>`;
        else if (base <= 0)  box.innerHTML = `<b>${hs} hs</b>`;
        else {
          const dv = r2(hs - base);
          const cls = dv > 0 ? "mas" : dv < 0 ? "menos" : "igual";
          const txt = dv > 0 ? `+${dv} hs de más` : dv < 0 ? `${dv} hs de menos` : "igual a lo pactado";
          box.innerHTML = `<b>${hs} hs</b> <span class="hor-dv ${cls}">${txt}</span>`;
        }
      }
      recalcTotal();
    };
    const frTotales = conExtra ? 2 : nf;         // con extra, la franja 2 también se cablea
    for (let fr = 1; fr <= frTotales; fr++) {
      ["hd", "hh"].forEach(p => {
        const el = card.querySelector(`[data-${p}="${fr}"]`);
        if (!el) return;
        el.oninput = () => recalc(fr);
        el.onchange = () => recalc(fr);
      });
      const lim = card.querySelector(`[data-limpiar="${fr}"]`);
      if (lim) lim.onclick = () => {
        card.querySelector(`[data-hd="${fr}"]`).value = "";
        card.querySelector(`[data-hh="${fr}"]`).value = "";
        recalc(fr);
      };
    }
    // Un bloque de horas a mano por franja pactada (la extra no lleva)
    for (let fr = 1; fr <= nf; fr++) ajFranja[fr] = wireAjuste(card, `aj_${fr}`, recalcTotal);
    for (let fr = 1; fr <= frTotales; fr++) recalc(fr);
    setTimeout(() => { if (ajFranja[1] && ajFranja[1].inp) ajFranja[1].inp.focus(); }, 60);

    // Mostrar / quitar la sección de turno extra
    const secExtra = card.querySelector("#hor_extraSec");
    const btnAddEx = card.querySelector("#hor_addExtra");
    if (btnAddEx) btnAddEx.onclick = () => {
      secExtra.style.display = ""; btnAddEx.style.display = "none";
      card.querySelector('[data-hd="2"]').focus();
    };
    const btnQuitEx = card.querySelector("#hor_quitarExtra");
    if (btnQuitEx) btnQuitEx.onclick = () => {
      card.querySelector('[data-hd="2"]').value = "";
      card.querySelector('[data-hh="2"]').value = "";
      recalc(2);
      secExtra.style.display = "none"; btnAddEx.style.display = "";
    };

    card.querySelector("#hor_cancelar").onclick = cerrarModalPago;
    card.querySelector("#hor_guardar").onclick = async () => {
      // Validar todo ANTES de guardar nada, para no dejar el día a medias
      const pend = [];
      for (let fr = 1; fr <= nf; fr++) {
        let de = card.querySelector(`[data-hd="${fr}"]`).value;
        let ha = card.querySelector(`[data-hh="${fr}"]`).value;
        const aj = ajFranja[fr] ? ajFranja[fr].leer() : 0;
        if (Number.isNaN(aj)) { toast(`${nombreFranja(fr)}: las horas a mano tienen que ser un número (3, -2, 1.5) o estar vacías.`, true); return; }
        if (aj > 24 || aj < -24) { toast(`${nombreFranja(fr)}: las horas a mano tienen que estar entre −24 y +24.`, true); return; }
        if (!de !== !ha) { toast(`${nombreFranja(fr)}: cargá desde y hasta, o dejá los dos vacíos.`, true); return; }
        if (de && de === ha) { toast(`${nombreFranja(fr)}: desde y hasta no pueden ser iguales.`, true); return; }
        // Igual al pactado = turno normal: no se guarda un horario que no agrega nada
        if (de && de === pactDe(fr) && ha === pactHa(fr)) { de = ""; ha = ""; }
        pend.push({ fr, de, ha, aj });
      }
      // Turno extra: con horario se guarda; vacío (y antes había) se elimina
      let extraNuevo = null;
      if (conExtra) {
        const de = card.querySelector('[data-hd="2"]').value;
        const ha = card.querySelector('[data-hh="2"]').value;
        if (!de !== !ha) { toast("Turno extra: cargá desde y hasta, o quitalo.", true); return; }
        if (de && de === ha) { toast("Turno extra: desde y hasta no pueden ser iguales.", true); return; }
        extraNuevo = de ? { de, ha } : null;
      }
      for (const p of pend) {
        const ok = await guardarHorario(empId, fechaISO, p.fr, p.de, p.ha, p.aj);
        if (!ok) return;
      }
      if (conExtra) {
        if (extraNuevo) {
          const ok = await guardarHorario(empId, fechaISO, 2, extraNuevo.de, extraNuevo.ha, 0);
          if (!ok) return;
        } else if (extra) {
          // Había un turno extra y se quitó: el registro queda en ausente sin
          // horario, que para una franja no pactada es invisible y no descuenta.
          const key = `${empId}|${fechaISO}|2`;
          asist[key] = 0;
          const r = await api("marcar_asistencia", { empId, fecha: fechaISO, franja: 2, estado: 0, desde: "", hasta: "", ajuste: 0 });
          if (!r || r.error) { toast("No se pudo quitar el turno extra.", true); return; }
          render();
        }
      }
      cerrarModalPago();
      const ajTot = r2(pend.reduce((s, p) => s + p.aj, 0));
      toast(ajTot ? `Guardado: ${ajTot > 0 ? "+" : ""}${ajTot} hs a mano.` : "Horario guardado.");
    };
  }

  /* ---------- Modal de pago rápido (botón del sidebar) ---------- */
  function abrirModalPago() {
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    const libres = empleados.filter(e => e.tipo === "libre" && +e.activo !== 0);

    const refDe = (e) => {
      if (!(+e.monto > 0)) return "Sin acuerdo de referencia";
      let s = `Acuerdo simbólico: ${ars(e.monto)}`;
      if (+e.horasPactadas > 0) s += ` · ${e.horasPactadas} hs · ${arsExact(e.monto / e.horasPactadas)}/h`;
      return s;
    };
    card.innerHTML = `<h4>Registrar pago</h4>
      <div class="field"><label>¿A quién?</label>
        <select id="mp_emp">
          <option value="0">— Persona suelta (escribo el nombre) —</option>
          ${libres.map(e => `<option value="${e.id}" title="${esc(refDe(e))}">${esc(e.nombre)}${e.cargo ? " · " + esc(e.cargo) : ""}</option>`).join("")}
        </select>
        <div id="mp_ref" style="margin-top:5px;font-size:12px;color:var(--c-warn);font-weight:600"></div></div>
      <div class="field" id="mp_nomWrap"><label>Nombre de la persona</label>
        <input id="mp_nombre" placeholder="Ej. Martín (ayudó el sábado)" maxlength="160" list="mp_sug">
        <datalist id="mp_sug">${nombresSueltosUsados().map(n => `<option value="${esc(n)}">`).join("")}</datalist></div>
      <div class="field"><label>Monto ($)</label><input id="mp_monto" type="text" inputmode="decimal" class="in-monto" placeholder="Ej. 25.000" autofocus></div>
      <div class="field"><label>Fecha</label><input id="mp_fecha" type="date" value="${isoDate(HOY)}"></div>
      <div class="field"><label>Nota (opcional)</label><input id="mp_nota" placeholder="Ej. Pintó la vereda…" maxlength="255"></div>
      <div class="modal-actions">
        <button class="btn-primary" id="mp_guardar">Guardar pago</button>
        <button class="btn-sec" id="mp_cancelar">Cancelar</button>
      </div>`;
    back.classList.add("show");
    setTimeout(() => { const m = card.querySelector("#mp_monto"); if (m) m.focus(); }, 50);

    // Al elegir: empleado cargado => referencia del acuerdo · suelto => campo de nombre
    card.querySelector("#mp_emp").onchange = (e) => {
      const emp = libres.find(x => x.id === +e.target.value);
      card.querySelector("#mp_ref").textContent = emp ? refDe(emp) : "";
      card.querySelector("#mp_nomWrap").style.display = emp ? "none" : "";
    };

    card.querySelector("#mp_cancelar").onclick = cerrarModalPago;
    card.querySelector("#mp_guardar").onclick = conCandado("pago", async () => {
      const empId = +card.querySelector("#mp_emp").value;
      const nombre = card.querySelector("#mp_nombre").value.trim();
      const monto = leerMonto(card.querySelector("#mp_monto").value);
      if (Number.isNaN(monto)) { toast("No entiendo el monto. Escribilo así: 25.000 o 25000.", true); return; }
      const fecha = card.querySelector("#mp_fecha").value;
      const nota = card.querySelector("#mp_nota").value.trim();
      if (!empId && !nombre) { toast("Escribí el nombre de la persona.", true); return; }
      if (monto <= 0) { toast("Poné un monto mayor a 0.", true); return; }
      if (!fecha) { toast("Poné la fecha del pago.", true); return; }
      const datosP = { empId, nombre, monto, fecha, nota };
      const r = await api("save_pago_libre", { ...datosP, idem: claveIdem("pago", datosP) });
      if (!r || r.error) {
        const motivo = !r ? "sin respuesta del servidor" : r.error === "falta_nombre" ? "Falta el nombre de la persona." : (r.detalle || r.error);
        toast("No se pudo guardar: " + motivo, true); return;
      }
      idemRenovar();
      cerrarModalPago();
      await cargar();
      render();   // refresca la vista actual (liq, pagos libres, etc.)
      toast(r.duplicado ? AVISO_DUP : "Pago registrado: " + ars(monto));
    });
  }
  /* ============================================================
     RECIBO A MANO desde la liquidación — para cuando el PDF no se
     pudo leer o no está. Se guarda como un recibo más (origen
     "manual", el mismo save_recibo de la pantalla Recibos), así que
     liquidación, ficha y Resumen lo leen sin ningún caso especial.
       neto   obligatorio: lo que cobra por recibo (la parte en blanco)
       bruto  opcional: si no se sabe, = neto
       costo  opcional: si no se sabe, = bruto (sin cargas). El costo
              real queda corto, y se avisa, hasta tener el dato.
     Mixto: en negro = acuerdo total del mes − neto (la regla de siempre).
     ============================================================ */
  function abrirReciboMano(empId) {
    const emp = empleados.find(e => e.id === empId);
    if (!emp) return;
    const anio = anioL, mesR = mes;                 // el mes que se está mirando
    const ex = reciboDe(empId, anio, mesR);
    if (ex && ex.origen === "pdf") { toast("Ese recibo vino del PDF: se corrige en Sueldos en blanco.", true); return; }
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    const mixto = regMes(emp, anio, mesR) === "mixto";
    const pN = negroPctMes(emp, anio, mesR);        // Mixto con % fijo: en negro = % del recibo
    // Acuerdo total del mes SIN el recibo: es lo que se reparte en blanco + negro
    const total = cuadroMes(emp, anio, mesR).total || 0;
    const val = (v) => (+v > 0 ? fmtMonto(+v) : "");
    const exBruto = ex && +ex.bruto !== +ex.neto ? ex.bruto : 0;
    const exCosto = ex && +ex.costo_total !== +ex.bruto ? ex.costo_total : 0;

    card.innerHTML = `<h4>Recibo de ${esc(emp.nombre)} — ${MESES[mesR]} ${anio}</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">Mes <b>trabajado</b>: se paga a principios de ${mesDeCobro(anio, mesR)}.
        ${ex ? "Ya tiene un recibo cargado a mano: lo que guardes lo reemplaza." : "Se guarda como recibo <b>Manual</b> (lo ves también en Sueldos en blanco)."}</p>
      <div class="field"><label>Neto — lo que cobra por recibo ($)</label>
        <input id="rm_neto" type="text" inputmode="decimal" class="in-monto" value="${val(ex && ex.neto)}" placeholder="Ej. 586.224"></div>
      <div class="field"><label>Sueldo bruto ($) <span class="lbl-ayuda">— opcional</span></label>
        <input id="rm_bruto" type="text" inputmode="decimal" class="in-monto" value="${val(exBruto)}" placeholder="si no lo sabés, dejalo vacío"></div>
      <div class="field"><label>Costo total para vos, con cargas ($) <span class="lbl-ayuda">— opcional</span></label>
        <input id="rm_costo" type="text" inputmode="decimal" class="in-monto" value="${val(exCosto)}" placeholder="si no lo sabés, dejalo vacío"></div>
      <div class="ba-ayuda" id="rm_prev" style="margin-top:4px"></div>
      <div class="modal-actions">
        <button class="btn-primary" id="rm_guardar">Guardar recibo</button>
        <button class="btn-sec" id="rm_cancelar">Cancelar</button>
      </div>`;
    back.classList.add("show");
    const $ = (id) => card.querySelector("#" + id);
    setTimeout(() => { const n = $("rm_neto"); if (n) n.focus(); }, 50);

    // Lee los 3 campos; null = vacío, NaN = no se entiende
    const leer = () => ({ neto: leerMonto($("rm_neto").value), bruto: leerMonto($("rm_bruto").value), costo: leerMonto($("rm_costo").value) });
    // Completa lo opcional con la misma regla que se va a guardar
    const armar = (v) => {
      const neto = v.neto || 0;
      const bruto = v.bruto != null ? v.bruto : neto;
      const costo = v.costo != null ? v.costo : bruto;
      return { neto, bruto, costo };
    };
    const previa = () => {
      const v = leer();
      if ([v.neto, v.bruto, v.costo].some(Number.isNaN)) { $("rm_prev").innerHTML = "Hay un importe que no se entiende (en rojo). Escribilo así: 586.224 o 586224."; return; }
      if (!(v.neto > 0)) { $("rm_prev").innerHTML = pN != null ? `En negro cobra el <b>${fmtPct(pN)}</b> de lo que cobra por recibo: se calcula solo con este neto.`
        : mixto && total > 0 ? `Acuerdo total de ${MESES[mesR]}: <b>${ars(total)}</b>. Lo que va en negro se calcula solo: acuerdo − recibo.` : ""; return; }
      const a = armar(v);
      let t = "";
      if (pN != null) {
        const neg = r2(a.neto * pN / 100);
        t = `Recibo ${ars(a.neto)} × ${fmtPct(pN)} = <b>${ars(neg)} en negro</b> (sueldo, sin extras ni plus). Total ${ars(a.neto + neg)}.`;
      } else if (mixto) {
        t = total > 0
          ? (a.neto > total
            ? `<span class="ba-alerta"><b>Ojo:</b> el recibo (${ars(a.neto)}) es más que el acuerdo total del mes (${ars(total)}). En Mixto el acuerdo es el TOTAL: blanco + negro. Así, en negro queda $ 0.</span>`
            : `Acuerdo total ${ars(total)} − recibo ${ars(a.neto)} = <b>${ars(total - a.neto)} en negro</b>.`)
          : `Todavía no hay acuerdo del mes cargado: en negro se calcula cuando lo cargues.`;
      }
      if (v.costo == null) t += ` Sin el costo con cargas, el <b>costo real</b> toma el bruto (${ars(a.bruto)}) y va a quedar corto.`;
      else t += ` Cargas que pagás: <b>${ars(a.costo - a.bruto)}</b>.`;
      $("rm_prev").innerHTML = t;
    };
    ["rm_neto", "rm_bruto", "rm_costo"].forEach(id => { $(id).addEventListener("input", previa); });
    previa();

    $("rm_cancelar").onclick = cerrarModalPago;
    $("rm_guardar").onclick = async () => {
      const v = leer();
      if ([v.neto, v.bruto, v.costo].some(Number.isNaN)) { toast("Hay un importe que no se entiende (en rojo). Escribilo así: 586.224 o 586224.", true); return; }
      if (!(v.neto > 0)) { toast("Poné el neto que cobra por recibo (mayor a 0).", true); return; }
      const a = armar(v);
      if (a.costo < a.bruto) { toast("El costo total no puede ser menor que el bruto: las cargas son lo que se suma arriba del bruto.", true); return; }
      // Se parte del recibo que había (si lo había) para no perder nada que tenga
      const base = ex ? { ...ex } : reciboVacio();
      const payload = { empId, anio, mes: mesR, origen: "manual" };
      CAMPOS_TXT.forEach(c => payload[c] = base[c] || "");
      CAMPOS_NUM.forEach(c => payload[c] = +base[c] || 0);
      CARGAS.forEach(([k]) => payload[k] = +base[k] || 0);
      payload.neto = a.neto; payload.bruto = a.bruto; payload.costo_total = a.costo;
      payload.contrib = r2(a.costo - a.bruto);
      // Si el desglose viejo ya no suma lo nuevo, se descarta: mejor sin desglose que uno que no cierra
      if (Math.abs(sumaCargas(payload) - payload.contrib) > 1) CARGAS.forEach(([k]) => payload[k] = 0);
      const btn = $("rm_guardar"); btn.disabled = true;
      const resp = await api("save_recibo", payload);
      if (!resp || !resp.ok) {
        btn.disabled = false;
        toast("NO se guardó el recibo: " + ((resp && (resp.detalle || resp.error)) || "error de conexión"), true); return;
      }
      cerrarModalPago();
      await cargar(); render();
      toast(`Recibo de ${emp.nombre} guardado: ${ars(a.neto)} en blanco.`);
    };
  }

  /* ============================================================
     A PAGAR — la plata en EFECTIVO que hay que preparar para el cierre
     de un mes (lo trabajado en ese mes, que se paga a principios del
     siguiente). Por empleado:
         a entregar = en negro al cierre (ya descontados adelantos)
                    + lo del recibo, si NO cobra por banco
     Quedan afuera, y se dice por qué:
       · semanales: se pagan cada semana, en la Liq. semanal
       · libres y pagos sueltos: ya se pagaron cuando se cargaron
       · Mixto sin recibo: no se sabe todavía cuánto va en mano
       · sin sueldo cargado ese mes
     Es la ÚNICA cuenta del efectivo: el recuadro de la liquidación y este
     cuadro leen de acá, así siempre dicen lo mismo.
     ============================================================ */
  function resumenAPagar(anio, m) {
    const filas = [], faltan = [], sinSueldo = [], semanales = [];
    for (const emp of empleados) {
      if (emp.tipo === "libre") continue;
      const cS = costoMensualEmpleado(emp, anio, m);
      if (cS.etapas ? cS.etapas.every(p => p.tipo === "semanal") : emp.tipo === "semanal") {
        // Lo semanal se paga cada semana; acá solo entra su AGUINALDO (el de la baja)
        if (cS.cuenta && cS.sac && cS.sac.monto > 0) {
          const t = Math.round(cS.sac.monto);
          filas.push({ emp, reg: regMes(emp, anio, m), negro: t, recEfvo: 0, recBanco: 0, total: t, debe: 0, adel: 0, sac: t, soloSac: true, c: cS });
        } else if (cS.cuenta) semanales.push(emp);
        continue;
      }
      const q = cuadroMes(emp, anio, m);
      if (!q.c.cuenta) continue;
      if (q.faltaRecibo) { faltan.push(emp); continue; }
      if (q.c.sinCargar && q.reg !== "blanco") { sinSueldo.push(emp); continue; }
      const banco = cobraPorBanco(emp, q.reg);
      /* EN PESOS ENTEROS: el efectivo no tiene centavos. Se redondea cada
         importe al peso más cercano y los totales suman lo redondeado, así lo
         que dice cada sobre suma exacto el total a preparar. */
      // Servicio pagado por transferencia: lo suyo va entero por banco, no al sobre
      const transf = emp.tipo === "servicio" && +emp.banco === 1;
      // En blanco: solo sus feriados trabajados. Mes partido: las semanas ya se pagaron en la Liq. semanal
      const negro = Math.round(transf ? 0 : Math.max(0, (q.negro || 0) - (q.c.semanalNeto || 0)));
      const recEfvo = Math.round(banco ? 0 : (q.blanco || 0));
      const recBanco = Math.round(transf ? (q.negro || 0) : banco ? (q.blanco || 0) : 0);
      const debe = Math.round(q.debe || 0);     // adelantos de más (En negro o Mixto, mismo criterio)
      const total = negro + recEfvo;
      if (total < 1 && recBanco < 1 && !debe) continue;
      filas.push({ emp, reg: q.reg, negro, recEfvo, recBanco, total, debe, adel: q.adel || 0, transf, sac: q.c.sac ? Math.round(q.c.sac.monto) : 0,
                   fer: Math.round(q.c.pagoFer || 0), q, c: q.c, banco });
    }
    filas.sort((a, z) => a.emp.nombre.localeCompare(z.emp.nombre, "es"));
    return { filas, faltan, sinSueldo, semanales,
             totEfvo: r2(filas.reduce((s, f) => s + f.total, 0)),
             totBanco: r2(filas.reduce((s, f) => s + f.recBanco, 0)),
             nEfvo: filas.filter(f => f.total > 0.005).length,
             nBanco: filas.filter(f => f.recBanco > 0.005).length };
  }

  /* Tildes de "ya preparé este sobre": por persona y mes, GUARDADOS EN EL
     SERVIDOR (se ven igual desde cualquier compu o celular). */
  const apLeer = (anio, m) => new Set((apTildes[`${anio}-${m}`] || []).map(Number));
  async function apGuardar(anio, m, ids, on) {
    const clave = `${anio}-${m}`;
    const antes = new Set((apTildes[clave] || []).map(Number));
    const set = new Set(antes);
    for (const id of ids) on ? set.add(id) : set.delete(id);
    apTildes[clave] = [...set];                           // se ve al instante
    const r = await api("ap_tilde", { anio, mes: m, ids, on: on ? 1 : 0 });
    if (!r || !r.ok) { apTildes[clave] = [...antes]; toast("NO se guardó el tilde: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return false; }
    return true;
  }

  /* EN EL ERP lo pagado sale de su caja: el egreso «Sueldos» con la persona y el mes (pagosCaja). El sobre se
     tilda solo cuando lo pagado cubre lo que va en efectivo (y siguen tildados los que se tildaron a mano en la app,
     antes del traspaso). En la app, los tildes a mano de siempre. */
  const apPagos = (f, anio, m) => (pagosCaja || []).filter(p => p.empId === f.emp.id && p.anio === anio && p.mes === m);
  const apPagado = (f, anio, m) => r2(apPagos(f, anio, m).reduce((s, p) => s + p.monto, 0));

  /* DE DÓNDE SALE CADA SOBRE: los renglones de la cuenta, con los mismos
     números de la liquidación (cuadroMes). Se cierra con lo que da A pagar; si
     algo no cuadra (el piso de los feriados en Mixto, el redondeo) se muestra
     el ajuste en vez de esconderlo. */
  function apDetalleHTML(f, anio, m) {
    const emp = f.emp, c = f.c, desde = isoDate(new Date(anio, m, 1)), hasta = isoDate(new Date(anio, m + 1, 0));
    const L = [];   // [texto, monto con signo, clase]
    const lin = (t, v, cls) => L.push([t, v, cls || ""]);
    const sg = (v) => (v < 0 ? "− " : "+ ") + ars(Math.abs(v));
    // Cada feriado con su nombre, su día y sus horas (las de ese tramo del mes)
    const ferLineas = (cp, d0, d1) => {
      const lista = ferPagos(emp.id, d0, d1), vh = cp.hsFer > 0 ? cp.pagoFer / cp.hsFer : 0;
      lin(`Feriados trabajados (se pagan doble y en negro)${cp.ferPend ? " — falta el valor hora" : ""}`, sg(cp.pagoFer));
      for (const t of lista) lin(`${esc((feriadoDe(t.fecha) || {}).nombre || "Feriado")} · ${fechaDMA(t.fecha)} · ${fmtHoras(t.horas)} hs${vh ? ` × ${arsExact(vh)}` : ""}`, vh ? ars(t.horas * vh) : "", "ap-sub");
    };
    if (f.soloSac) {
      lin(`Aguinaldo (lo semanal se paga cada semana, en la Liq. semanal)`, sg(f.sac));
    } else if (f.reg === "blanco") {
      lin("Sueldo: todo por recibo", "");
      if (c.pagoFer) ferLineas(c, desde, hasta);
    } else {
      const partes = c.etapas ? c.etapas.filter(p => p.tipo !== "semanal") : [{ tipo: emp.tipo, emp, c }];
      for (const p of partes) {
        const cp = p.c;
        if (c.etapas) lin(`<b>${tipoLabel[p.tipo]} · del ${fechaDMA(p.desde)} al ${fechaDMA(p.hasta)}</b>`, "");
        const prop = cp.prop && !cp.prop.off ? ` · proporcional ${cp.prop.dias}/30 días (${esc(cp.prop.motivo)})` : "";
        lin(p.tipo === "servicio" ? "Acuerdo del mes" : p.tipo === "porhora" ? `Sueldo: ${fmtHoras(cp.horasMes)} hs × ${arsExact(cp.valorHora)}${prop}`
          : cp.negroPct != null ? `Sueldo del mes (recibo + ${fmtPct(cp.negroPct)})` : `Sueldo del mes${prop}`, ars(cp.pagoBase));
        if (cp.pagoExtra) lin(extraDetalleTxt(cp.hsExtra, cp.hsReg ? extraRegMes(p.emp, anio, m) : [], cp.hsReemp, reempTexto(emp.id, ...tramoMes(p.emp, anio, m))) + ` × ${arsExact(cp.valorHora)}`, sg(cp.pagoExtra));
        if (cp.plus && cp.plus.pct && (cp.plus.off || cp.plus.monto)) lin(`Plus ${fmtPct(cp.plus.pct)}${cp.plus.off ? " (este mes no se paga)" : ""}`, cp.plus.off ? "—" : sg(cp.plus.monto));
        if (cp.pagoFer) ferLineas(cp, ...tramoMes(p.emp, anio, m));
        if (cp.descuentos) lin("Descuentos", sg(-cp.descuentos));
      }
      if (c.sac && c.sac.monto) lin("Aguinaldo", sg(c.sac.monto));
      const bruto = r2(partes.reduce((t, p) => t + p.c.pagoBase + p.c.pagoExtra + (p.c.plus ? +p.c.plus.monto || 0 : 0) + (+p.c.pagoFer || 0) - (+p.c.descuentos || 0), 0)
        + (c.sac ? +c.sac.monto || 0 : 0));
      const adel = r2(partes.reduce((t, p) => t + (+p.c.adelantos || 0), 0));
      let va = bruto;
      if (f.reg === "mixto" && f.q.rb) {
        lin(`<b>Total del mes</b>`, `<b>${ars(bruto)}</b>`, "ap-res");
        lin(`Va por recibo (en blanco)${f.q.rb.neto !== f.q.blanco ? ` — se toma un recibo de mes común: el de ${MESES[m]} ${MOTIVO_REC[f.q.rb.motivo] || "es especial"} (${ars(f.q.blanco)})` : ""}`, sg(-f.q.rb.neto));
        va -= f.q.rb.neto;
      }
      if (adel) { lin(adelDetalleTxt(adelRegMes(emp.id, anio, m), +((mov[k(emp.id, anio, m)] || {}).adelantos || 0)).replace("Adelantos", "Adelantos ya entregados"), sg(-adel)); va -= adel; }
      if (f.transf) { lin("Se le paga por transferencia (no va al sobre)", sg(-f.recBanco)); va -= f.recBanco; }
      if (c.etapas && c.etapas.some(p => p.tipo === "semanal")) lin("Lo semanal de este mes se paga cada semana, en la Liq. semanal", "", "ap-sub");
      if (f.debe) lin(`Los adelantos superan lo que le toca: <b>debe ${ars(f.debe)}</b>, no se le entrega nada`, "", "adel-neg");
      else if (va <= -1) { lin("Lo descontado supera el total: en negro no queda nada", sg(-va)); va = 0; }
      const ajuste = r2(f.negro - Math.max(0, va));
      if (!f.debe && Math.abs(ajuste) >= 1) lin(f.reg === "mixto" && c.pagoFer && ajuste > 0 ? "Los feriados van siempre en mano, aunque el recibo cubra el acuerdo" : "Ajuste", sg(ajuste));
    }
    lin("<b>En negro</b>", `<b>${ars(f.negro)}</b>`, "ap-res");
    if (f.recEfvo) lin("En blanco (el recibo, se le paga en efectivo)", sg(f.recEfvo));
    if (f.recBanco && !f.transf) lin(`🏦 El recibo (${ars(f.recBanco)}) va por banco: no va al sobre`, "", "ap-sub");
    lin("<b>A entregar</b>", `<b>${ars(f.total)}</b>`, "ap-res ap-fin");
    if (pagosCaja && apPagos(f, anio, m).length) {
      for (const p of apPagos(f, anio, m)) lin(`Pagado · ${fechaDMA(p.dia)} · ${esc(p.lugar)}${p.cargadoPor ? " · " + esc(p.cargadoPor) : ""}`, sg(-p.monto), "ap-sub");
      const falta = r2(f.total - apPagado(f, anio, m));
      lin(falta >= 1 ? "<b>Falta pagar</b>" : falta <= -1 ? "<b>Se pagó de más</b>" : "<b>Pagado completo</b>", Math.abs(falta) >= 1 ? `<b>${ars(Math.abs(falta))}</b>` : "", "ap-res");
    }
    return `<div class="ap-info">${tipoMesLabel(emp, anio, m)}${emp.tipo === "servicio" ? "" : " · " + sitLabel(f.reg, negroPctMes(emp, anio, m))}</div>
      <table class="ap-lineas"><tbody>${L.map(([t, v, cls]) => `<tr class="${cls}"><td>${t}</td><td class="r">${v}</td></tr>`).join("")}</tbody></table>`;
  }

  const apAbiertos = new Set();     // filas desplegadas de A pagar (se recuerdan mientras la app está abierta)
  function abrirAPagar() {
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    const anio = anioL, m = mes;
    const r = resumenAPagar(anio, m);
    const conEfvo = r.filas.filter(f => f.total > 0.005);
    const prep = apLeer(anio, m);
    if (pagosCaja) conEfvo.forEach(f => { if (apPagado(f, anio, m) >= f.total - 0.5) prep.add(f.emp.id); });
    const nPrep = () => conEfvo.filter(f => prep.has(f.emp.id)).length;
    card.classList.add("doc", "ancho");
    document.body.classList.add("print-doc");
    card.innerHTML = `<div class="recibo ap-doc" style="border:none;box-shadow:none;padding:0;max-width:100%">
      <h4 style="margin-bottom:4px">A pagar en efectivo — ${MESES[m]} ${anio}</h4>
      ${adelCajaPendHTML()}
      <p class="hist-ayuda" style="margin:0 0 12px">Mes trabajado: se paga a principios de <b>${mesDeCobro(anio, m)}</b>.
        Ya están descontados los adelantos.${pagosCaja ? ` Se paga desde la caja: egreso <b>«Sueldos»</b> con la persona y el mes de ${MESES[m]}. Se tilda solo cuando está pagado completo.` : ""}</p>
      <div class="ap-tot">
        <div class="ap-box ap-efvo"><span>Efectivo a preparar</span><b>${ars(r.totEfvo)}</b><small>${r.nEfvo} persona${r.nEfvo === 1 ? "" : "s"}</small></div>
        <div class="ap-box"><span>Por banco</span><b>${ars(r.totBanco)}</b><small>${r.nBanco} transferencia${r.nBanco === 1 ? "" : "s"}</small></div>
        <div class="ap-box no-print"><span>${pagosCaja ? "Ya pagados" : "Ya preparados"}</span><b id="ap_prep">${nPrep()} de ${conEfvo.length}</b><small>${pagosCaja ? "según los pagos de sueldo de la caja" : "se guarda: lo ves desde cualquier dispositivo"}</small></div>
      </div>
      ${r.filas.length ? `<div class="ap-plegar no-print"><button type="button" class="adel-rango" id="ap_todos">${r.filas.every(f => apAbiertos.has(f.emp.id)) ? "Plegar todo" : "Desplegar todo"}</button>
        <span class="mut">Tocá un nombre para ver de dónde sale lo que se le entrega.</span></div>
      <table class="tbl ap-tbl"><thead><tr>
          <th class="c">✓</th><th>Empleado</th><th class="r">En negro</th><th class="r" title="Lo del recibo: si cobra por banco no va al sobre">En blanco</th><th class="r">A entregar</th>${pagosCaja ? `<th class="r" title="Lo que ya salió de la caja como pago de sueldo de este mes">Pagado</th>` : ""}
        </tr></thead><tbody>
        ${r.filas.map(f => `<tr class="${prep.has(f.emp.id) ? "ap-ok" : ""}" data-aprow="${f.emp.id}">
          <td class="c">${f.total > 0.005 ? `<input type="checkbox" data-ap="${f.emp.id}"${prep.has(f.emp.id) ? " checked" : ""}${pagosCaja ? ` disabled title="Se tilda solo cuando la caja tiene el pago completo"` : puede("liquidacion") ? "" : " disabled"}>` : ""}</td>
          <td class="ap-nom" data-apver="${f.emp.id}" title="Tocá para ver de dónde sale"><span class="ap-chev" aria-hidden="true"></span><b>${esc(f.emp.nombre)}</b></td>
          <td class="r">${f.debe ? `<span class="adel-neg" title="Los adelantos superan lo que le corresponde en negro">debe ${ars(f.debe)}</span>` : f.negro ? ars(f.negro) : f.transf ? `<span class="mut">🏦 transferencia</span>` : GUION}</td>
          <td class="r">${f.recEfvo ? ars(f.recEfvo) : f.recBanco && !f.transf ? `<span class="mut">🏦 banco</span>` : GUION}</td>
          <td class="r"><b>${f.total > 0.005 ? ars(f.total) : GUION}</b></td>${pagosCaja ? `<td class="r">${apPagado(f, anio, m) ? ars(apPagado(f, anio, m)) : GUION}</td>` : ""}
        </tr>
        <tr class="ap-det" data-apdet="${f.emp.id}"${apAbiertos.has(f.emp.id) ? "" : " hidden"}><td></td><td colspan="${pagosCaja ? 5 : 4}">${apDetalleHTML(f, anio, m)}</td></tr>`).join("")}
        </tbody><tfoot><tr><td></td><td>Total en efectivo</td>
          <td class="r">${ars(r2(r.filas.reduce((s, f) => s + Math.max(0, f.negro), 0)))}</td>
          <td class="r">${ars(r2(r.filas.reduce((s, f) => s + f.recEfvo, 0)))}</td>
          <td class="r" style="font-size:15px">${ars(r.totEfvo)}</td>${pagosCaja ? `<td class="r">${ars(r2(r.filas.reduce((s, f) => s + apPagado(f, anio, m), 0)))}</td>` : ""}</tr></tfoot></table>`
        : `<div class="empty-state">No hay nada para pagar en efectivo en ${MESES[m]}.</div>`}
      ${r.faltan.length ? `<div class="banner-warn" style="margin-top:12px"><b>Sin recibo de ${MESES[m]}:</b> ${r.faltan.map(e => esc(e.nombre)).join(", ")}.
        Hasta cargarlo no se sabe cuánto va en mano: no están en el total.</div>` : ""}
      ${r.sinSueldo.length ? `<div class="banner-warn" style="margin-top:12px"><b>Sin sueldo cargado en ${MESES[m]}:</b> ${r.sinSueldo.map(e => esc(e.nombre)).join(", ")}.
        Cargalo en la liquidación (o con ⬇ Cargar sueldos): no están en el total.</div>` : ""}
      ${r.filas.some(f => f.debe) ? `<p class="rec-nota">Los que dicen <b>debe</b> recibieron más en adelantos de lo que les toca en negro: no se les entrega nada.</p>` : ""}
      ${r.semanales.length ? `<p class="rec-nota">No incluye a los <b>semanales</b> (${r.semanales.map(e => esc(e.nombre)).join(", ")}): se pagan cada semana, en la Liq. semanal.
        Tampoco los pagos libres ni los sueltos, que ya se pagaron al cargarlos.</p>` : ""}
    </div>
    <div class="modal-actions no-print" style="margin-top:16px">
      <button class="btn-primary" id="ap_print">🖨 Imprimir / PDF</button>
      ${conEfvo.length && !pagosCaja ? `<button class="btn-sec" id="ap_limpiar">Destildar todo</button>` : ""}
      <button class="btn-sec" id="ap_cerrar">Cerrar</button>
    </div>`;
    back.classList.add("show");
    card.querySelector("#ap_cerrar").onclick = cerrarModalPago;
    card.querySelector("#ap_print").onclick = () => window.print();
    // Desplegar uno (tocando su nombre) o todos
    const verDet = (id, on) => {
      on ? apAbiertos.add(id) : apAbiertos.delete(id);
      const tr = card.querySelector(`[data-apdet="${id}"]`); if (tr) tr.hidden = !on;
      const fila = card.querySelector(`[data-aprow="${id}"]`); if (fila) fila.classList.toggle("ap-abierta", on);
    };
    card.querySelectorAll("[data-apver]").forEach(td => { verDet(+td.dataset.apver, apAbiertos.has(+td.dataset.apver)); td.onclick = () => verDet(+td.dataset.apver, !apAbiertos.has(+td.dataset.apver)); });
    const bt = card.querySelector("#ap_todos");
    if (bt) bt.onclick = () => {
      const on = !r.filas.every(f => apAbiertos.has(f.emp.id));
      r.filas.forEach(f => verDet(f.emp.id, on));
      bt.textContent = on ? "Plegar todo" : "Desplegar todo";
    };
    const pintar = () => {
      card.querySelectorAll("[data-aprow]").forEach(tr => tr.classList.toggle("ap-ok", prep.has(+tr.dataset.aprow)));
      card.querySelectorAll("[data-ap]").forEach(c => { c.checked = prep.has(+c.dataset.ap); });
      const el = card.querySelector("#ap_prep"); if (el) el.textContent = `${nPrep()} de ${conEfvo.length}`;
    };
    card.querySelectorAll("[data-ap]").forEach(chk => chk.onchange = async () => {
      const id = +chk.dataset.ap, on = chk.checked;
      on ? prep.add(id) : prep.delete(id); pintar();
      if (!(await apGuardar(anio, m, [id], on))) { on ? prep.delete(id) : prep.add(id); pintar(); }
    });
    const lim = card.querySelector("#ap_limpiar");
    if (lim) lim.onclick = async () => {
      const ids = conEfvo.map(f => f.emp.id).filter(id => prep.has(id));
      if (!ids.length) return;
      ids.forEach(id => prep.delete(id)); pintar();
      if (!(await apGuardar(anio, m, ids, false))) { ids.forEach(id => prep.add(id)); pintar(); }
    };
  }

  /* ============================================================
     CERRAR MES — foto + bloqueo
       · Solo meses que ya terminaron.
       · Al cerrar se guarda la FOTO de cada empleado: cuánto
         cobró, cuánto costó y de qué se compuso. El servidor bloquea todo lo
         que cambiaría la plata de ese mes hasta reabrirlo.
       · El Resumen (gráfico, año, por empleado) usa la foto: un mes
         cerrado no se mueve aunque después se toque una ficha. Si los números
         en vivo difieren de la foto, se avisa.
       · Reabrir pide un motivo; cerrar y reabrir quedan en el registro.
     ============================================================ */
  const cierreDe = (anio, mes) => cierres[`${anio}-${mes}`] || null;
  // ¿Algún día de esa semana (lunes a sábado) cae en un mes cerrado?
  const semanaCerrada = (lunes) => { const s = addDias(lunes, 5); return !!(cierreDe(lunes.getFullYear(), lunes.getMonth()) || cierreDe(s.getFullYear(), s.getMonth())); };
  const fechaHoraCorta = (ts) => { const [d, h] = String(ts).split(" "); const [y, m, dd] = d.split("-"); return `${dd}/${m}/${y}${h ? " " + h.slice(0, 5) : ""}`; };

  /* La foto se arma con TODOS los empleados, con las mismas cuentas de la liquidación. */
  function armarFoto(anio, mes) {
    const filas = [];
    for (const emp of empleados) {
      const q = cuadroMes(emp, anio, mes), c = q.c;
      if (q.faltaRecibo) {
        if (c.cuenta) filas.push({ empId: emp.id, nombre: emp.nombre, tipo: emp.tipo, reg: q.reg, faltaRecibo: true,
                                   negro: 0, blanco: 0, cobra: 0, costo: 0, adel: 0 });
        continue;
      }
      if (Math.abs(q.costo || 0) < 0.005 && Math.abs(q.cobra || 0) < 0.005) continue;
      filas.push({ empId: emp.id, nombre: emp.nombre, tipo: emp.tipo, reg: q.reg,
        negro: r2(q.negro || 0), blanco: r2(q.blanco || 0), cobra: r2(q.cobra || 0), costo: r2(q.costo || 0), adel: r2(q.adel || 0),
        base: r2(c.pagoBase || 0), extra: r2(c.pagoExtra || 0), plus: r2((c.plus && c.plus.monto) || 0),
        sac: r2((c.sac && c.sac.monto) || 0), fer: r2(c.pagoFer || 0), descuentos: r2(c.descuentos || 0) });
    }
    const sS = r2(totalSueltosMes(anio, mes));
    const sueltos = sS ? [{ monto: sS }] : [];
    const ok = filas.filter(f => !f.faltaRecibo);
    const totales = {
      negro: r2(ok.reduce((t, f) => t + f.negro + f.adel, 0) + sS),
      blanco: r2(ok.reduce((t, f) => t + f.blanco, 0)),
      cobra: r2(ok.reduce((t, f) => t + f.cobra, 0) + sS),
      costo: r2(ok.reduce((t, f) => t + f.costo, 0) + sS),
    };
    return { version: 2, filas, sueltos, totales };    // 2 = en mano en pesos enteros
  }

  async function abrirCerrarMes() {
    const anio = anioL, m = mes;
    /* Antes de la foto: se guarda lo tipeado que todavía esperaba, y se
       releen los datos del servidor (lo que cargó otra persona también). */
    {
      const back0 = document.getElementById("modalPago"), card0 = document.getElementById("modalPagoCard");
      card0.innerHTML = `<h4>🔒 Cerrar ${MESES[m]} ${anio}</h4><div class="loader">Guardando lo pendiente y releyendo los datos…</div>`;
      back0.classList.add("show");
      try { await guardarPendientes(); await cargar(); }
      catch (e) { cerrarModalPago(); toast("No se pudieron releer los datos: " + e.message, true); return; }
    }
    const foto = armarFoto(anio, m);
    const faltan = foto.filas.filter(f => f.faltaRecibo).map(f => f.nombre);
    const sinSueldo = empleados.filter(e => { const c = costoMensualEmpleado(e, anio, m);
      return c.cuenta && c.sinCargar && (c.etapas ? c.etapas.some(p => p.tipo !== "semanal") : ["mensual", "porhora", "servicio"].includes(e.tipo))
        && negroPctMes(e, anio, m) == null; }).map(e => e.nombre);   // con % fijo lo que falta es el recibo, no el sueldo
    // Semanas que se le liquidan y quedaron destildadas (sin pagar): no entran en la foto
    const semSinPagar = [];
    for (const e of empleados) for (const p of etapasMes(e, anio, m)) if (p.tipo === "semanal")
      for (const sm of semanasDelMesEmp(p.emp, anio, m)) if (sm.aplica && !sm.pagada) semSinPagar.push(`${e.nombre} (semana del ${fmtDia(sm.lunes)})`);
    // Faltas u horas de más/menos de la planilla que nadie descontó, pagó ni descartó
    const sinResolver = [];
    const per = `${anio}-${m}`;
    for (const e of empleados) {
      if (!e.enAsistencia || (e.tipo !== "mensual" && e.tipo !== "porhora")) continue;
      if (!costoMensualEmpleado(e, anio, m).cuenta) continue;
      const dv = desviosPeriodo(e, new Date(anio, m, 1), new Date(anio, m + 1, 0));
      const pend = [];
      if (dv.faltas.length && !sugMap[sugKey("m", e.id, per, "faltas")]) pend.push(`${dv.faltas.length} falta${dv.faltas.length === 1 ? "" : "s"}`);
      if (dv.hsMas > 0 && !sugMap[sugKey("m", e.id, per, "hsmas")]) pend.push(`+${fmtHoras(dv.hsMas)} hs`);
      if (dv.hsMenos > 0 && !sugMap[sugKey("m", e.id, per, "hsmenos")]) pend.push(`−${fmtHoras(dv.hsMenos)} hs`);
      if (pend.length) sinResolver.push(`${e.nombre} (${pend.join(", ")})`);
    }
    for (const e of empleados) {                         // debe del mes anterior sin decidir
      const d = debeAnterior(e, anio, m);
      if (d && !d.st && costoMensualEmpleado(e, anio, m).cuenta) sinResolver.push(`${e.nombre} (debe ${ars(d.monto)} de ${MESES[d.mes]})`);
    }
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    card.innerHTML = `<h4>🔒 Cerrar ${MESES[m]} ${anio}</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">Se guarda una <b>foto</b> de lo que cobró y costó cada uno.
        Después <b>no se puede cambiar nada</b> que mueva la plata de ${MESES[m]} (sueldos, extras, adelantos, recibos, pagos,
        turnos, asistencia, vacaciones) hasta que lo reabras. El Resumen usa la foto.</p>
      <table class="tbl ap-tbl" style="margin-bottom:10px"><thead><tr><th class="r">Personas</th><th class="r">Cobran</th><th class="r">Costo</th></tr></thead><tbody>
        <tr><td class="r">${foto.filas.filter(f => !f.faltaRecibo).length}</td><td class="r">${ars(foto.totales.cobra)}</td><td class="r"><b>${ars(foto.totales.costo)}</b></td></tr>
      </tbody></table>
      ${faltan.length ? `<div class="banner-warn"><b>Sin recibo:</b> ${faltan.map(esc).join(", ")}. Si cerrás así, su parte de ${MESES[m]} queda AFUERA de la foto.</div>` : ""}
      ${sinSueldo.length ? `<div class="banner-warn"><b>Sin sueldo cargado:</b> ${sinSueldo.map(esc).join(", ")}.</div>` : ""}
      ${semSinPagar.length ? `<div class="banner-warn"><b>Semanas sin tildar como pagadas</b> (no entran en la foto): ${semSinPagar.map(esc).join(", ")}.</div>` : ""}
      ${sinResolver.length ? `<div class="banner-warn"><b>Planilla sin resolver</b> (faltas u horas que nadie descontó, pagó ni descartó): ${sinResolver.map(esc).join(", ")}. Se resuelven tocando sus turnos en la Liq. mensual.</div>` : ""}
      <div class="modal-actions">
        <button class="btn-primary" id="cm_ok">🔒 Cerrar ${MESES[m]}</button>
        <button class="btn-sec" id="cm_cancel">Cancelar</button>
      </div>`;
    back.classList.add("show");
    card.querySelector("#cm_cancel").onclick = cerrarModalPago;
    card.querySelector("#cm_ok").onclick = conCandado("cierre", async () => {
      const avisos = [...faltan.map(n => `${n}: sin recibo`), ...sinSueldo.map(n => `${n}: sin sueldo`), ...semSinPagar.map(n => `${n}: sin pagar`), ...sinResolver];
      if (avisos.length && !confirm(`Quedan cosas pendientes:\n\n· ${avisos.join("\n· ")}\n\n¿Cerrar ${MESES[m]} igual?`)) return;
      // Último control: si algo cambió mientras esta ventana estaba abierta, se vuelve a revisar
      try { await guardarPendientes(); await cargar(); }
      catch (e) { toast("NO se cerró: " + e.message, true); return; }
      const fotoFinal = armarFoto(anio, m);
      if (Math.abs(fotoFinal.totales.costo - foto.totales.costo) > 0.5) {
        toast(`Algo cambió mientras tanto (el costo pasó de ${ars(foto.totales.costo)} a ${ars(fotoFinal.totales.costo)}): revisalo de nuevo.`, true);
        abrirCerrarMes(); return;
      }
      const r = await api("cerrar_mes", { anio, mes: m, foto: fotoFinal });
      if (!r || !r.ok) {
        const mot = { mes_no_termino: "el mes todavía no terminó", ya_cerrado: "ya estaba cerrado", sin_foto: "no se pudo armar la foto" };
        toast("NO se cerró: " + ((r && (mot[r.error] || r.detalle || r.error)) || "sin respuesta del servidor"), true); return;
      }
      cerrarModalPago();
      await cargar(); render();
      toast(`${MESES[m]} ${anio} cerrado. Costo de la foto: ${ars(foto.totales.costo)}.`);
    });
  }

  async function reabrirMes() {
    const motivo = prompt(`¿Por qué reabrís ${MESES[mes]} ${anioL}? (queda anotado en el registro)`);
    if (motivo == null) return;
    if (motivo.trim().length < 3) { toast("Escribí un motivo para reabrir.", true); return; }
    const r = await api("reabrir_mes", { anio: anioL, mes, motivo: motivo.trim() });
    if (!r || !r.ok) { toast("NO se reabrió: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
    await cargar(); render();
    toast(`${MESES[mes]} ${anioL} reabierto. Acordate de volver a cerrarlo cuando termines.`);
  }

  /* ============================================================
     REGISTRO DE CAMBIOS — quién cambió qué y cuándo (lo anota el servidor)
     ============================================================ */
  let regDesde = isoDate(addDias(HOY, -30)), regHasta = isoDate(HOY), regBusca = "", regQuien = "";
  const nomEmp = (id) => (empleados.find(e => e.id === +id) || {}).nombre || (id ? `#${id}` : "");
  function describirRegistro(r) {
    const d = { ...(r.detalle || {}), ...((r.detalle || {}).campos || {}) }, b = d.borrado || {};
    const per = (a, m) => (a != null && m != null) ? `${MESES[+m]} ${a}` : "";
    const mon = (v) => ars(+v || 0);
    const semAg = (x) => `${+x.sem === 1 ? "1er" : "2do"} semestre ${esc(x.anio)}`;
    switch (r.accion) {
      case "save_mov": {
        const p = [];
        if (d.valor != null && d.valor !== "") p.push(`sueldo ${mon(d.valor)}`);
        if (+d.extra) p.push(`${d.extra} hs extra`);
        if (+d.descuentos) p.push(`descuentos ${mon(d.descuentos)}`);
        if (+d.plusOff) p.push("plus apagado");
        if (+d.sacOff) p.push("aguinaldo apagado");
        if (+d.propOff) p.push("proporcional apagado");
        return `Liq. mensual · <b>${esc(nomEmp(d.empId))}</b> · ${per(d.anio, d.mes)}${p.length ? ": " + p.join(", ") : ""}`;
      }
      case "save_mov_sem": return `Liq. semanal · <b>${esc(nomEmp(d.empId))}</b> · semana del ${esc(d.lunes || "")}: ${d.pagado == null ? "" : +d.pagado ? "pagada" : "SIN pagar"}${d.valor != null && d.valor !== "" ? `, monto ${mon(d.valor)}` : ""}${+d.extra ? `, ${d.extra} hs extra` : ""}${+d.descuentos ? `, descuentos ${mon(d.descuentos)}` : ""}`;
      case "save_empleado": return `Ficha de <b>${esc(d.nombre || nomEmp(d.id))}</b>${d.id ? "" : " (alta)"} · ${esc(d.registracion === "mixto" && d.tipo === "mensual" && +d.negroPct > 0 ? `Mixto · ${fmtPct(d.negroPct)} en negro` : regLabel[d.registracion] || "")} · ${esc(tipoLabel[d.tipo] || "")}${
        d.acuerdoCambio && d.acuerdoCambio.quitado ? ` · <b>quitó el cambio de acuerdo del ${esc(fechaDMA(d.acuerdoCambio.desde))}</b> (${esc(tipoLabel[d.acuerdoCambio.deTipo] || "")}): vuelve a ${esc(tipoLabel[d.acuerdoCambio.tipo] || "")}`
        : d.acuerdoCambio ? ` · <b>cambio de acuerdo desde el ${esc(fechaDMA(d.acuerdoCambio.desde))}</b>: ${esc(tipoLabel[d.acuerdoCambio.deTipo] || "")} → ${esc(tipoLabel[d.acuerdoCambio.tipo] || "")}${d.acuerdoCambio.nota ? ` (${esc(d.acuerdoCambio.nota)})` : ""}` : ""}`;
      case "agui_pagar": return `Pagó aguinaldo ${semAg(d)} a <b>${esc(d.nombre || nomEmp(d.empId))}</b>: ${mon(d.monto)} ${d.medio === "banco" ? "por banco" : "en mano"} el ${esc(fechaDMA(d.fecha))} · falta ${mon(d.saldo)}`;
      case "agui_anular": return `Anuló un pago de aguinaldo ${semAg(b)} a <b>${esc(b.nombre || nomEmp(b.empId))}</b>: ${mon(b.monto)} ${b.medio === "banco" ? "por banco" : "en mano"} del ${esc(fechaDMA(b.fecha || ""))} (lo había cargado ${esc(b.quien || "")})`;
      case "agui_recibo_guardar": return `Recibo de aguinaldo ${semAg(d)} de <b>${esc(d.nombre || nomEmp(d.empId))}</b>: neto ${mon(d.neto)}${d.antes != null ? ` (reemplazó uno de ${mon(d.antes)})` : ""}`;
      case "agui_recibo_borrar": return `Borró el recibo de aguinaldo ${semAg(d)} de <b>${esc(d.nombre || nomEmp(d.empId))}</b> (neto ${mon(d.neto)})`;
      case "agui_guardar": {
        const a = d.antes || {}, p = [], cs = (l) => (l || []).map(x => `${fechaDMA(x.fecha)} ${mon(x.monto)}`).join(" · ");
        if (+a.corresponde !== +d.corresponde) p.push(+d.corresponde ? "<b>le corresponde</b>" : "<b>no le corresponde</b>");
        if ((a.monto ?? null) !== (d.monto ?? null)) p.push(d.monto == null ? "sacó el monto en mano" : `en mano ${mon(d.monto)}${a.monto != null ? ` (antes ${mon(a.monto)})` : ""}`);
        if ((d.cuotas || []).length && cs(a.cuotas) !== cs(d.cuotas)) p.push(`cuotas: ${cs(d.cuotas)}`);
        return `Aguinaldo ${semAg(d)} de <b>${esc(d.nombre || nomEmp(d.empId))}</b>: ${p.join(" · ") || "sin cambios"}`;
      }
      case "sin_coffit": return `Quedó solo SABOR Y AROMA: se borraron las ${+d.fichas || 0} fichas de COFFIT (pasó al ERP)`;
      case "nombre_caja": return `Nombre de <b>${esc(d.nombre || "")}</b> igualado al de la caja del ERP (antes «${esc(d.antes || "")}»)`;
      case "delete_empleado": return `Eliminó la ficha de <b>${esc(d.nombre || "#" + d.id)}</b>`;
      case "save_adelantos": return `Adelantos: ${(d.items || []).map(i => `<b>${esc(nomEmp(i.empId))}</b> ${mon(i.monto)}`).join(" · ")}`;
      case "save_horas_extra": return `Horas extra · <b>${esc(nomEmp(d.empId))}</b>: ${esc(fmtHoras(d.horas))} hs el ${esc(fechaDMA(d.fecha || ""))}${d.nota ? " · " + esc(d.nota) : ""}`;
      case "delete_horas_extra": return `Borró horas extra de <b>${esc(nomEmp(d.empId))}</b>: ${esc(fmtHoras(b.horas))} hs del ${esc(fechaDMA(b.fecha || ""))}${b.nota ? " · " + esc(b.nota) : ""}`;
      case "delete_adelanto": return `Borró un adelanto de <b>${esc(nomEmp(d.empId))}</b>: ${mon(b.monto)} (${esc(b.fecha || "")})`;
      case "save_pago_libre": return `Pago suelto a <b>${esc(d.nombre || nomEmp(d.empId))}</b>: ${mon(d.monto)} (${esc(d.fecha || "")})${d.nota ? " · " + esc(d.nota) : ""}`;
      case "delete_pago_libre": return `Borró un pago suelto a <b>${esc(b.nombre || nomEmp(d.empId))}</b>: ${mon(b.monto)} (${esc(b.fecha || "")})`;
      case "save_turno_refuerzo": return `Turno de refuerzo · <b>${esc(nomEmp(d.empId))}</b> · ${esc(d.fecha || "")} ${esc(d.desde || "")}–${esc(d.hasta || "")}`;
      case "delete_turno_refuerzo": return `Borró un turno de <b>${esc(nomEmp(d.empId))}</b> (${esc(b.fecha || "")})`;
      case "marcar_asistencia": return `Asistencia · <b>${esc(nomEmp(d.empId))}</b> · ${esc(d.fecha || "")}${d.franja ? ` franja ${d.franja}` : ""}: ${+d.franco ? "franco" : +d.estado ? "vino" : "faltó"}${d.desde ? ` ${esc(d.desde)}–${esc(d.hasta || "")}` : ""}${+d.ajuste ? ` (${d.ajuste > 0 ? "+" : ""}${d.ajuste} hs)` : ""}`;
      case "save_recibo": return `Recibo de <b>${esc(nomEmp(d.empId))}</b> · ${per(d.anio, d.mes)}: neto ${mon(d.neto)}, costo ${mon(d.costo_total)} (${d.origen === "pdf" ? "PDF" : "a mano"})`;
      case "delete_recibo": return `Borró el recibo de <b>${esc(nomEmp(d.empId))}</b> · ${per(b.anio, b.mes)}`;
      case "save_vacacion": return `Vacaciones de <b>${esc(nomEmp(d.empId))}</b>: ${esc(d.desde || "")} → ${esc(d.hasta || "")}`;
      case "delete_vacacion": return `Borró vacaciones de <b>${esc(nomEmp(d.empId))}</b>: ${esc(b.desde || "")} → ${esc(b.hasta || "")}`;
      case "vac_manual_guardar": return `Vacaciones de <b>${esc(d.nombre || nomEmp(d.empId))}</b> en ${esc(String(d.periodo || ""))}: anotó <b>${esc(String(d.dias || 0))} días ya tomados</b> (sin fechas)${d.nota ? ` · ${esc(d.nota)}` : ""}`;
      case "vac_manual_borrar": return `Vacaciones de <b>${esc(nomEmp(d.empId))}</b> en ${esc(String(b.periodo || ""))}: borró ${esc(String(b.dias || 0))} días ya tomados (sin fechas)`;
      case "vac_periodo": return `Vacaciones de <b>${esc(nomEmp(d.empId))}</b> (${esc(d.desde || "")} → ${esc(d.hasta || "")}): pasan a contar para ${esc(String(d.periodo || ""))}${d.antes ? ` (antes ${esc(String(d.antes))})` : ""}`;
      case "vac_corresponde": return `Vacaciones de <b>${esc(nomEmp(d.empId))}</b> en ${esc(String(d.periodo || ""))}: ${d.dias === "" || d.dias == null ? "se quitaron los días que le correspondían" : `le corresponden ${esc(String(d.dias))} días`}${d.antes != null ? ` (antes ${esc(String(d.antes))})` : ""}`;
      case "cerrar_mes": return `🔒 <b>Cerró ${per(d.anio, d.mes)}</b> · costo ${mon(d.costo)}`;
      case "reabrir_mes": return `🔓 <b>Reabrió ${per(d.anio, d.mes)}</b> · motivo: ${esc(d.motivo || "")}`;
      case "usuario_guardar": return `Usuario <b>${esc(d.nombre || "")}</b>${d.pinCambiado ? " · PIN nuevo" : ""}${+d.activo === 0 ? " · desactivado" : ""}${d.montos ? " · ve montos" : ""}`;
      case "usuario_borrar": return `Borró el usuario <b>${esc(d.nombre || "")}</b>`;
      // Registros (locales, francos, reemplazos, vacaciones)
      case "reg_local_guardar": return `Local <b>${esc(d.nombre || "")}</b>${d.id ? (+d.activo ? "" : " · desactivado") : " · nuevo"}`;
      case "reg_local_asignar": return `Local · <b>${esc(d.nombre || nomEmp(d.empId))}</b> desde ${esc(d.desde || "")}: ${+d.localId ? esc((locales.find(l => l.id === +d.localId) || {}).nombre || "#" + d.localId) : "sin local"}`;
      case "reg_local_quitar_cambio": return `Local · <b>${esc(nomEmp(d.empId))}</b>: quitó el cambio del ${esc(d.desde || "")}`;
      case "reg_franco": return `Franco · <b>${esc(d.nombre || nomEmp(d.empId))}</b> · ${esc(d.fecha || "")}${+d.franja ? (+d.franja === 1 ? " (mañana)" : " (tarde)") : ""}: ${+d.on ? "marcado" : "quitado"}`;
      case "reg_reemplazo": return `Reemplazo · <b>${esc(d.nombre || nomEmp(d.empId))}</b> · ${esc(d.fecha || "")}: ${+d.reemplazoId ? `lo cubre <b>${esc(d.reemplazo || nomEmp(d.reemplazoId))}</b> (${esc(String(d.horas || 0))} hs${+d.extra ? " extra" : ", sin pagar extra"})` : "sin cubrir"}`;
      case "reg_reemplazo_restaurar": return `Reemplazo · <b>${esc(nomEmp(d.empId))}</b> · ${esc(d.fecha || "")}: vuelve al del período de vacaciones`;
      case "reg_vac_guardar": return `Vacaciones de <b>${esc(nomEmp(d.empId))}</b>: ${esc(d.desde || "")} → ${esc(d.hasta || "")}${+d.reemplazoId ? ` · las cubre <b>${esc(nomEmp(d.reemplazoId))}</b>` : ""}`;
      case "reg_vac_reemplazo": return `Vacaciones (#${esc(String(d.vacId || ""))}): ${+d.reemplazoId ? `las cubre <b>${esc(nomEmp(d.reemplazoId))}</b>` : "sin reemplazo"}`;
      case "reg_francos_mes": return `Francos del mes · <b>${esc(d.nombre || nomEmp(d.empId))}</b> · ${esc(d.mes || "")}: ${(d.agregados || []).length ? `puso ${(d.agregados || []).map(x => esc(String(x).slice(8, 10) + "/" + String(x).slice(5, 7))).join(", ")}` : ""}${(d.agregados || []).length && (d.quitados || []).length ? " · " : ""}${(d.quitados || []).length ? `sacó ${(d.quitados || []).map(x => esc(String(x).slice(8, 10) + "/" + String(x).slice(5, 7))).join(", ")}` : ""}`;
      case "reg_vac_borrar": return `Borró vacaciones de <b>${esc(nomEmp(d.empId))}</b>: ${esc(b.desde || "")} → ${esc(b.hasta || "")}`;
      // Feriados
      case "feriado_marcar": return `Feriado ${esc(d.feriado || "")} (${esc(d.fecha || "")}) · <b>${esc(d.nombre || nomEmp(d.empId))}</b>: ${d.trabajo
        ? `trabajó ${esc(String(d.horas || 0))} hs · ${d.modo !== "pago" ? `${d.unidad !== "turno" ? (+d.francos === 0.5 ? "½ día" : "1 día") : +d.francos === 1 ? "1 franco (un turno)" : `${+d.francos || 2} francos (día entero)`}${d.modo === "ambos" ? ` y se le pagan doble ${fmtHoras(+d.horasPago || 0)} hs` : ""}` : "cobra doble"}` : "no trabajó (se sacó)"}${d.francosBorrados && d.francosBorrados.length ? ` · se sacaron ${d.francosBorrados.length} franco${d.francosBorrados.length > 1 ? "s" : ""} del mapa` : ""}${d.francosCubiertos && d.francosCubiertos.length ? ` · cubrió el franco de más del ${d.francosCubiertos.join(", ")}` : ""}`;
      case "feriado_franco": return `Franco por feriado de <b>${esc(d.nombre || nomEmp(d.empId))}</b> (${esc(d.feriado || "")}): ${d.on ? "puso" : "sacó"} el ${esc(d.fecha || "")}${+d.franja ? (+d.franja === 1 ? " mañana" : " tarde") : ""}`;
      case "feriado_guardar": return `Día <b>${esc(d.nombre || "")}</b> (${esc(d.fecha || "")}) · ${d.tipo === "feriado" ? "feriado" : "no laborable"}${d.id ? " · cambiado" : " · nuevo"}${d.marcasBorradas ? ` · se borraron ${d.marcasBorradas} marcas` : ""}${+d.francosBorrados ? ` y ${d.francosBorrados} franco${+d.francosBorrados > 1 ? "s" : ""} del mapa` : ""}`;
      case "feriado_borrar": return `Borró el día <b>${esc(b.nombre || "")}</b> (${esc(b.fecha || "")})${d.marcas ? ` y ${d.marcas} marca${+d.marcas === 1 ? "" : "s"} de quién trabajó` : ""}${+d.francosBorrados ? ` · se sacaron ${d.francosBorrados} franco${+d.francosBorrados > 1 ? "s" : ""} del mapa` : ""}`;
      case "feriados_importar": return `Cargó ${esc(String(d.agregados || 0))} feriados nacionales`;
      default: return esc(r.accion);
    }
  }
  async function renderRegistro() {
    content().innerHTML = `<div class="loader">Cargando el registro…</div>`;
    const r = await api("registro", { desde: regDesde, hasta: regHasta });
    const lista = (r && r.registro) || [];
    const b = sinTildes(regBusca);
    const quienes = [...new Set(lista.map(x => x.quien))].sort();
    const filas = lista.map(x => ({ ...x, txt: describirRegistro(x) }))
      .filter(x => (!regQuien || x.quien === regQuien) && (!b || sinTildes(x.txt.replace(/<[^>]+>/g, "")).includes(b)));
    content().innerHTML = `<div class="page-head"><h3>Registro de cambios</h3></div>
      <p class="hist-ayuda" style="margin:0 0 12px">Cada cambio de plata queda anotado con fecha, hora y quién lo hizo (el dueño o un usuario).
        No se puede borrar ni editar.</p>
      <div class="adel-filtro">
        <label>Desde <input type="date" id="rg_desde" value="${regDesde}"></label>
        <label>Hasta <input type="date" id="rg_hasta" value="${regHasta}"></label>
        <select id="rg_quien"><option value="">Todos</option>${quienes.map(q => `<option${q === regQuien ? " selected" : ""}>${esc(q)}</option>`).join("")}</select>
        <input type="search" id="rg_busca" value="${esc(regBusca)}" placeholder="Buscar (nombre, mes, acción…)">
      </div>
      ${filas.length ? `<div class="tbl-wrap"><table class="tbl reg-tbl"><thead><tr><th>Fecha</th><th>Quién</th><th>Qué cambió</th></tr></thead><tbody>
        ${filas.map(x => `<tr><td style="white-space:nowrap">${fechaHoraCorta(x.fecha)}</td><td style="white-space:nowrap">${esc(x.quien)}</td><td>${x.txt}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="note">${filas.length} cambio${filas.length === 1 ? "" : "s"}${lista.length >= 1000 ? " (se muestran los últimos 1.000 del rango: achicá las fechas para ver más atrás)" : ""}.</p>`
      : `<div class="empty-state">Sin cambios en esas fechas${regBusca || regQuien ? " con ese filtro" : ""}.</div>`}`;
    const $ = (id) => document.getElementById(id);
    $("rg_desde").onchange = (e) => { regDesde = e.target.value; renderRegistro(); };
    $("rg_hasta").onchange = (e) => { regHasta = e.target.value; renderRegistro(); };
    $("rg_quien").onchange = (e) => { regQuien = e.target.value; renderRegistro(); };
    $("rg_busca").onchange = (e) => { regBusca = e.target.value; renderRegistro(); };
  }

  /* ============================================================
     REGISTRAR ADELANTOS — varios empleados de una vez.
     Una sola fecha para la tanda. Cada adelanto va solo a su período:
       mensual / por hora / refuerzo → el mes elegido (por defecto el de
         la fecha: un adelanto de octubre se descuenta de octubre, que se
         paga a principios de noviembre)
       semanal → la semana de la fecha
     Nada se guarda hasta tocar Guardar, y se guarda todo junto o nada.
     ============================================================ */
  let adelForm = null;      // estado del cuadro mientras está abierto
  let modalSucio = false;   // hay montos escritos sin guardar: preguntar antes de cerrar
  const TIPOS_ADEL = ["mensual", "porhora", "refuerzo", "semanal", "servicio"];
  const mesDeFecha = (iso) => { const d = new Date(iso + "T00:00:00"); return { anio: d.getFullYear(), mes: d.getMonth() }; };
  const sinTildes = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const fechaDMA = (iso) => { const [y, m, d] = String(iso).split("-"); return `${d}/${m}/${y}`; };

  /* Celda "Adelantos" de las liquidaciones: SOLO MUESTRA. Los adelantos se
     cargan en un único lugar (botón "Registrar adelantos" de la barra). Tocando
     el total se ve el detalle con fecha y se puede borrar alguno. 'manual' es
     lo que haya quedado tipeado en una casilla vieja (después de la migración
     es 0; se sigue sumando por las dudas, nunca se pierde). */
  function adelCeldaHTML(lista, manual, ref) {
    const tot = sumaMontos(lista) + (+manual || 0);
    if (!(tot > 0)) return GUION;
    const n = lista.length + (+manual > 0 ? 1 : 0);
    return `<button type="button" class="adel-chip" data-adel="${ref}"
      title="Tocá para ver cada adelanto con su fecha, o borrar alguno. Se cargan con «Registrar adelantos».">${ars(tot)}<small> · ${n}</small></button>`;
  }

  // A qué período va el adelanto de este empleado, y cuánto tiene ya en ese período
  function destinoAdelanto(emp0, f) {
    const lunesISO = lunesDeAdelanto(f.fecha), lunes = new Date(lunesISO + "T00:00:00");
    const empS = tipoEn(emp0, f.fecha) === "semanal" ? empSemana(emp0, lunes) : null;
    const emp = empS || emp0;
    if (empS) {
      const aplica = empCuentaSemana(emp, lunes) && !antesDelInicioSemana(emp, lunes);
      /* Una semana SIN PAGAR no cuenta en nada: un adelanto ahí no se
         descontaría ni sumaría al costo (plata que salió y no figura). */
      const pagada = pagadaSem(lunes, movSem[ks(emp.id, lunesISO)]);
      const cerrada = semanaCerrada(lunes);
      const ok = aplica && pagada && !cerrada;
      const motivo = cerrada ? "esa semana cae en un mes cerrado" : !aplica ? "no liquida esa semana"
        : !pagada ? (lunes.getTime() > HOY.getTime() ? "esa semana todavía no empezó" : "esa semana está marcada SIN PAGAR en la Liq. semanal") : "";
      const previos = sumaMontos(adelRegSem(emp.id, lunesISO)) + (+((movSem[ks(emp.id, lunesISO)] || {}).adelantos) || 0);
      return { semanal: true, empSem: emp, lunesISO, lunes, txt: `Semana del ${fmtDia(lunes)}`, ok, motivo, previos };
    }
    const c = costoMensualEmpleado(emp, f.anio, f.mes);
    const cerrado = !!cierreDe(f.anio, f.mes);
    return { semanal: false, txt: `${MESES[f.mes]} ${f.anio}`, ok: !!c.cuenta && !cerrado,
             motivo: cerrado ? "ese mes está cerrado" : c.cuenta ? "" : motivoNoAplica(emp, f.anio, f.mes), previos: c.adelantos || 0, c };
  }
  /* Cuánto le quedaría EN NEGRO (en mano) en ese período después del
     adelanto. Los adelantos SIEMPRE salen de la parte en negro: en Mixto,
     en negro = lo que cobra − recibo − adelantos; el recibo no se toca.
     Si el mes todavía no tiene el sueldo puesto (el que está en curso) o
     falta el recibo de ese mes, se estima (≈) con la ficha y el último
     recibo / el blanco aproximado. null = no hay con qué estimarlo. */
  function quedaAdelanto(emp, f, d, monto) {
    if (!d.ok) return null;
    const reg = d.semanal ? regMes(emp, d.lunes.getFullYear(), d.lunes.getMonth()) : regMes(emp, f.anio, f.mes);
    if (d.semanal) {
      if (reg !== "negro") return null;
      return { v: netoSemanaEmp(d.empSem, movSem[ks(emp.id, d.lunesISO)], d.lunes) - monto, aprox: false };
    }
    const c = d.c;
    let total, aprox = false;
    const pN = negroPctMes(emp, f.anio, f.mes);
    if (!c.sinCargar) total = c.neto;                  // ya descuenta adelantos y descuentos previos
    else if (pN != null) {
      // Mixto con % fijo sin el recibo del mes: se estima con el último recibo (o el aproximado)
      const u = ultimoRecibo(emp.id);
      const bl = u ? (+u.neto || 0) : (+emp.blancoAprox > 0 ? +emp.blancoAprox : null);
      if (bl == null) return null;
      return { v: bl * pN / 100 - c.adelantos - c.descuentos - monto, aprox: true };
    } else {
      if (emp.tipo === "refuerzo") return null;        // cobra por turnos: no hay sueldo que estimar
      const s = sueldoVigente(emp, f.anio, f.mes) ?? (emp.tipo === "porhora" ? +emp.valorHora : +emp.monto);
      if (!(s > 0)) return null;
      total = (emp.tipo === "porhora" ? s * horasEfectivas(emp, f.anio, f.mes) : s) - c.adelantos - c.descuentos;
      aprox = true;
    }
    if (reg === "mixto") {
      const rbA = reciboBase(emp, f.anio, f.mes);          // la misma base que la liquidación
      let bl = rbA ? rbA.neto : null;
      if (bl == null) {
        const u = ultimoRecibo(emp.id);
        bl = u ? (+u.neto || 0) : (+emp.blancoAprox > 0 ? +emp.blancoAprox : null);
        aprox = true;
      }
      if (bl == null) return null;
      total -= bl;
    }
    return { v: total - monto, aprox };
  }
  // Pueden recibir adelantos: los que cobran algo en negro (Todo en blanco no) y no son "libre"
  const puedeAdelanto = (e, anio, mes) => TIPOS_ADEL.includes(e.tipo) && regMes(e, anio, mes) !== "blanco";
  function empsAdelanto(f) {
    const lunesISO = lunesDeAdelanto(f.fecha);
    const lunesD = new Date(lunesISO + "T00:00:00");
    const sem = (e) => tipoEn(e, f.fecha) === "semanal";
    return empleados.filter(e => (sem(e) ? puedeAdelanto(e, lunesD.getFullYear(), lunesD.getMonth()) : puedeAdelanto(e, f.anio, f.mes))
        && (+e.activo !== 0 || destinoAdelanto(e, f).ok))         // dados de baja: solo si ese período liquida
      .sort((a, z) => a.nombre.localeCompare(z.nombre, "es"));
  }

  /* Rango del filtro de la lista de registrados */
  function rangoAdel(tipo) {
    const y = HOY.getFullYear(), m = HOY.getMonth();
    if (tipo === "mes")    return { desde: isoDate(new Date(y, m, 1)),     hasta: isoDate(new Date(y, m + 1, 0)) };
    if (tipo === "pasado") return { desde: isoDate(new Date(y, m - 1, 1)), hasta: isoDate(new Date(y, m, 0)) };
    return { desde: "", hasta: "" };
  }
  /* Mes de liquidación del que se descuenta un adelanto registrado
     (semanales: el mes del lunes de su semana). */
  const periodoAdel = (a) => a.lunes ? mesDeFecha(a.lunes) : { anio: +a.anio, mes: +a.mes };
  /* Mes que muestra la lista al abrir: en la primera quincena, el mes pasado
     (es el que se está pagando) salvo que ya esté cerrado; si no, el actual. */
  function mesListaAdel() {
    const y = HOY.getFullYear(), m = HOY.getMonth();
    const p = new Date(y, m - 1, 1);
    if (HOY.getDate() <= 15 && !cierreDe(p.getFullYear(), p.getMonth())) return { lAnio: p.getFullYear(), lMes: p.getMonth() };
    return { lAnio: y, lMes: m };
  }
  let filaSeq = 0;
  const filaVacia = (empId) => ({ k: ++filaSeq, empId: empId || 0, monto: "", nota: "" });

  function abrirModalAdelantos(preset) {
    const fecha = (preset && preset.fecha) || isoDate(HOY);
    const dm = preset && preset.anio != null ? { anio: preset.anio, mes: preset.mes } : mesDeFecha(fecha);
    adelForm = { fecha, anio: dm.anio, mes: dm.mes, mesManual: !!(preset && preset.anio != null),
                 filas: [filaVacia(preset && preset.empId)], foco: preset && preset.empId ? "monto" : "emp" };
    modalSucio = false;
    pintarModalAdelantos();
  }

  // Monto escrito en una fila: número, null (vacío) o NaN (no se entiende)
  const montoFila = (fl) => { const v = leerMonto(fl.monto || ""); return v == null ? null : v; };
  // Lo que se está por adelantar a un empleado sumando TODAS sus filas (puede tener varias)
  const pendienteEmp = (f, empId) => f.filas.reduce((s, fl) => {
    const v = montoFila(fl); return fl.empId === empId && v > 0 ? s + v : s; }, 0);

  function quedaHTML(emp, f, d) {
    const r = quedaAdelanto(emp, f, d, pendienteEmp(f, emp.id));
    if (!r) return d.ok ? `<span class="mut" title="Todavía no hay con qué calcularlo (sin sueldo ni recibo)">—</span>` : "";
    return `<span class="${r.v < 0 ? "adel-neg" : ""}" title="${r.aprox
      ? "Aproximado: el sueldo o el recibo de ese mes todavía no están cargados (se usa la ficha y el último recibo)"
      : "Lo que le quedaría para cobrar en negro en ese período"}">${r.aprox ? "≈ " : ""}${ars(r.v)}</span>`;
  }
  function filaAdelHTML(fl, f, elegibles) {
    const emp = fl.empId ? empleados.find(e => e.id === fl.empId) : null;
    const d = emp ? destinoAdelanto(emp, f) : null;
    const opc = elegibles.map(e => `<option value="${e.id}"${e.id === fl.empId ? " selected" : ""}>${esc(e.nombre)} · ${tipoLabel[e.tipo]}</option>`).join("");
    return `<div class="adel-row${d && !d.ok ? " off" : ""}" data-k="${fl.k}">
      <select data-ae="${fl.k}"><option value="0">— Elegí el empleado —</option>${opc}</select>
      <span class="adel-dest" data-lbl="Se descuenta de">${d ? d.txt + (d.ok ? "" : `<small class="mut">${esc(d.motivo)}</small>`) : GUION}</span>
      <span class="r adel-prev" data-lbl="Ya tiene">${d && d.previos ? ars(d.previos) : GUION}</span>
      <label class="adel-c" data-lbl="Monto"><input type="text" inputmode="decimal" class="in-monto" data-am="${fl.k}" value="${esc(fl.monto)}" placeholder="$"${emp && d.ok ? "" : " disabled"}></label>
      <label class="adel-c" data-lbl="Nota"><input type="text" data-an="${fl.k}" value="${esc(fl.nota)}" maxlength="160" placeholder="opcional"${emp && d.ok ? "" : " disabled"}></label>
      <span class="r adel-queda" data-aq="${fl.k}" data-lbl="Le quedaría en negro">${emp ? quedaHTML(emp, f, d) : ""}</span>
      <button type="button" class="btn-icon" data-aquitar="${fl.k}" title="Quitar esta fila">✕</button>
    </div>`;
  }
  function totalAdelForm(f) {
    let n = 0, t = 0, malos = 0;
    for (const fl of f.filas) {
      const v = montoFila(fl);
      if (v == null || !fl.empId) continue;
      if (Number.isNaN(v) || v <= 0) { malos++; continue; }
      n++; t += v;
    }
    return { n, t: r2(t), malos };
  }
  const totTxt = (t) => t.n || t.malos
    ? `<b>${t.n} adelanto${t.n === 1 ? "" : "s"}</b> · ${ars(t.t)}${t.malos ? ` <span class="adel-neg">· ${t.malos} sin entender</span>` : ""}`
    : `<span class="mut">Elegí el empleado y escribí el monto</span>`;

  /* Adelantos ya registrados que entran en el filtro (nombre y,
     según la vista: el MES DE LIQUIDACIÓN del que se descuentan, o la FECHA en que
     se asentaron). */
  function registradosFiltrados(f) {
    const b = sinTildes(f.busca);
    const porLiq = f.vista !== "fecha";
    const idx = (a) => { const p = periodoAdel(a); return p.anio * 12 + p.mes; };
    return adelantosReg.filter(a => {
      if (porLiq) {
        if (!f.lTodos && idx(a) !== f.lAnio * 12 + f.lMes) return false;
      } else {
        if (f.desde && a.fecha < f.desde) return false;
        if (f.hasta && a.fecha > f.hasta) return false;
      }
      const emp = empleados.find(e => e.id === a.empId);
      if (!emp) return false;
      return !b || sinTildes(emp.nombre).includes(b);
    }).sort((x, y) => (porLiq && idx(x) !== idx(y) ? idx(y) - idx(x)
      : x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : y.id - x.id));
  }
  function registradosHTML(f) {
    const lista = registradosFiltrados(f);
    const porEmp = {};
    for (const a of lista) (porEmp[a.empId] = porEmp[a.empId] || []).push(a);
    const nPers = Object.keys(porEmp).length;
    const nombre = (id) => (empleados.find(e => e.id === +id) || {}).nombre || "—";
    const chip = (t, lbl) => `<button type="button" class="adel-rango${f.rango === t ? " sel" : ""}" data-arango="${t}">${lbl}</button>`;
    const porLiq = f.vista !== "fecha";
    const vistaBtn = (v, lbl, tit) => `<button type="button" class="${(v === "fecha") === !porLiq ? "sel" : ""}" data-avista="${v}" title="${tit}">${lbl}</button>`;
    const filtro = porLiq
      ? `<span class="adel-mesnav">
          <button type="button" class="adel-rango" data-amover="-1" title="Mes anterior">‹</button>
          <button type="button" class="adel-rango${f.lTodos ? "" : " sel"}" data-amover="0">${MESES[f.lMes]} ${f.lAnio}</button>
          <button type="button" class="adel-rango" data-amover="1" title="Mes siguiente">›</button>
        </span>
        <button type="button" class="adel-rango${f.lTodos ? " sel" : ""}" data-atodos="1">Todos los meses</button>`
      : `${chip("mes", "Este mes")}${chip("pasado", "Mes pasado")}${chip("todo", "Todos")}
        <label>Desde <input type="date" id="ad_desde" value="${f.desde}"></label>
        <label>Hasta <input type="date" id="ad_hasta" value="${f.hasta}"></label>`;
    const vacio = porLiq
      ? `Sin adelantos que se descuenten ${f.lTodos ? "de ningún mes" : `de ${MESES[f.lMes]} ${f.lAnio}`}`
      : `Sin adelantos asentados ${f.desde || f.hasta ? "en esas fechas" : "todavía"}`;
    return `<div class="adel-sub">Adelantos registrados</div>
      <div class="adel-vista">
        ${vistaBtn("liq", "Por mes que se descuenta", "El mes de sueldo del que sale cada adelanto")}${vistaBtn("fecha", "Por fecha de asentamiento", "El día en que se dio el adelanto")}
      </div>
      <div class="adel-filtro">
        ${filtro}
        <input type="search" id="ad_busca" value="${esc(f.busca)}" placeholder="Buscar nombre…">
      </div>
      ${lista.length ? `<div class="tbl-wrap"><table class="tbl adel-reg"><thead><tr>
          <th>Fecha</th><th>Empleado</th><th>Se descuenta de</th><th class="r">Monto</th><th>Nota</th><th></th></tr></thead><tbody>
        ${lista.map(a => `<tr><td class="ar-f">${fechaDMA(a.fecha)}</td><td class="ar-e"><b>${esc(nombre(a.empId))}</b></td>
          <td class="ar-d">${a.lunes ? `Semana del ${fmtDia(new Date(a.lunes + "T00:00:00"))}` : `${MESES[a.mes]} ${a.anio}`}</td>
          <td class="r ar-m"><b>${ars(a.monto)}</b></td><td class="ar-n">${a.extId ? `<span class="badge bb erp-tag">ERP</span> ` : ""}${esc(a.nota || "—")}</td>
          <td class="c ar-x">${puede("adelantos") ? `<button type="button" class="btn-icon" data-adelborrar="${a.id}" title="Borrar este adelanto">✕</button>` : ""}</td></tr>`).join("")}
        </tbody><tfoot><tr><td colspan="3">${lista.length} adelanto${lista.length === 1 ? "" : "s"} · ${nPers} persona${nPers === 1 ? "" : "s"}</td>
          <td class="r">${ars(sumaMontos(lista))}</td><td colspan="2"></td></tr></tfoot></table></div>
        ${nPers > 1 ? `<div class="adel-poremp">${Object.entries(porEmp)
            .sort((x, y) => nombre(x[0]).localeCompare(nombre(y[0]), "es"))
            .map(([id, l]) => `<span>${esc(nombre(id))}: <b>${ars(sumaMontos(l))}</b>${l.length > 1 ? ` (${l.length})` : ""}</span>`).join("")}</div>` : ""}`
      : `<div class="empty-state">${vacio}${f.busca ? " con ese nombre" : ""}.</div>`}`;
  }

  /* PANTALLA ADELANTOS: los registrados (por mes que se descuenta o por
     fecha), borrar, y traer los de la caja del ERP. Cargar uno nuevo es el
     cuadro «Registrar adelanto». */
  let adelLista = null;     // filtros de la lista (se arman al entrar por primera vez)
  function renderAdelantos(foco) {
    if (!adelLista) adelLista = { vista: "liq", ...mesListaAdel(), lTodos: false, rango: "mes", ...rangoAdel("mes"), busca: "" };
    const f = adelLista, c = content();
    c.innerHTML = `<div class="page-head"><h3>Adelantos</h3>
        ${puede("adelantos") ? `<div class="toolbar">
          <button class="btn-sec" id="ad_erp" title="Los adelantos de la caja de un mes: los que entraron solos, los que no y por qué">Adelantos de la caja</button>
          <button class="btn-primary" id="ad_nuevo">+ Registrar adelanto</button></div>` : ""}</div>
      <p class="hist-ayuda" style="margin:0 0 12px">Se descuentan <b>siempre de lo que cobra en negro</b> (en mano). En la liquidación se ven en la columna Adelantos.
        Los que se dan en la caja con el empleado elegido <b>entran solos</b>, y si se anulan en la caja se borran solos.</p>
      ${adelCajaPendHTML()}
      <div class="adel-lista">${registradosHTML(f)}</div>`;
    const $ = (id) => c.querySelector("#" + id);
    if ($("ad_nuevo")) $("ad_nuevo").onclick = () => abrirModalAdelantos();
    if ($("ad_erp")) $("ad_erp").onclick = abrirErpAdelantos;
    c.querySelectorAll("[data-arango]").forEach(b => b.onclick = () => { f.rango = b.dataset.arango; Object.assign(f, rangoAdel(f.rango)); renderAdelantos(); });
    c.querySelectorAll("[data-avista]").forEach(b => b.onclick = () => { f.vista = b.dataset.avista; renderAdelantos(); });
    c.querySelectorAll("[data-amover]").forEach(b => b.onclick = () => {
      const d = new Date(f.lAnio, f.lMes + (+b.dataset.amover), 1);
      f.lAnio = d.getFullYear(); f.lMes = d.getMonth(); f.lTodos = false; renderAdelantos();
    });
    c.querySelectorAll("[data-atodos]").forEach(b => b.onclick = () => { f.lTodos = true; renderAdelantos(); });
    if ($("ad_desde")) $("ad_desde").onchange = (e) => { f.desde = e.target.value; f.rango = "custom"; renderAdelantos(); };
    if ($("ad_hasta")) $("ad_hasta").onchange = (e) => { f.hasta = e.target.value; f.rango = "custom"; renderAdelantos(); };
    $("ad_busca").oninput = (e) => { f.busca = e.target.value; renderAdelantos("busca"); };
    if (foco === "busca") { const el = $("ad_busca"), n = el.value.length; el.focus(); try { el.setSelectionRange(n, n); } catch (e) { /* sin selección */ } }
    c.querySelectorAll("[data-adelborrar]").forEach(b => b.onclick = async () => {
      const a = adelantosReg.find(x => x.id === +b.dataset.adelborrar);
      const emp = a && empleados.find(e => e.id === a.empId);
      if (!a || !confirm(`¿Borrar el adelanto de ${ars(a.monto)} a ${emp ? emp.nombre : "—"} del ${fechaDMA(a.fecha)}? Vuelve a sumar en lo que cobra.${a.extId
        ? "\n\nSalió de la caja: si está mal, lo mejor es anularlo en la caja (acá se borra solo). Si lo borrás acá, no vuelve a entrar aunque siga en la caja." : ""}`)) return;
      const r = await api("delete_adelanto", { id: a.id });
      if (!r || !r.ok) { toast("NO se borró: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      await cargar(); render();
      toast("Adelanto borrado.");
    });
  }

  function pintarModalAdelantos() {
    const f = adelForm;
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    card.classList.add("ancho");
    const elegibles = empsAdelanto(f);
    const tot = totalAdelForm(f);
    const haySem = f.filas.some(fl => { const e = empleados.find(x => x.id === fl.empId); return e && tipoEn(e, f.fecha) === "semanal"; });
    card.innerHTML = `<h4>Registrar adelanto</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">Se descuentan <b>siempre de lo que cobra en negro</b> (en mano): en Mixto,
        de lo que queda después del recibo, que no se toca. Se <b>suman</b> a lo que ya tenga ese período; un empleado puede tener varios.</p>
      <div class="adel-top">
        <div class="field"><label>Fecha del adelanto</label><input type="date" id="ad_fecha" value="${f.fecha}"></div>
        <div class="field"><label>Mensuales, por hora y refuerzo: se descuentan de</label>
          <div class="adel-mes">
            <select id="ad_mes">${MESES.map((m, j) => `<option value="${j}"${j === f.mes ? " selected" : ""}>${m}</option>`).join("")}</select>
            <input type="number" id="ad_anio" value="${f.anio}" min="2000" max="2100">
          </div>
          <small class="mut">Mes trabajado: lo de ${MESES[f.mes]} se paga a principios de ${mesDeCobro(f.anio, f.mes)}.${
            haySem ? ` Semanales: a la <b>semana del ${fmtDia(new Date(lunesDeAdelanto(f.fecha) + "T00:00:00"))}</b>.` : ""}</small></div>
      </div>
      <div class="adel-tbl">
        <div class="adel-row adel-head"><span>Empleado</span><span>Se descuenta de</span><span class="r">Ya tiene</span><span>Monto</span><span>Nota</span><span class="r">Le quedaría en negro</span><span></span></div>
        ${f.filas.map(fl => filaAdelHTML(fl, f, elegibles)).join("")}
      </div>
      <div class="adel-pie">
        <button type="button" class="btn-sec" id="ad_mas">+ Agregar otro empleado</button>
        <span class="adel-tot" id="ad_tot">${totTxt(tot)}</span>
        <button class="btn-primary" id="ad_guardar">Guardar adelantos</button>
      </div>
      <div class="modal-actions"><button class="btn-sec" id="ad_cerrar" style="margin-left:auto">Cerrar</button></div>`;
    back.classList.add("show");
    wireModalAdelantos(card);
  }

  function wireModalAdelantos(card) {
    const f = adelForm;
    const $ = (id) => card.querySelector("#" + id);
    const fila = (k) => f.filas.find(fl => fl.k === +k);
    const repintar = (focoSel) => {
      pintarModalAdelantos();
      if (!focoSel) return;
      const el = card.querySelector(focoSel);
      if (!el) return;
      el.focus();
      if (el.type === "text") { const n = el.value.length; try { el.setSelectionRange(n, n); } catch (e) { /* sin selección */ } }
    };
    $("ad_fecha").onchange = (e) => {
      if (!e.target.value) return;
      f.fecha = e.target.value;
      if (!f.mesManual) { const dm = mesDeFecha(f.fecha); f.anio = dm.anio; f.mes = dm.mes; }
      repintar();
    };
    $("ad_mes").onchange = (e) => { f.mes = +e.target.value; f.mesManual = true; repintar(); };
    $("ad_anio").onchange = (e) => { const a = +e.target.value; if (a >= 2000 && a <= 2100) { f.anio = a; f.mesManual = true; repintar(); } };
    card.querySelectorAll("[data-ae]").forEach(sel => sel.onchange = () => {
      fila(sel.dataset.ae).empId = +sel.value;
      modalSucio = true;
      repintar(`[data-am="${sel.dataset.ae}"]`);
    });
    card.querySelectorAll("[data-am]").forEach(inp => inp.oninput = () => {
      const fl = fila(inp.dataset.am); fl.monto = inp.value;
      modalSucio = true;
      // Todas las filas de ese empleado muestran lo que le queda con TODOS sus adelantos de la tanda
      const emp = empleados.find(e => e.id === fl.empId);
      if (emp) {
        const d = destinoAdelanto(emp, f);
        for (const o of f.filas) if (o.empId === fl.empId) {
          const cel = card.querySelector(`[data-aq="${o.k}"]`); if (cel) cel.innerHTML = quedaHTML(emp, f, d);
        }
      }
      $("ad_tot").innerHTML = totTxt(totalAdelForm(f));
    });
    card.querySelectorAll("[data-an]").forEach(inp => inp.oninput = () => { fila(inp.dataset.an).nota = inp.value; });
    card.querySelectorAll("[data-aquitar]").forEach(b => b.onclick = () => {
      f.filas = f.filas.filter(fl => fl.k !== +b.dataset.aquitar);
      if (!f.filas.length) f.filas.push(filaVacia());
      repintar();
    });
    $("ad_mas").onclick = () => { const n = filaVacia(); f.filas.push(n); repintar(`[data-ae="${n.k}"]`); };
    $("ad_guardar").onclick = conCandado("adelantos", guardarAdelantos);
    $("ad_cerrar").onclick = cerrarModalPago;
    // Foco inicial
    if (f.foco) {
      const k = f.filas[0].k, sel = f.foco === "monto" ? `[data-am="${k}"]` : `[data-ae="${k}"]`;
      f.foco = null;
      setTimeout(() => { const el = card.querySelector(sel); if (el) el.focus(); }, 50);
    }
  }

  async function guardarAdelantos() {
    const f = adelForm;
    if (document.querySelector("#modalPagoCard .adel-tbl .in-error")) { toast("Hay un monto que no se entiende (en rojo). Escribilo así: 50.000 o 50000.", true); return; }
    const items = [], negativos = [], vistos = new Set();
    for (const fl of f.filas) {
      const v = montoFila(fl);
      if (!fl.empId) { if (v != null) { toast("Hay una fila con monto pero sin empleado elegido.", true); return; } continue; }
      const emp = empleados.find(e => e.id === fl.empId);
      if (!emp) continue;
      if (v == null) continue;                                   // fila con empleado pero sin monto: se ignora
      if (Number.isNaN(v) || v <= 0) { toast(`Revisá el monto de ${emp.nombre}: tiene que ser mayor a 0.`, true); return; }
      const d = destinoAdelanto(emp, f);
      if (!d.ok) { toast(`${emp.nombre} no liquida en ${d.txt} (${d.motivo}): ese adelanto no se descontaría en ningún lado. Cambiá la fecha o el mes.`, true); return; }
      if (!vistos.has(emp.id)) {
        vistos.add(emp.id);
        const q = quedaAdelanto(emp, f, d, pendienteEmp(f, emp.id));
        if (q && q.v < 0) negativos.push(`· ${emp.nombre}: le quedaría ${q.aprox ? "≈ " : ""}${ars(q.v)} en negro`);
      }
      items.push({ empId: emp.id, fecha: f.fecha, monto: v, nota: (fl.nota || "").trim(),
                   ...(d.semanal ? { lunes: d.lunesISO } : { anio: f.anio, mes: f.mes }) });
    }
    if (!items.length) { toast("Elegí el empleado y escribí el monto de al menos un adelanto.", true); return; }
    if (negativos.length && !confirm(`Con estos adelantos, a algunos no les alcanza lo que cobran en negro en ese período:\n\n${negativos.join("\n")}\n\n¿Guardar igual?`)) return;
    const btn = document.getElementById("ad_guardar"); if (btn) btn.disabled = true;
    const r = await api("save_adelantos", { items, idem: claveIdem("adelantos", items) });
    if (!r || !r.ok) {
      if (btn) btn.disabled = false;
      const mot = { empleado_inexistente: "un empleado ya no existe", fecha_invalida: "la fecha no es válida",
        monto_invalido: "hay un monto inválido", mes_invalido: "el mes no es válido", semana_invalida: "la semana no es válida" };
      toast("NO se guardó ningún adelanto: " + ((r && (mot[r.error] || r.detalle || r.error)) || "sin respuesta del servidor"), true);
      return;
    }
    idemRenovar();
    const total = r2(items.reduce((s, it) => s + it.monto, 0));
    modalSucio = false;
    // La pantalla Adelantos pasa a mostrar lo recién guardado
    const L = adelLista;
    if (L && (L.desde && f.fecha < L.desde || L.hasta && f.fecha > L.hasta)) { L.rango = "todo"; Object.assign(L, rangoAdel("todo")); }
    if (L && !L.lTodos && !items.some(it => { const p = periodoAdel(it); return p.anio === L.lAnio && p.mes === L.lMes; })) {
      const p = periodoAdel(items[0]); L.lAnio = p.anio; L.lMes = p.mes;
    }
    cerrarModalPago();
    await cargar(); render();
    toast(r.duplicado ? AVISO_DUP : `${items.length} adelanto${items.length === 1 ? "" : "s"} registrado${items.length === 1 ? "" : "s"}: ${ars(total)}.`);
  }

  /* ============================================================
     HORAS EXTRA — una ventana para ir cargándolas de a una, cada una con su
     fecha y su observación, y ver las del mes. Se abre con el botón de la
     barra o tocando "+ registrar" / "+3 hs registradas" debajo de la casilla
     Hs extra (ref = "m|empId|anio|mes" o "s|empId|lunesISO").
     ============================================================ */
  let hsxForm = null;
  const TIPOS_HSX = ["mensual", "porhora", "refuerzo", "semanal"];
  // Cargar o borrar horas extra cambia lo que se paga: quien edita la Liq. mensual o la semanal (como el servidor)
  const puedeHsx = () => puede("liquidacion") || puede("semanal");
  // Debajo de la casilla "Hs extra": las registradas (tocando se ven y se cargan más)
  function hsxCeldaHTML(lista, ref, editable) {
    const tot = sumaHoras(lista);
    if (tot > 0) return `<button type="button" class="hsx-chip" data-hsx="${ref}" title="Horas extra registradas, cada una con su fecha y observación. Tocá para verlas o cargar otra.">+${fmtHoras(tot)} hs registradas · ${lista.length}</button>`;
    return editable && puedeHsx() ? `<button type="button" class="hsx-mas" data-hsx="${ref}" title="Cargar horas extra con fecha y observación">+ registrar</button>` : "";
  }
  /* A qué liquidación van las horas de 'fecha' (la misma regla que el servidor),
     si se pueden cargar ahí y a qué valor hora se pagan (0 = todavía no hay). */
  function destinoHsx(emp0, fecha, soloTxt) {
    const tipo = tipoEn(emp0, fecha), d = new Date(fecha + "T00:00:00");
    const no = (motivo) => ({ ok: false, txt: GUION, motivo, vh: 0 });
    if (!TIPOS_HSX.includes(tipo)) return no(`${tipoLabel[tipo]}: no lleva horas extra`);
    if (emp0.ingreso && fecha < emp0.ingreso) return no("todavía no había ingresado");
    if (+emp0.activo === 0 && emp0.fechaCierre && fecha > emp0.fechaCierre) return no("ya no trabajaba");
    if (tipo === "semanal") {
      const lunes = getLunes(d), lunesISO = isoDate(lunes), emp = empSemana(emp0, lunes);
      const txt = `Semana del ${fmtDia(lunes)}`;
      if (soloTxt) return { txt };
      if (!emp || !aplicaSemana(emp, lunes)) return no("esa semana no se liquida");
      if (regMes(emp0, lunes.getFullYear(), lunes.getMonth()) === "blanco") return no("todo en blanco: van en el recibo");
      if (semanaCerrada(lunes)) return { ...no("esa semana cae en un mes cerrado"), txt };
      return { ok: true, semanal: true, lunesISO, txt, vh: vistaFilaSem(emp0, lunesISO).vh,
               nota: pagadaSem(lunes, movSem[ks(emp0.id, lunesISO)]) ? "" : "la semana está SIN PAGAR: se cobran al tildarla" };
    }
    const anio = d.getFullYear(), mes = d.getMonth(), txt = `${MESES[mes]} ${anio}`;
    if (soloTxt) return { txt };
    if (regMes(emp0, anio, mes) === "blanco") return no("todo en blanco: van en el recibo");
    if (cierreDe(anio, mes)) return { ...no("ese mes está cerrado"), txt };
    const i = etapaIdx(emp0, fecha);
    return { ok: true, semanal: false, anio, mes, txt, vh: costoMensualEtapa(i < 0 ? emp0 : empEtapa(emp0, i), anio, mes).valorHora || 0, nota: "" };
  }
  // Fecha que viene puesta: hoy si cae en el período, si no su último día (nunca después de hoy)
  function fechaHsx(ref) {
    const hoy = isoDate(HOY);
    if (!ref) return hoy;
    const p = ref.split("|");
    const ini = p[0] === "s" ? p[2] : isoDate(new Date(+p[2], +p[3], 1));
    const fin = p[0] === "s" ? isoDate(addDias(new Date(p[2] + "T00:00:00"), 6)) : isoDate(new Date(+p[2], +p[3] + 1, 0));
    return hoy < ini ? hoy : hoy > fin ? fin : hoy;
  }
  function abrirHorasExtra(ref) {
    const p = ref ? ref.split("|") : [];
    const fecha = fechaHsx(ref), dm = mesDeFecha(fecha);
    hsxForm = { empId: p.length ? +p[1] : 0, fecha, horas: "", nota: "", lAnio: dm.anio, lMes: dm.mes, soloEmp: !!p.length };
    pintarHorasExtra(p.length ? "#hx_horas" : "#hx_emp");
  }
  function pintarHorasExtra(foco) {
    const f = hsxForm;
    const card = document.getElementById("modalPagoCard");
    card.classList.add("ancho");
    const emp = empleados.find(e => e.id === f.empId) || null;
    const elegibles = empleados.filter(e => e.id === f.empId || (TIPOS_HSX.includes(tipoEn(e, f.fecha)) && (+e.activo !== 0 || destinoHsx(e, f.fecha).ok)))
      .sort((a, z) => a.nombre.localeCompare(z.nombre, "es"));
    const d = emp ? destinoHsx(emp, f.fecha) : null;
    // Dónde se pagan y cuánto es (se actualiza al escribir las horas)
    const destHTML = () => { const hs = leerHoras(f.horas || "");
      return !d ? `<span class="mut">Elegí el empleado y la fecha trabajada</span>`
        : !d.ok ? `<span class="adel-neg">No se puede cargar: ${esc(d.motivo)}.</span>`
        : `Se pagan en <b>${d.txt}</b>${hs > 0 && YO.montos ? ` · ${d.vh > 0 ? `${fmtHoras(hs)} hs × ${arsExact(d.vh)} = <b>${ars(hs * d.vh)}</b>` : `<span class="mut">el valor en $ sale cuando esté cargado el sueldo de ese período</span>`}` : ""}${
            d.nota ? ` <small class="adel-neg">(${d.nota})</small>` : ""}`; };
    // Las cargadas del mes de la lista (por fecha trabajada), de la persona elegida o de todos
    const lista = horasExtraReg.filter(x => {
      const e = empleados.find(z => z.id === x.empId);
      return e && x.fecha.slice(0, 7) === `${f.lAnio}-${String(f.lMes + 1).padStart(2, "0")}`
        && (!f.soloEmp || !emp || x.empId === emp.id);
    }).sort((x, y) => (x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : y.id - x.id));
    const nombre = (id) => (empleados.find(e => e.id === id) || {}).nombre || "—";
    const porEmp = {};
    for (const x of lista) porEmp[x.empId] = r2((porEmp[x.empId] || 0) + x.horas);
    const nPers = Object.keys(porEmp).length;
    const valor = (x) => { const e = YO.montos && empleados.find(z => z.id === x.empId), dd = e && destinoHsx(e, x.fecha); return dd && dd.vh > 0 ? ars(x.horas * dd.vh) : ""; };
    const edita = puedeHsx();
    const borrable = (x) => { if (!edita) return false; const lunes = x.lunes && new Date(x.lunes + "T00:00:00");
      return x.lunes ? !semanaCerrada(lunes) : !cierreDe(x.anio, x.mes); };
    card.innerHTML = `<h4>Horas extra</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">Cargalas <b>de a una</b>, cada una con su fecha y una observación. Se pagan en la liquidación de la
        <b>fecha trabajada</b> (semanales: su semana; el resto: ese mes) al valor hora de ese período, y se <b>suman</b> a las que estén en la casilla <b>Hs extra</b>.</p>
      ${edita ? `<div class="hsx-form">
        <div class="field hsx-emp"><label>Empleado</label><select id="hx_emp"><option value="0">— Elegí el empleado —</option>${
          elegibles.map(e => `<option value="${e.id}"${e.id === f.empId ? " selected" : ""}>${esc(e.nombre)} · ${tipoLabel[tipoEn(e, f.fecha)]}</option>`).join("")}</select></div>
        <div class="field"><label>Fecha trabajada</label><input type="date" id="hx_fecha" value="${f.fecha}" max="${isoDate(HOY)}"></div>
        <div class="field"><label>Horas</label><input type="text" inputmode="decimal" class="in-horas" id="hx_horas" value="${esc(f.horas)}" placeholder="ej. 2,5"></div>
        <div class="field hsx-nota"><label>Observación</label><input type="text" id="hx_nota" value="${esc(f.nota)}" maxlength="160" placeholder="ej. cerró la caja, inventario…"></div>
        <button class="btn-primary" id="hx_guardar"${d && d.ok ? "" : " disabled"}>Agregar</button>
      </div>
      <div class="hsx-dest" id="hx_dest">${destHTML()}</div>` : ""}
      <div class="adel-lista">
        <div class="adel-sub">Horas extra cargadas · trabajadas en</div>
        <div class="adel-filtro">
          <span class="adel-mesnav">
            <button type="button" class="adel-rango" data-hxmover="-1" title="Mes anterior">‹</button>
            <button type="button" class="adel-rango sel">${MESES[f.lMes]} ${f.lAnio}</button>
            <button type="button" class="adel-rango" data-hxmover="1" title="Mes siguiente">›</button>
          </span>
          ${emp ? `<button type="button" class="adel-rango${f.soloEmp ? " sel" : ""}" id="hx_solo">Solo ${esc(emp.nombre)}</button>` : ""}
        </div>
        ${lista.length ? `<div class="tbl-wrap"><table class="tbl adel-reg"><thead><tr>
            <th>Fecha</th><th>Empleado</th><th>Se paga en</th><th class="r">Horas</th><th>Observación</th><th></th></tr></thead><tbody>
          ${lista.map(x => `<tr><td class="ar-f">${fechaDMA(x.fecha)}</td><td class="ar-e"><b>${esc(nombre(x.empId))}</b></td>
            <td class="ar-d">${destinoHsx(empleados.find(e => e.id === x.empId), x.fecha, true).txt}</td>
            <td class="r ar-m"><b>${fmtHoras(x.horas)} hs</b>${valor(x) ? `<div class="sub">${valor(x)}</div>` : ""}</td><td class="ar-n">${esc(x.nota || "—")}</td>
            <td class="c ar-x">${borrable(x) ? `<button type="button" class="btn-icon" data-hxborrar="${x.id}" title="Borrar estas horas">✕</button>` : ""}</td></tr>`).join("")}
          </tbody><tfoot><tr><td colspan="3">${lista.length} carga${lista.length === 1 ? "" : "s"}${nPers > 1 ? ` · ${nPers} personas` : ""}</td>
            <td class="r">${fmtHoras(sumaHoras(lista))} hs</td><td colspan="2"></td></tr></tfoot></table></div>
          ${nPers > 1 ? `<div class="adel-poremp">${Object.entries(porEmp).sort((x, y) => nombre(+x[0]).localeCompare(nombre(+y[0]), "es"))
              .map(([id, h]) => `<span>${esc(nombre(+id))}: <b>${fmtHoras(h)} hs</b></span>`).join("")}</div>` : ""}`
        : `<div class="empty-state">Sin horas extra cargadas en ${MESES[f.lMes]} ${f.lAnio}${f.soloEmp && emp ? ` para ${esc(emp.nombre)}` : ""}.</div>`}
      </div>
      <div class="modal-actions"><button class="btn-sec" id="hx_cerrar" style="margin-left:auto">Cerrar</button></div>`;
    document.getElementById("modalPago").classList.add("show");
    const $ = (id) => card.querySelector("#" + id);
    if (edita) {
      $("hx_emp").onchange = (e) => { f.empId = +e.target.value; f.soloEmp = !!f.empId; pintarHorasExtra("#hx_horas"); };
      $("hx_fecha").onchange = (e) => {
        if (!e.target.value) return;
        f.fecha = e.target.value; const dm = mesDeFecha(f.fecha); f.lAnio = dm.anio; f.lMes = dm.mes;
        pintarHorasExtra("#hx_horas");
      };
      // Al escribir las horas solo cambia la línea de abajo (no se pierde el foco)
      $("hx_horas").oninput = (e) => { f.horas = e.target.value; $("hx_dest").innerHTML = destHTML(); };
      $("hx_nota").oninput = (e) => { f.nota = e.target.value; };
      $("hx_nota").onkeydown = (e) => { if (e.key === "Enter") $("hx_guardar").click(); };
      $("hx_guardar").onclick = conCandado("hsx", guardarHorasExtra);
    }
    $("hx_cerrar").onclick = cerrarModalPago;
    if ($("hx_solo")) $("hx_solo").onclick = () => { f.soloEmp = !f.soloEmp; pintarHorasExtra(); };
    card.querySelectorAll("[data-hxmover]").forEach(b => b.onclick = () => {
      const m = new Date(f.lAnio, f.lMes + (+b.dataset.hxmover), 1); f.lAnio = m.getFullYear(); f.lMes = m.getMonth(); pintarHorasExtra();
    });
    card.querySelectorAll("[data-hxborrar]").forEach(b => b.onclick = async () => {
      const x = horasExtraReg.find(z => z.id === +b.dataset.hxborrar);
      if (!x || !confirm(`¿Borrar ${fmtHoras(x.horas)} hs extra de ${nombre(x.empId)} del ${fechaDMA(x.fecha)}${x.nota ? ` (${x.nota})` : ""}? Dejan de pagarse.`)) return;
      const r = await api("delete_horas_extra", { id: x.id });
      if (!r || !r.ok) { toast("NO se borró: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      await cargar(); render();
      pintarHorasExtra();
      toast("Horas extra borradas.");
    });
    if (foco) setTimeout(() => { const el = card.querySelector(foco); if (el) el.focus(); }, 50);
  }
  async function guardarHorasExtra() {
    const f = hsxForm, emp = empleados.find(e => e.id === f.empId);
    if (!emp) { toast("Elegí el empleado.", true); return; }
    const d = destinoHsx(emp, f.fecha);
    if (!d.ok) { toast(`No se puede cargar: ${d.motivo}.`, true); return; }
    const horas = leerHoras(f.horas || "");
    if (!(horas > 0) || horas > 100) { toast("Escribí las horas: un número mayor a 0 (ej. 2 o 2,5).", true); return; }
    const datos = { empId: emp.id, fecha: f.fecha, horas, nota: (f.nota || "").trim() };
    const r = await api("save_horas_extra", { ...datos, idem: claveIdem("hsx", datos) });
    if (!r || !r.ok) {
      const mot = { empleado_inexistente: "el empleado ya no existe", fecha_invalida: "la fecha no es válida", fecha_futura: "la fecha todavía no pasó",
        horas_invalidas: "las horas no son válidas", sin_horas_extra: "ese acuerdo no lleva horas extra" };
      toast("NO se guardó: " + ((r && (mot[r.error] || r.detalle || r.error)) || "sin respuesta del servidor"), true);
      return;
    }
    idemRenovar();
    await cargar(); render();
    // Queda abierta para cargar otra (misma persona y fecha), con la lista al día
    f.horas = ""; f.nota = "";
    pintarHorasExtra("#hx_horas");
    toast(r.duplicado ? AVISO_DUP : `${fmtHoras(horas)} hs extra cargadas a ${emp.nombre} (${d.txt}).`);
  }

  /* ============================================================
     ADELANTOS DE LA CAJA (ERP). Desde el 10/12/2026 ENTRAN SOLOS: el
     servidor trae los que tienen el empleado elegido en la caja (a su
     ficha) cada vez que se abre Sueldos o «Dónde está mi plata», y borra
     los que se anulan en la caja (src/sueldos/adelantos_caja.ts). Van al
     mes o semana de su día con las mismas reglas que una carga a mano
     (destinoAdelantoCaja, la misma cuenta acá y en el servidor). Los que
     no pueden entrar quedan avisados arriba (adelCajaPendHTML).
     El botón «Adelantos de la caja» muestra los de un mes y deja importar
     a mano los viejos, sin empleado elegido: van al del mismo nombre (sin
     mayúsculas, tildes ni espacios de más).
     ============================================================ */
  let erpForm = null;
  const nomNorm = (s) => sinTildes(String(s || "").trim().replace(/\s+/g, " "));
  // A dónde va un adelanto de la caja de esta persona dado su día: { ok, motivo, d, f }
  function destinoAdelantoCaja(emp, dia) {
    const f = { fecha: dia, ...mesDeFecha(dia) };
    const lun = new Date(lunesDeAdelanto(dia) + "T00:00:00"), sem = tipoEn(emp, dia) === "semanal";
    if (!puedeAdelanto(emp, sem ? lun.getFullYear() : f.anio, sem ? lun.getMonth() : f.mes)) return { ok: false, f, motivo: "no recibe adelantos (todo en blanco o libre)" };
    const d = destinoAdelanto(emp, f);
    return { ok: d.ok, f, d, motivo: d.ok ? "" : d.motivo };
  }
  function clasificarErp(a) {
    if (a.anulado) return { estado: a.importadoId ? "anular" : "anulado" };
    if (a.importadoId) return { estado: "ya" };
    const cand = empleados.filter(e => nomNorm(e.nombre) === nomNorm(a.nombre));
    if (!cand.length) return { estado: "sin", motivo: `no hay ningún empleado que se llame «${a.nombre}»` };
    if (cand.length > 1) return { estado: "sin", motivo: `hay ${cand.length} empleados que se llaman «${a.nombre}»` };
    const emp = cand[0], x = destinoAdelantoCaja(emp, a.dia);
    return x.ok ? { estado: "nuevo", emp, d: x.d, f: x.f } : { estado: "sin", emp, d: x.d, motivo: x.motivo };
  }
  /* Los adelantos de la caja que no pudieron entrar solos: no se descuentan
     de nada hasta que se arregle (la caja o la ficha). */
  function adelCajaPendHTML() {
    if (!adelCajaPend.length) return "";
    const n = adelCajaPend.length, tot = r2(adelCajaPend.reduce((t, a) => t + a.monto, 0));
    return `<div class="banner-warn"><b>${n} adelanto${n === 1 ? "" : "s"} de la caja no entr${n === 1 ? "ó" : "aron"} a Sueldos</b> (${ars(tot)}): no se descuenta${n === 1 ? "" : "n"} de lo que cobran hasta que se arregle.
      ${adelCajaPend.map(a => `<div>· <b>${esc(a.nombre)}</b> ${fechaDMA(a.dia)} ${ars(a.monto)}${a.lugar ? ` (${esc(a.lugar)})` : ""}: ${esc(a.motivo)}</div>`).join("")}</div>`;
  }
  function abrirErpAdelantos() {
    erpForm = { anio: HOY.getFullYear(), mes: HOY.getMonth(), datos: null, error: "", detalle: "", cargando: true, clave: false };
    traerErp();
  }
  async function traerErp() {
    const f = erpForm;
    f.cargando = true; f.error = ""; pintarErp();
    const r = await api("erp_adelantos", { desde: isoDate(new Date(f.anio, f.mes, 1)), hasta: isoDate(new Date(f.anio, f.mes + 1, 0)) });
    if (erpForm !== f) return;                       // se cambió de mes o se cerró mientras tanto
    f.cargando = false;
    if (!r || !r.ok) { f.error = (r && r.error) || "sin_respuesta"; f.detalle = (r && r.detalle) || "Sin respuesta del servidor."; f.datos = null; }
    else f.datos = r.adelantos.map(a => ({ ...a, ...clasificarErp(a) }));
    pintarErp();
  }
  function pintarErp() {
    const f = erpForm, card = document.getElementById("modalPagoCard");
    card.classList.add("ancho");
    const L = f.datos || [], nuevos = L.filter(x => x.estado === "nuevo"), anular = L.filter(x => x.estado === "anular");
    const EST = { nuevo: ["bg", "Entra"], ya: ["bgr", "Ya importado"], sin: ["br", "No entra"], anular: ["bo", "Anulado: se borra"], anulado: ["bgr", "Anulado"] };
    const claveHTML = YO.dueno && (f.clave || f.error === "sin_clave" || f.error === "erp_clave")
      ? `<div class="erp-clave"><label>Clave del ERP <small class="mut">(solo la ve el servidor; no se vuelve a mostrar)</small></label>
          <div><input type="password" id="erp_clave" autocomplete="off" placeholder="Pegá la clave"><button class="btn-primary" id="erp_claveOk">Guardar clave</button></div></div>` : "";
    card.innerHTML = `<h4>Adelantos de la caja (ERP)</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">Los adelantos cargados en la caja de este mes. Los que tienen el <b>empleado elegido en la caja</b> entran solos a su ficha, al mes o semana de <b>su día</b>,
        igual que uno cargado a mano; si no pueden entrar, acá dice por qué. Los viejos, <b>sin empleado elegido</b>, van al <b>de su mismo nombre</b> (sin importar mayúsculas ni tildes)
        recién cuando tocás Importar. Los que ya entraron no se repiten.</p>
      <div class="adel-filtro">
        <span class="adel-mesnav">
          <button type="button" class="adel-rango" data-erpmes="-1" title="Mes anterior">‹</button>
          <button type="button" class="adel-rango sel">${MESES[f.mes]} ${f.anio}</button>
          <button type="button" class="adel-rango" data-erpmes="1" title="Mes siguiente">›</button>
        </span>
        <button type="button" class="adel-rango" id="erp_otra">↻ Volver a traer</button>
        ${YO.dueno && !claveHTML ? `<button type="button" class="link-btn" id="erp_cambiar">Cambiar la clave del ERP</button>` : ""}
      </div>
      ${f.cargando ? `<div class="empty-state">Consultando la caja…</div>`
        : f.error ? `<div class="banner-warn">${esc(f.detalle)}${!YO.dueno && (f.error === "sin_clave" || f.error === "erp_clave") ? " Pedile al dueño que la cargue." : ""}</div>${claveHTML}`
        : `${claveHTML}${L.length ? `<div class="tbl-wrap"><table class="tbl adel-reg erp-tbl"><thead><tr>
            <th>Día</th><th>En la caja</th><th>Empleado</th><th>Se descuenta de</th><th class="r">Monto</th><th>Estado</th></tr></thead><tbody>
          ${L.map(x => `<tr class="${x.estado === "nuevo" || x.estado === "anular" ? "" : "erp-off"}">
            <td class="ar-f">${fechaDMA(x.dia)}</td>
            <td class="ar-n">${esc(x.nombre || "—")}${x.cargadoPor ? `<div class="sub">cargó ${esc(x.cargadoPor)}${x.lugar ? ` · ${esc(x.lugar)}` : ""}</div>` : ""}</td>
            <td class="ar-e"><b>${x.emp ? esc(x.emp.nombre) : x.estado === "ya" || x.estado === "anular" ? esc((empleados.find(e => e.id === (adelantosReg.find(a => a.id === x.importadoId) || {}).empId) || {}).nombre || "—") : "—"}</b></td>
            <td class="ar-d">${x.d && x.d.ok ? x.d.txt : ""}</td>
            <td class="r ar-m"><b>${ars(x.importe)}</b></td>
            <td class="ar-x"><span class="badge ${EST[x.estado][0]}">${EST[x.estado][1]}</span>${x.motivo ? `<div class="sub adel-neg">${esc(x.motivo)}</div>` : ""}${
              x.anulado && x.anuladoMotivo ? `<div class="sub">${esc(x.anuladoMotivo)}</div>` : ""}</td></tr>`).join("")}
          </tbody></table></div>` : `<div class="empty-state">La caja no tiene adelantos en ${MESES[f.mes]} ${f.anio}.</div>`}`}
      <div class="modal-actions">
        <button class="btn-sec" id="erp_volver">Cerrar</button>
        <button class="btn-primary" id="erp_importar" style="margin-left:auto"${nuevos.length || anular.length ? "" : " disabled"}>${[
          nuevos.length ? `Importar ${nuevos.length} adelanto${nuevos.length === 1 ? "" : "s"} (${ars(nuevos.reduce((t, x) => t + x.importe, 0))})` : "",
          anular.length ? `${nuevos.length ? "borrar" : "Borrar"} ${anular.length} anulado${anular.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" y ") || "Importar"}</button>
      </div>`;
    document.getElementById("modalPago").classList.add("show");
    const $ = (id) => card.querySelector("#" + id);
    card.querySelectorAll("[data-erpmes]").forEach(b => b.onclick = () => {
      const d = new Date(f.anio, f.mes + (+b.dataset.erpmes), 1);
      erpForm = { ...f, anio: d.getFullYear(), mes: d.getMonth(), datos: null }; traerErp();
    });
    $("erp_otra").onclick = traerErp;
    if ($("erp_cambiar")) $("erp_cambiar").onclick = () => { f.clave = true; pintarErp(); };
    if ($("erp_claveOk")) $("erp_claveOk").onclick = conCandado("erpclave", async () => {
      const c = $("erp_clave").value.trim();
      if (!c) { toast("Pegá la clave del ERP.", true); return; }
      const r = await api("erp_clave", { clave: c });
      if (!r || !r.ok) { toast("NO se guardó la clave: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      f.clave = false; toast("Clave guardada."); traerErp();
    });
    $("erp_volver").onclick = () => { erpForm = null; cerrarModalPago(); };
    $("erp_importar").onclick = conCandado("erp", importarErp);
  }
  async function importarErp() {
    const f = erpForm, nuevos = f.datos.filter(x => x.estado === "nuevo"), anular = f.datos.filter(x => x.estado === "anular");
    const tot = r2(nuevos.reduce((t, x) => t + x.importe, 0));
    if (!confirm([nuevos.length ? `Importar ${nuevos.length} adelanto${nuevos.length === 1 ? "" : "s"} por ${ars(tot)}:\n${nuevos.map(x => `· ${x.emp.nombre} ${fechaDMA(x.dia)} ${ars(x.importe)} → ${x.d.txt}`).join("\n")}` : "",
                  anular.length ? `Borrar ${anular.length} que se anularon en la caja.` : ""].filter(Boolean).join("\n\n") + "\n\n¿Seguís?")) return;
    let n = 0;
    if (nuevos.length) {
      const items = nuevos.map(x => ({ empId: x.emp.id, fecha: x.dia, monto: x.importe, extId: x.extId,
        nota: `${/^caja/i.test(x.lugar || "") ? x.lugar : "Caja" + (x.lugar ? " " + x.lugar : "")}${x.cargadoPor ? " · cargó " + x.cargadoPor : ""}`,
        ...(x.d.semanal ? { lunes: x.d.lunesISO } : { anio: x.f.anio, mes: x.f.mes }) }));
      const r = await api("save_adelantos", { items, idem: claveIdem("erp", items) });
      if (!r || !r.ok) { toast("NO se importó ninguno: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      idemRenovar(); n = r.n;
    }
    const fallas = [];
    for (const x of anular) {
      const r = await api("delete_adelanto", { id: x.importadoId });
      if (!r || !r.ok) fallas.push(`${x.nombre} ${fechaDMA(x.dia)}: ${(r && (r.detalle || r.error)) || "sin respuesta del servidor"}`);
    }
    await cargar(); render();
    toast([n ? `${n} adelanto${n === 1 ? "" : "s"} importado${n === 1 ? "" : "s"}.` : "", anular.length - fallas.length ? `${anular.length - fallas.length} anulado${anular.length - fallas.length === 1 ? "" : "s"} borrado${anular.length - fallas.length === 1 ? "" : "s"}.` : "",
           fallas.length ? `NO se borraron: ${fallas.join(" · ")}` : ""].filter(Boolean).join(" ") || "No había nada nuevo.", fallas.length > 0);
    traerErp();
  }

  /* Detalle de los adelantos registrados de UN empleado en un período
     (se abre tocando la etiqueta de la celda). Desde acá se borra uno o se
     registra otro. ref = "m|empId|anio|mes" o "s|empId|lunesISO". */
  function abrirListaAdelantos(ref) {
    const p = ref.split("|");
    const emp = empleados.find(e => e.id === +p[1]);
    if (!emp) return;
    const sem = p[0] === "s";
    const lista = sem ? adelRegSem(emp.id, p[2]) : adelRegMes(emp.id, +p[2], +p[3]);
    const manual = sem ? +((movSem[ks(emp.id, p[2])] || {}).adelantos || 0) : +((mov[k(emp.id, +p[2], +p[3])] || {}).adelantos || 0);
    const per = sem ? `semana del ${fmtDia(new Date(p[2] + "T00:00:00"))}` : `${MESES[+p[3]]} ${p[2]}`;
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    card.innerHTML = `<h4>Adelantos de ${esc(emp.nombre)} — ${per}</h4>
      ${lista.length ? `<table class="tbl" style="margin:6px 0 10px"><thead><tr><th>Fecha</th><th class="r">Monto</th><th>Nota</th><th></th></tr></thead><tbody>
        ${lista.map(a => `<tr><td>${fechaDMA(a.fecha)}</td><td class="r"><b>${ars(a.monto)}</b></td><td>${a.extId ? `<span class="badge bb erp-tag">ERP</span> ` : ""}${esc(a.nota || "—")}</td>
          <td class="c">${puede("adelantos") ? `<button type="button" class="btn-icon" data-adelborrar="${a.id}" title="Borrar este adelanto">✕</button>` : ""}</td></tr>`).join("")}
      </tbody></table>` : `<div class="empty-state">No quedan adelantos registrados en este período.</div>`}
      ${manual ? `<p class="hist-ayuda">Además hay <b>${ars(manual)}</b> que había quedado escrito en la casilla vieja de la liquidación.</p>` : ""}
      <p class="hist-ayuda">Para cargar otro: botón <b>Registrar adelantos</b> de la barra de la izquierda.</p>
      <div class="rec-neto" style="margin-top:8px"><span>Total que se descuenta</span><b>${ars(sumaMontos(lista) + manual)}</b></div>
      <div class="modal-actions">
        <button class="btn-sec" id="al_cerrar" style="margin-left:auto">Cerrar</button>
      </div>`;
    back.classList.add("show");
    card.querySelector("#al_cerrar").onclick = cerrarModalPago;
    card.querySelectorAll("[data-adelborrar]").forEach(b => b.onclick = async () => {
      const a = lista.find(x => x.id === +b.dataset.adelborrar);
      if (!a || !confirm(`¿Borrar el adelanto de ${ars(a.monto)} del ${fechaDMA(a.fecha)}? Vuelve a sumar en lo que cobra ${emp.nombre}.`)) return;
      const r = await api("delete_adelanto", { id: a.id });
      if (!r || !r.ok) { toast("NO se borró: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      await cargar(); render();
      abrirListaAdelantos(ref);
      toast("Adelanto borrado.");
    });
  }

  function cerrarModalPago() {
    // Montos de adelantos escritos sin guardar: no se pierden por un clic afuera
    if (modalSucio && !confirm("Tenés adelantos escritos sin guardar. ¿Cerrar igual y perderlos?")) return;
    modalSucio = false;
    document.getElementById("modalPagoCard").classList.remove("ancho");
    document.getElementById("modalPago").classList.remove("show");
    // limpieza del modo documento (mini PDF): si quedó activo, se apaga
    document.body.classList.remove("print-doc");
    document.getElementById("modalPagoCard").classList.remove("doc");
  }

  /* ============================================================
     COPIAR UN DOCUMENTO COMO IMAGEN — sin librerías.
     El nodo se clona con el CSS de la app adentro, se rasteriza vía
     SVG → canvas (2x, nítido para WhatsApp) y va al portapapeles.
     Si el navegador no deja copiar, se descarga como PNG.
     ============================================================ */
  async function nodoAImagenBlob(nodo) {
    // Todo el CSS accesible de la página, para que el clon se vea idéntico
    let css = "";
    for (const sh of document.styleSheets) {
      try { for (const r of sh.cssRules) css += r.cssText + "\n"; } catch (e) { /* hoja externa: ignorar */ }
    }
    const clon = nodo.cloneNode(true);
    clon.querySelectorAll(".modal-actions,.no-print,button").forEach(x => x.remove());
    // Las imágenes van embebidas: al rasterizar un SVG no se cargan URLs
    for (const img of clon.querySelectorAll("img")) {
      try {
        const b = await (await fetch(img.src)).blob();
        img.src = await new Promise(res => {
          const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b);
        });
      } catch (e) { img.remove(); }
    }
    const w = Math.ceil(nodo.scrollWidth) + 48, h = Math.ceil(nodo.scrollHeight) + 48;

    // Wrapper XHTML construido por DOM y serializado como XML válido
    const XH = "http://www.w3.org/1999/xhtml";
    const box = document.createElementNS(XH, "div");
    box.setAttribute("style", `width:${w}px;padding:24px;background:#fff;box-sizing:border-box;` +
      `font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,system-ui,sans-serif`);
    const st = document.createElementNS(XH, "style");
    st.textContent = css;
    box.appendChild(st);
    box.appendChild(clon);
    const svgTxt = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<foreignObject width="100%" height="100%">` +
      new XMLSerializer().serializeToString(box) + `</foreignObject></svg>`;

    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error("no se pudo dibujar el documento"));
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgTxt);
    });
    const ESC = 2;                                   // 2x: nítido al pegarlo
    const cv = document.createElement("canvas");
    cv.width = w * ESC; cv.height = h * ESC;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.scale(ESC, ESC);
    ctx.drawImage(img, 0, 0);
    return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error("canvas vacío")), "image/png"));
  }

  async function copiarNodoComoImagen(nodo, btn, nombreArchivo) {
    const original = btn.textContent;
    btn.disabled = true; btn.textContent = "Generando…";
    try {
      const blob = await nodoAImagenBlob(nodo);
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("Imagen copiada: pegala donde quieras (WhatsApp, mail…).");
      } catch (e) {
        // El navegador no dejó copiar: se descarga el PNG, mismo resultado
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = nombreArchivo || "documento.png";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast("El navegador no dejó copiar al portapapeles: se descargó como PNG.");
      }
    } catch (e) {
      toast("No se pudo generar la imagen: " + e.message, true);
    } finally {
      btn.disabled = false; btn.textContent = original;
    }
  }

  /* ============================================================
     MINI PDF SEMANAL — cómo se conforma el pago de la semana de un
     empleado, día por día, con horas y movimientos. Se descarga
     imprimiendo a PDF (el print muestra SOLO este documento).
     ============================================================ */
  function abrirDetalleSemana(empId, lunes) {
    const emp0 = empleados.find(e => e.id === empId), emp = emp0 && empSemana(emp0, lunes);
    if (!emp) return;
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");
    const lunesISO = isoDate(lunes);
    const dom = addDias(lunes, 6);
    const m = movSem[ks(empId, lunesISO)] || { extra: 0, adelantos: 0, descuentos: 0 };
    const pagada = pagadaSem(lunes, movSem[ks(empId, lunesISO)]);
    const monto = valorBaseSemana(emp, lunes);
    const heR = horasEfectivas(emp, lunes.getFullYear(), lunes.getMonth());
    const vh = heR > 0 ? monto / heR : 0;
    const regX = extraRegSem(emp, lunesISO);
    const hsX = r2((m.extra || 0) + sumaHoras(regX));               // tipeadas + registradas
    const dSemP = diasSemanaEmp(emp, lunes);
    const plusS = plusDeSemana(emp, lunes, movSem[ks(empId, lunesISO)], monto * dSemP / DIAS_LABORALES);
    const neto = netoSemanaEmp(emp, movSem[ks(empId, lunesISO)], lunes);   // la misma cuenta que la tabla
    const nf = franjasEmp(emp);
    const res = resumenAsistencia(emp, lunes, dom);
    const hoy0 = new Date(HOY.getFullYear(), HOY.getMonth(), HOY.getDate()).getTime();
    const NDIA = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

    let dias = "";
    for (let i = 0; i < 7; i++) {
      const d = addDias(lunes, i);
      const fi = isoDate(d);
      let celda;
      if (d.getTime() > hoy0) {
        celda = `<span class="mut">todavía no pasó</span>`;
      } else if (d.getDay() === 0) {
        const doms = turnosDomingo(emp, fi);
        celda = doms.length
          ? doms.map(t => {
              const p = [];
              if (t.desde) p.push(`Trabajó ${esc(t.desde)}–${esc(t.hasta)} · <b>${t.horas} hs</b>`);
              if (t.ajuste) p.push(`<b>${t.ajuste > 0 ? "+" : ""}${t.ajuste} hs</b> a mano`);
              return p.join(" · ") + ` <span class="dv-mas">todas de más</span>`;
            }).join("<br>")
          : `<span class="mut">sin obligación</span>`;
      } else {
        const partes = [];
        for (let fr = 1; fr <= nf; fr++) {
          const t = turnoDelDia(emp, fi, fr);
          const et = nf === 2 ? (fr === 1 ? "Mañana: " : "Tarde: ") : "";
          const aMano = t.ajuste
            ? ` <span class="${t.ajuste > 0 ? "dv-mas" : "dv-menos"}">${t.ajuste > 0 ? "+" : ""}${t.ajuste} hs a mano</span>` : "";
          if (!t.estado && t.franco) partes.push(excesoFranco(emp, fi, fr) > 0
            ? `${et}<span class="dv-menos">Franco que se pasa del cupo (cuenta como falta)</span>`
            : `${et}<b>Franco</b>`);
          else if (!t.estado) partes.push(`${et}<span class="dv-menos">Faltó</span>`);
          else if (t.rango) partes.push(`${et}${esc(t.rango.desde)}–${esc(t.rango.hasta)} · <b>${r2(t.horas)} hs</b>${t.desvio ? ` <span class="${t.desvio > 0 ? "dv-mas" : "dv-menos"}">${t.desvio > 0 ? "+" : ""}${t.desvio} hs</span>` : ""}${aMano}`);
          else partes.push(`${et}Turno normal${t.base ? ` · ${r2(t.base)} hs` : ""}${aMano}`);
        }
        const ex = turnoExtraDelDia(emp, fi);
        if (ex) partes.push(`Extra: ${esc(ex.desde)}–${esc(ex.hasta)} · <b>${ex.horas} hs</b> <span class="dv-mas">todas de más</span>`);
        celda = partes.join("<br>");
      }
      dias += `<tr${d.getDay() === 0 ? ` class="rec-off"` : ""}><td style="white-space:nowrap">${NDIA[d.getDay()]} ${fmtDia(d)}</td><td>${celda}</td></tr>`;
    }

    const filasPago = [];
    filasPago.push(["Monto de la semana", ars(monto)]);
    if (dSemP < DIAS_LABORALES) filasPago.push([`Semana parcial: ${dSemP} de ${DIAS_LABORALES} días (${emp.ingreso && emp.ingreso > lunesISO ? `ingresó el ${fmtDia(new Date(emp.ingreso + "T00:00:00"))}` : "baja a mitad de semana"})`, ars(monto * dSemP / DIAS_LABORALES)]);
    filasPago.push(["Horas pactadas por semana", `${emp.horasPactadas} hs`]);
    if (heR !== +emp.horasPactadas)
      filasPago.push([`Horas efectivas (${frTxt(+emp.francosMes)}/mes × ${fmtHoras(r2(horasFrancoMes(emp, lunes.getFullYear(), lunes.getMonth())))} hs, repartidos)`, `${fmtHoras(heR)} hs`]);
    filasPago.push(["Valor hora", arsExact(vh)]);
    if (hsX)          filasPago.push([`${extraDetalleTxt(m.extra, regX)} × ${arsExact(vh)}`, "+ " + ars(hsX * vh)]);
    const [rIni, rFin] = tramoEtapa(emp, lunesISO, isoDate(dom));
    const hsRS = horasReempRango(empId, rIni, rFin), hsFS = horasFerRango(empId, rIni, rFin);
    if (hsRS) filasPago.push([`Reemplazos (${fmtHoras(hsRS)} hs × ${arsExact(vh)}): ${esc(reempTexto(empId, lunesISO, isoDate(dom)))}`, "+ " + ars(hsRS * vh)]);
    if (hsFS) filasPago.push([`Feriados trabajados, doble (× ${arsExact(vh)}): ${esc(ferTexto(empId, lunesISO, isoDate(dom)))}`, "+ " + ars(hsFS * vh)]);
    if (plusS.pct)    filasPago.push([`Plus ${fmtPct(plusS.pct)} sobre ${ars(monto)}`, plusS.off ? "no se paga esta semana" : "+ " + ars(plusS.monto)]);
    const regSem = adelRegSem(empId, lunesISO);
    const adelSem = (m.adelantos || 0) + sumaMontos(regSem);          // a mano + registrados
    if (adelSem)      filasPago.push([adelDetalleTxt(regSem, m.adelantos || 0), "− " + ars(adelSem)]);
    if (m.descuentos) filasPago.push(["Descuentos", "− " + ars(m.descuentos)]);
    if (!hsX && !hsRS && !hsFS && !adelSem && !m.descuentos) filasPago.push(["Movimientos de la semana", "Sin extras, adelantos ni descuentos"]);

    card.classList.add("doc");
    document.body.classList.add("print-doc");
    card.innerHTML = `<div class="recibo" style="border:none;box-shadow:none;padding:0;max-width:100%">
      <div class="rec-head">
        <div class="rec-brand"><img src="img/logo.png" alt=""><div><div class="rec-tit">${NEGOCIO}</div><div class="rec-sub">EMPLEADOS · Detalle semanal · uso interno</div></div></div>
        <div class="rec-per"><div class="l">Semana</div><div class="v">lun ${fmtDia(lunes)} → dom ${fmtDia(dom)}</div></div>
      </div>
      <div class="rec-emp">
        <div><span class="l">Empleado</span><span class="v">${esc(emp.nombre)}</span></div>
        <div><span class="l">Cargo</span><span class="v">${esc(emp.cargo || "—")}</span></div>
        <div><span class="l">Acuerdo</span><span class="v">Semanal</span></div>
        <div><span class="l">Estado</span><span class="v">${pagada ? "✔ Pagada" : "Sin pagar"}</span></div>
      </div>
      <div class="franja-label" style="margin-top:14px">Día por día</div>
      <table class="rec-tbl det"><thead><tr><th>Día</th><th>Asistencia y horas</th></tr></thead>
        <tbody>${dias}</tbody></table>
      ${res && res.total ? `<p class="rec-nota">Resumen: <b>${res.presentes}/${res.total} turnos</b>${res.ausencias ? ` · ${res.ausencias} aus.` : ""}${res.hsMas ? ` · +${res.hsMas} hs de más` : ""}${res.hsMenos ? ` · −${res.hsMenos} hs de menos` : ""}.</p>` : ""}
      <div class="franja-label" style="margin-top:14px">Cómo se conforma el pago</div>
      <table class="rec-tbl"><tbody>${filasPago.map(r => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td></tr>`).join("")}</tbody></table>
      <div class="rec-neto"><span>Neto de la semana</span><b>${ars(neto)}</b></div>
      <div class="rec-foot">Emitido el ${String(HOY.getDate()).padStart(2, "0")}/${String(HOY.getMonth() + 1).padStart(2, "0")}/${HOY.getFullYear()} · Documento de uso interno — no reemplaza el recibo de sueldo oficial.</div>
    </div>
    <div class="modal-actions no-print" style="margin-top:16px">
      <button class="btn-primary" id="dw_print">⬇ Descargar PDF</button>
      <button class="btn-sec" id="dw_copiar">📋 Copiar imagen</button>
      <button class="btn-sec" id="dw_cerrar">Cerrar</button>
    </div>`;
    back.classList.add("show");
    card.querySelector("#dw_cerrar").onclick = cerrarModalPago;
    card.querySelector("#dw_print").onclick = () => window.print();
    card.querySelector("#dw_copiar").onclick = () =>
      copiarNodoComoImagen(card.querySelector(".recibo"), card.querySelector("#dw_copiar"),
                           `semana-${esc(emp.nombre).replace(/\s+/g, "-")}-${lunesISO}.png`);
  }

  /* ---- Modal rápido: registrar turno de refuerzo ---- */
  function abrirModalTurno() {
    const refz = empleados.filter(e => e.tipo === "refuerzo" && +e.activo !== 0);
    const back = document.getElementById("modalPago");
    const card = document.getElementById("modalPagoCard");

    if (!refz.length) {
      card.innerHTML = `<h4>Registrar turno de refuerzo</h4>
        <div class="empty-state" style="border:0;padding:20px 10px">No hay empleados de tipo <b>Refuerzo</b>. Creá uno desde Empleados con tipo "Refuerzo (por turnos)".</div>
        <div class="modal-actions"><button class="btn-sec" id="mt_cerrar" style="flex:1;justify-content:center">Cerrar</button></div>`;
      back.classList.add("show");
      card.querySelector("#mt_cerrar").onclick = cerrarModalPago;
      return;
    }

    card.innerHTML = `<h4>Registrar turno de refuerzo</h4>
      <div class="field"><label>Empleado</label>
        <select id="mt_emp">${refz.map(e => `<option value="${e.id}">${esc(e.nombre)}${e.cargo ? " · " + esc(e.cargo) : ""}</option>`).join("")}</select></div>
      <div class="field"><label>Fecha</label><input id="mt_fecha" type="date" value="${isoDate(HOY)}"></div>
      <div class="field"><label>Desde</label><input id="mt_desde" type="time"></div>
      <div class="field"><label>Hasta</label><input id="mt_hasta" type="time"></div>
      <div id="mt_hs" style="font-size:12px;color:var(--c-warn);font-weight:600;margin-bottom:10px"></div>
      <div class="modal-actions">
        <button class="btn-primary" id="mt_guardar">Guardar turno</button>
        <button class="btn-sec" id="mt_cancelar">Cancelar</button>
      </div>`;
    back.classList.add("show");

    const hsLive = () => {
      const d = card.querySelector("#mt_desde").value, h = card.querySelector("#mt_hasta").value;
      card.querySelector("#mt_hs").textContent = (d && h) ? `${r2(horasEntre(d, h))} horas de trabajo` : "";
    };
    card.querySelector("#mt_desde").onchange = hsLive;
    card.querySelector("#mt_hasta").onchange = hsLive;
    card.querySelector("#mt_desde").oninput = hsLive;
    card.querySelector("#mt_hasta").oninput = hsLive;

    card.querySelector("#mt_cancelar").onclick = cerrarModalPago;
    card.querySelector("#mt_guardar").onclick = conCandado("turno", async () => {
      const empId = +card.querySelector("#mt_emp").value;
      const fecha = card.querySelector("#mt_fecha").value;
      const desde = card.querySelector("#mt_desde").value;
      const hasta = card.querySelector("#mt_hasta").value;
      if (!fecha) { toast("Poné la fecha del turno.", true); return; }
      if (!desde || !hasta) { toast("Cargá el horario completo (desde y hasta).", true); return; }
      const r = await guardarTurnoRefuerzo({ empId, fecha, desde, hasta });
      if (r && r.cancelado) return;
      if (!r || r.error) { toast("No se pudo guardar: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
      cerrarModalPago();
      await cargar();
      render();
      toast(r.duplicado ? AVISO_DUP : `Turno registrado: ${r2(horasEntre(desde, hasta))} hs.`);
    });
  }

  /* ============================================================
     RECIBOS
     ============================================================ */
  // Conceptos de la PERSONA entera (cruzan etapas del acuerdo): el aguinaldo de una baja
  function recFilasPersona(c) {
    const rows = [];
    if (c.sac) { const sc = c.sac; rows.push([`Aguinaldo ${sc.semestre === 1 ? "1er" : "2do"} semestre (proporcional por baja): ½ de ${ars(sc.mejor)} (mejor sueldo en negro, ${MESES[sc.mejorMes]}) × ${sc.dias}/180 días`, sc.off ? "no se paga este mes" : "+ " + ars(sc.calc)]); }
    return rows;
  }
  function recTablaPersonaHTML(c) {
    const rows = recFilasPersona(c);
    return rows.length ? `<table class="rec-tbl"><tbody>` + rows.map(r => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td></tr>`).join("") + `</tbody></table>` : "";
  }

  let recEmpId = null, recMes = MES_TRABAJO, recAnio = ANIO_TRABAJO;

  function renderRecibos() {
    const elegibles = empleados;
    if (recEmpId == null || !elegibles.find(e => e.id === recEmpId)) recEmpId = elegibles.length ? elegibles[0].id : null;
    const emp = elegibles.find(e => e.id === recEmpId);

    let html = `<div class="page-head"><h3>Recibos</h3>
      <div class="toolbar">
        <select id="recEmp">${elegibles.map(e => `<option value="${e.id}"${e.id === recEmpId ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select>
        <select id="recMes">${MESES.map((m, i) => `<option value="${i}"${i === recMes ? " selected" : ""}>${m}</option>`).join("")}</select>
        <select id="recAnio">${aniosElegibles().map(a => `<option value="${a}"${a === recAnio ? " selected" : ""}>${a}</option>`).join("")}</select>
        <button class="btn-primary" id="recPdf">⬇ Exportar PDF</button>
      </div></div>`;

    if (!emp) {
      html += `<div class="empty-state">No hay empleados cargados.</div>`;
      content().innerHTML = html;
      return;
    }

    const c = costoMensualEmpleado(emp, recAnio, recMes);
    const resAsist = resumenAsistencia(emp, new Date(recAnio, recMes, 1), new Date(recAnio, recMes + 1, 0));
    const hoyStr = `${String(HOY.getDate()).padStart(2,"0")}/${String(HOY.getMonth()+1).padStart(2,"0")}/${HOY.getFullYear()}`;

    html += `<div class="recibo" id="recibo">
      <div class="rec-head">
        <div class="rec-brand"><img src="img/logo.png" alt=""><div><div class="rec-tit">${NEGOCIO}</div><div class="rec-sub">EMPLEADOS · Recibo de pago · uso interno</div></div></div>
        <div class="rec-per"><div class="l">Período</div><div class="v">${MESES[recMes]} ${recAnio}</div></div>
      </div>
      <div class="rec-emp">
        <div><span class="l">Empleado</span><span class="v">${esc(emp.nombre)}</span></div>
        <div><span class="l">Cargo</span><span class="v">${esc(emp.cargo || "—")}</span></div>
        <div><span class="l">Tipo de acuerdo</span><span class="v">${tipoMesLabel(emp, recAnio, recMes)}</span></div>
        <div><span class="l">Ingreso</span><span class="v">${esc(emp.ingreso || "—")}</span></div>
      </div>`;

    const bRec = blancoDelMes(emp, recAnio, recMes);          // parte en blanco (recibo oficial)

    if (!c.cuenta) {
      html += `<div class="empty-state" style="margin:18px 0">Sin liquidación en negro en ${MESES[recMes]} ${recAnio} — ${esc(motivoNoAplica(emp, recAnio, recMes))}.</div>`;
    } else if (emp.tipo === "libre") {
      // ---- Libre: lista de pagos sueltos del mes ----
      const lista = pagosDelMes(emp.id, recAnio, recMes);
      if (!lista.length) {
        html += `<div class="empty-state" style="margin:18px 0">Sin pagos registrados en ${MESES[recMes]} ${recAnio}.</div>`;
      } else {
        html += `<table class="rec-tbl det"><thead><tr><th>Fecha</th><th>Detalle</th><th class="r">Monto</th></tr></thead><tbody>`;
        for (const p of lista) {
          const [yy, mm2, dd] = p.fecha.split("-");
          html += `<tr><td>${dd}/${mm2}/${yy}</td><td>${esc(p.nota || "Pago")}</td><td class="r">${ars(p.monto)}</td></tr>`;
        }
        html += `</tbody></table>
        <p class="rec-nota">Pagos sueltos registrados en la sección Pagos libres.</p>`;
      }
    } else if (emp.tipo === "refuerzo") {
      // ---- Refuerzo: turnos del mes + cálculo por horas ----
      const lista = turnosDelMes(emp.id, recAnio, recMes);
      if (!lista.length) {
        html += `<div class="empty-state" style="margin:18px 0">Sin turnos registrados en ${MESES[recMes]} ${recAnio}.</div>`;
      } else {
        html += `<table class="rec-tbl det"><thead><tr><th>Fecha</th><th>Horario</th><th class="r">Horas</th></tr></thead><tbody>`;
        for (const t of lista) {
          const [yy, mm2, dd] = t.fecha.split("-");
          html += `<tr><td>${dd}/${mm2}/${yy}</td><td>${esc(t.desde)}–${esc(t.hasta)}</td><td class="r">${r2(t.horas)} hs</td></tr>`;
        }
        html += `</tbody></table>`;
      }
      if (lista.length || c.pagoExtra || c.pagoFer || c.adelantos || c.descuentos) {
        const rows = [];
        rows.push(["Total de horas del mes", c.horasMes + " hs"]);
        rows.push(["Valor hora del mes", arsExact(c.valorMes) + (pctBadge(c.variacion) ? " " + pctBadge(c.variacion) : "")]);
        rows.push(["Pago base (horas × valor hora)", ars(c.pagoBase)]);
        if (c.hsExtra || c.hsReg || c.hsReemp) rows.push([extraDetalleTxt(c.hsExtra, extraRegMes(emp, recAnio, recMes), c.hsReemp, reempTexto(emp.id, isoDate(new Date(recAnio, recMes, 1)), isoDate(new Date(recAnio, recMes + 1, 0)))), "+ " + ars(c.pagoExtra)]);
        if (c.hsFer) rows.push([`Feriados trabajados, doble: ${esc(ferTexto(emp.id, isoDate(new Date(recAnio, recMes, 1)), isoDate(new Date(recAnio, recMes + 1, 0))))}`, "+ " + ars(c.pagoFer)]);
        if (c.adelantos) rows.push([adelDetalleTxt(adelRegMes(emp.id, recAnio, recMes), +((mov[k(emp.id, recAnio, recMes)] || {}).adelantos || 0)), "− " + ars(c.adelantos)]);
        if (c.descuentos) rows.push(["Descuentos", "− " + ars(c.descuentos)]);
        html += `<table class="rec-tbl"><tbody>` + rows.map(r => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td></tr>`).join("") + `</tbody></table>`;
      }
    } else for (const p of (c.etapas || [{ tipo: emp.tipo, emp, c }])) {
      // Con un cambio de acuerdo a mitad de mes, cada etapa con su tramo (y su cuenta)
      const cp = p.c, empP = p.emp;
      if (c.etapas && c.etapas.length > 1) html += `<div class="franja-label" style="margin-top:14px">${tipoLabel[p.tipo]} · del ${fechaDMA(p.desde)} al ${fechaDMA(p.hasta)}</div>`;
      if (p.tipo === "semanal") {
      // ---- Detalle semana a semana ----
      const semsRec = semanasDelMesEmp(empP, recAnio, recMes);
      const plusRec = semsRec.some(s => s.plus.pct);
      html += `<table class="rec-tbl det"><thead><tr>
        <th>Semana</th><th class="c">Días en el mes</th><th class="c">Pagada</th><th class="r">Monto</th><th class="r">Hs extra</th>${plusRec ? `<th class="r">Plus</th>` : ""}<th class="r">Adelantos</th><th class="r">Descuentos</th><th class="r">Aporte al mes</th></tr></thead><tbody>`;
      // Misma cuenta semana a semana que la liquidación y el Resumen: una sola fuente
      for (const s of semsRec) {
        const sab = addDias(s.lunes, 5);
        html += `<tr class="${s.cuenta ? "" : "rec-off"}">
          <td>lun ${fmtDia(s.lunes)} → sáb ${fmtDia(sab)}</td>
          <td class="c">${s.diasEnMes}/${DIAS_LABORALES}${s.dSem < DIAS_LABORALES ? `<div class="sub">semana parcial: ${s.dSem} días</div>` : ""}</td>
          <td class="c">${s.aplica ? (s.pagada ? "Sí" : "No") : "no aplica"}</td>
          <td class="r">${ars(s.monto * s.fSem)}${s.dSem < DIAS_LABORALES ? `<div class="sub">${s.dSem}/${DIAS_LABORALES} de ${ars(s.monto)}</div>` : ""}</td>
          <td class="r">${s.extra + s.hsReg ? fmtHoras(r2(s.extra + s.hsReg)) : "—"}</td>
          ${plusRec ? `<td class="r">${!s.plus.pct ? "—" : s.plus.off ? "no se paga" : ars(s.plus.monto)}</td>` : ""}
          <td class="r">${s.adelantos ? ars(s.adelantos) : "—"}</td>
          <td class="r">${s.descuentos ? ars(s.descuentos) : "—"}</td>
          <td class="r"><b>${s.cuenta ? ars(s.aporteMes) : "—"}</b>${s.cuenta && s.hsFerMes ? `<div class="sub">incl. feriado ${fmtHoras(s.hsFerMes)} hs</div>` : ""}</td></tr>`;
      }
      html += `</tbody></table>
      <p class="rec-nota">Solo se computan las semanas marcadas como pagadas. Las semanas que cruzan el cambio de mes se prorratean por los días que caen en ${MESES[recMes]}.</p>`;
      html += recTablaPersonaHTML(cp);
    } else {
      // ---- Mensual / Por hora: conceptos del mes ----
      const rows = [];
      rows.push([empP.tipo === "porhora" ? "Acuerdo del mes (valor hora)" : "Acuerdo del mes",
        (empP.tipo === "porhora" ? arsExact(cp.valorMes) : ars(cp.valorMes)) + (pctBadge(cp.variacion) ? " " + pctBadge(cp.variacion) : "")]);
      if (empP.tipo !== "porhora" && empP.tipo !== "servicio") rows.push(["Valor hora", arsExact(cp.valorHora)]);
      if (empP.tipo !== "servicio") rows.push(["Horas del mes", cp.horasMes + " hs"]);
      if (cp.prop) rows.push(cp.prop.off
        ? ["Proporcional por ingreso/baja", `no se aplicó: mes completo (${cp.prop.motivo})`]
        : [`Proporcional (${cp.prop.motivo})`, `${cp.prop.dias} de 30 días`]);
      rows.push(["Pago base", ars(cp.pagoBase)]);
      if (cp.hsExtra || cp.hsReg || cp.hsReemp) rows.push([extraDetalleTxt(cp.hsExtra, cp.hsReg ? extraRegMes(empP, recAnio, recMes) : [], cp.hsReemp, reempTexto(empP.id, isoDate(new Date(recAnio, recMes, 1)), isoDate(new Date(recAnio, recMes + 1, 0)))), "+ " + ars(cp.pagoExtra)]);
      if (cp.plus && cp.plus.pct) rows.push([
        cp.plus.pendiente ? `Plus ${fmtPct(cp.plus.pct)} sobre el sueldo en negro` : `Plus ${fmtPct(cp.plus.pct)} sobre el sueldo en negro (${ars(cp.plus.base)})`,
        cp.plus.off ? "no se paga este mes" : cp.plus.pendiente ? "falta el recibo para calcularlo" : "+ " + ars(cp.plus.monto)]);
      if (cp.hsFer) rows.push([`Feriados trabajados, doble y en negro: ${esc(ferTexto(empP.id, isoDate(new Date(recAnio, recMes, 1)), isoDate(new Date(recAnio, recMes + 1, 0))))}`,
        cp.ferPend ? "falta el valor hora para calcularlo" : "+ " + ars(cp.pagoFer)]);
      if (cp.adelantos) rows.push([adelDetalleTxt(adelRegMes(empP.id, recAnio, recMes), +((mov[k(empP.id, recAnio, recMes)] || {}).adelantos || 0)), "− " + ars(cp.adelantos)]);
      if (cp.descuentos) rows.push(["Descuentos", "− " + ars(cp.descuentos)]);
      rows.push(...recFilasPersona(cp));
      if (!cp.hsExtra && !cp.hsReg && !cp.hsReemp && !cp.hsFer && !cp.adelantos && !cp.descuentos) rows.push(["Movimientos del mes", empP.tipo === "servicio" ? "Sin adelantos ni descuentos" : "Sin extras, adelantos ni descuentos"]);
      html += `<table class="rec-tbl"><tbody>` + rows.map(r => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td></tr>`).join("") + `</tbody></table>`;
    }
    }
    if (c.etapas) html += recTablaPersonaHTML(c);          // aguinaldo de una baja: de la persona, una sola vez

    // ---- Parte en blanco: sale del recibo oficial importado ----
    if (bRec && !bRec.falta) {
      html += `<div class="franja-label" style="margin-top:18px">Parte en blanco (recibo oficial)</div>
        <table class="rec-tbl"><tbody>
          <tr><td>Sueldo bruto</td><td class="r">${ars(bRec.bruto)}</td></tr>
          <tr><td>Descuentos de ley al empleado</td><td class="r">− ${ars(bRec.bruto - bRec.neto)}</td></tr>
          <tr><td><b>Neto del recibo</b></td><td class="r"><b>${ars(bRec.neto)}</b></td></tr>
          <tr><td>Cargas sociales que paga el empleador</td><td class="r">${ars(bRec.cargas)}</td></tr>
        </tbody></table>`;
    } else if (bRec && bRec.falta) {
      html += `<div class="empty-state" style="margin:14px 0">Este empleado cobra en blanco pero todavía no se cargó su recibo de ${MESES[recMes]} ${recAnio}. Subilo en <b>Sueldos en blanco</b>.</div>`;
    }

    // ---- Cierre: cómo se reparte el acuerdo y cuánto sale ----
    const qRec = cuadroMes(emp, recAnio, recMes);
    if (qRec.faltaRecibo && qRec.reg === "mixto") {
      html += `<div class="rec-neto" style="background:#fef0f0;border-color:#f5c6c6;color:var(--c-danger)">
        <span>No se puede liquidar todavía</span><b style="color:var(--c-danger)">falta el recibo</b></div>
        <p class="rec-nota">El acuerdo total de ${MESES[recMes]} es ${ars(qRec.total)}. Hasta que no cargues el recibo del mes no se sabe cuánto va en mano.</p>`;
    } else if (qRec.cobra != null && (qRec.cobra > 0 || c.cuenta)) {
      // Lo que le falta cobrar: los adelantos ya los recibió (se muestran aparte)
      html += `<div class="rec-neto"><span>Neto a cobrar — ${MESES[recMes]} ${recAnio}</span><b>${ars(qRec.cobra - (qRec.adel || 0))}</b></div>`;
      if (qRec.adel) html += `<p class="rec-nota">Ya recibió ${ars(qRec.adel)} en adelantos: en total cobra ${ars(qRec.cobra)} por ${MESES[recMes]}.</p>`;
      if (qRec.rb && (qRec.rb.motivo || qRec.rb.manual))
        html += `<p class="rec-nota">El recibo de ${MESES[recMes]} ${MOTIVO_REC[qRec.rb.motivo] || "es especial"}: lo que va en mano se calcula con su recibo de un mes común
          (${ars(qRec.rb.neto)}${qRec.rb.manual ? ", cargado a mano" : qRec.rb.de ? `, de ${MESES[qRec.rb.de.mes]}` : ""}).</p>`;
      if (qRec.derivado && qRec.blanco > 0) {
        const pN = pctParte(qRec, qRec.negro), pB = pctParte(qRec, qRec.blanco);
        html += `<table class="rec-tbl"><tbody>
          <tr><td>Acuerdo total del mes</td><td class="r"><b>${ars(qRec.total)}</b></td></tr>
          <tr><td>Por recibo (en blanco)${cobraPorBanco(emp, qRec.reg) ? " · 🏦 por banco" : " · en efectivo"}</td><td class="r">${ars(qRec.blanco)} · <b>${pB != null ? pB.toFixed(1) : "—"}%</b></td></tr>
          <tr><td>En mano (lo que resta)</td><td class="r">${ars(qRec.negro)} · <b>${pN != null ? pN.toFixed(1) : "—"}%</b></td></tr>
        </tbody></table>
        <p class="rec-nota">Costo total para el empleador: <b>${ars(qRec.costo)}</b>.</p>`;
      } else if (qRec.blanco > 0) {
        html += `<p class="rec-nota">Cobra todo por recibo${qRec.negro > 0 ? `, salvo los feriados trabajados: <b>${ars(qRec.negro)}</b> en mano` : ""}. Costo total para el empleador: <b>${ars(qRec.costo)}</b>.</p>`;
      }
    }
    if (resAsist && resAsist.total) {
      html += `<p class="rec-nota">Asistencia del mes: <b>${resAsist.presentes}/${resAsist.total} turnos</b>${resAsist.ausencias ? ` · ${resAsist.ausencias} ausencia${resAsist.ausencias > 1 ? "s" : ""}` : " · sin ausencias"}.</p>`;
    }
    html += `
      <div class="rec-firmas">
        <div><div class="lin"></div>Firma empleado</div>
        <div><div class="lin"></div>Firma empleador</div>
      </div>
      <div class="rec-foot">Emitido el ${hoyStr} · Documento de uso interno — no reemplaza el recibo de sueldo oficial.</div>
    </div>`;

    content().innerHTML = html;
    document.getElementById("recEmp").onchange = (e) => { recEmpId = +e.target.value; renderRecibos(); };
    document.getElementById("recMes").onchange = (e) => { recMes = +e.target.value; renderRecibos(); };
    document.getElementById("recAnio").onchange = (e) => { recAnio = +e.target.value; renderRecibos(); };
    document.getElementById("recPdf").onclick = () => window.print();
  }

  /* ============================================================
     SUELDOS EN BLANCO — recibos oficiales
     ------------------------------------------------------------
     El PDF se lee en el servidor y vuelve acá SIN guardarse: primero
     se revisa, se confirma a quién corresponde cada recibo, y recién
     ahí se guarda. Todo campo leído es editable a mano, así que si el
     PDF falla siempre se puede cargar igual.
     ============================================================ */
  let blMes = MES_TRABAJO, blAnio = ANIO_TRABAJO;
  let blPreview = null;                 // recibos leídos, todavía sin confirmar

  // Conceptos que paga el EMPLEADOR. Agregar uno acá lo suma en todos lados.
  const CARGAS = [
    ["c_seg_social",  "Seguridad social"],
    ["c_obra_social", "Obra social"],
    ["c_inssjp",      "INSSJP"],
    ["c_svco",        "Seguro de vida"],
    ["c_sindical",    "Sindicato"],
    ["c_art",         "ART"],
    ["c_camaras",     "Cámaras"],
    ["c_otros",       "Otros"],
  ];
  const CAMPOS_TXT = ["nombre_pdf","cuil","legajo","categoria","modalidad","obra_social","periodo_dev"];
  const CAMPOS_NUM = ["bruto","neto","remunerativo","no_remun","desc_trab","contrib","costo_total"];

  const sumaCargas = (r) => CARGAS.reduce((s, [k]) => s + (+r[k] || 0), 0);
  const reciboDe = (empId, anio, mes) => recibos.find(r => r.empId === empId && r.anio === anio && r.mes === mes) || null;
  const recibosDelMes = (anio, mes) => recibos.filter(r => r.anio === anio && r.mes === mes);

  function reciboVacio() {
    const r = { empId: 0, anio: blAnio, mes: blMes, origen: "manual", avisos: [], confianza: "ninguna", yaExiste: false };
    CAMPOS_TXT.forEach(c => r[c] = "");
    CAMPOS_NUM.forEach(c => r[c] = 0);
    CARGAS.forEach(([k]) => r[k] = 0);
    return r;
  }

  /* ---- Avisos de una tarjeta (lo que hay que mirar antes de guardar) ---- */
  function avisosRecibo(r) {
    const av = [...(r.avisos || [])];
    const emp = empleados.find(e => e.id === r.empId);
    if (r.confianza === "baja" && r.nombre_pdf)
      av.push(`El recibo dice "${r.nombre_pdf}" y lo asocié por parecido. Confirmá que sea la persona correcta.`);
    if (r.confianza === "ninguna" && r.nombre_pdf && !r.empId)
      av.push(`No pude identificar a "${r.nombre_pdf}" entre tus empleados. Elegilo a mano.`);
    if (r.empId && reciboDe(r.empId, r.anio, r.mes))
      av.push("Ya hay un recibo cargado para esta persona en este período: al guardar se reemplaza.");
    if (emp && emp.registracion === "negro")
      av.push(`${emp.nombre} figura como "En negro" (sin recibo). Si cobra por recibo, cambiale la situación de pago en Empleados.`);
    if (+r.bruto && +r.contrib && +r.costo_total && Math.abs((+r.bruto + +r.contrib) - +r.costo_total) > 1)
      av.push("Bruto + contribuciones no da el costo total. Revisá los importes.");
    if (+r.contrib && Math.abs(sumaCargas(r) - +r.contrib) > 1)
      av.push("El desglose por organismo no suma el subtotal de contribuciones.");
    return av;
  }

  function reciboCardHTML(r, i) {
    const av = avisosRecibo(r);
    const inp = (campo, extra) => `<input type="text" inputmode="decimal" class="in-monto" data-campo="${campo}" value="${fmtMonto(+r[campo] || 0)}"${extra || ""}>`;
    return `<div class="form-panel recibo-card" data-i="${i}">
      <div class="rc-head">
        <h4 style="margin:0">Recibo ${i + 1}${r.nombre_pdf ? " · " + esc(r.nombre_pdf) : ""}</h4>
        <button class="btn-icon" data-quitar="${i}" title="Descartar este recibo">✕</button>
      </div>

      <div class="grid3">
        <div class="field"><label>¿De quién es?</label>
          <select data-campo="empId">
            <option value="0">— Elegí el empleado —</option>
            ${empleados.map(e => `<option value="${e.id}"${e.id === r.empId ? " selected" : ""}>${esc(e.nombre)}${+e.activo === 0 ? " (inactivo)" : ""}</option>`).join("")}
          </select></div>
        <div class="field"><label>Mes del pago</label>
          <select data-campo="mes">${MESES.map((m, k) => `<option value="${k}"${k === r.mes ? " selected" : ""}>${m}</option>`).join("")}</select></div>
        <div class="field"><label>Año del pago</label><input type="number" data-campo="anio" value="${r.anio}"></div>
      </div>

      ${r.cuil || r.categoria || r.modalidad ? `<p class="note" style="margin:10px 0 0">
        ${r.cuil ? `CUIL ${esc(r.cuil)}` : ""}${r.legajo ? ` · legajo ${esc(r.legajo)}` : ""}${r.categoria ? ` · ${esc(r.categoria)}` : ""}${r.modalidad ? ` · ${esc(r.modalidad)}` : ""}${r.periodo_dev ? ` · devengado ${esc(r.periodo_dev)}` : ""}
      </p>` : ""}

      <div class="franja-label">Del recibo</div>
      <div class="grid3">
        <div class="field"><label>Sueldo bruto</label>${inp("bruto")}</div>
        <div class="field"><label>Descuentos al trabajador</label>${inp("desc_trab")}</div>
        <div class="field"><label>Neto — lo que cobra</label>${inp("neto")}</div>
      </div>

      <div class="franja-label">Cargas sociales que pagás vos</div>
      <div class="grid4">
        ${CARGAS.map(([k, lbl]) => `<div class="field"><label>${lbl}</label>${inp(k)}</div>`).join("")}
      </div>

      <div class="preview-box">
        <span>Suma del desglose: <b data-suma>${ars(sumaCargas(r))}</b></span>
        <span class="field" style="margin:0"><label>Subtotal contribuciones</label>${inp("contrib")}</span>
        <span class="field" style="margin:0"><label>Costo total empleador</label>${inp("costo_total")}</span>
      </div>

      <div class="rc-total" data-resumen>${resumenCardHTML(r)}</div>

      ${av.length ? `<div class="rc-avisos">${av.map(a => `<div>⚠ ${esc(a)}</div>`).join("")}</div>` : ""}
    </div>`;
  }

  // Línea de cierre de la tarjeta: cobra / te cuesta / diferencia
  function resumenCardHTML(r) {
    const neto = +r.neto || 0, costo = +r.costo_total || 0;
    const extra = costo - neto;
    const pctExtra = neto > 0 ? (extra / neto * 100) : 0;
    return `<span>Cobra <b>${ars(neto)}</b></span>
      <span>Te cuesta <b class="rc-costo">${ars(costo)}</b></span>
      ${costo > 0 && neto > 0 ? `<span class="rc-dif">+${ars(extra)} · ${pctExtra.toFixed(0)}% más</span>` : ""}`;
  }

  function renderBlanco() {
    const enBl = empleados.filter(e => regMes(e, blAnio, blMes) !== "negro");

    let html = `<div class="page-head">
      <div class="head-nav">
        <h3>Recibos y costo real</h3>
        <div class="mes-nav">
          <button class="nav-btn" id="blPrev" aria-label="Mes anterior"${idxMes(blAnio, blMes) <= IDX_MIN ? " disabled" : ""}>◀</button>
          <div class="mes-box"><div class="l">Mes de pago</div><div class="d">${MESES[blMes]} ${blAnio}</div></div>
          <button class="nav-btn" id="blNext" aria-label="Mes siguiente"${idxMes(blAnio, blMes) >= IDX_MAX ? " disabled" : ""}>▶</button>
        </div>
      </div>
      <div class="toolbar">
        <button class="btn-primary" id="blImportar">⬆ Importar recibo PDF</button>
        <button class="btn-sec" id="blManual">+ Cargar a mano</button>
      </div></div>
      <input type="file" id="blFile" accept="application/pdf,.pdf" style="display:none">`;

    if (!enBl.length) {
      html += `<div class="empty-state">Todavía no hay empleados en blanco. Entrá a <b>Empleados</b>, editá a quien corresponda y poné <b>Situación de pago</b> en “Mixto” o “Todo en blanco”. Después volvé acá a subir el recibo.</div>`;
    }

    /* ---------- Revisión de lo importado ---------- */
    if (blPreview && blPreview.length) {
      const listos = blPreview.filter(r => r.empId > 0).length;
      html += `<div class="banner-warn">Leí <b>${blPreview.length} recibo${blPreview.length > 1 ? "s" : ""}</b>. Revisá que cada uno esté asignado a la persona correcta y confirmá. <b>Todavía no se guardó nada.</b></div>`;
      html += blPreview.map((r, i) => reciboCardHTML(r, i)).join("");
      html += `<div class="form-actions" style="margin-bottom:22px">
        <button class="btn-primary" id="blGuardar"${listos ? "" : " disabled"}>Guardar ${listos} de ${blPreview.length}</button>
        <button class="btn-sec" id="blDescartar">Descartar todo</button>
      </div>`;
      content().innerHTML = html;
      wireBlanco();
      return;
    }

    /* ---------- Lo ya cargado en el mes ---------- */
    const delMes = recibosDelMes(blAnio, blMes);
    if (!delMes.length) {
      html += `<div class="empty-state">Sin recibos cargados en ${MESES[blMes]} ${blAnio}.<br>Subí el PDF del liquidador con <b>Importar recibo PDF</b>, o cargalo a mano.</div>`;
    } else {
      let tCobra = 0, tCargas = 0, tCosto = 0;
      html += `<div class="tbl-wrap"><table class="tbl"><thead><tr>
        <th>Empleado</th><th class="r">Bruto</th><th class="r">Neto — lo que cobra</th>
        <th class="r">Cargas que pagás</th><th class="r">Costo real</th><th class="c">Origen</th><th class="c"></th>
        </tr></thead><tbody>`;
      for (const r of delMes) {
        const emp = empleados.find(e => e.id === r.empId);
        const cargas = (+r.costo_total || 0) - (+r.bruto || 0);
        tCobra += +r.neto || 0; tCargas += cargas; tCosto += +r.costo_total || 0;
        html += `<tr>
          <td class="emp-cell"><strong>${esc(emp ? emp.nombre : "—")}</strong>
            <div class="sub">${emp ? esc(regLabel[emp.registracion] || "") : ""}${r.nombre_pdf ? " · " + esc(r.nombre_pdf) : ""}</div></td>
          <td class="r">${ars(r.bruto)}</td>
          <td class="r neto">${ars(r.neto)}</td>
          <td class="r">${ars(cargas)}</td>
          <td class="r neto">${ars(r.costo_total)}</td>
          <td class="c"><span class="badge ${r.origen === "pdf" ? "bb" : "bgr"}">${r.origen === "pdf" ? "PDF" : "Manual"}</span></td>
          <td class="c"><button class="btn-icon" data-delrecibo="${r.id}" title="Eliminar recibo">✕</button></td></tr>`;
      }
      html += `</tbody><tfoot><tr>
        <td>Total en blanco — ${MESES[blMes]} ${blAnio}</td><td></td>
        <td class="r">${ars(tCobra)}</td><td class="r">${ars(tCargas)}</td>
        <td class="r" style="font-size:15px">${ars(tCosto)}</td><td colspan="2"></td></tr></tfoot></table></div>`;
      html += `<p class="note">La columna <b>Neto</b> es lo que efectivamente cobra el empleado. <b>Costo real</b> es lo que te sale a vos: incluye las cargas sociales que pagás por fuera del sueldo. La diferencia entre ambas es plata que sale de tu bolsillo y el empleado no ve.</p>`;
    }

    content().innerHTML = html;
    wireBlanco();
  }

  function wireBlanco() {
    const q = (id) => document.getElementById(id);
    const irBl = (paso) => { const d = moverMes(blAnio, blMes, paso); if (idxMes(d.anio, d.mes) < IDX_MIN || idxMes(d.anio, d.mes) > IDX_MAX) return;
      blAnio = d.anio; blMes = d.mes; blPreview = null; renderBlanco(); };
    if (q("blPrev")) q("blPrev").onclick = () => irBl(-1);
    if (q("blNext")) q("blNext").onclick = () => irBl(1);

    const file = q("blFile");
    if (q("blImportar")) q("blImportar").onclick = () => file.click();
    if (file) file.onchange = () => { if (file.files && file.files[0]) subirPDF(file.files[0]); };

    if (q("blManual")) q("blManual").onclick = () => {
      blPreview = [...(blPreview || []), reciboVacio()];
      renderBlanco();
    };
    if (q("blDescartar")) q("blDescartar").onclick = () => { blPreview = null; renderBlanco(); };
    if (q("blGuardar")) q("blGuardar").onclick = conCandado("recibos", guardarPreview);

    // Selects: cambian el contexto (avisos, duplicados) => se vuelve a dibujar
    content().querySelectorAll(".recibo-card select[data-campo]").forEach(sel => {
      sel.onchange = () => {
        const i = +sel.closest(".recibo-card").dataset.i;
        blPreview[i][sel.dataset.campo] = +sel.value;
        renderBlanco();
      };
    });
    // Números: se actualizan en el lugar para no perder el foco mientras se escribe
    content().querySelectorAll(".recibo-card input[data-campo]").forEach(el => {
      el.oninput = () => {
        const card = el.closest(".recibo-card");
        const i = +card.dataset.i;
        // El año es un entero; todo lo demás del recibo es plata
        if (el.dataset.campo === "anio") blPreview[i].anio = +el.value || 0;
        else {
          const v = leerMonto(el.value);
          if (Number.isNaN(v)) return;              // en rojo hasta que se entienda
          blPreview[i][el.dataset.campo] = v == null ? 0 : v;
        }
        const r = blPreview[i];
        card.querySelector("[data-suma]").textContent = ars(sumaCargas(r));
        card.querySelector("[data-resumen]").innerHTML = resumenCardHTML(r);
      };
    });
    content().querySelectorAll("[data-quitar]").forEach(b => {
      b.onclick = () => {
        blPreview.splice(+b.dataset.quitar, 1);
        if (!blPreview.length) blPreview = null;
        renderBlanco();
      };
    });
    content().querySelectorAll("[data-delrecibo]").forEach(b => {
      b.onclick = async () => {
        if (!confirm("¿Eliminar este recibo? Se pierden los datos de costo de ese mes.")) return;
        const r = await api("delete_recibo", { id: +b.dataset.delrecibo });
        if (!r || r.error) { toast("NO se eliminó: " + ((r && (r.detalle || r.error)) || "sin respuesta del servidor"), true); return; }
        await cargar(); renderBlanco();
        toast("Recibo eliminado.");
      };
    });
  }

  async function subirPDF(archivo) {
    content().innerHTML = `<div class="loader">Leyendo el PDF…</div>`;
    try {
      const fd = new FormData();
      fd.append("archivo", archivo);
      // sin Content-Type a mano: el navegador arma el multipart
      const res = await fetch("api.php?accion=import_recibo", { method: "POST", body: fd, headers: { "X-App-V": String(APP_V) } });
      if (res.status === 401) { location.href = "index.php"; return; }
      const d = await res.json();
      if (d.error) {
        blPreview = null;
        renderBlanco();
        toast(d.detalle || ("No se pudo leer el PDF: " + d.error), true);
        return;
      }
      blPreview = d.recibos.map(r => ({ ...r, empId: r.empIdSugerido || 0 }));
      // si el PDF trae un mes distinto al que estás mirando, se sigue al PDF
      if (blPreview[0] && blPreview[0].mes >= 0) { blMes = blPreview[0].mes; if (+blPreview[0].anio >= ANIO_MIN) blAnio = +blPreview[0].anio; }
      renderBlanco();
      const auto = blPreview.filter(r => r.empId > 0).length;
      toast(`Leí ${blPreview.length} recibo${blPreview.length > 1 ? "s" : ""}. ${auto} asignado${auto === 1 ? "" : "s"} automáticamente.`);
    } catch (e) {
      blPreview = null;
      renderBlanco();
      toast("No se pudo leer el PDF: " + e.message, true);
    }
  }

  async function guardarPreview() {
    if (content().querySelector(".recibo-card .in-error")) {
      toast("Hay un importe del recibo que no se entiende (marcado en rojo). Corregilo antes de guardar.", true); return;
    }
    const listos = blPreview.filter(r => r.empId > 0);
    if (!listos.length) { toast("Asigná al menos un recibo a un empleado.", true); return; }
    // Dos recibos del mismo empleado y mes: el segundo pisaría al primero sin avisar
    const vistos = new Map();
    for (const r of listos) { const kk = `${r.empId}|${r.anio}|${r.mes}`; vistos.set(kk, (vistos.get(kk) || 0) + 1); }
    const repetidos = [...vistos].filter(([, n]) => n > 1).map(([kk]) => { const [e, a, m] = kk.split("|"); return `${(empleados.find(x => x.id === +e) || {}).nombre || "?"} (${MESES[+m]} ${a})`; });
    if (repetidos.length) { toast(`Hay dos recibos para la misma persona y mes: ${repetidos.join(", ")}. Dejá uno solo o corregí a quién va.`, true); return; }
    let ok = 0; const errores = [], fallaron = [];
    for (const r of listos) {
      const payload = { empId: r.empId, anio: +r.anio, mes: +r.mes, origen: r.origen || "pdf" };
      CAMPOS_TXT.forEach(c => payload[c] = r[c] || "");
      CAMPOS_NUM.forEach(c => payload[c] = +r[c] || 0);
      CARGAS.forEach(([k]) => payload[k] = +r[k] || 0);
      const resp = await api("save_recibo", payload);
      if (resp && resp.ok) ok++;
      else { fallaron.push(r); errores.push((empleados.find(e => e.id === r.empId) || {}).nombre + ": " + ((resp && (resp.detalle || resp.error)) || "error")); }
    }
    // Los que fallaron quedan en pantalla para corregirlos (no hay que volver a subir el PDF)
    blPreview = fallaron.length ? fallaron : null;
    await cargar(); renderBlanco();
    if (errores.length) toast(`Guardé ${ok}. Fallaron (quedan en pantalla para corregir): ${errores.join(" · ")}`, true);
    else toast(`${ok} recibo${ok === 1 ? "" : "s"} guardado${ok === 1 ? "" : "s"}.`);
  }

  /* ============================================================
     RESUMEN
     ============================================================ */
  /* ---------- Estado de los filtros del Resumen ---------- */
  let resAnio = ANIO_TRABAJO, resEmp = 0, resSit = "todas";   // en enero abre el año que se acaba de cerrar
  let resMes = -1;          // -1 = año completo · 0-11 = un mes puntual (mes TRABAJADO)

  /* AGUINALDO EN EL RESUMEN (el de 🎁 Aguinaldo, desde el 2do semestre 2026):
     se va sumando mes a mes, solo de los que lo cobran y les corresponde.
       · Con monto en mano y/o recibo de aguinaldo: lo real (en mano + neto del
         recibo; el costo, con las cargas del recibo), repartido en los meses del
         semestre según los días trabajados.
       · Sin nada asignado todavía: estimado, 1/12 de lo que cobra (y cuesta) en el mes.
     El de quien se va (proporcional en su liquidación final) ya está en su mes. */
  let cacheAgui = new Map();
  function aguiSemRes(anio, sem) {
    const clave = `${anio}|${sem}`;
    if (!cacheAgui.has(clave)) cacheAgui.set(clave, anio * 2 + sem - 1 < AGUI_MIN ? [] : aguiFilas(anio, sem).filas.filter(f => f.a.corresponde));
    return cacheAgui.get(clave);
  }
  function aguiDevengado(anio, m, lista) {
    const sem = m <= 5 ? 1 : 2, ids = new Set(lista.map(e => e.id)), out = { cobra: 0, costo: 0, filas: [] };
    for (const f of aguiSemRes(anio, sem)) {
      const dias = ids.has(f.emp.id) ? diasTrabajadosMes(f.emp, anio, m) : 0;
      if (!dias) continue;
      let x;
      if (f.a.monto > 0 || f.rec) {
        const mano = +f.a.monto || 0, total = mano + (f.rec ? f.rec.neto : 0);
        const diasSem = [0, 1, 2, 3, 4, 5].reduce((t, i) => t + diasTrabajadosMes(f.emp, anio, i + (sem - 1) * 6), 0);
        x = { emp: f.emp, dias, diasSem, total, cobra: total * dias / diasSem,
              costo: (mano + (f.rec ? Math.max(f.rec.neto, f.rec.costo) : 0)) * dias / diasSem };
      } else {
        const q = cuadroMes(f.emp, anio, m);
        if (q.faltaRecibo) continue;
        x = { emp: f.emp, est: true, cobra: (q.cobra || 0) / 12, costo: (q.costo || 0) / 12 };
      }
      out.cobra += x.cobra; out.costo += x.costo; out.filas.push(x);
    }
    return out;
  }
  /* Lo que falta pagar de aguinaldo de cada semestre del año: lo asignado (en
     mano + neto del recibo) menos lo pagado; de quien no tiene nada asignado,
     lo estimado hasta ahora. */
  function aguiDeudas(anio, lista) {
    const ids = new Set(lista.map(e => e.id));
    return [1, 2].map(sem => {
      let asignado = 0, pagado = 0, estimado = 0;
      for (const f of aguiSemRes(anio, sem)) if (ids.has(f.emp.id)) {
        if (f.a.monto > 0 || f.rec) asignado += (+f.a.monto || 0) + (f.rec ? f.rec.neto : 0);
        pagado += f.est.pagado + f.est.pagadoB;
      }
      for (let i = 0; i < 6; i++) {
        const m = i + (sem - 1) * 6;
        if (mesTieneDatos(anio, m)) estimado += aguiDevengado(anio, m, lista).filas.reduce((t, x) => t + (x.est ? x.cobra : 0), 0);
      }
      return { sem, asignado, pagado, estimado, falta: asignado - pagado + estimado };
    }).filter(s => s.asignado || s.pagado || s.estimado);
  }

  /* Números de un mes para un conjunto de empleados.
     - conSueltos: los pagos a gente circunstancial no son de ningún empleado,
       así que se suman solo cuando NO estás mirando a una persona puntual. */
  function totalesMes(anio, m, lista, conSueltos, vivo) {
    // cobran = en mano al cierre + recibo + adelantos ya pagados; cargas = lo que pagás por encima
    // El aguinaldo no está en la liquidación (ni en la foto del cierre): se suma aparte
    const ag = aguiDevengado(anio, m, lista || empleados);
    let negro = 0, blanco = 0, costo = ag.costo, cobran = ag.cobra, adel = 0;
    /* Mes CERRADO: manda la foto del cierre (salvo que se pida "en vivo"). */
    const ci = vivo ? null : cierreDe(anio, m);
    if (ci && ci.foto) {
      const ids = lista ? new Set(lista.map(e => e.id)) : null;
      const todos = !lista || lista.length === empleados.length;     // sin filtro de persona: entran hasta los borrados
      for (const r of ci.foto.filas) {
        if (r.faltaRecibo || (!todos && !ids.has(r.empId))) continue;
        negro += r.negro + r.adel; blanco += r.blanco; cobran += r.cobra; costo += r.costo; adel += r.adel;
      }
      if (conSueltos) for (const sv of ci.foto.sueltos || []) { negro += sv.monto; costo += sv.monto; cobran += sv.monto; }
      return { negro, blanco, adel, cobran, costo, cargas: costo - cobran, agCargas: ag.costo - ag.cobra };
    }
    for (const emp of (lista || empleados)) {
      const q = cuadroMes(emp, anio, m);
      if (q.faltaRecibo) continue;
      negro  += (q.negro || 0) + (q.adel || 0);   // todo lo pagado en mano (al cierre + adelantos)
      blanco += q.blanco || 0;
      cobran += q.cobra  || 0;
      costo  += q.costo  || 0;
      adel   += q.adel   || 0;
    }
    if (conSueltos) {
      const sueltos = totalSueltosMes(anio, m);
      negro += sueltos; costo += sueltos; cobran += sueltos;
    }
    return { negro, blanco, adel, cobran, costo, cargas: costo - cobran, agCargas: ag.costo - ag.cobra };
  }

  /* ¿Ese mes cuenta en el Resumen? Mismo criterio que la liquidación:
       · tiene algo cargado (movimientos, semanas, pagos, turnos, recibos, adelantos), o
       · es un mes CERRADO y la liquidación muestra plata en él aunque nadie
         haya tipeado nada: el sueldo sale del historial y las semanas ya
         pasadas vienen pagadas por defecto.
     Antes solo miraba lo cargado, y un mes liquidado con el historial
     quedaba en $0 en el Resumen mientras la liquidación mostraba el total.
     Se guarda en memoria mientras se dibuja el Resumen (es una cuenta pesada). */
  let cacheMesDatos = new Map();
  function mesTieneDatos(anio, m) {
    const clave = `${anio}|${m}`;
    if (cacheMesDatos.has(clave)) return cacheMesDatos.get(clave);
    const r = mesTieneDatosCalc(anio, m);
    cacheMesDatos.set(clave, r);
    return r;
  }
  function mesTieneDatosCalc(anio, m) {
    if (cierreDe(anio, m)) return true;                       // un mes cerrado siempre cuenta (con su foto)
    if (!mesEnCursoOFuturo(anio, m) && empleados.some(emp => {
      if (emp.tipo === "libre") return false;
      const q = cuadroMes(emp, anio, m);
      return !q.faltaRecibo && Math.abs(q.costo || 0) > 0.005;
    })) return true;
    return empleados.some(emp => mov[k(emp.id, anio, m)])
      || empleados.some(emp => semanasDelMes(anio, m).some(s => movSem[ks(emp.id, isoDate(s.lunes))]))
      || empleados.some(emp => emp.tipo === "libre" && pagosDelMes(emp.id, anio, m).length > 0)
      || empleados.some(emp => emp.tipo === "refuerzo" && turnosDelMes(emp.id, anio, m).length > 0)
      || pagosSueltosDelMes(anio, m).length > 0
      || recibosDelMes(anio, m).length > 0
      || empleados.some(emp => (adelantosReg.some(a => a.empId === emp.id && !a.lunes && a.anio === anio && a.mes === m)
            || semanasDelMes(anio, m).some(s => adelRegSem(emp.id, isoDate(s.lunes)).length)))
      || empleados.some(emp => (extraRegMes(emp, anio, m).length
            || semanasDelMes(anio, m).some(s => extraRegSem(emp, isoDate(s.lunes)).length)));
  }

  // Años con algún movimiento cargado, más el actual. De mayor a menor.
  function aniosConDatos() {
    const s = new Set([ANIO]);
    for (const key in mov)    s.add(+key.split("-")[1]);
    for (const key in movSem) s.add(+key.slice(key.indexOf("|") + 1, key.indexOf("|") + 5));
    pagos.forEach(p  => s.add(+String(p.fecha).slice(0, 4)));
    turnos.forEach(t => s.add(+String(t.fecha).slice(0, 4)));
    recibos.forEach(r => s.add(+r.anio));
    return [...s].filter(a => a > 2000 && a < 2200).sort((a, b) => b - a);
  }

  // Empleados que pasan los filtros elegidos
  function empleadosResumen() {
    return empleados.filter(e => {
      if (resEmp && e.id !== resEmp) return false;
      if (resSit === "blanco" && !enBlanco(e)) return false;
      if (resSit === "negro"  &&  enBlanco(e)) return false;
      return true;
    });
  }

  /* Cuánto se pagó a cada organismo en el año (solo de la parte en blanco). */
  function cargasPorOrganismo(anio, lista, mesSolo) {
    const porId = new Map(lista.map(e => [e.id, e]));
    const out = {};
    CARGAS.forEach(([kk]) => out[kk] = 0);
    for (const r of recibos) {
      const emp = porId.get(r.empId);
      if (mesSolo != null && r.mes !== mesSolo) continue;     // vista de un mes puntual
      if (r.anio !== anio || !emp || !mesTieneDatos(anio, r.mes)) continue;
      CARGAS.forEach(([kk]) => out[kk] += +r[kk] || 0);
    }
    return out;
  }

  /* Reparto del año, sacado de los recibos. Son dos cosas distintas y
     conviene no mezclarlas:
       - retenido       = bruto − neto. Se le descuenta al empleado de SU bruto
                          (jubilación, obra social, sindicato). No es costo extra tuyo.
       - contribuciones = costo total − bruto. Esto SÍ lo pagás vos por encima del sueldo.
     Las dos las depositás vos, por eso las dos salen de tu cuenta. */
  function repartoAnual(anio, lista, mesSolo) {
    const porId = new Map(lista.map(e => [e.id, e]));
    let retenido = 0, contribuciones = 0;
    for (const r of recibos) {
      const emp = porId.get(r.empId);
      if (mesSolo != null && r.mes !== mesSolo) continue;     // vista de un mes puntual
      if (r.anio !== anio || !emp || !mesTieneDatos(anio, r.mes)) continue;
      retenido       += Math.max(0, (+r.bruto || 0) - (+r.neto || 0));
      contribuciones += Math.max(0, (+r.costo_total || 0) - (+r.bruto || 0));
    }
    return { retenido, contribuciones };
  }

  /* Acumulado del año por empleado, ordenado por lo que más cuesta. */
  function porEmpleado(anio, lista) {
    const ag = MESES.map((_, m) => mesTieneDatos(anio, m) ? aguiDevengado(anio, m, lista).filas : []);
    return lista.map(emp => {
      let negro = 0, blanco = 0, costo = 0, cobra = 0, meses = 0, agui = 0;
      for (const x of ag.flat()) if (x.emp.id === emp.id) { agui += x.cobra; cobra += x.cobra; costo += x.costo; }
      for (let m = 0; m < 12; m++) {
        // Mes cerrado: el renglón de la foto
        const ci = cierreDe(anio, m);
        if (ci && ci.foto) {
          const fr = ci.foto.filas.find(r => r.empId === emp.id);
          if (!fr || fr.faltaRecibo) continue;
          negro += fr.negro + fr.adel; blanco += fr.blanco; cobra += fr.cobra; costo += fr.costo; meses++;
          continue;
        }
        if (!mesTieneDatos(anio, m)) continue;
        const q = cuadroMes(emp, anio, m);
        if (q.faltaRecibo) continue;
        // En el año, "en negro" es TODO lo pagado en mano: al cierre + adelantos
        negro  += (q.negro || 0) + (q.adel || 0);
        blanco += q.blanco || 0;
        cobra  += q.cobra  || 0;
        costo  += q.costo  || 0;
        meses++;
      }
      return { emp, negro, blanco, agui, cobra, costo, cargas: costo - cobra, meses };
    }).filter(r => r.costo > 0 || r.cobra > 0).sort((a, b) => b.costo - a.costo);
  }

  /* ============================================================
     DETALLE DE UN MES — cada pago de sueldo, uno por uno.

     No recalcula nada por su cuenta: cada renglón sale de cuadroMes, que es
     lo mismo que suman la tarjeta y el gráfico. Así el total de abajo es
     SIEMPRE el mismo número que el de arriba, por construcción.
     Mismos criterios que totalesMes:
       - el que no tiene recibo cargado (Mixto / En blanco) no entra en el
         total: se lista aparte, para que se vea qué falta
       - los pagos a gente suelta entran solo si no estás mirando a una
         persona puntual
     ============================================================ */
  function detalleMes(anio, m, lista) {
    const filas = [], faltan = [];
    let negro = 0, blanco = 0, costo = 0, cobran = 0;
    for (const emp of lista) {
      const q = cuadroMes(emp, anio, m);
      const c = q.c;
      if (q.faltaRecibo) {
        if (c.cuenta !== false) faltan.push({ emp, q });   // solo si ese mes trabajaba
        continue;
      }
      if (Math.abs(q.costo || 0) < 0.005 && Math.abs(q.cobra || 0) < 0.005) continue;
      // El "de dónde sale" de cada tipo, para que el renglón se pueda auditar
      let det = null;
      const pSem = c.etapas ? c.etapas.find(p => p.tipo === "semanal") : (emp.tipo === "semanal" ? { emp } : null);
      if (pSem)                         det = { semanas: semanasDelMesEmp(pSem.emp, anio, m).filter(s => s.aplica) };
      else if (emp.tipo === "libre")    det = { pagos: pagosDelMes(emp.id, anio, m) };
      else if (emp.tipo === "refuerzo") det = { turnos: turnosDelMes(emp.id, anio, m) };
      filas.push({ emp, q, c, det });
      negro  += q.negro  || 0;
      blanco += q.blanco || 0;
      cobran += q.cobra  || 0;
      costo  += q.costo  || 0;
    }
    const sueltos = resEmp ? [] : pagosSueltosDelMes(anio, m);
    const totSueltos = sueltos.reduce((s, p) => s + p.monto, 0);
    negro += totSueltos; costo += totSueltos; cobran += totSueltos;
    filas.sort((a, b) => (b.q.costo || 0) - (a.q.costo || 0));
    return { filas, faltan, sueltos, totSueltos, negro, blanco,
             cobran, costo, cargas: costo - cobran };
  }

  /* Gráfico de barras del año. Cada barra se puede tocar para abrir ese mes;
     en la vista de un mes, la barra elegida queda resaltada. */
  function graficoAnualHTML(data, maxVal, hayBlanco, mesSel) {
    let h = `<div class="card pad">
        <div class="stat-label" style="margin-bottom:14px">${hayBlanco ? "Costo real por mes" : "Gasto en sueldos por mes"} · ${resAnio}
          <span class="mut" style="text-transform:none;letter-spacing:0;font-weight:400"> — tocá un mes para ver su detalle</span></div>
        ${hayBlanco ? `<div class="chart-leg">
          <span><i class="lg-cobra"></i> Lo que cobran</span>
          <span><i class="lg-carga"></i> Cargas sociales</span>
        </div>` : ""}
        <div class="chart">`;
    data.forEach((d, m) => {
      const hh = Math.round((d.costo / maxVal) * 100);
      const pc = d.costo > 0 ? Math.round((d.cobran / d.costo) * 100) : 100;
      const tip = d.tieneDatos
        ? `${d.nombre}: cobran ${ars(d.cobran)}${hayBlanco ? ` · cargas ${ars(d.cargas)} · costo ${ars(d.costo)}` : ""} — tocá para ver el detalle`
        : `${d.nombre}: sin datos`;
      h += `<div class="chart-col${d.tieneDatos ? " clic" : ""}${m === mesSel ? " sel" : ""}" ${d.tieneDatos ? `data-mesres="${m}" role="button" tabindex="0"` : ""} title="${tip}">
        <div class="chart-tip">${d.costo ? ars(d.costo) : ""}</div>
        <div class="chart-bar ${d.tieneDatos && d.costo ? "" : "empty"}" style="height:${d.costo ? Math.max(hh, 2) : 4}%">
          ${d.costo && hayBlanco ? `<div class="chart-seg" style="height:${pc}%"></div>` : ""}
        </div>
        <div class="chart-x">${d.mes}</div>
      </div>`;
    });
    return h + `</div></div>`;
  }

  /* ============================================================
     VISTA DE UN MES — todo el detalle de los pagos de sueldo de ese mes.
     ============================================================ */
  function resumenMesHTML(anio, m, lista, data, maxVal) {
    const d = detalleMes(anio, m, lista), ag = aguiDevengado(anio, m, lista);
    // El mes entero: los pagos de sueldo + el aguinaldo que se suma en el mes
    const tot = { cobran: d.cobran + ag.cobra, costo: d.costo + ag.costo };
    tot.cargas = tot.costo - tot.cobran;
    // Control EN VIVO (lo mismo que suma el detalle): tiene que dar igual siempre
    const control = totalesMes(anio, m, lista, !resEmp, true);
    const cierra = Math.abs(control.costo - tot.costo) < 1 && Math.abs(control.cobran - tot.cobran) < 1;
    const ciM = cierreDe(anio, m), fotoM = ciM ? totalesMes(anio, m, lista, !resEmp) : null;
    const hayBl = d.filas.some(f => f.q.reg !== "negro") || d.faltan.length > 0;
    const guion = `<span class="mut">—</span>`;
    const fechaCorta = (iso) => { const [, mm, dd] = String(iso).split("-"); return `${dd}/${mm}`; };

    let h = `<div class="mv-nota">Lo <b>trabajado en ${MESES[m]} ${anio}</b>, que se paga a principios de
      <b>${mesDeCobro(anio, m)}</b>.</div>`;

    if (!mesTieneDatos(anio, m)) {
      return h + `<div class="empty-state">Sin movimientos cargados en ${MESES[m]} ${anio} para esta selección.</div>`
               + graficoAnualHTML(data, maxVal, lista.some(enBlanco), m);
    }

    // Contra el mes anterior (cruzando el año si hace falta)
    const pa = m > 0 ? anio : anio - 1, pm = m > 0 ? m - 1 : 11;
    const prev = mesTieneDatos(pa, pm) ? totalesMes(pa, pm, lista, !resEmp) : null;
    const varPct = prev && prev.costo > 0 ? pct(tot.costo, prev.costo) : null;
    const reparto = repartoAnual(anio, lista, m);
    const nPagos = d.filas.length + d.sueltos.length;

    /* ---------- Tarjetas del mes ---------- */
    h += `<div class="stat-grid">
        <div class="stat-card"><div class="stat-label">Cobran en ${MESES[m]}</div><div class="stat-val">${ars(tot.cobran)}</div>
          <div class="stat-sub">${nPagos} ${nPagos === 1 ? "pago" : "pagos"}${ag.cobra ? ` + aguinaldo ${ars(ag.cobra)}` : ""}</div></div>
        ${hayBl && tot.cargas > 0.5 ? `<div class="stat-card"><div class="stat-label">Cargas y aportes</div>
          <div class="stat-val" style="color:var(--c-warn)">${ars(tot.cargas)}</div>
          <div class="stat-sub">${ars(reparto.contribuciones)} tuyo + ${ars(reparto.retenido)} retenido${ag.costo - ag.cobra > 0.5 ? ` + ${ars(ag.costo - ag.cobra)} del aguinaldo` : ""}</div></div>` : ""}
        <div class="stat-card"><div class="stat-label">${hayBl ? "Costo real del mes" : "Total gastado"}</div>
          <div class="stat-val" style="color:var(--c-pri)">${ars(tot.costo)}</div></div>
        <div class="stat-card"><div class="stat-label">Contra ${MESES[pm]}</div>
          <div class="stat-val" style="font-size:18px">${varPct == null ? "—" : pctBadge(varPct) || "igual"}</div>
          <div class="stat-sub">${prev ? `${MESES[pm]}: ${ars(prev.costo)}` : "sin datos del mes anterior"}</div></div>
      </div>`;

    /* ---------- Detalle, pago por pago ---------- */
    const sum = (fn) => d.filas.reduce((s, f) => s + (fn(f) || 0), 0);
    const baseDe = (f) => f.q.reg === "blanco" ? 0 : (f.emp.tipo === "libre" ? f.c.neto : f.c.pagoBase);
    const sinAcuerdo = (f) => f.q.reg === "blanco";
    const mon = (v, resta) => v ? `${resta ? "− " : ""}${ars(v)}` : guion;
    // Columna Plus: solo si alguien cobró (o tenía) plus ese mes
    const plusDe = (f) => sinAcuerdo(f) || !f.c.plus ? 0 : (f.c.plus.monto || 0);
    const hayPlusR = d.filas.some(f => !sinAcuerdo(f) && f.c.plus && f.c.plus.pct);
    const thPlus = hayPlusR ? `<th class="r">Plus</th>` : "";
    const sacDe = (f) => f.c.sac ? (f.c.sac.monto || 0) : 0;
    const hayAguiR = d.filas.some(f => f.c.sac);
    const thAgui = hayAguiR ? `<th class="r">Aguinaldo</th>` : "";
    const ferDe = (f) => f.c.cuenta ? (f.c.pagoFer || 0) : 0;
    const hayFerR = d.filas.some(f => f.c.cuenta && f.c.hsFer > 0);
    const thFer = hayFerR ? `<th class="r" title="Feriados trabajados: doble, en negro">Feriados</th>` : "";
    const nAntes = (hayBl ? 5 : 4) + (hayPlusR ? 1 : 0) + (hayAguiR ? 1 : 0) + (hayFerR ? 1 : 0);   // columnas antes de "En negro"

    h += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">Pagos de sueldo · ${MESES[m]} ${anio}</h3></div>
      <div class="tbl-wrap"><table class="tbl tbl-detmes"><thead><tr>
        <th>Empleado</th><th class="r">Sueldo base</th><th class="r">Hs extra</th>${thPlus}${thAgui}${thFer}
        <th class="r">Adelantos</th><th class="r">Descuentos</th>
        ${hayBl ? `<th class="r">En blanco</th>` : ""}<th class="r" title="Lo que se le dio en mano al cierre (ya descontados los adelantos)">En negro al cierre</th>
        <th class="r" title="Todo lo que cobró por ese mes: en mano al cierre + recibo + adelantos">${hayBl ? "Cobra" : "Total pagado"}</th>${hayBl ? `<th class="r">Costo real</th>` : ""}
      </tr></thead><tbody>`;

    for (const f of d.filas) {
      const { emp, q, c, det } = f;
      let detH = "";
      if (det && det.semanas) {
        detH = det.semanas.map(s => `<div class="dm-l${s.cuenta ? "" : " no"}">${s.cuenta ? "✓" : "○"} Semana del ${fmtDia(s.lunes)}${
          s.diasEnMes < DIAS_LABORALES ? ` · ${s.diasEnMes} de ${DIAS_LABORALES} días en este mes` : ""}${s.dSem < DIAS_LABORALES ? ` · semana parcial (${s.dSem} días)` : ""} · ${
          s.cuenta ? `<b>${ars(s.aporteMes)}</b>${s.diasEnMes < DIAS_LABORALES ? ` <span class="mut">(de ${ars(s.netoSemana)})</span>` : ""}${s.hsFerMes ? ` · incl. feriado ${fmtHoras(s.hsFerMes)} hs` : ""}`
                   : "sin pagar, no cuenta"}</div>`).join("");
      } else if (det && det.pagos) {
        detH = det.pagos.map(p => `<div class="dm-l">${fechaCorta(p.fecha)} · <b>${ars(p.monto)}</b>${p.nota ? ` · ${esc(p.nota)}` : ""}</div>`).join("");
      } else if (det && det.turnos) {
        const hs = r2(det.turnos.reduce((s, t) => s + t.horas, 0));
        detH = `<div class="dm-l">${det.turnos.length} ${det.turnos.length === 1 ? "turno" : "turnos"} · ${hs} hs × ${arsExact(c.valorHora)}</div>`;
      } else if (sinAcuerdo(f)) {
        detH = `<div class="dm-l">Todo por recibo · neto ${ars(q.blanco)}</div>`;
      } else if (c.valorMes != null) {
        detH = `<div class="dm-l">${emp.tipo === "porhora" ? `${c.horasMes} hs × ${arsExact(c.valorHora)}`
          : c.negroPct != null ? `Recibo ${ars(q.blanco)} · en negro el ${fmtPct(c.negroPct)} = en mano ${ars(q.negro)}` : `Acuerdo del mes ${ars(c.valorMes)}`}${
          c.prop && !c.prop.off ? ` × ${c.prop.dias}/30 días (${c.prop.motivo}) = ${ars(c.pagoBase)}` : ""}${
          q.reg === "mixto" && c.negroPct == null ? ` − recibo ${ars(q.blanco)} = en mano ${ars(q.negro)}` : ""}${
          c.plus && c.plus.pct && !c.plus.off && c.plus.monto ? ` · incluye plus ${fmtPct(c.plus.pct)} (${ars(c.plus.monto)})` : ""}</div>`;
      }
      h += `<tr>
        <td class="emp-cell"><strong>${esc(emp.nombre)}</strong>
          <div class="sub">${tipoMesLabel(emp, anio, m)} · ${sitLabel(q.reg, q.c.negroPct)}</div>
          ${detH ? `<div class="dm-det">${detH}</div>` : ""}</td>
        <td class="r">${sinAcuerdo(f) ? guion : mon(baseDe(f))}</td>
        <td class="r">${sinAcuerdo(f) || !c.pagoExtra ? guion : `${ars(c.pagoExtra)}<div class="sub">${fmtHoras(r2((c.hsExtra || 0) + (c.hsReg || 0)))} hs</div>`}</td>
        ${hayPlusR ? `<td class="r">${!c.plus || !c.plus.pct || sinAcuerdo(f) ? guion : c.plus.off ? `<span class="mut">no se pagó</span>` : `${ars(c.plus.monto)}<div class="sub">${fmtPct(c.plus.pct)}</div>`}</td>` : ""}
        ${hayAguiR ? `<td class="r">${!c.sac ? guion : c.sac.off ? `<span class="mut">no se pagó</span>` : `${ars(c.sac.monto)}<div class="sub">${c.sac.dias}/180 días</div>`}</td>` : ""}
        ${hayFerR ? `<td class="r">${!ferDe(f) ? guion : `${ars(ferDe(f))}<div class="sub">${fmtHoras(c.hsFer)} hs</div>`}</td>` : ""}
        <td class="r">${sinAcuerdo(f) ? guion : mon(c.adelantos, true)}</td>
        <td class="r">${sinAcuerdo(f) ? guion : mon(c.descuentos, true)}</td>
        ${hayBl ? `<td class="r">${q.blanco ? ars(q.blanco) + (cobraPorBanco(emp, q.reg) ? `<div class="sub">🏦 banco</div>` : "") : guion}</td>` : ""}
        <td class="r">${q.negro ? ars(q.negro) : guion}</td>
        <td class="r${hayBl ? "" : " neto"}"><b>${ars(q.cobra)}</b>${q.adel ? `<div class="sub">incl. ${ars(q.adel)} adelantos</div>` : ""}</td>
        ${hayBl ? `<td class="r neto">${ars(q.costo)}${q.costo - q.cobra > 0.5 ? `<div class="sub">+${ars(q.costo - q.cobra)} cargas</div>` : ""}</td>` : ""}
      </tr>`;
    }

    h += `</tbody><tfoot>`;
    if (d.sueltos.length) {
      h += `<tr class="sub-tot"><td>Empleados</td>
        <td class="r">${ars(sum(baseDe))}</td><td class="r">${ars(sum(f => sinAcuerdo(f) ? 0 : f.c.pagoExtra))}</td>${hayPlusR ? `<td class="r">${ars(sum(plusDe))}</td>` : ""}${hayAguiR ? `<td class="r">${ars(sum(sacDe))}</td>` : ""}${hayFerR ? `<td class="r">${ars(sum(ferDe))}</td>` : ""}
        <td class="r">− ${ars(sum(f => sinAcuerdo(f) ? 0 : f.c.adelantos))}</td><td class="r">− ${ars(sum(f => sinAcuerdo(f) ? 0 : f.c.descuentos))}</td>
        ${hayBl ? `<td class="r">${ars(d.blanco)}</td>` : ""}<td class="r">${ars(d.negro - d.totSueltos)}</td>
        <td class="r">${ars(d.cobran - d.totSueltos)}</td>${hayBl ? `<td class="r">${ars(d.costo - d.totSueltos)}</td>` : ""}</tr>
      <tr class="sub-tot"><td>Pagos a gente suelta</td><td colspan="${nAntes}"></td>
        <td class="r">${ars(d.totSueltos)}</td><td class="r">${ars(d.totSueltos)}</td>${hayBl ? `<td class="r">${ars(d.totSueltos)}</td>` : ""}</tr>`;
    }
    h += `<tr><td>Total ${MESES[m]}</td>
        ${d.sueltos.length ? `<td colspan="${nAntes}"></td>` : `<td class="r">${ars(sum(baseDe))}</td><td class="r">${ars(sum(f => sinAcuerdo(f) ? 0 : f.c.pagoExtra))}</td>${hayPlusR ? `<td class="r">${ars(sum(plusDe))}</td>` : ""}${hayAguiR ? `<td class="r">${ars(sum(sacDe))}</td>` : ""}${hayFerR ? `<td class="r">${ars(sum(ferDe))}</td>` : ""}
          <td class="r">− ${ars(sum(f => sinAcuerdo(f) ? 0 : f.c.adelantos))}</td><td class="r">− ${ars(sum(f => sinAcuerdo(f) ? 0 : f.c.descuentos))}</td>
          ${hayBl ? `<td class="r">${ars(d.blanco)}</td>` : ""}`}
        <td class="r">${ars(d.negro)}</td>
        <td class="r"${hayBl ? "" : ` style="font-size:15px"`}>${ars(d.cobran)}</td>${hayBl ? `<td class="r" style="font-size:15px">${ars(d.costo)}</td>` : ""}
      </tr></tfoot></table></div>`;

    /* ---------- Aguinaldo que se suma en el mes ---------- */
    if (ag.filas.length) {
      h += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">Aguinaldo · ${MESES[m]} ${anio}</h3></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Empleado</th><th>De dónde sale</th><th class="r">Cobra</th>${hayBl ? `<th class="r">Costo real</th>` : ""}</tr></thead><tbody>
        ${ag.filas.map(x => `<tr><td class="emp-cell"><strong>${esc(x.emp.nombre)}</strong></td>
          <td class="sub">${x.est ? "Estimado: 1/12 de lo del mes (todavía sin monto en 🎁 Aguinaldo)" : `${ars(x.total)} del semestre × ${x.dias}/${x.diasSem} días`}</td>
          <td class="r">${ars(x.cobra)}</td>${hayBl ? `<td class="r neto">${ars(x.costo)}</td>` : ""}</tr>`).join("")}
        </tbody><tfoot><tr><td colspan="2">Total aguinaldo ${MESES[m]}</td><td class="r">${ars(ag.cobra)}</td>${hayBl ? `<td class="r">${ars(ag.costo)}</td>` : ""}</tr></tfoot></table></div>`;
    }

    if (ciM && cierra) h += Math.abs(fotoM.costo - tot.costo) < 1
      ? `<p class="note">🔒 Mes cerrado el ${fechaHoraCorta(ciM.cerrado)}: coincide con la foto del cierre, que es lo que usan el gráfico y el año.</p>`
      : `<p class="cc-alerta">🔒 Mes cerrado el ${fechaHoraCorta(ciM.cerrado)}. La foto del cierre dice <b>${ars(fotoM.costo)}</b> y hoy da <b>${ars(tot.costo)}</b>:
          algo cambió después de cerrar. El gráfico y el año usan la foto. Si el cambio es correcto, reabrí el mes y volvé a cerrarlo.</p>`;
    else h += cierra
      ? `<p class="note">✓ El total coincide con el del gráfico y las tarjetas. Las semanas que cruzan de mes se reparten por días.</p>`
      : `<p class="cc-alerta">⚠ El detalle (${ars(tot.costo)}) no coincide con el total del mes (${ars(control.costo)}). Avisame: es un error de la app, no tuyo.</p>`;

    /* ---------- Lo que falta para cerrar el mes ---------- */
    if (d.faltan.length) {
      h += `<div class="banner-warn" style="margin-top:14px"><b>Sin recibo de ${MESES[m]}:</b>
        ${d.faltan.map(x => esc(x.emp.nombre)).join(", ")}. No entran en el total hasta que cargues su recibo
        (en Mixto, sin recibo no se puede saber cuánto va en mano).</div>`;
    }

    /* ---------- Pagos a gente suelta, uno por uno ---------- */
    if (d.sueltos.length) {
      h += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">Pagos a gente suelta · ${MESES[m]}</h3></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Fecha</th><th>Persona</th><th>Nota</th><th class="r">Monto</th></tr></thead><tbody>
        ${d.sueltos.map(p => `<tr><td>${fechaCorta(p.fecha)}</td>
          <td><strong>${esc(p.nombre || "Sin nombre")}</strong></td>
          <td style="color:var(--c-text-2)">${esc(p.nota || "—")}</td><td class="r neto">${ars(p.monto)}</td></tr>`).join("")}
        </tbody><tfoot><tr><td colspan="3">Total</td><td class="r">${ars(d.totSueltos)}</td></tr></tfoot></table></div>`;
    }

    /* ---------- A qué organismo fue la plata, ese mes ---------- */
    if (hayBl && tot.cargas > 0.5) {
      const org = cargasPorOrganismo(anio, lista, m);
      const filasOrg = CARGAS.map(([kk, lbl]) => ({ lbl, monto: org[kk] })).filter(o => o.monto > 0).sort((a, b) => b.monto - a.monto);
      if (filasOrg.length) {
        h += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">Cargas depositadas · ${MESES[m]}</h3></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Organismo</th><th class="r">Monto</th></tr></thead><tbody>
          ${filasOrg.map(o => `<tr><td><strong>${o.lbl}</strong></td><td class="r neto">${ars(o.monto)}</td></tr>`).join("")}
          ${reparto.retenido > 0 ? `<tr><td><strong>Aportes retenidos al empleado</strong><div class="sub">Salen de su propio bruto</div></td><td class="r neto">${ars(reparto.retenido)}</td></tr>` : ""}
          </tbody></table></div>`;
      }
    }

    return h + `<div style="margin-top:22px">${graficoAnualHTML(data, maxVal, lista.some(enBlanco), m)}</div>`;
  }

  function renderResumen() {
    cacheMesDatos = new Map(); cacheAgui = new Map();   // los datos pueden haber cambiado desde la última vez
    const anios = aniosConDatos();
    if (!anios.includes(resAnio)) resAnio = anios[0] || ANIO;
    if (resEmp && !empleados.some(e => e.id === resEmp)) resEmp = 0;

    const lista = empleadosResumen();
    const hayBlanco = lista.some(enBlanco);

    const data = MESES.map((nombre, m) => {
      const tieneDatos = mesTieneDatos(resAnio, m);
      if (!tieneDatos) return { mes: nombre.slice(0,3), nombre, cobran: 0, cargas: 0, costo: 0, tieneDatos };
      // Los pagos sueltos entran cuando mirás el conjunto, no una persona sola
      const t = totalesMes(resAnio, m, lista, !resEmp);
      return { mes: nombre.slice(0,3), nombre, cobran: t.cobran, cargas: t.cargas, agCargas: t.agCargas, costo: t.costo, tieneDatos };
    });

    const anualCobran = data.reduce((s,d)=>s+d.cobran,0);
    const anualCargas = data.reduce((s,d)=>s+d.cargas,0);
    const anualCosto  = data.reduce((s,d)=>s+d.costo,0);
    const anualAgCargas = data.reduce((s,d)=>s+(d.agCargas||0),0);   // las del recibo de aguinaldo (no tienen desglose)
    const conDatos = data.filter(d=>d.tieneDatos && d.costo > 0);
    const promedio = conDatos.length ? anualCosto/conDatos.length : 0;
    const maxItem  = conDatos.reduce((a,b)=> b.costo>a.costo?b:a, {costo:0,mes:"—"});
    const minItem  = conDatos.length ? conDatos.reduce((a,b)=> b.costo<a.costo?b:a) : {costo:0,mes:"—"};
    const maxVal   = Math.max(1, ...data.map(d=>d.costo));
    const recargo  = anualCobran > 0 ? (anualCargas / anualCobran * 100) : 0;
    const reparto  = repartoAnual(resAnio, lista);
    const vistaMes = resMes >= 0;
    const nav = navResumen(anios);

    /* ---------- Encabezado con filtros ----------
       Las flechas se adaptan: con un mes elegido van de mes en mes (cruzando
       el año); con el año completo, de año en año. */
    let html = `<div class="page-head">
      <div class="head-nav">
        <h3>Resumen de gastos</h3>
        <div class="mes-nav">
          <button class="nav-btn" id="resPrev" aria-label="${vistaMes ? "Mes" : "Año"} anterior"${nav.prev ? "" : " disabled"}>◀</button>
          <div class="mes-box"><div class="l">${vistaMes ? "Mes trabajado" : "Año"}</div><div class="d">${vistaMes ? `${MESES[resMes]} ${resAnio}` : resAnio}</div></div>
          <button class="nav-btn" id="resNext" aria-label="${vistaMes ? "Mes" : "Año"} siguiente"${nav.next ? "" : " disabled"}>▶</button>
        </div>
      </div></div>

      <div class="filtros">
        <div class="filtro"><label>Período</label>
          <select id="resMes">
            <option value="-1"${!vistaMes ? " selected" : ""}>Año completo</option>
            ${MESES.map((mm, j) => `<option value="${j}"${j === resMes ? " selected" : ""}>${mm}${data[j].tieneDatos ? "" : " (sin datos)"}</option>`).join("")}
          </select></div>
        <div class="filtro"><label>Empleado</label>
          <select id="resEmp">
            <option value="0">Todos (${empleados.length})</option>
            ${empleados.map(e => `<option value="${e.id}"${e.id === resEmp ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}
          </select></div>
        <div class="filtro"><label>Situación de pago</label>
          <select id="resSit">
            <option value="todas"${resSit === "todas"  ? " selected" : ""}>Todas</option>
            <option value="blanco"${resSit === "blanco" ? " selected" : ""}>Solo en blanco / mixtos</option>
            <option value="negro"${resSit === "negro"  ? " selected" : ""}>Solo en negro</option>
          </select></div>
        ${(resEmp || resSit !== "todas") ? `<button class="btn-sec" id="resLimpiar">Limpiar filtros</button>` : ""}
        <span class="filtro-info">${lista.length} de ${empleados.length} empleado${empleados.length === 1 ? "" : "s"}</span>
      </div>`;


    if (!lista.length) {
      html += `<div class="empty-state">Ningún empleado coincide con los filtros elegidos.</div>`;
      content().innerHTML = html;
      wireResumen();
      return;
    }
    // Un mes puntual: su propia vista, con el detalle pago por pago
    if (vistaMes) {
      html += resumenMesHTML(resAnio, resMes, lista, data, maxVal);
      content().innerHTML = html;
      wireResumen();
      return;
    }
    if (!conDatos.length) {
      html += `<div class="empty-state">Sin movimientos cargados en ${resAnio} para esta selección.</div>`;
      content().innerHTML = html;
      wireResumen();
      return;
    }

    /* ---------- Tarjetas ---------- */
    html += `<div class="stat-grid">
        <div class="stat-card"><div class="stat-label">Cobran tus empleados</div><div class="stat-val">${ars(anualCobran)}</div></div>
        ${hayBlanco ? `<div class="stat-card"><div class="stat-label">Cargas y aportes</div>
          <div class="stat-val" style="color:var(--c-warn)">${ars(anualCargas)}</div>
          <div class="stat-sub">${ars(reparto.contribuciones)} tuyo + ${ars(reparto.retenido)} retenido${anualAgCargas > 0.5 ? ` + ${ars(anualAgCargas)} del aguinaldo` : ""}</div></div>` : ""}
        <div class="stat-card"><div class="stat-label">${hayBlanco ? "Costo real total" : "Total gastado"}</div>
          <div class="stat-val" style="${hayBlanco ? "color:var(--c-pri)" : ""}">${ars(anualCosto)}</div></div>
        <div class="stat-card"><div class="stat-label">Promedio por mes</div><div class="stat-val">${ars(promedio)}</div>
          <div class="stat-sub">sobre ${conDatos.length} ${conDatos.length === 1 ? "mes" : "meses"} con datos</div></div>
        <div class="stat-card"><div class="stat-label">Mes más caro</div><div class="stat-val" style="font-size:18px">${maxItem.mes}</div>
          <div class="stat-sub">${ars(maxItem.costo)}</div></div>
        <div class="stat-card"><div class="stat-label">Mes más barato</div><div class="stat-val" style="font-size:18px">${minItem.mes}</div>
          <div class="stat-sub">${ars(minItem.costo)}</div></div>
      </div>`;

    if (hayBlanco && anualCargas > 0) {
      html += `<div class="preview-box" style="margin-bottom:20px">
        <span>Por cada <b>${ars(100000)}</b> que cobran, pagás <b style="color:var(--c-pri)">${ars(100000 * (1 + recargo/100))}</b></span>
        <span style="color:var(--c-warn);font-weight:600">Las cargas suman un ${recargo.toFixed(1)}% sobre lo que cobran</span>
      </div>`;
    }

    /* ---------- Gráfico por mes (cada barra abre su mes) ---------- */
    html += graficoAnualHTML(data, maxVal, hayBlanco, -1);

    /* ---------- Costo por empleado ---------- */
    const filas = porEmpleado(resAnio, lista), hayAg = filas.some(f => f.agui > 0.5);
    if (filas.length) {
      html += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">Costo por empleado · ${resAnio}</h3></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr>
          <th>Empleado</th><th class="r">En negro</th>${hayBlanco ? `<th class="r">En blanco</th>` : ""}${hayAg ? `<th class="r">Aguinaldo</th>` : ""}${hayBlanco ? `<th class="r">Cargas</th>` : ""}
          <th class="r">Cobra</th><th class="r">Costo real</th><th class="r">% del total</th>
        </tr></thead><tbody>`;
      for (const f of filas) {
        const parte = anualCosto > 0 ? (f.costo / anualCosto * 100) : 0;
        html += `<tr>
          <td class="emp-cell"><strong>${esc(f.emp.nombre)}</strong>
            <div class="sub">${tipoLabel[f.emp.tipo]} · ${regLabel[f.emp.registracion] || "En negro"}</div></td>
          <td class="r">${f.negro ? ars(f.negro) : "—"}</td>
          ${hayBlanco ? `<td class="r">${f.blanco ? ars(f.blanco) : "—"}</td>` : ""}
          ${hayAg ? `<td class="r">${f.agui > 0.5 ? ars(f.agui) : "—"}</td>` : ""}
          ${hayBlanco ? `<td class="r" style="color:var(--c-warn)">${f.cargas ? ars(f.cargas) : "—"}</td>` : ""}
          <td class="r">${ars(f.cobra)}</td>
          <td class="r neto" style="color:var(--c-pri)">${ars(f.costo)}</td>
          <td class="r"><div class="barra-mini"><span style="width:${Math.round(parte)}%"></span></div>${parte.toFixed(1)}%</td>
        </tr>`;
      }
      html += `</tbody></table></div>`;
    }

    /* ---------- Aguinaldo: lo que falta pagar de cada semestre ---------- */
    const deudas = aguiDeudas(resAnio, lista);
    if (deudas.length) {
      html += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">Aguinaldo · ${resAnio}</h3></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Semestre</th><th class="r">Asignado</th><th class="r">Pagado</th><th class="r">Falta pagar</th></tr></thead><tbody>
        ${deudas.map(s => `<tr><td><strong>${s.sem === 1 ? "1er" : "2do"} semestre</strong></td>
          <td class="r">${ars(s.asignado)}${s.estimado ? `<div class="sub">+ ${ars(s.estimado)} estimado (sin monto todavía)</div>` : ""}</td>
          <td class="r">${ars(s.pagado)}</td><td class="r neto">${ars(s.falta)}</td></tr>`).join("")}
        </tbody></table></div>
        <p class="note">Asignado: en mano + neto del recibo de aguinaldo, de 🎁 Aguinaldo. A quien todavía no tiene nada asignado se le estima 1/12 de lo que cobra en cada mes cargado. En el costo de cada mes entra la parte del aguinaldo de ese mes.</p>`;
    }

    /* ---------- A dónde va la plata de las cargas ---------- */
    if (hayBlanco && anualCargas > 0) {
      const org = cargasPorOrganismo(resAnio, lista);
      const filasOrg = CARGAS.map(([kk, lbl]) => ({ lbl, monto: org[kk] })).filter(o => o.monto > 0).sort((a,b) => b.monto - a.monto);
      const totalOrg = filasOrg.reduce((s,o) => s + o.monto, 0);
      const granTotal = totalOrg + reparto.retenido;
      html += `<div class="page-head" style="margin:22px 0 12px"><h3 style="font-size:15px">A dónde va la plata que el empleado no ve · ${resAnio}</h3></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr>
          <th>Concepto</th><th class="r">Pagado en el año</th><th class="r">Parte</th>
        </tr></thead><tbody>
        <tr class="ro"><td colspan="3" style="font-size:11px;text-transform:uppercase;letter-spacing:.3px;color:var(--c-muted)">Contribuciones que pagás vos, por encima del sueldo</td></tr>`;
      for (const o of filasOrg) {
        const p = granTotal > 0 ? (o.monto / granTotal * 100) : 0;
        html += `<tr><td><strong>${o.lbl}</strong></td>
          <td class="r neto">${ars(o.monto)}</td>
          <td class="r"><div class="barra-mini"><span style="width:${Math.round(p)}%"></span></div>${p.toFixed(1)}%</td></tr>`;
      }
      if (reparto.retenido > 0) {
        const p = granTotal > 0 ? (reparto.retenido / granTotal * 100) : 0;
        html += `<tr class="ro"><td colspan="3" style="font-size:11px;text-transform:uppercase;letter-spacing:.3px;color:var(--c-muted)">Aportes que salen del sueldo del empleado (los depositás vos)</td></tr>
          <tr><td><strong>Jubilación, obra social y sindicato del empleado</strong>
            <div class="sub">No es costo extra tuyo: sale de su propio sueldo bruto</div></td>
          <td class="r neto">${ars(reparto.retenido)}</td>
          <td class="r"><div class="barra-mini"><span style="width:${Math.round(p)}%"></span></div>${p.toFixed(1)}%</td></tr>`;
      }
      html += `</tbody><tfoot><tr><td>Total depositado a organismos</td>
        <td class="r" style="font-size:15px">${ars(granTotal)}</td><td></td></tr></tfoot></table></div>
        <p class="note">De este total, <b>${ars(totalOrg)}</b> es plata tuya que se suma al sueldo, y <b>${ars(reparto.retenido)}</b> se le descuenta al empleado de su bruto. Las dos las depositás vos, por eso las dos salen de tu cuenta, pero solo la primera encarece el costo del empleado. Sale del desglose de los recibos importados.</p>`;
    }

    content().innerHTML = html;
    wireResumen();
  }

  /* A dónde llevan las flechas. Con un mes elegido van de mes en mes y
     cruzan el año (enero ◀ = diciembre del año anterior), siempre que ese
     año tenga datos. Con el año completo, de año en año. null = tope. */
  function navResumen(anios) {
    const tiene = (a) => anios.includes(a);
    if (resMes < 0) {
      const i = anios.indexOf(resAnio);          // anios va de mayor a menor
      return { prev: i < anios.length - 1 ? { a: anios[i + 1], m: -1 } : null,
               next: i > 0 ? { a: anios[i - 1], m: -1 } : null };
    }
    const prev = resMes > 0 ? { a: resAnio, m: resMes - 1 } : (tiene(resAnio - 1) ? { a: resAnio - 1, m: 11 } : null);
    const next = resMes < 11 ? { a: resAnio, m: resMes + 1 } : (tiene(resAnio + 1) ? { a: resAnio + 1, m: 0 } : null);
    return { prev, next };
  }

  function wireResumen() {
    const nav = navResumen(aniosConDatos());
    const q = (id) => document.getElementById(id);
    const ir = (t) => { if (t) { resAnio = t.a; resMes = t.m; renderResumen(); window.scrollTo(0, 0); } };
    if (q("resPrev")) q("resPrev").onclick = () => ir(nav.prev);
    if (q("resNext")) q("resNext").onclick = () => ir(nav.next);
    if (q("resMes")) q("resMes").onchange = (e) => { resMes = +e.target.value; renderResumen(); };
    // Tocar una barra del gráfico abre ese mes
    content().querySelectorAll("[data-mesres]").forEach(col => {
      const abrir = () => { resMes = +col.dataset.mesres; renderResumen(); window.scrollTo(0, 0); };
      col.onclick = abrir;
      col.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } };
    });
    if (q("resEmp")) q("resEmp").onchange = (e) => { resEmp = +e.target.value; renderResumen(); };
    if (q("resSit")) q("resSit").onchange = (e) => { resSit = e.target.value; renderResumen(); };
    if (q("resLimpiar")) q("resLimpiar").onclick = () => { resEmp = 0; resSit = "todas"; renderResumen(); };
  }

  /* ============================================================
     CÓMO FUNCIONA — manual de la app, adentro de la app.
     Contenido fijo: se arma con <details> nativo, así no hay que
     manejar ningún estado de abierto/cerrado en JS.
     ============================================================ */
  function seccion(n, titulo, bajada, cuerpo, abierta) {
    return `<details class="info-sec"${abierta ? " open" : ""}>
      <summary><span class="info-n">${n}</span><span><b>${titulo}</b><em>${bajada}</em></span></summary>
      <div class="info-body">${cuerpo}</div>
    </details>`;
  }
  const pasos = (arr) => `<ol class="info-pasos">${arr.map(p => `<li>${p}</li>`).join("")}</ol>`;
  const ejemplo = (txt) => `<div class="info-ej"><span class="info-ej-t">Ejemplo</span>${txt}</div>`;
  const ojo = (txt) => `<div class="info-ojo">${txt}</div>`;

  function renderInfo() {
    let html = `<div class="page-head"><h3>Cómo funciona esta app</h3></div>
      <p class="info-intro">Esta app calcula cuánto hay que pagarle a cada persona que trabaja en
      <b>${NEGOCIO}</b>, y cuánto le sale realmente al negocio. Nada se saca a ojo:
      todo sale de dos cosas, <b>lo que se acordó</b> con la persona y <b>lo que efectivamente
      trabajó</b>.<br>Tocá cualquier título para abrirlo.</p>`;

    html += seccion(1, "Lo primero: cada empleado tiene dos etiquetas",
      "Y son independientes entre sí. Si entendés esto, entendés el resto.", `
      <p>Cuando cargás a alguien en <b>Empleados</b>, elegís dos cosas distintas que se suelen confundir:</p>
      <table class="info-tbl"><tbody>
        <tr><td><b>Tipo de acuerdo</b></td><td>Cómo se <b>calcula</b> lo que gana.<br>
          <span class="info-mut">Mensual · Semanal · Por hora · Libre · Refuerzo</span></td></tr>
        <tr><td><b>Situación de pago</b></td><td>Cómo se le <b>paga</b>.<br>
          <span class="info-mut">En negro (sin recibo) · Mixto · Todo en blanco</span></td></tr>
      </tbody></table>
      ${ejemplo(`Florencia tiene acuerdo <b>Mensual</b> y situación <b>Mixto</b>: se le calcula por mes,
        y cobra una parte por recibo y otra en mano. Son dos preguntas distintas sobre la misma persona.`)}
      ${ojo(`Por defecto todos entran como <b>En negro</b> (sin recibo). Si a alguien lo ponés en blanco,
        acordate de cambiarle la situación, si no la app no va a buscar su recibo.`)}
      <p><b>Cuando lo registrás:</b> al cambiarle la situación de pago (por ejemplo de En negro a Mixto), la app
      pregunta <b>desde qué mes trabajado</b> rige. Los meses de antes siguen como estaban: lo ya pagado no se toca.
      Tipo de acuerdo, horas pactadas, francos y horario no tienen fecha: si los cambiás, antes de guardar te
      muestra qué meses ya liquidados cambiarían y en cuánto.</p>
      <p><b>Si alguien se va, dalo de baja</b> (Estado: Inactivo + fecha hasta la que se liquidó). <b>Eliminar</b> es solo
      para fichas cargadas por error: a alguien con historia la app te ofrece darlo de baja, porque borrarlo se lleva
      todos sus pagos y cambia los totales de meses ya pagados.</p>`, true);

    html += seccion(2, "Los seis tipos de acuerdo",
      "Cada uno se calcula distinto y se carga en un lugar distinto.", `
      <table class="info-tbl"><thead><tr><th>Tipo</th><th>Cómo se calcula</th><th>Dónde se carga</th></tr></thead><tbody>
        <tr><td><b>Mensual</b></td><td>Un monto fijo por mes</td><td>Liq. mensual</td></tr>
        <tr><td><b>Semanal</b></td><td>Un monto fijo por semana</td><td>Liq. semanal</td></tr>
        <tr><td><b>Por hora</b></td><td>Valor por hora × horas del mes</td><td>Liq. mensual</td></tr>
        <tr><td><b>Libre</b></td><td>No tiene sueldo fijo: se le paga cada changa suelta</td><td>Pagos libres</td></tr>
        <tr><td><b>Refuerzo</b></td><td>Horas de los turnos que cubrió × valor hora del mes</td><td>Botón «+ Turno refuerzo»</td></tr>
        <tr><td><b>Servicio</b></td><td>Solo el acuerdo del mes (ej. community manager): sin horas, extras, asistencias, aguinaldo ni vacaciones. Se le pueden dar adelantos y poner descuentos. Se le paga en efectivo o por transferencia</td><td>Liq. mensual</td></tr>
      </tbody></table>
      ${ojo(`Los <b>Libres</b> y los <b>Refuerzos</b> no se liquidan solos. Aparecen en la Liq. mensual
        con el total de lo que se les cargó, pero la carga se hace en su propia pantalla.`)}`);

    html += seccion("⏱", "Todo es a MES VENCIDO",
      "La regla más importante para no equivocarse con las fechas.", `
      <p>Se trabaja un mes y ese mes <b>se cobra al principio del siguiente</b>. Por eso, cuando la app
      te pide "el mes", <b>siempre</b> se refiere al <b>mes trabajado</b>, nunca al mes en que entregás
      la plata.</p>
      ${ejemplo(`Marzo se trabaja del 1 al 31 de marzo, y se paga <b>a principios de abril</b>.<br>
        Si cargás un aumento <b>"desde marzo"</b>, la primera vez que ese sueldo nuevo sale de tu
        bolsillo es <b>en abril</b>.`)}
      <p>Por eso la app abre siempre en el <b>mes anterior</b> al de hoy: es el que estás liquidando.
      Si hoy es septiembre, lo que estás por pagar es <b>agosto</b>.</p>
      <table class="info-tbl"><thead><tr><th>Donde dice…</th><th>Quiere decir</th></tr></thead><tbody>
        <tr><td><b>Mes trabajado</b></td><td>El mes que la persona trabajó. Es el que manda para todos los cálculos.</td></tr>
        <tr><td><b>Desde (mes trabajado)</b></td><td>En un aumento: desde qué mes de trabajo rige el sueldo nuevo.</td></tr>
        <tr><td><b>se paga en…</b></td><td>El mes en que esa plata efectivamente sale. La app te lo calcula sola.</td></tr>
      </tbody></table>
      ${ojo(`Esto vale para el sueldo mensual, las horas y los recibos. La excepción son los
        <b>pagos sueltos</b> y los <b>turnos de refuerzo</b>, que se imputan por la <b>fecha del pago</b>
        o del turno, porque son cosas de un día y se pagan en el momento.`)}`);

    html += seccion(3, "El valor hora: el número del que sale todo",
      "Casi todos los cálculos pasan por acá.", `
      <p>La app siempre lleva el acuerdo a un <b>precio por hora</b>. Con ese número después paga las horas
      normales y las extra.</p>
      ${pasos([
        `Si el acuerdo es <b>mensual</b>: monto del mes ÷ horas del mes.`,
        `Si es <b>semanal</b>: monto de la semana ÷ horas de la semana.`,
        `Si es <b>por hora</b>: ya lo cargás directo, no hay división.`,
      ])}
      ${ejemplo(`Carlos cobra <b>$1.250.000</b> por mes y trabaja <b>216 horas</b>.<br>
        1.250.000 ÷ 216 = <b>$5.787,04 por hora</b>.<br>
        Si hace 2 horas extra, se le suman 2 × 5.787,04 = <b>$11.574</b>.`)}
      <p>En la ficha del empleado podés cargar el horario (de tal hora a tal hora, cuántos días por semana)
      y la app te sugiere las horas del mes sola. Es opcional, pero evita errores de cuenta.</p>`);

    html += seccion(4, "Liquidación mensual, paso a paso",
      "La pantalla que más vas a usar.", `
      ${pasos([
        `Elegís el mes con las <b>flechas ◀ ▶</b> de arriba a la izquierda.`,
        `En <b>Acuerdo del mes</b> escribís cuánto se le paga ese mes. Al lado aparece un <b>%</b> que compara
         contra el mes anterior, para que veas si subió o bajó.`,
        `<b>Hs extra</b>: cuántas horas de más hizo. Se pagan al mismo valor hora.`,
        `<b>Adelantos</b>: plata que ya se le dio antes de fin de mes.`,
        `<b>Descuentos</b>: lo que se le resta (faltas, roturas, lo que sea).`,
        `El <b>Neto a pagar</b> se calcula solo: pago base + horas extra − adelantos − descuentos.`,
      ])}
      ${ojo(`<b>Lo que escribís se guarda solo en el mes que estás mirando.</b> No se copia a los meses siguientes.`)}
      ${ojo(`La app se abre siempre en el <b>mes anterior</b>, que es el que se está liquidando: si estamos
        en agosto, abre julio. El mes en curso y los que todavía no pasaron <b>aparecen vacíos</b> y no
        completan ningún monto solo — vas a ver un cartel avisándolo. Podés cargarlos igual si querés
        adelantar algo, pero la app no inventa nada por su cuenta.`)}
      <p><b>Los aumentos se cargan en la ficha del empleado</b>, en el panel <b>Historial de sueldos</b>:
      agregás un renglón con el mes desde el que rige y el monto nuevo. Los meses anteriores siguen
      liquidando con el sueldo que regía entonces — <b>un aumento nunca reescribe el pasado</b> — y al
      lado de cada renglón queda el <b>% de variación</b> contra el acuerdo anterior.</p>
      ${ejemplo(`Carlos arrancó en enero con <b>$900.000</b>, en julio pasó a <b>$1.250.000</b> (▲38,9%)
        y desde septiembre cobra <b>$1.400.000</b> (▲12%).<br>
        Si abrís mayo, la app liquida con $900.000, que era lo que regía. Nada se pisa.`)}
      <p>Cuando cierra el mes, en la Liq. mensual apretás <b>⬇ Cargar sueldos</b>: te muestra la lista de
      empleados con su sueldo acordado y, si confirmás, completa todos los casilleros vacíos de una sola
      vez. Lo que ya hayas tipeado a mano no se toca.</p>
      <p>Se guarda solo mientras escribís, no hay botón de guardar. Abajo a la derecha aparece un cartelito
      que dice «Guardado».</p>
      ${ejemplo(`<b>Ingreso o baja a mitad de mes</b> (mensual y por hora): ese mes se paga <b>proporcional</b>, con mes de
        30 días — días trabajados ÷ 30. Entra el 20/9 → 11/30 del sueldo; se va el 15/9 → 15/30. Las horas extra no se
        prorratean y el valor hora no cambia. En la fila aparece la etiqueta <b>«proporcional 11/30 días»</b>: si ese mes ya
        cargaste el monto proporcional a mano, tocala y se paga el mes completo, para no descontarlo dos veces.
        Rige desde septiembre 2026; lo liquidado antes quedó como estaba.`)}`);

    html += seccion(5, "Liquidación semanal: el tilde «Pagado» es la clave",
      "Viene tildado por defecto; destildá la semana que no pagaste.", `
      <p>Los empleados con acuerdo <b>Semanal</b> se liquidan semana por semana, de lunes a sábado.</p>
      ${pasos([
        `Te movés entre semanas con las flechas, o abrís <b>📅 Elegir semana</b> para verlas todas del mes.`,
        `Cargás el monto de la semana, las horas extra, adelantos y descuentos.`,
        `El tilde <b>«Pagado»</b> ya viene puesto en las semanas que empezaron: <b>destildalo</b> si esa semana no se pagó, y queda guardado así.`,
      ])}
      ${ojo(`Solo las semanas <b>tildadas como pagadas</b> suman. Una semana cargada pero sin tildar no
        aparece en ningún total. Es a propósito: sirve para dejar preparada la semana antes de pagarla.`)}
      <p>En el calendario de semanas, el puntito de color te dice de un vistazo cómo viene cada una:
      verde = todas pagadas, naranja = algunas, gris = ninguna.</p>
      ${ejemplo(`Una semana que arranca el lunes 29 de junio termina el sábado 4 de julio.<br>
        Esa semana se paga <b>completa una sola vez</b>, pero en los totales por mes se reparte:
        2 días cuentan para junio y 4 para julio. Así ningún mes queda inflado.`)}`);

    html += seccion("🔁", "Cambiar el acuerdo desde una fecha (etapas)",
      "Ficha del empleado → pestaña Acuerdo y horario → «+ Cambiar el acuerdo desde una fecha».", `
      <p>La ficha tiene tres pestañas: <b>Datos</b> (nombre, ingreso, estado, planilla), <b>Acuerdo y horario</b> (tipo de acuerdo, sueldo,
      situación de pago, plus, horario, francos) y <b>Vacaciones</b>. Se guarda todo junto con <b>Guardar</b>.</p>
      ${pasos([
        `Si alguien pasa a cobrar de otra forma <b>desde un día</b> (ej. de mensual a semanal a partir del 15), no toques el tipo a mano: tocá <b>+ Cambiar el acuerdo desde una fecha</b>, poné el día, el acuerdo nuevo (tipo, monto o valor hora, horas) y <b>Aplicar</b>. Después revisá horario y francos y tocá <b>Guardar</b>.`,
        `Hasta el día anterior sigue con el acuerdo de hoy. <b>El mes del cambio se paga partido</b>: lo mensual o por hora, proporcional (días ÷ 30, hasta la víspera); lo semanal, por semanas desde ese día (la primera, por los días que le tocan). Esa persona aparece en la <b>Liq. mensual</b> con «Mensual → Semanal desde el 15/10» y, desde esa semana, en la <b>Liq. semanal</b>.`,
        `Se pueden encadenar varios cambios. Cada etapa se liquida con su acuerdo en sus fechas; el <b>aguinaldo</b>, las <b>vacaciones</b> y los <b>francos</b> siguen siendo de la persona entera. Lo ya liquidado no se toca, y un mes cerrado no se puede partir.`,
        `Entre <b>mensual y por hora</b> el cambio rige desde el <b>1°</b> de un mes (los dos usan el casillero «Acuerdo del mes»). El <b>último</b> cambio se puede quitar con su ✕ (si su mes no está cerrado) y cargar de nuevo con otra fecha; queda todo en el <b>Registro de cambios</b>.`,
      ])}
      ${ejemplo(`Ana es mensual ($1.000.000 por 200 hs) y desde el <b>15/10</b> pasa a semanal ($220.000 por 48 hs).<br>
        · Octubre: <b>14 de 30 días</b> del sueldo mensual (<b>$466.667</b>) + la semana del 12/10 por 3 días ($110.000) + las semanas enteras desde el 19/10 ($220.000 cada una).<br>
        · En <b>A pagar</b> de octubre va solo la parte mensual: lo semanal ya se pagó cada semana.<br>
        · Noviembre en adelante: solo semanal, como cualquier semanal.`)}`);

    html += seccion("🔒", "Cerrar el mes y registro de cambios",
      "Para que lo ya pagado no se mueva nunca más.", `
      ${pasos([
        `Cuando terminaste de pagar un mes, en la Liq. mensual tocá <b>🔒 Cerrar mes</b>. Te muestra los totales y si falta algún recibo o sueldo.`,
        `Al cerrarlo se guarda una <b>foto</b> de lo que cobró y costó cada uno. Desde ahí <b>nada puede cambiar la plata de ese mes</b>: sueldos, extras, adelantos, recibos, pagos sueltos, turnos, asistencia de la encargada y vacaciones quedan bloqueados.`,
        `El <b>Resumen</b> (gráfico, año, por empleado) usa la foto. Si después cambia algo de una ficha que movería ese mes, el detalle del mes te avisa la diferencia.`,
        `Si tenés que corregir algo: <b>🔓 Reabrir mes</b>, con un motivo. Corregís y lo volvés a cerrar.`,
        `En <b>Registro de cambios</b> (barra de la izquierda) ves cada cambio de plata con fecha, hora y quién lo hizo: vos o cada usuario. No se puede borrar.`,
      ])}`);

    html += seccion("🎁", "Aguinaldo",
      "Se carga a mano en su pantalla, por semestre. No va en la liquidación mensual (salvo el de una baja).", `
      ${pasos([
        `En la ficha de cada uno, <b>Cobra aguinaldo</b>: Sí o No. Viene en Sí para mensuales, semanales y por hora (también Mixto y en blanco).`,
        `En <b>🎁 Aguinaldo</b> aparece una fila por cada uno que lo cobra y trabajó en el semestre. <b>Le corresponde</b> viene tildado; destildalo si este semestre no se lo pagás.`,
        `Escribí el monto <b>en mano</b> (la parte en negro). Al lado, en gris, la <b>cuenta de ley</b>: la mitad del mejor sueldo en negro del semestre (sin horas extra ni plus) × días trabajados ÷ 180. Tocala para usarla tal cual.`,
        `Elegí en cuántas <b>cuotas</b> (1 a 4): se proponen los sábados de junio o diciembre que faltan, repartido al peso (la última lleva el redondeo). Cambiá las fechas o los montos si querés: la última se ajusta sola para que sumen el total.`,
        `Cada vez que le das plata, tocá <b>💵 Pagar</b>: queda el día, el monto y quién lo cargó, y las cuotas se van marcando ✓ en orden. No deja pagar más de lo que falta. Si te equivocaste, la <b>✕</b> del pago lo anula y la cuota vuelve a quedar pendiente. Con pagos hechos, el monto no puede bajar de lo pagado.`,
        `Lo <b>por banco</b> (Mixto y en blanco): tocá <b>Importar recibo de aguinaldo (PDF)</b>, revisá a quién va cada recibo y su neto, y guardalo. Se guarda aparte del recibo del mes. Después, cada depósito se anota con <b>🏦 Pagar</b> (hasta el neto del recibo). El recibo se borra con su ✕ mientras no tenga pagos por banco.`,
        `El que <b>se va</b> en el semestre cobra su aguinaldo proporcional en la liquidación del <b>mes de la baja</b>, como siempre (si ya lo pagaste por fuera, destildalo ese mes). Si se lo asignás a mano en 🎁 Aguinaldo, la liquidación ya no lo trae.`,
        `Cada cambio (tildar, destildar, el monto, las cuotas, los recibos, cada pago y cada pago anulado) queda en el <b>Registro de cambios</b>.`,
      ])}
      ${ejemplo(`Sueldo 1.000.000 hasta septiembre y 1.200.000 desde octubre: cuenta de ley = 1.200.000 ÷ 2 = <b>600.000</b>.
        Si entró el 16/9: trabajó 15 + 90 = 105 días del semestre → 600.000 × 105/180 = <b>350.000</b>. En 3 cuotas: 116.666 + 116.666 + 116.668.`)}
      ${ojo(`En <b>Mixto</b> la cuenta es solo sobre la parte en negro (sueldo − recibo de cada mes); lo del recibo lo
        liquida el contador en un <b>recibo aparte</b>, que se importa en 🎁 Aguinaldo (no en Sueldos en blanco): desde diciembre 2026 el recibo de diciembre (y el de junio) es un mes común.
        Si a un mes le falta el recibo, la cuenta avisa «sin datos de …». En blanco todo el semestre: no hay parte en mano.`)}`);

    html += seccion("🏖", "Vacaciones",
      "Se cargan en la ficha y en Registros; no se paga ningún plus.", `
      ${pasos([
        `En la ficha del empleado, sección <b>Vacaciones</b>: elegís el <b>Período</b> (el año) y ponés cuántos días <b>le corresponden</b> en ese año. Lo ponés vos; la app no lo calcula. Ese número es el <b>tope</b>: ni en la ficha ni en Registros se pueden cargar más días, y sin ese número no se carga ninguna.`,
        `Las vacaciones con <b>fechas</b> se cargan en <b>Registros → 🏖 Vacaciones</b> (aparecen en el mapa y se elige quién las cubre). Los días que <b>ya se tomó</b> sin fechas (por ejemplo, antes del sistema) se anotan en la ficha con <b>✓ Ya se tomó</b>: solo se descuentan de lo que le queda. En la ficha ves cuántas <b>tomó</b> y cuántas le <b>quedan</b>.`,
        `Se pueden <b>partir</b>: cargás una parte y más adelante la otra, o en Registros las dos juntas con <b>✂ Partir en 2</b>. Lo que vale es que la suma no pase el tope.`,
        `Si alguna quedó en el período equivocado, cambiala con su selector «cuenta para …» (también respeta el tope del otro año). En Registros elegís el año en «Cuentan para»; si no lo tocás, sigue a la fecha (las de enero a abril, al año anterior).`,
        `Los días de vacaciones no son faltas ni tienen horas: el sueldo del mes sale igual que siempre, sin ningún plus.`,
      ])}`);

    html += seccion("$", "Adelantos: cargarlos y verlos",
      "Se cargan con el botón «+ Registrar adelantos» de la barra de la izquierda; se ven en la sección «Adelantos».", `
      ${pasos([
        `Ponés la <b>fecha</b>, elegís el <b>empleado</b> y el monto. Para cargar a varios de una vez: <b>+ Agregar otro empleado</b>. La nota es opcional.`,
        `<b>Mensuales, por hora y refuerzo</b>: se descuentan del <b>mes</b> que elijas — viene puesto el de la fecha (a mes vencido: un adelanto de octubre sale de lo de octubre, que se paga a principios de noviembre). <b>Semanales</b>: de la <b>semana</b> de esa fecha.`,
        `Antes de guardar ves cuánto <b>ya tiene</b> de adelantos ese período y cuánto <b>le quedaría en negro</b>. Si a alguien no le alcanza, te avisa.`,
        `En la sección <b>Adelantos</b> del menú ves solo a los que tuvieron adelanto. Por defecto, <b>por mes que se descuenta</b>: en Septiembre ves todo lo que sale del sueldo de septiembre, aunque lo hayas dado el 8 de octubre (con ‹ › cambiás de mes). Con <b>Por fecha de asentamiento</b> los ves por el día en que se dieron (este mes, el pasado, todos o desde/hasta). Desde ahí también se borra uno y se traen los de la <b>caja del ERP</b>.`,
        `En la liquidación, la columna Adelantos muestra el total en verde (<b>$ 50.000 · 2</b>). Tocándolo ves el detalle de esa persona y podés borrar alguno.`,
      ])}
      ${ojo(`Los adelantos se descuentan <b>siempre de lo que cobra en negro</b>. En Mixto: en negro = lo que cobra − recibo − adelantos;
        el recibo no se toca. Por eso los de <b>Todo en blanco</b> no aparecen: no tienen parte en negro de donde descontarlo.
        En la liquidación la columna Adelantos <b>solo muestra</b> el total: se cargan únicamente desde este botón.`)}`);

    html += seccion("⏰", "Horas extra: cargarlas de a una, con observación",
      "Botón «+ Horas extra» de la barra, o «+ registrar» debajo de la casilla Hs extra.", `
      ${pasos([
        `Elegís el <b>empleado</b>, la <b>fecha trabajada</b>, las <b>horas</b> (2 o 2,5) y una <b>observación</b> (por qué las hizo). Tocás <b>Agregar</b> y la ventana queda abierta para cargar otra.`,
        `Van solas a la liquidación de esa fecha: <b>semanales</b> a su <b>semana</b> (lunes a domingo); <b>mensuales, por hora y refuerzo</b> a ese <b>mes</b> (a mes vencido: las de octubre se cobran con lo de octubre). Antes de guardar ves dónde se pagan y cuánto es en $.`,
        `Se pagan al <b>valor hora</b> de ese período, igual que las de la casilla <b>Hs extra</b>, y se <b>suman</b> a esas (ahí siguen cayendo las que sugiere la planilla).`,
        `En la liquidación, debajo de la casilla Hs extra se ve <b>+3 hs registradas · 2</b>. Tocándolo ves cada una con su fecha y observación, y podés borrar o agregar.`,
        `En el recibo y en el detalle semanal aparece cada una: <b>12/10 3 hs: inventario</b>.`,
      ])}
      ${ojo(`Una semana o un mes <b>cerrado</b> no se toca: para cargar ahí, reabrilo. Los de <b>Todo en blanco</b> no aparecen: sus horas extra van en el recibo.`)}`);

    html += seccion("🏬", "Registros: locales, francos, reemplazos y vacaciones",
      "Botón «Registros» de la barra. La encargada lo tiene en su planilla.", `
      ${pasos([
        `<b>🏬 Locales</b>: creás los locales (ej. Centro, Shopping) y ubicás a cada empleado en el suyo. Para mudarlo elegís el local nuevo y <b>desde qué día</b>: los días anteriores no cambian. Solo vos creás locales; la encargada puede ubicar a su gente.`,
        `<b>🌴 Francos y reemplazos</b>: una grilla por local, por semana o por mes. Tocás un casillero y marcás <b>franco</b>: el día entero (<b>2 francos</b>) o solo la mañana o la tarde (<b>1 franco</b> cada turno, 4,5 hs). Es el <b>mismo dato</b> que la planilla de asistencia: lo que se marca en un lado aparece en el otro.`,
        `<b>No se puede pasar del cupo</b> de francos del mes de su ficha. Si ya usó todos, la opción aparece apagada (y en la planilla el punto no pasa a franco).`,
        `Con el franco marcado, elegís <b>quién lo cubre</b>: arriba los del mismo local, abajo los de otros locales. Nadie que ese día tenga franco o vacaciones.`,
        `<b>🏖 Vacaciones</b>: cargás el período y quién las cubre <b>todo el período</b>. Cada día se puede cambiar a otra persona (o dejar sin cubrir) desde la grilla, y volver al del período.`,
      ])}
      ${ejemplo(`Ana (9 a 17) tiene franco el lunes y la cubre Carla. Es una rotación: Carla cobra <b>lo de siempre</b>.<br>
        Si ese día sí corresponde pagárselo aparte, se tilda <b>«Sumárselas como horas extra»</b> en ese reemplazo: en la Liq. mensual se ve debajo de sus Hs extra: <b>+8 hs reemplazos</b> (las que tipeás a mano siguen aparte).`)}
      ${ojo(`Las horas del reemplazo son las del <b>turno del que falta</b>; se pueden corregir en ese reemplazo. <b>No se suman solas</b> como horas extra.
        Si en la planilla también se cargaron horas de más ese día, no se sugieren de nuevo. Los días de <b>vacaciones</b> no cuentan como falta, y en la planilla
        aparecen con 🏖 y no se pueden marcar. Un mes <b>cerrado</b> no se puede cambiar.`)}`);

    html += seccion("🎉", "Feriados: quién trabajó y cómo se le compensa",
      "Botón «Feriados» de la barra: los días y quién trabajó cada uno.", `
      ${pasos([
        `<b>Cargar los días</b>: <b>⬇ Traer feriados nacionales</b> te propone los del año. Los revisás (sacás, renombrás, cambiás el tipo) y recién ahí se guardan. También <b>+ Agregar día</b> para uno suelto.`,
        `<b>Feriado</b>: tocás el día, aparece tu gente por local y tildás <b>a los que trabajaron</b>. A cada uno le elegís <b>💵 Cobra doble</b>, <b>🌴 Franco</b> o <b>🌴+💵 Franco y pago</b>, y cuánto trabajó: <b>Día entero</b> o <b>medio día</b> (con horario cortado, <b>Mañana</b> o <b>Tarde</b>, con las horas de ese turno de su ficha). Tocar uno de esos botones ya lo marca como que trabajó. Si fue otra cantidad, escribís las horas. A franco, medio día da <b>1 franco</b> y el día entero <b>2</b>. Cada cambio se guarda solo y la fila dice <b>✓ guardado</b>.`,
        `<b>Cobra doble</b>: se le pagan sus horas OTRA VEZ, a su valor hora (como las horas extra), <b>siempre en negro</b>, aunque esté en blanco. Va en la columna <b>Feriados</b> de la Liq. mensual (o en la semana, si es semanal), en el recibo, en 💵 A pagar y en el Resumen.`,
        `<b>Franco</b>: no se le paga; vos elegís cuánto le corresponde: <b>2 francos</b> (día entero) o <b>1 franco</b> (un turno, 4,5 hs). Ahí mismo, con <b>+ Poner franco</b>, elegís el día y el turno (siempre después del feriado) y queda puesto en el mapa del mes como <b>🌴★ franco por feriado</b>. No gasta los francos de su ficha y no vence.`,
        `<b>Franco y pago</b>: las dos cosas. Le das el franco (2 o 1, y lo ponés igual que arriba) y además se le paga doble una parte de las horas, en negro como el cobra doble. Solo propone: <b>1 franco</b> y se paga lo que el franco no cubre (trabajó el día entero: 1 franco y la otra mitad paga); si el franco ya cubre lo que trabajó (medio día), se le pagan igual todas sus horas. Las horas que se pagan las cambiás en <b>y se le pagan doble</b> (hasta las que trabajó).`,
        `Si en Registros o en la planilla se le marca un franco y ya usó los de su ficha ese mes, sale solo del feriado más viejo que tenga pendiente (y en el mapa queda aclarado). Si después pasás ese feriado a <b>cobra doble</b>, lo desmarcás o bajás de 2 a 1 (también en franco y pago), te avisa y saca del mapa el franco que ya estaba puesto.`,
        `<b>No laborable</b>: es un día normal. Se paga simple y si no viene es falta. Solo queda anotado.`,
      ])}
      ${ejemplo(`Ana (9 a 17, 1.000.000 por 200 hs = $5.000 la hora) trabaja el 12/10: cobra <b>8 × 5.000 = $40.000</b> más en Octubre, en negro.<br>
        Carla también trabaja, pero a franco: no cobra extra; le ponés <b>2 francos</b> (trabajó el día entero) y con <b>+ Poner franco</b> se lo das el martes 20/10 entero. En el mapa ese día dice 🌴★ «franco por feriado (12/10)».`)}
      ${ojo(`Al que <b>no vino</b> un feriado no se le descuenta nada: en la planilla el punto queda gris («no es falta») y no aparece en las faltas sugeridas.
        El pago del feriado <b>no entra</b> en el aguinaldo ni en el plus (igual que las horas extra). Un mes <b>cerrado</b> no se puede cambiar.`)}`);

    html += seccion("＋", "Plus: un % extra sobre el sueldo en negro",
      "Se carga en la ficha, se paga solo todos los meses, y se apaga en el mes que no corresponda.", `
      ${pasos([
        `En la ficha del empleado, en <b>Plus sobre el sueldo en negro</b>, escribís el % (por ejemplo 10) y queda <b>Activo</b>.`,
        `Te pregunta <b>desde qué mes trabajado</b> rige (viene puesto el que estás liquidando). Los meses anteriores no cambian.`,
        `En la <b>Liq. mensual</b> aparece la columna <b>Plus</b>, tildada: se paga. <b>Destildala</b> en el mes que no corresponda y queda guardado. En los semanales, lo mismo en la <b>Liq. semanal</b>, semana por semana.`,
        `Si lo pasás a <b>Desactivado</b> en la ficha, desde el mes que elijas <b>no aparece más</b>. Si cambiás el %, también pide desde qué mes.`,
      ])}
      ${ejemplo(`Sueldo 1.000.000, 10 horas extra, adelanto de 200.000, plus 10%:<br>
        plus = 10% de 1.000.000 = <b>100.000</b> (las horas extra no suman a la base y el adelanto no lo achica).<br>
        A pagar: 1.000.000 + 50.000 + 100.000 − 200.000 = <b>950.000</b>.`)}
      ${ojo(`En <b>Mixto</b> el plus va sobre lo que se paga en negro: sueldo − recibo. Sin el recibo del mes no se
        puede calcular (igual que el resto del Mixto). <b>Todo en blanco</b> no lleva plus, y en los <b>semanales</b>
        es solo para los que están <b>En negro</b>. En un semanal rige el % del mes del <b>lunes</b> de cada semana.`)}`);

    html += seccion("%", "Mixto con % fijo: en negro la mitad (u otro %) del recibo",
      "Para los que cobran en negro un porcentaje fijo de lo que cobran en blanco.", `
      ${pasos([
        `En la ficha: <b>Situación de pago → Mixto</b> y en <b>Cómo se calcula lo que cobra en negro</b> elegís <b>Un % fijo de lo que cobra en blanco</b>. Viene en <b>50%</b> (la mitad); lo podés cambiar.`,
        `Si el empleado ya existía, te pregunta <b>desde qué mes trabajado</b> rige. Los meses anteriores siguen como estaban.`,
        `Cada mes, en negro = <b>ese % del neto del recibo de ese mes</b>. No hace falta cargarle sueldo: en la Liq. mensual el acuerdo aparece solo, como <b>recibo + 50%</b>.`,
        `Sin el recibo del mes no se calcula nada (dice <b>falta recibo</b>): lo cargás desde el PDF o a mano tocando esa celda.`,
      ])}
      ${ejemplo(`Recibo 600.000 al 50%: en negro <b>300.000</b>, total 900.000.<br>
        Con 10 horas extra (valor hora = 900.000 ÷ 200 hs = 4.500) y un adelanto de 100.000:
        en negro = 300.000 + 45.000 − 100.000 = <b>245.000</b>.`)}
      ${ojo(`Las horas extra se pagan sobre el <b>total</b> (recibo + %). El plus y el aguinaldo,
        sobre la <b>parte en negro</b> (el % del recibo). Si entra o se va a mitad de mes no se achica de nuevo: el recibo ya
        viene proporcional. Es solo para <b>mensuales</b>.`)}`);

    html += seccion(6, "Asistencias: quién vino y quién no",
      "La encargada marca, vos lo ves en la liquidación.", `
      <p>Hay una <b>planilla aparte</b> (en el menú, <b>Planilla de asistencias</b>), con su propio permiso. La encargada
      entra ahí, marca quién vino y quién no, y <b>nunca ve montos ni sueldos</b>. Solo nombres y horarios.</p>
      <p>Cada empleado que aparece en la planilla tiene un <b>color por defecto</b>:</p>
      <table class="info-tbl"><tbody>
        <tr><td><span class="dot v"></span> <b>Verde</b></td><td>Personal fijo. Se asume que vino, salvo que se marque la falta.</td></tr>
        <tr><td><span class="dot r"></span> <b>Rojo</b></td><td>Personal temporal. Se asume que no vino, salvo que se marque el día que sí trabajó.</td></tr>
      </tbody></table>
      <p>En la Liq. mensual, al lado del nombre vas a ver algo como <b>«24/26 turnos · 2 aus.»</b>. Si lo tocás,
      se abre el calendario del mes:</p>
      ${pasos([
        `Cada puntito es un turno. Lo tocás y cambia entre 🟢 vino y 🔴 se ausentó. Se guarda solo.`,
        `Si hay faltas, abajo te ofrece descontarlas: <b>«Faltó 2 turnos = $92.593 · ¿Se lo descontás?»</b>`,
        `Si le das que sí, ese monto se carga en la columna Descuentos y baja el neto.`,
      ])}
      <p><b>Cuando alguien hace más o menos horas que su turno</b>, se carga la diferencia. Al lado de
      cada puntito hay un <b>🕐</b>: lo tocás y se abre el día. Ahí hay <b>dos formas</b> de cargarlo, y
      cualquiera de las dos sirve:</p>
      <table class="info-tbl"><tbody>
        <tr><td><b>⚡ Horas a mano</b></td><td>La rápida. Escribís directo <b>+3</b> o <b>−2</b> (o tocás el
          botoncito) y listo. No hace falta saber a qué hora entró ni salió.</td></tr>
        <tr><td><b>Horario completo</b></td><td>Ponés de qué hora a qué hora vino y la app saca la cuenta
          sola contra su turno pactado. Sirve cuando querés que quede el registro del horario.</td></tr>
      </tbody></table>
      ${ejemplo(`Carlos tiene turno de <b>08:00 a 12:00</b> (4 horas).<br>
        Un martes se quedó 2 horas de más. Podés:<br>
        · abrir el día y tocar <b>«+2»</b> en Horas a mano, o<br>
        · poner el horario real <b>07:00 a 13:00</b> → son 6 horas, o sea <b>+2</b>.<br>
        Las dos terminan igual: el casillero queda marcado con «+2» y se pinta de azul.`)}
      <p>Si cargás las dos cosas, <b>se suman</b>: son dos datos distintos. El renglón
      <b>«Total del día»</b> del modal te muestra siempre cuánto va a terminar contando, antes de guardar.</p>
      <p>Al final del mes, en la liquidación te aparecen las tres cosas <b>por separado</b>, cada una con su botón:</p>
      <table class="info-tbl"><tbody>
        <tr><td><b>Faltas</b></td><td>Turnos que no vino → descuento en pesos</td></tr>
        <tr><td><b>Horas de más</b></td><td>Se suman a la columna <b>Hs extra</b> y se pagan al valor hora</td></tr>
        <tr><td><b>Horas de menos</b></td><td>Días que vino pero se fue antes → descuento en pesos</td></tr>
      </tbody></table>
      <p>Van separadas a propósito: quedarse de más suele pagarse, pero irse temprano no siempre se
      descuenta. Vos decidís cada una.</p>
      <p><b>La app se acuerda de lo que ya resolviste.</b> Una vez que aplicás una sugerencia, pasa a
      decir <b>«✓ ya aplicado»</b> con un botón <b>Deshacer</b> — no se puede aplicar dos veces por error.
      Si después la encargada carga una falta nueva, te ofrece descontar <b>solo esa</b>. Si se corrige
      una asistencia y ahora hay menos que lo que descontaste, te avisa y ofrece <b>devolver</b> la
      diferencia. Y el «No» descarta ese ítem solo, con su <b>Reactivar</b> por si te arrepentís.</p>
      ${ojo(`Cargar horas <b>marca el día como presente</b> automáticamente, sean a mano o por horario.
        Y si marcás a alguien como ausente, todo lo que tuviera cargado se borra: un ausente no hizo
        horas. Por eso, en los días en rojo el botón del reloj aparece apagado.`)}
      <p>Si te equivocaste cargando horas, al lado del nombre en la planilla hay un <b>↺</b>: quita todo lo
      cargado en los días que estás viendo y cada día vuelve a su turno pactado. Lo marcado como
      vino / se ausentó no se toca.</p>
      <p><b>Turno extra:</b> si alguien un día trabajó <b>además</b> de su turno pactado (ej. la de la
      mañana que un viernes también vino de 17 a 21), abrí el reloj de ese día y tocá
      <b>«+ Agregar otro turno este día»</b>. Ese turno se marca con un punto azul y <b>todas</b> sus
      horas cuentan como de más — no había obligación de estar, así que no se compara contra nada.</p>
      <p><b>Domingos:</b> aparecen en la planilla pero <b>nadie tiene obligación</b> ese día: no hay
      verde/rojo ni puede contar como falta. Si alguien trabajó un domingo, tocá el reloj y cargá las
      horas (a mano o con el horario) — todas cuentan como de más, igual que un turno extra.</p>
      ${ojo(`Los días que <b>todavía no pasaron</b> se ven con borde punteado y más claritos.
        Se pueden marcar (si ya sabés que la semana que viene falta), pero <b>no cuentan como ausencia</b>
        ni se descuentan. Un día que no ocurrió no puede ser una falta.`)}
      ${FRANCO_INFO_HTML}
      <p><b>Francos:</b> en la ficha de cada empleado se carga cuántos francos le corresponden <b>por mes</b>,
      en <b>turnos</b>: <b>1 franco = un turno libre</b> (la mañana o la tarde, medio día) y un día entero son
      <b>2 francos</b>. Para las cuentas cada franco vale siempre <b>4,5 hs</b>, dure lo que dure el turno.
      Quien trabaja de corrido (un solo turno) gasta 2 francos por día libre.</p>
      <p>El día que se lo toma, la encargada lo marca en la planilla: tocando el puntito pasa por
      <b>vino → se ausentó → franco</b>. El franco se ve como un punto medio relleno violeta, y al lado del
      nombre aparece cuántos lleva en el mes (ej. <i>Francos 3/4</i>).</p>
      ${ejemplo(`Karen tiene <b>4 francos</b> por mes (= 2 días) y cobra $1.200.000 por 204 hs.<br>
        · Sus <b>horas del mes</b> pasan de 204 a <b>186</b> (204 − 4 × 4,5). Su sueldo no cambia, así que el
        <b>valor hora sube</b> de $5.882 a $6.452: es lo que realmente cobra por hora trabajada. Sus horas extra
        se pagan a ese valor.<br>
        · Si en agosto se le marcan 5 turnos de franco, los primeros 4 no se descuentan. El quinto
        <b>se pasa del cupo</b>: se pinta en rojo y se descuenta como una falta de <b>4,5 hs</b>.`)}
      ${ojo(`Los francos se consumen <b>en orden de fecha</b>: si se pasa del cupo, el que cuenta como falta es
        siempre el último del mes. Si después desmarcás uno anterior, el último vuelve a entrar solo.
        Un empleado con <b>0 francos</b> funciona exactamente igual que siempre.`)}`);

    html += seccion(7, "Pagos libres y turnos de refuerzo",
      "Para la gente que no tiene sueldo fijo.", `
      <p><b>Pagos libres</b> — alguien que hace changas sueltas: pintó la vereda, ayudó en un evento.
      No tiene sueldo; se le paga cada vez. Se carga con el botón <b>«+ Registrar pago»</b> o desde la
      pestaña Pagos libres, poniendo monto, fecha y una nota de qué hizo.</p>
      <p><b>Turnos de refuerzo</b> — alguien que cubre turnos sueltos. Con <b>«+ Turno refuerzo»</b> cargás
      el día y de qué hora a qué hora trabajó; la app cuenta las horas sola. A fin de mes suma todas las
      horas y las multiplica por el valor hora de ese mes.</p>
      ${ojo(`La encargada también puede cargar estos dos desde su planilla, sin ver montos de nadie más.`)}`);

    html += seccion(8, "Sueldos en blanco: el recibo y el costo real",
      "Acá está la diferencia entre lo que cobra y lo que sale.", `
      <p>Para la gente registrada, todos los meses llega el <b>recibo de sueldo en PDF</b> del liquidador.</p>
      ${pasos([
        `Entrás a <b>Sueldos en blanco</b> y tocás <b>«⬆ Importar recibo PDF»</b>.`,
        `La app lee el PDF sola y arma una tarjeta por persona, ya con los importes cargados.`,
        `Revisás que cada recibo esté asignado a la persona correcta. Si el nombre no coincidió, lo elegís vos.`,
        `Si algo no cuadra, la app te avisa con un cartel amarillo antes de guardar.`,
        `Tocás <b>Guardar</b> y recién ahí queda registrado.`,
      ])}
      ${ojo(`El PDF <b>no se guarda</b> en el servidor: solo se toman los números. Y si algún mes el archivo
        no se puede leer, está el botón <b>«+ Cargar a mano»</b>, que abre la misma ficha vacía para
        escribir los datos mirando el papel.`)}
      <p>Del recibo salen dos números que <b>no son lo mismo</b>:</p>
      <table class="info-tbl"><tbody>
        <tr><td><b>Neto</b></td><td>Lo que la persona <b>cobra</b> en la mano.</td></tr>
        <tr><td><b>Costo total empleador</b></td><td>Lo que le <b>sale al negocio</b>: incluye las cargas
          sociales que se pagan aparte a los organismos (seguridad social, obra social, INSSJP, ART, sindicato…).</td></tr>
      </tbody></table>
      ${ejemplo(`Florencia cobra <b>$660.842</b>.<br>
        Al negocio le sale <b>$1.124.673</b>.<br>
        La diferencia, <b>$463.831</b>, son cargas sociales: plata que sale del bolsillo del negocio
        y que la empleada nunca ve en su recibo.`)}`);

    html += seccion(9, "En negro, en blanco y costo real",
      "Cómo leer las columnas de la Liq. mensual.", `
      <p><b>Esto es lo más importante de entender.</b> En un empleado <b>Mixto</b>, el
      <b>Acuerdo del mes</b> NO es lo que se le da en mano: es el <b>total pactado</b> con la persona.
      La app toma el neto del recibo como parte en blanco y calcula sola lo que va en mano.</p>
      ${ejemplo(`Con Flor se pactó <b>$1.300.000</b> por mes. Eso es lo que cargás en Acuerdo del mes.<br>
        Su recibo del mes dice que cobra <b>$660.842</b> en blanco.<br>
        Entonces en mano se le dan <b>$639.158</b> — la app lo despeja sola: 1.300.000 − 660.842.<br>
        Debajo de cada importe ves el porcentaje: <b>50,8%</b> en blanco y <b>49,2%</b> en mano.`)}
      <p>Las columnas de la derecha, entonces:</p>
      <table class="info-tbl"><thead><tr><th>Columna</th><th>Qué es</th><th>De dónde sale</th></tr></thead><tbody>
        <tr><td><b>En negro</b></td><td>Lo que se le da en mano</td><td><b>Se calcula solo</b>: acuerdo − recibo</td></tr>
        <tr><td><b>En blanco</b></td><td>El neto del recibo</td><td>Del PDF importado</td></tr>
        <tr><td><b>Total que cobra</b></td><td>Las dos partes sumadas</td><td>Se calcula solo</td></tr>
        <tr><td><b>Costo real</b></td><td>Lo que sale de verdad, con cargas</td><td>Se calcula solo</td></tr>
      </tbody></table>
      <p>Los adelantos y descuentos salen de la parte <b>en mano</b>, porque el recibo oficial no se toca.
      Si le adelantaste $100.000, en mano cobra $539.158 y el recibo sigue igual.</p>
      <p>Ojo con la diferencia: <b>En negro</b> en la liquidación es lo que te <b>falta pagarle</b> al cierre
      (ya descontado el adelanto). Pero el adelanto es plata que ya salió, así que <b>Total que cobra</b>,
      <b>Costo real</b> y todo el <b>Resumen</b> lo cuentan: el mes te cuesta lo mismo con o sin adelanto.</p>
      <p><b>¿Por banco o en efectivo?</b> En la ficha de los Mixtos y Todo en blanco elegís cómo le pagás lo del
      recibo: <b>💵 en efectivo</b> o <b>🏦 por banco</b>. No cambia ningún monto, solo cómo se paga.</p>
      <p><b>💵 A pagar</b> (botón arriba de la Liq. mensual): la lista de lo que hay que darle <b>en efectivo</b> a cada uno
      al cierre del mes — lo en negro (ya sin los adelantos) + el recibo si no cobra por banco. Tildás a cada uno a medida
      que armás su sobre, y lo podés imprimir. No incluye a los semanales (se pagan cada semana) ni los pagos libres o
      sueltos (ya se pagaron al cargarlos).</p>
      ${ojo(`Si el empleado es Mixto y todavía no cargaste su recibo del mes, la app muestra
        <b>«falta recibo»</b> y <b>no calcula nada</b>. Es a propósito: si mostrara el acuerdo completo
        en la columna En negro, verías $1.300.000 para pagar en mano cuando en realidad son $639.158,
        y le pagarías el doble.`)}
      ${ojo(`Si marcaste a alguien en blanco pero todavía no subiste su recibo del mes, vas a ver
        <b>«falta recibo»</b> en rojo. Hasta que lo cargues, el costo de ese mes está incompleto y la app te lo avisa.`)}
      <p>Si alguien es <b>Todo en blanco</b>, la parte de la izquierda queda en «—»: no hay nada en mano que
      cargar. Si igual le das algo en efectivo, entonces esa persona es <b>Mixto</b>, no «todo en blanco».</p>`);

    html += seccion(10, "Recibos y Resumen",
      "Para imprimir, mirar el año completo o un mes en detalle.", `
      <p><b>Recibos</b> — arma un comprobante interno de pago para una persona y un mes, listo para imprimir
      o guardar en PDF. Es de uso interno: <b>no reemplaza al recibo de sueldo oficial</b>.</p>
      <p><b>Resumen</b> — el año entero de un vistazo: cuánto cobran los empleados, cuánto se paga en cargas
      sociales y cuánto sale todo junto. El gráfico muestra una barra por mes: la parte de abajo es lo que
      cobran, y lo que sobra arriba son las cargas.</p>
      <p><b>Un mes en detalle:</b> en <b>Período</b> elegí un mes, o tocá directamente su barra en el gráfico.
      Ves cada pago de sueldo de ese mes, uno por uno: sueldo base, horas extra, adelantos, descuentos, cuánto fue
      en blanco y cuánto en mano. Debajo de cada nombre dice de dónde sale el importe — las semanas pagadas de un
      semanal, los pagos de un libre, los turnos de un refuerzo. Las flechas pasan de mes en mes.</p>
      <p><b>Aguinaldo:</b> cada mes suma su parte. Si ya tiene monto en mano o recibo de aguinaldo en 🎁 Aguinaldo, es lo real
      (en mano + neto del recibo; el costo, con las cargas del recibo) repartido en el semestre según los días trabajados.
      Si todavía no tiene nada asignado, se estima 1/12 de lo que cobra en el mes. Abajo del año, <b>Aguinaldo</b> muestra
      lo asignado, lo pagado y lo que falta pagar de cada semestre.</p>
      ${ojo(`El total del detalle es <b>siempre</b> el mismo número que el del gráfico: los dos salen de la misma
        cuenta. Si un Mixto no tiene el recibo de ese mes cargado, aparece aparte en amarillo y no entra en el
        total hasta que lo cargues.`)}`);

    html += seccion(11, "Cosas que confunden (leé esto)",
      "Las cinco preguntas que van a aparecer sí o sí.", `
      <dl class="info-faq">
        <dt>Cargué el sueldo y el mes que viene aparece otro número</dt>
        <dd>Es a propósito. El acuerdo se carga mes por mes y no se copia hacia adelante: el mes en curso
        sin cargar queda en «—» hasta que lo cargues (está el botón <b>«Cargar sueldos»</b>). Un mes ya
        cerrado que nadie tocó usa el sueldo que regía ese mes según el historial de la ficha.</dd>

        <dt>Cargué la semana y no suma en ningún lado</dt>
        <dd>Fijate el tilde <b>«Pagado»</b>: las semanas ya empezadas vienen tildadas por defecto,
        pero si alguna vez la destildaste, quedó guardada como no pagada y no se cuenta hasta que
        la vuelvas a tildar. Las semanas futuras tampoco cuentan.</dd>

        <dt>Un empleado aparece en gris y dice «no aplica»</dt>
        <dd>O está dado de baja y ese mes es posterior a su cierre, o el mes es anterior a la fecha desde
        la que rige su acuerdo.</dd>

        <dt>El costo del mes me parece bajo</dt>
        <dd>Fijate si hay alguien con <b>«falta recibo»</b>. Hasta que subas el PDF de esa persona, sus
        cargas sociales no están contadas.</dd>

        <dt>Me equivoqué al cargar a alguien, ¿lo borro?</dt>
        <dd><b>No.</b> Borrar un empleado borra también todas sus liquidaciones, asistencias y recibos de
        todos los meses, y no se puede deshacer. Si dejó de trabajar, editalo y ponelo en
        <b>Inactivo</b> con la fecha hasta la que se le liquidó. Así el historial queda intacto.</dd>
      </dl>`);

    html += seccion("⚖", "Criterios de la casa (y lo que dice la ley)",
      "Decisiones tomadas a propósito para la parte en negro. La parte en blanco la liquida el contador con la ley.", `
      ${pasos([
        `<b>Horas extra</b>: se pagan <b>simples</b>, al valor hora. La ley (art. 201) pide +50% en días comunes y +100% sábados después de las 13, domingos y feriados.`,
        `<b>Aguinaldo en negro</b>: el monto lo ponés vos; la referencia es ½ del mejor <b>sueldo</b> del semestre, sin plus ni horas extra. La ley (art. 121) usa la mejor remuneración "por todo concepto".`,
        `<b>Feriado trabajado</b>: se elige por persona <b>cobra doble</b>, <b>franco a favor</b> o <b>franco y pago</b>. La ley pide pagarlo doble (art. 166); el franco en vez de la plata vale si lo permite un convenio.`,
        `<b>Vacaciones no gozadas</b> en la baja: <b>no</b> las calcula la app, se arreglan aparte. La ley (art. 156) pide pagar los días proporcionales no tomados.`,
        `<b>Mes comercial de 30 días</b> para el proporcional y los días del aguinaldo: entra el día d → cobra 30 − d + 1 días; se va el último día del mes → mes completo (febrero también).`,
        `<b>Horas por mes</b>: se sugieren con 4,33 semanas por mes (8 hs × 6 días = 208 hs).`,
        `<b>En mano, en pesos enteros</b>: lo que se entrega en efectivo se redondea al peso.`,
      ])}
      ${ojo(`En la parte en negro elegís vos; ante un reclamo, se calcula con la ley. Si algún criterio cambia, se ajusta en la app.`)}`);

    html += seccion(12, "Usuarios: quién entra a qué",
      "Cada persona entra con su usuario del ERP.", `
      ${pasos([
        `Los usuarios se crean en el ERP (<b>Sistema › Usuarios y roles</b>). En <b>Usuarios y permisos</b> (solo lo ve el dueño) le das a cada uno el acceso a Sueldos con <b>Dar acceso</b>.`,
        `Por cada sección elegís <b>Sin acceso</b>, <b>Solo ver</b> o <b>Ver y editar</b>. Hay atajos para arrancar: <b>Encargada de planilla</b>, <b>Contador (solo ver)</b>, <b>Todo</b>.`,
        `<b>Ve sueldos y montos</b>: sin esto no ve ningún sueldo, liquidación, recibo ni resumen; en Empleados ve las fichas sin plata.`,
        `Entran al ERP con su clave y van a <b>Sueldos</b>. Quien solo tiene la <b>Planilla</b> va directo a la planilla. Si recién le das acceso, ve Sueldos en el menú al recargar el ERP.`,
        `Lo que hace cada uno queda en el <b>Registro de cambios</b> con su nombre.`,
      ])}
      ${ojo(`Los permisos los controla el servidor en cada clic, no solo la pantalla:
        quien no ve montos no recibe ningún monto. Si le cambiás los permisos o lo desactivás, vale desde su próximo clic.
        El dueño es el superadmin del ERP y es el único que administra los accesos.`)}`);

    html += `<p class="note" style="margin-top:22px">Esta app calcula pagos internos. Los recibos que emite
      son de uso interno y no reemplazan la documentación laboral oficial.</p>`;

    content().innerHTML = html;
  }

  /* ---------- Navegación / arranque ---------- */
  function initNav() {
    document.querySelectorAll(".sb-link[data-tab]").forEach(a => {
      a.onclick = (e) => { e.preventDefault();
        if (nivelTab(a.dataset.tab) < 1) { toast("No tenés acceso a esa sección.", true); return; }   // segunda barrera, además del menú
        if (a.dataset.tab !== tab && !puedeSalirSemanal()) return; tab = a.dataset.tab; editId = null; form = null; render(); closeSidebar(); };
    });
    const menuBtn = document.getElementById("menuBtn");
    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("overlay");
    if (menuBtn) menuBtn.onclick = () => { sidebar.classList.add("open"); overlay.classList.add("show"); };
    if (overlay) overlay.onclick = closeSidebar;

    const btnPago = document.getElementById("btnPagoRapido");
    if (btnPago) btnPago.onclick = () => { closeSidebar(); abrirModalPago(); };
    const btnTurno = document.getElementById("btnTurnoRapido");
    if (btnTurno) btnTurno.onclick = () => { closeSidebar(); abrirModalTurno(); };
    const btnAdel = document.getElementById("btnAdelantoRapido");
    if (btnAdel) btnAdel.onclick = () => { closeSidebar(); abrirModalAdelantos(); };
    const btnHsx = document.getElementById("btnHsExtraRapido");
    if (btnHsx) btnHsx.onclick = () => { closeSidebar(); abrirHorasExtra(); };
    const modalBack = document.getElementById("modalPago");
    if (modalBack) modalBack.onclick = (e) => { if (e.target === modalBack) cerrarModalPago(); };
  }
  function closeSidebar() {
    const sb = document.getElementById("sidebar"), ov = document.getElementById("overlay");
    if (sb) sb.classList.remove("open"); if (ov) ov.classList.remove("show");
  }

  async function start() {
    initNav();
    try {
      await cargar();
    } catch (e) {
      content().innerHTML = `<div class="empty-state" style="text-align:left">
        <b>No se pudieron cargar los datos.</b> Tus datos NO se borraron: la app no pudo leerlos.
        <div style="margin-top:10px;font-size:12px;color:var(--c-text-2)">Detalle del servidor:</div>
        <div class="mono" style="margin-top:4px;padding:10px 12px;background:var(--c-bg);border:1px solid var(--c-border);border-radius:8px;font-size:12px;white-space:pre-wrap">${esc(e.message)}</div>
        <div style="margin-top:12px;font-size:12px;color:var(--c-text-2)">Recargá la página. Si sigue, avisale a quien mantiene el ERP con este detalle.</div>
      </div>`;
      return;
    }
    aplicarPermisosMenu();
    render();
  }

  if (document.getElementById("content")) start();
})();
