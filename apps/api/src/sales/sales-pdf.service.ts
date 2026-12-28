import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { DomainError, ErrorCodes } from '@erp/domain-core';
import type { RequestContext } from '../common/context';
import { DeliveriesService } from './deliveries.service';
import { SalesInvoicesService } from './sales-invoices.service';
import { ReceiptsService } from './receipts.service';

/**
 * Comprobantes en PDF para mandar al cliente (remito, factura con CAE, recibo).
 * Solo se generan sobre documentos emitidos: una factura sin CAE o un recibo anulado no se descargan.
 */
export interface PdfFile {
  buffer: Buffer;
  fileName: string;
}

const TAX: Record<string, string> = {
  RI: 'IVA Responsable inscripto',
  MONOTRIBUTO: 'Responsable monotributo',
  EXENTO: 'IVA exento',
  CONSUMIDOR_FINAL: 'Consumidor final',
  NO_ALCANZADO: 'No alcanzado',
};

const money = (v: string | number) =>
  `$ ${Number(v).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (v: string | number) => Number(v).toLocaleString('es-AR', { maximumFractionDigits: 4 });
const date = (d: Date | string | null | undefined) => {
  if (!d) return '—';
  const iso = typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  return iso.split('-').reverse().join('/');
};
const pad = (n: number, w: number) => String(n).padStart(w, '0');
const safe = (s: string) => s.replace(/[^\w.-]+/g, '-');

type Doc = PDFKit.PDFDocument;
interface Col {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function render(build: (doc: Doc) => void, title: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: title } });
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

/** Encabezado: emisor a la izquierda, letra al centro, tipo y número a la derecha. */
function header(
  doc: Doc,
  company: { legalName: string; cuit: string; address: string | null; taxCondition?: string; grossIncome?: string | null; activityStart?: Date | string | null } | null,
  title: string,
  number: string,
  letter: string,
  meta: string[],
) {
  const top = 40;
  const right = doc.page.width - 40;
  doc.font('Helvetica-Bold').fontSize(13).text(company?.legalName ?? '', 40, top, { width: 220 });
  doc.font('Helvetica').fontSize(9).fillColor('#444444');
  if (company?.address) doc.text(company.address, { width: 220 });
  doc.text(`CUIT ${company?.cuit ?? ''}`, { width: 220 });
  if (company?.taxCondition) doc.text(TAX[company.taxCondition] ?? company.taxCondition, { width: 220 });
  if (company?.grossIncome) doc.text(`Ingresos brutos: ${company.grossIncome}`, { width: 220 });
  if (company?.activityStart) doc.text(`Inicio de actividades: ${date(company.activityStart)}`, { width: 220 });
  const mid = doc.page.width / 2;
  doc.fillColor('#000000').lineWidth(1.5).rect(mid - 22, top, 44, 44).stroke();
  doc.font('Helvetica-Bold').fontSize(26).text(letter, mid - 22, top + 9, { width: 44, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(13).text(title, mid + 40, top, { width: right - mid - 40, align: 'right' });
  doc.font('Helvetica').fontSize(10).text(number, { width: right - mid - 40, align: 'right' });
  doc.fontSize(9).fillColor('#444444');
  for (const m of meta) doc.text(m, { width: right - mid - 40, align: 'right' });
  doc.fillColor('#000000');
  const y = Math.max(doc.y, top + 60) + 10;
  doc.moveTo(40, y).lineTo(right, y).lineWidth(0.5).strokeColor('#999999').stroke().strokeColor('#000000');
  doc.y = y + 10;
}

function party(doc: Doc, label: string, p: { legalName: string; code?: string | null; taxId?: string | null; taxCondition?: string | null } | null, extra: string[] = []) {
  doc.font('Helvetica-Bold').fontSize(10).text(`${label}: ${p?.legalName ?? ''}`, 40);
  doc.font('Helvetica').fontSize(9).fillColor('#444444');
  const parts = [p?.taxId ? `CUIT/DNI ${p.taxId}` : null, p?.taxCondition ? (TAX[p.taxCondition] ?? p.taxCondition) : null, ...extra].filter(Boolean);
  if (parts.length) doc.text(parts.join(' · '));
  doc.fillColor('#000000').moveDown(0.8);
}

function table(doc: Doc, cols: Col[], rows: string[][]) {
  const left = 40;
  const drawRow = (cells: string[], bold: boolean) => {
    const y = doc.y;
    let x = left;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    const heights = cells.map((c, i) => doc.heightOfString(c, { width: cols[i]!.width - 6 }));
    const h = Math.max(...heights, 10);
    if (y + h + 6 > doc.page.height - 60) {
      doc.addPage();
      return drawRow(cells, bold);
    }
    cells.forEach((c, i) => {
      doc.text(c, x + 3, y + 3, { width: cols[i]!.width - 6, align: cols[i]!.align ?? 'left' });
      x += cols[i]!.width;
    });
    doc.y = y + h + 6;
    doc.moveTo(left, doc.y).lineTo(left + cols.reduce((a, c) => a + c.width, 0), doc.y).lineWidth(0.3).strokeColor('#cccccc').stroke().strokeColor('#000000');
  };
  drawRow(cols.map((c) => c.label), true);
  for (const r of rows) drawRow(r, false);
  doc.moveDown(0.6);
}

function totals(doc: Doc, rows: [string, string, boolean?][]) {
  const right = doc.page.width - 40;
  for (const [label, value, bold] of rows) {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9.5);
    doc.text(label, right - 260, y, { width: 150, align: 'right' });
    doc.text(value, right - 105, y, { width: 105, align: 'right' });
    doc.moveDown(0.2);
  }
  doc.moveDown(0.6);
}

function note(doc: Doc, text: string) {
  doc.font('Helvetica').fontSize(8.5).fillColor('#555555').text(text, 40, doc.y, { width: doc.page.width - 80 });
  doc.fillColor('#000000').moveDown(0.5);
}

@Injectable()
export class SalesPdfService {
  constructor(
    private readonly deliveries: DeliveriesService,
    private readonly invoices: SalesInvoicesService,
    private readonly receipts: ReceiptsService,
  ) {}

  async delivery(ctx: RequestContext, id: string): Promise<PdfFile> {
    const n = await this.deliveries.detail(ctx, id);
    if (n.status === 'VOIDED') throw new DomainError(ErrorCodes.VALIDACION, 'El remito está anulado: no se puede descargar.');
    const buffer = await render((doc) => {
      header(doc, n.company, 'Remito', n.number, 'R', [`Fecha ${date(n.issueDate)}`, 'Documento no válido como factura']);
      party(doc, 'Cliente', n.customer, [n.order?.deliveryAddress ? `Entrega: ${n.order.deliveryAddress}` : '', n.order ? `Pedido ${n.order.number}` : ''].filter(Boolean));
      table(
        doc,
        [
          { label: 'Código', width: 140 },
          { label: 'Artículo', width: 300 },
          { label: 'Cantidad', width: 75, align: 'right' },
        ],
        n.lines.map((l) => [l.sku ?? '', l.name ?? '', qty(l.qty)]),
      );
      totals(doc, [['Total de prendas', qty(n.lines.reduce((a, l) => a + Number(l.qty), 0)), true]]);
      const extra = [n.packages ? `Bultos: ${n.packages}` : '', n.carrier ? `Transporte: ${n.carrier}` : '', n.notes ?? ''].filter(Boolean);
      if (extra.length) note(doc, extra.join(' · '));
      doc.moveDown(3);
      note(doc, 'Recibí conforme: ____________________________     Aclaración: ____________________________     Fecha: ____/____/______');
    }, `Remito ${n.number}`);
    return { buffer, fileName: `remito-${safe(n.number)}.pdf` };
  }

  async invoice(ctx: RequestContext, id: string): Promise<PdfFile> {
    const d = await this.invoices.detail(ctx, id);
    if (d.status !== 'POSTED' || !d.number) {
      throw new DomainError(ErrorCodes.VALIDACION, 'El comprobante todavía no está autorizado (sin CAE): se puede descargar cuando Administración lo emita.');
    }
    const letter = d.docType.slice(-1);
    const number = `${pad(d.pointOfSale, 5)}-${pad(d.number, 8)}`;
    const discriminates = letter === 'A';
    const internal = letter === 'X';
    const buffer = await render((doc) => {
      header(doc, d.company, d.label.replace(/ [ABCX]$/, ''), `N° ${number}`, letter, [
        `Fecha ${date(d.issueDate)}`,
        d.dueDate ? `Vencimiento ${date(d.dueDate)}` : '',
        internal ? 'Documento no válido como factura' : '',
      ].filter(Boolean));
      party(doc, 'Cliente', d.party, d.related ? [`Asociado a ${d.related.docType} ${pad(d.related.pointOfSale, 5)}-${pad(d.related.number ?? 0, 8)}`] : []);
      const rows = d.lines.map((l) => {
        const gross = (v: string) => (discriminates ? Number(v) : Number(v) * (1 + Number(l.vatRate) / 100));
        const price = gross(l.unitPrice);
        const amount = discriminates ? Number(l.net) : Number(l.net) + Number(l.vat);
        return [l.sku ? `${l.sku} ${l.description}` : l.description, qty(l.qty), money(price), Number(l.discountPct) ? `${qty(l.discountPct)} %` : '—', money(amount)];
      });
      table(
        doc,
        [
          { label: 'Descripción', width: 245 },
          { label: 'Cant.', width: 50, align: 'right' },
          { label: 'Precio unit.', width: 85, align: 'right' },
          { label: 'Bonif.', width: 50, align: 'right' },
          { label: 'Importe', width: 85, align: 'right' },
        ],
        rows,
      );
      totals(doc, [
        ...(discriminates
          ? ([
              ['Neto gravado', money(d.netTotal)],
              ['IVA', money(d.vatTotal)],
            ] as [string, string][])
          : []),
        ...(Number(d.otherTaxes) ? ([['Otros tributos', money(d.otherTaxes)]] as [string, string][]) : []),
        ['Total', money(d.total), true],
      ]);
      if (letter === 'B' && Number(d.vatTotal)) note(doc, `Régimen de Transparencia Fiscal al Consumidor (Ley 27.743): IVA contenido ${money(d.vatTotal)}.`);
      if (d.cae) note(doc, `CAE ${d.cae} · Vencimiento CAE ${date(d.caeDueDate)}`);
    }, `${d.label} ${number}`);
    return { buffer, fileName: `${safe(d.label.toLowerCase())}-${number}.pdf` };
  }

  async receipt(ctx: RequestContext, id: string): Promise<PdfFile> {
    const r = await this.receipts.detail(ctx, id);
    if (r.status !== 'POSTED') throw new DomainError(ErrorCodes.VALIDACION, 'El recibo está anulado: no se puede descargar.');
    const buffer = await render((doc) => {
      header(doc, r.company, 'Recibo', r.number, 'X', [`Fecha ${date(r.date)}`, 'Documento no válido como factura']);
      party(doc, 'Recibimos de', r.customer);
      table(
        doc,
        [
          { label: 'Medio de pago', width: 330 },
          { label: 'Importe', width: 185, align: 'right' },
        ],
        r.payments.map((p) => [[p.label, p.account].filter(Boolean).join(' · '), money(p.amount)]),
      );
      totals(doc, [['Total recibido', money(r.total), true]]);
      if (r.allocations.length) {
        doc.font('Helvetica-Bold').fontSize(10).text('Aplicado a', 40).moveDown(0.3);
        table(
          doc,
          [
            { label: 'Comprobante', width: 330 },
            { label: 'Importe', width: 185, align: 'right' },
          ],
          r.allocations.map((a) => [a.document ?? '', money(a.amount)]),
        );
      }
      if (Number(r.unapplied)) note(doc, `Saldo a favor del cliente (sin aplicar): ${money(r.unapplied)}.`);
      if (r.notes) note(doc, r.notes);
    }, `Recibo ${r.number}`);
    return { buffer, fileName: `recibo-${safe(r.number)}.pdf` };
  }
}
