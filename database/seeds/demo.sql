-- ============================================================
-- VAROTRA — Données de DÉMONSTRATION (environnement d'essai)
-- ⚠️  Ce fichier n'est JAMAIS exécuté automatiquement.
--     Il ne peut être chargé que depuis Paramètres → Maintenance →
--     « Charger les données de démonstration » avec confirmation explicite.
--     Les quantités initiales créent des mouvements réels de type 'initial'.
--     Aucune vente, dépense ou statistique fictive n'est générée :
--     le tableau de bord ne montre que des opérations réellement réalisées.
-- Jetons remplacés au chargement : {{WH}} entrepôt, {{U}} utilisateur.
-- ============================================================

INSERT INTO categories (id, code, name, sort, is_active, created_at, updated_at) VALUES
 ('demo_c1','ALIM','Épicerie',1,1,'{{NOW}}','{{NOW}}'),
 ('demo_c2','BOISS','Boissons',2,1,'{{NOW}}','{{NOW}}'),
 ('demo_c3','HYGI','Hygiène & Entretien',3,1,'{{NOW}}','{{NOW}}'),
 ('demo_c4','BAR','Bar & Alcool',4,1,'{{NOW}}','{{NOW}}');

INSERT INTO brands (id, name, is_active) VALUES
 ('demo_b1','TAF',1),('demo_b2','Star Madagascar',1),('demo_b3','Koba',1),('demo_b4','Local',1);

INSERT INTO suppliers (id, name, contact_name, phone, email, address, city, country, payment_terms, credit_days, is_active, created_at, updated_at) VALUES
 ('demo_s1','Grossiste Analakely','Rasoa H.','034 12 345 67','contact@analakely.mg','Marché Analakely','Antananarivo','Madagascar','30 jours',30,1,'{{NOW}}','{{NOW}}'),
 ('demo_s2','Star Madagascar','Distribution','033 98 765 43','commande@star.mg','Ampasamadinika','Antananarivo','Madagascar','15 jours',15,1,'{{NOW}}','{{NOW}}'),
 ('demo_s3','Comptoir Alimentaire Toamasina','Jean R.','032 45 678 90','vente@cat.mg','Bazary Be','Toamasina','Madagascar','Comptant',0,1,'{{NOW}}','{{NOW}}');

INSERT INTO products (id, sku, name, description, category_id, brand_id, unit_id, sale_unit_id, sale_type, track_stock, track_lot, track_expiry, is_drink, cost_price, sale_price, tax_rate_id, tax_inclusive, min_stock, max_stock, default_warehouse_id, default_supplier_id, valuation_method, status, created_by, created_at, updated_at) VALUES
 ('demo_p1','RIZ-1KG','Riz blanc local 1 kg','Riz de qualité, sac de 1 kg','demo_c1','demo_b4','s_u_kg','s_u_kg','weight',1,1,1,0,2800000,3500000,'s_t_tva0',1,20000,500000,'{{WH}}','demo_s1','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p2','RIZ-5KG','Riz makalioka 5 kg','Sac familial de 5 kg','demo_c1','demo_b4','s_u_piece','s_u_piece','unit',1,1,1,0,14000000,17500000,'s_t_tva0',1,10,120,'{{WH}}','demo_s1','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p3','HUILE-1L','Huile de tournesol 1 L','Huile alimentaire raffinée','demo_c1','demo_b1','s_u_l','s_u_piece','unit',1,0,1,0,7200000,8900000,'s_t_tva20',1,12,150,'{{WH}}','demo_s1','cump',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p4','SUCRE-1KG','Sucre blanc 1 kg','Sucre granulé blanc','demo_c1','demo_b4','s_u_kg','s_u_kg','weight',1,0,0,0,4800000,5600000,'s_t_tva0',1,15000,400000,'{{WH}}','demo_s3','cump',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p5','FARINE-1KG','Farine de blé 1 kg','Farine pâtissière','demo_c1','demo_b4','s_u_kg','s_u_kg','weight',1,0,1,0,3400000,4200000,'s_t_tva0',1,10000,200000,'{{WH}}','demo_s3','cump',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p6','SEL-500G','Sel iodé 500 g','Sel de cuisine iodé','demo_c1','demo_b4','s_u_g','s_u_piece','unit',1,0,0,0,500000,800000,'s_t_tva0',1,12000,100000,'{{WH}}','demo_s3','cump',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p7','CAFE-250G','Café moulu 250 g','Café de Fianarantsoa','demo_c1','demo_b4','s_u_g','s_u_piece','unit',1,0,1,0,5200000,6500000,'s_t_tva20',1,10,80,'{{WH}}','demo_s3','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p8','SAVON-200G','Savon de Marseille 200 g','Savon multi-usages','demo_c3','demo_b4','s_u_piece','s_u_piece','unit',1,0,0,0,1200000,1800000,'s_t_tva20',1,24,240,'{{WH}}','demo_s1','cump',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p9','DETERG-1L','Détergent liquide 1 L','Nettoyant multi-surfaces','demo_c3','demo_b4','s_u_l','s_u_piece','unit',1,0,0,0,4500000,6200000,'s_t_tva20',1,8,60,'{{WH}}','demo_s1','cump',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p10','EAU-1.5L','Eau minérale 1,5 L','Bouteille d''eau plate','demo_c2','demo_b2','s_u_l','s_u_piece','unit',1,0,1,1,1000000,1600000,'s_t_tva20',1,24,240,'{{WH}}','demo_s2','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p11','COCA-33CL','Coca-Cola 33 cl','Canette de boisson gazeuse','demo_c2','demo_b2','s_u_ml','s_u_piece','unit',1,0,1,1,1400000,2200000,'s_t_tva20',1,24,120,'{{WH}}','demo_s2','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p12','LIMA-25CL','Lima orange 25 cl','Soda petit format','demo_c2','demo_b2','s_u_ml','s_u_piece','unit',1,0,1,1,800000,1300000,'s_t_tva20',1,24,120,'{{WH}}','demo_s2','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p13','THB-65CL','THB 65 cl','Bouteille de bière Blonde THB','demo_c4','demo_b2','s_u_ml','s_u_piece','unit',1,0,1,1,3000000,4500000,'s_t_tva20',1,24,96,'{{WH}}','demo_s2','fifo',1,'{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_p14','BONBON-50G','Bonbons Angisy 50 g','Assortiment de bonbons','demo_c1','demo_b4','s_u_g','s_u_piece','unit',1,0,1,0,600000,1000000,'s_t_tva20',1,20,150,'{{WH}}','demo_s3','cump',1,'{{U}}','{{NOW}}','{{NOW}}');

-- Codes-barres EAN-13 de démonstration (checksums valides)
INSERT INTO product_barcodes (id, product_id, barcode, btype, is_primary) VALUES
 ('demo_bc1','demo_p2','6001234000017','ean13',1),
 ('demo_bc2','demo_p3','6001234000024','ean13',1),
 ('demo_bc3','demo_p4','6001234000031','ean13',1),
 ('demo_bc4','demo_p5','6001234000048','ean13',1),
 ('demo_bc5','demo_p6','6001234000055','ean13',1),
 ('demo_bc6','demo_p7','6001234000062','ean13',1),
 ('demo_bc7','demo_p8','6001234000079','ean13',1),
 ('demo_bc8','demo_p9','6001234000086','ean13',1),
 ('demo_bc9','demo_p10','6001234000093','ean13',1),
 ('demo_bc10','demo_p11','6001234000109','ean13',1),
 ('demo_bc11','demo_p12','6001234000116','ean13',1),
 ('demo_bc12','demo_p13','6001234000123','ean13',1),
 ('demo_bc13','demo_p14','6001234000130','ean13',1);

-- Stock initial réel : crée des mouvements 'initial' traçables (quantités en milli-unités)
INSERT INTO stock_movements (id, product_id, variant_id, warehouse_id, movement_type, quantity, unit_cost, total_cost, reason, ref_type, user_id, occurred_at, created_at) VALUES
 ('demo_m01','demo_p1','','{{WH}}','initial',300000,2800000,840000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m02','demo_p2','','{{WH}}','initial',30,14000000,420000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m03','demo_p3','','{{WH}}','initial',60,7200000,432000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m04','demo_p4','','{{WH}}','initial',150000,4800000,720000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m05','demo_p5','','{{WH}}','initial',80000,3400000,272000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m06','demo_p6','','{{WH}}','initial',100,500000,50000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m07','demo_p7','','{{WH}}','initial',40,5200000,208000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m08','demo_p8','','{{WH}}','initial',120,1200000,144000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m09','demo_p9','','{{WH}}','initial',30,4500000,135000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m10','demo_p10','','{{WH}}','initial',96,1000000,96000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m11','demo_p11','','{{WH}}','initial',72,1400000,100800000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m12','demo_p12','','{{WH}}','initial',60,800000,48000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m13','demo_p13','','{{WH}}','initial',48,3000000,144000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}'),
 ('demo_m14','demo_p14','','{{WH}}','initial',80,600000,48000000,'Stock initial (démo)','initial','{{U}}','{{NOW}}','{{NOW}}');

INSERT INTO stock_levels (id, product_id, variant_id, warehouse_id, quantity, cump_cost) VALUES
 ('demo_sl01','demo_p1','','{{WH}}',300000,2800000),
 ('demo_sl02','demo_p2','','{{WH}}',30,14000000),
 ('demo_sl03','demo_p3','','{{WH}}',60,7200000),
 ('demo_sl04','demo_p4','','{{WH}}',150000,4800000),
 ('demo_sl05','demo_p5','','{{WH}}',80000,3400000),
 ('demo_sl06','demo_p6','','{{WH}}',100,500000),
 ('demo_sl07','demo_p7','','{{WH}}',40,5200000),
 ('demo_sl08','demo_p8','','{{WH}}',120,1200000),
 ('demo_sl09','demo_p9','','{{WH}}',30,4500000),
 ('demo_sl10','demo_p10','','{{WH}}',96,1000000),
 ('demo_sl11','demo_p11','','{{WH}}',72,1400000),
 ('demo_sl12','demo_p12','','{{WH}}',60,800000),
 ('demo_sl13','demo_p13','','{{WH}}',48,3000000),
 ('demo_sl14','demo_p14','','{{WH}}',80,600000);

-- Lots datés pour les produits périssables (FEFO)
INSERT INTO stock_lots (id, product_id, warehouse_id, lot_code, quantity, unit_cost, expires_at, received_at, status) VALUES
 ('demo_l1','demo_p1','{{WH}}','L-DEMO-001',150000,2800000,'{{NOW+45d}}','{{NOW}}','available'),
 ('demo_l2','demo_p1','{{WH}}','L-DEMO-002',150000,2800000,'{{NOW+150d}}','{{NOW}}','available'),
 ('demo_l3','demo_p10','{{WH}}','L-DEMO-003',96,1000000,'{{NOW+20d}}','{{NOW}}','available'),
 ('demo_l4','demo_p11','{{WH}}','L-DEMO-004',72,1400000,'{{NOW+90d}}','{{NOW}}','available'),
 ('demo_l5','demo_p12','{{WH}}','L-DEMO-005',60,800000,'{{NOW+7d}}','{{NOW}}','available'),
 ('demo_l6','demo_p13','{{WH}}','L-DEMO-006',48,3000000,'{{NOW+120d}}','{{NOW}}','available');

INSERT INTO customers (id, name, phone, email, address, city, credit_limit, balance, is_active, created_at, updated_at) VALUES
 ('demo_cu1','Restaurant Isotry','034 11 22 33 44','contact@isotry.mg','Lot II M 12','Antananarivo',500000000,0,1,'{{NOW}}','{{NOW}}'),
 ('demo_cu2','Mme Voahangy','032 55 66 77 88',NULL,'Analamahitsy','Antananarivo',100000000,0,1,'{{NOW}}','{{NOW}}'),
 ('demo_cu3','Épi-bar La Croisette','033 44 55 66 77',NULL,'Boulevard Gal de Gaulle','Mahajanga',300000000,0,1,'{{NOW}}','{{NOW}}');
