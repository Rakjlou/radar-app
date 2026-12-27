// Vrais événements tactiles envoyés à Chromium par le protocole DevTools, sur un écran de téléphone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { setTimeout as attendre } from 'node:timers/promises';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = 8123;
const C = { x: 200, y: 400 }; // au centre
const T = { x: 200, y: 600 }; // plus bas, loin des pins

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

// Geste daté : [position, ms depuis le début]. L'horodatage est imposé, la lenteur de la machine n'y change rien.
async function suivre(...points) {
  const debut = Date.now() / 1000;
  const dater = (type, t, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: debut + t / 1000 });
  for (const [i, [{ x, y }, t]] of points.entries()) await dater(i ? 'touchMove' : 'touchStart', t, { x, y, id: 0 });
  await dater('touchEnd', points.at(-1)[1] + 5);
}
// Geste bref, levé en pleine vitesse.
async function swiper(de, dx, dy, pas = 5) {
  await suivre([de, 0], ...Array.from({ length: pas }, (_, i) => [plus(de, dx * (i + 1) / pas, dy * (i + 1) / pas), 20 * (i + 1)]));
}
// Glissement posé : le doigt part, dépasse la durée d'un swipe, puis parcourt la distance.
async function glisser(de, dx, dy, pas = 10) {
  const r = 12 / Math.hypot(dx, dy);
  const debut = plus(de, dx * r, dy * r);
  await poser(de);
  await bouger(debut);
  await attendre(520);
  for (let i = 0; i <= pas; i++) await bouger(plus(debut, dx * i / pas, dy * i / pas));
  await lever();
}
async function toucher(p) {
  await poser(p);
  await lever();
}
const repos = () => attendre(900); // délai du double tap, animation et inertie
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

test('glisser : un seul effet, choisi au départ et gardé jusqu\'au bout', async () => {
  const chemin = async (...points) => {
    await poser(T);
    for (const [i, [dx, dy]] of points.entries()) {
      await bouger(plus(T, dx, dy));
      if (!i) await attendre(520);
    }
    await lever();
  };
  await seulement(() => chemin([20, 5], [30, 60], [120, -150]), 'instant', 'texte', 'ligne');
  await seulement(() => chemin([5, 20], [90, 40], [-140, 60]), 'zoom');
});
for (const [nom, dx, dy, champs] of [
  ['plutôt horizontale', 130, 100, ['instant', 'texte', 'ligne']],
  ['plutôt verticale', 100, 130, ['zoom']],
  ['vers le haut à gauche', -100, -130, ['zoom']],
]) {
  test(`glisser en diagonale ${nom} : un seul effet`, () => seulement(() => glisser(C, dx, dy, 20), ...champs));
}
test('hésitation sous le seuil du choix : rien', () => seulement(() => glisser(C, 14, 14)));

test('swipes horizontaux : lieu suivant puis précédent, sans toucher au temps', async () => {
  const { apres } = await seulement(() => swiper(C, -140, 15), 'lieu', 'centre');
  assert.equal(apres.lieu, 1);
  await seulement(() => swiper(C, 140, -15), 'lieu', 'centre');
  assert.equal((await lire()).lieu, 0);
});
test('swipe plus long que l\'attente : le temps revient, le lieu change', () => seulement(() =>
  suivre(...Array.from({ length: 9 }, (_, i) => [plus(C, -25 * i, 0), 45 * i])), 'lieu', 'centre'));
test('glissement bref mais arrêté avant le lever : le temps, pas le lieu', () => seulement(() =>
  suivre([C, 0], [plus(C, -20, 0), 210], [plus(C, -60, 0), 250], [plus(C, -100, 0), 290], [plus(C, -101, 0), 440], [plus(C, -101, 0), 480]),
'instant', 'texte', 'ligne'));
test('long glissement levé en pleine vitesse : le temps, pas le lieu', () => seulement(async () => {
  await glisser(C, -150, 0, 3);
}, 'instant', 'texte', 'ligne'));
for (const [sens, dx, suite] of [['suivant', -140, [1, 2, 0, 1]], ['précédent', 140, [2, 1, 0, 2]]]) {
  test(`liste circulaire : swipes enchaînés (${sens})`, async () => {
    const vus = [];
    for (const _ of suite) {
      await swiper(C, dx, 0, 3);
      vus.push((await lire()).lieu);
    }
    assert.deepEqual(vus, suite);
    await repos();
    const { centre, cadrages } = await lire();
    assert.deepEqual(centre, JSON.parse(cadrages)[suite.at(-1)].centre.map((v) => +v.toFixed(3)));
  });
}
test('swipe vers le haut : ajout de lieu', () => seulement(() => swiper(C, 10, -160), 'ajout'));
test('geste rapide vers le bas : zoom', () => seulement(() => swiper(C, 0, 160), 'zoom'));
test('swipe trop court : rien', () => seulement(() => swiper(C, -40, 0)));

test('zoom : vers le bas on agrandit, vers le haut on réduit, autour du centre', async () => {
  const { avant, apres } = await seulement(() => glisser(T, 5, 160), 'zoom');
  assert.ok(apres.zoom > avant.zoom + 1 && apres.zoom < avant.zoom + 1.3, `${apres.zoom}`);
  await seulement(() => glisser(T, 5, -160), 'zoom');
  assert.ok(Math.abs((await lire()).zoom - avant.zoom) < 0.15); // le premier pas engage le geste, sans zoomer
});
test('zoom : bornes, et demi-tour immédiat', async () => {
  for (let i = 0; i < 2; i++) await glisser({ x: 200, y: 750 }, 0, -600);
  assert.equal((await lire()).zoom, 4);
  await glisser(T, 0, 60);
  assert.ok((await lire()).zoom > 4.2);
});
test('zoom : un geste repris par le système rend le zoom de départ', () => seulement(async () => {
  await poser(T);
  for (let i = 1; i <= 10; i++) { await bouger(plus(T, 0, -15 * i)); await attendre(30); }
  assert.ok((await lire()).zoom < 7);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
}));
test('glisser lentement marche aussi', () => seulement(async () => {
  await poser(C);
  for (let i = 1; i <= 10; i++) { await bouger(plus(C, 15 * i, 0)); await attendre(100); }
  await lever();
}, 'instant', 'texte', 'ligne'));

// La tête d'un pin, où on le touche.
const tete = async (i) => {
  const { x, y } = await page.evaluate((n) => radar.map.project(radar.LIEUX[n].point ?? radar.LIEUX[n].centre), i);
  return { x, y: y - 19 };
};
const cadrer = (cadrage) => page.evaluate((c) => { radar.map.jumpTo(c); }, cadrage);

test('pins : un par lieu, à leur place ; en toucher un ouvre ce lieu sans changer l\'heure', async () => {
  await glisser(T, -120, 0);
  await cadrer({ zoom: 4.5 });
  assert.equal(await page.locator('.pin').count(), 3);
  const lyon = await tete(2);
  const boite = await page.locator('.pin').nth(2).boundingBox();
  assert.ok(Math.abs(boite.x + boite.width / 2 - lyon.x) < 1 && Math.abs(boite.y + boite.height - lyon.y - 19) < 1);
  const { apres } = await seulement(() => toucher(lyon), 'lieu', 'centre', 'zoom');
  assert.deepEqual([apres.lieu, apres.centre, apres.zoom], [2, [4.836, 45.764], 7]);
  assert.equal(await page.locator('.pin.courant').count(), 1);
});
test('pin du lieu courant : retour au centre, zoom gardé ; déjà au centre, un tap ordinaire', async () => {
  await cadrer({ center: [2.6, 48.6], zoom: 7.5 });
  const { apres } = await seulement(async () => toucher(await tete(0)), 'centre');
  assert.deepEqual([apres.centre, apres.zoom], [[2.352, 48.857], 7.5]);
  await seulement(async () => toucher(await tete(0)), 'texte');
});
test('double tap sur un autre pin : retour au cadrage, sans changer de lieu', async () => {
  await cadrer({ zoom: 4.5 });
  const { apres } = await seulement(async () => { const p = await tete(2); await toucher(p); await toucher(p); }, 'zoom');
  assert.equal(apres.zoom, 7);
});
test('glisser ou appuyer longuement depuis un pin : les gestes habituels', async () => {
  await cadrer({ zoom: 4.5 });
  const p = await tete(2);
  await seulement(() => glisser(p, -120, 0), 'instant', 'texte', 'ligne');
  await seulement(async () => { await poser(p); await attendre(1700); await lever(); }, 'cadrages');
  await seulement(() => glisser(p, 0, -60), 'zoom');
});
test('pins superposés : le plus proche du doigt, puis chacun à son tour', async () => {
  await page.evaluate(() => radar.LIEUX.push({ nom: 'Villeurbanne', centre: [4.8901, 45.7719], zoom: 7 }));
  await cadrer({ zoom: 4.5 });
  await toucher(await tete(3));
  await repos();
  const vus = [(await lire()).lieu];
  for (let i = 0; i < 3; i++) {
    await toucher(await tete(vus.at(-1)));
    await repos();
    vus.push((await lire()).lieu);
  }
  assert.deepEqual(vus, [3, 2, 3, 2]);
});
test('zoomer pendant l\'arrivée sur un lieu : on y arrive quand même', async () => {
  await cadrer({ zoom: 4.5 });
  await toucher(await tete(2));
  await page.waitForFunction(() => radar.map.isMoving());
  await glisser(T, 0, 60);
  await repos();
  const { lieu, centre, zoom } = await lire();
  assert.deepEqual([lieu, centre], [2, [4.836, 45.764]]);
  assert.ok(zoom > 7.2 && zoom < 7.6, `${zoom}`);
});

test('appui long : sauvegarde du cadrage, retrouvé au double tap', async () => {
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  const { apres } = await seulement(async () => { await poser(C); await attendre(1700); await lever(); }, 'cadrages');
  assert.deepEqual(JSON.parse(apres.cadrages)[0].point, [2.3522, 48.8566]); // le point du lieu ne bouge pas
  await page.evaluate(() => radar.map.jumpTo({ center: [5, 44], zoom: 8 }));
  await toucher(C); await toucher(C);
  await repos();
  assert.deepEqual((await lire()).centre, [0, 46]);
});
test('appui long puis glisser : une seule sauvegarde, ni temps ni zoom', () => seulement(async () => {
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
test('pincement dont un doigt part en avance : ni temps ni zoom à un doigt', () => seulement(async () => {
  await poser(C);
  await bouger(plus(C, -20, 0));
  await bouger(plus(C, -40, 0));
  const a = plus(C, -40, 0), b = plus(C, 60, 0);
  await poser(a, b);
  for (let i = 1; i <= 10; i++) await bouger(plus(a, -8 * i, 0), plus(b, 8 * i, 0));
  await lever();
}, 'centre', 'zoom'));

test('temps : glisser, la ligne reste affichée hors de « maintenant »', async () => {
  const { apres } = await seulement(() => glisser(T, -120, 0), 'instant', 'texte', 'ligne');
  assert.ok(apres.instant >= 9 && apres.instant <= 11, `${apres.instant}`);
  await seulement(() => glisser(T, -100, 0), 'instant', 'texte');
  await seulement(() => toucher(C), 'texte');
});
test('ligne du temps : position avant, sur et après « maintenant »', async () => {
  const position = () => page.evaluate(() => {
    const l = document.querySelector('#ligne');
    const x = (pseudo) => parseFloat(getComputedStyle(l, pseudo).left);
    return Math.sign(Math.round(x('::after') - x('::before')));
  });
  await poser(T);
  await bouger(plus(T, 12, 0));
  await attendre(250);
  await bouger(plus(T, 15, 0));
  assert.deepEqual([(await lire()).ligne, await position()], [true, 0]);
  await lever();
  assert.equal((await lire()).ligne, false);
  await glisser(T, -120, 0);
  assert.equal(await position(), 1);
  await glisser(plus(T, -120, 0), 250, 0);
  assert.ok((await lire()).instant < 0);
  assert.equal(await position(), -1);
});
test('temps : un second doigt pendant le glissement est ignoré', async () => {
  const b = plus(T, 100, 0);
  await seulement(async () => {
    await poser(T);
    for (let i = 1; i <= 10; i++) { await bouger(plus(T, 10 * i, 0)); await attendre(30); }
    await poser(b, C);
    await bouger(b, plus(C, -100, 0));
    await lever(b);
    await lever();
  }, 'instant', 'texte', 'ligne');
});
test('temps : un geste repris par le système rend l\'instant de départ', async () => {
  await seulement(async () => {
    await poser(T);
    for (let i = 1; i <= 10; i++) { await bouger(plus(T, 10 * i, 0)); await attendre(30); }
    assert.ok((await lire()).instant < 0);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  });
});
test('temps : bornes, et demi-tour immédiat', async () => {
  for (let i = 0; i < 6; i++) await glisser(plus(T, -150, 0), 300, 0);
  assert.equal((await lire()).instant, -24);
  await glisser(T, -60, 0);
  assert.ok((await lire()).instant > -24);
});

test('cran : vibration unique au passage et arrêt sur « maintenant »', async () => {
  await glisser(T, -150, 0, 30);
  const loin = (await lire()).instant;
  assert.ok(loin > 5);
  await glisser(T, 150, 0, 30);
  assert.equal((await lire()).instant, 0);
  assert.equal(await page.evaluate(() => vibrations), 1);
});
test('double tap : retour à « maintenant »', async () => {
  await glisser(T, -120, 0);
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
const ouvrirAjout = async () => {
  await attendre(700); // Chromium ne produit pas de clic pour un toucher qui suit de trop près un glissement
  await page.locator('#ouvrir-reglages').tap();
  await page.locator('#ouvrir-ajout').tap();
  await page.waitForSelector('#ajout[open]');
};
const allerALyon = async () => {
  await cadrer({ zoom: 4.5 });
  await toucher(await tete(2));
  await repos();
};
const bouton = (nom) => page.getByRole('button', { name: nom, exact: true });
const nomSousPin = (nom) => page.waitForFunction((n) => document.querySelector('#validation h2').textContent === n, nom);

test('rechargement : cadrage conservé, retour à « maintenant »', async () => {
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  await poser(C); await attendre(1700); await lever();
  await glisser(T, -120, 0);
  const avant = await lire();
  assert.ok(avant.instant > 0);
  await recharger();
  const apres = await lire();
  assert.equal(apres.cadrages, avant.cadrages);
  assert.deepEqual([apres.centre, apres.zoom, apres.instant], [[0, 46], 6, 0]);
});

test('données d\'une version précédente : lieux conservés, réglages retirés oubliés', async () => {
  const lieux = [
    { nom: 'Annecy', centre: [6.2, 45.8], zoom: 8.5, point: [6.125, 45.902] },
    { nom: 'Brest', centre: [-4.4861, 48.3904], zoom: 7 },
  ];
  await page.evaluate((l) => localStorage.setItem('radar-app', JSON.stringify({
    lieux: l, lieu: 0, reglages: { rendu: 'aplats', zoneRemontee: true, voirZone: true },
  })), lieux);
  await recharger();
  const { lieu, centre, zoom, cadrages } = await lire();
  assert.deepEqual([lieu, centre, zoom, JSON.parse(cadrages)], [0, [6.2, 45.8], 8.5, lieux]);
  const { apres } = await seulement(async () => toucher(await tete(0)), 'centre'); // le pin est sur le point, pas sur le cadrage
  assert.deepEqual(apres.centre, [6.125, 45.902]);
  await toucher(C); await toucher(C);
  await repos();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('radar-app'))), { lieux, lieu: 0 });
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
  assert.equal(await page.locator('.pin').count(), 4);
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
    await allerALyon();
    const depart = await lire();
    await glisser(T, -120, 0);
    await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
    await repos();
    await ouvrirAjout();
    await glisser(C, -150, 0);
    await annuler();
    await repos();
    assert.deepEqual(await lire(), depart);
    await seulement(() => glisser(T, 0, 100), 'zoom'); // la carte ne suit plus un doigt
  });
}
test('supprimer un lieu', async () => {
  await allerALyon();
  await ouvrirAjout();
  await bouton('Supprimer Paris').tap();
  assert.equal((await lire()).lieu, 1);
  await bouton('Supprimer Lyon').tap();
  assert.equal(await page.locator('.pin').count(), 1);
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
