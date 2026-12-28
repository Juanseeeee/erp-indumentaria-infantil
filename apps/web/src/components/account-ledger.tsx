'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Undo2 } from 'lucide-react';
import { dec } from '@erp/domain-core';
import { suggestAllocation } from '@erp/domain-sales';
import { api, qs } from '@/lib/api';
import { ENTRY_TYPES, fmtDate, fmtMoney, isZero, todayISO } from '@/lib/format';
import { useCan } from '@/lib/session';
import { PrintButton } from './doc-print';
import { Button, Card, ConfirmPanel, ErrorBox, Field, Input, LinkButton, PageHeader, Select, Spinner, Stat } from './ui';

interface Entry {
  id: string;
  date: string;
  dueDate: string | null;
  description: string;
  entryType: string;
  sourceDocType: string;
  sourceDocId: string;
  amount: string;
  openAmount: string;
  balance: string;
}
interface Ledger {
  party: { legalName: string; code: string; taxId: string } | null;
  balance: string;
  previousBalance: string | null;
  periodBalance: string;
  unappliedCredits: string;
  aging: Record<'current' | 'd30' | 'd60' | 'd90' | 'over90', string>;
  entries: Entry[];
  open: { id: string; date: string; dueDate: string | null; description: string; openAmount: string }[];
  allocations: { id: string; debitEntryId: string; creditEntryId: string; amount: string; createdAt: string; debit?: string; credit?: string }[];
}

type Kind = 'RECEIVABLE' | 'PAYABLE';
const TEXT = {
  RECEIVABLE: {
    who: 'cliente',
    move: 'receivables.collect',
    action: { label: 'Nuevo cobro', href: (id: string) => `/cobros/nuevo?cliente=${id}` },
    credits: 'a favor del cliente',
    legend: 'Debe = facturas, notas de débito y saldos iniciales. Haber = cobros y notas de crédito. Pendiente = lo que falta cobrar o imputar de cada movimiento.',
  },
  PAYABLE: {
    who: 'proveedor',
    move: 'payables.pay',
    action: { label: 'Pagar', href: (id: string) => `/pagos/nuevo?proveedor=${id}` },
    credits: 'a favor nuestro (pagos o notas de crédito sin imputar)',
    legend: 'Haber = lo que le debemos (facturas, liquidaciones de taller, saldos iniciales). Debe = pagos y notas de crédito. Saldo positivo = le debemos. Pendiente = lo que falta pagar o imputar.',
  },
} as const;

function docHref(kind: Kind, e: Entry) {
  if (e.sourceDocType === 'FISCAL_DOCUMENT') return kind === 'RECEIVABLE' ? `/ventas/comprobantes/${e.sourceDocId}` : null;
  if (e.sourceDocType.startsWith('CUSTOMER_RECEIPT')) return `/cobros/${e.sourceDocId}`;
  if (e.sourceDocType.startsWith('SUPPLIER_PAYMENT')) return `/pagos/${e.sourceDocId}`;
  return null;
}

/**
 * Estado de cuenta de un cliente o proveedor: período con saldo anterior, antigüedad de lo pendiente,
 * imputación de saldos a favor, saldo inicial (migración) y reversión de imputaciones.
 */
export function AccountLedger({ partyId, kind }: { partyId: string; kind: Kind }) {
  const qc = useQueryClient();
  const can = useCan();
  const T = TEXT[kind];
  const canMove = can(T.move);
  const [range, setRange] = useState({ from: '', to: '' });
  const key = ['ledger', kind, partyId, range];
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api.get<Ledger>(`/accounts/${partyId}${qs({ tipo: kind, from: range.from || undefined, to: range.to || undefined })}`) });
  const [creditId, setCreditId] = useState('');
  const [reversing, setReversing] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [opening, setOpening] = useState<{ date: string; dueDate: string; amount: string; description: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['ledger', kind, partyId] });

  const allocate = useMutation({
    mutationFn: () => {
      const credit = data!.open.find((e) => e.id === creditId)!;
      const debits = data!.open.filter((e) => dec(e.openAmount).gt(0));
      const lines = suggestAllocation(debits, dec(credit.openAmount).abs());
      return api.post('/accounts/allocations', { creditEntryId: creditId, allocations: lines.map((l) => ({ entryId: l.id, amount: l.amount.toFixed(2) })) });
    },
    onSuccess: () => { toast.success('Saldo imputado a los comprobantes más antiguos.'); setCreditId(''); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const reverse = useMutation({
    mutationFn: () => api.post(`/accounts/allocations/${reversing}/reverse`, { reason }),
    onSuccess: () => { toast.success('Imputación revertida.'); setReversing(null); setReason(''); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const voidOpening = useMutation({
    mutationFn: () => api.post(`/accounts/opening/${voiding}/void`, { reason }),
    onSuccess: () => { toast.success('Saldo inicial anulado.'); setVoiding(null); setReason(''); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const saveOpening = useMutation({
    mutationFn: () =>
      api.post('/accounts/opening', { partyId, accountType: kind, date: opening!.date, dueDate: opening!.dueDate || null, amount: opening!.amount, description: opening!.description || null }),
    onSuccess: () => { toast.success('Saldo inicial cargado.'); setOpening(null); refresh(); },
    onError: (e) => toast.error(e.message),
  });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const all = data.entries;
  const credits = data.open.filter((e) => dec(e.openAmount).lt(0));
  const hasDebits = data.open.some((e) => dec(e.openAmount).gt(0));
  const filtered = !!(range.from || range.to);
  function submitOpening(e: FormEvent) {
    e.preventDefault();
    saveOpening.mutate();
  }

  return (
    <div className="max-w-5xl">
      <PageHeader
        tour={kind === 'RECEIVABLE' ? 'cxc-cliente-encabezado' : 'cxp-encabezado'}
        title={`Estado de cuenta · ${data.party?.legalName}`}
        description={`CUIT ${data.party?.taxId ?? '—'} · al ${fmtDate(todayISO())}`}
        actions={
          <div className="print-hide flex flex-wrap gap-2">
            {canMove && <LinkButton href={T.action.href(partyId)} tour={kind === 'RECEIVABLE' ? 'cxc-cliente-nuevo-cobro' : 'cxp-pagar'}>{T.action.label}</LinkButton>}
            {canMove && !opening && (
              <Button variant="secondary" data-tour="cc-saldo-inicial" onClick={() => setOpening({ date: todayISO(), dueDate: '', amount: '', description: '' })}>Saldo inicial</Button>
            )}
            <PrintButton />
          </div>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3" data-tour={kind === 'RECEIVABLE' ? 'cxc-cliente-antiguedad' : 'cxp-antiguedad'}>
        <Stat label="Saldo" value={fmtMoney(data.balance)} />
        <Stat label="A vencer" value={fmtMoney(data.aging.current)} />
        <Stat label="1–30 días" value={fmtMoney(data.aging.d30)} tone={isZero(data.aging.d30) ? undefined : 'warning'} />
        <Stat label="31–60 días" value={fmtMoney(data.aging.d60)} tone={isZero(data.aging.d60) ? undefined : 'warning'} />
        <Stat label="61–90 días" value={fmtMoney(data.aging.d90)} tone={isZero(data.aging.d90) ? undefined : 'danger'} />
        <Stat label="+90 días" value={fmtMoney(data.aging.over90)} tone={isZero(data.aging.over90) ? undefined : 'danger'} />
      </div>

      {opening && (
        <Card className="print-hide mb-4 p-4" tour="cc-saldo-inicial-form">
          <p className="font-medium">Saldo inicial</p>
          <p className="mb-3 text-sm text-muted">
            Para arrancar con lo que el {T.who} ya debía (o tenía a favor) en el sistema anterior. Se cobra o paga e imputa como cualquier comprobante. Positivo = deuda; negativo = saldo a favor.
          </p>
          <form onSubmit={submitOpening} className="grid gap-3 sm:grid-cols-4">
            <Field label="Importe ($)" htmlFor="op-amount" hint="Ej.: 150000 o -5000">
              <Input id="op-amount" required inputMode="decimal" className="num" value={opening.amount} onChange={(e) => setOpening({ ...opening, amount: e.target.value.replace(',', '.') })} />
            </Field>
            <Field label="Fecha" htmlFor="op-date"><Input id="op-date" type="date" required value={opening.date} onChange={(e) => setOpening({ ...opening, date: e.target.value })} /></Field>
            <Field label="Vence" htmlFor="op-due" hint="Opcional"><Input id="op-due" type="date" value={opening.dueDate} onChange={(e) => setOpening({ ...opening, dueDate: e.target.value })} /></Field>
            <Field label="Detalle" htmlFor="op-desc" hint="Opcional"><Input id="op-desc" placeholder="Ej.: Saldo SISAGO al 31/12" value={opening.description} onChange={(e) => setOpening({ ...opening, description: e.target.value })} /></Field>
            <div className="flex gap-2 sm:col-span-4">
              <Button type="submit" loading={saveOpening.isPending}>Cargar saldo inicial</Button>
              <Button type="button" variant="secondary" onClick={() => setOpening(null)}>Cancelar</Button>
            </div>
          </form>
        </Card>
      )}

      {credits.length > 0 && hasDebits && canMove && (
        <Card className="print-hide mb-4 flex flex-wrap items-end gap-3 border-warning/40 p-4" tour={kind === 'PAYABLE' ? 'cxp-imputar' : 'cxc-cliente-imputar'}>
          <div className="min-w-72 flex-1">
            <p className="text-sm font-medium">Hay {fmtMoney(data.unappliedCredits)} {T.credits}</p>
            <Select aria-label="Saldo a imputar" className="mt-2" value={creditId} onChange={(e) => setCreditId(e.target.value)}>
              <option value="">{kind === 'PAYABLE' ? 'Elegí el pago o la nota de crédito…' : 'Elegí el cobro o crédito…'}</option>
              {credits.map((c) => <option key={c.id} value={c.id}>{c.description} · {fmtMoney(c.openAmount.replace('-', ''))}</option>)}
            </Select>
          </div>
          <Button data-tour={kind === 'PAYABLE' ? 'cxp-imputar-boton' : 'cxc-cliente-imputar-boton'} disabled={!creditId} loading={allocate.isPending} onClick={() => allocate.mutate()}>Imputar por vencimiento</Button>
        </Card>
      )}

      {(reversing || voiding) && (
        <div className="print-hide mb-4">
          <ConfirmPanel
            title={reversing ? 'Revertir la imputación' : 'Anular el saldo inicial'}
            impact={reversing ? 'El comprobante vuelve a quedar pendiente y el saldo a favor queda libre. Si generó comisión, se descuenta.' : 'Se registra un contramovimiento que lo cancela; nada se borra.'}
            requireReason
            reason={reason}
            setReason={setReason}
            confirmLabel={reversing ? 'Revertir' : 'Anular'}
            loading={reverse.isPending || voidOpening.isPending}
            onConfirm={() => (reversing ? reverse.mutate() : voidOpening.mutate())}
            onCancel={() => { setReversing(null); setVoiding(null); }}
          />
        </div>
      )}

      <div className="print-hide mb-2 flex flex-wrap items-center gap-2 text-sm" data-tour="cc-periodo">
        <span className="text-muted">Período:</span>
        <Input type="date" aria-label="Desde" className="w-40" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        <span className="text-muted">a</span>
        <Input type="date" aria-label="Hasta" className="w-40" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        {filtered && <Button size="sm" variant="ghost" onClick={() => setRange({ from: '', to: '' })}>Ver todo</Button>}
      </div>
      <Card className="overflow-x-auto" tour={kind === 'RECEIVABLE' ? 'cxc-cliente-movimientos' : 'cxp-cuenta-corriente'}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
              <th className="px-3 py-2 text-left">Fecha</th>
              <th className="px-3 py-2 text-left">Comprobante</th>
              <th className="px-3 py-2 text-left">Vence</th>
              <th className="px-3 py-2 text-right">{kind === 'PAYABLE' ? 'Haber' : 'Debe'}</th>
              <th className="px-3 py-2 text-right">{kind === 'PAYABLE' ? 'Debe' : 'Haber'}</th>
              <th className="px-3 py-2 text-right">Saldo</th>
              <th className="px-3 py-2 text-right">Pendiente</th>
              <th className="print-hide w-8" />
            </tr>
          </thead>
          <tbody>
            {data.previousBalance !== null && (
              <tr className="border-b border-border bg-surface-2/40">
                <td className="px-3 py-2" colSpan={5}>Saldo anterior al {fmtDate(range.from)}</td>
                <td className="num px-3 py-2 text-right font-medium">{fmtMoney(data.previousBalance)}</td>
                <td colSpan={2} />
              </tr>
            )}
            {all.map((e) => {
              const href = docHref(kind, e);
              const overdue = e.dueDate && dec(e.openAmount).gt(0) && e.dueDate.slice(0, 10) < todayISO();
              const neg = e.amount.startsWith('-');
              return (
                <tr key={e.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">{fmtDate(e.date)}</td>
                  <td className="px-3 py-2">{ENTRY_TYPES[e.entryType] ?? e.entryType} · {href ? <Link className="hover:underline" href={href}>{e.description}</Link> : e.description}</td>
                  <td className={`px-3 py-2 ${overdue ? 'text-danger' : ''}`}>{fmtDate(e.dueDate)}</td>
                  <td className="num px-3 py-2 text-right">{neg ? '' : fmtMoney(e.amount)}</td>
                  <td className="num px-3 py-2 text-right">{neg ? fmtMoney(e.amount.slice(1)) : ''}</td>
                  <td className="num px-3 py-2 text-right font-medium">{fmtMoney(e.balance)}</td>
                  <td className={`num px-3 py-2 text-right ${isZero(e.openAmount) ? 'text-muted' : ''}`}>{fmtMoney(e.openAmount.replace('-', ''))}</td>
                  <td className="print-hide px-2 py-2">
                    {e.entryType === 'OPENING' && canMove && e.openAmount === e.amount && (
                      <button aria-label="Anular saldo inicial" title="Anular saldo inicial" className="text-muted hover:text-danger" onClick={() => setVoiding(e.id)}><Undo2 className="size-4" /></button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!all.length && (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-muted">{filtered ? 'Sin movimientos en el período.' : 'Sin movimientos.'}</td></tr>
            )}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">{T.legend}</p>

      {data.allocations.length > 0 && (
        <Card className="print-hide mt-4 overflow-x-auto" tour={kind === 'PAYABLE' ? 'cxp-imputaciones' : 'cxc-cliente-imputaciones'}>
          <p className="px-3 pt-3 font-medium">Imputaciones vigentes</p>
          <table className="w-full text-sm">
            <tbody>
              {data.allocations.map((a) => (
                <tr key={a.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">{fmtDate(a.createdAt)}</td>
                  <td className="px-3 py-2">{a.credit} → {a.debit}</td>
                  <td className="num px-3 py-2 text-right">{fmtMoney(a.amount)}</td>
                  <td className="w-10 px-2 py-2">
                    {canMove && (
                      <button aria-label="Revertir imputación" title="Revertir imputación" className="text-muted hover:text-danger" onClick={() => setReversing(a.id)}><Undo2 className="size-4" /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
