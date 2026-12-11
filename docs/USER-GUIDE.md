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
Création d'utilisateurs, rôles (7 prédéfinis + personnalisés), permissions
granulaires (~40 : caisse, remises, annulations, comptabilité…), journal d'audit
de toutes les actions sensibles.

## Paramètres
- **Système** : langue (fr/mg/en instantané), thème clair/sombre, formats, verrouillage auto.
- **Magasin** : identité, logo, légal (NIF/STAT/RCS), taxes personnalisées.
- **Caisse** : format ticket 58/80 mm, modes de paiement configurables, fonds initial.
- **Stock** : alertes péremption, unités personnalisées, méthode de valorisation.
- **Devises** : principales/secondaires, taux **manuels** (aucun service en ligne),
  historique ; chaque transaction conserve le taux appliqué.
- **Sécurité** : PIN, mot de passe, Windows Hello, code de récupération.
- **Maintenance** : sauvegardes (dossier libre, vérification SHA-256, restauration avec
  copie de sécurité préalable), diagnostic d'intégrité, données de démonstration
  (volontaires), version & dossier de données.

## Impression
Tickets 58/80 mm et factures A5/A4 générés en PDF local → fenêtre d'impression
Windows (imprimantes thermiques incluses). Export PDF sauvegardable, réimpression
depuis l'historique des ventes.
