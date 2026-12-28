#!/usr/bin/env bash
# Appelé par nginx-site, qui fournit NGINX_SITE_* : manage.sh install|update|check|status
set -euo pipefail

config="$NGINX_SITE_HOME/config/.env"
donnees="$NGINX_SITE_HOME/donnees"
deploy="$NGINX_SITE_ROOT/service/deploy"

lire() {
    sed -nE "s/^$1=[\"']?([^\"' ]*).*/\1/p" "$config" | tail -n 1
}

# En root, pour poser l'unité ; tout le reste se fait avec l'utilisateur du projet.
installer() {
    sudo -u "$NGINX_SITE_PROJECT" -H env "NGINX_SITE_HOME=$NGINX_SITE_HOME" "NGINX_SITE_ROOT=$NGINX_SITE_ROOT" \
        bash "$deploy/manage.sh" preparer
    install -m 644 "$deploy/radar-app.service" /etc/systemd/system/
}

preparer() {
    # Une dernière ligne sans retour avalerait la suivante.
    [[ -z "$(tail -c 1 "$config")" ]] || echo >> "$config"
    if [[ -z "$(lire MOT_DE_PASSE)" ]]; then
        sed -i '/^MOT_DE_PASSE=/d' "$config"
        printf 'MOT_DE_PASSE=%s\n' "$(head -c 1000 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c 1-32)" >> "$config"
        echo "Mot de passe créé. Pour le lire : sudo grep MOT_DE_PASSE $config"
    fi
    if [[ -z "$(lire METEOFRANCE_API_KEY)" ]]; then
        grep -q '^METEOFRANCE_API_KEY=' "$config" || echo 'METEOFRANCE_API_KEY=' >> "$config"
        echo "Clé Météo-France à remplir, ligne METEOFRANCE_API_KEY= : sudo nano $config"
    fi

    mkdir -p "$donnees"
    # Hors de site/, qui doit rester propre pour git.
    export UV_PYTHON_INSTALL_DIR="$NGINX_SITE_HOME/python" UV_PROJECT_ENVIRONMENT="$NGINX_SITE_HOME/venv"
    cd "$NGINX_SITE_ROOT/service"
    uv sync --locked --no-dev --managed-python --compile-bytecode --no-cache
}

# Code de la réponse à GET $1, avec l'en-tête $2. Sans curl, pas toujours installé ; rien ne passe par la liste
# des processus, car printf fait partie de bash.
demander() {
    (
        exec 3<> "/dev/tcp/127.0.0.1/$(lire PORT)"
        printf 'GET %s HTTP/1.0\r\n%s\r\n' "$1" "${2:-}" >&3
        read -r -t 5 _ code _ <&3
        echo "$code"
    ) 2> /dev/null || true
}

verifier() {
    if [[ -z "$(lire METEOFRANCE_API_KEY)" ]]; then
        echo "METEOFRANCE_API_KEY est vide dans $config" >&2
        return 1
    fi
    for _ in {1..60}; do
        [[ "$(demander /instants)" != 401 ]] || break
        sleep 1
    done
    # Une image absente plutôt que /instants, qui lancerait un chargement de PIAF.
    local code
    code="$(demander /images/pluie/absente.webp "Authorization: Bearer $(lire MOT_DE_PASSE)"$'\r\n')"
    if [[ "$code" != 404 ]]; then
        echo "Le serveur ne répond pas comme prévu (${code:-aucune réponse}) : sudo nginx-site logs $NGINX_SITE_PROJECT" >&2
        return 1
    fi
    echo "Le serveur répond et le mot de passe fonctionne."
}

etat() {
    local radar pid
    radar="$(find "$donnees" -name '*-radar.webp' -printf '%f\n' | sort | tail -n 1)"
    if [[ -n "$radar" ]]; then
        # 20261227T1345-radar.webp
        echo "Dernière image radar : il y a $((($(date +%s) - $(date -u -d "${radar:0:8} ${radar:9:4}" +%s)) / 60)) min"
    else
        echo "Dernière image radar : aucune"
    fi
    echo "Images : $(find "$donnees" -name '*.webp' | wc -l), $(du -sh "$donnees" | cut -f 1)"
    pid="$(systemctl show -P MainPID radar-app.service)"
    [[ "$pid" == 0 ]] || awk '/^VmHWM/ {pointe = $2} /^VmRSS/ {printf "Mémoire : %d Mo, pointe %d Mo\n", $2 / 1024, pointe / 1024}' "/proc/$pid/status"
}

case "$1" in
    install | update) installer ;;
    preparer) preparer ;;
    check) verifier ;;
    status) etat ;;
esac
