import threading
from datetime import datetime, timedelta, timezone
from urllib.error import URLError

import numpy as np
import pytest
from starlette.testclient import TestClient

import archive
import piaf
import programme
import radar
import serveur

MAINTENANT = datetime(2026, 12, 27, 13, 47, tzinfo=timezone.utc)
RADAR = "20261227T1340-radar.webp"
PAGE, DEVELOPPEMENT = "https://rakjlou.github.io", "http://localhost:8000"
SECRET = {"Authorization": "Bearer secret"}
ADRESSES = ["/instants", f"/images/pluie/{RADAR}", "/images/pluie/absente.webp", "/", "/inconnue", "/../serveur.py"]


class Piaf:
    """Remplace piaf.charger : compte les chargements, les fait durer jusqu'à `feu`, puis échouer si demandé."""

    def __init__(self):
        self.chargements = 0
        self.erreur = None
        self.feu = threading.Event()

    def charger(self, dossier):
        self.chargements += 1
        self.feu.wait(5)
        if self.erreur:
            raise self.erreur


@pytest.fixture
def charge(monkeypatch):
    def interdit(*_):
        raise AssertionError("appel au réseau")

    charge = Piaf()
    monkeypatch.setattr(piaf, "charger", charge.charger)
    monkeypatch.setattr(piaf, "maintenant", lambda: MAINTENANT)
    monkeypatch.setattr(radar, "demander", interdit)
    yield charge
    charge.feu.set()


@pytest.fixture
def app(tmp_path, charge):
    dossier = tmp_path / "donnees"
    vide = np.zeros((2, 2), np.uint8)
    for minutes, source, age in [(-12, "radar", None), (-7, "radar", None), (-2, "piaf", 15), (3, "piaf", 15)]:
        passage = age and MAINTENANT - timedelta(minutes=age + 2)
        archive.enregistrer(dossier, "pluie", vide, MAINTENANT + timedelta(minutes=minutes), source, passage)
    passage = MAINTENANT.replace(hour=12, minute=0)
    archive.enregistrer(dossier, "nuages", vide, MAINTENANT.replace(minute=45), "arome-pi", passage)
    (tmp_path / "secret.webp").touch()
    return serveur.creer(dossier, "secret")


@pytest.fixture
def client(app):
    return TestClient(app)


def attendre_la_fin(app):
    for fil in threading.enumerate():
        if fil.name == "piaf":
            fil.join(5)
    assert not app.state.piaf.en_cours


@pytest.mark.parametrize("adresse", ADRESSES)
@pytest.mark.parametrize(
    "secret", [None, "", "secret", "Bearer", "Bearer ", "Bearer mauvais", "Bearer secret2", "Basic secret", "Bearer é"]
)
def test_refus(client, charge, adresse, secret):
    entetes = {"Origin": PAGE} | ({} if secret is None else {"Authorization": secret.encode()})
    for methode in ("GET", "HEAD", "POST", "OPTIONS"):
        reponse = client.request(methode, adresse, headers=entetes)
        assert (reponse.status_code, reponse.content) == (401, b"")
        # Sans cet en-tête, l'app ne pourrait pas lire le 401.
        assert reponse.headers["Access-Control-Allow-Origin"] == PAGE
    assert charge.chargements == 0


def test_mot_de_passe_dans_l_adresse(client):
    assert client.get("/instants?mot_de_passe=secret&Authorization=Bearer%20secret").status_code == 401


def test_instants(client):
    reponse = client.get("/instants", headers=SECRET)
    assert reponse.status_code == 200
    assert reponse.headers["Cache-Control"] == "no-store"
    assert reponse.json() == {
        "maintenant": "20261227T1340",
        "piaf_en_cours": True,
        "pluie": [
            "20261227T1335-radar.webp",
            RADAR,
            "20261227T1345-piaf-20261227T1330.webp",
            "20261227T1350-piaf-20261227T1330.webp",
        ],
        "nuages": ["20261227T1345-arome-pi-20261227T1200.webp"],
    }


def test_instants_sans_image(tmp_path, charge):
    client = TestClient(serveur.creer(tmp_path, "secret"))
    reponse = client.get("/instants", headers=SECRET).json()
    assert reponse == {"maintenant": "20261227T1345", "piaf_en_cours": True, "pluie": [], "nuages": []}


def test_radar_en_panne(client, monkeypatch):
    monkeypatch.setattr(piaf, "maintenant", lambda: MAINTENANT + timedelta(minutes=20))
    reponse = client.get("/instants", headers=SECRET).json()
    assert RADAR in reponse["pluie"]
    assert reponse["maintenant"] == "20261227T1405"


def test_images_de_la_liste(client, app):
    liste = client.get("/instants", headers=SECRET).json()
    for genre in ("pluie", "nuages"):
        for nom in liste[genre]:
            reponse = client.get(f"/images/{genre}/{nom}", headers=SECRET)
            assert reponse.status_code == 200
            assert reponse.content == (app.state.dossier / genre / nom).read_bytes()
            assert reponse.headers["Content-Type"] == "image/webp"
            assert reponse.headers["Cache-Control"] == "private, max-age=31536000, immutable"


def test_image_disparue(client, app):
    (app.state.dossier / "pluie" / RADAR).unlink()
    assert client.get(f"/images/pluie/{RADAR}", headers=SECRET).status_code == 404


@pytest.mark.parametrize(
    "adresse",
    [
        "/images/pluie/../../secret.webp",
        "/images/pluie/..%2F..%2Fsecret.webp",
        "/images/../secret.webp",
        "/images/%2E%2E/secret.webp",
        f"/images/autre/{RADAR}",
        f"/images/nuages/..%2Fpluie%2F{RADAR}",
        "/images/pluie/20261227T1340-..%2F..%2Fsecret.webp",
        "/images/pluie/20261227T1340-radar%00.webp",
        "/images/pluie/20261227T1340-radar.tmp",
        "/images/pluie/",
        "/inconnue",
    ],
)
def test_hors_du_dossier(client, adresse):
    assert client.get(adresse, headers=SECRET).status_code == 404


def test_un_seul_chargement_piaf(client, app, charge, monkeypatch):
    for _ in range(5):
        assert client.get("/instants", headers=SECRET).json()["piaf_en_cours"]
    charge.feu.set()
    attendre_la_fin(app)
    # L'app apprend que c'est fini sans relancer un chargement.
    assert not client.get("/instants", headers=SECRET).json()["piaf_en_cours"]
    assert charge.chargements == 1

    monkeypatch.setattr(serveur, "PAUSE_PIAF", 0)
    client.get("/instants", headers=SECRET)
    attendre_la_fin(app)
    assert charge.chargements == 2


def test_erreur_piaf(client, app, charge, caplog):
    charge.erreur = URLError("coupure")
    assert client.get("/instants", headers=SECRET).status_code == 200
    charge.feu.set()
    attendre_la_fin(app)
    assert "coupure" in caplog.text
    reponse = client.get("/instants", headers=SECRET)
    assert reponse.status_code == 200 and not reponse.json()["piaf_en_cours"]


def demande_prealable(client, origine):
    entetes = {"Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"}
    return client.options("/instants", headers=entetes | {"Origin": origine})


@pytest.mark.parametrize("origine", [PAGE, DEVELOPPEMENT])
def test_origine_permise(client, charge, origine):
    prealable = demande_prealable(client, origine)
    assert prealable.status_code == 200
    assert prealable.headers["Access-Control-Allow-Origin"] == origine
    assert "Authorization" in prealable.headers["Access-Control-Allow-Headers"]
    assert prealable.headers["Access-Control-Max-Age"] == "86400"
    assert charge.chargements == 0
    reponse = client.get("/instants", headers=SECRET | {"Origin": origine})
    assert reponse.headers["Access-Control-Allow-Origin"] == origine


@pytest.mark.parametrize("origine", ["https://ailleurs.fr", "http://localhost:8001", "null", PAGE + ".ailleurs.fr"])
def test_origine_etrangere(client, origine):
    assert demande_prealable(client, origine).status_code == 400
    for reponse in (demande_prealable(client, origine), client.get("/instants", headers=SECRET | {"Origin": origine})):
        assert "Access-Control-Allow-Origin" not in reponse.headers


@pytest.mark.parametrize("valeur", [None, "", "  "])
def test_demarrage_sans_mot_de_passe(tmp_path, monkeypatch, valeur):
    monkeypatch.setenv("DONNEES", str(tmp_path))
    monkeypatch.setenv("PORT", "0")
    monkeypatch.delenv("MOT_DE_PASSE", raising=False)
    if valeur is not None:
        monkeypatch.setenv("MOT_DE_PASSE", valeur)
    lances = []
    monkeypatch.setattr(programme, "lancer", lances.append)
    monkeypatch.setattr(serveur.uvicorn, "run", lambda *a, **o: lances.append(a))
    with pytest.raises(SystemExit, match="MOT_DE_PASSE"):
        serveur.demarrer()
    assert lances == []
