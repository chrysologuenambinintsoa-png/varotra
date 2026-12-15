# VAROTRA — Logiciel professionnel de gestion de magasin & caisse POS

**VAROTRA** est un logiciel commercial professionnel 100 % hors connexion pour épiceries,
supérettes, supermarchés, bars, épi-bars et commerces de détail. Il centralise la caisse,
le catalogue, le stock, les achats, les clients, la comptabilité et les rapports dans une
seule application desktop Windows.

> ⚠️ **Aucune connexion Internet n'est requise** — ni pour fonctionner, ni pour s'activer,
> ni pour imprimer. Toutes les données restent sur l'ordinateur du magasin.

---

## Fonctionnalités

| Domaine | Contenu |
| --- | --- |
| **Caisse (POS)** | recherche instantanée, grille par catégories, vente au poids/volume/lot, remises ligne, TVA configurable, paiements mixtes (espèces, Mobile Money, carte, chèque, virement), monnaie à rendre, paniers en attente, ventes à crédit, sessions de caisse (fonds initial, comptage, écart) |
| **Produits** | SKU, codes-barres EAN-13 générés, images, variantes, prix promo avec dates, historique de prix, import/export CSV & Excel, étiquettes |
| **Stock** | FIFO / CUMP, lots & péremption (FEFO), transferts, inventaire physique, ajustements, pertes (casse/vol/péremption), alertes automatiques, suggestions de réapprovisionnement basées sur les ventes |
| **Achats** | commandes fournisseurs locales (aucun envoi automatique), réceptions partielles ou complètes, lots à la réception, dettes & paiements, documents fournisseurs importés (PDF/images/Excel) |
| **Clients** | fiches, limites de crédit, ventes à crédit, encaissements partiels, relevés de compte |
| **Finance** | dépenses catégorisées avec justificatifs, revenus complémentaires, pertes traçables — aucune double comptabilisation des ventes |
| **Comptabilité** | écritures générées automatiquement (ventes, achats, dépenses, caisse, pertes), journaux, grand livre, balance équilibrée, résultat simplifié, TVA, clôture d'exercice, saisie manuelle équilibrée obligatoire |
| **Rapports** | ventes journalières/mensuelles/annuelles, top/last produits, marges, performance employés, export PDF & CSV |
| **Sécurité** | Argon2id, verrouillage automatique, code PIN, rôles & permissions granulaires (~40), journal d'audit |
| **Licence** | activation hors connexion par jeton **Ed25519** signé (clé publique intégrée) |
| **Divers** | 3 langues (français, malagasy, anglais) à chaud, thèmes clair/sombre, multidevise (MGA, EUR, USD…), sauvegardes locales vérifiées SHA-256 + restauration sécurisée, factures A4/A5 & tickets 58/80 mm en PDF |

### Établissements, postes et fournisseurs

Depuis **Plateforme**, connectez-vous au serveur central pour gérer les établissements
rattachés au compte, voir les quotas de licence, les appareils et les postes synchronisés,
affecter un poste à un appareil et à un membre, inviter des utilisateurs et administrer
leurs rôles ou leur accès. Les plafonds restent vérifiés côté serveur : Solo (1 magasin,
1 appareil et 1 caisse), Commerce (3 magasins, 5 appareils et 3 caisses par magasin),
Multi-Magasins (6 magasins, 5 appareils et 2 caisses par magasin). Une licence à vie ne
limite pas le nombre d'appareils ni de caisses, mais reste limitée à un établissement.

Pour rattacher un terminal Windows ou Android, l’administrateur ouvre
**Paramètres → Appareils et terminaux**, génère un code à usage unique (15 minutes)
ou son QR code, puis saisit/scanne le code sur le terminal. Le serveur attribue le
magasin et un instantané des permissions du rôle sélectionné; les appels de
synchronisation utilisent ensuite un jeton d’appareil et sont limités à ce magasin.
Les terminaux révoqués sont refusés par l’API. Le secret du terminal est conservé
dans les données locales de l’application Tauri, pas dans `localStorage`.

Les fournisseurs sont gérés localement dans **Fournisseurs** : fiches, soldes,
documents et paiements. Les commandes et réceptions sont enregistrées dans **Achats** ;
le logiciel ne propose ni espace fournisseur, ni partenariat en ligne, ni envoi
automatique de commande. La synchronisation multi-appareils reste une fonction distincte.

---

## Arborescence du projet

```
varotra/
├── src/                    # Frontend React + TypeScript (Vite)
│   ├── modules/            # 17 modules métier (dashboard, pos, products…)
│   ├── components/         # Kit UI, icônes Font Awesome, graphiques SVG
│   ├── screens/            # Splash, assistant, connexion, licence
│   ├── stores/             # État global zustand (session, panier, app)
│   ├── services/           # ipc.ts (invoke Tauri), api.ts, format.ts, printing.ts
│   ├── i18n/               # fr.ts, mg.ts, en.ts (parité de clés testée)
│   └── styles/             # Design system (thèmes clair/sombre)
├── src-tauri/              # Shell Windows (Tauri 2) — commandes Rust
│   ├── src/lib.rs          # Initialisation, enregistrement des ~120 commandes
│   ├── icons/              # Icônes générées depuis le logo Varotra
│   └── tauri.conf.json     # Fenêtre sans décorations, bundle NSIS + MSI
├── varotra-core/            # ⭐ Logique métier Rust pure (sans UI)
│   └── src/services/       # 15 services : sales, inventory, accounting, auth…
│   └── tests/integration.rs# 19 tests d'intégration bout-en-bout
├── varotra-money/           # ⭐ Arithmétique monétaire exacte partagée (client ↔ serveur)
├── varotra-server/          # ⭐ Serveur central SaaS (Phase 2) — Axum, PostgreSQL, JWT, licences hybrides
├── tools/license-generator/# Outil ÉDITEUR : keygen Ed25519 + licences signées
├── database/
│   ├── migrations/         # 5 migrations SQLite versionnées
│   └── seeds/              # baseline.sql (référentiels) + demo.sql (volontaire)
├── scripts/                # Scripts dev / build / licences
├── docs/                   # Installation, guide utilisateur, technique, licences
└── tests (vitest)          # src/__tests__/ — 13 tests frontend
```

## Prérequis de développement

- **Node.js ≥ 18** et npm
- **Rust ≥ 1.77** (`rustup` recommandé) avec la cible `x86_64-pc-windows-msvc`
- **Visual Studio Build Tools 2022** (workload « Desktop development with C++ ») — Windows uniquement
- **WebView2 Runtime** (préinstallé sur Windows 10/11 à jour)

## Commandes essentielles

```bash
npm install                 # dépendances frontend
npm run tauri dev           # développement (Vite + Tauri, rechargement à chaud)
npm test                    # tests frontend (vitest)
cargo test --workspace      # tests backend (41 tests : unitaires + intégration)
cargo run -p varotra-server # serveur central Phase 2 (VAROTRA_DATABASE_URL + VAROTRA_JWT_SECRET requis)
npm run tauri build         # compilation release + installateurs
```

Les installateurs sont produits dans `src-tauri/target/release/bundle/` :
- **NSIS** → `VAROTRA-Setup.exe` (assistant d'installation, choix du dossier)
- **WiX** → `VAROTRA-Setup.msi` (déploiement administratif)

## Emplacement des données (Windows)

```
%APPDATA%\com.varotra.pos\
├── varotra.db        # base SQLite (WAL)
├── install.id       # identifiant d'installation (survit à une restauration)
└── files\           # logos, images produits, justificatifs, documents
```

Le dossier de données est **indépendant du dossier d'installation** : les mises à jour
ne suppriment jamais les données utilisateur.

## Données de démonstration

Elles ne sont **jamais** injectées automatiquement. Deux points d'entrée volontaires :
1. cocher « Charger un jeu de données de démonstration » dans l'assistant de première configuration ;
2. Paramètres → Maintenance → « Charger un jeu de données de démonstration ».

## Forfaits multi-magasins

Les forfaits annuels sont limités côté serveur : Solo (1 magasin / 1 appareil),
Commerce (jusqu'à 3 magasins / 5 appareils par magasin) et Multi-Magasins
(jusqu'à 6 magasins / 5 appareils par magasin). Les appareils d'un même magasin
synchronisent vers le serveur central ; le tableau de bord administrateur peut
conserver une copie locale en lecture seule pour consulter les magasins hors ligne.
Les détails de déploiement figurent dans [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Comptes

Aucun compte par défaut n'existe : l'administrateur est créé par l'assistant de première
configuration (identifiant, mot de passe fort, PIN). Un **code de récupération** unique est
affiché une seule fois à la création — à conserver en lieu sûr.

## Documentation

- [docs/INSTALLATION.md](docs/INSTALLATION.md) — installation & compilation Windows
- [docs/USER-GUIDE.md](docs/USER-GUIDE.md) — guide utilisateur par module
- [docs/TECHNICAL.md](docs/TECHNICAL.md) — architecture, base de données, sécurité
- [docs/LICENSING.md](docs/LICENSING.md) — licences Ed25519 et rotation des clés
- [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md) — préparation et contrôles de livraison Windows
- [deploy/PRODUCTION.md](deploy/PRODUCTION.md) — Supabase, Render, Vercel, Brevo et Backblaze B2

## Licence du logiciel

Le code source de VAROTRA est fourni à des fins d'intégration et d'évolution par son
acquéreur. Le logiciel d'exploitation requiert une licence d'utilisation activée
(voir docs/LICENSING.md). Les paires de clés dans `tools/license-generator/keys/` sont
des **clés de développement** : remplacez-les par vos propres clés avant toute distribution.
