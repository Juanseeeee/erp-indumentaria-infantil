'use client';

import { use, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '@/lib/format';
import { useCan, useMasterData } from '@/lib/session';
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { PdfActions } from '@/components/pdf-actions';

interface MaterialLine {
  materialItemId: string | null;
  byGarmentColor: boolean;
  colorMap: Record<string, string>;
  qtyPerUnit: string;
  sizeQty: Record<string, string>;
  wastePct: string;
  notes: string | null;
}
interface Version {
  id: string;
  versionNo: number;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  stageIds: string[];
  instructions: string | null;
  laborMinutes: string | null;
  cutCost: string | null;
  stageInstructions: Record<string, string> | null;
  activatedAt: string | null;
  materials: MaterialLine[];
}
interface SheetResponse {
  product: { id: string; code: string; name: string; sizeScaleId: string };
  sheet: { versions: Version[] } | null;
  items: { id: string; sku: string; name: string }[];
  colorIds: string[];
  sizeIds: string[];
  estimate: {
    missingCostItemIds: string[];
    perUnit: { laborMinutes: string | null; laborCostPerMinute: string; labor: string; cutting: string; workshopRates: { workshopId: string; workshop: string; price: string }[]; commissionPct: string; priceList: string | null } | null;
    variants: { itemId: string; sku: string; materials: string | null; total: string | null; listPrice?: string | null; commission?: string | null; totalWithCommission?: string | null; margin?: string | null; error: string | null }[];
  } | null;
}

const empty = (): MaterialLine => ({ materialItemId: null, byGarmentColor: false, colorMap: {}, qtyPerUnit: '', sizeQty: {}, wastePct: '0', notes: null });

export default function TechSheetPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = use(params);
  const qc = useQueryClient();
  const can = useCan();
  const { data: md } = useMasterData();
  const { data, isLoading, error } = useQuery({ queryKey: ['tech-sheet', productId], queryFn: () => api.get<SheetResponse>(`/production/tech-sheets/${productId}`) });
  const config = useQuery({ queryKey: ['production-config'], queryFn: () => api.get<{ stages: { id: string; name: string }[] }>('/production/config') });
  const materials = useQuery({
    queryKey: ['materials', 'all-for-sheet'],
    queryFn: () => api.get<{ rows: { itemId: string; item: { sku: string; name: string } }[] }>('/materials?pageSize=200'),
  });
  const [editing, setEditing] = useState(false);
  const [lines, setLines] = useState<MaterialLine[]>([]);
  const [stageIds, setStageIds] = useState<string[]>([]);
  const [instructions, setInstructions] = useState('');
  const [laborMinutes, setLaborMinutes] = useState('');
  const [cutCost, setCutCost] = useState('');
  const [stageTexts, setStageTexts] = useState<Record<string, string>>({});
  const versions = data?.sheet?.versions ?? [];
  const draft = versions.find((v) => v.status === 'DRAFT');
  const active = versions.find((v) => v.status === 'ACTIVE');

  useEffect(() => {
    const base = draft ?? active;
    if (base && !editing) {
      setLines(base.materials.map((m) => ({ ...m, sizeQty: Object.fromEntries(Object.entries(m.sizeQty ?? {}).map(([k, v]) => [k, String(v)])) })));
      setStageIds(base.stageIds);
      setInstructions(base.instructions ?? '');
      setLaborMinutes(base.laborMinutes ? String(Number(base.laborMinutes)) : '');
      setCutCost(base.cutCost ? String(Number(base.cutCost)) : '');
      setStageTexts(base.stageInstructions ?? {});
    }
  }, [draft, active, editing]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['tech-sheet', productId] });
  const save = useMutation({
    mutationFn: () => api.put(`/production/tech-sheets/${productId}/draft`, { stageIds, instructions, laborMinutes: laborMinutes || null, cutCost: cutCost || null, stageInstructions: stageTexts, materials: lines }),
    onSuccess: () => { toast.success('Borrador guardado.'); setEditing(false); refresh(); },
    onError: (e) => toast.error(e instanceof ApiError && e.details?.fields ? e.details.fields.map((f) => `${f.path}: ${f.message}`).join(' · ') : e.message),
  });
  const activate = useMutation({
    mutationFn: () => api.post<{ versionNo: number }>(`/production/tech-sheets/${productId}/activate`),
    onSuccess: (r) => { toast.success(`Versión ${r.versionNo} activa. Las órdenes ya liberadas conservan su versión.`); refresh(); },
    onError: (e) => toast.error(e.message),
  });

  if (isLoading || !md) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const editable = can('techsheets.edit') && editing;
  const sizes = md.sizeScales.find((s) => s.id === data.product.sizeScaleId)?.sizes.filter((s) => data.sizeIds.includes(s.id)) ?? [];
  const colors = md.colors.filter((c) => data.colorIds.includes(c.id));
  const matName = (id: string | null) =>
    materials.data?.rows.find((m) => m.itemId === id)?.item.name ?? data.items.find((i) => i.id === id)?.name ?? '—';
  const update = (i: number, patch: Partial<MaterialLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const shown = editing ? lines : (draft ?? active)?.materials ?? [];
  const stageName = (id: string) => config.data?.stages.find((s) => s.id === id)?.name ?? '?';

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={`Ficha técnica · ${data.product.name}`}
        description={active ? `Versión vigente: v${active.versionNo} (activa desde ${fmtDateTime(active.activatedAt)})${draft ? ` · hay un borrador v${draft.versionNo}` : ''}` : 'Sin versión activa: no se pueden liberar órdenes de este modelo.'}
        actions={
          !editing && (
            <>
              {active && <PdfActions size="md" path={`/production/tech-sheets/${productId}/instructivo.pdf`} title={`Instructivo ${data.product.name}`} tour="ficha-instructivo-pdf" />}
              {can('techsheets.edit') && (<>
              <Button data-tour="ficha-editar" variant="secondary" onClick={() => setEditing(true)}>{draft ? 'Editar borrador' : active ? 'Nueva versión' : 'Cargar ficha'}</Button>
              {draft && <Button data-tour="ficha-activar" loading={activate.isPending} onClick={() => activate.mutate()}>Activar v{draft.versionNo}</Button>}
              </>)}
            </>
          )
        }
      />
      {versions.length > 0 && (
        <div data-tour="ficha-versiones" className="mb-4 flex flex-wrap gap-2 text-xs">
          {versions.map((v) => (
            <Badge key={v.id} tone={v.status === 'ACTIVE' ? 'success' : v.status === 'DRAFT' ? 'warning' : 'neutral'}>
              v{v.versionNo} · {v.status === 'ACTIVE' ? 'vigente' : v.status === 'DRAFT' ? 'borrador' : 'archivada'}
            </Badge>
          ))}
        </div>
      )}

      <Card className="mb-4 overflow-x-auto" tour="ficha-materiales">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2/60 text-xs text-muted uppercase">
              <th className="px-3 py-2 text-left">Material</th>
              <th className="px-3 py-2 text-right">Consumo base</th>
              {sizes.map((s) => <th key={s.id} className="px-2 py-2 text-right">{s.code}</th>)}
              <th className="px-3 py-2 text-right">Merma %</th>
              {editable && <th />}
            </tr>
          </thead>
          <tbody>
            {shown.map((l, i) => (
              <tr key={i} className="border-b border-border align-top last:border-0">
                <td className="px-3 py-2">
                  {editable ? (
                    <div className="flex flex-col gap-2">
                      <Select aria-label="Tipo" value={l.byGarmentColor ? 'color' : 'fixed'} onChange={(e) => update(i, { byGarmentColor: e.target.value === 'color' })}>
                        <option value="fixed">Material fijo</option>
                        <option value="color">Según el acabado (liso / estampado)</option>
                      </Select>
                      {l.byGarmentColor ? (
                        colors.map((c) => (
                          <label key={c.id} className="flex items-center gap-2 text-xs">
                            <span className="w-20 shrink-0">{c.name}</span>
                            <Select aria-label={`Material para ${c.name}`} value={l.colorMap[c.id] ?? ''} onChange={(e) => update(i, { colorMap: { ...l.colorMap, [c.id]: e.target.value } })}>
                              <option value="">Elegí…</option>
                              {materials.data?.rows.map((m) => <option key={m.itemId} value={m.itemId}>{m.item.name}</option>)}
                            </Select>
                          </label>
                        ))
                      ) : (
                        <Select aria-label="Material" value={l.materialItemId ?? ''} onChange={(e) => update(i, { materialItemId: e.target.value || null })}>
                          <option value="">Elegí…</option>
                          {materials.data?.rows.map((m) => <option key={m.itemId} value={m.itemId}>{m.item.name}</option>)}
                        </Select>
                      )}
                    </div>
                  ) : l.byGarmentColor ? (
                    <>
                      <span className="font-medium">Según acabado</span>
                      <ul className="text-xs text-muted">{colors.map((c) => <li key={c.id}>{c.name}: {matName(l.colorMap[c.id] ?? null)}</li>)}</ul>
                    </>
                  ) : (
                    matName(l.materialItemId)
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {editable ? (
                    <Input className="num ml-auto w-20 text-right" aria-label="Consumo base" value={l.qtyPerUnit} onChange={(e) => update(i, { qtyPerUnit: e.target.value.replace(',', '.') })} />
                  ) : (
                    <span className="num">{fmtQty(l.qtyPerUnit)}</span>
                  )}
                </td>
                {sizes.map((s) => (
                  <td key={s.id} className="px-2 py-2 text-right">
                    {editable ? (
                      <Input
                        className="num ml-auto w-16 text-right"
                        aria-label={`Consumo talle ${s.code}`}
                        placeholder={l.qtyPerUnit}
                        value={l.sizeQty[s.id] ?? ''}
                        onChange={(e) => {
                          const v = e.target.value.replace(',', '.');
                          const next = { ...l.sizeQty };
                          if (v) next[s.id] = v;
                          else delete next[s.id];
                          update(i, { sizeQty: next });
                        }}
                      />
                    ) : (
                      <span className={`num ${l.sizeQty[s.id] ? '' : 'text-muted'}`}>{fmtQty(l.sizeQty[s.id] ?? l.qtyPerUnit)}</span>
                    )}
                  </td>
                ))}
                <td className="px-3 py-2 text-right">
                  {editable ? (
                    <Input className="num ml-auto w-16 text-right" aria-label="Merma" value={l.wastePct} onChange={(e) => update(i, { wastePct: e.target.value.replace(',', '.') })} />
                  ) : (
                    <span className="num">{fmtQty(l.wastePct)}</span>
                  )}
                </td>
                {editable && (
                  <td className="px-2 py-2">
                    <button aria-label="Quitar" className="text-muted hover:text-danger" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="p-6 text-center text-sm text-muted">La ficha todavía no tiene materiales.</p>}
        {editable && (
          <div className="border-t border-border p-3">
            <Button data-tour="ficha-agregar-material" size="sm" variant="secondary" onClick={() => setLines((ls) => [...ls, empty()])}><Plus className="size-4" /> Agregar material</Button>
            <span className="ml-3 text-xs text-muted">Consumo por prenda en la unidad de stock del material. Los casilleros por talle vacíos usan el consumo base.</span>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4" tour="ficha-etapas">
          <h2 className="mb-2 font-medium">Recorrido de etapas</h2>
          {editable ? (
            <>
              <ol className="mb-2 flex flex-col gap-1">
                {stageIds.map((sid, i) => (
                  <li key={sid} className="flex items-center justify-between rounded border border-border px-2 py-1 text-sm">
                    {i + 1}. {stageName(sid)}
                    <span className="flex gap-1">
                      <button aria-label="Subir" disabled={!i} onClick={() => setStageIds((s) => { const n = [...s]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; return n; })}><ArrowUp className="size-4" /></button>
                      <button aria-label="Bajar" disabled={i === stageIds.length - 1} onClick={() => setStageIds((s) => { const n = [...s]; [n[i + 1], n[i]] = [n[i]!, n[i + 1]!]; return n; })}><ArrowDown className="size-4" /></button>
                      <button aria-label="Quitar" onClick={() => setStageIds((s) => s.filter((x) => x !== sid))}><Trash2 className="size-4" /></button>
                    </span>
                  </li>
                ))}
              </ol>
              <Select aria-label="Agregar etapa" value="" onChange={(e) => e.target.value && setStageIds((s) => [...s, e.target.value])}>
                <option value="">Agregar etapa…</option>
                {config.data?.stages.filter((s) => !stageIds.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </>
          ) : (
            <p className="text-sm">{stageIds.length ? stageIds.map(stageName).join(' → ') : 'Todas las etapas activas.'}</p>
          )}
        </Card>
        <Card className="p-4" tour="ficha-mano-de-obra">
          <h2 className="mb-2 font-medium">Mano de obra y corte</h2>
          {editable ? (
            <div className="flex flex-wrap gap-3">
              <Field label="Minutos de mano de obra por prenda" htmlFor="lmin" hint="Confección en el taller propio.">
                <Input id="lmin" className="num w-36 text-right" inputMode="decimal" value={laborMinutes} onChange={(e) => setLaborMinutes(e.target.value.replace(',', '.'))} />
              </Field>
              <Field label="Costo de corte por prenda ($)" htmlFor="cut">
                <Input id="cut" className="num w-36 text-right" inputMode="decimal" value={cutCost} onChange={(e) => setCutCost(e.target.value.replace(',', '.'))} />
              </Field>
            </div>
          ) : (
            <p className="text-sm">
              {laborMinutes ? `${laborMinutes} min de mano de obra por prenda` : 'Sin minutos de mano de obra'} · {cutCost ? `corte ${fmtMoney(cutCost)} por prenda` : 'sin costo de corte'}
            </p>
          )}
          <p className="mt-2 text-xs text-muted">El $ por minuto se configura en Configuración de producción → Costos.</p>
        </Card>
        <Card className="p-4" tour="ficha-instrucciones">
          <h2 className="mb-2 font-medium">Instrucciones</h2>
          {editable ? <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={5} /> : <p className="text-sm whitespace-pre-wrap text-muted">{instructions || '—'}</p>}
        </Card>
      </div>

      <Card className="mt-4 p-4" tour="ficha-instructivos">
        <h2 className="font-medium">Instructivo de cada etapa</h2>
        <p className="mb-3 text-sm text-muted">
          Cómo se hace la prenda en cada etapa, para que el equipo lo pueda consultar sin la encargada. Se descarga en PDF desde esta ficha o desde cada orden de producción (completo o por etapa).
        </p>
        <div className="flex flex-col gap-3">
          {(stageIds.length ? stageIds : (config.data?.stages ?? []).map((s) => s.id)).map((sid, i) => (
            <div key={sid}>
              <p className="mb-1 text-sm font-medium">{i + 1}. {stageName(sid)}</p>
              {editable ? (
                <Textarea
                  aria-label={`Instructivo de ${stageName(sid)}`}
                  rows={4}
                  placeholder="Ej.: tizar a hilo, cortar de a 20 capas, separar por talle y acabado; controlar medidas con el molde base…"
                  value={stageTexts[sid] ?? ''}
                  onChange={(e) => setStageTexts((t) => ({ ...t, [sid]: e.target.value }))}
                />
              ) : (
                <p className={`text-sm whitespace-pre-wrap ${stageTexts[sid] ? '' : 'text-muted'}`}>{stageTexts[sid] || 'Sin instructivo cargado.'}</p>
              )}
            </div>
          ))}
        </div>
      </Card>

      {editing && (
        <div className="mt-4 flex gap-2">
          <Button data-tour="ficha-guardar" loading={save.isPending} onClick={() => save.mutate()}>Guardar borrador</Button>
          <Button variant="secondary" onClick={() => setEditing(false)}>Descartar cambios</Button>
        </div>
      )}

      {data.estimate && can('costs.view') && (
        <Card className="mt-6 overflow-x-auto" tour="ficha-costo">
          <h2 className="border-b border-border px-4 py-3 font-medium">Costo estimado por prenda (versión vigente)</h2>
          {data.estimate.perUnit && (
            <div className="border-b border-border px-4 py-3 text-sm">
              <p>
                Por prenda, además de los materiales: <strong>corte {fmtMoney(data.estimate.perUnit.cutting)}</strong> y{' '}
                <strong>mano de obra propia {fmtMoney(data.estimate.perUnit.labor)}</strong>
                {data.estimate.perUnit.laborMinutes ? ` (${data.estimate.perUnit.laborMinutes} min × ${fmtMoney(data.estimate.perUnit.laborCostPerMinute)})` : ''}.
              </p>
              <p className="mt-1 text-muted" data-tour="ficha-comision">
                Comisión del vendedor: <strong>{data.estimate.perUnit.commissionPct} %</strong> sobre el precio neto
                {data.estimate.perUnit.priceList ? ` de la lista «${data.estimate.perUnit.priceList}»` : ' (no hay lista mayorista activa)'}. Se suma al costo para ver cuánto queda de margen.
              </p>
              {data.estimate.perUnit.workshopRates.length > 0 && (
                <p className="mt-1 text-muted">
                  Si se cose en un taller, en lugar de la mano de obra propia va su tarifa:{' '}
                  {data.estimate.perUnit.workshopRates.map((r) => `${r.workshop} ${fmtMoney(r.price)}`).join(' · ')}.
                </p>
              )}
            </div>
          )}
          {data.estimate.missingCostItemIds.length > 0 && (
            <p className="px-4 pt-3 text-xs text-warning">Hay materiales sin costo cargado: el estimado está incompleto.</p>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted uppercase">
                <th className="px-4 py-2 text-left">Variante</th>
                <th className="px-4 py-2 text-right">Materiales</th>
                <th className="px-4 py-2 text-right">Total en planta</th>
                <th className="px-4 py-2 text-right">Comisión</th>
                <th className="px-4 py-2 text-right">Costo final</th>
                <th className="px-4 py-2 text-right">Precio lista</th>
                <th className="px-4 py-2 text-right">Margen</th>
              </tr>
            </thead>
            <tbody>
              {data.estimate.variants.map((v) => (
                <tr key={v.itemId} className="border-b border-border last:border-0">
                  <td className="px-4 py-2">{v.sku}</td>
                  {v.error ? (
                    <td colSpan={6} className="px-4 py-2 text-right text-danger">{v.error}</td>
                  ) : (
                    <>
                      <td className="num px-4 py-2 text-right">{fmtMoney(v.materials)}</td>
                      <td className="num px-4 py-2 text-right">{fmtMoney(v.total)}</td>
                      <td className="num px-4 py-2 text-right">{v.commission ? fmtMoney(v.commission) : '—'}</td>
                      <td className="num px-4 py-2 text-right font-medium">{fmtMoney(v.totalWithCommission ?? v.total)}</td>
                      <td className="num px-4 py-2 text-right">{v.listPrice ? fmtMoney(v.listPrice) : '—'}</td>
                      <td className={`num px-4 py-2 text-right ${v.margin?.startsWith('-') ? 'text-danger' : ''}`}>{v.margin ? fmtMoney(v.margin) : '—'}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-2 text-xs text-muted">
            Materiales a costo promedio actual. «Total en planta» = materiales + corte + mano de obra propia (sin gastos indirectos). «Costo final» = total en planta + comisión del vendedor; «Margen» = precio de lista neto − costo final. Es una estimación, no un costo contable. Sin precio en la lista no se calcula la comisión.
          </p>
        </Card>
      )}
    </div>
  );
}
