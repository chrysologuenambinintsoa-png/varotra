//! Stockage de fichiers via Backblaze B2 avec ownership PostgreSQL.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::storage::B2Storage;

const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Serialize, ToSchema)]
pub struct StoredFileDto {
    pub id: String,
    pub file_name: String,
    pub content_type: String,
    pub size_bytes: i64,
}

#[derive(sqlx::FromRow)]
struct StoredFileRow {
    object_key: String,
    b2_file_id: String,
    file_name: String,
    content_type: String,
}

#[utoipa::path(post, path = "/v1/files", tag = "files",
    security(("bearerAuth" = [])),
    responses(
        (status = 201, description = "Fichier stocké", body = StoredFileDto),
        (status = 400, description = "Nom ou type de fichier invalide"),
        (status = 503, description = "Stockage objet non configuré")
    ))]
pub async fn upload(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    bytes: Bytes,
) -> AppResult<(StatusCode, Json<StoredFileDto>)> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::BadRequest(
            "fichier trop volumineux (10 Mo maximum)".to_string(),
        ));
    }
    let owner_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let file_name = headers
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 255)
        .ok_or_else(|| AppError::BadRequest("en-tête x-file-name requis".to_string()))?;
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 255)
        .ok_or_else(|| AppError::BadRequest("Content-Type requis".to_string()))?;
    let storage = B2Storage::from_config(&state.config)
        .ok_or_else(|| AppError::Unavailable("stockage Backblaze B2 non configuré".to_string()))?;
    let id = Uuid::new_v4();
    let extension = file_name
        .rsplit('.')
        .next()
        .filter(|value| {
            value.len() <= 10
                && value
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric())
        })
        .map(str::to_ascii_lowercase);
    let object_key = match extension {
        Some(extension) => format!("{owner_id}/{id}.{extension}"),
        None => format!("{owner_id}/{id}"),
    };
    let file_id = storage.upload(&object_key, content_type, &bytes).await?;
    let insert = sqlx::query(
        "INSERT INTO object_storage_files \
         (id, owner_id, object_key, b2_file_id, file_name, content_type, size_bytes) \
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(owner_id)
    .bind(&object_key)
    .bind(&file_id)
    .bind(file_name)
    .bind(content_type)
    .bind(bytes.len() as i64)
    .execute(&state.pool)
    .await;
    if let Err(error) = insert {
        if let Err(delete_error) = storage.delete(&object_key, &file_id).await {
            tracing::error!(
                ?delete_error,
                "impossible de nettoyer un fichier B2 après erreur SQL"
            );
        }
        return Err(error.into());
    }
    Ok((
        StatusCode::CREATED,
        Json(StoredFileDto {
            id: id.to_string(),
            file_name: file_name.to_string(),
            content_type: content_type.to_string(),
            size_bytes: bytes.len() as i64,
        }),
    ))
}

#[utoipa::path(get, path = "/v1/files/{id}", tag = "files",
    security(("bearerAuth" = [])),
    responses(
        (status = 200, description = "Contenu du fichier"),
        (status = 404, description = "Fichier introuvable")
    ))]
pub async fn download(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Response> {
    let owner_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<StoredFileRow> = sqlx::query_as(
        "SELECT object_key, b2_file_id, file_name, content_type \
         FROM object_storage_files WHERE id = $1 AND owner_id = $2",
    )
    .bind(id)
    .bind(owner_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        return Err(AppError::NotFound("fichier introuvable".to_string()));
    };
    let storage = B2Storage::from_config(&state.config)
        .ok_or_else(|| AppError::Unavailable("stockage Backblaze B2 non configuré".to_string()))?;
    let bytes = storage.download(&row.object_key).await?;
    let safe_name = row.file_name.replace(['"', '\r', '\n'], "_");
    Ok((
        [
            (header::CONTENT_TYPE, row.content_type),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{safe_name}\""),
            ),
            (header::CONTENT_LENGTH, bytes.len().to_string()),
        ],
        bytes,
    )
        .into_response())
}

#[utoipa::path(delete, path = "/v1/files/{id}", tag = "files",
    security(("bearerAuth" = [])),
    responses(
        (status = 204, description = "Fichier supprimé"),
        (status = 404, description = "Fichier introuvable")
    ))]
pub async fn delete(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let owner_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<StoredFileRow> = sqlx::query_as(
        "SELECT object_key, b2_file_id, file_name, content_type \
         FROM object_storage_files WHERE id = $1 AND owner_id = $2",
    )
    .bind(id)
    .bind(owner_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        return Err(AppError::NotFound("fichier introuvable".to_string()));
    };
    let storage = B2Storage::from_config(&state.config)
        .ok_or_else(|| AppError::Unavailable("stockage Backblaze B2 non configuré".to_string()))?;
    storage.delete(&row.object_key, &row.b2_file_id).await?;
    sqlx::query("DELETE FROM object_storage_files WHERE id = $1 AND owner_id = $2")
        .bind(id)
        .bind(owner_id)
        .execute(&state.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
