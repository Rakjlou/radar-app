from datetime import datetime, timezone

import numpy as np
import pytest

import archive
import grille

INSTANT = datetime(2026, 12, 27, 13, 45, tzinfo=timezone.utc)
PASSAGE = datetime(2026, 12, 27, 13, 0, tzinfo=timezone.utc)
NIVEAUX = np.arange(12, dtype=np.uint8).reshape(3, 4)


def test_noms(tmp_path):
    assert archive.chemin(tmp_path, "pluie", INSTANT, "radar") == tmp_path / "pluie/20261227T1345-radar.webp"
    prevision = archive.chemin(tmp_path, "nuages", INSTANT, "arome-pi", PASSAGE)
    assert prevision == tmp_path / "nuages/20261227T1345-arome-pi-20261227T1300.webp"


def test_enregistrer_puis_lister(tmp_path):
    assert archive.lister(tmp_path, "pluie") == []
    archive.enregistrer(tmp_path, "pluie", NIVEAUX, INSTANT, "radar")
    archive.enregistrer(tmp_path, "pluie", NIVEAUX, INSTANT, "arome-pi", PASSAGE)
    archive.enregistrer(tmp_path, "pluie", NIVEAUX, PASSAGE, "piaf", PASSAGE)
    archive.enregistrer(tmp_path, "nuages", np.dstack([NIVEAUX] * 3), INSTANT, "arpege", PASSAGE)
    assert archive.lister(tmp_path, "pluie") == [
        (PASSAGE, "piaf", PASSAGE),
        (INSTANT, "arome-pi", PASSAGE),
        (INSTANT, "radar", None),
    ]
    assert archive.lister(tmp_path, "nuages") == [(INSTANT, "arpege", PASSAGE)]
    relue = grille.lire_image(archive.chemin(tmp_path, "pluie", INSTANT, "radar"))
    np.testing.assert_array_equal(relue, NIVEAUX)


def test_image_incomplete_invisible(tmp_path, monkeypatch):
    def coupure(chemin, niveaux):
        chemin.write_bytes(b"RIFF")
        raise OSError("disque plein")

    monkeypatch.setattr(grille, "ecrire_image", coupure)
    with pytest.raises(OSError):
        archive.enregistrer(tmp_path, "pluie", NIVEAUX, INSTANT, "radar")
    assert archive.lister(tmp_path, "pluie") == []
