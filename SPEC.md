# Radar météo gestuel : spécification

App Android plein écran : une carte, la pluie, les nuages. Presque aucun texte, tout aux gestes.
Référence fonctionnelle : meteoetradar.com.

Statuts : **[voulu]** demandé par Noé · **[proposé]** suggestion à trancher avec lui avant de la figer.

## 1. Écran par défaut

- [voulu] Uniquement la carte du lieu courant, avec pluie et nuages.
- [voulu] À « maintenant » : aucune heure affichée.
- [voulu] Hors de « maintenant » : heure seule si même jour, date et heure sinon.
- [voulu] La ligne du temps, en bas, est un simple affichage ; elle porte un repère à « maintenant » : on voit si l'on est avant ou après, et à quelle distance.
- [proposé] Cette ligne n'apparaît que pendant le glissement ou hors de « maintenant ».
- [voulu] L'app rouvre sur le dernier lieu consulté.
- [voulu] Numéro de version affiché en permanence, en filigrane discret. Il ne gêne aucun geste.

Style :

- [voulu] Par défaut, une carte simplifiée au style moderne et épuré, tant que l'impact technique reste limité. Ne pas réinventer la roue : partir d'un style existant.
- [voulu] Pluie et nuages en aplats de couleur au bord net et bien visible. Leur intérieur porte une texture discrète, le style « Motif » : de petits nuages blancs espacés.
- [voulu] L'aspect de chaque combinaison vient d'une matrice, à laquelle un autre phénomène pourra s'ajouter :

| | Pas de pluie | Pluie faible, modérée, forte |
|---|---|---|
| Ciel clair | carte nue | aplat bleu à violet, une à trois gouttes |
| Partiellement couvert | gris léger, un nuage | aplat plus dense, nuages avec un à trois traits de pluie |
| Couvert | gris plus dense, deux nuages superposés | comme au-dessus : sous la pluie, un seul gris |

- [voulu] Seuils de pluie : faible dès 0,2 mm/h, modérée dès 2,5, forte dès 10 (guide de l'Organisation météorologique mondiale).
- [voulu] Deux gris pour les nuages : léger dès 30 % de ciel couvert, plus dense quand au moins deux couches (basse, moyenne, haute) atteignent 30 % chacune. La météo fictive du prototype, sans couches, garde le seuil de 62,5 % en attendant les vraies données.
- Entre les deux gris, le changement de ton suffit : seul le bord extérieur des nuages a un trait. Une bande étroite de gris léger autour d'un ciel couvert reste sans motif.

- [voulu] Peu de motifs identiques : ils sont bien espacés dans une grande zone, et chaque zone en a au moins un, même une petite poche, en réduit si la place manque.
- Un motif ne touche pas les bords à l'arrêt et évite les noms de villes. Une poche de quelques pixels, où il serait illisible, reste sans motif.
- Vue satellite : éventuelle, plus tard, hors du prototype.

## 2. Gestes

| Geste | Zone | Effet | Statut |
|---|---|---|---|
| Glisser à l'horizontale | centre | déplacer la frise du temps, vers la gauche pour aller vers le futur, au pas le plus fin disponible ; cran et vibration à « maintenant » | voulu |
| Glisser à la verticale | centre | zoomer sur le point central | voulu |
| Deux doigts | carte | déplacer et zoomer | voulu |
| Tap | centre | afficher nom du lieu, date et heure visualisées | voulu |
| Double tap | centre | revenir au cadrage sauvegardé du lieu et à « maintenant » | voulu |
| Swipe horizontal | centre | lieu suivant (vers la gauche) ou précédent, en boucle : après le dernier vient le premier | voulu |
| Swipe vers le haut | centre | ouvrir l'ajout de lieu | voulu |
| Tap | pin d'un autre lieu | passer à ce lieu | voulu |
| Tap | pin du lieu courant | le replacer au centre, au zoom actuel | voulu |
| Appui long | centre | sauvegarder position et zoom, sans déplacer le point du lieu | voulu |

- [voulu] Chaque lieu sauvegardé a un pin, à sa position réelle. Pour atteindre un lieu hors de l'écran : swipe, dézoom ou déplacement de la carte.
- [voulu] Un swipe se distingue d'un glissement par sa vitesse.
- [proposé] C'est un swipe si le geste dure moins de 0,5 s et que le doigt se lève en pleine vitesse. Vers le bas il n'y a pas de swipe : on zoome.
- [proposé] Vers le bas on agrandit, comme le zoom à un doigt de Google Maps.
- [proposé] L'axe se choisit au début du glissement et ne change plus : une diagonale ne fait jamais les deux.
- [proposé] Des pins superposés : le plus proche du doigt s'ouvre, puis chaque toucher passe au suivant.
- [proposé] Toucher le pin du lieu courant déjà au centre affiche les infos, comme un tap ordinaire.
- Provisoire : « Ajouter un lieu » est aussi dans le panneau de réglages du prototype.

Plus tard, à revoir :

- Pins des lieux hors de l'écran accrochés au bord, du côté où ils se trouvent.
- Ajout de lieu par un petit « + », affiché avec le nom du lieu après un tap.
- Textes et éléments d'interface mieux intégrés : icônes simples, allumées ou éteintes, pour les nuages et la pluie ; texte élégant, sans boîte.
- Cercle de défilement du temps en filigrane, affiché quand on se déplace dans le temps, avec une granularité lisible, par la taille des blocs par exemple.
- Gestes montrés une seule fois, au premier lancement.

Écarté : pluie et nuages visibles seulement après un tap.

Contrainte : le tap simple attend l'expiration du délai de double tap.

## 3. Sauvegarde du cadrage [voulu]

1. L'appui long, reconnu après 0,5 s, démarre un minuteur de 1 s ; une lueur monte sur les bords de l'écran.
2. À la fin du minuteur, la lueur est à son maximum et le cadrage est sauvegardé.
3. Courte pause, puis deux scintillements brefs confirment la sauvegarde.

Relâcher avant la fin annule [proposé].

## 4. Ajout d'un lieu [voulu]

- Formulaire intégré à la carte, simple et élégant.
- Pin fixe au centre, la carte bouge dessous ; ou barre de recherche par nom.
- Le lieu ajouté va en fin de liste et s'ouvre aussitôt.
- Annuler ramène au lieu d'où l'on vient, dans son état par défaut. L'état non sauvegardé peut être perdu.
- Le panneau d'ajout liste aussi les lieux enregistrés et permet de les supprimer.

## 5. Données

France métropolitaine d'abord, via un service auto-hébergé.

Étude du 27 décembre 2026, avec tests, chiffres et images : [docs/etude-donnees.md](docs/etude-donnees.md).

| Période | Source | Pas | Résolution |
|---|---|---|---|
| Passé | mosaïque radar Météo-France, archivée par le service | 5 min | 500 m |
| 0 à 3 h | PIAF lame d'eau | 5 min | 1 km |
| 3 à 5 h environ | AROME-PI (6 h moins son délai) | 15 min | ~1,3 km |
| 5 h à 2 j | AROME | 1 h | ~1,3 à 2,5 km |
| 2 à 4 j | ARPEGE Europe | 1 h | ~11 km |

- Nuages : modèles ci-dessus, AROME-PI compris. EUMETView ne sert que pour le passé.
- [voulu] 24 h de passé. L'API radar ne donne que la dernière image : le service l'archive. D'anciennes prévisions PIAF, gardées quatre jours, comblent un trou.
- La clé Météo-France, gratuite, reste sur le serveur.
- Au-delà de 4 jours ou hors d'Europe : Open-Meteo, plus tard.

Décisions de Noé, 27 décembre 2026 :

- [voulu] Service maison plutôt que LibreWXR, qui n'a ni le radar 500 m ni PIAF.
- [voulu] Radar et PIAF chez Météo-France ; AROME-PI, AROME et ARPEGE dans les fichiers ouverts d'Open-Meteo.
- Seuils de pluie et de nuages : voir §1. Le gris dense suit le nombre de couches : au seuil de 62,5 %, 84 % de la carte serait en gris dense.
- [voulu] App personnelle pour le moment, fond de carte OpenFreeMap. À revoir si elle est publiée.
- [voulu] À l'étape 3, limiter et optimiser les appels aux API : seul le service appelle Météo-France, rien n'est demandé deux fois, et on reste loin des quotas (850 requêtes par 5 min pour le radar, 100 par minute pour les autres). Radar toutes les 5 min ; PIAF seulement quand l'app est ouverte, une prévision par quart d'heure au plus. Détail dans l'étude.

Service, plan validé par Noé le 27 décembre 2026 :

- [voulu] Il tourne sur le VPS de Noé et se gère avec son outil [nginx-site](https://github.com/Rakjlou/nginx-site) : `install`, `update`, `start`, `stop`, `status`, `logs`. L'outil fournit l'utilisateur système, nginx, le HTTPS et systemd ; pas de Docker. Le dépôt porte à sa racine `nginx-site.json`, et le script d'installation prépare Python et les dépendances avec [uv](https://docs.astral.sh/uv/). Données et environnement Python restent hors du dépôt cloné ; mot de passe et clé vont dans `config/.env`.
- VPS partagé avec d'autres apps : 1 cœur, 1,5 Go de mémoire dont environ 900 Mo libres, sans swap, 5,7 Go de disque libre. Le service reste sous 500 Mo, plafond fixé dans son unité systemd : une seule image se calcule à la fois.
- [voulu] Accès réservé : un mot de passe, saisi une fois sur le téléphone. Sans lui, le service refuse tout et n'appelle personne. Ni le mot de passe ni la clé ne figurent dans le dépôt ou la page publique.
- [voulu] Par instant, deux images WebP sans perte de toute la France, en projection Mercator : la pluie (environ 840 m, 32 niveaux) et les nuages (environ 1,7 km, 16 niveaux : couverture totale et deuxième couche la plus couverte). Elles portent des valeurs : l'app choisit seuils et couleurs.
- [voulu] À l'ouverture, l'app charge l'instant présent, puis 30 min de chaque côté ; le reste, à la demande.
- Les fichiers d'Open-Meteo se lisent par blocs de 256 Ko, sans les télécharger en entier.

Délais mesurés : radar 2 min, PIAF 9 min, AROME-PI 33 min.

Sources :
- https://portail-api.meteofrance.fr/ (y compris le descriptif PIAF)
- https://donneespubliques.meteofrance.fr/client/document/descriptiftechnique_radar_donneespubliques_v1-2_20250318_404.pdf
- https://open-meteo.com/en/docs/meteofrance-api
- https://github.com/JoshuaKimsey/LibreWXR (serveur radar auto-hébergé, comparé dans l'étude)

## 6. Étapes

1. **Prototype web, fausses données.** Tous les gestes, la lueur, l'ajout de lieu. Fini quand Noé l'a essayé sur son téléphone et a tranché les points [proposé].
2. **Étude des données.** Répondre à la liste du §5 avec de vraies requêtes ; comparer LibreWXR à un service maison.
3. **Service.** Récupère, archive et sert les images de pluie et de nuages par instant. Fini quand le prototype montre la vraie météo sur le téléphone de Noé. Tâches :
   1. radar et format des images ;
   2. modèles : pluie et nuages ;
   3. PIAF à la demande ;
   4. rythme et archive de 24 h ;
   5. accès réservé ;
   6. installation sur le VPS avec nginx-site ;
   7. vraie météo dans le prototype.
4. **App Android.** Gestes validés à l'étape 1, données de l'étape 3.
5. **Plus tard.** Widget d'écran d'accueil qui montre la carte et ouvre l'app. Android n'y autorise que le toucher et le défilement vertical.
