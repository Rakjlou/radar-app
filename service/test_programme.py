import heapq
import io
import logging
import os
from collections import Counter
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError

import numpy as np

import pytest

import archive
import grille
import modeles
import piaf
import programme
import radar

DEBUT = datetime(2026, 12, 27, 13, 47, tzinfo=timezone.utc)
MINUTE, HEURE = timedelta(minutes=1), timedelta(hours=1)
JOUR = 24 * HEURE


def introuvable():
    return HTTPError("", 404, "", {}, io.BytesIO())


class Monde:
    """Une horloge et des sources factices, qui publient avec les délais mesurés. Note ce qui est téléchargé."""

    def __init__(self):
        self.heure = DEBUT
        self.demandes = []
        self.coupures = []
        self.absents = set()

    def appeler(self):
        if any(debut <= self.heure < fin for debut, fin in self.coupures):
            raise URLError("coupure")

    def telecharger(self, instant, source, passage=None):
        self.appeler()
        self.demandes.append((instant, source, passage))
        if (instant, source) in self.absents:
            raise introuvable()

    def dernier_instant(self):
        self.appeler()
        return piaf.arrondir(self.heure - 2.2 * MINUTE)

    def telecharger_radar(self):
        self.telecharger(self.dernier_instant(), "radar")
        return self.dernier_instant().isoformat().encode()

    def telecharger_piaf(self, passage, instant):
        if self.heure < passage + 9 * MINUTE:
            self.appeler()
            raise introuvable()
        self.telecharger(instant, "piaf", passage)
        return instant.isoformat().encode()

    def dernier_passage(self, source):
        self.appeler()
        periode, delai, _ = programme.RYTHMES[source]
        # Deux minutes de retard sur l'horaire attendu.
        pret = self.heure - delai - 2 * MINUTE
        passage = pret - (pret - pret.replace(hour=0, minute=0, second=0, microsecond=0)) % periode
        pas, nombre = {"arome-pi": (15 * MINUTE, 24), "arome": (HEURE, 51), "arpege": (HEURE, 102)}[source]
        return passage, [passage + n * pas for n in range(1, nombre + 1)]

    def telecharger_modele(self, source, passage, instant):
        if self.heure < passage + programme.RYTHMES[source][1]:
            self.appeler()
            raise introuvable()
        self.telecharger(instant, source, passage)
        return None, 1000

    def ecrire_image(self, chemin, niveaux):
        chemin.touch()
        os.utime(chemin, (self.heure.timestamp(),) * 2)

    def avancer(self, dossier, duree, ouvertures=()):
        """Démarre le programme, puis l'arrête après `duree`. Chaque tour est instantané."""
        fin = self.heure + duree
        fils = {nom: programme.rythme(nom, dossier) for nom in programme.TOURS}
        file = [(self.heure, numero, nom) for numero, nom in enumerate(fils)]
        file += [(heure, len(fils), "ouverture") for heure in ouvertures]
        heapq.heapify(file)
        while file[0][0] <= fin:
            heure, numero, nom = heapq.heappop(file)
            self.heure = max(self.heure, heure)
            if nom == "ouverture":
                piaf.charger(dossier)
            else:
                heapq.heappush(file, (next(fils[nom]), numero, nom))
        self.heure = fin

    def doubles(self):
        return [demande for demande, nombre in Counter(self.demandes).items() if nombre > 1]


@pytest.fixture
def monde(monkeypatch):
    monde = Monde()
    niveaux = np.zeros((2, 2), np.uint8)
    monkeypatch.setattr(piaf, "maintenant", lambda: monde.heure)
    monkeypatch.setattr(piaf, "telecharger", monde.telecharger_piaf)
    monkeypatch.setattr(piaf, "convertir", lambda octets: (datetime.fromisoformat(octets.decode()), niveaux))
    monkeypatch.setattr(radar, "dernier_instant", monde.dernier_instant)
    monkeypatch.setattr(radar, "telecharger", monde.telecharger_radar)
    monkeypatch.setattr(radar, "convertir", piaf.convertir)
    monkeypatch.setattr(modeles, "dernier_passage", monde.dernier_passage)
    monkeypatch.setattr(modeles, "telecharger", monde.telecharger_modele)
    monkeypatch.setattr(modeles, "convertir", lambda source, champs: (niveaux, niveaux))
    monkeypatch.setattr(grille, "ecrire_image", monde.ecrire_image)
    monkeypatch.setattr(programme, "refus", {})
    return monde


def instants(debut, fin, pas):
    return [debut + n * pas for n in range(int((fin - debut) / pas) + 1)]


def verifier_sans_trou(dossier, maintenant):
    choix = {genre: [image[0] for image in images] for genre, images in archive.choisir(dossier, maintenant).items()}
    dernier_radar = piaf.arrondir(maintenant - 2.25 * MINUTE)
    quart = maintenant.replace(minute=maintenant.minute // 15 * 15, second=0, microsecond=0)
    heure = maintenant.replace(minute=0, second=0, microsecond=0)
    # Un passage d'ARPEGE a jusqu'à 9 h 40, pour 102 h d'échéances.
    a_venir = instants(heure + HEURE, heure + 92 * HEURE, HEURE)
    assert set(instants(piaf.arrondir(maintenant - JOUR) + piaf.PAS, dernier_radar, piaf.PAS)) <= set(choix["pluie"])
    assert set(instants(quart - JOUR + 15 * MINUTE, quart + 4 * HEURE, 15 * MINUTE)) <= set(choix["nuages"])
    assert set(instants(quart + 15 * MINUTE, quart + 4 * HEURE, 15 * MINUTE)) <= set(choix["pluie"])
    assert set(a_venir) <= set(choix["pluie"]) and set(a_venir) <= set(choix["nuages"])


def test_demarrage_a_vide(tmp_path, monde):
    monde.avancer(tmp_path, 15 * MINUTE)
    verifier_sans_trou(tmp_path, monde.heure)
    assert monde.doubles() == []
    # Du plus récent au plus ancien.
    passes = [instant for instant, source, passage in monde.demandes if source == "piaf"]
    assert passes[0] == DEBUT.replace(minute=30) and passes[:100] == sorted(passes[:100], reverse=True)
    echeances = [instant - DEBUT for instant, source, _ in monde.demandes if source == "arpege"]
    assert 45 * HEURE < min(echeances) < 46 * HEURE


def test_au_plus_40_piaf_par_minute(tmp_path, monde):
    monde.avancer(tmp_path, 1 * MINUTE)
    assert 38 <= sum(source == "piaf" for _, source, _ in monde.demandes) <= 41


def test_horaires(tmp_path, monde):
    def prochain(nom):
        return f"{programme.TOURS[nom](tmp_path):%H:%M:%S}"

    # Le radar de 13:45 est demandé à 13:47:15 ; en retard, il est revu toutes les 30 s.
    assert prochain("radar") == "13:47:15"
    monde.heure = DEBUT.replace(second=10)
    assert prochain("radar") == "13:47:15"
    monde.heure = DEBUT.replace(second=15)
    monde.dernier_instant = lambda: DEBUT.replace(minute=40)
    radar.dernier_instant, vrai = monde.dernier_instant, radar.dernier_instant
    assert prochain("radar") == "13:47:45"
    radar.dernier_instant = vrai

    assert prochain("arome-pi") == "14:35:00"
    assert prochain("arome") == "14:55:00"
    assert prochain("arpege") == "15:40:00"
    # Le passage de 14:00 a du retard.
    monde.heure = DEBUT.replace(hour=14, minute=35, second=0)
    assert prochain("arome-pi") == "14:40:00"


def test_reprise_sans_double(tmp_path, monde):
    """Arrêt pendant le remplissage, nettoyages, puis redémarrage : rien n'est redemandé."""
    monde.avancer(tmp_path, 3 * MINUTE)
    monde.avancer(tmp_path, 3 * HEURE, [DEBUT + 5 * MINUTE])
    assert monde.doubles() == []
    programme.nettoyer(tmp_path)
    deja = len(monde.demandes)
    for nom in programme.TOURS:
        programme.TOURS[nom](tmp_path)
    piaf.charger(tmp_path)
    nouvelles = monde.demandes[deja:]
    assert {source for _, source, _ in nouvelles} == {"piaf"} and monde.doubles() == []


def test_piaf_apres_comblement(tmp_path, monde):
    """Les anciennes prévisions du passé ne passent pas pour la dernière prévision chargée."""
    monde.avancer(tmp_path, 10 * MINUTE)
    piaf.charger(tmp_path)
    assert piaf.images(tmp_path) and {passage for passage, _ in piaf.images(tmp_path)} == {DEBUT.replace(minute=45)}


def test_nettoyage(tmp_path, monde):
    def ecrire(genre, minutes, source, passage=None, age=2 * HEURE):
        instant = DEBUT.replace(minute=45) + minutes * MINUTE
        if passage is not None:
            passage = DEBUT.replace(minute=0) + passage * HEURE
        fichier = archive.chemin(tmp_path, genre, instant, source, passage)
        fichier.parent.mkdir(exist_ok=True)
        fichier.touch()
        os.utime(fichier, ((DEBUT - age).timestamp(),) * 2)
        return fichier

    gardes = [
        ecrire("pluie", -30, "radar"),
        ecrire("pluie", 15, "arome-pi", 0),
        # Pas montrée, AROME-PI passe avant, mais redemandée si elle manquait.
        ecrire("pluie", 15, "arome", -1),
        # Remplacée, mais écrite il y a moins d'une heure.
        ecrire("pluie", 30, "arome-pi", -1, age=0.9 * HEURE),
        ecrire("pluie", 30, "arome-pi", 0),
        ecrire("nuages", -30, "arome-pi", 0),
    ]
    supprimes = [
        ecrire("pluie", -25 * 60, "radar"),
        ecrire("pluie", -30, "arome-pi", 0),
        ecrire("pluie", 15, "arome-pi", -1),
        ecrire("nuages", -30, "arome-pi", -1),
    ]
    assert programme.nettoyer(tmp_path) == DEBUT + 15 * MINUTE
    assert all(fichier.exists() for fichier in gardes)
    assert not any(fichier.exists() for fichier in supprimes)


def test_trou_introuvable(tmp_path, monde):
    """Un trou sans image n'est redemandé que de plus en plus rarement, et n'arrête pas les autres."""
    absent = DEBUT.replace(hour=12, minute=0)
    monde.absents = {(absent, "piaf"), (absent, "arome-pi")}
    monde.avancer(tmp_path, 20 * HEURE)
    demandes = Counter((instant, source) for instant, source, _ in monde.demandes)
    assert 3 <= demandes[absent, "piaf"] <= 5
    assert 3 <= demandes[absent, "arome-pi"] <= 5
    presents = {instant for instant, _, _ in archive.lister(tmp_path, "pluie")}
    assert absent not in presents and absent - piaf.PAS in presents


def test_erreurs_espacees(tmp_path, monde, caplog):
    caplog.set_level(logging.INFO)
    monde.coupures = [(DEBUT, DEBUT + 2 * HEURE)]
    essais = []
    for prochain in programme.rythme("radar", tmp_path):
        if monde.heure >= DEBUT + 2 * HEURE:
            break
        essais.append((prochain - monde.heure).total_seconds())
        monde.heure = prochain
    assert essais[:5] == [30, 60, 120, 240, 480] and set(essais[5:]) == {900}
    assert len(archive.lister(tmp_path, "pluie")) == 1
    assert caplog.messages[0] == "radar : URLError('coupure'), nouvel essai dans 30 s"
    assert caplog.messages[-1] == "radar passage - instant 20261227T1545 : 25 octets"


def test_piaf_lointaine_remplacee(tmp_path, monde):
    """Après une panne du radar, une échéance lointaine de l'ouverture laisse la place à une à +5 min."""
    monde.avancer(tmp_path, 10 * MINUTE, [DEBUT + 5 * MINUTE])
    monde.heure += 50 * MINUTE
    monde.avancer(tmp_path, 10 * MINUTE)
    manque = DEBUT.replace(hour=14, minute=20)
    assert (manque, "piaf-passe", manque - piaf.PAS) in archive.choisir(tmp_path, monde.heure)["pluie"]
    assert monde.doubles() == []


def test_24_heures(tmp_path, monde):
    """Un démarrage à vide, une coupure de 2 h, un arrêt de 40 min et trois ouvertures de l'app."""
    monde.coupures = [(DEBUT + 6 * HEURE, DEBUT + 8 * HEURE)]
    ouvertures = [DEBUT + n * HEURE for n in (2, 2.1, 9)]
    monde.avancer(tmp_path, 12 * HEURE, ouvertures)
    verifier_sans_trou(tmp_path, monde.heure)
    monde.heure += 40 * MINUTE
    monde.avancer(tmp_path, 12 * HEURE)
    verifier_sans_trou(tmp_path, monde.heure)
    assert monde.doubles() == []
