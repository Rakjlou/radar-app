# Prototype web

Étape 1 de `SPEC.md` (§6), sans étape de compilation : [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) et le style Positron d'[OpenFreeMap](https://openfreemap.org/quick_start/), avec une météo fictive calculée dans la page.

```sh
npm start   # http://localhost:8000
npm test
npm run test:gestes   # demande Playwright et son Chromium
```

- `instants.js` : pas de temps du §5 et affichage de l'heure du §1.
- `meteo.js` : pluie et nuages fictifs en tout point et à tout instant.
- `motif.js` : aplats à bord net et motifs de nuages et de pluie, dans un calque WebGL de la carte ; `MATRICE` donne l'aspect de chaque combinaison.
- `gestes.js` : reconnaissance des gestes du §2 ; un contact ne produit qu'un geste.
- `main.js` : carte, lieux, effet des gestes et réglages du prototype.
- `ajout.js` : ajout d'un lieu (§4), avec le pin central.
- `recherche.js` : communes par nom ou sous le pin, avec le [géocodage de l'IGN](https://data.geopf.fr/geocodage/openapi.yaml), sans clé.
- `gestes.e2e.js` : gestes tactiles simulés dans Chromium.

Le filigrane affiche `VERSION`, définie dans `index.html` : `0.<numéro de la PR>`, à changer à chaque PR. Elle figure aussi dans l'adresse des fichiers, pour que le cache ne mélange pas deux versions ; un nouveau module s'ajoute à `MODULES`.

Le bouton en haut à droite ouvre les réglages, qui donnent provisoirement un second accès à l'ajout de lieu, et proposent une scène d'hiver très nuageuse.

Lieux, cadrages et dernier lieu consulté sont conservés dans le `localStorage` du navigateur ; effacer les données du site les remet à zéro.
