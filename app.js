'use strict';
// Solo lee el reloj de healthchecks.io. La alerta la manda healthchecks.io aunque esta app no se abra nunca.
const API = 'https://healthchecks.io/api/v3/checks/';
const ZONA = 'America/Mexico_City';
const GUARDAR_DIAS = 14;
const $ = id => document.getElementById(id);
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let cuenta = leer('cuenta', null);      // {llave, id}
let vistos = leer('vistos', {});        // número de aviso -> [hora, cámara o null si no es de cámara, 'persona' | 'movimiento', ¿reinició el reloj?]
let nombres = leer('nombres', {});      // cámara -> nombre puesto en la app
let ocultas = leer('ocultas', {});      // cámara -> hora en que se quitó
let falsos = leer('falsos', {});        // número de aviso -> 1 si se marcó como falso
let reloj = null, error = '', elegida = null, vista = '', leyendo = false;

const fmt = (t, o) => new Date(t).toLocaleString('es-MX', { timeZone: ZONA, ...o });
const hora = t => fmt(t, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dia = t => fmt(t, { weekday: 'long', day: 'numeric', month: 'long' });
const cuando = t => dia(t) === dia(Date.now()) ? hora(t)
  : dia(t) === dia(Date.now() - 864e5) ? 'ayer, ' + hora(t)
  : dia(t) === dia(Date.now() + 864e5) ? 'mañana, ' + hora(t) : dia(t) + ', ' + hora(t);
function dur(ms) {
  const m = Math.floor(ms / 6e4), h = Math.floor(m / 60);
  return m < 1 ? 'un momento' : h >= 48 ? `${Math.floor(h / 24)} días` : h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

async function pedir(ruta, opciones = {}, llave = cuenta.llave) {
  const r = await fetch(API + ruta, { ...opciones, headers: { 'X-Api-Key': llave }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r;
}

// El atajo manda {"titulo": "Person Detected", "camara": "[01-01 12:00:00] Camara 1"}
function interpretar(texto) {
  if (texto.startsWith('app:')) return [null, ''];
  let cam = texto, titulo = '';
  try { const j = JSON.parse(texto); cam = String(j.camara ?? ''); titulo = String(j.titulo ?? ''); } catch { /* texto simple */ }
  cam = cam.replace(/^[\s\S]*\[\d\d-\d\d \d\d:\d\d:\d\d\]/, '').trim().split('\n')[0].slice(0, 60);
  return [cam || 'Sin nombre', /person|humano/i.test(titulo) ? 'persona' : 'movimiento'];
}

async function actualizar() {
  if (!cuenta || leyendo) return;
  leyendo = true;
  const actual = cuenta;
  try {
    const [c, p] = await Promise.all([pedir(actual.id).then(r => r.json()), pedir(actual.id + '/pings/').then(r => r.json())]);
    const nuevos = p.pings.filter(x => ['success', 'ign'].includes(x.type) && !vistos[x.n]);
    const cola = [...nuevos];
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let x; (x = cola.shift());) {
        let dato = ['Sin nombre', 'movimiento'];
        if (x.body_url) {
          try { dato = interpretar(await (await pedir(`${actual.id}/pings/${x.n}/body`)).text()); }
          catch (e) { if (e.status !== 404) continue; }   // se reintenta en la siguiente lectura
        }
        if (cuenta === actual) vistos[x.n] = [Date.parse(x.date), ...dato, x.type === 'success'];
      }
    }));
    if (cuenta !== actual) return;
    const limite = Date.now() - GUARDAR_DIAS * 864e5;
    for (const n in vistos) if (vistos[n][0] < limite) { delete vistos[n]; delete falsos[n]; }
    guardar('vistos', vistos); guardar('falsos', falsos);
    reloj = c; error = '';
  } catch (e) {
    if (cuenta !== actual) return;
    if (e.status === 401 || e.status === 403) { salir('La llave ya no funciona. Pega una nueva.'); return; }
    error = e.status === 404 ? 'El reloj ya no existe en healthchecks.io.' : 'No pude consultar el reloj. Revisa tu internet.';
  } finally { leyendo = false; }
  pintar();
}

function camaras() {
  const m = new Map();
  for (const [n, [t, c, tipo, cuenta]] of Object.entries(vistos)) {
    if (c === null || (ocultas[c] && t <= ocultas[c])) continue;
    if (!m.has(c)) m.set(c, []);
    m.get(c).push({ n, t, tipo, cuenta });
  }
  for (const l of m.values()) l.sort((a, b) => b.t - a.t);
  return [...m].sort((a, b) => b[1][0].t - a[1][0].t);
}
// Último aviso que reinició el reloj y no se marcó como falso
function ultimo(soloPersona) {
  return Object.entries(vistos).filter(([n, v]) => v[1] !== null && v[3] && !falsos[n] && (!soloPersona || v[2] === 'persona'))
    .map(([, v]) => v).sort((a, b) => b[0] - a[0])[0];
}
const nombre = c => nombres[c] || c;

function estado() {
  if (!reloj) return error ? ['mal', 'Sin conexión', error] : ['', 'Cargando…', ''];
  const ult = ultimo(false), per = ultimo(true);
  let donde = ult ? `Última vez: ${nombre(ult[1])}, ${cuando(ult[0])}.` : '';
  if (ult && ult[2] !== 'persona') donde += per ? ` Última persona confirmada: ${nombre(per[1])}, ${cuando(per[0])}.` : ' Es movimiento, sin persona confirmada.';
  if (error) return ['av', 'Datos sin actualizar', `${error} ${donde}`];
  if (reloj.status === 'paused') return ['av', 'Alertas en pausa', `Se reactivan solas con el siguiente aviso que cuente. ${donde}`];
  if (reloj.status === 'new') return ['av', 'Esperando el primer aviso', 'El reloj arranca cuando llegue.'];
  if (reloj.status === 'down') return ['mal', ult ? `Sin movimiento hace ${dur(Date.now() - ult[0])}` : 'Sin movimiento', `${donde} Revisa que todo esté bien.`];
  const fin = Date.parse(reloj.next_ping) + reloj.grace * 1000;
  const prox = dia(fin) === dia(Date.now()) ? `Alerta a las ${hora(fin)} si nadie se mueve.` : `Por hoy ya no hay alertas. La siguiente posible: ${cuando(fin)}.`;
  return ['ok', ult ? `Movimiento hace ${dur(Date.now() - ult[0])}` : 'Reloj en marcha', `${donde} ${prox}`];
}

function pon(el, t) { if (el.textContent !== t) el.textContent = t; }
function crear(tag, clase, texto) { const e = document.createElement(tag); if (clase) e.className = clase; e.textContent = texto; return e; }

function pintar() {
  const h = parseInt(hora(Date.now()), 10);
  pon($('saludo'), h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches');
  pon($('fecha'), dia(Date.now()));
  const [clase, titulo, detalle] = estado();
  $('est').className = 'e ' + clase; pon($('et'), titulo); pon($('ed'), detalle.trim());
  const lista = camaras();
  $('cams').replaceChildren(...lista.map(([c, t]) => {
    const b = crear('button', 'k', '');
    b.append(crear('span', '', nombre(c)), crear('span', 's', cuando(t[0].t) + (t[0].cuenta ? '' : ' · no cuenta')));
    b.onclick = () => { elegida = c; $('alias').value = nombre(c); ir('camara'); };
    return b;
  }));
  $('pausar').hidden = !reloj || !['up', 'grace', 'down'].includes(reloj.status);
  $('reactivar').hidden = !reloj || reloj.status !== 'paused';
  if (vista === 'camara') {
    pon($('cn'), nombre(elegida));
    const t = lista.find(x => x[0] === elegida)?.[1] ?? [];
const mov = t.filter(x => x.tipo === 'movimiento'), f = mov.filter(x => falsos[x.n]).length;
    pon($('resumen'), mov.length ? `${mov.length} de movimiento, ${f} ${f === 1 ? 'falso' : 'falsos'}. Marcar un falso no cambia la hora de la alerta.` : '');
    $('ch').replaceChildren(...t.slice(0, 30).map(x => {
      const li = crear('li', falsos[x.n] ? 'f' : '', '');
      li.append(crear('span', '', `${cuando(x.t)} · ${x.tipo}${x.cuenta ? '' : ' · no cuenta'}`));
      if (x.tipo === 'movimiento') {
        const b = crear('button', '', falsos[x.n] ? 'Deshacer' : 'Fue falso');
        b.onclick = () => { if (falsos[x.n]) delete falsos[x.n]; else falsos[x.n] = 1; guardar('falsos', falsos); pintar(); };
        li.append(b);
      }
      return li;
    }));
  }
  if (reloj) pon($('info'), `Reloj: ${reloj.name || 'sin nombre'}. Las alertas las manda healthchecks.io aunque esta app esté cerrada.`);
}

function ir(v, historia = true) {
  vista = v;
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== v;
  scrollTo(0, 0);
  if (historia) history.pushState({ v }, '');
  pintar();
}
addEventListener('popstate', e => ir(!cuenta ? 'conectar' : e.state?.v === 'camara' && !elegida ? 'inicio' : e.state?.v || 'inicio', false));
document.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => ir(b.dataset.ir); });

function salir(mensaje = '') {
  localStorage.clear();
  cuenta = null; reloj = null; vistos = {}; nombres = {}; ocultas = {}; falsos = {}; elegida = null; error = '';
  $('llave').value = ''; $('reloj').hidden = true; $('reloj').replaceChildren();
  ir('conectar', false); pon($('ec'), mensaje);
}
$('salir').onclick = () => { if (confirm('Se borra la llave de este teléfono. Las alertas siguen funcionando.')) salir(); };

$('fc').onsubmit = async e => {
  e.preventDefault();
  const llave = $('llave').value.trim(), sel = $('reloj');
  pon($('ec'), 'Conectando…');
  try {
    if (sel.hidden) {
      const { checks } = await (await pedir('', {}, llave)).json();
      if (!checks.length) { pon($('ec'), 'Esa cuenta todavía no tiene ningún reloj.'); return; }
      if (!checks[0].uuid) { pon($('ec'), 'Esa llave es de solo lectura. Usa la que dice "API key".'); return; }
      sel.replaceChildren(...checks.map(c => new Option(c.name || 'Sin nombre', c.uuid)));
      if (checks.length > 1) { sel.hidden = false; pon($('ec'), 'Elige el reloj y toca Conectar.'); return; }
    }
    cuenta = { llave, id: sel.value };
    guardar('cuenta', cuenta);
    $('llave').value = ''; pon($('ec'), '');
    history.replaceState({ v: 'inicio' }, ''); ir('inicio', false); actualizar();
  } catch (err) {
    pon($('ec'), err.status === 401 ? 'Esa llave no es válida.' : 'No me pude conectar. Intenta otra vez.');
  }
};

async function accion(boton, f) {
  boton.disabled = true;
  try { await f(); await actualizar(); } catch { alert('No se pudo. Intenta otra vez.'); } finally { boton.disabled = false; }
}
$('pausar').onclick = () => {
  if (confirm('¿Pausar? No habrá alertas hasta el siguiente aviso que cuente.')) accion($('pausar'), () => pedir(cuenta.id + '/pause', { method: 'POST' }));
};
$('reactivar').onclick = () => accion($('reactivar'), async () => {
  const r = await fetch(reloj.ping_url, { method: 'POST', body: 'app: reactivado' });   // el reloj cuenta desde ahora
  if (!r.ok) throw new Error();
});
$('fn').onsubmit = e => {
  e.preventDefault();
  const v = $('alias').value.trim();
  if (v && v !== elegida) nombres[elegida] = v; else delete nombres[elegida];
  guardar('nombres', nombres); $('alias').value = nombre(elegida); pintar();
};
$('quitar').onclick = () => {
  if (!confirm('Volverá a aparecer si manda otro aviso.')) return;
  ocultas[elegida] = Date.now(); guardar('ocultas', ocultas); ir('inicio');
};

history.replaceState({ v: cuenta ? 'inicio' : 'conectar' }, '');
ir(cuenta ? 'inicio' : 'conectar', false);
actualizar();
setInterval(() => { if (!document.hidden) actualizar(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) actualizar(); });
