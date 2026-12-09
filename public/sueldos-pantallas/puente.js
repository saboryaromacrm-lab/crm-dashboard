/* PUENTE DEL ERP (no se copia de la app: lo escribe el ERP). Las pantallas de sueldos se copiaron tal cual y piden a
   api.php, api_registros.php y api_asistencia.php como en la app; acá esos pedidos van a la API del ERP
   (/api/sueldos/…) con la sesión del panel, que el marco (src/modules/sueldos/pages/SueldosPage.jsx) presta en
   window.__erpSueldos. El cuerpo va como texto (lo lee el servidor tal cual, como php://input).
   Un 401 de Sueldos ({error:'no_auth'}: le sacaron el permiso) recarga el panel, que muestra lo que le quedó (en la app
   recargaba la página); otro 401 es la sesión del ERP vencida: avisa al panel, que vuelve al ingreso. En los dos el
   pedido queda sin respuesta: la pantalla no sigue.
   Abierta suelta (sin el marco del panel), lleva al panel. ERP_SUELDOS.v = quién mira (para la planilla). */
(function () {
  "use strict";
  var erp = null;
  try { erp = window.parent !== window ? window.parent.__erpSueldos : null; } catch (e) { erp = null; }
  if (!erp || !erp.yo) { window.top.location.replace("/sueldos"); throw new Error("Sueldos se abre desde el panel."); }
  var ARCHIVOS = /^(api|api_registros|api_asistencia)\.php(\?|$)/;
  var original = window.fetch.bind(window);
  window.fetch = function (url, op) {
    if (typeof url !== "string" || !ARCHIVOS.test(url)) return original(url, op);
    op = Object.assign({}, op);
    var h = new Headers(op.headers || {});
    h.set("Authorization", "Bearer " + erp.token());
    if (typeof op.body === "string") h.set("Content-Type", "text/plain;charset=UTF-8");
    op.headers = h;
    return original(erp.api + url, op).then(function (r) {
      if (r.status !== 401) return r;
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (d && d.error === "no_auth") window.top.location.reload(); else erp.sinSesion();
        return new Promise(function () {});
      });
    });
  };
  window.ERP_SUELDOS = {
    v: erp.yo.vista || {},
    esc: function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;" }[c]; }); },
  };
})();
