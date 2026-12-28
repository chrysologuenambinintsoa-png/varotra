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
            html_content: render_email(
                "Nouveau message de contact",
                &format!(
                    "<p>Une nouvelle demande a été reçue depuis le portail VAROTRA.</p>\
                     <p><strong>Nom :</strong> {}</p><p><strong>Email :</strong> {}</p>\
                     <p><strong>Message :</strong><br>{}</p>",
                    html_escape(name),
                    html_escape(reply_to),
                    html_escape(message).replace('\n', "<br>")
                ),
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
            html_content: render_otp_email(code, expires_minutes),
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

    pub async fn send_password_reset(
        &self,
        recipient_email: &str,
        reset_link: &str,
    ) -> AppResult<()> {
        let payload = EmailPayload {
            sender: Sender {
                name: self.sender_name.clone(),
                email: self.sender_email.clone(),
            },
            to: vec![Recipient {
                email: recipient_email.to_string(),
            }],
            subject: "Réinitialisation de votre mot de passe VAROTRA".to_string(),
            html_content: render_email(
                "Réinitialisation du mot de passe",
                &format!(
                    "<p style=\"margin:0 0 16px;color:#4B5565;font-size:15px;line-height:1.6;\">Une demande de réinitialisation de votre mot de passe VAROTRA a été reçue.</p>\
                     <p style=\"margin:0 0 22px;color:#4B5565;font-size:15px;line-height:1.6;\">Ce lien expire dans 30 minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail.</p>\
                     <table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" align=\"center\"><tr><td style=\"background:#EA580C;border-radius:10px;\"><a href=\"{}\" style=\"display:inline-block;padding:12px 22px;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;\">Réinitialiser mon mot de passe</a></td></tr></table>",
                    html_escape(reset_link)
                ),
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
        if response.status().is_success() {
            return Ok(());
        }
        let status = response.status();
        Err(AppError::Internal(format!(
            "Brevo a refusé l'envoi de la réinitialisation ({status})"
        )))
    }

    pub async fn send_password_change_confirmation(
        &self,
        recipient_email: &str,
        confirmation_link: &str,
    ) -> AppResult<()> {
        let payload = EmailPayload {
            sender: Sender {
                name: self.sender_name.clone(),
                email: self.sender_email.clone(),
            },
            to: vec![Recipient {
                email: recipient_email.to_string(),
            }],
            subject: "Confirmation du changement de mot de passe VAROTRA".to_string(),
            html_content: render_email(
                "Confirmez votre changement de mot de passe",
                &format!(
                    "<p style=\"margin:0 0 16px;color:#4B5565;font-size:15px;line-height:1.6;\">Une demande de changement de mot de passe a été initiée depuis votre compte VAROTRA.</p>\
                     <p style=\"margin:0 0 22px;color:#4B5565;font-size:15px;line-height:1.6;\">Confirmez cette demande avec le lien ci-dessous. Il expire dans 30 minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail.</p>\
                     <table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" align=\"center\"><tr><td style=\"background:#EA580C;border-radius:10px;\"><a href=\"{}\" style=\"display:inline-block;padding:12px 22px;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;\">Confirmer le changement</a></td></tr></table>",
                    html_escape(confirmation_link)
                ),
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
        if response.status().is_success() {
            return Ok(());
        }
        let status = response.status();
        Err(AppError::Internal(format!(
            "Brevo a refusé l'envoi de la confirmation ({status})"
        )))
    }

    pub async fn send_license_request_confirmation(
        &self,
        recipient_email: &str,
        request_reference: &str,
        plan_name: &str,
    ) -> AppResult<()> {
        self.send_portal_email(
            recipient_email,
            &format!("Demande de licence VAROTRA — {request_reference}"),
            &format!(
                "<p>Nous avons reçu votre demande de licence VAROTRA.</p>\
                 <p><strong>Référence :</strong> {}</p>\
                 <p><strong>Offre :</strong> {}</p>\
                 <p>Vous pouvez suivre son état dans votre espace sur \
                 <a href=\"https://varotra.site\">varotra.site</a>.</p>",
                html_escape(request_reference),
                html_escape(plan_name)
            ),
        )
        .await
    }

    pub async fn send_license_request_decision(
        &self,
        recipient_email: &str,
        request_reference: &str,
        approved: bool,
        note: &str,
    ) -> AppResult<()> {
        let (subject, state, detail) = if approved {
            (
                "Votre demande de licence VAROTRA est acceptée",
                "acceptée",
                "Votre licence signée est disponible à tout moment dans votre espace client.",
            )
        } else {
            (
                "Mise à jour de votre demande de licence VAROTRA",
                "refusée",
                "Consultez votre espace client pour voir les informations complémentaires.",
            )
        };
        self.send_portal_email(
            recipient_email,
            subject,
            &format!(
                "<p>Votre demande <strong>{}</strong> a été {}.</p>\
                 <p>{}</p><p>{}</p>\
                 <p><a href=\"https://varotra.site\">Ouvrir mon espace VAROTRA</a></p>",
                html_escape(request_reference),
                state,
                detail,
                html_escape(note)
            ),
        )
        .await
    }

    pub async fn send_portal_email(
        &self,
        recipient_email: &str,
        subject: &str,
        html_content: &str,
    ) -> AppResult<()> {
        let payload = EmailPayload {
            sender: Sender {
                name: self.sender_name.clone(),
                email: self.sender_email.clone(),
            },
            to: vec![Recipient {
                email: recipient_email.to_string(),
            }],
            subject: subject.to_string(),
            html_content: if html_content.contains("<!doctype") || html_content.contains("<html") {
                html_content.to_string()
            } else {
                render_email(subject, html_content)
            },
        };
        let response = self
            .client
            .post(BREVO_API_URL)
            .header("api-key", &self.api_key)
            .json(&payload)
            .send()
            .await
            .map_err(|error| AppError::Internal(format!("Brevo indisponible : {error}")))?;
        if response.status().is_success() {
            return Ok(());
        }
        let status = response.status();
        tracing::error!(%status, "Brevo a refusé l'envoi d'un message portail");
        Err(AppError::Internal(format!(
            "Brevo a refusé l'envoi ({status})"
        )))
    }
}

pub fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn otp_cells(code: &str) -> String {
    code.chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .enumerate()
        .map(|(index, character)| format!(
            "<td width=\"52\" height=\"58\" align=\"center\" valign=\"middle\" class=\"otp-cell\" style=\"width:52px;height:58px;background:#F7F9FC;border:1px solid #D8DEE8;border-radius:10px;font-family:Arial,Helvetica,sans-serif;font-size:24px;font-weight:700;color:#0B1F3A;animation:otpIn .45s ease-out {}s both;\">{}</td>",
            index as f32 * 0.07,
            html_escape(&character.to_string())
        ))
        .collect::<Vec<_>>()
        .join("<td width=\"5\" style=\"width:5px;font-size:1px;\">&nbsp;</td>")
}

fn render_otp_email(code: &str, expires_minutes: i64) -> String {
    let cells = otp_cells(code);
    render_email(
        "Votre code de vérification",
        &format!(
            "<p style=\"margin:0 0 12px;color:#4B5565;font-size:15px;line-height:1.6;\">Saisissez le code suivant pour confirmer votre connexion à VAROTRA.</p>\
             <table role=\"presentation\" align=\"center\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:24px auto;\"><tr>{}</tr></table>\
             <p style=\"margin:18px 0 0;color:#64748B;font-size:13px;line-height:1.5;text-align:center;\"><strong>Valide pendant {} minutes.</strong><br>Ne partagez jamais ce code.</p>",
            cells,
            expires_minutes
        ),
    )
}

fn render_email(title: &str, content: &str) -> String {
    format!(
        "<!doctype html>\
         <html lang=\"fr\">\
        <head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>@keyframes otpIn{{from{{opacity:0;transform:translateY(5px)}}to{{opacity:1;transform:translateY(0)}}}}.otp-cell{{animation:otpIn .45s ease-out both}}</style></head>\
         <body style=\"margin:0;padding:0;background:#FFFFFF;font-family:Arial,Helvetica,sans-serif;color:#1F2937;\">\
         <table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"width:100%;background:#FFFFFF;\"><tr><td align=\"center\" style=\"padding:32px 16px;\">\
         <table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"width:600px;max-width:100%;background:#F0F3F8;border-radius:18px;border:1px solid #E3E7EF;overflow:hidden;\">\
         <tr><td style=\"padding:28px 32px 22px;border-bottom:1px solid #DDE3EC;background:#FFFFFF;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr><td style=\"font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:700;color:#0B1F3A;\">VAROTRA</td><td align=\"right\"><span style=\"display:inline-block;width:10px;height:10px;background:#EA580C;border-radius:3px;\"></span></td></tr></table></td></tr>\
         <tr><td style=\"padding:34px 32px 36px;background:#F0F3F8;\"><h1 style=\"margin:0 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:26px;line-height:34px;color:#0B1F3A;\">{}</h1>\
         <div style=\"font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.65;color:#334155;\">{}</div></td></tr>\
         <tr><td style=\"padding:20px 32px;background:#FFFFFF;border-top:1px solid #DDE3EC;\"><p style=\"margin:0;color:#64748B;font-size:12px;line-height:1.5;text-align:center;\">VAROTRA · Ce message est transactionnel.<br>Ne communiquez jamais vos codes ou informations confidentielles.</p></td></tr>\
         </table></td></tr></table></body></html>",
        html_escape(title),
        content
    )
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

    #[test]
    fn template_otp_contient_neuf_cases() {
        let html = render_otp_email("ABC234DEF", 5);
        assert_eq!(html.matches("height=\"58\"").count(), 9);
        assert!(html.contains("Valide pendant 5 minutes."));
    }

    #[test]
    fn template_portail_est_responsive() {
        let html = render_email("Titre", "<p>Contenu</p>");
        assert!(html.contains("width=\"600\""));
        assert!(html.contains("name=\"viewport\""));
    }
}
