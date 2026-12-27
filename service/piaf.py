"""Prévision de pluie PIAF de Météo-France (1 km, 5 min, 3 h), chargée quand l'app s'ouvre."""
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError

import eccodes
import numpy as np
from scipy.ndimage import map_coordinates

import archive
import grille
import radar

journal = logging.getLogger("piaf")

ADRESSE = (
    "https://api.meteofrance.fr/pro/piaf/1.0/wcs/MF-NWP-HIGHRES-PIAF-001-FRANCE-WCS/GetCoverage"
    "?service=WCS&version=2.0.1&format=application%2Fwmo-grib"
    "&coverageid=TOTAL_PRECIPITATION_RATE__GROUND_OR_WATER_SURFACE___{:%Y-%m-%dT%H.%M.%SZ}_PT5M"
    "&subset=time({:%Y-%m-%dT%H:%M:%SZ})"
)
PAS = timedelta(minutes=5)
ECHEANCES = 36
# Une prévision est prête 9,0 à 9,4 min après son heure.
DELAI = timedelta(minutes=9)
QUART_D_HEURE = timedelta(minutes=15)
# Prévisions essayées, de la plus récente à la plus ancienne, avant de renoncer.
RECULS = 6
ESSAIS, ATTENTE = 4, 4  # secondes

CHARGEMENT = threading.Lock()


def maintenant():
    return datetime.now(timezone.utc)


def telecharger(passage, instant):
    for essai in range(ESSAIS):
        try:
            return radar.demander(ADRESSE.format(passage, instant))
        except HTTPError as erreur:
            # L'API se dit parfois suspendue pendant quelques secondes.
            if b"SUSPENDED" not in erreur.read() or essai == ESSAIS - 1:
                raise
            time.sleep(ATTENTE)


def convertir(octets):
    """Instant de l'image et niveaux de pluie sur la grille, à partir du fichier GRIB2."""
    message = eccodes.codes_new_from_message(octets)
    jour, heure, nord, ouest, pas, hauteur, largeur = (
        eccodes.codes_get(message, cle)
        for cle in (
            "validityDate",
            "validityTime",
            "latitudeOfFirstGridPointInDegrees",
            "longitudeOfFirstGridPointInDegrees",
            "iDirectionIncrementInDegrees",
            "Nj",
            "Ni",
        )
    )
    # Cumul des 5 min qui finissent à cet instant, en mm malgré l'unité « kg m-2 s-1 » du fichier.
    # Aucune valeur manquante : le fichier n'a pas de masque.
    pluie = eccodes.codes_get_values(message).reshape(hauteur, largeur) * 12
    eccodes.codes_release(message)

    lon, lat = grille.lon_lat(7)
    lignes = (nord - lat) / pas
    # Le fichier compte les longitudes de 0 à 360 : -6 y vaut 354.
    colonnes = (lon + 360 - ouest) / pas
    # La grille dépasse d'un pixel au plus : « nearest » y prolonge le bord au lieu d'y mettre 0.
    pluie = map_coordinates(pluie, np.meshgrid(lignes, colonnes, indexing="ij"), order=1, mode="nearest")
    instant = datetime.strptime(f"{jour}{heure:04}", "%Y%m%d%H%M")
    return instant.replace(tzinfo=timezone.utc), grille.coder_pluie(pluie)


def convertir_et_enregistrer(dossier, passage, octets):
    instant, niveaux = convertir(octets)
    archive.enregistrer(dossier, "pluie", niveaux, instant, "piaf", passage)


def charger_echeance(dossier, passage, instant):
    octets = telecharger(passage, instant)
    archive.CONVERSION.submit(convertir_et_enregistrer, dossier, passage, octets).result()
    dates = f"passage {passage:{archive.DATE}} instant {instant:{archive.DATE}}"
    journal.info("piaf %s : %d octets", dates, len(octets))


def arrondir(date):
    """Dernier multiple de 5 min."""
    return date - timedelta(minutes=date.minute % 5, seconds=date.second, microseconds=date.microsecond)


def images(dossier):
    """(passage, instant) des images PIAF de l'archive."""
    return {(passage, instant) for instant, source, passage in archive.lister(dossier, "pluie") if source == "piaf"}


def choisir_passage(dossier, ouverture):
    """Garde la dernière prévision, ou charge la première image d'une autre, plus récente d'au moins 15 min."""
    dernier = max((passage for passage, _ in images(dossier)), default=None)
    plus_recent = arrondir(ouverture - DELAI)
    for recul in range(RECULS):
        passage = plus_recent - recul * PAS
        if dernier and passage - dernier < QUART_D_HEURE:
            return dernier
        try:
            charger_echeance(dossier, passage, arrondir(ouverture))
            return passage
        except HTTPError as erreur:
            # Pas encore prête.
            if erreur.code != 404:
                raise
    raise LookupError(f"PIAF : aucune prévision de {passage:%H:%M} à {plus_recent:%H:%M} UTC")


def charger(dossier):
    """Complète la prévision des 3 prochaines heures, les instants proches d'abord."""
    with CHARGEMENT:
        ouverture = maintenant()
        passage = choisir_passage(dossier, ouverture)
        presentes = images(dossier)
        instants = [passage + n * PAS for n in range(1, ECHEANCES + 1)]
        # À partir du dernier multiple de 5 min : le radar met encore 2 min à le livrer.
        manquants = [i for i in instants if i >= arrondir(ouverture) and (passage, i) not in presentes]
        with ThreadPoolExecutor(4) as fils:
            # Parcourir les résultats fait remonter une erreur, et annule alors les échéances en attente.
            for _ in fils.map(lambda instant: charger_echeance(dossier, passage, instant), manquants):
                pass
