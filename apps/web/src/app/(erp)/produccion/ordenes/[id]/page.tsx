'use client';

import { use, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { cn, fmtDate, fmtDateTime, fmtMoney, fmtQty, isZero, PRIORITY, PROD_STATUS } from '@/lib/format';
import { useCan, useMasterData } from '@/lib/session';
import { VariantGrid, type GridCell } from '@/components/variant-grid';
import { PdfActions } from '@/components/pdf-actions';
import { Badge, Button, Card, ConfirmPanel, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Tabs } from '@/components/ui';

interface Requirement {
  id: string;
  materialItemId: string;
  requiredQty: string;
  issuedQty: string;
  atWorkshopQty: string;
  consumedQty: string;
  returnedQty: string;
  reservedPending: string;
  availableFree: string;
  shortage: string;
  deviation: string | null;
  uom?: string;
  item?: { sku: string; name: string };
}
interface Detail {
  id: string;
  number: string;
  status: string;
  priority: number;
  dueDate: string | null;
  plannedStart: string | null;
  notes: string | null;
  techSheetVersionNo: number | null;
  materialsWarehouseId: string;
  outputWarehouseId: string;
  secondsWarehouseId: string | null;
  estimatedUnitCost: string | null;
  product: { id: string; code: string; name: string };
  sizes: { id: string; code: string }[];
  colors: { id: string; name: string; hex: string | null }[];
  cells: (GridCell & { sku: string })[];
  lines: { id: string; variantItemId: string; plannedQty: string; goodQty: string; secondQty: string; scrapQty: string }[];
  requirements: Requirement[];
  /** Consumo según ficha que falta registrar por las prendas ya ingresadas. */
  pendingConsumption: { materialItemId: string; sku?: string; qty: string }[];
  stages: { id: string; stageId: string; status: string; completedQty: string; defectQty: string; stage?: { name: string; isExternal: boolean }; workshop: { legalName: string } | null }[];
  dispatches: { id: string; number: string; status: string; sentAt: string; expectedAt: string | null; unitPrice: string | null; workshopId: string; workshop?: { legalName: string }; lines: { id: string; kind: string; itemId: string; qty: string; receivedQty: string }[] }[];
  outputs: { id: string; number: string; createdAt: string; workshopId: string | null; settlementId: string | null; lines: { variantItemId: string; approvedQty: string; secondQty: string; scrapQty: string; unitCost: string | null }[] }[];
  costs: { id: string; kind: string; materials: string; workshop: string; labor: string; cutting: string; overhead: string; total: string; goodUnits: string; unitCost: string; computedAt: string }[];
}
interface Config {
  defectReasons: { id: string; name: string }[];
  workshops: { id: string; legalName: string }[];
  /** Tarifas por taller y modelo (la más reciente primero). */
  rates: { workshopId: string; productId: string; price: string; validFrom: string }[];
}

const COST_KIND: Record<string, string> = { ESTIMATED: 'Estimado al liberar', ACTUAL: 'Real al cerrar', CANCELLED: 'Consumido (orden cancelada)' };
const STAGE_STATUS: Record<string, [string, 'neutral' | 'warning' | 'success']> = {
  PENDING: ['Pendiente', 'neutral'],
  IN_PROGRESS: ['En curso', 'warning'],
  DONE: ['Terminada', 'success'],
  SKIPPED: ['Salteada', 'neutral'],
};

export default function ProductionOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const can = useCan();
  const { data: md } = useMasterData();
  const [tab, setTab] = useState('prendas');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const { data: o, isLoading, error } = useQuery({ queryKey: ['production-order', id], queryFn: () => api.get<Detail>(`/production/orders/${id}`) });
  const config = useQuery({ queryKey: ['production-config'], queryFn: () => api.get<Config>('/production/config') });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['production-order', id] });
    qc.invalidateQueries({ queryKey: ['production-orders'] });
    qc.invalidateQueries({ queryKey: ['stock'] });
  };
  const release = useAction(`/production/orders/${id}/release`, refresh, 'Orden liberada: ficha congelada y materiales reservados.');
  const cancel = useAction(`/production/orders/${id}/cancel`, refresh, 'Orden cancelada.');
  const consume = useAction(`/production/orders/${id}/consume-by-sheet`, refresh, 'Consumo de materiales registrado según la ficha.');
  const purchaseReq = useMutation({
    mutationFn: () => api.post<{ number: string }>(`/production/orders/${id}/purchase-request`),
    onSuccess: (r) => toast.success(`Se creó la solicitud de compra ${r.number}.`),
    onError: (e) => toast.error(e.message),
  });

  if (isLoading) return <Spinner />;
  if (error || !o) return <ErrorBox error={error} />;
  const [label, tone] = PROD_STATUS[o.status] ?? [o.status, 'neutral'];
  const active = ['RELEASED', 'IN_PROGRESS', 'COMPLETED'].includes(o.status);
  const shortages = o.requirements.filter((r) => !isZero(r.shortage));
  const wh = (wid: string | null) => md?.warehouses.find((w) => w.id === wid)?.name ?? '—';

  return (
    <div className="max-w-6xl">
      <PageHeader
        tour="op-detalle-encabezado"
        title={`${o.number} · ${o.product.name}`}
        description={`Entrega ${fmtDate(o.dueDate)} · prioridad ${PRIORITY[o.priority]} · materiales de ${wh(o.materialsWarehouseId)} → ${wh(o.outputWarehouseId)}${o.techSheetVersionNo ? ` · ficha v${o.techSheetVersionNo}` : ''}`}
        actions={
          <>
            <Badge tone={tone}>{label}</Badge>
            {o.status === 'DRAFT' && can('production.plan') && (
              <Button data-tour="op-detalle-liberar" loading={release.isPending} onClick={() => release.mutate({})}>Liberar orden</Button>
            )}
            {active && shortages.length > 0 && can('purchasing.order') && (
              <Button data-tour="op-detalle-pedir-faltantes" variant="secondary" loading={purchaseReq.isPending} onClick={() => purchaseReq.mutate()}>Pedir faltantes a Compras</Button>
            )}
            {['DRAFT', 'RELEASED', 'IN_PROGRESS'].includes(o.status) && can('production.plan') && !cancelling && (
              <Button data-tour="op-detalle-cancelar" variant="ghost" onClick={() => setCancelling(true)}>Cancelar</Button>
            )}
          </>
        }
      />
      {cancelling && (
        <div className="mb-4" data-tour="op-detalle-panel-cancelar">
          <ConfirmPanel
            title={`Cancelar ${o.number}`}
            impact="Se liberan las reservas de materiales. Si hay materiales en poder de talleres, primero hay que registrar su devolución o el faltante. Lo ya consumido queda registrado como costo de la orden cancelada."
            requireReason
            reason={reason}
            setReason={setReason}
            confirmLabel="Cancelar orden"
            loading={cancel.isPending}
            onConfirm={() => cancel.mutate({ reason }, { onSuccess: () => setCancelling(false) })}
            onCancel={() => setCancelling(false)}
          />
        </div>
      )}
      <OrderGuide o={o} reasons={config.data?.defectReasons ?? []} onDone={refresh} goTab={setTab} warehouseName={wh} />
      {active && o.pendingConsumption.length > 0 && (
        <div data-tour="op-detalle-consumo-pendiente" className="mb-4 flex flex-wrap items-center gap-3 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4" aria-hidden />
          <span className="flex-1">
            Consumo de materiales pendiente por las prendas ya ingresadas: {o.pendingConsumption.map((p) => `${p.sku} (${fmtQty(p.qty)})`).join(', ')}. Cuando el material esté en stock (recepción de compra registrada), registralo para que el costo real lo incluya.
          </span>
          {can('production.materials') && (
            <Button data-tour="op-detalle-consumir" size="sm" loading={consume.isPending} onClick={() => consume.mutate({})}>Consumir según ficha</Button>
          )}
        </div>
      )}
      {active && shortages.length > 0 && (
        <p data-tour="op-detalle-faltantes" className="mb-4 flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          <AlertTriangle className="size-4" aria-hidden /> Insumos con stock insuficiente: {shortages.map((s) => `${s.item?.sku} (${fmtQty(s.shortage)} ${s.uom ?? ''})`).join(', ')}. La orden sigue igual: al ingresar las prendas se descuentan según la ficha (el stock puede quedar negativo) y el costo usa el último costo cargado. Podés pedirlos a Compras o corregir el stock.
        </p>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'prendas', label: 'Prendas', tour: 'op-tab-prendas' },
          { id: 'materiales', label: 'Materiales', tour: 'op-tab-materiales' },
          { id: 'etapas', label: 'Etapas', tour: 'op-tab-etapas' },
          { id: 'talleres', label: `Talleres (${o.dispatches.length})`, tour: 'op-tab-talleres' },
          { id: 'ingresos', label: `Ingresos y calidad (${o.outputs.length})`, tour: 'op-tab-ingresos' },
          ...(can('costs.view') ? [{ id: 'costos', label: 'Costos', tour: 'op-tab-costos' }] : []),
        ]}
      />

      {tab === 'prendas' && <GarmentsTab o={o} />}
      {tab === 'materiales' && <MaterialsTab o={o} active={active} onDone={refresh} />}
      {tab === 'etapas' && <StagesTab o={o} active={active} reasons={config.data?.defectReasons ?? []} onDone={refresh} />}
      {tab === 'talleres' && <WorkshopsTab o={o} active={active} workshops={config.data?.workshops ?? []} rates={config.data?.rates ?? []} reasons={config.data?.defectReasons ?? []} onDone={refresh} />}
      {tab === 'ingresos' && <OutputsTab o={o} active={active} reasons={config.data?.defectReasons ?? []} onDone={refresh} />}
      {tab === 'costos' && <CostsTab o={o} />}
    </div>
  );
}

/**
 * Guía paso a paso de la orden: muestra solo lo que falta hacer (liberar → cada etapa → ingreso a stock y cierre),
 * sin tener que ir de pestaña en pestaña. El último paso ingresa las prendas OK a stock y cierra en una sola operación.
 */
function OrderGuide({
  o,
  reasons,
  onDone,
  goTab,
  warehouseName,
}: {
  o: Detail;
  reasons: { id: string; name: string }[];
  onDone: () => void;
  goTab: (t: string) => void;
  warehouseName: (id: string | null) => string;
}) {
  const can = useCan();
  const [reporting, setReporting] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const release = useAction(`/production/orders/${o.id}/release`, onDone, 'Orden liberada: ficha congelada y materiales reservados.');
  if (o.status === 'CANCELLED') return null;

  const planned = o.lines.reduce((a, l) => a + Number(l.plannedQty), 0);
  const incoming = (i: number) => (i === 0 ? planned : Number(o.stages[i - 1]!.completedQty));
  const firstOpen = o.stages.findIndex((st) => st.status === 'PENDING' || st.status === 'IN_PROGRESS');
  const stagesDone = o.stages.length > 0 && firstOpen < 0;
  const active = ['RELEASED', 'IN_PROGRESS', 'COMPLETED'].includes(o.status);
  // También cuando ya se ingresó todo (p. ej. lo devolvió un taller) aunque no se hayan informado las etapas.
  const showFinish = active && (firstOpen < 0 || finishing || o.status === 'COMPLETED');
  const actual = o.costs.find((c) => c.kind === 'ACTUAL');
  const inStock = o.lines.reduce((a, l) => a + Number(l.goodQty), 0);

  // Pasos para la barra de progreso.
  type Step = { key: string; label: string; state: 'done' | 'current' | 'todo' };
  const steps: Step[] = [
    { key: 'release', label: 'Liberar', state: o.status === 'DRAFT' ? 'current' : 'done' },
    ...o.stages.map((st, i): Step => ({
      key: st.id,
      label: st.stage?.name ?? `Etapa ${i + 1}`,
      state: st.status === 'DONE' || st.status === 'SKIPPED' ? 'done' : o.status !== 'DRAFT' && !showFinish && i === firstOpen ? 'current' : 'todo',
    })),
    { key: 'close', label: 'Ingreso a stock y cierre', state: o.status === 'CLOSED' ? 'done' : showFinish ? 'current' : 'todo' },
  ];

  const current = firstOpen >= 0 ? o.stages[firstOpen]! : null;
  const external = current && (current.stage?.isExternal || current.workshop);

  return (
    <Card className="mb-4 p-4" tour="op-guia">
      <ol className="mb-4 flex flex-wrap items-center gap-2 text-xs">
        {steps.map((st, i) => (
          <li key={st.key} className="flex items-center gap-2">
            <span
              className={cn(
                'flex items-center gap-1.5 rounded-full px-2.5 py-1',
                st.state === 'done' && 'bg-success-soft text-success',
                st.state === 'current' && 'bg-accent text-accent-text font-medium',
                st.state === 'todo' && 'bg-surface-2 text-muted',
              )}
            >
              {st.state === 'done' ? '✓' : i + 1} {st.label}
            </span>
            {i < steps.length - 1 && <span className="text-muted" aria-hidden>›</span>}
          </li>
        ))}
      </ol>

      {o.status === 'DRAFT' && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p>
            <strong>Paso 1: liberar la orden.</strong> Se congela la ficha técnica, se reservan los materiales y se arma el recorrido de etapas.
          </p>
          {can('production.plan') && (
            <Button data-tour="op-guia-liberar" loading={release.isPending} onClick={() => release.mutate({})}>Liberar orden</Button>
          )}
        </div>
      )}

      {active && (() => {
        const open = o.dispatches.filter((d) => (d.status === 'SENT' || d.status === 'PARTIALLY_RECEIVED') && d.lines.some((l) => l.kind === 'GARMENT' && Number(l.qty) > Number(l.receivedQty)));
        if (!open.length) return null;
        return (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-2 px-3 py-2 text-sm">
            <span>
              En el taller:{' '}
              {open.map((d) => `${d.workshop?.legalName ?? 'taller'} tiene ${d.lines.filter((l) => l.kind === 'GARMENT').reduce((a, l) => a + Number(l.qty) - Number(l.receivedQty), 0)} prendas por devolver`).join(' · ')}.
            </span>
            <Button size="sm" variant="secondary" onClick={() => goTab('talleres')}>Recibir prendas del taller</Button>
          </div>
        );
      })()}

      {active && current && !finishing && o.status !== 'COMPLETED' && (
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              <strong>Ahora: {current.stage?.name}</strong> (etapa {firstOpen + 1} de {o.stages.length}).{' '}
              {firstOpen === 0 ? <>Entran las {planned} prendas planificadas.</> : <>Llegan {incoming(firstOpen)} prendas OK de «{o.stages[firstOpen - 1]!.stage?.name}».</>}
              {Number(current.completedQty) + Number(current.defectQty) > 0 && (
                <> Ya se informaron {fmtQty(current.completedQty)} OK{!isZero(current.defectQty) && ` y ${fmtQty(current.defectQty)} con falla`}.</>
              )}
            </p>
            {external ? (
              <Button variant="secondary" onClick={() => goTab('talleres')}>La hace un taller: ir a Talleres</Button>
            ) : (
              can('production.report') && (
                <Button data-tour="op-guia-etapa" onClick={() => setReporting(current.stageId)}>Terminar {current.stage?.name}</Button>
              )
            )}
          </div>
          <p className="text-xs text-muted">
            Al terminarla cargás cuántas salieron OK y cuántas con falla; la etapa siguiente arranca con las OK.
            {can('production.workshop') && (
              <>
                {' '}
                <button type="button" className="underline" onClick={() => goTab('talleres')}>¿La confecciona un taller? Mandale las prendas</button>.
              </>
            )}
            {can('production.plan') && (
              <>
                {' '}
                <button type="button" className="underline" onClick={() => setFinishing(true)}>Terminar la orden ahora y saltear las etapas que faltan</button>
              </>
            )}
          </p>
        </div>
      )}

      {showFinish && can('production.plan') && (
        <FinishPanel o={o} reasons={reasons} stagesDone={stagesDone} onCancel={finishing ? () => setFinishing(false) : undefined} onDone={() => { setFinishing(false); onDone(); }} warehouseName={warehouseName} />
      )}
      {showFinish && !can('production.plan') && (
        <p className="text-sm">Las etapas están terminadas. Falta ingresar las prendas a stock y cerrar la orden: lo hace Dirección o Producción.</p>
      )}

      {o.status === 'CLOSED' && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p>
            <strong>Orden cerrada.</strong> Ingresaron <strong>{inStock}</strong> prendas a «{warehouseName(o.outputWarehouseId)}».
            {actual && can('costs.view') && <> Costo real: <strong>{fmtMoney(actual.unitCost)}</strong> por prenda.</>}
          </p>
          <Link className="text-accent underline" href={`/stock?deposito=${o.outputWarehouseId}`}>Ver el stock</Link>
        </div>
      )}

      {reporting && (() => {
        const i = o.stages.findIndex((st) => st.stageId === reporting);
        if (i < 0) return null;
        return (
          <StageReportModal
            o={o}
            stage={o.stages[i]!}
            incoming={incoming(i)}
            previousName={i === 0 ? null : (o.stages[i - 1]!.stage?.name ?? null)}
            previousOpen={false}
            reasons={reasons}
            onClose={() => setReporting(null)}
            onDone={() => {
              setReporting(null);
              onDone();
            }}
          />
        );
      })()}
    </Card>
  );
}

/** Prendas que siguen en talleres (enviadas y no recibidas) por variante, de los envíos abiertos. */
function atWorkshop(o: Detail): Record<string, number> {
  const m: Record<string, number> = {};
  for (const d of o.dispatches.filter((x) => x.status === 'SENT' || x.status === 'PARTIALLY_RECEIVED')) {
    for (const l of d.lines.filter((x) => x.kind === 'GARMENT')) m[l.itemId] = (m[l.itemId] ?? 0) + Number(l.qty) - Number(l.receivedQty);
  }
  return m;
}

/** Reparte `n` unidades entre las variantes en proporción a lo pendiente (resto mayor). */
function spread(pending: { vid: string; qty: number }[], n: number): Record<string, number> {
  const total = pending.reduce((a, p) => a + p.qty, 0);
  const out: Record<string, number> = {};
  if (!total || n <= 0) return out;
  const raw = pending.map((p) => ({ vid: p.vid, exact: (p.qty * Math.min(n, total)) / total }));
  let left = Math.min(n, total);
  for (const r of raw) {
    out[r.vid] = Math.floor(r.exact);
    left -= out[r.vid]!;
  }
  for (const r of [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1))) {
    if (left <= 0) break;
    out[r.vid]! += 1;
    left--;
  }
  return out;
}

/** Último paso: cuántas prendas salieron OK por talle → entran a stock, y se cierra la orden con el costo real. */
function FinishPanel({
  o,
  reasons,
  stagesDone,
  onCancel,
  onDone,
  warehouseName,
}: {
  o: Detail;
  reasons: { id: string; name: string }[];
  stagesDone: boolean;
  onCancel?: () => void;
  onDone: () => void;
  warehouseName: (id: string | null) => string;
}) {
  const key = useRef(crypto.randomUUID());
  const sku = (vid: string) => o.cells.find((c) => c.itemId === vid)?.sku ?? vid;
  // Lo que está en un taller no se ingresa acá: se recibe desde el envío (o queda como faltante al cerrar).
  const inWs = atWorkshop(o);
  const inWsTotal = Object.values(inWs).reduce((a, v) => a + v, 0);
  const pending = o.lines
    .map((l) => ({ vid: l.variantItemId, qty: Number(l.plannedQty) - Number(l.goodQty) - Number(l.secondQty) - Number(l.scrapQty) - (inWs[l.variantItemId] ?? 0) }))
    .filter((p) => p.qty > 0);
  const totalPending = pending.reduce((a, p) => a + p.qty, 0);
  // Según las etapas: la última terminó con N OK (menos lo que ya se ingresó); el resto tuvo falla.
  const last = stagesDone ? o.stages[o.stages.length - 1] : undefined;
  const alreadyIn = o.outputs.reduce((a, out) => a + out.lines.reduce((b, l) => b + Number(l.approvedQty) + Number(l.secondQty), 0), 0);
  const okFromStages = last ? Math.max(0, Number(last.completedQty) - alreadyIn) : totalPending;
  const defects = Math.max(0, totalPending - okFromStages);
  const [rows, setRows] = useState<Record<string, { approved: string; second: string; scrap: string; reason: string }>>(() => {
    const scrap = spread(pending, defects);
    return Object.fromEntries(pending.map((p) => [p.vid, { approved: String(p.qty - (scrap[p.vid] ?? 0)), second: '', scrap: scrap[p.vid] ? String(scrap[p.vid]) : '', reason: '' }]));
  });
  const [askReason, setAskReason] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const set = (vid: string, k: 'approved' | 'second' | 'scrap' | 'reason', v: string) =>
    setRows((r) => {
      const cur = r[vid]!;
      if (k === 'reason') return { ...r, [vid]: { ...cur, reason: v } };
      const val = v.replace(/\D/g, '');
      const delta = k === 'approved' ? 0 : (Number(val) || 0) - (Number(cur[k]) || 0);
      return { ...r, [vid]: { ...cur, [k]: val, ...(delta ? { approved: String(Math.max(0, (Number(cur.approved) || 0) - delta)) } : {}) } };
    });
  const sumOf = (k: 'approved' | 'second' | 'scrap') => Object.values(rows).reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const totals = { approved: sumOf('approved'), second: sumOf('second'), scrap: sumOf('scrap') };
  const over = pending.filter((p) => (Number(rows[p.vid]?.approved) || 0) + (Number(rows[p.vid]?.second) || 0) + (Number(rows[p.vid]?.scrap) || 0) > p.qty);
  const lines = Object.entries(rows)
    .filter(([, r]) => Number(r.approved) + Number(r.second) + Number(r.scrap) > 0)
    .map(([variantItemId, r]) => ({ variantItemId, approvedQty: r.approved || '0', secondQty: r.second || '0', scrapQty: r.scrap || '0', defectReasonId: r.reason || null }));

  const close = useMutation({
    mutationFn: (body: object) => api.post<{ cost: { unitCost: string; goodUnits: string } }>(`/production/orders/${o.id}/close`, body, { idempotencyKey: key.current }),
    onSuccess: () => {
      key.current = crypto.randomUUID();
      toast.success(`Orden cerrada: ${totals.approved} prendas ingresaron a «${warehouseName(o.outputWarehouseId)}».`);
      onDone();
    },
    onError: (e) => {
      key.current = crypto.randomUUID();
      const pend = e instanceof ApiError ? (e.details as { pendingConsumption?: { sku?: string; qty: string }[] } | undefined)?.pendingConsumption : undefined;
      if (pend?.length) {
        setAskReason(pend.map((p) => `${p.sku ?? 'material'} ${fmtQty(p.qty)}`).join(', '));
        return;
      }
      toast.error(e instanceof ApiError && e.details?.fields ? e.details.fields.map((f) => f.message).join(' · ') : e.message);
    },
  });

  return (
    <div className="flex flex-col gap-3 text-sm" data-tour="op-guia-cierre">
      <p>
        <strong>Último paso: ingresar a stock y cerrar.</strong>{' '}
        {totalPending > 0 ? (
          <>
            {last ? <>«{last.stage?.name}» terminó con <strong>{okFromStages}</strong> prendas OK{defects > 0 && <> y <strong>{defects}</strong> con falla</>}. </> : null}
            Revisá cuántas salieron OK por talle: esas entran a «{warehouseName(o.outputWarehouseId)}» y se calcula el costo real.
            {defects > 0 && ' Repartí las fallas en el talle donde estuvieron (precargadas en proporción).'}
          </>
        ) : (
          <>Ya se ingresaron todas las prendas a stock. Falta cerrar para calcular el costo real.</>
        )}
      </p>
      {inWsTotal > 0 && (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
          Hay {inWsTotal} prendas todavía en el taller: recibilas antes de cerrar («Recibir prendas del taller»). Si cerrás igual, quedan como faltantes del taller.
        </p>
      )}
      {totalPending > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted uppercase">
                <th className="px-2 py-2 text-left">Talle</th>
                <th className="px-2 py-2 text-right">Planificadas</th>
                <th className="px-2 py-2 text-right">OK (a stock)</th>
                {o.secondsWarehouseId && <th className="px-2 py-2 text-right">Segunda</th>}
                <th className="px-2 py-2 text-right">Descarte</th>
                {reasons.length > 0 && <th className="px-2 py-2 text-left">Motivo de la falla</th>}
              </tr>
            </thead>
            <tbody>
              {pending.map((p) => (
                <tr key={p.vid} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">{sku(p.vid)}</td>
                  <td className="num px-2 py-1.5 text-right text-muted">{p.qty}</td>
                  {(['approved', ...(o.secondsWarehouseId ? ['second'] : []), 'scrap'] as ('approved' | 'second' | 'scrap')[]).map((k) => (
                    <td key={k} className="px-2 py-1.5 text-right">
                      <Input className="num ml-auto w-20 text-right" inputMode="numeric" aria-label={`${k} ${sku(p.vid)}`} value={rows[p.vid]?.[k] ?? ''} onChange={(e) => set(p.vid, k, e.target.value)} />
                    </td>
                  ))}
                  {reasons.length > 0 && (
                    <td className="px-2 py-1.5">
                      {(Number(rows[p.vid]?.scrap) || 0) + (Number(rows[p.vid]?.second) || 0) > 0 && (
                        <Select aria-label="Motivo" value={rows[p.vid]?.reason ?? ''} onChange={(e) => set(p.vid, 'reason', e.target.value)}>
                          <option value="">—</option>
                          {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </Select>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {totalPending > 0 && (
        <p className={cn('num text-xs', over.length ? 'text-danger' : 'text-muted')}>
          Total: <strong>{totals.approved}</strong> OK a stock{o.secondsWarehouseId ? ` · ${totals.second} segunda` : ''} · {totals.scrap} descarte
          {totals.approved + totals.second + totals.scrap < totalPending && ` · ${totalPending - totals.approved - totals.second - totals.scrap} no se produjeron`}
          {over.length > 0 && ` · En ${over.map((p) => sku(p.vid)).join(', ')} hay más que las planificadas.`}
        </p>
      )}
      {askReason && (
        <div data-tour="op-detalle-panel-cerrar">
          <ConfirmPanel
            title="Falta registrar consumo de materiales"
            impact={`No hay stock de: ${askReason}. Si el material se usó, primero registrá la recepción de la compra; si cerrás igual, el costo real no lo incluye.`}
            requireReason
            reason={reason}
            setReason={setReason}
            confirmLabel="Cerrar igual"
            loading={close.isPending}
            onConfirm={() => close.mutate({ ...(lines.length ? { lines } : {}), acceptPendingConsumption: true, reason })}
            onCancel={() => setAskReason(null)}
          />
        </div>
      )}
      {!askReason && (
        <div className="flex flex-wrap gap-2">
          <Button
            data-tour="op-detalle-cerrar"
            disabled={over.length > 0 || (totalPending > 0 && !lines.length)}
            loading={close.isPending}
            onClick={() => close.mutate(lines.length ? { lines } : {})}
          >
            {totalPending > 0 ? `Ingresar ${totals.approved} a stock y cerrar` : 'Cerrar y calcular costo'}
          </Button>
          {onCancel && <Button variant="secondary" onClick={onCancel}>Volver a las etapas</Button>}
        </div>
      )}
    </div>
  );
}

function GarmentsTab({ o }: { o: Detail }) {
  const [view, setView] = useState<'planned' | 'done' | 'pending'>('planned');
  const cells = o.cells
    .filter((c) => o.lines.some((l) => l.variantItemId === c.itemId))
    .map((c) => {
      const l = o.lines.find((x) => x.variantItemId === c.itemId)!;
      const done = Number(l.goodQty) + Number(l.secondQty) + Number(l.scrapQty);
      const v = view === 'planned' ? Number(l.plannedQty) : view === 'done' ? Number(l.goodQty) : Number(l.plannedQty) - done;
      return { ...c, available: String(v) };
    });
  const sizes = o.sizes.filter((s) => cells.some((c) => c.sizeId === s.id));
  const colors = o.colors.filter((col) => cells.some((c) => c.colorId === col.id));
  const totals = o.lines.reduce(
    (a, l) => ({ planned: a.planned + Number(l.plannedQty), good: a.good + Number(l.goodQty), second: a.second + Number(l.secondQty), scrap: a.scrap + Number(l.scrapQty) }),
    { planned: 0, good: 0, second: 0, scrap: 0 },
  );
  return (
    <Card className="p-4" tour="op-prendas-grilla">
      <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
        <Select data-tour="op-prendas-vista" aria-label="Vista" className="w-48" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
          <option value="planned">Planificado</option>
          <option value="done">Aprobado (1ra)</option>
          <option value="pending">Pendiente</option>
        </Select>
        <span className="num text-muted">
          Planificadas {totals.planned} · aprobadas {totals.good} · segunda {totals.second} · descarte {totals.scrap}
        </span>
      </div>
      <VariantGrid sizes={sizes} colors={colors} cells={cells} />
      {o.notes && <p className="mt-3 text-sm text-muted">Observaciones: {o.notes}</p>}
    </Card>
  );
}

function useAction(path: string, onDone: () => void, ok: string) {
  const key = useRef(crypto.randomUUID());
  return useMutation({
    mutationFn: (body: object) => api.post<{ warnings?: string[]; number?: string }>(path, body, { idempotencyKey: key.current }),
    onSuccess: (r) => {
      key.current = crypto.randomUUID();
      toast.success(ok);
      r?.warnings?.forEach((w) => toast.warning(w, { duration: 10_000 }));
      onDone();
    },
    onError: (e) => {
      key.current = crypto.randomUUID();
      toast.error(e instanceof ApiError && e.details?.fields ? e.details.fields.map((f) => f.message).join(' · ') : e.message);
    },
  });
}

function MaterialsTab({ o, active, onDone }: { o: Detail; active: boolean; onDone: () => void }) {
  const can = useCan();
  const [mode, setMode] = useState<'issue' | 'return' | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const issue = useAction(`/production/orders/${o.id}/issue`, () => { setMode(null); onDone(); }, 'Materiales entregados a planta.');
  const ret = useAction(`/production/orders/${o.id}/return`, () => { setMode(null); onDone(); }, 'Devolución registrada.');
  const start = (m: 'issue' | 'return') => {
    setMode(m);
    setQty(
      Object.fromEntries(
        o.requirements.map((r) => {
          const pend = Number(r.requiredQty) - Number(r.issuedQty);
          return [r.materialItemId, m === 'issue' ? (pend > 0 ? String(Math.round(pend * 10000) / 10000) : '') : ''];
        }),
      ),
    );
  };
  const lines = Object.entries(qty).filter(([, v]) => Number(v) > 0).map(([materialItemId, v]) => ({ materialItemId, qty: v }));
  return (
    <Card className="overflow-x-auto" tour="op-materiales-tabla">
      {active && can('production.materials') && (
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <Button data-tour="op-materiales-entregar" size="sm" onClick={() => start('issue')}>Entregar a planta (corte propio)</Button>
          <Button data-tour="op-materiales-devolver" size="sm" variant="secondary" onClick={() => start('return')}>Devolver sobrante de planta</Button>
          <span className="w-full text-xs text-muted">
            Corte y planta propia: «Entregar a planta» descuenta del depósito de materiales. Talleres externos: en la pestaña Talleres se arma el envío con las prendas cortadas y los materiales, que pasan al depósito del taller y se consumen al recibir las prendas. Si se ingresan prendas hechas en planta sin haber entregado materiales, se consumen solos según la ficha.
          </span>
        </div>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
            <th className="px-3 py-2 text-left">Material</th>
            <th className="px-3 py-2 text-right">Requerido</th>
            <th className="px-3 py-2 text-right">Reservado</th>
            <th className="px-3 py-2 text-right">Entregado</th>
            <th className="px-3 py-2 text-right">En taller</th>
            <th className="px-3 py-2 text-right">Consumido</th>
            <th className="px-3 py-2 text-right">Devuelto</th>
            <th className="px-3 py-2 text-right">Faltante</th>
            <th className="px-3 py-2 text-right">Desvío</th>
            {mode && <th className="px-3 py-2 text-right">{mode === 'issue' ? 'Entregar' : 'Devolver'}</th>}
          </tr>
        </thead>
        <tbody>
          {o.requirements.map((r) => (
            <tr key={r.id} className="border-b border-border last:border-0">
              <td className="px-3 py-2">
                <Link href={`/stock/${r.materialItemId}`} className="hover:underline">{r.item?.name}</Link>
                <span className="block text-xs text-muted">{r.item?.sku} · {r.uom}</span>
              </td>
              <td className="num px-3 py-2 text-right">{fmtQty(r.requiredQty)}</td>
              <td className="num px-3 py-2 text-right">{fmtQty(r.reservedPending)}</td>
              <td className="num px-3 py-2 text-right">{fmtQty(r.issuedQty)}</td>
              <td className={cn('num px-3 py-2 text-right', !isZero(r.atWorkshopQty) && 'font-medium text-accent')}>{fmtQty(r.atWorkshopQty)}</td>
              <td className="num px-3 py-2 text-right">{fmtQty(r.consumedQty)}</td>
              <td className="num px-3 py-2 text-right">{fmtQty(r.returnedQty)}</td>
              <td className={cn('num px-3 py-2 text-right', !isZero(r.shortage) && 'font-medium text-warning')}>{fmtQty(r.shortage)}</td>
              <td
                className={cn('num px-3 py-2 text-right', !r.deviation || isZero(r.deviation) ? 'text-muted' : r.deviation.startsWith('-') ? 'text-success' : 'text-danger')}
                title="Con la orden terminada: consumido − requerido. En curso: solo si se entregó de más."
              >
                {!r.deviation || isZero(r.deviation) ? '—' : `${r.deviation.startsWith('-') ? '' : '+'}${fmtQty(r.deviation)}`}
              </td>
              {mode && (
                <td className="px-3 py-2 text-right">
                  <Input
                    className="num ml-auto w-24 text-right"
                    inputMode="decimal"
                    aria-label={`Cantidad ${r.item?.sku}`}
                    value={qty[r.materialItemId] ?? ''}
                    onChange={(e) => {
                      const v = e.target.value.replace(',', '.');
                      if (/^\d*\.?\d{0,4}$/.test(v)) setQty((q) => ({ ...q, [r.materialItemId]: v }));
                    }}
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!o.requirements.length && <p className="p-6 text-center text-sm text-muted">Los materiales se calculan al liberar la orden, a partir de la ficha técnica.</p>}
      {mode && (
        <div className="flex gap-2 border-t border-border p-3">
          <Button
            data-tour="op-materiales-confirmar"
            disabled={!lines.length}
            loading={issue.isPending || ret.isPending}
            onClick={() => (mode === 'issue' ? issue.mutate({ lines }) : ret.mutate({ lines }))}
          >
            Confirmar {mode === 'issue' ? 'entrega' : 'devolución'}
          </Button>
          <Button variant="secondary" onClick={() => setMode(null)}>Cancelar</Button>
          {mode === 'issue' && <span className="self-center text-xs text-muted">Si se entrega más de lo previsto queda registrado como desvío.</span>}
        </div>
      )}
    </Card>
  );
}

/**
 * Etapas: cada etapa recibe lo que salió OK de la anterior (la primera, lo planificado). «Informar» abre una
 * ventana precargada con lo que falta informar de esa etapa; si hubo fallas se cargan ahí y la etapa siguiente
 * arranca con las OK.
 */
function StagesTab({ o, active, reasons, onDone }: { o: Detail; active: boolean; reasons: { id: string; name: string }[]; onDone: () => void }) {
  const can = useCan();
  const [editing, setEditing] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<string | null>(null);
  const planned = o.lines.reduce((a, l) => a + Number(l.plannedQty), 0);
  const incoming = (i: number) => (i === 0 ? planned : Number(o.stages[i - 1]!.completedQty));
  const firstOpen = o.stages.findIndex((s) => s.status === 'PENDING' || s.status === 'IN_PROGRESS');
  const canReport = active && can('production.report');
  const idx = o.stages.findIndex((s) => s.stageId === editing);
  return (
    <div className="flex flex-col gap-4">
      <Card tour="op-etapas-recorrido">
        <ol>
          {o.stages.map((s, i) => {
            const [l, tone] = STAGE_STATUS[s.status] ?? [s.status, 'neutral'];
            const open = s.status === 'PENDING' || s.status === 'IN_PROGRESS';
            const informed = Number(s.completedQty) + Number(s.defectQty);
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 text-sm last:border-0">
                <span className="flex items-center gap-3">
                  <span className="flex size-6 items-center justify-center rounded-full bg-surface-2 text-xs">{i + 1}</span>
                  <span>
                    {s.stage?.name}
                    <span className="block text-xs text-muted">
                      {i === 0 ? `Planificadas ${planned}` : `Llegan ${incoming(i)} OK de ${o.stages[i - 1]!.stage?.name}`}
                      {s.workshop && ` · Taller: ${s.workshop.legalName}`}
                    </span>
                    {informed > incoming(i) && (
                      <span className="block text-xs text-warning">Tiene más prendas informadas ({informed}) que las que le llegan: corregila.</span>
                    )}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  {informed > 0 && (
                    <span className="num text-xs">
                      <span className="text-success">{fmtQty(s.completedQty)} OK</span>
                      {!isZero(s.defectQty) && <span className="text-danger"> · {fmtQty(s.defectQty)} con falla</span>}
                    </span>
                  )}
                  <Badge tone={tone}>{l}</Badge>
                  {o.techSheetVersionNo && <PdfActions path={`/production/orders/${o.id}/instructivo.pdf?etapa=${s.stageId}`} title={`Instructivo ${s.stage?.name ?? ''} · ${o.number}`} tour="op-etapas-instructivo" />}
                  {canReport && informed > 0 && (
                    <Button data-tour="op-etapas-corregir" size="sm" variant="ghost" onClick={() => setCorrecting(s.stageId)} title="Corregir las prendas OK y con falla informadas">
                      Corregir
                    </Button>
                  )}
                  {canReport && open && (
                    <Button data-tour="op-etapas-boton" size="sm" variant={i === firstOpen ? 'primary' : 'secondary'} onClick={() => setEditing(s.stageId)}>
                      {s.status === 'PENDING' && i === firstOpen ? 'Terminar etapa' : 'Informar'}
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
        {!o.stages.length && <p className="p-6 text-center text-sm text-muted">El recorrido se define al liberar la orden.</p>}
      </Card>
      {o.techSheetVersionNo && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-tour="op-etapas-instructivo-completo">
          <span className="text-muted">Instructivo completo para el taller (prendas, materiales y todas las etapas):</span>
          <PdfActions path={`/production/orders/${o.id}/instructivo.pdf`} title={`Instructivo ${o.number}`} />
        </div>
      )}
      {canReport && firstOpen >= 0 && (
        <p className="text-xs text-muted">
          Tocá «Terminar etapa» cuando una etapa se completa: se precarga con lo que llegó de la anterior. Si hubo fallas, cargalas ahí y la etapa siguiente arranca con las prendas OK.
        </p>
      )}
      {correcting && (() => {
        const ci = o.stages.findIndex((st) => st.stageId === correcting);
        if (ci < 0) return null;
        return (
          <StageCorrectModal
            o={o}
            stage={o.stages[ci]!}
            incoming={incoming(ci)}
            nextName={o.stages[ci + 1]?.stage?.name ?? null}
            reasons={reasons}
            onClose={() => setCorrecting(null)}
            onDone={() => {
              setCorrecting(null);
              onDone();
            }}
          />
        );
      })()}
      {editing && idx >= 0 && (
        <StageReportModal
          o={o}
          stage={o.stages[idx]!}
          incoming={incoming(idx)}
          previousName={idx === 0 ? null : (o.stages[idx - 1]!.stage?.name ?? null)}
          previousOpen={idx > 0 && o.stages[idx - 1]!.status !== 'DONE' && o.stages[idx - 1]!.status !== 'SKIPPED'}
          reasons={reasons}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            onDone();
          }}
        />
      )}
    </div>
  );
}

/** Corregir una etapa ya informada (aunque esté terminada): se cargan las cantidades correctas y el motivo. */
function StageCorrectModal({
  o,
  stage,
  incoming,
  nextName,
  reasons,
  onClose,
  onDone,
}: {
  o: Detail;
  stage: Detail['stages'][number];
  incoming: number;
  nextName: string | null;
  reasons: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [good, setGood] = useState(String(Number(stage.completedQty)));
  const [defect, setDefect] = useState(String(Number(stage.defectQty)));
  const [defectReason, setDefectReason] = useState('');
  const [why, setWhy] = useState('');
  const correct = useAction(`/production/orders/${o.id}/stages/correct`, onDone, 'Etapa corregida.');
  const g = Number(good) || 0;
  const d = Number(defect) || 0;
  const moreDefects = d > Number(stage.defectQty);
  const unchanged = g === Number(stage.completedQty) && d === Number(stage.defectQty);
  return (
    <Modal open title={`Corregir ${stage.stage?.name ?? 'etapa'}`} onClose={onClose} tour="op-etapas-correccion">
      <div className="flex flex-col gap-3 text-sm">
        <p className="rounded-md bg-surface-2 px-3 py-2">
          Informado: <strong>{fmtQty(stage.completedQty)} OK</strong>{!isZero(stage.defectQty) && <> y <strong>{fmtQty(stage.defectQty)} con falla</strong></>}. Le llegaron {incoming}.
          Cargá las cantidades <strong>correctas</strong> (el total, no la diferencia).
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Prendas OK" htmlFor="cgood"><Input id="cgood" inputMode="numeric" autoFocus value={good} onChange={(e) => setGood(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="Con falla" htmlFor="cdefect"><Input id="cdefect" inputMode="numeric" value={defect} onChange={(e) => setDefect(e.target.value.replace(/\D/g, ''))} /></Field>
        </div>
        {moreDefects && reasons.length > 0 && (
          <Field label="Motivo de la falla" htmlFor="creason">
            <Select id="creason" value={defectReason} onChange={(e) => setDefectReason(e.target.value)}>
              <option value="">Elegí…</option>
              {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Motivo de la corrección" htmlFor="cwhy" hint="Queda registrado en la auditoría.">
          <Input id="cwhy" placeholder="Ej.: me equivoqué al cargar las fallas" value={why} onChange={(e) => setWhy(e.target.value)} />
        </Field>
        <p className={cn('num text-xs', g + d > incoming ? 'text-warning' : 'text-muted')}>
          {g} OK + {d} con falla = {g + d} de {incoming} que llegaron.
          {g + d > incoming && ' Es más de lo que llegó: revisá las cantidades.'}
          {nextName && ` «${nextName}» pasa a recibir ${g} prendas OK.`}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button
            data-tour="op-etapas-corregir-confirmar"
            disabled={unchanged || why.trim().length < 3 || (moreDefects && reasons.length > 0 && !defectReason)}
            loading={correct.isPending}
            onClick={() => correct.mutate({ stageId: stage.stageId, qtyGood: String(g), qtyDefect: String(d), defectReasonId: moreDefects ? defectReason || null : null, reason: why.trim() })}
          >
            Guardar corrección
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function StageReportModal({
  o,
  stage,
  incoming,
  previousName,
  previousOpen,
  reasons,
  onClose,
  onDone,
}: {
  o: Detail;
  stage: Detail['stages'][number];
  incoming: number;
  previousName: string | null;
  previousOpen: boolean;
  reasons: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const informed = Number(stage.completedQty) + Number(stage.defectQty);
  const remaining = Math.max(0, incoming - informed);
  const [good, setGood] = useState(String(remaining));
  const [defect, setDefect] = useState('');
  const [reason, setReason] = useState('');
  const [finish, setFinish] = useState(true);
  const report = useAction(`/production/orders/${o.id}/report`, onDone, finish ? `${stage.stage?.name ?? 'Etapa'} terminada.` : 'Avance informado.');
  const g = Number(good) || 0;
  const d = Number(defect) || 0;
  const sum = g + d;
  return (
    <Modal open title={`${stage.stage?.name ?? 'Etapa'}: informar prendas`} onClose={onClose} tour="op-etapas-informe">
      <div className="flex flex-col gap-3 text-sm">
        <p className="rounded-md bg-surface-2 px-3 py-2">
          {previousName ? (
            <>Llegaron <strong>{incoming}</strong> prendas OK de «{previousName}»{previousOpen && ' (esa etapa todavía no terminó)'}.</>
          ) : (
            <>Prendas planificadas: <strong>{incoming}</strong>.</>
          )}
          {informed > 0 && <> Ya se informaron {fmtQty(stage.completedQty)} OK{!isZero(stage.defectQty) && ` y ${fmtQty(stage.defectQty)} con falla`} en esta etapa.</>}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field tour="op-etapas-ok" label="Prendas OK" htmlFor="good">
            <Input id="good" inputMode="numeric" autoFocus value={good} onChange={(e) => setGood(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field tour="op-etapas-falla" label="Con falla" htmlFor="defect">
            <Input
              id="defect"
              inputMode="numeric"
              placeholder="0"
              value={defect}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '');
                // Lo que se marca con falla se descuenta de las OK precargadas.
                const delta = (Number(v) || 0) - d;
                setDefect(v);
                setGood((x) => String(Math.max(0, (Number(x) || 0) - delta)));
              }}
            />
          </Field>
        </div>
        {d > 0 && (
          <Field tour="op-etapas-motivo" label="Motivo de la falla" htmlFor="reason">
            <Select id="reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Elegí…</option>
              {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
        )}
        <p className={cn('num text-xs', sum > remaining ? 'text-warning' : 'text-muted')}>
          {g} OK + {d} con falla = {sum} de {remaining} por informar.
          {sum > remaining && ' Es más de lo que llegó de la etapa anterior: revisá las cantidades.'}
          {sum < remaining && ` Quedan ${remaining - sum} sin informar.`}
          {d > 0 && ' La etapa siguiente arranca con las OK.'}
        </p>
        <label data-tour="op-etapas-terminada" className="flex items-center gap-2">
          <input type="checkbox" checked={finish} onChange={(e) => setFinish(e.target.checked)} /> Terminar la etapa
          {!finish && <span className="text-xs text-muted">(queda en curso para informar el resto después)</span>}
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button
            data-tour="op-etapas-informar"
            disabled={(!sum && !finish) || (d > 0 && !reason && reasons.length > 0)}
            loading={report.isPending}
            onClick={() => report.mutate({ stageId: stage.stageId, qtyGood: String(g), qtyDefect: String(d), defectReasonId: d > 0 ? reason || null : null, finishStage: finish })}
          >
            {finish ? 'Terminar etapa' : 'Informar avance'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function WorkshopsTab({
  o,
  active,
  workshops,
  rates,
  reasons,
  onDone,
}: {
  o: Detail;
  active: boolean;
  workshops: { id: string; legalName: string }[];
  rates: Config['rates'];
  reasons: { id: string; name: string }[];
  onDone: () => void;
}) {
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const [workshopId, setWorkshopId] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [expectedAt, setExpectedAt] = useState('');
  const [withMaterials, setWithMaterials] = useState(false);
  const [receiving, setReceiving] = useState<string | null>(null);
  const sentByVariant = useMemo(() => {
    const m: Record<string, number> = {};
    o.dispatches.forEach((d) => d.lines.filter((l) => l.kind === 'GARMENT').forEach((l) => (m[l.itemId] = (m[l.itemId] ?? 0) + Number(l.qty))));
    return m;
  }, [o]);
  const [garments, setGarments] = useState<Record<string, string>>({});
  const [materials, setMaterials] = useState<Record<string, string>>({});
  const [wsAction, setWsAction] = useState<{ type: 'return' | 'writeoff'; workshopId: string } | null>(null);
  const [wsQty, setWsQty] = useState<Record<string, string>>({});
  const [wsReason, setWsReason] = useState('');
  const dispatch = useAction(`/production/orders/${o.id}/dispatch`, () => { setCreating(false); onDone(); }, 'Envío al taller registrado (remito generado).');
  const ret = useAction(`/production/orders/${o.id}/return`, () => { setWsAction(null); onDone(); }, 'Devolución del taller registrada.');
  const writeOff = useAction(`/production/orders/${o.id}/workshop-write-off`, () => { setWsAction(null); onDone(); }, 'Faltante registrado.');
  const inWorkshop = o.requirements.filter((r) => !isZero(r.atWorkshopQty));
  const workshopIds = [...new Set(o.dispatches.map((d) => d.workshopId))];
  const lastRate = (wid: string) => rates.find((r) => r.workshopId === wid && r.productId === o.product.id)?.price ?? '';

  const startDispatch = () => {
    setCreating(true);
    setWithMaterials(false);
    setGarments(Object.fromEntries(o.lines.map((l) => [l.variantItemId, String(Math.max(0, Number(l.plannedQty) - (sentByVariant[l.variantItemId] ?? 0)))])));
    setMaterials({});
    if (workshopId) setUnitPrice(lastRate(workshopId));
  };
  const cells = o.cells.filter((c) => o.lines.some((l) => l.variantItemId === c.itemId));
  const totalToSend = Object.values(garments).reduce((a, v) => a + (Number(v) || 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Para órdenes que confecciona un taller: registrá cuántas prendas (cortadas) le mandás y a qué precio por prenda, y después cuántas te devuelve.
        El precio del taller reemplaza en el costo la línea de confección de taller de la ficha; la tela y los avíos se descuentan de tu depósito.
      </p>
      {o.dispatches.map((d) => {
        const g = d.lines.filter((l) => l.kind === 'GARMENT');
        const sent = g.reduce((a, l) => a + Number(l.qty), 0);
        const rec = g.reduce((a, l) => a + Number(l.receivedQty), 0);
        const open = d.status === 'SENT' || d.status === 'PARTIALLY_RECEIVED';
        return (
          <Card key={d.id} className="p-4 text-sm" tour="op-talleres-envio">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">
                {d.number} · {d.workshop?.legalName}
                {d.unitPrice && <span className="font-normal text-muted"> · {fmtMoney(d.unitPrice)} por prenda</span>}
              </p>
              <span className="text-muted">Enviado {fmtDateTime(d.sentAt)}{d.expectedAt && ` · vuelve ${fmtDate(d.expectedAt)}`}</span>
            </div>
            <p className="num mt-1">
              Prendas: <strong>{rec}</strong> recibidas de {sent} enviadas{sent - rec > 0 && open ? ` · ${sent - rec} en el taller` : ''}
              {d.status === 'CLOSED' && sent - rec > 0 ? ` · ${sent - rec} faltantes al cierre` : ''}
            </p>
            {d.lines.some((l) => l.kind === 'MATERIAL') && (
              <p className="mt-1 text-muted">
                Insumos enviados: {d.lines.filter((l) => l.kind === 'MATERIAL').map((l) => `${o.requirements.find((r) => r.materialItemId === l.itemId)?.item?.sku ?? ''} ${fmtQty(l.qty)}`).join(' · ')}
              </p>
            )}
            {open && sent - rec > 0 && active && can('production.qc') && receiving !== d.id && (
              <div className="mt-3">
                <Button data-tour="op-talleres-recibir" size="sm" onClick={() => setReceiving(d.id)}>Recibir prendas</Button>
              </div>
            )}
            {receiving === d.id && (
              <ReceiveFromWorkshop o={o} dispatch={d} reasons={reasons} onCancel={() => setReceiving(null)} onDone={() => { setReceiving(null); onDone(); }} />
            )}
          </Card>
        );
      })}

      {inWorkshop.length > 0 && (
        <Card className="p-4" tour="op-talleres-en-poder">
          <p className="mb-2 text-sm font-medium">Insumos de esta orden en poder de talleres</p>
          <ul className="mb-3 text-sm">
            {inWorkshop.map((r) => <li key={r.id} className="num">{r.item?.name}: {fmtQty(r.atWorkshopQty)} {r.uom}</li>)}
          </ul>
          {can('production.materials') &&
            workshopIds.map((w) => (
              <div key={w} className="flex flex-wrap gap-2">
                <Button data-tour="op-talleres-devolucion" size="sm" variant="secondary" onClick={() => { setWsAction({ type: 'return', workshopId: w }); setWsQty({}); }}>
                  Registrar devolución de {workshops.find((x) => x.id === w)?.legalName}
                </Button>
                {can('production.workshop') && (
                  <Button data-tour="op-talleres-faltante" size="sm" variant="ghost" onClick={() => { setWsAction({ type: 'writeoff', workshopId: w }); setWsQty({}); }}>Registrar faltante</Button>
                )}
              </div>
            ))}
          {wsAction && (
            <div data-tour="op-talleres-cantidades" className="mt-3 flex flex-col gap-2 rounded-md border border-border p-3">
              {inWorkshop.map((r) => (
                <label key={r.id} className="flex items-center justify-between gap-3 text-sm">
                  {r.item?.name} (en taller {fmtQty(r.atWorkshopQty)})
                  <Input className="num w-24 text-right" inputMode="decimal" value={wsQty[r.materialItemId] ?? ''} onChange={(e) => setWsQty((q) => ({ ...q, [r.materialItemId]: e.target.value.replace(',', '.') }))} />
                </label>
              ))}
              {wsAction.type === 'writeoff' && (
                <Field tour="op-talleres-motivo-faltante" label="Motivo del faltante" htmlFor="wsr"><Input id="wsr" value={wsReason} onChange={(e) => setWsReason(e.target.value)} /></Field>
              )}
              <div className="flex gap-2">
                <Button
                  data-tour="op-talleres-confirmar"
                  size="sm"
                  loading={ret.isPending || writeOff.isPending}
                  onClick={() => {
                    const lines = Object.entries(wsQty).filter(([, v]) => Number(v) > 0).map(([materialItemId, qty]) => ({ materialItemId, qty }));
                    if (wsAction.type === 'return') ret.mutate({ workshopId: wsAction.workshopId, lines });
                    else writeOff.mutate({ workshopId: wsAction.workshopId, lines, reason: wsReason });
                  }}
                >
                  Confirmar
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setWsAction(null)}>Cancelar</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {active && can('production.workshop') && !creating && (
        workshops.length ? (
          <div><Button data-tour="op-talleres-nuevo-envio" onClick={startDispatch}>Mandar prendas a un taller</Button></div>
        ) : (
          <p className="text-sm">
            Todavía no hay talleres cargados.{' '}
            <Link className="text-accent underline" href="/terceros/nuevo?rol=WORKSHOP">Dar de alta un taller</Link> en Terceros (con el rol Taller) y volvé a esta orden.
          </p>
        )
      )}
      {creating && (
        <Card className="flex flex-col gap-4 p-4" tour="op-envio-form">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field tour="op-envio-taller" label="Taller" htmlFor="ws">
              <Select id="ws" value={workshopId} onChange={(e) => { setWorkshopId(e.target.value); setUnitPrice(lastRate(e.target.value)); }}>
                <option value="">Elegí…</option>
                {workshops.map((w) => <option key={w.id} value={w.id}>{w.legalName}</option>)}
              </Select>
            </Field>
            <Field tour="op-envio-precio" label="Precio por prenda ($)" htmlFor="price" hint={workshopId && lastRate(workshopId) ? 'Precargado con el último precio de este taller para el modelo.' : 'Lo que cobra el taller por confeccionar cada prenda.'}>
              <Input id="price" inputMode="decimal" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value.replace(',', '.').replace(/[^\d.]/g, ''))} />
            </Field>
            <Field tour="op-envio-fecha" label="Fecha en que vuelve (opcional)" htmlFor="exp"><Input id="exp" type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} /></Field>
          </div>
          <div data-tour="op-envio-prendas">
            <p className="mb-2 text-sm font-medium">Prendas que le mandás para confeccionar (precargado: lo que falta mandar)</p>
            <VariantGrid sizes={o.sizes.filter((sz) => cells.some((c) => c.sizeId === sz.id))} colors={o.colors.filter((c) => cells.some((x) => x.colorId === c.id))} cells={cells} values={garments} onChange={(k, v) => setGarments((g) => ({ ...g, [k]: v }))} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withMaterials} onChange={(e) => setWithMaterials(e.target.checked)} /> También le mando insumos (avíos, etiquetas…) además del corte
          </label>
          {withMaterials && (
            <div data-tour="op-envio-materiales">
              <p className="mb-2 text-xs text-muted">Pasan al depósito del taller y se descuentan de ahí cuando devuelve las prendas.</p>
              {o.requirements.map((r) => (
                <label key={r.id} className="flex items-center justify-between gap-3 border-b border-border py-1.5 text-sm last:border-0">
                  <span>{r.item?.name}</span>
                  <Input className="num w-28 text-right" inputMode="decimal" value={materials[r.materialItemId] ?? ''} onChange={(e) => setMaterials((m) => ({ ...m, [r.materialItemId]: e.target.value.replace(',', '.') }))} />
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <Button
              data-tour="op-envio-confirmar"
              disabled={!workshopId || !unitPrice || !totalToSend}
              loading={dispatch.isPending}
              onClick={() =>
                dispatch.mutate({
                  workshopId,
                  unitPrice,
                  expectedAt: expectedAt || null,
                  garments: Object.entries(garments).filter(([, v]) => Number(v) > 0).map(([variantItemId, qty]) => ({ variantItemId, qty })),
                  materials: withMaterials ? Object.entries(materials).filter(([, v]) => Number(v) > 0).map(([materialItemId, qty]) => ({ materialItemId, qty })) : [],
                })
              }
            >
              Mandar {totalToSend} prendas al taller
            </Button>
            <Button variant="secondary" onClick={() => setCreating(false)}>Cancelar</Button>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Recepción de un envío: cuántas prendas devolvió el taller por talle (OK / descarte). Las OK entran a stock. */
function ReceiveFromWorkshop({
  o,
  dispatch,
  reasons,
  onCancel,
  onDone,
}: {
  o: Detail;
  dispatch: Detail['dispatches'][number];
  reasons: { id: string; name: string }[];
  onCancel: () => void;
  onDone: () => void;
}) {
  const sku = (vid: string) => o.cells.find((c) => c.itemId === vid)?.sku ?? vid;
  const pending = dispatch.lines
    .filter((l) => l.kind === 'GARMENT')
    .map((l) => ({ vid: l.itemId, qty: Number(l.qty) - Number(l.receivedQty) }))
    .filter((p) => p.qty > 0);
  const [rows, setRows] = useState<Record<string, { approved: string; second: string; scrap: string; reason: string }>>(() =>
    Object.fromEntries(pending.map((p) => [p.vid, { approved: String(p.qty), second: '', scrap: '', reason: '' }])),
  );
  const receive = useAction(`/production/orders/${o.id}/output`, onDone, 'Recepción registrada: las prendas OK ya están en stock.');
  const set = (vid: string, k: 'approved' | 'second' | 'scrap' | 'reason', v: string) =>
    setRows((r) => {
      const cur = r[vid]!;
      if (k === 'reason') return { ...r, [vid]: { ...cur, reason: v } };
      const val = v.replace(/\D/g, '');
      const delta = k === 'approved' ? 0 : (Number(val) || 0) - (Number(cur[k]) || 0);
      return { ...r, [vid]: { ...cur, [k]: val, ...(delta ? { approved: String(Math.max(0, (Number(cur.approved) || 0) - delta)) } : {}) } };
    });
  const kinds = ['approved', ...(o.secondsWarehouseId ? ['second'] : []), 'scrap'] as ('approved' | 'second' | 'scrap')[];
  const total = (k: 'approved' | 'second' | 'scrap') => Object.values(rows).reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const over = pending.filter((p) => kinds.reduce((a, k) => a + (Number(rows[p.vid]?.[k]) || 0), 0) > p.qty);
  const lines = Object.entries(rows)
    .filter(([, r]) => Number(r.approved) + Number(r.second) + Number(r.scrap) > 0)
    .map(([variantItemId, r]) => ({ variantItemId, approvedQty: r.approved || '0', secondQty: r.second || '0', scrapQty: r.scrap || '0', defectReasonId: r.reason || null }));
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-md border border-border p-3" data-tour="op-talleres-recepcion">
      <p className="text-xs text-muted">Precargado con lo que está en el taller. Si vino alguna fallada, pasala a «Descarte»; si todavía no devolvió todo, bajá las OK (el resto queda en el taller).</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted uppercase">
            <th className="px-2 py-1.5 text-left">Talle</th>
            <th className="px-2 py-1.5 text-right">En el taller</th>
            <th className="px-2 py-1.5 text-right">OK (a stock)</th>
            {o.secondsWarehouseId && <th className="px-2 py-1.5 text-right">Segunda</th>}
            <th className="px-2 py-1.5 text-right">Descarte</th>
            {reasons.length > 0 && <th className="px-2 py-1.5 text-left">Motivo</th>}
          </tr>
        </thead>
        <tbody>
          {pending.map((p) => (
            <tr key={p.vid} className="border-b border-border last:border-0">
              <td className="px-2 py-1">{sku(p.vid)}</td>
              <td className="num px-2 py-1 text-right text-muted">{p.qty}</td>
              {kinds.map((k) => (
                <td key={k} className="px-2 py-1 text-right">
                  <Input className="num ml-auto w-20 text-right" inputMode="numeric" aria-label={`${k} ${sku(p.vid)}`} value={rows[p.vid]?.[k] ?? ''} onChange={(e) => set(p.vid, k, e.target.value)} />
                </td>
              ))}
              {reasons.length > 0 && (
                <td className="px-2 py-1">
                  {(Number(rows[p.vid]?.scrap) || 0) + (Number(rows[p.vid]?.second) || 0) > 0 && (
                    <Select aria-label="Motivo" value={rows[p.vid]?.reason ?? ''} onChange={(e) => set(p.vid, 'reason', e.target.value)}>
                      <option value="">—</option>
                      {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </Select>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className={cn('num text-xs', over.length ? 'text-danger' : 'text-muted')}>
        {total('approved')} OK{o.secondsWarehouseId ? ` · ${total('second')} segunda` : ''} · {total('scrap')} descarte
        {dispatch.unitPrice && ` · a pagar al taller ${fmtMoney(String((total('approved') + total('second')) * Number(dispatch.unitPrice)))}`}
        {over.length > 0 && ` · En ${over.map((p) => sku(p.vid)).join(', ')} hay más que las que están en el taller.`}
      </p>
      <div className="flex gap-2">
        <Button data-tour="op-talleres-recepcion-confirmar" size="sm" disabled={!lines.length || over.length > 0} loading={receive.isPending} onClick={() => receive.mutate({ dispatchId: dispatch.id, lines })}>
          Confirmar recepción
        </Button>
        <Button size="sm" variant="secondary" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

function OutputsTab({ o, active, reasons, onDone }: { o: Detail; active: boolean; reasons: { id: string; name: string }[]; onDone: () => void }) {
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const [dispatchId, setDispatchId] = useState('');
  const [rows, setRows] = useState<Record<string, { approved: string; second: string; scrap: string; reason: string }>>({});
  const output = useAction(`/production/orders/${o.id}/output`, () => { setCreating(false); onDone(); }, 'Ingreso registrado: lo aprobado ya está en stock.');
  const openDispatches = o.dispatches.filter((d) => d.status === 'SENT' || d.status === 'PARTIALLY_RECEIVED');
  const sku = (vid: string) => o.cells.find((c) => c.itemId === vid)?.sku;
  const pendingFor = (vid: string) => {
    if (dispatchId) {
      const l = o.dispatches.find((d) => d.id === dispatchId)?.lines.find((x) => x.kind === 'GARMENT' && x.itemId === vid);
      return l ? Number(l.qty) - Number(l.receivedQty) : 0;
    }
    const l = o.lines.find((x) => x.variantItemId === vid)!;
    return Number(l.plannedQty) - Number(l.goodQty) - Number(l.secondQty) - Number(l.scrapQty);
  };
  const set = (vid: string, k: 'approved' | 'second' | 'scrap' | 'reason', v: string) =>
    setRows((r) => {
      const cur = r[vid] ?? { approved: '', second: '', scrap: '', reason: '' };
      if (k === 'reason') return { ...r, [vid]: { ...cur, reason: v } };
      const val = v.replace(/\D/g, '');
      // Lo que pasa a segunda o descarte se descuenta de las aprobadas precargadas.
      const delta = k === 'approved' ? 0 : (Number(val) || 0) - (Number(cur[k]) || 0);
      return { ...r, [vid]: { ...cur, [k]: val, ...(delta ? { approved: String(Math.max(0, (Number(cur.approved) || 0) - delta)) } : {}) } };
    });
  // Precarga: lo pendiente de cada variante como aprobado; el usuario pasa a segunda o descarte las que fallaron.
  const prefill = (dId: string) => {
    const pend = (vid: string) => {
      if (dId) {
        const l = o.dispatches.find((d) => d.id === dId)?.lines.find((x) => x.kind === 'GARMENT' && x.itemId === vid);
        return l ? Number(l.qty) - Number(l.receivedQty) : 0;
      }
      const l = o.lines.find((x) => x.variantItemId === vid)!;
      return Number(l.plannedQty) - Number(l.goodQty) - Number(l.secondQty) - Number(l.scrapQty);
    };
    setRows(Object.fromEntries(o.lines.filter((l) => pend(l.variantItemId) > 0).map((l) => [l.variantItemId, { approved: String(pend(l.variantItemId)), second: '', scrap: '', reason: '' }])));
  };
  // Lo que dicen las etapas: la última etapa informada da las prendas OK; las fallas se suman de todas.
  const reported = o.stages.filter((st) => Number(st.completedQty) + Number(st.defectQty) > 0);
  const lastStage = reported[reported.length - 1];
  const stageDefects = o.stages.reduce((a, st) => a + Number(st.defectQty), 0);
  const alreadyIn = o.outputs.reduce((a, out) => a + out.lines.reduce((b, l) => b + Number(l.approvedQty) + Number(l.secondQty), 0), 0);
  const okFromStages = lastStage ? Math.max(0, Number(lastStage.completedQty) - alreadyIn) : null;
  const sumOf = (k: 'approved' | 'second' | 'scrap') => Object.values(rows).reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const totals = { approved: sumOf('approved'), second: sumOf('second'), scrap: sumOf('scrap') };
  const lines = Object.entries(rows)
    .filter(([, r]) => Number(r.approved) + Number(r.second) + Number(r.scrap) > 0)
    .map(([variantItemId, r]) => ({ variantItemId, approvedQty: r.approved || '0', secondQty: r.second || '0', scrapQty: r.scrap || '0', defectReasonId: r.reason || null }));

  return (
    <div className="flex flex-col gap-4">
      {o.outputs.map((out) => (
        <Card key={out.id} className="p-4 text-sm" tour="op-ingresos-registro">
          <p className="font-medium">
            {out.number} · {fmtDateTime(out.createdAt)} {out.workshopId ? '· recepción de taller' : '· producción interna'}{' '}
            {out.settlementId && <Badge tone="success">Liquidado</Badge>}
          </p>
          <ul className="num mt-1 text-muted">
            {out.lines.map((l, i) => (
              <li key={i}>{sku(l.variantItemId)}: {fmtQty(l.approvedQty)} aprobadas{!isZero(l.secondQty) && ` · ${fmtQty(l.secondQty)} segunda`}{!isZero(l.scrapQty) && ` · ${fmtQty(l.scrapQty)} descarte`}{l.unitCost && ` · costo est. ${fmtMoney(l.unitCost)}`}</li>
            ))}
          </ul>
        </Card>
      ))}
      {active && can('production.qc') && !creating && (
        <div><Button data-tour="op-ingresos-nuevo" onClick={() => { const d0 = openDispatches[0]?.id ?? ''; setCreating(true); setDispatchId(d0); prefill(d0); }}>Registrar ingreso con control de calidad</Button></div>
      )}
      {creating && (
        <Card className="p-4">
          <Field tour="op-ingresos-origen" label="Origen" htmlFor="src" className="mb-3 max-w-md">
            <Select id="src" value={dispatchId} onChange={(e) => { setDispatchId(e.target.value); prefill(e.target.value); }}>
              <option value="">Producción interna</option>
              {openDispatches.map((d) => <option key={d.id} value={d.id}>Recepción de {d.workshop?.legalName} ({d.number})</option>)}
            </Select>
          </Field>
          {okFromStages !== null && lastStage && (
            <div data-tour="op-ingresos-aviso" className={cn('mb-3 rounded-md px-3 py-2 text-sm', totals.approved > okFromStages ? 'bg-warning-soft text-warning' : 'bg-surface-2')}>
              Según las etapas, «{lastStage.stage?.name}» terminó con <strong>{okFromStages}</strong> prendas OK para ingresar
              {stageDefects > 0 && <> y hubo <strong>{stageDefects}</strong> con falla en el recorrido</>}.
              {totals.approved > okFromStages && (
                <>
                  {' '}Precargué {totals.approved} como aprobadas: pasá {totals.approved - okFromStages} a «Segunda» o «Descarte» en el talle y acabado donde están las fallas (revisalas antes de confirmar).
                </>
              )}
            </div>
          )}
          <div className="overflow-x-auto" data-tour="op-ingresos-tabla">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted uppercase">
                  <th className="px-2 py-2 text-left">Variante</th>
                  <th className="px-2 py-2 text-right">Pendiente</th>
                  <th className="px-2 py-2 text-right">Aprobadas</th>
                  <th className="px-2 py-2 text-right">Segunda</th>
                  <th className="px-2 py-2 text-right">Descarte</th>
                  <th className="px-2 py-2 text-left">Motivo</th>
                </tr>
              </thead>
              <tbody>
                {o.lines.filter((l) => pendingFor(l.variantItemId) > 0).map((l) => (
                  <tr key={l.id} className="border-b border-border last:border-0">
                    <td className="px-2 py-1.5">{sku(l.variantItemId)}</td>
                    <td className="num px-2 py-1.5 text-right text-muted">{pendingFor(l.variantItemId)}</td>
                    {(['approved', 'second', 'scrap'] as const).map((k) => (
                      <td key={k} className="px-2 py-1.5 text-right">
                        <Input
                          className="num ml-auto w-20 text-right"
                          inputMode="numeric"
                          aria-label={`${k} ${sku(l.variantItemId)}`}
                          disabled={k === 'second' && !o.secondsWarehouseId}
                          value={rows[l.variantItemId]?.[k] ?? ''}
                          onChange={(e) => set(l.variantItemId, k, e.target.value)}
                        />
                      </td>
                    ))}
                    <td className="px-2 py-1.5">
                      <Select aria-label="Motivo" value={rows[l.variantItemId]?.reason ?? ''} onChange={(e) => set(l.variantItemId, 'reason', e.target.value)}>
                        <option value="">—</option>
                        {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="num mt-2 text-sm">
            Total: <strong>{totals.approved}</strong> aprobadas · {totals.second} segunda · {totals.scrap} descarte
          </p>
          <p className="mt-1 text-xs text-muted">
            Precargado con lo pendiente de cada variante. Solo las aprobadas ingresan a producto terminado. {dispatchId ? 'Al confirmar se consume del depósito del taller el material que indica la ficha para estas prendas.' : ''}
          </p>
          <div className="mt-3 flex gap-2">
            <Button data-tour="op-ingresos-confirmar" disabled={!lines.length} loading={output.isPending} onClick={() => output.mutate({ dispatchId: dispatchId || null, lines })}>Confirmar ingreso</Button>
            <Button variant="secondary" onClick={() => setCreating(false)}>Cancelar</Button>
          </div>
        </Card>
      )}
      {!o.outputs.length && !creating && <p className="text-sm text-muted">Todavía no ingresaron prendas terminadas.</p>}
    </div>
  );
}

function CostsTab({ o }: { o: Detail }) {
  return (
    <Card className="overflow-x-auto" tour="op-costos-tabla">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
            <th className="px-3 py-2 text-left">Cálculo</th>
            <th className="px-3 py-2 text-right">Materiales</th>
            <th className="px-3 py-2 text-right">Corte</th>
            <th className="px-3 py-2 text-right">Mano de obra</th>
            <th className="px-3 py-2 text-right">Talleres</th>
            <th className="px-3 py-2 text-right">Indirectos</th>
            <th className="px-3 py-2 text-right">Total</th>
            <th className="px-3 py-2 text-right">Unidades</th>
            <th className="px-3 py-2 text-right">Costo unitario</th>
          </tr>
        </thead>
        <tbody>
          {o.costs.map((c) => (
            <tr key={c.id} className="border-b border-border last:border-0">
              <td className="px-3 py-2">{COST_KIND[c.kind] ?? c.kind}<span className="block text-xs text-muted">{fmtDateTime(c.computedAt)}</span></td>
              <td className="num px-3 py-2 text-right">{fmtMoney(c.materials)}</td>
              <td className="num px-3 py-2 text-right">{fmtMoney(c.cutting)}</td>
              <td className="num px-3 py-2 text-right">{fmtMoney(c.labor)}</td>
              <td className="num px-3 py-2 text-right">{fmtMoney(c.workshop)}</td>
              <td className="num px-3 py-2 text-right">{fmtMoney(c.overhead)}</td>
              <td className="num px-3 py-2 text-right font-medium">{fmtMoney(c.total)}</td>
              <td className="num px-3 py-2 text-right">{fmtQty(c.goodUnits)}</td>
              <td className="num px-3 py-2 text-right font-medium">{fmtMoney(c.unitCost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="p-3 text-xs text-muted">
        El estimado usa la ficha al liberar: insumos y servicios a costo promedio (o último costo) + corte + mano de obra propia (minutos de la ficha) + indirectos.
        El real suma lo efectivamente consumido, el corte y la mano de obra propia de todas las prendas ingresadas, el precio del taller por prenda aprobada o de
        segunda que devolvió (en lugar de la línea de confección de taller de la ficha) y los indirectos, y lo reparte sobre las unidades buenas (las falladas
        cargan el costo). No es un resultado contable.
      </p>
    </Card>
  );
}
