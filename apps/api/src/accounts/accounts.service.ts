import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { AccountOpeningSchema, AllocateInput, AllocateSchema, VoidSchema, type AccountOpeningInput } from '@erp/contracts';
import { DomainError, ErrorCodes, dec, roundMoney } from '@erp/domain-core';
import type { Tx } from '../prisma/prisma.service';
import { can, type RequestContext } from '../common/context';
import { UnitOfWork } from '../common/unit-of-work';
import { Ctx, RequirePermissions } from '../common/decorators';
import { AuditService } from '../common/common.service';
import { ZodPipe } from '../common/zod.pipe';
import { businessDate } from '../common/dates';
import { AllocationsService } from './allocations.service';

export interface PostEntryInput {
  partyId: string;
  accountType: AccountType;
  entryType: string;
  sourceDocType: string;
  sourceDocId: string;
  description: string;
  date: Date;
  dueDate?: Date | null;
  /** Con signo: positivo aumenta la deuda. */
  amount: string;
}

/**
 * Cuentas corrientes. Fuente de verdad: account_entries (amount inmutable, sin borrado).
 * Las imputaciones (AllocationsService) solo modifican open_amount.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly allocations: AllocationsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Saldo inicial (migración desde el sistema anterior): un movimiento «Saldo inicial» que se cobra/paga
   * e imputa como cualquier comprobante. Positivo = deuda; negativo = saldo a favor.
   */
  opening(ctx: RequestContext, input: AccountOpeningInput) {
    return this.uow.run(ctx, async (tx) => {
      const party = await tx.party.findUnique({ where: { id: input.partyId }, include: { roles: true } });
      if (!party) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El tercero no existe.', 404);
      const role = input.accountType === 'RECEIVABLE' ? 'CUSTOMER' : 'SUPPLIER';
      if (!party.roles.some((r) => r.role === role || (role === 'SUPPLIER' && r.role === 'WORKSHOP'))) {
        throw new DomainError(ErrorCodes.VALIDACION, input.accountType === 'RECEIVABLE' ? 'El tercero no es cliente.' : 'El tercero no es proveedor ni taller.');
      }
      const date = new Date(`${input.date}T00:00:00Z`);
      const entry = await this.post(tx, ctx, {
        partyId: input.partyId,
        accountType: input.accountType,
        entryType: 'OPENING',
        sourceDocType: 'OPENING',
        sourceDocId: randomUUID(),
        description: input.description?.trim() || `Saldo inicial al ${input.date.split('-').reverse().join('/')}`,
        date,
        dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00Z`) : date,
        amount: input.amount,
      });
      await this.audit.log(tx, ctx, { entity: 'account_entry', entityId: entry.id, action: 'opening', diff: { partyId: input.partyId, accountType: input.accountType, amount: input.amount } });
      return { ...entry, amount: entry.amount.toString(), openAmount: entry.openAmount.toString() };
    });
  }

  /** Anula un saldo inicial mal cargado (sin imputaciones): un contramovimiento lo cancela. Nada se borra. */
  voidOpening(ctx: RequestContext, entryId: string, reason: string) {
    return this.uow.run(ctx, async (tx) => {
      await tx.$queryRaw`SELECT id FROM account_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
      const e = await tx.accountEntry.findUnique({ where: { id: entryId } });
      if (!e || e.entryType !== 'OPENING') throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El saldo inicial no existe.', 404);
      if (!e.openAmount.equals(e.amount)) throw new DomainError(ErrorCodes.VALIDACION, 'El saldo inicial ya tiene cobros o pagos imputados: primero revertí esas imputaciones.');
      const reversal = await this.post(tx, ctx, {
        partyId: e.partyId, accountType: e.accountType, entryType: 'REVERSAL', sourceDocType: 'OPENING_VOID', sourceDocId: e.sourceDocId,
        description: `Anulación ${e.description}: ${reason}`, date: businessDate(), dueDate: null, amount: e.amount.negated().toString(),
      });
      const amount = e.amount.abs().toString();
      if (e.amount.gt(0)) await this.allocations.allocateInTx(tx, ctx, reversal.id, [{ entryId: e.id, amount }], reason);
      else await this.allocations.allocateInTx(tx, ctx, e.id, [{ entryId: reversal.id, amount }], reason);
      await this.audit.log(tx, ctx, { entity: 'account_entry', entityId: e.id, action: 'void_opening', reason });
      return { id: e.id };
    });
  }

  post(tx: Tx, ctx: Pick<RequestContext, 'companyId' | 'userId'>, input: PostEntryInput) {
    const amount = roundMoney(input.amount).toString();
    return tx.accountEntry.create({
      data: {
        companyId: ctx.companyId,
        partyId: input.partyId,
        accountType: input.accountType,
        entryType: input.entryType,
        sourceDocType: input.sourceDocType,
        sourceDocId: input.sourceDocId,
        description: input.description,
        date: input.date,
        dueDate: input.dueDate ?? null,
        amount,
        openAmount: amount,
        createdBy: ctx.userId,
      },
    });
  }

  /** Vencimiento por defecto según la condición de pago del proveedor o del cliente (primera cuota). */
  async defaultDueDate(tx: Tx, partyId: string, issueDate: Date, side: 'SUPPLIER' | 'CUSTOMER' = 'SUPPLIER', paymentTermId?: string | null): Promise<Date> {
    let termId = paymentTermId ?? null;
    if (!termId) {
      const profile = side === 'SUPPLIER' ? await tx.supplierProfile.findUnique({ where: { partyId } }) : await tx.customerProfile.findUnique({ where: { partyId } });
      termId = profile?.paymentTermId ?? null;
    }
    const term = termId ? await tx.paymentTerm.findUnique({ where: { id: termId } }) : null;
    const days = term?.days[0] ?? 0;
    return new Date(issueDate.getTime() + days * 86_400_000);
  }

  /** Saldo de la cuenta corriente (positivo = nos debe / le debemos). */
  async balanceOf(tx: Tx, partyId: string, accountType: AccountType) {
    const r = await tx.accountEntry.aggregate({ where: { partyId, accountType }, _sum: { amount: true } });
    return dec(r._sum.amount?.toString() ?? '0');
  }

  /** Estado de cuenta. Con `from`/`to` se ve el período con el saldo anterior; la antigüedad es siempre de todo lo pendiente. */
  ledger(ctx: RequestContext, partyId: string, accountType: AccountType, from?: string, to?: string) {
    return this.uow.run(ctx, async (tx) => {
      const party = await tx.party.findUnique({ where: { id: partyId }, select: { id: true, code: true, legalName: true, taxId: true, taxIdType: true } });
      if (!party) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El tercero no existe.', 404);
      const all = await tx.accountEntry.findMany({ where: { partyId, accountType }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const before = from ? all.filter((r) => iso(r.date) < from) : [];
      const rows = all.filter((r) => (!from || iso(r.date) >= from) && (!to || iso(r.date) <= to));
      const previousBalance = before.reduce((a, r) => a.plus(r.amount.toString()), dec(0));
      let balance = previousBalance;
      const allocations = await this.allocations.forParty(tx, all);
      const today = businessDate();
      const aging = { current: dec(0), d30: dec(0), d60: dec(0), d90: dec(0), over90: dec(0) };
      for (const r of all) {
        const open = dec(r.openAmount.toString());
        if (open.lte(0)) continue;
        const days = r.dueDate ? Math.floor((today.getTime() - r.dueDate.getTime()) / 86_400_000) : 0;
        const k = days <= 0 ? 'current' : days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'over90';
        aging[k] = aging[k].plus(open);
      }
      return {
        party,
        entries: rows.map((r) => {
          balance = balance.plus(r.amount.toString());
          return { ...r, amount: r.amount.toString(), openAmount: r.openAmount.toString(), balance: balance.toFixed(2) };
        }),
        allocations,
        /** Lo pendiente de todo el historial (para imputar aunque se esté viendo un período). */
        open: all
          .filter((r) => !dec(r.openAmount.toString()).isZero())
          .map((r) => ({ id: r.id, date: r.date, dueDate: r.dueDate, description: r.description, openAmount: r.openAmount.toString() })),
        previousBalance: from ? previousBalance.toFixed(2) : null,
        periodBalance: balance.toFixed(2),
        balance: all.reduce((a, r) => a.plus(r.amount.toString()), dec(0)).toFixed(2),
        unappliedCredits: all.reduce((a, r) => (dec(r.openAmount.toString()).lt(0) ? a.plus(r.openAmount.toString()) : a), dec(0)).abs().toFixed(2),
        aging: Object.fromEntries(Object.entries(aging).map(([k, v]) => [k, v.toFixed(2)])),
      };
    });
  }

  /** Saldos por tercero con antigüedad de lo vencido. */
  balances(ctx: RequestContext, accountType: AccountType) {
    const today = businessDate();
    return this.uow.run(ctx, async (tx) => {
      return tx.$queryRaw<{ party_id: string; legal_name: string; code: string; balance: string; overdue: string; over60: string; credits: string; next_due: Date | null }[]>`
        SELECT e.party_id, p.legal_name, p.code,
               SUM(e.amount)::text AS balance,
               COALESCE(SUM(e.open_amount) FILTER (WHERE e.open_amount > 0 AND e.due_date < ${today}::date), 0)::text AS overdue,
               COALESCE(SUM(e.open_amount) FILTER (WHERE e.open_amount > 0 AND e.due_date < ${today}::date - 60), 0)::text AS over60,
               COALESCE(-SUM(e.open_amount) FILTER (WHERE e.open_amount < 0), 0)::text AS credits,
               MIN(e.due_date) FILTER (WHERE e.open_amount > 0 AND e.due_date >= ${today}::date) AS next_due
        FROM account_entries e JOIN parties p ON p.id = e.party_id
        WHERE e.account_type = ${accountType}::"AccountType"
        GROUP BY e.party_id, p.legal_name, p.code
        HAVING SUM(e.amount) <> 0 OR SUM(e.open_amount) <> 0
        ORDER BY SUM(e.amount) DESC`;
    });
  }

  /** Comprobantes con saldo pendiente y saldos a favor sin imputar (para cobrar o imputar). */
  openItems(ctx: RequestContext, partyId: string, accountType: AccountType) {
    return this.uow.run(ctx, async (tx) => {
      const rows = await tx.accountEntry.findMany({
        where: { partyId, accountType, NOT: { openAmount: 0 } },
        orderBy: [{ dueDate: 'asc' }, { date: 'asc' }],
      });
      const map = (r: (typeof rows)[number]) => ({ ...r, amount: r.amount.toString(), openAmount: r.openAmount.toString() });
      return { debits: rows.filter((r) => r.amount.gt(0)).map(map), credits: rows.filter((r) => r.amount.lt(0)).map(map) };
    });
  }
}

const TypeQuery = z.object({ tipo: z.enum(['PAYABLE', 'RECEIVABLE']).default('PAYABLE') });
const LedgerQuery = TypeQuery.extend({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** Mover saldos: clientes con `receivables.collect`, proveedores con `payables.pay`. */
function assertCanMove(ctx: RequestContext, type: AccountType) {
  const perm = type === 'RECEIVABLE' ? 'receivables.collect' : 'payables.pay';
  if (!can(ctx, perm)) throw new DomainError(ErrorCodes.SIN_PERMISO, `No tenés permiso para esta acción (${perm}).`, 403);
}

function assertCanView(ctx: RequestContext, type: AccountType) {
  const perm = type === 'RECEIVABLE' ? 'accounts.receivable.view' : 'accounts.payable.view';
  if (!can(ctx, perm)) throw new DomainError(ErrorCodes.SIN_PERMISO, `No tenés permiso para esta acción (${perm}).`, 403);
}

@Controller('accounts')
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly allocations: AllocationsService,
  ) {}

  @Get('balances')
  balances(@Ctx() ctx: RequestContext, @Query(new ZodPipe(TypeQuery)) q: z.infer<typeof TypeQuery>) {
    assertCanView(ctx, q.tipo);
    return this.accounts.balances(ctx, q.tipo);
  }

  /** Imputar un saldo a favor (cobro o pago sin imputar, nota de crédito) contra comprobantes pendientes. */
  @Post('allocations')
  async allocate(@Ctx() ctx: RequestContext, @Body(new ZodPipe(AllocateSchema)) b: AllocateInput) {
    assertCanMove(ctx, await this.allocations.accountTypeOf(ctx, b.creditEntryId));
    return this.allocations.allocate(ctx, b);
  }

  @Post('opening')
  opening(@Ctx() ctx: RequestContext, @Body(new ZodPipe(AccountOpeningSchema)) b: AccountOpeningInput) {
    assertCanMove(ctx, b.accountType);
    return this.accounts.opening(ctx, b);
  }

  @Post('opening/:id/void')
  async voidOpening(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(VoidSchema)) b: { reason: string }) {
    assertCanMove(ctx, await this.allocations.accountTypeOf(ctx, id));
    return this.accounts.voidOpening(ctx, id, b.reason);
  }

  @Post('allocations/:id/reverse')
  async reverse(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(VoidSchema)) b: { reason: string }) {
    assertCanMove(ctx, await this.allocations.accountTypeOfAllocation(ctx, id));
    return this.allocations.reverse(ctx, id, b.reason);
  }

  @Get(':partyId/open')
  open(@Ctx() ctx: RequestContext, @Param('partyId', ParseUUIDPipe) partyId: string, @Query(new ZodPipe(TypeQuery)) q: z.infer<typeof TypeQuery>) {
    assertCanView(ctx, q.tipo);
    return this.accounts.openItems(ctx, partyId, q.tipo);
  }

  @Get(':partyId')
  ledger(@Ctx() ctx: RequestContext, @Param('partyId', ParseUUIDPipe) partyId: string, @Query(new ZodPipe(LedgerQuery)) q: z.infer<typeof LedgerQuery>) {
    assertCanView(ctx, q.tipo);
    return this.accounts.ledger(ctx, partyId, q.tipo, q.from, q.to);
  }
}
