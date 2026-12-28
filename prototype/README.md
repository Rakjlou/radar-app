# Prototype web

Étape 1 de `SPEC.md` (§6), sans étape de compilation : [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) et le style Positron d'[OpenFreeMap](https://openfreemap.org/quick_start/), avec une météo fictive calculée dans la page, ou la vraie, donnée par le [service](../service/README.md).

```sh
npm start   # http://localhost:8000
npm test
npm run test:gestes   # demande Playwright et son Chromium
```

- `instants.js` : pas de temps du §5, images de chaque instant et affichage de l'heure du §1.
- `meteo.js` : pluie et nuages fictifs en tout point et à tout instant, et seuils communs aux deux météos.
- `service.js` : réglages, liste des instants et images du service, dans l'ordre utile, avec les pannes.
- `decodeur.js` : décodage des images, dans un fil à part.
- `images.js` : lecture des images sur la grille de `motif.js`.
- `motif.js` : aplats à bord net et motifs de nuages et de pluie, dans un calque WebGL de la carte ; `MATRICE` donne l'aspect de chaque combinaison.
- `gestes.js` : reconnaissance des gestes du §2 ; un contact ne produit qu'un geste.
- `main.js` : carte, lieux, effet des gestes et réglages du prototype.
- `ajout.js` : ajout d'un lieu (§4), avec le pin central.
- `recherche.js` : communes par nom ou sous le pin, avec le [géocodage de l'IGN](https://data.geopf.fr/geocodage/openapi.yaml), sans clé.
- `gestes.e2e.js` : gestes tactiles simulés dans Chromium.
- `service.e2e.js` : vraie météo dans Chromium, avec un faux service.

Le filigrane affiche `VERSION`, définie dans `index.html` : `0.<numéro de la PR>`, à changer à chaque PR. Elle figure aussi dans l'adresse des fichiers, pour que le cache ne mélange pas deux versions ; un nouveau module s'ajoute à `MODULES`.

Le bouton en haut à droite ouvre les réglages, qui donnent provisoirement un second accès à l'ajout de lieu, et proposent une scène d'hiver très nuageuse.

## Vraie météo

Dans les réglages, saisir l'adresse du service et le mot de passe, puis « Utiliser ». Ils restent dans le `localStorage` du navigateur, à part des lieux, jusqu'à « Effacer ». Avec eux, la météo fictive ne sert plus jamais, même en cas de panne. Depuis cette machine, le service n'accepte que `http://localhost:8000`.

- **Frise** : un instant par image de pluie de la liste, plus « maintenant ». Les nuages viennent de l'image la plus proche, à 30 min au plus. Ce qui manque n'est pas dessiné, et un message le dit.
- **Chargement** : l'instant présent, 30 min de chaque côté, puis 6 instants devant et 2 derrière celui qu'on regarde. L'heure s'atténue tant que sa météo n'est pas là. 60 images décodées restent en mémoire, environ 100 Mo.
- **Liste** : redemandée environ 7 min 30 après « maintenant », toutes les 4 s tant que PIAF charge, et au retour dans l'app ; jamais quand la page est cachée.
- **Dézoomé**, une case de la grille prend la pluie la plus forte de ses pixels, pour garder les petites averses : à l'échelle de la France, les zones de pluie paraissent donc plus larges qu'elles ne sont. Les nuages prennent la moyenne.

Lieux, cadrages et dernier lieu consulté sont conservés dans le `localStorage` du navigateur ; effacer les données du site les remet à zéro.
