// Instants affichables. Météo fictive : de −2 h à +4 j, aux pas de SPEC.md §5.
const MIN = 60_000;
const H = 60 * MIN;

const PERIODES = [
  { fin: 3 * H, pas: 5 * MIN },
  { fin: 6 * H, pas: 15 * MIN },
  { fin: 96 * H, pas: H },
];

export function maintenant(date = Date.now()) {
  return Math.floor(date / (5 * MIN)) * 5 * MIN;
}

// Au-delà de 3 h, les instants tombent sur les quarts d'heure puis les heures rondes, comme les modèles.
export function listeInstants(t0) {
  const instants = [];
  let t = t0 - 2 * H;
  for (const { fin, pas } of PERIODES) {
    while (t < t0 + fin) {
      instants.push(t);
      t = (Math.floor(t / pas) + 1) * pas;
    }
  }
  instants.push(t);
  return instants;
}

// Vraie météo : les pas suivent ceux des images de pluie, déjà choisies par le service, une par instant.
// Un instant sans pluie n'existe donc pas dans la frise, sauf « maintenant ». Les nuages, plus espacés, viennent
// de l'image la plus proche ; au-delà de cet écart, mieux vaut n'en montrer aucun.
const ECART_NUAGES = 30 * MIN;

// Date d'une image ou du service, en UTC : 20261227T1345…
export const lireDate = (texte) => Date.parse(texte.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d).*$/, '$1-$2-$3T$4:$5Z'));

export const plusProche = (dates, t) => dates.reduce((mieux, d, i) => (Math.abs(d - t) < Math.abs(dates[mieux] - t) ? i : mieux), 0);

// Réponse de /instants -> t0, les instants, et pour chacun ses images : { pluie, nuages }, un nom ou undefined.
export function associer({ maintenant, pluie, nuages }) {
  const t0 = lireDate(maintenant);
  const pluies = new Map(pluie.map((nom) => [lireDate(nom), nom]));
  const datesNuages = nuages.map(lireDate);
  const instants = [...new Set([...pluies.keys(), t0])].sort((a, b) => a - b);
  const images = instants.map((t) => {
    const i = plusProche(datesNuages, t);
    return { pluie: pluies.get(t), nuages: Math.abs(datesNuages[i] - t) <= ECART_NUAGES ? nuages[i] : undefined };
  });
  return { t0, instants, images };
}

const DEMI_HEURE = 30 * MIN;
const DEVANT = 6, DERRIERE = 2; // instants chargés d'avance autour de celui qu'on regarde

// Rangs des instants à charger, du plus au moins pressé : celui qu'on regarde, ses voisins dans le sens du mouvement
// (1, −1, ou 0 à l'arrêt), puis 30 min de chaque côté de « maintenant ».
export function aCharger(instants, t0, i, sens) {
  const rangs = [i];
  if (sens) for (let n = 1; n <= DEVANT; n++) rangs.push(i + n * sens);
  if (sens) for (let n = 1; n <= DERRIERE; n++) rangs.push(i - n * sens);
  const proches = [...instants.keys()].filter((k) => Math.abs(instants[k] - t0) <= DEMI_HEURE);
  proches.sort((a, b) => Math.abs(instants[a] - t0) - Math.abs(instants[b] - t0));
  return [...new Set([...rangs, ...proches])].filter((k) => k >= 0 && k < instants.length);
}

const FUSEAU = { timeZone: 'Europe/Paris' };
const jour = new Intl.DateTimeFormat('fr-FR', { ...FUSEAU, weekday: 'short', day: 'numeric', month: 'short' });
const heure = new Intl.DateTimeFormat('fr-FR', { ...FUSEAU, hour: '2-digit', minute: '2-digit' });

export const dateEtHeure = (t) => `${jour.format(t)} ${heure.format(t)}`;

// SPEC.md §1 : rien à « maintenant », l'heure seule le même jour, la date et l'heure sinon.
export function libelle(t, t0) {
  if (t === t0) return '';
  if (jour.format(t) === jour.format(t0)) return heure.format(t);
  return dateEtHeure(t);
}
