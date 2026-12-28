# Phases 8-10 — clients Android (gestionnaire, fournisseur, caisse)

> État : **scaffolding prêt, aucun APK/AAB publiable**. Le SDK présent sur
> cette machine est incomplet : le NDK 28.2 ne contient pas `source.properties`
> et `npx tauri android init --ci` échoue lors de sa détection. La cible Rust
> Android n'est pas installée non plus. Terminer l'initialisation et le
> packaging sur une machine avec un SDK/NDK Android complet (§6).
> Le cœur applicatif est déjà réutilisable tel quel : client cloud v1 typé
> (`src/services/cloud.ts` + 6 endpoints compta Phase 9), file de
> synchronisation persistante (`SyncQueue`, backoff + idempotence), règles
> monétaires `varotra-money`, tests vitest 37 verts.

## 1. Trois applications, un même socle

| App | Rôles (nav par rôle) | Sources données |
| --- | --- | --- |
| VAROTRA Gestionnaire | owner/admin/manager/accountant | cloud `/v1` + sync push/pull |
| VAROTRA Fournisseur | compte `supplier` (portail §12.5) | cloud `/supplier/*` |
| VAROTRA Caisse | cashier/stock_manager | SQLite locale (local-first) + SyncQueue |

La navigation par rôle est déjà implémentée côté desktop : `AppLayout.tsx`
filtre les entrées par `session.can(perm)` — sur mobile, le même composant est
rendu en flux vertical (nav latérale remplacée par un `BottomTabBar` selon le
rôle, cf. §5).

## 2. Ce qui est livré dans ce dépôt (scaffolding)

- `src-tauri/tauri.mobile.conf.json` — identifiant mobile `mg.varotra.mobile`,
  cibles `apk` + `aab` ;
- `src-tauri/tauri.android.conf.json` — fenêtre portrait 400×800, `minSdk 24` ;
- `src-tauri/capabilities/mobile.json` — permissions Tauri v2 (core + dialog) ;
- Ce document (plan de mise en œuvre + chaîne de packaging).

## 3. Navigation par rôle (Phase 8)

Écrans mobiles par rôle — mapping permissions → écrans (réutilisation directe
des modules existants, TypeScript partagé) :

- **Gestionnaire** : Dashboard (reporting cloud), Inventaire (sessions
  tournantes Phase 7), Achats (écarts + réceptions), Comptabilité centrale
  (périodes + consolidation Phase 9), Membres/Appareils, Notifications.
- **Fournisseur** : Commandes reçues (voir/accepter/refuser), contre-propositions,
  messagerie — mêmes endpoints que `supplier_portal.rs` déjà consommés par
  `cloud.ts`.
- **Caisse** : POS tactile (même `PosModule`), sessions de caisse, file sync
  (badge d'état) — aucune fonctionnalité réseau bloquante hors connexion.

## 4. Scan caméra (Phase 9)

- Plugin recommandé : `tauri-plugin-barcode-scanner` (ML Kit) — demande la
  permission caméra Android `android.permission.CAMERA` via
  `AndroidManifest.xml` généré ; sinon fallback saisie manuelle (déjà présent
  dans le POS).
- Point d'intégration : `PosScreen` (scan produit) et `CountModal` /
  sessions tournantes (scan d'article pour compter).

## 5. Notifications push (Phase 10)

- Socle serveur : aucun centre de notifications serveur n'expose encore des
  pushes ; le badge client actuel agrège les alertes locales (cloche
  `AppLayout`, rafraîchissement 60 s).
- Plan : Firebase Cloud Messaging via `tauri-plugin-fcm` (ou UnifiedPush pour
  éviter les GMS) ; déclencheurs serveur minimum : conflit de sync en attente,
  message fournisseur non lu, licence à échéance. Endpoint recommandé :
  `POST /v1/devices/:id/push-token` (additif, Phase 10).

## 6. Chaîne de packaging (machine hôte)

```bash
# Prérequis : Android Studio (SDK 34 + NDK), JDK 17, Rust targets
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
cargo install tauri-cli --version ^2

npm install
npm run build                       # frontend partagé
npx tauri android init              # génère gen/android (une fois)
npx tauri android build             # debug
npx tauri android build --apk --aab # release signé (store config)
```

Sorties : `gen/android/app/build/outputs/` — `apk/release/app-release.apk`,
`bundle/release/app-release.aab`.

## 7. Stratégie de tests (avant packaging)

- `npm test` — 37 tests (client cloud, sync queue, monnaie, i18n, métriques
  plateforme) tournent tels quels sur mobile (même bundle JS).
- `cargo test -p varotra-core` — logique métier partagée (lots FIFO, sessions
  tournantes, écarts) — identique desktop/mobile.
- Manuels Android à prévoir après `android init` : POS hors connexion
  (avion), reprise de SyncQueue, scan caméra, connexion plateforme.
