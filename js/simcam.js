// Appareil photo simulé (mode « Système simulé ») : produit de vraies images JPEG
// d'un champ d'étoiles, avec ce qu'il faut pour tester l'empilement :
// bruit, fond en dégradé, pixels chauds, rotation de champ et dérive d'une pose à l'autre,
// une galaxie très faible qui n'apparaît qu'après empilement, et parfois un satellite.

const W = 1600, H = 1200;

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export class SimCamera {
  constructor(hub) {
    this.hub = hub;          // reçoit les messages comme s'ils venaient de l'ESP32
    this.photos = new Map(); // nom → { blob, thumb, time, size }
    this.busy = false;
    this.stopFlag = false;
    const r = rng(42);
    this.stars = Array.from({ length: 260 }, () => ({
      x: (r() - 0.5) * W * 1.3, y: (r() - 0.5) * H * 1.3,
      f: 18 + 900 * r() ** 6, c: 0.85 + r() * 0.3,
    }));
    this.hot = Array.from({ length: 60 }, () => [Math.floor(r() * W), Math.floor(r() * H), 120 + r() * 135]);
    this.frame = 0;
  }

  caps() {
    return { type: 'camera', ok: true, permission: true, manual: true, raw: false, expMin: 0.1, expMax: 30000,
      isoMin: 50, isoMax: 3200, width: W, height: H, busy: this.busy, ip: null, port: 0 };
  }

  send(m) { this.hub.receive(m); }

  handle(m) {
    switch (m.cmd) {
      case 'camera': this.send(this.caps()); break;
      case 'capture': this.run(m); break;
      case 'captureStop': this.stopFlag = true; break;
      case 'deletePhotos':
        for (const n of m.names || []) { const p = this.photos.get(n); if (p) { URL.revokeObjectURL(p.thumb); URL.revokeObjectURL(p.full); this.photos.delete(n); } }
        this.send({ type: 'deleted', count: (m.names || []).length });
        break;
    }
  }

  async run(m) {
    if (this.busy) { this.send({ type: 'seq', state: 'error', msg: 'une série est déjà en cours' }); return; }
    this.busy = true; this.stopFlag = false;
    const count = Math.max(1, Math.min(999, m.count | 0));
    const exp = Math.max(0.1, +m.exp || 1000);
    const dark = m.frame === 'dark';
    const label = (m.label || 'photo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'photo';
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    this.send({ type: 'seq', state: 'started', index: 0, count });
    let i = 0;
    for (; i < count && !this.stopFlag; i++) {
      this.send({ type: 'shot', state: 'exposing', index: i + 1, count, exp, iso: m.iso, dark });
      await sleep(Math.min(exp, 1500));   // la simulation n'attend pas les vraies longues poses
      const blob = await this.render(dark, m.iso || 800, exp);
      const now = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
      const name = `${label}_${dark ? 'D' : 'L'}_${stamp}_${String(i + 1).padStart(3, '0')}_${Math.round(exp)}ms_ISO${m.iso || 800}.jpg`;
      const thumb = await this.thumb(blob);
      this.photos.set(name, { blob, full: URL.createObjectURL(blob), thumb: URL.createObjectURL(thumb), time: now.getTime(), size: blob.size });
      this.send({ type: 'shot', state: 'saved', index: i + 1, count, name, dng: false });
      if (i + 1 < count) await sleep((+m.interval || 0) * 1000);
    }
    this.busy = false;
    this.send({ type: 'seq', state: this.stopFlag && i < count ? 'stopped' : 'done', index: i, count });
  }

  async render(dark, iso, exp) {
    const gain = Math.min(4, (iso / 800) * Math.sqrt(exp / 2000));
    const r = rng(1000 + this.frame * 7919);
    const n = this.frame++;
    const img = new Float32Array(W * H);
    // fond : pollution lumineuse en dégradé + bruit
    const base = dark ? 4 : 22 * gain;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) img[y * W + x] = base + (dark ? 0 : 10 * gain * (y / H + 0.3 * x / W));
    if (!dark) {
      // rotation de champ (monture alt-az) et dérive de suivi
      const th = (n * 0.35) * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
      const dx = 14 * Math.sin(n * 1.3) + n * 2.2, dy = 9 * Math.cos(n * 0.9) - n * 1.1;
      const put = (X, Y, f, sig) => {
        const R = Math.ceil(sig * 3);
        const x0 = Math.round(X), y0 = Math.round(Y);
        for (let yy = y0 - R; yy <= y0 + R; yy++) {
          if (yy < 0 || yy >= H) continue;
          for (let xx = x0 - R; xx <= x0 + R; xx++) {
            if (xx < 0 || xx >= W) continue;
            img[yy * W + xx] += f * Math.exp(-((xx - X) ** 2 + (yy - Y) ** 2) / (2 * sig * sig));
          }
        }
      };
      const tr = (x, y) => [W / 2 + c * x - s * y + dx, H / 2 + s * x + c * y + dy];
      for (const st of this.stars) { const [X, Y] = tr(st.x, st.y); put(X, Y, st.f * gain / 3, 1.6); }
      // galaxie très faible (sous le bruit d'une seule pose)
      const [gx, gy] = tr(120, -80);
      for (let y = Math.max(0, Math.floor(gy - 140)); y < Math.min(H, gy + 140); y++)
        for (let x = Math.max(0, Math.floor(gx - 220)); x < Math.min(W, gx + 220); x++) {
          const u = (x - gx) * Math.cos(th + 0.5) + (y - gy) * Math.sin(th + 0.5);
          const v = -(x - gx) * Math.sin(th + 0.5) + (y - gy) * Math.cos(th + 0.5);
          img[y * W + x] += 7 * gain * Math.exp(-(u * u) / (2 * 70 * 70) - (v * v) / (2 * 26 * 26));
        }
      // satellite sur une pose de temps en temps
      if (n % 5 === 3) {
        const y1 = r() * H, y2 = r() * H;
        for (let x = 0; x < W; x++) { const y = Math.round(y1 + (y2 - y1) * x / W); for (let k = -1; k <= 1; k++) if (y + k >= 0 && y + k < H) img[(y + k) * W + x] += 90; }
      }
    }
    for (const [x, y, v] of this.hot) img[y * W + x] += v;   // pixels chauds : fixes, retirés par les darks

    const id = new ImageData(W, H);
    const d = id.data;
    for (let i = 0; i < W * H; i++) {
      const noise = (r() + r() + r() - 1.5) * 9 * Math.sqrt(gain);
      const v = img[i] + noise;
      d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
    }
    const cv = new OffscreenCanvas(W, H);
    cv.getContext('2d').putImageData(id, 0, 0);
    return cv.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  }

  async thumb(blob) {
    const bmp = await createImageBitmap(blob, { resizeWidth: 480, resizeHeight: 360, resizeQuality: 'medium' });
    const cv = new OffscreenCanvas(480, 360);
    cv.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    return cv.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  }

  list() {
    return [...this.photos].map(([name, p]) => ({ name, size: p.size, time: p.time, dng: false }))
      .sort((a, b) => b.time - a.time);
  }
  thumbUrl(name) { return this.photos.get(name)?.thumb; }
  fullUrl(name) { return this.photos.get(name)?.full; }
  async blob(name) { return this.photos.get(name)?.blob; }
  destroy() { this.stopFlag = true; }
}
