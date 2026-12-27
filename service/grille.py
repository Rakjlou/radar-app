"""Grille commune de toute la France et format des images servies à l'app (SPEC.md §5)."""
import numpy as np
from PIL import Image

# Emprise en pixels de la grille Web Mercator mondiale (tuiles de 256 px) au zoom 6, bords bas et
# droit exclus : lon -6 à 10, lat 41 à 51,5, arrondie vers l'extérieur. Doublée au zoom 7, elle
# couvre exactement la même zone.
GAUCHE, DROITE, HAUT, BAS = 7918, 8648, 5448, 6143

# Ce pas place les seuils 0,2 / 2,5 / 10 mm/h juste au-dessus d'une limite de niveau : 3|4, 9|10, 16|17.
# Une valeur égale au seuil est donc comptée : 0,2 pile est fréquent dans les modèles, arrondis à 0,1 mm.
PAS_PLUIE = 0.15
NIVEAU_MAX = 31


def lon_lat(zoom):
    """Longitudes des colonnes et latitudes des lignes, au centre des pixels."""
    echelle = 2 ** (zoom - 6)
    monde = 256 * 2**zoom
    x = (np.arange(GAUCHE * echelle, DROITE * echelle) + 0.5) / monde
    y = (np.arange(HAUT * echelle, BAS * echelle) + 0.5) / monde
    return x * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y))))


def coder_pluie(pluie_mm_h):
    return np.minimum(np.round(pluie_mm_h**0.4 / PAS_PLUIE), NIVEAU_MAX).astype(np.uint8)


def coder_nuages(couches):
    """Rouge : couverture totale ; vert : deuxième couche la plus couverte. Parts de 0 à 1, 30 % entre 4 et 5."""
    totale = 1 - np.prod(1 - np.stack(couches), axis=0)
    deuxieme = np.sort(couches, axis=0)[-2]
    parts = np.stack([totale, deuxieme, np.zeros_like(totale)], axis=-1)
    # np.round mettrait 30 % pile (4,5) au niveau 4.
    return np.floor(parts * 15 + 0.5).astype(np.uint8)


def ecrire_image(chemin, niveaux):
    Image.fromarray(niveaux).save(chemin, "WEBP", lossless=True)


def lire_image(chemin):
    # Image de pluie seulement. WebP n'a pas de niveaux de gris : les trois canaux portent la même valeur.
    return np.asarray(Image.open(chemin))[:, :, 0]
