/**
 * Carga inicial con los datos REALES de El Rey Serafín (insumos, productos, fichas de costo y listas
 * de precios), a partir del JSON que arma prisma/seed/private/parse_rey.py desde el Excel del cliente.
 * Los datos no están en el repositorio: el JSON vive en prisma/seed/private/ (ignorado por git).
 *
 * Uso (sobre una base VACÍA, con las migraciones aplicadas):
 *   REY_PASSWORD=<clave de los usuarios> pnpm --filter @erp/api exec ts-node --transpile-only prisma/seed/rey-serafin.ts
 * Opcionales: REY_DATA (ruta del JSON), REY_CUIT (CUIT de la empresa, 11 números).
 */
import 'dotenv/config';
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS, PERMISSIONS, PERMISSION_MODULE, SYSTEM_ROLES } from '@erp/contracts';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/auth.service';
import type { RequestContext } from '../../src/common/context';
import { SettingsService } from '../../src/settings/settings.service';
import { CatalogService } from '../../src/catalog/catalog.service';
import { MaterialsService } from '../../src/materials/materials.service';
import { ProductionConfigService } from '../../src/production/production-config.service';
import { TechSheetsService } from '../../src/production/techsheets.service';
import { PricingService } from '../../src/sales/pricing.service';
import { InvoicingPointsService } from '../../src/sales/invoicing-points.service';
import { TreasuryService } from '../../src/treasury/treasury.service';

type Material = { id: number | null; sku: string; name: string; uom: string; cost: number | null; updated: string | null; service: boolean };
type Product = {
  code: string;
  name: string;
  category: 'Mantas' | 'Ropita' | 'Accesorios';
  scale: 'BEBE' | 'UNICO';
  active: boolean;
  ficha: { lines: { sku: string; qty: number }[]; minutes: number; cut: number; note: string | null; recipes: string[] } | null;
  prices: Partial<Record<'INV' | 'VER', number>>;
};
type Data = { materials: Material[]; products: Product[]; priceLists: Record<'INV' | 'VER', string>; laborCostPerMinute: string };

const COMPANY = { legalName: 'El Rey Serafín', tradeName: 'El Rey Serafín' };
/** Mismos usuarios y roles que venía usando el sistema (se renombran desde Configuración › Usuarios). */
const USERS: { email: string; name: string; role: keyof typeof SYSTEM_ROLES }[] = [
  { email: 'admin@ositos.demo', name: 'Sofía Superadmin', role: 'SUPERADMIN' },
  { email: 'direccion@ositos.demo', name: 'Laura Dirección', role: 'OWNER' },
  { email: 'administracion@ositos.demo', name: 'Martín Administración', role: 'ADMIN' },
  { email: 'compras@ositos.demo', name: 'Carla Compras', role: 'PURCHASING' },
  { email: 'produccion@ositos.demo', name: 'Diego Producción', role: 'PRODUCTION' },
  { email: 'operario@ositos.demo', name: 'Marta Operaria', role: 'OPERATOR' },
  { email: 'deposito@ositos.demo', name: 'Nico Depósito', role: 'WAREHOUSE' },
  { email: 'ventas@ositos.demo', name: 'Paula Ventas', role: 'SALES' },
  { email: 'tesoreria@ositos.demo', name: 'Jorge Tesorería', role: 'TREASURY' },
  { email: 'contabilidad@ositos.demo', name: 'Ana Contabilidad', role: 'ACCOUNTING' },
  { email: 'auditor@ositos.demo', name: 'Raúl Auditor', role: 'AUDITOR' },
];

/** Rubro de cada insumo, por palabras del nombre. */
function materialCategory(m: Material): string {
  const n = m.name.toLowerCase();
  if (m.service) return 'Servicios y mano de obra externa';
  if (/etiqueta/.test(n)) return 'Etiquetas';
  if (/bolsa|caja|papel seda/.test(n)) return 'Packaging';
  if (/guata|vell[oó]n|friselina|entretela|pl[aá]stico|silicona/.test(n)) return 'Rellenos y entretelas';
  if (/broche|boche|bot[oó]n|hebilla|cierre|deslizador|el[aá]stico|cord[oó]n|cinta|bies|gal[oó]n|gross|puntilla|abrojo|ojal/.test(n)) return 'Avíos';
  if (/agua/.test(n)) return 'Otros';
  return 'Telas';
}

async function main() {
  const password = process.env.REY_PASSWORD;
  if (!password || password.length < 12) throw new Error('Definí REY_PASSWORD (mínimo 12 caracteres): es la clave inicial de los usuarios.');
  const data: Data = JSON.parse(readFileSync(process.env.REY_DATA ?? join(__dirname, 'private', 'rey-serafin.json'), 'utf8'));
  const owner = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_MIGRATION_URL } } });
  if ((await owner.company.count()) > 0) throw new Error('La base ya tiene una empresa: esta carga es solo para una base vacía.');

  // ─── Plataforma: empresa, roles y usuarios ───
  await owner.permission.createMany({
    data: ALL_PERMISSIONS.map((code) => ({ code, module: PERMISSION_MODULE(code), description: PERMISSIONS[code] })),
    skipDuplicates: true,
  });
  const company = await owner.company.create({
    data: { ...COMPANY, cuit: process.env.REY_CUIT ?? '00000000000', taxCondition: 'MONOTRIBUTO', address: null },
  });
  const companyId = company.id;
  await owner.branch.create({ data: { companyId, name: 'Casa central', arcaPointOfSale: 1 } });
  const roleIds: Record<string, string> = {};
  for (const [code, def] of Object.entries(SYSTEM_ROLES)) {
    const role = await owner.role.create({ data: { companyId, code, name: def.name, isSystem: true } });
    await owner.rolePermission.createMany({ data: def.permissions.map((p) => ({ roleId: role.id, permissionCode: p, companyId })) });
    roleIds[code] = role.id;
  }
  const passwordHash = await hashPassword(password);
  let adminId = '';
  for (const u of USERS) {
    const user = await owner.user.create({ data: { email: u.email, name: u.name, passwordHash } });
    await owner.companyUser.create({ data: { companyId, userId: user.id } });
    await owner.userRole.create({ data: { companyId, userId: user.id, roleId: roleIds[u.role]! } });
    if (u.role === 'SUPERADMIN') adminId = user.id;
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const ctx: RequestContext = { companyId, userId: adminId, sessionId: 'carga-rey-serafin', permissions: new Set(ALL_PERMISSIONS) };
  const settings = app.get(SettingsService);
  const catalog = app.get(CatalogService);
  const materialsSvc = app.get(MaterialsService);
  const config = app.get(ProductionConfigService);
  const sheets = app.get(TechSheetsService);
  const pricing = app.get(PricingService);

  // ─── Datos maestros ───
  const uom: Record<string, string> = {};
  for (const [code, name, dimension] of [
    ['un', 'Unidades', 'UNIT'],
    ['m', 'Metros', 'LENGTH'],
    ['cm', 'Centímetros', 'LENGTH'],
    ['kg', 'Kilogramos', 'MASS'],
    ['g', 'Gramos', 'MASS'],
    ['l', 'Litros', 'UNIT'],
  ] as const) {
    uom[code] = (await settings.createUom(ctx, { code, name, dimension })).id;
  }
  await settings.createConversion(ctx, { fromUomId: uom.m!, toUomId: uom.cm!, factor: '100', itemId: null });
  await settings.createConversion(ctx, { fromUomId: uom.kg!, toUomId: uom.g!, factor: '1000', itemId: null });

  // El Excel no distingue talles ni acabados: un acabado «Único»; ropita con la curva de bebé, el resto talle único.
  const unico = (await settings.createColor(ctx, { code: 'UNI', name: 'Único', hex: null })).id;
  const scales = {
    BEBE: await settings.createSizeScale(ctx, { name: 'Bebé', sizes: ['RN', '0-3', '3-6', '6-9', '9-12'] }),
    UNICO: await settings.createSizeScale(ctx, { name: 'Talle único', sizes: ['U'] }),
  };

  const cat: Record<string, string> = {};
  for (const name of ['Mantas', 'Ropita', 'Accesorios']) cat[name] = (await settings.createCategory(ctx, { name, kind: 'PRODUCT', parentId: null })).id;
  for (const name of ['Telas', 'Avíos', 'Etiquetas', 'Packaging', 'Rellenos y entretelas', 'Servicios y mano de obra externa', 'Otros']) {
    cat[name] = (await settings.createCategory(ctx, { name, kind: 'MATERIAL', parentId: null })).id;
  }
  for (const name of ['Fletes y envíos', 'Servicios (luz, gas, internet)', 'Alquiler', 'Librería y limpieza', 'Mantenimiento', 'Publicidad']) {
    await settings.createCategory(ctx, { name, kind: 'EXPENSE', parentId: null });
  }
  for (const [code, name] of [['ADM', 'Administración'], ['PRO', 'Producción'], ['COM', 'Comercial']]) await settings.createCostCenter(ctx, { code: code!, name: name! });

  await settings.createWarehouse(ctx, { code: 'PT', name: 'Depósito producto terminado', type: 'OWN', partyId: null });
  await settings.createWarehouse(ctx, { code: 'MP', name: 'Depósito materias primas', type: 'OWN', partyId: null });
  await settings.createWarehouse(ctx, { code: 'CUAR', name: 'Cuarentena / segunda selección', type: 'QUARANTINE', partyId: null });
  await settings.createPaymentTerm(ctx, { name: 'Contado', days: [0] });
  await settings.createPaymentTerm(ctx, { name: '30 días', days: [30] });
  await app.get(TreasuryService).createAccount(ctx, { name: 'Caja principal', type: 'CASH_BOX', currency: 'ARS', bank: null, accountReference: null });
  // Sin CUIT de los titulares todavía: solo el punto interno (comprobante X). Los de ARCA se agregan en Configuración.
  await app.get(InvoicingPointsService).create(ctx, {
    name: 'Eventual', kind: 'INTERNAL', legalName: COMPANY.tradeName, pointOfSale: 1, arcaMode: 'SIMULATED', isDefault: true, isActive: true,
    cuit: null, taxCondition: null, address: null, grossIncome: null, activityStart: null,
  });

  // ─── Producción: etapas y costo del minuto (hoja «Calculo de Mano de Obra») ───
  const stage: Record<string, string> = {};
  for (const [code, name, sortOrder, isExternal] of [
    ['CORTE', 'Corte', 1, false],
    ['CONF', 'Confección', 2, false],
    ['PLANCH', 'Planchado', 3, false],
    ['QC', 'Control de calidad', 4, false],
    ['EMPAQ', 'Etiquetado y empaquetado', 5, false],
  ] as const) {
    stage[code] = (await config.upsertStage(ctx, { code, name, sortOrder, isExternal })).id;
  }
  for (const name of ['Costura falla', 'Mancha', 'Medida incorrecta', 'Tela con defecto', 'Broche mal colocado']) await config.createDefectReason(ctx, { name });
  await config.setCosts(ctx, { laborCostPerMinute: data.laborCostPerMinute, overheadPerUnit: '0' });

  // ─── Insumos (hoja «Insumos») con su costo unitario neto ───
  const itemBySku: Record<string, string> = {};
  for (const m of data.materials) {
    const created = await materialsSvc.create(ctx, {
      sku: m.sku, name: m.name, baseUomId: uom[m.uom]!, categoryId: cat[materialCategory(m)]!, defaultSupplierId: null,
      trackLots: false, minStock: null, reorderQty: null, barcode: null, purchaseUomId: null, fabricWidthCm: null, composition: null, weightGsm: null, colorId: null,
      // Confección de taller externo (no la colocación de un cierre): se reemplaza por el precio del envío al taller.
      isWorkshopLabor: m.service && /^(M\.? ?O\.? |MO |TALLER)/i.test(m.name) && !/cierre/i.test(m.name),
    });
    itemBySku[m.sku] = created.itemId;
    await owner.material.update({ where: { itemId: created.itemId }, data: { lastCost: m.cost ?? null } });
    // Los servicios (mano de obra externa, estampas, bordados) no tienen stock: no frenan la entrega de materiales.
    if (m.service) await owner.item.update({ where: { id: created.itemId }, data: { allowNegative: true } });
  }
  console.log(`Insumos: ${data.materials.length}`);

  // ─── Productos y fichas de costo (hojas «Listado de Productos» y «Centro de Costos») ───
  const productId: Record<string, string> = {};
  const route = ['CORTE', 'CONF', 'PLANCH', 'QC', 'EMPAQ'].map((c) => stage[c]!);
  for (const p of data.products) {
    const created = await catalog.create(ctx, {
      code: p.code, name: p.name, categoryId: cat[p.category]!, collectionId: null, sizeScaleId: scales[p.scale].id,
      colorIds: [unico], status: p.active ? 'ACTIVE' : 'DISCONTINUED', description: null, materialText: null,
    });
    productId[p.name] = created.id;
    if (!p.ficha) continue;
    const origin = p.ficha.recipes.length > 1 ? `Suma de las recetas: ${p.ficha.recipes.join(' + ')}.` : `Receta: ${p.ficha.recipes[0]}.`;
    await sheets.saveDraft(ctx, created.id, {
      stageIds: route,
      instructions: [`Cargada desde el Excel «El Rey Serafín Completo» (Centro de Costos). ${origin}`, p.ficha.note].filter(Boolean).join(' '),
      laborMinutes: p.ficha.minutes ? p.ficha.minutes.toFixed(2) : null,
      cutCost: p.ficha.cut ? p.ficha.cut.toFixed(2) : null,
      stageInstructions: {},
      materials: p.ficha.lines.map((l) => ({
        materialItemId: itemBySku[l.sku]!, qtyPerUnit: String(l.qty), wastePct: '0', byGarmentColor: false, colorMap: {}, sizeQty: {}, notes: null,
      })),
    });
    await sheets.activate(ctx, created.id);
  }
  console.log(`Productos: ${data.products.length} (${data.products.filter((p) => p.active).length} activos)`);

  // ─── Listas de precios (hojas «Lista $ Invierno» y «Lista $ Verano») ───
  const names = { INV: 'Invierno 2026 (julio)', VER: 'Verano 2026 (noviembre)' } as const;
  for (const key of ['INV', 'VER'] as const) {
    const list = await pricing.upsertList(ctx, { name: names[key], kind: 'WHOLESALE', includesVat: false, baseListId: null, markupPct: null, isActive: true });
    const prices = data.products.filter((p) => p.prices[key] != null).map((p) => ({ productId: productId[p.name]!, itemId: null, price: String(p.prices[key]) }));
    await pricing.setPrices(ctx, list.id, { validFrom: null, prices });
    if (key === 'VER') await owner.setting.upsert({ where: { companyId_key: { companyId, key: 'sales.defaultPriceListId' } }, create: { companyId, key: 'sales.defaultPriceListId', value: list.id }, update: { value: list.id } });
    console.log(`Lista «${names[key]}»: ${prices.length} precios`);
  }

  await app.close();
  await owner.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
