# Installer le service sur le VPS

Le service se gère avec [nginx-site](https://github.com/Rakjlou/nginx-site), comme les autres apps du VPS.

Dans les commandes, remplacer `exemple.fr` par le domaine donné à `nginx-site setup`. Le sous-domaine vient du nom du dépôt : `radar-app.exemple.fr`.

## 1. Préparer

Chez le gestionnaire du domaine, faire pointer `radar-app.exemple.fr` vers l'adresse IP du VPS. À faire en premier : le certificat HTTPS est demandé dès la création de l'app. Cette commande doit afficher l'adresse du VPS :

```sh
getent hosts radar-app.exemple.fr
```

Il faut nginx-site 1.1.0 ou plus récent :

```sh
grep Version "$(command -v nginx-site)"
```

Installer jq, puis [uv](https://docs.astral.sh/uv/) là où toutes les apps le voient :

```sh
sudo apt install -y jq curl
```

```sh
curl -LsSf https://astral.sh/uv/install.sh | sudo env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
```

uv télécharge Python lui-même. L'ensemble prend environ 800 Mo de disque, images comprises.

## 2. Installer

Créer l'app, puis répondre `y` :

```sh
sudo nginx-site create app --repo https://github.com/Rakjlou/radar-app.git --start "/home/radar-app/venv/bin/python serveur.py"
```

Si la commande affiche « Certbot failed », le DNS n'est sans doute pas encore à jour. Continuer, et plus tard :

```sh
sudo certbot --nginx -d radar-app.exemple.fr
```

Préparer Python, les dépendances et le mot de passe :

```sh
sudo nginx-site install radar-app
```

Ouvrir la configuration :

```sh
sudo nano /home/radar-app/config/.env
```

Coller la clé Météo-France juste après `METEOFRANCE_API_KEY=`, sans espace ni guillemets. Le fichier ressemble alors à ceci ; ne pas toucher aux autres lignes :

```
PORT=3000
MOT_DE_PASSE=k3Wq…
METEOFRANCE_API_KEY=eyJ4NXQ…
```

Enregistrer avec Ctrl+O puis Entrée, quitter avec Ctrl+X. Démarrer :

```sh
sudo nginx-site start radar-app
```

Il faut lire « Le serveur répond et le mot de passe fonctionne. » Le premier démarrage télécharge environ 1,3 Go et remplit les 24 h passées en une dizaine de minutes ; le service répond déjà pendant ce temps.

## 3. Lire le mot de passe

C'est celui que l'app demandera une fois, sur le téléphone :

```sh
sudo grep MOT_DE_PASSE /home/radar-app/config/.env
```

Pour en changer, modifier cette ligne (long, au hasard, en lettres et chiffres), puis `sudo nginx-site restart radar-app`.

## 4. Vérifier

```sh
sudo nginx-site status radar-app
```

À la fin : âge de la dernière image radar, nombre d'images, place et mémoire. Une à deux minutes après le démarrage, l'image radar doit avoir moins de 10 minutes. Sinon, la clé est sans doute refusée : voir les journaux.

De l'extérieur, sans mot de passe, la bonne réponse est `401` :

```sh
curl -i https://radar-app.exemple.fr/instants
```

## 5. Mettre à jour

```sh
sudo nginx-site update radar-app
```

Le service s'arrête pendant la mise à jour, puis repart. Réglages et images sont gardés. En cas d'échec, il reste arrêté : corriger la cause, relancer `update`, puis `start`.

## 6. Lire les journaux

```sh
sudo nginx-site logs radar-app
```

Avec `--follow`, les nouvelles lignes s'affichent en direct ; Ctrl+C pour quitter.

- `HTTPError 401` sur `radar` ou `piaf` : clé fausse ou expirée.
- `nouvel essai dans … s` : source en panne passagère, le service réessaie seul.

## 7. Renouveler la clé Météo-France

La clé dure environ un an. Quand elle expire, le radar et PIAF s'arrêtent ; les nuages et les prévisions au-delà de 3 h continuent.

1. Se connecter sur <https://portail-api.meteofrance.fr/>, puis ouvrir « Mes API » dans le menu du compte.
2. Si un bouton « Renouveler » apparaît à côté du radar ou de PIAF, le toucher.
3. Toucher « Générer token », choisir « API Key » et la durée, en secondes : `31536000` pour un an. La clé ne s'affiche qu'une fois : la copier.
4. Remplacer l'ancienne après `METEOFRANCE_API_KEY=` :

```sh
sudo nano /home/radar-app/config/.env
```

```sh
sudo nginx-site restart radar-app
```

La même clé sert au radar et à PIAF.

## 8. Désinstaller

nginx-site refuse `remove` pour cette app. Ces commandes suppriment tout, y compris les images et le mot de passe :

```sh
sudo nginx-site stop radar-app
```

```sh
sudo systemctl disable radar-app
```

```sh
sudo rm /etc/systemd/system/radar-app.service /etc/nginx/sites-enabled/radar-app
```

```sh
sudo systemctl daemon-reload
```

```sh
sudo nginx -t && sudo systemctl reload nginx
```

```sh
sudo certbot delete --cert-name radar-app.exemple.fr
```

```sh
sudo userdel -r radar-app
```

Enfin, retirer le sous-domaine chez le gestionnaire du domaine.
