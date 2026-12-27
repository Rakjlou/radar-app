import math
from datetime import datetime, timezone

import numpy as np
import pytest
from omfiles import OmFileWriter
from PIL import Image

import grille
import modeles

PASSAGE = datetime(2026, 12, 27, 12, tzinfo=timezone.utc)
INSTANT = datetime(2026, 12, 27, 13, tzinfo=timezone.utc)


def ecrire_om(chemin, champs, emprise):
    fichier = OmFileWriter(str(chemin))
    enfants = [
        fichier.write_array(champ.astype(np.float32), [16, 16], scale_factor=10, name=nom)
        for nom, champ in champs.items()
    ]
    enfants.append(fichier.write_scalar(f"GEOGCRS[USAGE[BBOX[{emprise}]]]", name="crs_wkt"))
    fichier.close(fichier.write_group("", children=enfants))


class FichierLocal:
    """Remplace FichierDistant : le même fichier, quelle que soit l'adresse."""

    def __init__(self, chemin):
        self.blocs = {0: chemin.read_bytes()}

    def size(self, path):
        return len(self.blocs[0])

    def cat_file(self, path, start, end):
        return self.blocs[0][start:end]


def test_seuil_nuages():
    rien = np.zeros(4)
    part = np.array([0, 0.29, 0.3, 1])
    assert grille.coder_nuages([rien, part, rien])[:, 0].tolist() == [0, 4, 5, 15]
    assert grille.coder_nuages([part, rien, np.ones(4)])[:, 1].tolist() == [0, 4, 5, 15]


def test_deux_couches():
    # Totale : 1 - 0,5 x 0,8 x 0,6 = 0,76. Deuxième couche : 0,4. L'ordre des couches ne compte pas.
    for couches in (0.5, 0.2, 0.4), (0.4, 0.5, 0.2), (0.2, 0.4, 0.5):
        assert grille.coder_nuages([np.array([part]) for part in couches]).tolist() == [[11, 6, 0]]


def test_relecture_nuages(tmp_path):
    niveaux = np.random.default_rng(0).integers(0, 16, (695, 730, 3), dtype=np.uint8)
    niveaux[:, :, 2] = 0
    grille.ecrire_image(tmp_path / "nuages.webp", niveaux)
    np.testing.assert_array_equal(np.asarray(Image.open(tmp_path / "nuages.webp")), niveaux)


@pytest.mark.parametrize("lon, lat", [(1.4, 43.6), (-4.5, 48.4), (7.8, 48.6)])
def test_position(tmp_path, monkeypatch, lon, lat):
    """Un point de pluie et de nuages sur un lieu connu, dans une grille de 0,1° dont la première ligne est au sud."""
    champ = np.zeros((151, 281))
    champ[round((lat - 38) * 10), round((lon + 12) * 10)] = 10
    champs = {"precipitation": champ} | {f"cloud_cover_{c}": champ * 10 for c in ("low", "mid", "high")}
    ecrire_om(tmp_path / "essai.om", champs, "38.0,-12.0,53.0,16.0")
    monkeypatch.setattr(modeles, "FichierDistant", lambda adresse: FichierLocal(tmp_path / "essai.om"))
    champs, octets = modeles.telecharger("arpege", PASSAGE, INSTANT)
    pluie, nuages = modeles.convertir("arpege", champs)
    assert octets == (tmp_path / "essai.om").stat().st_size

    assert pluie.shape == (1390, 1460) and nuages.shape == (695, 730, 3)
    for niveaux, zoom in (pluie, 7), (nuages[:, :, 1], 6):
        lignes, colonnes = np.nonzero(niveaux)
        poids = niveaux[lignes, colonnes] ** (2.5 if zoom == 7 else 1.0)
        echelle, monde = 2 ** (zoom - 6), 256 * 2**zoom
        colonne = (lon + 180) / 360 * monde - echelle * grille.GAUCHE - 0.5
        ligne = (0.5 - math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)) * monde - echelle * grille.HAUT - 0.5
        assert np.average(colonnes, weights=poids) == pytest.approx(colonne, abs=0.15)
        assert np.average(lignes, weights=poids) == pytest.approx(ligne, abs=0.15)


@pytest.mark.parametrize("source, mm_h", [("arome-pi", 12), ("arome", 3)])
def test_pluie_par_heure(tmp_path, monkeypatch, source, mm_h):
    """3 mm en 15 min pour AROME-PI, en 1 h pour AROME ; une seule couche de nuages, à moitié."""
    champs = {"precipitation": np.full((16, 29), 3)} | {
        f"cloud_cover_{c}": np.full((16, 29), part) for c, part in (("low", 50), ("mid", 0), ("high", 0))
    }
    ecrire_om(tmp_path / "essai.om", champs, "38.0,-12.0,53.0,16.0")
    monkeypatch.setattr(modeles, "FichierDistant", lambda adresse: FichierLocal(tmp_path / "essai.om"))
    champs, _ = modeles.telecharger(source, PASSAGE, INSTANT)
    pluie, nuages = modeles.convertir(source, champs)
    assert (pluie == grille.coder_pluie(mm_h)).all()
    assert (nuages == [8, 0, 0]).all()


def test_blocs(monkeypatch):
    """Des lectures voisines ou à cheval sur deux blocs ne chargent chaque bloc qu'une fois."""
    contenu = np.random.default_rng(0).bytes(3 * modeles.BLOC)
    demandes = []

    class Reponse:
        def __init__(self, requete, timeout):
            debut, fin = map(int, requete.headers["Range"].removeprefix("bytes=").split("-"))
            demandes.append(debut)
            self.octets = contenu[debut : fin + 1]

        def __enter__(self):
            return self

        def __exit__(self, *erreur):
            pass

        def read(self):
            return self.octets

    monkeypatch.setattr(modeles, "urlopen", Reponse)
    fichier = modeles.FichierDistant("https://exemple")
    for debut, fin in (10, 20), (30, modeles.BLOC), (modeles.BLOC - 5, modeles.BLOC + 5):
        assert fichier.cat_file("", debut, fin) == contenu[debut:fin]
    assert demandes == [0, modeles.BLOC]
