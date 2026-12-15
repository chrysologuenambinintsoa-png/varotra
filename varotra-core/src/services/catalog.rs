//! Catalogue produits : catégories, marques, produits, variantes, codes-barres,
//! historique des prix, import/export CSV et Excel (calamine), étiquettes.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// Catégories et marques
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: Option<String>,
    pub parent_id: Option<String>,
    pub code: Option<String>,
    pub name: String,
    pub sort: i64,
    pub is_active: bool,
}

pub fn list_categories(conn: &Connection) -> CoreResult<Vec<Category>> {
    let mut stmt = conn.prepare(
        "SELECT id, parent_id, code, name, sort, is_active FROM categories ORDER BY sort, name",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Category {
                id: Some(r.get(0)?),
                parent_id: r.get(1)?,
                code: r.get(2)?,
                name: r.get(3)?,
                sort: r.get(4)?,
                is_active: r.get::<_, i64>(5)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryOverviewRow {
    pub id: String,
    pub parent_id: Option<String>,
    pub code: Option<String>,
    pub name: String,
    pub sort: i64,
    pub is_active: bool,
    pub product_count: i64,
    pub stock_quantity: i64,
    pub stock_value: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryStockValue {
    pub name: String,
    pub value: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoriesOverview {
    pub categories: crate::models::Page<CategoryOverviewRow>,
    pub category_count: i64,
    pub reference_count: i64,
    pub largest_category: Option<String>,
    pub largest_product_count: i64,
    pub stock_value: i64,
    pub without_products: i64,
    pub values: Vec<CategoryStockValue>,
}

pub fn categories_overview(
    conn: &Connection,
    query: &str,
    page: i64,
    page_size: i64,
) -> CoreResult<CategoriesOverview> {
    let mut stmt = conn.prepare(
        "SELECT c.id, c.parent_id, c.code, c.name, c.sort, c.is_active,
                COUNT(DISTINCT p.id),
                COALESCE(SUM(sl.quantity), 0),
                COALESCE(SUM(
                    CASE WHEN sl.quantity > 0
                    THEN (p.sale_price * sl.quantity + 500) / 1000
                    ELSE 0 END
                ), 0)
         FROM categories c
         LEFT JOIN products p ON p.category_id=c.id AND p.status='active'
         LEFT JOIN stock_levels sl ON sl.product_id=p.id AND sl.variant_id=''
         GROUP BY c.id
         ORDER BY c.sort, c.name",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok(CategoryOverviewRow {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                code: row.get(2)?,
                name: row.get(3)?,
                sort: row.get(4)?,
                is_active: row.get::<_, i64>(5)? != 0,
                product_count: row.get(6)?,
                stock_quantity: row.get(7)?,
                stock_value: row.get(8)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let category_count = rows.len() as i64;
    let reference_count = rows.iter().map(|row| row.product_count).sum();
    let stock_value = rows.iter().map(|row| row.stock_value).sum();
    let without_products = rows.iter().filter(|row| row.product_count == 0).count() as i64;
    let (largest_category, largest_product_count) =
        rows.iter().fold((None, 0), |(name, count), row| {
            if row.product_count > count {
                (Some(row.name.clone()), row.product_count)
            } else {
                (name, count)
            }
        });

    let mut values: Vec<CategoryStockValue> = rows
        .iter()
        .filter(|row| row.stock_value > 0)
        .map(|row| CategoryStockValue {
            name: row.name.clone(),
            value: row.stock_value,
        })
        .collect();
    values.sort_by(|left, right| {
        right
            .value
            .cmp(&left.value)
            .then_with(|| left.name.cmp(&right.name))
    });
    if values.len() > 8 {
        let other_value = values.iter().skip(7).map(|value| value.value).sum();
        values.truncate(7);
        values.push(CategoryStockValue {
            name: "__other__".into(),
            value: other_value,
        });
    }

    let query = query.trim().to_lowercase();
    let filtered_rows: Vec<_> = rows
        .into_iter()
        .filter(|row| query.is_empty() || row.name.to_lowercase().contains(&query))
        .collect();
    let total = filtered_rows.len() as i64;
    let page_size = page_size.clamp(1, 100);
    let page = page.max(1);
    let offset = ((page - 1) * page_size) as usize;
    let items = filtered_rows
        .into_iter()
        .skip(offset)
        .take(page_size as usize)
        .collect();

    Ok(CategoriesOverview {
        categories: crate::models::Page::new(items, total, page, page_size),
        category_count,
        reference_count,
        largest_category,
        largest_product_count,
        stock_value,
        without_products,
        values,
    })
}

pub fn save_category(conn: &Connection, cat: &Category) -> CoreResult<String> {
    if cat.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom de catégorie requis".into()));
    }
    let now = util::now_iso();
    match &cat.id {
        Some(id) => {
            if Some(id) == cat.parent_id.as_ref() {
                return Err(CoreError::Invalid(
                    "une catégorie ne peut être son propre parent".into(),
                ));
            }
            conn.execute(
                "UPDATE categories SET parent_id=?1, code=?2, name=?3, sort=?4, is_active=?5, updated_at=?6 WHERE id=?7",
                rusqlite::params![cat.parent_id, cat.code, cat.name, cat.sort, cat.is_active as i64, now, id],
            )?;
            Ok(id.clone())
        }
        None => {
            let id = util::new_id();
            conn.execute(
                "INSERT INTO categories (id, parent_id, code, name, sort, is_active, created_at, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?7)",
                rusqlite::params![id, cat.parent_id, cat.code, cat.name, cat.sort, cat.is_active as i64, now],
            )?;
            Ok(id)
        }
    }
}

pub fn delete_category(conn: &Connection, id: &str) -> CoreResult<()> {
    let products: i64 = conn.query_row(
        "SELECT COUNT(*) FROM products WHERE category_id=?1",
        [id],
        |r| r.get(0),
    )?;
    let children: i64 = conn.query_row(
        "SELECT COUNT(*) FROM categories WHERE parent_id=?1",
        [id],
        |r| r.get(0),
    )?;
    if products > 0 || children > 0 {
        return Err(CoreError::Conflict(
            "catégorie utilisée par des produits ou sous-catégories — archivez-la plutôt".into(),
        ));
    }
    conn.execute("DELETE FROM categories WHERE id=?1", [id])?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brand {
    pub id: Option<String>,
    pub name: String,
    pub is_active: bool,
}

pub fn list_brands(conn: &Connection) -> CoreResult<Vec<Brand>> {
    let mut stmt = conn.prepare("SELECT id, name, is_active FROM brands ORDER BY name")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Brand {
                id: Some(r.get(0)?),
                name: r.get(1)?,
                is_active: r.get::<_, i64>(2)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_brand(conn: &Connection, brand: &Brand) -> CoreResult<String> {
    if brand.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom de marque requis".into()));
    }
    match &brand.id {
        Some(id) => {
            conn.execute(
                "UPDATE brands SET name=?1, is_active=?2 WHERE id=?3",
                rusqlite::params![brand.name, brand.is_active as i64, id],
            )?;
            Ok(id.clone())
        }
        None => {
            let id = util::new_id();
            conn.execute(
                "INSERT INTO brands (id, name, is_active) VALUES (?1,?2,?3)",
                rusqlite::params![id, brand.name, brand.is_active as i64],
            )?;
            Ok(id)
        }
    }
}

// ---------------------------------------------------------------------------
// Produits
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VariantInput {
    pub id: Option<String>,
    pub name: String,
    pub sku: Option<String>,
    pub cost_price: i64,
    pub sale_price: i64,
    pub promo_price: Option<i64>,
    pub barcode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductInput {
    pub id: Option<String>,
    pub sku: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub image_path: Option<String>,
    pub category_id: Option<String>,
    pub brand_id: Option<String>,
    pub unit_id: Option<String>,
    pub sale_unit_id: Option<String>,
    #[serde(default)]
    pub pack_size: Option<i64>,
    #[serde(default)]
    pub pack_price: Option<i64>,
    pub sale_type: String,
    pub track_stock: bool,
    pub track_lot: bool,
    pub track_expiry: bool,
    pub is_drink: bool,
    pub cost_price: i64,
    pub sale_price: i64,
    pub promo_price: Option<i64>,
    pub promo_starts: Option<String>,
    pub promo_ends: Option<String>,
    pub tax_rate_id: Option<String>,
    pub tax_inclusive: bool,
    pub min_stock: i64,
    pub max_stock: i64,
    pub default_warehouse_id: Option<String>,
    pub default_supplier_id: Option<String>,
    pub valuation_method: String,
    pub deposit: i64,
    pub shelf_life_days: Option<i64>,
    pub barcodes: Vec<String>,
    pub variants: Vec<VariantInput>,
}

fn validate_product(p: &ProductInput) -> CoreResult<()> {
    if p.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom du produit requis".into()));
    }
    if p.sale_price < 0 || p.cost_price < 0 {
        return Err(CoreError::Invalid(
            "prix : valeurs positives attendues".into(),
        ));
    }
    if p.pack_price.is_some_and(|price| price < 0) {
        return Err(CoreError::Invalid("prix du pack invalide".into()));
    }
    if p.pack_price.is_some() && p.pack_size.is_none() {
        return Err(CoreError::Invalid(
            "un prix du pack nécessite une taille de pack".into(),
        ));
    }
    if let Some(size) = p.pack_size {
        if size < 2 {
            return Err(CoreError::Invalid(
                "un pack doit contenir au moins deux unités".into(),
            ));
        }
    }
    if p.pack_size.is_some() && p.sale_type != "unit" {
        return Err(CoreError::Invalid(
            "la vente en pack nécessite une vente à l'unité".into(),
        ));
    }
    if !["unit", "weight", "volume", "lot"].contains(&p.sale_type.as_str()) {
        return Err(CoreError::Invalid(
            "type de vente : unit | weight | volume | lot".into(),
        ));
    }
    if !["fifo", "cump"].contains(&p.valuation_method.as_str()) {
        return Err(CoreError::Invalid(
            "méthode de valorisation : fifo | cump".into(),
        ));
    }
    Ok(())
}

fn record_price_change(
    conn: &Connection,
    product_id: &str,
    field: &str,
    old: Option<i64>,
    new: i64,
    user_id: &str,
) -> CoreResult<()> {
    if old != Some(new) {
        conn.execute(
            "INSERT INTO price_history (id, product_id, field, old_value, new_value, changed_by, changed_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            rusqlite::params![util::new_id(), product_id, field, old, new, user_id, util::now_iso()],
        )?;
    }
    Ok(())
}

/// Crée ou met à jour un produit. Les changements de prix sont historisés.
pub fn save_product(
    conn: &mut Connection,
    input: &ProductInput,
    user_id: &str,
) -> CoreResult<String> {
    validate_product(input)?;
    let now = util::now_iso();
    let product_id = match &input.id {
        Some(id) => {
            let (old_cost, old_sale, old_promo, old_pack): (i64, i64, Option<i64>, Option<i64>) = conn.query_row(
                "SELECT cost_price, sale_price, promo_price, pack_price FROM products WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?;
            conn.execute(
                "UPDATE products SET sku=?1, name=?2, description=?3, image_path=?4, category_id=?5,
                     brand_id=?6, unit_id=?7, sale_unit_id=?8, pack_size=?9, pack_price=?10, sale_type=?11, track_stock=?12, track_lot=?13,
                     track_expiry=?14, is_drink=?15, cost_price=?16, sale_price=?17, promo_price=?18,
                     promo_starts=?19, promo_ends=?20, tax_rate_id=?21, tax_inclusive=?22, min_stock=?23,
                     max_stock=?24, default_warehouse_id=?25, default_supplier_id=?26, valuation_method=?27,
                     deposit=?28, shelf_life_days=?29, updated_at=?30 WHERE id=?31",
                rusqlite::params![
                    input.sku, input.name, input.description, input.image_path, input.category_id,
                    input.brand_id, input.unit_id, input.sale_unit_id, input.pack_size, input.pack_price, input.sale_type,
                    input.track_stock as i64, input.track_lot as i64, input.track_expiry as i64,
                    input.is_drink as i64, input.cost_price, input.sale_price, input.promo_price,
                    input.promo_starts, input.promo_ends, input.tax_rate_id, input.tax_inclusive as i64,
                    input.min_stock, input.max_stock, input.default_warehouse_id, input.default_supplier_id,
                    input.valuation_method, input.deposit, input.shelf_life_days, now, id
                ],
            )?;
            record_price_change(conn, id, "cost", Some(old_cost), input.cost_price, user_id)?;
            record_price_change(conn, id, "sale", Some(old_sale), input.sale_price, user_id)?;
            record_price_change(
                conn,
                id,
                "promo",
                old_promo,
                input.promo_price.unwrap_or(0),
                user_id,
            )?;
            if old_pack != input.pack_price {
                record_price_change(
                    conn,
                    id,
                    "pack",
                    old_pack,
                    input.pack_price.unwrap_or(0),
                    user_id,
                )?;
            }
            id.clone()
        }
        None => {
            let id = util::new_id();
            conn.execute(
                "INSERT INTO products (id, sku, name, description, image_path, category_id, brand_id, unit_id,
                     sale_unit_id, pack_size, pack_price, sale_type, track_stock, track_lot, track_expiry, is_drink, cost_price,
                     sale_price, promo_price, promo_starts, promo_ends, tax_rate_id, tax_inclusive, min_stock,
                     max_stock, default_warehouse_id, default_supplier_id, valuation_method, deposit,
                     shelf_life_days, status, created_by, created_at, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,'active',?31,?32,?32)",
                rusqlite::params![
                    id, input.sku, input.name, input.description, input.image_path, input.category_id,
                    input.brand_id, input.unit_id, input.sale_unit_id, input.pack_size, input.pack_price, input.sale_type,
                    input.track_stock as i64, input.track_lot as i64, input.track_expiry as i64,
                    input.is_drink as i64, input.cost_price, input.sale_price, input.promo_price,
                    input.promo_starts, input.promo_ends, input.tax_rate_id, input.tax_inclusive as i64,
                    input.min_stock, input.max_stock, input.default_warehouse_id, input.default_supplier_id,
                    input.valuation_method, input.deposit, input.shelf_life_days, user_id, now
                ],
            )?;
            record_price_change(conn, &id, "cost", None, input.cost_price, user_id)?;
            record_price_change(conn, &id, "sale", None, input.sale_price, user_id)?;
            if let Some(pack_price) = input.pack_price {
                record_price_change(conn, &id, "pack", None, pack_price, user_id)?;
            }
            id
        }
    };

    // Codes-barres
    for bc in &input.barcodes {
        if bc.trim().is_empty() {
            continue;
        }
        conn.execute(
            "INSERT OR IGNORE INTO product_barcodes (id, product_id, barcode, btype, is_primary)
             VALUES (?1,?2,?3,?4,0)",
            rusqlite::params![
                util::new_id(),
                product_id,
                bc.trim(),
                if bc.len() == 13 { "ean13" } else { "custom" }
            ],
        )?;
    }

    // Variantes
    for v in &input.variants {
        if v.name.trim().is_empty() {
            continue;
        }
        match &v.id {
            Some(vid) => {
                conn.execute(
                    "UPDATE product_variants SET name=?1, sku=?2, cost_price=?3, sale_price=?4, promo_price=?5, barcode=?6 WHERE id=?7",
                    rusqlite::params![v.name, v.sku, v.cost_price, v.sale_price, v.promo_price, v.barcode, vid],
                )?;
            }
            None => {
                conn.execute(
                    "INSERT INTO product_variants (id, product_id, name, sku, cost_price, sale_price, promo_price, barcode, is_active)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,1)",
                    rusqlite::params![util::new_id(), product_id, v.name, v.sku, v.cost_price, v.sale_price, v.promo_price, v.barcode],
                )?;
            }
        }
    }
    Ok(product_id)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductRow {
    pub id: String,
    pub sku: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub image_path: Option<String>,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub brand_id: Option<String>,
    pub brand_name: Option<String>,
    pub unit_id: Option<String>,
    pub unit_code: Option<String>,
    pub sale_unit_id: Option<String>,
    pub pack_size: Option<i64>,
    pub pack_price: Option<i64>,
    pub sale_type: String,
    pub track_stock: bool,
    pub track_lot: bool,
    pub track_expiry: bool,
    pub is_drink: bool,
    pub cost_price: i64,
    pub sale_price: i64,
    pub promo_price: Option<i64>,
    pub promo_starts: Option<String>,
    pub promo_ends: Option<String>,
    pub tax_rate_id: Option<String>,
    pub tax_bp: i64,
    pub tax_inclusive: bool,
    pub min_stock: i64,
    pub max_stock: i64,
    pub default_warehouse_id: Option<String>,
    pub default_supplier_id: Option<String>,
    pub valuation_method: String,
    pub deposit: i64,
    pub shelf_life_days: Option<i64>,
    pub status: String,
    pub stock_qty: i64,
    pub barcodes: Vec<String>,
    pub variants: Vec<VariantRow>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VariantRow {
    pub id: String,
    pub name: String,
    pub sku: Option<String>,
    pub cost_price: i64,
    pub sale_price: i64,
    pub promo_price: Option<i64>,
}

/// Liste paginée avec recherche instantanée (nom, SKU, code-barres) et filtres.
pub fn list_products(
    conn: &Connection,
    query: &str,
    category_id: Option<&str>,
    status: &str,
    warehouse_id: Option<&str>,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<ProductRow>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let wh_join = warehouse_id
        .map(|w| format!("LEFT JOIN stock_levels sl ON sl.product_id=p.id AND sl.warehouse_id='{}' AND sl.variant_id=''", w))
        .unwrap_or_else(|| "LEFT JOIN stock_levels sl ON sl.product_id=p.id AND sl.variant_id=''".into());
    let wh_where =
        warehouse_id.map(|w| format!("(sl.warehouse_id='{}' OR sl.warehouse_id IS NULL)", w));
    let mut where_clauses = vec!["(LOWER(p.name) LIKE ?1 OR LOWER(COALESCE(p.sku,'')) LIKE ?1
          OR p.id IN (SELECT product_id FROM product_barcodes WHERE LOWER(barcode) LIKE ?1))"
        .into()];
    let mut params: Vec<Box<dyn rusqlite::types::ToSql>> = vec![Box::new(like.clone())];
    if status != "all" {
        where_clauses.push(format!(
            "p.status='{}'",
            if status == "archived" {
                "archived"
            } else {
                "active"
            }
        ));
    }
    if let Some(cat) = category_id {
        params.push(Box::new(cat.to_string()));
        where_clauses.push(
            "(p.category_id=?2 OR p.category_id IN (SELECT id FROM categories WHERE parent_id=?2))"
                .into(),
        );
    }
    if let Some(cond) = &wh_where {
        where_clauses.push(cond.clone());
    }
    let where_sql = where_clauses.join(" AND ");
    let total: i64 = conn.query_row(
        &format!(
            "SELECT COUNT(*) FROM products p {} WHERE {}",
            wh_join, where_sql
        ),
        rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())),
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(&format!(
        "SELECT p.id, p.sku, p.name, p.description, p.image_path, p.category_id, c.name, p.brand_id, b.name,
                p.unit_id, u.code, p.sale_unit_id, p.sale_type, p.track_stock, p.track_lot, p.track_expiry,
                p.is_drink, p.cost_price, p.sale_price, p.promo_price, p.promo_starts, p.promo_ends,
                p.tax_rate_id, COALESCE(t.rate_bp,0), p.tax_inclusive, p.min_stock, p.max_stock,
                p.default_warehouse_id, p.default_supplier_id, p.valuation_method, p.deposit, p.status,
                COALESCE(sl.quantity,0), p.shelf_life_days, p.pack_size, p.pack_price
         FROM products p
         {} 
         LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN brands b ON b.id=p.brand_id
         LEFT JOIN units u ON u.id=p.unit_id
         LEFT JOIN tax_rates t ON t.id=p.tax_rate_id
         WHERE {}
         ORDER BY p.name LIMIT ?{} OFFSET ?{}",
        wh_join,
        where_sql,
        params.len() + 1,
        params.len() + 2
    ))?;
    let page_size = page_size.max(1);
    let offset = (page.max(1) - 1) * page_size;
    params.push(Box::new(page_size));
    params.push(Box::new(offset));
    let mut items = Vec::new();
    let rows = stmt.query_map(
        rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())),
        row_product,
    )?;
    for row in rows {
        let mut p = row?;
        p.barcodes = barcode_list(conn, &p.id)?;
        p.variants = variants_of(conn, &p.id)?;
        items.push(p);
    }
    Ok(crate::models::Page::new(items, total, page, page_size))
}

fn row_product(r: &rusqlite::Row) -> rusqlite::Result<ProductRow> {
    Ok(ProductRow {
        id: r.get(0)?,
        sku: r.get(1)?,
        name: r.get(2)?,
        description: r.get(3)?,
        image_path: r.get(4)?,
        category_id: r.get(5)?,
        category_name: r.get(6)?,
        brand_id: r.get(7)?,
        brand_name: r.get(8)?,
        unit_id: r.get(9)?,
        unit_code: r.get(10)?,
        sale_unit_id: r.get(11)?,
        sale_type: r.get(12)?,
        track_stock: r.get::<_, i64>(13)? != 0,
        track_lot: r.get::<_, i64>(14)? != 0,
        track_expiry: r.get::<_, i64>(15)? != 0,
        is_drink: r.get::<_, i64>(16)? != 0,
        cost_price: r.get(17)?,
        sale_price: r.get(18)?,
        promo_price: r.get(19)?,
        promo_starts: r.get(20)?,
        promo_ends: r.get(21)?,
        tax_rate_id: r.get(22)?,
        tax_bp: r.get(23)?,
        tax_inclusive: r.get::<_, i64>(24)? != 0,
        min_stock: r.get(25)?,
        max_stock: r.get(26)?,
        default_warehouse_id: r.get(27)?,
        default_supplier_id: r.get(28)?,
        valuation_method: r.get(29)?,
        deposit: r.get(30)?,
        status: r.get(31)?,
        stock_qty: r.get(32)?,
        shelf_life_days: r.get(33)?,
        pack_size: r.get(34)?,
        pack_price: r.get(35)?,
        barcodes: vec![],
        variants: vec![],
    })
}

fn barcode_list(conn: &Connection, product_id: &str) -> CoreResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT barcode FROM product_barcodes WHERE product_id=?1 ORDER BY is_primary DESC",
    )?;
    let rows: Vec<String> = stmt
        .query_map([product_id], |r| r.get(0))?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

fn variants_of(conn: &Connection, product_id: &str) -> CoreResult<Vec<VariantRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, sku, cost_price, sale_price, promo_price FROM product_variants WHERE product_id=?1 AND is_active=1 ORDER BY sort",
    )?;
    let rows: Vec<VariantRow> = stmt
        .query_map([product_id], |r| {
            Ok(VariantRow {
                id: r.get(0)?,
                name: r.get(1)?,
                sku: r.get(2)?,
                cost_price: r.get(3)?,
                sale_price: r.get(4)?,
                promo_price: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn get_product(
    conn: &Connection,
    id: &str,
    warehouse_id: Option<&str>,
) -> CoreResult<ProductRow> {
    let mut stmt = conn.prepare(&format!(
        "SELECT p.id, p.sku, p.name, p.description, p.image_path, p.category_id, c.name, p.brand_id, b.name,
                p.unit_id, u.code, p.sale_unit_id, p.sale_type, p.track_stock, p.track_lot, p.track_expiry,
                p.is_drink, p.cost_price, p.sale_price, p.promo_price, p.promo_starts, p.promo_ends,
                p.tax_rate_id, COALESCE(t.rate_bp,0), p.tax_inclusive, p.min_stock, p.max_stock,
                p.default_warehouse_id, p.default_supplier_id, p.valuation_method, p.deposit, p.status,
                COALESCE((SELECT SUM(quantity) FROM stock_levels sl WHERE sl.product_id=p.id AND sl.variant_id='' {}),0),
                p.shelf_life_days, p.pack_size, p.pack_price
         FROM products p
         LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN brands b ON b.id=p.brand_id
         LEFT JOIN units u ON u.id=p.unit_id
         LEFT JOIN tax_rates t ON t.id=p.tax_rate_id
         WHERE p.id=?1",
        warehouse_id.map(|w| format!("AND sl.warehouse_id='{}'", w)).unwrap_or_default()
    ))?;
    let mut p = stmt.query_row([id], row_product)?;
    p.barcodes = barcode_list(conn, id)?;
    p.variants = variants_of(conn, id)?;
    Ok(p)
}

pub fn archive_product(conn: &Connection, id: &str, archive: bool) -> CoreResult<()> {
    conn.execute(
        "UPDATE products SET status=?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![
            if archive { "archived" } else { "active" },
            util::now_iso(),
            id
        ],
    )?;
    Ok(())
}

/// Suppression physique uniquement si le produit n'a aucun historique commercial.
pub fn delete_product(conn: &Connection, id: &str) -> CoreResult<()> {
    let used: i64 = conn.query_row(
        "SELECT (SELECT COUNT(*) FROM sale_items WHERE product_id=?1)
              + (SELECT COUNT(*) FROM purchase_items WHERE product_id=?1)
              + (SELECT COUNT(*) FROM stock_movements WHERE product_id=?1)",
        [id],
        |r| r.get(0),
    )?;
    if used > 0 {
        return Err(CoreError::Conflict(
            "produit utilisé dans l'historique — archivage obligatoire".into(),
        ));
    }
    conn.execute("DELETE FROM products WHERE id=?1", [id])?;
    Ok(())
}

/// Duplication d'un produit (nouveau SKU "-COPIE").
pub fn duplicate_product(conn: &mut Connection, id: &str, user_id: &str) -> CoreResult<String> {
    let src = get_product(conn, id, None)?;
    let input = ProductInput {
        id: None,
        sku: src.sku.as_ref().map(|s| format!("{}-COPIE", s)),
        name: format!("{} (copie)", src.name),
        description: src.description.clone(),
        image_path: src.image_path.clone(),
        category_id: src.category_id.clone(),
        brand_id: src.brand_id.clone(),
        unit_id: src.unit_id.clone(),
        sale_unit_id: src.sale_unit_id.clone(),
        pack_size: src.pack_size,
        pack_price: src.pack_price,
        sale_type: src.sale_type.clone(),
        track_stock: src.track_stock,
        track_lot: src.track_lot,
        track_expiry: src.track_expiry,
        is_drink: src.is_drink,
        cost_price: src.cost_price,
        sale_price: src.sale_price,
        promo_price: src.promo_price,
        promo_starts: src.promo_starts.clone(),
        promo_ends: src.promo_ends.clone(),
        tax_rate_id: src.tax_rate_id.clone(),
        tax_inclusive: src.tax_inclusive,
        min_stock: src.min_stock,
        max_stock: src.max_stock,
        default_warehouse_id: src.default_warehouse_id.clone(),
        default_supplier_id: src.default_supplier_id.clone(),
        valuation_method: src.valuation_method.clone(),
        deposit: src.deposit,
        shelf_life_days: None,
        barcodes: vec![],
        variants: vec![],
    };
    save_product(conn, &input, user_id)
}

/// Prix effectif d'un produit à une date donnée (promotion appliquée si active).
pub fn effective_price(
    sale_price: i64,
    promo_price: Option<i64>,
    promo_starts: Option<&str>,
    promo_ends: Option<&str>,
    now: &str,
) -> i64 {
    if let (Some(pp), Some(s), Some(e)) = (promo_price, promo_starts, promo_ends) {
        let today = util::date_of(now);
        if s <= today.as_str() && today.as_str() <= e && pp > 0 {
            return pp;
        }
    }
    sale_price
}

/// Génère un code EAN-13 unique (préfixe interne 600 par défaut).
pub fn generate_barcode(conn: &Connection, prefix: &str) -> CoreResult<String> {
    let seq: i64 = conn
        .query_row("SELECT COALESCE(MAX(CAST(SUBSTR(barcode, 8, 5) AS INTEGER)),0)+1 FROM product_barcodes WHERE LENGTH(barcode)=13", [], |r| r.get(0))?;
    let body = format!(
        "{}{:05}",
        if prefix.is_empty() { "6001234" } else { prefix },
        seq % 100000
    );
    let code = money::generate_ean13(&body)
        .ok_or_else(|| CoreError::Invalid("préfixe EAN invalide".into()))?;
    let exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM product_barcodes WHERE barcode=?1",
        [&code],
        |r| r.get(0),
    )?;
    if exists > 0 {
        return generate_barcode(conn, prefix);
    }
    Ok(code)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceHistoryRow {
    pub field: String,
    pub old_value: Option<i64>,
    pub new_value: i64,
    pub changed_by: Option<String>,
    pub changed_at: String,
}

pub fn price_history(conn: &Connection, product_id: &str) -> CoreResult<Vec<PriceHistoryRow>> {
    let mut stmt = conn.prepare(
        "SELECT field, old_value, new_value, changed_by, changed_at FROM price_history
         WHERE product_id=?1 ORDER BY changed_at DESC LIMIT 200",
    )?;
    let rows: Vec<PriceHistoryRow> = stmt
        .query_map([product_id], |r| {
            Ok(PriceHistoryRow {
                field: r.get(0)?,
                old_value: r.get(1)?,
                new_value: r.get(2)?,
                changed_by: r.get(3)?,
                changed_at: r.get(4)?,
            })
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

// ---------------------------------------------------------------------------
// Import / export CSV et Excel
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImportRow {
    pub sku: Option<String>,
    pub name: String,
    pub category: Option<String>,
    pub brand: Option<String>,
    pub unit_code: Option<String>,
    pub cost_price: i64,
    pub sale_price: i64,
    pub tax_bp: Option<i64>,
    pub barcode: Option<String>,
    pub stock_milli: i64,
}

/// Importe des produits : crée catégories/marques/unités manquantes,
/// enregistre le stock initial comme mouvement traçable de type 'initial'.
pub fn import_products(
    conn: &mut Connection,
    rows: &[ProductImportRow],
    warehouse_id: &str,
    user_id: &str,
) -> CoreResult<(i64, i64)> {
    if rows.is_empty() {
        return Err(CoreError::Import("aucune ligne à importer".into()));
    }
    let tx = conn.transaction()?;
    let now = util::now_iso();
    let mut created = 0i64;
    let mut skipped = 0i64;
    for row in rows {
        if row.name.trim().is_empty() {
            skipped += 1;
            continue;
        }
        // catégorie / marque / unité à la volée
        let category_id = match &row.category {
            Some(c) if !c.trim().is_empty() => {
                let existing: Option<String> = tx
                    .query_row(
                        "SELECT id FROM categories WHERE name=?1 COLLATE NOCASE",
                        [c.trim()],
                        |r| r.get(0),
                    )
                    .ok();
                Some(match existing {
                    Some(id) => id,
                    None => {
                        let id = util::new_id();
                        tx.execute(
                            "INSERT INTO categories (id, name, is_active, created_at, updated_at) VALUES (?1,?2,1,?3,?3)",
                            rusqlite::params![id, c.trim(), now],
                        )?;
                        id
                    }
                })
            }
            _ => None,
        };
        let brand_id = match &row.brand {
            Some(b) if !b.trim().is_empty() => {
                let existing: Option<String> = tx
                    .query_row(
                        "SELECT id FROM brands WHERE name=?1 COLLATE NOCASE",
                        [b.trim()],
                        |r| r.get(0),
                    )
                    .ok();
                Some(match existing {
                    Some(id) => id,
                    None => {
                        let id = util::new_id();
                        tx.execute(
                            "INSERT INTO brands (id, name, is_active) VALUES (?1,?2,1)",
                            rusqlite::params![id, b.trim()],
                        )?;
                        id
                    }
                })
            }
            _ => None,
        };
        let unit_id = match &row.unit_code {
            Some(u) if !u.trim().is_empty() => {
                let existing: Option<String> = tx
                    .query_row(
                        "SELECT id FROM units WHERE code=?1 COLLATE NOCASE",
                        [u.trim().to_uppercase()],
                        |r| r.get(0),
                    )
                    .ok();
                Some(existing.unwrap_or_else(|| "s_u_piece".into()))
            }
            _ => Some("s_u_piece".into()),
        };
        // TVA : cherche un taux existant à ce pourcentage
        let tax_rate_id = match row.tax_bp {
            Some(bp) if bp > 0 => tx
                .query_row(
                    "SELECT id FROM tax_rates WHERE rate_bp=?1 LIMIT 1",
                    [bp],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .or_else(|| Some("s_t_tva20".into())),
            Some(_) => Some("s_t_tva0".into()),
            None => Some("s_t_tva20".into()),
        };
        let existing_sku: Option<String> = match &row.sku {
            Some(s) if !s.trim().is_empty() => tx
                .query_row("SELECT id FROM products WHERE sku=?1", [s.trim()], |r| {
                    r.get(0)
                })
                .ok(),
            _ => None,
        };
        if existing_sku.is_some() {
            skipped += 1;
            continue;
        }
        let id = util::new_id();
        tx.execute(
            "INSERT INTO products (id, sku, name, category_id, brand_id, unit_id, sale_unit_id, sale_type,
                 track_stock, cost_price, sale_price, tax_rate_id, tax_inclusive, default_warehouse_id,
                 valuation_method, status, created_by, created_at, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?6,?7,1,?8,?9,?10,1,?11,'cump','active',?12,?13,?13)",
            rusqlite::params![
                id, row.sku, row.name, category_id, brand_id, unit_id,
                if row.stock_milli % 1000 != 0 { "weight" } else { "unit" },
                row.cost_price, row.sale_price, tax_rate_id, warehouse_id, user_id, now
            ],
        )?;
        if let Some(bc) = &row.barcode {
            if !bc.trim().is_empty() {
                tx.execute(
                    "INSERT OR IGNORE INTO product_barcodes (id, product_id, barcode, btype, is_primary) VALUES (?1,?2,?3,'import',1)",
                    rusqlite::params![util::new_id(), id, bc.trim()],
                )?;
            }
        }
        if row.stock_milli != 0 {
            tx.execute(
                "INSERT INTO stock_movements (id, product_id, variant_id, warehouse_id, movement_type, quantity,
                     unit_cost, total_cost, reason, ref_type, user_id, occurred_at, created_at)
                 VALUES (?1,?2,'',?3,'initial',?4,?5,?6,'Stock initial (import)','initial',?7,?8,?8)",
                rusqlite::params![
                    util::new_id(), id, warehouse_id, row.stock_milli, row.cost_price,
                    money::line_amount(row.stock_milli, row.cost_price), user_id, now
                ],
            )?;
            tx.execute(
                "INSERT INTO stock_levels (id, product_id, variant_id, warehouse_id, quantity, cump_cost)
                 VALUES (?1,?2,'',?3,?4,?5)
                 ON CONFLICT(product_id, variant_id, warehouse_id) DO UPDATE SET quantity=quantity+?4",
                rusqlite::params![util::new_id(), id, warehouse_id, row.stock_milli, row.cost_price],
            )?;
        }
        created += 1;
    }
    tx.commit()?;
    Ok((created, skipped))
}

/// Analyse un CSV avec en-têtes souples (nom, sku, catégorie, prix achat, prix vente...).
/// Le séparateur est détecté automatiquement (`,`, `;` ou tabulation) selon l'en-tête.
pub fn parse_products_csv(content: &str) -> CoreResult<Vec<ProductImportRow>> {
    let header_line = content.lines().next().unwrap_or("");
    let delimiter = if header_line.matches(';').count() > header_line.matches(',').count() {
        b';'
    } else if header_line.matches('\t').count() > header_line.matches(',').count() {
        b'\t'
    } else {
        b','
    };
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .flexible(true)
        .has_headers(true)
        .from_reader(content.as_bytes());
    let headers = reader
        .headers()
        .map_err(|e| CoreError::Import(format!("CSV : {e}")))?
        .iter()
        .map(|h| h.trim().to_lowercase())
        .collect::<Vec<_>>();
    let idx = |names: &[&str]| -> Option<usize> {
        headers
            .iter()
            .position(|h| names.iter().any(|n| h.contains(n)))
    };
    let i_sku = idx(&["sku", "référence", "reference", "ref"]);
    let i_name = idx(&["nom", "name", "produit", "product", "désignation"])
        .ok_or_else(|| CoreError::Import("colonne « nom » introuvable".into()))?;
    let i_cat = idx(&["catégorie", "categorie", "category"]);
    let i_brand = idx(&["marque", "brand"]);
    let i_unit = idx(&["unité", "unite", "unit"]);
    let i_cost = idx(&["prix achat", "prix d'achat", "cost", "achat"]);
    let i_price = idx(&["prix vente", "prix de vente", "price", "vente"]);
    let i_tax = idx(&["tva", "tax"]);
    let i_bc = idx(&["code-barres", "codebarres", "barcode", "ean"]);
    let i_stock = idx(&["stock", "quantité", "quantite", "qty"]);

    let mut out = Vec::new();
    for rec in reader.records() {
        let rec = rec.map_err(|e| CoreError::Import(format!("CSV : {e}")))?;
        let get = |i: Option<usize>| -> Option<String> {
            i.and_then(|i| rec.get(i))
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        };
        let num =
            |i: Option<usize>| -> Option<i64> { get(i).and_then(|s| money::parse_to_minor(&s, 0)) };
        let milli =
            |i: Option<usize>| -> Option<i64> { get(i).and_then(|s| money::parse_qty_milli(&s)) };
        out.push(ProductImportRow {
            sku: get(i_sku),
            name: rec.get(i_name).unwrap_or("").trim().to_string(),
            category: get(i_cat),
            brand: get(i_brand),
            unit_code: get(i_unit),
            cost_price: num(i_cost).unwrap_or(0),
            sale_price: num(i_price).unwrap_or(0),
            tax_bp: num(i_tax).map(|v| v * 100),
            barcode: get(i_bc),
            stock_milli: milli(i_stock).unwrap_or(0),
        });
    }
    Ok(out)
}

/// Analyse un fichier Excel (.xlsx/.xls) via calamine — première feuille.
pub fn parse_products_xlsx(path: &str) -> CoreResult<Vec<ProductImportRow>> {
    use calamine::Reader;
    let book = calamine::open_workbook_auto(path)
        .map_err(|e| CoreError::Import(format!("Excel : {e}")))?;
    let mut book = book;
    let range = book
        .worksheet_range_at(0)
        .ok_or_else(|| CoreError::Import("feuille Excel vide".into()))?
        .map_err(|e| CoreError::Import(format!("Excel : {e}")))?;
    let mut rows_iter = range.rows();
    let header: Vec<String> = rows_iter
        .next()
        .ok_or_else(|| CoreError::Import("Excel : en-têtes manquants".into()))?
        .iter()
        .map(|c| c.to_string().trim().to_lowercase())
        .collect();
    let idx = |names: &[&str]| -> Option<usize> {
        header
            .iter()
            .position(|h| names.iter().any(|n| h.contains(n)))
    };
    let i_sku = idx(&["sku", "référence", "reference", "ref"]);
    let i_name = idx(&["nom", "name", "produit", "product", "désignation"])
        .ok_or_else(|| CoreError::Import("colonne « nom » introuvable".into()))?;
    let i_cat = idx(&["catégorie", "categorie", "category"]);
    let i_brand = idx(&["marque", "brand"]);
    let i_unit = idx(&["unité", "unite", "unit"]);
    let i_cost = idx(&["prix achat", "prix d'achat", "cost", "achat"]);
    let i_price = idx(&["prix vente", "prix de vente", "price", "vente"]);
    let i_tax = idx(&["tva", "tax"]);
    let i_bc = idx(&["code-barres", "codebarres", "barcode", "ean"]);
    let i_stock = idx(&["stock", "quantité", "quantite", "qty"]);

    let cell_num = |c: &calamine::Data| -> Option<i64> {
        match c {
            calamine::Data::Float(f) => Some(*f as i64),
            calamine::Data::Int(i) => Some(*i),
            calamine::Data::String(s) => money::parse_to_minor(s, 0),
            _ => None,
        }
    };
    let cell_milli = |c: &calamine::Data| -> Option<i64> {
        match c {
            calamine::Data::Float(f) => Some((f * 1000.0) as i64),
            calamine::Data::Int(i) => Some(i * 1000),
            calamine::Data::String(s) => money::parse_qty_milli(s),
            _ => None,
        }
    };
    let cell_text = |c: Option<&calamine::Data>| -> Option<String> {
        c.and_then(|c| match c {
            calamine::Data::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            calamine::Data::Float(f) => Some(f.to_string()),
            calamine::Data::Int(i) => Some(i.to_string()),
            _ => None,
        })
    };
    let mut out = Vec::new();
    for row in rows_iter {
        let text = |i: Option<usize>| cell_text(i.and_then(|i| row.get(i)));
        let num =
            |i: Option<usize>| -> Option<i64> { i.and_then(|i| row.get(i)).and_then(cell_num) };
        out.push(ProductImportRow {
            sku: text(i_sku),
            name: row
                .get(i_name)
                .map(|c| c.to_string())
                .unwrap_or_default()
                .trim()
                .to_string(),
            category: text(i_cat),
            brand: text(i_brand),
            unit_code: text(i_unit),
            cost_price: num(i_cost).unwrap_or(0),
            sale_price: num(i_price).unwrap_or(0),
            tax_bp: num(i_tax).map(|v| v * 100),
            barcode: text(i_bc),
            stock_milli: i_stock
                .and_then(|i| row.get(i))
                .and_then(cell_milli)
                .unwrap_or(0),
        });
    }
    Ok(out)
}

/// Export CSV du catalogue (unités mineures converties en décimal).
pub fn export_products_csv(conn: &Connection) -> CoreResult<String> {
    serialize_csv(conn)
}

fn serialize_csv(conn: &Connection) -> CoreResult<String> {
    let products = list_products(conn, "", None, "active", None, 1, 100_000)?;
    let mut writer = csv::WriterBuilder::new().from_writer(Vec::new());
    writer
        .write_record([
            "sku",
            "nom",
            "catégorie",
            "marque",
            "unité",
            "prix_achat",
            "prix_vente",
            "stock",
        ])
        .map_err(|e| CoreError::Import(format!("CSV : {e}")))?;
    for p in &products.items {
        writer
            .write_record([
                p.sku.as_deref().unwrap_or(""),
                p.name.as_str(),
                p.category_name.as_deref().unwrap_or(""),
                p.brand_name.as_deref().unwrap_or(""),
                p.unit_code.as_deref().unwrap_or(""),
                money::format_minor(p.cost_price, 0).as_str(),
                money::format_minor(p.sale_price, 0).as_str(),
                money::qty_milli_to_string(p.stock_qty).as_str(),
            ])
            .map_err(|e| CoreError::Import(format!("CSV : {e}")))?;
    }
    writer
        .flush()
        .map_err(|e| CoreError::Import(format!("CSV : {e}")))?;
    let bytes = writer
        .into_inner()
        .map_err(|e| CoreError::Import(format!("CSV : {e}")))?;
    String::from_utf8(bytes).map_err(|e| CoreError::Import(format!("CSV : encodage : {e}")))
}

/// Recherche POS instantanée : produits actifs par nom/sku/code-barres.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosProduct {
    pub id: String,
    pub variant_id: Option<String>,
    pub name: String,
    pub variant_name: Option<String>,
    pub sku: Option<String>,
    pub barcode: Option<String>,
    pub category_id: Option<String>,
    pub sale_type: String,
    pub unit_code: Option<String>,
    pub price: i64,
    pub tax_bp: i64,
    pub tax_inclusive: bool,
    pub deposit: i64,
    pub stock_qty: i64,
    pub image_path: Option<String>,
    pub track_stock: bool,
    pub pack_size: Option<i64>,
    pub pack_price: Option<i64>,
}

pub fn pos_search(
    conn: &Connection,
    query: &str,
    category_id: Option<&str>,
    warehouse_id: &str,
    limit: i64,
    offset: i64,
) -> CoreResult<Vec<PosProduct>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let mut stmt = conn.prepare(
        "SELECT p.id, p.name, p.sku, p.category_id, p.sale_type, u.code, p.cost_price, p.sale_price,
                p.promo_price, p.promo_starts, p.promo_ends, COALESCE(t.rate_bp,0),
                p.tax_inclusive, p.deposit, COALESCE(sl.quantity,0), p.image_path, p.track_stock, p.pack_size,
                p.pack_price
         FROM products p
         LEFT JOIN units u ON u.id=p.sale_unit_id
         LEFT JOIN tax_rates t ON t.id=p.tax_rate_id
         LEFT JOIN stock_levels sl ON sl.product_id=p.id AND sl.variant_id='' AND sl.warehouse_id=?4
         WHERE p.status='active'
           AND (?2 IS NULL OR p.category_id=?2)
           AND (LOWER(p.name) LIKE ?1 OR LOWER(COALESCE(p.sku,'')) LIKE ?1
                OR p.id IN (SELECT product_id FROM product_barcodes WHERE LOWER(barcode) LIKE ?1))
         ORDER BY p.name, p.id LIMIT ?3 OFFSET ?5",
    )?;
    let mut items: Vec<PosProduct> = stmt
        .query_map(
            rusqlite::params![like, category_id, limit, warehouse_id, offset],
            |r| {
                Ok(PosProduct {
                    id: r.get(0)?,
                    variant_id: None,
                    name: r.get(1)?,
                    variant_name: None,
                    sku: r.get(2)?,
                    barcode: None,
                    category_id: r.get(3)?,
                    sale_type: r.get(4)?,
                    unit_code: r.get(5)?,
                    price: {
                        let sale: i64 = r.get(7)?;
                        let promo: Option<i64> = r.get(8)?;
                        let s: Option<String> = r.get(9)?;
                        let e: Option<String> = r.get(10)?;
                        effective_price(sale, promo, s.as_deref(), e.as_deref(), &util::now_iso())
                    },
                    tax_bp: r.get(11)?,
                    tax_inclusive: r.get::<_, i64>(12)? != 0,
                    deposit: r.get(13)?,
                    stock_qty: r.get(14)?,
                    image_path: r.get(15)?,
                    track_stock: r.get::<_, i64>(16)? != 0,
                    pack_size: r.get(17)?,
                    pack_price: {
                        let sale: i64 = r.get(7)?;
                        let promo: Option<i64> = r.get(8)?;
                        let s: Option<String> = r.get(9)?;
                        let e: Option<String> = r.get(10)?;
                        let pack_size: Option<i64> = r.get(17)?;
                        let pack_price: Option<i64> = r.get(18)?;
                        pack_size.map(|size| {
                            let effective = effective_price(
                                sale,
                                promo,
                                s.as_deref(),
                                e.as_deref(),
                                &util::now_iso(),
                            );
                            if promo.is_some_and(|price| price > 0) && effective != sale {
                                effective.saturating_mul(size)
                            } else {
                                pack_price.unwrap_or_else(|| effective.saturating_mul(size))
                            }
                        })
                    },
                })
            },
        )?
        .filter_map(|x| x.ok())
        .collect();
    // codes-barres exacts récupérés pour l'affichage
    for item in items.iter_mut() {
        let matched_barcode = conn
            .query_row(
                "SELECT barcode FROM product_barcodes
                 WHERE product_id=?1 AND variant_id IS NULL AND LOWER(barcode)=LOWER(?2)
                 LIMIT 1",
                rusqlite::params![item.id, query.trim()],
                |r| r.get::<_, String>(0),
            )
            .ok();
        let barcode = matched_barcode.or_else(|| {
            conn.query_row(
                "SELECT barcode FROM product_barcodes WHERE product_id=?1 AND variant_id IS NULL AND is_primary=1",
                [&item.id],
                |r| r.get::<_, String>(0),
            )
            .ok()
        });
        if let Some(bc) = barcode {
            item.barcode = Some(bc);
        }
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    #[test]
    fn test_category_crud() {
        let conn = open_memory().unwrap();
        let id = save_category(
            &conn,
            &Category {
                id: None,
                parent_id: None,
                code: Some("A".into()),
                name: "Épicerie".into(),
                sort: 1,
                is_active: true,
            },
        )
        .unwrap();
        let sub = save_category(
            &conn,
            &Category {
                id: None,
                parent_id: Some(id.clone()),
                code: None,
                name: "Riz".into(),
                sort: 1,
                is_active: true,
            },
        )
        .unwrap();
        let cats = list_categories(&conn).unwrap();
        assert_eq!(cats.len(), 2);
        assert!(
            delete_category(&conn, &id).is_err(),
            "parent avec enfant : refusé"
        );
        assert!(delete_category(&conn, &sub).is_ok());
        assert!(delete_category(&conn, &id).is_ok());
    }

    #[test]
    fn catalog_form_payloads_deserialize_with_categories_brands_and_variants() {
        let category: Category = serde_json::from_value(serde_json::json!({
            "id": null, "parentId": null, "code": null, "name": "Épicerie", "sort": 0, "isActive": true
        }))
        .unwrap();
        let brand: Brand = serde_json::from_value(serde_json::json!({
            "id": null, "name": "Marque", "isActive": true
        }))
        .unwrap();
        let mut product: ProductInput = serde_json::from_value(serde_json::json!({
            "id": null, "sku": null, "name": "Produit", "description": null, "imagePath": null,
            "categoryId": null, "brandId": null, "unitId": null, "saleUnitId": null,
            "packSize": 6, "packPrice": 900, "saleType": "unit",
            "trackStock": true, "trackLot": false, "trackExpiry": false, "isDrink": false,
            "costPrice": 100, "salePrice": 150, "promoPrice": null, "promoStarts": null, "promoEnds": null,
            "taxRateId": null, "taxInclusive": true, "minStock": 0, "maxStock": 0,
            "defaultWarehouseId": null, "defaultSupplierId": null, "valuationMethod": "cump", "deposit": 0,
            "shelfLifeDays": 30, "barcodes": [],
            "variants": [{
                "id": null, "name": "Variante", "sku": null, "costPrice": 80,
                "salePrice": 150, "promoPrice": null
            }]
        }))
        .unwrap();
        let mut conn = open_memory().unwrap();

        let category_id = save_category(&conn, &category).unwrap();
        save_brand(&conn, &brand).unwrap();
        product.category_id = Some(category_id.clone());
        let product_id = save_product(&mut conn, &product, "test-user").unwrap();
        let created = get_product(&conn, &product_id, None).unwrap();
        let variant_id = created.variants[0].id.clone();
        assert_eq!(created.shelf_life_days, Some(30));
        assert_eq!(created.pack_size, Some(6));
        assert_eq!(created.pack_price, Some(900));
        let pos_product = pos_search(&conn, "Produit", None, "warehouse", 20, 0)
            .unwrap()
            .remove(0);
        assert_eq!(pos_product.price, 150);
        assert_eq!(pos_product.pack_price, Some(900));
        assert!(pos_search(&conn, "Produit", None, "warehouse", 20, 1)
            .unwrap()
            .is_empty());

        product.id = Some(product_id.clone());
        product.variants[0].id = Some(variant_id.clone());
        product.variants[0].cost_price = 70;
        save_product(&mut conn, &product, "test-user").unwrap();

        let updated = get_product(&conn, &product_id, None).unwrap();
        assert_eq!(updated.variants.len(), 1);
        assert_eq!(updated.variants[0].id, variant_id);
        assert_eq!(updated.variants[0].cost_price, 70);
        assert_eq!(updated.shelf_life_days, Some(30));
        let listed = list_products(&conn, "", None, "all", None, 1, 25).unwrap();
        assert_eq!(listed.items[0].shelf_life_days, Some(30));

        let first_warehouse = util::new_id();
        let second_warehouse = util::new_id();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES (?1, 'Premier')",
            [&first_warehouse],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES (?1, 'Second')",
            [&second_warehouse],
        )
        .unwrap();
        for (warehouse_id, quantity) in
            [(&first_warehouse, 1_500_i64), (&second_warehouse, 500_i64)]
        {
            conn.execute(
                "INSERT INTO stock_levels (id, product_id, variant_id, warehouse_id, quantity)
                 VALUES (?1, ?2, '', ?3, ?4)",
                rusqlite::params![util::new_id(), product_id, warehouse_id, quantity],
            )
            .unwrap();
        }
        let overview = categories_overview(&conn, "", 1, 25).unwrap();
        assert_eq!(overview.category_count, 1);
        assert_eq!(overview.reference_count, 1);
        assert_eq!(overview.stock_value, 300);
        assert_eq!(overview.categories.items[0].stock_quantity, 2_000);
        assert_eq!(overview.categories.items[0].product_count, 1);
        assert_eq!(overview.categories.items[0].stock_value, 300);
        assert_eq!(
            categories_overview(&conn, "épicer", 1, 25)
                .unwrap()
                .categories
                .total,
            1
        );
    }

    #[test]
    fn category_overview_paginates_thousands_of_categories() {
        let mut conn = open_memory().unwrap();
        let tx = conn.transaction().unwrap();
        for index in 0..1_001_i64 {
            tx.execute(
                "INSERT INTO categories (id, name, sort, is_active, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 1, 'now', 'now')",
                rusqlite::params![
                    format!("category-{index}"),
                    format!("Category {index:04}"),
                    index
                ],
            )
            .unwrap();
        }
        tx.commit().unwrap();

        let first_page = categories_overview(&conn, "", 1, 25).unwrap();
        let last_page = categories_overview(&conn, "", 41, 25).unwrap();
        assert_eq!(first_page.categories.total, 1_001);
        assert_eq!(first_page.categories.items.len(), 25);
        assert_eq!(last_page.categories.items.len(), 1);
    }

    #[test]
    fn test_product_lifecycle() {
        let mut conn = open_memory().unwrap();
        let wh = util::new_id();
        conn.execute(
            "INSERT INTO warehouses (id, name, is_default) VALUES (?1,'Principal',1)",
            [&wh],
        )
        .unwrap();
        let input = ProductInput {
            id: None,
            sku: Some("RIZ-1".into()),
            name: "Riz 1kg".into(),
            description: None,
            image_path: None,
            category_id: None,
            brand_id: None,
            unit_id: Some("s_u_kg".into()),
            sale_unit_id: Some("s_u_kg".into()),
            pack_size: None,
            pack_price: None,
            sale_type: "weight".into(),
            track_stock: true,
            track_lot: true,
            track_expiry: true,
            is_drink: false,
            cost_price: 2_800_000,
            sale_price: 3_500_000,
            promo_price: None,
            promo_starts: None,
            promo_ends: None,
            tax_rate_id: Some("s_t_tva0".into()),
            tax_inclusive: true,
            min_stock: 5_000,
            max_stock: 0,
            default_warehouse_id: Some(wh.clone()),
            default_supplier_id: None,
            valuation_method: "fifo".into(),
            deposit: 0,
            shelf_life_days: None,
            barcodes: vec![],
            variants: vec![],
        };
        let id = save_product(&mut conn, &input, "user-1").unwrap();
        conn.execute(
            "INSERT INTO product_barcodes (id, product_id, barcode, btype, is_primary) VALUES ('bc-primary', ?1, '6001234000000', 'custom', 1)",
            [&id],
        ).unwrap();
        conn.execute(
            "INSERT INTO product_barcodes (id, product_id, barcode, btype, is_primary) VALUES ('bc-alternate', ?1, 'ALT-RIZ-1', 'custom', 0)",
            [&id],
        ).unwrap();
        let scanned = pos_search(&conn, "ALT-RIZ-1", None, &wh, 60, 0).unwrap();
        assert_eq!(scanned.len(), 1);
        assert_eq!(scanned[0].barcode.as_deref(), Some("ALT-RIZ-1"));

        let p = get_product(&conn, &id, Some(&wh)).unwrap();
        assert_eq!(p.name, "Riz 1kg");
        assert_eq!(p.stock_qty, 0);
        // duplication
        let copy_id = duplicate_product(&mut conn, &id, "user-1").unwrap();
        let copy = get_product(&conn, &copy_id, None).unwrap();
        assert!(copy.name.contains("copie"));
        // suppression impossible avant archive s'il y a des mouvements — ici aucun : ok
        assert!(delete_product(&conn, &copy_id).is_ok());
    }

    #[test]
    fn test_effective_price_promo() {
        let now = "2026-06-15T10:00:00Z";
        assert_eq!(
            effective_price(
                10_000,
                Some(8_000),
                Some("2026-06-01"),
                Some("2026-06-30"),
                now
            ),
            8_000
        );
        assert_eq!(
            effective_price(
                10_000,
                Some(8_000),
                Some("2026-07-01"),
                Some("2026-07-30"),
                now
            ),
            10_000
        );
        assert_eq!(effective_price(10_000, None, None, None, now), 10_000);
    }

    #[test]
    fn test_csv_parse() {
        let csv = "sku,nom,catégorie,prix achat,prix vente,stock\nR1,Riz 1kg,Épicerie,2800,3500,\"12,5\"\n";
        let rows = parse_products_csv(csv).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].name, "Riz 1kg");
        assert_eq!(rows[0].cost_price, 2800);
        assert_eq!(rows[0].stock_milli, 12_500);
    }
}
