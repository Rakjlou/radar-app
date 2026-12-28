"""Mosaïque radar de Météo-France (lame d'eau, 500 m, 5 min) ramenée sur la grille commune."""
import io
import json
import os
from datetime import datetime, timezone
from urllib.request import Request, urlopen

import h5py
import numpy as np
from pyproj import Proj
from scipy.ndimage import map_coordinates

import grille

ADRESSE = "https://public-api.meteofrance.fr/public/DPRadar/v1/mosaiques/METROPOLE/observations/LAME_D_EAU"


def demander(adresse):
    requete = Request(adresse, headers={"apikey": os.environ["METEOFRANCE_API_KEY"]})
    with urlopen(requete, timeout=30) as reponse:
        return reponse.read()


def dernier_instant():
    """Instant de la dernière image servie : la fin des 5 min mesurées, comme dans le fichier."""
    liens = json.loads(demander(ADRESSE))["links"]
    lien = next(lien for lien in liens if lien["href"].endswith("maille=500"))
    return datetime.fromisoformat(lien["validity_time"])


def telecharger():
    return demander(ADRESSE + "/produit?maille=500")


def convertir(octets):
    """Instant de l'image et niveaux de pluie sur la grille, à partir du fichier HDF5."""
    with h5py.File(io.BytesIO(octets)) as fichier:
        quoi = fichier["dataset1/what"].attrs
        instant = datetime.strptime((quoi["enddate"] + quoi["endtime"]).decode(), "%Y%m%d%H%M%S")
        codage = dict(fichier["dataset1/data1/what"].attrs)
        brut = fichier["dataset1/data1/data"][:]
        ou = dict(fichier["where"].attrs)

    # Sans pluie ou sans mesure : 0. Le reste, en mm par 5 min, passe en mm/h.
    pluie = brut * np.float32(codage["gain"] * 12)
    pluie[(brut == codage["undetect"]) | (brut == codage["nodata"])] = 0

    projection = Proj(ou["projdef"].decode())
    x_ouest, y_nord = projection(ou["UL_lon"], ou["UL_lat"])
    lon, lat = grille.lon_lat(7)
    niveaux = []
    # Par bandes : les coordonnées de toute la grille d'un coup feraient la pointe de mémoire du service.
    for bande in np.array_split(lat, 10):
        x, y = projection(*np.meshgrid(lon, bande))
        # UL est le coin du premier pixel, map_coordinates compte depuis son centre.
        lignes = (y_nord - y) / ou["yscale"] - 0.5
        colonnes = (x - x_ouest) / ou["xscale"] - 0.5
        niveaux.append(grille.coder_pluie(map_coordinates(pluie, [lignes, colonnes], order=1)))
    return instant.replace(tzinfo=timezone.utc), np.concatenate(niveaux)
