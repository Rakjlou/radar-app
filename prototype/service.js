// Vraie météo : liste des instants et images du service (service/README.md, « Accès »).
const PARALLELES = 4; // images demandées en même temps
const EN_MEMOIRE = 60; // images décodées gardées : 2 Mo pour la pluie, 1 Mo pour les nuages
const DELAI_LISTE = 10_000; // ms
const DELAI_IMAGE = 20_000;
const PAUSE_PIAF = 4000; // ms avant de redemander la liste tant que PIAF charge
const PAUSE_IMAGE = 10_000; // ms, après une image qui n'est pas arrivée
const PAUSE_PANNE = [3000, 60_000]; // ms, doublée à chaque nouvel échec de la liste
// Le radar d'un instant arrive un peu plus de 2 min après lui : la liste change environ 7 min 30 après « maintenant ».
const PROCHAIN_RADAR = 7.5 * 60_000;
const PAUSE_LISTE = [60_000, 5 * 60_000];

const CLE = 'radar-app-service';
export const lireReglages = () => JSON.parse(localStorage.getItem(CLE));
export const garderReglages = (reglages) => localStorage.setItem(CLE, JSON.stringify(reglages));
export const effacerReglages = () => localStorage.removeItem(CLE);

// « exemple.fr/ » -> « https://exemple.fr ». Seule cette machine se passe de HTTPS : le mot de passe ne voyage jamais en clair.
export function normaliserAdresse(texte) {
  const adresse = texte.trim().replace(/^\w+:\/\//, '').replace(/\/+$/, '');
  return `${/^localhost(:|\/|$)/.test(adresse) ? 'http' : 'https'}://${adresse}`;
}

// surListe reçoit la réponse de /instants ; surImage est appelée quand une image arrive ou manque ;
// surPanne reçoit un message, ou rien quand la panne est finie.
export function ouvrirService({ adresse, motDePasse }, { surListe, surImage, surPanne }) {
  const images = new Map(); // chemin -> image décodée, de la plus anciennement à la plus récemment voulue
  const demandes = new Map(); // chemin -> demande en cours
  const disparues = new Set(); // 404 : ne pas les redemander
  const decodages = new Map();
  let file = [];
  let echecs = 0;
  let refuse = false;
  let listeEnCours = false;
  let minuteur, echeance = Infinity;

  const decodeur = new Worker(import.meta.resolve('./decodeur.js'));
  decodeur.onmessage = ({ data: { id, image, erreur } }) => {
    const { resolve, reject } = decodages.get(id);
    decodages.delete(id);
    erreur ? reject(new Error(erreur)) : resolve(image);
  };
  let numero = 0;
  const decoder = (blob, canaux) => new Promise((resolve, reject) => {
    decodages.set(++numero, { resolve, reject });
    decodeur.postMessage({ id: numero, blob, canaux });
  });

  // Le mot de passe ne part que dans cet en-tête.
  const demander = async (chemin, signal) => {
    const reponse = await fetch(`${adresse}/${chemin}`, { signal, headers: { Authorization: `Bearer ${motDePasse}` } });
    if (reponse.status === 401) {
      refuse = true;
      vouloir([]);
      surPanne('Mot de passe refusé');
    }
    return reponse;
  };

  // La première demande prévue l'emporte. Rien n'est demandé quand la page est cachée.
  const prevoir = (pause) => {
    if (document.hidden || Date.now() + pause >= echeance) return;
    clearTimeout(minuteur);
    echeance = Date.now() + pause;
    minuteur = setTimeout(rafraichir, pause);
  };
  const oublierPrevision = () => {
    clearTimeout(minuteur);
    echeance = Infinity;
  };

  const lireListe = async () => {
    const reponse = await demander('instants', AbortSignal.timeout(DELAI_LISTE));
    if (!reponse.ok) throw new Error(reponse.status);
    return reponse.json();
  };

  async function rafraichir() {
    oublierPrevision();
    if (listeEnCours) return;
    listeEnCours = true;
    refuse = false;
    const liste = await lireListe().catch(() => {});
    listeEnCours = false;
    if (refuse) return;
    if (liste) {
      echecs = 0;
      surPanne();
      const t0 = surListe(liste);
      const [min, max] = PAUSE_LISTE;
      prevoir(liste.piaf_en_cours ? PAUSE_PIAF : Math.min(max, Math.max(min, t0 + PROCHAIN_RADAR - Date.now())));
    } else {
      // Au réveil du téléphone, le réseau revient souvent une seconde plus tard : le premier échec reste muet.
      surPanne(++echecs > 1 ? 'Service injoignable' : undefined);
      prevoir(Math.min(PAUSE_PANNE[1], PAUSE_PANNE[0] * 2 ** (echecs - 1)));
    }
  }

  async function charger(chemin) {
    const arret = new AbortController();
    demandes.set(chemin, arret);
    try {
      const reponse = await demander(chemin, AbortSignal.any([arret.signal, AbortSignal.timeout(DELAI_IMAGE)]));
      if (reponse.status === 404) {
        disparues.add(chemin);
        rafraichir();
      } else if (reponse.ok) {
        const image = await decoder(await reponse.blob(), chemin.startsWith('images/nuages') ? 2 : 1);
        images.set(chemin, image);
        for (const ancienne of images.keys()) {
          if (images.size <= EN_MEMOIRE) break;
          images.delete(ancienne);
        }
      } else if (!refuse) throw new Error(reponse.status);
    } catch {
      if (!arret.signal.aborted) prevoir(PAUSE_IMAGE);
    }
    // Une demande annulée a déjà laissé sa place, peut-être à une autre pour la même image.
    if (demandes.get(chemin) === arret) demandes.delete(chemin);
    if (!arret.signal.aborted) surImage();
    avancer();
  }

  function avancer() {
    while (demandes.size < PARALLELES && file.length && !document.hidden && !refuse) charger(file.shift());
  }

  // Les images utiles maintenant, de la plus à la moins pressée ; les autres demandes sont annulées.
  function vouloir(chemins) {
    const utiles = new Set(chemins);
    for (const [chemin, arret] of demandes) {
      if (utiles.has(chemin)) continue;
      arret.abort();
      demandes.delete(chemin);
    }
    for (const chemin of [...utiles].reverse()) {
      const image = images.get(chemin);
      if (!image) continue;
      images.delete(chemin);
      images.set(chemin, image);
    }
    file = [...utiles].filter((chemin) => !images.has(chemin) && !demandes.has(chemin) && !disparues.has(chemin));
    avancer();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) oublierPrevision();
    else {
      avancer();
      rafraichir();
    }
  });
  rafraichir();

  return {
    vouloir,
    // L'image décodée, null si elle n'existe pas ou plus, undefined si elle n'est pas encore là
    // ou si une nouvelle liste va peut-être la remplacer.
    prendre: (chemin) => (!chemin || (disparues.has(chemin) && !listeEnCours) ? null : images.get(chemin)),
  };
}
