# VAROTRA — Guide d'installation (Windows 10 / 11 64 bits)

## 1. Installer depuis les installateurs (recommandé)

1. Lancer **VAROTRA-Setup.exe** (NSIS) ou **VAROTRA-Setup.msi**.
2. L'assistant installe l'application dans `C:\Program Files\VAROTRA` (ou dossier choisi).
   Le runtime WebView2 est embarqué (bootstrapper) : il s'installe automatiquement si absent.
3. Au premier démarrage : assistant de première configuration (5 étapes) → création du
   compte administrateur → activation de la licence → utilisation.

**Données utilisateur** : `%APPDATA%\com.varotra.pos\` — indépendant du dossier
d'installation ; les mises à jour ne suppriment jamais les données.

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
4. **Connexion** : mot de passe, PIN ou Windows Hello.

## 4. Après l'installation — recommandations

- Créer une **sauvegarde** immédiatement (Paramètres → Maintenance → Sauvegarder,
  destination = clé USB ou disque externe).
- Noter le **code de récupération administrateur** (affiché une seule fois).
- Paramétrer le **verrouillage automatique** (Paramètres → Système).
- Enregistrer **Windows Hello** si le matériel le permet (Paramètres → Sécurité).

## 5. Dépannage

| Symptôme | Solution |
| --- | --- |
| L'application ne démarre pas | Installer le runtime WebView2 (https://developer.microsoft.com/microsoft-edge/webview2) |
| « Licence invalide » | Vérifier la clé/fichier `.lic` ; l'identifiant d'installation est affiché dans Licence |
| Compte verrouillé | Attendre la levée du verrou ou utiliser le code de récupération |
| Périphérique perdu | Restaurer la dernière sauvegarde (Maintenance → Restaurer) ; une copie de sécurité de la base actuelle est créée avant |
