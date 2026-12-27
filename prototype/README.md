# Prototype web

Étape 1 de `SPEC.md` (§6), sans étape de compilation : [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) et le style Positron d'[OpenFreeMap](https://openfreemap.org/quick_start/), avec une météo fictive calculée dans la page.

```sh
npm start   # http://localhost:8000
npm test
```

- `instants.js` : pas de temps du §5 et affichage de l'heure du §1.
- `meteo.js` : pluie et nuages fictifs en tout point et à tout instant.
- `rendus.js` : icônes et aplats, dessinés à partir des mêmes données et des mêmes seuils.
- `main.js` : carte, lieux et commandes provisoires.
