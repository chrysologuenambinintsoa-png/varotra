//! Générateur PDF natif (sans dépendance réseau) : factures A4/A5, tickets
//! 58 mm / 80 mm, rapports tabulaires. Encodage WinAnsi (accents français).

use crate::errors::CoreResult;

const INCH: f32 = 72.0;

pub enum PageFormat {
    A4,
    A5,
    Ticket58,
    Ticket80,
}

impl PageFormat {
    pub fn size(&self) -> (f32, f32) {
        match self {
            PageFormat::A4 => (8.27 * INCH, 11.69 * INCH), // 595 x 842 pt
            PageFormat::A5 => (5.83 * INCH, 8.27 * INCH),  // 420 x 595 pt
            PageFormat::Ticket58 => (58.0 / 25.4 * INCH, 11.69 * INCH),
            PageFormat::Ticket80 => (80.0 / 25.4 * INCH, 11.69 * INCH),
        }
    }
    pub fn margin(&self) -> f32 {
        match self {
            PageFormat::Ticket58 | PageFormat::Ticket80 => 8.0,
            _ => 42.0,
        }
    }
}

/// Échappe et encode un texte en WinAnsi (octal pour les accents).
pub fn pdf_escape(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        match c {
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 128 && (c as u32) >= 32 => out.push(c),
            c if (c as u32) < 256 => {
                let b = c as u8;
                out.push_str(&format!("\\{:03o}", b));
            }
            _ => out.push('?'),
        }
    }
    out
}

/// Générateur de document multi-pages, coordonnées haut-gauche.
pub struct PdfDoc {
    pages: Vec<String>,
    current: String,
    pub page_w: f32,
    pub page_h: f32,
    pub margin: f32,
    pub y: f32,
}

impl PdfDoc {
    pub fn new(format: PageFormat) -> Self {
        let (w, h) = format.size();
        let m = format.margin();
        let mut doc = PdfDoc {
            pages: Vec::new(),
            current: String::new(),
            page_w: w,
            page_h: h,
            margin: m,
            y: m,
        };
        doc.new_page();
        doc
    }

    pub fn new_page(&mut self) {
        if !self.current.is_empty() {
            self.pages.push(std::mem::take(&mut self.current));
        }
        self.current = String::new();
        self.y = self.margin;
    }

    fn write(&mut self, ops: String) {
        self.current.push_str(&ops);
    }

    pub fn set_y(&mut self, y: f32) {
        self.y = y;
    }

    pub fn ensure_space(&mut self, needed: f32) {
        if self.y + needed > self.page_h - self.margin {
            self.new_page();
        }
    }

    /// Texte à gauche de x, taille et graisse.
    pub fn text(&mut self, x: f32, size: f32, bold: bool, content: &str) {
        self.text_color(x, size, bold, content, (0.0, 0.0, 0.0));
    }

    pub fn text_color(
        &mut self,
        x: f32,
        size: f32,
        bold: bool,
        content: &str,
        color: (f32, f32, f32),
    ) {
        let font = if bold { "F2" } else { "F1" };
        self.write(format!(
            "BT /{} {} Tf {:.3} {:.3} {:.3} rg 1 0 0 1 {:.2} {:.2} Tm ({}) Tj ET\n",
            font,
            size,
            color.0,
            color.1,
            color.2,
            x,
            self.page_h - self.y,
            pdf_escape(content)
        ));
    }

    pub fn text_right(&mut self, right_x: f32, size: f32, bold: bool, content: &str) {
        let w = self.text_width(content, size, bold);
        self.text(right_x - w, size, bold, content);
    }

    pub fn text_center(&mut self, center_x: f32, size: f32, bold: bool, content: &str) {
        let w = self.text_width(content, size, bold);
        self.text(center_x - w / 2.0, size, bold, content);
    }

    pub fn text_width(&self, content: &str, size: f32, bold: bool) -> f32 {
        // approximation largeur Helvetica ~0.5 em, gras ~0.55 em
        let factor = if bold { 0.56 } else { 0.5 };
        content.chars().count() as f32 * size * factor
    }

    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, fill: (f32, f32, f32)) {
        self.write(format!(
            "{:.3} {:.3} {:.3} rg {:.2} {:.2} {:.2} {:.2} re f\n",
            fill.0,
            fill.1,
            fill.2,
            x,
            self.page_h - y - h,
            w,
            h
        ));
    }

    pub fn line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32) {
        self.write(format!(
            "0.7 w {:.2} {:.2} m {:.2} {:.2} l S\n",
            x1,
            self.page_h - y1,
            x2,
            self.page_h - y2
        ));
    }

    /// Assemble le fichier PDF complet (objets + table xref).
    pub fn finish(mut self) -> CoreResult<Vec<u8>> {
        if !self.current.is_empty() {
            self.pages.push(std::mem::take(&mut self.current));
        }
        if self.pages.is_empty() {
            self.pages.push(String::new());
        }
        let n_pages = self.pages.len();
        let mut objects: Vec<String> = Vec::new();
        // 1 catalog, 2 pages, 3 font F1, 4 font F2, puis pages/contents
        let page_ids: Vec<usize> = (0..n_pages).map(|i| 5 + i * 2).collect();
        objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".into());
        let kids: Vec<String> = page_ids.iter().map(|id| format!("{id} 0 R")).collect();
        objects.push(format!(
            "2 0 obj\n<< /Type /Pages /Kids [{}] /Count {} >>\nendobj\n",
            kids.join(" "),
            n_pages
        ));
        objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n".into());
        objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n".into());
        for (i, content) in self.pages.iter().enumerate() {
            let pid = page_ids[i];
            let cid = pid + 1;
            objects.push(format!(
                "{pid} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {:.2} {:.2}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {cid} 0 R >>\nendobj\n",
                self.page_w, self.page_h
            ));
            objects.push(format!(
                "{cid} 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
                content.len(),
                content
            ));
        }
        let mut out = String::from("%PDF-1.4\n");
        let mut offsets = Vec::with_capacity(objects.len());
        for obj in &objects {
            offsets.push(out.len());
            out.push_str(obj);
        }
        let xref_pos = out.len();
        let count = objects.len() + 1;
        out.push_str(&format!("xref\n0 {}\n", count));
        out.push_str("0000000000 65535 f \n");
        for off in &offsets {
            out.push_str(&format!("{:010} 00000 n \n", off));
        }
        out.push_str(&format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF",
            count, xref_pos
        ));
        Ok(out.into_bytes())
    }
}

// ---------------------------------------------------------------------------
// Facture
// ---------------------------------------------------------------------------

pub struct InvoiceData<'a> {
    pub store_name: &'a str,
    pub store_lines: Vec<String>,       // adresse, tel, email
    pub legal_lines: Vec<String>,       // NIF, STAT, RCS
    pub logo_b64_png: Option<&'a [u8]>, // PNG brut (non décodé → image dessinée seulement si fournie)
    pub invoice_no: &'a str,
    pub date: &'a str,
    pub customer_name: Option<&'a str>,
    pub customer_lines: Vec<String>,
    pub items: Vec<InvoiceItem>,
    pub subtotal_ht: i64,
    pub discount_total: i64,
    pub tax_total: i64,
    pub total: i64,
    pub currency: &'a str,
    pub payment_summary: &'a str,
    pub footer: &'a str,
}

pub struct InvoiceItem {
    pub name: String,
    pub qty: String,
    pub unit_price: String,
    pub discount: String,
    pub tax: String,
    pub line_total: String,
}

/// Facture professionnelle (A4 ou A5).
pub fn build_invoice_pdf(data: &InvoiceData, format: PageFormat) -> CoreResult<Vec<u8>> {
    let mut doc = PdfDoc::new(format);
    let w = doc.page_w;
    let m = doc.margin;
    // bandeau d'en-tête
    doc.rect(0.0, 0.0, w, 64.0, (0.04, 0.12, 0.36)); // navy #0A1F5C
    doc.set_y(20.0);
    doc.text_color(m, 20.0, true, data.store_name, (1.0, 1.0, 1.0));
    doc.set_y(42.0);
    let mut sy = 42.0;
    for line in data.store_lines.iter().take(3) {
        doc.set_y(sy);
        doc.text_color(m, 7.5, false, line, (0.92, 0.93, 0.96));
        sy += 10.0;
    }
    doc.set_y(20.0);
    doc.text_right(w - m, 14.0, true, &format!("FACTURE {}", data.invoice_no));
    doc.set_y(40.0);
    doc.text_right(w - m, 9.0, false, &format!("Date : {}", data.date));

    doc.set_y(80.0);
    if let Some(cust) = data.customer_name {
        doc.text(m, 10.0, true, "CLIENT");
        doc.set_y(92.0);
        doc.text(m, 10.0, false, cust);
        let mut cy = 103.0;
        for line in &data.customer_lines {
            doc.set_y(cy);
            doc.text(m, 8.5, false, line);
            cy += 10.0;
        }
    }
    doc.set_y(78.0);
    let mut ly: f32 = 78.0;
    for line in &data.legal_lines {
        doc.text_right(w - m, 7.5, false, line);
        ly += 9.0;
        doc.set_y(ly);
    }

    // tableau des articles
    let start_y: f32 = if data.customer_name.is_some() {
        150.0
    } else {
        110.0
    };
    let mut y: f32 = start_y.max(ly + 18.0);
    let cols: [(f32, bool); 6] = [
        (w - m * 2.0 - 210.0, false), // désignation (flexible)
        (40.0, true),                 // qté
        (60.0, true),                 // PU
        (50.0, true),                 // remise
        (40.0, true),                 // TVA
        (60.0, true),                 // total
    ];
    let total_w: f32 = cols.iter().map(|c| c.0).sum();
    let scale = (w - m * 2.0) / total_w.max(1.0);
    let col_x: Vec<f32> = {
        let mut xs = vec![m];
        let mut acc = m;
        for c in &cols {
            acc += c.0 * scale;
            xs.push(acc);
        }
        xs
    };
    // en-tête de tableau
    doc.rect(m, y, w - m * 2.0, 16.0, (0.04, 0.12, 0.36));
    doc.set_y(y + 11.0);
    let headers = ["Désignation", "Qté", "P.U.", "Remise", "TVA", "Total"];
    for (i, h) in headers.iter().enumerate() {
        doc.text_color(col_x[i] + 3.0, 8.0, true, h, (1.0, 1.0, 1.0));
    }
    y += 16.0;
    let mut shade = false;
    for item in &data.items {
        doc.ensure_space(30.0);
        if shade {
            doc.rect(m, y, w - m * 2.0, 16.0, (0.94, 0.95, 0.97));
        }
        shade = !shade;
        let values = [
            &item.name,
            &item.qty,
            &item.unit_price,
            &item.discount,
            &item.tax,
            &item.line_total,
        ];
        for (i, v) in values.iter().enumerate() {
            doc.set_y(y + 11.0);
            if cols[i].1 && i > 0 {
                doc.text_right(col_x[i + 1] - 3.0, 8.0, false, v);
            } else {
                doc.text(col_x[i] + 3.0, 8.0, false, v);
            }
        }
        y += 16.0;
    }
    doc.line(m, y, w - m, y);
    y += 6.0;

    // totaux
    doc.ensure_space(80.0);
    let tx = w - m - 170.0;
    let rows: [(&str, String, bool); 4] = [
        (
            "Total HT",
            crate::money::format_minor(data.subtotal_ht, 0),
            false,
        ),
        (
            "Remises",
            format!("-{}", crate::money::format_minor(data.discount_total, 0)),
            false,
        ),
        (
            "Taxes",
            crate::money::format_minor(data.tax_total, 0),
            false,
        ),
        (
            "TOTAL",
            format!(
                "{} {}",
                crate::money::format_minor(data.total, 0),
                data.currency
            ),
            true,
        ),
    ];
    for (label, value, strong) in rows {
        doc.set_y(y + 6.0);
        doc.text(tx, if strong { 11.0 } else { 9.0 }, strong, label);
        doc.text_right(w - m, if strong { 11.0 } else { 9.0 }, strong, &value);
        y += if strong { 18.0 } else { 14.0 };
    }
    doc.set_y(y + 6.0);
    doc.text(
        m,
        8.0,
        false,
        &format!("Mode de paiement : {}", data.payment_summary),
    );
    if !data.footer.is_empty() {
        doc.set_y(doc.page_h - doc.margin - 14.0);
        doc.text_center(w / 2.0, 8.0, false, data.footer);
    }
    doc.finish()
}

// ---------------------------------------------------------------------------
// Ticket
// ---------------------------------------------------------------------------

pub struct TicketData<'a> {
    pub store_name: &'a str,
    pub store_lines: Vec<String>,
    pub ticket_no: &'a str,
    pub date: &'a str,
    pub cashier: &'a str,
    pub items: Vec<TicketItem>,
    pub subtotal_ht: i64,
    pub tax_total: i64,
    pub total: i64,
    pub paid: i64,
    pub change: i64,
    pub currency: &'a str,
    pub footer: &'a str,
}

pub struct TicketItem {
    pub name: String,
    pub qty: String,
    pub unit_price: String,
    pub line_total: String,
}

/// Ticket de caisse thermique (58 ou 80 mm).
pub fn build_ticket_pdf(data: &TicketData, format: PageFormat) -> CoreResult<Vec<u8>> {
    let mut doc = PdfDoc::new(format);
    let w = doc.page_w;
    let m = doc.margin;
    doc.set_y(m);
    doc.text_center(w / 2.0, 12.0, true, data.store_name);
    doc.set_y(doc.y + 14.0);
    for line in &data.store_lines {
        doc.text_center(w / 2.0, 7.0, false, line);
        doc.set_y(doc.y + 9.0);
    }
    doc.line(m, doc.y + 4.0, w - m, doc.y + 4.0);
    doc.set_y(doc.y + 12.0);
    doc.text(m, 7.5, false, &format!("Ticket : {}", data.ticket_no));
    doc.set_y(doc.y + 10.0);
    doc.text(m, 7.5, false, &format!("Date : {}", data.date));
    doc.set_y(doc.y + 10.0);
    doc.text(m, 7.5, false, &format!("Caissier : {}", data.cashier));
    doc.set_y(doc.y + 8.0);
    doc.line(m, doc.y + 2.0, w - m, doc.y + 2.0);
    doc.set_y(doc.y + 10.0);

    for item in &data.items {
        doc.text(m, 8.0, false, &item.name);
        doc.set_y(doc.y + 9.0);
        let left = format!("{} x {}", item.qty, item.unit_price);
        doc.text(m, 7.5, false, &left);
        doc.text_right(w - m, 7.5, false, &item.line_total);
        doc.set_y(doc.y + 11.0);
    }
    doc.line(m, doc.y + 2.0, w - m, doc.y + 2.0);
    doc.set_y(doc.y + 10.0);
    doc.text(
        m,
        8.0,
        false,
        &format!(
            "Total HT : {}",
            crate::money::format_minor(data.subtotal_ht, 0)
        ),
    );
    doc.set_y(doc.y + 10.0);
    doc.text(
        m,
        8.0,
        false,
        &format!("TVA : {}", crate::money::format_minor(data.tax_total, 0)),
    );
    doc.set_y(doc.y + 12.0);
    doc.text(
        m,
        10.0,
        true,
        &format!(
            "TOTAL : {} {}",
            crate::money::format_minor(data.total, 0),
            data.currency
        ),
    );
    doc.set_y(doc.y + 13.0);
    doc.text(
        m,
        8.0,
        false,
        &format!("Payé : {}", crate::money::format_minor(data.paid, 0)),
    );
    doc.set_y(doc.y + 10.0);
    doc.text(
        m,
        8.0,
        false,
        &format!("Rendu : {}", crate::money::format_minor(data.change, 0)),
    );
    doc.set_y(doc.y + 12.0);
    doc.line(m, doc.y + 2.0, w - m, doc.y + 2.0);
    doc.set_y(doc.y + 10.0);
    if !data.footer.is_empty() {
        doc.text_center(w / 2.0, 8.0, false, data.footer);
    }
    doc.finish()
}

// ---------------------------------------------------------------------------
// Rapport tabulaire
// ---------------------------------------------------------------------------

pub struct ReportData<'a> {
    pub title: &'a str,
    pub subtitle: &'a str,
    pub store_name: &'a str,
    pub columns: Vec<&'a str>,
    pub rows: Vec<Vec<String>>,
    pub footer_note: &'a str,
}

/// Tableau de rapport (A4 paysage non requis : colonnes proportionnelles).
pub fn build_report_pdf(data: &ReportData) -> CoreResult<Vec<u8>> {
    let mut doc = PdfDoc::new(PageFormat::A4);
    let w = doc.page_w;
    let m = doc.margin;
    doc.rect(0.0, 0.0, w, 50.0, (0.04, 0.12, 0.36));
    doc.set_y(18.0);
    doc.text_color(m, 13.0, true, data.title, (1.0, 1.0, 1.0));
    doc.set_y(34.0);
    doc.text_color(
        m,
        8.0,
        false,
        &format!("{} — {}", data.store_name, data.subtitle),
        (0.92, 0.93, 0.96),
    );
    doc.set_y(66.0);

    let n = data.columns.len();
    let col_w = (w - m * 2.0) / n as f32;
    let y0 = doc.y;
    doc.rect(m, y0, w - m * 2.0, 16.0, (0.04, 0.12, 0.36));
    doc.set_y(y0 + 11.0);
    for (i, h) in data.columns.iter().enumerate() {
        doc.text_color(m + col_w * i as f32 + 3.0, 8.5, true, h, (1.0, 1.0, 1.0));
    }
    let mut y = y0 + 16.0;
    let mut shade = false;
    for row in &data.rows {
        doc.ensure_space(20.0);
        if shade {
            doc.rect(m, y, w - m * 2.0, 15.0, (0.94, 0.95, 0.97));
        }
        shade = !shade;
        for (i, cell) in row.iter().enumerate() {
            doc.set_y(y + 10.5);
            if i > 0 {
                doc.text_right(m + col_w * (i + 1) as f32 - 3.0, 8.0, false, cell);
            } else {
                doc.text(m + col_w * i as f32 + 3.0, 8.0, false, cell);
            }
        }
        y += 15.0;
    }
    doc.line(m, y, w - m, y);
    if !data.footer_note.is_empty() {
        doc.set_y(doc.page_h - doc.margin - 12.0);
        doc.text(m, 7.5, false, data.footer_note);
    }
    doc.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_pdf_invoice_produces_valid_bytes() {
        let data = InvoiceData {
            store_name: "Épicerie Test",
            store_lines: vec![
                "Lot II M 12 Antananarivo".into(),
                "Tél : 034 12 345 67".into(),
            ],
            legal_lines: vec!["NIF : 1000000001".into(), "STAT : 12345678".into()],
            logo_b64_png: None,
            invoice_no: "FAC-2026-000001",
            date: "2026-06-15",
            customer_name: Some("Client Vola"),
            customer_lines: vec!["034 55 66 77 88".into()],
            items: vec![
                InvoiceItem {
                    name: "Riz blanc 1 kg".into(),
                    qty: "2.500".into(),
                    unit_price: "3500".into(),
                    discount: "0".into(),
                    tax: "0".into(),
                    line_total: "8750".into(),
                },
                InvoiceItem {
                    name: "Huile 1 L".into(),
                    qty: "1".into(),
                    unit_price: "8900".into(),
                    discount: "890".into(),
                    tax: "1335".into(),
                    line_total: "8010".into(),
                },
            ],
            subtotal_ht: 15425,
            discount_total: 890,
            tax_total: 1335,
            total: 16760,
            currency: "Ar",
            payment_summary: "Espèces",
            footer: "Merci de votre visite !",
        };
        let bytes = build_invoice_pdf(&data, PageFormat::A5).expect("PDF invoice");
        assert!(bytes.len() > 1000, "PDF trop court : {}", bytes.len());
        assert!(bytes.starts_with(b"%PDF-1.4"));
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("%%EOF"));
        assert!(text.contains("FAC-2026-000001"));

        let a4 = build_invoice_pdf(&data, PageFormat::A4).expect("PDF A4");
        assert!(String::from_utf8_lossy(&a4).contains("/MediaBox [0 0 595.44 841.68]"));
    }

    #[test]
    fn test_pdf_ticket_and_report() {
        let ticket = TicketData {
            store_name: "Epi-Bar Test",
            store_lines: vec!["Tél : 034 00 000 00".into()],
            ticket_no: "VTE-2026-000123",
            date: "2026-06-15 14:30",
            cashier: "Hery",
            items: vec![TicketItem {
                name: "THB 65cl".into(),
                qty: "2".into(),
                unit_price: "4500".into(),
                line_total: "9000".into(),
            }],
            subtotal_ht: 7500,
            tax_total: 1500,
            total: 9000,
            paid: 10000,
            change: 1000,
            currency: "Ar",
            footer: "Merci !",
        };
        let bytes = build_ticket_pdf(&ticket, PageFormat::Ticket80).expect("ticket");
        assert!(bytes.len() > 800);
        assert!(String::from_utf8_lossy(&bytes).contains("VTE-2026-000123"));

        let report = ReportData {
            title: "Ventes journalières",
            subtitle: "01/06/2026 – 30/06/2026",
            store_name: "Épicerie Test",
            columns: vec!["Date", "Ventes", "CA", "Bénéfice"],
            rows: vec![vec![
                "2026-06-01".into(),
                "12".into(),
                "98400".into(),
                "12400".into(),
            ]],
            footer_note: "Généré par VAROTRA",
        };
        let bytes = build_report_pdf(&report).expect("report");
        assert!(bytes.len() > 800);
        assert!(String::from_utf8_lossy(&bytes).contains("Ventes journali"));
    }
}
