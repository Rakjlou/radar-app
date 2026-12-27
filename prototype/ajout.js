// Ajout d'un lieu, SPEC.md §4 : pin fixe au centre, la carte bouge dessous, ou recherche par nom.
import { chercherCommunes, communeEn, estCherchable } from './recherche.js';

const PAUSE_FRAPPE = 250; // ms avant de lancer la recherche

const coordonnees = ([lon, lat]) => {
  const degres = (v) => Math.abs(v).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${degres(lat)}° ${lat < 0 ? 'S' : 'N'}, ${degres(lon)}° ${lon < 0 ? 'O' : 'E'}`;
};

// surAjout reçoit le lieu, nommé par ses coordonnées en attendant, et la promesse de son vrai nom ; surAnnulation est appelée si rien n'est ajouté.
export function preparerAjout(map, dialogue, { surAjout, surAnnulation }) {
  const [recherche, validation] = dialogue.querySelectorAll('form');
  const champ = recherche.elements.nom;
  const liste = recherche.querySelector('ul');
  const message = recherche.querySelector('output');
  const titre = validation.querySelector('h2');
  let resultats = [];
  let minuteurFrappe;
  let requete = new AbortController();
  let position; // dernière position nommée
  let nom; // promesse du nom sous le pin

  const nommer = (nomConnu) => {
    const ici = map.getCenter().toArray();
    position = ici;
    titre.textContent = nomConnu ?? '…';
    nom = nomConnu
      ? Promise.resolve(nomConnu)
      : communeEn(ici, AbortSignal.timeout(5000)).catch(() => {}).then((commune) => commune ?? coordonnees(ici));
    nom.then((texte) => {
      if (position === ici) titre.textContent = texte;
    });
  };

  const oublierRecherche = () => {
    clearTimeout(minuteurFrappe);
    requete.abort();
    resultats = [];
    liste.replaceChildren();
    message.textContent = '';
  };

  const choisir = ({ nom, centre }) => {
    champ.value = nom;
    champ.blur();
    map.jumpTo({ center: centre }, { nomConnu: nom });
  };

  const chercher = async () => {
    requete = new AbortController();
    const { signal } = requete;
    try {
      resultats = await chercherCommunes(champ.value.trim(), signal);
      message.textContent = resultats.length ? '' : 'Aucune commune trouvée';
    } catch {
      if (signal.aborted) return;
      message.textContent = 'Recherche indisponible';
    }
    liste.replaceChildren(...resultats.map((commune) => {
      const bouton = document.createElement('button');
      const contexte = document.createElement('small');
      bouton.type = 'button';
      contexte.textContent = commune.contexte;
      bouton.append(commune.nom, contexte);
      bouton.addEventListener('click', () => choisir(commune));
      const element = document.createElement('li');
      element.append(bouton);
      return element;
    }));
  };

  champ.addEventListener('input', () => {
    oublierRecherche();
    if (estCherchable(champ.value.trim())) minuteurFrappe = setTimeout(chercher, PAUSE_FRAPPE);
  });
  recherche.addEventListener('submit', (e) => {
    e.preventDefault();
    if (resultats.length) choisir(resultats[0]);
  });

  map.on('movestart', () => {
    if (!dialogue.open) return;
    oublierRecherche();
    champ.blur();
  });
  map.on('moveend', ({ nomConnu }) => {
    if (dialogue.open) nommer(nomConnu);
  });

  // Pendant l'ajout, un doigt suffit pour déplacer la carte.
  const gestesCarte = (actif) => {
    for (const geste of [map.dragPan, map.touchZoomRotate]) actif ? geste.enable() : geste.disable();
  };

  dialogue.addEventListener('close', () => {
    gestesCarte(false);
    oublierRecherche();
    if (dialogue.returnValue !== 'ajouter') return surAnnulation();
    const centre = map.getCenter().toArray();
    surAjout({ nom: coordonnees(centre), centre, zoom: map.getZoom() }, nom);
  });

  return function ouvrir() {
    map.stop();
    champ.value = '';
    dialogue.returnValue = '';
    dialogue.show();
    gestesCarte(true);
    nommer();
  };
}
