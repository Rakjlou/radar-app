# Service météo

Étape 3 de `SPEC.md` (§5 et §6) : transforme les données de Météo-France en images pour l'app.

- `grille.py` : grille commune, codage de la pluie, écriture et lecture des images.
- `radar.py` : dernière mosaïque radar, ramenée sur la grille.

## Image de pluie

WebP sans perte, 1460 × 1390 pixels : la grille Web Mercator mondiale au zoom 7 (tuiles de 256 px), colonnes 15836 à 17295, lignes 10896 à 12285. Chaque pixel porte un niveau de 0 à 31, identique dans les trois canaux :

`niveau = arrondi(pluie_mm_h ** 0,4 / 0,152)`, plafonné à 31.

Pluie faible dès le niveau 4, modérée dès 10, forte dès 17. Une zone sans mesure vaut 0, comme une zone sans pluie.

## Tests

```sh
uv run pytest
```

[uv](https://docs.astral.sh/uv/) installe Python 3.13 et les dépendances, aux versions fixées dans `uv.lock`.

La clé Météo-France se lit dans la variable d'environnement `METEOFRANCE_API_KEY`.
