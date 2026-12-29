// Lit les images du service (service/README.md) sur la grille de points de motif.js.
export const PAS_PLUIE = 0.15; // niveau = (mm/h) ** 0,4 / 0,15
export const NIVEAUX_NUAGES = 15;
// Par px d'écran, quand une case couvre au moins un pixel. En dessous, la carte graphique ne mesure plus que ses arrondis :
// une averse qui atteint tout juste un seuil deviendrait une tache hachurée.
const PENTE = 0.01;
const DEBORD = 3; // cases remplies au-delà des images : le bord interpolé se place dehors, où rien n'est dessiné

// Emprise des images, en pixels de la grille Web Mercator mondiale (service/grille.py).
const monde = (zoom) => 256 * 2 ** zoom;
const PLUIE = { x0: 15836, y0: 10896, largeur: 1460, hauteur: 1390, monde: monde(7) };
const NUAGES = { x0: 7918, y0: 5448, largeur: 730, hauteur: 695, monde: monde(6) };

// La même zone, en coordonnées Mercator (0 à 1).
export const LIMITES = {
  gauche: PLUIE.x0 / PLUIE.monde, droite: (PLUIE.x0 + PLUIE.largeur) / PLUIE.monde,
  haut: PLUIE.y0 / PLUIE.monde, bas: (PLUIE.y0 + PLUIE.hauteur) / PLUIE.monde,
};

const borner = (x, max) => Math.min(max, Math.max(0, x));

// Pour chaque point de la grille, sur un axe : les quatre pixels voisins et leurs poids (spline cubique).
function voisins(premier, nombre, p, origine, taille) {
  const pixels = new Int32Array(4 * nombre), poids = new Float32Array(4 * nombre);
  for (let n = 0; n < nombre; n++) {
    const u = (premier + n) * p - origine - 0.5, i = Math.floor(u), f = u - i, g = 1 - f;
    const p0 = g ** 3 / 6, p1 = (4 - 6 * f * f + 3 * f ** 3) / 6, p3 = f ** 3 / 6;
    poids.set([p0, p1, 1 - p0 - p1 - p3, p3], 4 * n);
    for (let k = 0; k < 4; k++) pixels[4 * n + k] = borner(i - 1 + k, taille - 1);
  }
  return { pixels, poids };
}

// Pour chaque point de la grille, sur un axe : les pixels de sa case, de debut à fin exclu.
function cases(premier, nombre, p, origine, taille) {
  const debut = new Int32Array(nombre), fin = new Int32Array(nombre);
  for (let n = 0; n < nombre; n++) {
    const u = (premier + n - 0.5) * p - origine;
    debut[n] = borner(u, taille - 1);
    fin[n] = Math.max(debut[n] + 1, Math.min(taille, u + p));
  }
  return { debut, fin };
}

// Points de la grille, sur un axe, qui tombent dans l'image ou juste à côté.
function etendue(premier, nombre, p, origine, taille) {
  const debut = Math.max(0, Math.ceil(origine / p) - DEBORD - premier);
  return [debut, Math.min(nombre, Math.floor((origine + taille) / p) + DEBORD + 1 - premier)];
}

// Écrit un canal de l'image dans `valeurs[3 * point + sortie]`. Ailleurs que dans l'image, les valeurs restent à 0.
// Dézoomé, une case couvre plusieurs pixels : leur maximum pour la pluie, sinon une averse plus petite que la
// case disparaît ; leur moyenne pour les nuages. Zoomé, on interpole, à partir du niveau `plancher`.
function lire({ pixels, canaux = 1 }, canal, { x0, y0, largeur, hauteur, monde }, grille, { sortie, echelle, max, plancher }) {
  const { pas, i0, j0, colonnes, lignes, valeurs } = grille;
  const p = pas * monde; // pixels par case, toujours une puissance de deux
  const [iA, iB] = etendue(i0, colonnes, p, x0, largeur), [jA, jB] = etendue(j0, lignes, p, y0, hauteur);
  if (p >= 2) {
    const x = cases(i0, colonnes, p, x0, largeur), y = cases(j0, lignes, p, y0, hauteur);
    for (let j = jA; j < jB; j++) {
      for (let i = iA; i < iB; i++) {
        let plus = 0, somme = 0;
        for (let b = y.debut[j]; b < y.fin[j]; b++) {
          for (let k = (b * largeur + x.debut[i]) * canaux + canal, fin = (b * largeur + x.fin[i]) * canaux; k < fin; k += canaux) {
            const v = pixels[k];
            somme += v;
            if (v > plus) plus = v;
          }
        }
        if (!max) plus = somme / ((y.fin[j] - y.debut[j]) * (x.fin[i] - x.debut[i]));
        valeurs[3 * (j * colonnes + i) + sortie] = plus * echelle;
      }
    }
    return;
  }
  const x = voisins(i0, colonnes, p, x0, largeur), y = voisins(j0, lignes, p, y0, hauteur);
  for (let j = jA; j < jB; j++) {
    for (let i = iA; i < iB; i++) {
      let somme = 0;
      for (let b = 0; b < 4; b++) {
        const ligne = y.pixels[4 * j + b] * largeur;
        let s = 0;
        for (let a = 0; a < 4; a++) s += x.poids[4 * i + a] * Math.max(plancher, pixels[(ligne + x.pixels[4 * i + a]) * canaux + canal]);
        somme += y.poids[4 * j + b] * s;
      }
      valeurs[3 * (j * colonnes + i) + sortie] = somme * echelle;
    }
  }
}

// Une image absente laisse ses canaux à 0. Un niveau juste sous le premier seuil de pluie sert de plancher : partant de 0,
// un bord interpolé mordrait sur une pluie de 0,2 mm/h pile, fréquente dans les modèles.
export const sceneImages = (pluie, nuages) => ({
  limites: LIMITES,
  remplir(grille) {
    grille.pente = PENTE * Math.min(1, grille.pas * PLUIE.monde);
    if (nuages) {
      const reglage = { echelle: 1 / NIVEAUX_NUAGES, max: false, plancher: 0 };
      lire(nuages, 0, NUAGES, grille, { ...reglage, sortie: 0 });
      lire(nuages, 1, NUAGES, grille, { ...reglage, sortie: 1 });
    }
    if (pluie) lire(pluie, 0, PLUIE, grille, { sortie: 2, echelle: PAS_PLUIE, max: true, plancher: 3 });
  },
});
