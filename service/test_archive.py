from datetime import datetime, timedelta, timezone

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


def heure(texte):
    """« 13:45 », ou « 28T13:45 » pour un autre jour que le 27."""
    return datetime.fromisoformat(f"2026-12-{texte if 'T' in texte else '27T' + texte}+00:00")


def montrees(dossier, genre, maintenant, *images):
    """`images` et résultat sous la forme "instant source passage"."""
    (dossier / genre).mkdir(exist_ok=True)
    for image in images:
        instant, source, *passage = image.split()
        archive.chemin(dossier, genre, heure(instant), source, *map(heure, passage)).touch()
    return [
        " ".join([f"{instant:%H:%M}", source] + ([f"{passage:%H:%M}"] if passage else []))
        for instant, source, passage in archive.choisir(dossier, heure(maintenant))[genre]
    ]


def test_pluie_passee(tmp_path):
    images = [
        "13:00 radar", "13:00 piaf-passe 12:55", "13:00 piaf 12:50",
        "13:05 piaf 12:50", "13:05 piaf 12:20", "13:05 piaf-passe 13:00",
        "13:10 piaf 12:20", "13:10 piaf 12:50",
        "13:15 arome-pi 13:00",
        "26T13:44 radar", "26T13:45 radar",
    ]  # fmt: skip
    assert montrees(tmp_path, "pluie", "13:45", *images) == [
        "13:45 radar", "13:00 radar", "13:05 piaf-passe 13:00", "13:10 piaf 12:50",
    ]  # fmt: skip


def test_pluie_a_venir(tmp_path):
    images = [
        "13:55 piaf 13:30", "13:55 piaf 13:35",
        "14:00 piaf 13:35", "14:00 arome-pi 13:00", "14:00 arome 09:00",
        "15:00 arome-pi 12:00", "15:00 arome-pi 13:00", "15:00 arome 12:00",
        "16:00 arome 12:00", "16:00 arome 09:00", "16:00 arpege 12:00",
        "17:00 arpege 06:00", "31T13:00 arpege 12:00", "31T14:00 arpege 12:00",
    ]  # fmt: skip
    modeles = ["15:00 arome-pi 13:00", "16:00 arome 12:00", "17:00 arpege 06:00", "13:00 arpege 12:00"]
    recente = ["13:55 piaf 13:35", "14:00 piaf 13:35"]
    assert montrees(tmp_path, "pluie", "13:50", *images) == recente + modeles


def test_piaf_trop_vieux(tmp_path):
    images = ["14:15 piaf 13:35", "14:15 arome-pi 13:00", "14:20 piaf 13:35", "14:30 arome-pi 13:00"]
    assert montrees(tmp_path, "pluie", "14:04", *images)[0] == "14:15 piaf 13:35"
    assert montrees(tmp_path, "pluie", "14:05") == ["14:15 arome-pi 13:00", "14:30 arome-pi 13:00"]


def test_tournant(tmp_path):
    """À 14:01, le radar de 14:00 n'est pas encore là."""
    assert montrees(tmp_path, "pluie", "14:01", "13:55 radar", "14:00 arome-pi 13:00", "14:00 piaf 13:50") == [
        "13:55 radar", "14:00 piaf 13:50",
    ]  # fmt: skip
    assert montrees(tmp_path, "pluie", "14:03", "14:00 radar") == ["13:55 radar", "14:00 radar"]


def test_nuages(tmp_path):
    images = [
        "13:00 arome-pi 11:00", "13:00 arome-pi 12:00", "13:15 arome-pi 13:00",
        "14:00 arome-pi 13:00", "14:00 arome 12:00", "20:00 arome 09:00", "20:00 arpege 12:00", "21:00 arpege 12:00",
    ]  # fmt: skip
    assert montrees(tmp_path, "nuages", "13:40", *images) == [
        "13:00 arome-pi 12:00", "13:15 arome-pi 13:00", "14:00 arome-pi 13:00", "20:00 arome 09:00", "21:00 arpege 12:00",
    ]  # fmt: skip
