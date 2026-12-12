// Carte du ciel en projection polaire : zénith au centre, horizon sur le bord,
// nord en haut, est à gauche (comme quand on lève les yeux vers le ciel).
import { D2R } from './astro.js';

export const PLANET_COLORS = {
  mercury: '#cdbfae', venus: '#fff2c8', mars: '#ff7b52', jupiter: '#f3d5a2',
  saturn: '#e9d08c', uranus: '#a4e8e6', neptune: '#7f9bff',
};

const C = {
  sky0: '#0f1b33', sky1: '#070b16', grid: 'rgba(140,165,210,0.13)', horizon: 'rgba(140,165,210,0.45)',
  label: 'rgba(200,212,235,0.75)', cardinal: '#e8edf7', lines: 'rgba(120,150,210,0.22)',
  star: '#f4f7ff', deep: '#8fb3ff', target: '#f5b84b', phone: '#5ad1ff', mount: '#a593ff',
};

export class SkyMap {
  constructor(canvas, onPick) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPick = onPick;
    this.data = null;
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('click', e => this.pick(e));
    this.resize();
  }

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

  project(az, alt) {
    const r = this.R * (90 - alt) / 90;
    return [this.cx - r * Math.sin(az * D2R), this.cy - r * Math.cos(az * D2R)];
  }

  pick(e) {
    if (!this.data) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    let best = null, bestD = 26;
    for (const o of this.data.objects) {
      if (!o.pos || o.pos.alt < -1) continue;
      const [px, py] = this.project(o.pos.az, o.pos.alt);
      const d = Math.hypot(px - x, py - y) + (o.type === 'star' ? 4 : 0); // favorise planètes/objets
      if (d < bestD) { bestD = d; best = o; }
    }
    if (best) this.onPick(best);
  }

  setData(data) { this.data = data; this.draw(); }

  draw() {
    const { ctx, data } = this;
    if (!this.w) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    this.drawBackground();
    if (!data) return;

    ctx.save();
    ctx.beginPath(); ctx.arc(this.cx, this.cy, this.R, 0, Math.PI * 2); ctx.clip();
    this.drawLines(data);
    for (const o of data.objects) if (o.pos && o.pos.alt > -2 && o.type === 'deep') this.drawDeep(o);
    for (const o of data.objects) if (o.pos && o.pos.alt > -2 && o.type === 'star') this.drawStar(o);
    for (const o of data.objects) if (o.pos && o.pos.alt > -2 && ['planet', 'moon', 'sun'].includes(o.type)) this.drawBody(o, data);
    ctx.restore();

    if (data.target?.pos) this.drawTarget(data.target);
    if (data.mount) this.drawMount(data.mount);
    if (data.phone) this.drawPhone(data.phone, data.target);
  }

  drawBackground() {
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

  drawLines(data) {
    const { ctx } = this;
    ctx.strokeStyle = C.lines; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [a, b] of data.lines) {
      const A = data.byId[a]?.pos, B = data.byId[b]?.pos;
      if (!A || !B || (A.alt < 0 && B.alt < 0)) continue;
      const [x1, y1] = this.project(A.az, A.alt);
      const [x2, y2] = this.project(B.az, B.alt);
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.stroke();
  }

  drawStar(o) {
    const { ctx } = this;
    const [x, y] = this.project(o.pos.az, o.pos.alt);
    const r = Math.max(0.9, 3.4 - o.mag * 0.6);
    if (o.mag < 1) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
      g.addColorStop(0, 'rgba(220,232,255,0.35)'); g.addColorStop(1, 'rgba(220,232,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = C.star;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (o.mag < 1.3) this.label(o.name, x, y + r + 8, C.label);
  }

  drawDeep(o) {
    const { ctx } = this;
    const [x, y] = this.project(o.pos.az, o.pos.alt);
    ctx.strokeStyle = C.deep; ctx.globalAlpha = 0.7; ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.ellipse(x, y, 5, 3.2, 0.6, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (o.mag < 5) this.label(o.short, x, y + 11, 'rgba(143,179,255,0.8)');
  }

  drawBody(o, data) {
    const { ctx } = this;
    const [x, y] = this.project(o.pos.az, o.pos.alt);
    if (o.type === 'sun') {
      const g = ctx.createRadialGradient(x, y, 0, x, y, 22);
      g.addColorStop(0, 'rgba(255,214,110,0.9)'); g.addColorStop(1, 'rgba(255,214,110,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffd66e'; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
    } else if (o.type === 'moon') {
      drawMoonDisk(ctx, x, y, 8, data.moonPhase);
    } else {
      ctx.fillStyle = PLANET_COLORS[o.id];
      ctx.beginPath(); ctx.arc(x, y, o.mag < 1 ? 4 : 3, 0, Math.PI * 2); ctx.fill();
    }
    this.label(o.name, x, y + (o.type === 'planet' ? 12 : 17), o.type === 'planet' ? PLANET_COLORS[o.id] : C.cardinal);
  }

  drawTarget(t) {
    const { ctx } = this;
    const [x, y] = this.project(t.pos.az, Math.max(t.pos.alt, -6));
    ctx.strokeStyle = C.target; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      ctx.moveTo(x + dx * 16, y + dy * 16); ctx.lineTo(x + dx * 22, y + dy * 22);
    }
    ctx.stroke();
  }

  drawMount(m) {
    const { ctx } = this;
    const [x, y] = this.project(m.az, Math.max(m.alt, -6));
    ctx.strokeStyle = C.mount; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = C.mount; ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
  }

  drawPhone(p, target) {
    const { ctx } = this;
    const [x, y] = this.project(p.az, Math.max(p.alt, -8));
    if (target?.pos) {
      const [tx, ty] = this.project(target.pos.az, Math.max(target.pos.alt, -6));
      ctx.strokeStyle = 'rgba(90,209,255,0.45)'; ctx.setLineDash([4, 5]); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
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
