// Liaison avec l'ESP32 (WebSocket JSON, voir docs/protocole.md) + monture simulée.
import { norm180 } from './astro.js';

export class Mount extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.sim = null;
    this.state = 'off';          // off | connecting | on
    this.az = 0;
    this.alt = 0;
    this.moving = false;
    this.reconnectTimer = null;
    this.wanted = null;          // {host, simulate} tant qu'on veut être connecté
  }

  connect(host, simulate) {
    this.disconnect();
    this.wanted = { host, simulate };
    if (simulate) {
      this.sim = new SimMount(st => this.onStatus(st));
      this.setState('on');
      return;
    }
    this.open();
  }

  open() {
    if (!this.wanted) return;
    this.setState('connecting');
    let ws;
    try { ws = new WebSocket(`ws://${this.wanted.host}/`); }
    catch { this.scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => { this.setState('on'); this.send({ cmd: 'status' }); };
    ws.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'status') this.onStatus(msg);
      else if (msg.type === 'error') this.dispatchEvent(new CustomEvent('error', { detail: msg.msg }));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setState('off');
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    if (this.wanted) this.reconnectTimer = setTimeout(() => this.open(), 3000);
  }

  disconnect() {
    this.wanted = null;
    clearTimeout(this.reconnectTimer);
    if (this.ws) { const ws = this.ws; this.ws = null; ws.close(); }
    if (this.sim) { this.sim.destroy(); this.sim = null; }
    this.setState('off');
  }

  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.dispatchEvent(new Event('change'));
  }

  onStatus(st) {
    this.az = st.az;
    this.alt = st.alt;
    this.moving = !!st.moving;
    this.dispatchEvent(new Event('change'));
  }

  get connected() { return this.state === 'on'; }

  send(obj) {
    if (this.sim) { this.sim.handle(obj); return true; }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) { this.ws.send(JSON.stringify(obj)); return true; }
    return false;
  }

  goto(az, alt) { return this.send({ cmd: 'goto', az: +az.toFixed(3), alt: +alt.toFixed(3) }); }
  jog(axis, deg) { return this.send({ cmd: 'jog', axis, deg }); }
  sync(az, alt) { return this.send({ cmd: 'sync', az: +az.toFixed(3), alt: +alt.toFixed(3) }); }
  stop() { return this.send({ cmd: 'stop' }); }
  release() { return this.send({ cmd: 'release' }); }
}

/** Reproduit le comportement du firmware pour tester l'app sans matériel. */
class SimMount {
  constructor(emit) {
    this.emit = emit;
    this.az = 0; this.alt = 0;
    this.tAz = 0; this.tAlt = 0;
    this.speed = 25; // °/s
    this.timer = setInterval(() => this.step(0.05), 50);
    setTimeout(() => this.report(), 0);
  }
  destroy() { clearInterval(this.timer); }
  get moving() { return this.az !== this.tAz || this.alt !== this.tAlt; }
  report() { this.emit({ az: this.az, alt: this.alt, moving: this.moving }); }

  handle(m) {
    switch (m.cmd) {
      case 'goto':
        this.tAz = this.az + norm180(m.az - this.az);
        this.tAlt = Math.max(-10, Math.min(90, m.alt));
        break;
      case 'jog':
        if (m.axis === 'az') this.tAz += m.deg; else this.tAlt += m.deg;
        break;
      case 'sync':
        this.az = this.tAz = m.az; this.alt = this.tAlt = m.alt;
        break;
      case 'stop':
        this.tAz = this.az; this.tAlt = this.alt;
        break;
    }
    this.report();
  }

  step(dt) {
    if (!this.moving) return;
    const max = this.speed * dt;
    const move = (cur, tgt) => cur + Math.max(-max, Math.min(max, tgt - cur));
    this.az = move(this.az, this.tAz);
    this.alt = move(this.alt, this.tAlt);
    this.report();
  }
}
