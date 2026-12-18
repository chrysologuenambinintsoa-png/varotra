//! Tests d'intégration VAROTRA — parcours métier réels sur une base SQLite en mémoire.
//! Chaque test exécute un flux complet : configuration → produits → achats → ventes →
//! finance → comptabilité, et vérifie les invariants (stock, écritures, soldes).

use rusqlite::Connection;
use varotra_core::models::*;
use varotra_core::services::{
    accounting, auth, cash, catalog, finance, inventory, partners, purchasing, sales,
};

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
    let result =
        varotra_core::services::store::complete_setup(&mut conn, &payload, "install-test-1")
            .expect("configuration complète");
    let warehouse_id: String = conn
        .query_row("SELECT id FROM warehouses WHERE is_default=1", [], |r| {
            r.get(0)
        })
        .unwrap();
    (conn, warehouse_id, result.store_id)
}

fn make_product(
    conn: &mut Connection,
    wh: &str,
    name: &str,
    cost: i64,
    price: i64,
    method: &str,
) -> String {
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
    inventory::add_stock(
        tx,
        product,
        "",
        wh,
        qty,
        cost,
        "initial",
        None,
        "test-user",
        None,
    )
    .expect("entrée de stock");
}

/// Ouvre une session de caisse sur la caisse principale — requise pour les
/// mouvements de caisse (encaissements, paiements, dépenses en espèces).
fn open_cash_session(conn: &mut Connection) -> String {
    let register: String = conn
        .query_row("SELECT id FROM cash_registers LIMIT 1", [], |r| r.get(0))
        .unwrap();
    let tx = conn.transaction().unwrap();
    let session =
        cash::open_session(&tx, &register, 100_000, "admin-1").expect("session de caisse");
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
    assert!(
        auth::login(&conn, "admin", "mauvais").is_err(),
        "mauvais mot de passe"
    );
}

#[test]
fn test_employee_roles_can_be_managed_without_losing_owner_access() {
    let (conn, _wh, _store) = setup_db();
    let admin = auth::login(&conn, "admin", "MotDePasse!2026").unwrap();
    let roles = auth::list_roles(&conn).unwrap();
    let cashier_id = roles
        .iter()
        .find(|role| role.code == "cashier")
        .unwrap()
        .id
        .clone()
        .unwrap();
    let owner = roles.iter().find(|role| role.code == "owner").unwrap();

    assert!(matches!(
        auth::create_user(
            &conn,
            &admin,
            &auth::NewUser {
                username: "staff01".into(),
                full_name: "Employé Test".into(),
                password: "MotDePasse!2026".into(),
                pin: None,
                role_ids: vec![owner.id.clone().unwrap()],
            }
        ),
        Err(varotra_core::CoreError::PermissionDenied(_))
    ));

    let role_id = auth::save_role(
        &conn,
        &admin,
        &auth::RoleDef {
            id: None,
            code: "custom_stock_helper".into(),
            name: "Assistant stock".into(),
            permissions: vec!["inventory.view".into(), "inventory.count".into()],
            is_system: false,
        },
    )
    .unwrap();
    let staff_id = auth::create_user(
        &conn,
        &admin,
        &auth::NewUser {
            username: "staff01".into(),
            full_name: "Employé Test".into(),
            password: "MotDePasse!2026".into(),
            pin: Some("1234".into()),
            role_ids: vec![cashier_id],
        },
    )
    .unwrap();
    auth::set_user_roles(&conn, &admin, &staff_id, &[role_id]).unwrap();

    let staff = auth::list_users(&conn)
        .unwrap()
        .into_iter()
        .find(|user| user.id == staff_id)
        .unwrap();
    assert_eq!(staff.roles.len(), 1);
    assert_eq!(staff.roles[0].code, "custom_stock_helper");
    assert!(matches!(
        auth::update_user_active(&conn, &admin, &admin.user_id, false),
        Err(varotra_core::CoreError::PermissionDenied(_))
    ));
    assert!(matches!(
        auth::save_role(&conn, &admin, owner),
        Err(varotra_core::CoreError::PermissionDenied(_))
    ));
}

#[test]
fn test_lockout_after_repeated_failures() {
    let (conn, _wh, _store) = setup_db();
    let mut locked = false;
    for _ in 0..6 {
        if let Err(varotra_core::CoreError::Locked(_)) = auth::login(&conn, "admin", "mauvais") {
            locked = true
        }
    }
    assert!(locked, "compte verrouillé après tentatives répétées");
    // même le bon mot de passe est refusé tant que le verrou est actif
    assert!(
        auth::login(&conn, "admin", "MotDePasse!2026").is_err(),
        "verrou actif"
    );
}

#[test]
fn test_pin_unlock() {
    let (conn, _wh, _store) = setup_db();
    let ctx = auth::unlock_with_pin(&conn, "admin", "4567").expect("PIN valide");
    assert_eq!(ctx.username, "admin");
    assert!(
        auth::unlock_with_pin(&conn, "admin", "0000").is_err(),
        "PIN invalide"
    );
}

// ---------------------------------------------------------------------------
// Licence (clé publique intégrée + jeton réellement signé)
// ---------------------------------------------------------------------------

#[test]
fn test_license_activation_with_real_key() {
    use base64::Engine;
    use ed25519_dalek::{Signer, SigningKey};
    let (conn, _wh, _store) = setup_db();
    // Clé privée de test correspondante; utilisée uniquement pour signer ce jeton en test.
    let key_path = format!("{}/../keys/varotra-private.b64", env!("CARGO_MANIFEST_DIR"));
    // La clé privée de test est hors dépôt (gitignorée, secret éditeur) : sans elle
    // le test est sauté proprement — il ne peut jamais passer sur un clone neuf ni en CI.
    let Ok(raw) = std::fs::read_to_string(&key_path) else {
        eprintln!("clé de test absente (keys/varotra-private.b64, gitignorée) — test sauté");
        return;
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw.trim())
        .unwrap();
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
        cloud_plan: Some("standard-2026".into()),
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
        &varotra_core::licensing::ActivateInput {
            token: token.clone(),
        },
        "install-test-1",
    )
    .expect("licence valide activée");
    assert_eq!(status.state, "valid");
    assert_eq!(status.licensee.as_deref(), Some("Épicerie Test SARL"));
    assert_eq!(
        varotra_core::licensing::cloud_entitlement_token(&conn, "install-test-1").unwrap(),
        Some(token.clone())
    );

    let legacy_payload = varotra_core::licensing::LicensePayload {
        cloud_plan: None,
        ..payload.clone()
    };
    let legacy_bytes = serde_json::to_vec(&legacy_payload).unwrap();
    let legacy_signature = sk.sign(&legacy_bytes);
    let legacy_token = format!(
        "{}.{}",
        base64::engine::general_purpose::STANDARD.encode(&legacy_bytes),
        base64::engine::general_purpose::STANDARD.encode(legacy_signature.to_bytes())
    );
    varotra_core::licensing::activate(
        &conn,
        &varotra_core::licensing::ActivateInput {
            token: legacy_token,
        },
        "install-test-1",
    )
    .expect("ancienne licence locale valide activée");
    assert_eq!(
        varotra_core::licensing::cloud_entitlement_token(&conn, "install-test-1").unwrap(),
        None
    );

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
    assert!(
        varotra_core::licensing::verify_token(&sk.verifying_key(), &unsupported_token).is_err()
    );

    // jeton falsifié rejeté (payload modifié + signature d'origine invalide)
    let (payload_b64, sig_b64) = token.split_once('.').unwrap();
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(payload_b64)
        .unwrap();
    let mut json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    json["licensee"] = serde_json::Value::String("Magasin Falsifié".into());
    bytes = serde_json::to_vec(&json).unwrap();
    let forged = format!(
        "{}.{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes),
        sig_b64
    );
    assert!(
        varotra_core::licensing::activate(
            &conn,
            &varotra_core::licensing::ActivateInput { token: forged },
            "install-test-1"
        )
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
        varotra_core::licensing::activate(
            &conn,
            &varotra_core::licensing::ActivateInput {
                token: forged_token
            },
            "x"
        )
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
        .query_row(
            "SELECT cump_cost FROM stock_levels WHERE product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cump, 2_500_000, "CUMP = (10×2000 + 10×3000)/20");
    // consommation au CUMP
    let cogs = inventory::consume_stock(
        &tx,
        &p,
        "",
        &wh,
        5_000,
        "sale",
        "sale",
        None,
        "test-user",
        None,
    )
    .unwrap();
    assert_eq!(cogs, 5 * 2_500_000, "COGS au coût moyen pondéré");
    let qty: i64 = tx
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(qty, 15_000, "stock restant 15");
    tx.commit().unwrap();
}

#[test]
fn test_fifo_consumption_with_lots() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Huile", 1_000_000, 2_000_000, "fifo");
    // active le suivi des lots : la consommation FIFO s'appuie sur les lots réels
    conn.execute("UPDATE products SET track_lot=1 WHERE id=?1", [&p])
        .unwrap();
    let tx = conn.transaction().unwrap();
    let lot1 = inventory::LotInput {
        lot_code: "L1".into(),
        manufactured_at: None,
        expires_at: None,
    };
    let lot2 = inventory::LotInput {
        lot_code: "L2".into(),
        manufactured_at: None,
        expires_at: None,
    };
    inventory::add_stock(
        &tx,
        &p,
        "",
        &wh,
        5_000,
        1_000_000,
        "initial",
        None,
        "test-user",
        Some(lot1),
    )
    .unwrap(); // 5 @ 1 000
    inventory::add_stock(
        &tx,
        &p,
        "",
        &wh,
        5_000,
        2_000_000,
        "initial",
        None,
        "test-user",
        Some(lot2),
    )
    .unwrap(); // 5 @ 2 000
               // FIFO : les 6 premières unités → 5 @ 1 000 + 1 @ 2 000 = 7 000
    let cogs = inventory::consume_stock(
        &tx,
        &p,
        "",
        &wh,
        6_000,
        "sale",
        "sale",
        None,
        "test-user",
        None,
    )
    .unwrap();
    assert_eq!(cogs, 7_000_000, "FIFO : 5×1000 + 1×2000 = 7000 Ar");
    let l1_left: i64 = tx
        .query_row(
            "SELECT quantity FROM stock_lots WHERE lot_code='L1' AND product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(l1_left, 0, "premier lot FIFO épuisé");
    tx.commit().unwrap();
}

#[test]
fn test_fefo_lot_recommendation_and_expiry() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Yaourt", 1_000_000, 2_000_000, "fifo");
    // active le suivi des lots
    conn.execute(
        "UPDATE products SET track_lot=1, track_expiry=1 WHERE id=?1",
        [&p],
    )
    .unwrap();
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
    inventory::add_stock(
        &tx,
        &p,
        "",
        &wh,
        10_000,
        1_000_000,
        "initial",
        None,
        "test-user",
        Some(lot_input2),
    )
    .unwrap();
    inventory::add_stock(
        &tx,
        &p,
        "",
        &wh,
        10_000,
        1_000_000,
        "initial",
        None,
        "test-user",
        Some(lot_input1),
    )
    .unwrap();
    // FEFO : consomme 12 → LOT-B (expirant en premier) est entamé avant LOT-A
    let cogs = inventory::consume_stock(
        &tx,
        &p,
        "",
        &wh,
        12_000,
        "sale",
        "sale",
        None,
        "test-user",
        None,
    )
    .unwrap();
    assert_eq!(cogs, 12_000_000, "COGS 12 × 1 000 Ar");
    let lot_b_left: i64 = tx
        .query_row(
            "SELECT quantity FROM stock_lots WHERE lot_code='LOT-B' AND product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    let lot_a_left: i64 = tx
        .query_row(
            "SELECT quantity FROM stock_lots WHERE lot_code='LOT-A' AND product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        lot_b_left, 0,
        "LOT-B entièrement consommé en premier (FEFO)"
    );
    assert_eq!(lot_a_left, 8_000, "LOT-A restant 8");
    // alertes : LOT-A est proche de la péremption (60 j → dans la fenêtre 90 j)
    let alerts = inventory::alerts(&tx, &wh, 90).unwrap();
    assert!(
        alerts.iter().any(|a| a.kind == "near_expiry"),
        "alerte péremption proche"
    );
    tx.commit().unwrap();
}

#[test]
fn test_insufficient_stock_rejected() {
    let (mut conn, wh, _store) = setup_db();
    let p = make_product(&mut conn, &wh, "Sucre", 1_000_000, 1_500_000, "cump");
    let tx = conn.transaction().unwrap();
    add_stock(&tx, &p, &wh, 2_000, 1_000_000);
    let err = inventory::consume_stock(
        &tx,
        &p,
        "",
        &wh,
        50_000,
        "sale",
        "sale",
        None,
        "test-user",
        None,
    );
    assert!(
        matches!(err, Err(varotra_core::CoreError::InsufficientStock(_, _))),
        "stock insuffisant détecté"
    );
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
        allow_credit: false,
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
    let result =
        sales::create_sale(&tx, &store, &sale_input, "admin-1", true).expect("vente créée");
    // calcul TTC attendu : riz 2×3 480 = 6 960 ; savon 3×1 200 = 3 600 − 10 % = 3 240 → 10 200 Ar
    assert_eq!(result.total, 10_200_000, "total TTC exact");
    assert_eq!(result.change_due, 1_800_000, "monnaie à rendre 1 800 Ar");
    let queued_event: (String, String, String, i64) = tx.query_row(
        "SELECT entity_type, entity_id, payload, local_seq FROM sync_outbox WHERE status='pending'",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    ).expect("événement de vente dans l'outbox avant validation de la transaction");
    assert_eq!(queued_event.0, "sale");
    assert_eq!(queued_event.1, result.sale_id);
    let queued_payload: serde_json::Value = serde_json::from_str(&queued_event.2).unwrap();
    assert_eq!(queued_payload["total"], 10_200_000);
    assert!(queued_event.3 > 0);
    tx.commit().unwrap();

    // stock déduit
    let qty1: i64 = conn
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&p1],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(qty1, 48_000, "stock riz 50−2");
    let qty2: i64 = conn
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&p2],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(qty2, 47_000, "stock savon 50−3");

    // écriture comptable liée
    let entry: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM accounting_entries WHERE origin_type='sale' AND origin_id=?1",
            [&result.sale_id],
            |r| r.get(0),
        )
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
        allow_credit: false,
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
        credit_days: 45,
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
        allow_credit: true,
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
    let mut without_credit_action = input.clone();
    without_credit_action.allow_credit = false;
    {
        let tx = conn.transaction().unwrap();
        assert!(
            sales::create_sale(&tx, &store, &without_credit_action, "admin-1", true).is_err(),
            "un solde impayé exige l'action crédit explicite"
        );
    }
    let tx = conn.transaction().unwrap();
    let result = sales::create_sale(&tx, &store, &input, "admin-1", true).expect("vente à crédit");
    assert_eq!(result.total, 10_000_000, "5 × 2 000 Ar");
    let expected_due_date = varotra_core::util::add_days(&varotra_core::util::today(), 45);
    assert_eq!(
        result.credit_due_date.as_deref(),
        Some(expected_due_date.as_str())
    );
    let sale_id = result.sale_id.clone();
    tx.commit().unwrap();
    let sale_details = sales::get_sale(&conn, &sale_id).expect("détail de vente");
    assert_eq!(sale_details["creditDueDate"], expected_due_date);
    assert_eq!(sale_details["creditAmount"], 10_000_000);
    // dette client enregistrée
    let balance: i64 = conn
        .query_row("SELECT balance FROM customers WHERE id=?1", [&cid], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(balance, 10_000_000, "solde dû 10 000 Ar");
    let statement = partners::customer_statement(&conn, &cid, "", &varotra_core::util::today())
        .expect("relevé complet");
    assert_eq!(statement[0]["dueDate"], expected_due_date);
    assert_eq!(statement[0]["kind"], "sale_credit");
    // dépassement de limite refusé : nouvelle vente au-delà de la limite
    let input2 = sales::NewSaleInput {
        warehouse_id: wh.clone(),
        register_id: None,
        customer_id: Some(cid.clone()),
        allow_credit: true,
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
    assert!(
        sales::create_sale(&tx, &store, &input2, "admin-1", true).is_err(),
        "limite de crédit respectée"
    );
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
        .query_row("SELECT balance FROM customers WHERE id=?1", [&cid], |r| {
            r.get(0)
        })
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
    assert_eq!(
        po.tax_total, 12_000_000,
        "la TVA est incluse dans les prix TTC"
    );
    let today = varotra_core::util::today();
    let month_from = format!("{}-01", &today[..7]);
    let month_to = format!("{}-31", &today[..7]);
    let year_from = format!("{}-01-01", &today[..4]);
    let year_to = format!("{}-12-31", &today[..4]);
    let summary = purchasing::purchase_summary(&conn, &month_from, &month_to, &year_from, &year_to)
        .expect("synthèse des achats");
    assert_eq!(summary["monthOrderCount"].as_i64(), Some(1));
    assert_eq!(summary["monthOrderTotal"].as_i64(), Some(72_000_000));
    assert_eq!(summary["inTransitCount"].as_i64(), Some(1));
    assert_eq!(summary["inTransitTotal"].as_i64(), Some(72_000_000));
    assert_eq!(summary["monthly"][0]["amount"].as_i64(), Some(72_000_000));
    let po_item_id: String = conn
        .query_row(
            "SELECT id FROM purchase_items WHERE po_id=?1 LIMIT 1",
            [&po.id],
            |r| r.get(0),
        )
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
    assert_eq!(rec.tax_total, 6_000_000, "12 × 3 000 Ar TTC à 20 %");
    // stock mis à jour
    let qty: i64 = conn
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(qty, 12_000, "12 bouteilles reçues en stock");
    let stock_cost: i64 = conn
        .query_row(
            "SELECT cump_cost FROM stock_levels WHERE product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        stock_cost, 2_500_000,
        "le stock est valorisé hors TVA récupérable"
    );
    let vat_recoverable: i64 = conn
        .query_row(
            "SELECT tax_total FROM goods_receipts WHERE id=?1",
            [&rec.receipt_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(vat_recoverable, 6_000_000);
    let expense_debit: i64 = conn
        .query_row(
            "SELECT SUM(l.debit) FROM accounting_entry_lines l
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE l.entry_id=(SELECT entry_id FROM goods_receipts WHERE id=?1) AND a.code='601'",
            [&rec.receipt_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        expense_debit, 30_000_000,
        "la charge est enregistrée hors TVA déductible"
    );
    let vat_report = accounting::vat_report(&conn, &year_from, &year_to).unwrap();
    assert_eq!(vat_report["recoverable"].as_i64(), Some(6_000_000));
    // dette fournisseur = montant reçu
    let debts = partners::supplier_debts(&conn).unwrap();
    let debt = debts
        .iter()
        .find(|d| d["id"].as_str() == Some(sid.as_str()))
        .expect("dette fournisseur");
    assert_eq!(
        debt["balance"].as_i64(),
        Some(36_000_000),
        "dette 12 × 3 000 Ar"
    );
    let summary = purchasing::purchase_summary(&conn, &month_from, &month_to, &year_from, &year_to)
        .expect("synthèse après réception partielle");
    assert_eq!(summary["inTransitCount"].as_i64(), Some(1));
    assert_eq!(summary["inTransitTotal"].as_i64(), Some(36_000_000));
    assert_eq!(summary["payableTotal"].as_i64(), Some(36_000_000));
    assert_eq!(summary["payableSuppliers"].as_i64(), Some(1));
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
    let debt = debts
        .iter()
        .find(|d| d["id"].as_str() == Some(sid.as_str()))
        .unwrap();
    assert_eq!(
        debt["balance"].as_i64(),
        Some(16_000_000),
        "dette après paiement 36 000 − 20 000"
    );
}

#[test]
fn test_supplier_dashboard_summary_uses_real_active_debt_and_monthly_orders() {
    let (mut conn, wh, store) = setup_db();
    let make_supplier = |name: &str, credit_days: i64| partners::Supplier {
        id: None,
        name: name.into(),
        contact_name: None,
        phone: None,
        email: None,
        address: None,
        city: None,
        country: Some("Madagascar".into()),
        logo_path: None,
        nif: None,
        stat: None,
        payment_terms: None,
        credit_days,
        notes: None,
    };
    let active_id =
        partners::save_supplier(&conn, &make_supplier("Fournisseur actif", 20)).unwrap();
    let inactive_id =
        partners::save_supplier(&conn, &make_supplier("Fournisseur inactif", 40)).unwrap();
    conn.execute(
        "UPDATE suppliers SET is_active=0, balance=600 WHERE id=?1",
        [&inactive_id],
    )
    .unwrap();
    conn.execute("UPDATE suppliers SET balance=400 WHERE id=?1", [&active_id])
        .unwrap();
    let product_id = make_product(
        &mut conn,
        &wh,
        "Produit test fournisseur",
        1_000,
        2_000,
        "cump",
    );
    let order = |supplier_id: &str, unit_cost: i64| purchasing::PoInput {
        supplier_id: supplier_id.into(),
        warehouse_id: wh.clone(),
        expected_date: None,
        currency: "MGA".into(),
        exchange_rate_scaled: 1_000_000,
        notes: None,
        items: vec![purchasing::PoItemInput {
            product_id: product_id.clone(),
            quantity_milli: 1_000,
            unit_cost,
        }],
    };
    purchasing::create_po(&conn, &store, &order(&active_id, 10_000), "admin-1").unwrap();
    purchasing::create_po(&conn, &store, &order(&inactive_id, 20_000), "admin-1").unwrap();
    let cancelled =
        purchasing::create_po(&conn, &store, &order(&active_id, 90_000), "admin-1").unwrap();
    purchasing::cancel_po(&conn, &cancelled.id).unwrap();

    let today = varotra_core::util::today();
    let month_from = format!("{}-01", &today[..7]);
    let summary = partners::supplier_dashboard_summary(&conn, &month_from, &today).unwrap();

    assert_eq!(summary["activeCount"].as_i64(), Some(1));
    assert_eq!(summary["totalPayable"].as_i64(), Some(1_000));
    assert_eq!(summary["suppliersWithDebt"].as_i64(), Some(2));
    assert_eq!(summary["averageCreditDays"].as_i64(), Some(20));
    assert_eq!(summary["monthPurchases"].as_i64(), Some(30_000));
    let purchase_totals = summary["purchasesBySupplier"].as_array().unwrap();
    assert_eq!(purchase_totals.len(), 2);
    assert!(purchase_totals.iter().any(|row| {
        row["supplierId"].as_str() == Some(active_id.as_str())
            && row["amount"].as_i64() == Some(10_000)
    }));
    assert!(purchase_totals.iter().any(|row| {
        row["supplierId"].as_str() == Some(inactive_id.as_str())
            && row["amount"].as_i64() == Some(20_000)
    }));
}

#[test]
fn test_supplier_pages_support_thousands_and_search_all_contact_fields() {
    let (mut conn, _, _) = setup_db();
    {
        let tx = conn.transaction().unwrap();
        for index in 0..1_205 {
            let contact = if index == 777 {
                "Unique Contact"
            } else {
                "Contact"
            };
            let email = if index == 777 {
                "unique@example.mg"
            } else {
                "supplier@example.mg"
            };
            tx.execute(
                "INSERT INTO suppliers
                    (id, name, contact_name, phone, email, city, country, credit_days, balance, is_active, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'Antananarivo', 'Madagascar', 0, 0, 1, '2026-01-01', '2026-01-01')",
                rusqlite::params![
                    format!("supplier-{index:04}"),
                    format!("Fournisseur {index:04}"),
                    contact,
                    format!("034000{index:04}"),
                    email,
                ],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    let first_page = partners::list_suppliers_page(&conn, "", 1, 24).unwrap();
    assert_eq!(first_page.total, 1_205);
    assert_eq!(first_page.items.len(), 24);
    assert_eq!(first_page.page, 1);
    let last_page = partners::list_suppliers_page(&conn, "", 51, 24).unwrap();
    assert_eq!(last_page.items.len(), 5);
    assert_eq!(last_page.items[0]["id"].as_str(), Some("supplier-1200"));

    let by_contact = partners::list_suppliers_page(&conn, "unique contact", 1, 24).unwrap();
    assert_eq!(by_contact.total, 1);
    assert_eq!(by_contact.items[0]["id"].as_str(), Some("supplier-0777"));
    let by_email = partners::list_suppliers_page(&conn, "unique@example.mg", 1, 24).unwrap();
    assert_eq!(by_email.total, 1);
    assert_eq!(by_email.items[0]["id"].as_str(), Some("supplier-0777"));

    let bounded = partners::list_suppliers_page(&conn, "", 1, 10_000).unwrap();
    assert_eq!(bounded.items.len(), 100);
    assert_eq!(bounded.page_size, 100);
}

#[test]
fn test_receipt_rejects_foreign_or_cancelled_order_lines_without_stock_change() {
    let (mut conn, wh, store) = setup_db();
    let product = make_product(&mut conn, &wh, "Riz 5kg", 2_000_000, 3_000_000, "cump");
    let supplier = partners::Supplier {
        id: None,
        name: "Grossiste".into(),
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
    let supplier_id = partners::save_supplier(&conn, &supplier).expect("fournisseur");
    let create_order = || purchasing::PoInput {
        supplier_id: supplier_id.clone(),
        warehouse_id: wh.clone(),
        expected_date: None,
        currency: "MGA".into(),
        exchange_rate_scaled: 1_000_000,
        notes: None,
        items: vec![purchasing::PoItemInput {
            product_id: product.clone(),
            quantity_milli: 5_000,
            unit_cost: 2_000_000,
        }],
    };
    let first =
        purchasing::create_po(&conn, &store, &create_order(), "admin-1").expect("commande 1");
    let second =
        purchasing::create_po(&conn, &store, &create_order(), "admin-1").expect("commande 2");
    let first_line: String = conn
        .query_row(
            "SELECT id FROM purchase_items WHERE po_id=?1",
            [&first.id],
            |r| r.get(0),
        )
        .unwrap();
    let second_line: String = conn
        .query_row(
            "SELECT id FROM purchase_items WHERE po_id=?1",
            [&second.id],
            |r| r.get(0),
        )
        .unwrap();
    let receipt_for = |po_id: String, po_item_id: String| purchasing::ReceiptInput {
        po_id: Some(po_id),
        supplier_id: supplier_id.clone(),
        warehouse_id: wh.clone(),
        invoice_no: None,
        invoice_date: None,
        notes: None,
        items: vec![purchasing::ReceiptItemInput {
            product_id: product.clone(),
            po_item_id: Some(po_item_id),
            quantity_milli: 1_000,
            unit_cost: 2_000_000,
            lot_code: None,
            manufactured_at: None,
            expires_at: None,
        }],
    };

    assert!(matches!(
        purchasing::receive_goods(
            &mut conn,
            &store,
            &receipt_for(first.id.clone(), second_line),
            "admin-1"
        ),
        Err(varotra_core::errors::CoreError::Conflict(_))
    ));
    purchasing::cancel_po(&conn, &first.id).expect("annulation");
    assert!(matches!(
        purchasing::receive_goods(
            &mut conn,
            &store,
            &receipt_for(first.id.clone(), first_line),
            "admin-1"
        ),
        Err(varotra_core::errors::CoreError::Conflict(_))
    ));

    let quantity: i64 = conn
        .query_row(
            "SELECT COALESCE(SUM(quantity), 0) FROM stock_levels WHERE product_id=?1",
            [&product],
            |r| r.get(0),
        )
        .unwrap();
    let received: i64 = conn
        .query_row(
            "SELECT received_quantity FROM purchase_items WHERE po_id=?1",
            [&first.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        quantity, 0,
        "une réception rejetée ne doit jamais augmenter le stock"
    );
    assert_eq!(received, 0, "la ligne annulée reste non reçue");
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

    let stock: i64 = conn
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&product_id],
            |r| r.get(0),
        )
        .unwrap();
    let stock_cost: i64 = conn
        .query_row(
            "SELECT cump_cost FROM stock_levels WHERE product_id=?1",
            [&product_id],
            |r| r.get(0),
        )
        .unwrap();
    let cost: i64 = conn
        .query_row(
            "SELECT cost_price FROM products WHERE id=?1",
            [&product_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(stock, 18_000, "3 packs de 6 unités");
    assert_eq!(
        stock_cost, 1_667,
        "le coût stock unitaire est hors TVA récupérable"
    );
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
    assert!(
        cash::open_session(&tx, &register, 50_000, "admin-1").is_err(),
        "session déjà ouverte"
    );
    // mouvement manuel : entrée 10 000
    cash::add_manual_movement(&tx, &session, "in", 10_000, "apport espèces", "admin-1").unwrap();
    tx.commit().unwrap();
    // clôture : attendu = 50 000 + 10 000 = 60 000 ; compté 62 000 → écart +2 000
    let tx = conn.transaction().unwrap();
    let result = cash::close_session(
        &tx,
        &store,
        &session,
        62_000,
        None,
        Some("comptage du matin"),
        "admin-1",
    )
    .expect("clôture");
    assert_eq!(result.expected_cash, 60_000, "fonds initial + mouvements");
    assert_eq!(result.counted_cash, 62_000);
    assert_eq!(result.variance, 2_000, "écart excédentaire");
    tx.commit().unwrap();
    // écriture d'écart générée
    let entries: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM accounting_entries WHERE origin_type='close'",
            [],
            |r| r.get(0),
        )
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
    assert!(
        !er.entry_id.is_empty(),
        "écriture comptable générée pour la dépense"
    );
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
    assert_eq!(
        totals["expenses"].as_i64(),
        Some(0),
        "dépense annulée non comptée"
    );
    assert_eq!(
        totals["revenues"].as_i64(),
        Some(0),
        "aucun revenu manuel ne doit être compté"
    );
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
    let result =
        inventory::register_loss(&mut conn, &store, &loss, "admin-1").expect("perte enregistrée");
    assert_eq!(result.total_cost, 1_500_000, "coût de la perte 3 × 500 Ar");
    // stock déduit
    let qty: i64 = conn
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&p],
            |r| r.get(0),
        )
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
    let id = sales::hold_basket(
        &conn,
        "Client au distributeur",
        &register,
        "admin-1",
        &payload,
    )
    .expect("panier mis en attente");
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
    let info = varotra_core::services::backup::create_backup(
        &conn,
        dir.to_str().unwrap(),
        "manual",
        "1.0.0",
    )
    .expect("sauvegarde créée");
    assert!(
        std::path::Path::new(&info.path).exists(),
        "fichier de sauvegarde présent"
    );
    let integrity =
        varotra_core::services::backup::verify_backup_file(&info.path).expect("vérification");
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
    let (created, skipped) =
        catalog::import_products(&mut conn, &rows, &wh, "admin-1").expect("import");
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
        allow_credit: false,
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
    let rows = varotra_core::services::accounting::trial_balance(&conn, "2020-01-01", "2099-12-31")
        .unwrap();
    let total_debit: i64 = rows.iter().map(|r| r.debit).sum();
    let total_credit: i64 = rows.iter().map(|r| r.credit).sum();
    assert_eq!(
        total_debit, total_credit,
        "balance équilibrée (débit = crédit)"
    );
    assert!(total_debit > 0, "des écritures existent");
    // résultat simplifié
    let income =
        varotra_core::services::accounting::income_statement(&conn, "2020-01-01", "2099-12-31")
            .unwrap();
    let revenues = income["revenues"].as_i64().unwrap();
    let expenses = income["expenses"].as_i64().unwrap();
    let result = income["result"].as_i64().unwrap();
    assert!(revenues > 0, "revenus présents");
    assert!(expenses > 0, "charges présentées en valeur positive");
    assert_eq!(
        result,
        revenues - expenses,
        "le résultat net est égal aux produits moins les charges"
    );
}

// ---------------------------------------------------------------------------
// Phase 7 — inventaires tournants : sessions bornées, rotation ABC, écarts
// ---------------------------------------------------------------------------

#[test]
fn test_cycle_count_session_partial_validate_and_loss() {
    let (mut conn, wh, store) = setup_db();
    let p = make_product(&mut conn, &wh, "Riz 5kg", 2_000_000, 2_500_000, "cump");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &p, &wh, 10_000, 2_000_000); // 10 unités à 2 000 Ar
        tx.commit().unwrap();
    }

    // rotation : aucune sortie → classe C, jamais compté → dû pour comptage
    let n = inventory::recalculate_rotation(&conn, &wh, "admin-1").expect("rotation recalculée");
    assert!(n >= 1, "au moins une ligne de rotation");
    let plan = inventory::rotation_plan(&conn, &wh, 50).unwrap();
    let entry = plan
        .iter()
        .find(|e| e.product_id == p)
        .expect("produit dans le plan");
    assert_eq!(entry.stock_class, "C");
    assert_eq!(entry.interval_days, 180);
    assert!(entry.due && entry.last_counted_at.is_none());

    // ouverture de session, périmètre liste explicite
    let sess = inventory::open_count_session(
        &mut conn,
        &store,
        &inventory::OpenSessionInput {
            warehouse_id: wh.clone(),
            name: "Comptage allée 1".into(),
            scope_type: "list".into(),
            scope_value: None,
            product_ids: vec![p.clone()],
            max_items: None,
        },
        "admin-1",
    )
    .expect("session ouverte");
    assert_eq!(sess.items_total, 1, "un poste à compter");

    // comptage progressif : 8 comptés au lieu de 10 théoriques
    let res = inventory::record_count(
        &mut conn,
        &sess.session_id,
        &[inventory::CountEntry {
            product_id: p.clone(),
            variant_id: None,
            counted_milli: 8_000,
        }],
        "caissier-1",
    )
    .expect("comptage enregistré");
    assert_eq!(res["counted"].as_i64(), Some(1));

    // validation : ajuste −2 à la CUMP → perte 2 × 2 000 = 4 000 Ar, écriture 6581
    let v = inventory::validate_count_session(&mut conn, &sess.session_id, "admin-1")
        .expect("session validée");
    assert_eq!(v["adjusted"].as_i64(), Some(1));
    assert_eq!(
        v["lossTotal"].as_i64(),
        Some(4_000_000),
        "2 unités × 2 000 Ar"
    );
    assert!(v["gainTotal"].as_i64() == Some(0));
    assert!(v["entryId"].is_string(), "écriture d'écart négatif postée");
    let qty: i64 = conn
        .query_row(
            "SELECT quantity FROM stock_levels WHERE product_id=?1",
            [&p],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(qty, 8_000, "stock corrigé à 8");
    let lines: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM accounting_entry_lines l
             JOIN accounting_accounts a ON a.id=l.account_id WHERE a.code='6581'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(lines >= 1, "6581 Crédit/négatif passée");

    // session validée + rotation pointée → sortie du plan de comptage
    let status: String = conn
        .query_row(
            "SELECT status FROM count_sessions WHERE id=?1",
            [&sess.session_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status, "validated");
    let last: Option<String> = conn
        .query_row(
            "SELECT last_counted_at FROM count_rotation WHERE product_id=?1 AND warehouse_id=?2",
            rusqlite::params![p, wh],
            |r| r.get(0),
        )
        .unwrap();
    assert!(last.is_some(), "dernier comptage tracé");
    let plan = inventory::rotation_plan(&conn, &wh, 50).unwrap();
    assert!(
        !plan.iter().any(|e| e.product_id == p),
        "produit compté : plus dû"
    );

    // session verrouillée : comptage et re-validation refusés
    assert!(
        inventory::record_count(
            &mut conn,
            &sess.session_id,
            &[inventory::CountEntry {
                product_id: p.clone(),
                variant_id: None,
                counted_milli: 9_000
            }],
            "admin-1",
        )
        .is_err(),
        "comptage refusé sur session validée"
    );
    assert!(inventory::validate_count_session(&mut conn, &sess.session_id, "admin-1").is_err());
}

#[test]
fn test_cycle_count_poste_inconnu_et_annulation() {
    let (mut conn, wh, store) = setup_db();
    let p = make_product(&mut conn, &wh, "Café 250g", 1_200_000, 1_800_000, "cump");
    let sess = inventory::open_count_session(
        &mut conn,
        &store,
        &inventory::OpenSessionInput {
            warehouse_id: wh.clone(),
            name: "Comptage réserve".into(),
            scope_type: "list".into(),
            scope_value: None,
            product_ids: vec![p.clone()],
            max_items: None,
        },
        "admin-1",
    )
    .expect("session ouverte");

    // poste hors périmètre → refusé
    let other = make_product(&mut conn, &wh, "Thé 100g", 900_000, 1_400_000, "cump");
    assert!(
        inventory::record_count(
            &mut conn,
            &sess.session_id,
            &[inventory::CountEntry {
                product_id: other.clone(),
                variant_id: None,
                counted_milli: 1_000
            }],
            "admin-1",
        )
        .is_err(),
        "poste hors périmètre refusé"
    );

    // annulation → validation refusée
    inventory::cancel_count_session(&conn, &sess.session_id, "admin-1").expect("session annulée");
    assert!(inventory::validate_count_session(&mut conn, &sess.session_id, "admin-1").is_err());
    let status: String = conn
        .query_row(
            "SELECT status FROM count_sessions WHERE id=?1",
            [&sess.session_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status, "cancelled");
}

#[test]
fn test_rotation_abc_classe_a_prioritaire() {
    let (mut conn, wh, _store) = setup_db();
    let pa = make_product(&mut conn, &wh, "Eau 1L A", 500_000, 800_000, "cump");
    let pb = make_product(&mut conn, &wh, "Jus 1L B", 900_000, 1_500_000, "cump");
    let pc = make_product(&mut conn, &wh, "Épice rare C", 4_000_000, 6_000_000, "cump");
    {
        let tx = conn.transaction().unwrap();
        add_stock(&tx, &pa, &wh, 100_000, 500_000);
        add_stock(&tx, &pb, &wh, 50_000, 900_000);
        add_stock(&tx, &pc, &wh, 10_000, 4_000_000);
        // A : grosses sorties (consommation FIFO), B : sorties modestes
        inventory::consume_stock(
            &tx, &pa, "", &wh, 80_000, "out", "test", None, "admin-1", None,
        )
        .unwrap();
        inventory::consume_stock(
            &tx, &pb, "", &wh, 8_000, "out", "test", None, "admin-1", None,
        )
        .unwrap();
        tx.commit().unwrap();
    }
    inventory::recalculate_rotation(&conn, &wh, "admin-1").expect("rotation");
    // flux : 80 A + 8 B = 88 → A seul = 90,9 % ≤ 95 % → B ; B cumulé 100 % → C ; C sans sortie → C
    let class = |id: &str| -> String {
        conn.query_row(
            "SELECT stock_class FROM count_rotation WHERE product_id=?1",
            [id],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(class(&pa), "A", "produit leader");
    assert_eq!(class(&pb), "B", "flux secondaire");
    assert_eq!(class(&pc), "C", "sans sortie");
    let interval_a: i64 = conn
        .query_row(
            "SELECT interval_days FROM count_rotation WHERE product_id=?1",
            [&pa],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(interval_a, 30, "classe A comptée tous les 30 jours");

    // le plan place A en tête
    let plan = inventory::rotation_plan(&conn, &wh, 10).unwrap();
    assert_eq!(
        plan.first().expect("plan non vide").product_id,
        pa,
        "A prioritaire"
    );
}

#[test]
fn test_po_gap_report_ecarts_reception() {
    let (mut conn, wh, store) = setup_db();
    let p = make_product(&mut conn, &wh, "Sucre 1kg", 1_500_000, 2_000_000, "cump");
    let supplier = partners::Supplier {
        id: None,
        name: "Grossiste Isotry".into(),
        contact_name: None,
        phone: Some("+261 34 111 222".into()),
        email: None,
        address: None,
        city: Some("Antananarivo".into()),
        country: Some("Madagascar".into()),
        logo_path: None,
        nif: None,
        stat: None,
        payment_terms: None,
        credit_days: 15,
        notes: None,
    };
    let sid = partners::save_supplier(&conn, &supplier).expect("fournisseur");

    let po = purchasing::create_po(
        &conn,
        &store,
        &purchasing::PoInput {
            supplier_id: sid.clone(),
            warehouse_id: wh.clone(),
            expected_date: None,
            currency: "MGA".into(),
            exchange_rate_scaled: 1_000_000,
            notes: None,
            items: vec![purchasing::PoItemInput {
                product_id: p.clone(),
                quantity_milli: 24_000,
                unit_cost: 1_500_000,
            }],
        },
        "admin-1",
    )
    .expect("commande");
    let po_item_id: String = conn
        .query_row(
            "SELECT id FROM purchase_items WHERE po_id=?1 LIMIT 1",
            [&po.id],
            |r| r.get(0),
        )
        .unwrap();

    // réception partielle : 10 sur 24 → écart de 14 (21 000 Ar)
    let receipt = purchasing::ReceiptInput {
        po_id: Some(po.id.clone()),
        supplier_id: sid.clone(),
        warehouse_id: wh.clone(),
        invoice_no: None,
        invoice_date: None,
        notes: None,
        items: vec![purchasing::ReceiptItemInput {
            product_id: p.clone(),
            po_item_id: Some(po_item_id.clone()),
            quantity_milli: 10_000,
            unit_cost: 1_500_000,
            lot_code: None,
            manufactured_at: None,
            expires_at: None,
        }],
    };
    purchasing::receive_goods(&mut conn, &store, &receipt, "admin-1").expect("réception partielle");

    let gap = purchasing::po_gap_report(&conn, None).expect("rapport d'écarts");
    let orders = gap["orders"].as_array().expect("commandes avec écart");
    assert_eq!(orders.len(), 1, "une commande incomplète");
    let o = &orders[0];
    assert_eq!(o["missing"].as_i64(), Some(14_000));
    assert_eq!(
        o["missingValue"].as_i64(),
        Some(21_000_000),
        "14 × 1 500 Ar"
    );
    let lines = o["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0]["missing"].as_i64(), Some(14_000));
    assert_eq!(gap["totalMissingValue"].as_i64(), Some(21_000_000));

    // solde du reste → plus d'écart
    let receipt2 = purchasing::ReceiptInput {
        po_id: Some(po.id.clone()),
        supplier_id: sid.clone(),
        warehouse_id: wh.clone(),
        invoice_no: None,
        invoice_date: None,
        notes: None,
        items: vec![purchasing::ReceiptItemInput {
            product_id: p.clone(),
            po_item_id: Some(po_item_id.clone()),
            quantity_milli: 14_000,
            unit_cost: 1_500_000,
            lot_code: None,
            manufactured_at: None,
            expires_at: None,
        }],
    };
    purchasing::receive_goods(&mut conn, &store, &receipt2, "admin-1").expect("solde reçu");
    let gap = purchasing::po_gap_report(&conn, None).expect("rapport vide");
    assert_eq!(
        gap["orders"].as_array().unwrap().len(),
        0,
        "commande complète"
    );
    assert_eq!(gap["totalMissingValue"].as_i64(), Some(0));
}
