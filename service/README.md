# Service météo

Étape 3 de `SPEC.md` (§5 et §6) : transforme les données de Météo-France et d'Open-Meteo en images pour l'app.

- `grille.py` : grille commune, codage de la pluie et des nuages, écriture et lecture des images.
- `radar.py` : dernière mosaïque radar, ramenée sur la grille.
- `modeles.py` : AROME-PI, AROME et ARPEGE, lus par blocs de 256 Ko dans les [fichiers ouverts d'Open-Meteo](https://github.com/open-meteo/open-data), sans clé.
- `piaf.py` : prévision de pluie PIAF des 3 prochaines heures, chargée à l'ouverture de l'app.
- `archive.py` : noms, enregistrement et liste des images ; `choisir` donne celles à montrer.
- `programme.py` : lance chaque source à son heure, comble les 24 h passées et supprime le reste.

## Lancer

```sh
METEOFRANCE_API_KEY=… uv run python programme.py DOSSIER
```

Un fil par source ; `programme.lancer(dossier)` les démarre et rend la main. Un démarrage à vide télécharge environ 1,3 Go. Après un arrêt, seules les images qui manquent sont demandées.

| Source | Quand |
|---|---|
| Radar | 2 min 15 après chaque multiple de 5 min, puis toutes les 30 s tant que l'image manque |
| AROME-PI, AROME, ARPEGE | 35 min, 2 h 55 et 3 h 40 après l'heure du passage, puis toutes les 5 min ; ARPEGE de +45 à +102 h |
| Passé sans radar | échéance +5 min d'anciennes prévisions PIAF, 40 demandes par minute au plus |
| Passé sans nuages | passage AROME-PI de l'heure pleine précédente |
| Nettoyage | tous les quarts d'heure |

Après une erreur, une source attend 30 s, puis deux fois plus à chaque nouvel échec, jusqu'à 15 min. Une image introuvable (404) du passé est redemandée après un temps égal à son âge.

## Archive

Une image est un fichier, et sa présence est la seule mémoire du service. Dates en UTC :

- `pluie/20261227T1345-radar.webp` : instant et source ;
- `pluie/20261227T1345-piaf-20261227T1330.webp` : instant, source et heure de la prévision ;
- `pluie/20261227T1345-piaf-passe-20261227T1340.webp` : ancienne prévision PIAF qui comble un trou du radar ;
- `nuages/20261227T1345-arome-pi-20261227T1200.webp`.

Toutes les conversions passent par le fil unique `archive.CONVERSION` : une seule image se calcule à la fois.

`archive.choisir(dossier, maintenant)` retient une image par instant, de −24 h à +96 h :

- pluie passée : radar, sinon PIAF ;
- pluie à venir : PIAF si sa prévision a moins de 30 min, sinon AROME-PI, AROME, puis ARPEGE ;
- nuages : AROME-PI, AROME, puis ARPEGE.

Le nettoyage garde ces images, celles écrites depuis moins d'une heure, et les échéances à venir du dernier passage de chaque source, qui seraient sinon redemandées.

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
