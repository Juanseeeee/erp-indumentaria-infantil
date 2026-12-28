'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ClipboardList, Plus } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtMoney, fmtQty, isZero, SO_STATUS } from '@/lib/format';
import { Can } from '@/lib/session';
import { FilterSummary, PartyFilter, usePartyFilter } from '@/components/list-filters';
import { DataTable } from '@/components/data-table';
import { Badge, EmptyState, LinkButton, PageHeader, Select } from '@/components/ui';

interface Row {
  id: string;
  number: string;
  customer?: string;
  seller: string | null;
  status: string;
  orderDate: string;
  promisedAt: string | null;
  total: string;
  units: string;
  pendingUnits: string;
}

export default function SalesOrdersPage() {
  const router = useRouter();
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const pf = usePartyFilter();
  const { data, isLoading } = useQuery({
    queryKey: ['sales-orders', status, page, pf.value],
    queryFn: () => api.get<{ total: number; rows: Row[]; summary?: { ordered: string } }>(`/sales/orders${qs({ status, page, pageSize: 50, customerId: pf.value.partyId || undefined, from: pf.value.from || undefined, to: pf.value.to || undefined })}`),
  });
  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: 'number', header: 'Pedido', cell: ({ row }) => <span className="font-medium">{row.original.number}</span> },
    { accessorKey: 'customer', header: 'Cliente' },
    { accessorKey: 'seller', header: 'Vendedor', cell: ({ row }) => row.original.seller ?? '—' },
    { accessorKey: 'orderDate', header: 'Fecha', cell: ({ row }) => fmtDate(row.original.orderDate) },
    { accessorKey: 'promisedAt', header: 'Entrega', cell: ({ row }) => fmtDate(row.original.promisedAt) },
    { accessorKey: 'units', header: 'Prendas', meta: { align: 'right' }, cell: ({ row }) => fmtQty(row.original.units) },
    {
      accessorKey: 'pendingUnits',
      header: 'Pendientes',
      meta: { align: 'right' },
      cell: ({ row }) => <span className={isZero(row.original.pendingUnits) ? 'text-muted' : 'font-medium'}>{fmtQty(row.original.pendingUnits)}</span>,
    },
    { accessorKey: 'total', header: 'Total', meta: { align: 'right' }, cell: ({ row }) => fmtMoney(row.original.total) },
    {
      accessorKey: 'status',
      header: 'Estado',
      cell: ({ row }) => {
        const [l, t] = SO_STATUS[row.original.status] ?? [row.original.status, 'neutral'];
        return <Badge tone={t}>{l}</Badge>;
      },
    },
  ];
  return (
    <div>
      <PageHeader
        title="Pedidos de venta"
        description="Al confirmar un pedido se reserva el stock disponible; lo que falta queda pendiente."
        actions={<Can perm="sales.order"><LinkButton href="/ventas/pedidos/nuevo" tour="pedidos-nuevo"><Plus className="size-4" /> Nuevo pedido</LinkButton></Can>}
      />
      <div className="mb-3">
        <PartyFilter role="CUSTOMER" tour="pedidos-filtro-cliente" value={pf.value} onChange={(v) => { pf.setValue(v); setPage(1); }} />
      </div>
      {pf.active && data?.summary && (
        <FilterSummary tour="pedidos-resumen" items={[{ label: 'Total pedido', value: data.summary.ordered, hint: 'Sin contar los cancelados.' }]} />
      )}
      <DataTable
        id="sales-orders"
        columns={columns}
        data={data?.rows ?? []}
        total={data?.total}
        page={page}
        pageSize={50}
        onPageChange={setPage}
        loading={isLoading}
        onRowClick={(r) => router.push(`/ventas/pedidos/${r.id}`)}
        toolbar={
          <Select aria-label="Estado" data-tour="pedidos-filtro-estado" className="w-56" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="OPEN">Con entregas pendientes</option>
            <option value="DRAFT">Borradores</option>
            <option value="DELIVERED">Entregados</option>
            <option value="CANCELLED">Cancelados</option>
            <option value="">Todos</option>
          </Select>
        }
        empty={<EmptyState icon={<ClipboardList className="size-8" />} title="Sin pedidos" description="Cargá un pedido eligiendo el cliente y las cantidades por talle y color." />}
      />
    </div>
  );
}
