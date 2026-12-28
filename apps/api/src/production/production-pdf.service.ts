import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { DomainError, ErrorCodes } from '@erp/domain-core';
import type { Tx } from '../prisma/prisma.service';
import type { RequestContext } from '../common/context';
import { UnitOfWork } from '../common/unit-of-work';

/**
 * Instructivo de producción en PDF, para llevar al taller cuando no está la encargada: qué prenda se hace,
 * cuántas por talle y acabado, con qué materiales y cuánto consume cada una, y cómo se hace cada etapa.
 * Se descarga desde la orden (completo o de una etapa) o desde la ficha técnica (versión vigente).
 */
export interface PdfFile {
  buffer: Buffer;
  fileName: string;
}

type Doc = PDFKit.PDFDocument;
const qty = (v: string | number) => Number(v).toLocaleString('es-AR', { maximumFractionDigits: 4 });
const date = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('/') : '—');
const safe = (s: string) => s.replace(/[^\w.-]+/g, '-');

interface Data {
  title: string;
  companyName: string;
  product: { code: string; name: string };
  versionNo: number;
  order: { number: string; dueDate: Date | null; notes: string | null } | null;
  grid: { sizes: string[]; rows: { name: string; qty: number[] }[] } | null;
  materials: { name: string; uom: string; detail: string; waste: string }[];
  general: string | null;
  laborMinutes: string | null;
  stages: { name: string; workshop: string | null; text: string | null }[];
}

function render(d: Data): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: d.title } });
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc, d);
    doc.end();
  });
}

const W = (doc: Doc) => doc.page.width - 80;
function ensure(doc: Doc, h: number) {
  if (doc.y + h > doc.page.height - 50) doc.addPage();
}
function heading(doc: Doc, text: string) {
  ensure(doc, 40);
  doc.moveDown(0.6).font('Helvetica-Bold').fontSize(12).fillColor('#000000').text(text, 40, doc.y, { width: W(doc) });
  doc.moveTo(40, doc.y + 2).lineTo(40 + W(doc), doc.y + 2).lineWidth(0.5).strokeColor('#999999').stroke().strokeColor('#000000');
  doc.moveDown(0.5);
}
function para(doc: Doc, text: string, opts: { muted?: boolean; size?: number } = {}) {
  doc.font('Helvetica').fontSize(opts.size ?? 10).fillColor(opts.muted ? '#555555' : '#000000').text(text, 40, doc.y, { width: W(doc), lineGap: 2 });
  doc.fillColor('#000000');
}
function table(doc: Doc, widths: number[], header: string[], rows: string[][], alignRightFrom = 1) {
  const row = (cells: string[], bold: boolean) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: widths[i]! - 6 })), 10);
    ensure(doc, h + 8);
    const y = doc.y;
    let x = 40;
    cells.forEach((c, i) => {
      doc.text(c, x + 3, y + 3, { width: widths[i]! - 6, align: i >= alignRightFrom ? 'right' : 'left' });
      x += widths[i]!;
    });
    doc.y = y + h + 6;
    doc.moveTo(40, doc.y).lineTo(40 + widths.reduce((a, b) => a + b, 0), doc.y).lineWidth(0.3).strokeColor('#cccccc').stroke().strokeColor('#000000');
  };
  row(header, true);
  for (const r of rows) row(r, false);
  doc.moveDown(0.4);
}

function build(doc: Doc, d: Data) {
  doc.font('Helvetica').fontSize(9).fillColor('#555555').text(d.companyName, 40, 40);
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#000000').text(d.title, 40, doc.y + 2, { width: W(doc) });
  doc.font('Helvetica').fontSize(10).text(`${d.product.code} · ${d.product.name} · ficha técnica v${d.versionNo}`, { width: W(doc) });
  if (d.order) doc.text(`Orden ${d.order.number} · entrega ${date(d.order.dueDate)}`, { width: W(doc) });
  doc.fillColor('#555555').fontSize(8.5).text(`Impreso el ${date(new Date())}. Ante cualquier duda, consultar a la encargada de producción.`, { width: W(doc) }).fillColor('#000000');

  if (d.grid && d.grid.rows.length) {
    heading(doc, 'Prendas a fabricar (por talle y acabado)');
    const first = 120;
    const rest = Math.min(60, (W(doc) - first - 60) / Math.max(1, d.grid.sizes.length));
    const widths = [first, ...d.grid.sizes.map(() => rest), 60];
    const rows = d.grid.rows.map((r) => [r.name, ...r.qty.map((q) => (q ? String(q) : '—')), String(r.qty.reduce((a, b) => a + b, 0))]);
    const totals = d.grid.sizes.map((_, i) => d.grid!.rows.reduce((a, r) => a + (r.qty[i] ?? 0), 0));
    rows.push(['Total', ...totals.map(String), String(totals.reduce((a, b) => a + b, 0))]);
    table(doc, widths, ['Acabado \\ Talle', ...d.grid.sizes, 'Total'], rows);
  }

  if (d.materials.length) {
    heading(doc, 'Materiales por prenda (según la ficha técnica)');
    table(doc, [190, 210, 50, 65], ['Material', 'Consumo por prenda', 'Unidad', 'Merma'], d.materials.map((m) => [m.name, m.detail, m.uom, m.waste]), 3);
  }

  if (d.general || d.laborMinutes) {
    heading(doc, 'Indicaciones generales');
    if (d.general) para(doc, d.general);
    if (d.laborMinutes) para(doc, `Tiempo de confección previsto: ${qty(d.laborMinutes)} minutos por prenda.`, { muted: true });
  }

  for (const [i, s] of d.stages.entries()) {
    heading(doc, `${d.stages.length > 1 ? `${i + 1}. ` : ''}Etapa: ${s.name}${s.workshop ? ` (taller: ${s.workshop})` : ''}`);
    para(doc, s.text?.trim() ? s.text : 'Sin instructivo cargado para esta etapa. Cargalo en la ficha técnica del modelo (Recorrido de etapas → Instructivo).', { muted: !s.text?.trim() });
  }

  ensure(doc, 60);
  doc.moveDown(2);
  para(doc, 'Controló: ______________________________     Fecha: ____/____/______     Observaciones: ______________________________', { muted: true, size: 8.5 });
}

@Injectable()
export class ProductionPdfService {
  constructor(private readonly uow: UnitOfWork) {}

  /** Instructivo de una orden: completo o de una sola etapa. */
  order(ctx: RequestContext, orderId: string, stageId?: string | null): Promise<PdfFile> {
    return this.uow.run(ctx, async (tx) => {
      const o = await tx.productionOrder.findUnique({ where: { id: orderId }, include: { lines: true, stages: { orderBy: { sortOrder: 'asc' } } } });
      if (!o) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'La orden no existe.', 404);
      if (!o.techSheetVersionId) throw new DomainError(ErrorCodes.VALIDACION, 'La orden todavía no está liberada: el instructivo sale de la ficha técnica que se congela al liberar.');
      const version = await tx.techSheetVersion.findUniqueOrThrow({ where: { id: o.techSheetVersionId }, include: { materials: { orderBy: { sortOrder: 'asc' } } } });
      const product = await tx.product.findUniqueOrThrow({ where: { id: o.productId } });
      const variants = await tx.productVariant.findMany({ where: { productId: o.productId } });
      const [sizes, colors] = await Promise.all([
        tx.size.findMany({ where: { sizeScaleId: product.sizeScaleId }, orderBy: { sortOrder: 'asc' } }),
        tx.color.findMany(),
      ]);
      const usedSizes = sizes.filter((s) => o.lines.some((l) => variants.find((v) => v.itemId === l.variantItemId)?.sizeId === s.id));
      const usedColors = colors.filter((c) => o.lines.some((l) => variants.find((v) => v.itemId === l.variantItemId)?.colorId === c.id));
      const grid = {
        sizes: usedSizes.map((s) => s.code),
        rows: usedColors.map((c) => ({
          name: c.name,
          qty: usedSizes.map((s) => {
            const v = variants.find((x) => x.sizeId === s.id && x.colorId === c.id);
            const l = v ? o.lines.find((x) => x.variantItemId === v.itemId) : null;
            return l ? Number(l.plannedQty) : 0;
          }),
        })),
      };
      const stageRows = o.stages.filter((s) => !stageId || s.stageId === stageId);
      if (stageId && !stageRows.length) throw new DomainError(ErrorCodes.VALIDACION, 'La etapa no forma parte del recorrido de esta orden.');
      const data = await this.common(tx, ctx, product, version, grid, stageRows.map((s) => ({ stageId: s.stageId, workshopId: s.workshopId })), { number: o.number, dueDate: o.dueDate, notes: o.notes });
      const stageName = stageId ? data.stages[0]?.name : null;
      data.title = stageName ? `Instructivo · ${stageName}` : 'Instructivo de producción';
      const buffer = await render(data);
      return { buffer, fileName: `instructivo-${safe(o.number)}${stageName ? `-${safe(stageName.toLowerCase())}` : ''}.pdf` };
    });
  }

  /** Instructivo de la versión vigente de la ficha técnica (sin cantidades). */
  sheet(ctx: RequestContext, productId: string): Promise<PdfFile> {
    return this.uow.run(ctx, async (tx) => {
      const product = await tx.product.findUnique({ where: { id: productId } });
      if (!product) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El modelo no existe.', 404);
      const sheet = await tx.techSheet.findUnique({ where: { productId } });
      if (!sheet?.currentVersionId) throw new DomainError(ErrorCodes.VALIDACION, 'El modelo no tiene una ficha técnica activa.');
      const version = await tx.techSheetVersion.findUniqueOrThrow({ where: { id: sheet.currentVersionId }, include: { materials: { orderBy: { sortOrder: 'asc' } } } });
      const stageIds = version.stageIds.length ? version.stageIds : (await tx.productionStage.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } })).map((s) => s.id);
      const data = await this.common(tx, ctx, product, version, null, stageIds.map((id) => ({ stageId: id, workshopId: null })), null);
      data.title = 'Instructivo de la prenda';
      const buffer = await render(data);
      return { buffer, fileName: `instructivo-${safe(product.code)}-v${version.versionNo}.pdf` };
    });
  }

  private async common(
    tx: Tx,
    ctx: RequestContext,
    product: { code: string; name: string; sizeScaleId: string },
    version: { versionNo: number; instructions: string | null; laborMinutes: unknown; stageInstructions: unknown; materials: { materialItemId: string | null; byGarmentColor: boolean; colorMap: unknown; qtyPerUnit: unknown; sizeQty: unknown; wastePct: unknown; notes: string | null }[] },
    grid: Data['grid'],
    stages: { stageId: string; workshopId: string | null }[],
    order: Data['order'],
  ): Promise<Data> {
    const ids = [...new Set(version.materials.flatMap((m) => [m.materialItemId, ...Object.values((m.colorMap ?? {}) as Record<string, string>)]).filter((x): x is string => !!x))];
    const [items, colors, sizes, stageDefs, workshops, company] = await Promise.all([
      tx.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, baseUomId: true } }),
      tx.color.findMany(),
      tx.size.findMany({ where: { sizeScaleId: product.sizeScaleId }, orderBy: { sortOrder: 'asc' } }),
      tx.productionStage.findMany({ where: { id: { in: stages.map((s) => s.stageId) } } }),
      tx.party.findMany({ where: { id: { in: stages.map((s) => s.workshopId).filter((x): x is string => !!x) } }, select: { id: true, legalName: true } }),
      tx.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { legalName: true, tradeName: true } }),
    ]);
    const uoms = await tx.uom.findMany({ where: { id: { in: items.map((i) => i.baseUomId) } } });
    const itemName = (id: string) => items.find((i) => i.id === id)?.name ?? '';
    const uomOf = (id: string) => uoms.find((u) => u.id === items.find((i) => i.id === id)?.baseUomId)?.code ?? '';
    const materials = version.materials.map((m) => {
      const sizeQty = (m.sizeQty ?? {}) as Record<string, string>;
      const bySize = Object.keys(sizeQty).length
        ? sizes.filter((s) => sizeQty[s.id] !== undefined).map((s) => `${s.code}: ${qty(sizeQty[s.id]!)}`).join(' · ')
        : qty(String(m.qtyPerUnit));
      const map = (m.colorMap ?? {}) as Record<string, string>;
      const name = m.byGarmentColor
        ? Object.entries(map).map(([c, id]) => `${colors.find((x) => x.id === c)?.name ?? ''}: ${itemName(id)}`).join('\n')
        : itemName(m.materialItemId!);
      const first = m.byGarmentColor ? Object.values(map)[0] : m.materialItemId;
      return { name: m.notes ? `${name}\n(${m.notes})` : name, uom: first ? uomOf(first) : '', detail: bySize, waste: `${qty(String(m.wastePct))} %` };
    });
    const texts = (version.stageInstructions ?? {}) as Record<string, string>;
    return {
      title: '',
      companyName: company.tradeName || company.legalName,
      product,
      versionNo: version.versionNo,
      order,
      grid,
      materials,
      general: [version.instructions, order?.notes ? `Observaciones de la orden: ${order.notes}` : null].filter(Boolean).join('\n\n') || null,
      laborMinutes: version.laborMinutes ? String(version.laborMinutes) : null,
      stages: stages.map((s) => ({
        name: stageDefs.find((x) => x.id === s.stageId)?.name ?? 'Etapa',
        workshop: workshops.find((w) => w.id === s.workshopId)?.legalName ?? null,
        text: texts[s.stageId] ?? null,
      })),
    };
  }
}
