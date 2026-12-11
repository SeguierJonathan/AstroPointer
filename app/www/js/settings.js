const KEY = 'astropointer.settings';

const DEFAULTS = {
  host: '192.168.4.1:81',   // adresse WebSocket de l'ESP32
  simulate: false,          // monture simulée (tests sans ESP32)
  declination: 0,           // déclinaison magnétique, degrés (est positif)
  axis: 'back',             // axe de visée : 'back' (dos/caméra) ou 'top' (bord supérieur)
  trackInterval: 2,         // secondes entre deux corrections en suivi
  refraction: true,
  night: false,
  manualLoc: false,
  lat: 46.6,                // dernière position connue (ou saisie manuelle)
  lon: 2.4,
};

let stored = {};
try { stored = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* valeurs par défaut */ }

export const settings = { ...DEFAULTS, ...stored };

export function saveSettings() {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
