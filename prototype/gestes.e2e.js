// Vrais événements tactiles envoyés à Chromium par le protocole DevTools, sur un écran de téléphone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as attendre } from 'node:timers/promises';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = 8123;
const C = { x: 200, y: 400 }; // au centre
const T = { x: 200, y: 800 }; // dans la zone temps

let serveur, navigateur, page, cdp;

before(async () => {
  serveur = spawn('python3', ['-m', 'http.server', PORT], { cwd: import.meta.dirname, stdio: 'ignore' });
  await attendre(500);
  navigateur = await chromium.launch();
  const contexte = await navigateur.newContext({ ...devices['Pixel 7'], viewport: { width: 412, height: 839 }, deviceScaleFactor: 1 });
  page = await contexte.newPage();
  cdp = await contexte.newCDPSession(page);
});
after(async () => {
  await navigateur?.close();
  serveur.kill();
});
beforeEach(async () => {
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
    arme: document.querySelector('#zone-temps').classList.contains('arme'),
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
  const { apres } = await seulement(async () => { await poser(C); await attendre(700); await lever(); }, 'cadrages', 'texte');
  assert.deepEqual(JSON.parse(apres.cadrages)[0].point, [0, 46]);
  await page.evaluate(() => radar.map.jumpTo({ center: [5, 44], zoom: 8 }));
  await toucher(C); await toucher(C);
  await repos();
  assert.deepEqual((await lire()).centre, [0, 46]);
});
test('appui long puis glisser : une seule sauvegarde, pas de swipe', () => seulement(async () => {
  await poser(C);
  await attendre(700);
  await bouger(plus(C, -150, 0));
  await lever();
}, 'cadrages', 'texte'));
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
  await regler('tempsDirect');
  await seulement(async () => {
    await deuxDoigts(T, plus(C, 0, 100), [60, 20], [-60, -100]);
    await lever();
  }, 'centre', 'zoom');
});

test('temps : glisser sans avoir touché ne fait rien', () => seulement(() => glisser(T, 100, 0)));
test('temps : toucher puis glisser', async () => {
  await seulement(() => toucher(T), 'arme');
  const { apres } = await seulement(() => glisser(T, 100, 0), 'instant', 'texte');
  assert.ok(apres.instant >= 10 && apres.instant <= 12, `${apres.instant}`);
  await seulement(() => glisser(T, 100, 0), 'instant', 'texte');
  await seulement(() => toucher(C), 'arme', 'texte');
});
test('temps : un glissement vertical dans la zone ne fait rien', async () => {
  await regler('tempsDirect');
  await seulement(() => glisser(T, 10, -160));
});
test('temps : un second doigt pendant le glissement est ignoré', async () => {
  await regler('tempsDirect');
  const b = plus(T, 100, 0);
  await seulement(async () => {
    await poser(T);
    for (let i = 1; i <= 10; i++) await bouger(plus(T, 10 * i, 0));
    await poser(b, C);
    await bouger(b, plus(C, -100, 0));
    await lever(b);
    await lever();
  }, 'instant', 'texte', 'arme');
});
test('temps : un geste repris par le système rend l\'instant de départ', async () => {
  await regler('tempsDirect');
  await seulement(async () => {
    await poser(T);
    for (let i = 1; i <= 10; i++) await bouger(plus(T, 10 * i, 0));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  }, 'arme');
});
test('temps : bornes, et demi-tour immédiat', async () => {
  await regler('tempsDirect');
  for (let i = 0; i < 6; i++) await glisser(plus(T, 150, 0), -300, 0);
  assert.equal((await lire()).instant, -24);
  await glisser(T, 60, 0);
  assert.ok((await lire()).instant > -24);
});

test('cran : vibration unique au passage et arrêt sur « maintenant »', async () => {
  await regler('tempsDirect', 'cran');
  await glisser(T, 150, 0, 30);
  const loin = (await lire()).instant;
  assert.ok(loin > 5);
  await glisser(T, -150, 0, 30);
  assert.equal((await lire()).instant, 0);
  assert.equal(await page.evaluate(() => vibrations), 1);
});
test('option : double tap vers « maintenant »', async () => {
  await regler('tempsDirect', 'doubleTapMaintenant');
  await glisser(T, 100, 0);
  await toucher(C); await toucher(C);
  await repos();
  const { instant, texte } = await lire();
  assert.deepEqual([instant, texte], [0, '']);
});
test('option : appui long sans déplacer le point', async () => {
  await regler('pointFixe');
  await page.evaluate(() => radar.map.jumpTo({ center: [0, 46], zoom: 6 }));
  await poser(C); await attendre(700); await lever();
  const [{ centre, point }] = JSON.parse((await lire()).cadrages);
  assert.deepEqual([centre, point], [[0, 46], [2.3522, 48.8566]]);
});
test('option : icônes seulement après un tap', async () => {
  const visibles = () => page.evaluate(() => radar.map.getLayoutProperty('icones', 'visibility'));
  assert.equal(await visibles(), 'visible');
  await regler('iconesApresTap');
  assert.equal(await visibles(), 'none');
  await toucher(C);
  await repos();
  assert.equal(await visibles(), 'visible');
});
test('option : zone remontée', async () => {
  const bas = { x: 200, y: 820 };
  await regler('zoneRemontee');
  await seulement(() => toucher(bas), 'texte');
  await seulement(() => toucher(plus(bas, 0, -60)), 'arme');
});
