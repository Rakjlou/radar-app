import io
import math
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError

import eccodes
import numpy as np
import pytest

import archive
import grille
import piaf
import radar

# À 13:52, la dernière prévision prête est celle de 13:40 ; celle de 13:43 n'existe pas.
OUVERTURE = datetime(2026, 12, 27, 13, 52, 10, tzinfo=timezone.utc)
PASSAGE = datetime(2026, 12, 27, 13, 40, tzinfo=timezone.utc)
# De 13:50, que le radar n'a pas encore livré, à 16:40 ; 13:45 est déjà passé.
INSTANTS = [PASSAGE + n * piaf.PAS for n in range(2, 37)]


def minutes(n):
    return timedelta(minutes=n)


class Api:
    """Remplace l'API : note chaque demande et répond `erreurs` d'abord, puis (passage, instant) au lieu d'un GRIB."""

    def __init__(self):
        self.demandes = []
        self.dernier_pret = OUVERTURE + minutes(60)
        self.erreurs = {}

    def demander(self, adresse):
        dates = re.search(r"___(.+?)_PT5M&subset=time\((.+?)\)", adresse).groups()
        passage, instant = (datetime.fromisoformat(date.replace(".", ":")) for date in dates)
        self.demandes.append((passage, instant))
        time.sleep(0.005)
        if passage > self.dernier_pret:
            raise HTTPError(adresse, 404, "", {}, io.BytesIO(b"NoSuchCoverage"))
        if self.erreurs.get(instant):
            code, texte = self.erreurs[instant].pop()
            raise HTTPError(adresse, code, "", {}, io.BytesIO(texte))
        return instant.isoformat().encode()


@pytest.fixture
def api(monkeypatch):
    api = Api()
    monkeypatch.setattr(radar, "demander", api.demander)
    niveaux = np.zeros((2, 2), np.uint8)
    monkeypatch.setattr(piaf, "convertir", lambda octets: (datetime.fromisoformat(octets.decode()), niveaux))
    monkeypatch.setattr(piaf, "ATTENTE", 0)
    ouvrir_a(monkeypatch, OUVERTURE)
    return api


def ouvrir_a(monkeypatch, heure):
    monkeypatch.setattr(piaf, "maintenant", lambda: heure)


def test_premiere_ouverture(tmp_path, api):
    piaf.charger(tmp_path)
    assert sorted(api.demandes) == [(PASSAGE, instant) for instant in INSTANTS]
    assert api.demandes[0] == (PASSAGE, INSTANTS[0])
    assert archive.lister(tmp_path, "pluie") == [(instant, "piaf", PASSAGE) for instant in INSTANTS]


def test_deux_ouvertures_de_suite(tmp_path, api, monkeypatch):
    piaf.charger(tmp_path)
    piaf.charger(tmp_path)
    # 14:03:59 : la prévision de 13:50 n'apporterait que 10 min.
    ouvrir_a(monkeypatch, OUVERTURE + minutes(11.8))
    piaf.charger(tmp_path)
    assert len(api.demandes) == len(INSTANTS)


def test_deux_ouvertures_simultanees(tmp_path, api):
    fils = [threading.Thread(target=piaf.charger, args=[tmp_path]) for _ in range(2)]
    for fil in fils:
        fil.start()
    for fil in fils:
        fil.join()
    assert len(api.demandes) == len(INSTANTS)
    assert len(archive.lister(tmp_path, "pluie")) == len(INSTANTS)


def test_chargement_interrompu(tmp_path, api):
    api.erreurs[INSTANTS[10]] = [(500, b"")]
    with pytest.raises(HTTPError):
        piaf.charger(tmp_path)
    presentes = {instant for instant, _, _ in archive.lister(tmp_path, "pluie")}
    # Rien de plus que les demandes déjà en cours au moment de l'erreur.
    assert set(INSTANTS[:10]) <= presentes and len(presentes) < len(INSTANTS)

    api.demandes.clear()
    piaf.charger(tmp_path)
    assert {instant for _, instant in api.demandes} == set(INSTANTS) - presentes
    assert len(api.demandes) == len(INSTANTS) - len(presentes)
    assert len(archive.lister(tmp_path, "pluie")) == len(INSTANTS)


def test_nouvelle_prevision_apres_un_quart_d_heure(tmp_path, api, monkeypatch):
    piaf.charger(tmp_path)
    api.demandes.clear()
    ouvrir_a(monkeypatch, OUVERTURE + minutes(15))
    # Celle de 13:55 n'est pas encore prête, et celle de 13:50 n'apporterait que 10 min.
    api.dernier_pret = PASSAGE + minutes(10)
    piaf.charger(tmp_path)
    assert api.demandes == [(PASSAGE + minutes(15), OUVERTURE.replace(minute=5, hour=14, second=0))]

    api.demandes.clear()
    api.dernier_pret = PASSAGE + minutes(15)
    piaf.charger(tmp_path)
    assert {passage for passage, _ in api.demandes} == {PASSAGE + minutes(15)}
    assert len(api.demandes) == 35


def test_prevision_pas_encore_prete(tmp_path, api):
    api.dernier_pret = PASSAGE - minutes(5)
    piaf.charger(tmp_path)
    assert api.demandes[:2] == [(PASSAGE, INSTANTS[0]), (PASSAGE - minutes(5), INSTANTS[0])]
    assert {passage for _, _, passage in archive.lister(tmp_path, "pluie")} == {PASSAGE - minutes(5)}
    assert len(api.demandes) == 1 + 34


def test_api_suspendue(tmp_path, api):
    api.erreurs[INSTANTS[0]] = [(503, b"endpoint SUSPENDED")] * 2
    piaf.charger(tmp_path)
    assert len(api.demandes) == len(INSTANTS) + 2

    api.erreurs[INSTANTS[0]] = [(503, b"endpoint SUSPENDED")] * 10
    api.demandes.clear()
    with pytest.raises(HTTPError):
        piaf.charger(tmp_path / "autre")
    assert len(api.demandes) == piaf.ESSAIS


def ecrire_grib(champ, ouest, pas):
    message = eccodes.codes_grib_new_from_samples("GRIB2")
    hauteur, largeur = champ.shape
    cles = {
        "dataDate": 20261227,
        "dataTime": 2340,
        "productDefinitionTemplateNumber": 8,
        "stepUnits": "m",
        "stepRange": "0-25",
        "Ni": largeur,
        "Nj": hauteur,
        "latitudeOfFirstGridPointInDegrees": 51.5,
        "longitudeOfFirstGridPointInDegrees": ouest + 360,
        "latitudeOfLastGridPointInDegrees": 51.5 - (hauteur - 1) * pas,
        "longitudeOfLastGridPointInDegrees": ouest + (largeur - 1) * pas,
        "iDirectionIncrementInDegrees": pas,
        "jDirectionIncrementInDegrees": pas,
        "bitsPerValue": 16,
    }
    for cle, valeur in cles.items():
        eccodes.codes_set(message, cle, valeur)
    eccodes.codes_set_values(message, champ.ravel())
    octets = eccodes.codes_get_message(message)
    eccodes.codes_release(message)
    return octets


@pytest.mark.parametrize("lon, lat", [(1.4, 43.6), (-4.5, 48.4), (7.8, 48.6)])
def test_position(lon, lat):
    """1 mm en 5 min sur un lieu connu, dans une grille de 0,1° dont la première ligne est au nord."""
    champ = np.zeros((106, 166))
    champ[round((51.5 - lat) * 10), round((lon + 6) * 10)] = 1
    instant, niveaux = piaf.convertir(ecrire_grib(champ, -6, 0.1))

    assert instant == datetime(2026, 12, 28, 0, 5, tzinfo=timezone.utc)
    assert niveaux.shape == (1390, 1460)
    assert niveaux.max() == 18  # 12 mm/h
    lignes, colonnes = np.nonzero(niveaux)
    poids = niveaux[lignes, colonnes] ** 2.5
    monde = 256 * 2**7
    colonne = (lon + 180) / 360 * monde - 2 * grille.GAUCHE - 0.5
    ligne = (0.5 - math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)) * monde - 2 * grille.HAUT - 0.5
    assert np.average(colonnes, weights=poids) == pytest.approx(colonne, abs=0.15)
    assert np.average(lignes, weights=poids) == pytest.approx(ligne, abs=0.15)
