import assert from 'node:assert/strict';
import test from 'node:test';
import { libelle, listeInstants, maintenant } from './instants.js';
import { SEUILS_NUAGES, meteo, niveauPluie } from './meteo.js';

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
        if (m.nuages >= SEUILS_NUAGES[0]) nuages++;
        if (niveauPluie(m.pluie)) pluie++;
      }
    }
    assert.ok(nuages && pluie, `${(t - t0) / H} h : ${nuages} nuages, ${pluie} pluies`);
  }
});
