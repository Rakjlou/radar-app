import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
import { libelle, listeInstants, maintenant } from './instants.js';
import { creerAplats, creerIcones } from './rendus.js';

const LIEUX = [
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

const curseur = document.querySelector('#temps');
const affichage = document.querySelector('#heure');
const commandes = document.querySelector('#commandes');

const t0 = maintenant();
const instants = listeInstants(t0);
curseur.max = instants.length - 1;
curseur.value = instants.indexOf(t0);

document.querySelector('#lieux').innerHTML = LIEUX.map(({ nom }, i) =>
  `<label><input type="radio" name="lieu" value="${i}" ${i ? '' : 'checked'}><span>${nom}</span></label>`).join('');

const map = new maplibregl.Map({
  container: 'map',
  style: await styleEpure(),
  center: LIEUX[0].centre,
  zoom: LIEUX[0].zoom,
  minZoom: 4,
  maxZoom: 12,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
});
map.touchZoomRotate.disableRotation();

map.on('load', () => {
  const premierLabel = map.getStyle().layers.find(({ type }) => type === 'symbol').id;
  const rendus = {
    aplats: creerAplats(map, premierLabel),
    icones: creerIcones(map, premierLabel),
  };

  const dessiner = () => {
    const t = instants[curseur.value];
    affichage.value = libelle(t, t0);
    curseur.setAttribute('aria-valuetext', affichage.value || 'maintenant');
    rendus[commandes.elements.rendu.value]((t - t0) / 3_600_000);
  };

  const choisirRendu = () => {
    for (const nom in rendus) {
      map.setLayoutProperty(nom, 'visibility', nom === commandes.elements.rendu.value ? 'visible' : 'none');
    }
    dessiner();
  };

  curseur.addEventListener('input', dessiner);
  document.querySelector('#rendus').addEventListener('change', choisirRendu);
  document.querySelector('#lieux').addEventListener('change', () => {
    const { centre, zoom } = LIEUX[commandes.elements.lieu.value];
    map.jumpTo({ center: centre, zoom });
  });
  map.on('moveend', dessiner);
  choisirRendu();
});
