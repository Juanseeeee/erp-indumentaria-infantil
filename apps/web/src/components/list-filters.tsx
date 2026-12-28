'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { Button, Input, Select } from './ui';

/** Filtros de un listado: tercero (cliente o proveedor) y rango de fechas. */
export interface PartyFilterValue {
  partyId: string;
  from: string;
  to: string;
}

export function usePartyFilter(initial?: Partial<PartyFilterValue>) {
  const [value, setValue] = useState<PartyFilterValue>({ partyId: '', from: '', to: '', ...initial });
  return { value, setValue, active: !!(value.partyId || value.from || value.to) };
}

/**
 * Selector de cliente/proveedor + desde/hasta. `role` define qué terceros se ofrecen.
 * Pensado para el `toolbar` de DataTable; en el celular se acomoda en varias líneas.
 */
export function PartyFilter({
  role,
  value,
  onChange,
  tour,
}: {
  role: 'CUSTOMER' | 'SUPPLIER';
  value: PartyFilterValue;
  onChange: (v: PartyFilterValue) => void;
  tour?: string;
}) {
  const parties = useQuery({
    queryKey: ['parties', role, 'filter-select'],
    queryFn: () => api.get<{ rows: { id: string; legalName: string }[] }>(`/parties?role=${role}&pageSize=200`),
    staleTime: 60_000,
  });
  const label = role === 'CUSTOMER' ? 'Cliente' : 'Proveedor';
  const active = value.partyId || value.from || value.to;
  return (
    <div className="flex flex-wrap items-center gap-2" data-tour={tour}>
      <Select aria-label={label} className="w-60" value={value.partyId} onChange={(e) => onChange({ ...value, partyId: e.target.value })}>
        <option value="">{role === 'CUSTOMER' ? 'Todos los clientes' : 'Todos los proveedores'}</option>
        {parties.data?.rows.map((p) => <option key={p.id} value={p.id}>{p.legalName}</option>)}
      </Select>
      <label className="flex items-center gap-1 text-sm text-muted">
        Desde <Input type="date" aria-label="Desde" className="w-40" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} />
      </label>
      <label className="flex items-center gap-1 text-sm text-muted">
        Hasta <Input type="date" aria-label="Hasta" className="w-40" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
      </label>
      {active && <Button variant="ghost" size="sm" onClick={() => onChange({ partyId: '', from: '', to: '' })}>Limpiar</Button>}
    </div>
  );
}

/** Totales de lo filtrado (todas las páginas), arriba del listado. */
export function FilterSummary({ items, tour }: { items: { label: string; value: string | null | undefined; tone?: 'warning' | 'success'; hint?: ReactNode }[]; tour?: string }) {
  return (
    <div className="mb-3 grid gap-3 sm:grid-cols-3" data-tour={tour}>
      {items.map((it) => (
        <div key={it.label} className="rounded-lg border border-border bg-surface px-4 py-3">
          <p className="text-xs font-medium tracking-wide text-muted uppercase">{it.label}</p>
          <p className={`num mt-0.5 text-xl font-semibold ${it.tone === 'warning' ? 'text-warning' : it.tone === 'success' ? 'text-success' : ''}`}>{fmtMoney(it.value ?? '0')}</p>
          {it.hint && <p className="text-xs text-muted">{it.hint}</p>}
        </div>
      ))}
    </div>
  );
}
