// Calculs astronomiques (précision ~0,1–0,3°, largement suffisante pour un 28BYJ-48).
// Formules : Meeus, "Astronomical Algorithms" ; éléments planétaires JPL 1800–2050.

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
export const norm360 = d => ((d % 360) + 360) % 360;
export const norm180 = d => { d = norm360(d); return d > 180 ? d - 360 : d; };
const sin = x => Math.sin(x * D2R);
const cos = x => Math.cos(x * D2R);

export const julianDate = date => date.getTime() / 86400000 + 2440587.5;

/** Temps sidéral local (degrés). */
export function siderealTime(jd, lon) {
  const d = jd - 2451545.0;
  const T = d / 36525;
  return norm360(280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T * T * T / 38710000 + lon);
}

/** Équatorial (RA/Dec) → horizontal (azimut depuis le nord vers l'est, hauteur). */
export function equToHor(ra, dec, lat, lst) {
  const H = lst - ra;
  const alt = Math.asin(sin(dec) * sin(lat) + cos(dec) * cos(lat) * cos(H)) * R2D;
  const az = Math.atan2(-cos(dec) * sin(H), sin(dec) * cos(lat) - cos(dec) * sin(lat) * cos(H)) * R2D;
  return { az: norm360(az), alt };
}

/** Distance angulaire entre deux directions az/alt (degrés). */
export function separation(az1, alt1, az2, alt2) {
  const c = sin(alt1) * sin(alt2) + cos(alt1) * cos(alt2) * cos(az1 - az2);
  return Math.acos(Math.min(1, Math.max(-1, c))) * R2D;
}

/** Réfraction atmosphérique à ajouter à la hauteur vraie (degrés). */
export function refraction(alt) {
  if (alt < -1.5) return 0;
  const h = Math.max(alt, -1);
  return 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * D2R) / 60;
}

/** Précession J2000 → date (approximation linéaire, ok sur quelques décennies). */
export function precess(ra, dec, jd) {
  const years = (jd - 2451545.0) / 365.25;
  const dRa = (3.075 + 1.336 * sin(ra) * Math.tan(dec * D2R)) * 15 / 3600;
  const dDec = 20.04 * cos(ra) / 3600;
  return { ra: norm360(ra + dRa * years), dec: dec + dDec * years };
}

function eclToEqu(lambda, beta, eps) {
  const x = cos(beta) * cos(lambda);
  const y = cos(beta) * sin(lambda);
  const z = sin(beta);
  const ye = y * cos(eps) - z * sin(eps);
  const ze = y * sin(eps) + z * cos(eps);
  return { ra: norm360(Math.atan2(ye, x) * R2D), dec: Math.asin(ze) * R2D };
}

/** Soleil (coordonnées de la date). */
export function sunPosition(jd) {
  const n = jd - 2451545.0;
  const L = norm360(280.460 + 0.9856474 * n);
  const g = norm360(357.528 + 0.9856003 * n);
  const lambda = norm360(L + 1.915 * sin(g) + 0.020 * sin(2 * g));
  return { ...eclToEqu(lambda, 0, 23.439 - 0.0000004 * n), lambda };
}

/** Lune géocentrique (coordonnées de la date) + parallaxe horizontale. */
export function moonPosition(jd) {
  const T = (jd - 2451545.0) / 36525;
  const lambda = norm360(218.32 + 481267.881 * T
    + 6.29 * sin(135.0 + 477198.87 * T) - 1.27 * sin(259.3 - 413335.36 * T)
    + 0.66 * sin(235.7 + 890534.22 * T) + 0.21 * sin(269.9 + 954397.74 * T)
    - 0.19 * sin(357.5 + 35999.05 * T) - 0.11 * sin(186.5 + 966404.03 * T));
  const beta = 5.13 * sin(93.3 + 483202.02 * T) + 0.28 * sin(228.2 + 960400.89 * T)
    - 0.28 * sin(318.3 + 6003.15 * T) - 0.17 * sin(217.6 - 407332.21 * T);
  const parallax = 0.9508 + 0.0518 * cos(135.0 + 477198.87 * T) + 0.0095 * cos(259.3 - 413335.36 * T)
    + 0.0078 * cos(235.7 + 890534.22 * T) + 0.0028 * cos(269.9 + 954397.74 * T);
  return { ...eclToEqu(lambda, beta, 23.439 - 0.013 * T), lambda, beta, parallax };
}

export function moonPhase(jd) {
  const s = sunPosition(jd);
  const m = moonPosition(jd);
  const age = norm360(m.lambda - s.lambda);
  const elong = Math.acos(cos(m.beta) * cos(m.lambda - s.lambda)) * R2D;
  const fraction = (1 - cos(elong)) / 2;
  const names = [
    [10, 'Nouvelle lune'], [80, 'Premier croissant'], [100, 'Premier quartier'],
    [170, 'Gibbeuse croissante'], [190, 'Pleine lune'], [260, 'Gibbeuse décroissante'],
    [280, 'Dernier quartier'], [350, 'Dernier croissant'], [361, 'Nouvelle lune'],
  ];
  return { fraction, waxing: age < 180, name: names.find(([lim]) => age < lim)[1] };
}

// Éléments képlériens JPL : [a, e, I, L, ϖ, Ω] et taux par siècle.
const ELEMENTS = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593],
            [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus:   [[0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255],
            [0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418]],
  earth:   [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0],
            [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0]],
  mars:    [[1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
            [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
            [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn:  [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
            [-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus:  [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503],
            [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
            [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
};

function heliocentric(name, T) {
  const [el, rate] = ELEMENTS[name];
  const [a, e, I, L, w, O] = el.map((v, i) => v + rate[i] * T);
  const M = norm180(L - w);
  const om = w - O;
  const eDeg = e * R2D;
  let E = M + eDeg * sin(M);
  for (let i = 0; i < 8; i++) {
    const dM = M - (E - eDeg * sin(E));
    E += dM / (1 - e * cos(E));
  }
  const xp = a * (cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * sin(E);
  return [
    (cos(om) * cos(O) - sin(om) * sin(O) * cos(I)) * xp + (-sin(om) * cos(O) - cos(om) * sin(O) * cos(I)) * yp,
    (cos(om) * sin(O) + sin(om) * cos(O) * cos(I)) * xp + (-sin(om) * sin(O) + cos(om) * cos(O) * cos(I)) * yp,
    sin(om) * sin(I) * xp + cos(om) * sin(I) * yp,
  ];
}

/** Planète géocentrique (RA/Dec de la date, distance en UA). */
export function planetPosition(name, jd) {
  const T = (jd - 2451545.0) / 36525;
  const p = heliocentric(name, T);
  const e = heliocentric('earth', T);
  const [x, y, z] = [p[0] - e[0], p[1] - e[1], p[2] - e[2]];
  const lambda = norm360(Math.atan2(y, x) * R2D);
  const beta = Math.atan2(z, Math.hypot(x, y)) * R2D;
  const eq = eclToEqu(lambda, beta, 23.43928);
  return { ...precess(eq.ra, eq.dec, jd), dist: Math.hypot(x, y, z) };
}

export const formatDeg = (d, digits = 1) => `${d.toFixed(digits)}°`;

export function formatHMS(deg) {
  const h = norm360(deg) / 15;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}h${String(mm).padStart(2, '0')}`;
}
