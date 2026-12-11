//! Tests d'intégration VAROTRA — parcours métier réels sur une base SQLite en mémoire.
//! Chaque test exécute un flux complet : configuration → produits → achats → ventes →
//! finance → comptabilité, et vérifie les invariants (stock, écritures, soldes).

use rusqlite::Connection;
use varotra_core::models::*;
use varotra_core::services::{auth, cash, catalog, finance, inventory, partners, purchasing, sales};

fn setup_db() -> (Connection, String, String) {
    let mut conn = varotra_core::db::open_memory().expect("base mémoire");
    let payload = SetupPayload {
        owner: OwnerInput {
            full_name: "Rakoto Jean".into(),
            phone: Some("+261 34 12 345 67".into()),
            address: Some("Lot II M 12 Antananarivo".into()),
            email: None,
            identifier: Some("RAKOTO-J".into()),
        },
        shop: ShopInput {
            name: "Épicerie Test".into(),
            logo_path: None,
            shop_type: "epicerie".into(),
            address: Some("Analakely".into()),
            city: Some("Antananarivo".into()),
            region: Some("Analamanga".into()),
            country: Some("Madagascar".into()),
            phone: Some("+261 34 12 345 67".into()),
            email: Some("contact@epicerie-test.mg".into()),
            nif: Some("1234567890".into()),
            stat: Some("7890123456".into()),
            rcs: None,
            other_legal: None,
        },
        config: ConfigInput {
            main_currency: "MGA".into(),
            secondary_currencies: vec![],
            language: "fr".into(),
            timezone: "Indian/Antananarivo".into(),
            date_format: "dd/MM/yyyy".into(),
            number_format: "fr-FR".into(),
            tax_rates: vec![],
        },
        admin: AdminInput {
            username: "admin".into(),
            full_name: "Administrateur".into(),
            password: "MotDePasse!2026".into(),
            pin: "4567".into(),
        },
        commerce: CommerceInput {
            manage_weight: true,
            manage_volume: true,
            manage_lots: true,
            manage_expiry: true,
            manage_drinks: false,
            manage_variants: false,
            ticket_format: "ticket80".into(),
        },
        load_demo: false,
    };
    let result = varotra_core::services::store::complete_setup(&mut conn, &payload, "install-test-1")
        .expect("configuration complète");
    let warehouse_id: String = conn
        .query_row("SELECT id FROM warehouses WHERE is_default=1", [], |r| r.get(0))
        .unwrap();
    (conn, warehouse_id, result.store_id)
}

fn make_product(conn: &mut Connection, wh: &str, name: &str, cost: i64, price: i64, method: &str) -> String {
    let input = catalog::ProductInput {
        id: None,
        sku: Some(format!("SKU-{}", name.replace(' ', "-"))),
        name: name.into(),
        description: None,
        image_path: None,
        category_id: None,
        brand_id: None,
        unit_id: Some("s_u_piece".into()),
        sale_unit_id: Some("s_u_piece".into()),
        pack_size: None,
        pack_price: None,
        sale_type: "unit".into(),
        track_stock: true,
        track_lot: false,
        track_expiry: false,
        is_drink: false,
        cost_price: cost,
        sale_price: price,
        promo_price: None,
        promo_starts: None,
        promo_ends: None,
        tax_rate_id: Some("s_t_tva20".into()),
        tax_inclusive: true,
        min_stock: 5,
        max_stock: 0,
        default_warehouse_id: Some(wh.into()),
        default_supplier_id: None,
        valuation_method: method.into(),
        deposit: 0,
        shelf_life_days: None,
        barcodes: vec![],
        variants: vec![],
    };
    catalog::save_product(conn, &input, "test-user").expect("produit créé")
}

fn add_stock(tx: &rusqlite::Transaction, product: &str, wh: &str, qty: i64, cost: i64) {
    inventory::add_stock(tx, product, "", wh, qty, cost, "initial", None, "test-user", None)
        .expect("entrée de stock");
}

/// Ouvre une session de caisse sur la caisse principale — requise pour les
/// mouvements de caisse (encaissements, paiements, dépenses en espèces).
fn open_cash_session(conn: &mut Connection) -> String {
    let register: String = conn
        .query_row("SELECT id FROM cash_registers LIMIT 1", [], |r| r.get(0))
        .unwrap();
    let tx = conn.transaction().unwrap();
    let session = cash::open_session(&tx, &register, 100_000, "admin-1").expect("session de caisse");
    tx.commit().unwrap();
    session
}

// ---------------------------------------------------------------------------
// Authentification et sécurité
// ---------------------------------------------------------------------------

#[test]
fn test_login_and_permissions() {
    let (conn, _wh, _store) = setup_db();
    let ctx = auth::login(&conn, "admin", "MotDePasse!2026").expect("login valide");
    assert_eq!(ctx.username, "admin");
    assert!(ctx.roles.iter().any(|role| role == "admin"));
    assert!(ctx.roles.iter().any(|role| role == "owner"));
    // l'admin a toutes les permissions
    auth::require(&ctx, "pos.access").expect("pos.access");
    auth::require(&ctx, "accounting.manage").expect("accounting.manage");
    auth::require(&ctx, "backup.manage").expect("backup.manage");
    // mauvais mot de passe rejeté
    assert!(auth::login(&conn, "admin", "mauvais").is_err(), "mauvais mot de passe");
}

#[test]
fn test_lockout_after_repeated_failures() {
    let (conn, _wh, _store) = setup_db();
    let mut locked = false;
    for _ in 0..6 {
        match auth::login(&conn, "admin", "mauvais") {
            Err(varotra_core::CoreError::Locked(_)) => locked = true,
            _ => {}
        }
    }
    assert!(locked, "compte verrouillé après tentatives répétées");
    // même le bon mot de passe est refusé tant que le verrou est actif
    assert!(auth::login(&conn, "admin", "MotDePasse!2026").is_err(), "verrou actif");
}

#[test]
fn test_pin_unlock() {
    let (conn, _wh, _store) = setup_db();
    let ctx = auth::unlock_with_pin(&conn, "admin", "4567").expect("PIN valide");
    assert_eq!(ctx.username, "admin");
    assert!(auth::unlock_with_pin(&conn, "admin", "0000").is_err(), "PIN invalide");
}

// ---------------------------------------------------------------------------
// Licence (clé publique intégrée + jeton réellement signé)
// ---------------------------------------------------------------------------

#[test]
fn test_license_activation_with_real_key() {
    use ed25519_dalek::{Signer, SigningKey};
    use base64::Engine;
    let (conn, _wh, _store) = setup_db();
    // Clé privée de test correspondante; utilisée uniquement pour signer ce jeton en test.
    let key_path = format!("{}/../keys/varotra-private.b64", env!("CARGO_MANIFEST_DIR"));
    let raw = std::fs::read_to_string(&key_path).expect("clé de test présente (keys/)");
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw.trim()).unwrap();
    let sk = SigningKey::from_bytes(&bytes.try_into().unwrap());

    let payload = varotra_core::licensing::LicensePayload {
        product: "VAROTRA".into(),
        edition: "Standard".into(),
        license_type: "perpetual".into(),
        licensee: "Épicerie Test SARL".into(),
        install_id: None,
        issued_at: "2026-01-01".into(),
        expires_at: None,
        features: vec!["pos".into()],
    };
    let payload_bytes = serde_json::to_vec(&payload).unwrap();
    let sig = sk.sign(&payload_bytes);
    let token = format!(
        "{}.{}",
        base64::engine::general_purpose::STANDARD.encode(&payload_bytes),
        base64::engine::general_purpose::STANDARD.encode(sig.to_bytes())
    );
    let status = varotra_core::licensing::activate(
        &conn,
        &varotra_core::licensing::ActivateInput { token: token.clone() },
        "install-test-1",
    )
    .expect("licence valide activée");
    assert_eq!(status.state, "valid");
    assert_eq!(status.licensee.as_deref(), Some("Épicerie Test SARL"));

    let unsupported_payload = varotra_core::licensing::LicensePayload {
        product: "AUTRE".into(),
        ..payload.clone()
    };
    let unsupported_bytes = serde_json::to_vec(&unsupported_payload).unwrap();
    let unsupported_sig = sk.sign(&unsupported_bytes);
    let unsupported_token = format!(
        "{}.{}",
        base64::engine::general_purpose::STANDARD.encode(&unsupported_bytes),
        base64::engine::general_purpose::STANDARD.encode(unsupported_sig.to_bytes())
    );
    assert!(varotra_core::licensing::verify_token(&sk.verifying_key(), &unsupported_token).is_err());

    // jeton falsifié rejeté (payload modifié + signature d'origine invalide)
    let (payload_b64, sig_b64) = token.split_once('.').unwrap();
    let mut bytes = base64::engine::general_purpose::STANDARD.decode(payload_b64).unwrap();
    let mut json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    json["licensee"] = serde_json::Value::String("Magasin Falsifié".into());
    bytes = serde_json::to_vec(&json).unwrap();
    let forged = format!(
        "{}.{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes),
        sig_b64
    );
    assert!(
        varotra_core::licensing::activate(&conn, &varotra_core::licensing::ActivateInput { token: forged }, "install-test-1")
            .is_err(),
        "jeton falsifié rejeté"
    );
    // jeton signé par une autre clé rejeté
    let sk2 = SigningKey::generate(&mut rand::rngs::OsRng);
    let forged_sig = sk2.sign(&payload_bytes);
    let forged_token = format!(
        "{}.{}",
        base64::engine::general_purpose::STANDARD.encode(&payload_bytes),
        base64::engine::general_purpose::STANDARD.encode(forged_sig.to_bytes())
    );
    assert!(
        varotra_core::licensing::activate(&conn, &varotra_core::licensing::ActivateInput { token: forged_token }, "x")
            .is_err(),
        "signature étrangère rejetée"
    );
    // historique
    let history = varotra_core::licensing::history(&conn).unwrap();
    assert!(history.iter().any(|h| h.event == "activated"));
}

// ---------------------------------------------------------------------------
// Produits et stock : FIFO / CUMP / péremption
// ---------------------------------------------------------------------------

#[test]
fn test_cump_valuation() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Riz", 2_000_000, 3_500_000, "cump");
    let tx = conn.transaction().unwrap();
    add_stock(&tx, &p, &wh, 10_000, 2_000_000); // 10 à 2 000
    add_stock(&tx, &p, &wh, 10_000, 3_000_000); // 10 à 3 000 → CUMP 2 500
    let cump: i64 = tx
        .query_row("SELECT cump_cost FROM stock_levels WHERE product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    assert_eq!(cump, 2_500_000, "CUMP = (10×2000 + 10×3000)/20");
    // consommation au CUMP
    let cogs = inventory::consume_stock(&tx, &p, "", &wh, 5_000, "sale", "sale", None, "test-user", None).unwrap();
    assert_eq!(cogs, 5 * 2_500_000, "COGS au coût moyen pondéré");
    let qty: i64 = tx
        .query_row("SELECT quantity FROM stock_levels WHERE product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    assert_eq!(qty, 15_000, "stock restant 15");
    tx.commit().unwrap();
}

#[test]
fn test_fifo_consumption_with_lots() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Huile", 1_000_000, 2_000_000, "fifo");
    // active le suivi des lots : la consommation FIFO s'appuie sur les lots réels
    conn.execute("UPDATE products SET track_lot=1 WHERE id=?1", [&p]).unwrap();
    let tx = conn.transaction().unwrap();
    let lot1 = inventory::LotInput { lot_code: "L1".into(), manufactured_at: None, expires_at: None };
    let lot2 = inventory::LotInput { lot_code: "L2".into(), manufactured_at: None, expires_at: None };
    inventory::add_stock(&tx, &p, "", &wh, 5_000, 1_000_000, "initial", None, "test-user", Some(lot1)).unwrap(); // 5 @ 1 000
    inventory::add_stock(&tx, &p, "", &wh, 5_000, 2_000_000, "initial", None, "test-user", Some(lot2)).unwrap(); // 5 @ 2 000
    // FIFO : les 6 premières unités → 5 @ 1 000 + 1 @ 2 000 = 7 000
    let cogs = inventory::consume_stock(&tx, &p, "", &wh, 6_000, "sale", "sale", None, "test-user", None).unwrap();
    assert_eq!(cogs, 7_000_000, "FIFO : 5×1000 + 1×2000 = 7000 Ar");
    let l1_left: i64 = tx
        .query_row("SELECT quantity FROM stock_lots WHERE lot_code='L1' AND product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    assert_eq!(l1_left, 0, "premier lot FIFO épuisé");
    tx.commit().unwrap();
}

#[test]
fn test_fefo_lot_recommendation_and_expiry() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Yaourt", 1_000_000, 2_000_000, "fifo");
    // active le suivi des lots
    conn.execute("UPDATE products SET track_lot=1, track_expiry=1 WHERE id=?1", [&p]).unwrap();
    let tx = conn.transaction().unwrap();
    let today = varotra_core::util::today();
    let late = varotra_core::util::add_days(&today, 5);
    let early = varotra_core::util::add_days(&today, 60);
    let lot_input1 = inventory::LotInput {
        lot_code: "LOT-B".into(),
        manufactured_at: None,
        expires_at: Some(late.clone()),
    };
    let lot_input2 = inventory::LotInput {
        lot_code: "LOT-A".into(),
        manufactured_at: None,
        expires_at: Some(early),
    };
    inventory::add_stock(&tx, &p, "", &wh, 10_000, 1_000_000, "initial", None, "test-user", Some(lot_input2)).unwrap();
    inventory::add_stock(&tx, &p, "", &wh, 10_000, 1_000_000, "initial", None, "test-user", Some(lot_input1)).unwrap();
    // FEFO : consomme 12 → LOT-B (expirant en premier) est entamé avant LOT-A
    let cogs = inventory::consume_stock(&tx, &p, "", &wh, 12_000, "sale", "sale", None, "test-user", None).unwrap();
    assert_eq!(cogs, 12_000_000, "COGS 12 × 1 000 Ar");
    let lot_b_left: i64 = tx
        .query_row("SELECT quantity FROM stock_lots WHERE lot_code='LOT-B' AND product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    let lot_a_left: i64 = tx
        .query_row("SELECT quantity FROM stock_lots WHERE lot_code='LOT-A' AND product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    assert_eq!(lot_b_left, 0, "LOT-B entièrement consommé en premier (FEFO)");
    assert_eq!(lot_a_left, 8_000, "LOT-A restant 8");
    // alertes : LOT-A est proche de la péremption (60 j → dans la fenêtre 90 j)
    let alerts = inventory::alerts(&tx, &wh, 90).unwrap();
    assert!(alerts.iter().any(|a| a.kind == "near_expiry"), "alerte péremption proche");
    tx.commit().unwrap();
}

#[test]
fn test_insufficient_stock_rejected() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Sucre", 1_000_000, 1_500_000, "cump");
    let tx = conn.transaction().unwrap();
    add_stock(&tx, &p, &wh, 2_000, 1_000_000);
    let err = inventory::consume_stock(&tx, &p, "", &wh, 50_000, "sale", "sale", None, "test-user", None);
    assert!(matches!(err, Err(varotra_core::CoreError::InsufficientStock(_, _))), "stock insuffisant détecté");
    tx.commit().unwrap();
}

// ---------------------------------------------------------------------------
// Vente complète : stock, paiements, monnaie, écriture comptable
// ---------------------------------------------------------------------------

#[test]
fn test_full_sale_flow() {
    let (mut conn, wh, store) = setup_db();
    let p1 = make_product(&mut conn, &wh, "Riz", 2_000_000, 3_480_000, "cump"); // TTC 3 480 = HT 2 900 TVA 580
    let p2 = make_product(&mut conn, &wh, "Savon", 800_000, 1_200_000, "cump");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &p1, &wh, 50_000, 2_000_000);
        add_stock(&tx, &p2, &wh, 50_000, 800_000);
        tx.commit().unwrap();
    }
    let sale_input = sales::NewSaleInput {
        warehouse_id: wh.clone(),
        register_id: None,
        customer_id: None,
        items: vec![
            sales::SaleItemInput {
                product_id: p1.clone(),
                variant_id: None,
                quantity_milli: 2_000,
                unit_price: None,
                discount_bp: 0,
                notes: None,
            },
            sales::SaleItemInput {
                product_id: p2.clone(),
                variant_id: None,
                quantity_milli: 3_000,
                unit_price: None,
                discount_bp: 1000, // remise 10 %
                notes: None,
            },
        ],
        payments: vec![sales::PaymentInput {
            method_id: "s_p_cash".into(),
            amount: 12_000_000, // payé 12 000 Ar
            currency: "MGA".into(),
            exchange_rate_scaled: 1_000_000,
            reference: None,
        }],
        note: None,
        held_basket_id: None,
    };
    let tx = conn.transaction().unwrap();
    let result = sales::create_sale(&tx, &store, &sale_input, "admin-1", true).expect("vente créée");
    // calcul TTC attendu : riz 2×3 480 = 6 960 ; savon 3×1 200 = 3 600 − 10 % = 3 240 → 10 200 Ar
    assert_eq!(result.total, 10_200_000, "total TTC exact");
    assert_eq!(result.change_due, 1_800_000, "monnaie à rendre 1 800 Ar");
    tx.commit().unwrap();

    // stock déduit
    let qty1: i64 = conn
        .query_row("SELECT quantity FROM stock_levels WHERE product_id=?1", [&p1], |r| r.get(0))
        .unwrap();
    assert_eq!(qty1, 48_000, "stock riz 50−2");
    let qty2: i64 = conn
        .query_row("SELECT quantity FROM stock_levels WHERE product_id=?1", [&p2], |r| r.get(0))
        .unwrap();
    assert_eq!(qty2, 47_000, "stock savon 50−3");

    // écriture comptable liée
    let entry: i64 = conn
        .query_row("SELECT COUNT(*) FROM accounting_entries WHERE origin_type='sale' AND origin_id=?1", [&result.sale_id], |r| r.get(0))
        .unwrap();
    assert_eq!(entry, 1, "écriture de vente générée");
    let balance: i64 = conn
        .query_row(
            "SELECT SUM(l.debit)-SUM(l.credit) FROM accounting_entry_lines l
             JOIN accounting_entries e ON e.id=l.entry_id WHERE e.origin_id=?1 AND l.account_id=(SELECT id FROM accounting_accounts WHERE code='701')",
            [&result.sale_id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(balance < 0, "701 crédité (vente) : {balance}");

    // détail JSON cohérent
    let sale_json = sales::get_sale(&conn, &result.sale_id).unwrap();
    assert_eq!(sale_json["items"].as_array().unwrap().len(), 2);
    assert_eq!(sale_json["payments"].as_array().unwrap().len(), 1);
}

#[test]
fn test_sale_change_money_returned() {
    let (mut conn, wh, store) = setup_db();
    let p = make_product(&mut conn, &wh, "Eau", 500_000, 1_500_000, "cump");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &p, &wh, 100_000, 500_000);
        tx.commit().unwrap();
    }
    let input = sales::NewSaleInput {
        warehouse_id: wh.clone(),
        register_id: None,
        customer_id: None,
        items: vec![sales::SaleItemInput {
            product_id: p.clone(),
            variant_id: None,
            quantity_milli: 2_000,
            unit_price: None,
            discount_bp: 0,
            notes: None,
        }],
        payments: vec![sales::PaymentInput {
            method_id: "s_p_cash".into(),
            amount: 5_000_000, // 5 000 Ar pour un total de 3 000 Ar
            currency: "MGA".into(),
            exchange_rate_scaled: 1_000_000,
            reference: None,
        }],
        note: None,
        held_basket_id: None,
    };
    let tx = conn.transaction().unwrap();
    let result = sales::create_sale(&tx, &store, &input, "admin-1", true).expect("vente");
    assert_eq!(result.total, 3_000_000, "2 × 1 500 Ar");
    assert_eq!(result.change_due, 2_000_000, "monnaie à rendre 2 000 Ar");
    tx.commit().unwrap();
}

#[test]
fn test_credit_sale_requires_customer_and_updates_debt() {
    let (mut conn, wh, store) = setup_db();
    let p = make_product(&mut conn, &wh, "Farine", 1_000_000, 2_000_000, "cump");
    let customer = partners::Customer {
        id: None,
        name: "Client Fidèle".into(),
        phone: Some("+261 32 11 222 33".into()),
        email: None,
        address: None,
        city: None,
        notes: None,
        credit_limit: 100_000_000, // 100 000 Ar
    };
    let cid = partners::save_customer(&conn, &customer).expect("client créé");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &p, &wh, 50_000, 1_000_000);
        tx.commit().unwrap();
    }
    let input = sales::NewSaleInput {
        warehouse_id: wh.clone(),
        register_id: None,
        customer_id: Some(cid.clone()),
        items: vec![sales::SaleItemInput {
            product_id: p.clone(),
            variant_id: None,
            quantity_milli: 5_000,
            unit_price: None,
            discount_bp: 0,
            notes: None,
        }],
        payments: vec![], // vente à crédit totale
        note: None,
        held_basket_id: None,
    };
    let tx = conn.transaction().unwrap();
    let result = sales::create_sale(&tx, &store, &input, "admin-1", true).expect("vente à crédit");
    assert_eq!(result.total, 10_000_000, "5 × 2 000 Ar");
    tx.commit().unwrap();
    // dette client enregistrée
    let balance: i64 = conn
        .query_row("SELECT balance FROM customers WHERE id=?1", [&cid], |r| r.get(0))
        .unwrap();
    assert_eq!(balance, 10_000_000, "solde dû 10 000 Ar");
    // dépassement de limite refusé : nouvelle vente au-delà de la limite
    let input2 = sales::NewSaleInput {
        warehouse_id: wh.clone(),
        register_id: None,
        customer_id: Some(cid.clone()),
        items: vec![sales::SaleItemInput {
            product_id: p.clone(),
            variant_id: None,
            quantity_milli: 50_000,
            unit_price: None,
            discount_bp: 0,
            notes: None,
        }],
        payments: vec![],
        note: None,
        held_basket_id: None,
    };
    let tx = conn.transaction().unwrap();
    assert!(sales::create_sale(&tx, &store, &input2, "admin-1", true).is_err(), "limite de crédit respectée");
    tx.commit().unwrap();
    // paiement partiel → solde diminue
    let pay = partners::CustomerPaymentInput {
        customer_id: cid.clone(),
        amount: 4_000_000,
        method_id: "s_p_cash".into(),
        reference: None,
        notes: None,
    };
    let mut conn2 = conn;
    open_cash_session(&mut conn2);
    {
        let tx = conn2.transaction().unwrap();
        partners::pay_customer(&tx, &store, &pay, "admin-1").expect("paiement client");
        tx.commit().unwrap();
    }
    let balance: i64 = conn2
        .query_row("SELECT balance FROM customers WHERE id=?1", [&cid], |r| r.get(0))
        .unwrap();
    assert_eq!(balance, 6_000_000, "solde après paiement partiel");
}

// ---------------------------------------------------------------------------
// Fournisseurs : commande → réception → dette → paiement
// ---------------------------------------------------------------------------

#[test]
fn test_purchase_flow_po_receive_pay() {
    let (mut conn, wh, store) = setup_db();
    open_cash_session(&mut conn);
    let p = make_product(&mut conn, &wh, "Huile 1L", 3_000_000, 4_500_000, "cump");
    let supplier = partners::Supplier {
        id: None,
        name: "Grossiste Anosy".into(),
        contact_name: Some("Mme Rasoanaivo".into()),
        phone: Some("+261 33 44 555 66".into()),
        email: None,
        address: None,
        city: Some("Antananarivo".into()),
        country: Some("Madagascar".into()),
        logo_path: None,
        nif: Some("9876543210".into()),
        stat: None,
        payment_terms: Some("30 jours".into()),
        credit_days: 30,
        notes: None,
    };
    let sid = partners::save_supplier(&conn, &supplier).expect("fournisseur créé");

    // commande fournisseur
    let po_input = purchasing::PoInput {
        supplier_id: sid.clone(),
        warehouse_id: wh.clone(),
        expected_date: None,
        currency: "MGA".into(),
        exchange_rate_scaled: 1_000_000,
        notes: None,
        items: vec![purchasing::PoItemInput {
            product_id: p.clone(),
            quantity_milli: 24_000,
            unit_cost: 3_000_000,
        }],
    };
    let po = purchasing::create_po(&conn, &store, &po_input, "admin-1").expect("commande créée");
    assert_eq!(po.total_amount, 72_000_000, "24 × 3 000 Ar");
    let po_item_id: String = conn
        .query_row("SELECT id FROM purchase_items WHERE po_id=?1 LIMIT 1", [&po.id], |r| r.get(0))
        .expect("ligne de commande");

    // réception partielle (12 sur 24)
    let receipt = purchasing::ReceiptInput {
        po_id: Some(po.id.clone()),
        supplier_id: sid.clone(),
        warehouse_id: wh.clone(),
        invoice_no: Some("FA-2026-001".into()),
        invoice_date: None,
        notes: None,
        items: vec![purchasing::ReceiptItemInput {
            product_id: p.clone(),
            po_item_id: Some(po_item_id.clone()),
            quantity_milli: 12_000,
            unit_cost: 3_000_000,
            lot_code: Some("LOT-2026A".into()),
            manufactured_at: None,
            expires_at: None,
        }],
    };
    let rec = purchasing::receive_goods(&mut conn, &store, &receipt, "admin-1").expect("réception");
    // stock mis à jour
    let qty: i64 = conn
        .query_row("SELECT quantity FROM stock_levels WHERE product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    assert_eq!(qty, 12_000, "12 bouteilles reçues en stock");
    // dette fournisseur = montant reçu
    let debts = partners::supplier_debts(&conn).unwrap();
    let debt = debts.iter().find(|d| d["id"].as_str() == Some(sid.as_str())).expect("dette fournisseur");
    assert_eq!(debt["balance"].as_i64(), Some(36_000_000), "dette 12 × 3 000 Ar");
    let _ = rec;

    // paiement partiel
    let pay = partners::SupplierPaymentInput {
        supplier_id: sid.clone(),
        amount: 20_000_000,
        method_id: "s_p_cash".into(),
        reference: None,
        notes: None,
        po_id: None,
    };
    {
        let tx = conn.transaction().unwrap();
        partners::pay_supplier(&tx, &store, &pay, "admin-1").expect("paiement fournisseur");
        tx.commit().unwrap();
    }
    let debts = partners::supplier_debts(&conn).unwrap();
    let debt = debts.iter().find(|d| d["id"].as_str() == Some(sid.as_str())).unwrap();
    assert_eq!(debt["balance"].as_i64(), Some(16_000_000), "dette après paiement 36 000 − 20 000");
}

#[test]
fn test_pack_receipt_converts_stock_and_unit_cost() {
    let (mut conn, wh, store) = setup_db();
    let product_id = make_product(&mut conn, &wh, "Eau pack", 8_000, 12_000, "cump");
    conn.execute(
        "UPDATE products SET pack_size=6, pack_price=12_000, sale_price=2_000 WHERE id=?1",
        [&product_id],
    )
    .expect("configuration pack");
    let supplier = partners::Supplier {
        id: None,
        name: "Grossiste boissons".into(),
        contact_name: None,
        phone: None,
        email: None,
        address: None,
        city: None,
        country: None,
        logo_path: None,
        nif: None,
        stat: None,
        payment_terms: None,
        credit_days: 0,
        notes: None,
    };
    let supplier_id = partners::save_supplier(&conn, &supplier).expect("fournisseur créé");
    let receipt = purchasing::ReceiptInput {
        po_id: None,
        supplier_id,
        warehouse_id: wh,
        invoice_no: None,
        invoice_date: None,
        notes: None,
        items: vec![purchasing::ReceiptItemInput {
            product_id: product_id.clone(),
            po_item_id: None,
            quantity_milli: 3_000,
            unit_cost: 12_000,
            lot_code: None,
            manufactured_at: None,
            expires_at: None,
        }],
    };

    purchasing::receive_goods(&mut conn, &store, &receipt, "admin-1").expect("réception pack");

    let stock: i64 = conn.query_row(
        "SELECT quantity FROM stock_levels WHERE product_id=?1",
        [&product_id],
        |r| r.get(0),
    ).unwrap();
    let cost: i64 = conn.query_row(
        "SELECT cost_price FROM products WHERE id=?1",
        [&product_id],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(stock, 18_000, "3 packs de 6 unités");
    assert_eq!(cost, 2_000, "coût d'achat enregistré par unité");
}

// ---------------------------------------------------------------------------
// Caisse : session, mouvements, clôture, écart
// ---------------------------------------------------------------------------

#[test]
fn test_cash_session_open_close_variance() {
    let (mut conn, _wh, store) = setup_db();
    let register: String = conn
        .query_row("SELECT id FROM cash_registers LIMIT 1", [], |r| r.get(0))
        .unwrap();
    let tx = conn.transaction().unwrap();
    let session = cash::open_session(&tx, &register, 50_000, "admin-1").expect("session ouverte");
    // double ouverture refusée
    assert!(cash::open_session(&tx, &register, 50_000, "admin-1").is_err(), "session déjà ouverte");
    // mouvement manuel : entrée 10 000
    cash::add_manual_movement(&tx, &session, "in", 10_000, "apport espèces", "admin-1").unwrap();
    tx.commit().unwrap();
    // clôture : attendu = 50 000 + 10 000 = 60 000 ; compté 62 000 → écart +2 000
    let tx = conn.transaction().unwrap();
    let result = cash::close_session(&tx, &store, &session, 62_000, None, Some("comptage du matin"), "admin-1").expect("clôture");
    assert_eq!(result.expected_cash, 60_000, "fonds initial + mouvements");
    assert_eq!(result.counted_cash, 62_000);
    assert_eq!(result.variance, 2_000, "écart excédentaire");
    tx.commit().unwrap();
    // écriture d'écart générée
    let entries: i64 = conn
        .query_row("SELECT COUNT(*) FROM accounting_entries WHERE origin_type='close'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(entries, 1, "écriture d'écart de caisse");
}

// ---------------------------------------------------------------------------
// Finance : dépenses, revenus, pertes, écritures
// ---------------------------------------------------------------------------

#[test]
fn test_expense_finance_accounting() {
    let (mut conn, _wh, store) = setup_db();
    open_cash_session(&mut conn);
    let expense = finance::ExpenseInput {
        category_id: Some("s_e_rent".into()),
        expense_date: varotra_core::util::today(),
        amount: 250_000,
        method_id: "s_p_cash".into(),
        description: Some("Loyer décembre".into()),
        receipt_path: None,
    };
    let tx = conn.transaction().unwrap();
    let er = finance::add_expense(&tx, &store, &expense, "admin-1").expect("dépense enregistrée");
    assert!(!er.entry_id.is_empty(), "écriture comptable générée pour la dépense");
    tx.commit().unwrap();
    // annulation → contre-passation
    finance::delete_expense(&mut conn, &store, &er.id, "admin-1").expect("dépense annulée");
    // l'écriture d'origine est marquée 'reversed'
    let reversed: i64 = conn
        .query_row("SELECT COUNT(*) FROM accounting_entries WHERE status='reversed' AND origin_type='expense'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(reversed, 1, "écriture contre-passée à l'annulation");
    let totals = finance::finance_totals(&conn, "2020-01-01", "2099-12-31").unwrap();
    // la dépense a été annulée et aucune vente n'a été terminée
    assert_eq!(totals["expenses"].as_i64(), Some(0), "dépense annulée non comptée");
    assert_eq!(totals["revenues"].as_i64(), Some(0), "aucun revenu manuel ne doit être compté");
}

#[test]
fn test_loss_creates_stock_and_accounting_movement() {
    let (mut conn, wh, store) = setup_db();
    let p = make_product(&mut conn, &wh, "Eau minérale", 500_000, 1_000_000, "cump");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &p, &wh, 20_000, 500_000);
        tx.commit().unwrap();
    }
    let loss = inventory::LossInput {
        product_id: p.clone(),
        variant_id: None,
        warehouse_id: wh.clone(),
        lot_id: None,
        loss_type: "damage".into(),
        quantity_milli: 3_000,
        reason: "Casse lors du transport".into(),
    };
    let result = inventory::register_loss(&mut conn, &store, &loss, "admin-1").expect("perte enregistrée");
    assert_eq!(result.total_cost, 1_500_000, "coût de la perte 3 × 500 Ar");
    // stock déduit
    let qty: i64 = conn
        .query_row("SELECT quantity FROM stock_levels WHERE product_id=?1", [&p], |r| r.get(0))
        .unwrap();
    assert_eq!(qty, 17_000, "stock après perte");
    // écriture 6581 / 601
    let lines: i64 = conn
        .query_row("SELECT COUNT(*) FROM accounting_entry_lines l JOIN accounting_entries e ON e.id=l.entry_id WHERE e.origin_id=?1", [&result.loss_id], |r| r.get(0))
        .unwrap();
    assert_eq!(lines, 2, "écriture de perte à 2 lignes");
    // la perte apparaît dans les pertes financières
    let losses = finance::list_losses(&conn, "2020-01-01", "2099-12-31", 1, 10).unwrap();
    assert!(losses["total"].as_i64().unwrap() >= 1, "perte listée");
}

// ---------------------------------------------------------------------------
// Paniers en attente
// ---------------------------------------------------------------------------

#[test]
fn test_held_baskets_hold_restore_delete() {
    let (conn, _wh, _store) = setup_db();
    let register: String = conn
        .query_row("SELECT id FROM cash_registers LIMIT 1", [], |r| r.get(0))
        .unwrap();
    let payload = serde_json::json!({ "items": [{ "productId": "p1", "qty": 2 }], "total": 5000 });
    let id = sales::hold_basket(&conn, "Client au distributeur", &register, "admin-1", &payload).expect("panier mis en attente");
    let list = sales::list_held_baskets(&conn, &register).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["name"], "Client au distributeur");
    sales::delete_held_basket(&conn, &id).unwrap();
    let list = sales::list_held_baskets(&conn, &register).unwrap();
    assert!(list.is_empty(), "panier supprimé");
}

// ---------------------------------------------------------------------------
// Sauvegarde / restauration
// ---------------------------------------------------------------------------

#[test]
fn test_backup_and_verify() {
    let (conn, _wh, _store) = setup_db();
    let dir = std::env::temp_dir().join(format!("varotra-test-backup-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let info = varotra_core::services::backup::create_backup(&conn, dir.to_str().unwrap(), "manual", "1.0.0")
        .expect("sauvegarde créée");
    assert!(std::path::Path::new(&info.path).exists(), "fichier de sauvegarde présent");
    let integrity = varotra_core::services::backup::verify_backup_file(&info.path).expect("vérification");
    assert_eq!(integrity, "ok", "sauvegarde intègre");
    let _ = std::fs::remove_dir_all(&dir);
}

// ---------------------------------------------------------------------------
// Import CSV produits
// ---------------------------------------------------------------------------

#[test]
fn test_product_csv_import() {
    let (mut conn, wh, _store) = setup_db();
    let csv = "sku;nom;catégorie;unité;prix achat;prix vente;tva\n\
               RZ-1;Riz blanc;Épicerie;PIECE;2000;3500;20\n\
               ;Sucre;Épicerie;PIECE;1000;1500;20\n\
               RZ-1;Doublon;Épicerie;PIECE;2000;3500;20\n";
    let rows = catalog::parse_products_csv(csv).expect("CSV analysé");
    assert_eq!(rows.len(), 3);
    let (created, skipped) = catalog::import_products(&mut conn, &rows, &wh, "admin-1").expect("import");
    assert_eq!(created, 2, "2 produits créés");
    assert_eq!(skipped, 1, "doublon SKU ignoré");
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM products", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 2);
}

// ---------------------------------------------------------------------------
// Comptabilité : balance équilibrée et résultat
// ---------------------------------------------------------------------------

#[test]
fn test_trial_balance_balanced() {
    let (mut conn, wh, store) = setup_db();
    open_cash_session(&mut conn);
    // vente + dépense + achat → la balance doit être équilibrée
    let p = make_product(&mut conn, &wh, "Café", 4_000_000, 6_000_000, "cump");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &p, &wh, 10_000, 4_000_000);
        tx.commit().unwrap();
    }
    let sale = sales::NewSaleInput {
        warehouse_id: wh.clone(),
        register_id: None,
        customer_id: None,
        items: vec![sales::SaleItemInput {
            product_id: p.clone(),
            variant_id: None,
            quantity_milli: 4_000,
            unit_price: None,
            discount_bp: 0,
            notes: None,
        }],
        payments: vec![sales::PaymentInput {
            method_id: "s_p_cash".into(),
            amount: 24_000_000,
            currency: "MGA".into(),
            exchange_rate_scaled: 1_000_000,
            reference: None,
        }],
        note: None,
        held_basket_id: None,
    };
    let tx = conn.transaction().unwrap();
    sales::create_sale(&tx, &store, &sale, "admin-1", true).unwrap();
    let expense = finance::ExpenseInput {
        category_id: Some("s_e_transport".into()),
        expense_date: varotra_core::util::today(),
        amount: 15_000,
        method_id: "s_p_cash".into(),
        description: Some("Taxi livraison".into()),
        receipt_path: None,
    };
    finance::add_expense(&tx, &store, &expense, "admin-1").unwrap();
    tx.commit().unwrap();
    let rows = varotra_core::services::accounting::trial_balance(&conn, "2020-01-01", "2099-12-31").unwrap();
    let total_debit: i64 = rows.iter().map(|r| r.debit).sum();
    let total_credit: i64 = rows.iter().map(|r| r.credit).sum();
    assert_eq!(total_debit, total_credit, "balance équilibrée (débit = crédit)");
    assert!(total_debit > 0, "des écritures existent");
    // résultat simplifié
    let income = varotra_core::services::accounting::income_statement(&conn, "2020-01-01", "2099-12-31").unwrap();
    assert!(income["revenues"].as_i64().unwrap_or(0) > 0, "revenus présents");
}
