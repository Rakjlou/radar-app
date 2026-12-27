# Radar météo gestuel : spécification

App Android plein écran : une carte, la pluie, les nuages. Presque aucun texte, tout aux gestes.
Référence fonctionnelle : meteoetradar.com.

Statuts : **[voulu]** demandé par Noé · **[proposé]** suggestion à trancher avec lui avant de la figer.

## 1. Écran par défaut

- [voulu] Uniquement la carte du lieu courant, avec pluie et nuages.
- [voulu] À « maintenant » : aucune heure affichée.
- [voulu] Hors de « maintenant » : heure seule si même jour, date et heure sinon.
- [voulu] La ligne du temps, en bas, porte un repère à « maintenant » : on voit si l'on est avant ou après, et à quelle distance.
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
| Nuages | aplat gris, nuages | aplat plus dense, nuages avec un à trois traits de pluie |

- [voulu] Peu de motifs identiques : ils sont bien espacés dans une grande zone, et chaque zone en a au moins un, même une petite poche, en réduit si la place manque.
- Un motif ne touche pas les bords à l'arrêt et évite les noms de villes. Une poche de quelques pixels, où il serait illisible, reste sans motif.
- Vue satellite : éventuelle, plus tard, hors du prototype.

## 2. Gestes

| Geste | Zone | Effet | Statut |
|---|---|---|---|
| Glisser, sans toucher d'abord | bas, au centre | se déplacer dans le temps, au pas le plus fin disponible ; cran et vibration à « maintenant » | voulu |
| Deux doigts | carte | déplacer et zoomer | voulu |
| Tap | centre | afficher nom du lieu, date et heure visualisées | voulu |
| Double tap | centre | revenir au cadrage sauvegardé du lieu et à « maintenant » | voulu |
| Swipe horizontal | centre | lieu précédent / suivant, en boucle : après le dernier vient le premier | voulu |
| Swipe vers le haut | centre | ouvrir l'ajout de lieu | voulu |
| Appui long | centre | sauvegarder position et zoom, sans déplacer le point du lieu | voulu |

Plus tard, à revoir :

- Hauteur de la zone temps, par rapport au geste système Android. Noé a des idées pour le défilement du temps.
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
- [voulu] Seuils de pluie 0,2 / 2,5 / 10 mm/h.
- [voulu] Nuages en deux densités de gris, à essayer dans le prototype. [proposé] Clair dès 30 % de couverture, dense quand deux couches de nuages se superposent.
- [voulu] App personnelle pour le moment, fond de carte OpenFreeMap. À revoir si elle est publiée.
- [voulu] À l'étape 3, limiter et optimiser les appels aux API : seul le service appelle Météo-France, rien n'est demandé deux fois, et on reste loin des quotas (850 requêtes par 5 min pour le radar, 100 par minute pour les autres). [proposé] Radar toutes les 5 min, PIAF seulement quand l'app est ouverte. Détail dans l'étude.

Délais mesurés : radar 2 min, PIAF 9 min, AROME-PI 33 min.

Sources :
- https://portail-api.meteofrance.fr/ (y compris le descriptif PIAF)
- https://donneespubliques.meteofrance.fr/client/document/descriptiftechnique_radar_donneespubliques_v1-2_20250318_404.pdf
- https://open-meteo.com/en/docs/meteofrance-api
- https://github.com/JoshuaKimsey/LibreWXR (serveur radar auto-hébergé, comparé dans l'étude)

## 6. Étapes

1. **Prototype web, fausses données.** Tous les gestes, la lueur, l'ajout de lieu. Fini quand Noé l'a essayé sur son téléphone et a tranché les points [proposé].
2. **Étude des données.** Répondre à la liste du §5 avec de vraies requêtes ; comparer LibreWXR à un service maison.
3. **Service.** Récupère, archive et sert les images de pluie et de nuages par instant.
4. **App Android.** Gestes validés à l'étape 1, données de l'étape 3.
5. **Plus tard.** Widget d'écran d'accueil qui montre la carte et ouvre l'app. Android n'y autorise que le toucher et le défilement vertical.
