// Appareil photo du téléphone fixé sur la monture.
//  • commandes (pose, ISO, série…) : par le WebSocket de l'ESP32, relayées au téléphone ;
//  • photos : téléchargées en direct depuis le téléphone (http://<ip-du-téléphone>:8181),
//    l'ESP32 serait bien trop lent pour faire transiter des images.
//
// Évènements : caps (capacités reçues), shot (pose en cours / photo enregistrée), seq (série), list (photos)

export const PHOTO_RE = /^(.*)_(L|D)_(\d{8})-(\d{6})_(\d+)_(\d+)ms_ISO(\d+)\.jpg$/;

/** Décode le nom de fichier produit par le téléphone. */
export function parsePhoto(name) {
  const m = PHOTO_RE.exec(name);
  if (!m) return { name, label: 'autres', dark: false };
  const [, label, kind, d, t, idx, exp, iso] = m;
  return {
    name, label, dark: kind === 'D', index: +idx, exp: +exp, iso: +iso,
    date: `${d.slice(6, 8)}/${d.slice(4, 6)}/${d.slice(0, 4)}`,
    time: `${t.slice(0, 2)}:${t.slice(2, 4)}`,
    day: d,
  };
}

export class PhoneCamera extends EventTarget {
  constructor(mount) {
    super();
    this.mount = mount;
    this.caps = null;
    this.seq = null;          // { index, count, state, exp, startedAt }
    this.exposing = false;    // pose en cours : la monture ne doit pas bouger
    this.photos = [];
    for (const t of ['camera', 'shot', 'seq', 'deleted']) mount.addEventListener(t, e => this.on(t, e.detail));
    mount.addEventListener('change', () => {
      if (!mount.phone && this.caps) { this.caps = null; this.exposing = false; this.emit('caps'); }
    });
  }

  get sim() { return this.mount.sim?.camera || null; }
  get ready() { return !!(this.caps?.ok && this.mount.phone); }
  get busy() { return !!this.caps?.busy; }
  get base() { return this.caps?.ip ? `http://${this.caps.ip}:${this.caps.port}` : null; }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  on(type, m) {
    if (type === 'camera') { this.caps = m; this.emit('caps'); return; }
    if (type === 'shot') {
      this.exposing = m.state === 'exposing';
      this.seq = { ...(this.seq || {}), index: m.index, count: m.count, state: 'running', exp: m.exp ?? this.seq?.exp, startedAt: m.state === 'exposing' ? performance.now() : this.seq?.startedAt };
      if (this.caps) this.caps.busy = true;
      this.emit('shot', m);
      return;
    }
    if (type === 'seq') {
      if (m.state !== 'started') this.exposing = false;
      if (this.caps) this.caps.busy = m.state === 'started';
      this.seq = { ...(this.seq || {}), index: m.index, count: m.count, state: m.state, msg: m.msg };
      this.emit('seq', m);
      if (m.state !== 'started') this.refresh();
      return;
    }
    if (type === 'deleted') this.refresh();
  }

  // ───── Commandes ─────
  send(cmd, extra = {}) { return this.mount.send({ to: 'phone', cmd, ...extra }); }

  capture({ exp, iso, count, interval, dark, label, raw }) {
    this.seq = { index: 0, count, state: 'starting', exp };
    return this.send('capture', { exp, iso, count, interval, frame: dark ? 'dark' : 'light', label, raw: !!raw });
  }
  stop() { return this.send('captureStop'); }
  remove(names) { return this.send('deletePhotos', { names }); }
  requestCaps() { return this.send('camera'); }

  // ───── Photos ─────
  async refresh() {
    try {
      let list;
      if (this.sim) list = this.sim.list();
      else if (this.base) list = await (await fetch(`${this.base}/photos`, { cache: 'no-store' })).json();
      else list = [];
      this.photos = list.map(p => ({ ...p, ...parsePhoto(p.name) }));
      this.emit('list');
    } catch (err) {
      this.emit('list', { error: `photos du téléphone inaccessibles (${this.base}) : ${err.message}` });
    }
    return this.photos;
  }

  thumbUrl(name) { return this.sim ? this.sim.thumbUrl(name) : `${this.base}/thumbs/${encodeURIComponent(name)}`; }
  fullUrl(name) { return this.sim ? this.sim.fullUrl(name) : `${this.base}/photos/${encodeURIComponent(name)}`; }

  async blob(name) {
    if (this.sim) return this.sim.blob(name);
    const r = await fetch(this.fullUrl(name));
    if (!r.ok) throw new Error(`${name} : ${r.status}`);
    return r.blob();
  }
}
