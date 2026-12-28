# VAROTRA — Logiciel professionnel de gestion de magasin & caisse POS

**VAROTRA** est une application desktop Windows de gestion commerciale pour épiceries,
supérettes, supermarchés, bars, épi-bars et commerces de détail. Elle centralise la caisse,
le catalogue, le stock, les achats, les clients, la comptabilité et les rapports. Son
fonctionnement est local-first : les données métier sont conservées dans une base SQLite
locale, et les fonctions de caisse et de gestion courante restent utilisables hors connexion.

> La connexion Internet est nécessaire pour les fonctions cloud, notamment la synchronisation
> multi-appareils, la gestion de la plateforme et l'échange de codes d'activation en ligne.
> Une licence signée fournie sous forme de jeton ou de fichier `.lic` peut être vérifiée et
> activée localement. Les données restent sur l'appareil sauf celles envoyées au serveur
> lorsqu'une synchronisation cloud est configurée. L'impression locale ne nécessite pas Internet.

---

## Fonctionnalités

| Domaine | Contenu |
| --- | --- |
| **Caisse (POS)** | recherche instantanée, grille par catégories, vente au poids/volume/lot, remises ligne, TVA configurable, paiements mixtes enregistrés selon les modes configurés (espèces, Mobile Money, carte, chèque, virement), monnaie à rendre, paniers en attente, ventes à crédit, sessions de caisse (fonds initial, comptage, écart) |
| **Produits** | SKU, codes-barres EAN-13 générés (préfixe interne), images, variantes, prix promo avec dates, historique de prix, import/export CSV & Excel, étiquettes |
| **Stock** | FIFO / CUMP, lots & péremption (FEFO), transferts, inventaire physique, ajustements, pertes (casse/vol/péremption), alertes automatiques, suggestions de réapprovisionnement basées sur les ventes |
| **Achats** | commandes fournisseurs locales (aucun envoi automatique), réceptions partielles ou complètes, lots à la réception, dettes & paiements, documents fournisseurs importés (PDF/images/Excel) |
| **Clients** | fiches, limites de crédit, ventes à crédit, encaissements partiels, relevés de compte |
| **Finance** | dépenses catégorisées avec justificatifs, revenus complémentaires, pertes traçables — aucune double comptabilisation des ventes |
| **Comptabilité** | écritures générées automatiquement (ventes, achats, dépenses, caisse, pertes), journaux, grand livre, balance équilibrée, résultat simplifié, TVA, clôture d'exercice, saisie manuelle équilibrée obligatoire |
| **Rapports** | ventes journalières/mensuelles/annuelles, top/last produits, marges, performance employés, export PDF & CSV |
| **Sécurité** | Argon2id, verrouillage automatique, code PIN, rôles et permissions granulaires, journal d'audit |
| **Licence** | vérification locale de jetons **Ed25519** signés (clé publique intégrée) ou de fichiers `.lic` |
| **Divers** | 3 langues (français, malagasy, anglais) à chaud, thèmes clair/sombre, multidevise (MGA, EUR, USD…), sauvegardes locales vérifiées SHA-256 + restauration sécurisée, factures A4/A5 & tickets 58/80 mm en PDF |

### Établissements, postes et fournisseurs

Depuis **Plateforme**, connectez-vous au serveur central pour gérer les établissements
rattachés au compte, voir les quotas de licence, les appareils et les postes synchronisés,
affecter un poste à un appareil et à un membre, inviter des utilisateurs et administrer
leurs rôles ou leur accès. Les plafonds restent vérifiés côté serveur : Solo (1 magasin,
1 appareil et 1 caisse), Commerce (3 magasins, 3 appareils au total et 3 caisses par magasin),
Pro multi-appareils (6 magasins, 6 appareils au total et 2 caisses par magasin). Une licence à vie ne
limite pas le nombre d'appareils ni de caisses, mais reste limitée à un établissement.

Pour rattacher un terminal Windows, l’administrateur ouvre
**Paramètres → Appareils et terminaux**, génère un code à usage unique (15 minutes)
ou son QR code, puis saisit/scanne le code sur le terminal. Le serveur attribue le
magasin et un instantané des permissions du rôle sélectionné; les appels de
synchronisation utilisent ensuite un jeton d’appareil et sont limités à ce magasin.
Les terminaux révoqués sont refusés par l’API. Le secret du terminal est conservé
dans les données locales de l’application Tauri, pas dans `localStorage`.

Les fournisseurs sont gérés dans **Fournisseurs** : fiches, soldes, documents et paiements.
Les commandes et réceptions du module **Achats** sont enregistrées localement et ne sont
pas envoyées automatiquement aux fournisseurs. Le serveur central expose également des
routes API de portail fournisseur ; le client desktop ne fournit pas d'interface dédiée
aux fournisseurs.

Les installateurs et la configuration Tauri livrés par ce dépôt ciblent Windows (NSIS/MSI).
La configuration Android est présente, mais le packaging Android n'est pas décrit ici comme
un installateur prêt à distribuer ; voir [docs/MOBILE-ANDROID.md](docs/MOBILE-ANDROID.md)
pour son état et ses prérequis.

---

## Arborescence du projet

```
varotra/
├── src/                    # Frontend React + TypeScript (Vite)
│   ├── modules/            # Modules métier (dashboard, POS, produits, stock, plateforme…)
│   ├── components/         # Kit UI, icônes Font Awesome, graphiques SVG
│   ├── screens/            # Splash, assistant, connexion, licence
│   ├── stores/             # État global zustand (session, panier, app)
│   ├── services/           # ipc.ts (invoke Tauri), api.ts, format.ts, printing.ts
│   ├── i18n/               # fr.ts, mg.ts, en.ts (parité de clés testée)
│   └── styles/             # Design system (thèmes clair/sombre)
├── src-tauri/              # Shell Windows (Tauri 2) — commandes Rust
│   ├── src/lib.rs          # Initialisation et enregistrement des commandes Tauri
│   ├── icons/              # Icônes générées depuis le logo Varotra
│   └── tauri.conf.json     # Fenêtre sans décorations, bundle NSIS + MSI
├── varotra-core/           #  Logique métier Rust pure (sans UI)
│   ├── src/services/       # Services métier : ventes, stock, comptabilité, authentification…
│   └── tests/integration.rs # Tests d'intégration du cœur métier
├── varotra-money/           #  Arithmétique monétaire exacte partagée (client ↔ serveur)
├── varotra-server/          # API centrale (Axum, PostgreSQL, JWT, sync et licences)
│   ├── migrations/          # Migrations PostgreSQL
│   └── src/routes/          # Routes REST
├── tools/license-generator/# Outil ÉDITEUR : keygen Ed25519 + licences signées
├── database/
│   ├── migrations/         # Migrations SQLite versionnées
│   └── seeds/              # baseline.sql (référentiels)
├── scripts/                # Scripts dev / build / licences
├── docs/                   # Installation, guide utilisateur, technique, licences
└── src/__tests__/          # Suites de tests frontend (Vitest)
```

## Prérequis de développement

- **Node.js ≥ 18** et npm
- **Rust ≥ 1.77** (`rustup` recommandé) avec la cible `x86_64-pc-windows-msvc`
- **Visual Studio Build Tools 2022** (workload « Desktop development with C++ ») — Windows uniquement
- **WebView2 Runtime** (préinstallé sur Windows 10/11 à jour)

## Commandes essentielles

```bash
npm install                 # dépendances frontend
npm run portal:dev          # portail officiel (http://localhost:3000)
npm run portal:build        # build du portail officiel
npm run tauri dev           # développement (Vite + Tauri, rechargement à chaud)
npm test                    # tests frontend (vitest)
cargo test --workspace      # tests Rust du workspace
cargo run -p varotra-server # serveur central (VAROTRA_DATABASE_URL + VAROTRA_JWT_SECRET requis)
npm run build               # vérification TypeScript et build frontend
npm run tauri build         # compilation release + installateurs Windows
```

Le portail officiel est développé dans [`varotraportal/`](varotraportal/).
Le fichier [`deploy/.env.example`](deploy/.env.example) est le modèle général de
configuration du dépôt. Copiez-le vers `deploy/.env` pour le développement local
ou Docker Compose. Il regroupe les variables publiques des builds du desktop et
du portail, les paramètres de l'API Rust, ainsi que les variables réservées à
l'ancien serveur Express du portail. Les valeurs `VITE_` sont intégrées aux builds
et ne doivent contenir aucun secret.
En développement, le portail utilise l'API locale sur `http://127.0.0.1:8080`
(proxy Vite). Pour préserver les clés existantes dans `deploy/.env`, copiez
[`deploy/.env.development.local.example`](deploy/.env.development.local.example)
vers `deploy/.env.development.local` : Vite chargera la clé Turnstile de test
et Rust chargera les paramètres locaux uniquement en mode debug. Redémarrez
`npm run portal:dev` après la copie. `VAROTRA_DATABASE_URL` doit viser une base
locale isolée; ne démarrez jamais Rust avec la base distante définie dans `.env`
pour ces essais, car le serveur applique ses migrations au démarrage. Docker
peut utiliser la surcharge locale avec
`docker compose --env-file deploy/.env -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml up -d`.
Ces paramètres sont réservés au développement et ne doivent jamais être déployés.
Render et Vercel utilisent leur propre panneau de variables d'environnement :
`deploy/.env` n'est pas chargé automatiquement par ces plateformes.
Le logiciel desktop ne sert plus le portail de licence simplifié; son bouton
« Obtenir une clé d'activation » ouvre directement le parcours de licence sur
`https://varotra.site/?portal=license`.

Les installateurs sont produits dans `target/release/bundle/` :
- **NSIS** → installateur Windows `.exe`
- **MSI** → installateur Windows `.msi`

## Emplacement des données (Windows)

```
%APPDATA%\com.varotra.pos\
├── varotra.db        # base SQLite (WAL)
├── install.id       # identifiant d'installation (survit à une restauration)
├── device-profile.json       # présent si l'appareil est appairé
├── offline-store-copies.db   # présent si des copies cloud sont mises en cache
└── files\           # logos, images produits, justificatifs, documents
```

Le dossier de données est **indépendant du dossier d'installation** : les mises à jour
ne suppriment jamais les données utilisateur.

## Forfaits multi-magasins

Les forfaits annuels sont limités côté serveur : Solo (1 magasin / 1 appareil),
Commerce (jusqu'à 3 magasins / 3 appareils au total) et Pro multi-appareils
(jusqu'à 6 magasins / 6 appareils au total). Les appareils d'un même magasin
synchronisent vers le serveur central ; le tableau de bord administrateur peut
conserver une copie locale en lecture seule pour consulter les magasins hors ligne.
Les détails de déploiement figurent dans [docs/INSTALLATION.md](docs/INSTALLATION.md).

Le portail public, l'espace client et l'administration sont servis par l'application
principale React sur `varotra.site` et utilisent l'API Rust/PostgreSQL centrale
(comptes, 2FA e-mail, demandes et licences). Les anciennes URL client et administration
sont conservées par redirection vers `/portail` et `/admin`. Voir
[deploy/PRODUCTION.md](deploy/PRODUCTION.md) pour les variables Vercel, Render et Brevo.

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

Le code source est distribué sous licence **MIT** (voir [LICENSE](LICENSE)). La version
de l'application distribuée par VAROTRA nécessite par ailleurs une licence activée ; cette
condition d'exécution est distincte de la licence du code source. Les modalités d'activation
et de gestion des clés de signature sont décrites dans [docs/LICENSING.md](docs/LICENSING.md).
