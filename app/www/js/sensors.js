// Capteurs du téléphone : orientation absolue (boussole + gyro) et GPS.
import { D2R, R2D, norm360 } from './astro.js';

/**
 * Direction visée par le téléphone, à partir des angles W3C alpha/beta/gamma
 * (repère terrestre : x = est, y = nord, z = zénith ; R = Rz(α)·Rx(β)·Ry(γ)).
 * axis 'back' : sortie de la caméra arrière ; 'top' : bord supérieur du téléphone.
 */
function pointingVector(alpha, beta, gamma, axis) {
  const a = alpha * D2R, b = beta * D2R, g = gamma * D2R;
  const ca = Math.cos(a), sa = Math.sin(a);
  const cb = Math.cos(b), sb = Math.sin(b);
  const cg = Math.cos(g), sg = Math.sin(g);
  if (axis === 'top') return [-sa * cb, ca * cb, sb];
  return [-(ca * sg + sa * sb * cg), -(sa * sg - ca * sb * cg), -(cb * cg)];
}

export class Orientation extends EventTarget {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings;
    this.vec = null;
    this.az = null;
    this.alt = null;
    this.available = false;
    this.lastEvent = 0;
    this.usingAbsolute = false;
  }

  start() {
    const handler = abs => ev => {
      if (ev.alpha == null || ev.beta == null || ev.gamma == null) return;
      if (abs) this.usingAbsolute = true;
      else if (this.usingAbsolute || !ev.absolute) return; // on veut une référence au nord
      this.update(ev.alpha, ev.beta, ev.gamma);
    };
    window.addEventListener('deviceorientationabsolute', handler(true));
    window.addEventListener('deviceorientation', handler(false));
  }

  update(alpha, beta, gamma) {
    const { axis, declination } = this.getSettings();
    const v = pointingVector(alpha, beta, gamma, axis);
    // Lissage exponentiel sur le vecteur (évite le saut 359° → 0°)
    const k = 0.25;
    this.vec = this.vec ? this.vec.map((c, i) => c + (v[i] - c) * k) : v;
    const [x, y, z] = this.vec;
    const n = Math.hypot(x, y, z) || 1;
    this.az = norm360(Math.atan2(x, y) * R2D + declination);
    this.alt = Math.asin(z / n) * R2D;
    this.available = true;
    this.lastEvent = performance.now();
    this.dispatchEvent(new Event('change'));
  }

  get fresh() { return this.available && performance.now() - this.lastEvent < 2000; }
}

/**
 * Suivi GPS via l'API web. Dans l'app Android, la WebView de Capacitor relaie
 * la demande d'autorisation de localisation (permissions déclarées dans le manifeste).
 */
export function watchLocation(onFix, onError) {
  const fix = p => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, time: Date.now() });
  if (!('geolocation' in navigator)) { onError('GPS indisponible'); return; }
  navigator.geolocation.watchPosition(fix, e => onError(e.message), { enableHighAccuracy: true, maximumAge: 10000 });
}
