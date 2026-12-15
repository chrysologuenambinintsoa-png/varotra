# Mise en production VAROTRA

Cette configuration cible :

- `https://api.varotra.site` : API Rust sur Render ;
- `https://app.varotra.site` : application web ou console d'administration sur Vercel ;
- `https://www.varotra.site` : site vitrine sur Vercel ;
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
4. Vérifier que `VAROTRA_ALLOWED_ORIGINS` contient exactement :

```text
https://app.varotra.site,https://www.varotra.site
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

## 3. Vercel — site vitrine

Le site vitrine doit être créé dans un projet Vercel séparé. Il doit utiliser
`www.varotra.site` comme domaine personnalisé. Ajouter une redirection
`varotra.site` vers `https://www.varotra.site`.

Le projet `app.varotra.site` doit être séparé si l'interface web est publiée.
Il ne doit pas contenir les secrets du backend. Toute URL API doit être
configurée comme variable publique uniquement si elle ne contient aucun secret.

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
échappe les contenus HTML. Les templates métier doivent être ajoutés avant
l'ouverture des parcours qui envoient des emails.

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

## 7. Premier administrateur plateforme

1. Définir temporairement un jeton aléatoire d'au moins 32 caractères :

```text
VAROTRA_ADMIN_BOOTSTRAP_TOKEN=<jeton-long-et-aléatoire>
```

2. Appeler une seule fois :

```http
POST https://api.varotra.site/v1/auth/bootstrap-admin
X-Bootstrap-Token: <jeton>
Content-Type: application/json

{
  "email": "admin@varotra.site",
  "password": "<mot-de-passe-de-12-caracteres-minimum>",
  "full_name": "Administrateur VAROTRA"
}
```

3. Vérifier la connexion depuis **Plateforme**.
4. Supprimer immédiatement `VAROTRA_ADMIN_BOOTSTRAP_TOKEN` de Render puis
   redéployer. L'endpoint refuse toute nouvelle initialisation dès qu'un
   administrateur existe.

## 8. Secrets et rotation

Conserver tous les secrets dans le gestionnaire de variables de Render :

- `VAROTRA_DATABASE_URL` ;
- `VAROTRA_JWT_SECRET` ;
- `BREVO_API_KEY` ;
- `B2_APPLICATION_KEY` ;
- `VAROTRA_ADMIN_BOOTSTRAP_TOKEN` temporairement.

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
- [ ] `www.varotra.site` et `app.varotra.site` configurés sur Vercel.
- [ ] CORS limité aux domaines autorisés.
- [ ] Compte administrateur initial créé puis jeton bootstrap supprimé.
- [ ] Brevo vérifié avec SPF, DKIM et DMARC.
- [ ] Bucket B2 privé et application key limitée.
- [ ] Monitoring, alertes et restauration testée.
- [ ] Installateurs Windows et Android distribués hors Vercel.
