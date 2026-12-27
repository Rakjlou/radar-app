"""AROME-PI, AROME et ARPEGE, lus dans les fichiers ouverts d'Open-Meteo et ramenés sur la grille commune.

https://github.com/open-meteo/open-data
"""
import json
import re
from datetime import datetime
from urllib.request import Request, urlopen

import numpy as np
from omfiles import OmFileReader
from scipy.ndimage import map_coordinates

import grille

ADRESSE = "https://openmeteo.s3.amazonaws.com/data_spatial"
BLOC = 256 * 1024

# Pour chaque source : nombre de pas par heure, puis les modèles d'Open-Meteo à lire et leurs couches de nuages.
# La pluie vient toujours du premier.
SOURCES = {
    "arome-pi": (4, {
        "meteofrance_arome_france_hd_15min": ["cloud_cover_low"],
        "meteofrance_arome_france0025_15min": ["cloud_cover_mid", "cloud_cover_high"],
    }),
    "arome": (1, {
        "meteofrance_arome_france_hd": [],
        "meteofrance_arome_france0025": ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"],
    }),
    "arpege": (1, {
        "meteofrance_arpege_europe": ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"],
    }),
}


class FichierDistant:
    """Ce qu'omfiles attend d'un système de fichiers fsspec, en gardant chaque bloc lu.

    omfiles demande des centaines de morceaux de quelques octets : sans ces blocs, autant de requêtes.
    """

    def __init__(self, adresse):
        self.adresse = adresse
        self.blocs = {}

    def size(self, path):
        with urlopen(Request(self.adresse, method="HEAD"), timeout=30) as reponse:
            return int(reponse.headers["Content-Length"])

    def bloc(self, numero):
        if numero not in self.blocs:
            debut = numero * BLOC
            requete = Request(self.adresse, headers={"Range": f"bytes={debut}-{debut + BLOC - 1}"})
            with urlopen(requete, timeout=30) as reponse:
                self.blocs[numero] = reponse.read()
        return self.blocs[numero]

    def cat_file(self, path, start, end):
        premier = start // BLOC
        octets = b"".join(self.bloc(numero) for numero in range(premier, (end - 1) // BLOC + 1))
        return octets[start - premier * BLOC : end - premier * BLOC]


def ouvrir(adresse):
    return OmFileReader.from_fsspec(FichierDistant(adresse), "")


def dernier_passage(source):
    """Heure du dernier passage complet et instants qui ont une image de pluie."""
    _, modeles = SOURCES[source]
    descriptions = []
    for modele in modeles:
        with urlopen(f"{ADRESSE}/{modele}/latest.json", timeout=30) as reponse:
            descriptions.append(json.load(reponse))
    # Deux modèles d'une même source ne finissent pas ensemble : le plus en retard décide.
    description = min(descriptions, key=lambda d: d["reference_time"])
    instants = [datetime.fromisoformat(instant) for instant in description["valid_times"]]
    # La pluie est un cumul sur la période écoulée : la première échéance n'en a pas.
    return datetime.fromisoformat(description["reference_time"]), instants[1:]


def reechantillonner(fichier, nom, zoom):
    variable = fichier.get_child_by_name(nom)
    # Les bords de l'emprise passent par le centre des points ; la première ligne est au sud.
    emprise = re.search(r"BBOX\[(.+?)\]", fichier.get_child_by_name("crs_wkt").read_scalar())[1]
    sud, ouest, nord, est = map(float, emprise.split(","))
    lon, lat = grille.lon_lat(zoom)
    lignes = (lat - sud) / (nord - sud) * (variable.shape[0] - 1)
    colonnes = (lon - ouest) / (est - ouest) * (variable.shape[1] - 1)

    # Seulement la zone utile, avec le point suivant pour interpoler.
    bas, gauche = int(lignes.min()), int(colonnes.min())
    valeurs = variable[bas : int(lignes.max()) + 2, gauche : int(colonnes.max()) + 2]
    return map_coordinates(valeurs, np.meshgrid(lignes - bas, colonnes - gauche, indexing="ij"), order=1)


def convertir(source, passage, instant):
    """Niveaux de pluie et de nuages sur la grille, pour un instant d'un passage."""
    pas_par_heure, modeles = SOURCES[source]
    fichiers = {
        modele: ouvrir(f"{ADRESSE}/{modele}/{passage:%Y/%m/%d/%H%MZ}/{instant:%Y-%m-%dT%H%M}.om")
        for modele in modeles
    }
    pluie = reechantillonner(next(iter(fichiers.values())), "precipitation", 7) * pas_par_heure
    couches = [reechantillonner(fichiers[modele], nom, 6) / 100 for modele, noms in modeles.items() for nom in noms]
    return grille.coder_pluie(pluie), grille.coder_nuages(couches)
