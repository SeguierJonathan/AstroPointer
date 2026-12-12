import { settings, saveSettings } from './settings.js';
import * as A from './astro.js';
import { buildCatalog, LINES } from './catalog.js';
import { Mount, servedByEsp } from './mount.js';
import { PhoneSensors } from './sensors.js';
import { SkyMap, PLANET_COLORS, drawMoonDisk } from './skymap.js';
import { PhoneCamera } from './camera.js';
import { initPhoto } from './photo.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const fmt = (d, n = 1) => (d == null || Number.isNaN(d) ? '—' : `${d.toFixed(n)}°`);

// ───────────── État ─────────────
const catalog = buildCatalog(A.julianDate(new Date()));
const byId = Object.fromEntries(catalog.map(o => [o.id, o]));
const state = { target: null, tracking: false, moonPhase: null, lst: 0, view: 'sky' };

const mount = new Mount();
const orient = new PhoneSensors(() => settings);   // téléphone fixé sur la monture, via l'ESP32
const camera = new PhoneCamera(mount);              // son appareil photo
const map = new SkyMap($('#skymap'), o => selectTarget(o), () => renderSkyTools());

function observerPos() {
  if (!settings.manualLoc && orient.gps) return { lat: orient.gps.lat, lon: orient.gps.lon };
  return { lat: settings.lat, lon: settings.lon };
}

// ───────────── Calcul des positions ─────────────
function computePositions() {
  const jd = A.julianDate(new Date());
  const { lat, lon } = observerPos();
  const lst = A.siderealTime(jd, lon);
  const sun = A.sunPosition(jd);
  const moon = A.moonPosition(jd);
  state.lst = lst;
  state.moonPhase = A.moonPhase(jd);

  for (const o of catalog) {
    let ra = o.ra, dec = o.dec;
    if (o.type === 'sun') ({ ra, dec } = sun);
    else if (o.type === 'moon') ({ ra, dec } = moon);
    else if (o.type === 'planet') ({ ra, dec } = A.planetPosition(o.id, jd));
    const h = A.equToHor(ra, dec, lat, lst);
    let alt = h.alt;
    if (o.type === 'moon') alt -= moon.parallax * Math.cos(alt * A.D2R); // parallaxe : la Lune est proche
    if (settings.refraction) alt += A.refraction(alt);
    o.pos = { ra, dec, az: h.az, alt };
  }
}

// ───────────── Rendu ─────────────
let dirty = true;
const invalidate = () => { dirty = true; };

function frame() {
  if (dirty && state.view === 'sky') {
    dirty = false;
    map.setData({
      objects: catalog, byId, lines: LINES, moonPhase: state.moonPhase,
      target: state.target,
      phone: orient.fresh ? { az: orient.az, alt: orient.alt } : null,
      mount: mount.connected ? { az: A.norm360(mount.az), alt: mount.alt } : null,
    });
    renderTarget();
  }
  requestAnimationFrame(frame);
}

function renderTarget() {
  const card = $('#target-card');
  const t = state.target;
  card.classList.toggle('has-target', !!t);
  if (!t) return;
  $('#t-kind').textContent = t.con ? `${t.kind} · ${t.con}` : t.kind;
  $('#t-name').textContent = t.name;
  $('#t-az').textContent = fmt(t.pos.az);
  $('#t-alt').textContent = fmt(t.pos.alt);

  const hint = $('#t-hint');
  if (orient.fresh) {
    $('#t-sep').textContent = fmt(A.separation(orient.az, orient.alt, t.pos.az, t.pos.alt));
  } else {
    $('#t-sep').textContent = '—';
  }
  if (t.pos.alt < 0) {
    hint.textContent = 'Sous l\'horizon pour le moment.';
    hint.className = 't-hint below';
  } else if (orient.fresh) {
    const dAz = A.norm180(t.pos.az - orient.az);
    const dAlt = t.pos.alt - orient.alt;
    const h = Math.abs(dAz) < 0.5 ? '' : `${dAz > 0 ? '→' : '←'} ${Math.abs(dAz).toFixed(1)}° ${dAz > 0 ? 'à droite' : 'à gauche'}`;
    const v = Math.abs(dAlt) < 0.5 ? '' : `${dAlt > 0 ? '↑' : '↓'} ${Math.abs(dAlt).toFixed(1)}° ${dAlt > 0 ? 'plus haut' : 'plus bas'}`;
    hint.textContent = h || v ? [h, v].filter(Boolean).join('   ') : '✓ Le téléphone vise la cible';
    hint.className = 't-hint';
  } else {
    hint.textContent = t.type === 'moon' ? `${state.moonPhase.name} · ${Math.round(state.moonPhase.fraction * 100)} % éclairée` : '';
    hint.className = 't-hint';
  }
}

function renderBadge(o) {
  const c = $('#t-badge');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const x = c.width / 2, y = c.height / 2;
  if (o.type === 'moon') { drawMoonDisk(ctx, x, y, 34, state.moonPhase); return; }
  const color = o.type === 'planet' ? PLANET_COLORS[o.id] : o.type === 'sun' ? '#ffd66e' : o.type === 'deep' ? '#8fb3ff' : '#f4f7ff';
  const g = ctx.createRadialGradient(x, y, 0, x, y, 42);
  g.addColorStop(0, color); g.addColorStop(o.type === 'deep' ? 0.05 : 0.22, color + 'aa'); g.addColorStop(1, color + '00');
  ctx.fillStyle = g;
  if (o.type === 'deep') { ctx.beginPath(); ctx.ellipse(x, y, 40, 18, -0.5, 0, Math.PI * 2); ctx.fill(); }
  else { ctx.beginPath(); ctx.arc(x, y, 42, 0, Math.PI * 2); ctx.fill(); }
  if (o.id === 'saturn') {
    ctx.strokeStyle = color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(x, y, 34, 9, -0.35, 0, Math.PI * 2); ctx.stroke();
  }
}

// ───────────── Cible et pilotage ─────────────
function selectTarget(o) {
  state.target = o;
  setTracking(false);
  renderBadge(o);
  invalidate();
  renderList();
  if (state.view !== 'sky') showView('sky');
  if (o.type === 'sun') toast('Attention : ne jamais observer le Soleil sans filtre adapté.', true);
}

function requireMount() {
  if (mount.connected) return true;
  toast('Monture non connectée — voir Réglages.', true);
  return false;
}

function gotoTarget() {
  const t = state.target;
  if (!t || !requireMount()) return false;
  if (t.pos.alt < -5) { toast(`${t.name} est sous l'horizon.`, true); return false; }
  mount.goto(t.pos.az, Math.max(t.pos.alt, -5));
  return true;
}

let trackTimer = null;
function setTracking(on) {
  clearInterval(trackTimer);
  state.tracking = on;
  $('#btn-track').setAttribute('aria-pressed', String(on));
  if (!on) return;
  if (!gotoTarget()) { setTracking(false); return; }
  trackTimer = setInterval(() => {
    if (camera.exposing) return;   // pas de mouvement pendant une pose : correction après la photo
    computePositions();
    if (state.target.pos.alt < -5) { setTracking(false); toast(`${state.target.name} s'est couché, suivi arrêté.`); return; }
    mount.goto(state.target.pos.az, state.target.pos.alt);
  }, Math.max(0.5, settings.trackInterval) * 1000);
}

$('#btn-goto').addEventListener('click', () => { if (gotoTarget()) toast(`Pointage vers ${state.target.name}`); });
$('#btn-track').addEventListener('click', () => setTracking(!state.tracking));
$$('[data-action="stop"]').forEach(b => b.addEventListener('click', () => { setTracking(false); mount.stop(); }));

// Croix directionnelle (appui long = répétition)
let jogStep = 1;
$$('#step button').forEach(b => b.addEventListener('click', () => {
  $$('#step button').forEach(x => x.classList.toggle('active', x === b));
  jogStep = parseFloat(b.dataset.step);
}));
$$('.pad-btn').forEach(btn => {
  let timer = null;
  const end = () => { clearInterval(timer); timer = null; btn.classList.remove('held'); };
  btn.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!requireMount()) return;
    setTracking(false);
    btn.classList.add('held');
    const jog = () => mount.jog(btn.dataset.axis, jogStep * Number(btn.dataset.dir));
    jog();
    timer = setInterval(jog, Math.max(250, jogStep * 60));
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, end));
});

$('#btn-sync-sensors').addEventListener('click', () => {
  if (!requireMount()) return;
  if (!orient.fresh) { toast('Pas de données du téléphone capteur.', true); return; }
  mount.sync(orient.az, orient.alt);
  toast(`Monture calée : az ${fmt(orient.az)}, haut ${fmt(orient.alt)}`);
});
$('#btn-sync-target').addEventListener('click', () => {
  if (!requireMount()) return;
  const t = state.target;
  if (!t) { toast('Choisis d\'abord la cible sur laquelle tu t\'alignes.', true); return; }
  computePositions();
  mount.sync(t.pos.az, t.pos.alt);
  toast(`Alignée sur ${t.name}`);
});
$('#btn-park').addEventListener('click', () => { if (requireMount()) { setTracking(false); mount.goto(0, 0); } });
$('#btn-release').addEventListener('click', () => { if (requireMount()) { setTracking(false); mount.release(); toast('Moteurs relâchés'); } });

// ───────────── Liste des objets ─────────────
let filter = 'all';
$$('#filters [data-filter]').forEach(b => b.addEventListener('click', () => {
  filter = b.dataset.filter;
  $$('#filters [data-filter]').forEach(x => x.classList.toggle('active', x === b));
  renderList();
}));
$('#search').addEventListener('input', renderList);
$('#only-visible').addEventListener('change', renderList);

const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function iconFor(o) {
  if (o.type === 'planet') return `<i style="width:12px;height:12px;background:${PLANET_COLORS[o.id]}"></i>`;
  if (o.type === 'moon') return '<i style="width:14px;height:14px;background:#f1ecdc"></i>';
  if (o.type === 'sun') return '<i style="width:14px;height:14px;background:#ffd66e;box-shadow:0 0 10px #ffd66e"></i>';
  if (o.type === 'deep') return '<i style="width:16px;height:9px;border:1.5px dashed #8fb3ff;transform:rotate(-30deg)"></i>';
  const s = Math.max(4, 9 - o.mag * 1.6);
  return `<i style="width:${s}px;height:${s}px;background:#f4f7ff;box-shadow:0 0 6px #cfe0ff"></i>`;
}

function renderList() {
  if (state.view !== 'objects') return;
  const q = strip($('#search').value.trim());
  const onlyVisible = $('#only-visible').checked;
  const list = catalog.filter(o => {
    if (filter === 'solar' && !['sun', 'moon', 'planet'].includes(o.type)) return false;
    if (filter === 'star' && o.type !== 'star') return false;
    if (filter === 'deep' && o.type !== 'deep') return false;
    if (onlyVisible && o.pos.alt < 0) return false;
    if (q && !strip(`${o.name} ${o.con || ''} ${o.kind}`).includes(q)) return false;
    return true;
  }).sort((a, b) => b.pos.alt - a.pos.alt);

  const ul = $('#object-list');
  if (!list.length) { ul.innerHTML = '<li class="empty">Aucun objet ne correspond.</li>'; return; }
  ul.innerHTML = list.map(o => `
    <li class="obj ${o.pos.alt < 0 ? 'down' : ''} ${state.target === o ? 'selected' : ''}" data-id="${o.id}">
      <span class="ico">${iconFor(o)}</span>
      <span class="txt"><span class="nm">${o.name}</span><span class="sub">${o.kind}${o.con ? ' · ' + o.con : ''} · mag ${o.mag.toFixed(1)}</span></span>
      <span class="pos"><b>${o.pos.alt >= 0 ? '↑ ' + o.pos.alt.toFixed(0) + '°' : 'couché'}</b><span class="muted">az ${o.pos.az.toFixed(0)}°</span></span>
    </li>`).join('');
}
$('#object-list').addEventListener('click', e => {
  const li = e.target.closest('[data-id]');
  if (li) selectTarget(byId[li.dataset.id]);
});

// ───────────── Navigation ─────────────
function showView(name) {
  state.view = name;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
  if (name === 'sky') { map.resize(); invalidate(); }
  if (name === 'objects') renderList();
  if (name === 'photo') photo.onShow();
}

// ───────────── Carte : dôme / vue 360° ─────────────
function setSkyMode(mode) {
  settings.skyMode = mode; saveSettings();
  $$('#sky-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  $('.map-wrap').classList.toggle('sphere', mode === 'sphere');
  map.setMode(mode);
  invalidate();
  renderSkyTools();
}
function renderSkyTools() {
  $('#btn-follow').setAttribute('aria-pressed', String(map.follow));
  const v = map.view;
  $('#meta-view').textContent = `${v.az.toFixed(0)}° · ${v.alt.toFixed(0)}° · champ ${v.fov.toFixed(0)}°`;
}
$$('#sky-mode button').forEach(b => b.addEventListener('click', () => setSkyMode(b.dataset.mode)));
$('#btn-follow').addEventListener('click', () => {
  if (!map.follow && !orient.fresh) toast('Pas de données du téléphone capteur.', true);
  map.setFollow(!map.follow);
  invalidate();
});
$('#btn-look-target').addEventListener('click', () => {
  const t = state.target;
  if (!t) { toast('Aucune cible.', true); return; }
  map.setFollow(false);
  map.lookAt(t.pos.az, Math.max(t.pos.alt, 5));
  invalidate();
});
$('#btn-zoom-in').addEventListener('click', () => map.zoom(1 / 1.4));
$('#btn-zoom-out').addEventListener('click', () => map.zoom(1.4));
$$('.tab').forEach(t => t.addEventListener('click', () => showView(t.dataset.view)));
$$('[data-goto]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); showView(a.dataset.goto); }));

// ───────────── Statuts ─────────────
function setChip(id, cls, title) {
  const el = $(id);
  el.classList.remove('ok', 'warn');
  if (cls) el.classList.add(cls);
  if (title) el.title = title;
}

const COMPASS = ['non fiable', 'faible', 'moyenne', 'haute'];

function renderStatus() {
  const espLabel = settings.simulate ? 'simulé' : { on: 'connecté', connecting: 'connexion…', off: 'injoignable' }[mount.state];
  setChip('#chip-mount', mount.state === 'on' ? 'ok' : mount.state === 'connecting' ? 'warn' : '', `ESP32 : ${espLabel}`);
  const phoneOk = mount.phone && orient.fresh;
  setChip('#chip-sensor', phoneOk ? (orient.accuracy != null && orient.accuracy < 2 ? 'warn' : 'ok') : mount.phone ? 'warn' : '',
    phoneOk ? `Téléphone capteur · boussole ${COMPASS[orient.accuracy] ?? '?'}` : 'Téléphone capteur non connecté');
  const gpsOk = orient.gpsFresh && !settings.manualLoc;
  setChip('#chip-gps', gpsOk ? 'ok' : 'warn', gpsOk ? `GPS du téléphone ±${Math.round(orient.gps.acc)} m` : 'Position manuelle ou dernière connue');

  const roPhone = orient.fresh ? `${fmt(orient.az)} · ${fmt(orient.alt)}` : (mount.phone ? 'pas de données' : 'non connecté');
  const roMount = mount.connected ? `${fmt(A.norm360(mount.az))} · ${fmt(mount.alt)}` : 'déconnectée';
  $('#ro-phone').textContent = $('#ro-phone-2').textContent = roPhone;
  $('#ro-mount').textContent = $('#ro-mount-2').textContent = roMount;
  $('#tab-photo-dot').hidden = !camera.busy;
  const c = camera.caps;
  $('#net-camera').textContent = !mount.phone ? '—' : !c ? 'pas d\'information'
    : !c.permission ? 'non autorisée' : `${c.busy ? 'série en cours' : 'prête'}${c.manual ? '' : ' (auto)'}${c.ip ? ` · ${c.ip}:${c.port}` : ''}`;
  $('#net-camera').className = c?.ok ? 'ok' : mount.phone ? 'bad' : '';

  const { lat, lon } = observerPos();
  $('#loc-info').textContent = settings.manualLoc
    ? `Position manuelle : ${lat.toFixed(4)}, ${lon.toFixed(4)}`
    : orient.gps ? `GPS du téléphone : ${lat.toFixed(4)}, ${lon.toFixed(4)} (±${Math.round(orient.gps.acc)} m)`
      : `En attente du GPS du téléphone… (dernière position : ${lat.toFixed(3)}, ${lon.toFixed(3)})`;

  // Réseau
  $('#net-state').textContent = espLabel;
  $('#net-state').className = mount.connected ? 'ok' : 'bad';
  $('#net-phone').textContent = !mount.connected ? '—'
    : mount.phone ? (orient.fresh ? `connecté · boussole ${COMPASS[orient.accuracy] ?? '?'}` : 'connecté, sans données') : 'non connecté';
  $('#net-phone').className = mount.phone && orient.fresh ? 'ok' : mount.connected ? 'bad' : '';
  $('#net-controllers').textContent = mount.connected ? String(mount.controllers) : '—';

  const now = new Date();
  $('#meta-time').textContent = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  $('#meta-lst').textContent = A.formatHMS(state.lst);
}

mount.addEventListener('change', () => {
  if (!mount.connected) orient.reset();
  invalidate(); renderStatus();
});
mount.addEventListener('error', e => toast(`ESP32 : ${e.detail}`, true));
mount.addEventListener('orient', e => orient.onOrient(e.detail));
mount.addEventListener('gps', e => orient.onGps(e.detail));
mount.addEventListener('info', e => renderWifi(e.detail));
mount.addEventListener('restarting', e => {
  toast(e.detail.mode === 'sta'
    ? 'L\'ESP32 redémarre sur ton réseau : rejoins-le puis ouvre http://astropointer.local'
    : 'L\'ESP32 redémarre en point d\'accès « AstroPointer »', false, 8000);
});
orient.addEventListener('gps', () => {
  const first = !orient._seen;
  orient._seen = true;
  settings.lat = +orient.gps.lat.toFixed(5); settings.lon = +orient.gps.lon.toFixed(5);
  saveSettings();
  if (!settings.manualLoc) { $('#set-lat').value = settings.lat; $('#set-lon').value = settings.lon; }
  if (first) { computePositions(); invalidate(); renderList(); }
  renderStatus();
});
let lastSensorUi = 0;
orient.addEventListener('change', () => {
  invalidate();
  const t = performance.now();
  if (t - lastSensorUi > 250) { lastSensorUi = t; renderStatus(); }
});

// ───────────── Réglages ─────────────
function bindSettings() {
  const fields = {
    '#set-host': ['host', 'value', String],
    '#set-simulate': ['simulate', 'checked', Boolean],
    '#set-manual': ['manualLoc', 'checked', Boolean],
    '#set-lat': ['lat', 'value', parseFloat],
    '#set-lon': ['lon', 'value', parseFloat],
    '#set-axis': ['axis', 'value', String],
    '#set-decl': ['declination', 'value', parseFloat],
    '#set-track': ['trackInterval', 'value', parseFloat],
    '#set-refraction': ['refraction', 'checked', Boolean],
  };
  const syncLocInputs = () => { $('#set-lat').disabled = $('#set-lon').disabled = !settings.manualLoc; };
  for (const [sel, [key, prop, cast]] of Object.entries(fields)) {
    const el = $(sel);
    el[prop] = settings[key];
    el.addEventListener('change', () => {
      const v = cast(el[prop]);
      if (typeof v === 'number' && Number.isNaN(v)) { el[prop] = settings[key]; return; }
      settings[key] = v;
      saveSettings();
      if (key === 'simulate' || key === 'host') connectMount();
      if (key === 'manualLoc') syncLocInputs();
      if (key === 'trackInterval' && state.tracking) setTracking(true);
      computePositions(); renderStatus(); invalidate();
    });
  }
  syncLocInputs();
}

function connectMount() { orient.reset(); mount.connect(settings.host.trim(), settings.simulate); }

// ───────────── Wi-Fi de l'ESP32 ─────────────
let wifiMode = 'ap';
function setWifiMode(mode) {
  wifiMode = mode;
  $$('#wifi-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  $('#wifi-sta-fields').hidden = mode !== 'sta';
  $('#wifi-help').textContent = mode === 'sta'
    ? 'L\'ESP32 rejoint ta box. Téléphone et PC se connectent à ce même réseau, puis on ouvre http://astropointer.local. Si le réseau est introuvable, l\'ESP32 repasse tout seul en point d\'accès.'
    : 'L\'ESP32 crée le réseau « AstroPointer » (mot de passe astropointer). Téléphone et PC s\'y connectent, puis on ouvre http://192.168.4.1. Idéal sur le terrain.';
}
function renderWifi(info) {
  $('#wifi-current').textContent = info.mode === 'sta' ? `réseau maison « ${info.ssid} »`
    : info.mode === 'ap' ? `point d'accès « ${info.ssid} »` : 'simulation';
  $('#wifi-address').textContent = info.mode === 'sim' ? '—' : `http://${info.ip} · http://${info.host}`;
  $('#fw-version').textContent = info.version && info.version !== 'sim' ? `firmware ${info.version} ·` : '';
  setWifiMode(info.savedMode || (info.mode === 'sta' ? 'sta' : 'ap'));
  if (info.savedSsid) $('#wifi-ssid').value = info.savedSsid;
}
$$('#wifi-mode button').forEach(b => b.addEventListener('click', () => setWifiMode(b.dataset.mode)));
$('#btn-wifi').addEventListener('click', () => {
  if (!requireMount()) return;
  const ssid = $('#wifi-ssid').value.trim();
  if (wifiMode === 'sta' && !ssid) { toast('Indique le nom du réseau.', true); return; }
  mount.setWifi(wifiMode, ssid, $('#wifi-pass').value);
  $('#wifi-pass').value = '';
});
$('#btn-reconnect').addEventListener('click', () => { connectMount(); toast('Connexion…'); });

function applyNight() { document.body.classList.toggle('night', settings.night); }
$('#btn-night').addEventListener('click', () => { settings.night = !settings.night; saveSettings(); applyNight(); });

// ───────────── Toast ─────────────
let toastTimer;
function toast(msg, error = false, duration = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('error', error);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

// ───────────── Photo ─────────────
const photo = initPhoto({ camera, settings, saveSettings, toast, getTarget: () => state.target });
for (const ev of ['caps', 'seq', 'shot']) camera.addEventListener(ev, renderStatus);

// ───────────── Démarrage ─────────────
applyNight();
bindSettings();
setSkyMode(settings.skyMode === 'sphere' ? 'sphere' : 'dome');
$('#web-note').hidden = location.protocol !== 'https:';
$('#host-field').hidden = servedByEsp;   // servie par l'ESP32 : l'adresse est connue
setWifiMode('ap');
computePositions();
connectMount();
navigator.wakeLock?.request('screen').catch(() => {});

// Liens directs pour le développement : #objets, #controle, #photo, #reglages, ?cible=jupiter
const startView = { '#objets': 'objects', '#controle': 'control', '#photo': 'photo', '#reglages': 'settings' }[location.hash];
const startTarget = byId[new URLSearchParams(location.search).get('cible')];
if (startTarget) selectTarget(startTarget);
if (startView) showView(startView);

setInterval(() => { computePositions(); renderStatus(); invalidate(); }, 1000);
setInterval(renderList, 10000);
renderStatus();
requestAnimationFrame(frame);
