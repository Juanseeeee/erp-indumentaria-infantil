import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Client, createApp, createTenant, login, opening, owner, Tenant } from './helpers';

/**
 * Puntos de facturación: dos titulares con su CUIT (Caro y Fer, el mismo punto de venta) y un punto
 * interno («Eventual») que emite comprobante X sin CAE. Cada uno numera por separado.
 */
let app: INestApplication;
let t: Tenant;
let admin: Client;
let sales: Client;
let ids: { item: string; customer: string };
const points: Record<string, string> = {};

/** Pedido confirmado + remito: devuelve el id del remito. */
async function delivered(qty = '1') {
  const o = (await admin.post('/sales/orders', { customerId: ids.customer, warehouseId: t.whA, lines: [{ itemId: ids.item, qty }] }).expect(201)).body;
  await admin.post(`/sales/orders/${o.id}/confirm`, {}).expect(201);
  const d = (await admin.get(`/sales/orders/${o.id}`).expect(200)).body;
  return (await admin.post('/sales/deliveries', { orderId: o.id, lines: d.lines.map((l: { id: string }) => ({ orderLineId: l.id, qty })) }).expect(201)).body.id as string;
}

beforeAll(async () => {
  app = await createApp();
  t = await createTenant();
  admin = await login(app, t.users.SUPERADMIN);
  sales = await login(app, t.users.SALES);
  // Como el cliente: empresa monotributista (IVA 0), titulares monotributistas.
  await admin.put('/settings/tax', { taxCondition: 'MONOTRIBUTO' }).expect(200);
  const product = (await admin.post('/catalog/products', { code: 'BODY', name: 'Body', sizeScaleId: t.sizeScaleId, colorIds: [t.colors[0]!], status: 'ACTIVE' }).expect(201)).body.id;
  const cell = (await admin.get(`/catalog/products/${product}/matrix`).expect(200)).body.cells[0].itemId;
  await opening(admin, t.whA, [{ itemId: cell, qty: '50', unitCost: '1000' }]);
  const list = (await admin.post('/sales/price-lists', { name: 'Mayorista' }).expect(201)).body.id;
  await admin.post(`/sales/price-lists/${list}/prices`, { prices: [{ productId: product, price: '5000' }] }).expect(201);
  const customer = (
    await admin
      .post('/parties', { legalName: 'Bebés del Sur SRL', taxIdType: 'CUIT', taxId: '30700000016', taxCondition: 'RI', roles: ['CUSTOMER'], customer: { creditLimit: '5000000', priceListId: list } })
      .expect(201)
  ).body.id;
  ids = { item: cell, customer };
});

afterAll(async () => {
  await app.close();
});

describe('Puntos de facturación', () => {
  it('se configuran Caro y Fer (CUIT distintos) y Eventual (interno); el vendedor no puede', async () => {
    const base = { kind: 'ARCA', taxCondition: 'MONOTRIBUTO', pointOfSale: 1, address: 'Calle 1, Luján' };
    await sales.post('/sales/invoicing-points', { ...base, name: 'Caro', legalName: 'Carolina Pérez', cuit: '27301112225' }).expect(403);
    expect((await admin.post('/sales/invoicing-points', { ...base, name: 'Caro', legalName: 'Carolina Pérez', cuit: '27301112224' }).expect(422)).body.message).toMatch(/CUIT/);
    points.caro = (await admin.post('/sales/invoicing-points', { ...base, name: 'Caro', legalName: 'Carolina Pérez', cuit: '27301112225', isDefault: true }).expect(201)).body.id;
    points.fer = (await admin.post('/sales/invoicing-points', { ...base, name: 'Fer', legalName: 'Fernando Gómez', cuit: '20291113339' }).expect(201)).body.id;
    points.eventual = (await admin.post('/sales/invoicing-points', { name: 'Eventual', kind: 'INTERNAL', legalName: 'Ositos', pointOfSale: 1 }).expect(201)).body.id;
    const listed = (await sales.get('/sales/invoicing-points').expect(200)).body.map((p: { name: string }) => p.name);
    expect(listed).toEqual(['Caro', 'Eventual', 'Fer']);
  });

  it('cada punto factura con su letra y numera por separado, aunque compartan punto de venta', async () => {
    const inv = async (pointId?: string) => (await admin.post('/sales/invoices', { customerId: ids.customer, deliveryIds: [await delivered()], ...(pointId ? { invoicingPointId: pointId } : {}) }).expect(201)).body;
    const c1 = await inv(); // predeterminado: Caro
    const f1 = await inv(points.fer);
    const c2 = await inv(points.caro);
    const x1 = await inv(points.eventual);
    expect([c1.docType, c1.number, c1.invoicingPoint.name]).toEqual(['FC', 1, 'Caro']);
    expect([f1.docType, f1.number, f1.invoicingPoint.name]).toEqual(['FC', 1, 'Fer']);
    expect([c2.docType, c2.number]).toEqual(['FC', 2]);
    // El emisor del comprobante es el titular del punto.
    expect([c1.company.legalName, c1.company.cuit, f1.company.cuit]).toEqual(['Carolina Pérez', '27301112225', '20291113339']);
    // Eventual: comprobante X, sin CAE, en la cuenta corriente igual.
    expect([x1.docType, x1.number, x1.status, x1.cae, x1.arcaMode]).toEqual(['FX', 1, 'POSTED', null, 'INTERNAL']);
    expect(x1.openAmount).toBe('5000');
    // Nota de crédito sobre el X: sale del mismo punto, también X.
    const nc = (await admin.post('/sales/credit-notes', { invoiceId: x1.id, reason: 'Devolución', lines: [], concepts: [{ description: 'Bonificación', net: '500' }] }).expect(201)).body;
    expect([nc.docType, nc.invoicingPoint.name]).toEqual(['NCX', 'Eventual']);
    // Listado separado por punto, con su resumen.
    const onlyX = (await admin.get(`/sales/documents?invoicingPointId=${points.eventual}`).expect(200)).body;
    expect(onlyX.rows.map((r: { docType: string }) => r.docType).sort()).toEqual(['FX', 'NCX']);
    expect(onlyX.summary).toMatchObject({ invoiced: '5000.00', credited: '500.00' });
    // PDF del comprobante X.
    const pdf = await admin.get(`/sales/documents/${x1.id}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('un punto que ya emitió no cambia de CUIT ni de punto de venta', async () => {
    const res = await admin.put(`/sales/invoicing-points/${points.fer}`, { name: 'Fer', kind: 'ARCA', legalName: 'Fernando Gómez', cuit: '20291113339', taxCondition: 'MONOTRIBUTO', pointOfSale: 2 });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/ya emitió/);
    expect((await owner.invoicingPoint.findUniqueOrThrow({ where: { id: points.fer } })).pointOfSale).toBe(1);
  });
});
