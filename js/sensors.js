// Données du téléphone fixé sur la monture, reçues via l'ESP32.
import { R2D, norm360 } from './astro.js';

/**
 * Direction visée à partir du quaternion du capteur Android TYPE_ROTATION_VECTOR
 * (repère monde : x = est, y = nord, z = zénith).
 * axis 'back' : sortie de la caméra arrière ; 'top' : bord supérieur du téléphone.
 */
function pointingFromQuaternion([x, y, z, w], axis) {
  if (axis === 'top') {
    // R · (0, 1, 0) = 2e colonne de la matrice de rotation
    return [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)];
  }
  // R · (0, 0, -1) = opposé de la 3e colonne
  return [-2 * (x * z + y * w), -2 * (y * z - x * w), -(1 - 2 * (x * x + y * y))];
}

export class PhoneSensors extends EventTarget {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings;
    this.az = null;
    this.alt = null;
    this.accuracy = null;   // précision boussole 0 (non fiable) … 3 (haute)
    this.last = 0;
    this.gps = null;        // { lat, lon, acc, time }
  }

  onOrient(msg) {
    const { axis, declination } = this.getSettings();
    if (Array.isArray(msg.q)) {
      const [x, y, z] = pointingFromQuaternion(msg.q, axis);
      this.az = norm360(Math.atan2(x, y) * R2D + declination);
      this.alt = Math.asin(Math.max(-1, Math.min(1, z / (Math.hypot(x, y, z) || 1)))) * R2D;
    } else {
      this.az = norm360(msg.az);   // système simulé
      this.alt = msg.alt;
    }
    this.accuracy = msg.acc ?? null;
    this.last = performance.now();
    this.dispatchEvent(new Event('change'));
  }

  onGps(msg) {
    this.gps = { lat: msg.lat, lon: msg.lon, acc: msg.acc ?? 0, time: Date.now() };
    this.dispatchEvent(new Event('gps'));
  }

  get fresh() { return this.az != null && performance.now() - this.last < 2000; }
  get gpsFresh() { return this.gps && Date.now() - this.gps.time < 10 * 60000; }

  reset() { this.az = this.alt = null; this.gps = null; }
}
