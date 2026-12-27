# Étude des données météo (étape 2)

Requêtes du 27 décembre 2026, d'abord sans compte, puis avec la clé Météo-France de Noé. **Testé** : requête ou fichier réel ouvert par nous. **Lu** : documentation ou mesures publiées par d'autres.

## Recommandation

Un petit service maison, **retenu par Noé**, avec deux sources :

1. **Météo-France, avec une clé gratuite gardée sur le serveur** : radar 500 m pour le passé, PIAF pour les 3 heures à venir.
2. **Les fichiers ouverts d'Open-Meteo, sans clé** : AROME-PI, AROME et ARPEGE, pour la pluie au-delà de 3 h et pour les nuages. En secours, les mêmes modèles chez Météo-France.

Pourquoi :

- PIAF part du radar et glisse vers le modèle. Sans lui, la pluie saute à « maintenant » (voir [Raccord](#raccord-entre-radar-et-prévision)).
- LibreWXR ne prend ni le radar 500 m ni PIAF, et ne sert pas de prévision de nuages.
- L'API radar ne donne que la dernière image : le service doit l'archiver. PIAF garde quatre jours d'anciennes prévisions : de quoi combler un trou, ou remplir le passé au premier démarrage.

## Décisions de Noé, 27 décembre 2026

- Service maison.
- Seuils de pluie : 0,2 / 2,5 / 10 mm/h.
- Nuages : deux densités de gris, à l'essai dans le prototype.
- 24 h de passé conservées.
- App personnelle pour le moment : OpenFreeMap reste le fond de carte.
- À l'étape 3, limiter et optimiser les appels aux API (voir [Appels](#appels-à-prévoir-à-létape-3)).

## Réponses

### PIAF

| | | |
|---|---|---|
| Servi par l'API | oui, `api.meteofrance.fr/pro/piaf/1.0`, WCS et WMS, gratuit | testé avec la clé |
| Format | GRIB2, grille de 0,01° (~1 km), 1651 × 1051 points, mm par 5 min | testé sur un fichier réel |
| Pas et horizon | toutes les 5 min, de +5 à +180 min | lu, « Descriptif PIAF » sur le [portail](https://portail-api.meteofrance.fr/) |
| Nouvelle prévision | toutes les 5 min, prête 9,0 à 9,4 min après | testé, 4 relevés |
| Taille | 3,5 Mo par échéance | testé |

**Combler le passé.** Le 27 décembre à 5 h UTC, toutes les prévisions depuis le 23 à 0 h étaient disponibles, sans trou. L'échéance +5 min d'une ancienne prévision ressemble assez au radar pour le remplacer : 70 % de recouvrement des zones de pluie, 13 % de surface en trop (cinq instants). Elle est moins juste sur les pluies fortes. À utiliser seulement là où le radar manque : 24 h demandent 288 requêtes et 1 Go.

Une seule échéance par requête, et pas de compression à l'envoi (testé). L'API répond parfois « endpoint SUSPENDED » : réessayer après quelques secondes suffit.

### Radar observé

| | | |
|---|---|---|
| Résolution et pas | 500 m (HDF5) ou 1 km (BUFR), toutes les 5 min | testé sur un fichier réel, 3472 × 3472 points |
| Taille | 1,7 à 2,1 Mo par image en 500 m, soit 0,5 à 0,6 Go par jour ; 0,5 Mo en 1 km | testé |
| Délai | 2,1 à 2,2 min après la fin des 5 min mesurées | testé, 4 relevés |
| Historique | aucun : seule la dernière image est servie | lu et constaté |

L'API « Paquet radar » regroupe les trois dernières images de chaque quart d'heure : utile pour rattraper une image manquée. Une image compressée pèse entre 13 et 335 Ko selon la pluie (lu).

Sans compte, il existe le composite européen **OPERA** : 2 km, un taux de pluie toutes les 15 min, environ 12 min de délai, 24 h d'archive (testé). Le stockage principal était vide ce jour-là, sa copie de secours fonctionnait. Le 26 décembre à 15 h UTC, tous les radars britanniques en ont disparu.

### Quotas et volumes

| API | Quota (lu sur le portail et data.gouv.fr) |
|---|---|
| Radar | 850 requêtes par 5 min |
| PIAF, AROME-PI, AROME, ARPEGE, paquets | 100 par minute et par API |

Le portail nomme certains quotas « 50PerMin », mais leur définition indique bien 100 par minute.

| Volume pour toute la France | Par jour |
|---|---|
| Radar 500 m | 0,6 Go |
| PIAF, les 36 échéances toutes les 15 min | 12 Go |
| PIAF, les 36 échéances toutes les 5 min | 36 Go |
| AROME-PI chez Open-Meteo, fichiers entiers | 6 Go |
| AROME 0,01° chez Open-Meteo, fichiers entiers | 8,5 Go |
| ARPEGE Europe chez Open-Meteo, fichiers entiers | 8 Go |

Calculs faits à partir de tailles mesurées. Le format d'Open-Meteo permet de ne lire que les variables utiles, donc moins ; le gain n'est pas mesuré. Les quotas ne gênent pas. Le trafic de PIAF compte : commencer par une prévision tous les quarts d'heure.

### Modèles et nébulosité

| Modèle | Pas | Horizon | Mise à jour | Prêt après |
|---|---|---|---|---|
| AROME-PI | 15 min | 6 h | 1 h | 33 min |
| AROME | 1 h | 51 h | 3 h | 2 h 51 |
| ARPEGE Europe | 1 h | 102 h (114 h à 12 h UTC) | 6 h | 3 h 37 |

Délais testés sur un passage de chaque modèle chez Open-Meteo.

- **AROME-PI contient bien les nuages** (testé) : bas à 0,01°, moyens et hauts à 0,025°. Le total n'y est pas : il se calcule, par exemple avec 1 − (1 − bas)(1 − moyens)(1 − hauts).
- AROME 0,025° et ARPEGE donnent aussi le total (testé).
- À cause du délai, AROME-PI ne couvre en pratique que jusqu'à 4 h 30 à 5 h 30. AROME prend la suite.
- EUMETView répond sans compte (testé) : image satellite toutes les 10 min, masque de nuages toutes les 15 min, environ 20 à 30 min de retard. Il ne sert que pour le passé. Pour éviter un saut à « maintenant », mieux vaut archiver les nuages d'AROME-PI.

### Raccord entre radar et prévision

![Radar puis modèle, 26 décembre 2026](etude-donnees/raccord.png)

En haut, ce que le radar OPERA a vu. En bas, ce que l'app montrerait en passant directement du radar à AROME-PI : à +15 min, la pluie change de place et de forme.

Mesuré sur la France, toutes les 2 h du 26 décembre 12 h au 27 décembre 2 h UTC, seuil 0,2 mm/h :

- à « maintenant », les zones de pluie du radar et du modèle ne se recouvrent qu'à 21 % ;
- le modèle couvre environ trois fois plus de surface (6,0 % contre 2,0 %).

Un seul épisode, assez faible : l'ordre de grandeur compte, pas la décimale. OPERA donne une valeur instantanée, le modèle un cumul sur 15 min.

PIAF évite ce saut : il extrapole le radar, puis passe au modèle, en général entre 45 min et 1 h 30 (lu, descriptif PIAF).

![Radar et PIAF](etude-donnees/raccord-piaf.png)

À 6 h 20 (Paris), la prévision PIAF disponible date de 6 h 10. Comparée au radar de 6 h 30, au seuil de 0,2 mm/h :

| Comparé au radar de 6 h 30 | Recouvrement |
|---|---|
| le radar lui-même, 10 min plus tôt | 57 % |
| PIAF | 53 % |
| AROME-PI | 28 % |

Passer du radar à PIAF change donc à peine plus l'image que 10 min de pluie réelle. PIAF perd ensuite en précision : sur cinq instants de la matinée, 44 % à 30 min et 27 % à 1 h.

**À 3 h, de PIAF à AROME-PI**

![PIAF puis AROME-PI](etude-donnees/raccord-3h.png)

Le raccord ne se voit pas : au même instant, les deux se recouvrent à 78 % en moyenne (six cas, sur l'image 81 %). C'est plus que deux images d'AROME-PI espacées de 15 min, à 50 %. Il faut pour cela prendre le même passage d'AROME-PI que PIAF, le dernier disponible. Avec le passage précédent, on tombe à 48 %.

D'AROME-PI à AROME, vers 5 h, le recouvrement est de 46 et 62 % sur deux cas : un changement visible, mais loin de « maintenant ».

### Seuils

**Pluie**

![Seuils actuels et proposés](etude-donnees/seuils.png)

| Niveau | Avant | Retenu | Appui |
|---|---|---|---|
| faible | 0,2 | 0,2 | le radar compte par pas de 0,12 mm/h : 0,2 écarte la plus petite valeur, souvent du bruit |
| modérée | 1 | 2,5 | [guide de l'OMM](https://old.wmo.int/extranet/pages/prog/www/IMOP/publications/CIMO-Guide/Prelim_2018_ed/8_I_14_en_MR_clean.pdf) |
| forte | 3 | 10 | même guide |

Sur l'image radar du 30 septembre, la part « forte » passe de 10 à 4 % de la surface pluvieuse, et l'orage du Languedoc montre enfin son cœur. Dans AROME-PI, du 20 au 27 décembre, 10 mm/h n'apparaît que sur 0,05 % de la carte : le violet deviendra rare en hiver.

**Nuages**

![Nuages le 26 décembre 2026](etude-donnees/nuages.png)

Du 20 au 27 décembre, dans AROME-PI, les nuages couvrent en moyenne 88 % de la carte au seuil de 30 %, 86 % à 50 % et 84 % à 62,5 %. Le seuil ne change presque rien : les nuages du modèle sont le plus souvent présents ou absents. Le mois de décembre est défavorable : refaire la mesure en été.

**Entre les deux gris**, un second seuil de couverture ne servirait donc à rien : 79 % de la carte dépasse déjà 95 %. Le nombre de couches sépare mieux. Le prototype utilise 62,5 % pour l'essai, avec de fausses données : sur les vraies, presque tout serait gris dense. Règle retenue par Noé pour les vraies données :

| Aplat | Règle | Part de la carte, 20 au 27 décembre |
|---|---|---|
| aucun | couverture totale sous 30 % | 12 % |
| gris clair | 30 % ou plus | 35 % |
| gris dense | au moins deux couches, parmi basse, moyenne et haute, à 30 % chacune | 53 % |

AROME-PI, AROME et ARPEGE donnent tous ces trois couches.

### Fond de carte

OpenFreeMap (lu) : gratuit, sans clé ni limite de vues, usage commercial admis selon son site. Le service est fourni en l'état et peut s'arrêter sans préavis ([conditions](https://openfreemap.org/tos/)).

- **App personnelle** : il convient tel quel.
- **App publiée** : héberger notre copie. OpenFreeMap entier demande 200 Go de disque. Un extrait de la France au format PMTiles, produit avec l'outil de [Protomaps](https://docs.protomaps.com/guide/getting-started), se sert comme un simple fichier. Il faudrait alors adapter le style de la carte ; taille non mesurée.

L'adresse du fond de carte doit rester un réglage de l'app, pour pouvoir changer sans la refaire.

### LibreWXR ou service maison

Lu dans le code et la documentation de [LibreWXR](https://github.com/JoshuaKimsey/LibreWXR), non installé.

| | LibreWXR 1.2.0 | Service maison |
|---|---|---|
| Radar en France | OPERA, 1 à 2 km | Météo-France, 500 m |
| Pas | 10 min | 5 min |
| Passé | 2 h par défaut, réglable | selon notre archive |
| Prévision de pluie | 60 min, expérimentale | 3 h (PIAF), puis 4 jours |
| Nuages | satellite, une image par heure | modèles, passé et futur |
| Sortie | tuiles d'images, dont une version en niveaux de gris | valeurs, pour dessiner les aplats « Motif » |
| Licence | AGPL-3.0 | la nôtre |
| Activité | très actif, presque un seul auteur | à notre charge |
| Installation | simple (Docker), 9 à 10 Go de mémoire avec toutes les régions, moins pour l'Europe seule | à écrire |

L'AGPL oblige à publier nos modifications du serveur si d'autres l'utilisent.

Projets proches :

- [meteofrance-radar-ha](https://github.com/fabienvauchelles/meteofrance-radar-ha) fait presque notre enchaînement : radar, PIAF, AROME-PI, AROME. Très bonne référence technique. Sa licence (FSL-1.1-MIT) interdit d'en faire un produit commercial concurrent : s'en inspirer, sans copier.
- **Open-Meteo** sert tous les modèles français, avec environ 8 jours d'archive constatés, mais **ni le radar ni PIAF**. Son API gratuite est réservée au non commercial ; ses fichiers ouverts sont en CC BY 4.0. Son composant de carte pour MapLibre se dit encore en construction.

### Licences et mentions

| Source | Licence | Mention |
|---|---|---|
| Météo-France | Licence Ouverte 2.0 | « Source : Météo-France », avec la date des données |
| Open-Meteo | CC BY 4.0 | lien « Weather data by Open-Meteo.com », et Météo-France |
| OPERA, si utilisé | CC BY 4.0 | EUMETNET OPERA |
| EUMETSAT, si utilisé | CC BY 4.0 pour les données « Core » (images horaires ; à confirmer pour le pas de 10 min) | « Contains modified EUMETSAT Meteosat data 2026 » |
| Fond de carte | données ODbL | OpenFreeMap © OpenMapTiles, données OpenStreetMap |

Toutes admettent un usage commercial avec mention. Un petit « i » dans un coin de la carte suffirait à les regrouper. Le prototype le fait déjà pour le fond de carte.

## Appels à prévoir à l'étape 3

Principe : le service appelle Météo-France, l'app n'appelle que le service. Le nombre d'appels ne dépend donc pas de l'usage de l'app.

| Source | Quand | Par jour |
|---|---|---|
| Radar 500 m | une image toutes les 5 min, demandée 2 min 15 après l'heure de mesure | 288 images, 0,5 à 0,6 Go |
| PIAF | seulement quand l'app est ouverte, une prévision par quart d'heure au plus | 36 requêtes et 125 Mo par prévision |
| AROME-PI | une fois par heure, 35 min après l'heure | variables utiles seulement |
| AROME, ARPEGE | une fois par passage | variables utiles seulement |

- **PIAF à la demande** est la plus grosse économie : 125 Mo par prévision consultée, au lieu de 12 Go par jour en continu. En contrepartie, la première ouverture attend quelques secondes les échéances proches.
- L'API radar donne l'heure de la dernière image dans une réponse de 1 Ko : la vérifier avant de télécharger.
- Requêtes l'une après l'autre, nouvel essai espacé en cas d'erreur, rien de demandé deux fois.
- À ce rythme, on reste très loin des quotas : quelques requêtes par minute pour 100 autorisées.

## Clé Météo-France

- Elle vit sur le serveur, dans une variable d'environnement, jamais dans l'app ni dans le dépôt.
- Elle passe dans l'en-tête `apikey`. Un nouvel abonnement demande une nouvelle clé, et sa durée est d'environ un an (lu).
