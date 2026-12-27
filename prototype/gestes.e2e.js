// Vrais événements tactiles envoyés à Chromium par le protocole DevTools, sur un écran de téléphone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { setTimeout as attendre } from 'node:timers/promises';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = 8123;
const C = { x: 200, y: 400 }; // au centre
const T = { x: 200, y: 800 }; // dans la zone temps

let serveur, navigateur, page, cdp;

// Réponses de l'IGN, relevées le 2026-12-27 et réduites aux champs lus.
let geocodageEnPanne;
const ANNECY = { geometry: { coordinates: [6.125296, 45.901584] }, properties: { name: 'Annecy', context: '74, Haute-Savoie, Auvergne-Rhône-Alpes' } };
const VILLAZ = { properties: { toponym: 'Villaz' } };
function geocodage(route) {
  if (geocodageEnPanne) return route.abort();
  const { pathname, searchParams: q } = new URL(route.request().url());
  const features = pathname.endsWith('/search') ? (q.get('q') === 'annecy' ? [ANNECY] : []) : (q.get('lon') > 0 ? [VILLAZ] : []);
  return route.fulfill({ json: { type: 'FeatureCollection', features }, headers: { 'access-control-allow-origin': '*' } });
}

before(async () => {
  serveur = spawn('python3', ['-m', 'http.server', PORT], { cwd: import.meta.dirname, stdio: 'ignore' });
  await attendre(500);
  navigateur = await chromium.launch();
  const contexte = await navigateur.newContext({ ...devices['Pixel 7'], viewport: { width: 412, height: 839 }, deviceScaleFactor: 1 });
  page = await contexte.newPage();
  await page.route('https://data.geopf.fr/**', geocodage);
  cdp = await contexte.newCDPSession(page);
});
after(async () => {
  await navigateur?.close();
  serveur.kill();
});
afterEach(() => page.evaluate(() => localStorage.clear()));
beforeEach(async () => {
  geocodageEnPanne = false;
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForSelector('body.pret', { state: 'attached' });
  await page.evaluate(() => {
    globalThis.vibrations = 0;
    navigator.vibrate = () => ++globalThis.vibrations;
  });
});

const envoyer = (type, ...points) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y, id }, i) => ({ x, y, id: id ?? i })) });
const poser = (...points) => envoyer('touchStart', ...points);
const bouger = (...points) => envoyer('touchMove', ...points);
const lever = (...leves) => envoyer('touchEnd', ...leves); // sans argument : tous les doigts
const plus = ({ x, y }, dx, dy) => ({ x: x + dx, y: y + dy });

async function glisser(de, dx, dy, pas = 10) {
  await poser(de);
  for (let i = 1; i <= pas; i++) await bouger(plus(de, dx * i / pas, dy * i / pas));
  await lever();
}
async function toucher(p) {
  await poser(p);
  await lever();
}
const repos = () => attendre(900); // délai du double tap, animation et inertie
const regler = (...noms) => page.evaluate((n) => {
  for (const nom of n) document.querySelector(`[name=${nom}]`).click();
}, noms);

const lire = () => page.evaluate(() => {
  const { map, etat, iMaintenant, LIEUX } = radar;
  return {
    centre: map.getCenter().toArray().map((v) => +v.toFixed(3)),
    zoom: +map.getZoom().toFixed(2),
    lieu: etat.lieu,
    instant: etat.instant - iMaintenant,
    texte: document.querySelector('#heure').innerText,
    ajout: document.querySelector('#ajout').open,
    ligne: document.querySelector('#ligne').classList.contains('visible'),
    cadrages: JSON.stringify(LIEUX),
  };
});

// Le geste ne change que les champs attendus.
async function seulement(geste, ...champs) {
  const avant = await lire();
  await geste();
  await repos();
  const apres = await lire();
  const changes = Object.keys(avant).filter((c) => JSON.stringify(avant[c]) !== JSON.stringify(apres[c]));
  assert.deepEqual(changes.sort(), champs.sort());
  return { avant, apres };
}
const deuxDoigts = async (a, b, da, db) => {
  await poser(a);
  await poser(a, b);
  for (let i = 1; i <= 10; i++) await bouger(plus(a, da[0] * i / 10, da[1] * i / 10), plus(b, db[0] * i / 10, db[1] * i / 10));
};

test('tap : lieu, date et heure, puis disparition', async () => {
  const { apres } = await seulement(() => toucher(C), 'texte');
  assert.match(apres.texte, /Paris\s+\S+ \d+ \S+ \d\d:\d\d/);
  await attendre(4000);
  assert.equal((await lire()).texte, '');
});

test('filigrane : version affichée, transparente aux gestes', async () => {
  const { x, y, width, height } = await page.locator('#version').boundingBox();
  assert.match(await page.locator('#version').innerText(), /^v0\.\d+$/);
  await seulement(() => toucher({ x: x + width / 2, y: y + height / 2 }), 'texte');
});

test('chaque fichier local est demandé avec la version', async () => {
  const demandes = [];
  const noter = (r) => { if (r.url().startsWith('http://localhost') && r.resourceType() !== 'document') demandes.push(r.url()); };
  page.on('request', noter);
  await page.reload();
  await page.waitForSelector('body.pret', { state: 'attached' });
  page.off('request', noter);
  const version = (await page.locator('#version').innerText()).slice(1);
  const fichiers = demandes.filter((url) => /\.(js|css)/.test(url));
  assert.ok(fichiers.length > 1);
  for (const url of fichiers) assert.ok(url.endsWith(`?v=${version}`), url);
});

test('le tap attend la fin du délai de double tap', async () => {
  await toucher(C);
  assert.equal((await lire()).texte, '');
});

test('double tap : retour au cadrage, sans afficher les infos', async () => {
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  const { apres } = await seulement(async () => { await toucher(C); await toucher(plus(C, 12, 8)); }, 'centre', 'zoom');
  assert.deepEqual([apres.centre, apres.zoom], [[2.352, 48.857], 7]);
});

test('second tap tenu : rien, surtout pas de sauvegarde', () => seulement(async () => {
  await toucher(C);
  await poser(C);
  await attendre(800);
  await lever();
}));

test('swipes horizontaux : lieu suivant puis précédent', async () => {
  const { apres } = await seulement(() => glisser(C, -140, 15), 'lieu', 'centre');
  assert.equal(apres.lieu, 1);
  await glisser(C, 140, -15);
  await repos();
  assert.equal((await lire()).lieu, 0);
});

for (const [sens, dx, suite] of [['suivant', -140, [1, 2, 3, 0, 1]], ['précédent', 140, [3, 2, 1, 0, 3]]]) {
  test(`liste circulaire : swipes enchaînés pendant l'animation (${sens})`, async () => {
    await page.evaluate(() => radar.LIEUX.push({ nom: 'Annecy', centre: [6.125, 45.902], zoom: 7 }));
    const vus = [];
    let enMouvement = 0;
    for (const _ of suite) {
      await glisser(C, dx, 0, 3);
      const { lieu, bouge } = await page.evaluate(() => ({ lieu: radar.etat.lieu, bouge: radar.map.isMoving() }));
      vus.push(lieu);
      enMouvement += bouge;
    }
    assert.deepEqual(vus, suite);
    assert.ok(enMouvement >= suite.length - 1, `${enMouvement} swipes pendant l'animation`);
    await repos();
    const { centre, cadrages } = await lire();
    assert.deepEqual(centre, JSON.parse(cadrages)[suite.at(-1)].centre.map((v) => +v.toFixed(3)));
  });
}

test('swipe vers le haut : ajout de lieu', () => seulement(() => glisser(C, 10, -160), 'ajout'));
test('swipe vers le bas, en diagonale ou trop court : rien', () => seulement(async () => {
  await glisser(C, 0, 160);
  await glisser(C, 100, -100);
  await glisser(C, 40, 0);
}));
test('glisser lent : rien', () => seulement(async () => {
  await poser(C);
  for (let i = 1; i <= 10; i++) { await bouger(plus(C, 15 * i, 0)); await attendre(100); }
  await lever();
}));

test('appui long : sauvegarde du cadrage, retrouvé au double tap', async () => {
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  const { apres } = await seulement(async () => { await poser(C); await attendre(1700); await lever(); }, 'cadrages');
  assert.deepEqual(JSON.parse(apres.cadrages)[0].point, [2.3522, 48.8566]); // le point du lieu ne bouge pas
  await page.evaluate(() => radar.map.jumpTo({ center: [5, 44], zoom: 8 }));
  await toucher(C); await toucher(C);
  await repos();
  assert.deepEqual((await lire()).centre, [0, 46]);
});
test('appui long puis glisser : une seule sauvegarde, pas de swipe', () => seulement(async () => {
  await poser(C);
  await attendre(1700);
  await bouger(plus(C, -150, 0));
  await lever();
}, 'cadrages'));
test('doigt qui bouge avant la fin : pas de sauvegarde', () => seulement(async () => {
  await poser(C);
  await bouger(plus(C, 20, 0));
  await attendre(800);
  await lever();
}));

test('deux doigts : déplacer', () => seulement(async () => {
  await deuxDoigts(C, plus(C, 80, 0), [-90, 0], [-90, 0]);
  await lever();
}, 'centre'));
test('deux doigts : zoomer', () => seulement(async () => {
  await deuxDoigts(plus(C, -40, 0), plus(C, 40, 0), [-80, 0], [80, 0]);
  await lever();
}, 'centre', 'zoom'));
test('deux doigts immobiles : ni tap ni appui long', () => seulement(async () => {
  await deuxDoigts(C, plus(C, 80, 0), [0, 0], [0, 0]);
  await attendre(700);
  await lever();
}));
test('un doigt resté posé après deux : la carte ne bouge plus et rien ne se déclenche', async () => {
  const reste = { ...plus(C, -10, 0), id: 1 };
  await deuxDoigts(C, plus(C, 80, 0), [-90, 0], [-90, 0]);
  await lever(plus(C, -90, 0));
  await repos();
  await seulement(async () => {
    for (let i = 1; i <= 10; i++) await bouger({ ...plus(reste, 15 * i, 0), id: 1 });
    await lever();
  });
});
test('pincement avec un doigt dans la zone temps : le temps ne bouge pas', async () => {
  await seulement(async () => {
    await deuxDoigts(T, plus(C, 0, 100), [60, 20], [-60, -100]);
    await lever();
  }, 'centre', 'zoom');
});

test('temps : toucher la zone ne fait rien', () => seulement(() => toucher(T)));
test('temps : glisser, la ligne reste affichée hors de « maintenant »', async () => {
  const { apres } = await seulement(() => glisser(T, 120, 0), 'instant', 'texte', 'ligne');
  assert.ok(apres.instant >= 9 && apres.instant <= 11, `${apres.instant}`);
  await seulement(() => glisser(T, 100, 0), 'instant', 'texte');
  await seulement(() => toucher(C), 'texte');
});
test('ligne du temps : position avant, sur et après « maintenant »', async () => {
  const position = () => page.evaluate(() => {
    const l = document.querySelector('#ligne');
    const x = (pseudo) => parseFloat(getComputedStyle(l, pseudo).left);
    return Math.sign(Math.round(x('::after') - x('::before')));
  });
  await poser(T);
  await bouger(plus(T, 15, 0));
  assert.deepEqual([(await lire()).ligne, await position()], [true, 0]);
  await lever();
  assert.equal((await lire()).ligne, false);
  await glisser(T, 120, 0);
  assert.equal(await position(), 1);
  await glisser(plus(T, 120, 0), -250, 0);
  assert.ok((await lire()).instant < 0);
  assert.equal(await position(), -1);
});
test('temps : un glissement vertical dans la zone ne fait rien', async () => {
  await seulement(() => glisser(T, 10, -160));
});
test('temps : un second doigt pendant le glissement est ignoré', async () => {
  const b = plus(T, 100, 0);
  await seulement(async () => {
    await poser(T);
    for (let i = 1; i <= 10; i++) await bouger(plus(T, 10 * i, 0));
    await poser(b, C);
    await bouger(b, plus(C, -100, 0));
    await lever(b);
    await lever();
  }, 'instant', 'texte', 'ligne');
});
test('temps : un geste repris par le système rend l\'instant de départ', async () => {
  await seulement(async () => {
    await poser(T);
    for (let i = 1; i <= 10; i++) await bouger(plus(T, 10 * i, 0));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  });
});
test('temps : bornes, et demi-tour immédiat', async () => {
  for (let i = 0; i < 6; i++) await glisser(plus(T, 150, 0), -300, 0);
  assert.equal((await lire()).instant, -24);
  await glisser(T, 60, 0);
  assert.ok((await lire()).instant > -24);
});

test('cran : vibration unique au passage et arrêt sur « maintenant »', async () => {
  await glisser(T, 150, 0, 30);
  const loin = (await lire()).instant;
  assert.ok(loin > 5);
  await glisser(T, -150, 0, 30);
  assert.equal((await lire()).instant, 0);
  assert.equal(await page.evaluate(() => vibrations), 1);
});
test('double tap : retour à « maintenant »', async () => {
  await glisser(T, 120, 0);
  await toucher(C); await toucher(C);
  await repos();
  const { instant, texte, ligne } = await lire();
  assert.deepEqual([instant, texte, ligne], [0, '', false]);
});

const lueur = () => page.evaluate(() => {
  const l = document.querySelector('#lueur');
  return { etat: l.className, opacite: +getComputedStyle(l).opacity };
});
test('lueur : monte, confirme par deux scintillements, puis s\'éteint', async () => {
  await poser(C);
  await attendre(400);
  assert.equal((await lueur()).opacite, 0);
  await attendre(600);
  const pendant = await lueur();
  assert.equal(pendant.etat, 'monte');
  assert.ok(pendant.opacite > 0 && pendant.opacite < 1, `${pendant.opacite}`);
  await page.waitForSelector('#lueur.confirme', { state: 'attached' });
  const creux = await page.evaluate(async () => {
    const l = document.querySelector('#lueur');
    const [animation] = l.getAnimations();
    const opacites = [];
    animation.pause();
    for (let t = 0; t < 1300; t += 10) { animation.currentTime = t; opacites.push(+getComputedStyle(l).opacity); }
    animation.play();
    return opacites.filter((o, i) => i && o < opacites[i - 1] && o < opacites[i + 1]).length;
  });
  assert.equal(creux, 2);
  await lever();
  await attendre(1500);
  assert.equal((await lueur()).opacite, 0);
});
test('lueur : relâcher avant la fin annule', async () => {
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  await seulement(async () => { await poser(C); await attendre(1100); await lever(); await attendre(700); });
  assert.deepEqual(await lueur(), { etat: '', opacite: 0 });
});
test('lueur : un second doigt annule, sans déplacer la carte', () => seulement(async () => {
  const b = plus(C, 80, 0);
  await poser(C);
  await attendre(900);
  await poser(C, b);
  for (let i = 1; i <= 10; i++) await bouger(plus(C, -9 * i, 0), plus(b, -9 * i, 0));
  await attendre(1000);
  await lever();
}));

const recharger = async () => {
  await page.reload();
  await page.waitForSelector('body.pret', { state: 'attached' });
};
// Chromium ne produit pas de clic pour un toucher qui suit de trop près un swipe.
const ouvrirAjout = async () => {
  // Tuiles et motifs posés : sans carte graphique, un dessin en cours ralentit le geste simulé au-delà de la durée d'un swipe.
  await page.evaluate(() => new Promise((pose) => { radar.map.once('idle', pose).triggerRepaint(); }));
  await glisser(C, 0, -160);
  await page.waitForSelector('#ajout[open]');
  await attendre(700);
};
const bouton = (nom) => page.getByRole('button', { name: nom, exact: true });
const nomSousPin = (nom) => page.waitForFunction((n) => document.querySelector('#validation h2').textContent === n, nom);

test('rechargement : cadrage et réglages conservés, retour à « maintenant »', async () => {
  await regler('voirZone');
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  await poser(C); await attendre(1700); await lever();
  await glisser(T, 120, 0);
  const avant = await lire();
  assert.ok(avant.instant > 0);
  await recharger();
  const apres = await lire();
  assert.equal(apres.cadrages, avant.cadrages);
  assert.deepEqual([apres.centre, apres.zoom, apres.instant], [[0, 46], 6, 0]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#reglages :checked')].map((c) => c.value)), ['on']);
  assert.ok(await page.locator('#zone-temps.visible').count());
});

test('réglages d\'une version précédente : lus sans erreur, options retirées oubliées', async () => {
  await page.evaluate(() => localStorage.setItem('radar-app', JSON.stringify({
    lieux: radar.LIEUX, lieu: 1,
    reglages: { rendu: 'aplats', tempsDirect: false, cran: false, zoneRemontee: true, doubleTapMaintenant: false, pointFixe: false, iconesApresTap: true, suppression: false, montrerGestes: true, voirZone: false },
  })));
  await recharger();
  assert.equal((await lire()).lieu, 1);
  await seulement(() => glisser(T, 120, 0), 'instant', 'texte', 'ligne');
  await glisser(C, -140, 0);
  await repos();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('radar-app')).reglages), { voirZone: false });
});

test('ajout : la carte bouge à un doigt sous le pin, le lieu s\'ouvre en fin de liste et survit', async () => {
  await ouvrirAjout();
  const depart = (await lire()).centre;
  await glisser(C, -150, 0);
  await repos();
  const { centre } = await lire();
  assert.ok(centre[0] > depart[0]);
  const pin = await page.locator('#pin').boundingBox();
  assert.ok(Math.abs(pin.x + pin.width / 2 - 206) < 1 && Math.abs(pin.y + 41 - 839 / 2) < 1, JSON.stringify(pin));
  await nomSousPin('Villaz');
  await bouton('Ajouter').tap();
  await repos();
  const apres = await lire();
  assert.deepEqual([apres.lieu, apres.centre, apres.ajout, apres.instant], [3, centre, false, 0]);
  await recharger();
  assert.deepEqual([(await lire()).lieu, (await lire()).centre], [3, centre]); // dernier lieu consulté
  const lieux = JSON.parse((await lire()).cadrages);
  assert.deepEqual(lieux.map(({ nom }) => nom), ['Paris', 'Brest', 'Lyon', 'Villaz']);
  await glisser(C, -140, 0); // après le dernier, le premier
  await repos();
  assert.equal((await lire()).lieu, 0);
  await glisser(C, 140, 0);
  await repos();
  assert.deepEqual((await lire()).centre, centre);
});
test('ajout : recherche par nom', async () => {
  await ouvrirAjout();
  await page.locator('#recherche input').tap();
  await page.keyboard.type('annecy');
  await page.locator('#recherche li button').tap();
  await nomSousPin('Annecy');
  assert.equal(await page.locator('#recherche li').count(), 0);
  await bouton('Ajouter').tap();
  await repos();
  const { centre, lieu, cadrages } = await lire();
  assert.deepEqual([centre, lieu, JSON.parse(cadrages)[3].nom], [[6.125, 45.902], 3, 'Annecy']);
});
test('ajout : « Entrée » choisit le premier résultat sans fermer le panneau', async () => {
  await ouvrirAjout();
  await page.locator('#recherche input').tap();
  await page.keyboard.type('annecy');
  await page.waitForSelector('#recherche li');
  await page.keyboard.press('Enter');
  await nomSousPin('Annecy');
  assert.equal((await lire()).ajout, true);
});
test('ajout : aucun résultat, service en panne, nom par coordonnées', async () => {
  await ouvrirAjout();
  await page.locator('#recherche input').fill('zzzz');
  await page.getByText('Aucune commune trouvée').waitFor();
  geocodageEnPanne = true;
  await page.locator('#recherche input').fill('annecy');
  await page.getByText('Recherche indisponible').waitFor();
  await page.evaluate(() => radar.map.jumpTo({ center: [-5, 47] }));
  await nomSousPin('47,00° N, 5,00° O');
});
for (const [nom, annuler] of [['bouton', () => bouton('Annuler').tap()], ['touche Échap', () => page.keyboard.press('Escape')]]) {
  test(`ajout : annuler (${nom}) ramène au lieu de départ, cadrage et heure par défaut`, async () => {
    await glisser(C, -140, 0);
    await repos();
    const depart = await lire();
    await glisser(T, 120, 0);
    await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
    await repos();
    await ouvrirAjout();
    await glisser(C, -150, 0);
    await annuler();
    await repos();
    assert.deepEqual(await lire(), depart);
    await seulement(() => glisser(plus(C, 0, 60), 0, 160)); // la carte ne suit plus un doigt
  });
}
test('supprimer un lieu', async () => {
  await glisser(C, 140, 0); // Lyon, le dernier
  await repos();
  await ouvrirAjout();
  await bouton('Supprimer Paris').tap();
  assert.equal((await lire()).lieu, 1);
  await bouton('Supprimer Lyon').tap();
  assert.ok(await bouton('Supprimer Brest').isDisabled());
  await bouton('Annuler').tap();
  await repos();
  assert.deepEqual([(await lire()).lieu, (await lire()).centre], [0, [-4.486, 48.39]]);
  await recharger();
  assert.deepEqual(JSON.parse((await lire()).cadrages).map(({ nom }) => nom), ['Brest']);
});

test('contexte graphique perdu puis rendu : la pluie et les nuages reviennent', async () => {
  await page.evaluate(async () => {
    const perte = radar.map.getCanvas().getContext('webgl2').getExtension('WEBGL_lose_context');
    perte.loseContext();
    await new Promise((fini) => setTimeout(fini, 300));
    perte.restoreContext();
  });
  await page.waitForFunction(() => radar.map.getLayer('motif'));
});
