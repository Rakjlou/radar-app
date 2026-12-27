import io
import math
from datetime import datetime, timezone

import h5py
import numpy as np
import pytest
from pyproj import Proj

import grille
import radar

PROJECTION = "+proj=stere +lat_0=90 +lon_0=0 +lat_ts=45 +ellps=WGS84 +x_0=619652.06 +y_0=5262818.50 +datum=WGS84 +units=m"


def test_emprise():
    lon, lat = grille.lon_lat(7)
    assert (len(lat), len(lon)) == (1390, 1460)
    # Bords extérieurs, un demi-pixel au-delà des centres.
    assert -6.03 < lon[0] - (lon[1] - lon[0]) / 2 <= -6
    assert 10 <= lon[-1] + (lon[1] - lon[0]) / 2 < 10.03
    assert 51.5 <= lat[0] + (lat[0] - lat[1]) / 2 < 51.53
    assert 40.97 < lat[-1] - (lat[-2] - lat[-1]) / 2 <= 41
    lon6, lat6 = grille.lon_lat(6)
    assert (len(lat6), len(lon6)) == (695, 730)
    np.testing.assert_allclose(lon6, lon.reshape(-1, 2).mean(1))


def test_codage():
    assert grille.coder_pluie(np.array([0, 0.12, 0.24, 1000])).tolist() == [0, 3, 4, 31]
    # Limite entre deux niveaux à moins de 5 % du seuil.
    for seuil, niveau in (0.2, 3), (2.5, 9), (10, 16):
        assert grille.coder_pluie(np.array([seuil * 0.95, seuil * 1.05])).tolist() == [niveau, niveau + 1]
        assert grille.coder_pluie(np.array([seuil])) == niveau + 1


def test_relecture(tmp_path):
    niveaux = np.random.default_rng(0).integers(0, 32, (1390, 1460), dtype=np.uint8)
    grille.ecrire_image(tmp_path / "pluie.webp", niveaux)
    np.testing.assert_array_equal(grille.lire_image(tmp_path / "pluie.webp"), niveaux)


@pytest.mark.parametrize("lon, lat", [(1.444, 43.604), (-4.486, 48.390), (7.752, 48.573)])
def test_position(lon, lat):
    """Une averse de 5 x 9 pixels centrée sur un lieu connu, au sud-ouest d'une zone sans mesure."""
    x, y = Proj(PROJECTION)(lon, lat)
    lon_coin, lat_coin = Proj(PROJECTION)(x - 60.5 * 500, y + 80.5 * 500, inverse=True)
    brut = np.full((120, 100), 65534, np.uint16)
    brut[:40, 70:] = 65535
    brut[78:83, 56:65] = 100  # 1 mm en 5 min, soit 12 mm/h

    fichier = io.BytesIO()
    with h5py.File(fichier, "w") as f:
        f.create_dataset("dataset1/data1/data", data=brut)
        f.create_group("dataset1/data1/what").attrs.update(gain=0.01, undetect=65534.0, nodata=65535.0)
        f.create_group("dataset1/what").attrs.update(enddate=np.bytes_("20261227"), endtime=np.bytes_("104500"))
        f.create_group("where").attrs.update(
            projdef=np.bytes_(PROJECTION), UL_lon=lon_coin, UL_lat=lat_coin, xscale=500.0, yscale=500.0
        )
    instant, niveaux = radar.convertir(fichier.getvalue())

    assert instant == datetime(2026, 12, 27, 10, 45, tzinfo=timezone.utc)
    assert niveaux.max() == 18  # 12 mm/h
    lignes, colonnes = np.nonzero(niveaux)
    poids = niveaux[lignes, colonnes] ** 2.5
    monde = 256 * 2**7
    colonne = (lon + 180) / 360 * monde - 2 * grille.GAUCHE - 0.5
    ligne = (0.5 - math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)) * monde - 2 * grille.HAUT - 0.5
    assert np.average(colonnes, weights=poids) == pytest.approx(colonne, abs=0.15)
    assert np.average(lignes, weights=poids) == pytest.approx(ligne, abs=0.15)
    assert np.ptp(colonnes) > np.ptp(lignes)
