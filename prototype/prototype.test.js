import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITES, PAS_PLUIE, sceneImages } from './images.js';
import { aCharger, associer, libelle, listeInstants, maintenant } from './instants.js';
import { SEUILS_PLUIE, SEUIL_NUAGES, adoucir, meteo, niveauPluie } from './meteo.js';
import { normaliserAdresse } from './service.js';

const MIN = 60_000;
const H = 60 * MIN;
const t0 = maintenant(Date.parse('2026-12-27T13:37:42Z'));
const instants = listeInstants(t0);

test('les instants suivent les pas du §5', () => {
  assert.equal(instants[0], t0 - 2 * H);
  assert.ok(instants.includes(t0));
  assert.ok(instants.at(-1) >= t0 + 96 * H && instants.at(-1) < t0 + 97 * H);
  instants.slice(1).forEach((t, i) => {
    const debut = instants[i] - t0;
    const pas = debut < 3 * H ? 5 * MIN : debut < 6 * H ? 15 * MIN : H;
    assert.ok(t > instants[i] && t - instants[i] <= pas);
    assert.equal(t % pas, 0);
  });
});

test("l'heure suit le §1", () => {
  assert.equal(libelle(t0, t0), '');
  assert.equal(libelle(t0 + H, t0), '15:35');
  assert.equal(libelle(t0 + 24 * H, t0), 'lun. 28 déc. 14:35');
});

// Un lieu peut passer quelques heures au sec : la condition porte sur la France métropolitaine.
test('chaque instant a sa pluie et ses nuages en France', () => {
  for (const t of instants) {
    let nuages = 0, pluie = 0;
    for (let lon = -4.5; lon <= 8; lon += 0.25) {
      for (let lat = 42.5; lat <= 51; lat += 0.25) {
        const m = meteo(lon, lat, (t - t0) / H);
        if (m.nuages >= SEUIL_NUAGES) nuages++;
        if (niveauPluie(m.pluie)) pluie++;
      }
    }
    assert.ok(nuages && pluie, `${(t - t0) / H} h : ${nuages} nuages, ${pluie} pluies`);
  }
});

const nom = (t, source) => `${new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '')}-${source}.webp`;
const suite = (debut, fin, pas) => Array.from({ length: (fin - debut) / pas + 1 }, (_, i) => t0 + debut + i * pas);

test('vraie météo : un instant par image de pluie, avec les nuages les plus proches', () => {
  const pluie = [...suite(-H, 3 * H, 5 * MIN), ...suite(3 * H + 10 * MIN, 5 * H + 10 * MIN, 15 * MIN)].map((t) => nom(t, 'radar'));
  const nuages = suite(-50 * MIN, 70 * MIN, 15 * MIN).map((t) => nom(t, 'arome-pi-20261227T1200'));
  const liste = associer({ maintenant: '20261227T1335', pluie, nuages });
  assert.equal(liste.t0, t0);
  assert.equal(liste.instants.length, pluie.length);
  const a = (t) => liste.images[liste.instants.indexOf(t)];
  assert.deepEqual(a(t0), { pluie: nom(t0, 'radar'), nuages: nom(t0 - 5 * MIN, 'arome-pi-20261227T1200') });
  assert.equal(a(t0 + 5 * MIN).nuages, nom(t0 + 10 * MIN, 'arome-pi-20261227T1200'));
  assert.equal(a(t0 + 100 * MIN).nuages, nuages.at(-1)); // 30 min d'écart
  assert.equal(a(t0 + 105 * MIN).nuages, undefined);
});
test('vraie météo : « maintenant » existe toujours, même sans image', () => {
  const pluie = [nom(t0 - 20 * MIN, 'radar'), nom(t0 + 10 * MIN, 'arome-pi-20261227T1200')];
  const liste = associer({ maintenant: '20261227T1335', pluie, nuages: [] });
  assert.deepEqual(liste.instants, [t0 - 20 * MIN, t0, t0 + 10 * MIN]);
  assert.deepEqual(liste.images[1], { pluie: undefined, nuages: undefined });
});
test('chargement : le présent, 30 min de chaque côté, puis autour de l\'instant regardé', () => {
  const liste = suite(-2 * H, 2 * H, 5 * MIN), i = liste.indexOf(t0);
  const ouverture = aCharger(liste, t0, i, 0);
  assert.equal(ouverture[0], i);
  assert.deepEqual([...ouverture].sort((a, b) => a - b), Array.from({ length: 13 }, (_, n) => i - 6 + n));
  assert.deepEqual(aCharger(liste, t0, 5, -1).slice(0, 8), [5, 4, 3, 2, 1, 0, 6, 7]);
});

test('niveaux des images : un seuil de pluie pile est compté, juste en dessous non', () => {
  const niveau = (mm) => Math.round(mm ** 0.4 / PAS_PLUIE);
  SEUILS_PLUIE.forEach((seuil, n) => {
    assert.ok(niveau(seuil) * PAS_PLUIE > adoucir(seuil));
    assert.ok((niveau(seuil) - 1) * PAS_PLUIE < adoucir(seuil), `seuil ${n}`);
  });
  assert.ok(5 / 15 > SEUIL_NUAGES && 4 / 15 < SEUIL_NUAGES);
});

// Grille de 5 × 5 points autour d'un pixel de l'image de pluie, à un zoom donné.
const L = 1460, L2 = 730;
function lireAutour(images, zoom, x, y) {
  const pas = 8 / (512 * 2 ** zoom), px = 256 * 2 ** 7 * pas;
  const grille = { pas, i0: Math.round((15836 + x) / px) - 2, j0: Math.round((10896 + y) / px) - 2, colonnes: 5, lignes: 5, valeurs: new Float32Array(75) };
  sceneImages(...images).remplir(grille);
  return Array.from({ length: 25 }, (_, k) => [...grille.valeurs.slice(3 * k, 3 * k + 3)]);
}
const pluieDe = (niveau) => ({ pixels: new Uint8Array(L * 1390).map((_, k) => niveau(k % L, Math.floor(k / L))) });

test('échantillonnage : une averse d\'un pixel ne disparaît à aucun zoom', () => {
  const image = pluieDe((x, y) => (x === 700 && y === 600 ? 10 : 0));
  for (const zoom of [4, 5, 6, 7, 8]) {
    assert.ok(lireAutour([image, null], zoom, 700, 600).some(([, , p]) => Math.abs(p - 1.5) < 1e-6), `zoom ${zoom}`);
  }
  assert.ok(lireAutour([image, null], 10, 700, 600).some(([, , p]) => p > adoucir(0.2)));
});
test('échantillonnage : 0,2 mm/h pile garde sa surface une fois zoomé', () => {
  const image = pluieDe((x) => (x >= 700 ? 4 : 0));
  const pluvieux = (x) => lireAutour([image, null], 11, x, 600)[12][2] > adoucir(0.2);
  assert.deepEqual([pluvieux(699), pluvieux(699.5), pluvieux(700.5), pluvieux(701)], [false, false, true, true]);
});
test('échantillonnage : nuages, deux couches ; hors des images, rien', () => {
  const nuages = { canaux: 2, pixels: new Uint8Array(L2 * 695 * 2).map((_, k) => (k % 2 ? 6 : 12)) };
  for (const zoom of [5, 7, 10]) {
    const [totale, deuxieme, pluie] = lireAutour([null, nuages], zoom, 700, 600)[12];
    assert.ok(Math.abs(totale - 0.8) < 1e-5 && Math.abs(deuxieme - 0.4) < 1e-5 && pluie === 0);
    assert.deepEqual(lireAutour([null, nuages], zoom, -400, 600)[12], [0, 0, 0]);
  }
  assert.ok(Math.abs(LIMITES.gauche * 360 - 180 + 6) < 0.03 && Math.abs(LIMITES.droite * 360 - 180 - 10) < 0.03);
});

test('adresse du service : avec ou sans https://, avec ou sans barre finale', () => {
  for (const texte of ['meteo.exemple.fr', 'https://meteo.exemple.fr/', ' http://meteo.exemple.fr// ']) {
    assert.equal(normaliserAdresse(texte), 'https://meteo.exemple.fr');
  }
  assert.equal(normaliserAdresse('http://localhost:8001/'), 'http://localhost:8001');
});
