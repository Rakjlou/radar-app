// Instants affichables, de −2 h à +4 j, aux pas de SPEC.md §5.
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
