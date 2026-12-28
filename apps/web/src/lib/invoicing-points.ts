'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface InvoicingPoint {
  id: string;
  name: string;
  kind: 'ARCA' | 'INTERNAL';
  legalName: string;
  cuit: string | null;
  taxCondition: string | null;
  address: string | null;
  grossIncome: string | null;
  activityStart: string | null;
  pointOfSale: number;
  arcaMode: 'SIMULATED' | 'HOMOLOGATION' | 'PRODUCTION';
  isDefault: boolean;
  isActive: boolean;
}

/** Puntos de facturación (Caro, Fer, Eventual…). `all` incluye los desactivados. */
export function useInvoicingPoints(all = false) {
  return useQuery({ queryKey: ['invoicing-points', all], queryFn: () => api.get<InvoicingPoint[]>(`/sales/invoicing-points${all ? '?all=true' : ''}`), staleTime: 60_000 });
}

export const pointLabel = (p: Pick<InvoicingPoint, 'name' | 'kind' | 'pointOfSale'>) =>
  p.kind === 'INTERNAL' ? `${p.name} (comprobante X, sin ARCA)` : `${p.name} · PV ${String(p.pointOfSale).padStart(5, '0')}`;
