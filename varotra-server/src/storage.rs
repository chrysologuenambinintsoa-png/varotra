//! Stockage objet Backblaze B2 via son API native.

use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};

use crate::config::Config;
use crate::error::{AppError, AppResult};

const B2_AUTHORIZE_URL: &str = "https://api.backblazeb2.com/b2api/v2/b2_authorize_account";

#[derive(Clone)]
pub struct B2Storage {
    client: Client,
    key_id: String,
    application_key: String,
    bucket_id: String,
    bucket_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Authorization {
    authorization_token: String,
    api_url: String,
    download_url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadUrl {
    upload_url: String,
    authorization_token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadResponse {
    file_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteRequest {
    file_name: String,
    file_id: String,
}

impl B2Storage {
    pub fn from_config(config: &Config) -> Option<Self> {
        Some(Self {
            client: Client::new(),
            key_id: config.b2_key_id.clone()?,
            application_key: config.b2_application_key.clone()?,
            bucket_id: config.b2_bucket_id.clone()?,
            bucket_name: config.b2_bucket_name.clone()?,
        })
    }

    pub async fn upload(
        &self,
        object_key: &str,
        content_type: &str,
        bytes: &[u8],
    ) -> AppResult<String> {
        let authorization = self.authorize().await?;
        let upload_url = self.get_upload_url(&authorization).await?;
        let sha1 = hex::encode(Sha1::digest(bytes));
        let response = self
            .client
            .post(upload_url.upload_url)
            .header("Authorization", upload_url.authorization_token)
            .header("X-Bz-File-Name", object_key)
            .header("Content-Type", content_type)
            .header("X-Bz-Content-Sha1", sha1)
            .body(bytes.to_vec())
            .send()
            .await
            .map_err(|error| {
                AppError::Internal(format!("Backblaze B2 upload impossible : {error}"))
            })?;
        if !response.status().is_success() {
            return Err(self.b2_error("upload", response).await);
        }
        Ok(response
            .json::<UploadResponse>()
            .await
            .map_err(|error| {
                AppError::Internal(format!("réponse Backblaze B2 invalide : {error}"))
            })?
            .file_id)
    }

    pub async fn download(&self, object_key: &str) -> AppResult<Vec<u8>> {
        let authorization = self.authorize().await?;
        let response = self
            .client
            .get(format!(
                "{}/file/{}/{}",
                authorization.download_url.trim_end_matches('/'),
                self.bucket_name,
                object_key
            ))
            .header("Authorization", authorization.authorization_token)
            .send()
            .await
            .map_err(|error| {
                AppError::Internal(format!("Backblaze B2 téléchargement impossible : {error}"))
            })?;
        if !response.status().is_success() {
            return Err(self.b2_error("téléchargement", response).await);
        }
        response
            .bytes()
            .await
            .map(|bytes| bytes.to_vec())
            .map_err(|error| AppError::Internal(format!("réponse Backblaze B2 invalide : {error}")))
    }

    pub async fn delete(&self, object_key: &str, file_id: &str) -> AppResult<()> {
        let authorization = self.authorize().await?;
        let response = self
            .client
            .post(format!(
                "{}/b2api/v2/b2_delete_file_version",
                authorization.api_url.trim_end_matches('/')
            ))
            .header("Authorization", authorization.authorization_token)
            .json(&DeleteRequest {
                file_name: object_key.to_string(),
                file_id: file_id.to_string(),
            })
            .send()
            .await
            .map_err(|error| {
                AppError::Internal(format!("Backblaze B2 suppression impossible : {error}"))
            })?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(self.b2_error("suppression", response).await)
        }
    }

    async fn authorize(&self) -> AppResult<Authorization> {
        let response = self
            .client
            .post(B2_AUTHORIZE_URL)
            .basic_auth(&self.key_id, Some(&self.application_key))
            .send()
            .await
            .map_err(|error| AppError::Internal(format!("Backblaze B2 indisponible : {error}")))?;
        if !response.status().is_success() {
            return Err(self.b2_error("authentification", response).await);
        }
        response
            .json()
            .await
            .map_err(|error| AppError::Internal(format!("réponse Backblaze B2 invalide : {error}")))
    }

    async fn get_upload_url(&self, authorization: &Authorization) -> AppResult<UploadUrl> {
        let response = self
            .client
            .post(format!(
                "{}/b2api/v2/b2_get_upload_url",
                authorization.api_url.trim_end_matches('/')
            ))
            .header("Authorization", &authorization.authorization_token)
            .json(&serde_json::json!({ "bucketId": self.bucket_id }))
            .send()
            .await
            .map_err(|error| {
                AppError::Internal(format!("Backblaze B2 upload indisponible : {error}"))
            })?;
        if !response.status().is_success() {
            return Err(self.b2_error("préparation upload", response).await);
        }
        response
            .json()
            .await
            .map_err(|error| AppError::Internal(format!("réponse Backblaze B2 invalide : {error}")))
    }

    async fn b2_error(&self, operation: &str, response: reqwest::Response) -> AppError {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        tracing::error!(%status, operation, "Backblaze B2 a refusé une opération");
        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            AppError::Internal(format!("Backblaze B2 {operation} refusée"))
        } else {
            AppError::Internal(format!(
                "Backblaze B2 {operation} échouée ({status}) : {body}"
            ))
        }
    }
}
