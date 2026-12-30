# Installer le service sur le VPS

Le service se gère avec [rak](https://github.com/Rakjlou/rak), comme les autres apps du VPS. rak lit `rak.toml`, à la racine du dépôt, puis lance `build.sh` pour préparer une version et `run.sh` pour la démarrer.

Dans les commandes, remplacer `exemple.fr` par le domaine.

## 1. Préparer

Chez le gestionnaire du domaine, faire pointer `radar-app.exemple.fr` vers l'adresse IP du VPS. À faire en premier : le certificat HTTPS est demandé dès la création de l'app.

Installer [uv](https://docs.astral.sh/uv/) là où toutes les apps le voient :

```sh
curl -LsSf https://astral.sh/uv/install.sh | sudo env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
```

uv télécharge Python lui-même. Prévoir environ 800 Mo de disque par version ; rak en garde deux.

## 2. Installer

```sh
sudo rak create radar-app --repo https://github.com/Rakjlou/radar-app.git --domain radar-app.exemple.fr --memory 500M
```

Ouvrir les secrets :

```sh
sudoedit /etc/rak/apps/radar-app.env
```

Y ajouter ces deux lignes, sans espace ni guillemets. Le mot de passe est à choisir long, au hasard, en lettres et chiffres :

```
MOT_DE_PASSE=k3Wq…
METEOFRANCE_API_KEY=eyJ4NXQ…
```

Démarrer :

```sh
sudo rak deploy radar-app
```

Le premier démarrage télécharge environ 1,3 Go et remplit les 24 h passées en une dizaine de minutes ; le service répond déjà pendant ce temps.

## 3. Lire ou changer le mot de passe

C'est celui que l'app demande une fois, sur le téléphone :

```sh
sudo grep MOT_DE_PASSE /etc/rak/apps/radar-app.env
```

Pour en changer, modifier cette ligne avec `sudoedit`, puis redémarrer le service :

```sh
sudo rak apply radar-app
```

## 4. Vérifier

```sh
sudo rak status radar-app
```

rak vérifie que le service accepte les connexions, pas que les images arrivent. Une à deux minutes après le démarrage, la dernière image radar doit avoir moins de 10 minutes (heure UTC) :

```sh
sudo sh -c 'ls /srv/apps/radar-app/data/pluie/*-radar.webp | tail -n 1; date -u'
```

Sinon, la clé est sans doute refusée : voir les journaux.

De l'extérieur, sans mot de passe, la bonne réponse est `401` :

```sh
curl -i https://radar-app.exemple.fr/instants
```

## 5. Mettre à jour

Une version est un tag, comme `v1.2.3`, posé sur `main`. Une fois le tag poussé :

```sh
sudo rak deploy radar-app
```

L'ancienne version tourne pendant la préparation de la nouvelle, et revient seule si la nouvelle ne démarre pas. Réglages et images sont gardés. Pour revenir en arrière :

```sh
sudo rak rollback radar-app
```

## 6. Lire les journaux

```sh
sudo journalctl -u app-radar-app-web -n 50
```

Avec `-f`, les nouvelles lignes s'affichent en direct ; Ctrl+C pour quitter.

- `HTTPError 401` sur `radar` ou `piaf` : clé fausse ou expirée.
- `nouvel essai dans … s` : source en panne passagère, le service réessaie seul.

## 7. Renouveler la clé Météo-France

La clé dure environ un an. Quand elle expire, le radar et PIAF s'arrêtent ; les nuages et les prévisions au-delà de 3 h continuent.

1. Se connecter sur <https://portail-api.meteofrance.fr/>, puis ouvrir « Mes API » dans le menu du compte.
2. Si un bouton « Renouveler » apparaît à côté du radar ou de PIAF, le toucher.
3. Toucher « Générer token », choisir « API Key » et la durée, en secondes : `31536000` pour un an. La clé ne s'affiche qu'une fois : la copier.
4. Remplacer l'ancienne après `METEOFRANCE_API_KEY=`, puis redémarrer :

```sh
sudoedit /etc/rak/apps/radar-app.env
```

```sh
sudo rak apply radar-app
```

La même clé sert au radar et à PIAF.

## 8. Désinstaller

```sh
sudo rak remove radar-app
```

Images et secrets restent dans `/srv/removed`. Enfin, retirer le sous-domaine chez le gestionnaire du domaine.
