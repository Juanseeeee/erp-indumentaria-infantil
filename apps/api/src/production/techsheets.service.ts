import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainError, ErrorCodes, dec, roundMoney } from '@erp/domain-core';
import { estimateUnitCost, type BomLine } from '@erp/domain-production';
import type { TechSheetVersionSaveInput } from '@erp/contracts';
import type { Tx } from '../prisma/prisma.service';
import { can, RequestContext } from '../common/context';
import { readSetting } from '../common/common.service';
import { UnitOfWork } from '../common/unit-of-work';
import { AuditService } from '../common/common.service';
import { defaultVatRate } from '../common/vat';
import { PricingService } from '../sales/pricing.service';

type MaterialRow = Prisma.TechSheetMaterialGetPayload<object>;

export function toBomLines(rows: MaterialRow[]): BomLine[] {
  return rows.map((m) => ({
    materialItemId: m.materialItemId,
    byGarmentColor: m.byGarmentColor,
    colorMap: (m.colorMap ?? {}) as Record<string, string>,
    qtyPerUnit: m.qtyPerUnit.toString(),
    sizeQty: Object.fromEntries(Object.entries((m.sizeQty ?? {}) as Record<string, string>).map(([k, v]) => [k, String(v)])),
    wastePct: m.wastePct.toString(),
  }));
}

/**
 * Fichas técnicas versionadas. Una versión ACTIVE es inmutable: editar crea un borrador nuevo.
 * Las órdenes de producción guardan la versión con la que se liberaron, así los costos históricos no cambian.
 */
@Injectable()
export class TechSheetsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly audit: AuditService,
    private readonly pricing: PricingService,
  ) {}

  get(ctx: RequestContext, productId: string) {
    return this.uow.run(ctx, async (tx) => {
      const product = await tx.product.findUnique({ where: { id: productId } });
      if (!product) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El modelo no existe.', 404);
      const sheet = await tx.techSheet.findUnique({
        where: { productId },
        include: { versions: { include: { materials: { orderBy: { sortOrder: 'asc' } } }, orderBy: { versionNo: 'desc' } } },
      });
      const materialIds = [
        ...new Set(
          (sheet?.versions ?? []).flatMap((v) =>
            v.materials.flatMap((m) => [m.materialItemId, ...Object.values((m.colorMap ?? {}) as Record<string, string>)]).filter((x): x is string => !!x),
          ),
        ),
      ];
      const items = await tx.item.findMany({ where: { id: { in: materialIds } }, select: { id: true, sku: true, name: true, baseUomId: true } });
      const variants = await tx.productVariant.findMany({ where: { productId }, select: { colorId: true, sizeId: true } });
      const estimate = sheet?.currentVersionId ? await this.estimate(tx, ctx, productId, sheet.currentVersionId) : null;
      return {
        product,
        sheet: sheet
          ? {
              ...sheet,
              versions: sheet.versions.map((v) => ({
                ...v,
                laborMinutes: v.laborMinutes?.toString() ?? null,
                cutCost: v.cutCost?.toString() ?? null,
                materials: v.materials.map((m) => ({ ...m, qtyPerUnit: m.qtyPerUnit.toString(), wastePct: m.wastePct.toString() })),
              })),
            }
          : null,
        items,
        colorIds: [...new Set(variants.map((v) => v.colorId))],
        sizeIds: [...new Set(variants.map((v) => v.sizeId))],
        estimate,
      };
    });
  }

  /** Guarda el borrador: si no hay, lo crea como versión siguiente (copiando nada: se envía completo). */
  saveDraft(ctx: RequestContext, productId: string, input: TechSheetVersionSaveInput) {
    return this.uow.run(ctx, async (tx) => {
      await this.validate(tx, productId, input);
      const sheet =
        (await tx.techSheet.findUnique({ where: { productId } })) ?? (await tx.techSheet.create({ data: { companyId: ctx.companyId, productId } }));
      let draft = await tx.techSheetVersion.findFirst({ where: { techSheetId: sheet.id, status: 'DRAFT' } });
      if (!draft) {
        const last = await tx.techSheetVersion.aggregate({ where: { techSheetId: sheet.id }, _max: { versionNo: true } });
        draft = await tx.techSheetVersion.create({
          data: { companyId: ctx.companyId, techSheetId: sheet.id, versionNo: (last._max.versionNo ?? 0) + 1, createdBy: ctx.userId },
        });
      }
      await tx.techSheetMaterial.deleteMany({ where: { versionId: draft.id } });
      await tx.techSheetMaterial.createMany({
        data: input.materials.map((m, i) => ({
          companyId: ctx.companyId,
          versionId: draft!.id,
          materialItemId: m.byGarmentColor ? null : m.materialItemId!,
          byGarmentColor: m.byGarmentColor,
          colorMap: m.colorMap,
          qtyPerUnit: m.qtyPerUnit,
          sizeQty: m.sizeQty,
          wastePct: m.wastePct,
          notes: m.notes,
          sortOrder: i,
        })),
      });
      await tx.techSheetVersion.update({
        where: { id: draft.id },
        data: {
          stageIds: input.stageIds,
          instructions: input.instructions,
          laborMinutes: input.laborMinutes ?? null,
          cutCost: input.cutCost ?? null,
          // Solo se guardan los instructivos de etapas del recorrido y con texto.
          stageInstructions: Object.fromEntries(Object.entries(input.stageInstructions ?? {}).filter(([id, t]) => t && (input.stageIds.length ? input.stageIds.includes(id) : true))),
        },
      });
      await this.audit.log(tx, ctx, { entity: 'tech_sheet', entityId: sheet.id, action: 'save_draft', diff: { versionNo: draft.versionNo } });
      return { versionId: draft.id, versionNo: draft.versionNo };
    });
  }

  /** Activa el borrador: pasa a ser la versión vigente; la anterior queda archivada (no se borra). */
  activate(ctx: RequestContext, productId: string) {
    return this.uow.run(ctx, async (tx) => {
      const sheet = await tx.techSheet.findUnique({ where: { productId } });
      const draft = sheet ? await tx.techSheetVersion.findFirst({ where: { techSheetId: sheet.id, status: 'DRAFT' }, include: { materials: true } }) : null;
      if (!sheet || !draft) throw new DomainError(ErrorCodes.TRANSICION_INVALIDA, 'No hay un borrador de ficha para activar.');
      if (!draft.materials.length) throw new DomainError(ErrorCodes.VALIDACION, 'La ficha no tiene materiales.');
      // Todos los colores del modelo deben tener material en las líneas por color.
      const colors = [...new Set((await tx.productVariant.findMany({ where: { productId }, select: { colorId: true } })).map((v) => v.colorId))];
      for (const m of draft.materials.filter((x) => x.byGarmentColor)) {
        const missing = colors.filter((c) => !(m.colorMap as Record<string, string>)[c]);
        if (missing.length) {
          const names = await tx.color.findMany({ where: { id: { in: missing } }, select: { name: true } });
          throw new DomainError(ErrorCodes.VALIDACION, `Falta indicar el material para: ${names.map((n) => n.name).join(', ')}.`);
        }
      }
      await tx.techSheetVersion.updateMany({ where: { techSheetId: sheet.id, status: 'ACTIVE' }, data: { status: 'ARCHIVED' } });
      await tx.techSheetVersion.update({ where: { id: draft.id }, data: { status: 'ACTIVE', activatedAt: new Date(), activatedBy: ctx.userId } });
      await tx.techSheet.update({ where: { id: sheet.id }, data: { currentVersionId: draft.id } });
      await this.audit.log(tx, ctx, { entity: 'tech_sheet', entityId: sheet.id, action: 'activate', diff: { versionNo: draft.versionNo } });
      return { versionId: draft.id, versionNo: draft.versionNo };
    });
  }

  /** Costo estimado por variante con la versión indicada, a costo promedio actual de los materiales. */
  async estimate(tx: Tx, ctx: RequestContext, productId: string, versionId: string, workshopRate = '0') {
    const materials = await tx.techSheetMaterial.findMany({ where: { versionId } });
    const bom = toBomLines(materials);
    const materialIds = [...new Set(materials.flatMap((m) => [m.materialItemId, ...Object.values(m.colorMap as Record<string, string>)]).filter((x): x is string => !!x))];
    const costs = await tx.$queryRaw<{ item_id: string; cost: Prisma.Decimal | null }[]>`
      SELECT item_id, CASE WHEN SUM(on_hand) > 0 THEN SUM(on_hand * avg_cost) / SUM(on_hand) ELSE MAX(avg_cost) END AS cost
      FROM stock_balances WHERE item_id = ANY(${materialIds}::uuid[]) GROUP BY item_id`;
    const lastCosts = await tx.material.findMany({ where: { itemId: { in: materialIds } }, select: { itemId: true, lastCost: true } });
    const costMap: Record<string, string> = {};
    for (const id of materialIds) {
      const c = costs.find((x) => x.item_id === id)?.cost;
      costMap[id] = c && !c.isZero() ? c.toString() : (lastCosts.find((x) => x.itemId === id)?.lastCost?.toString() ?? '0');
    }
    const variants = await tx.productVariant.findMany({ where: { productId }, include: { item: { select: { sku: true } } } });
    const showCost = can(ctx, 'costs.view');
    const missingCost = materialIds.filter((id) => dec(costMap[id]!).isZero());
    // Mano de obra propia y corte por prenda (iguales para todas las variantes).
    const version = await tx.techSheetVersion.findUniqueOrThrow({ where: { id: versionId }, select: { laborMinutes: true, cutCost: true } });
    const laborRate = dec(String(await readSetting(tx, ctx.companyId, 'production.laborCostPerMinute', '0')));
    const labor = roundMoney(dec(version.laborMinutes?.toString() ?? '0').times(laborRate));
    const cutting = dec(version.cutCost?.toString() ?? '0');
    // Tarifas vigentes de los talleres para este modelo (para comparar planta propia contra taller).
    const rates = await tx.workshopRate.findMany({ where: { productId, validFrom: { lte: new Date() } }, orderBy: { validFrom: 'desc' } });
    const latestRate = new Map<string, string>();
    for (const r of rates) if (!latestRate.has(r.workshopId)) latestRate.set(r.workshopId, r.price.toString());
    const workshops = await tx.party.findMany({ where: { id: { in: [...latestRate.keys()] } }, select: { id: true, legalName: true } });
    const sale = showCost ? await this.saleReference(tx, ctx, variants.map((v) => v.itemId)) : null;
    return {
      missingCostItemIds: missingCost,
      perUnit: showCost
        ? {
            laborMinutes: version.laborMinutes?.toString() ?? null,
            laborCostPerMinute: laborRate.toString(),
            labor: labor.toString(),
            cutting: cutting.toString(),
            workshopRates: [...latestRate].map(([id, price]) => ({ workshopId: id, workshop: workshops.find((w) => w.id === id)?.legalName ?? '', price })),
            commissionPct: sale!.pct.toString(),
            priceList: sale!.listName,
          }
        : null,
      variants: variants.map((v) => {
        try {
          const e = estimateUnitCost(bom, { sizeId: v.sizeId, colorId: v.colorId }, costMap, workshopRate, { labor, cutting });
          if (!showCost) return { itemId: v.itemId, sku: v.item.sku, materials: null, total: null, error: null };
          // Comisión del vendedor sobre el precio neto de lista: es un costo más de vender la prenda.
          const net = sale!.netPrices.get(v.itemId) ?? null;
          const commission = net ? roundMoney(net.times(sale!.pct).div(100)) : null;
          const withCommission = commission ? e.total.plus(commission) : null;
          return {
            itemId: v.itemId,
            sku: v.item.sku,
            materials: e.materials.toString(),
            total: e.total.toString(),
            listPrice: net?.toString() ?? null,
            commission: commission?.toString() ?? null,
            totalWithCommission: withCommission?.toString() ?? null,
            margin: net && withCommission ? net.minus(withCommission).toString() : null,
            error: null,
          };
        } catch (err) {
          return { itemId: v.itemId, sku: v.item.sku, materials: null, total: null, error: (err as Error).message };
        }
      }),
    };
  }

  /**
   * Precio de referencia (lista por defecto o la primera mayorista, neto de IVA) y % de comisión de
   * los vendedores activos (el mayor; 10 % si no hay ninguno configurado).
   */
  private async saleReference(tx: Tx, ctx: RequestContext, itemIds: string[]) {
    const reps = await tx.salesRep.findMany({ where: { isActive: true }, select: { commissionPct: true } });
    const pct = reps.length ? reps.reduce((a, r) => (dec(r.commissionPct.toString()).gt(a) ? dec(r.commissionPct.toString()) : a), dec(0)) : dec(10);
    const defaultId = await readSetting<string | null>(tx, ctx.companyId, 'sales.defaultPriceListId', null);
    const list =
      (defaultId ? await tx.priceList.findFirst({ where: { id: defaultId, isActive: true } }) : null) ??
      (await tx.priceList.findFirst({ where: { isActive: true, kind: 'WHOLESALE' }, orderBy: [{ baseListId: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }] }));
    const netPrices = new Map<string, ReturnType<typeof dec>>();
    if (list && itemIds.length) {
      const vat = dec(await defaultVatRate(tx, ctx.companyId));
      for (const [id, p] of await this.pricing.resolve(tx, list.id, itemIds)) {
        netPrices.set(id, p.includesVat && vat.gt(0) ? roundMoney(p.price.div(vat.div(100).plus(1))) : p.price);
      }
    }
    return { pct, listName: list?.name ?? null, netPrices };
  }

  private async validate(tx: Tx, productId: string, input: TechSheetVersionSaveInput) {
    const ids = [...new Set(input.materials.flatMap((m) => [m.materialItemId, ...Object.values(m.colorMap)]).filter((x): x is string => !!x))];
    const found = await tx.material.findMany({ where: { itemId: { in: ids } }, select: { itemId: true } });
    if (found.length !== ids.length) throw new DomainError(ErrorCodes.VALIDACION, 'La ficha usa artículos que no son materias primas.');
    if (input.stageIds.length) {
      const st = await tx.productionStage.count({ where: { id: { in: input.stageIds } } });
      if (st !== new Set(input.stageIds).size) throw new DomainError(ErrorCodes.VALIDACION, 'Hay etapas inexistentes.');
    }
    const product = await tx.product.findUniqueOrThrow({ where: { id: productId } });
    const sizeIds = (await tx.size.findMany({ where: { sizeScaleId: product.sizeScaleId }, select: { id: true } })).map((s) => s.id);
    for (const m of input.materials) {
      if (Object.keys(m.sizeQty).some((s) => !sizeIds.includes(s))) throw new DomainError(ErrorCodes.VALIDACION, 'Hay consumos por talle para talles de otra escala.');
    }
  }
}
