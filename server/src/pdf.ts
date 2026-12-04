import PDFDocument from 'pdfkit';

export interface ReceiptData {
  reservationId: string;
  issuedAt: Date;
  customerName: string;
  customerEmail: string;
  conciergeName: string;
  conciergeAddress: string;
  startDate: Date;
  endDate: Date;
  total: number;
  currency: string;
  /** Déjà rendu au cycliste (annulation avec frais, litige partiel). */
  refunded?: number;
  /** Objet du reçu quand ce n'est pas la réservation elle-même (ex. dépassement). */
  label?: string;
}

function fmtDate(d: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(d);
}

function fmtMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: currency.toUpperCase() }).format(amount);
}

/** Renders a one-page PDF receipt for a paid reservation and returns it as a Buffer. */
export function generateReceiptPdf(data: ReceiptData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const green = '#16a34a';
    const gray = '#6b7280';

    // Header
    doc.fillColor(green).fontSize(24).text('BikeConciergerie', { continued: false });
    doc.moveDown(0.2);
    doc.fillColor(gray).fontSize(11).text('Reçu de paiement');
    doc.moveDown(1);

    // Receipt meta
    doc.fillColor('#111827').fontSize(10);
    doc.text(`Reçu n° : ${data.reservationId}`);
    doc.text(`Émis le : ${fmtDate(data.issuedAt)}`);
    doc.moveDown(1);

    // Customer
    doc.fillColor(green).fontSize(12).text('Client');
    doc.fillColor('#111827').fontSize(10);
    doc.text(data.customerName || data.customerEmail);
    doc.text(data.customerEmail);
    doc.moveDown(1);

    // Service
    doc.fillColor(green).fontSize(12).text('Prestation');
    doc.fillColor('#111827').fontSize(10);
    if (data.label) doc.text(`Objet : ${data.label}`);
    doc.text(`Conciergerie : ${data.conciergeName}`);
    if (data.conciergeAddress) doc.text(`Adresse : ${data.conciergeAddress}`);
    doc.text(`Début : ${fmtDate(data.startDate)}`);
    doc.text(`Fin : ${fmtDate(data.endDate)}`);
    doc.moveDown(1);

    // Total box
    doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#e5e7eb').stroke();
    doc.moveDown(0.6);
    doc.fillColor('#111827').fontSize(14).text('Total payé', 50, doc.y, { continued: true });
    doc.fillColor(green).text(`   ${fmtMoney(data.total, data.currency)}`, { align: 'right' });
    const refunded = data.refunded ?? 0;
    if (refunded > 0) {
      doc.moveDown(0.3);
      doc.fillColor('#111827').fontSize(11).text('Remboursé', 50, doc.y, { continued: true });
      doc.text(`   −${fmtMoney(refunded, data.currency)}`, { align: 'right' });
      doc.fontSize(12).text('Net payé', 50, doc.y, { continued: true });
      doc.fillColor(green).text(`   ${fmtMoney(Math.round((data.total - refunded) * 100) / 100, data.currency)}`, {
        align: 'right',
      });
    }
    doc.moveDown(0.3);
    doc.fillColor(gray).fontSize(9).text(refunded > 0 ? 'Statut : Partiellement remboursé' : 'Statut : Payé', {
      align: 'right',
    });

    // Footer
    doc.moveDown(4);
    doc.fillColor(gray).fontSize(8).text(
      'Merci d\'avoir utilisé BikeConciergerie. Ce reçu est généré automatiquement et fait foi de votre paiement.',
      { align: 'center' },
    );

    doc.end();
  });
}

export interface BordereauLine {
  reservationId: string;
  conciergeName: string;
  date: Date;
  grossAmount: number; // total réservation
  commissionAmount: number; // part plateforme
  payoutAmount: number; // net owner
}

export interface BordereauData {
  reference: string;
  issuedAt: Date;
  status: string;
  ownerName: string;
  ownerEmail: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  currency: string;
  lines: BordereauLine[];
  /** Net viré, pénalités déduites. */
  total: number;
  /** Pénalités d'annulation compensées sur ce versement (0 : rien n'est affiché). */
  penalties?: number;
}

/** Renders a payout remittance slip (bordereau de reversement) as a PDF Buffer. */
export function generatePayoutBordereauPdf(data: BordereauData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const green = '#16a34a';
    const gray = '#6b7280';
    const left = 50;
    const right = 545;

    // Header
    doc.fillColor(green).fontSize(24).text('BikeConciergerie');
    doc.moveDown(0.2);
    doc.fillColor(gray).fontSize(11).text('Bordereau de reversement');
    doc.moveDown(1);

    // Meta
    doc.fillColor('#111827').fontSize(10);
    doc.text(`Référence : ${data.reference}`);
    doc.text(`Émis le : ${fmtDate(data.issuedAt)}`);
    doc.text(`Statut : ${data.status}`);
    if (data.periodStart || data.periodEnd) {
      const from = data.periodStart ? fmtDate(data.periodStart) : '—';
      const to = data.periodEnd ? fmtDate(data.periodEnd) : '—';
      doc.text(`Période : ${from} → ${to}`);
    }
    doc.moveDown(1);

    // Owner
    doc.fillColor(green).fontSize(12).text('Bénéficiaire');
    doc.fillColor('#111827').fontSize(10);
    doc.text(data.ownerName || data.ownerEmail);
    doc.text(data.ownerEmail);
    doc.moveDown(1);

    // Table header
    doc.fillColor(green).fontSize(12).text('Détail des commissions');
    doc.moveDown(0.4);
    const cols = { res: left, date: 170, gross: 280, comm: 370, net: 470 };
    doc.fillColor(gray).fontSize(9);
    doc.text('Réservation', cols.res, doc.y, { continued: false });
    const headerY = doc.y - 11;
    doc.text('Date', cols.date, headerY);
    doc.text('Montant', cols.gross, headerY, { width: 80, align: 'right' });
    doc.text('Commission', cols.comm, headerY, { width: 80, align: 'right' });
    doc.text('Net', cols.net, headerY, { width: 75, align: 'right' });
    doc.moveTo(left, doc.y + 2).lineTo(right, doc.y + 2).strokeColor('#e5e7eb').stroke();
    doc.moveDown(0.6);

    // Rows
    doc.fillColor('#111827').fontSize(9);
    for (const line of data.lines) {
      const y = doc.y;
      doc.text(`#${line.reservationId.slice(0, 8)}`, cols.res, y);
      doc.text(new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short' }).format(line.date), cols.date, y);
      doc.text(fmtMoney(line.grossAmount, data.currency), cols.gross, y, { width: 80, align: 'right' });
      doc.text(fmtMoney(line.commissionAmount, data.currency), cols.comm, y, { width: 80, align: 'right' });
      doc.text(fmtMoney(line.payoutAmount, data.currency), cols.net, y, { width: 75, align: 'right' });
      doc.moveDown(0.5);
    }

    // Total
    doc.moveTo(left, doc.y + 2).lineTo(right, doc.y + 2).strokeColor('#e5e7eb').stroke();
    doc.moveDown(0.6);
    if (data.penalties && data.penalties > 0) {
      const y = doc.y;
      doc.fillColor('#111827').fontSize(9).text("Pénalités d'annulation compensées", left, y);
      doc.text(`- ${fmtMoney(data.penalties, data.currency)}`, cols.net, y, { width: 75, align: 'right' });
      doc.moveDown(0.8);
    }
    doc.fillColor('#111827').fontSize(13).text('Total à reverser', left, doc.y, { continued: true });
    doc.fillColor(green).text(`   ${fmtMoney(data.total, data.currency)}`, { align: 'right' });

    // Footer
    doc.moveDown(4);
    doc.fillColor(gray).fontSize(8).text(
      'Bordereau généré automatiquement par BikeConciergerie.',
      left,
      doc.y,
      { align: 'center' },
    );

    doc.end();
  });
}
