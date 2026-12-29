# Mise en production VAROTRA

Cette configuration cible :

- `https://api.varotra.site` : API Rust sur Render ;
- `https://varotra.site` : site public, espace client et administration sur Vercel ;
- `https://app.varotra.site` : application web ou console d'administration ;
- Supabase PostgreSQL ;
- Backblaze B2 pour les fichiers ;
- Brevo pour les emails transactionnels.

Les applications Windows et Android restent distribuées comme binaires natifs.
Vercel ne remplace pas les installateurs Tauri.

## 1. Supabase PostgreSQL

1. Créer un projet Supabase dans la région la plus proche des utilisateurs.
2. Désactiver toute exposition publique inutile de PostgreSQL.
3. Créer une connexion PostgreSQL dédiée à VAROTRA, sans utiliser les clés
   `anon` ou `service_role`.
4. Utiliser la chaîne de connexion serveur/session avec TLS :

```text
postgresql://<utilisateur>:<mot-de-passe-url-encode>@<hote>:5432/postgres?sslmode=require
```

5. Activer les sauvegardes automatiques du forfait choisi.
6. Programmer un export SQL hebdomadaire supplémentaire vers un stockage
   chiffré.
7. Tester au moins une restauration sur une base temporaire avant la mise en
   production.

Le serveur applique automatiquement les migrations SQLx au démarrage.

## 2. Render — API

1. Créer un nouveau Blueprint à partir de [`render.yaml`](./render.yaml).
2. Renseigner `VAROTRA_DATABASE_URL` avec la chaîne Supabase.
3. Render peut générer `VAROTRA_JWT_SECRET`; ne jamais utiliser une valeur
   publique ou prédictible.
4. Vérifier que `VAROTRA_ALLOWED_ORIGINS` contient les origines publiées :

```text
https://varotra.site,https://app.varotra.site,https://www.varotra.site
```

5. Déployer et vérifier :

```text
https://<service-render>/health
https://<service-render>/health/ready
```

La route `/health/ready` doit retourner `200` seulement lorsque PostgreSQL est
accessible.

Le service Render utilise automatiquement la variable `PORT` injectée par
Render. Ne définissez pas `VAROTRA_BIND_ADDR` dans le Blueprint : il prendrait
priorité sur `PORT`. Le conteneur écoute sur `0.0.0.0:<PORT>` et reste
compatible avec `0.0.0.0:8080` en développement local.

### Domaine personnalisé

Dans Render, ajouter `api.varotra.site`, puis créer chez le registrar le DNS
indiqué par Render. Attendre la validation TLS. Ne pas exposer l'URL Render
publique comme URL finale.

## 3. Vercel — portail web

Sélectionner `varotraportal` comme répertoire racine du projet Vercel (Root
Directory), ou définir explicitement le build depuis ce dossier. La commande
`npm run build` produit `dist`, qui est configuré dans
[`../varotraportal/vercel.json`](../varotraportal/vercel.json). Associer
`varotra.site` et `www.varotra.site` à ce projet. Les chemins SPA sont redirigés
vers `index.html` sans rediriger les fichiers statiques.
Le client React sert le portail public, la demande de licence et l'administration
sur ces noms d'hôte. Conserver `app.varotra.site` si une autre application web
est publiée séparément.

Définir `VITE_PORTAL_API_BASE_URL=https://api.varotra.site` pour le build du
portail. `VITE_LICENSE_API_BASE_URL` reste disponible pour les intégrations
desktop existantes et peut être configuré séparément afin d'éviter toute
contradiction entre les builds web et logiciel. Ces variables sont publiques et
ne doivent contenir aucun secret.
Dans Vercel, définir aussi `VITE_CLOUDFLARE_TURNSTILE_SITE_KEY` avec la clé de
site Turnstile, et les paramètres publics `VITE_FIREBASE_*` utilisés par Google
Authentication. La clé publique VAPID (`VITE_FIREBASE_VAPID_KEY`) ne remplace pas
la clé privée du compte de service Firebase.
Le fichier local `varotraportal/firebase-applet-config.json` est ignoré par Git ;
ne l'utilisez pas comme configuration de production. Configurez les valeurs
Firebase Web en variables `VITE_FIREBASE_*` dans Vercel et dans `deploy/.env`
pour le développement local.

Dans Render, configurer `CLOUDFLARE_TURNSTILE_SECRET_KEY` et
`FIREBASE_WEB_API_KEY` comme secrets/variables serveur. Pour activer les
notifications push du portail et du logiciel, ajouter `FIREBASE_SERVICE_ACCOUNT_JSON`
dans les secrets Render avec le JSON complet du compte de service Firebase,
limité au projet qui envoie les notifications. Ne jamais mettre la clé Turnstile
secrète, ce JSON de compte de service ou une clé privée Firebase dans une
variable `VITE_*`.

Le portail enregistre le jeton FCM du navigateur après clic explicite sur
« Activer les notifications push » et permission du navigateur. Les événements
de demandes de licence et de support sont enregistrés dans PostgreSQL et
distribués par l'API FCM. Le logiciel Windows récupère les notifications du
compte pendant la synchronisation; fermer sa fenêtre le réduit dans la zone de
notification Windows afin que le processus puisse continuer à recevoir les
alertes. Utiliser « Quitter VAROTRA » depuis le menu de la zone de notification
pour arrêter complètement la réception en arrière-plan.

Le CTA Windows télécharge directement le MSI `public/downloads/VAROTRA-1.0.0-windows-x64.msi`.
Ne remplacez ce fichier que par un installateur vérifié et signé, et mettez à
jour le nom et la version affichés dans le portail. L'installateur actuellement
fourni n'est pas signé numériquement.

Pour activer le téléchargement Android après publication d'un APK, définir au
build Vercel `VITE_ANDROID_DOWNLOAD_URL` avec son URL HTTPS publique. Sans cette
variable, le portail indique que l'application Android n'est pas encore
disponible. Ne configurez que des URL publiques vérifiées, sans secret.

Ne jamais placer de secret serveur ni d'email d'administration en `VITE_*` : les
vérifications des routes admin ont lieu exclusivement côté API.

Configurer également des limites de débit/WAF côté fournisseur DNS/CDN pour
`/v1/portal/captcha`, `/v1/portal/auth/*`, `/v1/auth/register` et
`/v1/auth/login`. Le dernier couple d'URL reste nécessaire à l'application
desktop et ne passe pas par le CAPTCHA graphique du portail.

Avant le lancement, inscrire l'email du compte d'administration dans
`VAROTRA_PLATFORM_ADMIN_EMAILS` sur Render. Ce compte doit utiliser un mot de
passe fort et le code 2FA par email; ne donnez pas ce droit aux utilisateurs.
Configurer `VAROTRA_LICENSE_SIGNING_KEY_B64` dans le gestionnaire de secrets
Render uniquement, avec la clé privée Ed25519 correspondant à la clé publique
intégrée à l'application livrée. Ne la mettre ni dans Vercel, ni dans Git, ni
dans les journaux. Pour un déploiement à grande échelle, préférer un service
de signature/KMS isolé à une clé exportable dans une variable d'environnement.

## 4. DNS et emails

Dans le registrar de `varotra.site`, créer les enregistrements fournis par
Render et Vercel. Les enregistrements exacts doivent être copiés depuis les
interfaces des fournisseurs après la création des services.

Pour Brevo, ajouter les enregistrements DNS demandés :

- SPF ;
- DKIM ;
- DMARC ;
- éventuel domaine d'envoi dédié.

Les adresses prévues sont :

- `noreply@varotra.site` : emails automatiques ;
- `contact@varotra.site` : support.

Ne jamais utiliser l'adresse `noreply` comme adresse de réponse.

## 5. Brevo

Créer une clé API serveur dans Brevo avec uniquement les permissions SMTP
transactionnel nécessaires. Renseigner dans Render :

```text
BREVO_API_KEY=<clé secrète>
BREVO_SENDER_EMAIL=noreply@varotra.site
BREVO_SENDER_NAME=VAROTRA
VAROTRA_SUPPORT_EMAIL=contact@varotra.site
```

Le client [email.rs](../varotra-server/src/email.rs) utilise l'API Brevo et
échappe les contenus HTML. Les demandes et décisions du portail sont enregistrées
dans une outbox transactionnelle réessayée par le serveur.

La connexion centrale utilise Brevo pour envoyer un code temporaire de 9
caractères au format `XXX-XXX-XXX`. Le code expire après 10 minutes, les
tentatives sont limitées à 5 et un nouveau code peut être demandé après 60
secondes. Le code brut n'est jamais enregistré en PostgreSQL.

## 6. Backblaze B2

1. Créer un bucket privé dédié à VAROTRA.
2. Créer une application key limitée à ce bucket avec les permissions :
   `b2_list_buckets`, `b2_list_files`, `b2_read_files`, `b2_write_files`,
   `b2_delete_files`.
3. Ne jamais utiliser une master key dans Render.
4. Renseigner :

```text
B2_KEY_ID=<key-id>
B2_APPLICATION_KEY=<application-key>
B2_BUCKET_ID=<bucket-id>
B2_BUCKET_NAME=<bucket-name>
```

Les routes `/v1/files`, `/v1/files/{id}` utilisent une authentification Bearer,
limitent les fichiers à 10 Mo et enregistrent les métadonnées dans PostgreSQL.
La clé B2 reste uniquement côté serveur.

## 7. Demande de licence et modération

Le portail à `https://varotra.site` affiche les forfaits, les demandes clients,
l'état de chaque demande et un espace de modération. Les connexions nécessitent
un CAPTCHA de 9 caractères et le code 2FA existant envoyé par email. Après
approbation, l'API signe une licence annuelle, associe le forfait au compte et
à l'établissement, et rend le fichier téléchargeable pendant 24 heures. Le
nettoyage serveur supprime ensuite le fichier et le jeton du stockage de demandes.

La page admin n'est visible que si l'API reconnaît l'email du compte dans
`VAROTRA_PLATFORM_ADMIN_EMAILS`. Les refus, suspensions et réactivations sont
journalisés; désactiver un compte révoque ses sessions, suspend ses établissements
et licences, et révoque ses appareils. Les ventes restent locales hors connexion :
une suspension ne peut donc pas prendre effet sur un appareil qui ne contacte pas
le serveur; elle s'applique lors de sa prochaine opération en ligne.

## 8. Secrets et rotation

Conserver tous les secrets dans le gestionnaire de variables de Render :

- `VAROTRA_DATABASE_URL` ;
- `VAROTRA_JWT_SECRET` ;
- `VAROTRA_LICENSE_SIGNING_KEY_B64` ;
- `VAROTRA_PLATFORM_ADMIN_EMAILS` ;
- `BREVO_API_KEY` ;
- `B2_APPLICATION_KEY`.

Ne jamais placer ces valeurs dans le frontend, dans `VITE_*`, dans Git ou dans
les captures d'écran. La rotation de `VAROTRA_JWT_SECRET` invalide les sessions
actives et impose une reconnexion.

## 9. Monitoring

Configurer :

- alerte Render si le service est indisponible ;
- alerte sur les erreurs HTTP 5xx ;
- alerte Supabase sur la connexion, le stockage et les sauvegardes ;
- surveillance HTTPS de `api.varotra.site` ;
- alertes Brevo sur les échecs d'envoi ;
- conservation des logs serveur ;
- revue régulière de `audit_log`.

Les endpoints disponibles sont :

- `/health` : processus vivant ;
- `/health/ready` : base de données prête ;
- `/swagger-ui` : contrat API.

Swagger doit être désactivé ou limité dans un environnement strictement
public si la documentation ne doit pas être exposée.

## 10. Checklist de mise en ligne

- [ ] Supabase créé avec TLS et sauvegardes testées.
- [ ] API déployée sur Render et `health/ready` valide.
- [ ] `api.varotra.site` configuré avec HTTPS.
- [ ] `varotra.site` configuré sur Vercel avec sortie `dist` et réécriture SPA.
- [ ] `VITE_LICENSE_API_BASE_URL` pointe vers l'API de production.
- [ ] Clé Ed25519 de signature présente uniquement dans le gestionnaire de secrets API.
- [ ] Emails admin explicitement autorisés et protégés par 2FA.
- [ ] Limites de débit/WAF activées sur les routes d'authentification publiques.
- [ ] CORS limité aux domaines autorisés.
- [ ] Compte administrateur initial créé puis jeton bootstrap supprimé.
- [ ] Brevo vérifié avec SPF, DKIM et DMARC.
- [ ] Bucket B2 privé et application key limitée.
- [ ] Monitoring, alertes et restauration testée.
- [ ] Installateurs Windows et Android distribués hors Vercel.
