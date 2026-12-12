// Carte du ciel, deux modes :
//  • « dome » : projection polaire, zénith au centre, horizon sur le bord, nord en haut ;
//  • « sphere » (vue 360°) : on regarde dans une direction (az, haut) avec un champ réglable,
//    projection stéréographique (formes conservées, grand champ possible), sol sous l'horizon.
//    Glisser pour tourner, pincer / molette pour zoomer.
import { D2R } from './astro.js';

export const PLANET_COLORS = {
  mercury: '#cdbfae', venus: '#fff2c8', mars: '#ff7b52', jupiter: '#f3d5a2',
  saturn: '#e9d08c', uranus: '#a4e8e6', neptune: '#7f9bff',
};

const C = {
  sky0: '#0f1b33', sky1: '#070b16', grid: 'rgba(140,165,210,0.13)', horizon: 'rgba(140,165,210,0.45)',
  label: 'rgba(200,212,235,0.75)', cardinal: '#e8edf7', lines: 'rgba(120,150,210,0.22)',
  star: '#f4f7ff', deep: '#8fb3ff', target: '#f5b84b', phone: '#5ad1ff', mount: '#a593ff',
  ground: 'rgba(10,16,14,0.93)', groundLine: 'rgba(120,170,140,0.55)',
};

const CARDINALS = [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SO'], [270, 'O'], [315, 'NO']];

export class SkyMap {
  constructor(canvas, onPick, onViewChange = () => {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPick = onPick;
    this.onViewChange = onViewChange;
    this.data = null;
    this.mode = 'dome';
    this.view = { az: 180, alt: 35, fov: 100 };   // vue 360°
    this.follow = false;                           // la vue 360° suit le téléphone
    this.pointers = new Map();
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('click', e => { if (!this.dragged) this.pick(e); });
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(ev, e => this.up(e));
    canvas.addEventListener('wheel', e => {
      if (this.mode !== 'sphere') return;
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.0012));
    }, { passive: false });
    this.resize();
  }

  setMode(mode) {
    this.mode = mode;
    this.canvas.classList.toggle('sphere', mode === 'sphere');
    this.draw();
  }

  setFollow(on) { this.follow = on; this.draw(); this.onViewChange(); }

  zoom(f) {
    this.view.fov = Math.max(12, Math.min(200, this.view.fov * f));
    this.draw();
    this.onViewChange();
  }

  lookAt(az, alt) {
    this.view.az = ((az % 360) + 360) % 360;
    this.view.alt = Math.max(-30, Math.min(90, alt));
    this.draw();
    this.onViewChange();
  }

  // ───── Gestes (vue 360°) ─────
  down(e) {
    if (this.mode !== 'sphere') return;
    this.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.dragged = false;
    this.moved = 0;
  }

  move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const pts = [...this.pointers.values()];
    if (pts.length === 2) {
      const other = pts.find(q => q !== p);
      const before = Math.hypot(p.x - other.x, p.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 10 && after > 10) this.zoom(before / after);
      this.dragged = true;
    } else {
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      this.moved += Math.abs(dx) + Math.abs(dy);
      if (this.moved > 6) {
        this.dragged = true;
        if (this.follow) this.setFollow(false);
        const dpp = this.view.fov / Math.min(this.w, this.h);
        this.view.az = ((this.view.az - dx * dpp) % 360 + 360) % 360;
        this.view.alt = Math.max(-30, Math.min(90, this.view.alt + dy * dpp));
        this.draw();
        this.onViewChange();
      }
    }
    p.x = e.clientX; p.y = e.clientY;
  }

  up(e) {
    this.pointers.delete(e.pointerId);
    // le « click » suit le pointerup : on garde l'info « glissé » jusque-là
    if (this.dragged) setTimeout(() => { this.dragged = false; }, 0);
  }

  // ───── Géométrie ─────
  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.dpr = dpr;
    this.w = r.width; this.h = r.height;
    this.cx = this.w / 2; this.cy = this.h / 2;
    this.R = Math.min(this.w, this.h) / 2 - 22;
    this.draw();
  }

  /** Prépare la base de la caméra (vue 360°). */
  setupCamera() {
    const a = this.view.az * D2R, h = this.view.alt * D2R;
    this.f = [Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h)];
    this.r = [Math.cos(a), -Math.sin(a), 0];
    const [rx, ry, rz] = this.r, [fx, fy, fz] = this.f;
    this.u = [ry * fz - rz * fy, rz * fx - rx * fz, rx * fy - ry * fx];
    this.S = (Math.min(this.w, this.h) / 2) / (2 * Math.tan(this.view.fov * D2R / 4));
  }

  /** [x, y] à l'écran, ou null si la direction n'est pas visible. */
  project(az, alt) {
    if (this.mode === 'dome') {
      const r = this.R * (90 - alt) / 90;
      return [this.cx - r * Math.sin(az * D2R), this.cy - r * Math.cos(az * D2R)];
    }
    const A = az * D2R, H = alt * D2R, ch = Math.cos(H);
    const v0 = Math.sin(A) * ch, v1 = Math.cos(A) * ch, v2 = Math.sin(H);
    const z = v0 * this.f[0] + v1 * this.f[1] + v2 * this.f[2];
    if (z < -0.35) return null;
    const x = v0 * this.r[0] + v1 * this.r[1];
    const y = v0 * this.u[0] + v1 * this.u[1] + v2 * this.u[2];
    const k = 2 * this.S / (1 + z);
    return [this.cx + x * k, this.cy - y * k];
  }

  /** Projection stéréographique sans coupure (null seulement pile derrière). */
  projectRaw(az, alt) {
    const A = az * D2R, H = alt * D2R, ch = Math.cos(H);
    const v = [Math.sin(A) * ch, Math.cos(A) * ch, Math.sin(H)];
    const z = v[0] * this.f[0] + v[1] * this.f[1] + v[2] * this.f[2];
    if (z < -0.999999) return null;
    const x = v[0] * this.r[0] + v[1] * this.r[1];
    const y = v[0] * this.u[0] + v[1] * this.u[1] + v[2] * this.u[2];
    const k = 2 * this.S / (1 + z);
    return [this.cx + x * k, this.cy - y * k];
  }

  visible([x, y], m = 40) { return x > -m && y > -m && x < this.w + m && y < this.h + m; }

  pick(e) {
    if (!this.data) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    let best = null, bestD = 26;
    for (const o of this.data.objects) {
      if (!o.pos || o.pos.alt < -1) continue;
      const p = this.project(o.pos.az, o.pos.alt);
      if (!p) continue;
      const d = Math.hypot(p[0] - x, p[1] - y) + (o.type === 'star' ? 4 : 0); // favorise planètes/objets
      if (d < bestD) { bestD = d; best = o; }
    }
    if (best) this.onPick(best);
  }

  setData(data) { this.data = data; this.draw(); }

  // ───── Dessin ─────
  draw() {
    const { ctx, data } = this;
    if (!this.w) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.mode === 'sphere') {
      if (this.follow && data?.phone) { this.view.az = data.phone.az; this.view.alt = Math.max(-30, Math.min(90, data.phone.alt)); }
      this.setupCamera();
      this.drawSphereBackground();
    } else this.drawDomeBackground();
    if (!data) return;

    // taille des astres : un peu plus gros quand on zoome
    this.mag = this.mode === 'sphere' ? Math.max(1, Math.min(2.4, Math.sqrt(100 / this.view.fov))) : 1;
    const minAlt = this.mode === 'sphere' ? -30 : -2;

    ctx.save();
    if (this.mode === 'dome') { ctx.beginPath(); ctx.arc(this.cx, this.cy, this.R, 0, Math.PI * 2); ctx.clip(); }
    this.drawLines(data);
    for (const o of data.objects) if (o.pos && o.pos.alt > minAlt && o.type === 'deep') this.drawDeep(o);
    for (const o of data.objects) if (o.pos && o.pos.alt > minAlt && o.type === 'star') this.drawStar(o);
    for (const o of data.objects) if (o.pos && o.pos.alt > minAlt && ['planet', 'moon', 'sun'].includes(o.type)) this.drawBody(o, data);
    ctx.restore();

    if (this.mode === 'sphere') this.drawGround();

    if (data.target?.pos) this.drawTarget(data.target);
    if (data.mount) this.drawMount(data.mount);
    if (data.phone) this.drawPhone(data.phone, data.target);
  }

  drawDomeBackground() {
    const { ctx, cx, cy, R } = this;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, C.sky1); g.addColorStop(1, C.sky0);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    for (const alt of [30, 60]) { ctx.beginPath(); ctx.arc(cx, cy, R * (90 - alt) / 90, 0, Math.PI * 2); ctx.stroke(); }
    for (let az = 0; az < 360; az += 45) {
      const [x, y] = this.project(az, 0);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = C.horizon; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [az, t] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'O']]) {
      const r = R + 12;
      ctx.fillStyle = az === 0 ? C.target : C.cardinal;
      ctx.fillText(t, cx - r * Math.sin(az * D2R), cy - r * Math.cos(az * D2R));
    }
  }

  /** Trace une courbe az/haut échantillonnée, en coupant les parties invisibles. */
  polyline(points) {
    const { ctx } = this;
    let pen = false;
    for (const [az, alt] of points) {
      const p = this.project(az, alt);
      if (!p) { pen = false; continue; }
      if (pen) ctx.lineTo(p[0], p[1]); else { ctx.moveTo(p[0], p[1]); pen = true; }
    }
  }

  drawSphereBackground() {
    const { ctx, w, h } = this;
    // dégradé : plus clair vers l'horizon
    const z = this.project(this.view.az, 90), hz = this.project(this.view.az, 0);
    const g = ctx.createLinearGradient(0, z ? z[1] : -h, 0, hz ? hz[1] : h * 2);
    g.addColorStop(0, C.sky1); g.addColorStop(1, '#132443');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
    ctx.beginPath();
    for (const alt of [30, 60]) {
      const pts = []; for (let az = 0; az <= 360; az += 2) pts.push([az, alt]);
      this.polyline(pts);
    }
    for (let az = 0; az < 360; az += 30) {
      const pts = []; for (let alt = 0; alt <= 90; alt += 2) pts.push([az, alt]);
      this.polyline(pts);
    }
    ctx.stroke(); ctx.setLineDash([]);

    // repères de hauteur le long du méridien regardé
    ctx.font = '500 10px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(140,165,210,0.6)';
    for (const alt of [30, 60]) {
      const p = this.project(this.view.az, alt);
      if (p && this.visible(p, 0)) ctx.fillText(`${alt}°`, p[0] + 4, p[1] - 6);
    }
  }

  /** Sol : tout ce qui est sous l'horizon (cercle ou droite en projection stéréographique). */
  drawGround() {
    const { ctx, w, h } = this;
    const az0 = this.view.az;
    // l'horizon (grand cercle) devient un cercle à l'écran, ou une droite s'il passe derrière nous
    const [[ax, ay], [bx, by], [cx, cy]] = [-75, 0, 75].map(d => this.projectRaw(az0 + d, 0));
    const zen = this.projectRaw(az0, 90);
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    ctx.fillStyle = C.ground;
    ctx.beginPath();
    let circle = null;
    if (Math.abs(d) > 1e-6) {
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
      const r = Math.hypot(ax - ux, ay - uy);
      if (r < 1e6) circle = { x: ux, y: uy, r };
    }
    if (circle) {
      const skyInside = zen && Math.hypot(zen[0] - circle.x, zen[1] - circle.y) < circle.r;
      if (skyInside) {   // sol = tout l'écran sauf le disque
        ctx.rect(-10, -10, w + 20, h + 20);
        ctx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
        ctx.fill('evenodd');
      } else {           // sol = le disque
        ctx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // horizon droit : demi-plan du côté opposé au zénith
      const dx = cx - ax, dy = cy - ay, L = Math.hypot(dx, dy) || 1;
      const ex = dx / L, ey = dy / L;
      let nx = -ey, ny = ex;
      const ref = zen || [this.cx, -1e5];
      if ((ref[0] - ax) * nx + (ref[1] - ay) * ny > 0) { nx = -nx; ny = -ny; }
      const far = 1e5;
      ctx.moveTo(ax - ex * far, ay - ey * far);
      ctx.lineTo(ax + ex * far, ay + ey * far);
      ctx.lineTo(ax + ex * far + nx * far, ay + ey * far + ny * far);
      ctx.lineTo(ax - ex * far + nx * far, ay - ey * far + ny * far);
      ctx.closePath();
      ctx.fill();
    }

    // ligne d'horizon, graduations et points cardinaux
    ctx.strokeStyle = C.groundLine; ctx.lineWidth = 1.3;
    ctx.beginPath();
    const line = []; for (let az = 0; az <= 360; az += 1) line.push([az, 0]);
    this.polyline(line);
    ctx.stroke();
    ctx.lineWidth = 1; ctx.beginPath();
    for (let az = 0; az < 360; az += 10) {
      const a = this.project(az, 0), b = this.project(az, az % 30 ? -0.8 : -1.6);
      if (a && b) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    }
    ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [az, t] of CARDINALS) {
      const p = this.project(az, -3.2 * Math.max(0.6, this.view.fov / 100));
      if (!p || !this.visible(p, 0)) continue;
      ctx.font = t.length === 1 ? '700 14px system-ui, sans-serif' : '600 11px system-ui, sans-serif';
      ctx.fillStyle = az === 0 ? C.target : t.length === 1 ? C.cardinal : 'rgba(200,212,235,0.6)';
      ctx.fillText(t, p[0], p[1]);
    }
  }

  drawLines(data) {
    const { ctx } = this;
    ctx.strokeStyle = C.lines; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [a, b] of data.lines) {
      const A = data.byId[a]?.pos, B = data.byId[b]?.pos;
      if (!A || !B || (A.alt < 0 && B.alt < 0)) continue;
      const p = this.project(A.az, A.alt), q = this.project(B.az, B.alt);
      if (!p || !q) continue;
      ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
  }

  drawStar(o) {
    const { ctx } = this;
    const p = this.project(o.pos.az, o.pos.alt);
    if (!p || !this.visible(p)) return;
    const [x, y] = p;
    const r = Math.max(0.9, 3.4 - o.mag * 0.6) * this.mag;
    if (o.mag < 1) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
      g.addColorStop(0, 'rgba(220,232,255,0.35)'); g.addColorStop(1, 'rgba(220,232,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = C.star;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (o.mag < (this.mag > 1.4 ? 2.6 : 1.3)) this.label(o.name, x, y + r + 8, C.label);
  }

  drawDeep(o) {
    const { ctx } = this;
    const p = this.project(o.pos.az, o.pos.alt);
    if (!p || !this.visible(p)) return;
    const [x, y] = p;
    ctx.strokeStyle = C.deep; ctx.globalAlpha = 0.7; ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.ellipse(x, y, 5 * this.mag, 3.2 * this.mag, 0.6, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (o.mag < (this.mag > 1.4 ? 9 : 5)) this.label(o.short, x, y + 11 * this.mag, 'rgba(143,179,255,0.8)');
  }

  drawBody(o, data) {
    const { ctx } = this;
    const p = this.project(o.pos.az, o.pos.alt);
    if (!p || !this.visible(p)) return;
    const [x, y] = p;
    const m = this.mag;
    if (o.type === 'sun') {
      const g = ctx.createRadialGradient(x, y, 0, x, y, 22 * m);
      g.addColorStop(0, 'rgba(255,214,110,0.9)'); g.addColorStop(1, 'rgba(255,214,110,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 22 * m, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffd66e'; ctx.beginPath(); ctx.arc(x, y, 7 * m, 0, Math.PI * 2); ctx.fill();
    } else if (o.type === 'moon') {
      drawMoonDisk(ctx, x, y, 8 * m, data.moonPhase);
    } else {
      ctx.fillStyle = PLANET_COLORS[o.id];
      ctx.beginPath(); ctx.arc(x, y, (o.mag < 1 ? 4 : 3) * m, 0, Math.PI * 2); ctx.fill();
    }
    this.label(o.name, x, y + (o.type === 'planet' ? 12 : 17) * m, o.type === 'planet' ? PLANET_COLORS[o.id] : C.cardinal);
  }

  /** Position d'un repère ; en vue 360°, s'il est hors champ on le colle au bord avec une flèche. */
  marker(az, alt) {
    const p = this.project(az, alt);
    if (this.mode === 'dome') return { p, edge: false };
    if (p && this.visible(p, -14)) return { p, edge: false };
    // direction depuis le centre : celle du point projeté, ou à défaut celle de l'astre (derrière nous)
    let ang;
    if (p) ang = Math.atan2(p[1] - this.cy, p[0] - this.cx);
    else {
      const A = az * D2R, H = alt * D2R;
      const v = [Math.sin(A) * Math.cos(H), Math.cos(A) * Math.cos(H), Math.sin(H)];
      const x = v[0] * this.r[0] + v[1] * this.r[1], y = v[0] * this.u[0] + v[1] * this.u[1] + v[2] * this.u[2];
      ang = Math.atan2(-y, x);
    }
    const m = 18;
    const tx = Math.cos(ang), ty = Math.sin(ang);
    const s = Math.min((this.w / 2 - m) / Math.abs(tx || 1e-9), (this.h / 2 - m) / Math.abs(ty || 1e-9));
    return { p: [this.cx + tx * s, this.cy + ty * s], edge: true, ang };
  }

  edgeArrow(m, color) {
    const { ctx } = this;
    const [x, y] = m.p;
    ctx.save(); ctx.translate(x, y); ctx.rotate(m.ang);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-5, -7); ctx.lineTo(-5, 7); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  drawTarget(t) {
    const { ctx } = this;
    const m = this.marker(t.pos.az, Math.max(t.pos.alt, this.mode === 'dome' ? -6 : -90));
    if (!m.p) return;
    if (m.edge) { this.edgeArrow(m, C.target); return; }
    const [x, y] = m.p;
    ctx.strokeStyle = C.target; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      ctx.moveTo(x + dx * 16, y + dy * 16); ctx.lineTo(x + dx * 22, y + dy * 22);
    }
    ctx.stroke();
  }

  drawMount(mt) {
    const { ctx } = this;
    const m = this.marker(mt.az, Math.max(mt.alt, -6));
    if (!m.p) return;
    if (m.edge) { this.edgeArrow(m, C.mount); return; }
    const [x, y] = m.p;
    ctx.strokeStyle = C.mount; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = C.mount; ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
  }

  drawPhone(ph, target) {
    const { ctx } = this;
    const m = this.marker(ph.az, Math.max(ph.alt, -8));
    if (!m.p) return;
    if (m.edge) { this.edgeArrow(m, C.phone); return; }
    const [x, y] = m.p;
    if (target?.pos) {
      const tp = this.project(target.pos.az, Math.max(target.pos.alt, -6));
      if (tp) {
        ctx.strokeStyle = 'rgba(90,209,255,0.45)'; ctx.setLineDash([4, 5]); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tp[0], tp[1]); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    ctx.strokeStyle = C.phone; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(x, y, 18, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 26, y); ctx.lineTo(x - 8, y); ctx.moveTo(x + 8, y); ctx.lineTo(x + 26, y);
    ctx.moveTo(x, y - 26); ctx.lineTo(x, y - 8); ctx.moveTo(x, y + 8); ctx.lineTo(x, y + 26);
    ctx.stroke();
  }

  label(text, x, y, color) {
    const { ctx } = this;
    ctx.font = '500 10.5px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
}

/** Disque lunaire avec la phase (partie éclairée à droite quand elle croît). */
export function drawMoonDisk(ctx, x, y, r, phase) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#2a3040';
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  if (phase) {
    if (!phase.waxing) ctx.scale(-1, 1);
    const ex = r * (1 - 2 * phase.fraction);
    ctx.fillStyle = '#f1ecdc';
    ctx.beginPath();
    ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
    ctx.ellipse(0, 0, Math.abs(ex), r, 0, Math.PI / 2, ex > 0 ? -Math.PI / 2 : Math.PI * 1.5, ex > 0);
    ctx.fill();
  }
  ctx.restore();
}
