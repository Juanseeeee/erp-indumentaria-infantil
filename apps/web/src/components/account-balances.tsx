'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Landmark } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, isZero } from '@/lib/format';
import { Card, EmptyState, Input, PageHeader, Select, Spinner, Stat } from './ui';

interface Row {
  party_id: string;
  legal_name: string;
  code: string;
  balance: string;
  overdue: string;
  over60: string;
  credits: string;
  next_due: string | null;
}

/** Suma de strings decimales en centavos enteros (sin floats). */
const sumCents = (vals: string[]) => {
  const cents = vals.reduce((a, v) => {
    const [i, f = ''] = v.replace('-', '').split('.');
    const n = BigInt(i || '0') * 100n + BigInt((f + '00').slice(0, 2));
    return a + (v.startsWith('-') ? -n : n);
  }, 0n);
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  return `${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

const TEXT = {
  RECEIVABLE: {
    title: 'Cuentas a cobrar',
    description: 'Saldos de clientes, lo vencido y los cobros sin imputar. Entrá a un cliente para ver su estado de cuenta, cobrar o cargar un saldo inicial.',
    who: 'Cliente',
    total: 'Total a cobrar',
    credits: 'Sin imputar',
    roles: ['CUSTOMER'],
    base: '/cuentas-a-cobrar',
    empty: { title: 'Sin saldos de clientes', description: 'Las facturas emitidas y los cobros aparecen acá. Para arrancar con lo que ya te debían, elegí el cliente arriba y cargá su saldo inicial.' },
  },
  PAYABLE: {
    title: 'Cuentas a pagar',
    description: 'Saldos con proveedores y talleres. Entrá a uno para ver su estado de cuenta, pagar, imputar notas de crédito o cargar un saldo inicial.',
    who: 'Proveedor / taller',
    total: 'Total a pagar',
    credits: 'A favor nuestro',
    roles: ['SUPPLIER', 'WORKSHOP'],
    base: '/cuentas-a-pagar',
    empty: { title: 'Sin deudas registradas', description: 'Las facturas de proveedores y las liquidaciones de talleres aparecen acá. Para arrancar con lo que ya debías, elegí el proveedor arriba y cargá su saldo inicial.' },
  },
} as const;

/** Listado de saldos de cuenta corriente (clientes o proveedores) con búsqueda y filtro de vencidos. */
export function AccountBalances({ kind }: { kind: 'RECEIVABLE' | 'PAYABLE' }) {
  const T = TEXT[kind];
  const router = useRouter();
  const [q, setQ] = useState('');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: [kind === 'RECEIVABLE' ? 'receivables' : 'payables'], queryFn: () => api.get<Row[]>(`/accounts/balances?tipo=${kind}`) });
  const parties = useQuery({
    queryKey: ['parties', 'accounts', kind],
    queryFn: async () => {
      const lists = await Promise.all(T.roles.map((r) => api.get<{ rows: { id: string; legalName: string }[] }>(`/parties?role=${r}&pageSize=200`)));
      const map = new Map(lists.flatMap((l) => l.rows).map((p) => [p.id, p]));
      return [...map.values()].sort((a, b) => a.legalName.localeCompare(b.legalName));
    },
    staleTime: 60_000,
  });
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data ?? []).filter((r) => (!s || r.legal_name.toLowerCase().includes(s) || r.code.toLowerCase().includes(s)) && (!onlyOverdue || !isZero(r.overdue)));
  }, [data, q, onlyOverdue]);
  if (isLoading) return <Spinner />;

  return (
    <div className="max-w-5xl">
      <PageHeader title={T.title} description={T.description} />
      {data?.length ? (
        <div className="mb-4 grid gap-3 sm:grid-cols-3" data-tour={kind === 'PAYABLE' ? 'cxp-indicadores' : 'cxc-indicadores'}>
          <Stat label={T.total} value={fmtMoney(sumCents(data.map((r) => r.balance)))} />
          <Stat label="Vencido" value={fmtMoney(sumCents(data.map((r) => r.overdue)))} tone="warning" />
          <Stat label="Vencido hace más de 60 días" value={fmtMoney(sumCents(data.map((r) => r.over60)))} tone="danger" />
        </div>
      ) : null}
      <div className="mb-3 flex flex-wrap items-center gap-2" data-tour={kind === 'PAYABLE' ? 'cxp-buscar' : 'cxc-buscar'}>
        <Input aria-label="Buscar" placeholder="Buscar por nombre o código…" className="w-64" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyOverdue} onChange={(e) => setOnlyOverdue(e.target.checked)} /> Solo con vencido
        </label>
        <Select aria-label="Abrir cuenta de" className="ml-auto w-64" value="" onChange={(e) => e.target.value && router.push(`${T.base}/${e.target.value}`)}>
          <option value="">Abrir la cuenta de… (también sin movimientos)</option>
          {parties.data?.map((p) => <option key={p.id} value={p.id}>{p.legalName}</option>)}
        </Select>
      </div>
      {!data?.length ? (
        <Card><EmptyState icon={kind === 'RECEIVABLE' ? <BookOpen className="size-8" /> : <Landmark className="size-8" />} title={T.empty.title} description={T.empty.description} /></Card>
      ) : (
        <Card className="overflow-x-auto" tour={kind === 'PAYABLE' ? 'cxp-saldos' : 'cxc-clientes'}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
                <th className="px-3 py-2 text-left">{T.who}</th>
                <th className="px-3 py-2 text-right">Saldo</th>
                <th className="px-3 py-2 text-right">Vencido</th>
                <th className="px-3 py-2 text-right">+60 días</th>
                <th className="px-3 py-2 text-right">{T.credits}</th>
                <th className="px-3 py-2 text-right">Próximo vencimiento</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.party_id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2"><Link data-tour={kind === 'PAYABLE' ? 'cxp-proveedor' : 'cxc-cliente'} className="hover:underline" href={`${T.base}/${r.party_id}`}>{r.legal_name}</Link> <span className="text-xs text-muted">{r.code}</span></td>
                  <td className="num px-3 py-2 text-right font-medium">{fmtMoney(r.balance)}</td>
                  <td className={`num px-3 py-2 text-right ${isZero(r.overdue) ? 'text-muted' : 'text-warning'}`}>{fmtMoney(r.overdue)}</td>
                  <td className={`num px-3 py-2 text-right ${isZero(r.over60) ? 'text-muted' : 'text-danger'}`}>{fmtMoney(r.over60)}</td>
                  <td className={`num px-3 py-2 text-right ${isZero(r.credits) ? 'text-muted' : ''}`}>{fmtMoney(r.credits)}</td>
                  <td className="px-3 py-2 text-right">{fmtDate(r.next_due)}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted">Nada coincide con el filtro.</td></tr>}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
