import { jsPDF } from 'jspdf';
import type { LicenseRecord } from '../types/varotra';
import { formatDateShort } from './constants';

export function downloadLicensePdf(license: LicenseRecord): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Navy header band
  doc.setFillColor(11, 31, 58);
  doc.rect(0, 0, 210, 42, 'F');

  // Orange accent strip
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 42, 210, 2.5, 'F');

  // Brand title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('VAROTRA', 20, 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.text('CERTIFICAT OFFICIEL DE LICENCE LOGICIELLE', 20, 31);

  doc.setFontSize(9.5);
  doc.text(`Réf : ${license.trackingNumber || license.id || 'N/A'}`, 190, 22, { align: 'right' });
  doc.text(`Statut : ${license.status.toUpperCase()}`, 190, 30, { align: 'right' });

  // Key Highlight Card
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(20, 58, 170, 32, 3, 3, 'FD');

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('CLÉ DE LICENCE OFFICIELLE', 105, 67, { align: 'center' });

  doc.setTextColor(11, 31, 58);
  doc.setFont('courier', 'bold');
  doc.setFontSize(18);
  doc.text(license.licenseKey, 105, 80, { align: 'center' });

  // Details Table
  const startY = 104;
  const rows: [string, string][] = [
    ['Offre commerciale', license.planCode],
    ['Établissement principal', license.businessName || '—'],
    ['Propriétaire / Compte', license.ownerName || license.ownerEmail],
    ['Adresse e-mail', license.ownerEmail],
    ['Appareils autorisés', `${license.maxDevices} appareil(s)`],
    ['Magasins autorisés', `${license.maxStores} magasin(s)`],
    ['Date d’activation', formatDateShort(license.activatedAt)],
    ['Date d’expiration', formatDateShort(license.expiresAt)],
    ['Empreinte serveur', license.signature || 'Signée côté serveur'],
  ];

  doc.setFont('helvetica', 'normal');
  rows.forEach(([label, value], idx) => {
    const y = startY + idx * 12;
    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(20, y - 6.5, 170, 10.5, 'F');
    }
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(10);
    doc.text(label, 24, y);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', idx === 0 || idx === 7 ? 'bold' : 'normal');
    doc.text(value, 186, y, { align: 'right' });
  });

  // Security Notice
  const noteY = startY + rows.length * 12 + 12;
  doc.setDrawColor(226, 232, 240);
  doc.line(20, noteY, 190, noteY);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    'Cette clé est personnelle et liée à votre compte propriétaire Varotra. Toute activation est vérifiée côté serveur.',
    20,
    noteY + 9,
  );
  doc.text(
    'Conservez ce certificat en lieu sûr et ne partagez pas votre clé publiquement.',
    20,
    noteY + 15,
  );

  // Footer
  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8.5);
  doc.text(
    `© ${new Date().getFullYear()} Varotra — Portail officiel : https://varotra.site — Support : contact@varotra.site`,
    105,
    280,
    { align: 'center' },
  );

  doc.save(`Varotra-Licence-${license.planCode}-${license.licenseKey.slice(-4)}.pdf`);
}
