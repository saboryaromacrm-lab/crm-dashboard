// COPIA LAS PANTALLAS DE SUELDOS desde la app de sueldos (sueldoscoff), sin tocarlas: así el módulo Sueldos del ERP se
// ve y funciona exactamente igual. Un cambio de pantalla en la app llega acá volviendo a correr este script.
//   - assets/js/app.js, assets/js/registros.js, assets/css/styles.css e img/ → public/sueldos-pantallas/…
//   - index.php (la parte de la app, sin el ingreso: entra el usuario del panel) → public/sueldos-pantallas/index.html
//   - asistencia.php (la planilla) → public/sueldos-pantallas/asistencia.html
// Cada pedazo de PHP de esas páginas se traduce con la tabla TRADUCCION (los valores salen de /api/sueldos/yo, que el
// panel le pasa a la página); si aparece uno que no está, el script se frena: hay que agregarlo a mano, viendo qué hace.
// Lo del ERP no se copia ni se pisa: puente.js (los pedidos van a la API del ERP con la sesión del panel) y
// assets/css/erp.css (la piel). Si una pantalla nueva se ve fuera de lugar, se ajusta en erp.css, nunca en lo copiado.
//
//   node scripts/sincronizar-sueldos.mjs [ruta a sueldoscoff]   (por defecto ../../sueldoscoff)
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const APP = path.resolve(process.argv[2] || '../../sueldoscoff');
const PUB = path.resolve('public/sueldos-pantallas');
let commit = '';
try { commit = execSync('git log -1 --format=%h', { cwd: APP }).toString().trim(); } catch { /* sin git */ }

for (const f of ['assets/js/app.js', 'assets/js/registros.js', 'assets/css/styles.css', 'img/logo.png', 'img/logo2.jpg']) {
  fs.mkdirSync(path.dirname(path.join(PUB, f)), { recursive: true });
  fs.copyFileSync(path.join(APP, f), path.join(PUB, f));
}

/* PARCHES DEL ERP sobre lo copiado (se aplican al final, con las páginas ya armadas): los enlaces entre páginas y los
   textos que hablan de la app suelta. Cada uno tiene que encontrar su
   texto UNA sola vez: si la app cambió y no lo encuentra, el script se frena. */
const PARCHES = [
  {
    archivo: 'assets/js/app.js',
    porque: 'la planilla se abre en el panel, en la misma pestaña (una pestaña nueva no tiene la sesión de esta: la del ERP es por pestaña)',
    buscar: 'href="asistencia.php" target="_blank" rel="noopener"',
    poner: 'href="/sueldos?planilla=1" target="_top"',
  },
  {
    archivo: 'index.html',
    porque: 'la planilla del menú, igual que el botón de la Liq. semanal',
    buscar: 'href="asistencia.php" id="sbPlanilla"',
    poner: 'href="/sueldos?planilla=1" target="_top" id="sbPlanilla"',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'moverse por el menú del ERP no recarga la página (no hay beforeunload): el marco pregunta si hay renglones sin guardar',
    buscar: 'window.addEventListener("beforeunload", (e) => { if (semPend.size) { e.preventDefault(); e.returnValue = ""; } });',
    poner: 'window.addEventListener("beforeunload", (e) => { if (semPend.size) { e.preventDefault(); e.returnValue = ""; } }); window.__sinGuardar = () => semPend.size > 0;',
  },
  /* TEXTOS que hablan de la app suelta (PIN, asistencia.php, install.php) y en el ERP no aplican. */
  {
    archivo: 'assets/js/app.js',
    porque: 'en el ERP la planilla no es una página aparte con PIN',
    buscar: 'Hay una <b>planilla aparte</b> (<span class="mono">asistencia.php</span>) con su propio PIN.',
    poner: 'Hay una <b>planilla aparte</b> (en el menú, <b>Planilla de asistencias</b>), con su propio permiso.',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'Cómo funciona › Usuarios: en el ERP se entra con el usuario del ERP',
    buscar: '"Cada persona con su nombre y su PIN de 4 dígitos."',
    poner: '"Cada persona entra con su usuario del ERP."',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'Cómo funciona › Usuarios: los usuarios se crean en el ERP',
    buscar: 'En <b>Usuarios y permisos</b> (solo lo ve el dueño) creás a cada persona: nombre y <b>PIN de 4 números</b>.',
    poner: 'Los usuarios se crean en el ERP (<b>Sistema › Usuarios y roles</b>). En <b>Usuarios y permisos</b> (solo lo ve el dueño) le das a cada uno el acceso a Sueldos con <b>Dar acceso</b>.',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'Cómo funciona › Usuarios: cómo se entra',
    buscar: '`Para entrar: tocan su nombre y ponen su PIN. Quien solo tiene la <b>Planilla</b> va directo a la planilla.`,',
    poner: '`Entran al ERP con su clave y van a <b>Sueldos</b>. Quien solo tiene la <b>Planilla</b> va directo a la planilla. Si recién le das acceso, ve Sueldos en el menú al recargar el ERP.`,',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'Cómo funciona › Usuarios: el dueño es el superadmin',
    buscar: 'El dueño entra con el PIN de siempre y es el único que administra usuarios.',
    poner: 'El dueño es el superadmin del ERP y es el único que administra los accesos.',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'en el ERP las tablas las crea la actualización, no install.php',
    buscar: 'Si es la primera vez después de actualizar, entrá una vez a <b>install.php</b> para crear las tablas nuevas.',
    poner: 'Recargá la página. Si sigue, avisale a quien mantiene el ERP con este detalle.',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'en el ERP el adelanto va a la ficha del empleado elegido en la caja',
    buscar: 'Cada uno va al empleado <b>con el mismo nombre</b>',
    poner: 'Cada uno va a la ficha del <b>empleado que se eligió en la caja</b>; los de antes, sin empleado elegido, al <b>de su mismo nombre</b>',
  },
  /* USUARIOS: en el ERP son los del panel (se crean en Sistema › Usuarios y roles, con su clave). Acá el dueño solo les
     da el acceso a Sueldos (src/sueldos/servidor/acciones_erp.ts). El nombre, el PIN, «+ Nuevo usuario» y el ✕ de borrar
     los esconde erp.css; estos parches cambian los textos y suman «Sin acceso» (usuario del ERP que todavía no entra). */
  {
    archivo: 'assets/js/app.js',
    porque: 'la ayuda de Usuarios habla del ERP, no del PIN',
    buscar: 'Cada persona entra tocando su nombre y poniendo su <b>PIN de 4 dígitos</b>. Ve solo las secciones que le habilites. Los cambios valen desde su próximo clic.',
    poner: 'Son los usuarios del ERP: se crean en <b>Sistema › Usuarios y roles</b> y entran con su clave de siempre. Acá se les da el acceso a Sueldos: cada uno ve solo las secciones que le habilites. Los cambios valen desde su próximo clic; a quien recién le das acceso, Sueldos le aparece en el menú al recargar el ERP.',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'el dueño de Sueldos es el superadmin del ERP',
    buscar: '<b>Dueño</b><div class="sub">PIN de la configuración</div>',
    poner: '<b>Superadmin</b><div class="sub">del ERP: es el dueño</div>',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'sin usuarios: se crean en el ERP',
    buscar: 'Todavía no hay usuarios. Creá uno con <b>+ Nuevo usuario</b>.',
    poner: 'No hay otros usuarios en el ERP. Se crean en <b>Sistema › Usuarios y roles</b>.',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'un usuario del ERP sin acceso a Sueldos se ve como tal',
    buscar: '${u.activo ? `<span class="badge bg">Activo</span>` : `<span class="badge bgr">Desactivado</span>`}',
    poner: '${u.activo ? `<span class="badge bg">Activo</span>` : u.sinAcceso ? `<span class="badge bgr">Sin acceso</span>` : `<span class="badge bgr">Desactivado</span>`}',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'a un usuario sin acceso se le da con «Dar acceso» (el formulario), no con «Activar»',
    buscar: 'data-usredit="${u.id}">Editar</button>\n          <button class="btn-sec" data-usract="${u.id}">${u.activo ? "Desactivar" : "Activar"}</button>',
    poner: 'data-usredit="${u.id}">${u.sinAcceso ? "Dar acceso" : "Editar"}</button>\n          ${u.sinAcceso ? "" : `<button class="btn-sec" data-usract="${u.id}">${u.activo ? "Desactivar" : "Activar"}</button>`}',
  },
  {
    archivo: 'assets/js/app.js',
    porque: 'el formulario solo da el acceso a Sueldos',
    buscar: '${f.id ? `Editar usuario: ${esc(f.nombre)}` : "Nuevo usuario"}',
    poner: '${f.id ? `Acceso a Sueldos: ${esc(f.nombre)}` : "Nuevo usuario"}',
  },
];

/* Cada etiqueta PHP → `si` (abre un bloque que se escribe solo si se cumple, hasta su endif), `html` (texto en la
   página) o `js` (adentro de un <script>). V = los valores de quien mira (puente.js, de /api/sueldos/yo). */
const TRADUCCION = {
  // index.php
  "<?= date('Y') ?>": { html: 'new Date().getFullYear()' },
  // asistencia.php
  '<?php if ($PUEDE_REG): ?>': { si: 'V.puedeReg' },
  '<?php if ($PUEDE_PAGO): ?>': { si: 'V.puedePago' },
  '<?php if ($PUEDE_TURNO): ?>': { si: 'V.puedeTurno' },
  '<?php if ($TIENE_APP): ?>': { si: 'V.tieneApp' },
  "<?= htmlspecialchars($YO['nombre']) ?>": { html: 'ERP_SUELDOS.esc(V.nombre)' },
  "<?= $PUEDE_MARCAR ? 'true' : 'false' ?>": { js: '!!ERP_SUELDOS.v.puedeMarcar' },
  "<?= permiso('registros') >= NIVEL_EDITAR ? 'true' : 'false' ?>": { js: '!!ERP_SUELDOS.v.puedeRegEditar' },
};
const ENDIF = '<?php endif; ?>';
const PUENTE = '<script src="puente.js?v=1"></script>';
const PIEL = '<link rel="stylesheet" href="assets/css/erp.css?v=1">';
const escribir = (expr) => `<script>(function(V){document.write(${expr})})(ERP_SUELDOS.v)</script>`;

function traducir(nombre, html) {
  let o = '', i = 0;
  const re = /<\?(?:php|=)[\s\S]*?\?>/g;
  for (let m; (m = re.exec(html)); ) {
    const t = TRADUCCION[m[0]];
    if (!t) throw new Error(`${nombre}: no sé traducir ${JSON.stringify(m[0])}`);
    o += html.slice(i, m.index);
    i = m.index + m[0].length;
    const enScript = o.lastIndexOf('<script') > o.lastIndexOf('</script>');
    if (t.si) {
      const fin = html.indexOf(ENDIF, i);
      const dentro = html.slice(i, fin);
      if (fin < 0 || /<\?/.test(dentro)) throw new Error(`${nombre}: el bloque ${m[0]} no cierra o tiene PHP adentro`);
      if (enScript) throw new Error(`${nombre}: ${m[0]} adentro de un <script>`);
      o += `<script>if(${t.si.replace(/\bV\./g, 'ERP_SUELDOS.v.')})document.write(${JSON.stringify(dentro).replace(/<\//g, '<\\/')})</script>`;
      i = fin + ENDIF.length;
      re.lastIndex = i;
    } else if (enScript) {
      if (!t.js) throw new Error(`${nombre}: ${m[0]} adentro de un <script> y no tiene traducción para JS`);
      o += t.js;
    } else {
      if (!t.html) throw new Error(`${nombre}: ${m[0]} en la página y no tiene traducción para HTML`);
      o += escribir(t.html);
    }
  }
  if (/<\?/.test(html.slice(i))) throw new Error(`${nombre}: quedó PHP sin traducir`);
  return o + html.slice(i);
}

/** El <head> de la página, con el puente (antes que cualquier pedido) y la piel del ERP (después de la de la app). */
function cabeza(nombre, html) {
  const ini = html.indexOf('<!doctype html>'), fin = html.indexOf('</head>');
  if (ini < 0 || fin < ini) throw new Error(`${nombre} cambió: no encuentro el <head>`);
  return html.slice(ini, fin).replace('<meta charset="utf-8">', `<meta charset="utf-8">\n${PUENTE}`) + PIEL + '\n';
}

const marca = `<!-- GENERADO desde la app de sueldos${commit ? ' @ ' + commit : ''} por crm-dashboard/scripts/sincronizar-sueldos.mjs. NO EDITAR A MANO. -->\n`;

// index.php: <head> + la parte de la app (entre "<?php else: ?>" y el último "<?php endif; ?>")
const index = fs.readFileSync(path.join(APP, 'index.php'), 'utf8');
const ini = index.indexOf('<?php else: ?>'), fin = index.lastIndexOf(ENDIF);
if (ini < 0 || fin < ini) throw new Error('index.php cambió: no encuentro la parte de la app');
fs.writeFileSync(path.join(PUB, 'index.html'), marca + cabeza('index.php', index) + '</head>\n<body class="app">\n'
  + traducir('index.php', index.slice(ini + '<?php else: ?>'.length, fin)) + '\n</body>\n</html>\n');

// asistencia.php: todo lo que va después del bloque PHP del principio
const asis = fs.readFileSync(path.join(APP, 'asistencia.php'), 'utf8');
// «Ir a la app» vuelve a Sueldos en el panel (index.php no existe acá; y así la dirección deja de decir ?planilla=1)
const IR_APP = '<a href="index.php">Ir a la app</a>';
if (asis.split(IR_APP).length !== 2) throw new Error('asistencia.php cambió: no encuentro «Ir a la app» una sola vez');
const resto = asis.slice(asis.indexOf('?>') + 2).replace(IR_APP, '<a href="/sueldos" target="_top">Ir a la app</a>');
fs.writeFileSync(path.join(PUB, 'asistencia.html'), marca + cabeza('asistencia.php', resto)
  + traducir('asistencia.php', resto.slice(resto.indexOf('</head>'))));

for (const p of PARCHES) {
  const ruta = path.join(PUB, p.archivo);
  const txt = fs.readFileSync(ruta, 'utf8');
  const veces = txt.split(p.buscar).length - 1;
  if (veces !== 1) throw new Error(`Parche del ERP en ${p.archivo} (${p.porque}): el texto aparece ${veces} veces, no 1: ${JSON.stringify(p.buscar)}`);
  fs.writeFileSync(ruta, txt.replace(p.buscar, () => p.poner));
}

console.log(`Pantallas de sueldos copiadas${commit ? ' (app de sueldos @ ' + commit + ')' : ''} en public/sueldos-pantallas`);
