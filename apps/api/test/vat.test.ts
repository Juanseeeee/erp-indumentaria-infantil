import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Client, createApp, createTenant, login, opening, owner, Tenant } from './helpers';

/**
 * IVA según la condición fiscal de la empresa: monotributista → todo con IVA 0 (comprobantes C);
 * otra alícuota en una operación solo con el permiso `taxes.vat.edit` (el vendedor no lo tiene).
 */
let app: INestApplication;
let t: Tenant;
let admin: Client;
let sales: Client;
let compras: Client;
let ids: { item: string; customer: string; material: string; supplier: string };

beforeAll(async () => {
  app = await createApp();
  t = await createTenant();
  admin = await login(app, t.users.SUPERADMIN);
  sales = await login(app, t.users.SALES);
  compras = await login(app, t.users.PURCHASING);
  const ROSA = t.colors[1]!;
  const product = (await admin.post('/catalog/products', { code: 'GORRO', name: 'Gorro', sizeScaleId: t.sizeScaleId, colorIds: [ROSA], status: 'ACTIVE' }).expect(201)).body.id;
  const cells: { itemId: string; sizeId: string }[] = (await admin.get(`/catalog/products/${product}/matrix`).expect(200)).body.cells;
  const item = cells[0]!.itemId;
  await opening(admin, t.whA, [{ itemId: item, qty: '50', unitCost: '1000' }]);
  const priceList = (await admin.post('/sales/price-lists', { name: 'Mayorista' }).expect(201)).body.id;
  await admin.post(`/sales/price-lists/${priceList}/prices`, { prices: [{ productId: product, price: '5000' }] }).expect(201);
  const customer = (
    await admin
      .post('/parties', { legalName: 'Bebés del Sur SRL', taxIdType: 'CUIT', taxId: '30700000016', taxCondition: 'RI', roles: ['CUSTOMER'], customer: { creditLimit: '1000000', priceListId: priceList } })
      .expect(201)
  ).body.id;
  const supplier = (await admin.post('/parties', { legalName: 'Textil Norte SA', taxIdType: 'CUIT', taxId: '30711111111', taxCondition: 'RI', roles: ['SUPPLIER'] }).expect(201)).body.id;
  const material = (await admin.post('/materials', { sku: 'TELA-X', name: 'Tela X', baseUomId: t.uomUn }).expect(201)).body.itemId;
  ids = { item, customer, material, supplier };
});

afterAll(async () => {
  await app.close();
});

describe('IVA de la empresa', () => {
  it('responsable inscripta: el pedido lleva 21 %', async () => {
    const o = (await sales.post('/sales/orders', { customerId: ids.customer, warehouseId: t.whA, lines: [{ itemId: ids.item, qty: '2' }] }).expect(201)).body;
    expect(o.netTotal).toBe('10000');
    expect(o.total).toBe('12100');
  });

  it('el vendedor no puede configurar el IVA de la empresa', async () => {
    await sales.put('/settings/tax', { taxCondition: 'MONOTRIBUTO' }).expect(403);
  });

  it('monotributista: pedidos y compras con IVA 0', async () => {
    expect((await admin.put('/settings/tax', { taxCondition: 'MONOTRIBUTO' }).expect(200)).body.vatRate).toBe('0');
    expect((await sales.get('/settings/master-data').expect(200)).body.tax).toEqual({ taxCondition: 'MONOTRIBUTO', vatRate: '0' });

    const o = (await sales.post('/sales/orders', { customerId: ids.customer, warehouseId: t.whA, lines: [{ itemId: ids.item, qty: '2' }] }).expect(201)).body;
    expect(o.total).toBe('10000');
    const lines = await owner.salesOrderLine.findMany({ where: { orderId: o.id } });
    expect(lines.every((l) => l.vatRate.toString() === '0')).toBe(true);

    // El vendedor no puede cambiar el IVA del pedido; administración sí.
    expect((await sales.post('/sales/orders', { customerId: ids.customer, warehouseId: t.whA, vatRate: '21', lines: [{ itemId: ids.item, qty: '1' }] }).expect(403)).body.message).toMatch(/IVA/);
    const o21 = (await admin.post('/sales/orders', { customerId: ids.customer, warehouseId: t.whA, vatRate: '21', lines: [{ itemId: ids.item, qty: '1' }] }).expect(201)).body;
    expect(o21.total).toBe('6050');

    // Compras: sin alícuota, IVA 0; con permiso (Compras lo tiene) se puede indicar otra.
    const po = (await compras.post('/purchasing/orders', { supplierId: ids.supplier, warehouseId: t.whA, lines: [{ itemId: ids.material, qty: '10', unitPrice: '100' }] }).expect(201)).body;
    const poLines = await owner.purchaseOrderLine.findMany({ where: { orderId: po.id } });
    expect(poLines[0]!.vatRate.toString()).toBe('0');
    const po21 = (await compras.post('/purchasing/orders', { supplierId: ids.supplier, warehouseId: t.whA, lines: [{ itemId: ids.material, qty: '10', unitPrice: '100', vatRate: '21' }] }).expect(201)).body;
    expect((await owner.purchaseOrderLine.findFirstOrThrow({ where: { orderId: po21.id } })).vatRate.toString()).toBe('21');
  });

  it('volver a responsable inscripto restituye la alícuota configurada', async () => {
    expect((await admin.put('/settings/tax', { taxCondition: 'RI', vatRate: '10.5' }).expect(200)).body.vatRate).toBe('10.5');
    const o = (await sales.post('/sales/orders', { customerId: ids.customer, warehouseId: t.whA, lines: [{ itemId: ids.item, qty: '2' }] }).expect(201)).body;
    expect(o.total).toBe('11050');
  });
});
