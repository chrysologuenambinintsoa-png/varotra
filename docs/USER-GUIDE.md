# VAROTRA — Guide utilisateur

## Tableau de bord
Indicateurs réels (CA jour/mois, panier moyen, bénéfice, dépenses, pertes, valeur du
stock, dettes) + graphiques (7 jours, évolution mensuelle, catégories, paiements) +
alertes de stock et suggestions de réapprovisionnement. Aucun chiffre fictif : tout
vient de la base.

## Caisse (POS)
1. **Ouvrir la caisse** (fonds initial) — obligatoire pour encaisser en espèces.
2. Chercher un produit (F2), cliquer dans la grille, ou **scanner un code-barres**
   (la saisie complète + Entrée ajoute l'article).
3. Ajuster quantités/prix (permission requise)/remises par ligne.
4. Paiement : sélectionner un mode, saisir le montant reçu, Entrée ajoute ;
   modes multiples = **paiement mixte**. Client sélectionné (F4) = vente à crédit
   possible dans la limite autorisée.
5. **Encaisser** (F8) → monnaie à rendre → impression ticket/facture.
6. **Mettre en attente** un panier, le restaurer depuis « En attente ».
7. **Fermer la caisse** : compter le tiroir, l'écart génère une écriture comptable.

Raccourcis : F2 recherche · F4 client · F8 encaisser.

## Produits
Création complète (SKU, code-barres généré, image, catégorie, marque, unité, prix,
TVA, seuils, méthode de valorisation, consigne). Import CSV/Excel (en-têtes souples :
nom, sku, catégorie, prix achat, prix vente, tva, stock…), export CSV. Fiche détail :
mouvements, historique de prix, historique d'achats. Dupliquer, archiver, ajouter du
stock initial.

## Stock
- **Niveaux** : quantité, CUMP, valeur ; filtres (faible, rupture, surstock).
- **Mouvements** : journal complet traçable (ventes, achats, ajustements, pertes…).
- **Lots** : suivi par lot + péremption (vente FEFO recommandée automatiquement).
- **Alertes** : rupture, faible, surstock, péremption proche/périmée, sans mouvement.
- **Inventaire physique** : saisir les comptés, valider → ajustements + écritures.
- **Valorisation** : valeur totale du stock par produit (FIFO/CUMP).

## Fournisseurs & Achats
Fiches fournisseurs (conditions, délais, dettes). Commandes (PO) multi-lignes →
**réception partielle ou complète** avec lots et péremption → stock, coûts et dettes
mis à jour automatiquement. Paiements fournisseurs, relevés, documents importés
(factures PDF, bons de livraison, Excel) avec rattachement aux achats.

## Clients
Fiches + limites de crédit. Ventes à crédit depuis la caisse, encaissements partiels,
relevés de compte (débit/crédit), créances.

## Dépenses / Revenus / Pertes
Dépenses catégorisées (loyer, électricité, salaires…) avec justificatif importé ;
la suppression **contre-passe** l'écriture comptable. Revenus complémentaires
(la caisse n'y figure jamais — zéro doublon). Pertes enregistrées depuis Stock.

## Comptabilité
Écritures automatiques horodatées avec origine identifiable (vente, achat, dépense,
clôture caisse, perte, annulation). Saisie manuelle **équilibrée obligatoire**,
validation, contre-passation. Balance générale équilibrée, grand livre par compte,
résultat simplifié, TVA (collectée/déductible/à payer), clôture d'exercice traçable.

## Rapports
Ventes (journalier), produits (top/last), marges par produit, performance des
employés. Filtres de période + **export PDF** (reprend exactement les données) et CSV.

## Employés
Dans **Paramètres → Équipe et rôles**, un administrateur peut créer des comptes
salariés, attribuer plusieurs rôles prédéfinis (propriétaire, administrateur,
responsable, gestionnaire de stock, comptable, caissier), activer/désactiver un
compte et créer des rôles personnalisés avec des permissions par module. Les
rôles système et le compte propriétaire sont protégés. Les modifications de
rôle invalident les sessions concernées afin que les nouveaux droits prennent
effet à la prochaine connexion.

Les comptes salariés de cette interface sont locaux à l'installation et
fonctionnent hors connexion. Le rôle d'un terminal appairé limite également les
permissions locales de la session; il ne remplace pas les rôles des employés.
Les comptes clients/fournisseurs ne sont pas attribués comme rôles de salarié.

## Mode hors connexion et synchronisation
La caisse continue à enregistrer les ventes dans SQLite sans Internet. Pour
envoyer les ventes et retours au serveur central, un administrateur connecte son
compte central dans **Plateforme**, puis lie l'installation au magasin central.
Dans **Paramètres → Appareils et terminaux**, il choisit le rôle et le nom du
terminal à ajouter. Le serveur affiche un code temporaire valable 15 minutes et
un QR code équivalent. Sur l'appareil à rattacher, l'écran d'activation accepte
la saisie du code ou la lecture QR; l'appareil reçoit son magasin et son rôle
sans connexion par compte central. Le code est à usage unique et l'administrateur
peut révoquer le jeton immédiatement depuis la liste des appareils.

À la première liaison, le catalogue et les données
commerciales existantes sont mis en file pour le bootstrap. Les changements de
catalogue, stock, achats/réceptions, ventes/retours, caisse, partenaires,
finances et comptabilité sont capturés transactionnellement dans l'outbox SQLite.
Ils sont envoyés automatiquement et les changements des autres appareils sont
appliqués par une inbox idempotente avec curseur persistant. Le badge affiche les
événements en attente, les erreurs et les conflits; les ventes restent utilisables
sans Internet.

Les identifiants d'employés, mots de passe, rôles locaux et les pièces jointes
fichiers ne sont pas répliqués par ce flux. Les chemins de fichiers locaux sont
volontairement exclus. Les conflits de version reçus sont consultables dans
Plateforme, avec choix de conserver la version locale ou d'appliquer la version
centrale. Les collisions de références uniques et les divergences de référentiels
entre installations demandent encore un traitement métier; les documents binaires
nécessitent un stockage cloud dédié. Supabase peut héberger PostgreSQL via
`VAROTRA_DATABASE_URL`, mais son déploiement réel n'est pas validé ici. Brevo est
prévu pour les emails support/contact; son envoi n'est pas encore activé.

## Paramètres
- **Système** : langue (fr/mg/en instantané), thème clair/sombre, formats, verrouillage auto.
- **Magasin** : identité, logo, légal (NIF/STAT/RCS), taxes personnalisées.
- **Caisse** : document automatique, formats de ticket et personnalisation des factures
  (format A4/A5, titre, couleur, pied de page et éléments affichés).
- **Stock** : alertes péremption, unités personnalisées, méthode de valorisation.
- **Devises** : principales/secondaires, taux **manuels** (aucun service en ligne),
  historique ; chaque transaction conserve le taux appliqué.
- **Sécurité** : PIN, mot de passe et code de récupération.
- **Maintenance** : sauvegardes (dossier libre, vérification SHA-256, restauration avec
  copie de sécurité préalable), diagnostic d'intégrité, version & dossier de données.

## Impression
Tickets 58/80 mm et factures A5/A4 générés en PDF local → fenêtre d'impression
Windows (imprimantes thermiques incluses). Export PDF sauvegardable, réimpression
depuis l'historique des ventes. Les options de facture se règlent dans
**Paramètres → Caisse → Facture**, avec un aperçu en direct ; l'identité et le logo
du magasin proviennent de **Paramètres → Magasin**.
