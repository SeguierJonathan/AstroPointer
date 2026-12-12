// Vue « Photo » : prise de vue avec le téléphone, galerie, empilement.
import { parsePhoto } from './camera.js';
import { Stacker } from './stack.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function fmtExp(s) {
  if (s >= 1) return `${s.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s`;
  return `1/${Math.round(1 / s)} s`;
}
function fmtDuration(s) {
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m} min ${r} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

export function initPhoto({ camera, settings, saveSettings, toast, getTarget }) {
  const stacker = new Stacker();
  let frame = 'light';
  const selected = new Set();
  const local = new Map();      // photos ajoutées depuis cet appareil : nom → { blob, url, dark }
  let renderOpts = { black: 1, stretch: 0.55, sat: 1.2, flatten: true };

  // ───────────── Sous-onglets (mobile) ─────────────
  function showPanel(name) {
    $$('#photo-tabs button').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
    $$('#view-photo [data-panel]').forEach(p => p.classList.toggle('shown', p.dataset.panel === name));
  }
  $$('#photo-tabs button').forEach(b => b.addEventListener('click', () => showPanel(b.dataset.panel)));
  showPanel('capture');

  // ───────────── Prise de vue ─────────────
  const inputs = {
    '#cap-exp': 'capExp', '#cap-iso': 'capIso', '#cap-count': 'capCount', '#cap-interval': 'capInterval',
  };
  for (const [sel, key] of Object.entries(inputs)) {
    const el = $(sel);
    el.value = settings[key];
    el.addEventListener('change', () => {
      const v = parseFloat(el.value);
      if (Number.isNaN(v)) { el.value = settings[key]; return; }
      settings[key] = v; saveSettings(); clampToCaps(); renderCapture();
    });
  }
  $('#cap-raw').checked = settings.capRaw;
  $('#cap-raw').addEventListener('change', () => { settings.capRaw = $('#cap-raw').checked; saveSettings(); });

  function setFrame(f) {
    frame = f;
    $$('#cap-frame button').forEach(b => b.classList.toggle('active', b.dataset.frame === f));
    $('#cap-frame-help').textContent = f === 'dark'
      ? 'Images noires : cache l\'objectif, mêmes pose et ISO que les brutes. Elles retirent les pixels chauds et le bruit fixe du capteur.'
      : 'Images du ciel à empiler. Plus il y en a, moins il y a de bruit : 20 poses de 2 s valent mieux qu\'une seule de 40 s qui file.';
    renderCapture();
  }
  $$('#cap-frame button').forEach(b => b.addEventListener('click', () => setFrame(b.dataset.frame)));

  function clampToCaps() {
    const c = camera.caps;
    if (!c) return;
    const exp = Math.min(c.expMax / 1000, Math.max(c.expMin / 1000, settings.capExp));
    const iso = Math.min(c.isoMax, Math.max(c.isoMin, settings.capIso));
    if (exp !== settings.capExp) { settings.capExp = +exp.toFixed(3); $('#cap-exp').value = settings.capExp; }
    if (iso !== settings.capIso) { settings.capIso = iso; $('#cap-iso').value = iso; }
    saveSettings();
  }

  function renderCapture() {
    const c = camera.caps;
    const note = $('#cam-note');
    const state = $('#cam-state');
    if (!camera.mount.connected) { note.hidden = false; note.textContent = 'ESP32 non connecté.'; }
    else if (!camera.mount.phone) { note.hidden = false; note.textContent = 'Téléphone capteur non connecté : lance l\'app sur le téléphone fixé à la monture.'; }
    else if (!c) { note.hidden = false; note.textContent = 'En attente des informations de l\'appareil photo… (app du téléphone à jour ?)'; }
    else if (!c.permission) { note.hidden = false; note.textContent = 'L\'app du téléphone n\'a pas l\'autorisation d\'utiliser la caméra.'; }
    else if (!c.manual) { note.hidden = false; note.textContent = 'Ce téléphone ne permet pas la pose manuelle : il choisit lui-même pose et ISO.'; }
    else note.hidden = true;

    state.textContent = c ? (c.busy ? 'en cours' : 'prête') : '';
    state.className = 'cam-state ' + (c?.busy ? 'busy' : c?.ok ? 'ok' : '');

    if (c) {
      $('#cap-exp').min = c.expMin / 1000; $('#cap-exp').max = c.expMax / 1000;
      $('#cap-iso').min = c.isoMin; $('#cap-iso').max = c.isoMax;
      $('#cap-limits').textContent = `Ce téléphone : pose ${fmtExp(c.expMin / 1000)} à ${fmtExp(c.expMax / 1000)}, ISO ${c.isoMin} à ${c.isoMax}` +
        (c.width ? ` · ${c.width}×${c.height}` : '');
    } else $('#cap-limits').textContent = '';
    $('#cap-raw-field').hidden = !c?.raw;

    const total = settings.capCount * settings.capExp + Math.max(0, settings.capCount - 1) * settings.capInterval;
    $('#cap-summary').textContent = `${settings.capCount} × ${fmtExp(settings.capExp)} = ${fmtDuration(settings.capCount * settings.capExp)} de pose · durée ≈ ${fmtDuration(total)}`;

    const busy = camera.busy;
    const btn = $('#btn-capture');
    btn.textContent = busy ? 'Arrêter la série' : frame === 'dark' ? 'Lancer les noires' : 'Lancer la série';
    btn.classList.toggle('primary', !busy);
    btn.classList.toggle('danger', busy);
    btn.disabled = !busy && !camera.ready;

    const s = camera.seq;
    const prog = $('#cap-progress');
    prog.hidden = !s;
    if (s) {
      const done = s.state === 'done' || s.state === 'stopped' || s.state === 'error';
      $('#cap-count-txt').textContent = `${s.index || 0} / ${s.count || 0}`;
      $('#cap-status').textContent = s.state === 'error' ? `Erreur : ${s.msg}`
        : s.state === 'done' ? 'Série terminée' : s.state === 'stopped' ? 'Série arrêtée'
          : camera.exposing ? `Pose ${s.index} en cours…` : 'Pause / enregistrement…';
      $('#cap-status').classList.toggle('bad', s.state === 'error');
      if (done) $('#cap-bar').style.width = `${100 * (s.index || 0) / (s.count || 1)}%`;
    }
  }

  // barre de progression fluide pendant la pose
  setInterval(() => {
    const s = camera.seq;
    if (!s || !camera.busy) return;
    let p = (s.index - 1) / s.count;
    if (camera.exposing && s.startedAt && s.exp) p += Math.min(1, (performance.now() - s.startedAt) / s.exp) / s.count;
    else p = s.index / s.count;
    $('#cap-bar').style.width = `${Math.max(0, Math.min(100, p * 100))}%`;
  }, 200);

  $('#btn-capture').addEventListener('click', () => {
    if (camera.busy) { camera.stop(); toast('Arrêt après la pose en cours'); return; }
    if (!camera.ready) { toast('Appareil photo du téléphone indisponible.', true); return; }
    clampToCaps();
    const label = $('#cap-label').value.trim() || getTarget()?.name || 'ciel';
    camera.capture({
      exp: Math.round(settings.capExp * 1000 * 100) / 100, iso: Math.round(settings.capIso),
      count: Math.max(1, Math.round(settings.capCount)), interval: settings.capInterval,
      dark: frame === 'dark', label, raw: settings.capRaw,
    });
    renderCapture();
  });

  camera.addEventListener('caps', () => { clampToCaps(); renderCapture(); if (camera.ready) camera.refresh(); });
  camera.addEventListener('seq', e => {
    renderCapture();
    const m = e.detail;
    if (m.state === 'done') toast(`Série terminée : ${m.index} photo(s)`);
    if (m.state === 'error') toast(`Appareil photo : ${m.msg}`, true);
  });
  camera.addEventListener('shot', e => {
    renderCapture();
    const m = e.detail;
    if (m.state === 'saved' && m.name) {
      const fig = $('#last-shot');
      fig.hidden = false;
      $('#last-img').src = camera.thumbUrl(m.name);
      const p = parsePhoto(m.name);
      $('#last-cap').textContent = `${m.index}/${m.count} · ${p.dark ? 'noire' : 'brute'} · ${p.exp ? fmtExp(p.exp / 1000) : ''} · ISO ${p.iso ?? '?'}`;
      $('#last-img').onclick = () => openViewer(m.name);
    }
  });
  camera.mount.addEventListener('change', () => renderCapture());

  // ───────────── Galerie ─────────────
  function allPhotos() {
    const phone = camera.photos.map(p => ({ ...p, src: 'phone' }));
    const loc = [...local].map(([name, p]) => ({ ...parsePhoto(name), name, dark: p.dark, src: 'local', label: 'Fichiers de cet appareil', day: 'local', time: p.time }));
    return [...phone, ...loc];
  }
  const thumbOf = p => (p.src === 'local' ? local.get(p.name).url : camera.thumbUrl(p.name));

  function renderGallery(err) {
    const g = $('#gallery');
    const photos = allPhotos();
    for (const n of [...selected]) if (!photos.some(p => p.name === n)) selected.delete(n);
    if (err) g.innerHTML = `<p class="note">${esc(err)}</p>`;
    else if (!photos.length) g.innerHTML = '<p class="muted empty">Aucune photo pour l\'instant.</p>';
    else {
      const groups = new Map();
      for (const p of photos) {
        const key = `${p.label}|${p.day ?? ''}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(p);
      }
      g.innerHTML = [...groups].map(([key, list]) => {
        const first = list[0];
        const nl = list.filter(p => !p.dark).length, nd = list.length - nl;
        const all = list.every(p => selected.has(p.name));
        const sub = [first.date, nl && `${nl} brute${nl > 1 ? 's' : ''}`, nd && `${nd} noire${nd > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
        return `<section class="group">
          <header><div><b>${esc(first.label)}</b><span class="muted">${esc(sub)}</span></div>
            <button class="btn small ghost" data-group="${esc(key)}">${all ? 'Désélectionner' : 'Tout choisir'}</button></header>
          <div class="thumbs">${list.map(p => `
            <div class="thumb ${selected.has(p.name) ? 'sel' : ''}" data-name="${esc(p.name)}" title="${esc(p.name)}">
              <img loading="lazy" src="${esc(thumbOf(p) || '')}" alt="">
              <span class="kind ${p.dark ? 'dark' : ''}" data-kind="${esc(p.name)}">${p.dark ? 'D' : 'L'}</span>
              <span class="tick"></span>
              <button class="zoom" data-zoom="${esc(p.name)}" aria-label="Agrandir"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M16 16l4 4M11 8v6M8 11h6"/></svg></button>
              ${p.exp != null ? `<span class="meta">${esc(fmtExp(p.exp / 1000))}</span>` : ''}
            </div>`).join('')}</div>
        </section>`;
      }).join('');
    }
    renderSelection();
  }

  function renderSelection() {
    const photos = allPhotos().filter(p => selected.has(p.name));
    const nl = photos.filter(p => !p.dark).length, nd = photos.length - nl;
    $('#sel-count').textContent = photos.length ? `${nl} brute(s), ${nd} noire(s) choisie(s)` : 'Touche les photos pour les choisir';
    for (const id of ['#btn-sel-stack', '#btn-sel-dl', '#btn-sel-del']) $(id).disabled = !photos.length;
    $('#st-lights').textContent = nl;
    $('#st-darks').textContent = nd;
    $('#btn-stack').disabled = !nl || stacker.running;
  }

  $('#gallery').addEventListener('click', e => {
    const z = e.target.closest('[data-zoom]');
    if (z) { openViewer(z.dataset.zoom); return; }
    const k = e.target.closest('[data-kind]');
    if (k && local.has(k.dataset.kind)) {   // fichiers locaux : on peut changer brute/noire
      const p = local.get(k.dataset.kind); p.dark = !p.dark; renderGallery(); return;
    }
    const grp = e.target.closest('[data-group]');
    if (grp) {
      const list = allPhotos().filter(p => `${p.label}|${p.day ?? ''}` === grp.dataset.group);
      const all = list.every(p => selected.has(p.name));
      list.forEach(p => (all ? selected.delete(p.name) : selected.add(p.name)));
      renderGallery(); return;
    }
    const t = e.target.closest('.thumb');
    if (t) {
      const n = t.dataset.name;
      if (selected.has(n)) selected.delete(n); else selected.add(n);
      t.classList.toggle('sel', selected.has(n));
      renderGallery();
    }
  });

  camera.addEventListener('list', e => renderGallery(e.detail?.error));
  $('#btn-refresh').addEventListener('click', () => {
    if (!camera.ready && !local.size) { toast('Téléphone non connecté.', true); return; }
    camera.refresh();
  });

  $('#file-input').addEventListener('change', e => {
    for (const f of e.target.files) {
      if (!f.type.startsWith('image/') || local.has(f.name)) continue;
      local.set(f.name, { blob: f, url: URL.createObjectURL(f), dark: /(^|[_\- ])(d|dark|noir)/i.test(f.name), time: f.lastModified });
      selected.add(f.name);
    }
    e.target.value = '';
    renderGallery();
  });

  async function blobOf(name) {
    if (local.has(name)) return local.get(name).blob;
    return camera.blob(name);
  }

  $('#btn-sel-dl').addEventListener('click', async () => {
    const names = [...selected];
    toast(`Téléchargement de ${names.length} photo(s)…`);
    for (const n of names) {
      try {
        const url = URL.createObjectURL(await blobOf(n));
        const a = Object.assign(document.createElement('a'), { href: url, download: n });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        await new Promise(r => setTimeout(r, 250));
      } catch (err) { toast(`Échec : ${err.message}`, true); return; }
    }
  });

  $('#btn-sel-del').addEventListener('click', () => {
    const names = [...selected];
    const phone = names.filter(n => !local.has(n));
    if (!confirm(`Supprimer ${names.length} photo(s)${phone.length ? ' du téléphone' : ''} ?`)) return;
    for (const n of names) if (local.has(n)) { URL.revokeObjectURL(local.get(n).url); local.delete(n); }
    names.forEach(n => selected.delete(n));
    if (phone.length) camera.remove(phone);
    renderGallery();
  });

  $('#btn-sel-stack').addEventListener('click', () => { showPanel('stack'); startStack(); });

  // ───────────── Visionneuse ─────────────
  function openViewer(name) {
    const v = $('#viewer');
    const img = $('#viewer-img');
    img.src = local.has(name) ? local.get(name).url : camera.fullUrl(name);
    $('#viewer-cap').textContent = name;
    v.hidden = false;
  }
  $('#viewer').addEventListener('click', () => { $('#viewer').hidden = true; $('#viewer-img').removeAttribute('src'); });

  // ───────────── Empilement ─────────────
  $('#st-method').value = settings.stackMethod;
  $('#st-scale').value = settings.stackScale;
  $('#st-method').addEventListener('change', () => { settings.stackMethod = $('#st-method').value; saveSettings(); });
  $('#st-scale').addEventListener('change', () => { settings.stackScale = $('#st-scale').value; saveSettings(); });

  async function startStack() {
    if (stacker.running) { stacker.cancel(); return; }
    const chosen = allPhotos().filter(p => selected.has(p.name));
    const lights = chosen.filter(p => !p.dark), darks = chosen.filter(p => p.dark);
    if (!lights.length) { toast('Choisis au moins une photo brute dans la galerie.', true); return; }
    $('#st-progress').hidden = false;
    $('#st-status').textContent = 'Téléchargement des photos…';
    $('#st-bar').style.width = '0%';
    $('#btn-stack').textContent = 'Annuler';
    $('#btn-stack').disabled = false;
    try {
      const load = async (list, what) => {
        const out = [];
        for (let i = 0; i < list.length; i++) {
          $('#st-status').textContent = `Téléchargement ${what} ${i + 1}/${list.length}…`;
          $('#st-bar').style.width = `${(100 * (i + 1)) / list.length}%`;
          out.push({ id: list[i].name, blob: await blobOf(list[i].name) });
        }
        return out;
      };
      // ordre chronologique : la référence est la première pose
      lights.sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || a.name.localeCompare(b.name));
      const L = await load(lights, 'brute'), D = await load(darks, 'noire');
      stacker.stack(L, D, { method: settings.stackMethod, scale: settings.stackScale, kappa: 2.5 });
    } catch (err) {
      endStack();
      toast(`Téléchargement impossible : ${err.message}`, true);
    }
  }

  function endStack() {
    $('#btn-stack').textContent = 'Empiler';
    renderSelection();
  }

  $('#btn-stack').addEventListener('click', startStack);

  stacker.addEventListener('progress', e => {
    const m = e.detail;
    const what = { dark: 'Noires : moyenne', align: 'Alignement et cumul', median: 'Médiane par pixel…', sigma: 'Sigma-clipping' }[m.phase];
    let txt = m.phase === 'median' ? what : `${what} ${m.i}/${m.n}`;
    if (m.frame) txt += m.frame.ok ? ` · ${m.frame.stars} étoiles` : ` · rejetée (${m.frame.why})`;
    $('#st-status').textContent = txt;
    $('#st-bar').style.width = `${(100 * m.i) / m.n}%`;
  });
  stacker.addEventListener('error', e => {
    endStack();
    $('#st-status').textContent = `Erreur : ${e.detail.msg}`;
    if (e.detail.msg !== 'annulé') toast(`Empilement : ${e.detail.msg}`, true);
  });
  stacker.addEventListener('done', e => {
    const m = e.detail;
    endStack();
    $('#st-status').textContent = `${m.used}/${m.total} brute(s) empilée(s)${m.darks ? `, ${m.darks} noire(s)` : ''} · ${m.w}×${m.h} · ${m.seconds.toFixed(1)} s`;
    $('#st-bar').style.width = '100%';
    $('#st-result').hidden = false;
    $('#st-frames').innerHTML = '<tr><th>Image</th><th>Étoiles</th><th>Décalage</th><th>Rotation</th></tr>' + m.frames.map(f => `
      <tr class="${f.ok ? '' : 'bad'}"><td title="${esc(f.id)}">${esc(parsePhoto(f.id).index ? '#' + parsePhoto(f.id).index : f.id)}</td>
      <td>${f.ok ? `${f.matched}/${f.stars}` : f.stars}</td>
      <td>${f.ok ? `${Math.hypot(f.dx, f.dy).toFixed(1)} px` : '—'}</td>
      <td>${f.ok ? `${f.rot.toFixed(2)}°` : esc(f.why)}</td></tr>`).join('');
    stacker.render({ ...renderOpts, maxW: 1600 });
  });
  stacker.addEventListener('image', e => {
    const bmp = e.detail.bitmap;
    const c = $('#st-canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
  });
  stacker.addEventListener('png', e => {
    const url = URL.createObjectURL(e.detail.blob);
    const now = new Date();
    const a = Object.assign(document.createElement('a'), { href: url, download: `astropointer-empilement-${now.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    $('#btn-export').disabled = false;
  });

  let renderTimer;
  for (const [id, key] of [['#st-black', 'black'], ['#st-stretch', 'stretch'], ['#st-sat', 'sat']]) {
    const el = $(id);
    el.value = renderOpts[key];
    el.addEventListener('input', () => {
      renderOpts = { ...renderOpts, [key]: parseFloat(el.value) };
      clearTimeout(renderTimer);
      renderTimer = setTimeout(() => stacker.render({ ...renderOpts, maxW: 1600 }), 60);
    });
  }
  $('#st-flatten').addEventListener('change', () => {
    renderOpts = { ...renderOpts, flatten: $('#st-flatten').checked };
    stacker.render({ ...renderOpts, maxW: 1600 });
  });
  $('#btn-export').addEventListener('click', () => {
    $('#btn-export').disabled = true;
    toast('Préparation du PNG en pleine résolution…');
    stacker.exportPng(renderOpts);
  });

  setFrame('light');
  renderGallery();

  return {
    onShow() { renderCapture(); if (camera.ready && !camera.photos.length) camera.refresh(); },
    showPanel,
  };
}
