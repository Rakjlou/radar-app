"""Archive des images. La présence d'un fichier est la seule mémoire du service.

dossier/pluie/ et dossier/nuages/ contiennent `<instant>-<source>-<passage>.webp`, en dates UTC :
20261227T1345-piaf-20261227T1330.webp, ou 20261227T1345-radar.webp pour le radar, sans passage.
"""
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import grille

DATE = "%Y%m%dT%H%M"
# Une source peut contenir un tiret : arome-pi.
NOM = re.compile(r"(\d{8}T\d{4})-(.+?)(?:-(\d{8}T\d{4}))?\.webp")

# Toutes les conversions, quelle que soit la source, passent par cet unique fil : le VPS n'a qu'un cœur et peu
# de mémoire. Réparties sur plusieurs fils, même une à la fois, elles doublent la mémoire : chaque fil garde la sienne.
CONVERSION = ThreadPoolExecutor(1)


def lire_date(texte):
    return datetime.strptime(texte, DATE).replace(tzinfo=timezone.utc)


def chemin(dossier, genre, instant, source, passage=None):
    """`genre` : "pluie" ou "nuages"."""
    fin = f"-{passage:{DATE}}" if passage else ""
    return dossier / genre / f"{instant:{DATE}}-{source}{fin}.webp"


def enregistrer(dossier, genre, niveaux, instant, source, passage=None):
    image = chemin(dossier, genre, instant, source, passage)
    image.parent.mkdir(parents=True, exist_ok=True)
    # Renommer est instantané : un lecteur ne voit jamais une image incomplète.
    provisoire = image.with_suffix(".tmp")
    grille.ecrire_image(provisoire, niveaux)
    provisoire.replace(image)


def lister(dossier, genre):
    """(instant, source, passage) de chaque image, dans l'ordre des instants ; passage None pour le radar."""
    noms = sorted(fichier.name for fichier in (dossier / genre).glob("*.webp"))
    images = [NOM.fullmatch(nom).groups() for nom in noms]
    return [(lire_date(instant), source, passage and lire_date(passage)) for instant, source, passage in images]
