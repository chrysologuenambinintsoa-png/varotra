# Varotra — Portail Web Officiel & Plateforme de Gestion des Licences

Portail commercial et plateforme SaaS complète de gestion des licences, établissements, appareils et détections d'abus pour **Varotra** (Windows `.exe` et Android `.apk`).

## Architecture

- **Frontend** : React 19, TypeScript, Tailwind CSS v4 (thème clair/sombre persisté), Recharts, jsPDF (génération de certificats PDF), i18n trilingue (`FR` / `MG` / `EN`).
- **Backend API** : Express (`server.ts`) avec rate limiting, en-têtes de sécurité, moteur 2FA cryptographique (`XXX-XXX-XXX`, expiration 5 min, usage unique, cooldown 45s), génération/signature HMAC-SHA256 des clés de licence, envoi d'e-mails transactionnels via **Brevo**, et contrats API de synchronisation cloud (`/api/v1/*`).
- **Base de données & Authentification** : Firebase Firestore (règles strictes dans `firestore.rules` et schéma dans `firebase-blueprint.json`) + Firebase Authentication.

## Variables d'environnement

Le modèle d'environnement unique du dépôt est [`../deploy/.env.example`](../deploy/.env.example).
Pour le développement local, copiez-le vers `../deploy/.env`; Vite et le serveur
Express de ce sous-projet chargent leurs variables depuis ce fichier.
Les variables `VITE_` sont publiques et intégrées au build; ne leur assignez
jamais de secret. Le déploiement Render/Vercel doit recevoir ses variables dans
les réglages de la plateforme, séparément du fichier local.

- `BREVO_API_KEY` : clé API Brevo pour l'envoi des e-mails transactionnels depuis `contact@varotra.site`.
- `BREVO_SENDER_EMAIL` : `contact@varotra.site`.
- `BREVO_SENDER_NAME` : `Varotra`.
- `CLOUD_SYNC_API_KEY` : clé partagée optionnelle (`X-Varotra-Sync-Key`) pour sécuriser `/api/v1/cloud/sync` et `/api/v1/licenses/verify`.
- `LICENSE_SIGNING_SECRET` : secret HMAC-SHA256 de signature des licences.
- `APP_URL` : `https://varotra.site`.

## Démarrage et déploiement

```bash
npm install
npm run dev      # Lance Express + Vite en développement sur le port 3000
npm run build    # Compile le frontend dans dist/
npm run start    # Lance le serveur de production Express
```

## Compte administrateur initial

Connectez-vous avec l'adresse e-mail vérifiée **`contact@varotra.site`** pour accéder à l'espace d'administration (`/admin`), puis cliquez sur **Initialiser catalogue Firestore** pour publier les offres `SOLO` (150 000 Ar), `COMMERCE` (250 000 Ar), `PRO / MULTIPOST` (450 000 Ar), les versions Windows/Android et les FAQ.

## Endpoints API principaux

Consultez l'onglet **Documentation API** du portail ou `GET /api/v1/docs` :
- `GET /api/v1/health`
- `POST /api/auth/2fa/request`
- `POST /api/auth/2fa/verify`
- `POST /api/licenses/generate`
- `POST /api/email/send`
- `POST /api/v1/licenses/verify`
- `POST /api/v1/cloud/sync`
