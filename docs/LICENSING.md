# VAROTRA — Système de licences (Ed25519, hors connexion)

## Principe

- **Paire de clés Ed25519** : la clé **publique** est compilée dans l'application
  (`varotra-core/src/lib.rs` → `LICENSE_PUBLIC_KEY_B64`) ; la clé **privée** reste sur
  la machine de l'éditeur et n'est JAMAIS distribuée.
- Une licence = payload JSON signé : produit, édition, type (perpetual/term/demo),
  bénéficiaire, dates, éventuel ancrage sur l'identifiant d'installation.
- Jeton : `base64(payload).base64(signature)` ; fichier `.lic` : JSON
  `{"payloadB64": "...", "signature": "..."}`.
- Les jetons signés et fichiers `.lic` sont vérifiés localement avec la clé publique.
  Les codes d'activation courts sont échangés en ligne contre ces mêmes jetons signés,
  puis vérifiés localement ; une chaîne non signée ne peut jamais activer le logiciel.

## Outil éditeur (tools/license-generator)

Le portail web de production utilise la même clé publique intégrée et les mêmes
plans cloud. Les demandes sont soumises sur `https://varotra.site`; un administrateur
autorisé les approuve dans l'espace admin, et le serveur signe une licence annuelle.
La clé privée doit correspondre à `LICENSE_PUBLIC_KEY_B64` et rester exclusivement
dans le gestionnaire de secrets du service d'émission. Un fichier approuvé peut être
téléchargé depuis l'espace client pendant 24 heures; après cette échéance le serveur
supprime son jeton et son fichier de la demande.

```powershell
$keyDir = Join-Path $env:LOCALAPPDATA 'VAROTRA\license-keys'
if (-not (Test-Path (Join-Path $keyDir 'varotra-private.b64'))) {
  cargo run -p varotra-license-generator -- keygen --out-dir $keyDir
}
$privateKey = Join-Path $keyDir 'varotra-private.b64'

cargo run -p varotra-license-generator -- generate `
  --key "$privateKey" `
  --licensee "Épicerie XYZ" --type term --days 365 `
  --edition Standard [--install-id <id>] [--cloud-plan standard-2026] `
  --output license.lic --format file
```

`--cloud-plan` est facultatif. Sans ce paramètre, la licence active VAROTRA
localement seulement. Les jetons émis avant l'ajout de ce champ restent locaux :
ils ne sont jamais convertis automatiquement en forfait cloud. Les nouveaux
jetons cloud acceptent `standard-2026`, `pro-2026`, `multi-2026` ou `lifetime`.
N'associez pas `--cloud-plan` à `--install-id` : un forfait appartient au compte
propriétaire et ne doit pas être lié à un seul appareil.

Pour un client qui conserve un ancien jeton local, émettez un jeton cloud
distinct (sans remplacer sa licence locale) :

```powershell
cargo run -p varotra-license-generator -- generate `
  --key "$privateKey" `
  --licensee "Épicerie XYZ" --type term --days 365 `
  --edition Standard --cloud-plan pro-2026 `
  --output cloud-license.lic --format file
```

Après activation locale et configuration du magasin, connectez le compte
propriétaire dans Plateforme → Établissements. Pour un magasin sans licence
cloud, choisissez « Activer la licence cloud sur cet établissement ». Un jeton
cloud distinct peut être collé dans le champ prévu ; un jeton cloud déjà activé
localement est utilisé automatiquement. Le serveur vérifie la signature,
l'échéance et le forfait, puis l'associe au compte et au magasin. Le jeton ne
peut pas être réclamé par un autre compte. L'opération peut être répétée par le
même compte sans créer un second droit pour le même magasin.

La commande `keygen` ne doit être exécutée qu'une seule fois pour une nouvelle paire.
Pour une rotation, choisissez un nouveau dossier et mettez à jour la clé publique
intégrée avant d'émettre des licences. Le script `scripts/make-license.bat` lit la clé privée dans
`%LOCALAPPDATA%\VAROTRA\license-keys\varotra-private.b64`.

Formats de sortie : `file` (.lic) ou `token` (texte à coller dans Licence → Activer).

## Codes d'activation courts déjà enregistrés

Les codes courts enregistrés avant la suppression de l'administration plateforme
peuvent toujours être échangés en ligne contre leur jeton signé. L'API ne permet
plus d'enregistrer de nouveaux codes. Pour une nouvelle licence, utilisez le
format `file` ou `token` et transmettez le fichier ou le jeton au client pour
activation dans l'application.

Un bundle d'activation peut toujours être généré localement avec le format
`activation` :

```powershell
cargo run -p varotra-license-generator -- generate `
  --key "$privateKey" `
  --licensee "Épicerie XYZ" --type term --days 365 `
  --edition Standard --output activation.json --format activation
```

Le fichier contient le code destiné au client et le jeton signé; sans route
d'enregistrement, ce code ne peut pas être activé par le flux en ligne.

Configurez `VITE_LICENSE_API_BASE_URL` à la racine HTTPS du serveur (sans `/v1`) au
moment de construire l'application. L'écran d'activation échange le code en
ligne contre le jeton signé, puis le fait vérifier localement comme auparavant.
L'import de fichier `.lic`, `.txt` ou `.json` reste disponible hors ligne.
Protégez le bundle d'émission : il contient le code client et le jeton signé.

La paire doit correspondre : la clé publique intégrée dans
`varotra-core/src/lib.rs` doit être exactement le contenu de `varotra-public.b64`.
Après tout changement de clé publique, il faut recompiler et redistribuer
l'application avant d'utiliser les nouvelles licences. Ne stockez jamais la clé
privée dans le dépôt, même si elle est ignorée par Git ; conservez-la dans un coffre
hors ligne et limitez l'accès à l'outil d'émission.

## Rotation des clés (production)

1. Générer une NOUVELLE paire sur une machine hors ligne : `keygen`.
2. Remplacer `LICENSE_PUBLIC_KEY_B64` dans `varotra-core/src/lib.rs` et recompiler.
3. Conserver la clé privée dans un coffre ; retirer les clés de développement du dépôt
   client (`tools/license-generator/keys/`).
4. Les licences signées avec l'ancienne clé deviennent invalides → planifier la
   re-distribution des licences aux clients.

## Politique

- **Perpetual** : sans expiration ; **term/demo** : expiration obligatoire (`--days`).
- Pour la licence commerciale par magasin, l'éditeur émet une licence **perpetual**
  avec un paiement unique. Le forfait central `lifetime` ne plafonne ni le nombre
  de caisses, ni les comptes utilisateurs, ni les appareils. Une émission sans
  `expires_at` crée la licence à vie ; les appareils sont illimités. Une licence
  active ou en attente empêche une seconde émission pour le même magasin. Aucun
  renouvellement n'est proposé pour une licence sans expiration. Les anciennes
  licences à durée limitée restent identifiables par leur date d'expiration.
- Réactivation après réinstallation : autorisée si la licence n'est pas ancrée à
  l'identifiant d'installation ; sinon émettre une nouvelle licence avec le
  nouvel identifiant (affiché dans Licence → Identifiant d'installation).
- Une seule licence active à la fois ; les changements d'état déjà historisés
  sont conservés.
- Licences expirées : l'application le signale et bloque l'accès aux fonctions
  commerciales jusqu'à nouvelle activation.
