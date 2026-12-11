# VAROTRA — Documentation technique

## Architecture

Trois couches strictement séparées :

```
┌─────────────────────────────────────────────────────┐
│ src/ — React 18 + TypeScript (Vite)                 │  Interface
│  stores (zustand) · i18n · design system CSS        │
├─────────────────────────────────────────────────────┤
│ src-tauri/ — Tauri 2 (Rust)                         │  Glue
│  ~120 commandes IPC, sessions, WebAuthn, fichiers   │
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
- PIN séparé du mot de passe (hash dédié), Windows Hello **réel** : l'attestation
  WebAuthn ES256 est vérifiée cryptographiquement (rpIdHash, flags UP/UV,
  credentialId, signature sur authData ‖ SHA-256(clientDataJSON)).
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
vente → D571/516/D411 C701 (+471 consignes) ; réception → D601 C401/C571 ;
paiement client → D571/521 C411 ; dépense → D6xx C571/521 ; clôture de caisse →
écart 6582/7581 ; perte → D6581 C601 ; annulations → contre-passation + statut
`reversed`. Toute écriture porte `origin_type` + `origin_id` (traçabilité), la
balance est équilibrée par construction (contrôle débit=crédit au post).

## Impression & PDF

Générateur PDF **sans dépendance réseau** (varotra-core/services/pdf.rs) :
factures A4/A5 (bandeau navy, logo, légal), tickets 58/80 mm, rapports génériques.
Le front ouvre une fenêtre d'impression dédiée (`window.print()`) — toutes les
imprimantes Windows (thermiques incluses) sont utilisables.

## Tests

| Suite | Contenu | Commande |
| --- | --- | --- |
| Rust unitaires (22) | money, licences Ed25519, WebAuthn roundtrip + falsification, migrations/seeds | `cargo test -p varotra-core` |
| Rust intégration (19) | setup→login→permissions, CUMP/FIFO/FEFO, vente complète (stock+COGS+écriture), crédit & limites, PO→réception→dette→paiement, caisse ouverte/clôturée avec écart, dépense+contre-passation, perte, paniers en attente, sauvegarde, import CSV (détection `;`), balance équilibrée | `cargo test --workspace` |
| Frontend vitest (13) | formatage/parsing monétaire, panier (TTC/HT/remise/consigne/monnaie), dates, **parité i18n fr/mg/en** | `npm test` |
