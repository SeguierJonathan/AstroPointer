// Catalogue embarqué. Coordonnées J2000 en degrés (RA, Dec), magnitude visuelle.
import { precess } from './astro.js';

// [id, nom, RA, Dec, mag, constellation]
const STARS = [
  ['sirius', 'Sirius', 101.287, -16.716, -1.46, 'Grand Chien'],
  ['canopus', 'Canopus', 95.988, -52.696, -0.74, 'Carène'],
  ['arcturus', 'Arcturus', 213.915, 19.182, -0.05, 'Bouvier'],
  ['vega', 'Véga', 279.234, 38.784, 0.03, 'Lyre'],
  ['capella', 'Capella', 79.172, 45.998, 0.08, 'Cocher'],
  ['rigel', 'Rigel', 78.634, -8.202, 0.13, 'Orion'],
  ['procyon', 'Procyon', 114.825, 5.225, 0.34, 'Petit Chien'],
  ['betelgeuse', 'Bételgeuse', 88.793, 7.407, 0.42, 'Orion'],
  ['achernar', 'Achernar', 24.429, -57.237, 0.46, 'Éridan'],
  ['altair', 'Altaïr', 297.696, 8.868, 0.76, 'Aigle'],
  ['aldebaran', 'Aldébaran', 68.980, 16.509, 0.86, 'Taureau'],
  ['antares', 'Antarès', 247.352, -26.432, 0.96, 'Scorpion'],
  ['spica', 'Spica', 201.298, -11.161, 0.97, 'Vierge'],
  ['pollux', 'Pollux', 116.329, 28.026, 1.14, 'Gémeaux'],
  ['fomalhaut', 'Fomalhaut', 344.413, -29.622, 1.16, 'Poisson austral'],
  ['deneb', 'Deneb', 310.358, 45.280, 1.25, 'Cygne'],
  ['regulus', 'Régulus', 152.093, 11.967, 1.35, 'Lion'],
  ['adhara', 'Adhara', 104.656, -28.972, 1.50, 'Grand Chien'],
  ['castor', 'Castor', 113.650, 31.888, 1.58, 'Gémeaux'],
  ['shaula', 'Shaula', 263.402, -37.104, 1.62, 'Scorpion'],
  ['bellatrix', 'Bellatrix', 81.283, 6.350, 1.64, 'Orion'],
  ['elnath', 'Elnath', 81.573, 28.608, 1.65, 'Taureau'],
  ['alnilam', 'Alnilam', 84.053, -1.202, 1.69, 'Orion'],
  ['alnitak', 'Alnitak', 85.190, -1.943, 1.77, 'Orion'],
  ['alioth', 'Alioth', 193.507, 55.960, 1.76, 'Grande Ourse'],
  ['dubhe', 'Dubhe', 165.932, 61.751, 1.79, 'Grande Ourse'],
  ['mirfak', 'Mirfak', 51.081, 49.861, 1.79, 'Persée'],
  ['wezen', 'Wezen', 107.098, -26.393, 1.83, 'Grand Chien'],
  ['kaus', 'Kaus Australis', 276.043, -34.385, 1.85, 'Sagittaire'],
  ['alkaid', 'Alkaid', 206.885, 49.313, 1.86, 'Grande Ourse'],
  ['menkalinan', 'Menkalinan', 89.882, 44.948, 1.90, 'Cocher'],
  ['alhena', 'Alhena', 99.428, 16.399, 1.93, 'Gémeaux'],
  ['polaris', 'Étoile polaire', 37.955, 89.264, 1.98, 'Petite Ourse'],
  ['mirzam', 'Mirzam', 95.675, -17.956, 1.98, 'Grand Chien'],
  ['alphard', 'Alphard', 141.897, -8.659, 1.98, 'Hydre'],
  ['hamal', 'Hamal', 31.793, 23.462, 2.00, 'Bélier'],
  ['diphda', 'Diphda', 10.897, -17.987, 2.04, 'Baleine'],
  ['nunki', 'Nunki', 283.816, -26.297, 2.05, 'Sagittaire'],
  ['mirach', 'Mirach', 17.433, 35.621, 2.05, 'Andromède'],
  ['alpheratz', 'Alphératz', 2.097, 29.090, 2.06, 'Andromède'],
  ['kochab', 'Kochab', 222.676, 74.156, 2.07, 'Petite Ourse'],
  ['rasalhague', 'Rasalhague', 263.734, 12.560, 2.07, 'Ophiuchus'],
  ['saiph', 'Saiph', 86.939, -9.670, 2.09, 'Orion'],
  ['almach', 'Almach', 30.975, 42.330, 2.10, 'Andromède'],
  ['algol', 'Algol', 47.042, 40.956, 2.12, 'Persée'],
  ['denebola', 'Denebola', 177.265, 14.572, 2.13, 'Lion'],
  ['navi', 'Navi', 14.177, 60.717, 2.15, 'Cassiopée'],
  ['algieba', 'Algieba', 154.993, 19.842, 2.01, 'Lion'],
  ['mintaka', 'Mintaka', 83.002, -0.299, 2.23, 'Orion'],
  ['mizar', 'Mizar', 200.981, 54.925, 2.23, 'Grande Ourse'],
  ['sadr', 'Sadr', 305.557, 40.257, 2.23, 'Cygne'],
  ['eltanin', 'Eltanin', 269.152, 51.489, 2.24, 'Dragon'],
  ['schedar', 'Schedar', 10.127, 56.537, 2.24, 'Cassiopée'],
  ['caph', 'Caph', 2.295, 59.150, 2.28, 'Cassiopée'],
  ['merak', 'Merak', 165.460, 56.382, 2.37, 'Grande Ourse'],
  ['enif', 'Enif', 326.046, 9.875, 2.39, 'Pégase'],
  ['scheat', 'Scheat', 345.944, 28.083, 2.42, 'Pégase'],
  ['phecda', 'Phecda', 178.458, 53.695, 2.44, 'Grande Ourse'],
  ['alderamin', 'Alderamin', 319.645, 62.586, 2.45, 'Céphée'],
  ['gienah', 'Gienah', 311.553, 33.970, 2.48, 'Cygne'],
  ['markab', 'Markab', 346.190, 15.205, 2.49, 'Pégase'],
  ['menkar', 'Menkar', 45.570, 4.090, 2.53, 'Baleine'],
  ['ruchbah', 'Ruchbah', 21.454, 60.235, 2.68, 'Cassiopée'],
  ['zubenelgenubi', 'Zubenelgenubi', 222.720, -16.042, 2.75, 'Balance'],
  ['algenib', 'Algenib', 3.309, 15.184, 2.83, 'Pégase'],
  ['vindemiatrix', 'Vindemiatrix', 195.544, 10.959, 2.83, 'Vierge'],
  ['fawaris', 'Fawaris', 296.244, 45.131, 2.87, 'Cygne'],
  ['corcaroli', 'Cor Caroli', 194.007, 38.318, 2.89, 'Chiens de chasse'],
  ['albireo', 'Albireo', 292.680, 27.960, 3.05, 'Cygne'],
  ['megrez', 'Megrez', 183.857, 57.033, 3.31, 'Grande Ourse'],
  ['segin', 'Segin', 28.599, 63.670, 3.37, 'Cassiopée'],
];

// [id, nom, surnom, RA, Dec, mag, genre, constellation]
const DEEP = [
  ['m31', 'M31', "Galaxie d'Andromède", 10.685, 41.269, 3.4, 'Galaxie', 'Andromède'],
  ['m45', 'M45', 'Pléiades', 56.750, 24.117, 1.6, 'Amas ouvert', 'Taureau'],
  ['m42', 'M42', "Nébuleuse d'Orion", 83.822, -5.391, 4.0, 'Nébuleuse', 'Orion'],
  ['m44', 'M44', 'La Crèche', 130.100, 19.667, 3.7, 'Amas ouvert', 'Cancer'],
  ['ngc869', 'NGC 869/884', 'Double amas de Persée', 34.750, 57.130, 4.3, 'Amas ouvert', 'Persée'],
  ['m13', 'M13', "Grand amas d'Hercule", 250.423, 36.461, 5.8, 'Amas globulaire', 'Hercule'],
  ['m33', 'M33', 'Galaxie du Triangle', 23.462, 30.660, 5.7, 'Galaxie', 'Triangle'],
  ['m8', 'M8', 'Nébuleuse de la Lagune', 270.904, -24.387, 6.0, 'Nébuleuse', 'Sagittaire'],
  ['m22', 'M22', '', 279.100, -23.905, 5.1, 'Amas globulaire', 'Sagittaire'],
  ['m5', 'M5', '', 229.638, 2.081, 5.6, 'Amas globulaire', 'Serpent'],
  ['m11', 'M11', 'Amas du Canard sauvage', 282.767, -6.270, 5.8, 'Amas ouvert', 'Écu'],
  ['m3', 'M3', '', 205.548, 28.377, 6.2, 'Amas globulaire', 'Chiens de chasse'],
  ['m16', 'M16', "Nébuleuse de l'Aigle", 274.700, -13.807, 6.0, 'Nébuleuse', 'Serpent'],
  ['m17', 'M17', 'Nébuleuse Oméga', 275.196, -16.171, 6.0, 'Nébuleuse', 'Sagittaire'],
  ['m20', 'M20', 'Nébuleuse Trifide', 270.596, -23.030, 6.3, 'Nébuleuse', 'Sagittaire'],
  ['m35', 'M35', '', 92.225, 24.333, 5.3, 'Amas ouvert', 'Gémeaux'],
  ['m36', 'M36', '', 84.083, 34.140, 6.3, 'Amas ouvert', 'Cocher'],
  ['m37', 'M37', '', 88.074, 32.545, 6.2, 'Amas ouvert', 'Cocher'],
  ['m38', 'M38', '', 82.169, 35.851, 7.4, 'Amas ouvert', 'Cocher'],
  ['m39', 'M39', '', 322.950, 48.433, 4.6, 'Amas ouvert', 'Cygne'],
  ['m92', 'M92', '', 259.281, 43.136, 6.4, 'Amas globulaire', 'Hercule'],
  ['m81', 'M81', 'Galaxie de Bode', 148.888, 69.065, 6.9, 'Galaxie', 'Grande Ourse'],
  ['m82', 'M82', 'Galaxie du Cigare', 148.968, 69.680, 8.4, 'Galaxie', 'Grande Ourse'],
  ['m27', 'M27', "Nébuleuse de l'Haltère", 299.901, 22.721, 7.5, 'Nébuleuse planétaire', 'Petit Renard'],
  ['m101', 'M101', 'Galaxie du Moulinet', 210.802, 54.349, 7.9, 'Galaxie', 'Grande Ourse'],
  ['m104', 'M104', 'Galaxie du Sombrero', 189.998, -11.623, 8.0, 'Galaxie', 'Vierge'],
  ['m1', 'M1', 'Nébuleuse du Crabe', 83.633, 22.015, 8.4, 'Rémanent de supernova', 'Taureau'],
  ['m51', 'M51', 'Galaxie du Tourbillon', 202.470, 47.195, 8.4, 'Galaxie', 'Chiens de chasse'],
  ['m64', 'M64', "Galaxie de l'Œil noir", 194.182, 21.683, 8.5, 'Galaxie', 'Chevelure de Bérénice'],
  ['m63', 'M63', 'Galaxie du Tournesol', 198.955, 42.029, 8.6, 'Galaxie', 'Chiens de chasse'],
  ['m87', 'M87', '', 187.706, 12.391, 8.6, 'Galaxie', 'Vierge'],
  ['m57', 'M57', "Nébuleuse de l'Anneau", 283.396, 33.029, 8.8, 'Nébuleuse planétaire', 'Lyre'],
  ['m66', 'M66', '', 170.063, 12.991, 8.9, 'Galaxie', 'Lion'],
  ['m97', 'M97', 'Nébuleuse du Hibou', 168.699, 55.019, 9.9, 'Nébuleuse planétaire', 'Grande Ourse'],
];

// [id, nom, magnitude typique]
const PLANETS = [
  ['mercury', 'Mercure', 0.0], ['venus', 'Vénus', -4.2], ['mars', 'Mars', 0.5],
  ['jupiter', 'Jupiter', -2.3], ['saturn', 'Saturne', 0.6],
  ['uranus', 'Uranus', 5.7], ['neptune', 'Neptune', 7.8],
];

/** Tracés de constellations (paires d'id d'étoiles). */
export const LINES = [
  // Orion
  ['betelgeuse', 'bellatrix'], ['betelgeuse', 'alnitak'], ['bellatrix', 'mintaka'],
  ['mintaka', 'alnilam'], ['alnilam', 'alnitak'], ['alnitak', 'saiph'], ['mintaka', 'rigel'],
  // Grande Ourse
  ['alkaid', 'mizar'], ['mizar', 'alioth'], ['alioth', 'megrez'], ['megrez', 'dubhe'],
  ['dubhe', 'merak'], ['merak', 'phecda'], ['phecda', 'megrez'],
  // Cassiopée
  ['caph', 'schedar'], ['schedar', 'navi'], ['navi', 'ruchbah'], ['ruchbah', 'segin'],
  // Cygne
  ['deneb', 'sadr'], ['sadr', 'albireo'], ['fawaris', 'sadr'], ['sadr', 'gienah'],
  // Pégase + Andromède
  ['markab', 'scheat'], ['scheat', 'alpheratz'], ['alpheratz', 'algenib'], ['algenib', 'markab'],
  ['alpheratz', 'mirach'], ['mirach', 'almach'],
  // Lion
  ['regulus', 'algieba'], ['algieba', 'denebola'], ['denebola', 'regulus'],
  // Gémeaux, Grand Chien, Cocher, Scorpion
  ['castor', 'pollux'], ['pollux', 'alhena'],
  ['sirius', 'mirzam'], ['sirius', 'adhara'], ['adhara', 'wezen'],
  ['capella', 'menkalinan'], ['menkalinan', 'elnath'],
  ['antares', 'shaula'],
  // Triangle d'été
  ['vega', 'deneb'], ['deneb', 'altair'], ['altair', 'vega'],
];

/** Construit la liste des objets, étoiles et ciel profond précessés à la date. */
export function buildCatalog(jd) {
  const list = [
    { id: 'moon', name: 'Lune', type: 'moon', kind: 'Satellite', mag: -12.7 },
    { id: 'sun', name: 'Soleil', type: 'sun', kind: 'Étoile', mag: -26.7 },
  ];
  for (const [id, name, mag] of PLANETS) list.push({ id, name, type: 'planet', kind: 'Planète', mag });
  for (const [id, name, ra, dec, mag, con] of STARS) {
    list.push({ id, name, type: 'star', kind: 'Étoile', mag, con, ...precess(ra, dec, jd) });
  }
  for (const [id, name, alias, ra, dec, mag, kind, con] of DEEP) {
    list.push({ id, name: alias ? `${name} · ${alias}` : name, short: name, type: 'deep', kind, mag, con, ...precess(ra, dec, jd) });
  }
  return list;
}
