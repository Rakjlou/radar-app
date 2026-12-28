import { MercatorCoordinate } from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
import { SEUILS_PLUIE, SEUIL_NUAGES, adoucir, hachage } from './meteo.js';

const FINESSE = 8; // px d'écran, environ, entre deux points calculés de la météo
const MARGE = 0.25; // débord calculé autour de l'écran, pour déplacer la carte sans tout recalculer
const ESPACEMENT = 100; // px, environ, entre deux motifs dans une grande zone
const RAYON = 15; // px, place qu'il faut autour d'un motif de taille normale
const TAILLE_MIN = 0.3; // part de la taille normale sous laquelle un motif n'est plus lisible
const TAILLE_MIN_LISIERE = 0.6; // de même, dans la bande de gris léger qui borde un ciel couvert
const FONDU = 24; // px, bande où la météo s'efface avant la limite des données
const LISSAGE = 70; // ms, constante de temps des motifs qui apparaissent, bougent ou disparaissent

// La matrice : MATRICE[niveau de nuages][niveau de pluie], fond en RVBA. L'atlas des motifs suit le même ordre.
// Le « cas » d'un point est son rang dans la matrice : 4 × niveau de nuages + niveau de pluie.
// Sous la pluie, les deux niveaux de nuages se confondent : pas de limite de plus à lire.
// Un nouveau phénomène ajoute une dimension ici, une valeur à la grille et un seuil au shader.
const MATRICE = [
  [null, [112, 192, 248, 0.46], [52, 128, 232, 0.5], [84, 74, 206, 0.56]],
  [[126, 144, 164, 0.2], [92, 166, 222, 0.66], [50, 110, 200, 0.68], [70, 60, 172, 0.72]],
  [[108, 126, 148, 0.44]],
];
const BORD_NUAGES = [104, 122, 142];
const BORDS_PLUIE = [[38, 140, 222], [24, 88, 196], [52, 42, 156]];

// Écarts dont dépend l'aspect d'un point : les deux gris, puis les trois pluies. Valeur de la grille lue par chacun, et son seuil.
const VALEUR = [0, 1, 2, 2, 2];
const SEUILS = [SEUIL_NUAGES, SEUIL_NUAGES, ...SEUILS_PLUIE.map(adoucir)];

const vec = (v) => `vec${v.length}(${v.map((x) => x.toFixed(5))})`;
const rvb = (c) => vec(c.map((x) => x / 255));
const fond = (c) => (c ? vec([...c.slice(0, 3).map((x) => x / 255 * c[3]), c[3]]) : 'vec4(0)');

const SOMMET_APLATS = `#version 300 es
uniform vec4 u_grille; // origine et étendue de l'écran, en cases de la grille
out vec2 v_case;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_case = u_grille.xy + p * u_grille.zw;
  gl_Position = vec4(p.x * 2. - 1., 1. - p.y * 2., 0, 1);
}`;

const FRAGMENT_APLATS = `#version 300 es
precision highp float;
uniform sampler2D u_meteo;
uniform float u_ratio;
uniform vec4 u_limites; // gauche, haut, droite et bas des données, en cases de la grille
uniform float u_fondu;
uniform float u_pente; // variation de la météo par px en dessous de laquelle elle est plate
in vec2 v_case;
out vec4 couleur;

// Interpolation bicubique en quatre lectures : sans elle, les bords montrent la grille.
vec3 lire(vec2 p) {
  vec2 taille = vec2(textureSize(u_meteo, 0));
  vec2 i = floor(p), f = p - i, g = 1. - f;
  vec2 w0 = g * g * g / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6.;
  vec2 w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3;
  vec2 pa = (i - .5 + w1 / a) / taille, pb = (i + 1.5 + w3 / b) / taille;
  return a.y * (a.x * texture(u_meteo, pa).rgb + b.x * texture(u_meteo, vec2(pb.x, pa.y)).rgb)
       + b.y * (a.x * texture(u_meteo, vec2(pa.x, pb.y)).rgb + b.x * texture(u_meteo, pb).rgb);
}
float couvre(float d) { return clamp(d * u_ratio + .5, 0., 1.); }
void trait(float d, float largeur, vec3 teinte, float alpha) {
  alpha *= couvre(largeur / 2. - abs(d));
  couleur = vec4(teinte * alpha, alpha) + couleur * (1. - alpha);
}
void main() {
  vec3 m = lire(v_case);
  // Distance à chaque bord, en px : l'écart au seuil rapporté à la pente.
  vec3 dx = dFdx(m), dy = dFdy(m), pente = max(sqrt(dx * dx + dy * dy) * u_ratio, u_pente);
  vec2 n = (m.rg - ${vec(SEUILS.slice(0, 2))}) / pente.rg;
  vec3 p = (m.b - ${vec(SEUILS.slice(2))}) / pente.b;

  float r1 = couvre(p.x), r2 = couvre(p.y), r3 = couvre(p.z);
  vec4 parts = vec4(1. - r1, r1 - r2, r2 - r3, r3);
  vec4 nuages = mat4(${MATRICE[1].map(fond)}) * parts + (${fond(MATRICE[2][0])} - ${fond(MATRICE[1][0])}) * parts.x * couvre(n.y);
  couleur = mix(mat4(${MATRICE[0].map(fond)}) * parts, nuages, couvre(n.x));

  // Entre les deux gris, le changement de ton suffit : pas de trait.
  trait(n.x, 4., vec3(1), .55);
  trait(n.x, 1.8, ${rvb(BORD_NUAGES)}, .95);
  trait(p.x, 4., vec3(1), .6);
  trait(p.x, 2.1, ${rvb(BORDS_PLUIE[0])}, 1.);
  trait(p.y, 3., vec3(1), .3);
  trait(p.y, 1.5, ${rvb(BORDS_PLUIE[1])}, 1.);
  trait(p.z, 3., vec3(1), .3);
  trait(p.z, 1.5, ${rvb(BORDS_PLUIE[2])}, 1.);

  vec4 reste = vec4(v_case - u_limites.xy, u_limites.zw - v_case) / u_fondu;
  couleur *= smoothstep(0., 1., min(min(reste.x, reste.y), min(reste.z, reste.w)));
}`;

const SOMMET_MOTIFS = `#version 300 es
in vec4 a_sommet; // position à l'écran, puis dans l'atlas
out vec2 v_atlas;
void main() { v_atlas = a_sommet.zw; gl_Position = vec4(a_sommet.xy, 0, 1); }`;

const FRAGMENT_MOTIFS = `#version 300 es
precision mediump float;
uniform sampler2D u_atlas;
in vec2 v_atlas;
out vec4 couleur;
void main() { couleur = texture(u_atlas, v_atlas); }`;

const COTE = 32; // px, côté d'un motif dans l'atlas : une ligne par niveau de nuages, une colonne par niveau de pluie

function dessinerAtlas() {
  const echelle = 4;
  const canvas = new OffscreenCanvas(4 * COTE * echelle, MATRICE.length * COTE * echelle);
  const ctx = canvas.getContext('2d');
  const nuage = new Path2D('M-9 5 a6.5 6.5 0 0 1 -.6 -13 a9 9 0 0 1 17 -1.6 a7.4 7.4 0 0 1 1.6 14.6 z');
  const goutte = new Path2D('M0 -4.6 C2.2 -1.4 3 0 3 1.6 A3 3 0 0 1 -3 1.6 C-3 0 -2.2 -1.4 0 -4.6 Z');
  ctx.scale(echelle, echelle);
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgb(255 255 255 / .95)';
  for (let niveau = 0; niveau < 4; niveau++) {
    const rangs = Array.from({ length: niveau }, (_, g) => g - (niveau - 1) / 2);
    ctx.fillStyle = 'rgb(255 255 255 / .66)';
    rangs.forEach((rang, g) => {
      ctx.save();
      ctx.translate((niveau + 0.5) * COTE + rang * 8.5, COTE / 2 + (g % 2 ? -3 : 2));
      ctx.rotate(0.24);
      ctx.fill(goutte);
      ctx.restore();
    });
    ctx.save();
    ctx.translate((niveau + 0.5) * COTE, 1.5 * COTE);
    for (const rang of rangs) {
      ctx.beginPath();
      ctx.moveTo(rang * 6.4 + 1, 6.5);
      ctx.lineTo(rang * 6.4 - 1.2, 12);
      ctx.stroke();
    }
    ctx.scale(0.85, 0.85);
    ctx.translate(0, niveau ? -3 : 2);
    if (!niveau) ctx.fillStyle = 'rgb(255 255 255 / .95)';
    ctx.fill(nuage);
    ctx.restore();
  }
  // Ciel couvert : un second nuage dépasse derrière le premier.
  ctx.translate(COTE / 2, 2.5 * COTE + 2);
  ctx.save();
  ctx.translate(5, -4);
  ctx.scale(0.65, 0.65);
  ctx.fillStyle = 'rgb(255 255 255 / .5)';
  ctx.fill(nuage);
  ctx.restore();
  ctx.translate(-2.5, 1.5);
  ctx.scale(0.75, 0.75);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3;
  ctx.stroke(nuage);
  ctx.fillStyle = '#000';
  ctx.fill(nuage);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgb(255 255 255 / .8)';
  ctx.fill(nuage);
  return canvas;
}

function programme(gl, ...sources) {
  const p = gl.createProgram();
  sources.forEach((source, i) => {
    const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(p, shader);
  });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) + gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)));
  }
  return p;
}

function texture(gl, filtre) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filtre);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// Écran en coordonnées Mercator (0 à 1) ; la carte n'est jamais ni tournée ni inclinée.
function cadre(map) {
  const { clientWidth: l, clientHeight: h } = map.getContainer();
  const echelle = 512 * 2 ** map.getZoom(); // px par unité
  const { x, y } = MercatorCoordinate.fromLngLat(map.getCenter());
  return { l, h, echelle, x0: x - l / 2 / echelle, y0: y - h / 2 / echelle };
}

// La météo de l'écran et de sa marge, sur une grille fixée au sol. Sans scène, un ciel clair.
function calculerGrille({ l, h, echelle, x0, y0 }, scene) {
  const pas = FINESSE / (512 * 2 ** Math.round(Math.log2(echelle / 512)));
  const dx = l * MARGE / echelle, dy = h * MARGE / echelle;
  const i0 = Math.floor((x0 - dx) / pas), j0 = Math.floor((y0 - dy) / pas);
  const colonnes = Math.ceil((l / echelle + 2 * dx) / pas) + 2, lignes = Math.ceil((h / echelle + 2 * dy) / pas) + 2;
  const grille = { pas, i0, j0, colonnes, lignes, valeurs: new Float32Array(3 * colonnes * lignes), pente: 1e-5, scene };
  scene?.remplir(grille);
  return grille;
}

function grilleValable(g, { l, h, echelle, x0, y0 }, scene) {
  const taille = g && g.pas * echelle / FINESSE;
  return g && g.scene === scene && taille > 0.6 && taille < 1.7
    && x0 / g.pas >= g.i0 + 1 && (x0 + l / echelle) / g.pas <= g.i0 + g.colonnes - 2
    && y0 / g.pas >= g.j0 + 1 && (y0 + h / echelle) / g.pas <= g.j0 + g.lignes - 2;
}

// Écart à chaque seuil en un point : les deux niveaux de nuages, puis les trois de pluie.
function ecarts({ pas, i0, j0, colonnes, lignes, valeurs }, x, y) {
  const u = Math.min(colonnes - 1.001, Math.max(0, x / pas - i0)), v = Math.min(lignes - 1.001, Math.max(0, y / pas - j0));
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = 3 * (j * colonnes + i), s = 3 * colonnes;
  const lire = (c) => (valeurs[k + c] * (1 - a) + valeurs[k + 3 + c] * a) * (1 - b)
    + (valeurs[k + s + c] * (1 - a) + valeurs[k + s + 3 + c] * a) * b;
  const lues = [lire(0), lire(1), lire(2)];
  return SEUILS.map((seuil, n) => lues[VALEUR[n]] - seuil);
}

const casDe = (e) => {
  const pluie = (e[2] > 0) + (e[3] > 0) + (e[4] > 0);
  return 4 * ((e[0] > 0) + (e[1] > 0 && !pluie)) + pluie;
};

// Place libre autour d'un point : 1 si aucun bord n'est dans le rayon, 0 s'il est sur un bord ou trop près de la limite des données.
const PARTOUT = { gauche: -9, droite: 9, haut: -9, bas: 9 };
const DIRECTIONS = Array.from({ length: 8 }, (_, d) => [Math.cos(d * Math.PI / 4), Math.sin(d * Math.PI / 4)]);
function place(grille, x, y, ici, rayon) {
  const { gauche, droite, haut, bas } = grille.scene.limites ?? PARTOUT;
  if (x < gauche + rayon || x > droite - rayon || y < haut + rayon || y > bas - rayon) return 0;
  let part = 1;
  for (const [dx, dy] of DIRECTIONS) {
    ecarts(grille, x + dx * rayon, y + dy * rayon).forEach((la, n) => {
      if (n === 1 && ici[2] > 0) return; // sous la pluie, pas de limite entre les deux gris
      if (ici[n] * la < 0) part = Math.min(part, ici[n] / (ici[n] - la));
    });
  }
  return part;
}

// Motifs espacés en quinconce, fixés au sol. Leur grille change tous les demi-niveaux de zoom.
function* motifsReguliers({ l, h, echelle, x0, y0 }) {
  const niveau = Math.round(Math.log2(echelle / 512) * 2) / 2;
  const px = 1 / (512 * 2 ** niveau), pasX = ESPACEMENT * px, pasY = 0.8 * pasX;
  for (let j = Math.floor(y0 / pasY) - 1; j <= (y0 + h / echelle) / pasY + 1; j++) {
    for (let i = Math.floor(x0 / pasX) - 1; i <= (x0 + l / echelle) / pasX + 1; i++) {
      yield {
        cle: `${niveau},${i},${j}`,
        x: (i + (j & 1) / 2 + 0.3 * (hachage(i, j, 3) - 0.5)) * pasX,
        y: (j + 0.3 * (hachage(i, j, 4) - 0.5)) * pasY,
      };
    }
  }
}

// Zones visibles : points voisins de la grille qui ont le même cas, avec leur distance au bord (en cases).
function trouverZones({ pas, i0, j0, colonnes, valeurs }, { l, h, echelle, x0, y0 }) {
  const iA = Math.ceil((x0 + RAYON / echelle) / pas), jA = Math.ceil((y0 + RAYON / echelle) / pas);
  const L = Math.floor((x0 + (l - RAYON) / echelle) / pas) - iA + 1, H = Math.floor((y0 + (h - RAYON) / echelle) / pas) - jA + 1;
  const cas = new Uint8Array(L * H), distance = new Float32Array(L * H).fill(1e3), zoneDe = new Int32Array(L * H).fill(-1);
  for (let j = 0, k = 0; j < H; j++) {
    for (let i = 0; i < L; i++, k++) {
      const v = 3 * ((j + jA - j0) * colonnes + i + iA - i0);
      cas[k] = casDe(SEUILS.map((seuil, n) => valeurs[v + VALEUR[n]] - seuil));
    }
  }
  const voisins = [[-1, 0, 1], [0, -1, 1], [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2]];
  for (const sens of [1, -1]) {
    for (let n = 0; n < L * H; n++) {
      const k = sens > 0 ? n : L * H - 1 - n, i = k % L, j = (k - i) / L;
      for (const [a, b, d] of voisins) {
        const ii = i + a * sens, jj = j + b * sens;
        if (ii < 0 || jj < 0 || ii >= L || jj >= H) continue;
        const v = jj * L + ii;
        if (cas[v] !== cas[k]) distance[k] = distance[v] = Math.min(distance[k], d / 2);
        else distance[k] = Math.min(distance[k], distance[v] + d);
      }
    }
  }
  const zones = [];
  for (let depart = 0; depart < L * H; depart++) {
    if (!cas[depart] || zoneDe[depart] >= 0) continue;
    const points = [depart];
    let lisiere = false;
    zoneDe[depart] = zones.length;
    for (const k of points) {
      const i = k % L, gauche = i > 0, droite = i < L - 1;
      // Voisins en diagonale compris : une bande étroite reste une seule zone.
      for (const v of [k - L, k + L, ...(gauche ? [k - 1, k - L - 1, k + L - 1] : []), ...(droite ? [k + 1, k - L + 1, k + L + 1] : [])]) {
        lisiere ||= cas[depart] === 4 && cas[v] === 8;
        if (v >= 0 && v < L * H && zoneDe[v] < 0 && cas[v] === cas[k]) {
          zoneDe[v] = zones.length;
          points.push(v);
        }
      }
    }
    zones.push({ cas: cas[depart], points, lisiere, large: points.reduce((m, k) => Math.max(m, distance[k]), 0) });
  }
  return {
    zones, distance,
    position: (k) => ({ x: (k % L + iA) * pas, y: (Math.floor(k / L) + jA) * pas }),
    point(x, y) {
      const i = Math.round(x / pas) - iA, j = Math.round(y / pas) - jA;
      return i < 0 || j < 0 || i >= L || j >= H ? -1 : j * L + i;
    },
    zoneEn(k) { return zones[zoneDe[k]]; },
  };
}

export function creerMotif(map, sousCalque) {
  const etiquettes = map.getStyle().layers.filter(({ type }) => type === 'symbol').map(({ id }) => id);
  let scene, grille, grilleEnvoyee, aplats, dessins, u, meteoTexture, atlas, tampon, vao;
  let poches = []; // motifs des zones que la grille régulière laisse vides
  let numero = 0, derniereImage = 0;
  const affiches = new Map(); // motifs à l'écran, qui glissent vers leur cible

  const sousEtiquette = (c, { x, y }, taille) => {
    const px = (x - c.x0) * c.echelle, py = (y - c.y0) * c.echelle, r = 15 * taille;
    return map.queryRenderedFeatures([[px - r, py - r], [px + r, py + r]], { layers: etiquettes }).length > 0;
  };

  // Où mettre le motif d'une zone vide : là où il est déjà s'il y tient encore, sinon au plus large, hors des noms.
  const placerPoche = (c, z, zone) => {
    const taille = (p) => {
      const ici = ecarts(grille, p.x, p.y);
      return casDe(ici) === zone.cas ? place(grille, p.x, p.y, ici, RAYON / c.echelle) : 0;
    };
    // Dans une petite poche, chaque pixel compte : on cherche autour du point le plus dégagé.
    const recentrer = (p) => {
      let mieux = { ...p, taille: taille(p) };
      if (zone.large > 2) return mieux;
      for (const pas of [grille.pas / 2, grille.pas / 4]) {
        const { x, y } = mieux;
        for (const [dx, dy] of DIRECTIONS) {
          const q = { x: x + dx * pas, y: y + dy * pas };
          q.taille = taille(q);
          if (q.taille > mieux.taille) mieux = q;
        }
      }
      return mieux;
    };
    const ancienne = poches.find((p) => {
      const k = z.point(p.x, p.y);
      return p.cas === zone.cas && k >= 0 && z.zoneEn(k) === zone && z.distance[k] >= Math.min(0.7 * zone.large, 1.5);
    });
    if (ancienne && taille(ancienne) >= Math.min(1, 0.5 * zone.large * grille.pas * c.echelle / RAYON) && !sousEtiquette(c, ancienne, ancienne.taille)) return { ...ancienne, taille: taille(ancienne) };
    const assezLarge = zone.points.filter((k) => z.distance[k] >= Math.min(0.8 * zone.large, 1));
    assezLarge.sort((a, b) => z.distance[b] - z.distance[a]);
    let choix;
    for (let n = 0; n < assezLarge.length; n += Math.ceil(assezLarge.length / 8)) {
      const p = recentrer(z.position(assezLarge[n]));
      choix ??= p;
      if (!sousEtiquette(c, p, p.taille)) { choix = p; break; }
    }
    // Une poche qui se déplace garde son motif : il glisse au lieu de disparaître.
    const proche = poches.find((p) => p.cas === zone.cas && Math.hypot(p.x - choix.x, p.y - choix.y) * c.echelle < ESPACEMENT / 2);
    return { ...choix, cas: zone.cas, cle: proche?.cle ?? `poche${numero++}` };
  };

  const actualiser = () => {
    const c = cadre(map);
    if (!grilleValable(grille, c, scene)) grille = calculerGrille(c, scene);
    const z = trouverZones(grille, c);
    const cibles = [];
    for (const motif of motifsReguliers(c)) {
      const { x, y } = motif, ici = ecarts(grille, x, y);
      const cas = casDe(ici);
      const cle = `${motif.cle},${cas}`;
      // Il faut un peu plus de place pour apparaître que pour rester : pas de clignotement près d'un bord.
      const rayon = affiches.get(cle)?.cible.taille ? RAYON : 1.4 * RAYON;
      if (!cas || place(grille, x, y, ici, rayon / c.echelle) < 1 || sousEtiquette(c, motif, 1)) continue;
      cibles.push({ ...motif, cas, cle, taille: 1 });
      const k = z.point(x, y);
      if (k >= 0 && z.zoneEn(k)) z.zoneEn(k).occupee = true;
    }
    poches = z.zones
      .filter((zone) => !zone.occupee)
      .map((zone) => ({ ...placerPoche(c, z, zone), min: zone.lisiere ? TAILLE_MIN_LISIERE : TAILLE_MIN }))
      .filter(({ taille, min }) => taille >= min);

    for (const a of affiches.values()) a.cible = { x: a.x, y: a.y, taille: 0 };
    for (const cible of [...cibles, ...poches]) {
      const a = affiches.get(cible.cle);
      if (a) a.cible = cible;
      else affiches.set(cible.cle, { x: cible.x, y: cible.y, cas: cible.cas, taille: 0, cible });
    }
    map.triggerRepaint();
  };

  const sommets = (c) => {
    const maintenant = performance.now();
    const part = 1 - Math.exp(-Math.min(50, maintenant - derniereImage) / LISSAGE);
    derniereImage = maintenant;
    const liste = [];
    let enCours = false;
    for (const [cle, a] of affiches) {
      const { cible } = a;
      if (Math.abs(cible.taille - a.taille) < 0.01 && Math.hypot(cible.x - a.x, cible.y - a.y) * c.echelle < 0.2) {
        Object.assign(a, { x: cible.x, y: cible.y, taille: cible.taille });
        if (!a.taille) affiches.delete(cle);
      } else {
        for (const v of ['x', 'y', 'taille']) a[v] += (cible[v] - a[v]) * part;
        enCours = true;
      }
      const cote = COTE * a.taille, px = (a.x - c.x0) * c.echelle, py = (a.y - c.y0) * c.echelle;
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]]) {
        liste.push((px + (i - 0.5) * cote) / c.l * 2 - 1, 1 - (py + (j - 0.5) * cote) / c.h * 2, (a.cas % 4 + i) / 4, ((a.cas >> 2) + j) / MATRICE.length);
      }
    }
    if (enCours) map.triggerRepaint();
    return new Float32Array(liste);
  };

  const calque = {
    id: 'motif',
    type: 'custom',
    onAdd(_, gl) {
      aplats = programme(gl, SOMMET_APLATS, FRAGMENT_APLATS);
      dessins = programme(gl, SOMMET_MOTIFS, FRAGMENT_MOTIFS);
      u = Object.fromEntries(['u_grille', 'u_ratio', 'u_limites', 'u_fondu', 'u_pente'].map((nom) => [nom, gl.getUniformLocation(aplats, nom)]));
      meteoTexture = texture(gl, gl.LINEAR);
      grilleEnvoyee = null;
      atlas = texture(gl, gl.LINEAR_MIPMAP_LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dessinerAtlas());
      gl.generateMipmap(gl.TEXTURE_2D);
      tampon = gl.createBuffer();
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, tampon);
      const sommet = gl.getAttribLocation(dessins, 'a_sommet');
      gl.enableVertexAttribArray(sommet);
      gl.vertexAttribPointer(sommet, 4, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
    },
    render(gl) {
      const c = cadre(map);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(vao);
      gl.useProgram(aplats);
      gl.bindTexture(gl.TEXTURE_2D, meteoTexture);
      if (grilleEnvoyee !== grille) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, grille.colonnes, grille.lignes, 0, gl.RGB, gl.FLOAT, grille.valeurs);
        grilleEnvoyee = grille;
      }
      const cases = 1 / (grille.pas * c.echelle);
      gl.uniform4f(u.u_grille, c.x0 / grille.pas - grille.i0, c.y0 / grille.pas - grille.j0, c.l * cases, c.h * cases);
      gl.uniform1f(u.u_ratio, gl.drawingBufferWidth / c.l);
      const { gauche, droite, haut, bas } = grille.scene?.limites ?? PARTOUT;
      gl.uniform4f(u.u_limites, gauche / grille.pas - grille.i0, haut / grille.pas - grille.j0, droite / grille.pas - grille.i0, bas / grille.pas - grille.j0);
      gl.uniform1f(u.u_fondu, FONDU * cases);
      gl.uniform1f(u.u_pente, grille.pente);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const points = sommets(c);
      gl.useProgram(dessins);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.bindBuffer(gl.ARRAY_BUFFER, tampon);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, points.length / 4);
      gl.bindVertexArray(null);
    },
  };
  const ajouter = () => map.addLayer(calque, sousCalque);
  ajouter();
  // Android peut reprendre le contexte graphique en arrière-plan : la carte recharge alors son style, sans notre calque.
  map.on('style.load', ajouter);

  // Une fois la carte posée, les étiquettes ont pu changer avec le cadrage ou les tuiles.
  let etiquettesChangees = true;
  map.on('data', () => { etiquettesChangees = true; });
  map.on('move', () => {
    etiquettesChangees = true;
    actualiser();
  });
  map.on('idle', () => {
    if (!etiquettesChangees) return;
    etiquettesChangees = false;
    actualiser();
  });
  actualiser();

  // Montre une scène de meteo.js ou de images.js.
  return (nouvelle) => {
    if (nouvelle === scene) return;
    scene = nouvelle;
    actualiser();
  };
}
