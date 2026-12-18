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
    images: Vec<PdfImage>,
    pub page_w: f32,
    pub page_h: f32,
    pub margin: f32,
    pub y: f32,
}

struct PdfImage {
    name: String,
    width: u32,
    height: u32,
    ascii_hex_data: String,
}

impl PdfDoc {
    pub fn new(format: PageFormat) -> Self {
        let (w, h) = format.size();
        let m = format.margin();
        let mut doc = PdfDoc {
            pages: Vec::new(),
            current: String::new(),
            images: Vec::new(),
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

    pub fn image(
        &mut self,
        bytes: &[u8],
        x: f32,
        y: f32,
        max_width: f32,
        max_height: f32,
    ) -> CoreResult<()> {
        let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|error| {
                crate::errors::CoreError::Invalid(format!("format de logo invalide : {error}"))
            })?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(6000);
        limits.max_image_height = Some(6000);
        limits.max_alloc = Some(100 * 1024 * 1024);
        reader.limits(limits);
        let decoded = reader.decode().map_err(|error| {
            crate::errors::CoreError::Invalid(format!("logo invalide : {error}"))
        })?;
        let rgb = decoded.thumbnail(360, 180).to_rgb8();
        let scale = (max_width / rgb.width() as f32).min(max_height / rgb.height() as f32);
        let width = rgb.width() as f32 * scale;
        let height = rgb.height() as f32 * scale;
        let mut ascii_hex_data = String::with_capacity(rgb.as_raw().len() * 2);
        for byte in rgb.as_raw() {
            use std::fmt::Write;
            write!(&mut ascii_hex_data, "{byte:02X}").expect("write into string");
        }
        let name = format!("Im{}", self.images.len());
        self.images.push(PdfImage {
            name: name.clone(),
            width: rgb.width(),
            height: rgb.height(),
            ascii_hex_data,
        });
        self.write(format!(
            "q {:.2} 0 0 {:.2} {:.2} {:.2} cm /{} Do Q\n",
            width,
            height,
            x + (max_width - width) / 2.0,
            self.page_h - y - (max_height + height) / 2.0,
            name
        ));
        Ok(())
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
            let xobjects = self
                .images
                .iter()
                .enumerate()
                .map(|(index, image)| format!("/{} {} 0 R", image.name, 5 + n_pages * 2 + index))
                .collect::<Vec<_>>()
                .join(" ");
            objects.push(format!(
                "{pid} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {:.2} {:.2}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << {xobjects} >> >> /Contents {cid} 0 R >>\nendobj\n",
                self.page_w, self.page_h
            ));
            objects.push(format!(
                "{cid} 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
                content.len(),
                content
            ));
        }
        for (index, image) in self.images.iter().enumerate() {
            let id = 5 + n_pages * 2 + index;
            objects.push(format!(
                "{id} 0 obj\n<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length {} >>\nstream\n{}>\nendstream\nendobj\n",
                image.width,
                image.height,
                image.ascii_hex_data.len() + 1,
                image.ascii_hex_data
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
    pub legal_name: Option<&'a str>,
    pub store_lines: Vec<String>, // adresse, tel, email
    pub legal_lines: Vec<String>, // NIF, STAT, RCS
    pub logo: Option<&'a [u8]>,
    pub title: &'a str,
    pub accent_color: (f32, f32, f32),
    pub show_logo: bool,
    pub show_store_contact: bool,
    pub show_legal_info: bool,
    pub show_customer: bool,
    pub show_payment: bool,
    pub show_tax_column: bool,
    pub show_discount_column: bool,
    pub invoice_no: &'a str,
    pub date: &'a str,
    pub customer_name: Option<&'a str>,
    pub customer_lines: Vec<String>,
    pub items: Vec<InvoiceItem>,
    pub subtotal_ht: i64,
    pub discount_total: i64,
    pub tax_total: i64,
    pub total: i64,
    pub decimals: u32,
    pub credit_amount: i64,
    pub credit_due_date: Option<&'a str>,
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

fn invoice_footer_lines(value: &str, max_chars: usize) -> Vec<String> {
    let max_chars = max_chars.max(1);
    let mut lines = Vec::new();
    for paragraph in value.lines() {
        let mut line = String::new();
        for word in paragraph.split_whitespace() {
            if !line.is_empty() && line.chars().count() + word.chars().count() + 1 > max_chars {
                lines.push(std::mem::take(&mut line));
            }
            if !line.is_empty() {
                line.push(' ');
            }
            line.push_str(word);
        }
        if !line.is_empty() {
            lines.push(line);
        }
    }
    lines
}

/// Facture professionnelle (A4 ou A5).
pub fn build_invoice_pdf(data: &InvoiceData, format: PageFormat) -> CoreResult<Vec<u8>> {
    let mut doc = PdfDoc::new(format);
    let w = doc.page_w;
    let m = doc.margin;
    let accent = data.accent_color;
    let accent_text = if 0.2126 * accent.0 + 0.7152 * accent.1 + 0.0722 * accent.2 > 0.5 {
        (0.0, 0.0, 0.0)
    } else {
        (1.0, 1.0, 1.0)
    };
    doc.rect(0.0, 0.0, w, 7.0, accent);
    let identity_x = if data.show_logo {
        if let Some(logo) = data.logo {
            doc.image(logo, m, 22.0, 54.0, 54.0)?;
            m + 66.0
        } else {
            m
        }
    } else {
        m
    };
    doc.set_y(30.0);
    doc.text_color(identity_x, 17.0, true, data.store_name, accent_text);
    let mut sy = 44.0;
    if data.show_legal_info {
        if let Some(legal_name) = data.legal_name.filter(|value| !value.trim().is_empty()) {
            doc.set_y(sy);
            doc.text(identity_x, 9.0, true, legal_name);
            sy += 12.0;
        }
    }
    if data.show_store_contact {
        for line in data
            .store_lines
            .iter()
            .filter(|line| !line.trim().is_empty())
            .take(4)
        {
            doc.set_y(sy);
            doc.text(identity_x, 8.0, false, line);
            sy += 11.0;
        }
    }
    let title_size = ((w - m - identity_x - 12.0) / doc.text_width(data.title, 1.0, true))
        .min(20.0)
        .max(8.0);
    doc.set_y(27.0);
    doc.text_color(
        w - m - doc.text_width(data.title, title_size, true),
        title_size,
        true,
        data.title,
        accent_text,
    );
    doc.set_y(43.0);
    doc.text_right(w - m, 9.0, true, data.invoice_no);
    doc.set_y(59.0);
    doc.text_right(w - m, 8.0, false, &format!("Date : {}", data.date));
    doc.line(m, 88.0, w - m, 88.0);
    let mut legal_y = sy.max(98.0);
    if data.show_legal_info {
        for line in data
            .legal_lines
            .iter()
            .filter(|line| !line.trim().is_empty())
        {
            doc.set_y(legal_y);
            doc.text(identity_x, 7.5, false, line);
            legal_y += 10.0;
        }
    }
    if data.show_legal_info && data.legal_lines.iter().any(|line| !line.trim().is_empty()) {
        doc.line(m, legal_y + 3.0, w - m, legal_y + 3.0);
    }
    let customer_y = (legal_y + 20.0).max(117.0);
    let customer_height = if data.customer_name.is_some() {
        (52.0 + data.customer_lines.len().min(3) as f32 * 8.0).min(76.0)
    } else {
        52.0
    };
    if data.show_customer {
        doc.rect(
            m,
            customer_y,
            w - m * 2.0,
            customer_height,
            (0.95, 0.97, 0.99),
        );
        doc.rect(m, customer_y, 3.0, customer_height, accent);
        doc.set_y(customer_y + 16.0);
        doc.text(m + 13.0, 7.5, true, "FACTURER A");
        if let Some(cust) = data.customer_name {
            doc.set_y(customer_y + 32.0);
            doc.text(m + 13.0, 11.0, true, cust);
            let mut cy = customer_y + 43.0;
            for line in &data.customer_lines {
                doc.set_y(cy);
                doc.text(m + 13.0, 8.0, false, line);
                cy += 10.0;
            }
        } else {
            doc.set_y(customer_y + 32.0);
            doc.text(m + 13.0, 10.0, false, "Client comptant");
        }
    }
    let table_x = m;
    let table_w = w - m * 2.0;
    let mut columns = vec![("Désignation", 0.39_f32, 0)];
    columns.push(("Qté", 0.09, 1));
    columns.push(("P.U.", 0.14, 2));
    if data.show_discount_column {
        columns.push(("Remise", 0.11, 3));
    }
    if data.show_tax_column {
        columns.push(("TVA", 0.09, 4));
    }
    columns.push(("Total", 0.18, 5));
    let width_total: f32 = columns.iter().map(|column| column.1).sum();
    let mut col_x = vec![table_x];
    for (_, width, _) in &columns {
        col_x.push(col_x.last().copied().unwrap_or(table_x) + table_w * width / width_total);
    }
    let draw_table_header = |doc: &mut PdfDoc, y: f32| {
        doc.rect(table_x, y, table_w, 22.0, accent);
        doc.set_y(y + 15.0);
        for (index, (label, _, _)) in columns.iter().enumerate() {
            doc.text_color(col_x[index] + 4.0, 7.5, true, label, accent_text);
        }
    };
    let mut y = if data.show_customer {
        customer_y + customer_height + 16.0
    } else {
        (legal_y + 20.0).max(117.0)
    };
    draw_table_header(&mut doc, y);
    y += 22.0;
    let mut shade = false;
    for item in &data.items {
        doc.set_y(y);
        doc.ensure_space(28.0);
        if doc.y < y {
            y = doc.y;
            draw_table_header(&mut doc, y);
            y += 22.0;
        }
        if shade {
            doc.rect(table_x, y, table_w, 20.0, (0.96, 0.97, 0.98));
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
        for (i, (_, _, value_index)) in columns.iter().enumerate() {
            doc.set_y(y + 13.0);
            if i > 0 {
                doc.text_right(
                    col_x[i + 1] - 4.0,
                    7.5,
                    *value_index == 5,
                    values[*value_index],
                );
            } else {
                doc.text(col_x[i] + 4.0, 7.5, false, values[*value_index]);
            }
        }
        y += 20.0;
    }
    doc.line(table_x, y, w - m, y);
    doc.set_y(y + 8.0);
    doc.ensure_space(150.0);
    y = doc.y + 5.0;
    let tx = w - m - 170.0;
    let rows: [(&str, String, bool); 4] = [
        (
            "Total HT",
            crate::money::format_minor(data.subtotal_ht, data.decimals),
            false,
        ),
        (
            "Taxes",
            crate::money::format_minor(data.tax_total, data.decimals),
            false,
        ),
        (
            "Remise",
            format!(
                "-{}",
                crate::money::format_minor(data.discount_total, data.decimals)
            ),
            false,
        ),
        (
            "TOTAL",
            format!(
                "{} {}",
                crate::money::format_minor(data.total, data.decimals),
                data.currency
            ),
            true,
        ),
    ];
    for (label, value, strong) in rows {
        if strong {
            doc.rect(tx - 8.0, y, w - m - tx + 8.0, 24.0, accent);
        }
        doc.set_y(y + if strong { 16.0 } else { 13.0 });
        if strong {
            doc.text_color(tx, 11.0, true, label, accent_text);
            doc.text_color(
                w - m - 4.0 - doc.text_width(&value, 11.0, true),
                11.0,
                true,
                &value,
                accent_text,
            );
        } else {
            doc.text(tx, 8.5, false, label);
            doc.text_right(w - m - 4.0, 8.5, false, &value);
        }
        y += if strong { 30.0 } else { 19.0 };
    }
    let mut payment_summary_y = y + 4.0;
    if data.show_payment {
        doc.set_y(payment_summary_y);
        doc.text(m, 8.0, true, "PAIEMENT");
        doc.set_y(payment_summary_y + 13.0);
        doc.text(m, 8.0, false, data.payment_summary);
        payment_summary_y += 30.0;
    }
    if data.credit_amount > 0 {
        doc.set_y(payment_summary_y);
        doc.text(m, 8.0, true, "SOLDE A REGLER");
        doc.set_y(payment_summary_y + 13.0);
        doc.text(
            m,
            9.0,
            true,
            &format!(
                "{} {}",
                crate::money::format_minor(data.credit_amount, data.decimals),
                data.currency
            ),
        );
        if let Some(due_date) = data.credit_due_date {
            doc.set_y(payment_summary_y + 26.0);
            doc.text(m, 8.0, false, &format!("Echeance : {}", due_date));
        }
    }
    if !data.footer.is_empty() {
        doc.set_y(doc.page_h - doc.margin - 14.0);
        doc.line(m, doc.y - 10.0, w - m, doc.y - 10.0);
        let max_chars = ((w - m * 2.0) / 3.5).floor() as usize;
        for (index, line) in invoice_footer_lines(data.footer, max_chars)
            .into_iter()
            .take(3)
            .enumerate()
        {
            doc.set_y(doc.page_h - doc.margin - 14.0 + index as f32 * 9.0);
            doc.text_center(w / 2.0, 7.0, false, &line);
        }
    }
    doc.finish()
}

// ---------------------------------------------------------------------------
// Ticket
// ---------------------------------------------------------------------------

pub struct TicketData<'a> {
    pub store_name: &'a str,
    pub legal_name: Option<&'a str>,
    pub store_lines: Vec<String>,
    pub legal_lines: Vec<String>,
    pub logo: Option<&'a [u8]>,
    pub ticket_no: &'a str,
    pub date: &'a str,
    pub cashier: &'a str,
    pub items: Vec<TicketItem>,
    pub subtotal_ht: i64,
    pub tax_total: i64,
    pub total: i64,
    pub decimals: u32,
    pub paid: i64,
    pub change: i64,
    pub credit_amount: i64,
    pub credit_due_date: Option<&'a str>,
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
    doc.rect(0.0, 0.0, w, 4.0, (0.04, 0.12, 0.36));
    doc.set_y(m + 4.0);
    if let Some(logo) = data.logo {
        doc.image(logo, w / 2.0 - 20.0, doc.y, 40.0, 32.0)?;
        doc.set_y(doc.y + 36.0);
    }
    doc.text_center(w / 2.0, 12.0, true, data.store_name);
    doc.set_y(doc.y + 14.0);
    if let Some(legal_name) = data.legal_name.filter(|value| !value.trim().is_empty()) {
        doc.text_center(w / 2.0, 8.0, false, legal_name);
        doc.set_y(doc.y + 10.0);
    }
    for line in data
        .store_lines
        .iter()
        .filter(|line| !line.trim().is_empty())
    {
        doc.text_center(w / 2.0, 7.0, false, line);
        doc.set_y(doc.y + 9.0);
    }
    for line in data
        .legal_lines
        .iter()
        .filter(|line| !line.trim().is_empty())
    {
        doc.text_center(w / 2.0, 6.5, false, line);
        doc.set_y(doc.y + 8.0);
    }
    doc.line(m, doc.y + 4.0, w - m, doc.y + 4.0);
    doc.set_y(doc.y + 12.0);
    doc.text(m, 7.5, true, &format!("Ticket : {}", data.ticket_no));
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
            crate::money::format_minor(data.subtotal_ht, data.decimals)
        ),
    );
    doc.set_y(doc.y + 10.0);
    doc.text(
        m,
        8.0,
        false,
        &format!(
            "TVA : {}",
            crate::money::format_minor(data.tax_total, data.decimals)
        ),
    );
    doc.set_y(doc.y + 12.0);
    doc.text(
        m,
        10.0,
        true,
        &format!(
            "TOTAL : {} {}",
            crate::money::format_minor(data.total, data.decimals),
            data.currency
        ),
    );
    doc.set_y(doc.y + 13.0);
    doc.text(
        m,
        8.0,
        false,
        &format!(
            "Payé : {}",
            crate::money::format_minor(data.paid, data.decimals)
        ),
    );
    doc.set_y(doc.y + 10.0);
    doc.text(
        m,
        8.0,
        false,
        &format!(
            "Rendu : {}",
            crate::money::format_minor(data.change, data.decimals)
        ),
    );
    if data.credit_amount > 0 {
        doc.set_y(doc.y + 10.0);
        doc.text(
            m,
            8.0,
            true,
            &format!(
                "Crédit restant : {} {}",
                crate::money::format_minor(data.credit_amount, data.decimals),
                data.currency
            ),
        );
        if let Some(due_date) = data.credit_due_date {
            doc.set_y(doc.y + 10.0);
            doc.text(m, 8.0, false, &format!("Échéance : {}", due_date));
        }
    }
    doc.set_y(doc.y + 12.0);
    let footer_y = doc.y;
    doc.line(m, doc.y + 2.0, w - m, doc.y + 2.0);
    doc.set_y(doc.y + 10.0);
    if !data.footer.is_empty() {
        for (index, line) in data.footer.lines().take(3).enumerate() {
            doc.set_y(footer_y + 10.0 + index as f32 * 8.0);
            doc.text_center(w / 2.0, 7.0, false, line);
        }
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
    use std::io::Cursor;

    #[test]
    fn test_pdf_invoice_produces_valid_bytes() {
        let mut data = InvoiceData {
            store_name: "Épicerie Test",
            store_lines: vec![
                "Lot II M 12 Antananarivo".into(),
                "Tél : 034 12 345 67".into(),
            ],
            legal_lines: vec!["NIF : 1000000001".into(), "STAT : 12345678".into()],
            legal_name: Some("SARL Epicerie Test"),
            logo: None,
            title: "FACTURE PERSONNALISEE",
            accent_color: (0.1, 0.2, 0.3),
            show_logo: true,
            show_store_contact: true,
            show_legal_info: true,
            show_customer: true,
            show_payment: true,
            show_tax_column: true,
            show_discount_column: true,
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
            decimals: 0,
            credit_amount: 2500,
            credit_due_date: Some("2026-07-15"),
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
        assert!(text.contains("FACTURE PERSONNALISEE"));
        assert!(text.contains("SOLDE A REGLER"));
        assert!(text.contains("2026-07-15"));

        let a4 = build_invoice_pdf(&data, PageFormat::A4).expect("PDF A4");
        assert!(String::from_utf8_lossy(&a4).contains("/MediaBox [0 0 595.44 841.68]"));

        data.show_store_contact = false;
        data.show_legal_info = false;
        data.show_customer = false;
        data.show_payment = false;
        data.show_tax_column = false;
        data.show_discount_column = false;
        let customized = build_invoice_pdf(&data, PageFormat::A5).expect("custom invoice");
        let text = String::from_utf8_lossy(&customized);
        assert!(!text.contains("Lot II M 12"));
        assert!(!text.contains("SARL Epicerie Test"));
        assert!(!text.contains("NIF"));
        assert!(!text.contains("Client Vola"));
        assert!(!text.contains("PAIEMENT"));
        assert_eq!(text.matches("Remise").count(), 1);
        assert!(!text.contains("TVA"));
    }

    #[test]
    fn invoice_footer_wraps_long_lines_to_page_width() {
        let lines = invoice_footer_lines("une phrase de plusieurs mots à répartir", 16);
        assert_eq!(lines, ["une phrase de", "plusieurs mots à", "répartir"]);
    }

    #[test]
    fn test_pdf_ticket_and_report() {
        let ticket = TicketData {
            store_name: "Epi-Bar Test",
            legal_name: Some("Epi-Bar Test SARL"),
            store_lines: vec!["Tél : 034 00 000 00".into()],
            legal_lines: vec!["NIF : 1000000001".into()],
            logo: None,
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
            decimals: 0,
            paid: 7000,
            change: 0,
            credit_amount: 2000,
            credit_due_date: Some("2026-07-15"),
            currency: "Ar",
            footer: "Merci !",
        };
        let bytes = build_ticket_pdf(&ticket, PageFormat::Ticket80).expect("ticket");
        assert!(bytes.len() > 800);
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("VTE-2026-000123"));
        assert!(text.contains("Cr\\351dit restant"));
        assert!(text.contains("2026-07-15"));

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

    #[test]
    fn invoice_embeds_uploaded_store_logo() {
        let logo = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            2,
            2,
            image::Rgb([20, 50, 90]),
        ));
        let mut encoded_logo = Cursor::new(Vec::new());
        logo.write_to(&mut encoded_logo, image::ImageFormat::Png)
            .expect("encode test logo");
        let data = InvoiceData {
            store_name: "Magasin",
            legal_name: None,
            store_lines: vec![],
            legal_lines: vec![],
            logo: Some(encoded_logo.get_ref()),
            title: "FACTURE",
            accent_color: (0.04, 0.12, 0.36),
            show_logo: true,
            show_store_contact: true,
            show_legal_info: true,
            show_customer: true,
            show_payment: true,
            show_tax_column: true,
            show_discount_column: true,
            invoice_no: "FAC-1",
            date: "18/12/2026",
            customer_name: None,
            customer_lines: vec![],
            items: vec![],
            subtotal_ht: 0,
            discount_total: 0,
            tax_total: 0,
            total: 0,
            decimals: 0,
            credit_amount: 0,
            credit_due_date: None,
            currency: "Ar",
            payment_summary: "",
            footer: "",
        };

        let pdf = build_invoice_pdf(&data, PageFormat::A4).expect("invoice with logo");
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.contains("/Subtype /Image"));
        assert!(text.contains("/Im0"));
        assert!(text.contains("/ASCIIHexDecode"));
    }
}
