# VAROTRA — Checklist de mise en production Windows

## Avant la première livraison

- [ ] Remplacer tout secret de développement par les secrets de production.
- [ ] Conserver la clé privée Ed25519 de licence hors du dépôt, dans un coffre hors
  ligne avec une copie de sauvegarde contrôlée. La clé publique compilée doit
  correspondre à cette clé privée.
- [ ] Acheter/obtenir un certificat Authenticode de l'éditeur et signer les binaires
  et installateurs avant distribution. Une compilation Tauri réussie ne signifie pas
  que le programme est signé.
- [ ] Choisir la version de livraison et mettre à jour de façon cohérente les versions
  du workspace Rust, de l'application et de Tauri.
- [ ] Décider de la politique de licence (bénéficiaire, édition, durée et réactivation)
  et produire une licence de test distincte de toute licence client.

## Vérifications avant publication

- [ ] `npm ci`
- [ ] `npm test`
- [ ] `cargo test --workspace`
- [ ] `npm run tauri build -- --bundles nsis`
- [ ] Installer le NSIS produit sur une machine Windows propre, sans environnement
  de développement, puis vérifier démarrage, mise à niveau et désinstallation.
- [ ] Tester le premier démarrage, création du magasin, connexion et activation avec
  une licence signée par la clé de production.
- [ ] Tester sauvegarde et restauration sur des données de test représentatives.
- [ ] Vérifier que les fichiers `.env`, clés privées, bases de données, sauvegardes et
  licences clients ne sont pas inclus dans les artefacts.
- [ ] Publier les empreintes SHA-256 des installateurs et conserver les artefacts et
  journaux de build correspondant à la version.

## Automatisation et éléments restant à fournir

La CI construit l'installateur NSIS Windows et exécute les tests frontend et Rust.
Elle ne signe pas les binaires : le certificat Authenticode et les secrets de
signature doivent être configurés dans l'environnement de publication, jamais dans
le dépôt.

Si le serveur central est mis en service, appliquer également la checklist TLS,
secrets, sauvegarde PostgreSQL et surveillance du [guide d'installation](./INSTALLATION.md).
