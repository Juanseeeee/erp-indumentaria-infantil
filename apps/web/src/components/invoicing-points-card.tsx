'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useInvoicingPoints, type InvoicingPoint } from '@/lib/invoicing-points';
import { useVat } from '@/lib/session';
import { Badge, Button, Card, Field, Input, Select } from './ui';

const TAX: Record<string, string> = { MONOTRIBUTO: 'Monotributo', RI: 'Responsable inscripto', EXENTO: 'Exento' };
const MODE: Record<string, [string, 'warning' | 'success' | 'neutral']> = {
  SIMULATED: ['CAE simulado', 'warning'],
  HOMOLOGATION: ['ARCA homologación', 'neutral'],
  PRODUCTION: ['ARCA producción', 'success'],
};

type Form = {
  name: string;
  kind: 'ARCA' | 'INTERNAL';
  legalName: string;
  cuit: string;
  taxCondition: string;
  address: string;
  grossIncome: string;
  activityStart: string;
  pointOfSale: string;
  arcaMode: string;
  isDefault: boolean;
  isActive: boolean;
};
const EMPTY: Form = { name: '', kind: 'ARCA', legalName: '', cuit: '', taxCondition: 'MONOTRIBUTO', address: '', grossIncome: '', activityStart: '', pointOfSale: '1', arcaMode: 'SIMULATED', isDefault: false, isActive: true };
const toForm = (p: InvoicingPoint): Form => ({
  name: p.name,
  kind: p.kind,
  legalName: p.legalName,
  cuit: p.cuit ?? '',
  taxCondition: p.taxCondition ?? 'MONOTRIBUTO',
  address: p.address ?? '',
  grossIncome: p.grossIncome ?? '',
  activityStart: p.activityStart ? p.activityStart.slice(0, 10) : '',
  pointOfSale: String(p.pointOfSale),
  arcaMode: p.arcaMode,
  isDefault: p.isDefault,
  isActive: p.isActive,
});

/**
 * Puntos de facturación: cada titular con su CUIT y punto de venta de ARCA (ej.: Caro y Fer) y puntos
 * internos («Eventual») que emiten un comprobante X sin validez fiscal. Al facturar se elige el punto.
 */
export function InvoicingPointsCard({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const points = useInvoicingPoints(true);
  const vat = useVat();
  /** Punto ARCA activo con condición fiscal distinta a la de la empresa (la letra sale del punto y el IVA de la empresa). */
  const mismatch = (p: InvoicingPoint) => p.kind === 'ARCA' && p.isActive && !!vat.taxCondition && !!p.taxCondition && p.taxCondition !== vat.taxCondition;
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        cuit: form.kind === 'ARCA' ? form.cuit.replace(/\D/g, '') : null,
        taxCondition: form.kind === 'ARCA' ? form.taxCondition : null,
        address: form.address || null,
        grossIncome: form.grossIncome || null,
        activityStart: form.activityStart || null,
        pointOfSale: Number(form.pointOfSale || 0),
      };
      return editing === 'new' ? api.post('/sales/invoicing-points', body) : api.put(`/sales/invoicing-points/${editing}`, body);
    },
    onSuccess: () => {
      toast.success('Punto de facturación guardado.');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['invoicing-points'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <Card className="p-4" tour="config-puntos-facturacion">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Puntos de facturación</h2>
        {canEdit && editing === null && (
          <Button size="sm" variant="secondary" className="ml-auto" data-tour="config-puntos-nuevo" onClick={() => { setForm(EMPTY); setEditing('new'); }}>
            Nuevo punto
          </Button>
        )}
      </div>
      <p className="mt-1 mb-3 text-sm text-muted">
        Desde qué titular se factura. Cada punto de ARCA es un CUIT con su punto de venta (por ejemplo, «Caro» y «Fer»); un punto <strong>interno</strong> emite un comprobante X que no se
        informa a ARCA, pero queda en la cuenta corriente del cliente. Al facturar se elige el punto.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted uppercase">
              <th className="px-2 py-2 text-left">Punto</th>
              <th className="px-2 py-2 text-left">Titular</th>
              <th className="px-2 py-2 text-left">CUIT · condición</th>
              <th className="px-2 py-2 text-right">PV</th>
              <th className="px-2 py-2 text-left">Conexión</th>
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {points.data?.map((p) => (
              <tr key={p.id} className={`border-b border-border last:border-0 ${p.isActive ? '' : 'text-muted'}`}>
                <td className="px-2 py-2 font-medium">
                  {p.name} {p.isDefault && <Badge tone="accent">Predeterminado</Badge>} {!p.isActive && <Badge>Inactivo</Badge>}
                </td>
                <td className="px-2 py-2">{p.legalName}</td>
                <td className="px-2 py-2">
                  {p.kind === 'INTERNAL' ? 'Interno (comprobante X)' : `${p.cuit} · ${TAX[p.taxCondition ?? ''] ?? p.taxCondition}`}
                  {mismatch(p) && <Badge tone="warning">Distinta a la empresa</Badge>}
                </td>
                <td className="num px-2 py-2 text-right">{String(p.pointOfSale).padStart(5, '0')}</td>
                <td className="px-2 py-2">{p.kind === 'INTERNAL' ? <Badge>Sin ARCA</Badge> : <Badge tone={MODE[p.arcaMode]?.[1] ?? 'neutral'}>{MODE[p.arcaMode]?.[0] ?? p.arcaMode}</Badge>}</td>
                <td className="px-2 py-2 text-right">
                  {canEdit && editing === null && <Button size="sm" variant="ghost" onClick={() => { setForm(toForm(p)); setEditing(p.id); }}>Editar</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {points.data?.some(mismatch) && (
          <p role="status" className="mt-2 text-sm text-warning">
            Hay puntos con una condición fiscal distinta a la de la empresa ({TAX[vat.taxCondition] ?? vat.taxCondition}). La letra del comprobante sale del punto, pero el IVA sale de la empresa: revisá que coincidan para no emitir, por ejemplo, una factura A con IVA 0.
          </p>
        )}
      </div>
      {editing !== null && (
        <form onSubmit={submit} className="mt-4 grid gap-3 rounded-md border border-border p-3 sm:grid-cols-3" data-tour="config-puntos-form">
          <Field label="Nombre del punto" htmlFor="ip-name" hint="Ej.: Caro, Fer, Eventual">
            <Input id="ip-name" required value={form.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="Tipo" htmlFor="ip-kind">
            <Select id="ip-kind" value={form.kind} onChange={(e) => set('kind', e.target.value as Form['kind'])}>
              <option value="ARCA">Factura electrónica (ARCA)</option>
              <option value="INTERNAL">Interno (comprobante X, sin ARCA)</option>
            </Select>
          </Field>
          <Field label={form.kind === 'ARCA' ? 'Titular (razón social)' : 'Nombre que figura en el comprobante'} htmlFor="ip-legal">
            <Input id="ip-legal" required value={form.legalName} onChange={(e) => set('legalName', e.target.value)} />
          </Field>
          {form.kind === 'ARCA' && (
            <>
              <Field label="CUIT" htmlFor="ip-cuit" hint="11 números, sin guiones">
                <Input id="ip-cuit" required inputMode="numeric" value={form.cuit} onChange={(e) => set('cuit', e.target.value.replace(/\D/g, '').slice(0, 11))} />
              </Field>
              <Field label="Condición frente al IVA" htmlFor="ip-tax">
                <Select id="ip-tax" value={form.taxCondition} onChange={(e) => set('taxCondition', e.target.value)}>
                  <option value="MONOTRIBUTO">Monotributo (factura C)</option>
                  <option value="RI">Responsable inscripto (A / B)</option>
                  <option value="EXENTO">Exento (factura C)</option>
                </Select>
              </Field>
              <Field label="Ingresos brutos" htmlFor="ip-iibb" hint="Número de inscripción (figura en la factura)">
                <Input id="ip-iibb" value={form.grossIncome} onChange={(e) => set('grossIncome', e.target.value)} />
              </Field>
              <Field label="Inicio de actividades" htmlFor="ip-start">
                <Input id="ip-start" type="date" value={form.activityStart} onChange={(e) => set('activityStart', e.target.value)} />
              </Field>
              <Field label="Domicilio comercial" htmlFor="ip-addr" className="sm:col-span-2">
                <Input id="ip-addr" value={form.address} onChange={(e) => set('address', e.target.value)} />
              </Field>
            </>
          )}
          <Field label="Punto de venta" htmlFor="ip-pos" hint={form.kind === 'ARCA' ? 'El habilitado en ARCA para Web Services' : 'Numeración interna'}>
            <Input id="ip-pos" required inputMode="numeric" className="num" value={form.pointOfSale} onChange={(e) => set('pointOfSale', e.target.value.replace(/\D/g, '').slice(0, 5))} />
          </Field>
          {form.kind === 'ARCA' && (
            <Field label="Conexión con ARCA" htmlFor="ip-mode" hint="Producción recién cuando esté cargado y probado el certificado">
              <Select id="ip-mode" value={form.arcaMode} onChange={(e) => set('arcaMode', e.target.value)}>
                <option value="SIMULATED">CAE simulado (pruebas)</option>
                <option value="HOMOLOGATION">ARCA homologación</option>
                <option value="PRODUCTION">ARCA producción</option>
              </Select>
            </Field>
          )}
          <div className="flex flex-col justify-end gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.isDefault} onChange={(e) => set('isDefault', e.target.checked)} /> Predeterminado al facturar</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Activo</label>
          </div>
          <div className="flex items-end gap-2 sm:col-span-3">
            <Button type="submit" loading={save.isPending} data-tour="config-puntos-guardar">Guardar</Button>
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>Cancelar</Button>
            {editing !== 'new' && <span className="text-xs text-muted">Si el punto ya emitió comprobantes no se le puede cambiar el tipo, el CUIT ni el punto de venta.</span>}
          </div>
        </form>
      )}
      {!points.data?.length && <p className="text-sm text-muted">Todavía no hay puntos: al facturar se crea uno «Principal» con los datos de la empresa.</p>}
      <p className="mt-2 text-xs text-muted">Inicio de actividades e ingresos brutos se imprimen en las facturas{points.data?.some((p) => p.activityStart) ? ` (ej.: ${fmtDate(points.data.find((p) => p.activityStart)!.activityStart)})` : ''}.</p>
    </Card>
  );
}
