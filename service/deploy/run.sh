#!/bin/sh
# Lancé par rak, qui fournit PORT et DATA_DIR ; MOT_DE_PASSE et METEOFRANCE_API_KEY viennent des secrets de l'app.
set -eu

export DONNEES="$DATA_DIR"
# Chaque tableau de plus de 64 Ko revient au système dès qu'il ne sert plus, au lieu de rester en réserve.
export MALLOC_MMAP_THRESHOLD_=65536

cd service
exec ../.venv/bin/python serveur.py
