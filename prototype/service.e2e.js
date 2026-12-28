// Vraie météo, avec un faux service : aucune demande ne sort vers le vrai.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as attendre } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = 8124;
const SERVICE = 'https://meteo.test';
const MOT_DE_PASSE = 'sesame';
const MIN = 60_000;
const T0 = Date.parse('2026-12-27T15:05Z');

let serveur, navigateur, page, cdp;
let service, demandes, console_; // état du faux service, demandes reçues, messages de la console

const date = (t) => new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '');
const suite = (debut, fin, pas) => Array.from({ length: (fin - debut) / pas + 1 }, (_, i) => T0 + (debut + i * pas) * MIN);

// Le navigateur reconnaît le format au contenu : un PNG uni, facile à écrire, remplace une image WebP.
function imageUnie(largeur, hauteur, couleur) {
  const bloc = (type, donnees) => {
    const corps = Buffer.concat([Buffer.from(type), donnees]), taille = Buffer.alloc(4), somme = Buffer.alloc(4);
    taille.writeUInt32BE(donnees.length);
    somme.writeUInt32BE(crc32(corps));
    return Buffer.concat([taille, corps, somme]);
  };
  const entete = Buffer.alloc(13);
  entete.writeUInt32BE(largeur, 0);
  entete.writeUInt32BE(hauteur, 4);
  entete.set([8, 2], 8); // 8 bits, RVB
  const ligne = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(largeur).fill(Buffer.from(couleur)))]);
  const pixels = deflateSync(Buffer.concat(Array(hauteur).fill(ligne)));
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), bloc('IHDR', entete), bloc('IDAT', pixels), bloc('IEND', Buffer.alloc(0))]);
}
const PLUIE = imageUnie(1460, 1390, [12, 12, 12]);
const NUAGES = imageUnie(730, 695, [9, 2, 0]);

async function repondre(route) {
  const requete = route.request();
  const chemin = new URL(requete.url()).pathname.slice(1);
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization' };
  if (requete.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
  demandes.push(chemin);
  if (service.panne) return route.abort('connectionrefused');
  if ((await requete.allHeaders()).authorization !== `Bearer ${MOT_DE_PASSE}`) return route.fulfill({ status: 401, headers });
  if (chemin === 'instants') {
    const { t0, pluie, nuages, piaf } = service;
    return route.fulfill({ headers, json: { maintenant: date(t0), piaf_en_cours: piaf, pluie, nuages } });
  }
  await attendre(service.delai);
  if (service.disparues.has(chemin.split('/').pop())) return route.fulfill({ status: 404, headers }).catch(() => {});
  // Une demande annulée entre-temps ne peut plus recevoir sa réponse.
  return route.fulfill({ headers, contentType: 'image/webp', body: chemin.includes('pluie') ? PLUIE : NUAGES }).catch(() => {});
}

before(async () => {
  serveur = spawn('python3', ['-m', 'http.server', PORT], { cwd: import.meta.dirname, stdio: 'ignore' });
  await attendre(500);
  navigateur = await chromium.launch();
});
after(async () => {
  await navigateur?.close();
  serveur.kill();
});
beforeEach(async () => {
  await page?.context().close();
  const contexte = await navigateur.newContext({ ...devices['Pixel 7'], viewport: { width: 412, height: 839 }, deviceScaleFactor: 1 });
  page = await contexte.newPage();
  console_ = [];
  page.on('console', (m) => console_.push(m.text()));
  page.on('pageerror', (e) => console_.push(`erreur ${e.message}`));
  await page.route(`${SERVICE}/**`, repondre);
  cdp = await contexte.newCDPSession(page);
  demandes = [];
  service = {
    t0: T0, piaf: false, panne: false, delai: 0, disparues: new Set(),
    pluie: [...suite(-240, 0, 5).map((t) => `${date(t)}-radar.webp`), ...suite(10, 175, 15).map((t) => `${date(t)}-arome-pi-20261227T1400.webp`)],
    nuages: suite(-245, 175, 15).map((t) => `${date(t)}-arome-pi-20261227T1400.webp`),
  };
});

const pret = () => page.waitForSelector('body.pret', { state: 'attached' });
async function ouvrir(motDePasse = MOT_DE_PASSE) {
  await page.goto(`http://localhost:${PORT}/`);
  await page.evaluate((r) => localStorage.setItem('radar-app-service', JSON.stringify(r)), { adresse: SERVICE, motDePasse });
  await page.reload();
  await pret();
}
const lire = () => page.evaluate(() => ({
  t: radar.instants[radar.etat.instant],
  ecart: radar.etat.instant - radar.iMaintenant,
  affichee: radar.affichee?.t,
  images: radar.affichee?.cle,
  avis: document.querySelector('#heure small').textContent,
  heure: document.querySelector('#heure span').textContent,
  retard: !!document.querySelector('#heure .retard'),
}));
async function attendreQue(condition, delai = 8000) {
  const fin = Date.now() + delai;
  for (;;) {
    const etat = await lire();
    if (condition(etat)) return etat;
    assert.ok(Date.now() < fin, JSON.stringify(etat));
    await attendre(30);
  }
}
const aJour = () => attendreQue(({ t, affichee }) => t === affichee);
const toucher = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 600, id: 0 }] });
async function glisser(dx, pas = 20) {
  const x = dx > 0 ? 30 : 380;
  await toucher('touchStart', x);
  await toucher('touchMove', x + 12 * Math.sign(dx));
  await attendre(250);
  for (let i = 0; i <= pas; i++) await toucher('touchMove', x + (12 * Math.sign(dx)) + dx * i / pas);
}
const cacher = (cachee) => page.evaluate((c) => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: c });
  document.dispatchEvent(new Event('visibilitychange'));
}, cachee);
const listes = () => demandes.filter((d) => d === 'instants').length;

test('réglages : saisis une fois, effacés d\'un bouton ; le mot de passe ne va que dans l\'en-tête', async () => {
  await page.goto(`http://localhost:${PORT}/`);
  await pret();
  assert.equal(demandes.length, 0);
  await page.locator('#ouvrir-reglages').tap();
  await page.locator('[name=adresse]').fill('meteo.test/');
  await page.locator('[name=motDePasse]').fill(` ${MOT_DE_PASSE} `);
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Utiliser' }).tap()]);
  await pret();
  await aJour();
  assert.equal(await page.locator('[name=hiver]').isVisible(), false);
  assert.ok(![...demandes, ...console_].some((texte) => texte.includes(MOT_DE_PASSE)));
  assert.match(await page.locator('.maplibregl-ctrl-attrib').textContent(), /Source : Météo-France.*Weather data by Open-Meteo\.com/);
  await page.locator('#ouvrir-reglages').tap();
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Effacer' }).tap()]);
  await pret();
  assert.equal(await page.evaluate(() => localStorage.getItem('radar-app-service')), null);
  assert.equal(await page.evaluate(() => radar.iMaintenant), 24); // la météo fictive
});

test('première ouverture : le présent d\'abord, puis 30 min de chaque côté, rien d\'autre', async () => {
  await ouvrir();
  const { avis, heure } = await aJour();
  assert.deepEqual([avis, heure], ['', '']);
  await attendre(700);
  assert.deepEqual(demandes.slice(0, 3), ['instants', `images/pluie/${date(T0)}-radar.webp`, `images/nuages/${date(T0 - 5 * MIN)}-arome-pi-20261227T1400.webp`]);
  assert.equal(demandes.filter((d) => d.includes('pluie')).length, 6 + 1 + 2);
  assert.equal(new Set(demandes).size, demandes.length);
});

test('mot de passe refusé : un message, aucune météo, aucune insistance', async () => {
  await ouvrir('faux');
  await attendreQue(({ avis }) => avis === 'Mot de passe refusé');
  await attendre(4000);
  assert.equal(listes(), 1);
  assert.equal((await lire()).affichee, undefined);
});

test('service arrêté dès l\'ouverture : jamais de météo fictive ; il revient, elle aussi', async () => {
  service.panne = true;
  await ouvrir();
  await attendreQue(({ avis }) => avis === 'Service injoignable');
  assert.equal((await lire()).affichee, undefined);
  service.panne = false;
  await attendreQue(({ t, affichee, avis }) => t === affichee && !avis, 12_000);
});

test('service arrêté ensuite : la dernière vraie météo reste', async () => {
  await ouvrir();
  await aJour();
  service.panne = true;
  await cacher(true);
  await cacher(false);
  await attendreQue(({ avis }) => avis === 'Service injoignable');
  assert.equal((await lire()).affichee, T0);
  service.panne = false;
  await attendreQue(({ avis }) => !avis, 12_000);
});

test('glissement rapide sur un réseau lent : la dernière image reste, l\'heure s\'atténue, puis la bonne arrive', async () => {
  await ouvrir();
  await aJour();
  service.delai = 700;
  await glisser(320);
  await attendre(400);
  const pendant = await lire();
  assert.ok(pendant.ecart < -30 && pendant.retard && pendant.affichee !== pendant.t && pendant.affichee, JSON.stringify(pendant));
  await toucher('touchEnd');
  const { retard, images } = await aJour();
  assert.equal(retard, false);
  assert.ok(images.includes(`${date((await lire()).t)}-radar`));
});

test('PIAF en cours : la liste est redemandée jusqu\'à la fin, sans changer l\'instant regardé', async () => {
  service.piaf = true;
  await ouvrir();
  await aJour();
  await glisser(-(24 + 8 * 3));
  await toucher('touchEnd');
  const avant = await aJour();
  assert.equal(avant.t, T0 + 40 * MIN);
  service.piaf = false;
  service.pluie = [...service.pluie.filter((n) => n.includes('radar')), ...suite(5, 180, 5).map((t) => `${date(t)}-piaf-20261227T1500.webp`)];
  const apres = await attendreQue(({ t, affichee, images }) => t === affichee && images.includes('piaf'));
  assert.deepEqual([apres.t, apres.ecart], [avant.t, 8]);
  const n = listes();
  await attendre(5000);
  assert.equal(listes(), n);
});

test('image disparue (404) : la liste est redemandée une fois, sans boucle', async () => {
  service.disparues.add(`${date(T0)}-radar.webp`);
  await ouvrir();
  await attendreQue(({ avis }) => avis === 'Pluie indisponible');
  await attendre(1500);
  assert.equal(listes(), 2);
  assert.equal(demandes.filter((d) => d.endsWith(`${date(T0)}-radar.webp`)).length, 1);
});

test('retour depuis l\'arrière-plan : rien n\'est demandé caché, puis « maintenant » avance', async () => {
  await ouvrir();
  await aJour();
  await attendre(1500);
  await cacher(true);
  const n = demandes.length;
  service.t0 = T0 + 5 * MIN;
  service.pluie.splice(service.pluie.findIndex((nom) => nom.includes('arome')), 0, `${date(service.t0)}-radar.webp`);
  await attendre(500);
  assert.equal(demandes.length, n);
  await cacher(false);
  const { ecart, heure } = await attendreQue(({ affichee }) => affichee === service.t0);
  assert.deepEqual([ecart, heure], [0, '']);
  // Ailleurs qu'à « maintenant », on reste sur l'instant regardé.
  await glisser(24 + 8 * 5);
  await toucher('touchEnd');
  const { t } = await aJour();
  service.t0 += 5 * MIN;
  service.pluie.splice(service.pluie.findIndex((nom) => nom.includes('arome')), 0, `${date(service.t0)}-radar.webp`);
  await cacher(true);
  await cacher(false);
  await attendre(500);
  const apres = await lire();
  assert.deepEqual([apres.t, apres.ecart], [t, Math.round((t - service.t0) / (5 * MIN))]);
});
