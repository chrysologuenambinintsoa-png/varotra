-- ============================================================
-- VAROTRA — Seed de référence (exécuté automatiquement sur base neuve)
-- IDs fixes préfixés 's_' pour la reproductibilité.
-- ============================================================

-- ---------- Unités ----------
INSERT OR IGNORE INTO units (id, code, name, kind, decimals, is_system, is_active) VALUES
 ('s_u_piece','PI','Pièce','unit',0,1,1),
 ('s_u_pack','PACK','Paquet','unit',0,1,1),
 ('s_u_carton','CTN','Carton','unit',0,1,1),
 ('s_u_kg','KG','Kilogramme','weight',3,1,1),
 ('s_u_g','G','Gramme','weight',3,1,1),
 ('s_u_l','L','Litre','volume',3,1,1),
 ('s_u_ml','ML','Millilitre','volume',3,1,1),
 ('s_u_m','M','Mètre','length',2,1,1);

INSERT OR IGNORE INTO unit_conversions (id, from_unit_id, to_unit_id, factor_scaled) VALUES
 ('s_c_kg_g','s_u_kg','s_u_g',1000000),
 ('s_c_g_kg','s_u_g','s_u_kg',1000),
 ('s_c_l_ml','s_u_l','s_u_ml',1000000),
 ('s_c_ml_l','s_u_ml','s_u_l',1000);

-- ---------- Devises (taux par défaut modifiables dans Paramètres) ----------
INSERT OR IGNORE INTO currencies (code, name, symbol, decimals, is_main, rate_to_main, rate_updated_at, is_active) VALUES
 ('MGA','Ariary malagasy','Ar',0,1,1000000,NULL,1),
 ('EUR','Euro','€',2,0,4900000000,NULL,1),
 ('USD','Dollar américain','$',2,0,4500000000,NULL,1);

-- ---------- Taxes ----------
INSERT OR IGNORE INTO tax_rates (id, name, rate_bp, is_default, is_active) VALUES
 ('s_t_tva20','TVA 20 %',2000,1,1),
 ('s_t_tva14','TVA 14 %',1400,0,1),
 ('s_t_tva0','Exonéré (0 %)',0,0,1);

-- ---------- Modes de paiement ----------
INSERT OR IGNORE INTO payment_modes (id, code, name, requires_ref, is_cash_like, sort, is_active) VALUES
 ('s_p_cash','cash','Espèces',0,1,1,1),
 ('s_p_mobile','mobile_money','Mobile Money',1,0,2,1),
 ('s_p_card','card','Carte bancaire',1,0,3,1),
 ('s_p_cheque','cheque','Chèque',1,0,4,1),
 ('s_p_transfer','transfer','Virement',1,0,5,1),
 ('s_p_other','other','Autre',0,0,6,1),
 ('s_p_mvola','mvola','Mvola',1,0,7,1),
 ('s_p_airtel_money','airtel_money','Airtel Money',1,0,8,1),
 ('s_p_orange_money','orange_money','Orange Money',1,0,9,1);

-- ---------- Catégories de dépenses ----------
INSERT OR IGNORE INTO expense_categories (id, code, name, is_system, sort, is_active) VALUES
 ('s_e_rent','RENT','Loyer',1,1,1),
 ('s_e_elec','ELEC','Électricité',1,2,1),
 ('s_e_water','WATER','Eau',1,3,1),
 ('s_e_transport','TRANSPORT','Transport',1,4,1),
 ('s_e_salary','SALARY','Salaires',1,5,1),
 ('s_e_internet','INTERNET','Internet / Téléphone',1,6,1),
 ('s_e_supplies','SUPPLIES','Fournitures',1,7,1),
 ('s_e_maint','MAINT','Entretien',1,8,1),
 ('s_e_taxes','TAXES','Impôts et taxes',1,9,1),
 ('s_e_other','OTHER','Autres',1,10,1);

-- ---------- Permissions ----------
INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES
 ('s_per_pos_access','pos.access','pos','Accès à la caisse'),
 ('s_per_pos_discount','pos.discount','pos','Appliquer des remises en caisse'),
 ('s_per_pos_price_edit','pos.price_edit','pos','Modifier les prix en caisse'),
 ('s_per_pos_credit','pos.credit','pos','Vendre à crédit'),
 ('s_per_pos_cancel','pos.cancel_sale','pos','Annuler une vente'),
 ('s_per_pos_refund','pos.refund','pos','Retours et remboursements'),
 ('s_per_pos_hold','pos.hold_basket','pos','Mettre un panier en attente'),
 ('s_per_pos_session_open','pos.session_open','pos','Ouvrir une session de caisse'),
 ('s_per_pos_session_close','pos.session_close','pos','Fermer une session de caisse'),
 ('s_per_pos_cash_movement','pos.cash_movement','pos','Mouvements de caisse manuels'),
 ('s_per_prod_view','products.view','products','Consulter le catalogue'),
 ('s_per_prod_manage','products.manage','products','Créer et modifier des produits'),
 ('s_per_prod_import','products.import','products','Importer des produits (CSV/Excel)'),
 ('s_per_prod_price','products.price_edit','products','Modifier les prix du catalogue'),
 ('s_per_prod_archive','products.archive','products','Archiver/supprimer des produits'),
 ('s_per_inv_view','inventory.view','inventory','Consulter le stock'),
 ('s_per_inv_view_cost','inventory.view_cost','inventory','Voir les coûts et la valorisation'),
 ('s_per_inv_adjust','inventory.adjust','inventory','Ajustements de stock'),
 ('s_per_inv_transfer','inventory.transfer','inventory','Transferts entre emplacements'),
 ('s_per_inv_count','inventory.count','inventory','Inventaire physique'),
 ('s_per_inv_loss','inventory.loss','inventory','Déclarer pertes, casse, péremption'),
 ('s_per_sup_view','suppliers.view','suppliers','Consulter les fournisseurs'),
 ('s_per_sup_manage','suppliers.manage','suppliers','Gérer les fournisseurs'),
 ('s_per_pur_view','purchases.view','purchases','Consulter les commandes'),
 ('s_per_pur_manage','purchases.manage','purchases','Créer des commandes fournisseurs'),
 ('s_per_pur_receive','purchases.receive','purchases','Réceptionner la marchandise'),
 ('s_per_pur_pay','purchases.pay','purchases','Payer les factures fournisseurs'),
 ('s_per_cust_view','customers.view','customers','Consulter les clients'),
 ('s_per_cust_manage','customers.manage','customers','Gérer les clients'),
 ('s_per_cust_credit','customers.credit','customers','Gérer le crédit clients'),
 ('s_per_fin_exp','expenses.manage','finance','Gérer les dépenses'),
 ('s_per_fin_rev','revenues.manage','finance','Gérer les revenus'),
 ('s_per_fin_loss','losses.manage','finance','Gérer les pertes'),
 ('s_per_acc_view','accounting.view','accounting','Consulter la comptabilité'),
 ('s_per_acc_manage','accounting.manage','accounting','Saisir des écritures'),
 ('s_per_acc_validate','accounting.validate','accounting','Valider / contre-passer des écritures'),
 ('s_per_acc_close','accounting.close_period','accounting','Clôturer un exercice'),
 ('s_per_rep_view','reports.view','reports','Consulter les rapports'),
 ('s_per_rep_export','reports.export','reports','Exporter les rapports'),
 ('s_per_emp_view','employees.view','employees','Consulter les employés'),
 ('s_per_emp_manage','employees.manage','employees','Gérer utilisateurs, rôles, permissions'),
 ('s_per_set_view','settings.view','settings','Consulter les paramètres'),
 ('s_per_set_manage','settings.manage','settings','Modifier les paramètres'),
 ('s_per_backup','backup.manage','backup','Sauvegardes et restauration'),
 ('s_per_lic_view','license.view','licenses','Consulter la licence');

-- ---------- Rôles ----------
INSERT OR IGNORE INTO roles (id, code, name, is_system) VALUES
 ('s_r_admin','admin','Administrateur',1),
 ('s_r_owner','owner','Propriétaire',1),
 ('s_r_manager','manager','Responsable magasin',1),
 ('s_r_cashier','cashier','Caissier',1),
 ('s_r_stock','stock_manager','Gestionnaire de stock',1),
 ('s_r_accountant','accountant','Comptable',1),
 ('s_r_custom','custom','Employé personnalisé',1);

-- Administrateur et propriétaire : tout
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT 's_r_admin', id FROM permissions;
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT 's_r_owner', id FROM permissions;

-- Responsable magasin
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
 ('s_r_manager','s_per_pos_access'),('s_r_manager','s_per_pos_discount'),('s_r_manager','s_per_pos_price_edit'),
 ('s_r_manager','s_per_pos_credit'),('s_r_manager','s_per_pos_cancel'),('s_r_manager','s_per_pos_refund'),
 ('s_r_manager','s_per_pos_hold'),('s_r_manager','s_per_pos_session_open'),('s_r_manager','s_per_pos_session_close'),
 ('s_r_manager','s_per_pos_cash_movement'),('s_r_manager','s_per_prod_view'),('s_r_manager','s_per_prod_manage'),
 ('s_r_manager','s_per_prod_import'),('s_r_manager','s_per_prod_price'),('s_r_manager','s_per_prod_archive'),
 ('s_r_manager','s_per_inv_view'),('s_r_manager','s_per_inv_view_cost'),('s_r_manager','s_per_inv_adjust'),
 ('s_r_manager','s_per_inv_transfer'),('s_r_manager','s_per_inv_count'),('s_r_manager','s_per_inv_loss'),
 ('s_r_manager','s_per_sup_view'),('s_r_manager','s_per_sup_manage'),('s_r_manager','s_per_pur_view'),
 ('s_r_manager','s_per_pur_manage'),('s_r_manager','s_per_pur_receive'),('s_r_manager','s_per_pur_pay'),
 ('s_r_manager','s_per_cust_view'),('s_r_manager','s_per_cust_manage'),('s_r_manager','s_per_cust_credit'),
 ('s_r_manager','s_per_fin_exp'),('s_r_manager','s_per_fin_rev'),('s_r_manager','s_per_fin_loss'),
 ('s_r_manager','s_per_acc_view'),('s_r_manager','s_per_rep_view'),('s_r_manager','s_per_rep_export'),
 ('s_r_manager','s_per_emp_view'),('s_r_manager','s_per_set_view');

-- Caissier
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
 ('s_r_cashier','s_per_pos_access'),('s_r_cashier','s_per_pos_hold'),
 ('s_r_cashier','s_per_pos_session_open'),('s_r_cashier','s_per_pos_session_close'),
 ('s_r_cashier','s_per_prod_view'),('s_r_cashier','s_per_cust_view'),('s_r_cashier','s_per_cust_manage');

-- Gestionnaire de stock
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
 ('s_r_stock','s_per_prod_view'),('s_r_stock','s_per_prod_manage'),('s_r_stock','s_per_prod_import'),
 ('s_r_stock','s_per_prod_price'),('s_r_stock','s_per_prod_archive'),('s_r_stock','s_per_inv_view'),
 ('s_r_stock','s_per_inv_view_cost'),('s_r_stock','s_per_inv_adjust'),('s_r_stock','s_per_inv_transfer'),
 ('s_r_stock','s_per_inv_count'),('s_r_stock','s_per_inv_loss'),('s_r_stock','s_per_sup_view'),
 ('s_r_stock','s_per_sup_manage'),('s_r_stock','s_per_pur_view'),('s_r_stock','s_per_pur_manage'),
 ('s_r_stock','s_per_pur_receive'),('s_r_stock','s_per_rep_view');

-- Comptable
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
 ('s_r_accountant','s_per_acc_view'),('s_r_accountant','s_per_acc_manage'),('s_r_accountant','s_per_acc_validate'),
 ('s_r_accountant','s_per_acc_close'),('s_r_accountant','s_per_fin_exp'),('s_r_accountant','s_per_fin_rev'),
 ('s_r_accountant','s_per_fin_loss'),('s_r_accountant','s_per_rep_view'),('s_r_accountant','s_per_rep_export'),
 ('s_r_accountant','s_per_inv_view'),('s_r_accountant','s_per_inv_view_cost'),('s_r_accountant','s_per_cust_view'),
 ('s_r_accountant','s_per_sup_view'),('s_r_accountant','s_per_pur_view'),('s_r_accountant','s_per_lic_view');

-- ---------- Plan comptable (simplifié, inspiré SYSCOHADA — entièrement configurable) ----------
INSERT OR IGNORE INTO accounting_accounts (id, code, name, class, acc_type, is_system, is_active) VALUES
 ('s_a_101','101','Capital social',1,'equity',1,1),
 ('s_a_120','120','Résultat de l''exercice',1,'equity',1,1),
 ('s_a_129','129','Report à nouveau',1,'equity',1,1),
 ('s_a_161','161','Emprunts',2,'liability',1,1),
 ('s_a_401','401','Fournisseurs, comptes créditeurs',4,'liability',1,1),
 ('s_a_411','411','Clients',4,'asset',1,1),
 ('s_a_421','421','Personnel, rémunérations dues',4,'liability',1,1),
 ('s_a_431','431','Sécurité sociale et organismes sociaux',4,'liability',1,1),
 ('s_a_4431','4431','État, TVA facturée (collectée)',4,'liability',1,1),
 ('s_a_4441','4441','État, TVA due',4,'liability',1,1),
 ('s_a_4452','4452','État, TVA récupérable',4,'asset',1,1),
 ('s_a_471','471','Comptes d''attente',4,'asset',1,1),
 ('s_a_521','521','Banques',5,'asset',1,1),
 ('s_a_571','571','Caisse',5,'asset',1,1),
 ('s_a_58','58','Virements internes',5,'asset',1,1),
 ('s_a_601','601','Achats de marchandises',6,'expense',1,1),
 ('s_a_605','605','Autres achats',6,'expense',1,1),
 ('s_a_611','611','Transports',6,'expense',1,1),
 ('s_a_622','622','Locations et charges locatives',6,'expense',1,1),
 ('s_a_624','624','Entretien et réparations',6,'expense',1,1),
 ('s_a_625','625','Primes d''assurance',6,'expense',1,1),
 ('s_a_627','627','Publicité et promotions',6,'expense',1,1),
 ('s_a_628','628','Frais de télécommunications',6,'expense',1,1),
 ('s_a_641','641','Rémunérations du personnel',6,'expense',1,1),
 ('s_a_645','645','Charges sociales',6,'expense',1,1),
 ('s_a_651','651','Charges d''intérêts',6,'expense',1,1),
 ('s_a_658','658','Charges diverses',6,'expense',1,1),
 ('s_a_6581','6581','Pertes sur stocks (casse, vol, péremption)',6,'expense',1,1),
 ('s_a_6582','6582','Écart de caisse (déficit)',6,'expense',1,1),
 ('s_a_659','659','Impôts et taxes locaux',6,'expense',1,1),
 ('s_a_701','701','Ventes de marchandises',7,'revenue',1,1),
 ('s_a_758','758','Produits divers',7,'revenue',1,1),
 ('s_a_7581','7581','Écart de caisse (excédent)',7,'revenue',1,1),
 ('s_a_771','771','Revenus financiers',7,'revenue',1,1);

INSERT OR IGNORE INTO accounting_journals (id, code, name, jtype) VALUES
 ('s_j_vte','VTE','Journal des ventes','sales'),
 ('s_j_ach','ACH','Journal des achats','purchase'),
 ('s_j_csq','CSQ','Journal de caisse','cash'),
 ('s_j_ban','BAN','Journal de banque','bank'),
 ('s_j_div','DIV','Journal divers','general');

-- ---------- Paramètres par défaut ----------
INSERT OR IGNORE INTO application_settings (key, value, updated_at) VALUES
 ('app.language','"fr"','2026-01-01T00:00:00Z'),
 ('app.theme','"light"','2026-01-01T00:00:00Z'),
 ('app.auto_lock_minutes','15','2026-01-01T00:00:00Z'),
 ('app.pin_enabled','true','2026-01-01T00:00:00Z'),
 ('app.ticket.format','"ticket80"','2026-01-01T00:00:00Z'),
 ('app.ticket.header','""','2026-01-01T00:00:00Z'),
 ('app.ticket.footer','""','2026-01-01T00:00:00Z'),
 ('app.invoice.format','"a4"','2026-01-01T00:00:00Z'),
 ('app.pos.tax_inclusive','true','2026-01-01T00:00:00Z'),
 ('app.pos.allow_price_edit','false','2026-01-01T00:00:00Z'),
 ('app.pos.allow_discount','true','2026-01-01T00:00:00Z'),
 ('app.pos.max_discount_bp','2000','2026-01-01T00:00:00Z'),
 ('app.pos.allow_credit','true','2026-01-01T00:00:00Z'),
 ('app.backup.auto','true','2026-01-01T00:00:00Z'),
 ('app.backup.on_close','false','2026-01-01T00:00:00Z'),
 ('app.backup.periodic_hours','24','2026-01-01T00:00:00Z'),
 ('app.backup.last_dir','""','2026-01-01T00:00:00Z'),
 ('app.inventory.expiry_alert_days','30','2026-01-01T00:00:00Z'),
 ('app.inventory.low_stock_alert','true','2026-01-01T00:00:00Z'),
 ('app.setup_done','false','2026-01-01T00:00:00Z');
