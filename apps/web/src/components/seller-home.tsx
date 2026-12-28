'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ClipboardList, Percent, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format';
import { useCan } from '@/lib/session';
import { Badge, Card, Stat } from './ui';

interface OrderRow { id: string; number: string; customer?: string; orderDate: string; total: string; pendingUnits: string; status: string }
interface MyAccount { account: { pending: string; settled: string; due: string } | null }

const STATUS: Record<string, string> = { CONFIRMED: 'Confirmado', PARTIALLY_DELIVERED: 'Entrega parcial', PENDING_APPROVAL: 'A aprobar', DRAFT: 'Borrador' };

/** Inicio del vendedor: accesos grandes (pensados para el celular), su comisión y sus pedidos abiertos. */
export function SellerHome() {
  const can = useCan();
  const manage = can('sales.commissions.manage');
  const orders = useQuery({ queryKey: ['orders', 'home-open'], queryFn: () => api.get<{ rows: OrderRow[] }>('/sales/orders?status=OPEN&pageSize=5') });
  const account = useQuery({ queryKey: ['commission-account', 'mine'], queryFn: () => api.get<MyAccount>('/sales/commissions/mine/account'), enabled: !manage });
  const shortcuts = [
    { href: '/ventas/pedidos/nuevo', label: 'Nuevo pedido', icon: Plus, show: can('sales.order'), primary: true },
    { href: '/ventas/pedidos', label: 'Pedidos', icon: ClipboardList, show: true },
    { href: '/cuentas-a-cobrar', label: 'Clientes y saldos', icon: BookOpen, show: can('accounts.receivable.view') },
    { href: '/ventas/comisiones', label: 'Mis comisiones', icon: Percent, show: true },
  ].filter((s) => s.show);
  const a = account.data?.account;

  return (
    <section className="mb-8" data-tour="inicio-vendedor" aria-label="Accesos de ventas">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {shortcuts.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            className={`flex min-h-20 flex-col items-center justify-center gap-1 rounded-lg border p-3 text-center text-sm font-medium transition-colors ${s.primary ? 'border-accent bg-accent text-accent-text hover:bg-accent-hover' : 'border-border bg-surface hover:bg-surface-2'}`}
          >
            <s.icon className="size-6" aria-hidden />
            {s.label}
          </Link>
        ))}
      </div>
      {a && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Comisión por liquidar" value={fmtMoney(a.pending)} hint="Cobrado de tus ventas, todavía sin liquidar" />
          <Stat label="Comisión a cobrar" value={fmtMoney(a.due)} hint="Liquidada y todavía no pagada" />
        </div>
      )}
      {!!orders.data?.rows.length && (
        <Card className="mt-3 overflow-x-auto">
          <p className="px-4 pt-3 font-medium">Pedidos abiertos</p>
          <ul className="divide-y divide-border text-sm">
            {orders.data.rows.map((o) => (
              <li key={o.id}>
                <Link href={`/ventas/pedidos/${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{o.number}</span> · {o.customer}
                    <span className="block text-xs text-muted">{fmtDate(o.orderDate)} · faltan entregar {fmtQty(o.pendingUnits)} prendas</span>
                  </span>
                  <Badge>{STATUS[o.status] ?? o.status}</Badge>
                  <span className="num">{fmtMoney(o.total)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}
