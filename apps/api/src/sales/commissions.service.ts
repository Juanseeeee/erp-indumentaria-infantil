import { Injectable } from '@nestjs/common';
import { AccountAllocation, AccountEntry, Prisma } from '@prisma/client';
import { DomainError, ErrorCodes, dec, roundMoney } from '@erp/domain-core';
import { CommissionBase, commissionOnCollection, docKind } from '@erp/domain-sales';
import type { Tx } from '../prisma/prisma.service';
import type { RequestContext } from '../common/context';
import { UnitOfWork } from '../common/unit-of-work';
import { AuditService, NumberingService, readSetting } from '../common/common.service';
import { businessDate } from '../common/dates';
import { ExpensesService } from '../treasury/expenses.service';
import type { CommissionPayInput } from '@erp/contracts';

/** Categoría de gastos donde quedan los pagos de comisiones (se crea sola la primera vez). */
export const COMMISSION_EXPENSE_CATEGORY = 'Comisiones de vendedores';

export interface SellerAccount {
  sellerUserId: string;
  name: string;
  /** Devengado (cobrado) y todavía sin liquidar. */
  pending: string;
  /** Liquidado − pagado: lo que se le debe al vendedor. */
  due: string;
  settled: string;
  paid: string;
}

/**
 * Comisiones de vendedores. Regla confirmada por el cliente (29/10/2026): se calculan sobre lo cobrado.
 * Se devengan al imputar un cobro a una factura; una reversa de la imputación genera la comisión negativa.
 * Base configurable (`sales.commissionBase`: NET sin IVA, o TOTAL) hasta que el cliente lo defina.
 *
 * Cuenta corriente del vendedor (confirmado 30/11/2026: la comisión ES su sueldo, se liquida por semana
 * y se paga en efectivo o por transferencia): cada liquidación suma a su saldo a pagar y cada pago
 * (un gasto de la categoría «Comisiones de vendedores» desde caja o banco) lo descuenta.
 */
@Injectable()
export class CommissionsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly expenses: ExpensesService,
  ) {}

  /** Llamado por AllocationsService dentro de la misma transacción. */
  async onAllocation(tx: Tx, ctx: Pick<RequestContext, 'companyId'>, alloc: AccountAllocation, debit: AccountEntry, credit: AccountEntry, sign: 1 | -1) {
    if (debit.accountType !== 'RECEIVABLE' || credit.entryType !== 'RECEIPT' || debit.sourceDocType !== 'FISCAL_DOCUMENT') return null;
    const doc = await tx.fiscalDocument.findUnique({ where: { id: debit.sourceDocId } });
    if (!doc || doc.direction !== 'SALE' || docKind(doc.docType) !== 'F' || !doc.sellerUserId || !doc.commissionPct || dec(doc.commissionPct.toString()).isZero()) {
      return null;
    }
    const base = await readSetting<CommissionBase>(tx, ctx.companyId, 'sales.commissionBase', 'NET');
    const c = commissionOnCollection({
      allocated: dec(alloc.amount.toString()).times(sign),
      docTotal: doc.total.toString(),
      docNet: doc.netTotal.toString(),
      pct: doc.commissionPct.toString(),
      base,
    });
    return tx.salesCommission.create({
      data: {
        companyId: ctx.companyId,
        sellerUserId: doc.sellerUserId,
        documentId: doc.id,
        allocationId: alloc.id,
        collectedAt: businessDate(),
        baseAmount: c.base.toString(),
        pct: doc.commissionPct.toString(),
        amount: c.amount.toString(),
      },
    });
  }

  /** % vigente del vendedor (0 si no está configurado). */
  async currentPct(tx: Tx, companyId: string, sellerUserId: string | null) {
    if (!sellerUserId) return null;
    const rep = await tx.salesRep.findUnique({ where: { companyId_userId: { companyId, userId: sellerUserId } } });
    return rep?.isActive ? rep.commissionPct.toString() : null;
  }

  reps(ctx: RequestContext) {
    return this.uow.run(ctx, async (tx) => {
      const [reps, members] = await Promise.all([
        tx.salesRep.findMany(),
        tx.companyUser.findMany({ where: { isActive: true }, include: { user: { select: { id: true, name: true, email: true } } } }),
      ]);
      return members.map((m) => {
        const r = reps.find((x) => x.userId === m.userId);
        return { userId: m.userId, name: m.user.name, email: m.user.email, isRep: !!r, commissionPct: r?.commissionPct.toString() ?? null, isActive: r?.isActive ?? false };
      });
    });
  }

  sellers(ctx: RequestContext) {
    return this.uow.run(ctx, async (tx) => {
      const reps = await tx.salesRep.findMany({ where: { isActive: true } });
      const users = await tx.user.findMany({ where: { id: { in: reps.map((r) => r.userId) } }, select: { id: true, name: true } });
      return users.map((u) => ({ userId: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  upsertRep(ctx: RequestContext, input: { userId: string; commissionPct: string; isActive: boolean }) {
    return this.uow.run(ctx, async (tx) => {
      const member = await tx.companyUser.findFirst({ where: { userId: input.userId } });
      if (!member) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El usuario no pertenece a la empresa.', 404);
      const before = await tx.salesRep.findUnique({ where: { companyId_userId: { companyId: ctx.companyId, userId: input.userId } } });
      const rep = await tx.salesRep.upsert({
        where: { companyId_userId: { companyId: ctx.companyId, userId: input.userId } },
        create: { companyId: ctx.companyId, userId: input.userId, commissionPct: input.commissionPct, isActive: input.isActive },
        update: { commissionPct: input.commissionPct, isActive: input.isActive },
      });
      await this.audit.log(tx, ctx, {
        entity: 'sales_rep',
        entityId: input.userId,
        action: before ? 'update' : 'create',
        diff: { commissionPct: { from: before?.commissionPct.toString() ?? null, to: input.commissionPct }, isActive: input.isActive },
      });
      return { ...rep, commissionPct: rep.commissionPct.toString() };
    });
  }

  /** Comisiones devengadas (pendientes de liquidar si `pending`). `sellerUserId` restringe a un vendedor. */
  list(ctx: RequestContext, q: { sellerUserId?: string; pending?: boolean }) {
    return this.uow.run(ctx, async (tx) => {
      const rows = await tx.salesCommission.findMany({
        where: { ...(q.sellerUserId ? { sellerUserId: q.sellerUserId } : {}), ...(q.pending ? { settlementId: null } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      const [docs, users, settlements] = await Promise.all([
        tx.fiscalDocument.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.documentId))] } }, select: { id: true, docType: true, pointOfSale: true, number: true, partyId: true } }),
        tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sellerUserId))] } }, select: { id: true, name: true } }),
        tx.commissionSettlement.findMany({ where: { id: { in: rows.map((r) => r.settlementId).filter((x): x is string => !!x) } }, select: { id: true, number: true } }),
      ]);
      const parties = await tx.party.findMany({ where: { id: { in: docs.map((d) => d.partyId) } }, select: { id: true, legalName: true } });
      const summary = await this.accounts(tx, q.sellerUserId);
      return {
        summary,
        rows: rows.map((r) => {
          const d = docs.find((x) => x.id === r.documentId);
          return {
            ...r,
            baseAmount: r.baseAmount.toString(),
            pct: r.pct.toString(),
            amount: r.amount.toString(),
            seller: users.find((u) => u.id === r.sellerUserId)?.name,
            document: d ? { ...d, party: parties.find((p) => p.id === d.partyId)?.legalName } : null,
            settlement: settlements.find((s) => s.id === r.settlementId)?.number ?? null,
          };
        }),
      };
    });
  }

  /** Liquida lo devengado hasta la fecha (incluidas las reversas): pasa a ser saldo a pagar al vendedor. */
  settle(ctx: RequestContext, input: { sellerUserId: string; periodTo: Date; notes: string | null }) {
    return this.uow.run(
      ctx,
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'commission:' + input.sellerUserId}))`;
        const pending = await tx.salesCommission.findMany({ where: { sellerUserId: input.sellerUserId, settlementId: null, collectedAt: { lte: input.periodTo } } });
        if (!pending.length) throw new DomainError(ErrorCodes.VALIDACION, 'No hay comisiones pendientes hasta esa fecha.');
        const total = roundMoney(pending.reduce((a, r) => a.plus(r.amount.toString()), dec(0)));
        const number = `LC-${await this.numbering.next(tx, ctx.companyId, 'COMMISSION_SETTLEMENT', '', 6)}`;
        const s = await tx.commissionSettlement.create({
          data: { companyId: ctx.companyId, number, sellerUserId: input.sellerUserId, periodTo: input.periodTo, total: total.toString(), notes: input.notes, createdBy: ctx.userId },
        });
        await tx.salesCommission.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { settlementId: s.id } });
        await this.audit.log(tx, ctx, { entity: 'commission_settlement', entityId: s.id, action: 'create', diff: { number, total: total.toString(), count: pending.length } });
        return { ...s, total: s.total.toString(), count: pending.length };
      },
      { idempotent: true },
    );
  }

  /** Saldos por vendedor: pendiente de liquidar, liquidado, pagado y saldo a pagar. */
  private async accounts(tx: Tx, sellerUserId?: string): Promise<SellerAccount[]> {
    const rows = await tx.$queryRaw<{ seller_user_id: string; pending: Prisma.Decimal; settled: Prisma.Decimal; paid: Prisma.Decimal }[]>`
      WITH s AS (
        SELECT seller_user_id FROM sales_commissions UNION SELECT seller_user_id FROM commission_settlements
        UNION SELECT seller_user_id FROM commission_payments
      )
      SELECT s.seller_user_id,
        COALESCE((SELECT SUM(amount) FROM sales_commissions c WHERE c.seller_user_id = s.seller_user_id AND c.settlement_id IS NULL), 0) AS pending,
        COALESCE((SELECT SUM(total) FROM commission_settlements l WHERE l.seller_user_id = s.seller_user_id), 0) AS settled,
        COALESCE((SELECT SUM(p.amount) FROM commission_payments p JOIN expenses e ON e.id = p.expense_id
                  WHERE p.seller_user_id = s.seller_user_id AND e.status = 'POSTED'), 0) AS paid
      FROM s`;
    const filtered = rows.filter((r) => !sellerUserId || r.seller_user_id === sellerUserId);
    const users = await tx.user.findMany({ where: { id: { in: filtered.map((r) => r.seller_user_id) } }, select: { id: true, name: true } });
    return filtered
      .map((r) => {
        const settled = dec(r.settled.toString());
        const paid = dec(r.paid.toString());
        return {
          sellerUserId: r.seller_user_id,
          name: users.find((u) => u.id === r.seller_user_id)?.name ?? '',
          pending: roundMoney(dec(r.pending.toString())).toString(),
          settled: roundMoney(settled).toString(),
          paid: roundMoney(paid).toString(),
          due: roundMoney(settled.minus(paid)).toString(),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Cuenta corriente de un vendedor: liquidaciones (suman) y pagos (restan), con saldo acumulado. */
  statement(ctx: RequestContext, sellerUserId: string) {
    return this.uow.run(ctx, async (tx) => {
      const [settlements, payments, account] = await Promise.all([
        tx.commissionSettlement.findMany({ where: { sellerUserId } }),
        tx.commissionPayment.findMany({ where: { sellerUserId } }),
        this.accounts(tx, sellerUserId),
      ]);
      const expenses = await tx.expense.findMany({
        where: { id: { in: payments.map((p) => p.expenseId) } },
        select: { id: true, number: true, status: true, cashAccount: { select: { name: true } } },
      });
      const fmt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');
      const movements = [
        ...settlements.map((s) => ({
          id: s.id, kind: 'SETTLEMENT' as const, date: s.periodTo, createdAt: s.createdAt, number: s.number,
          description: `Liquidación de lo cobrado hasta el ${fmt(s.periodTo)}`,
          amount: s.total.toString(), voided: false, expenseId: null as string | null,
        })),
        ...payments.map((p) => {
          const e = expenses.find((x) => x.id === p.expenseId);
          return {
            id: p.id, kind: 'PAYMENT' as const, date: p.date, createdAt: p.createdAt, number: p.number,
            description: `Pago${e ? ` desde ${e.cashAccount.name} (gasto ${e.number})` : ''}${p.notes ? ` · ${p.notes}` : ''}`,
            amount: dec(p.amount.toString()).neg().toString(), voided: e?.status === 'VOIDED', expenseId: p.expenseId as string | null,
          };
        }),
      ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      let balance = dec(0);
      const rows = movements.map((m) => {
        if (!m.voided) balance = balance.plus(m.amount);
        return { ...m, balance: roundMoney(balance).toString() };
      });
      return { account: account[0] ?? null, movements: rows.reverse() };
    });
  }

  /**
   * Paga comisiones liquidadas al vendedor: sale el dinero de la caja/banco como un gasto
   * («Comisiones de vendedores», centro de costo Comercial) y baja su saldo a pagar.
   */
  pay(ctx: RequestContext, input: CommissionPayInput) {
    return this.uow.run(
      ctx,
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'commission:' + input.sellerUserId}))`;
        const [account] = await this.accounts(tx, input.sellerUserId);
        const due = dec(account?.due ?? '0');
        if (due.lte(0)) throw new DomainError(ErrorCodes.VALIDACION, 'El vendedor no tiene comisiones liquidadas pendientes de pago. Liquidá primero lo cobrado.');
        if (dec(input.amount).gt(due)) throw new DomainError(ErrorCodes.VALIDACION, `El importe supera el saldo a pagar al vendedor ($ ${due.toFixed(2)}).`);

        const category =
          (await tx.category.findFirst({ where: { kind: 'EXPENSE', name: COMMISSION_EXPENSE_CATEGORY } })) ??
          (await tx.category.create({ data: { companyId: ctx.companyId, kind: 'EXPENSE', name: COMMISSION_EXPENSE_CATEGORY } }));
        if (!category.isActive) await tx.category.update({ where: { id: category.id }, data: { isActive: true } });
        const costCenter = input.costCenterId
          ? await tx.costCenter.findUnique({ where: { id: input.costCenterId } })
          : ((await tx.costCenter.findFirst({ where: { code: 'COM', isActive: true } })) ??
            (await tx.costCenter.findFirst({ where: { name: { equals: 'Comercial', mode: 'insensitive' }, isActive: true } })));
        if (!costCenter) throw new DomainError(ErrorCodes.VALIDACION, 'Elegí el centro de costo donde imputar el pago (no hay uno «Comercial»).');

        const number = `PC-${await this.numbering.next(tx, ctx.companyId, 'COMMISSION_PAYMENT', '', 6)}`;
        const { expense } = await this.expenses.createInTx(tx, ctx, {
          date: input.date ?? undefined,
          categoryId: category.id,
          costCenterId: costCenter.id,
          cashAccountId: input.cashAccountId,
          supplierId: null,
          description: `Comisiones de ${account!.name}${input.notes ? ` · ${input.notes}` : ''}`,
          documentReference: number,
          amount: input.amount,
        });
        const payment = await tx.commissionPayment.create({
          data: {
            companyId: ctx.companyId, number, sellerUserId: input.sellerUserId, date: new Date(expense.date), amount: input.amount,
            expenseId: expense.id, notes: input.notes ?? null, createdBy: ctx.userId,
          },
        });
        await this.audit.log(tx, ctx, { entity: 'commission_payment', entityId: payment.id, action: 'create', diff: { number, amount: input.amount, expense: expense.number } });
        return { ...payment, amount: payment.amount.toString(), expenseNumber: expense.number, due: roundMoney(due.minus(input.amount)).toString() };
      },
      { idempotent: true },
    );
  }
}
