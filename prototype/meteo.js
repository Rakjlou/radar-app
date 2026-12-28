// Météo fictive : un bruit continu dans l'espace et le temps, poussé par un vent d'ouest.
// Le même décalage par rapport à « maintenant » donne toujours la même scène.
const VENT_X = 45; // km/h vers l'est
const VENT_Y = 12; // km/h vers le nord

const lisser = (x) => x * x * (3 - 2 * x);
const melanger = (a, b, f) => a + (b - a) * f;
const rampe = (min, max, x) => lisser(Math.min(1, Math.max(0, (x - min) / (max - min))));

export function hachage(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

function bruit(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = lisser(x - xi), fy = lisser(y - yi), fz = lisser(z - zi);
  const plan = (k) => melanger(
    melanger(hachage(xi, yi, k), hachage(xi + 1, yi, k), fx),
    melanger(hachage(xi, yi + 1, k), hachage(xi + 1, yi + 1, k), fx),
    fy,
  );
  return melanger(plan(zi), plan(zi + 1), fz);
}

// nuages : couverture de 0 à 1. pluie : mm/h. hiver : ciel très nuageux, à pluie égale ;
// environ 14 % de la carte sans nuages, 32 % en gris léger et 54 % en gris dense, proche de fin décembre 2026.
export function meteo(lon, lat, heures, hiver) {
  const x = (lon - 2) * 76 - VENT_X * heures;
  const y = (lat - 46.5) * 111 - VENT_Y * heures;
  const front = bruit(x / 330, y / 330, heures / 20);
  const averse = 0.65 * bruit(x / 95 + 40, y / 95, heures / 5) + 0.35 * bruit(x / 38, y / 38 + 70, heures / 2);
  const humidite = 0.6 * front + 0.4 * averse;
  return {
    // Quelques trouées, pour montrer aussi la pluie sans nuages.
    nuages: (hiver ? rampe(0.12, 0.70, humidite) : rampe(0.34, 0.64, humidite)) * (1 - rampe(0.7, 0.8, bruit(x / 140, y / 140 + 20, heures / 10) - (hiver ? 0.1 : 0))),
    pluie: 480 * Math.max(0, humidite - 0.53) ** 2.5,
  };
}

// Seuils de pluie en mm/h, du plus faible au plus fort : 2,5 et 10 sont ceux du guide de l'OMM.
export const SEUILS_PLUIE = [0.2, 2.5, 10];
// Part du ciel couverte : gris léger pour la couverture totale, gris dense pour la deuxième couche la plus couverte.
export const SEUIL_NUAGES = 0.3;
// La météo fictive n'a pas de couches : le gris dense y commence à 5 huitièmes de couverture.
const SANS_COUCHES = 0.625 - SEUIL_NUAGES;

// 0 : pas de pluie ; 1 à 3 : faible, modérée, forte.
export const niveauPluie = (pluie) => SEUILS_PLUIE.filter((seuil) => pluie >= seuil).length;
// Une puissance qui rend la pluie à peu près linéaire dans l'espace : les bords interpolés sont plus lisses.
// Les images du service ont la même échelle.
export const adoucir = (pluie) => pluie ** 0.4;

// Une scène remplit la grille de motif.js, fixée au sol : le point (i, j) est en (i0 + i, j0 + j) × pas, en coordonnées
// Mercator (0 à 1), et porte trois valeurs : couverture totale, deuxième couche la plus couverte, pluie adoucie.
export const sceneFictive = (heures, hiver) => ({
  remplir({ pas, i0, j0, colonnes, lignes, valeurs }) {
    for (let j = 0, k = 0; j < lignes; j++) {
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (j0 + j) * pas))) * 180 / Math.PI;
      for (let i = 0; i < colonnes; i++, k += 3) {
        const { nuages, pluie } = meteo((i0 + i) * pas * 360 - 180, lat, heures, hiver);
        valeurs[k] = nuages;
        valeurs[k + 1] = nuages - SANS_COUCHES;
        valeurs[k + 2] = adoucir(pluie);
      }
    }
  },
});
