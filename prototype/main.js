import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
import { preparerAjout } from './ajout.js';
import { ecouterGestes } from './gestes.js';
import { dateEtHeure, libelle, listeInstants, maintenant } from './instants.js';
import { creerAplats, creerIcones } from './rendus.js';

document.querySelector('#version').textContent = `v${VERSION}`;

// Lieux, cadrages, dernier lieu consulté et réglages du prototype, conservés d'une visite à l'autre.
const CLE = 'radar-app';
const memoire = JSON.parse(localStorage.getItem(CLE)) ?? {};

const LIEUX = memoire.lieux ?? [
  { nom: 'Paris', centre: [2.3522, 48.8566], zoom: 7 },
  { nom: 'Brest', centre: [-4.4861, 48.3904], zoom: 7 },
  { nom: 'Lyon', centre: [4.8357, 45.764], zoom: 7 },
];

// Positron est déjà épuré : on retire surtout des étiquettes, et on éclaircit l'eau pour y lire les nuages.
const CALQUES_RETIRES = /^(highway[-_]name|highway-shield|road_shield|airport|label_other|label_village|label_state|boundary_3|railway)/;

async function styleEpure() {
  const style = await (await fetch('https://tiles.openfreemap.org/styles/positron')).json();
  style.layers = style.layers.filter(({ id }) => !CALQUES_RETIRES.test(id));
  for (const { id, layout } of style.layers) {
    if (id.startsWith('label_') || id.startsWith('water_name')) {
      layout['text-field'] = ['coalesce', ['get', 'name:fr'], ['get', 'name:latin'], ['get', 'name']];
    }
  }
  style.layers.find(({ id }) => id === 'water').paint['fill-color'] = '#d3dfe8';
  return style;
}

const PX_PAR_INSTANT = 8;
const PX_CRAN = 24; // course à vide de part et d'autre de « maintenant »
const DUREE_INFO = 4000; // ms
const DUREE_LUEUR = 1000; // ms, une fois l'appui long reconnu

const zoneTemps = document.querySelector('#zone-temps');
const lueur = document.querySelector('#lueur');
lueur.style.setProperty('--duree', `${DUREE_LUEUR}ms`);
const ligne = document.querySelector('#ligne');
const [titre, detail] = document.querySelector('#heure').children;
const dialogues = Object.fromEntries(['reglages', 'ajout'].map((id) => [id, document.getElementById(id)]));
const formReglages = dialogues.reglages.querySelector('form');
const options = formReglages.elements;
const cases = [...formReglages.querySelectorAll('[type=checkbox]')];
if (memoire.reglages) {
  options.rendu.value = memoire.reglages.rendu;
  for (const c of cases) c.checked = memoire.reglages[c.name];
}

const garder = () => localStorage.setItem(CLE, JSON.stringify({
  lieux: LIEUX,
  lieu: etat.lieu,
  reglages: { rendu: options.rendu.value, ...Object.fromEntries(cases.map((c) => [c.name, c.checked])) },
}));

const t0 = maintenant();
const instants = listeInstants(t0);
const iMaintenant = instants.indexOf(t0);
const etat = { lieu: memoire.lieu ?? 0, instant: iMaintenant };
const depart = LIEUX[etat.lieu];

// Un pas de temps occupe la même place partout : les 2 h passées restent lisibles à côté des 4 jours à venir.
const surLigne = (i) => `${100 * i / (instants.length - 1)}%`;
ligne.style.setProperty('--maintenant', surLigne(iMaintenant));

// Les gestes à un doigt sont les nôtres (gestes.js) ; MapLibre garde le déplacement et le zoom à deux doigts.
const map = new maplibregl.Map({
  container: 'map',
  style: await styleEpure(),
  center: depart.centre,
  zoom: depart.zoom,
  minZoom: 4,
  maxZoom: 12,
  dragPan: false,
  dragRotate: false,
  touchZoomRotate: false,
  touchPitch: false,
  doubleClickZoom: false,
  boxZoom: false,
  attributionControl: false,
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');

const point = document.createElement('div');
point.id = 'point';
const marqueur = new maplibregl.Marker({ element: point }).setLngLat(depart.point ?? depart.centre).addTo(map);

// Pour la console et les tests.
globalThis.radar = { map, etat, instants, iMaintenant, LIEUX };

map.on('load', () => {
  const premierLabel = map.getStyle().layers.find(({ type }) => type === 'symbol').id;
  const rendus = {
    aplats: creerAplats(map, premierLabel),
    icones: creerIcones(map, premierLabel),
  };
  let info; // titre affiché après un tap ou une sauvegarde
  let minuteurInfo;
  let tempsEnCours = false;

  const dessiner = () => {
    const t = instants[etat.instant];
    titre.textContent = info ?? '';
    detail.textContent = info ? dateEtHeure(t) : libelle(t, t0);
    document.body.classList.toggle('info', !!info);

    const rendu = options.rendu.value;
    for (const nom in rendus) {
      map.setLayoutProperty(nom, 'visibility', nom === rendu ? 'visible' : 'none');
    }
    rendus[rendu]((t - t0) / 3_600_000);

    // À « maintenant » et sans doigt posé, rien ne couvre la carte.
    ligne.classList.toggle('visible', tempsEnCours || etat.instant !== iMaintenant);
    ligne.style.setProperty('--instant', surLigne(etat.instant));
  };

  const montrerInfo = (texte) => {
    clearTimeout(minuteurInfo);
    info = texte;
    if (info) minuteurInfo = setTimeout(montrerInfo, DUREE_INFO);
    dessiner();
  };

  const allerAuLieu = (i) => {
    etat.lieu = i;
    garder();
    const { point: ici, centre, zoom } = LIEUX[i];
    marqueur.setLngLat(ici ?? centre);
    map.easeTo({ center: centre, zoom, duration: 400 });
  };

  // Position du doigt sur l'axe du temps, en px depuis « maintenant ».
  const versPx = (i) => (i - iMaintenant) * PX_PAR_INSTANT + Math.sign(i - iMaintenant) * PX_CRAN;
  const versInstant = (px) =>
    iMaintenant + Math.sign(px) * Math.round(Math.max(0, Math.abs(px) - PX_CRAN) / PX_PAR_INSTANT);
  let px, instantDepart;

  const allerAInstant = (i) => {
    if (i === etat.instant) return;
    const avant = Math.sign(etat.instant - iMaintenant), apres = Math.sign(i - iMaintenant);
    etat.instant = i;
    // Sans effet avant un premier toucher terminé : Chrome l'exige pour vibrer.
    if (avant && avant !== apres) navigator.vibrate?.(15);
    dessiner();
  };

  // Le point du lieu ne bouge pas, même si le cadrage s'en éloigne.
  const sauverCadrage = () => {
    const lieu = LIEUX[etat.lieu];
    lieu.point ??= lieu.centre;
    lieu.centre = map.getCenter().toArray();
    lieu.zoom = map.getZoom();
    garder();
  };

  // État par défaut d'un lieu : son cadrage, à « maintenant ».
  const ouvrirLieu = (i) => {
    allerAInstant(iMaintenant);
    allerAuLieu(i);
  };

  const ouvrirAjout = preparerAjout(map, dialogues.ajout, {
    surAnnulation: () => ouvrirLieu(etat.lieu),
    surAjout(lieu, nom) {
      LIEUX.push(lieu);
      ouvrirLieu(LIEUX.length - 1);
      nom.then((texte) => {
        lieu.nom = texte;
        garder();
      });
    },
  });

  // Supprimer un lieu depuis le panneau d'ajout (§4).
  const listeLieux = dialogues.ajout.querySelector('#lieux');
  const dessinerLieux = () => {
    listeLieux.replaceChildren(...LIEUX.map((lieu, i) => {
      const bouton = document.createElement('button');
      bouton.type = 'button';
      bouton.textContent = 'Supprimer';
      bouton.setAttribute('aria-label', `Supprimer ${lieu.nom}`);
      bouton.disabled = LIEUX.length === 1;
      bouton.addEventListener('click', () => {
        LIEUX.splice(i, 1);
        // Le lieu de départ garde sa place ; s'il disparaît, son voisin le remplace.
        if (i < etat.lieu || etat.lieu === LIEUX.length) etat.lieu--;
        garder();
        dessinerLieux();
      });
      const element = document.createElement('li');
      element.append(lieu.nom, bouton);
      return element;
    }));
  };

  let minuteurLueur;
  ecouterGestes(map.getCanvasContainer(), zoneTemps, {
    actif: () => !dialogues.ajout.open,
    tap() {
      montrerInfo(info ? undefined : LIEUX[etat.lieu].nom);
    },
    doubleTap: () => ouvrirLieu(etat.lieu),
    // SPEC.md §3. Relâcher après la sauvegarde laisse finir les scintillements.
    appuiLong(tenu) {
      clearTimeout(minuteurLueur);
      lueur.classList.toggle('monte', tenu);
      if (!tenu) return;
      lueur.classList.remove('confirme');
      minuteurLueur = setTimeout(() => {
        sauverCadrage();
        lueur.className = 'confirme';
      }, DUREE_LUEUR);
    },
    swipe(direction) {
      montrerInfo();
      if (direction === 'haut') {
        dessinerLieux();
        return ouvrirAjout();
      }
      allerAuLieu((etat.lieu + (direction === 'gauche' ? 1 : LIEUX.length - 1)) % LIEUX.length);
    },
    deuxDoigts(actif) {
      for (const geste of [map.dragPan, map.touchZoomRotate]) actif ? geste.enable() : geste.disable();
    },
    tempsDebut() {
      tempsEnCours = true;
      instantDepart = etat.instant;
      px = versPx(etat.instant);
      dessiner();
    },
    tempsGlisse(dx) {
      px = Math.min(versPx(instants.length - 1), Math.max(versPx(0), px + dx));
      allerAInstant(versInstant(px));
    },
    tempsFin(annule) {
      tempsEnCours = false;
      if (annule) etat.instant = instantDepart;
      dessiner();
    },
  });

  document.querySelector('#ouvrir-reglages').addEventListener('click', () => dialogues.reglages.showModal());
  const appliquerZone = () => zoneTemps.classList.toggle('visible', options.voirZone.checked);
  dialogues.reglages.addEventListener('change', () => {
    garder();
    appliquerZone();
    dessiner();
  });
  map.on('moveend', dessiner);
  appliquerZone();
  dessiner();
  document.body.classList.add('pret');
});
