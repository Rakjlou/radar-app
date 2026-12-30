#!/bin/sh
# Appelé par rak à chaque version : Python et les dépendances, dans le dossier de la version.
set -eu

export UV_PYTHON_INSTALL_DIR="$PWD/.python" UV_PROJECT_ENVIRONMENT="$PWD/.venv"
cd service
uv sync --locked --no-dev --managed-python --compile-bytecode --no-cache
