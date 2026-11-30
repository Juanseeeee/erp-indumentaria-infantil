'use client';

import { Fragment, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn, fmtDate, fmtFiscal, fmtMoney, fmtQty, isNegative, todayISO } from '@/lib/format';
import { useCan } from '@/lib/session';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, PageHeader, Select, Spinner, Stat } from '@/components/ui';

interface Commission {
  id: string;
  seller?: string;
  sellerUserId: string;
  collectedAt: string;
  baseAmount: string;
  pct: string;
  amount: string;
  settlement: string | null;
  document: { id: string; docType: string; pointOfSale: number; number: number | null; party?: string } | null;
}
/** Saldos del vendedor: pendiente de liquidar (cobrado), liquidado, pagado y saldo a pagar. */
interface SellerAccount {
  sellerUserId: string;
  name: string;
  pending: string;
  settled: string;
  paid: string;
  due: string;
}
interface Data {
  summary: SellerAccount[];
  rows: Commission[];
}
interface Movement {
  id: string;
  kind: 'SETTLEMENT' | 'PAYMENT';
  date: string;
  number: string;
  description: string;
  amount: string;
  balance: string;
  voided: boolean;
}
interface Statement {
  account: SellerAccount | null;
  movements: Movement[];
}
interface Rep {
  userId: string;
  name: string;
  email: string;
  isRep: boolean;
  commissionPct: string | null;
  isActive: boolean;
}
interface CashAccount {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
  operationBalance: string;
}

/** % habitual de la empresa (confirmado por el cliente): se propone al dar de alta un vendedor. */
const DEFAULT_PCT = '10';
const PAYABLE_FROM = ['CASH_BOX', 'BANK', 'WALLET'];

function CommissionRows({ rows }: { rows: Commission[] }) {
  if (!rows.length) return <EmptyState title="Sin comisiones devengadas" description="La comisión se devenga cuando un cobro se imputa a una factura del vendedor." />;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
          <th className="px-3 py-2 text-left">Cobro</th>
          <th className="px-3 py-2 text-left">Vendedor</th>
          <th className="px-3 py-2 text-left">Factura</th>
          <th className="px-3 py-2 text-right">Base cobrada (sin IVA)</th>
          <th className="px-3 py-2 text-right">%</th>
          <th className="px-3 py-2 text-right">Comisión</th>
          <th className="px-3 py-2 text-left">Liquidación</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="border-b border-border last:border-0">
            <td className="px-3 py-2">{fmtDate(r.collectedAt)}</td>
            <td className="px-3 py-2">{r.seller}</td>
            <td className="px-3 py-2">
              {r.document && <Link className="hover:underline" href={`/ventas/comprobantes/${r.document.id}`}>{fmtFiscal(r.document)}</Link>}
              <span className="text-xs text-muted"> {r.document?.party}</span>
            </td>
            <td className="num px-3 py-2 text-right">{fmtMoney(r.baseAmount)}</td>
            <td className="num px-3 py-2 text-right">{fmtQty(r.pct)}</td>
            <td className={`num px-3 py-2 text-right font-medium ${isNegative(r.amount) ? 'text-danger' : ''}`}>{fmtMoney(r.amount)}</td>
            <td className="px-3 py-2">{r.settlement ?? <Badge tone="warning">Pendiente</Badge>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Cuenta corriente del vendedor: liquidaciones (suman a su saldo) y pagos (lo bajan). */
function StatementTable({ data }: { data: Statement | undefined }) {
  if (!data) return <Spinner />;
  if (!data.movements.length) return <p className="p-3 text-sm text-muted">Todavía no hay liquidaciones ni pagos.</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
          <th className="px-3 py-2 text-left">Fecha</th>
          <th className="px-3 py-2 text-left">Número</th>
          <th className="px-3 py-2 text-left">Concepto</th>
          <th className="px-3 py-2 text-right">Importe</th>
          <th className="px-3 py-2 text-right">Saldo a pagar</th>
        </tr>
      </thead>
      <tbody>
        {data.movements.map((m) => (
          <tr key={m.id} className="border-b border-border last:border-0">
            <td className="px-3 py-2">{fmtDate(m.date)}</td>
            <td className="px-3 py-2 font-medium">{m.number}</td>
            <td className="px-3 py-2">
              {m.description} {m.voided && <Badge tone="danger">Anulado</Badge>}
            </td>
            <td className={cn('num px-3 py-2 text-right', m.voided && 'text-muted line-through', !m.voided && isNegative(m.amount) && 'text-success')}>{fmtMoney(m.amount)}</td>
            <td className="num px-3 py-2 text-right font-medium">{fmtMoney(m.balance)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PayForm({ account, onDone }: { account: SellerAccount; onDone: () => void }) {
  const qc = useQueryClient();
  const accountsQuery = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => api.get<CashAccount[]>('/treasury/accounts') });
  const cashAccounts = (accountsQuery.data ?? []).filter((a) => a.isActive && PAYABLE_FROM.includes(a.type));
  const [form, setForm] = useState({ cashAccountId: '', amount: account.due, date: todayISO(), notes: '' });
  const selected = cashAccounts.find((a) => a.id === form.cashAccountId);
  const pay = useMutation({
    mutationFn: () => api.post<{ number: string; expenseNumber: string; due: string }>('/sales/commissions/pay', { sellerUserId: account.sellerUserId, ...form, notes: form.notes || null }),
    onSuccess: (p) => {
      toast.success(`Pago ${p.number} registrado (gasto ${p.expenseNumber}). Saldo a pagar: ${fmtMoney(p.due)}.`);
      qc.invalidateQueries({ queryKey: ['commissions'] });
      qc.invalidateQueries({ queryKey: ['commission-account'] });
      qc.invalidateQueries({ queryKey: ['treasury-accounts'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      onDone();
    },
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  function submit(e: FormEvent) {
    e.preventDefault();
    pay.mutate();
  }
  return (
    <form onSubmit={submit} className="grid gap-3 border-t border-border bg-surface-2/40 p-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="comisiones-pago">
      {pay.error && <div className="sm:col-span-2 lg:col-span-4"><ErrorBox error={pay.error} /></div>}
      <Field label="Pagar desde" htmlFor="cp-acc" hint={selected ? `Saldo ${fmtMoney(selected.operationBalance)}` : 'Caja (efectivo) o banco (transferencia)'} tour="comisiones-pago-cuenta">
        <Select id="cp-acc" required value={form.cashAccountId} onChange={set('cashAccountId')}>
          <option value="">Elegí…</option>
          {cashAccounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </Select>
      </Field>
      <Field label="Importe" htmlFor="cp-amount" hint={`Saldo a pagar ${fmtMoney(account.due)}`}>
        <Input id="cp-amount" className="num text-right" inputMode="decimal" required value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.replace(',', '.') }))} />
      </Field>
      <Field label="Fecha" htmlFor="cp-date">
        <Input id="cp-date" type="date" required value={form.date} onChange={set('date')} />
      </Field>
      <Field label="Nota (opcional)" htmlFor="cp-notes">
        <Input id="cp-notes" placeholder="Ej.: semana del 24/11" value={form.notes} onChange={set('notes')} />
      </Field>
      <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" loading={pay.isPending} data-tour="comisiones-pago-confirmar">Registrar pago</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
      </div>
    </form>
  );
}

function SellerAccountsCard({ summary, periodTo, setPeriodTo }: { summary: SellerAccount[]; periodTo: string; setPeriodTo: (v: string) => void }) {
  const can = useCan();
  const qc = useQueryClient();
  const [paying, setPaying] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const statement = useQuery({
    queryKey: ['commission-account', open],
    queryFn: () => api.get<Statement>(`/sales/commissions/account/${open}`),
    enabled: !!open,
  });
  const settle = useMutation({
    mutationFn: (sellerUserId: string) => api.post<{ number: string; total: string }>('/sales/commissions/settle', { sellerUserId, periodTo }),
    onSuccess: (s) => {
      toast.success(`Liquidación ${s.number} por ${fmtMoney(s.total)}: pasa al saldo a pagar del vendedor.`);
      qc.invalidateQueries({ queryKey: ['commissions'] });
      qc.invalidateQueries({ queryKey: ['commission-account'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const canPay = can('treasury.move');

  return (
    <Card className="mb-4 overflow-x-auto" tour="comisiones-pendiente">
      <div className="flex flex-wrap items-center gap-3 p-3">
        <p className="font-medium">Cuenta de cada vendedor</p>
        <div className="ml-auto flex items-center gap-2 text-sm">
          <span className="text-muted">Liquidar cobros hasta</span>
          <Input data-tour="comisiones-hasta" type="date" aria-label="Liquidar hasta" className="w-44" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
        </div>
      </div>
      {!summary.length ? (
        <p className="px-3 pb-3 text-sm text-muted">Todavía no hay comisiones: aparecen cuando se cobra una factura de un vendedor.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-y border-border bg-surface-2/60 text-xs text-muted uppercase">
              <th className="px-3 py-2 text-left">Vendedor</th>
              <th className="px-3 py-2 text-right">Cobrado sin liquidar</th>
              <th className="px-3 py-2 text-right">Saldo a pagar</th>
              <th className="px-3 py-2 text-right" />
            </tr>
          </thead>
          <tbody>
            {summary.map((s) => (
              <Fragment key={s.sellerUserId}>
                <tr className="border-b border-border">
                  <td className="px-3 py-2 font-medium">{s.name}</td>
                  <td className="num px-3 py-2 text-right">{fmtMoney(s.pending)}</td>
                  <td className={cn('num px-3 py-2 text-right font-semibold', Number(s.due) > 0 && 'text-warning')} data-tour="comisiones-saldo">{fmtMoney(s.due)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-tour="comisiones-liquidar"
                      disabled={Number(s.pending) === 0}
                      loading={settle.isPending && settle.variables === s.sellerUserId}
                      onClick={() => settle.mutate(s.sellerUserId)}
                    >
                      Liquidar
                    </Button>{' '}
                    {canPay && (
                      <Button size="sm" data-tour="comisiones-pagar" disabled={Number(s.due) <= 0} onClick={() => setPaying(paying === s.sellerUserId ? null : s.sellerUserId)}>
                        Pagar
                      </Button>
                    )}{' '}
                    <Button variant="ghost" size="sm" data-tour="comisiones-ver-cuenta" onClick={() => setOpen(open === s.sellerUserId ? null : s.sellerUserId)}>
                      {open === s.sellerUserId ? 'Ocultar cuenta' : 'Ver cuenta'}
                    </Button>
                  </td>
                </tr>
                {paying === s.sellerUserId && (
                  <tr>
                    <td colSpan={4} className="p-0">
                      <PayForm account={s} onDone={() => setPaying(null)} />
                    </td>
                  </tr>
                )}
                {open === s.sellerUserId && (
                  <tr>
                    <td colSpan={4} className="border-b border-border p-0" data-tour="comisiones-cuenta">
                      <StatementTable data={statement.data} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      <p className="p-3 text-xs text-muted">
        Cada semana: «Liquidar» cierra lo cobrado hasta la fecha y lo pasa al saldo a pagar. «Pagar» registra el pago en efectivo (caja) o por transferencia (banco): sale el dinero como gasto «Comisiones de vendedores» y baja el saldo.
      </p>
    </Card>
  );
}

export default function CommissionsPage() {
  const can = useCan();
  const manage = can('sales.commissions.manage');
  const qc = useQueryClient();
  const [pending, setPending] = useState(true);
  const [periodTo, setPeriodTo] = useState(todayISO());
  const [pct, setPct] = useState<Record<string, string>>({});
  const all = useQuery({ queryKey: ['commissions', pending], queryFn: () => api.get<Data>(`/sales/commissions?pending=${pending}`), enabled: manage });
  const mine = useQuery({ queryKey: ['commissions', 'mine'], queryFn: () => api.get<Data>('/sales/commissions/mine'), enabled: !manage });
  const myAccount = useQuery({ queryKey: ['commission-account', 'mine'], queryFn: () => api.get<Statement>('/sales/commissions/mine/account'), enabled: !manage });
  const reps = useQuery({ queryKey: ['sales-reps'], queryFn: () => api.get<Rep[]>('/sales/reps'), enabled: manage });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['commissions'] }); qc.invalidateQueries({ queryKey: ['sales-reps'] }); };
  const saveRep = useMutation({
    mutationFn: (r: Rep & { pct: string; active: boolean }) => api.put('/sales/reps', { userId: r.userId, commissionPct: r.pct, isActive: r.active }),
    onSuccess: () => { toast.success('Vendedor actualizado. El nuevo % rige para las facturas que se emitan desde ahora.'); refresh(); },
    onError: (e) => toast.error(e.message),
  });

  if (!manage) {
    if (mine.isLoading || myAccount.isLoading) return <Spinner />;
    const acc = myAccount.data?.account;
    return (
      <div className="max-w-5xl">
        <PageHeader title="Mis comisiones" description="Se calculan sobre lo cobrado (sin IVA): cada cobro imputado a una factura tuya suma; si se revierte, resta. Cada semana se liquidan y se te pagan." />
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Stat label="Cobrado sin liquidar" value={fmtMoney(acc?.pending ?? '0')} tour="comisiones-mis-pendiente" />
          <Stat label="Liquidado a cobrar" value={fmtMoney(acc?.due ?? '0')} tone={Number(acc?.due ?? 0) > 0 ? 'warning' : undefined} tour="comisiones-mis-saldo" />
          <Stat label="Total cobrado" value={fmtMoney(acc?.paid ?? '0')} />
        </div>
        <Card className="mb-4 overflow-x-auto" tour="comisiones-mis-cuenta">
          <p className="p-3 font-medium">Liquidaciones y pagos</p>
          <StatementTable data={myAccount.data} />
        </Card>
        <Card className="overflow-x-auto" tour="comisiones-mis-detalle"><CommissionRows rows={mine.data?.rows ?? []} /></Card>
      </div>
    );
  }

  return (
    <div className="max-w-6xl">
      <PageHeader title="Comisiones" description="La comisión se calcula sobre lo cobrado, sin IVA: se devenga al imputar cada cobro a la factura del vendedor. Se liquida y se paga desde caja o banco." />
      {all.isLoading ? <Spinner /> : <SellerAccountsCard summary={all.data?.summary ?? []} periodTo={periodTo} setPeriodTo={setPeriodTo} />}
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-4" tour="comisiones-vendedores">
          <p className="mb-2 font-medium">Vendedores</p>
          {reps.isLoading ? <Spinner /> : (
            <table className="w-full text-sm">
              <tbody>
                {reps.data?.map((r) => {
                  const value = pct[r.userId] ?? r.commissionPct ?? '';
                  return (
                    <tr key={r.userId} className="border-b border-border last:border-0">
                      <td className="py-1.5">{r.name}{r.isRep && r.isActive && <Badge tone="accent">Vendedor</Badge>}</td>
                      <td className="w-24 py-1">
                        <Input aria-label={`% de ${r.name}`} className="num h-8 text-right" inputMode="decimal" placeholder="%" value={value} onChange={(e) => setPct({ ...pct, [r.userId]: e.target.value.replace(',', '.') })} />
                      </td>
                      <td className="py-1 pl-2 text-right">
                        <Button variant="ghost" onClick={() => saveRep.mutate({ ...r, pct: value || DEFAULT_PCT, active: true })}>{r.isRep && r.isActive ? 'Guardar' : 'Hacer vendedor'}</Button>
                        {r.isRep && r.isActive && <Button variant="ghost" onClick={() => saveRep.mutate({ ...r, pct: r.commissionPct ?? '0', active: false })}>Quitar</Button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="mt-2 text-xs text-muted">Si no escribís otro %, se usa el {DEFAULT_PCT} %. El % queda fijo en cada factura al emitirla.</p>
        </Card>
        <Card className="p-4 text-sm">
          <p className="mb-2 font-medium">Cómo se calcula</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>El vendedor vende y se emite la factura: queda con su %.</li>
            <li>Cuando el cliente paga y el cobro se imputa a esa factura, se devenga la comisión sobre lo cobrado <strong>sin IVA</strong>.</li>
            <li>Ejemplo: factura de $ 100.000 sin IVA. Cobra la mitad ($ 50.000) → comisión al 10 % = $ 5.000. Si la factura tuviera IVA, se descuenta antes de calcular.</li>
            <li>Cada semana, «Liquidar» y después «Pagar» desde caja o banco.</li>
          </ol>
        </Card>
      </div>
      <Card className="overflow-x-auto" tour="comisiones-detalle">
        <div className="flex items-center gap-3 p-3">
          <p className="font-medium">Detalle por cobro</p>
          <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Solo pendientes de liquidar</label>
        </div>
        {all.isLoading ? <Spinner /> : <CommissionRows rows={all.data?.rows ?? []} />}
      </Card>
    </div>
  );
}
