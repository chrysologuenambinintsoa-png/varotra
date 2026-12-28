# varotra-server

Serveur central VAROTRA (Phases 2-4 du [plan d'architecture](../docs/EVOLUTION-ARCHITECTURE.md) §21.1) :
**Axum + SQLx/PostgreSQL** — authentification JWT, magasins, memberships, licences hybrides,
RBAC serveur, invitations, appareils, audit central et synchronisation hors connexion.

## Périmètre livré

- **Auth** — `POST /v1/auth/register`, `POST /v1/auth/login`, `POST /v1/auth/refresh`,
  `POST /v1/auth/logout`, `GET /v1/auth/me` : comptes Argon2id, anti-force brute
  (5 tentatives / 15 min, même politique que le client), JWT d'accès 15 min,
  refresh révocable avec rotation persistée (`device_sessions`, hash SHA-256).
  La connexion centrale exige un code 2FA à 9 caractères envoyé par Brevo via
  `POST /v1/auth/two-factor/verify`; `POST /v1/auth/two-factor/resend` permet
  un renvoi après 60 secondes.
- **Magasins** — `POST /v1/stores` (créateur = propriétaire, code `VTR-XXXXX`),
  `GET /v1/stores`, `GET /v1/stores/{id}` (réservés aux membres actifs). Les réponses
  de liste et de détail exposent aussi le rôle du membre connecté (`role_code`).
- **Licences** — `GET /v1/licenses/status`, `POST /v1/licenses/activate` :
  cycle `pending → active`, période de grâce, journalisation `license_history` et quotas
  du forfait (`max_stores`, `max_devices`, `max_registers`).
- **RBAC serveur (Phase 3, §16)** — miroir des 45 permissions du client + codes
  `platform.*` ; résolution base(rôle) ∪ overrides.allow − overrides.deny
  (**deny gagne**) ; `require_permission` sur chaque endpoint sensible ; rôles
  `owner`, `admin`, `manager`, `stock_manager`, `accountant`, `cashier`.
- **Invitations (§9.4)** — création (jeton 64 hex, SHA-256 en base, TTL 7 j, usage
  unique), listing, acceptation (vérifie licence active **ou en grâce**), révocation.
- **Appareils (§9.5)** — enrôlement (limite `max_devices` du forfait, ré-enrôlement
  après révocation), listing, **révocation à distance** (sessions invalidées),
  heartbeat. L’appairage temporaire ajoute `POST /stores/{id}/pairing-codes`
  (code à usage unique, 15 minutes), `POST /devices/pair`, `GET /devices/me` et
  `PATCH /devices/{id}`. Les codes et jetons sont stockés sous forme d’empreintes;
  le jeton appareil authentifie `sync/push`, `sync/pull` et `sync/ack` via
  `x-device-token`, avec vérification stricte du magasin lié.
- **Membres** — listing avec permissions effectives calculées serveur, modification
  rôle/overrides/suspension (owner intouchable, overrides validés, audit avant/après).
- **Audit central (§17)** — `audit_log` (magasin, acteur, appareil, action, détail),
  consultation par les administrateurs du magasin.
- **Synchronisation hors connexion (Phase 4, §10)** — `POST /v1/sync/push` (lots
  idempotents, verdicts `applied`/`duplicate`/`conflict`/`rejected`, une transaction),
  `GET /v1/sync/pull` (curseur incrémental `server_seq`), `POST /v1/sync/ack` ;
  compatible avec les changements métier capturés par le client local : catalogues,
  stock, achats, ventes, caisse, finances et comptabilité. Les conflits sont
  conservés; aucune fusion LWW universelle.
- **Administration plateforme** — aucun rôle, bootstrap ou endpoint d'administration VAROTRA
  n'est exposé par le serveur. Les clients consultent, activent ou échangent les licences
  préalablement provisionnées via les routes `/v1/licenses`.
- **Contrat OpenAPI v1.1** — généré par utoipa, servi sur `/swagger-ui` et
  `/api-docs/openapi.json` (référence unique des clients Windows et Android).
- **Migrations PostgreSQL** — `0001_platform.sql` (tables plateforme du §7.1,
  forfaits préchargés), `0002_rbac_sync.sql` (rôles étendus, audit, tables de
  synchronisation), `0003_sync_device_uniqueness.sql` (séquences locales par
  appareil), `0011_device_pairing.sql` (rôles terminaux, codes et empreintes
  de jeton), `0012_object_storage_files.sql` (métadonnées B2) et
  `0013_central_login_2fa.sql` (challenges 2FA hachés), appliquées au démarrage.

## Démarrage

```bash
cp deploy/.env.example deploy/.env   # puis adapter
cargo run -p varotra-server         # charge deploy/.env automatiquement en local
```

Prérequis : PostgreSQL 14+ accessible via `VAROTRA_DATABASE_URL`.
Supabase peut fournir ce PostgreSQL : utiliser l'URI de connexion serveur/session
avec TLS (`sslmode=require`), puis laisser les migrations SQLx du serveur créer le schéma.
Le serveur conserve son authentification JWT/RBAC; aucune clé Supabase `anon` ou
`service_role` n'est requise dans l'application.

L'API lit aussi `deploy/.env` depuis la racine en exécution locale. Remplissez
`VAROTRA_DATABASE_URL`, `VAROTRA_JWT_SECRET` et `VAROTRA_ALLOWED_ORIGINS`;
pour le portail, configurez également `VAROTRA_PLATFORM_ADMIN_EMAILS`,
`VAROTRA_LICENSE_SIGNING_KEY_B64` et les paramètres `BREVO_*`.

Pour Docker avec la base locale : depuis la racine, lancer
`docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build`.
Pour Docker avec Supabase : renseigner
`VAROTRA_DATABASE_URL` et `VAROTRA_JWT_SECRET`, puis lancer
`docker compose --env-file deploy/.env -f deploy/docker-compose.supabase.yml up -d --build`.
Render ne lit pas ce fichier local : renseignez les mêmes variables serveur dans
les réglages du service Render. Les variables publiques `VITE_*` sont à renseigner
dans les réglages de build Vercel ou chargées depuis `deploy/.env` en local.

## Tests

```bash
# Unitaires (38) — aucune base requise : routeur testé avec pool paresseux + jetons réels.
cargo test -p varotra-server

# Intégration bout-en-bout (parcours complet §9 : licence → invitation → RBAC →
# isolation multi-magasins → sync sans doublons → révocation → suspension) —
# nécessite un PostgreSQL :
VAROTRA_TEST_DATABASE_URL=postgres://user:pass@localhost/varotra_test \
  cargo test -p varotra-server --test integration_pg -- --ignored
```

## Écart documenté vs doc §7.1

- `device_sessions` porte en plus une colonne `user_id` (et `device_id` est nullable
  pendant le squelette) : elle rattache un refresh token à son compte sans appareil
  enrôlé — l'enrôlement la rattache ensuite à l'appareil.
- `device_cursors` : le pull v1 délivre un flux inter-entités ordonné par
  `server_seq` ; le curseur global est porté par la sentinelle `__global__`
  (le doc prévoit un curseur par type d'entité — réversible sans perte).
