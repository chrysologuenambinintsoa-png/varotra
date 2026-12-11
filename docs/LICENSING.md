# VAROTRA — Système de licences (Ed25519, hors connexion)

## Principe

- **Paire de clés Ed25519** : la clé **publique** est compilée dans l'application
  (`varotra-core/src/lib.rs` → `LICENSE_PUBLIC_KEY_B64`) ; la clé **privée** reste sur
  la machine de l'éditeur et n'est JAMAIS distribuée.
- Une licence = payload JSON signé : produit, édition, type (perpetual/term/demo),
  bénéficiaire, dates, éventuel ancrage sur l'identifiant d'installation.
- Jeton : `base64(payload).base64(signature)` ; fichier `.lic` : JSON
  `{"payloadB64": "...", "signature": "..."}`.
- La validation est **100 % locale et cryptographique** : une chaîne non signée ne
  peut jamais activer le logiciel.

## Outil éditeur (tools/license-generator)

```bash
cargo run -p varotra-license-generator -- keygen --out-dir keys
# → keys/varotra-public.b64 (à intégrer au client) + keys/varotra-private.b64 (secret)

cargo run -p varotra-license-generator -- generate \
  --key keys/varotra-private.b64 \
  --licensee "Épicerie XYZ" --type term --days 365 \
  --edition Standard [--install-id <id>] \
  --output license.lic --format file
```

Formats de sortie : `file` (.lic) ou `token` (texte à coller dans Licence → Activer).

## Rotation des clés (production)

1. Générer une NOUVELLE paire sur une machine hors ligne : `keygen`.
2. Remplacer `LICENSE_PUBLIC_KEY_B64` dans `varotra-core/src/lib.rs` et recompiler.
3. Conserver la clé privée dans un coffre ; retirer les clés de développement du dépôt
   client (`tools/license-generator/keys/`).
4. Les licences signées avec l'ancienne clé deviennent invalides → planifier la
   re-distribution des licences aux clients.

## Politique

- **Perpetual** : sans expiration ; **term/demo** : expiration obligatoire (`--days`).
- Réactivation après réinstallation : autorisée si la licence n'est pas ancrée à
  l'identifiant d'installation ; sinon émettre une nouvelle licence avec le
  nouvel identifiant (affiché dans Licence → Identifiant d'installation).
- Une seule licence active à la fois ; la désactivation (admin) est historisée.
- Licences expirées : l'application le signale et bloque l'accès aux fonctions
  commerciales jusqu'à nouvelle activation.
