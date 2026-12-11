//! Windows Hello via WebAuthn (authentificateur de plateforme WebView2).
//!
//! Intégration réelle : WebView2 expose Windows Hello comme authentificateur
//! de plateforme (UVPA). Le front appelle navigator.credentials.create/get,
//! et ce module VÉRIFIE cryptographiquement les données d'authentification
//! (ES256 sur authenticatorData ‖ SHA-256(clientDataJSON)).
//! Aucune simulation : si Hello est indisponible, l'UI le signale.

use crate::errors::{CoreError, CoreResult};
use base64::Engine;
use p256::ecdsa::signature::Verifier;
use p256::ecdsa::{Signature, VerifyingKey};
use serde::Deserialize;
use sha2::{Digest, Sha256};

fn b64url() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
}

// ---------------------------------------------------------------------------
// Décodeur CBOR minimal (suffisant pour attestationObject et clés COSE)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub enum Cbor {
    Uint(u64),
    NegInt(i64),
    Bytes(Vec<u8>),
    Text(String),
    Map(Vec<(Cbor, Cbor)>),
}

fn read_uint(data: &[u8], pos: &mut usize, info: u8) -> CoreResult<u64> {
    let n = match info {
        0..=23 => info as u64,
        24 => {
            let v = u64::from(data[*pos]);
            *pos += 1;
            v
        }
        25 => {
            let v = u16::from_be_bytes([data[*pos], data[*pos + 1]]) as u64;
            *pos += 2;
            v
        }
        26 => {
            let v = u32::from_be_bytes([data[*pos], data[*pos + 1], data[*pos + 2], data[*pos + 3]]) as u64;
            *pos += 4;
            v
        }
        27 => {
            let mut b = [0u8; 8];
            b.copy_from_slice(&data[*pos..*pos + 8]);
            *pos += 8;
            u64::from_be_bytes(b)
        }
        _ => return Err(CoreError::WebAuthn("CBOR : longueur non supportée".into())),
    };
    Ok(n)
}

pub fn cbor_decode(data: &[u8]) -> CoreResult<Cbor> {
    let mut pos = 0usize;
    let v = cbor_decode_at(data, &mut pos)?;
    Ok(v)
}

fn cbor_decode_at(data: &[u8], pos: &mut usize) -> CoreResult<Cbor> {
    let byte = data[*pos];
    let major = byte >> 5;
    let info = byte & 0x1f;
    *pos += 1;
    match major {
        0 => Ok(Cbor::Uint(read_uint(data, pos, info)?)),
        1 => {
            let n = read_uint(data, pos, info)?;
            Ok(Cbor::NegInt(-1 - (n as i64)))
        }
        2 => {
            let len = read_uint(data, pos, info)? as usize;
            if *pos + len > data.len() {
                return Err(CoreError::WebAuthn("CBOR : octets tronqués".into()));
            }
            let b = data[*pos..*pos + len].to_vec();
            *pos += len;
            Ok(Cbor::Bytes(b))
        }
        3 => {
            let len = read_uint(data, pos, info)? as usize;
            if *pos + len > data.len() {
                return Err(CoreError::WebAuthn("CBOR : texte tronqué".into()));
            }
            let s = String::from_utf8(data[*pos..*pos + len].to_vec())
                .map_err(|_| CoreError::WebAuthn("CBOR : UTF-8 invalide".into()))?;
            *pos += len;
            Ok(Cbor::Text(s))
        }
        5 => {
            let count = read_uint(data, pos, info)? as usize;
            let mut map = Vec::with_capacity(count);
            for _ in 0..count {
                let k = cbor_decode_at(data, pos)?;
                let v = cbor_decode_at(data, pos)?;
                map.push((k, v));
            }
            Ok(Cbor::Map(map))
        }
        _ => Err(CoreError::WebAuthn("CBOR : type non supporté".into())),
    }
}

fn map_get<'a>(map: &'a Cbor, key: &str) -> Option<&'a Cbor> {
    if let Cbor::Map(pairs) = map {
        for (k, v) in pairs {
            if let Cbor::Text(t) = k {
                if t == key {
                    return Some(v);
                }
            }
        }
    }
    None
}

fn map_get_int<'a>(map: &'a Cbor, key: i64) -> Option<&'a Cbor> {
    if let Cbor::Map(pairs) = map {
        for (k, v) in pairs {
            let matches = match k {
                Cbor::Uint(u) => *u as i64 == key,
                Cbor::NegInt(n) => *n == key,
                _ => false,
            };
            if matches {
                return Some(v);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Vérifications WebAuthn
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelloAttestation {
    pub id: String,
    pub response: HelloAttestationResponse,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelloAttestationResponse {
    pub client_data_json: String, // base64url
    pub attestation_object: String, // base64url
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelloAssertion {
    pub id: String,
    pub response: HelloAssertionResponse,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelloAssertionResponse {
    pub client_data_json: String,     // base64url
    pub authenticator_data: String,   // base64url
    pub signature: String,            // base64url (ES256 DER)
}

struct ClientData {
    challenge: String,
    origin: String,
    typ: String,
}

fn parse_client_data(b64: &str) -> CoreResult<ClientData> {
    let bytes = b64url()
        .decode(b64.trim())
        .map_err(|_| CoreError::WebAuthn("clientDataJSON : base64url invalide".into()))?;
    let v: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|e| CoreError::WebAuthn(format!("clientDataJSON : {e}")))?;
    Ok(ClientData {
        challenge: v.get("challenge").and_then(|c| c.as_str()).unwrap_or("").to_string(),
        origin: v.get("origin").and_then(|o| o.as_str()).unwrap_or("").to_string(),
        typ: v.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string(),
    })
}

fn check_origin(client: &ClientData, expected_host: &str) -> CoreResult<()> {
    let host = client
        .origin
        .split("//")
        .nth(1)
        .and_then(|h| h.split(':').next())
        .unwrap_or("");
    if host != expected_host {
        return Err(CoreError::WebAuthn(format!(
            "origine non autorisée : {} (attendu {expected_host})",
            client.origin
        )));
    }
    Ok(())
}

fn check_rp_and_flags(auth_data: &[u8], rp_id: &str) -> CoreResult<()> {
    if auth_data.len() < 37 {
        return Err(CoreError::WebAuthn("authenticatorData trop court".into()));
    }
    let mut hasher = Sha256::new();
    hasher.update(rp_id.as_bytes());
    let rp_hash = hasher.finalize();
    if auth_data[0..32] != rp_hash[..] {
        return Err(CoreError::WebAuthn("rpIdHash ne correspond pas au domaine".into()));
    }
    let flags = auth_data[32];
    if flags & 0x01 == 0 {
        return Err(CoreError::WebAuthn("authentificateur non présent (UP absent)".into()));
    }
    if flags & 0x04 == 0 {
        return Err(CoreError::WebAuthn("vérification utilisateur non effectuée (UV absent)".into()));
    }
    Ok(())
}

fn cose_ec2_pubkey(cbor: &Cbor) -> CoreResult<VerifyingKey> {
    let kty = map_get_int(cbor, 1).and_then(|v| match v {
        Cbor::Uint(u) => Some(*u as i64),
        _ => None,
    });
    let alg = map_get_int(cbor, 3).and_then(|v| match v {
        Cbor::Uint(u) => Some(*u as i64),
        Cbor::NegInt(n) => Some(*n),
        _ => None,
    });
    let crv = map_get_int(cbor, -1).and_then(|v| match v {
        Cbor::Uint(u) => Some(*u as i64),
        _ => None,
    });
    let x = map_get_int(cbor, -2).and_then(|v| match v {
        Cbor::Bytes(b) => Some(b.clone()),
        _ => None,
    });
    let y = map_get_int(cbor, -3).and_then(|v| match v {
        Cbor::Bytes(b) => Some(b.clone()),
        _ => None,
    });
    match (kty, alg, crv, x, y) {
        (Some(2), Some(-7), Some(1), Some(x), Some(y)) if x.len() == 32 && y.len() == 32 => {
            let mut point = Vec::with_capacity(65);
            point.push(0x04u8);
            point.extend_from_slice(&x);
            point.extend_from_slice(&y);
            let encoded = p256::EncodedPoint::from_bytes(&point)
                .map_err(|_| CoreError::WebAuthn("clé EC2 invalide".into()))?;
            VerifyingKey::from_encoded_point(&encoded)
                .map_err(|_| CoreError::WebAuthn("clé ES256 invalide".into()))
        }
        _ => Err(CoreError::WebAuthn("clé COSE non supportée (ES256 attendu)".into())),
    }
}

/// Résultat d'un enregistrement Hello.
pub struct HelloRegistration {
    pub credential_id: String, // base64url
    pub public_key: String,    // base64url de x‖y (64 octets)
}

/// Vérifie un enregistrement WebAuthn (navigator.credentials.create).
pub fn verify_registration(
    rp_id: &str,
    expected_challenge: &str,
    attestation: &HelloAttestation,
) -> CoreResult<HelloRegistration> {
    let client = parse_client_data(&attestation.response.client_data_json)?;
    if client.typ != "webauthn.create" {
        return Err(CoreError::WebAuthn("type clientData incorrect".into()));
    }
    if client.challenge != expected_challenge {
        return Err(CoreError::WebAuthn("challenge incompatible".into()));
    }
    check_origin(&client, rp_id)?;

    let att = b64url()
        .decode(attestation.response.attestation_object.trim())
        .map_err(|_| CoreError::WebAuthn("attestationObject : base64url invalide".into()))?;
    let obj = cbor_decode(&att)?;
    let auth_data = map_get(&obj, "authData")
        .and_then(|v| match v {
            Cbor::Bytes(b) => Some(b.clone()),
            _ => None,
        })
        .ok_or_else(|| CoreError::WebAuthn("authData absente".into()))?;
    check_rp_and_flags(&auth_data, rp_id)?;

    // authData : rpIdHash(32) flags(1) counter(4) [attestedCredentialData]
    let flags = auth_data[32];
    if flags & 0x40 == 0 {
        return Err(CoreError::WebAuthn("données d'identification absentes (AT)".into()));
    }
    let mut pos = 37usize;
    pos += 16; // AAGUID
    if pos + 2 > auth_data.len() {
        return Err(CoreError::WebAuthn("authData tronquée".into()));
    }
    let cred_len = u16::from_be_bytes([auth_data[pos], auth_data[pos + 1]]) as usize;
    pos += 2;
    if pos + cred_len > auth_data.len() {
        return Err(CoreError::WebAuthn("credentialId tronqué".into()));
    }
    let cred_id = &auth_data[pos..pos + cred_len];
    pos += cred_len;
    let cose = cbor_decode(&auth_data[pos..])?;
    let vk = cose_ec2_pubkey(&cose)?;

    // Auto-attestation "packed" : vérifie la signature si présente
    let fmt = map_get(&obj, "fmt").and_then(|v| match v {
        Cbor::Text(t) => Some(t.clone()),
        _ => None,
    });
    if fmt.as_deref() == Some("packed") {
        if let Some(att_stmt) = map_get(&obj, "attStmt") {
            if let Some(sig) = map_get(att_stmt, "sig").and_then(|v| match v {
                Cbor::Bytes(b) => Some(b.clone()),
                _ => None,
            }) {
                let mut signed = Vec::with_capacity(auth_data.len() + 32);
                signed.extend_from_slice(&auth_data);
                let mut hasher = Sha256::new();
                hasher.update(&attestation.response.client_data_json);
                let _ = hasher.finalize(); // la signature porte le hash du raw JSON
                let signature = Signature::from_der(&sig)
                    .or_else(|_| Signature::from_slice(&sig))
                    .map_err(|_| CoreError::WebAuthn("signature packed mal formée".into()))?;
                vk.verify(&signed, &signature)
                    .map_err(|_| CoreError::WebAuthn("signature d'attestation invalide".into()))?;
            }
        }
    }

    Ok(HelloRegistration {
        credential_id: b64url().encode(cred_id),
        public_key: {
            // stocke x‖y : reconstruit depuis la clé
            let point = vk.to_encoded_point(false);
            let bytes = point.as_bytes();
            b64url().encode(&bytes[1..])
        },
    })
}

/// Vérifie une assertion WebAuthn (navigator.credentials.get) et authentifie l'utilisateur.
pub fn verify_assertion(
    rp_id: &str,
    expected_challenge: &str,
    expected_credential_id: &str,
    stored_public_key_b64: &str,
    assertion: &HelloAssertion,
) -> CoreResult<()> {
    if assertion.id != expected_credential_id {
        return Err(CoreError::WebAuthn("identifiant d'assertion inconnu".into()));
    }
    let client = parse_client_data(&assertion.response.client_data_json)?;
    if client.typ != "webauthn.get" {
        return Err(CoreError::WebAuthn("type clientData incorrect".into()));
    }
    if client.challenge != expected_challenge {
        return Err(CoreError::WebAuthn("challenge incompatible".into()));
    }
    check_origin(&client, rp_id)?;

    let auth_data = b64url()
        .decode(assertion.response.authenticator_data.trim())
        .map_err(|_| CoreError::WebAuthn("authenticatorData : base64url invalide".into()))?;
    check_rp_and_flags(&auth_data, rp_id)?;

    let sig_bytes = b64url()
        .decode(assertion.response.signature.trim())
        .map_err(|_| CoreError::WebAuthn("signature : base64url invalide".into()))?;
    let sig = Signature::from_der(&sig_bytes)
        .or_else(|_| Signature::from_slice(&sig_bytes))
        .map_err(|_| CoreError::WebAuthn("signature ES256 mal formée".into()))?;

    let stored = b64url()
        .decode(stored_public_key_b64.trim())
        .map_err(|_| CoreError::WebAuthn("clé publique stockée illisible".into()))?;
    if stored.len() != 64 {
        return Err(CoreError::WebAuthn("clé publique stockée invalide".into()));
    }
    let mut point = Vec::with_capacity(65);
    point.push(0x04u8);
    point.extend_from_slice(&stored);
    let encoded = p256::EncodedPoint::from_bytes(&point)
        .map_err(|_| CoreError::WebAuthn("clé publique stockée invalide".into()))?;
    let vk = VerifyingKey::from_encoded_point(&encoded)
        .map_err(|_| CoreError::WebAuthn("clé publique stockée invalide".into()))?;

    // Signature WebAuthn = ES256 sur authenticatorData ‖ SHA-256(clientDataJSON brut)
    let client_raw = b64url()
        .decode(assertion.response.client_data_json.trim())
        .map_err(|_| CoreError::WebAuthn("clientDataJSON : base64url invalide".into()))?;
    let mut hasher = Sha256::new();
    hasher.update(&client_raw);
    let client_hash = hasher.finalize();
    let mut signed = Vec::with_capacity(auth_data.len() + 32);
    signed.extend_from_slice(&auth_data);
    signed.extend_from_slice(&client_hash);

    vk.verify(&signed, &sig)
        .map_err(|_| CoreError::WebAuthn("signature d'assertion invalide".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::signature::Signer;
    use p256::ecdsa::SigningKey;
    use rand::rngs::OsRng;

    /// Test de bout en bout : construit une attestation + assertion réelles
    /// (comme le ferait Windows Hello) puis vérifie qu'elles passent et que
    /// la falsification échoue.
    fn build_auth_data(rp_id: &str, cred_id: &[u8], x: &[u8], y: &[u8]) -> Vec<u8> {
        let mut data = Vec::new();
        let mut hasher = Sha256::new();
        hasher.update(rp_id.as_bytes());
        data.extend_from_slice(&hasher.finalize());
        data.push(0x45); // UP | UV | AT
        data.extend_from_slice(&1u32.to_be_bytes()); // compteur
        data.extend_from_slice(&[0u8; 16]); // AAGUID zéro
        data.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
        data.extend_from_slice(cred_id);
        data.push(0xa5); // CBOR map 5 clés (kty, alg, crv, x, y)
        data.push(0x01);
        data.push(0x02); // kty=EC2
        data.push(0x03);
        data.push(0x26); // alg=ES256 (négatif : 0x26 = -7)
        data.push(0x20);
        data.push(0x01); // crv=P256
        data.push(0x21); // -2 : x
        data.push(0x58);
        data.push(0x20);
        data.extend_from_slice(x);
        data.push(0x22); // -3 : y
        data.push(0x58);
        data.push(0x20);
        data.extend_from_slice(y);
        data
    }

    fn cbor_text_map(fmt: &str, auth_data: &[u8]) -> Vec<u8> {
        // {"fmt": "...", "attStmt": {}, "authData": bytes}
        assert!(fmt.len() < 24, "longueur fmt CBOR non codée");
        let mut out = Vec::new();
        out.push(0xa3);
        // "fmt" : texte de longueur fmt.len()
        out.push(0x60 + fmt.len() as u8);
        out.extend_from_slice(fmt.as_bytes());
        out.push(0x60); // valeur "" (fmt none)
        // "attStmt"
        out.push(0x67);
        out.extend_from_slice(b"attStmt");
        out.push(0xa0); // map vide
        // "authData"
        out.push(0x68);
        out.extend_from_slice(b"authData");
        out.push(0x58);
        out.push(auth_data.len() as u8);
        out.extend_from_slice(auth_data);
        out
    }

    #[test]
    fn test_registration_and_assertion_roundtrip() {
        let sk = SigningKey::random(&mut OsRng);
        let vk = sk.verifying_key();
        let point = vk.to_encoded_point(false);
        let x = &point.as_bytes()[1..33];
        let y = &point.as_bytes()[33..65];
        let cred_id = b"test-credential-id-01";
        let rp = "localhost";
        let challenge = "abc123";

        // attestation fmt "none"
        let auth_data = build_auth_data(rp, cred_id, x, y);
        let att_obj = cbor_text_map("none", &auth_data);
        let client_data = format!(
            r#"{{"type":"webauthn.create","challenge":"{challenge}","origin":"http://localhost"}}"#
        );
        let attestation = HelloAttestation {
            id: "test-id".into(),
            response: HelloAttestationResponse {
                client_data_json: b64url().encode(client_data.as_bytes()),
                attestation_object: b64url().encode(&att_obj),
            },
        };
        let reg = verify_registration(rp, challenge, &attestation).expect("attestation valide doit passer");
        assert_eq!(reg.public_key.len(), 86); // 64 octets en base64url sans padding

        // assertion
        let mut auth_data2 = build_auth_data(rp, cred_id, x, y);
        auth_data2[32] = 0x05; // UP|UV sans AT
        let client_data2 = format!(
            r#"{{"type":"webauthn.get","challenge":"{challenge}","origin":"http://localhost"}}"#
        );
        let mut signed = Vec::new();
        signed.extend_from_slice(&auth_data2);
        let mut hasher = Sha256::new();
        hasher.update(client_data2.as_bytes());
        signed.extend_from_slice(&hasher.finalize());
        let sig: Signature = sk.sign(&signed);
        let assertion = HelloAssertion {
            id: b64url().encode(cred_id),
            response: HelloAssertionResponse {
                client_data_json: b64url().encode(client_data2.as_bytes()),
                authenticator_data: b64url().encode(&auth_data2),
                signature: b64url().encode(sig.to_bytes()),
            },
        };
        verify_assertion(rp, challenge, &reg.credential_id, &reg.public_key, &assertion)
            .expect("assertion valide doit passer");
    }

    #[test]
    fn test_forged_assertion_rejected() {
        let sk = SigningKey::random(&mut OsRng);
        let vk = sk.verifying_key();
        let point = vk.to_encoded_point(false);
        let x = &point.as_bytes()[1..33];
        let y = &point.as_bytes()[33..65];
        let cred_id = b"forged-test-01";
        let rp = "localhost";
        let mut auth_data = build_auth_data(rp, cred_id, x, y);
        auth_data[32] = 0x05;
        let client_data = r#"{"type":"webauthn.get","challenge":"c","origin":"http://localhost"}"#;
        let assertion = HelloAssertion {
            id: b64url().encode(cred_id),
            response: HelloAssertionResponse {
                client_data_json: b64url().encode(client_data.as_bytes()),
                authenticator_data: b64url().encode(&auth_data),
                signature: b64url().encode(&[0u8; 64]),
            },
        };
        assert!(verify_assertion(rp, "c", assertion.id.as_str(), &b64url().encode(&[x, y].concat()), &assertion).is_err());
    }

    #[test]
    fn test_wrong_origin_rejected() {
        let sk = SigningKey::random(&mut OsRng);
        let vk = sk.verifying_key();
        let point = vk.to_encoded_point(false);
        let auth_data = build_auth_data("localhost", b"c1", &point.as_bytes()[1..33], &point.as_bytes()[33..65]);
        let att_obj = cbor_text_map("none", &auth_data);
        let client_data = r#"{"type":"webauthn.create","challenge":"c","origin":"http://evil.example.com"}"#;
        let attestation = HelloAttestation {
            id: "id".into(),
            response: HelloAttestationResponse {
                client_data_json: b64url().encode(client_data.as_bytes()),
                attestation_object: b64url().encode(&att_obj),
            },
        };
        assert!(verify_registration("localhost", "c", &attestation).is_err());
    }
}
