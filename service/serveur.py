"""Serveur de l'app : la liste des instants et les images, pour qui a le mot de passe (SPEC.md §5).

uv run python serveur.py
"""
import logging
import os
import secrets
import sys
import threading
import time
from datetime import timedelta
from pathlib import Path

import uvicorn
from starlette.applications import Starlette
from starlette.datastructures import Headers
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

import archive
import piaf
import programme

journal = logging.getLogger("serveur")

ORIGINES = ["https://rakjlou.github.io", "http://localhost:8000"]
UN_JOUR = 24 * 3600
# L'app redemande la liste tant qu'un chargement est en cours : sans pause, chaque demande en lancerait un autre.
PAUSE_PIAF = 60
# Radar en panne : au-delà, mieux vaut ouvrir l'app sur une prévision pour maintenant.
RADAR_RECENT = timedelta(minutes=15)


class Acces:
    """Répond 401 à tout ce qui n'a pas le mot de passe, avant même de regarder l'adresse."""

    def __init__(self, app, mot_de_passe):
        self.app = app
        self.attendu = f"Bearer {mot_de_passe}".encode("latin-1")

    async def __call__(self, scope, receive, send):
        recu = Headers(scope=scope).get("authorization", "").encode("latin-1")
        suite = self.app if secrets.compare_digest(recu, self.attendu) else Response(status_code=401)
        await suite(scope, receive, send)


class ChargementPiaf:
    """Un seul chargement à la fois, dans son fil."""

    def __init__(self, dossier):
        self.dossier = dossier
        self.en_cours = False
        self.fin = -PAUSE_PIAF

    def lancer(self):
        """Dit si un chargement est en cours."""
        if not self.en_cours and time.monotonic() - self.fin >= PAUSE_PIAF:
            self.en_cours = True
            threading.Thread(target=self.charger, name="piaf", daemon=True).start()
        return self.en_cours

    def charger(self):
        try:
            piaf.charger(self.dossier)
        except Exception as erreur:
            journal.warning("piaf : %r", erreur)
        self.fin = time.monotonic()
        self.en_cours = False


# Les routes s'exécutent une par une, sans fil : elles ne durent que quelques millisecondes.


async def instants(requete):
    # Avant de lister : si le chargement est fini, la liste est complète.
    en_cours = requete.app.state.piaf.lancer()
    dossier, maintenant = requete.app.state.dossier, piaf.maintenant()
    choix = archive.choisir(dossier, maintenant)
    dernier_radar = max((instant for instant, source, _ in choix["pluie"] if source == "radar"), default=None)
    recent = dernier_radar and maintenant - dernier_radar <= RADAR_RECENT
    present = dernier_radar if recent else piaf.arrondir(maintenant)
    noms = {genre: [archive.chemin(dossier, genre, *image).name for image in choix[genre]] for genre in choix}
    contenu = {"maintenant": f"{present:{archive.DATE}}", "piaf_en_cours": en_cours, **noms}
    return JSONResponse(contenu, headers={"Cache-Control": "no-store"})


async def image(requete):
    genre, nom = requete.path_params["genre"], requete.path_params["nom"]
    forme = archive.NOM.fullmatch(nom)
    if genre not in ("pluie", "nuages") or not forme or forme[2] not in archive.SOURCES:
        return Response(status_code=404)
    try:
        octets = (requete.app.state.dossier / genre / nom).read_bytes()
    except FileNotFoundError:
        return Response(status_code=404)
    # Une image ne change jamais sous un même nom.
    cache = "private, max-age=31536000, immutable"
    return Response(octets, media_type="image/webp", headers={"Cache-Control": cache})


def creer(dossier, mot_de_passe):
    app = Starlette(
        routes=[Route("/instants", instants), Route("/images/{genre}/{nom}", image)],
        middleware=[
            # Avant l'accès : la requête préalable arrive sans mot de passe, et l'app doit pouvoir lire un 401.
            Middleware(CORSMiddleware, allow_origins=ORIGINES, allow_headers=["Authorization"], max_age=UN_JOUR),
            Middleware(Acces, mot_de_passe=mot_de_passe),
            Middleware(GZipMiddleware),
        ],
    )
    app.state.dossier, app.state.piaf = dossier, ChargementPiaf(dossier)
    return app


def demarrer():
    mot_de_passe = os.environ.get("MOT_DE_PASSE", "").strip()
    if not mot_de_passe:
        sys.exit("MOT_DE_PASSE est absent ou vide : le service serait ouvert à tous.")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    dossier = Path(os.environ["DONNEES"])
    programme.lancer(dossier)
    # nginx, devant, tient déjà le journal des requêtes.
    options = {"lifespan": "off", "log_config": None, "access_log": False, "server_header": False}
    uvicorn.run(creer(dossier, mot_de_passe), host="127.0.0.1", port=int(os.environ["PORT"]), **options)


if __name__ == "__main__":
    demarrer()
