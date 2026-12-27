# Service météo

Étape 3 de `SPEC.md` (§5 et §6) : transforme les données de Météo-France et d'Open-Meteo en images pour l'app.

- `grille.py` : grille commune, codage de la pluie et des nuages, écriture et lecture des images.
- `radar.py` : dernière mosaïque radar, ramenée sur la grille.
- `modeles.py` : AROME-PI, AROME et ARPEGE, lus par blocs de 256 Ko dans les [fichiers ouverts d'Open-Meteo](https://github.com/open-meteo/open-data), sans clé.
- `piaf.py` : prévision de pluie PIAF des 3 prochaines heures, chargée à l'ouverture de l'app.
- `archive.py` : noms, enregistrement et liste des images.

## Archive

Une image est un fichier, et sa présence est la seule mémoire du service. Dates en UTC :

- `pluie/20261227T1345-radar.webp` : instant et source ;
- `pluie/20261227T1345-piaf-20261227T1330.webp` : instant, source et heure de la prévision ;
- `nuages/20261227T1345-arome-pi-20261227T1200.webp`.

Toutes les conversions passent par le fil unique `archive.CONVERSION` : une seule image se calcule à la fois.

## PIAF

`piaf.charger(dossier)` garde la dernière prévision tant qu'une autre n'apporterait pas au moins 15 min de mieux, et ne demande que les échéances qui manquent, à partir du dernier multiple de 5 min. Une prévision complète : environ 35 appels et 120 Mo.

## Image de pluie

WebP sans perte, 1460 × 1390 pixels : la grille Web Mercator mondiale au zoom 7 (tuiles de 256 px), colonnes 15836 à 17295, lignes 10896 à 12285. Chaque pixel porte un niveau de 0 à 31, identique dans les trois canaux :

`niveau = arrondi(pluie_mm_h ** 0,4 / 0,15)`, plafonné à 31.

Pluie faible dès le niveau 4, modérée dès 10, forte dès 17. Une zone sans mesure vaut 0, comme une zone sans pluie.

Pour un modèle, la valeur d'un instant est le cumul de la période qui s'y termine (15 min ou 1 h), ramené à l'heure.

## Image des nuages

WebP sans perte, 730 × 695 pixels : la même zone au zoom 6, colonnes 7918 à 8647, lignes 5448 à 6142. Chaque canal porte un niveau de 0 à 15, `arrondi(part couverte × 15)` :

- rouge : couverture totale, `1 − (1 − bas)(1 − moyens)(1 − hauts)` ;
- vert : deuxième couche la plus couverte ;
- bleu : 0.

30 % tombe entre les niveaux 4 et 5 : gris clair dès 5 dans le rouge, gris dense dès 5 dans le vert.

## Tests

```sh
uv run pytest
```

[uv](https://docs.astral.sh/uv/) installe Python 3.13 et les dépendances, aux versions fixées dans `uv.lock`.

La clé Météo-France se lit dans la variable d'environnement `METEOFRANCE_API_KEY`.
