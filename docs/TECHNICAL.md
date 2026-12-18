# VAROTRA — Documentation technique

## Architecture

Trois couches strictement séparées :

```
┌─────────────────────────────────────────────────────┐
│ src/ — React 18 + TypeScript (Vite)                 │  Interface
│  stores (zustand) · i18n · design system CSS        │
├─────────────────────────────────────────────────────┤
│ src-tauri/ — Tauri 2 (Rust)                         │  Glue
│  Commandes IPC, sessions, fichiers                 │
├─────────────────────────────────────────────────────┤
│ varotra-core/ — Rust pur, aucune UI                  │  Métier
│  15 services · SQLite (rusqlite bundled) · crypto   │
└─────────────────────────────────────────────────────┘
```

**varotra-core** est testable sans interface : `cargo test -p varotra-core`
(22 tests unitaires + 19 tests d'intégration sur base SQLite en mémoire).
La séparation interface / logique / persistance est la garantie de maintenabilité.

## Base de données (SQLite, WAL)

47 tables couvrant : magasins/propriétaires/utilisateurs/rôles/permissions,
licences + historique, catalogue (produits, variantes, codes-barres, unités,
conversions, historique de prix), stock (niveaux, mouvements, lots), partenaires
(fournisseurs + documents, clients), achats (PO, lignes, réceptions), ventes
(lignes, paiements, remboursements, paniers en attente), finance (dépenses,
revenus, pertes, catégories), caisse (caisses, sessions, mouvements), devises +
taux, factures + séquences, comptabilité (plan, journaux, écritures, lignes,
exercices), audit, notifications, paramètres, sauvegardes.

- Migrations **versionnées** (`schema_migrations`), chacune dans une transaction.
- Seeds de référence idempotents (`INSERT OR IGNORE`) : ~40 permissions, plan
  comptable, journaux, unités, TVA 0/14/20 %, 6 modes de paiement.
- Clés étrangères activées (`PRAGMA foreign_keys=ON`), index dédiés (0005).
- **Toute opération financière/commerciale = UNE transaction SQLite** (vente :
  calcul exact + consommation stock valorisée + paiements + écriture + facture).

## Arithmétique monétaire

- Montants : entiers en **unités mineures** (iraimanja/centimes) — jamais de flottants.
- Quantités : **milli-unités** (×1000) pour poids/volumes.
- Taux : points de base (TVA 20 % = 2000 bp) ; facteurs de change ×1e6.
- Arrondi commercial demi-supérieur (`div_round_half_up`), identique côté Rust
  et TypeScript (tests croisés).

## Sécurité

- **Argon2id** (paramètres par défaut du crate `argon2`), salt aléatoire par compte.
- Anti-force brute : compteur d'échecs + verrouillage temporaire du compte.
- Sessions serveur (Rust) avec jeton aléatoire, expiration glissante 12 h.
- PIN séparé du mot de passe (hash dédié).
- Permissions vérifiées **côté backend** dans chaque commande (`auth::require`).
- Journal d'audit de toutes les actions sensibles (horodatage + utilisateur).
- Requêtes SQL paramétrées (aucune concaténation) — anti-injection.
- Fichiers importés : copie dans le dossier de données avec UUID + liste
  blanche d'extensions.

## Licence Ed25519

Jeton = `base64(payload_json).base64(signature)` ; payload verrouillé au produit
« VAROTRA » (+optionnellement à l'identifiant d'installation). La clé publique est
intégrée (`varotra-core/src/lib.rs`) ; la clé privée ne quitte jamais la machine de
l'éditeur. Types : permanente / durée / démonstration. Historique des activations
en base (activées, refusées, désactivées).

## Comptabilité automatique

Écritures générées par événement (post_entry) :
vente → D571/516/D411 C701 (+471 consignes) ; réception TTC → D601 hors taxe,
D4452 TVA récupérable au taux configuré par produit et C401 TTC (stock valorisé
hors TVA récupérable) ;
paiement client → D571/521 C411 ; dépense → D6xx C571/521 ; clôture de caisse →
écart 6582/7581 ; perte → D6581 C601 ; annulations → contre-passation + statut
`reversed`. Toute écriture porte `origin_type` + `origin_id` (traçabilité), la
balance est équilibrée par construction (contrôle débit=crédit au post).

## Crédit client

Chaque client possède un plafond et un délai de paiement (30 jours par défaut,
configurable jusqu'à 3650 jours). Le bouton Crédit de la caisse charge les clients
ayant une marge disponible; le backend exige l'autorisation `pos.credit`, vérifie
le plafond dans la transaction et enregistre l'échéance sur la vente. Le relevé
client regroupe ventes à crédit, encaissements et remboursements; tickets et
factures affichent le montant restant et sa date d'échéance. Le tableau de bord
présente le total des créances et les principaux soldes clients.

## Impression & PDF

Générateur PDF **sans dépendance réseau** (varotra-core/services/pdf.rs) :
factures A4/A5 mises en page comme des documents commerciaux, tickets 58/80 mm et
rapports. Le nom légal, logo, coordonnées, identifiants fiscaux et mentions de bas
de page proviennent des paramètres du magasin. Les horodatages et échéances sont
formatés dans son fuseau horaire et selon son format de date. Le front ouvre une
fenêtre dédiée et imprime directement le PDF intégré pour préserver sa netteté
vectorielle — toutes les imprimantes Windows (thermiques incluses) sont utilisables.
Les marges de la fenêtre sont supprimées pour éviter l'ajout par le navigateur de
l'URL, de la date et de la pagination.

## Tests

| Suite | Contenu | Commande |
| --- | --- | --- |
| Rust unitaires | money, licences Ed25519, migrations/seeds | `cargo test -p varotra-core` |
| Rust intégration (19) | setup→login→permissions, CUMP/FIFO/FEFO, vente complète (stock+COGS+écriture), crédit & limites, PO→réception→dette→paiement, caisse ouverte/clôturée avec écart, dépense+contre-passation, perte, paniers en attente, sauvegarde, import CSV (détection `;`), balance équilibrée | `cargo test --workspace` |
| Frontend vitest (13) | formatage/parsing monétaire, panier (TTC/HT/remise/consigne/monnaie), dates, **parité i18n fr/mg/en** | `npm test` |

## Suivi d'exécution — plateforme multi-magasins (session en cours)

Fichier de continuité (mission §8) : état réel après chaque phase, décisions, blocages.

### Terminé et vérifié

| Phase | Contenu | Vérification |
| --- | --- | --- |
| 1. Audit | `docs/EVOLUTION-ARCHITECTURE.md` (930 l., audit + plan 12 phases) | revue doc |
| 2. Squelette serveur | Axum + SQLx/PostgreSQL, migration `0001_platform.sql` (comptes, magasins, memberships, invitations, appareils, sessions, licences hybrides, portails), auth JWT (Argon2id, refresh révocable + rotation), routes auth/stores/licenses, OpenAPI/Swagger | `cargo test -p varotra-server` |
| 2bis. Extraction | crate `varotra-money` (arithmétique partagée), CI GitHub Actions (tests + clippy strict + vitest) | pipeline |
| 3. RBAC serveur | `rbac.rs` : miroir exact des 45 permissions + 10 codes plateforme (`platform.*`, §16.2), bases par rôle conformes aux seeds, résolution base ∪ allow − deny (**deny gagne**), `require_permission` vérifié **côté serveur** sur chaque endpoint sensible ; rôles étendus (`stock_manager`, `accountant`) alignés client/serveur (migration 0002) | 7 tests unitaires |
| 3. Invitations | POST/GET `/stores/{id}/invitations`, `/invitations/mine`, `/invitations/accept`, `/invitations/{id}/revoke` — jeton 64 hex, SHA-256 en base, TTL 7 j, usage unique, vérification **licence active ou en grâce** à l'acceptation (§9.4) | tests + intégration |
| 3. Appareils | `/devices/enroll` (compatibilité), `POST /stores/{id}/pairing-codes` (code aléatoire 9 caractères, 15 min, usage unique), `POST /devices/pair`, `GET /devices/me` et `/devices/{id}` (édition/réaffectation), listing et révocation. Le jeton d'appareil est hashé en base et authentifie les routes de sync via `x-device-token`; le magasin est vérifié à chaque requête, le quota `max_devices` à l'activation. Migration `0011_device_pairing.sql`. | tests code/OpenAPI + build client |
| 3. Membres | GET/PATCH `/stores/{id}/members` — overrides validés (codes connus, allow/deny), owner non modifiable, suspension, audit avant/après | tests |
| 3. Audit central | `audit_log` + helper `audit::record` (jamais bloquant), consultation `/stores/{id}/audit` (perm. `platform.audit.view`) | tests |
| 4. Sync bidirectionnelle | Migration serveur `0002` + `0003_sync_device_uniqueness.sql` (séquences locales isolées par appareil); migrations SQLite `0011`/`0012` (outbox, inbox, versions, curseur, conflits). Triggers transactionnels sur les tables métier, snapshot initial à la liaison, push/pull/ack automatique, application idempotente et arbitrage local « serveur/local ». Réplication des catalogues, stocks, achats, ventes, caisse, finances et comptabilité. Règles §10.4 : append-only, mouvements ordonnés, versionnement et conflits — **jamais de LWW universel** | tests core + serveur; intégration PostgreSQL requiert `VAROTRA_TEST_DATABASE_URL` |
| 4. Licences client | `/licenses/status`, `/licenses/activate`, `/licenses/redeem` — consultation et activation côté magasin; aucun rôle, bootstrap ou endpoint admin plateforme | tests + intégration |
| 4. Client cloud | `src/services/cloud.ts` + `sync-runtime.ts` : client `/v1` typé (refresh auto), outbox SQLite atomique, retry/backoff, pull paginé, accusés, indicateur d'état et arbitrage local | Vitest + build frontend |
| 5. Multi-caisses | Migration `0003_registers.sql` : `store_registers` (miroir des caisses locales, UNIQUE(store_id, local_id)) + `register_bindings` (affectation caisse↔appareil↔caissier, index unique partiel sur le binding actif). Routes : POST/GET `/stores/{id}/registers` (création avec **limite `max_registers` du forfait** appliquée serveur, réactivation upsert), `/bind` (vérifie appareil enrôlé actif + caissier membre actif ; ancien binding révoqué et tracé), `/unbind` ; GET `/stores/{id}/registers/summary` (statistiques par caisse : ventes, encaissements, sessions, écarts). Conformité sync : les ventes d'une caisse **non liée** sont acceptées (règle hors connexion absolue) mais comptées `unbound_register_events` dans `sync_logs` | tests + intégration PG |
| 5. Consolidation | `/stores/{id}/reports/summary` (CA, ventes, remboursements, encaissements/décaissements, écarts cumulés, santé sync : événements, conflits en attente, appareils/caisses actifs, dernière sync) + `/v1/reports/stores-summary` (**vue consolidée multi-magasins du propriétaire**, perm. `reports.consolidated.view` + `require_permission_any_store`, données limitées aux magasins possédés). Agrégation SQL JSONB sur `sync_events` append-only, tolérante aux clés absentes | tests + intégration PG |
| 5. Poste admin multi-magasins | La section Plateforme synchronise des copies locales en lecture seule des magasins rattachés, regroupées par caisses, stock, ventes, achats, comptabilité, clients et fournisseurs; recherche, pagination et rafraîchissement périodique. La vue Stock joint niveaux, produits et dépôts et calcule quantités, valorisation et seuils. Les vues ventes, achats, clients, fournisseurs, comptabilité, dépenses, recettes, pertes, rapports et caisse affichent des indicateurs calculés depuis la copie locale; les colonnes prioritaires sont adaptées au type d'entité et traduites. L'écran Paramètres distant expose les seules configurations métier synchronisées (devises/taux, unités, taxes, modes de paiement et plan comptable); les préférences propres à l'application restent locales. Les affectations et statistiques par caisse sur 30 jours proviennent du serveur; les enregistrements synchronisés restent consultables hors ligne. | build client + tests Vitest |
| 5. Navigation admin sur copie distante | Le sélecteur supérieur du poste admin cible un magasin rattaché. Les vues habituelles tableau de bord, stock, ventes, achats, comptabilité, clients, fournisseurs, etc. lisent les événements de la copie locale filtrés par module; le tableau de bord ajoute les agrégats serveur. Les actions d'écriture du magasin ne sont pas exécutées depuis cette vue. Retour au magasin local par l'option dédiée. | build client |

**Limites appairage à traiter avant déploiement sensible :** le jeton est gardé
dans `device-profile.json` sous le répertoire de données Tauri, sans chiffrement
par le coffre-fort système. L'activation exige HTTPS (HTTP uniquement sur
localhost). Le scan caméra Android n'a pas encore été validé sur un build natif,
car le NDK local est incomplet; vérifier aussi l'autorisation caméra après
génération du projet Android.

**Vérifications récentes :** `cargo test -p varotra-server --lib` (56 tests),
`cargo test -p varotra-app --lib` (1 test), `npm test` (53 tests), `npm run build`
et `cargo check -p varotra-server -p varotra-app` réussis. Le test d'intégration
PostgreSQL compile mais requiert une base de test pour être exécuté.

**Phase 6 — Portail fournisseur** (doc §12.5, §13) :

> **Périmètre actuel du client desktop :** le portail et l'envoi de commandes au
> fournisseur ont été retirés de l'application. Les fiches fournisseurs, commandes,
> réceptions, paiements et documents restent gérés localement dans leurs modules
> métier. Les routes et migrations serveur historiques sont conservées pour ne pas
> supprimer les données ni casser les clients déjà déployés ; le client desktop
> actuel ne les appelle plus.

| Élément | Contenu | Vérification |
| --- | --- | --- |
| 6. Commandes multi-parties | Migration `0004_suppliers.sql` : `purchase_orders` (UNIQUE(store_id, local_id), statuts `sent/seen/proposed/accepted/rejected/canceled`, lignes JSONB, montants informatifs), `purchase_order_status_history` (chaque transition horodatée, acteur côté + utilisateur), `purchase_order_proposals` (contre-offres lignes+total), `purchase_order_documents` (métadonnées + SHA-256, contenu base64 ≤ 2 Mo), `purchase_order_messages` (fil bilatéral). Machine à états partagée `transition_allowed` : `sent→seen→(proposed⇄seen)→accepted`, terminaux `rejected/canceled` — les transitions interdites renvoient 400 | 4 tests unitaires router (401, 422, machine à états, contrat OpenAPI) |
| 6. Côté magasin | POST/GET `/stores/{id}/purchase-orders` (perm. plateforme `purchasing.order.send`, **partenariat actif exigé** sinon 409, idempotence par `local_id` 409), détail bundle, `/cancel` (statuts ouverts), `/proposals/{id}/accept` (perm. `purchasing.proposal.approve` — les lignes deviennent celles de la proposition, garde atomique), `/proposals/{id}/reject` (retour `seen`), `/messages`. Relations : POST/GET `/stores/{id}/supplier-relationships` (demande par email fournisseur → `pending`), `/end` | tests + intégration PG |
| 6. Portail fournisseur | POST `/auth/register-supplier` (public, `account_users` type `supplier` + `supplier_accounts`, Argon2id, mot de passe ≥ 10), GET `/supplier/relationships` + accept/reject/end, GET `/supplier/orders` (partenariats actifs uniquement), détail, `/seen`, `/accept`, `/reject` (motif), `/proposals` (→ `proposed`), `/messages`. **Isolation §C** : fournisseur sans lien actif → 404, jamais 403 | test d'intégration `portail_fournisseur_cycle_complet` |
| 6. Client cloud historique | Les méthodes et types CloudClient dédiés au portail ont été retirés du client desktop ; seul le flux métier local de commandes reste utilisé | plus aucun appel fournisseur depuis le client |
| 7. Circuit commande→réception | POST `/stores/{id}/purchase-orders/{po_id}/deliver` (perm. `purchasing.order.send`) : `accepted → delivered` avec référence locale de la réception (informatif, jamais authentifiant — la réception physique reste la source du stock, le serveur ne touche jamais les quantités, §13). Refus 400 sur une commande non confirmée ; transition journalisée + auditée. Le cycle serveur complet est `sent → seen → (proposed ⇄ seen) → accepted → delivered` avec `rejected/canceled` terminaux | tests + intégration PG (livraison refusée avant confirmation, tracée après) |

**Gestion des établissements et fournisseurs dans l'interface** : le tableau de
bord Plateforme inclut une console propriétaire pour lister/créer les magasins rattachés,
consulter les quotas de la licence courante, lister/révoquer les appareils, affecter ou
libérer les caisses synchronisées, inviter des membres, gérer leurs rôles et suspensions,
et révoquer des invitations. `GET /licenses/status` renvoie les plafonds du forfait
(`max_stores`, `max_devices`, `max_registers`) ; les limites de création et les permissions
continuent d'être appliquées par les routes serveur. Le module Fournisseurs gère les fiches,
soldes, documents et paiements locaux ; le module Achats crée et réceptionne les commandes
dans la base métier locale, sans transmission au fournisseur. L'authentification cloud
persiste ses jetons afin que les appels suivants et le renouvellement automatique
fonctionnent après connexion.

**Tests : 50 Rust serveur (44 unitaires + intégration) + 20 core + 31 money + 6
licence-generator + 28 vitest verts, clippy strict (`-D warnings`, 4 crates) et
`tsc --noEmit` verts.** Intégration PG (PostgreSQL 16 embarqué, base jetable par
run) : les 4 scénarios verts, dont le cycle fournisseur complet : inscription →
demande de partenariat → acceptation → commande → vue → contre-proposition →
refus → acceptation directe → 2 messages → historique `sent→seen→proposed→seen→
accepted` → **livraison refusée avant confirmation puis tracée (`delivered`)** →
annulation d'une 2e commande → isolation fournisseur 2 (404, liste vide) et
magasin sans partenariat (409). RBAC vérifié : manager sans
`purchasing.order.send` → 403.

### Décisions techniques

- **Sync Entity State** : le serveur consolide le descriptif (produits/clients…) dans
  `sync_entity_state` (versions) ; ventes/écritures restent append-only dans
  `sync_events` (§10.4). Les métiers serveur (commandes fournisseurs) brancheront
  leurs tables sur ce moteur.
- **Curseur global** : pull v1 = flux inter-entités ordonné par `server_seq`,
  curseur porté par la sentinelle `__global__` dans `device_cursors` (écart
  documenté §7.3, réversible sans perte).
- **lib.rs** : modules serveur exposés en bibliothèque pour les tests
  d'intégration ; `main.rs` réduit au démarrage.
- **Accusés client** : verdicts `duplicate` traités comme succès (idempotence du
  retry réseau) ; `conflict`/`rejected` conservés en file avec motif + retrait
  manuel possible (§10.5).
- **PostgreSQL embarqué** : le sandbox n'a ni docker ni paquets système (pas de
  sudo) — un PostgreSQL 16 portable (binaires zonky, /tmp) est téléchargé et
  démarré pour les tests d'intégration ; le harnais crée une base jetable unique
  par exécution (`varotra_t_<uuid>`), donc aucun résidu entre les runs. La même
  commande sert en CI : `VAROTRA_TEST_DATABASE_URL=… cargo test -p varotra-server
  --test integration_pg -- --ignored`.

### Reste à faire (prochaines sessions)

1. **Phases 8-10 — packaging Android** : le scaffolding est prêt
   (`src-tauri/tauri.mobile.conf.json`, `tauri.android.conf.json`,
   `capabilities/mobile.json`, plan complet dans `docs/MOBILE-ANDROID.md`) —
   le SDK/NDK Android n'étant pas installable dans le sandbox, `tauri android
   build` se lance sur une machine hôte préparée. Navigation par rôle : le
   filtrage par permission `session.can()` existe déjà côté desktop.
2. **Notifications push — livraison réelle FCM** : le socle serveur est livré
   (Phase 13, voir terminé ci-dessous) ; reste à brancher l'adapteur FCM HTTP v1
   dans `deliver_one` (src/push.rs) avec les identifiants du projet Firebase, et
   à planifier `deliver_pending` (cron hôte ou worker) en production.
3. **Écran comptabilité centrale côté client desktop** : les endpoints
   `/stores/:id/compta/*` sont consommés par l'écran Plateforme (Phase 11) ;
   un écran dédié pour le rôle accountant local peut enrichir la navigation.

### Terminé — Phase 13 (2026-12-11, suite)

- **Notifications push côté serveur** : migration 0006 `push_outbox` (une ligne
  par appareil destinataire, état pending/sent/failed, observabilité) ;
  service `src/push.rs` — enfilement transactionnel (jamais notifié sans
  donnée), enregistrement/révocation de jeton par appareil propriétaire, tout
  ou rien avec l'événement déclencheur ; adaptateur de livraison `log` par
  défaut, point d'extension unique `deliver_one` documenté pour FCM HTTP v1 ;
  routes `POST/DELETE /v1/devices/:id/push-token` +
  `GET /v1/stores/:id/push/outbox` (RBAC `platform.sync.view`) ;
  déclencheurs câblés : conflit de synchronisation manuel
  (record_conflict, émetteur exclu) et message fournisseur
  (post_order_message, jamais bloquant) ; client cloud +3 méthodes
  (register/revoke/outbox) + transport DELETE ; test d'intégration PG
  phase13 (jeton tiers refusé, enfilement au conflit, livraison, révocation
  = plus de notification) — **6/6 tests PG verts, clippy 0, vitest 40/40,
  tsc 0 erreur**.
- **Environnement** : PG portable mis en cache (`scripts/pg-cache/`) avec
  retries anti-429 (`scripts/setup-pg-embed.sh`) — réutilisable au prochain
  recyclage de sandbox.

### Terminé depuis la dernière session (2026-12-11)

- **Phase 7 — partie locale** (commit `542873b`) : migration 0009
  (`count_sessions`, `count_rotation`), rotation ABC (sorties 90 j, bandes
  chevauchées A≤80 %/B≤95 %, intervalles 30/90/180 j), sessions de comptage
  bornées (ouverture rotation/catégorie/liste, comptage progressif,
  validation = ajustement FIFO/CUMP des seuls postes comptés + écriture
  6581/601 + rotation pointée), rapport d'écarts de réception
  (`po_gap_report`), commandes Tauri (8 inventaires + po_gaps), UI onglet
  « Tournant » + bouton « Écarts », i18n fr/en/mg — **31 tests unitaires +
  24 intégration verts, clippy 0**.
- **Phase 9 — comptabilité centrale** (commits `c3aaab8`, `ce1a129`) :
  migration PG 0005 `accounting_periods`, routes `/stores/:id/compta/*`
  (périodes, close/reopen/reconcile, consolidation mensuelle JSON+CSV) et
  `/reports/compta-consolidated` (vue propriétaire, totaux fusionnés) ;
  clôture avec snapshot, refusée si conflits sync en attente ; **garde de
  synchronisation** : événements financiers datés dans un mois clôturé →
  `rejected` ; réouverture interdite après rapprochement ; permission
  plateforme `accounting.period.reopen` — **test d'intégration PG phase9
  (14 étapes) : 5/5 verts** sur PostgreSQL réel.
- **Phase 11 — dashboards + notifications** (commit `c1fd869`) : écran
  « Plateforme » branché sur `/reports/stores-summary` +
  `/reports/compta-consolidated` (KPI, alertes santé par magasin, CA mensuel
  avec variations, gestion des périodes par magasin), client cloud +6
  endpoints compta, métriques pures testées (`platform-metrics.ts`, 11
  tests) ; le centre de notifications local (cloche + badge) existait déjà —
  **tsc 0 erreur, vitest 37/37, build production OK**.
- **Phase 12 — déploiement** (commit `286da7b`) :
  `varotra-server/Dockerfile` (multi-étage, non-root, migrations embarquées,
  HEALTHCHECK), `--healthcheck` serveur (SELECT 1), `deploy/docker-compose.yml`
  (PG 16 port non publié + serveur + service backup), `deploy/backup.sh`
  (pg_dump gzippé, vérification tables clés, rotation 7 j),
  `deploy/restore.sh` (ON_ERROR_STOP + comptages), `deploy/.env.example`,
  `docs/INSTALLATION.md` section serveur (compose, manuel/systemd, TLS,
  restauration).
- **Phases 8-10 — scaffolding Android** : `tauri.mobile.conf.json`
  (identifiant `mg.varotra.mobile`, apk/aab), `tauri.android.conf.json`
  (portrait, minSdk 24), `capabilities/mobile.json`, plan détaillé
  `docs/MOBILE-ANDROID.md` — packaging à exécuter hors sandbox (SDK/NDK
  indisponible ici, comme MSVC pour Windows).
- **Environnement** : toolchain Rust réinstallée (1.100.1) ; PostgreSQL 16.4
  portable (binaires zonky, /tmp/pg-embed, port 54329) pour les tests
  d'intégration PG — script `scripts/setup-pg-embed.sh`.

### Blocages éventuels

- PostgreSQL/et docker indisponibles dans ce sandbox → tests d'intégration réels à
  lancer hors sandbox (commande fournie ci-dessus).
- Clés Ed25519 de signature des licences : émission côté éditeur prévue, à brancher
  sur la console (Phase 12) — la colonne `token/payload/signature` existe déjà.
