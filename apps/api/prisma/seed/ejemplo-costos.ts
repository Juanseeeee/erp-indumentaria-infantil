/**
 * Ejemplo didáctico de costos de producción (empresa demo «Ositos»):
 *  - corrige la ficha del Gorrito con nudo (versión nueva con consumos lógicos),
 *  - carga la tarifa del taller Rosa para el gorrito,
 *  - hace una tanda de 60 gorritos de punta a punta: liberar → enviar al taller → recibir con control
 *    de calidad (segunda y descarte) → liquidar al taller → cerrar con costo real.
 *
 * Uso (sobre la base que indique DATABASE_URL / DATABASE_MIGRATION_URL):
 *   pnpm --filter @erp/api exec ts-node --transpile-only prisma/seed/ejemplo-costos.ts
 * Se ejecuta una sola vez: si ya existe la orden de ejemplo, se omite.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS } from '@erp/contracts';
import { AppModule } from '../../src/app.module';
import type { RequestContext } from '../../src/common/context';
import { ProductionConfigService } from '../../src/production/production-config.service';
import { TechSheetsService } from '../../src/production/techsheets.service';
import { ProductionService } from '../../src/production/production.service';
import { SettlementsService } from '../../src/production/settlements.service';
import { businessDate } from '../../src/common/dates';

const MARK = 'Ejemplo de costos: tanda de 60 gorritos';

async function main() {
  const owner = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_MIGRATION_URL } } });
  const company = await owner.company.findFirstOrThrow({ where: { cuit: '30712345671' } });
  const admin = await owner.user.findFirstOrThrow({ where: { email: 'admin@ositos.demo' } });
  const companyId = company.id;
  if (await owner.productionOrder.findFirst({ where: { companyId, notes: MARK } })) {
    console.log('El ejemplo de costos ya está cargado: se omite.');
    await owner.$disconnect();
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const ctx: RequestContext = { companyId, userId: admin.id, sessionId: 'ejemplo-costos', permissions: new Set(ALL_PERMISSIONS) };
  const config = app.get(ProductionConfigService);
  const sheets = app.get(TechSheetsService);
  const production = app.get(ProductionService);
  const settlements = app.get(SettlementsService);

  const item = async (sku: string) => (await owner.item.findFirstOrThrow({ where: { companyId, sku } })).id;
  const color = async (code: string) => (await owner.color.findFirstOrThrow({ where: { companyId, code } })).id;
  const wh = async (code: string) => (await owner.warehouse.findFirstOrThrow({ where: { companyId, code } })).id;
  const gorro = await owner.product.findFirstOrThrow({ where: { companyId, code: 'GORRO-NUDO' } });
  const rosa = (await owner.party.findFirstOrThrow({ where: { companyId, legalName: 'Taller de Costura Rosa Benítez' } })).id;

  const bebe = await owner.sizeScale.findFirstOrThrow({ where: { companyId, name: 'Bebé' }, include: { sizes: true } });
  const size = (code: string) => bebe.sizes.find((s) => s.code === code)!.id;
  const stages = await owner.productionStage.findMany({ where: { companyId, isActive: true }, orderBy: { sortOrder: 'asc' } });
  const stage = (code: string) => stages.find((s) => s.code === code)?.id;

  // ─── 1. Ficha técnica corregida (versión 2) ───
  // Tela del color de la prenda, por talle, con 8 % de merma de tizada. Hilo: ~30 m por gorrito = 0,006 cono (un cono trae ~5.000 m).
  const colorMap: Record<string, string> = {};
  for (const c of ['LIS', 'EST']) colorMap[await color(c)] = await item(`TELA-INTERLOCK-${c}`);
  const telaPorTalle = { RN: '0.10', '0-3': '0.11', '3-6': '0.12', '6-9': '0.13', '9-12': '0.14' };
  await sheets.saveDraft(ctx, gorro.id, {
    stageIds: ['CORTE', 'CONF', 'EMPAQ'].map(stage).filter((x): x is string => !!x),
    // Corte en fábrica ($150 por gorrito); la confección la hace el taller (su tarifa reemplaza la mano de obra propia).
    cutCost: '150',
    laborMinutes: null,
    stageInstructions: Object.fromEntries(
      (
        [
          ['CORTE', 'Tizar con el molde del gorrito por talle, hasta 20 capas. Separar por talle y acabado y atar los paquetes con la etiqueta de la OP antes de mandarlos al taller.'],
          ['CONF', 'Taller: unir la costura de atrás con overlock, hacer el dobladillo de la boca con collareta y cerrar la punta haciendo el nudo. Etiqueta de marca atrás y la de talle adentro.'],
          ['EMPAQ', 'Revisar el nudo y las costuras, embolsar de a uno y armar paquetes de 10 por talle.'],
        ] as [string, string][]
      )
        .map(([code, text]) => [stage(code), text])
        .filter((x): x is [string, string] => !!x[0]),
    ),
    instructions:
      'Gorrito con nudo en interlock del color de la prenda. Corte en fábrica; confección en taller. ' +
      'Consumo de tela por talle (en metros) con 8 % de merma de tizada. Hilo: unos 30 m por gorrito (0,006 de un cono de 5.000 m).',
    materials: [
      { byGarmentColor: true, colorMap, materialItemId: null, qtyPerUnit: '0.12', sizeQty: Object.fromEntries(Object.entries(telaPorTalle).map(([k, v]) => [size(k), v])), wastePct: '8', notes: 'Tela del color de la prenda (metros)' },
      { byGarmentColor: false, colorMap: {}, materialItemId: await item('HILO-POLI-BLA'), qtyPerUnit: '0.006', sizeQty: {}, wastePct: '0', notes: '≈ 30 m de hilo (fracción de cono)' },
      { byGarmentColor: false, colorMap: {}, materialItemId: await item('AVIO-ETIQ-MARCA'), qtyPerUnit: '1', sizeQty: {}, wastePct: '2', notes: null },
      { byGarmentColor: false, colorMap: {}, materialItemId: await item('AVIO-ETIQ-TALLE'), qtyPerUnit: '1', sizeQty: {}, wastePct: '2', notes: null },
      { byGarmentColor: false, colorMap: {}, materialItemId: await item('PACK-BOLSA-CHICA'), qtyPerUnit: '1', sizeQty: {}, wastePct: '0', notes: null },
    ],
  });
  await sheets.activate(ctx, gorro.id);

  // ─── 2. Tarifa del taller: $1.600 por gorrito terminado ───
  await config.createRate(ctx, { workshopId: rosa, productId: gorro.id, price: '1600', validFrom: new Date(businessDate(-1)) });

  // ─── 3. Orden de producción de 60 gorritos ───
  const variants = await owner.productVariant.findMany({ where: { productId: gorro.id }, include: { item: true } });
  const v = (suffix: string) => variants.find((x) => x.item.sku === `GORRO-NUDO-${suffix}`)!.itemId;
  // Lisos: la tela estampada de la demo queda reservada para la orden de enteritos (que muestra el faltante).
  const plan: [string, number][] = [['LIS-RN', 15], ['LIS-0-3', 15], ['LIS-3-6', 15], ['LIS-6-9', 15]];
  const op = await production.create(ctx, {
    productId: gorro.id, priority: 2, plannedStart: null, dueDate: businessDate(10), responsibleUserId: null,
    materialsWarehouseId: await wh('MP'), outputWarehouseId: await wh('PT'), secondsWarehouseId: await wh('CUAR'), notes: MARK,
    lines: plan.map(([s, q]) => ({ variantItemId: v(s), qty: String(q) })),
  });
  await production.release(ctx, op.id);
  const d = await production.detail(ctx, op.id);

  // ─── 4. Envío al taller con las piezas y los materiales de la ficha ───
  const dispatch = await production.dispatch(ctx, op.id, {
    workshopId: rosa, expectedAt: businessDate(7), notes: 'Piezas cortadas en fábrica; viajan con hilo, etiquetas y bolsas',
    garments: d.lines.map((l) => ({ variantItemId: l.variantItemId, qty: l.plannedQty.toString() })),
    materials: d.requirements.map((r) => ({ materialItemId: r.materialItemId, qty: r.requiredQty.toString(), lotCode: null })),
  });
  if (stage('CORTE')) await production.report(ctx, op.id, { stageId: stage('CORTE')!, qtyGood: '60', qtyDefect: '0', finishStage: true, notes: null, defectReasonId: null });

  // ─── 5. Recepción del taller con control de calidad: 58 buenos, 1 de segunda, 1 descarte ───
  const defect = await owner.defectReason.findFirstOrThrow({ where: { companyId, name: 'Costura falla' } });
  const out = await production.output(ctx, op.id, {
    dispatchId: dispatch.id, notes: 'Entrega completa del taller',
    lines: plan.map(([s, q], i) => ({
      variantItemId: v(s), approvedQty: String(i === 0 ? q - 2 : q), secondQty: i === 0 ? '1' : '0', scrapQty: i === 0 ? '1' : '0', defectReasonId: i === 0 ? defect.id : null,
    })),
  });

  // Sobrante en el taller (redondeos de tela/hilo): vuelve al depósito para poder cerrar.
  const after = await production.detail(ctx, op.id);
  const leftovers = after.requirements.filter((r) => Number(r.atWorkshopQty) > 0);
  if (leftovers.length) {
    await production.returnMaterials(ctx, op.id, { workshopId: rosa, notes: 'Sobrante devuelto por el taller', lines: leftovers.map((r) => ({ materialItemId: r.materialItemId, qty: r.atWorkshopQty.toString() })) });
  }

  // ─── 6. Liquidación al taller y cierre con costo real ───
  await settlements.create(ctx, {
    workshopId: rosa, outputIds: [out.id], issueDate: businessDate(), dueDate: businessDate(15), notes: 'Tanda de 60 gorritos',
    deductions: [], invoice: { docType: 'FC', pointOfSale: 2, number: 171, vatRate: '0' },
  } as never);
  const closed = await production.close(ctx, op.id, {});
  const final = await production.detail(ctx, op.id);
  console.log(`Orden ${final.number} cerrada.`);
  for (const s of final.costs) console.log(`  ${s.kind}: materiales ${s.materials} + corte ${s.cutting} + mano de obra ${s.labor} + taller ${s.workshop} + indirectos ${s.overhead} = ${s.total} → por prenda ${s.unitCost}`);
  console.log('  cierre:', closed.cost.unitCost.toString());
  await app.close();
  await owner.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
