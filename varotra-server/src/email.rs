//! Livraison transactionnelle via l'API Brevo.

use reqwest::{Client, StatusCode};
use serde::Serialize;

use crate::config::Config;
use crate::error::{AppError, AppResult};

const BREVO_API_URL: &str = "https://api.brevo.com/v3/smtp/email";

#[derive(Clone)]
pub struct BrevoMailer {
    client: Client,
    api_key: String,
    sender_email: String,
    sender_name: String,
}

#[derive(Debug, Serialize)]
struct Sender {
    name: String,
    email: String,
}

#[derive(Debug, Serialize)]
struct Recipient {
    email: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmailPayload {
    sender: Sender,
    to: Vec<Recipient>,
    subject: String,
    html_content: String,
}

impl BrevoMailer {
    pub fn from_config(config: &Config) -> Option<Self> {
        Some(Self {
            client: Client::new(),
            api_key: config.brevo_api_key.clone()?,
            sender_email: config.brevo_sender_email.clone()?,
            sender_name: config.brevo_sender_name.clone(),
        })
    }

    pub async fn send_support_message(
        &self,
        support_email: &str,
        reply_to: &str,
        name: &str,
        subject: &str,
        message: &str,
    ) -> AppResult<()> {
        let payload = EmailPayload {
            sender: Sender {
                name: self.sender_name.clone(),
                email: self.sender_email.clone(),
            },
            to: vec![Recipient {
                email: support_email.to_string(),
            }],
            subject: format!("Contact VAROTRA — {subject}"),
            html_content: format!(
                "<p><strong>Nom :</strong> {}</p><p><strong>Email :</strong> {}</p><p>{}</p>",
                html_escape(name),
                html_escape(reply_to),
                html_escape(message).replace('\n', "<br>")
            ),
        };
        let response = self
            .client
            .post(BREVO_API_URL)
            .header("api-key", &self.api_key)
            .json(&payload)
            .send()
            .await
            .map_err(|error| AppError::Internal(format!("Brevo indisponible : {error}")))?;
        if response.status() == StatusCode::CREATED || response.status().is_success() {
            return Ok(());
        }
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        tracing::error!(%status, "Brevo a refusé l'envoi");
        Err(AppError::Internal(format!(
            "Brevo a refusé l'envoi ({status}) : {body}"
        )))
    }

    pub async fn send_verification_code(
        &self,
        recipient_email: &str,
        code: &str,
        expires_minutes: i64,
    ) -> AppResult<()> {
        let payload = EmailPayload {
            sender: Sender {
                name: self.sender_name.clone(),
                email: self.sender_email.clone(),
            },
            to: vec![Recipient {
                email: recipient_email.to_string(),
            }],
            subject: "Votre code de vérification VAROTRA".to_string(),
            html_content: format!(
                "<p>Votre code de vérification VAROTRA est :</p>\
                 <p style=\"font-size:28px;font-weight:700;letter-spacing:.12em\">{}</p>\
                 <p>Ce code expire dans {} minutes. Ne le partagez avec personne.</p>",
                html_escape(code),
                expires_minutes
            ),
        };
        let response = self
            .client
            .post(BREVO_API_URL)
            .header("api-key", &self.api_key)
            .json(&payload)
            .send()
            .await
            .map_err(|error| AppError::Internal(format!("Brevo indisponible : {error}")))?;
        if response.status() == StatusCode::CREATED || response.status().is_success() {
            return Ok(());
        }
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        tracing::error!(%status, "Brevo a refusé l'envoi du code 2FA");
        Err(AppError::Internal(format!(
            "Brevo a refusé l'envoi ({status}) : {body}"
        )))
    }
}

fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echappe_le_contenu_html() {
        assert_eq!(
            html_escape("<b>Tom & \"Ana\"</b>"),
            "&lt;b&gt;Tom &amp; &quot;Ana&quot;&lt;/b&gt;"
        );
    }
}
