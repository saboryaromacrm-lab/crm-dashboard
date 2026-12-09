/* ============================================================
   REGISTROS — locales, francos, reemplazos y vacaciones.

   Un solo módulo para las dos puertas:
     · la app de sueldos
     · la planilla de la encargada
   Habla únicamente con api_registros.php, que nunca devuelve plata:
   días, horarios y horas.

   Reglas (las mismas que valida el servidor):
     · cada empleado tiene UN local, con fecha de cambio
     · puede cubrir en otro local (eso es el reemplazo)
     · los francos son el MISMO dato que la planilla de asistencia
     · no se puede pasar del cupo de francos del mes de su ficha
     · al que cubre se le suman las horas como EXTRA (las del turno del
       que falta, corregibles)
     · vacaciones: un reemplazo para todo el período, cambiable por día
   ============================================================ */
(function () {
  "use strict";
  const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
  const DSEM = ["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"];
  const TIPOS_FRANCO = ["mensual", "semanal", "porhora"];
  const TIPOS_CUBRE = ["mensual", "semanal", "porhora", "refuerzo"];
  const ERRORES = {
    cupo_francos: "No le quedan francos este mes: ya usó el cupo de su ficha y sus francos a favor.",
    franco_domingo: "El domingo no hay obligación: no hace falta franco.",
    de_vacaciones: "Ese día está de vacaciones.",
    cubre_ese_dia: "Ese día cubre a otra persona. Cambiá ese reemplazo primero.",
    tipo_sin_francos: "Este tipo de acuerdo no tiene francos.",
    tipo_sin_vacaciones: "Este tipo de acuerdo no tiene vacaciones.",
    no_falta_ese_dia: "Ese día no tiene franco ni vacaciones: no hay a quién reemplazar.",
    no_falta_ese_turno: "Ese turno no es franco.",
    reemplazo_de_franco: "El reemplazo elegido tiene franco ese día.",
    reemplazo_de_vacaciones: "El reemplazo elegido está de vacaciones ese día.",
    reemplazo_inactivo: "El reemplazo elegido no trabaja más ese día.",
    tipo_no_reemplaza: "Ese empleado no puede cubrir turnos (libre o servicio).",
    mismo_empleado: "No se puede reemplazar a sí mismo.",
    ya_cubre: "El reemplazo elegido ya cubre a otra persona en ese turno.",
    empleado_inexistente: "Ese empleado ya no existe.",
    se_pisa: "Se pisa con otras vacaciones ya cargadas.",
    demasiados_dias: "Son más de 60 días: revisá las fechas.",
    hasta_antes: "La fecha hasta es anterior a desde.",
    cubre_en_esos_dias: "En esos días cubre a otra persona: cambiá esos reemplazos primero.",
    feriado_trabajado_en_esos_dias: "En esos días tiene un feriado marcado como trabajado: sacalo primero en Feriados.",
    local_repetido: "Ya hay un local con ese nombre.",
    solo_dueno: "Solo el dueño puede crear o cambiar locales.",
    empleado_inactivo: "Ese día ya no trabaja (está dado de baja).",
    horas_invalidas: "Las horas tienen que estar entre 0 y 24.",
    nombre_vacio: "Poné el nombre del local.",
    fecha_invalida: "Revisá la fecha.",
    franja_invalida: "Ese turno no existe en su horario.",
    rango_largo: "El período es demasiado largo.",
    sin_permiso: "No tenés permiso para hacer eso.",
    vacacion_inexistente: "Esas vacaciones ya no existen.",
    periodo_invalido: "Ese período no tiene sentido para esas fechas.",
    no_trabaja_ese_dia: "Ese día de la semana no trabaja: no hace falta franco.",
    datos_invalidos: "Revisá los datos.",
  };
  const msgErr = (r) => (r && (ERRORES[r.error] || r.detalle || r.error)) || "sin respuesta del servidor";

  /* ---------- fechas ---------- */
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dOf = (fi) => new Date(fi + "T00:00:00");
  const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const lunesDe = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const w = x.getDay(); x.setDate(x.getDate() + (w === 0 ? -6 : 1 - w)); return x; };
  const fmtDM = (fi) => `${fi.slice(8, 10)}/${fi.slice(5, 7)}`;
  const fmtH = (n) => String(Math.round((+n || 0) * 100) / 100).replace(".", ",");
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  const horasEntre = (d, h) => {
    if (!/^\d{2}:\d{2}$/.test(d || "") || !/^\d{2}:\d{2}$/.test(h || "")) return 0;
    let m = (+h.slice(0, 2) * 60 + +h.slice(3)) - (+d.slice(0, 2) * 60 + +d.slice(3));
    if (m < 0) m += 1440;
    return Math.round(m / 60 * 100) / 100;
  };
  const HOY = new Date();

  /* ---------- estado (sobrevive a re-montar la pantalla) ---------- */
  const st = {
    pestana: "francos", vista: "sem", ancla: new Date(HOY.getFullYear(), HOY.getMonth(), HOY.getDate()),
    local: "todos", d: null, vacs: null, cargando: false, fechaLocales: iso(HOY), verMovs: false, separar: {},
    grande: false, zoom: 100,   // pantalla grande: sin el menú de la izquierda y con zoom propio
  };
  try { const g = JSON.parse(localStorage.getItem("registrosUI") || "{}"); if (g.vista) st.vista = g.vista; if (g.local) st.local = g.local; if (g.pestana) st.pestana = g.pestana; st.grande = !!g.grande; if (g.zoom >= 60 && g.zoom <= 200) st.zoom = g.zoom; } catch (e) { /* sin storage */ }
  const recordar = () => { try { localStorage.setItem("registrosUI", JSON.stringify({ vista: st.vista, local: st.local, pestana: st.pestana, grande: st.grande, zoom: st.zoom })); } catch (e) { /* sin storage */ } };

  let root = null, opts = {};
  // Permiso de solo ver: se mira todo, no se cambia nada (el servidor igual lo controla)
  const soloVer = () => !!opts.soloVer || !!(st.d && st.d.puedeEditar === false);

  async function api(accion, body, query) {
    const qs = Object.entries(query || {}).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join("");
    try {
      const res = await fetch(`api_registros.php?accion=${accion}${qs}`, body
        ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
      if (res.status === 401) { location.reload(); return null; }
      return await res.json();
    } catch (e) { return null; }
  }
  function toast(msg, err) {
    if (opts.toast) return opts.toast(msg, err);
    const t = document.getElementById("toast");
    if (!t) { alert(msg); return; }
    t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.className = "toast", 2600);
  }

  /* ---------- período visible ---------- */
  function periodo() {
    if (st.vista === "mes") {
      const a = st.ancla.getFullYear(), m = st.ancla.getMonth();
      const dias = []; for (let i = 1; i <= new Date(a, m + 1, 0).getDate(); i++) dias.push(new Date(a, m, i));
      return { desde: iso(dias[0]), hasta: iso(dias[dias.length - 1]), dias, label: `${MESES[m]} ${a}` };
    }
    const l = lunesDe(st.ancla), dias = []; for (let i = 0; i < 7; i++) dias.push(addD(l, i));
    return { desde: iso(dias[0]), hasta: iso(dias[6]), dias, label: `Semana del ${fmtDM(iso(dias[0]))} al ${fmtDM(iso(dias[6]))}` };
  }

  async function cargar() {
    st.cargando = true;
    const p = periodo();
    const d = await api("datos", null, { desde: p.desde, hasta: p.hasta });
    st.cargando = false;
    if (!d || d.error) { root.querySelector(".rg-cuerpo").innerHTML = `<div class="empty-state">No se pudieron leer los registros: ${esc(msgErr(d))}</div>`; return; }
    st.d = d;
    if (st.local !== "todos" && st.local !== "sin" && !d.locales.some(l => String(l.id) === String(st.local))) st.local = "todos";
    if (st.pestana === "vacaciones") await cargarVacs();
    if (st.pestana === "extras") await cargarExtras();
    pintar();
  }
  async function cargarExtras() {
    const p = periodo();
    const r = await api("extras", null, { desde: p.desde, hasta: p.hasta });
    st.extras = r && r.items ? r.items : null;
    st.extrasErr = st.extras ? "" : msgErr(r);
  }
  async function cargarVacs() {
    const r = await api("vacaciones");
    st.vacs = r && r.vacaciones ? r.vacaciones : [];
    st.vsaldos = r && r.saldos && typeof r.saldos === "object" ? r.saldos : {};
  }
  /* TOPE de vacaciones (lo pone la ficha): le corresponden / ya tiene cargados */
  const temporadaDe = (fi) => { const y = +fi.slice(0, 4); return +fi.slice(5, 7) <= 4 ? y - 1 : y; };
  const diasCorr = (d, h) => (d && h && h >= d) ? Math.round((dOf(h) - dOf(d)) / 864e5) + 1 : 0;
  const saldoVac = (empId, per) => { const s = (st.vsaldos || {})[`${empId}|${per}`] || {}; return { corr: s.corr == null ? null : +s.corr, tomados: +s.tomados || 0 }; };
  // Después de guardar algo: se recarga, y la app de sueldos recalcula sus horas extra
  async function refrescar() {
    await cargar();
    if (opts.alCambiar) { try { await opts.alCambiar(); } catch (e) { /* la app recarga sola */ } }
  }

  /* ---------- lectura de los datos ---------- */
  const emps = () => st.d ? st.d.empleados : [];
  const empById = (id) => emps().find(e => e.id === +id);
  const localNombre = (id) => { const l = st.d && st.d.locales.find(x => x.id === +id); return l ? l.nombre : "Sin local"; };
  function localDe(empId, fi) {
    const h = (st.d.empLocal || {})[empId] || [];
    let v = 0; for (const x of h) { if (x.desde <= fi) v = +x.localId || 0; else break; }
    return v;
  }
  const francosDia = (empId, fi) => [...new Set(((st.d.francos || {})[empId] || []).filter(k => k.startsWith(fi + "|")).map(k => +k.split("|")[1]))].sort();
  const vacDe = (empId, fi) => (st.d.vacaciones || []).find(v => v.empId === +empId && v.desde <= fi && v.hasta >= fi) || null;
  const reempDe = (ausId, fi) => (st.d.reemplazos || []).filter(r => r.ausenteId === +ausId && r.fecha === fi);
  const cubreDe = (repId, fi) => (st.d.reemplazos || []).filter(r => r.reemplazoId === +repId && r.fecha === fi);
  const cerrado = (fi) => (st.d.cerrados || []).includes(`${+fi.slice(0, 4)}-${+fi.slice(5, 7) - 1}`);
  const vigente = (e, fi) => (e.activo || (e.fechaCierre && fi <= e.fechaCierre)) && (!e.ingreso || fi >= e.ingreso);
  const horasDe = (e, fr) => fr === 1 ? horasEntre(e.t1d, e.t1h) : fr === 2 ? (e.franjas === 2 ? horasEntre(e.t2d, e.t2h) : 0) : Math.round((horasEntre(e.t1d, e.t1h) + (e.franjas === 2 ? horasEntre(e.t2d, e.t2h) : 0)) * 100) / 100;
  // ¿Trabaja ese día de la semana? (días por semana desde el lunes; el domingo nunca)
  const diaLaboral = (e, d) => { const w = d.getDay(); if (w === 0) return false; const n = e.diasSemana >= 1 && e.diasSemana <= 6 ? e.diasSemana : 6; return w <= n; };
  /* FRANCOS POR FERIADO trabajado: cada franco puesto dice de qué feriado sale
     (francosFer) y no gasta el cupo del mes de la ficha. comp = lo que dio cada
     feriado y lo que queda, que calcula el servidor. */
  /* LA UNIDAD: 1 franco = 1 turno (medio día, 4,5 hs); un día entero = 2 francos.
     Quien trabaja de corrido (un solo turno) gasta 2 por día. */
  const frPorTurno = (e) => 2 / (e.franjas || 1);
  const frTxt = (n) => `${fmtH(n)} franco${n === 1 ? "" : "s"}`;
  const FRANCO_INFO = `<div class="banner-franco">🌴 <b>1 franco = 1 turno</b> (medio día · <b>4,5 hs</b>) · <b>2 francos = un día entero</b> libre</div>`;
  const ferIdDe = (empId, fi, fr) => +(((st.d.francosFer || {})[empId] || {})[`${fi}|${fr}`] || 0);
  const ferCreds = (empId) => (st.d.comp || {})[empId] || [];
  const ferNombre = (empId, fid) => { const c = ferCreds(empId).find(x => +x.id === +fid); return c ? `${c.nombre} ${fmtDM(c.fecha)}` : "un feriado trabajado"; };
  // Turnos (franjas) que todavía puede cubrir con feriados trabajados ANTES de ese día
  const ferLibres = (e, fi) => ferCreds(e.id).filter(c => c.fecha < fi).reduce((t, c) => t + Math.floor(+c.queda / frPorTurno(e) + 1e-9), 0);
  const ferQueda = (empId) => Math.round(ferCreds(empId).reduce((t, c) => t + +c.queda, 0) * 100) / 100;
  // Cupo del mes de su ficha: lo gastan solo los francos comunes
  function cupoMes(e, anio, mes) {
    const pref = `${anio}-${pad(mes + 1)}-`, v = frPorTurno(e);
    const ks = ((st.d.francos || {})[e.id] || []).filter(k => k.startsWith(pref));
    const nFer = ks.filter(k => { const [f, fr] = k.split("|"); return ferIdDe(e.id, f, +fr); }).length;
    return { usado: Math.round((ks.length - nFer) * v * 100) / 100, cupo: +e.cupo || 0, porFer: Math.round(nFer * v * 100) / 100, favor: ferQueda(e.id) };
  }
  const ferDe = (fi) => (st.d.feriados || {})[fi] || null;
  // Estado del franco de un día: null (trabaja), 0 (día entero), 1 o 2 (medio día)
  function francoEstado(e, fi) {
    const f = francosDia(e.id, fi);
    if (!f.length) return null;
    return f.length >= (e.franjas || 1) ? 0 : f[0];
  }

  /* ============================================================
     PINTAR
     ============================================================ */
  function pintar() {
    if (!root) return;
    const d = st.d;
    const tabs = [["francos", "🌴 Francos y reemplazos"], ["vacaciones", "🏖 Vacaciones"], ["extras", "⏱ Extras"], ["locales", "🏬 Locales"]];
    document.body.classList.toggle("rg-grande", st.grande);
    root.style.zoom = st.grande && st.zoom !== 100 ? st.zoom / 100 : "";
    let h = `<div class="rg">
      <div class="rg-tabs">${tabs.map(([k, l]) => `<button type="button" class="rg-tab${st.pestana === k ? " sel" : ""}" data-rgtab="${k}">${l}</button>`).join("")}
        <div class="rg-vista">${st.grande ? `<div class="rg-zoom" title="Zoom de esta pantalla">
          <button type="button" data-rgzoom="-10" aria-label="Achicar"${st.zoom <= 60 ? " disabled" : ""}>−</button><button type="button" data-rgzoom="0" title="Volver a 100%">${st.zoom}%</button><button type="button" data-rgzoom="10" aria-label="Agrandar"${st.zoom >= 200 ? " disabled" : ""}>+</button></div>` : ""}
          <button type="button" class="rg-tab" data-rggrande>${st.grande ? "✕ Salir de pantalla grande" : "⛶ Pantalla grande"}</button></div></div>`;
    if (!d) { root.innerHTML = h + `<div class="rg-cuerpo"><div class="loader">Cargando…</div></div></div>`; return; }
    h += `<div class="rg-cuerpo">`;
    if (st.pestana === "francos") h += francosHTML();
    else if (st.pestana === "vacaciones") h += vacacionesHTML();
    else if (st.pestana === "extras") h += extrasHTML();
    else h += localesHTML();
    h += `</div></div>`;
    const sc = root.querySelector(".rg-scroll");
    const sx = sc ? sc.scrollLeft : 0;
    root.innerHTML = h;
    const sc2 = root.querySelector(".rg-scroll"); if (sc2) sc2.scrollLeft = sx;
  }

  // Semana / Mes y ◀ período ▶ Hoy (Francos y Extras)
  const periodoBarHTML = (p) => `<div class="rg-toggle"><button type="button" data-rgvista="sem" class="${st.vista === "sem" ? "sel" : ""}">Semana</button><button type="button" data-rgvista="mes" class="${st.vista === "mes" ? "sel" : ""}">Mes</button></div>
      <div class="rg-nav"><button type="button" class="nav-btn" data-rgmover="-1" aria-label="Anterior">◀</button>
        <b class="rg-per">${p.label}</b><button type="button" class="nav-btn" data-rgmover="1" aria-label="Siguiente">▶</button>
        <button type="button" class="btn-sec" data-rghoy>Hoy</button></div>`;

  /* ---------- pestaña EXTRAS: las horas de más de cada uno, con su origen ---------- */
  function extrasHTML() {
    const p = periodo();
    let h = `<div class="rg-bar">${periodoBarHTML(p)}</div>`;
    if (!st.extras) return h + (st.extrasErr ? `<div class="banner-warn">No se pudieron leer: ${esc(st.extrasErr)}</div>` : `<div class="loader">Cargando…</div>`);
    const porEmp = new Map();
    for (const x of st.extras) { if (!porEmp.has(x.empId)) porEmp.set(x.empId, { nombre: x.nombre, cargo: x.cargo, l: [] }); porEmp.get(x.empId).l.push(x); }
    const esExtra = (x) => x.tipo !== "feriado";
    const sumH = (l) => Math.round(l.reduce((t, x) => t + x.horas, 0) * 100) / 100;
    const totTxt = (l) => {
      // Feriados: se pagan doble todas sus horas (cobra doble) o las elegidas (franco y pago); el franco, con franco o franco y pago
      const fer = l.filter(x => x.tipo === "feriado");
      const ex = sumH(l.filter(esExtra)), fp = sumH(fer.map(x => ({ horas: x.modo === "pago" ? x.horas : x.modo === "ambos" ? x.horasPago || 0 : 0 })));
      const ff = Math.round(fer.filter(x => x.modo !== "pago").reduce((t, x) => t + x.francos, 0) * 100) / 100;
      return [ex ? `<b>${fmtH(ex)} hs extra</b>` : "", fp ? `<b>${fmtH(fp)} hs de feriado</b> (se pagan doble)` : "", ff ? `${frTxt(ff)} a favor por feriado` : ""].filter(Boolean).join(" · ") || "—";
    };
    const diaTxt = (fi) => `${DSEM[dOf(fi).getDay()]} ${fmtDM(fi)}`;
    const fila = (x) => {
      const [fec, que, det, hs] =
          x.tipo === "registrada" ? [diaTxt(x.fecha), "Hora extra", x.nota ? esc(x.nota) : `<span class="mut">sin observación</span>`, `${fmtH(x.horas)} hs`]
        : x.tipo === "reemplazo" ? [diaTxt(x.fecha), "Reemplazo", `Cubrió a <b>${esc(x.ausente)}</b> (${x.motivo === "vacaciones" ? "de vacaciones" : "de franco"})`, `${fmtH(x.horas)} hs`]
        : x.tipo === "feriado" ? [diaTxt(x.fecha), "Feriado trabajado", `<b>${esc(x.feriado)}</b> · ${x.modo === "franco" ? `a cambio de ${frTxt(x.francos)}, no se paga` : x.modo === "ambos" ? `${frTxt(x.francos)} y se le pagan doble ${fmtH(x.horasPago || 0)} hs` : "se paga doble"}`, x.horas ? `${fmtH(x.horas)} hs` : "—"]
        : x.tipo === "casilla" ? ["Todo el mes", "Hora extra", `<span class="mut">escritas en la casilla Hs extra de la Liq. mensual (también las que vienen de la planilla)</span>`, `${fmtH(x.horas)} hs`]
        : [`Semana del ${fmtDM(x.fecha)}`, "Hora extra", `<span class="mut">escritas en la casilla Hs extra de la Liq. semanal</span>`, `${fmtH(x.horas)} hs`];
      return `<tr class="rg-ex-${x.tipo === "feriado" ? "fer" : "hx"}"><td class="rg-ex-f">${fec}</td><td class="rg-ex-q">${que}</td><td>${det}</td><td class="r rg-ex-h">${hs}</td></tr>`;
    };
    const lista = [...porEmp.values()].sort((a, z) => a.nombre.localeCompare(z.nombre, "es"));
    if (!lista.length) return h + `<div class="empty-state">Nadie tiene horas extra, reemplazos ni feriados trabajados en ${p.label.toLowerCase().startsWith("semana") ? "esta semana" : p.label}.</div>`;
    h += `<div class="rg-ex-res">${lista.length} persona${lista.length === 1 ? "" : "s"} · ${totTxt(st.extras)}</div>`;
    for (const e of lista) {
      e.l.sort((a, z) => (a.fecha || "9") < (z.fecha || "9") ? -1 : (a.fecha || "9") > (z.fecha || "9") ? 1 : 0);
      h += `<div class="rg-ex"><div class="rg-ex-cab"><span><b>${esc(e.nombre)}</b>${e.cargo ? ` <span class="mut">${esc(e.cargo)}</span>` : ""}</span><span>${totTxt(e.l)}</span></div>
        <div class="tbl-wrap"><table class="tbl rg-ex-t"><tbody>${e.l.map(fila).join("")}</tbody></table></div></div>`;
    }
    return h + `<p class="mut rg-ex-nota">Solo horas: cuánto se paga lo calcula la liquidación del período, con el valor hora de cada uno.${st.vista === "sem" ? " Lo escrito en la casilla Hs extra de la Liq. mensual no tiene fecha: se ve en la vista Mes." : ""}</p>`;
  }

  /* ---------- pestaña FRANCOS Y REEMPLAZOS ---------- */
  function localesVisibles() { return st.d.locales.filter(l => l.activo); }
  function francosHTML() {
    const p = periodo();
    const locs = localesVisibles();
    const sel = st.local;
    let h = `<div class="rg-bar">
      <label class="rg-lbl">Local <select data-rglocal>
        <option value="todos"${sel === "todos" ? " selected" : ""}>Todos los locales</option>
        ${locs.map(l => `<option value="${l.id}"${String(sel) === String(l.id) ? " selected" : ""}>${esc(l.nombre)}</option>`).join("")}
        <option value="sin"${sel === "sin" ? " selected" : ""}>Sin local asignado</option>
      </select></label>
      ${periodoBarHTML(p)}
      ${soloVer() ? "" : `<button type="button" class="btn-primary rg-fmes-btn" data-rgfmes title="Cargar todos los francos del mes de una persona, de una vez">🌴 Cargar francos del mes</button>`}
    </div>
    ${soloVer() ? `<div class="banner-cerrado" style="margin-bottom:10px">👁 Tenés Registros solo para ver: podés mirar todo, pero no cambiar nada.</div>` : ""}
    ${FRANCO_INFO}
    <div class="rg-ley"><span>🌴 día entero (2 francos)</span><span>½🌴 un turno (1 franco)</span><span>🌴★ por feriado trabajado</span><span>🏖 vacaciones</span><span class="rg-ley-c">↪ cubre a alguien</span><span class="rg-ley-s">sin cubrir</span><span class="mut">Tocá un casillero para marcar un franco o elegir quién cubre.</span></div>`;
    if (!locs.length && sel === "todos") h += `<div class="banner-warn">Todavía no hay locales cargados. ${st.d.esDueno ? "Crealos en la pestaña <b>🏬 Locales</b> y asigná a cada empleado." : "Pedile al dueño que los cree."} Mientras tanto se ve a todos juntos.</div>`;

    // Grupos: por local (o uno solo si se eligió un local)
    const grupos = [];
    if (sel === "todos") { for (const l of locs) grupos.push({ id: l.id, nombre: l.nombre }); grupos.push({ id: 0, nombre: "Sin local asignado" }); }
    else grupos.push({ id: sel === "sin" ? 0 : +sel, nombre: sel === "sin" ? "Sin local asignado" : localNombre(sel) });

    const mes = st.vista === "mes";
    let tabla = `<div class="rg-scroll"><table class="rg-grid${mes ? " rg-mes" : ""}"><thead><tr><th class="rg-nom"></th>${p.dias.map(d => {
      const fi = iso(d), fer = ferDe(fi);
      return `<th class="${fi === iso(HOY) ? "hoy" : ""}${d.getDay() === 0 ? " dom" : ""}${fer && fer.tipo === "feriado" ? " fer" : ""}"${fer ? ` title="${esc(fer.nombre)}${fer.tipo === "feriado" ? " (feriado)" : " (no laborable)"}"` : ""}>${mes ? DSEM[d.getDay()].slice(0, 1) : DSEM[d.getDay()]}<br>${mes ? d.getDate() : fmtDM(fi)}${fer && fer.tipo === "feriado" ? " 🎉" : ""}</th>`; }).join("")}</tr></thead><tbody>`;
    let hayFilas = false;
    for (const g of grupos) {
      // Miembros: los que están en ese local algún día del período
      const miembros = emps().filter(e => p.dias.some(d => localDe(e.id, iso(d)) === g.id && vigente(e, iso(d))));
      // Visitantes: de otro local, que cubren a alguien de este local algún día
      const idsM = new Set(miembros.map(e => e.id));
      const visit = emps().filter(e => !idsM.has(e.id) && p.dias.some(d => cubreDe(e.id, iso(d)).some(r => localDe(r.ausenteId, iso(d)) === g.id)));
      if (!miembros.length && !visit.length) continue;
      hayFilas = true;
      if (grupos.length > 1) tabla += `<tr class="rg-sep"><td colspan="${p.dias.length + 1}">${esc(g.nombre)}</td></tr>`;
      for (const e of miembros) tabla += filaHTML(e, p, g.id, false);
      for (const e of visit) tabla += filaHTML(e, p, g.id, true);
      // Cuántos trabajan ese día en el local (los del local que no faltan + los que vienen a cubrir)
      tabla += `<tr class="rg-tot"><td class="rg-nom">Trabajan</td>${p.dias.map(d => {
        const fi = iso(d);
        if (d.getDay() === 0) return `<td class="dom"></td>`;
        let n = 0;
        for (const e of miembros) if (localDe(e.id, fi) === g.id && vigente(e, fi) && diaLaboral(e, d) && !vacDe(e.id, fi) && francoEstado(e, fi) !== 0 && !cubreFuera(e, fi, g.id)) n++;
        for (const e of emps()) if (cubreDe(e.id, fi).some(r => localDe(r.ausenteId, fi) === g.id) && localDe(e.id, fi) !== g.id) n++;
        return `<td>${n}</td>`;
      }).join("")}</tr>`;
    }
    tabla += `</tbody></table></div>`;
    if (!hayFilas) return h + `<div class="empty-state">${sel === "sin" ? "Todos tienen local asignado ✔" : "No hay empleados en este local en este período."}</div>`;
    return h + tabla;
  }
  // ¿Ese día está cubriendo en OTRO local (no en el suyo)?
  const cubreFuera = (e, fi, gid) => cubreDe(e.id, fi).some(r => localDe(r.ausenteId, fi) !== gid);

  function filaHTML(e, p, gid, visitante) {
    const mes = st.vista === "mes";
    const mc = { a: p.dias[0].getFullYear(), m: p.dias[0].getMonth() };
    const cp0 = TIPOS_FRANCO.includes(e.tipo) ? cupoMes(e, mc.a, mc.m) : null;
    const cp = cp0 && (cp0.cupo > 0 || cp0.porFer > 0 || cp0.favor > 0) ? cp0 : null;
    let h = `<tr class="${visitante ? "rg-visita" : ""}"><td class="rg-nom"><div class="rg-n">${esc(e.nombre)}</div>
      <div class="rg-sub">${visitante ? `viene a cubrir · de ${esc(localNombre(localDe(e.id, p.desde)))}` : esc(e.cargo || "")}${
        cp ? ` <span class="rg-cupo${cp.cupo > 0 && cp.usado >= cp.cupo ? " lleno" : ""}" title="Francos de ${MESES[mc.m]}: ${fmtH(cp.usado)} de los ${fmtH(cp.cupo)} de su ficha${cp.porFer ? ` + ${fmtH(cp.porFer)} por feriados trabajados (★)` : ""}${cp.favor ? `. Por feriados le queda${cp.favor > 1 ? "n" : ""} ${fmtH(cp.favor)} sin poner` : ""}">🌴 ${fmtH(cp.usado)}/${fmtH(cp.cupo)}${cp.porFer ? ` +${fmtH(cp.porFer)}★` : ""}</span>` : ""}</div></td>`;
    for (const d of p.dias) h += celdaHTML(e, d, gid, visitante, mes);
    return h + `</tr>`;
  }

  function celdaHTML(e, d, gid, visitante, mes) {
    const fi = iso(d);
    const cls = ["rg-c"]; if (fi === iso(HOY)) cls.push("hoy");
    const data = `data-rgcel="${e.id}|${fi}"`;
    if (!vigente(e, fi)) return `<td class="rg-c off" title="No trabaja en esa fecha">—</td>`;
    const cubre = cubreDe(e.id, fi);
    if (visitante) {
      const aca = cubre.filter(r => localDe(r.ausenteId, fi) === gid);
      if (!aca.length) return `<td class="rg-c off"></td>`;
      return `<td class="${cls.join(" ")} cubre" ${data}>${aca.map(r => `<span class="rg-cub">↪ ${mes ? "" : esc(nombreCorto(r.ausenteId))}</span>`).join("")}</td>`;
    }
    if (localDe(e.id, fi) !== gid) return `<td class="rg-c off" title="Ese día está en ${esc(localNombre(localDe(e.id, fi)))}">${mes ? "·" : "otro local"}</td>`;
    if (d.getDay() === 0) return `<td class="rg-c dom"></td>`;
    const vac = vacDe(e.id, fi);
    if (vac) {
      if (!diaLaboral(e, d)) return `<td class="${cls.join(" ")} vac" ${data} title="Vacaciones">🏖</td>`;
      const r = reempDe(e.id, fi)[0];
      const quien = r && r.reemplazoId ? empById(r.reemplazoId) : null;
      cls.push("vac"); if (!quien) cls.push("sincubrir");
      return `<td class="${cls.join(" ")}" ${data} title="Vacaciones${quien ? ` · lo cubre ${esc(quien.nombre)} (${fmtH(r.horas)} hs)` : " · sin cubrir"}">🏖${mes ? "" : `<span class="rg-q">${quien ? "↪ " + esc(nombreCorto(quien.id)) : "sin cubrir"}</span>`}</td>`;
    }
    const fe = francoEstado(e, fi);
    if (fe !== null) {
      const rs = reempDe(e.id, fi).filter(r => r.reemplazoId);
      cls.push("fr"); if (!rs.length) cls.push("sincubrir");
      const fid = francosDia(e.id, fi).map(fr => ferIdDe(e.id, fi, fr)).find(Boolean) || 0;   // ¿sale de un feriado trabajado?
      if (fid) cls.push("frfer");
      const queTxt = (fe === 0 ? "Franco" : fe === 1 ? "Franco mañana" : "Franco tarde") + (fid ? ` por feriado trabajado (${ferNombre(e.id, fid)})` : "");
      const quien = rs.map(r => `${empById(r.reemplazoId) ? empById(r.reemplazoId).nombre : "—"}${r.franja ? (r.franja === 1 ? " (mañana)" : " (tarde)") : ""}`).join(", ");
      return `<td class="${cls.join(" ")}" ${data} title="${esc(queTxt)}${quien ? " · lo cubre " + esc(quien) : " · sin cubrir"}">${fe === 0 ? "🌴" : "½🌴"}${fid ? "<sup class=\"rg-star\">★</sup>" : ""}${mes ? "" : `<span class="rg-q">${rs.length ? "↪ " + esc(rs.map(r => nombreCorto(r.reemplazoId)).join(", ")) : "sin cubrir"}</span>`}</td>`;
    }
    if (cubre.length) {
      cls.push("cubre");
      return `<td class="${cls.join(" ")}" ${data} title="Cubre a ${esc(cubre.map(r => (empById(r.ausenteId) || {}).nombre || "—").join(", "))}">${mes ? "↪" : `<span class="rg-cub">↪ ${esc(cubre.map(r => nombreCorto(r.ausenteId)).join(", "))}</span>`}</td>`;
    }
    if (!diaLaboral(e, d)) return `<td class="${cls.join(" ")} libre" ${data} title="No trabaja ese día de la semana">${mes ? "" : "<span class=\"mut\">no trabaja</span>"}</td>`;
    const corto = (x) => x.replace(/:00$/, "");
    const hor = e.t1d && e.t1h ? `${corto(e.t1d)}–${corto(e.t1h)}${e.franjas === 2 ? ` · ${corto(e.t2d)}–${corto(e.t2h)}` : ""}` : "trabaja";
    return `<td class="${cls.join(" ")}" ${data}>${mes ? "" : `<span class="rg-trab">${esc(hor)}</span>`}</td>`;
  }
  const nombreCorto = (id) => { const e = empById(id); return e ? e.nombre.split(" ")[0] : "—"; };

  /* ---------- MODAL de un día de un empleado ---------- */
  function abrirDia(empId, fi) {
    const e = empById(empId);
    if (!e) return;
    const d = dOf(fi);
    const vac = vacDe(e.id, fi);
    const fe = francoEstado(e, fi);
    const cubre = cubreDe(e.id, fi);
    const bloqueado = cerrado(fi) || soloVer();
    const cp = cupoMes(e, d.getFullYear(), d.getMonth());
    let h = `<h4>${esc(e.nombre)} — ${DSEM[d.getDay()]} ${fmtDM(fi)}</h4>
      <p class="hist-ayuda" style="margin:0 0 12px">${esc(localNombre(localDe(e.id, fi)))}${e.t1d ? ` · horario ${esc(e.t1d)}–${esc(e.t1h)}${e.franjas === 2 ? ` y ${esc(e.t2d)}–${esc(e.t2h)}` : ""}` : " · sin horario en la ficha"}</p>`;
    if (soloVer()) h += `<div class="banner-cerrado">👁 Tenés Registros solo para ver.</div>`;
    else if (bloqueado) h += `<div class="banner-cerrado">🔒 Ese mes está cerrado: no se puede cambiar.</div>`;
    if (cubre.length) h += `<div class="rg-info">↪ Ese día <b>cubre a ${esc(cubre.map(r => `${(empById(r.ausenteId) || {}).nombre || "—"} (${fmtH(r.horas)} hs)`).join(", "))}</b>. Se le pagan como horas extra.</div>`;

    if (vac) {
      h += `<div class="rg-info vac">🏖 <b>De vacaciones</b> del ${fmtDM(vac.desde)} al ${fmtDM(vac.hasta)}.</div>`;
      if (diaLaboral(e, d)) {
        const r = reempDe(e.id, fi)[0] || null;
        const delPeriodo = vac.reemplazoId ? empById(vac.reemplazoId) : null;
        h += reempFormHTML(e, fi, 0, r, bloqueado,
          `${delPeriodo ? `Reemplazo de todo el período: <b>${esc(delPeriodo.nombre)}</b>.` : "No hay reemplazo para todo el período (se elige en 🏖 Vacaciones)."}${r && r.manual ? " Este día se cambió a mano." : ""}`,
          r && r.manual && delPeriodo ? `<button type="button" class="btn-sec" data-rgrestaurar="${e.id}|${fi}">Volver a ${esc(delPeriodo.nombre)}</button>` : "");
      } else h += `<p class="mut">Ese día de la semana no trabaja: no hace falta reemplazo.</p>`;
    } else if (TIPOS_FRANCO.includes(e.tipo) && d.getDay() !== 0 && !cubre.length) {
      // Franco: opciones según su horario y su cupo
      const valor = frPorTurno(e);                       // francos que gasta un turno
      // Las franjas de este día se pisan: no cuentan. Lo que no entra en la ficha lo cubre un feriado trabajado antes
      const comunesHoy = francosDia(e.id, fi).filter(fr => !ferIdDe(e.id, fi, fr)).length;
      const lugarFicha = Math.max(0, Math.floor((cp.cupo - (cp.usado - comunesHoy * valor)) / valor + 1e-9));
      const entra = (n) => n <= lugarFicha + ferLibres(e, fi);
      const fidHoy = francosDia(e.id, fi).map(fr => ferIdDe(e.id, fi, fr)).find(Boolean) || 0;
      const opc = [["no", "Trabaja", true]];
      opc.push(["0", "Franco el día entero (2 francos)", entra(e.franjas || 1)]);
      if (e.franjas === 2) { opc.push(["1", "Franco solo a la mañana (1 franco · 4,5 hs)", entra(1)]); opc.push(["2", "Franco solo a la tarde (1 franco · 4,5 hs)", entra(1)]); }
      const actual = fe === null ? "no" : String(fe);
      const libres = ferLibres(e, fi);
      h += `<div class="rg-sec"><div class="rg-sec-t">Franco <span class="rg-cupo${cp.cupo > 0 && cp.usado >= cp.cupo ? " lleno" : ""}">${MESES[d.getMonth()]}: lleva ${fmtH(cp.usado)} de ${fmtH(cp.cupo)} de su ficha${cp.porFer ? ` + ${fmtH(cp.porFer)} por feriados` : ""}</span></div>
        ${fidHoy ? `<div class="rg-info">🌴★ Este franco es <b>por feriado trabajado</b> (${esc(ferNombre(e.id, fidHoy))}): no gasta los de su ficha.</div>` : ""}
        ${FRANCO_INFO}
        ${libres ? `<p class="hist-ayuda" style="margin:0 0 8px">★ Por feriados trabajados antes de este día le queda${libres * valor > 1 ? "n" : ""} <b>${frTxt(libres * valor)}</b>: si se pasa de los de su ficha, sale de ahí.</p>` : ""}
        ${cp.cupo > 0 || libres ? "" : `<p class="mut" style="margin:0 0 8px">No tiene francos en su ficha (cupo 0). Se cargan en la ficha del empleado.</p>`}
        <div class="rg-opc">${opc.map(([v, l, ok]) => `<label class="${!ok && v !== actual ? "dis" : ""}"><input type="radio" name="rg_fr" value="${v}"${v === actual ? " checked" : ""}${(!ok && v !== actual) || bloqueado ? " disabled" : ""}> ${l}${!ok && v !== actual && v !== "no" ? " <span class=\"mut\">· no le alcanza el cupo</span>" : ""}</label>`).join("")}</div></div>`;
      if (fe !== null) {
        /* Un reemplazo por turno libre: el día entero, o la franja que tiene
           franco. Con horario cortado y día entero se puede cubrir mañana y
           tarde por separado (dos personas distintas). */
        const separado = fe === 0 && e.franjas === 2 && (st.separar[`${e.id}|${fi}`] || reempDe(e.id, fi).some(x => x.franja > 0));
        const unidades = fe === 0 ? (separado ? [1, 2] : [0]) : [fe];
        if (fe === 0 && e.franjas === 2 && !separado && !bloqueado)
          h += `<p style="margin:6px 0 0;font-size:12px"><button type="button" class="link-btn" data-rgseparar="${e.id}|${fi}">Cubrir mañana y tarde por separado</button></p>`;
        for (const u of unidades) {
          const r = reempDe(e.id, fi).find(x => x.franja === u || (u !== 0 && x.franja === 0)) || null;
          h += reempFormHTML(e, fi, u, r, bloqueado, "", "");
        }
      }
    } else if (!TIPOS_FRANCO.includes(e.tipo)) {
      h += `<p class="mut">${e.tipo === "refuerzo" ? "Es refuerzo: no tiene francos. Puede cubrir a otros." : "Este tipo de acuerdo no tiene francos."}</p>`;
    } else if (d.getDay() === 0) {
      h += `<p class="mut">Domingo: sin obligación, no hace falta franco.</p>`;
    }
    h += `<div class="modal-actions"><button type="button" class="btn-sec" data-rgcerrar style="margin-left:auto">Cerrar</button></div>`;
    modal(h, (card) => {
      card.querySelectorAll('input[name="rg_fr"]').forEach(inp => inp.onchange = () => cambiarFranco(e, fi, inp.value, fe));
      card.querySelectorAll("[data-rgguardarr]").forEach(b => b.onclick = () => guardarReemplazo(card, e, fi, +b.dataset.rgguardarr));
      card.querySelectorAll("[data-rgquitarr]").forEach(b => b.onclick = () => guardarReemplazo(card, e, fi, +b.dataset.rgquitarr, true));
      card.querySelectorAll("[data-rgrestaurar]").forEach(b => b.onclick = async () => {
        const r = await api("reemplazo_restaurar", { empId: e.id, fecha: fi });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); return; }
        cerrarModal(); await refrescar(); toast("Vuelve al reemplazo del período.");
      });
      card.querySelectorAll("[data-rgrep]").forEach(sel => sel.onchange = () => {
        const u = sel.dataset.rgrep, hs = card.querySelector(`[data-rghs="${u}"]`);
        if (hs && !hs.dataset.tocado) hs.value = fmtH(horasDe(e, +u));
      });
      card.querySelectorAll("[data-rghs]").forEach(i => i.oninput = () => { i.dataset.tocado = "1"; });
      card.querySelectorAll("[data-rgseparar]").forEach(b => b.onclick = () => { st.separar[b.dataset.rgseparar] = true; abrirDia(e.id, fi); });
    });
  }

  // Formulario de reemplazo de un turno (u = 0 día entero, 1 mañana, 2 tarde)
  function reempFormHTML(e, fi, u, r, bloqueado, ayuda, extraBtn) {
    const cands = candidatos(e, fi);
    const actual = r ? r.reemplazoId : 0;
    // Si el que estaba ya no "puede" (ej. se le marcó franco después), igual se muestra para poder cambiarlo
    if (actual && !cands.some(c => c.e.id === actual) && empById(actual)) cands.unshift({ e: empById(actual), mismo: false, nota: "no está disponible ese día" });
    const hsDef = r ? r.horas : horasDe(e, u);
    const titulo = u === 0 ? "¿Quién lo cubre?" : u === 1 ? "¿Quién cubre la mañana?" : "¿Quién cubre la tarde?";
    const grupo = (mismo) => cands.filter(c => c.mismo === mismo).map(c =>
      `<option value="${c.e.id}"${c.e.id === actual ? " selected" : ""}>${esc(c.e.nombre)}${c.nota ? " · " + esc(c.nota) : ""}</option>`).join("");
    const g1 = grupo(true), g2 = grupo(false);
    return `<div class="rg-sec"><div class="rg-sec-t">${titulo}</div>
      ${ayuda ? `<p class="hist-ayuda" style="margin:0 0 8px">${ayuda}</p>` : ""}
      <div class="rg-rform">
        <select data-rgrep="${u}"${bloqueado ? " disabled" : ""}><option value="0">— Nadie (sin cubrir) —</option>
          ${g1 ? `<optgroup label="Del mismo local">${g1}</optgroup>` : ""}${g2 ? `<optgroup label="De otros locales">${g2}</optgroup>` : ""}</select>
        <label class="rg-hs">Horas <input type="text" inputmode="decimal" data-rghs="${u}" value="${hsDef ? fmtH(hsDef) : ""}" placeholder="${horasDe(e, u) ? "" : "ej. 8"}"${bloqueado ? " disabled" : ""}></label>
        <label class="rg-chk"><input type="checkbox" data-rgextra="${u}"${!r || r.extra ? " checked" : ""}${bloqueado ? " disabled" : ""}> Sumárselas como horas extra</label>
        <input type="text" data-rgnota="${u}" maxlength="160" placeholder="nota (opcional)" value="${esc(r ? r.nota : "")}"${bloqueado ? " disabled" : ""}>
      </div>
      ${horasDe(e, u) ? "" : `<p class="adel-neg" style="font-size:12px;margin:4px 0 0">No tiene horario en la ficha: poné las horas a mano.</p>`}
      ${bloqueado ? "" : `<div class="rg-acc"><button type="button" class="btn-primary" data-rgguardarr="${u}">Guardar reemplazo</button>${
        r && r.reemplazoId ? `<button type="button" class="btn-sec" data-rgquitarr="${u}">Quitar reemplazo</button>` : ""}${extraBtn || ""}</div>`}
    </div>`;
  }
  // Quiénes pueden cubrir: los que trabajen ese día y no estén de franco ni de vacaciones
  function candidatos(aus, fi) {
    const loc = localDe(aus.id, fi);
    return emps().filter(c => c.id !== aus.id && TIPOS_CUBRE.includes(c.tipo) && vigente(c, fi)
        && !vacDe(c.id, fi) && !francosDia(c.id, fi).length)
      .map(c => {
        const ya = cubreDe(c.id, fi).filter(r => r.ausenteId !== aus.id);
        return { e: c, mismo: loc && localDe(c.id, fi) === loc,
                 nota: [c.tipo === "refuerzo" ? "refuerzo" : "", ya.length ? `ya cubre a ${nombreCorto(ya[0].ausenteId)}` : "",
                        localDe(c.id, fi) !== loc ? localNombre(localDe(c.id, fi)) : ""].filter(Boolean).join(" · ") };
      })
      .sort((a, b) => (b.mismo - a.mismo) || a.e.nombre.localeCompare(b.e.nombre, "es"));
  }

  async function cambiarFranco(e, fi, valor, actual) {
    const quitar = async (fr) => api("franco", { empId: e.id, fecha: fi, franja: fr, on: 0 });
    const poner = async (fr) => api("franco", { empId: e.id, fecha: fi, franja: fr, on: 1 });
    const hay = reempDe(e.id, fi).some(r => r.reemplazoId);
    let r;
    if (valor === "no") {
      if (hay && !confirm(`Se quita el franco y también su reemplazo de ese día. ¿Seguir?`)) { abrirDia(e.id, fi); return; }
      r = await quitar(0);
    } else if (valor === "0") {
      r = await poner(0);                                // el servidor cuenta el cupo sin pisar lo de ese día
    } else {
      const fr = +valor, otra = fr === 1 ? 2 : 1;
      if (actual === 0 || actual === otra) {
        if (hay && !confirm(`Cambia el turno del franco: el reemplazo que tenía se borra. ¿Seguir?`)) { abrirDia(e.id, fi); return; }
        const q = await quitar(actual === 0 ? otra : otra);
        if (!q || !q.ok) { toast("NO se guardó: " + msgErr(q), true); return; }
        if (actual === otra) {
          r = await poner(fr);
          if (!r || !r.ok) await poner(otra);            // si no entra, vuelve como estaba
        } else r = q;
      } else r = await poner(fr);
    }
    if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); await refrescar(); abrirDia(e.id, fi); return; }
    await refrescar();
    toast(valor === "no" ? "Franco quitado: ese día trabaja."
      : r.porFeriado ? "Franco marcado. Ya usó los de su ficha: sale de un feriado trabajado (★). Ahora podés elegir quién lo cubre."
      : "Franco marcado. Ahora podés elegir quién lo cubre.");
    abrirDia(e.id, fi);
  }

  async function guardarReemplazo(card, e, fi, u, quitar) {
    const sel = card.querySelector(`[data-rgrep="${u}"]`);
    const rep = quitar ? 0 : +sel.value;
    const hsTxt = (card.querySelector(`[data-rghs="${u}"]`).value || "").trim().replace(",", ".");
    const horas = hsTxt === "" ? 0 : Number(hsTxt);
    if (rep && (!Number.isFinite(horas) || horas <= 0 || horas > 24)) { toast("Poné cuántas horas cubre (entre 0 y 24).", true); return; }
    const r = await api("reemplazo", { empId: e.id, fecha: fi, franja: u, reemplazoId: rep, horas: rep ? horas : 0,
      extra: card.querySelector(`[data-rgextra="${u}"]`).checked ? 1 : 0, nota: card.querySelector(`[data-rgnota="${u}"]`).value });
    if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); return; }
    cerrarModal();
    await refrescar();
    toast(rep ? `Listo: lo cubre ${empById(rep) ? empById(rep).nombre : ""}${card.querySelector(`[data-rgextra="${u}"]`).checked ? ` (+${fmtH(horas)} hs extra)` : ""}.` : "Queda sin cubrir.");
  }

  /* ============================================================
     CARGAR FRANCOS DEL MES — una persona, el mes entero, de una vez.
     Se tocan los días en un calendario (día entero; con horario cortado
     también solo mañana o solo tarde), hay atajos "todos los martes", el
     contador no deja pasarse del cupo (ficha + a favor) y se guarda todo
     junto. La ventana queda abierta para seguir con la próxima persona.
     ============================================================ */
  const fm = { mes: null, empId: 0, d: null, sel: new Map(), orig: new Map() };   // sel: fecha -> 0 día · 1 mañana · 2 tarde
  const mesTxt = (m) => `${MESES[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  async function abrirFrancosMes() {
    fm.mes = (st.vista === "mes" ? periodo().desde : iso(st.ancla)).slice(0, 7);
    await fmCargar();
  }
  async function fmCargar() {
    const ini = fm.mes + "-01", fin = iso(new Date(+fm.mes.slice(0, 4), +fm.mes.slice(5, 7), 0));
    if (!document.getElementById("modalPago").classList.contains("show")) modal(`<h4>🌴 Cargar francos del mes</h4><div class="loader">Cargando…</div>`);
    const d = await api("datos", null, { desde: ini, hasta: fin });
    if (!d || d.error) { modal(`<h4>🌴 Cargar francos del mes</h4><div class="banner-warn">No se pudo leer: ${esc(msgErr(d))}</div><div class="modal-actions"><button type="button" class="btn-sec" data-rgcerrar>Cerrar</button></div>`); return; }
    fm.d = d;
    const lista = fmEmps();
    if (!lista.some(e => e.id === fm.empId)) {
      // Por defecto: el primero del local que se está mirando (o el primero de la lista)
      const delLocal = st.local === "todos" ? null : lista.find(e => String(fmLocal(e.id)) === String(st.local === "sin" ? 0 : st.local));
      fm.empId = (delLocal || lista[0] || {}).id || 0;
    }
    fmLeerEmp();
    fmPintar();
  }
  const fmDias = () => { const a = +fm.mes.slice(0, 4), m = +fm.mes.slice(5, 7) - 1, out = []; for (let i = 1; i <= new Date(a, m + 1, 0).getDate(); i++) out.push(new Date(a, m, i)); return out; };
  function fmLocal(empId) { const h = (fm.d.empLocal || {})[empId] || []; let v = 0; const fi = fm.mes + "-15"; for (const x of h) { if (x.desde <= fi) v = +x.localId || 0; else break; } return v; }
  // Los que tienen francos (cupo o a favor, o ya marcados) y trabajan algún día de ese mes, por local y nombre
  const fmNomLoc = (id) => { const l = (fm.d.locales || []).find(x => x.id === id); return l ? l.nombre : "Sin local"; };
  const fmEmps = () => fm.d.empleados
    .filter(e => TIPOS_FRANCO.includes(e.tipo) && fmDias().some(d => vigente(e, iso(d))) && (fmCupo(e).total > 0 || fmLeer(e).size))
    .sort((a, b) => { const la = fmLocal(a.id), lb = fmLocal(b.id);
      return (la === 0) - (lb === 0) || fmNomLoc(la).localeCompare(fmNomLoc(lb), "es") || a.nombre.localeCompare(b.nombre, "es"); });
  // Francos de ese mes de una persona: fecha -> 0 (día entero) / 1 / 2
  function fmLeer(e) {
    const mp = new Map();
    for (const k of ((fm.d.francos || {})[e.id] || [])) {
      const [f, fr] = k.split("|"); if (!f.startsWith(fm.mes)) continue;
      mp.set(f, mp.has(f) || (e.franjas || 1) === 1 ? 0 : +fr);
    }
    return mp;
  }
  function fmLeerEmp() { const e = fm.d.empleados.find(x => x.id === fm.empId); fm.sel = e ? fmLeer(e) : new Map(); fm.orig = new Map(fm.sel); }
  // En francos (turnos): día entero = 2, un turno = 1
  const fmUsado = (mp) => [...mp.values()].reduce((t, v) => t + (v === 0 ? 2 : 1), 0);
  /* Cupo para ese mes: el de su ficha + lo ya puesto por feriados en el mes + lo
     que le queda de feriados trabajados antes de fin de mes (cada franco tiene
     que caer después de su feriado: eso lo controla el servidor día por día). */
  function fmCupo(e) {
    const fin = iso(new Date(+fm.mes.slice(0, 4), +fm.mes.slice(5, 7), 0)), nf = e.franjas || 1;
    const puestos = ((fm.d.francos || {})[e.id] || []).filter(k => k.startsWith(fm.mes) && +(((fm.d.francosFer || {})[e.id] || {})[k] || 0)).length * 2 / nf;
    const libre = ((fm.d.comp || {})[e.id] || []).filter(c => c.fecha < fin).reduce((t, c) => t + +c.queda, 0);
    const comp = Math.round((puestos + libre) * 100) / 100;
    return { ficha: +e.cupo || 0, comp, total: Math.round(((+e.cupo || 0) + comp) * 100) / 100 };
  }
  const fmEsFer = (e, fi) => Object.keys(((fm.d.francosFer || {})[e.id]) || {}).some(k => k.startsWith(fi + "|"));
  // ¿Por qué no se puede marcar ese día? ("" = se puede)
  function fmBloqueo(e, d) {
    const fi = iso(d);
    if (d.getDay() === 0) return "domingo";
    if (!vigente(e, fi)) return "no trabaja en esa fecha";
    if (!diaLaboral(e, d)) return "no trabaja ese día de la semana";
    if ((fm.d.vacaciones || []).some(v => v.empId === e.id && v.desde <= fi && v.hasta >= fi)) return "de vacaciones";
    if ((fm.d.reemplazos || []).some(r => r.reemplazoId === e.id && r.fecha === fi)) return "ese día cubre a otro";
    return "";
  }
  const fmCerrado = () => (fm.d.cerrados || []).includes(`${+fm.mes.slice(0, 4)}-${+fm.mes.slice(5, 7) - 1}`);
  function fmCambios() {
    let n = 0;
    for (const k of new Set([...fm.sel.keys(), ...fm.orig.keys()])) if (fm.sel.get(k) !== fm.orig.get(k)) n++;
    return n;
  }
  const fmPuedeIrse = () => !fmCambios() || confirm("Hay cambios sin guardar en los francos de este mes. ¿Los descartás?");

  function fmPintar() {
    const lista = fmEmps();
    const e = fm.d.empleados.find(x => x.id === fm.empId);
    const cerr = fmCerrado();
    let h = `<h4>🌴 Cargar francos del mes</h4>${FRANCO_INFO}
      <div class="fm-top">
        <div class="rg-nav"><button type="button" class="nav-btn" data-fmmes="-1" aria-label="Mes anterior">◀</button><b class="rg-per">${mesTxt(fm.mes)}</b><button type="button" class="nav-btn" data-fmmes="1" aria-label="Mes siguiente">▶</button></div>
        <label class="rg-lbl">Empleado <select data-fmemp>${lista.length ? fmOpciones(lista) : `<option value="0">— Nadie con francos —</option>`}</select></label>
      </div>`;
    if (!e) { modal(h + `<div class="empty-state">Nadie tiene francos en ${mesTxt(fm.mes)}: el cupo de francos por mes se carga en la ficha de cada empleado.</div><div class="modal-actions"><button type="button" class="btn-sec" data-rgcerrar style="margin-left:auto">Cerrar</button></div>`, fmWire); return; }
    const cp = fmCupo(e), usado = fmUsado(fm.sel), pasa = usado > cp.total + 1e-9;
    const n = fmCambios();
    h += `<div class="fm-cupo${pasa ? " pasa" : usado === cp.total && cp.total > 0 ? " lleno" : ""}">
        <span>Lleva <b>${fmtH(usado)}</b> de <b>${frTxt(cp.total)}</b></span>
        <span class="mut">${cp.ficha ? `${fmtH(cp.ficha)} de su ficha` : "sin cupo en su ficha"}${cp.comp ? ` + ${fmtH(cp.comp)} por feriados trabajados (★, después de cada feriado)` : ""}${e.franjas === 2 ? " · horario cortado: tocá de nuevo para solo mañana o solo tarde" : ""}</span>
        ${pasa ? `<b class="fm-err">Se pasa del cupo: sacá ${fmtH(usado - cp.total)}</b>` : ""}</div>`;
    if (cerr) h += `<div class="banner-cerrado">🔒 ${mesTxt(fm.mes)} está cerrado: no se puede cambiar.</div>`;
    else if (!cp.total) h += `<div class="banner-warn">${esc(e.nombre)} ya no tiene cupo de francos en su ficha: solo se pueden sacar los que tiene.</div>`;
    // Atajos: el mismo día todas las semanas
    const nDias = e.diasSemana >= 1 && e.diasSemana <= 6 ? e.diasSemana : 6;
    h += `<div class="fm-atajos"><span class="mut">Todos los</span>${["lunes", "martes", "miércoles", "jueves", "viernes", "sábados"].slice(0, nDias).map((nom, i) => {
      const dias = fmDias().filter(d => d.getDay() === i + 1 && !fmBloqueo(e, d));
      const todos = dias.length && dias.every(d => fm.sel.get(iso(d)) === 0);
      return `<button type="button" class="fm-at${todos ? " sel" : ""}" data-fmat="${i + 1}"${cerr || !dias.length ? " disabled" : ""}>${nom}</button>`; }).join("")}
      ${fm.sel.size && !cerr ? `<button type="button" class="link-btn" data-fmlimpiar>Sacar todos</button>` : ""}</div>`;
    // Calendario de lunes a domingo
    const dias = fmDias(), off = (dias[0].getDay() + 6) % 7;
    h += `<div class="fm-cal"><div class="fm-cab">${["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map(x => `<span>${x}</span>`).join("")}</div><div class="fm-grid">${"<span></span>".repeat(off)}`;
    for (const d of dias) {
      const fi = iso(d), v = fm.sel.has(fi) ? fm.sel.get(fi) : null, bl = fmBloqueo(e, d);
      const fer = (fm.d.feriados || {})[fi];
      const conReemp = (fm.d.reemplazos || []).some(r => r.ausenteId === e.id && r.fecha === fi && r.reemplazoId);
      const txt = (v === null ? "" : v === 0 ? "🌴" : v === 1 ? "mañana" : "tarde") + (v !== null && fm.orig.get(fi) === v && fmEsFer(e, fi) ? "★" : "");
      const ico = bl === "de vacaciones" ? "🏖" : bl === "ese día cubre a otro" ? "↪" : bl && bl !== "domingo" ? "—" : "";
      const tip = (bl ? bl.charAt(0).toUpperCase() + bl.slice(1) : v === null ? "Trabaja — tocá para ponerle franco" : v === 0 ? "Franco el día entero (2 francos)" : `Franco solo a la ${v === 1 ? "mañana" : "tarde"} (1 franco)`)
        + (fer ? " · " + fer.nombre : "") + (conReemp ? " · tiene reemplazo cargado" : "");
      h += `<button type="button" class="fm-dia${v !== null ? " on" : ""}${v > 0 ? " medio" : ""}${bl ? " bl" : ""}${fi === iso(HOY) ? " hoy" : ""}${fm.orig.get(fi) !== (v === null ? undefined : v) ? " cambio" : ""}" data-fmdia="${fi}"${(bl && v === null) || cerr ? " disabled" : ""} title="${esc(tip)}">
        <span class="fm-n">${d.getDate()}${fer && fer.tipo === "feriado" ? " 🎉" : ""}</span><span class="fm-v">${bl && v === null ? `<small>${ico}</small>` : txt}${conReemp ? `<small class="fm-r">↪</small>` : ""}</span></button>`;
    }
    h += `</div></div>
      <div class="modal-actions fm-acc">
        <span class="fm-cambios">${n ? `<b>${n}</b> día${n === 1 ? "" : "s"} cambiado${n === 1 ? "" : "s"} sin guardar` : `<span class="mut">Sin cambios</span>`}</span>
        <button type="button" class="btn-sec" data-fmdeshacer${n ? "" : " disabled"}>Deshacer</button>
        <button type="button" class="btn-primary" data-fmguardar${!n || pasa || cerr ? " disabled" : ""}>Guardar francos de ${esc(e.nombre.split(" ")[0])}</button>
        <button type="button" class="btn-sec" data-fmcerrar>Cerrar</button></div>`;
    modal(`<div class="fm">${h}</div>`, fmWire);
    document.getElementById("modalPagoCard").classList.add("fm-card");
  }
  function fmOpciones(lista) {
    const porLocal = new Map();                       // la lista ya viene ordenada por local
    for (const e of lista) { const l = fmLocal(e.id); if (!porLocal.has(l)) porLocal.set(l, []); porLocal.get(l).push(e); }
    return [...porLocal.keys()].map(l =>
      `<optgroup label="${esc(fmNomLoc(l))}">${porLocal.get(l).map(e =>
        `<option value="${e.id}"${e.id === fm.empId ? " selected" : ""}>${esc(e.nombre)} · ${fmtH(fmUsado(fmLeer(e)))}/${fmtH(fmCupo(e).total)}</option>`).join("")}</optgroup>`).join("");
  }
  function fmWire(card) {
    card.querySelectorAll("[data-fmmes]").forEach(b => b.onclick = async () => {
      if (!fmPuedeIrse()) return;
      const d = new Date(+fm.mes.slice(0, 4), +fm.mes.slice(5, 7) - 1 + +b.dataset.fmmes, 1);
      fm.mes = iso(d).slice(0, 7); await fmCargar();
    });
    const se = card.querySelector("[data-fmemp]");
    if (se) se.onchange = () => { if (!fmPuedeIrse()) { se.value = String(fm.empId); return; } fm.empId = +se.value; fmLeerEmp(); fmPintar(); };
    const e = fm.d.empleados.find(x => x.id === fm.empId);
    card.querySelectorAll("[data-fmdia]").forEach(b => b.onclick = () => {
      const fi = b.dataset.fmdia, v = fm.sel.has(fi) ? fm.sel.get(fi) : null;
      // trabaja → día entero → (horario cortado: solo mañana → solo tarde) → trabaja
      const sig = v === null ? 0 : (e.franjas === 2 ? (v === 0 ? 1 : v === 1 ? 2 : null) : null);
      if (sig === null) fm.sel.delete(fi); else fm.sel.set(fi, sig);
      fmPintar();
    });
    card.querySelectorAll("[data-fmat]").forEach(b => b.onclick = () => {
      const w = +b.dataset.fmat, dias = fmDias().filter(d => d.getDay() === w && !fmBloqueo(e, d)).map(iso);
      const todos = dias.every(fi => fm.sel.get(fi) === 0);
      for (const fi of dias) { if (todos) fm.sel.delete(fi); else fm.sel.set(fi, 0); }
      fmPintar();
    });
    const lim = card.querySelector("[data-fmlimpiar]"); if (lim) lim.onclick = () => { fm.sel.clear(); fmPintar(); };
    const des = card.querySelector("[data-fmdeshacer]"); if (des) des.onclick = () => { fm.sel = new Map(fm.orig); fmPintar(); };
    const cer = card.querySelector("[data-fmcerrar]"); if (cer) cer.onclick = () => { if (fmPuedeIrse()) { fm.sel = new Map(fm.orig); cerrarModal(); } };
    const g = card.querySelector("[data-fmguardar]"); if (g) g.onclick = () => fmGuardar(g);
  }
  async function fmGuardar(btn) {
    const e = fm.d.empleados.find(x => x.id === fm.empId);
    if (!e) return;
    // Días que cambian de franco y tenían a alguien cubriendo: ese reemplazo se borra
    const conReemp = [...fm.orig.keys()].filter(fi => fm.sel.get(fi) !== fm.orig.get(fi)
      && (fm.d.reemplazos || []).some(r => r.ausenteId === e.id && r.fecha === fi && r.reemplazoId));
    if (conReemp.length && !confirm(`Cambia el franco del ${conReemp.map(fmtDM).join(", ")}, que ${conReemp.length === 1 ? "tiene" : "tienen"} reemplazo cargado: ese reemplazo se borra (y las horas extra de quien cubría). ¿Seguir?`)) return;
    const francos = [];
    for (const [fi, v] of fm.sel) { if (v === 0) { for (let fr = 1; fr <= (e.franjas || 1); fr++) francos.push(`${fi}|${fr}`); } else francos.push(`${fi}|${v}`); }
    btn.disabled = true; btn.textContent = "Guardando…";
    const r = await api("francos_mes", { empId: e.id, mes: fm.mes, francos });
    if (!r || !r.ok) {
      toast("NO se guardó: " + msgErr(r) + (r && r.fecha ? ` (el ${fmtDM(r.fecha)}${r.error === "cupo_francos" ? ": ni su ficha ni un feriado trabajado antes de ese día lo cubren" : ""})` : ""), true);
      btn.disabled = false; btn.textContent = `Guardar francos de ${e.nombre.split(" ")[0]}`; return;
    }
    await refrescar();                         // la grilla de atrás y la app de sueldos
    await fmCargar();                          // la ventana sigue abierta para la próxima persona
    toast(`✓ Guardados los francos de ${e.nombre} en ${mesTxt(fm.mes)}.`);
  }

  /* ---------- pestaña VACACIONES ---------- */
  function vacacionesHTML() {
    const lista = st.vacs;
    const conVac = emps().filter(e => TIPOS_FRANCO.includes(e.tipo) && e.activo);
    let h = soloVer() ? "" : `<div class="rg-sec"><div class="rg-sec-t">Cargar vacaciones</div>
      <div class="rg-vform">
        <label>Empleado <select id="rg_vemp"><option value="0">— Elegí —</option>${conVac.map(e => `<option value="${e.id}">${esc(e.nombre)}</option>`).join("")}</select></label>
        <label>Cuentan para <select id="rg_vper">${[HOY.getFullYear() + 1, HOY.getFullYear(), HOY.getFullYear() - 1, HOY.getFullYear() - 2].map(a => `<option value="${a}"${a === temporadaDe(iso(HOY)) ? " selected" : ""}>${a}</option>`).join("")}</select></label>
        <label>Desde <input type="date" id="rg_vdesde"></label>
        <label>Hasta <input type="date" id="rg_vhasta"></label>
        <button type="button" class="btn-sec" id="rg_vpartir" title="Las vacaciones en dos partes (ej. 7 días en enero y 7 en julio)">✂ Partir en 2</button>
        <span class="rg-vparte2" id="rg_vparte2" hidden>
          <label>2ª parte: desde <input type="date" id="rg_vdesde2"></label>
          <label>Hasta <input type="date" id="rg_vhasta2"></label>
          <button type="button" class="btn-icon" id="rg_vsinpartir" title="Sacar la 2ª parte">✕</button>
        </span>
        <label>Las cubre <select id="rg_vrep"><option value="0">— Después lo elijo —</option></select></label>
        <input type="text" id="rg_vnota" maxlength="160" placeholder="nota (opcional)">
        <button type="button" class="btn-primary" id="rg_vguardar">Guardar vacaciones</button>
      </div>
      <div class="rg-vsaldo" id="rg_vsaldo"><span class="mut">Elegí el empleado para ver cuántos días le quedan.</span></div>
      <p class="hist-ayuda" style="margin:8px 0 0">Días corridos. No se pueden cargar más días de los que <b>le corresponden</b> según su ficha en ese período; se pueden <b>partir</b> en dos (o cargar la otra parte más adelante) mientras la suma no se pase. El reemplazo cubre todos los días que trabaja (según sus días por semana) y se le suman esas horas como extra. Cada día se puede cambiar después, en 🌴 Francos.</p>
    </div>`;
    if (!lista) return h + `<div class="loader">Cargando…</div>`;
    const hoy = iso(HOY);
    const prox = lista.filter(v => v.hasta >= hoy).sort((a, b) => a.desde < b.desde ? -1 : 1);
    const pas = lista.filter(v => v.hasta < hoy);
    const fila = (v) => {
      const cands = emps().filter(c => c.id !== v.empId && TIPOS_CUBRE.includes(c.tipo) && c.activo);
      const enCurso = v.desde <= hoy && v.hasta >= hoy;
      const bloq = cerrado(v.desde) || cerrado(v.hasta) || soloVer();
      return `<tr><td><b>${esc(v.nombre)}</b>${enCurso ? ` <span class="badge bo">en curso</span>` : ""}${v.nota ? `<div class="sub">${esc(v.nota)}</div>` : ""}</td>
        <td>${fmtDM(v.desde)}/${v.desde.slice(0, 4)} → ${fmtDM(v.hasta)}/${v.hasta.slice(0, 4)}<div class="sub">${v.dias} días corridos · ${v.laborables} que trabaja${v.periodo ? ` · cuentan para ${v.periodo}` : ""}</div></td>
        <td><select data-rgvrep="${v.id}"${bloq ? " disabled" : ""}><option value="0">— Sin reemplazo —</option>${cands.map(c => `<option value="${c.id}"${c.id === v.reemplazoId ? " selected" : ""}>${esc(c.nombre)}</option>`).join("")}</select>
          <div class="sub${v.cubiertos < v.laborables ? " adel-neg" : ""}">${v.reemplazoId || v.cubiertos ? `cubiertos ${v.cubiertos} de ${v.laborables} días` : "nadie las cubre"}</div></td>
        <td class="r"><button type="button" class="btn-sec" data-rgverv="${v.empId}|${v.desde}">Ver días</button>
          ${bloq ? `<span class="mut">🔒</span>` : `<button type="button" class="btn-icon" data-rgborrarv="${v.id}" title="Borrar estas vacaciones">✕</button>`}</td></tr>`;
    };
    const tabla = (l) => `<div class="tbl-wrap"><table class="tbl rg-vtbl"><thead><tr><th>Empleado</th><th>Período</th><th>Las cubre</th><th></th></tr></thead><tbody>${l.map(fila).join("")}</tbody></table></div>`;
    h += `<div class="rg-sec-t" style="margin-top:14px">Próximas y en curso</div>${prox.length ? tabla(prox) : `<div class="empty-state">No hay vacaciones cargadas por delante.</div>`}`;
    if (pas.length) h += `<details class="rg-pas"><summary>Ya pasaron (${pas.length})</summary>${tabla(pas)}</details>`;
    return h;
  }

  /* ---------- pestaña LOCALES ---------- */
  function localesHTML() {
    const d = st.d, f = st.fechaLocales;
    const locs = d.locales;
    const gente = emps().filter(e => vigente(e, f));
    let h = `<div class="rg-bar"><label class="rg-lbl">Cómo están al día <input type="date" data-rgfloc value="${f}"></label>
      <span class="mut" style="font-size:12px">Para mover a alguien, elegí el local nuevo y desde qué día. Los días anteriores no cambian.</span></div>
      <div class="rg-locs">
        ${d.esDueno && !soloVer() ? `<div class="rg-nuevo"><input type="text" data-rgnuevoloc maxlength="80" placeholder="Nombre del local nuevo (ej. Centro, Shopping…)">
          <button type="button" class="btn-primary" data-rgcrearloc>+ Agregar local</button></div>` : ""}
        <div class="rg-cols">`;
    for (const l of [...locs, { id: 0, nombre: "Sin local asignado", activo: 1 }]) {
      const suyos = gente.filter(e => localDe(e.id, f) === l.id);
      if (!l.id && !suyos.length) continue;
      h += `<div class="rg-col${l.activo ? "" : " inactivo"}${l.id ? "" : " sin"}">
        <div class="rg-col-t">${l.id && d.esDueno ? `<input type="text" class="rg-locnom" data-rgrenloc="${l.id}" value="${esc(l.nombre)}" maxlength="80">` : `<b>${esc(l.nombre)}</b>`}
          <span class="rg-cnt">${suyos.length}</span>
          ${l.id && d.esDueno ? `<button type="button" class="btn-icon" data-rgactloc="${l.id}" title="${l.activo ? "Desactivar (deja de aparecer en Francos)" : "Volver a activar"}">${l.activo ? "⏸" : "▶"}</button>` : ""}</div>
        ${!l.activo ? `<div class="sub mut">desactivado</div>` : ""}
        ${suyos.length ? suyos.map(e => {
          const h2 = (d.empLocal[e.id] || []);
          const ult = [...h2].reverse().find(x => x.desde <= f);
          return `<div class="rg-emp"><div><b>${esc(e.nombre)}</b> <span class="mut">${esc(e.cargo || "")}</span>${ult ? `<div class="sub">desde ${fmtDM(ult.desde)}/${ult.desde.slice(0, 4)}</div>` : ""}</div>
            <select data-rgmover="${e.id}"${soloVer() ? " disabled" : ""}><option value="">Mover a…</option>${locs.filter(x => x.id !== l.id && x.activo).map(x => `<option value="${x.id}">${esc(x.nombre)}</option>`).join("")}${l.id ? `<option value="0">Sin local</option>` : ""}</select></div>`;
        }).join("") : `<div class="mut" style="font-size:12px;padding:6px 0">Nadie todavía.</div>`}
      </div>`;
    }
    h += `</div></div>`;
    // Historial de cambios de local (para corregir un error)
    const movs = [];
    for (const e of emps()) for (const x of (d.empLocal[e.id] || [])) movs.push({ e, ...x });
    movs.sort((a, b) => a.desde < b.desde ? 1 : -1);
    if (movs.length) h += `<details class="rg-pas"${st.verMovs ? " open" : ""} data-rgmovs><summary>Historial de cambios de local (${movs.length})</summary>
      <div class="tbl-wrap"><table class="tbl"><tbody>${movs.map(m => `<tr><td><b>${esc(m.e.nombre)}</b></td><td>desde ${fmtDM(m.desde)}/${m.desde.slice(0, 4)}</td>
        <td>${esc(localNombre(m.localId))}</td><td class="r">${soloVer() ? "" : `<button type="button" class="btn-icon" data-rgquitarmov="${m.e.id}|${m.desde}" title="Quitar este cambio">✕</button>`}</td></tr>`).join("")}</tbody></table></div></details>`;
    return h;
  }

  /* ---------- modal genérico (usa el mismo de la app) ---------- */
  function modal(html, wire) {
    // Cerrar tocando afuera ya lo maneja cada página con su propio modal
    const back = document.getElementById("modalPago"), card = document.getElementById("modalPagoCard");
    card.classList.remove("ancho", "doc", "fm-card");
    card.innerHTML = `<div class="rg-modal">${html}</div>`;
    back.classList.add("show");
    card.querySelectorAll("[data-rgcerrar]").forEach(b => b.onclick = cerrarModal);
    if (wire) wire(card);
  }
  function cerrarModal() { const b = document.getElementById("modalPago"); if (b) b.classList.remove("show"); }

  /* ============================================================
     EVENTOS (delegados en la raíz: la pantalla se redibuja entera)
     ============================================================ */
  function wire() {
    root.onclick = async (ev) => {
      const t = ev.target.closest("[data-rgtab],[data-rgvista],[data-rgmover],[data-rghoy],[data-rgfmes],[data-rgcel],[data-rgcrearloc],[data-rgactloc],[data-rgverv],[data-rgborrarv],[data-rgquitarmov],[data-rggrande],[data-rgzoom],#rg_vguardar,#rg_vpartir,#rg_vsinpartir");
      if (!t || !root.contains(t)) return;
      if (t.hasAttribute("data-rggrande")) { st.grande = !st.grande; recordar(); pintar(); return; }
      if ("rgzoom" in t.dataset) { const n = +t.dataset.rgzoom; st.zoom = n ? Math.min(200, Math.max(60, st.zoom + n)) : 100; recordar(); pintar(); return; }
      if (t.dataset.rgtab) { st.pestana = t.dataset.rgtab; recordar(); pintar(); if (st.pestana === "vacaciones") { await cargarVacs(); pintar(); } if (st.pestana === "extras") { await cargarExtras(); pintar(); } return; }
      if (t.dataset.rgvista) { st.vista = t.dataset.rgvista; recordar(); await cargar(); return; }
      if (t.dataset.rgmover && t.tagName === "BUTTON") {
        const n = +t.dataset.rgmover;
        st.ancla = st.vista === "mes" ? new Date(st.ancla.getFullYear(), st.ancla.getMonth() + n, 1) : addD(st.ancla, 7 * n);
        await cargar(); return;
      }
      if (t.hasAttribute("data-rgfmes")) { await abrirFrancosMes(); return; }
      if (t.hasAttribute("data-rghoy")) { st.ancla = new Date(HOY.getFullYear(), HOY.getMonth(), HOY.getDate()); await cargar(); return; }
      if (t.dataset.rgcel) { const [id, fi] = t.dataset.rgcel.split("|"); abrirDia(+id, fi); return; }
      if (t.hasAttribute("data-rgcrearloc")) {
        const inp = root.querySelector("[data-rgnuevoloc]");
        const nombre = (inp.value || "").trim();
        if (!nombre) { toast("Poné el nombre del local.", true); inp.focus(); return; }
        const r = await api("local_guardar", { nombre });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); return; }
        await refrescar(); toast(`Local "${nombre}" creado. Ahora asigná a su gente.`); return;
      }
      if (t.dataset.rgactloc) {
        const l = st.d.locales.find(x => x.id === +t.dataset.rgactloc);
        if (!l) return;
        if (l.activo && !confirm(`¿Desactivar "${l.nombre}"? Deja de aparecer en Francos. La gente asignada queda asignada (movela antes si cerró).`)) return;
        const r = await api("local_guardar", { id: l.id, nombre: l.nombre, activo: l.activo ? 0 : 1 });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); return; }
        await refrescar(); return;
      }
      if (t.dataset.rgverv) {
        const [id, desde] = t.dataset.rgverv.split("|");
        st.pestana = "francos"; st.vista = "sem"; st.ancla = dOf(desde);
        const loc = localDe(+id, desde); st.local = loc ? String(loc) : "todos"; recordar();
        await cargar(); return;
      }
      if (t.dataset.rgborrarv) {
        const v = (st.vacs || []).find(x => x.id === +t.dataset.rgborrarv);
        if (!v || !confirm(`¿Borrar las vacaciones de ${v.nombre} del ${fmtDM(v.desde)} al ${fmtDM(v.hasta)}? También se borran sus reemplazos (y las horas extra de quien las cubría).`)) return;
        const r = await api("vac_borrar", { id: v.id });
        if (!r || !r.ok) { toast("NO se borró: " + msgErr(r), true); return; }
        await refrescar(); toast("Vacaciones borradas."); return;
      }
      if (t.dataset.rgquitarmov) {
        const [id, desde] = t.dataset.rgquitarmov.split("|");
        if (!confirm(`¿Quitar el cambio de local del ${fmtDM(desde)}? Desde ese día vuelve al local que tenía antes.`)) return;
        const r = await api("local_quitar_cambio", { empId: +id, desde });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); return; }
        st.verMovs = true; await refrescar(); return;
      }
      if (t.id === "rg_vguardar") { await guardarVac(); return; }
      if (t.id === "rg_vpartir" || t.id === "rg_vsinpartir") {
        const p2 = root.querySelector("#rg_vparte2"), on = t.id === "rg_vpartir";
        p2.hidden = !on; root.querySelector("#rg_vpartir").hidden = on;
        if (!on) { root.querySelector("#rg_vdesde2").value = ""; root.querySelector("#rg_vhasta2").value = ""; }
        else root.querySelector("#rg_vdesde2").focus();
        vacSaldoPintar(); return;
      }
    };
    root.onchange = async (ev) => {
      const t = ev.target;
      if (t.matches("[data-rglocal]")) { st.local = t.value; recordar(); pintar(); return; }
      if (t.matches("[data-rgfloc]")) { if (t.value) { st.fechaLocales = t.value; pintar(); } return; }
      if (t.matches("[data-rgmover]") && t.tagName === "SELECT") {
        if (t.value === "") return;
        const e = empById(t.dataset.rgmover), destino = +t.value;
        const desde = prompt(`¿Desde qué día está ${e.nombre} en ${destino ? localNombre(destino) : "ningún local"}? (dd/mm/aaaa)`, `${fmtDM(st.fechaLocales)}/${st.fechaLocales.slice(0, 4)}`);
        if (!desde) { pintar(); return; }
        const m = desde.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (!m) { toast("Escribí la fecha así: 12/10/2026", true); pintar(); return; }
        const fi = `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
        const r = await api("local_asignar", { empId: e.id, localId: destino, desde: fi });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); pintar(); return; }
        await refrescar(); toast(`${e.nombre}: ${destino ? localNombre(destino) : "sin local"} desde el ${fmtDM(fi)}.`); return;
      }
      if (t.matches("[data-rgrenloc]")) {
        const l = st.d.locales.find(x => x.id === +t.dataset.rgrenloc);
        const nombre = t.value.trim();
        if (!l || nombre === l.nombre) return;
        if (!nombre) { toast("El local tiene que tener nombre.", true); t.value = l.nombre; return; }
        const r = await api("local_guardar", { id: l.id, nombre, activo: l.activo });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); t.value = l.nombre; return; }
        await refrescar(); toast("Nombre del local cambiado."); return;
      }
      if (t.matches("[data-rgvrep]")) {
        const v = (st.vacs || []).find(x => x.id === +t.dataset.rgvrep);
        const rep = +t.value;
        const r = await api("vac_reemplazo", { vacId: v.id, reemplazoId: rep });
        if (!r || !r.ok) { toast("NO se guardó: " + msgErr(r), true); await cargarVacs(); pintar(); return; }
        await refrescar();
        toast(rep ? (r.sinCubrir && r.sinCubrir.length ? `Las cubre ${empById(rep).nombre}, salvo ${r.sinCubrir.length} día${r.sinCubrir.length === 1 ? "" : "s"} que no puede (${r.sinCubrir.map(fmtDM).join(", ")}): elegí otro en esos días.` : `Las cubre ${empById(rep).nombre} todos los días.`) : "Quedan sin reemplazo.", !!(r.sinCubrir && r.sinCubrir.length && rep));
        return;
      }
      if (t.id === "rg_vemp") {
        const e = empById(t.value), sel = root.querySelector("#rg_vrep");
        const cands = e ? emps().filter(c => c.id !== e.id && TIPOS_CUBRE.includes(c.tipo) && c.activo) : [];
        sel.innerHTML = `<option value="0">— Después lo elijo —</option>` + cands.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join("");
      }
      if (t.id === "rg_vper") t.dataset.tocado = "1";      // elegido a mano: ya no sigue a la fecha
      if (t.id === "rg_vdesde") {                          // el año sigue a la fecha, salvo que se haya elegido
        const per = root.querySelector("#rg_vper");
        if (t.value && !per.dataset.tocado) { const a = temporadaDe(t.value); if ([...per.options].some(o => +o.value === a)) per.value = String(a); }
        const h = root.querySelector("#rg_vhasta"); if (t.value && (!h.value || h.value < t.value)) h.min = t.value;
      }
      if (["rg_vemp", "rg_vper", "rg_vdesde", "rg_vhasta", "rg_vdesde2", "rg_vhasta2"].includes(t.id)) vacSaldoPintar();
    };
    root.oninput = (ev) => { if (["rg_vdesde", "rg_vhasta", "rg_vdesde2", "rg_vhasta2"].includes(ev.target.id)) vacSaldoPintar(); };
    if (!root._rgToggle) {
      root._rgToggle = true;
      root.addEventListener("toggle", (ev) => { if (ev.target.matches && ev.target.matches("[data-rgmovs]")) st.verMovs = ev.target.open; }, true);
    }
  }

  /* Lo que se está por cargar, leído del formulario, contra el tope de la ficha */
  function vacForm() {
    const v = (id) => { const el = root.querySelector("#" + id); return el ? el.value : ""; };
    const p2 = root.querySelector("#rg_vparte2"), partida = !!(p2 && !p2.hidden);
    const f = { emp: +v("rg_vemp"), per: +v("rg_vper"), desde: v("rg_vdesde"), hasta: v("rg_vhasta"),
                partida, desde2: partida ? v("rg_vdesde2") : "", hasta2: partida ? v("rg_vhasta2") : "" };
    f.d1 = diasCorr(f.desde, f.hasta); f.d2 = partida ? diasCorr(f.desde2, f.hasta2) : 0;
    f.total = f.d1 + f.d2; f.saldo = f.emp ? saldoVac(f.emp, f.per) : null;
    f.quedan = f.saldo && f.saldo.corr != null ? f.saldo.corr - f.saldo.tomados : null;
    return f;
  }
  function vacSaldoPintar() {
    const box = root.querySelector("#rg_vsaldo"), btn = root.querySelector("#rg_vguardar");
    if (!box) return;
    const f = vacForm(), e = f.emp ? empById(f.emp) : null;
    let h, bloquea = false;
    if (!e) h = `<span class="mut">Elegí el empleado para ver cuántos días le quedan.</span>`;
    else if (f.saldo.corr == null) {
      bloquea = true;
      h = `<span class="adel-neg">⚠ En la ficha de ${esc(e.nombre)} no dice cuántos días de vacaciones le corresponden en ${f.per}: hasta que se cargue ahí (Empleados → Vacaciones), no se pueden cargar.</span>`;
    } else {
      const partes = f.partida ? `${f.d1 || "?"} + ${f.d2 || "?"} = ${f.total}` : `${f.total}`;
      const pasa = f.total > f.quedan;
      bloquea = pasa;
      h = `<span>En ${f.per} le corresponden <b>${f.saldo.corr}</b> · ya tiene <b>${f.saldo.tomados}</b> · le quedan <b>${Math.max(0, f.quedan)}</b></span>`
        + (f.total ? ` <span class="${pasa ? "adel-neg" : "ok"}">→ estas: <b>${partes} días</b>${pasa ? ` · se pasa por ${f.total - f.quedan}` : ` · le quedarían ${f.quedan - f.total}`}</span>` : "");
    }
    box.innerHTML = h;
    if (btn) btn.disabled = bloquea;
  }
  async function guardarVac() {
    const f = vacForm(), emp = f.emp, desde = f.desde, hasta = f.hasta;
    if (!emp) { toast("Elegí el empleado.", true); return; }
    if (!desde || !hasta) { toast("Poné desde y hasta.", true); return; }
    if (hasta < desde) { toast("La fecha hasta es anterior a desde.", true); return; }
    if (f.partida) {
      if (!f.desde2 || !f.hasta2) { toast("Poné desde y hasta de la 2ª parte (o sacala con ✕).", true); return; }
      if (f.hasta2 < f.desde2) { toast("En la 2ª parte, hasta es anterior a desde.", true); return; }
      if (f.desde2 <= hasta && f.hasta2 >= desde) { toast("Las dos partes se pisan: tienen que ser días distintos.", true); return; }
    }
    if (f.saldo.corr == null) { toast(`Primero hay que poner en la ficha cuántos días de vacaciones le corresponden en ${f.per}.`, true); return; }
    if (f.total > f.quedan) { toast(`En ${f.per} le quedan ${Math.max(0, f.quedan)} días y estas son ${f.total}. Acortalas o partilas.`, true); return; }
    const rep = +root.querySelector("#rg_vrep").value;
    const b = root.querySelector("#rg_vguardar"); b.disabled = true;
    const body = { empId: emp, periodo: f.per, desde, hasta, reemplazoId: rep, nota: root.querySelector("#rg_vnota").value };
    if (f.partida) { body.desde2 = f.desde2; body.hasta2 = f.hasta2; }
    const r = await api("vac_guardar", body);
    b.disabled = false;
    if (!r || !r.ok) { toast("NO se guardó" + (r && r.parte === 2 ? " (2ª parte)" : "") + ": " + msgErr(r), true); if (r && r.error === "excede_corresponden") { await cargarVacs(); vacSaldoPintar(); } return; }
    await cargarVacs();
    await refrescar();
    const avisos = [];
    if (r.francosQuitados) avisos.push(r.francosQuitados === 1 ? "se quitó 1 franco que tenía en esos días (vuelve a su cupo)" : `se quitaron ${r.francosQuitados} francos que tenía en esos días (vuelven a su cupo)`);
    if (rep && r.sinCubrir && r.sinCubrir.length) avisos.push(`${r.sinCubrir.length} día${r.sinCubrir.length === 1 ? "" : "s"} sin cubrir (${r.sinCubrir.map(fmtDM).join(", ")}): el reemplazo no puede`);
    toast(`Vacaciones cargadas: ${r.dias} días${r.partes > 1 ? " en 2 partes" : ""}, cuentan para ${f.per}.${avisos.length ? " Ojo: " + avisos.join("; ") + "." : ""}`, avisos.length > 0);
  }

  /* ============================================================
     API pública
       Registros.montar(elemento, { alCambiar, toast, soloVer })
     ============================================================ */
  window.Registros = {
    montar(el, o) {
      root = el; opts = o || {};
      root.classList.add("rg-root");
      wire();
      pintar();
      cargar();
    },
  };
})();
