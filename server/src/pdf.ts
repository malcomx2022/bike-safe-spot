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
    doc.moveDown(0.3);
    doc.fillColor(gray).fontSize(9).text('Statut : Payé', { align: 'right' });

    // Footer
    doc.moveDown(4);
    doc.fillColor(gray).fontSize(8).text(
      'Merci d\'avoir utilisé BikeConciergerie. Ce reçu est généré automatiquement et fait foi de votre paiement.',
      { align: 'center' },
    );

    doc.end();
  });
}
