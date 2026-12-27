// Communes françaises, par le service public de géocodage de l'IGN (sans clé, 50 requêtes par seconde et par adresse IP).
// Documentation : https://data.geopf.fr/geocodage/openapi.yaml
const SERVICE = 'https://data.geopf.fr/geocodage';

async function interroger(operation, parametres, signal) {
  const reponse = await fetch(`${SERVICE}/${operation}?${new URLSearchParams(parametres)}`, { signal });
  if (!reponse.ok) throw new Error(`Géocodage : ${reponse.status}`);
  return (await reponse.json()).features;
}

// Le service refuse moins de 3 caractères.
export const estCherchable = (texte) => /^[\p{L}\p{N}].{2}/u.test(texte);

export async function chercherCommunes(texte, signal) {
  const communes = await interroger('search', { q: texte, type: 'municipality', limit: 5 }, signal);
  return communes.map(({ geometry, properties }) => ({
    nom: properties.name,
    contexte: properties.context, // « 74, Haute-Savoie, Auvergne-Rhône-Alpes »
    centre: geometry.coordinates,
  }));
}

// La commune qui contient ce point ; rien en mer ou hors de France.
export async function communeEn([lon, lat], signal) {
  const [commune] = await interroger('reverse', { lon, lat, index: 'poi', category: 'commune', limit: 1 }, signal);
  return commune?.properties.toponym;
}
