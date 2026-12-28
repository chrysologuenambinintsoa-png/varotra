# VAROTRA — Guide d'installation (Windows 10 / 11 64 bits)

## 1. Installer depuis les installateurs (recommandé)

1. Lancer **VAROTRA-Setup.exe** (NSIS) ou **VAROTRA-Setup.msi**.
2. L'assistant installe l'application dans `C:\Program Files\VAROTRA` (ou dossier choisi).
   Le runtime WebView2 est embarqué (bootstrapper) : il s'installe automatiquement si absent.
3. Au premier démarrage : assistant de première configuration (5 étapes) → création du
   compte administrateur → activation de la licence → utilisation.

**Données utilisateur** : `%APPDATA%\com.varotra.pos\` — indépendant du dossier
d'installation ; les mises à jour ne suppriment jamais les données.
Le tableau de bord administrateur y conserve également `offline-store-copies.db`,
une copie locale consultable en lecture seule des événements métier synchronisés
pour les magasins auxquels le compte a accès.

Réinstaller VAROTRA sur le même compte Windows réutilise la base existante : le MSI
ne remet pas le magasin à zéro. Pour relancer la configuration initiale, faites une
sauvegarde puis utilisez **Paramètres → Maintenance → Supprimer le magasin et les
comptes** ; la licence et l'identifiant d'installation sont conservés.

## 2. Compilation depuis les sources (développeurs)

### Prérequis
- Node.js ≥ 18 + npm
- Rust ≥ 1.77 (`rustup`), cible `x86_64-pc-windows-msvc`
- Visual Studio Build Tools 2022 — workload « Desktop development with C++ »

### Commandes

```powershell
cd varotra
npm install                # dépendances frontend
npm run tauri dev          # développement (rechargement à chaud)
npm test                   # 13 tests frontend (vitest)
cargo test --workspace     # 41 tests backend (unitaires + intégration)
npm run tauri build        # release + installateurs
```

Résultats dans `src-tauri\target\release\bundle\` :
- `nsis\VAROTRA-Setup.exe`
- `msi\VAROTRA-Setup.msi`

> La compilation doit être effectuée **sur Windows** (MSVC). Sur Linux/macOS, seul
> `cargo test -p varotra-core` et le frontend (`npm run build`) sont vérifiables.

## 3. Premier lancement

1. **Écran de démarrage** : vérification intégrité base, licence, services.
2. **Assistant de configuration** (si aucun magasin) :
   - Étape 1 : propriétaire (nom, téléphone, adresse)
   - Étape 2 : magasin (nom, type, NIF/STAT/RCS, logo)
   - Étape 3 : commerce (devises, langue, fuseau, TVA)
   - Étape 4 : sécurité (compte admin, mot de passe ≥ 12 caractères, PIN)
   - Étape 5 : fonctionnalités (poids, volumes, lots, péremption, boissons, ticket)
3. **Activation de la licence** : coller la clé ou charger le fichier `.lic`.
4. **Connexion** : mot de passe ou PIN.

## 4. Après l'installation — recommandations

- Créer une **sauvegarde** immédiatement (Paramètres → Maintenance → Sauvegarder,
  destination = clé USB ou disque externe).
- Noter le **code de récupération administrateur** (affiché une seule fois).
- Paramétrer le **verrouillage automatique** (Paramètres → Système).

## 5. Dépannage

| Symptôme | Solution |
| --- | --- |
| L'application ne démarre pas | Installer le runtime WebView2 (https://developer.microsoft.com/microsoft-edge/webview2) |
| « Licence invalide » | Vérifier la clé/fichier `.lic` ; l'identifiant d'installation est affiché dans Licence |
| Compte verrouillé | Attendre la levée du verrou ou utiliser le code de récupération |
| Périphérique perdu | Restaurer la dernière sauvegarde (Maintenance → Restaurer) ; une copie de sécurité de la base actuelle est créée avant |

## 6. Déploiement du serveur central (multi-magasins)

> Cette section concerne l'exploitation du serveur central (`varotra-server`)
> requis par les fonctionnalités réseau : synchronisation multi-magasins,
> licences hybrides, comptabilité centrale (Phase 9) et
> tableau de bord plateforme (Phase 11). La caisse elle-même reste
> **local-first** : elle fonctionne sans serveur, le serveur ne fait que
> répliquer et consolider.

### 6.1 Avec Docker Compose (recommandé)

Prérequis : Docker Engine ≥ 24 + Docker Compose v2 sur un hôte Linux
(2 vCPU / 2 Go RAM suffisent pour ~10 magasins ; PostgreSQL et le serveur
peuvent être hébergés ensemble au début).

```bash
cd varotra/deploy
cp .env.example .env                          # modèle unique du dépôt
# .env doit définir :
#   VAROTRA_PG_PASSWORD=…        (openssl rand -base64 24)
#   VAROTRA_JWT_SECRET=…         (openssl rand -base64 48)
#   VAROTRA_HTTP_PORT=8080       (optionnel)
docker compose up -d --build
docker compose logs -f server                 # « migrations appliquées » attendu
```

Ce qui est automatisé :
- **PostgreSQL 16** avec volume persistant (`pgdata`), port **non publié**
  (réseau interne uniquement) ;
- **Migrations** : embarquées dans le binaire (`sqlx::migrate!`) — le serveur
  applique `0001→0005` au démarrage, aucune étape manuelle ;
- **Santé** : `--healthcheck` vérifie la base (`SELECT 1`) toutes les 30 s ;
- **Sauvegardes** : `pg_dump` nightly + rotation 7 jours
  (`deploy/backup.sh`), restauration contrôlée (`deploy/restore.sh`).

Planifier la sauvegarde nocturne sur l'hôte :
```cron
0 2 * * * cd /srv/varotra/deploy && docker compose exec -T backup /backup/run-backup.sh >> /var/log/varotra-backup.log 2>&1
```

### 6.2 Installation manuelle (sans Docker)

1. PostgreSQL ≥ 14 : créer la base et l'utilisateur
   `CREATE ROLE varotra LOGIN PASSWORD '…'; CREATE DATABASE varotra OWNER varotra;`
2. Rust ≥ 1.77, puis :
   ```bash
   cargo build --release -p varotra-server
   export VAROTRA_DATABASE_URL=postgres://varotra:…@localhost:5432/varotra
   export VAROTRA_JWT_SECRET=$(openssl rand -base64 48)
   ./target/release/varotra-server           # applique les migrations au démarrage
   ```
3. Service systemd recommandé (Restart=always, EnvironmentFile=/etc/varotra.env).

### 6.3 Sécurité de mise en production

- **TLS obligatoire** : le serveur écoute en HTTP clair — placer un
  reverse-proxy TLS (Caddy/Nginx) devant ; les jetons JWT ne transitent
  jamais en clair sur Internet.
- **Secrets** : `VAROTRA_JWT_SECRET` ≥ 32 caractères, jamais commité ;
  rotation possible sans perte (les refresh tokens sont invalidés, une
  reconnexion est demandée).
- **Accès PostgreSQL** : réseau interne uniquement ; pas d'exposition du port 5432.
- **Mises à jour** : `docker compose up -d --build` — les migrations sont
  additives (jamais de breaking change sans version majeure) ; faire une
  sauvegarde avant (`run-backup.sh`).
- **Surveillance** : `/v1/health` (état HTTP), `/swagger-ui` (contrat), logs
  `tracing` filtrés par `RUST_LOG`.

### 6.4 Restauration (sinistre)

```bash
cd deploy
docker compose stop server
docker compose exec -T backup /backup/restore.sh /backups/<date>.sql.gz
docker compose start server
```

La restauration vérifie les comptages clés (`stores`, `sync_events`,
`account_users`) et s'arrête à la première erreur (`ON_ERROR_STOP`). Les
caisses locales sont la source de vérité : après restauration, un
re-synchronisation (pull) remplit les données manquantes depuis les appareils.

### 6.5 Forfaits multi-postes et copies locales de l'administration

Les forfaits commerciaux sont appliqués côté serveur à la création des magasins et
à l'enrôlement des appareils :

| Forfait | Magasins | Appareils par compte | Prix annuel |
| --- | ---: | ---: | ---: |
| Solo (`standard-2026`) | 1 | 1 | 150 000 Ar |
| Commerce (`pro-2026`) | 3 | 3 | 250 000 Ar |
| Pro multi-appareils (`multi-2026`) | 6 | 6 | 400 000 Ar |

L'éditeur émet le forfait annuel sur le premier magasin. La limite d'appareils
s'applique au total des magasins liés au même forfait. Après son activation, les
magasins additionnels autorisés sont créés sous le même compte, reçoivent la même
licence et partagent son échéance. Les créations concurrentes sont sérialisées afin
qu'une limite ne puisse pas être dépassée par deux requêtes simultanées. Suspendre
ou renouveler le forfait met à jour tous les magasins liés à cette licence.

Le poste d'administration peut synchroniser une copie locale distincte par magasin
depuis le serveur. Elle se met à jour à l'ouverture du tableau de bord, toutes les
60 secondes et au retour d'Internet. Les données y sont en lecture seule ; les
ventes et modifications restent faites sur les postes opérationnels. Cette copie
contient les événements métier répliqués, pas les mots de passe, les fichiers joints
ou les images locales. Un magasin dont les appareils n'ont pas encore synchronisé
ses données ne peut pas apparaître complètement dans la copie.
