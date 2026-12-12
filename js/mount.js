// Liaison avec l'ESP32 (WebSocket JSON sur /ws, voir docs/protocole.md) + système simulé.
//
// Évènements émis :
//   change  : état de connexion ou position de la monture
//   orient  : orientation reçue du téléphone (detail = message)
//   gps     : position reçue du téléphone (detail = message)
//   info    : informations réseau de l'ESP32 (detail = message)
//   error   : message d'erreur de l'ESP32 (detail = texte)
//   restarting : l'ESP32 redémarre (changement de Wi-Fi)
import { norm180 } from './astro.js';
import { SimCamera } from './simcam.js';

/** L'interface est-elle servie par l'ESP32 lui-même ? */
export const servedByEsp = location.protocol === 'http:' && !['localhost', '127.0.0.1', ''].includes(location.hostname);

export class Mount extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.sim = null;
    this.state = 'off';          // off | connecting | on
    this.az = 0;
    this.alt = 0;
    this.moving = false;
    this.phone = false;          // un téléphone capteur est connecté à l'ESP32
    this.controllers = 0;
    this.info = null;
    this.reconnectTimer = null;
    this.wanted = null;
  }

  url(host) {
    return servedByEsp ? `ws://${location.host}/ws` : `ws://${host}/ws`;
  }

  connect(host, simulate) {
    this.disconnect();
    this.wanted = { host, simulate };
    if (simulate) {
      this.sim = new SimSystem(this);
      this.setState('on');
      return;
    }
    this.open();
  }

  open() {
    if (!this.wanted) return;
    this.setState('connecting');
    let ws;
    try { ws = new WebSocket(this.url(this.wanted.host)); }
    catch { this.scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.setState('on');
      ws.send(JSON.stringify({ type: 'hello', role: 'controller', name: navigator.platform || 'navigateur' }));
    };
    ws.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this.receive(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setState('off');
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  receive(msg) {
    switch (msg.type) {
      case 'status':
        this.az = msg.az; this.alt = msg.alt; this.moving = !!msg.moving;
        this.phone = !!msg.phone; this.controllers = msg.controllers ?? 0;
        this.dispatchEvent(new Event('change'));
        break;
      case 'info':
        this.info = msg;
        this.emit('info', msg);
        break;
      case 'orient': case 'gps': case 'restarting':
      case 'camera': case 'shot': case 'seq': case 'deleted':   // appareil photo du téléphone
        this.emit(msg.type, msg);
        break;
      case 'error':
        this.emit('error', msg.msg);
        break;
    }
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    if (this.wanted) this.reconnectTimer = setTimeout(() => this.open(), 2500);
  }

  disconnect() {
    this.wanted = null;
    clearTimeout(this.reconnectTimer);
    if (this.ws) { const ws = this.ws; this.ws = null; ws.close(); }
    if (this.sim) { this.sim.destroy(); this.sim = null; }
    this.phone = false;
    this.info = null;
    this.setState('off');
  }

  setState(s) {
    if (this.state === s) return;
    this.state = s;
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
  setWifi(mode, ssid, pass) { return this.send({ cmd: 'wifi', mode, ssid, ...(pass ? { pass } : {}) }); }
}

/**
 * Reproduit l'ESP32 + le téléphone fixé sur la monture, pour tester sans matériel :
 * la monture se déplace, et le « téléphone » vise là où pointe la monture.
 */
class SimSystem {
  constructor(hub) {
    this.hub = hub;
    this.az = 0; this.alt = 0;
    this.tAz = 0; this.tAlt = 0;
    this.speed = 25; // °/s
    this.offset = { az: 3.2, alt: -1.4 }; // défaut de montage du téléphone, pour l'alignement
    this.timer = setInterval(() => this.step(0.05), 50);
    this.orientTimer = setInterval(() => this.sendOrient(), 100);
    this.camera = new SimCamera(hub);
    setTimeout(() => {
      hub.receive({ type: 'info', mode: 'sim', ssid: 'simulation', ip: '—', host: '—', version: 'sim' });
      const s = JSON.parse(localStorage.getItem('astropointer.settings') || '{}');
      hub.receive({ type: 'gps', lat: s.lat ?? 46.6, lon: s.lon ?? 2.4, acc: 8 });
      this.report();
      hub.receive(this.camera.caps());
    }, 0);
  }
  destroy() { clearInterval(this.timer); clearInterval(this.orientTimer); this.camera.destroy(); }
  get moving() { return this.az !== this.tAz || this.alt !== this.tAlt; }
  report() {
    this.hub.receive({ type: 'status', az: this.az, alt: this.alt, moving: this.moving, phone: true, controllers: 1 });
  }
  sendOrient() {
    const n = () => (Math.random() - 0.5) * 0.3;
    this.hub.receive({ type: 'orient', az: this.az + this.offset.az + n(), alt: this.alt + this.offset.alt + n(), acc: 3 });
  }

  handle(m) {
    if (m.to === 'phone') { this.camera.handle(m); return; }
    switch (m.cmd) {
      case 'goto':
        this.tAz = this.az + norm180(m.az - this.az);
        this.tAlt = Math.max(-10, Math.min(90, m.alt));
        break;
      case 'jog':
        if (m.axis === 'az') this.tAz += m.deg; else this.tAlt += m.deg;
        break;
      case 'sync':
        // la « vraie » direction ne change pas : on décale seulement le compteur de la monture
        this.offset.az += this.az - m.az; this.offset.alt += this.alt - m.alt;
        this.az = this.tAz = m.az; this.alt = this.tAlt = m.alt;
        break;
      case 'stop':
        this.tAz = this.az; this.tAlt = this.alt;
        break;
      case 'wifi':
        this.hub.receive({ type: 'error', msg: 'simulation : réglage Wi-Fi ignoré' });
        return;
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
