"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors, closestCorners, DragStartEvent, DragEndEvent,
} from "@dnd-kit/core";
import { useDroppable, useDraggable } from "@dnd-kit/core";
import toast from "react-hot-toast";
import { Plus, Star, X, ChevronLeft, ChevronRight, FileSpreadsheet } from "lucide-react";
import { PageHeader, Modal } from "@/components/ui";
import ProspectForm, { ProspectFormValues } from "@/components/ProspectForm";
import ProspectCard, { ProspectCardData } from "@/components/ProspectCard";
import Fireworks from "@/components/Fireworks";
import { useFetch, useTick, useCatalogs } from "@/lib/hooks";
import { pipelineStages, stageLabels, stageColors, sourceLabels, formatCurrency, formatDate, lossReasonOptions } from "@/lib/labels";
import { toQueryString } from "@/lib/queryString";
import { Stage } from "@prisma/client";
import { hoursSince, alertLabel } from "@/lib/alert";
import { exportToExcel } from "@/lib/export";

const kanbanStages: Stage[] = ["SIN_CONTACTAR", "INFORMES", "VISITA", "NEGOCIACION", "APARTADO", "GANADO", "PERDIDO"];
const FAVORITES_ID = "FAVORITOS";

const sourceOptions = [
  { value: "DIRECTO", label: "Venta directa" },
  { value: "ASESOR_EXTERNO", label: "Asesor externo" },
  { value: "COMUNIDAD", label: "Comunidad / Alianza" },
  { value: "REFERIDO", label: "Referido" },
  { value: "CAMPANA", label: "Campaña de marketing" },
];

type PipelineFilters = {
  project?: string;
  tag?: string;
  advisor?: string;
  company?: string;
  vendedor?: string;
  source?: string;
  from?: string;
  to?: string;
};

function DroppableColumn({ id, collapsed, children }: { id: string; collapsed?: boolean; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`${collapsed ? "w-[100px] flex-shrink-0" : "flex-1 min-w-[280px]"} rounded-xl2 p-2 transition-all ${isOver ? "bg-calume-navy/5" : ""}`}
    >
      {children}
    </div>
  );
}

const COLLAPSE_STORAGE_KEY = "pipeline-collapsed-columns";

function DraggableCard({ prospect, onFavoriteToggle }: { prospect: ProspectCardData; onFavoriteToggle: (id: string, next: boolean) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: prospect.id });
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, opacity: isDragging ? 0.4 : 1, zIndex: isDragging ? 10 : "auto" }
    : undefined;
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} className="mb-2 cursor-grab active:cursor-grabbing">
      <ProspectCard prospect={prospect} onFavoriteToggle={onFavoriteToggle} />
    </div>
  );
}

export default function PipelinePage() {
  const router = useRouter();
  const { data: session } = useSession();
  const showFavoritesColumn = !!(session?.user as any)?.showFavoritesColumn;
  const [filters, setFilters] = useState<PipelineFilters>({});
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const stored = localStorage.getItem(COLLAPSE_STORAGE_KEY);
      if (stored) setCollapsed(JSON.parse(stored));
    } catch {
      // ignore malformed storage
    }
  }, []);

  function toggleCollapse(id: string) {
    setCollapsed((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }

  const qs = toQueryString(filters as any);
  const { data, loading, reload } = useFetch<{ prospects: ProspectCardData[] }>(`/api/prospects${qs}`);
  const { projects, tags, advisors, companies, users } = useCatalogs();
  useTick();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [localOverride, setLocalOverride] = useState<Record<string, Stage>>({});
  const [showCreate, setShowCreate] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const [showLossReason, setShowLossReason] = useState(false);
  const [pendingLossId, setPendingLossId] = useState<string | null>(null);
  const [lossReason, setLossReason] = useState("");
  const [lossReasonOther, setLossReasonOther] = useState("");
  const [showUnitPrompt, setShowUnitPrompt] = useState(false);
  const [pendingUnitId, setPendingUnitId] = useState<string | null>(null);
  const [unitValue, setUnitValue] = useState("");
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportPeriod, setExportPeriod] = useState<"7" | "30" | "180" | "365" | "todo" | "personalizado">("todo");
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const hasFilters = !!(filters.project || filters.tag || filters.advisor || filters.company || filters.vendedor || filters.source || filters.from || filters.to);

  async function handleCreate(values: ProspectFormValues) {
    const res = await fetch("/api/prospects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...values,
        budget: values.budget || null,
        estimatedValue: values.estimatedValue || null,
      }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error);
    }
    const { prospect } = await res.json();
    toast.success("Prospecto creado");
    setShowCreate(false);
    reload();
    router.push(`/prospectos/${prospect.id}`);
  }

  const prospects = (data?.prospects || []).map((p) => (localOverride[p.id] ? { ...p, stage: localOverride[p.id] } : p)) as (ProspectCardData & { stage: Stage; stageEnteredAt: string; estimatedValue: number | null })[];

  const grouped = useMemo(() => {
    const map: Record<string, typeof prospects> = {};
    for (const s of kanbanStages) map[s] = [];
    for (const p of prospects) {
      (map[(p as any).stage] ||= []).push(p);
    }
    return map;
  }, [prospects]);

  const favoriteItems = useMemo(() => prospects.filter((p) => (p as any).isFavorite), [prospects]);

  function handleDragStart(e: DragStartEvent) {
    setActiveId(e.active.id as string);
  }

  async function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over) return;
    const prospectId = active.id as string;
    const current = prospects.find((p) => p.id === prospectId);
    if (!current) return;

    if (over.id === FAVORITES_ID) {
      if ((current as any).isFavorite) return;
      const res = await fetch(`/api/prospects/${prospectId}/favorite`, { method: "POST" });
      if (!res.ok) toast.error("No se pudo agregar a favoritos");
      else toast.success("Agregado a favoritos");
      reload();
      return;
    }

    const newStage = over.id as Stage;
    if ((current as any).stage === newStage) return;

    if (newStage === "PERDIDO") {
      setPendingLossId(prospectId);
      setLossReason("");
      setLossReasonOther("");
      setShowLossReason(true);
      return;
    }

    if (newStage === "APARTADO" && !(current as any).unitInterest?.trim()) {
      setPendingUnitId(prospectId);
      setUnitValue("");
      setShowUnitPrompt(true);
      return;
    }

    setLocalOverride((o) => ({ ...o, [prospectId]: newStage }));
    const res = await fetch(`/api/prospects/${prospectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: newStage }),
    });
    if (!res.ok) {
      toast.error("No se pudo mover el prospecto");
      reload();
      return;
    }
    toast.success(`Movido a ${stageLabels[newStage]}`);
    if (newStage === "GANADO") setCelebrate(true);
    reload();
  }

  async function confirmLoss() {
    if (!pendingLossId || !lossReason) return;
    const reason = lossReason === "Otro" ? lossReasonOther.trim() : lossReason;
    setLocalOverride((o) => ({ ...o, [pendingLossId]: "PERDIDO" }));
    const res = await fetch(`/api/prospects/${pendingLossId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: "PERDIDO", lossReason: reason }),
    });
    if (!res.ok) toast.error("No se pudo mover el prospecto");
    else toast.success("Prospecto movido a Perdido");
    setShowLossReason(false);
    setPendingLossId(null);
    reload();
  }

  async function confirmUnit() {
    if (!pendingUnitId || !unitValue.trim()) return;
    setLocalOverride((o) => ({ ...o, [pendingUnitId]: "APARTADO" }));
    const res = await fetch(`/api/prospects/${pendingUnitId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: "APARTADO", unitInterest: unitValue.trim() }),
    });
    if (!res.ok) toast.error("No se pudo mover el prospecto");
    else toast.success("Prospecto movido a Apartado");
    setShowUnitPrompt(false);
    setPendingUnitId(null);
    setUnitValue("");
    reload();
  }

  const activeProspect = prospects.find((p) => p.id === activeId);

  const exportPeriodLabels: Record<typeof exportPeriod, string> = {
    "7": "Última semana",
    "30": "Último mes",
    "180": "Últimos 6 meses",
    "365": "Últimos 12 meses",
    todo: "Todo el historial",
    personalizado: "Rango personalizado",
  };

  function getExportRange(): { start: Date | null; end: Date } {
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    if (exportPeriod === "personalizado") {
      if (!exportFrom || !exportTo) return { start: null, end };
      const s = new Date(exportFrom);
      s.setHours(0, 0, 0, 0);
      const e = new Date(exportTo);
      e.setHours(23, 59, 59, 999);
      return { start: s, end: e };
    }
    if (exportPeriod === "todo") return { start: null, end };
    const days = parseInt(exportPeriod, 10);
    const start = new Date();
    start.setDate(start.getDate() - days);
    start.setHours(0, 0, 0, 0);
    return { start, end };
  }

  function handleExportExcel() {
    const { start, end } = getExportRange();
    const filtered = prospects.filter((p: any) => {
      const entered = new Date(p.entryDate).getTime();
      return (!start || entered >= start.getTime()) && entered <= end.getTime();
    });
    const rows = filtered.map((p: any) => ({
      Nombre: p.name,
      Etapa: stageLabels[p.stage as Stage],
      Proyecto: p.project?.name || "",
      "Vendedor asignado": p.assignedUser?.name || "Sin asignar",
      "Asesor externo": p.advisor?.name || "",
      Inmobiliaria: p.company?.commercialName || p.advisor?.company?.commercialName || "",
      Fuente: sourceLabels[p.sourceType as keyof typeof sourceLabels] || p.sourceType,
      Teléfono: p.phone || "",
      Correo: p.email || "",
      Presupuesto: p.budget ?? "",
      "Valor estimado": p.estimatedValue ?? "",
      "Próxima acción": p.nextAction || "",
      "Fecha próximo seguimiento": p.nextActionDate ? formatDate(p.nextActionDate) : "",
      "Fecha de ingreso": formatDate(p.entryDate),
      Semáforo: p.alertStatus ? alertLabel(p.alertStatus) : "",
      "Motivo de pérdida": p.lossReason || "",
      Tags: (p.tags || []).map((t: any) => t.tag.name).join(", "),
    }));
    exportToExcel("calume-pipeline", [{ name: "Pipeline", rows }]);
    setShowExportModal(false);
  }

  return (
    <div className="flex flex-col h-full">
      <Fireworks active={celebrate} onDone={() => setCelebrate(false)} />
      <PageHeader
        title="Pipeline de ventas"
        subtitle="Arrastra las tarjetas para mover a los prospectos entre etapas"
        actions={
          <div className="flex items-center gap-2">
            <button className="btn-secondary" onClick={() => setShowExportModal(true)}>
              <FileSpreadsheet size={15} /> Exportar Excel
            </button>
            <button className="btn-gold" onClick={() => setShowCreate(true)}>
              <Plus size={16} /> Nuevo prospecto
            </button>
          </div>
        }
      />
      <div className="px-4 sm:px-6 pt-4">
        <div className="flex flex-wrap items-end gap-3 bg-white border border-gray-200 rounded-xl2 p-3">
          <div>
            <label className="label">Proyecto</label>
            <select className="input" value={filters.project || ""} onChange={(e) => setFilters((f) => ({ ...f, project: e.target.value || undefined }))}>
              <option value="">Todos</option>
              {projects.map((p: any) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Tag</label>
            <select className="input" value={filters.tag || ""} onChange={(e) => setFilters((f) => ({ ...f, tag: e.target.value || undefined }))}>
              <option value="">Todos</option>
              {tags.map((t: any) => (
                <option key={t.id} value={t.id}>#{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Asesor externo</label>
            <select className="input" value={filters.advisor || ""} onChange={(e) => setFilters((f) => ({ ...f, advisor: e.target.value || undefined }))}>
              <option value="">Todos</option>
              {advisors.map((a: any) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Inmobiliaria</label>
            <select className="input" value={filters.company || ""} onChange={(e) => setFilters((f) => ({ ...f, company: e.target.value || undefined }))}>
              <option value="">Todas</option>
              {companies.map((c: any) => (
                <option key={c.id} value={c.id}>{c.commercialName}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Asignado a</label>
            <select className="input" value={filters.vendedor || ""} onChange={(e) => setFilters((f) => ({ ...f, vendedor: e.target.value || undefined }))}>
              <option value="">Todos</option>
              {users.map((u: any) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Fuente</label>
            <select className="input" value={filters.source || ""} onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value || undefined }))}>
              <option value="">Todas</option>
              {sourceOptions.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Entró desde</label>
            <input
              type="date"
              className="input"
              value={filters.from || ""}
              onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value || undefined }))}
            />
          </div>
          <div>
            <label className="label">Entró hasta</label>
            <input
              type="date"
              className="input"
              value={filters.to || ""}
              onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value || undefined }))}
            />
          </div>
          {hasFilters && (
            <button className="btn-secondary text-xs" onClick={() => setFilters({})}>
              <X size={14} /> Limpiar filtros
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-x-auto p-4 sm:p-6">
        {loading && <p className="text-sm text-gray-500">Cargando pipeline...</p>}
        {!loading && (
          <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
            <div className="flex gap-3 min-h-[70vh]">
              {showFavoritesColumn && (
              <DroppableColumn id={FAVORITES_ID} collapsed={collapsed[FAVORITES_ID]}>
                {collapsed[FAVORITES_ID] ? (
                  <button
                    onClick={() => toggleCollapse(FAVORITES_ID)}
                    className="w-full h-full min-h-[70vh] bg-white rounded-xl2 border border-gray-200 flex flex-col items-center gap-2 pt-4 hover:bg-gray-50"
                    title="Expandir Favoritos"
                  >
                    <ChevronRight size={32} className="text-gray-400" />
                    <Star size={32} className="fill-calume-gold text-calume-gold" />
                    <span className="text-2xl font-medium bg-gray-100 rounded-full px-2 py-0.5">{favoriteItems.length}</span>
                    <span className="text-2xl text-calume-gold font-semibold [writing-mode:vertical-rl] rotate-180 mt-1">
                      Favoritos
                    </span>
                  </button>
                ) : (
                  <>
                    <div className="bg-white rounded-xl2 border border-gray-200 p-3 mb-2 sticky top-0 z-10">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold flex items-center gap-1.5 text-calume-gold">
                          <Star size={14} className="fill-calume-gold" /> Favoritos
                        </h3>
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-medium bg-gray-100 rounded-full px-2 py-0.5">{favoriteItems.length}</span>
                          <button
                            onClick={() => toggleCollapse(FAVORITES_ID)}
                            className="text-gray-400 hover:text-gray-600"
                            title="Colapsar columna"
                          >
                            <ChevronLeft size={14} />
                          </button>
                        </div>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-1">No es una etapa: solo un acceso rápido</div>
                    </div>
                    <div className="min-h-[100px]">
                      {favoriteItems.map((p: any) => (
                        <div key={p.id} className="mb-2">
                          <ProspectCard prospect={p} onFavoriteToggle={reload} />
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </DroppableColumn>
              )}
              {kanbanStages.map((stage) => {
                const items = grouped[stage] || [];
                const totalValue = items.reduce((s, p: any) => s + (p.estimatedValue || p.budget || 0), 0);
                const avgHours =
                  items.length > 0
                    ? items.reduce((s, p: any) => s + hoursSince(p.stageEnteredAt || p.updatedAt), 0) / items.length
                    : 0;
                const alertCount = items.filter((p: any) => p.alertStatus === "yellow" || p.alertStatus === "red").length;

                return (
                  <DroppableColumn key={stage} id={stage} collapsed={collapsed[stage]}>
                    {collapsed[stage] ? (
                      <button
                        onClick={() => toggleCollapse(stage)}
                        className="w-full h-full min-h-[70vh] bg-white rounded-xl2 border border-gray-200 flex flex-col items-center gap-2 pt-4 hover:bg-gray-50"
                        title={`Expandir ${stageLabels[stage]}`}
                      >
                        <ChevronRight size={32} className="text-gray-400" />
                        <span className="text-2xl font-medium bg-gray-100 rounded-full px-2 py-0.5">{items.length}</span>
                        {alertCount > 0 && stage !== "GANADO" && stage !== "PERDIDO" && (
                          <span className="text-2xl text-alert-red font-medium">⚠</span>
                        )}
                        <span
                          className="text-2xl font-semibold [writing-mode:vertical-rl] rotate-180 mt-1"
                          style={{ color: stageColors[stage] }}
                        >
                          {stageLabels[stage]}
                        </span>
                      </button>
                    ) : (
                      <>
                        <div className="bg-white rounded-xl2 border border-gray-200 p-3 mb-2 sticky top-0 z-10">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-semibold" style={{ color: stageColors[stage] }}>
                              {stageLabels[stage]}
                            </h3>
                            <div className="flex items-center gap-1">
                              <span className="text-xs font-medium bg-gray-100 rounded-full px-2 py-0.5">{items.length}</span>
                              <button
                                onClick={() => toggleCollapse(stage)}
                                className="text-gray-400 hover:text-gray-600"
                                title="Colapsar columna"
                              >
                                <ChevronLeft size={14} />
                              </button>
                            </div>
                          </div>
                          <div className="text-xs text-gray-500 mt-1">{formatCurrency(totalValue)} potencial</div>
                          <div className="text-[11px] text-gray-400">
                            {stage !== "GANADO" && stage !== "PERDIDO" && `~${Math.round(avgHours / 24)}d promedio en etapa`}
                          </div>
                          {alertCount > 0 && stage !== "GANADO" && stage !== "PERDIDO" && (
                            <div className="text-[11px] text-alert-red font-medium mt-1">⚠ {alertCount} sin seguimiento</div>
                          )}
                        </div>
                        <div className="min-h-[100px]">
                          {items.map((p: any) => (
                            <DraggableCard key={p.id} prospect={p} onFavoriteToggle={reload} />
                          ))}
                        </div>
                      </>
                    )}
                  </DroppableColumn>
                );
              })}
            </div>
            <DragOverlay>
              {activeProspect ? <ProspectCard prospect={activeProspect} onFavoriteToggle={() => {}} /> : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Nuevo prospecto" wide>
        <ProspectForm onSubmit={handleCreate} submitLabel="Crear prospecto" />
      </Modal>

      <Modal open={showLossReason} onClose={() => setShowLossReason(false)} title="Motivo de pérdida">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">Indica por qué se perdió este prospecto.</p>
          <select className="input" value={lossReason} onChange={(e) => setLossReason(e.target.value)}>
            <option value="">Selecciona un motivo...</option>
            {lossReasonOptions.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          {lossReason === "Otro" && (
            <textarea
              className="input"
              rows={2}
              value={lossReasonOther}
              onChange={(e) => setLossReasonOther(e.target.value)}
              placeholder="Especifica el motivo..."
            />
          )}
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setShowLossReason(false)}>Cancelar</button>
            <button
              className="btn-danger"
              disabled={!lossReason || (lossReason === "Otro" && !lossReasonOther.trim())}
              onClick={confirmLoss}
            >
              Confirmar pérdida
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showUnitPrompt} onClose={() => setShowUnitPrompt(false)} title="Unidad apartada">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">Este prospecto no tiene una unidad asignada. Indica qué unidad está apartando antes de continuar.</p>
          <input
            className="input"
            value={unitValue}
            onChange={(e) => setUnitValue(e.target.value)}
            placeholder="Ej. Depa 302, torre B"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setShowUnitPrompt(false)}>Cancelar</button>
            <button className="btn-gold" disabled={!unitValue.trim()} onClick={confirmUnit}>
              Confirmar apartado
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showExportModal} onClose={() => setShowExportModal(false)} title="Exportar Excel">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">¿Qué periodo quieres exportar? Se filtra por fecha de ingreso del prospecto.</p>
          <div>
            <label className="label">Periodo</label>
            <select className="input" value={exportPeriod} onChange={(e) => setExportPeriod(e.target.value as typeof exportPeriod)}>
              <option value="7">Última semana</option>
              <option value="30">Último mes</option>
              <option value="180">Últimos 6 meses</option>
              <option value="365">Últimos 12 meses</option>
              <option value="todo">Todo el historial</option>
              <option value="personalizado">Personalizado</option>
            </select>
          </div>
          {exportPeriod === "personalizado" && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Desde</label>
                <input type="date" className="input" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} />
              </div>
              <div>
                <label className="label">Hasta</label>
                <input type="date" className="input" value={exportTo} onChange={(e) => setExportTo(e.target.value)} />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setShowExportModal(false)}>Cancelar</button>
            <button
              className="btn-gold"
              disabled={exportPeriod === "personalizado" && (!exportFrom || !exportTo)}
              onClick={handleExportExcel}
            >
              <FileSpreadsheet size={15} /> Exportar {exportPeriodLabels[exportPeriod].toLowerCase()}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
