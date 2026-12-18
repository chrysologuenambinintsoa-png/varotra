//! Générateur de licences VAROTRA — OUTIL D'ÉDITEUR, jamais distribué aux clients.
//!
//! Sous-commandes :
//!   keygen   --out-dir <dir>
//!       Génère une paire Ed25519 : <dir>/varotra-public.b64 et <dir>/varotra-private.b64
//!       ⚠️ La clé privée ne quitte JAMAIS la machine de l'éditeur.
//!
//!   generate --key <private.b64> --licensee "<nom>" --type perpetual|term|demo
//!            [--days N] [--edition Standard|Pro] [--install-id <id>]
//!            [--cloud-plan standard-2026|pro-2026|multi-2026|lifetime]
//!            --output <fichier> [--format token|file]
//!       token : jeton b64.payload.b64 (à coller dans l'application)
//!       file  : fichier .lic JSON {"payloadB64","signature","payload"}
//!
//! Voir docs/LICENSING.md pour la rotation des clés en production.

use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use rand::distributions::{Distribution, Uniform};
use zeroize::Zeroize;

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn read_key_file(path: &str) -> anyhow_lite::Result<SigningKey> {
    let raw = std::fs::read_to_string(path).map_err(|e| format!("lecture clé : {e}"))?;
    let bytes = b64()
        .decode(raw.trim())
        .map_err(|e| format!("clé base64 invalide : {e}"))?;
    let arr: [u8; 32] = bytes
        .try_into()
        .map_err(|_| "clé privée : 32 octets attendus")?;
    Ok(SigningKey::from_bytes(&arr))
}

/// Mini helper d'erreur sans dépendance externe.
mod anyhow_lite {
    use std::fmt;

    #[derive(Debug)]
    pub struct Error(pub String);

    impl fmt::Display for Error {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            write!(f, "{}", self.0)
        }
    }

    impl std::error::Error for Error {}

    impl<S: AsRef<str>> From<S> for Error {
        fn from(s: S) -> Self {
            Error(s.as_ref().to_string())
        }
    }

    pub type Result<T> = std::result::Result<T, Error>;
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Payload {
    product: String,
    edition: String,
    license_type: String,
    licensee: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    install_id: Option<String>,
    issued_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_at: Option<String>,
    features: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cloud_plan: Option<String>,
}

fn args_map() -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    let argv: Vec<String> = std::env::args().collect();
    let mut i = 1;
    while i < argv.len() {
        let arg = &argv[i];
        if let Some(key) = arg.strip_prefix("--") {
            let value = argv.get(i + 1).cloned().unwrap_or_default();
            map.insert(key.to_string(), value);
            i += 2;
        } else {
            map.insert("subcommand".into(), arg.clone());
            i += 1;
        }
    }
    map
}

fn main() {
    let args = args_map();
    match args.get("subcommand").map(|s| s.as_str()) {
        Some("keygen") => {
            let out_dir = args.get("out-dir").map(|s| s.as_str()).unwrap_or("keys");
            if let Err(e) = keygen(out_dir) {
                eprintln!("Erreur : {e}");
                std::process::exit(1);
            }
        }
        Some("generate") => {
            if let Err(e) = generate(&args) {
                eprintln!("Erreur : {e}");
                std::process::exit(1);
            }
        }
        _ => {
            eprintln!("VAROTRA License Generator (outil éditeur)");
            eprintln!();
            eprintln!("Usage :");
            eprintln!("  varotra-license-generator keygen --out-dir keys");
            eprintln!("  varotra-license-generator generate --key keys/varotra-private.b64 \\");
            eprintln!("        --licensee \"Épicerie XYZ\" --type term --days 365 \\");
            eprintln!("        [--edition Standard] [--install-id <id>] \\");
            eprintln!("        --output license.lic --format file|token|activation");
            eprintln!();
            eprintln!("Types : perpetual (permanente), term (durée limitée, --days), demo (démonstration, --days)");
            std::process::exit(2);
        }
    }
}

fn keygen(out_dir: &str) -> anyhow_lite::Result<()> {
    std::fs::create_dir_all(out_dir).map_err(|e| format!("dossier : {e}"))?;
    let mut secret = [0u8; 32];
    use rand::RngCore;
    rand::rngs::OsRng.fill_bytes(&mut secret);
    let signing = SigningKey::from_bytes(&secret);
    secret.zeroize();
    let priv_path = format!("{out_dir}/varotra-private.b64");
    let pub_path = format!("{out_dir}/varotra-public.b64");
    std::fs::write(&priv_path, b64().encode(signing.to_bytes()))
        .map_err(|e| format!("écriture clé privée : {e}"))?;
    std::fs::write(&pub_path, b64().encode(signing.verifying_key().to_bytes()))
        .map_err(|e| format!("écriture clé publique : {e}"))?;
    #[derive(serde::Serialize)]
    struct Z<'a> {
        key: &'a [u8; 32],
    }
    let _ = Z { key: &[0u8; 32] }; // usage minimal de zeroize-like
    println!("Paire générée :");
    println!("  Clé publique  : {pub_path}");
    println!("  Clé privée    : {priv_path}");
    println!();
    println!("⚠️  INTÉGREZ LA CLÉ PUBLIQUE dans varotra-core/src/lib.rs");
    println!("    (constante LICENSE_PUBLIC_KEY_B64) puis recompilez l'application.");
    println!("⚠️  CONSERVEZ la clé privée hors du dépôt et hors du projet client.");
    Ok(())
}

fn generate(args: &std::collections::HashMap<String, String>) -> anyhow_lite::Result<()> {
    let key_path = args.get("key").ok_or("paramètre --key requis")?;
    let licensee = args
        .get("licensee")
        .filter(|s| !s.is_empty())
        .ok_or("paramètre --licensee requis")?;
    let ltype = args
        .get("type")
        .map(|s| s.as_str())
        .ok_or("paramètre --type requis")?;
    if !["perpetual", "term", "demo"].contains(&ltype) {
        return Err("type : perpetual | term | demo".into());
    }
    let edition = args
        .get("edition")
        .cloned()
        .unwrap_or_else(|| "Standard".into());
    let days: Option<i64> = args.get("days").and_then(|d| d.parse().ok());
    let install_id = args.get("install-id").filter(|s| !s.is_empty()).cloned();
    let cloud_plan = args
        .get("cloud-plan")
        .filter(|plan| !plan.is_empty())
        .cloned();
    let output = args
        .get("output")
        .cloned()
        .unwrap_or_else(|| "license.lic".into());
    let format = args.get("format").cloned().unwrap_or_else(|| "file".into());
    if !["file", "token", "activation"].contains(&format.as_str()) {
        return Err("format : file | token | activation".into());
    }

    if ltype != "perpetual" && days.is_none() {
        return Err("les licences term et demo exigent --days".into());
    }
    if let Some(plan) = &cloud_plan {
        if !["standard-2026", "pro-2026", "multi-2026", "lifetime"].contains(&plan.as_str()) {
            return Err("--cloud-plan : standard-2026 | pro-2026 | multi-2026 | lifetime".into());
        }
        if install_id.is_some() {
            return Err("--cloud-plan ne peut pas être combiné avec --install-id".into());
        }
    }

    let signing = read_key_file(key_path)?;
    let now = chrono::Utc::now();
    let expires_at = days.map(|d| {
        (now + chrono::Duration::days(d))
            .format("%Y-%m-%d")
            .to_string()
    });
    let expires_display = expires_at.clone();
    let payload = Payload {
        product: "VAROTRA".into(),
        edition,
        license_type: ltype.into(),
        licensee: licensee.into(),
        install_id,
        issued_at: now.format("%Y-%m-%d").to_string(),
        expires_at,
        features: vec![
            "pos".into(),
            "inventory".into(),
            "accounting".into(),
            "reports".into(),
        ],
        cloud_plan,
    };
    let payload_bytes =
        serde_json::to_vec_pretty(&payload).map_err(|e| format!("payload : {e}"))?;
    let signature = signing.sign(&payload_bytes);
    let token = format!(
        "{}.{}",
        b64().encode(&payload_bytes),
        b64().encode(signature.to_bytes())
    );

    match format.as_str() {
        "token" => {
            std::fs::write(&output, token).map_err(|e| format!("écriture : {e}"))?;
            println!("Jeton de licence écrit : {output}");
            println!("Collez ce jeton dans VAROTRA → Licences → Activer.");
        }
        "activation" => {
            let activation_code = generate_activation_code();
            let bundle = serde_json::json!({
                "activationCode": activation_code,
                "token": token,
            });
            let pretty =
                serde_json::to_string_pretty(&bundle).map_err(|e| format!("JSON : {e}"))?;
            let final_path = if output.ends_with(".json") {
                output.clone()
            } else {
                format!("{output}.json")
            };
            std::fs::write(&final_path, pretty).map_err(|e| format!("écriture : {e}"))?;
            println!("Clé d'activation : {activation_code}");
            println!("Fichier d'enregistrement éditeur : {final_path}");
            println!("Enregistrez le fichier sur le serveur éditeur avant de transmettre la clé au client.");
        }
        _ => {
            let lic = serde_json::json!({
                "product": "VAROTRA",
                "payloadB64": b64().encode(&payload_bytes),
                "signature": b64().encode(signature.to_bytes()),
                "payload": payload,
            });
            let pretty = serde_json::to_string_pretty(&lic).map_err(|e| format!("JSON : {e}"))?;
            let final_path = if output.ends_with(".lic") {
                output
            } else {
                format!("{output}.lic")
            };
            std::fs::write(&final_path, pretty).map_err(|e| format!("écriture : {e}"))?;
            println!("Fichier de licence écrit : {final_path}");
            println!("Chargez ce fichier dans VAROTRA → Licences → Activer.");
        }
    }
    println!("Bénéficiaire : {licensee}");
    if let Some(d) = days {
        println!(
            "Validité     : {d} jours (jusqu'au {})",
            expires_display.unwrap_or_default()
        );
    } else {
        println!("Validité     : permanente");
    }
    Ok(())
}

fn generate_activation_code() -> String {
    let alphabet = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let distribution = Uniform::from(0..alphabet.len());
    let mut rng = rand::rngs::OsRng;
    let raw: String = (0..16)
        .map(|_| alphabet[distribution.sample(&mut rng)] as char)
        .collect();
    format!(
        "{}-{}-{}-{}",
        &raw[..4],
        &raw[4..8],
        &raw[8..12],
        &raw[12..16]
    )
}

#[cfg(test)]
mod tests {
    use super::generate_activation_code;

    #[test]
    fn activation_code_has_four_groups_of_four_unambiguous_characters() {
        let code = generate_activation_code();
        let groups: Vec<&str> = code.split('-').collect();
        assert_eq!(groups.len(), 4);
        assert!(groups.iter().all(|group| group.len() == 4));
        assert!(code.chars().all(|character| {
            character == '-' || "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(character)
        }));
    }
}
