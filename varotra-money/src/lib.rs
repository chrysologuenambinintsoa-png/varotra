//! Arithmétique monétaire exacte — jamais de nombres flottants.
//! Conventions :
//!   * montants : `i64` en unités mineures (centimes / iraimanja)
//!   * quantités : `i64` en milli-unités (×1000) pour poids/volumes
//!   * taux : `i64` en points de base (1 % = 100 bp)
//!   * facteurs d'échange et de conversion : entiers ×1e6

/// Arrondi commercial : demi-unité supérieure (away from zero).
pub fn div_round_half_up(n: i64, d: i64) -> i64 {
    debug_assert!(d > 0);
    if n >= 0 {
        (n + d / 2) / d
    } else {
        -((-n + d / 2) / d)
    }
}

/// Montant d'une ligne : quantité (milli-unités) × prix unitaire (mineures) / 1000.
pub fn line_amount(qty_milli: i64, unit_price: i64) -> i64 {
    div_round_half_up(qty_milli * unit_price, 1000)
}

/// Remise en points de base sur un montant (arrondie au-dessus).
pub fn discount_amount(base: i64, discount_bp: i64) -> i64 {
    div_round_half_up(base * discount_bp, 10_000)
}

/// Taxe sur un montant HT à partir d'un taux en points de base.
pub fn tax_from_ht(ht: i64, rate_bp: i64) -> i64 {
    div_round_half_up(ht * rate_bp, 10_000)
}

/// Extraction de la taxe contenue dans un montant TTC (prix inclusifs).
pub fn tax_from_ttc(ttc: i64, rate_bp: i64) -> i64 {
    div_round_half_up(ttc * rate_bp, 10_000 + rate_bp)
}

/// Montant HT à partir du TTC.
pub fn ht_from_ttc(ttc: i64, rate_bp: i64) -> i64 {
    ttc - tax_from_ttc(ttc, rate_bp)
}

/// Conversion d'une devise vers la devise principale (facteur ×1e6).
pub fn convert_to_main(amount: i64, rate_scaled: i64) -> i64 {
    div_round_half_up(amount * rate_scaled, 1_000_000)
}

/// Formatage d'un montant en unités mineures vers une chaîne décimale locale
/// (les séparateurs sont appliqués côté interface ; ici format canonique "1234.56").
pub fn format_minor(minor: i64, decimals: u32) -> String {
    let neg = minor < 0;
    let abs = minor.unsigned_abs();
    let factor = 10u64.pow(decimals);
    let units = abs / factor;
    let frac = abs % factor;
    if decimals == 0 {
        format!("{}{}", if neg { "-" } else { "" }, units)
    } else {
        format!("{}{}.{}", if neg { "-" } else { "" }, units, {
            let mut s = format!("{:0width$}", frac, width = decimals as usize);
            s.truncate(decimals as usize);
            s
        })
    }
}

/// Analyse d'un montant saisi ("12,50", "12.5", "1 234") vers les unités mineures.
pub fn parse_to_minor(input: &str, decimals: u32) -> Option<i64> {
    let cleaned: String = input
        .chars()
        .filter(|c| !matches!(c, ' ' | '\u{00a0}' | '\''))
        .map(|c| if c == ',' { '.' } else { c })
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let (int_part, frac_part) = match cleaned.split_once('.') {
        Some((i, f)) => (i, f),
        None => (cleaned.as_str(), ""),
    };
    if int_part.is_empty() {
        return None;
    }
    let units: i64 = int_part.parse().ok()?;
    let factor = 10u64.pow(decimals);
    let frac_val: u64 = if frac_part.is_empty() {
        0
    } else if frac_part.len() <= decimals as usize {
        frac_part.parse::<u64>().ok()? * 10u64.pow(decimals - frac_part.len() as u32)
    } else {
        // arrondi de la fraction excédentaire
        let keep: String = frac_part.chars().take(decimals as usize + 1).collect();
        let v: u64 = keep.parse().ok()?;
        div_round_half_up(v as i64, 10) as u64
    };
    Some((units * factor as i64) + frac_val as i64)
}

/// Quantité saisie ("2", "1,5 kg") vers milli-unités.
pub fn parse_qty_milli(input: &str) -> Option<i64> {
    parse_to_minor(input, 3)
}

/// Quantité milli-unités vers décimal lisible ("1.5").
pub fn qty_milli_to_string(milli: i64) -> String {
    format_minor(milli, 3)
}

/// EAN-13 : calcul du chiffre de contrôle à partir de 12 chiffres.
pub fn ean13_check_digit(digits12: &str) -> Option<u32> {
    if digits12.len() != 12 || !digits12.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let sum: u32 = digits12
        .chars()
        .enumerate()
        .map(|(i, c)| {
            let d = c.to_digit(10).unwrap();
            if i % 2 == 0 {
                d
            } else {
                d * 3
            }
        })
        .sum();
    Some((10 - (sum % 10)) % 10)
}

/// Génère un EAN-13 complet valide depuis un préfixe numérique (13 max, complété de zéros).
pub fn generate_ean13(prefix: &str) -> Option<String> {
    let mut body = String::from(prefix);
    while body.len() < 12 {
        body.push('0');
    }
    body.truncate(12);
    if !body.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let cd = ean13_check_digit(&body)?;
    Some(format!("{}{}", body, cd))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_line_amount() {
        // 2.5 kg × 3 500 Ar = 8 750 Ar
        assert_eq!(line_amount(2500, 3_500_000), 8_750_000);
        // 1 unité × 1 600 = 1 600
        assert_eq!(line_amount(1000, 1_600), 1_600);
        // 3 × 1 667 = 5 001
        assert_eq!(line_amount(3000, 1_667), 5_001);
        // arrondi : 0.333 kg × 1 = 0.333 → 0
        assert_eq!(line_amount(333, 1), 0);
        assert_eq!(line_amount(999, 1), 1); // 0.999 → 1
    }

    #[test]
    fn test_discount_and_tax() {
        assert_eq!(discount_amount(10_000, 500), 500); // 5 %
        assert_eq!(discount_amount(10_000, 1250), 1_250); // 12,5 %
        assert_eq!(tax_from_ht(10_000, 2000), 2_000); // TVA 20 %
                                                      // TTC 12 000 avec TVA 20 % → taxe = 2 000
        assert_eq!(tax_from_ttc(12_000, 2000), 2_000);
        assert_eq!(ht_from_ttc(12_000, 2000), 10_000);
        // TTC 16 000 avec TVA 14 % : taxe = 16 000 × 1400 / 11 400 = 1 965
        assert_eq!(tax_from_ttc(16_000, 1400), 1_965);
        // TVA 0 %
        assert_eq!(tax_from_ttc(5_000, 0), 0);
    }

    #[test]
    fn test_convert() {
        // 100,00 EUR (10 000 minor) × 4900 (×1e6) = 490 000 MGA = 49 000 000 minor
        assert_eq!(convert_to_main(10_000, 4_900_000_000), 49_000_000);
        // 1,00 USD (100 minor) × 4500 = 4 500 MGA = 450 000 minor
        assert_eq!(convert_to_main(100, 4_500_000_000), 450_000);
    }

    #[test]
    fn test_format_parse() {
        assert_eq!(format_minor(12_345, 2), "123.45");
        assert_eq!(format_minor(-5, 2), "-0.05");
        assert_eq!(format_minor(3_500_000, 0), "3500000");
        assert_eq!(parse_to_minor("3 500", 0), Some(3_500));
        assert_eq!(parse_to_minor("12,50", 2), Some(1_250));
        assert_eq!(parse_to_minor("1 234.5", 2), Some(123_450));
        assert_eq!(parse_to_minor("abc", 2), None);
        assert_eq!(parse_to_minor("12,567", 2), Some(1_257)); // arrondi
    }

    #[test]
    fn test_qty() {
        assert_eq!(parse_qty_milli("2"), Some(2_000));
        assert_eq!(parse_qty_milli("1,5"), Some(1_500));
        assert_eq!(parse_qty_milli("0.250"), Some(250));
        assert_eq!(qty_milli_to_string(1500), "1.500");
    }

    #[test]
    fn test_ean13() {
        // EAN-13 connu : 4006381333931
        assert_eq!(ean13_check_digit("400638133393"), Some(1));
        // 600123400001 : somme pondérée 27 → chiffre de contrôle 3
        assert_eq!(ean13_check_digit("600123400001"), Some(3));
        assert_eq!(
            generate_ean13("6001234000").as_deref(),
            Some("6001234000006")
        );
        assert_eq!(ean13_check_digit("abc"), None);
    }
}
