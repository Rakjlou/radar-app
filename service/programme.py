"""Rythme du service : charge chaque source à son heure, comble les 24 h passées et supprime le reste.

uv run python programme.py DOSSIER
"""
import logging
import sys
import threading
import time
from datetime import timedelta
from functools import partial
from pathlib import Path
from urllib.error import HTTPError

import archive
import modeles
import piaf
import radar

journal = logging.getLogger("programme")

HEURE, MINUTE, SECONDE = timedelta(hours=1), timedelta(minutes=1), timedelta(seconds=1)
QUART_D_HEURE = 15 * MINUTE

DELAI_RADAR = 2.25 * MINUTE
# Pour chaque modèle : temps entre deux passages, délai avant qu'un passage soit prêt, première échéance utile
# par rapport à maintenant. L'instant de nuages en cours a commencé il y a moins d'un quart d'heure.
RYTHMES = {
    "arome-pi": (1 * HEURE, 35 * MINUTE, -QUART_D_HEURE),
    "arome": (3 * HEURE, 175 * MINUTE, -QUART_D_HEURE),
    "arpege": (6 * HEURE, 220 * MINUTE, 45 * HEURE),
}
DERNIERE_ECHEANCE = 102 * HEURE

# 40 demandes par minute au plus, sur les 100 admises : PIAF à l'ouverture a besoin du reste.
PAUSE_PIAF = 1.5 * SECONDE
# Une image reste au moins une heure : l'app peut encore avoir l'ancienne liste.
SURSIS = 1 * HEURE

# (genre, instant) des trous sans image à la source : heure à laquelle les redemander.
refus = {}


def noter(source, passage, instant, octets):
    passage = f"{passage:{archive.DATE}}" if passage else "-"
    journal.info("%s passage %s instant %s : %d octets", source, passage, f"{instant:{archive.DATE}}", octets)


# Chaque tour ci-dessous fait ce qu'il y a à faire et renvoie l'heure du suivant.


def suivre_radar(dossier):
    attendu = piaf.arrondir(piaf.maintenant() - DELAI_RADAR)
    prochain = attendu + piaf.PAS + DELAI_RADAR
    if archive.chemin(dossier, "pluie", attendu, "radar").exists():
        return prochain
    instant = radar.dernier_instant()
    if not archive.chemin(dossier, "pluie", instant, "radar").exists():
        octets = radar.telecharger()
        instant = archive.CONVERSION.submit(enregistrer_radar, dossier, octets).result()
        noter("radar", None, instant, len(octets))
    return prochain if instant >= attendu else piaf.maintenant() + 30 * SECONDE


def enregistrer_radar(dossier, octets):
    instant, niveaux = radar.convertir(octets)
    archive.enregistrer(dossier, "pluie", niveaux, instant, "radar")
    return instant


def suivre_modele(source, dossier):
    periode, delai, debut = RYTHMES[source]
    maintenant = piaf.maintenant()
    passage, instants = modeles.dernier_passage(source)
    presentes = archive.lister(dossier, "nuages")
    for instant in instants:
        utile = maintenant + debut < instant <= maintenant + DERNIERE_ECHEANCE
        if utile and (instant, source, passage) not in presentes:
            charger_modele(dossier, source, passage, instant)
    return max(passage + periode + delai, piaf.maintenant() + 5 * MINUTE)


def charger_modele(dossier, source, passage, instant):
    champs, octets = modeles.telecharger(source, passage, instant)
    archive.CONVERSION.submit(enregistrer_modele, dossier, source, passage, instant, champs).result()
    noter(source, passage, instant, octets)


def enregistrer_modele(dossier, source, passage, instant, champs):
    # Les nuages en dernier : leur présence dit que l'image est complète.
    for genre, niveaux in zip(("pluie", "nuages"), modeles.convertir(source, champs)):
        archive.enregistrer(dossier, genre, niveaux, instant, source, passage)


def combler(genre, dossier):
    """Comble le trou le plus récent des 24 dernières heures."""
    maintenant = piaf.maintenant()
    pas, charger, pause = COMBLEMENTS[genre]
    # Une échéance PIAF chargée à l'ouverture peut être lointaine : on la remplace par une à +5 min.
    sources = ("radar", "piaf-passe") if genre == "pluie" else modeles.SOURCES
    remplis = {instant for instant, source, _ in archive.lister(dossier, genre) if source in sources}
    # Dernier multiple du pas, vieux de plus de 15 min.
    instant = maintenant - QUART_D_HEURE - (maintenant - archive.lire_date("20000101T0000")) % pas
    while instant >= maintenant - archive.PASSE:
        if instant not in remplis and refus.get((genre, instant), maintenant) <= maintenant:
            try:
                charger(dossier, instant)
            except HTTPError as erreur:
                if erreur.code != 404:
                    raise
                # Peut-être en retard : on attend autant que l'âge du trou, donc de plus en plus.
                refus[genre, instant] = maintenant + (maintenant - instant)
                journal.info("%s instant %s : introuvable", genre, f"{instant:{archive.DATE}}")
            return maintenant + pause
        instant -= pas
    return maintenant + 5 * MINUTE


def charger_piaf_passe(dossier, instant):
    passage = instant - piaf.PAS
    octets = piaf.telecharger(passage, instant)
    archive.CONVERSION.submit(enregistrer_piaf_passe, dossier, passage, octets).result()
    noter("piaf-passe", passage, instant, len(octets))


def enregistrer_piaf_passe(dossier, passage, octets):
    instant, niveaux = piaf.convertir(octets)
    archive.enregistrer(dossier, "pluie", niveaux, instant, "piaf-passe", passage)


def charger_nuages_passes(dossier, instant):
    # Le passage de 13 h commence à 13 h 15 : 14 h vient encore de lui.
    passage = (instant - QUART_D_HEURE).replace(minute=0)
    charger_modele(dossier, "arome-pi", passage, instant)


COMBLEMENTS = {
    "pluie": (piaf.PAS, charger_piaf_passe, PAUSE_PIAF),
    "nuages": (QUART_D_HEURE, charger_nuages_passes, 0 * SECONDE),
}


def nettoyer(dossier):
    maintenant = piaf.maintenant()
    for genre, choisies in archive.choisir(dossier, maintenant).items():
        images = archive.lister(dossier, genre)
        derniers = {source: passage for _, source, passage in sorted(images, key=lambda i: (i[1], i[2]))}
        for image in set(images) - set(choisies):
            instant, source, passage = image
            # Supprimée, une échéance à venir du dernier passage serait redemandée.
            attendue = passage == derniers[source] and instant > maintenant - QUART_D_HEURE
            fichier = archive.chemin(dossier, genre, *image)
            if not attendue and fichier.stat().st_mtime < (maintenant - SURSIS).timestamp():
                fichier.unlink()
    return maintenant + QUART_D_HEURE


TOURS = {
    "radar": suivre_radar,
    **{source: partial(suivre_modele, source) for source in RYTHMES},
    "passé, pluie": partial(combler, "pluie"),
    "passé, nuages": partial(combler, "nuages"),
    "nettoyage": nettoyer,
}


def rythme(nom, dossier):
    """Enchaîne les tours et donne l'heure de chaque suivant ; après une erreur, l'attente double."""
    attente = 30 * SECONDE
    while True:
        try:
            prochain = TOURS[nom](dossier)
            attente = 30 * SECONDE
        except Exception as erreur:
            journal.warning("%s : %r, nouvel essai dans %d s", nom, erreur, attente.total_seconds())
            prochain = piaf.maintenant() + attente
            attente = min(2 * attente, QUART_D_HEURE)
        yield prochain


def suivre(nom, dossier):
    for prochain in rythme(nom, dossier):
        time.sleep(max(0, (prochain - piaf.maintenant()).total_seconds()))


def lancer(dossier):
    """Un fil par source ; ils s'arrêtent avec le processus."""
    # Restes d'un arrêt en pleine écriture.
    for provisoire in dossier.glob("*/*.tmp"):
        provisoire.unlink()
    fils = [threading.Thread(target=suivre, args=[nom, dossier], name=nom, daemon=True) for nom in TOURS]
    for fil in fils:
        fil.start()
    return fils


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    for fil in lancer(Path(sys.argv[1])):
        fil.join()
