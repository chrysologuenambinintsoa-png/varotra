# VAROTRA — Évolution vers la plateforme multi-magasins

## Phase 1 : Audit du projet existant et plan d'architecture d'intégration

| | |
| --- | --- |
| **Statut** | Proposition (Phase 1 du plan de développement) |
| **Version** | 1.0 |
| **Date** | 2026-12-11 |
| **Périmètre** | Analyse de l'existant, architecture cible, schéma de données, plan de migration, roadmap |
| **Décisions validées** | Serveur central **Rust Axum** · Base centrale **PostgreSQL** · Mobile **Flutter** · Licences **hybrides Ed25519 + validation centrale** · Git **branche + PR** |

Ce document formalise la Phase 1 du plan de développement obligatoire : audit du projet
existant, définition de l'architecture multi-magasins, architecture locale et cloud, et plan
de migration. Il respecte la règle fondamentale : **il s'agit d'une évolution de VAROTRA,
pas d'un nouveau logiciel** — aucune technologie, interface ou donnée existante n'est
remplacée sans justification.

---

## Table des matières

1. [Objet et principes directeurs](#1-objet-et-principes-directeurs)
2. [Audit du projet existant](#2-audit-du-projet-existant)
3. [Couverture des exigences cibles et écarts](#3-couverture-des-exigences-cibles-et-écarts)
4. [Décisions d'architecture (ADR)](#4-décisions-darchitecture-adr)
5. [Architecture cible — vue d'ensemble](#5-architecture-cible--vue-densemble)
6. [Serveur central `varotra-server`](#6-serveur-central-varotra-server)
7. [Base de données centrale (PostgreSQL)](#7-base-de-données-centrale-postgresql)
8. [Évolution de la base locale (SQLite)](#8-évolution-de-la-base-locale-sqlite)
9. [Système de licences hybride par magasin](#9-système-de-licences-hybride-par-magasin)
10. [Moteur de synchronisation et mode hors connexion](#10-moteur-de-synchronisation-et-mode-hors-connexion)
11. [Gestion multi-caisses](#11-gestion-multi-caisses)
12. [Portail fournisseur](#12-portail-fournisseur)
13. [Espace client](#13-espace-client)
14. [Application Android (Flutter)](#14-application-android-flutter)
15. [Évolution de l'application Windows](#15-évolution-de-lapplication-windows)
16. [RBAC étendu](#16-rbac-étendu)
17. [Sécurité, audit et sauvegardes](#17-sécurité-audit-et-sauvegardes)
18. [Migration des données existantes](#18-migration-des-données-existantes)
19. [Roadmap Phases 2 → 10 et scénarios de test](#19-roadmap-phases-2--10-et-scénarios-de-test)
20. [Risques et mesures](#20-risques-et-mesures)
21. [Prochaines étapes immédiates](#21-prochaines-étapes-immédiates)

---

## 1. Objet et principes directeurs

### 1.1 Objet

Transformer VAROTRA (application desktop Windows 100 % hors connexion) en une **plateforme
professionnelle de gestion commerciale** :

- multi-utilisateurs (rôles RBAC détaillés),
- multi-caisses (plusieurs caisses simultanées par magasin),
- multi-magasins (isolation stricte par magasin, supervision consolidée du propriétaire),
- avec serveur central (comptes, licences, synchronisation, commandes fournisseurs,
  notifications), portail fournisseur, espace client, application Android
  (gestionnaire de stock / fournisseur / client) et fonctionnement hors connexion complet
  avec synchronisation automatique sans doublon.

### 1.2 Principes directeurs (non négociables)

1. **Local-first** : l'application Windows reste 100 % fonctionnelle sans Internet dans les
   limites des fonctionnalités nécessitant un service distant. Aucune fonctionnalité locale
   existante ne dépend du cloud pour être opérationnelle.
2. **Évolution, pas réécriture** : les 16 services de `varotra-core`, les ~120 commandes
   Tauri, les 14 modules frontend et les 47 tables SQLite sont conservés. Les nouveautés
   s'ajoutent (crates `varotra-server`, `varotra-mobile`, modules front additionnels).
3. **Isolation multi-tenant stricte** : chaque donnée commerciale est rattachée à un
   magasin (`store_id`) ; un magasin ne peut jamais lire ni écrire les données d'un autre.
4. **Idempotence totale** : tous les identifiants sont déjà des UUID v4 en TEXT ; toute
   opération synchronisée est dédupliquable par son identifiant + type d'entité.
5. **Validation ≠ synchronisation** : synchroniser n'ajoute jamais de stock ; seule une
   réception physique validée augmente les quantités (règle déjà implémentée dans
   `purchasing.rs` via `goods_receipts`, conservée telle quelle).
6. **Traçabilité** : transactions financières et mouvements de stock jamais supprimés ;
   corrections par contre-passation (mécanisme `reversed` existant en comptabilité, étendu
   aux circuits de validation).
7. **Secrets** : aucune clé privée ni secret serveur dans les clients Windows ou Android ;
   licences et permissions vérifiées côté serveur.
8. **Pas de licence individuelle** : la licence appartient au magasin ; employés,
   fournisseurs et clients n'achètent jamais de licence.

---

## 2. Audit du projet existant

### 2.1 Architecture actuelle (vérifiée dans le dépôt)

Trois couches strictement séparées :

| Couche | Technologie | Contenu vérifié |
| --- | --- | --- |
| Interface | React 18 + TypeScript (Vite), zustand, i18next (fr/mg/en), react-router | 14 modules métier (`accounting`, `categories`, `customers`, `dashboard`, `finance`, `inventory`, `licenses`, `pos`, `products`, `purchases`, `reports`, `sales`, `settings`, `suppliers`), kit UI, graphiques SVG, écrans splash/assistant/connexion/licence |
| Glue | Tauri 2 (Rust) — `src-tauri` | Commandes IPC enregistrées dans `lib.rs`, sessions, gestion fichiers, bundle NSIS + MSI |
| Métier | `varotra-core` — Rust pur, sans UI | 16 services : `accounting`, `auth`, `backup`, `cash`, `catalog`, `demo`, `finance`, `inventory`, `maintenance`, `partners`, `pdf`, `purchasing`, `reports`, `sales`, `settings`, `store` + modules transverses (`licensing.rs`, `audit.rs`, `money.rs`, `db.rs`, `models.rs`, `errors.rs`) |

Workspace Cargo : `src-tauri` + `varotra-core` + `tools/license-generator` (keygen Ed25519
côté éditeur). Tests : 22 unitaires Rust, 19 d'intégration bout-en-bout (SQLite en
mémoire), 13 vitest frontend (dont parité i18n).

### 2.2 Base de données locale (10 migrations vérifiées)

Conventions globales (migration `0001_core.sql`) — **toutes favorables à la synchronisation** :

- IDs : **TEXT (UUID v4)** partout → déjà uniques mondialement, dédupliquables ;
- Montants : INTEGER en **unités mineures** (aucun flottant) ;
- Quantités : **milli-unités** (×1000) ;
- Taux : **points de base** ; facteurs de change ×1e6 ;
- Dates : **TEXT ISO-8601 UTC** → horodatage comparable sans conversion.

47 tables organisées en domaines :

| Domaine | Tables (vérifiées) |
| --- | --- |
| Noyau | `schema_migrations`, `app_meta`, `owners`, `stores`, `currencies`, `exchange_rates`, `users`, `roles`, `permissions`, `role_permissions`, `user_roles`, `licenses`, `license_activations`, `audit_logs`, `notifications`, `application_settings` |
| Référentiels | `units`, `unit_conversions`, `tax_rates`, `payment_modes`, `expense_categories`, `sequences` (déjà pourvu d'une colonne `store_id`) |
| Catalogue & stock | produits, variantes, codes-barres, historique de prix, `warehouses`, niveaux de stock, `stock_lots`, mouvements, transferts, inventaires |
| Achats | `suppliers`, documents fournisseurs, `purchase_orders` (statuts actuels : `draft/sent/partial/received/cancelled`), `purchase_items`, `goods_receipts`, `goods_receipt_items`, `supplier_payments` |
| Ventes | `sales` (avec `register_id` et `session_id` déjà référencés), `sale_items`, `sale_payments`, `refunds`, `refund_items`, `customer_payments`, `held_baskets`, `invoices` |
| Caisse | `cash_registers`, `cash_sessions` (fonds initial, comptage, écart, par mode), `cash_movements` |
| Finance & compta | `expenses`, `revenues`, `losses`, plan comptable, journaux, `accounting_periods`, écritures + lignes (avec `origin_type`/`origin_id`) |
| Divers | `backup_history` |

**Constats structurants :**

- Le schéma a été **préparé pour le multi-magasin** : `stores` (avec `owner_id`),
  `sequences.store_id`, `sales.register_id` — la caisse est déjà multi-registres dans le
  modèle de données.
- Les utilisateurs sont **locaux à l'installation** (Argon2id + PIN) — il
  faudra une stratégie de mapping vers les comptes centraux (§8.3).
- La licence est **Ed25519 hors connexion** : jeton `base64(payload).base64(signature)`,
  payload `{product, edition, license_type, licensee, install_id?, issued_at,
  expires_at?, features[]}`, clé publique intégrée, historique `license_activations`,
  une licence active à la fois, désactivation propre. Le champ `features: Vec<String>`
  permet déjà d'encadrer les fonctionnalités → extension naturelle pour les forfaits.

### 2.3 Sécurité actuelle (conservée)

Argon2id, anti-force brute (verrouillage temporaire), sessions 12 h glissantes, PIN
séparé, permissions vérifiées **côté backend** dans
chaque commande (`auth::require`), journal d'audit complet, requêtes paramétrées, fichiers
importés en liste blanche, sauvegardes locales vérifiées SHA-256.

### 2.4 Capacités comptables et règles métier déjà conformes au prompt maître

- Vente = une transaction SQLite (stock valorisé + paiements + écriture + facture) ;
- Comptabilité générée par événement, balance équilibrée par construction, clôture
  d'exercice, contre-passation avec statut `reversed` ;
- Stock FIFO/CUMP, lots & péremption FEFO, transferts, inventaire physique, pertes
  traçables ;
- Réceptions partielles/complètes + lots à la réception + dettes & paiements fournisseurs
  (le stock n'augmente **jamais** automatiquement à la commande — règle §9 du prompt
  déjà respectée) ;
- Crédits clients suivis séparément des ventes encaissées (`customer_payments`,
  limites de crédit).

---

## 3. Couverture des exigences cibles et écarts

Lecture du prompt maître exigence par exigence :

| Exigence cible | État actuel | Écart | Traitement |
| --- | --- | --- | --- |
| Caisse POS, paiements mixtes, sessions | Complet | — | Conservé, étendu multi-caisses (§11) |
| Produits, stock FIFO/CUMP/FEFO, inventaires | Complet | — | Conservé |
| Achats / réceptions / dettes | Complet (statuts PO limités) | Statuts PO à étendre à 14 états + circuit de validation fournisseur | §12 |
| Clients & crédits | Complet | — | Conservé |
| Comptabilité, clôtures, corrections tracées | Complet | Rapprochements multi-caisses à consolider | §11, §19 Ph.7 |
| Rapports + exports | Complet | Rapports consolidés multi-magasins | §19 Ph.9 |
| Sécurité, RBAC ~40 permissions, audit | Complet | RBAC à étendre (nouveaux modules) | §16 |
| Licence Ed25519 | Complet (hors connexion) | Licence **par magasin** + forfaits + validation centrale | §9 |
| Multi-magasins / multi-tenant | `stores`/`owners` existent mais mono-magasin par installation | Serveur central + sélection de magasin + vue consolidée | §5–§7 |
| Comptes centraux / invitations / appareils | Utilisateurs locaux uniquement | Serveur d'identité + invitations + gestion d'appareils | §6, §9.4, §9.5 |
| Synchronisation hors connexion | Absente (mais conventions de données prêtes) | Moteur événementiel bidirectionnel | §10 |
| Multi-caisses simultanées | Modèle de données prêt, UI mono-caisse | Attribution caisse↔appareil↔caissier, consolidation | §11 |
| Portail fournisseur | Fournisseurs = fiches locales | Comptes fournisseurs globaux + partenariats + flux commandes | §12 |
| Espace client | Clients = fiches locales | Comptes clients globaux + tickets numériques + fidélité | §13 |
| Android (3 profils) | Absent | Application Flutter unique, 3 expériences | §14 |
| Notifications centralisées | Table locale existante | Centre de notifications serveur + push FCM | §6.4, §14 |
| Administration éditeur | `tools/license-generator` CLI | Console éditeur web | §6.4 |

---

## 4. Décisions d'architecture (ADR)

### ADR-01 — Serveur central en Rust (Axum)

- **Contexte** : la logique métier validée est en Rust (`varotra-core`). Les règles
  monétaires (unités mineures, bp, arrondi demi-supérieur) sont testées en Rust et en TS.
- **Décision** : nouveau crate `varotra-server` (Axum + Tokio) dans le workspace Cargo.
- **Justification** : réutilisation directe des types et règles (`money.rs` partagé),
  un seul langage backend, binaire unique déployable, performances et empreinte mémoire
  adaptées à un petit hébergement, typage partagé avec le client Windows.
- **Conséquence** : les règles monétaires critiques (recalcul serveur des totaux lors de
  l'ingestion de ventes) sont factorisées dans un crate partagé `varotra-money` extrait de
  `varotra-core` (sans casser ce dernier, qui le réimporte).

### ADR-02 — PostgreSQL pour la base centrale

- **Contexte** : la base locale reste SQLite (WAL) — inchangée. La base centrale doit
  gérer des écritures concurrentes de plusieurs magasins et une isolation stricte.
- **Décision** : PostgreSQL ≥ 15, accès via **SQLx** (requêtes compilées vérifiées,
  transactions), **Row-Level Security** sur les tables métier comme seconde barrière
  après le contrôle applicatif par `store_id`.
- **Justification** : standard SaaS multi-tenant, JSONB pour les charges utiles de sync,
  RLS native, sauvegardes `pg_dump` éprouvées.

### ADR-03 — Application Android en Flutter

- **Contexte** : le prompt exige une vraie expérience tactile (pas une WebView), 3 profils,
  scan codes-barres, push, hors connexion partiel.
- **Décision** : une seule application Flutter (APK/AAB), 3 packages d'expériences selon
  le rôle du compte connecté ; Dart FFI **non nécessaire** — la logique métier mobile
  réplique les règles via un client REST typé ; le scan utilise ML Kit, le push FCM.
- **Justification** : base de code unique Android/iOS, écosystème mature scan/push/offline,
  performances natives.
- **Conséquence** : l'arithmétique monétaire est réimplémentée en Dart avec les mêmes
  tests croisés que TypeScript (vectors partagés dans `docs/tests-vectors.json`).

### ADR-04 — Licences hybrides : Ed25519 hors connexion + validation centrale

- **Contexte** : activation hors connexion actuelle fiable et testée ; la cible exige une
  gestion centrale (forfaits, suspensions, révocation, appareils).
- **Décision** :
  - le **serveur central devient le signataire** des licences (la clé privée reste côté
    éditeur ; le serveur éditeur la détient via variable d'environnement) ;
  - le payload Ed25519 est **étendu** : `store_id`, `store_code`, `plan_code`, `features`,
    `issued_at`, `expires_at`, `max_devices` ;
  - l'application Windows vérifie la signature localement (comportement actuel conservé) ;
  - quand Internet est disponible, l'app rafraîchit périodiquement le statut (suspension,
    renouvellement, révocation) et encaisse une **période de grâce configurable** avant
    restriction ;
  - aucune suppression de données, jamais, quel que soit le statut de licence.

### ADR-05 — Base locale SQLite inchangée dans son principe

Migrations versionnées continue (0008+), mêmes conventions (UUID, unités mineures, ISO
UTC). Les nouvelles tables locales sont listées en §8.2. **Aucune donnée existante n'est
réinitialisée** ; les migrations sont additives et testées contre les 19 tests
d'intégration existants.

### ADR-06 — Isolation multi-tenant à double barrière

1. **Applicative** : chaque requête porte `store_id` résolu depuis le jeton d'accès — le
   serveur ne fait jamais confiance au `store_id` envoyé par le client pour la lecture ;
2. **Base** : PostgreSQL RLS (`USING (store_id = current_setting('app.store_id')::uuid)`)
   comme filet de sécurité contre une régression applicative.

### ADR-07 — Synchronisation événementielle append-first

Les entités commerciales critiques (ventes, paiements, mouvements de stock, écritures)
sont **append-only** : une correction = un nouvel événement qui contre-passe, jamais une
réécriture. Les entités descriptives (produits, clients, paramètres) utilisent des
versions (`updated_at` + `row_version`) avec règles de conflit dédiées (§10.4).

---

## 5. Architecture cible — vue d'ensemble

```
                        ┌──────────────────────────────────────────────┐
                        │              CONSOLE ÉDITEUR (web)           │
                        │  licences · forfaits · magasins · paiements  │
                        │  appareils · support journalisé · stats      │
                        └──────────────────────┬───────────────────────┘
                                               │ HTTPS
┌──────────────────────────────┐               │
│  WINDOWS VAROTRA (évolué)    │               ▼
│  React + Tauri 2             │        ┌──────────────────────────────┐
│  ├─ modules existants (14)   │        │   varotra-server (Rust Axum) │
│  ├─ + Plateforme / Sync      │◀──────▶│   auth · licences · magasins │
│  ├─ + multi-caisses          │  REST  │   sync · fournisseurs ·      │
│  └─ SQLite local (47+N tbl)  │  +WS   │   clients · notifications    │
└──────────────────────────────┘        │   PostgreSQL 15 (RLS)        │
                                        └──────────┬───────────────────┘
┌──────────────────────────────┐                   │
│  ANDROID (Flutter, 1 APK)    │                   ▼
│  ├─ profil Gestionnaire stock│◀──────────────────┤
│  ├─ profil Fournisseur       │     REST + FCM    ├───────────────┐
│  └─ profil Client            │                   │               │
│  cache local (drift)         │        ┌──────────▼──────┐ ┌──────▼─────────┐
└──────────────────────────────┘        │ Fichiers/docs   │ │ Notifications  │
                                        │ (S3-compatible) │ │ push FCM       │
                                        └─────────────────┘ └────────────────┘
```

### 5.1 Responsabilités

| Composant | Responsabilités |
| --- | --- |
| `varotra-core` (existant) | Logique métier locale, transactions SQLite, comptabilité, PDF, licences (vérification) |
| `varotra-server` (nouveau) | Identité globale, magasins, licences, invitations, appareils, synchronisation, commandes fournisseurs multi-parties, espace client, notifications, audit central, console éditeur (API) |
| Client Windows (évolué) | + écran « Plateforme » (connexion compte, invitation des employés, appareils, état de sync), + sélection de magasin (propriétaire multi-magasins), + multi-caisses, + panneau d'administration des licences par magasin |
| Application Android (nouveau) | 3 expériences par rôle, cache local, sync, scan, push |
| Console éditeur (nouveau) | Gestion licences/forfaits/magasins/paiements/support (web admin) |

### 5.2 Flux métier clé — commande fournisseur connectée (exemple cible)

1. L'administrateur Windows crée la commande (module Achats existant enrichi) → statut
   `draft`, puis `pending_send` → envoi au serveur (ou file d'attente hors connexion).
2. Le serveur crée la commande côté plateforme, notifie le fournisseur (FCM + app).
3. Le fournisseur (Android) accepte / refuse avec motif / accepte partiellement / propose
   modifications (qté, prix, délai) → **les propositions restent en attente d'approbation
   du magasin**.
4. Le magasin approuve ou demande une correction → statut `accepted`/`partially_accepted`.
5. Le fournisseur expédie (`shipped`) et transmet documents (confirmation, pro forma,
   facture définitive, bon de livraison).
6. Le gestionnaire de stock (Windows ou Android) voit la commande dans « Réceptions
   attendues », réceptionne physiquement (scan, qtés, lots, photos, anomalies) → la
   réception validée met à jour le stock **localement d'abord**, puis se synchronise.
7. Les écarts importants remontent à l'administrateur (notification + statut dédié).

Aucune de ces étapes ne casse le flux local existant : en mode hors connexion, la commande
est créée locale (`sent` différé) et le circuit reprend dès la reconnexion.

---

## 6. Serveur central `varotra-server`

### 6.1 Structure du crate (ajouté au workspace Cargo)

```
varotra-server/
├── Cargo.toml              # axum, tokio, sqlx(postgres), jsonwebtoken, argon2,
│                           # tower-http (trace, cors, rate-limit), utoipa (OpenAPI)
└── src/
    ├── main.rs             # bootstrap, config (env), migrations sqlx, serveur
    ├── config.rs           # DATABASE_URL, JWT secrets, TLS, grace period, plans
    ├── db.rs               # pool SQLx, migrations, RLS helpers
    ├── errors.rs           # erreurs → réponses HTTP typées
    ├── middleware/
    │   ├── auth.rs         # vérification JWT, résolution store_id, permissions
    │   ├── ratelimit.rs    # limitation des tentatives de connexion et des API
    │   └── audit.rs        # journalisation serveur de chaque opération sensible
    ├── routes/
    │   ├── auth.rs         # /v1/auth/*  (comptes globaux, refresh, sessions)
    │   ├── stores.rs       # /v1/stores/* (création, code magasin, consolidation)
    │   ├── memberships.rs  # /v1/stores/{id}/members, invitations
    │   ├── devices.rs      # /v1/devices/*  (enrollment, révocation, sessions)
    │   ├── licenses.rs     # /v1/licenses/* (activation, statut, renouvellement)
    │   ├── sync.rs         # /v1/sync/*    (push, pull, ack, conflits)
    │   ├── purchasing.rs   # /v1/orders/*   (circuit fournisseur)
    │   ├── suppliers.rs    # /v1/supplier/* (portail fournisseur)
    │   ├── customers.rs    # /v1/customer/* (espace client)
    │   ├── notifications.rs# /v1/notifications/* + push FCM
    │   └── admin.rs        # /v1/admin/*   (console éditeur, support journalisé)
    ├── domain/
    │   ├── plans.rs        # forfaits et limites (configurables, en base)
    │   ├── licensing.rs    # signature Ed25519 des jetons, cycle de vie
    │   ├── sync_engine.rs  # déduplication, conflits, curseurs
    │   └── rbac.rs         # permissions côté serveur (miroir des ~40 + nouveaux)
    └── docs/               # OpenAPI généré (utoipa) servi sur /swagger
```

### 6.2 Stack et exigences techniques

- **Axum 0.7+ / Tokio**, TLS terminé au reverse-proxy (Caddy/Nginx) ou natif ;
- **SQLx** PostgreSQL avec migrations versionnées `varotra-server/migrations/` ;
- **JWT court (15 min) + refresh token** révocable (rotation), sessions persistées ;
- **Argon2id** pour les comptes centraux (même crate que le client) ;
- **utoipa + Swagger UI** : API documentée automatiquement (exigence « API documentée ») ;
- Limitation de débit par IP et par compte ; verrouillage progressif (comme le client) ;
- Validation systématique des entrées (serde + règles) ; erreurs typées sans détails
  internes ;
- Logs structurés (tracing) + journal d'audit en base (§17) ;
- Tests : unitaires (plans, licences, conflits) + intégration (reqwest → app Axum sur
  Postgres jetable) couvrant les 25 scénarios du prompt maître §26.

### 6.3 Authentification et comptes globaux

- Un compte **utilisateur global** (email/téléphone + mot de passe Argon2id) peut être
  membre de **plusieurs magasins** avec un rôle et des permissions par magasin
  (`user_store_memberships`) — c'est la base du propriétaire multi-magasins et de
  l'employé transféré.
- Le jeton d'accès contient : `user_id`, `store_id` actif (sélectionnable), rôle, version
  des permissions ; le changement de magasin = nouvel échange de jeton (contexte
  revalidé côté serveur).
- Le fournisseur et le client utilisent le même service d'identité mais des types de
  comptes distincts (`account_type: user | supplier | customer`), jamais des comptes
  magasin.
- **Le code magasin n'est jamais un mécanisme d'authentification** (règle absolue 16) : il
  sert uniquement d'identifiant lisible ; toute adhésion passe par une invitation
  sécurisée à usage unique (§9.4).

### 6.4 API — inventaire principal (v1)

| Domaine | Endpoints (résumé) | Consommateurs |
| --- | --- | --- |
| Auth | `POST /v1/auth/register`, `POST /v1/auth/login`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `GET /v1/auth/me` | Windows, Android, console |
| Magasins | `POST /v1/stores`, `GET /v1/stores`, `GET /v1/stores/{id}`, `GET /v1/stores/{id}/consolidated` | Windows (propriétaire), console |
| Membres | `POST /v1/stores/{id}/invitations`, `GET .../members`, `PATCH .../members/{uid}` (rôle, suspension) | Windows |
| Appareils | `POST /v1/devices/enroll`, `GET /v1/devices`, `POST /v1/devices/{id}/revoke`, `GET .../sessions` | Windows, Android |
| Licences | `POST /v1/licenses/activate`, `GET /v1/licenses/status`, `POST /v1/licenses/refresh` | Windows, Android |
| Sync | `POST /v1/sync/push`, `POST /v1/sync/pull`, `POST /v1/sync/ack`, `GET /v1/sync/conflicts` | Windows, Android |
| Achats | `POST /v1/purchase-orders`, `POST /v1/purchase-orders/{id}/send`, `POST .../accept`, `.../reject`, `.../propose-change`, `.../approve-change`, `.../ship`, `.../documents` | Windows ↔ Android fournisseur |
| Portail fournisseur | `GET /v1/supplier/partnerships`, `GET .../orders`, `POST .../documents`, `GET .../payments` | Android fournisseur |
| Espace client | `GET /v1/customer/stores`, `GET .../catalog` (produits autorisés), `GET .../purchases`, `.../tickets`, `.../loyalty`, `POST .../orders` (réservation) | Android client |
| Notifications | `GET /v1/notifications`, `POST .../{id}/read`, `POST /v1/push/register` | tous |
| Console éditeur | `POST /v1/admin/licenses`, `PATCH .../suspend`, `.../renew`, `GET /v1/admin/stores`, `.../payments`, `POST .../support-access` (temporaire journalisé) | console |
| Rapports consolidés | `GET /v1/reports/sales`, `/stock`, `/finance`, `/purchases` (filtres période/caisse/utilisateur/magasin) | Windows |

Versionnement d'API : préfixe `/v1/`, évolution additive uniquement, dépréciations
annoncées (exigence « gestion des versions API »).

---

## 7. Base de données centrale (PostgreSQL)

Deux familles de tables : **plateforme** (sources de vérité serveur) et **métier
synchronisé** (projections des données locales, alimentées uniquement par le moteur de
sync, jamais écrites directement par les clients).

### 7.1 Tables plateforme

```sql
stores(id PK uuid, owner_account_id FK, store_code UNIQUE, name, legal_name, shop_type,
       address, city, region, country, phone, email, nif, stat, main_currency, timezone,
       created_at, updated_at, status);

account_users(id PK, email UNIQUE, phone, password_hash, full_name, account_type
       /* user|supplier|customer */, supplier_id NULL, customer_id NULL, is_active,
       failed_attempts, locked_until, created_at, updated_at);

user_store_memberships(id PK, user_id FK, store_id FK, role_code, permission_overrides
       JSONB, status /* active|suspended */, UNIQUE(user_id, store_id));

store_invitations(id PK, store_id FK, email_or_phone, role_code, permission_overrides
       JSONB, token_hash UNIQUE, expires_at, accepted_at, accepted_by, status, created_by);

devices(id PK, user_id FK, store_id FK, platform /* windows|android */, device_name,
       hardware_id, push_token, status /* active|revoked */, enrolled_at, last_seen_at);

device_sessions(id PK, device_id FK, refresh_token_hash, created_at, expires_at,
       revoked_at, revoked_reason);

license_plans(code PK, name, max_registers, max_stores, max_users, cloud_storage_mb,
       features JSONB, retention_days, price, currency, is_active);

store_licenses(id PK, store_id FK, plan_code FK, status /* pending|active|expired|
       suspended|terminated */, issued_at, activated_at, expires_at, grace_until,
       max_devices, token, payload JSONB, signature, created_at, updated_at);

license_payments(id PK, store_license_id FK, amount, currency, method, reference,
       paid_at, recorded_by);

license_history(id PK, store_license_id FK, event /* issued|activated|renewed|suspended|
       reactivated|expired|terminated|rejected */, detail JSONB, actor, occurred_at);

supplier_accounts(id PK, company_name, contact_name, email UNIQUE, phone, address,
       tax_id, status, created_at, updated_at);

supplier_store_relationships(id PK, supplier_id FK, store_id FK,
       status /* pending|active|suspended|ended */, commercial_terms JSONB,
       associated_at, UNIQUE(supplier_id, store_id));

customer_accounts(id PK, email_or_phone UNIQUE, full_name, status, loyalty_policy JSONB,
       created_at, updated_at);

customer_store_relationships(id PK, customer_id FK, store_id FK, status,
       features_enabled JSONB,   -- options activées par le magasin
       loyalty_points, credit_limit, credit_balance, associated_at);
```

### 7.2 Tables métier synchronisées (projections)

Miroirs des tables locales existantes, avec `store_id NOT NULL` et contraintes
d'idempotence, pour : `products`, `product_variants`, `product_barcodes`, `categories`,
`brands`, `warehouses`, `stock_levels`, `stock_lots`, `stock_movements`, inventaires,
`stock_transfers` (+items), `customers` (fiches locales ↔ comptes clients liés),
`suppliers` (fiches ↔ comptes), `purchase_orders` (+items, statuts étendus §12),
`goods_receipts` (+items), `supplier_payments`, `sales`, `sale_items`, `sale_payments`,
`refunds` (+items), `customer_payments`, `cash_registers`, `cash_sessions`,
`cash_movements`, `expenses`, `revenues`, `losses`, `invoices`, `accounting_entries`
(+lines), `notifications`, `audit_logs`.

Règles communes : PK UUID identiques aux UUID locaux, `store_id` indexé sur toutes les
tables, `row_version` + `updated_at`, suppression logique (`deleted_at`) — **jamais de
suppression physique** des données commerciales.

### 7.3 Tables de synchronisation

```sql
sync_events(id PK uuid, store_id FK, device_id FK, entity_type, entity_id,
       operation /* upsert|delete|compensate */, payload JSONB, local_seq BIGINT,
       occurred_at, received_at,
       UNIQUE(entity_type, entity_id, local_seq));        -- déduplication

sync_acks(id PK, event_id FK, device_id FK, acked_at);    -- accusés par appareil

device_cursors(device_id, store_id, entity_type, last_seq, updated_at);  -- pull incrémental

sync_logs(id PK, store_id, device_id, direction, started_at, finished_at, pushed,
       pulled, failed, conflicts, status, detail JSONB);

sync_conflicts(id PK, store_id, entity_type, entity_id, local_payload JSONB,
       remote_payload JSONB, rule_applied, resolution /* auto|manual */, resolved_by,
       resolved_at, created_at);
```

### 7.4 Portails

Tables spécifiques aux circuits multi-parties : `purchase_order_status_history`
(historisation obligatoire de chaque changement), `purchase_order_proposals`
(modifications proposées par le fournisseur, approuvées côté magasin),
`supplier_documents` (confirmation / pro forma / facture définitive / bon de livraison /
liste produits / autre, avec statut de vérification et motif de rejet),
`customer_orders` (réservations / préparations, statuts, magasin émetteur),
`commercial_messages` (messagerie commerciale par commande et par partenariat).

### 7.5 Contraintes transverses

- FK systématiques, `ON DELETE RESTRICT` sur les données commerciales ;
- Index sur `(store_id, created_at)`, `(store_id, entity_type)` ;
- RLS activée sur toutes les tables métier et portails (ADR-06) ;
- Numérotation des documents côté magasin (séquences locales existantes) conservée — le
  serveur ne réattribue jamais les numéros.

---

## 8. Évolution de la base locale (SQLite)

### 8.1 Ce qui existe déjà et reste inchangé

UUID v4 partout, unités mineures, ISO UTC, `sequences.store_id`, `cash_registers`,
`sales.register_id`, comptabilité événementielle, licences Ed25519. Les 19 tests
d'intégration existants continuent de passer à chaque migration.

### 8.2 Nouvelles migrations locales (0008+)

| Migration | Contenu |
| --- | --- |
| `0008_platform.sql` | `central_accounts` (mapping compte global ↔ utilisateur local), `store_binding` (rattachement de l'installation à un `store_id` central + `store_code`), `invitation_redemptions` |
| `0009_sync.sql` | `sync_queue(id, entity_type, entity_id, operation, payload, created_at, attempts, last_error, status /* pending|sending|synced|failed|conflict */)`, `sync_state(store_id, last_pull_at, cursors JSONB)`, `sync_journal` |
| `0010_registers.sql` | `register_bindings(register_id, device_hardware_id UNIQUE)` — attribution caisse ↔ appareil, colonne `assigned_user` ; index sessions par registre |
| `0011_orders_platform.sql` | statuts étendus `purchase_orders.status` (valeurs additives), `po_status_history`, `po_proposals`, `po_documents` |
| `0012_customer_portal.sql` | `customer_portal_links(customer_id, customer_account_id)` — liaison fiche locale ↔ compte client global ; `loyalty_ledger` |
| `0013_suppliers_portal.sql` | `supplier_portal_links(supplier_id, supplier_account_id)` |

Toutes additives, en transaction, testées contre les scénarios de non-régression.

### 8.3 Mapping comptes locaux ↔ comptes centraux

- L'administrateur local existant devient le **propriétaire** : à la première connexion
  plateforme, son compte global est lié à son compte local (`central_accounts.local_user_id`).
- Les employés locaux existants sont **invités** (email/téléphone) ; à l'acceptation,
  leur compte global est lié à leur compte local (rôles et permissions locaux conservés).
- Tant que le magasin n'est pas rattaché à la plateforme, **tout fonctionne exactement
  comme aujourd'hui** (aucun comportement dégradé).

---

## 9. Système de licences hybride par magasin

### 9.1 Modèle commercial

- La licence appartient au **magasin**. Tous les utilisateurs autorisés du magasin
  utilisent les applications sans licence individuelle.
- Forfaits (`license_plans`) configurables côté serveur : nombre de caisses, nombre de
  magasins (pour l'espace propriétaire), nombre d'utilisateurs, stockage cloud,
  fonctionnalités avancées, conservation de l'historique.
- Application des limites : côté serveur (refus d'invitation au-delà de `max_users`,
  refus d'enrôlement de caisse au-delà de `max_registers`) + côté client (UI grisée, mais
  jamais seule — le serveur reste la vérité).

### 9.2 Cycle de vie

`pending → active → (expired | suspended | terminated)` avec renouvellement et
réactivation. **Période de grâce configurable** (`grace_until`) : en cas d'expiration ou
d'indisponibilité du serveur, le logiciel continue de fonctionner selon la politique
choisie par l'éditeur (par défaut : caisse autorisée, modules d'administration signalés).
**Aucune expiration ne supprime des données**, locales ou distantes (règle absolue 11).
Les comptes fournisseurs et clients survivent à la suspension d'un magasin : seul
l'accès **au magasin concerné** suit les règles de suspension (règle absolue 10,
scénario 19).

### 9.3 Jeton étendu (payload cible, compatible avec l'existant)

```json
{
  "product": "VAROTRA",
  "edition": "Standard",
  "license_type": "term",
  "licensee": "Épicerie Analakely",
  "store_id": "uuid",
  "store_code": "VTR-8F3K2",
  "plan_code": "pro-2026",
  "features": ["pos", "inventory", "accounting", "sync", "supplier-portal"],
  "max_devices": 5,
  "issued_at": "2026-12-11",
  "expires_at": "2027-12-11"
}
```

L'application Windows vérifie la signature avec la clé publique intégrée (code existant
`licensing.rs` conservé — les champs additionnels sont tolérés par serde via champs
optionnels à ajouter). La rotation des clés reste documentée (`docs/LICENSING.md`).

### 9.4 Codes magasin et invitations

- Le **code magasin** (ex. `VTR-8F3K2`) identifie, n'authentifie pas.
- Invitation créée par le propriétaire (Windows → Administration > Utilisateurs > Ajouter)
  : nom, email/téléphone, rôle, permissions, magasin. Le serveur génère un **jeton
  d'invitation** (hashé en base, lien + code temporaire, expiration, usage unique).
- L'employé installe l'app → crée/connecte son compte → saisit le code d'invitation →
  le serveur vérifie l'invitation **et** la licence du magasin → associe le compte →
  charge rôles et permissions → l'app est activée. **Aucune clé de licence supplémentaire
  n'est demandée** et connaître le code magasin ne suffit jamais pour rejoindre.

### 9.5 Appareils

- Enrollment Windows/Android (`devices`) lié à l'utilisateur et au magasin ;
- Historique des connexions (`device_sessions`), révocation et déconnexion à distance
  (invalide refresh tokens + notifie l'app) ;
- Limite `max_devices` par forfait ; un employé suspendu perd ses autorisations **même si
  son application reste installée** (suspension de membership vérifiée à chaque refresh
  de jeton et à chaque push de sync).

---

## 10. Moteur de synchronisation et mode hors connexion

### 10.1 Principe général

Événements append-first, curseurs par appareil, accusés de réception, déduplication par
identifiants UUID. Le client Windows reste la source d'exécution locale (transactions
SQLite existantes) ; le serveur central est la source de **consolidation et de
coordination** multi-parties.

### 10.2 Flux d'upload (client → serveur)

1. L'opération locale réussit (transaction SQLite, UUID déjà attribué) ;
2. Un événement est inséré dans `sync_queue` (payload = entité sérialisée + signature
   d'intégrité) ;
3. Un worker client envoie par lots `POST /v1/sync/push` (ordre par entité : écritures
   comptables et ventes avant paramètres) ;
4. Le serveur vérifie permissions + licence + validité, déduplique
   (`UNIQUE(entity_type, entity_id, local_seq)`), applique en transaction,
   retourne les accusés et, en cas d'échec métier, une erreur typée ;
5. Le client marque `synced` / `failed` / `conflict` et expose les indicateurs (§10.5).

### 10.3 Flux de download (serveur → client)

- Pull incrémental par curseur (`device_cursors`) — le client ne reçoit que le delta ;
- Cibles du pull : commandes fournisseurs (statuts, propositions, documents),
  invitations, comptes/permissions mis à jour, licences, notifications, données des
  autres magasins du même propriétaire (vue consolidée, uniquement côté propriétaire) ;
- Chaque accusé (`ack`) met à jour les curseurs du serveur.

### 10.4 Gestion des conflits (règles par type — jamais de LWW universel)

| Type de données | Règle |
| --- | --- |
| Ventes / paiements / écritures | **Append-only immuable** : un conflit est impossible par conception (identifiants UUID distincts) ; le serveur rejette uniquement les violations d'intégrité |
| Paiements | Dédupliqués par UUID + contrainte ; jamais dupliqués par un retry |
| Mouvements de stock | Événements ordonnés par `occurred_at` puis `local_seq` ; l'historique est complet, jamais écrasé |
| Produits / clients / fournisseurs (descriptif) | Version par entité (`row_version`, `updated_at`) : fusion champ à champ quand les champs modifiés sont disjoints ; sinon conflit manuel |
| Inventaires concurrents | Conflit **signalisé** (résolution manuelle par le gestionnaire, l'administrateur arbitre) |
| Commandes fournisseurs | Le circuit de validation fait autorité : les propositions du fournisseur attendent l'approbation du magasin ; jamais d'écrasement direct |
| Paramètres administratifs | Version + permissions : le serveur refuse l'écriture si version obsolète |
| Clôtures de caisse | Append-only ; les écarts restent historisés |

Toutes les résolutions (auto ou manuelles) sont tracées dans `sync_conflicts` + audit.

### 10.5 Indicateurs UI (Windows et Android)

États affichés : `synchronisé` / `en attente (n)` / `synchronisation en cours` /
`échec (n)` / `conflit à résoudre (n)`, dernière synchronisation par appareil, bouton
« relancer », détail des erreurs pour l'administrateur. Panneau Windows : file locale,
journal des synchronisations (`sync_journal`), relance ciblée.

### 10.6 Coupures réseau

Aucune vente n'est jamais bloquée par le réseau (elles ne dépendent que de SQLite). Les
opérations nécessitant le serveur (envoi de commande, invitations, pull) sont mises en
file et rejouées avec back-off exponentiel. Les identifiants garantissent l'absence de
doublon après reprise (scénarios 6 et 7 du prompt maître).

---

## 11. Gestion multi-caisses

- **Modèle** : `cash_registers` existe déjà ; ajout de `register_bindings`
  (caisse ↔ appareil Windows unique) et de l'affectation du caissier autorisé par caisse.
- **Sessions** : chaque caissier ouvre sa session sur sa caisse (fonds initial, comptage,
  écart — fonctionnalités existantes conservées) ; les sessions sont par (caisse,
  caissier) et consolidables par magasin.
- **Synchronisation** : chaque vente porte déjà `register_id`/`session_id` → le tableau
  de bord central et le comptable consolident par caisse et par caissier.
- **Comptabilité** : les clôtures restent des écritures par caisse (6582/7581 pour les
  écarts) ; la consolidation n'affecte pas le grand livre (mêmes écritures, plus de
  dimensions de reporting).
- **Limites de forfait** : le serveur refuse l'enrôlement d'une caisse au-delà de
  `max_registers`.

---

## 12. Portail fournisseur

> **État du produit :** cette conception décrit le portail historique, qui n'est plus
> proposé dans le client VAROTRA desktop. Les fournisseurs, commandes, réceptions,
> documents et paiements sont gérés dans les modules locaux. Le client ne crée plus de
> partenariat en ligne et n'envoie pas de commande au fournisseur. Les routes serveur
> historiques sont conservées pour compatibilité et ne sont plus utilisées par le client.

- **Comptes fournisseurs globaux** (`supplier_accounts`), indépendants des licences
  magasin (règle absolue 10). Un fournisseur travaille avec plusieurs magasins via
  `supplier_store_relationships` (statuts : pending / active / suspended / ended,
  conditions commerciales JSONB, historique).
- **Association magasin** : le magasin invite le fournisseur (code de partenariat) ou le
  fournisseur demande ; l'administrateur du magasin approuve.
- **Catalogues et prix** : le fournisseur publie son catalogue ; les prix restent des
  propositions — le magasin valide ses prix d'achat (pas d'écrasement silencieux).
- **Circuit de commande** (cf. §5.2) avec les **14 statuts** cibles :
  `draft, pending_send, sent, received_by_supplier, accepted, partially_accepted,
  rejected, preparing, shipped, in_delivery, partially_received, fully_received,
  closed, cancelled` + historisation complète (`po_status_history`).
- **Documents** : confirmation, pro forma, facture définitive, bon de livraison, liste
  produits, autres — associés à la commande, vérifiables par l'administrateur
  (accepter / rejeter avec motif / demander correction).
- **Messagerie commerciale** par commande et par partenariat.
- **Isolation** : le fournisseur ne voit que les commandes, documents et paiements des
  partenariats actifs — jamais les données privées des magasins (règle absolue 8,
  scénarios 15–16).
- **Réception** : inchangée côté gestionnaire de stock (flux existant + scan + lots +
  photos + anomalies Android, §14).

---

## 13. Espace client

- **Comptes clients globaux gratuits** (`customer_accounts`), associables à plusieurs
  magasins (`customer_store_relationships`) — aucune licence (règles absolues 9/11).
- **Visibilité** : le magasin active/désactive les fonctionnalités exposées
  (`features_enabled`) : catalogue, prix, disponibilités, promotions, commande/réservation,
  fidélité. Le client ne voit **jamais** les données commerciales privées du magasin
  (coûts, marges, dettes).
- **Tickets numériques** : les factures/tickets existants (PDF 58/80 mm) sont référencés
  dans l'espace client du magasin concerné.
- **Crédits et paiements** : consultation du solde et de l'historique des remboursements
  (données issues de `customer_payments` existantes, exposées via API filtrée).
- **Fidélité** : `loyalty_ledger` par magasin (points gagnés/utilisés), politique
  configurable par magasin.
- **Commandes clients** : préparation / réservation avec statuts et notifications
  (`customer_orders`), sans paiement en ligne dans la v1 (paiement en caisse, modes
  existants).

---

## 14. Application Android (Flutter)

### 14.1 Structure

```
varotra-mobile/
├── lib/
│   ├── core/            # client API typé (dio), stockage sécurisé, sync engine,
│   │                    # money.dart (unités mineures, tests croisés), i18n fr/mg/en
│   ├── features/
│   │   ├── auth/        # connexion, invitation, sélection de magasin
│   │   ├── stock/       # expérience gestionnaire de stock
│   │   ├── supplier/    # expérience fournisseur
│   │   └── customer/    # expérience client
│   ├── data/            # cache local drift (SQLite embarqué), sync_queue
│   └── push/            # FCM
└── android/             # build APK/AAB
```

Un seul APK : au login, le serveur renvoie `account_type` → l'app installe l'expérience
correspondante (navigation tactile dédiée, aucune WebView de l'app Windows).

### 14.2 Expériences par profil (selon prompt maître §10–12, §22)

| Profil | Écrans |
| --- | --- |
| **Gestionnaire de stock** | Accueil (dashboard), produits, stock, commandes approuvées, livraisons attendues, réception (scan ML Kit, quantités, lots, péremption, photos, anomalies), inventaire physique, historique des mouvements, notifications, profil — mode hors connexion pour inventaires/réceptions (file locale, sync sans doublon) |
| **Fournisseur** | Accueil, magasins partenaires (sélection), commandes (accepter/refuser/partiel/modifier), livraisons, documents (upload), factures, catalogue & prix, paiements, messagerie, notifications, historique |
| **Client** | Accueil, magasins, catalogue (prix/dispo/promos), commandes & réservations, historique d'achats, tickets numériques, crédits, fidélité, notifications, préférences |

### 14.3 Plateformes techniques

- Auth = même service d'identité (JWT, refresh, device enrollment, révocation) ;
- Scan : ML Kit barcode ; photos : caméra + compression ; documents : upload vers
  stockage objet via URLs pré-signées (jamais de credentials dans l'app) ;
- Push FCM : chaque notification ouvre l'écran de l'opération concernée (deep link) ;
- Hors connexion : cache drift + `sync_queue` locale (mêmes principes que Windows) ;
- Mises à jour : vérification in-app (Play Store pour AAB, APK direct pour distribution
  contrôlée).

---

## 15. Évolution de l'application Windows

**Aucune fonctionnalité existante n'est retirée.** Ajouts :

1. **Écran « Plateforme »** : connexion au compte global, rattachement du magasin
   (migration opt-in §18), gestion des invitations, appareils connectés, état de
   synchronisation (§10.5), notifications.
2. **Sélecteur de magasin** pour les propriétaires multi-magasins + **vue consolidée**
   (tableau de bord multi-magasins, données via `/v1/reports/*`).
3. **Multi-caisses** : gestion des caisses (création, affectation appareil/caissier),
   écran de sélection de caisse à l'ouverture de session caisse.
4. **Achats enrichis** : statuts étendus, approbation des propositions fournisseur,
   vérification des documents, historique de circuit.
5. **Licences par magasin** : affichage du forfait, des limites et du statut ;
   renouvellement via console éditeur.
6. **Administration des utilisateurs** : liste des membres (comptes centraux + comptes
   locaux), suspension, rôles et permissions (existants + nouveaux modules).

---

## 16. RBAC étendu

### 16.1 Rôles cibles ↔ existant

| Rôle cible | Support actuel | Extension |
| --- | --- | --- |
| Administrateur / Propriétaire | admin existant | + gestion plateforme (invitations, appareils, licences), + multi-magasins |
| Gestionnaire de stock | permissions stock/inventaire existantes | + réceptions Android, + visibilité commandes approuvées |
| Comptable | permissions finance/compta | + rapprochements multi-caisses, + soumission de rapports |
| Caissier | POS + sessions | + caisse autorisée (binding), + historique personnel |
| Fournisseur | fiche locale seulement | Compte global + partenariats |
| Client | fiche locale seulement | Compte global + espace client |

### 16.2 Permissions

Les ~40 permissions existantes sont conservées telles quelles. Nouveaux codes (modules
`platform`, `purchasing`, `customer-portal`) : `platform.invite`,
`platform.devices.manage`, `platform.sync.view`, `platform.sync.retry`,
`purchasing.order.send`, `purchasing.proposal.approve`, `purchasing.document.verify`,
`customerportal.configure`, `reports.consolidated.view`, etc. Enforcement **double** :
chaque endpoint serveur vérifie (`middleware/auth.rs` + `rbac.rs`) et l'UI n'affiche que
ce qui est permis (`ne pas afficher les menus d'un rôle à un autre`). Les overrides par
membre (`permission_overrides`) permettent la personnalisation demandée
(consulter / créer / modifier / valider / annuler / supprimer / exporter / imprimer).

---

## 17. Sécurité, audit et sauvegardes

- **Transport** : HTTPS partout (TLS 1.2+), épinglage côté Android ;
- **Authentification** : Argon2id, anti-force brute serveur (comme client), JWT courts +
  refresh révocables, sessions expirées nettoyées, renouvellement de jetons ;
- **Appareils** : enrollment, révocation à distance, historique de connexions ;
- **Isolation** : double barrière (ADR-06) ; tests d'intrusion horizontale (magasin A ↔
  magasin B) automatisés en CI ;
- **Audit central** : chaque opération importante enregistre utilisateur, magasin,
  horodatage, appareil d'origine, type d'opération, ancienne/nouvelle valeur, motif ;
  l'audit local existant est conservé et synthétisé vers le serveur ;
- **Immutabilité** : transactions financières et mouvements de stock jamais supprimés ;
  annulations et corrections traçables (contre-passation) ;
- **Sauvegardes** : PostgreSQL `pg_dump` quotidien + archivage WAL ; sauvegardes locales
  existantes conservées ; procédure de restauration testée ;
- **Secrets** : uniquement en variables d'environnement serveur ; jamais dans les clients
  (règle absolue) ; clés de licence : privée = serveur/éditeur, publique = intégrée ;
- **Support éditeur** : accès temporaire, autorisé par le magasin, **journalisé** et
  borné dans le temps.

---

## 18. Migration des données existantes

**Principe : opt-in, réversible, sans perte.**

1. L'installation actuelle continue de fonctionner 100 % hors connexion, identique à
   aujourd'hui, tant que le propriétaire n'a pas rattaché son magasin.
2. Le rattachement (écran « Plateforme ») : création du compte propriétaire global →
   création du magasin sur le serveur (`store_code` attribué) → **import initial** : les
   données locales (catalogue, clients, fournisseurs, historique selon forfait) sont
   poussées via le moteur de sync en mode « initial load » (lots versionnés, reprise sur
   erreur, aucun doublon grâce aux UUID) ;
3. Les utilisateurs locaux sont invités et liés (§8.3) ;
4. L'`install.id` existant sert d'identifiant d'appareil (conçu pour survivre aux
   restaurations) ;
5. Aucune donnée locale n'est effacée : la base locale reste la base d'exécution ; le
   serveur reçoit une copie consolidée. En cas de rupture de la plateforme, le magasin
   continue de vendre hors connexion indéfiniment (scénario 22 : les données existantes
   sont conservées après migration).

---

## 19. Roadmap Phases 2 → 10 et scénarios de test

Chaque phase livre un logiciel **fonctionnel** et non-régressif (tests Rust + vitest +
nouveaux tests serveur/mobile). Les 25 scénarios obligatoires du prompt maître sont
répartis ci-dessous.

| Phase | Contenu | Scénarios couverts (§26 du prompt) |
| --- | --- | --- |
| **Ph.2 — Auth, magasins, licences** | Crate `varotra-server` (auth, stores, memberships, invitations, devices, licences hybrides), console éditeur v1, écran Windows « Plateforme » v1, migrations locales 0008 | 1, 2, 20, 21, 23 |
| **Ph.3 — Synchronisation** | `sync_engine` serveur + client Windows (queue, pull, ack, conflits, indicateurs), migrations 0009 | 6, 7, 13, 25 |
| **Ph.4 — Multi-caisses** | bindings caisse↔appareil↔caissier, sélection de caisse, consolidation, migrations 0010 | 5, 14 |
| **Ph.5 — Fournisseurs & achats** | comptes fournisseurs, partenariats, circuit de commande 14 statuts, documents, notifications, migrations 0011/0013 | 8, 9, 15, 16, 19 |
| **Ph.6 — Stock & Android gestionnaire** | app Flutter (profil stock), réceptions/inventaires/scan/offline | 3, 10, 11, 12 |
| **Ph.7 — Comptabilité consolidée** | rapprochements multi-caisses, validation/clôture côté plateforme, rapports financiers consolidés | 13, 24 |
| **Ph.8 — Android fournisseur & client** | profils fournisseur et client, catalogue, documents, fidélité, tickets | 15, 16, 17 |
| **Ph.9 — Tableau de bord & rapports** | dashboards consolidés multi-magasins, exports PDF/Excel/CSV, envois périodiques | 14 |
| **Ph.10 — Tests & déploiement** | 25 scénarios bout-en-bout, sécurité (isolation, révocation), hors connexion, multi-utilisateurs/multi-magasins, packaging Windows (NSIS/MSI) et Android (APK/AAB), documentation complète (installation, utilisation, serveur, sauvegarde, permissions, API) | 4, 18, 22, 23, 25 |

**Définition de « terminé »** (par phase) : fonctionnalités opérationnelles reliées aux
données réelles (aucune maquette), tests essentiels réussis, non-régression locale verte
(`cargo test --workspace`, `npm test`), documentation à jour.

---

## 20. Risques et mesures

| Risque | Impact | Mesure |
| --- | --- | --- |
| Régression du cœur POS/compta lors des évolutions | Critique | 19 tests d'intégration existants comme garde-fou à chaque PR ; migrations additives uniquement ; `varotra-core` reste maître du local |
| Conflits de sync mal résolus | Élevé | Règles par type (§10.4), append-only sur le critique, résolution manuelle tracée, tests de concurrence dédiés |
| Fuite inter-magasins | Critique | Double barrière (contrôle applicatif + RLS), tests d'intrusion horizontale automatisés en CI |
| Dépendance réseau involontaire | Élevé | Principes local-first ; toutes les features serveur derrière un flag ; la caisse ne dépend jamais du réseau |
| Coûts et opérations du serveur | Moyen | Limites de forfait appliquées côté serveur ; quotas de stockage ; rétention configurable |
| Complexité Flutter (arithmétique monétaire) | Moyen | Vectors de tests monétaires partagés Rust/TS/Dart (unités mineures uniquement) |
| Compromission des clés de licence | Critique | Clé privée jamais embarquée ; rotation documentée ; révocation serveur + période de grâce |

---

## 21. Prochaines étapes immédiates

1. **Phase 2** : créer le crate `varotra-server` (squelette Axum + SQLx + migrations
   plateforme + auth JWT), le service de licences hybrides, et l'écran Windows
   « Plateforme » (connexion + rattachement magasin) ;
2. Extraire `varotra-money` (factoring sans rupture) pour le partage des règles
   monétaires Rust↔serveur ;
3. Définir le contrat OpenAPI v1 (utoipa) comme référence unique clients Windows/Android ;
4. Mettre en place la CI (cargo test + vitest + clippy + tests serveur) avant tout
   nouveau code.

---

*Document de la Phase 1. Toute évolution de ce plan passe par une nouvelle version
versionnée dans `docs/`.*
