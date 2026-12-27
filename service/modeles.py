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


def lire(fichier, nom, zoom):
    """Valeurs de la zone utile, puis lignes et colonnes de la grille commune dans ces valeurs."""
    variable = fichier.get_child_by_name(nom)
    # Les bords de l'emprise passent par le centre des points ; la première ligne est au sud.
    emprise = re.search(r"BBOX\[(.+?)\]", fichier.get_child_by_name("crs_wkt").read_scalar())[1]
    sud, ouest, nord, est = map(float, emprise.split(","))
    lon, lat = grille.lon_lat(zoom)
    lignes = (lat - sud) / (nord - sud) * (variable.shape[0] - 1)
    colonnes = (lon - ouest) / (est - ouest) * (variable.shape[1] - 1)

    # Le point suivant sert à interpoler.
    bas, gauche = int(lignes.min()), int(colonnes.min())
    valeurs = variable[bas : int(lignes.max()) + 2, gauche : int(colonnes.max()) + 2]
    return valeurs, lignes - bas, colonnes - gauche


def telecharger(source, passage, instant):
    """Champs bruts, la pluie puis les couches de nuages, et octets reçus. Le calcul est dans `convertir`."""
    _, modeles = SOURCES[source]
    champs, octets = [], 0
    for modele, couches in modeles.items():
        distant = FichierDistant(f"{ADRESSE}/{modele}/{passage:%Y/%m/%d/%H%MZ}/{instant:%Y-%m-%dT%H%M}.om")
        fichier = OmFileReader.from_fsspec(distant, "")
        if not champs:
            champs.append(lire(fichier, "precipitation", 7))
        champs += [lire(fichier, couche, 6) for couche in couches]
        octets += sum(map(len, distant.blocs.values()))
    return champs, octets


def reechantillonner(valeurs, lignes, colonnes):
    return map_coordinates(valeurs, np.meshgrid(lignes, colonnes, indexing="ij"), order=1)


def convertir(source, champs):
    """Niveaux de pluie et de nuages sur la grille."""
    pas_par_heure, _ = SOURCES[source]
    pluie, *couches = [reechantillonner(*champ) for champ in champs]
    return grille.coder_pluie(pluie * pas_par_heure), grille.coder_nuages([couche / 100 for couche in couches])
