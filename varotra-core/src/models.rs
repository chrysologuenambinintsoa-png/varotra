//! Modèles communs partagés entre services (sérialisation camelCase pour l'UI).

use serde::{Deserialize, Serialize};

pub fn map_serde_err(e: serde_json::Error) -> crate::errors::CoreError {
    crate::errors::CoreError::Invalid(format!("JSON : {e}"))
}

/// Informations du magasin (affichées partout dans l'UI).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreInfo {
    pub id: String,
    pub name: String,
    pub legal_name: Option<String>,
    pub shop_type: String,
    pub address: Option<String>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub logo_path: Option<String>,
    pub nif: Option<String>,
    pub stat: Option<String>,
    pub rcs: Option<String>,
    pub other_legal: Option<String>,
    pub main_currency: String,
    pub timezone: String,
    pub date_format: String,
    pub number_format: String,
}

/// Assistant de première configuration — 5 étapes envoyées ensemble.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupPayload {
    pub owner: OwnerInput,
    pub shop: ShopInput,
    pub config: ConfigInput,
    pub admin: AdminInput,
    pub commerce: CommerceInput,
    pub load_demo: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerInput {
    pub full_name: String,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub email: Option<String>,
    pub identifier: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShopInput {
    pub name: String,
    pub logo_path: Option<String>,
    pub shop_type: String,
    pub address: Option<String>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub nif: Option<String>,
    pub stat: Option<String>,
    pub rcs: Option<String>,
    pub other_legal: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInput {
    pub main_currency: String,
    pub secondary_currencies: Vec<CurrencyInput>,
    pub language: String,
    pub timezone: String,
    pub date_format: String,
    pub number_format: String,
    pub tax_rates: Vec<TaxInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrencyInput {
    pub code: String,
    pub name: String,
    pub symbol: String,
    pub decimals: i64,
    pub rate_to_main_scaled: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxInput {
    pub name: String,
    pub rate_bp: i64,
    pub is_default: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminInput {
    pub username: String,
    pub full_name: String,
    pub password: String,
    pub pin: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceInput {
    pub manage_weight: bool,
    pub manage_volume: bool,
    pub manage_lots: bool,
    pub manage_expiry: bool,
    pub manage_drinks: bool,
    pub manage_variants: bool,
    pub ticket_format: String,
}

/// Réponse de la configuration initiale : compte admin créé + code de récupération unique.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupResult {
    pub store_id: String,
    pub admin_user_id: String,
    pub recovery_code: Option<String>,
}

/// État du démarrage : configuration, licence, intégrité.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootStatus {
    pub setup_done: bool,
    pub has_users: bool,
    pub license_status: crate::licensing::LicenseStatus,
    pub integrity: String,
    pub app_version: String,
    pub db_version: String,
}

/// Pagination générique pour les tableaux.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

impl<T> Page<T> {
    pub fn new(items: Vec<T>, total: i64, page: i64, page_size: i64) -> Self {
        Self {
            items,
            total,
            page,
            page_size,
        }
    }
}

/// Utilisateur affiché dans l'interface.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserView {
    pub id: String,
    pub username: String,
    pub full_name: String,
    pub is_active: bool,
    pub roles: Vec<RoleView>,
    pub last_login_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleView {
    pub id: String,
    pub code: String,
    pub name: String,
    pub permissions: Vec<String>,
}

/// Élément de ligne comptable en entrée de génération.
#[derive(Debug, Clone)]
pub struct EntryLine {
    pub account_code: String,
    pub debit: i64,
    pub credit: i64,
    pub label: String,
}
