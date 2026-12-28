import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Client, createApp, createTenant, login, Tenant } from './helpers';

/** Saldos iniciales (migración) y estado de cuenta por período, en clientes y proveedores. */
let app: INestApplication;
let t: Tenant;
let admin: Client;
let sales: Client;
let customer: string;
let supplier: string;

beforeAll(async () => {
  app = await createApp();
  t = await createTenant();
  admin = await login(app, t.users.SUPERADMIN);
  sales = await login(app, t.users.SALES);
  customer = (await admin.post('/parties', { legalName: 'Bebés del Sur SRL', taxIdType: 'CUIT', taxId: '30700000016', taxCondition: 'RI', roles: ['CUSTOMER'] }).expect(201)).body.id;
  supplier = (await admin.post('/parties', { legalName: 'Textil Norte SA', taxIdType: 'CUIT', taxId: '30711111111', taxCondition: 'RI', roles: ['SUPPLIER'] }).expect(201)).body.id;
});

afterAll(async () => {
  await app.close();
});

describe('Cuentas corrientes', () => {
  it('saldo inicial del cliente: se carga, se cobra e imputa; el vendedor no puede cargarlo', async () => {
    const body = { partyId: customer, accountType: 'RECEIVABLE', date: '2026-11-01', dueDate: '2026-11-30', amount: '150000' };
    await sales.post('/accounts/opening', body).expect(403);
    await admin.post('/accounts/opening', { ...body, partyId: supplier }).expect(422); // no es cliente
    const opening = (await admin.post('/accounts/opening', body).expect(201)).body;
    expect(opening.description).toBe('Saldo inicial al 01/11/2026');
    const r = (
      await admin
        .post('/sales/receipts', { customerId: customer, payments: [{ method: 'CASH', amount: '50000' }], allocations: [{ entryId: opening.id, amount: '50000' }] })
        .expect(201)
    ).body;
    expect(r.unapplied).toBe('0');
    const ledger = (await admin.get(`/accounts/${customer}?tipo=RECEIVABLE`).expect(200)).body;
    expect(ledger.balance).toBe('100000.00');
    // Con imputaciones ya no se puede anular.
    expect((await admin.post(`/accounts/opening/${opening.id}/void`, { reason: 'cargado de más' }).expect(422)).body.message).toMatch(/imputados/);
  });

  it('un saldo inicial mal cargado se anula con un contramovimiento', async () => {
    const wrong = (await admin.post('/accounts/opening', { partyId: customer, accountType: 'RECEIVABLE', date: '2026-11-02', amount: '9999', description: 'Saldo duplicado' }).expect(201)).body;
    await admin.post(`/accounts/opening/${wrong.id}/void`, { reason: 'Estaba duplicado' }).expect(201);
    const ledger = (await admin.get(`/accounts/${customer}?tipo=RECEIVABLE`).expect(200)).body;
    expect(ledger.balance).toBe('100000.00');
    const void1 = ledger.entries.find((e: { entryType: string }) => e.entryType === 'REVERSAL');
    expect(void1.openAmount).toBe('0');
  });

  it('estado de cuenta por período: arranca con el saldo anterior', async () => {
    const all = (await admin.get(`/accounts/${customer}?tipo=RECEIVABLE`).expect(200)).body;
    const lastDate = all.entries[all.entries.length - 1].date.slice(0, 10);
    const period = (await admin.get(`/accounts/${customer}?tipo=RECEIVABLE&from=${lastDate}`).expect(200)).body;
    expect(Number(period.previousBalance) + period.entries.reduce((a: number, e: { amount: string }) => a + Number(e.amount), 0)).toBeCloseTo(Number(period.balance), 2);
    expect(period.entries.every((e: { date: string }) => e.date.slice(0, 10) >= lastDate)).toBe(true);
  });

  it('saldo inicial de un proveedor y saldo a favor (negativo)', async () => {
    await admin.post('/accounts/opening', { partyId: supplier, accountType: 'PAYABLE', date: '2026-11-01', amount: '80000' }).expect(201);
    await admin.post('/accounts/opening', { partyId: supplier, accountType: 'PAYABLE', date: '2026-11-01', amount: '-5000', description: 'Nota de crédito pendiente del sistema anterior' }).expect(201);
    const ledger = (await admin.get(`/accounts/${supplier}?tipo=PAYABLE`).expect(200)).body;
    expect(ledger.balance).toBe('75000.00');
    // El saldo a favor se imputa contra la deuda (permiso de pagos).
    const credit = ledger.entries.find((e: { amount: string }) => e.amount.startsWith('-'));
    const debit = ledger.entries.find((e: { amount: string }) => !e.amount.startsWith('-'));
    await sales.post('/accounts/allocations', { creditEntryId: credit.id, allocations: [{ entryId: debit.id, amount: '5000' }] }).expect(403);
    await admin.post('/accounts/allocations', { creditEntryId: credit.id, allocations: [{ entryId: debit.id, amount: '5000' }] }).expect(201);
    const after = (await admin.get(`/accounts/${supplier}?tipo=PAYABLE`).expect(200)).body;
    expect(after.entries.find((e: { id: string }) => e.id === debit.id).openAmount).toBe('75000');
  });
});
