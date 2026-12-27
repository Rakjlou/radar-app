import { MercatorCoordinate } from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
import { SEUILS_PLUIE, SEUIL_NUAGES, meteo, niveauPluie } from './meteo.js';

const ESPACEMENT = 58; // px entre deux icônes
const FINESSE = 4; // px d'écran par point calculé des aplats
const MARGE = 0.25; // débord autour de l'écran, pour déplacer la carte sans trou

const TAILLE = 44; // px, côté d'une icône
const GRIS = '#8494a5';
const BLEUS = ['#4aa8ef', '#2b78e4', '#4b45c6'];
const GOUTTES = [[0], [-6, 6], [-10, 0, 10]];

// RVBA des aplats : nuages, puis pluie faible, modérée, forte.
const APLAT_NUAGES = [120, 138, 158, 80];
const APLATS_PLUIE = [[96, 182, 245, 150], [43, 120, 228, 165], [75, 69, 198, 180]];
const BORD = 0.2; // largeur du fondu entre deux aplats, en part du seuil

function dessinerIcone(niveau) {
  const echelle = 3;
  const canvas = new OffscreenCanvas(TAILLE * echelle, TAILLE * echelle);
  const ctx = canvas.getContext('2d');
  ctx.scale(echelle, echelle);
  ctx.translate(TAILLE / 2, TAILLE / 2);

  const nuage = new Path2D('M-9 5 a6.5 6.5 0 0 1 -.6 -13 a9 9 0 0 1 17 -1.6 a7.4 7.4 0 0 1 1.6 14.6 z');
  ctx.translate(0, niveau ? -3 : 3);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.stroke(nuage);
  ctx.fillStyle = niveau ? '#66788b' : GRIS;
  ctx.fill(nuage);

  if (niveau) {
    const gouttes = new Path2D();
    for (const x of GOUTTES[niveau - 1]) {
      gouttes.moveTo(x + 1.5, 10);
      gouttes.lineTo(x - 1.5, 17);
    }
    ctx.lineWidth = 6;
    ctx.stroke(gouttes);
    ctx.strokeStyle = BLEUS[niveau - 1];
    ctx.lineWidth = 3.2;
    ctx.stroke(gouttes);
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

// Cadre visible élargi de la marge, en coordonnées Mercator (0 à 1).
function cadre(map) {
  const bornes = map.getBounds();
  const no = MercatorCoordinate.fromLngLat(bornes.getNorthWest());
  const se = MercatorCoordinate.fromLngLat(bornes.getSouthEast());
  const dx = (se.x - no.x) * MARGE, dy = (se.y - no.y) * MARGE;
  return { x0: no.x - dx, y0: no.y - dy, x1: se.x + dx, y1: se.y + dy };
}

export function creerIcones(map, sousCalque) {
  for (let niveau = 0; niveau <= 3; niveau++) {
    map.addImage(`meteo-${niveau}`, dessinerIcone(niveau), { pixelRatio: 3 });
  }
  map.addSource('icones', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'icones',
    type: 'symbol',
    source: 'icones',
    layout: {
      'icon-image': ['concat', 'meteo-', ['get', 'niveau']],
      'icon-size': ['get', 'taille'],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': ['get', 'opacite'], 'icon-opacity-transition': { duration: 0 } },
  }, sousCalque);

  return (heures) => {
    // Grille en quinconce fixée au sol : les icônes grossissent et s'effacent au passage du temps.
    const zoom = Math.round(map.getZoom() * 2) / 2;
    const pas = ESPACEMENT / (512 * 2 ** zoom);
    const { x0, y0, x1, y1 } = cadre(map);
    const features = [];
    for (let j = Math.floor(y0 / pas); j * pas < y1; j++) {
      const decalage = j % 2 ? 0.5 : 0;
      for (let i = Math.floor(x0 / pas); i * pas < x1; i++) {
        const { lng, lat } = new MercatorCoordinate((i + decalage) * pas, j * pas).toLngLat();
        const { nuages, pluie } = meteo(lng, lat, heures);
        if (nuages < SEUIL_NUAGES) continue;
        const force = (nuages - SEUIL_NUAGES) / (1 - SEUIL_NUAGES);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: { niveau: niveauPluie(pluie), taille: 0.5 + 0.5 * force, opacite: 0.35 + 0.65 * force },
        });
      }
    }
    map.getSource('icones').setData({ type: 'FeatureCollection', features });
  };
}

// Aplats superposés, avec un court fondu à chaque seuil pour adoucir les bords.
function couleurAplat({ nuages, pluie }) {
  const couvrir = (dessous, dessus, valeur, seuil) => {
    const part = Math.min(1, Math.max(0, (valeur / seuil - 1) / BORD + 0.5));
    return part ? dessous.map((c, k) => c + (dessus[k] - c) * part) : dessous;
  };
  let couleur = couvrir([...APLAT_NUAGES.slice(0, 3), 0], APLAT_NUAGES, nuages, SEUIL_NUAGES);
  APLATS_PLUIE.forEach((aplat, n) => { couleur = couvrir(couleur, aplat, pluie, SEUILS_PLUIE[n]); });
  return couleur;
}

export function creerAplats(map, sousCalque) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const { width, height } = map.getContainer().getBoundingClientRect();
  canvas.width = Math.round(width * (1 + 2 * MARGE) / FINESSE);
  canvas.height = Math.round(height * (1 + 2 * MARGE) / FINESSE);

  const coins = () => {
    const { x0, y0, x1, y1 } = cadre(map);
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
      .map(([x, y]) => new MercatorCoordinate(x, y).toLngLat().toArray());
  };
  map.addSource('aplats', { type: 'canvas', canvas, coordinates: coins(), animate: false });
  map.addLayer({ id: 'aplats', type: 'raster', source: 'aplats', paint: { 'raster-fade-duration': 0 } }, sousCalque);

  return (heures) => {
    const { x0, y0, x1, y1 } = cadre(map);
    const image = ctx.createImageData(canvas.width, canvas.height);
    for (let j = 0, p = 0; j < canvas.height; j++) {
      for (let i = 0; i < canvas.width; i++, p += 4) {
        const x = x0 + (x1 - x0) * (i + 0.5) / canvas.width;
        const y = y0 + (y1 - y0) * (j + 0.5) / canvas.height;
        const { lng, lat } = new MercatorCoordinate(x, y).toLngLat();
        image.data.set(couleurAplat(meteo(lng, lat, heures)), p);
      }
    }
    ctx.putImageData(image, 0, 0);
    const source = map.getSource('aplats');
    source.setCoordinates(coins());
    // play puis pause : recopie le canvas une seule fois, sans redessiner la carte en continu.
    source.play();
    source.pause();
  };
}
