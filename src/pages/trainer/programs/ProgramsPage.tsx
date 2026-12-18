import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Copy, X } from "lucide-react";
import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import Modal from "../../../components/ui/Modal";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import Chip from "../../../components/ui/Chip";
import { listClients, type ClientRow } from "../../../services/clients";
import {
  listPrograms,
  listMesocycles,
  listWeeks,
  updateWeekStartDate,
  markWeekReviewed,
  weekHasSessions,
  deleteWeek,
  createProgram,
  updateProgramName,
  setAllowMultipleSessionsPerDay,
  setStrictOrder,
  updateMesocycle,
  addMesocycle,
  removeMesocycle,
  duplicateMesocycle,
  deleteProgram,
  extendProgramWeeks,
  syncWeekBlocks,
  METHOD_LABEL,
  type ProgramRow,
  type ProgramMethod,
  type MesocycleRow,
  type WeekRow,
} from "../../../services/programs";
import Loading from "../../../components/ui/Loading";
import { cloneProgram } from "../../../services/sessions";
import SearchSelect from "../../../components/ui/SearchSelect";
import EmptyState from "../../../components/ui/EmptyState";
import PlanHandoffPicker from "../../../components/PlanHandoffPicker";
import MethodTheoryCard from "../../../components/MethodTheoryCard";
import { applyHandoff, startQueuedNow, reopenPlan, closePlan, type Handoff } from "../../../services/programHandoff";
import { getActiveProgramForClient } from "../../../services/training";

const PHASE_COLOR: Record<string, string> = {
  accumulation: "#2E8B6E",
  transformation: "#D98E04",
  realization: "#C2412D",
};
const BLOCK_COLORS = ["#3B4F8F", "#4F6BB8", "#6C86D1", "#8AA0DE", "#A9BCEA", "#C6D2F0"];

export default function ProgramsPage() {
  const { profile, actingTrainerId } = useAuth();
  const { notify, flashSaved } = useToast();

  const [clients, setClients] = useState<ClientRow[]>([]);
  // "?cliente=<id>" (desde Novedades: "terminó su plan"): abre con ese alumno elegido.
  const [searchParams] = useSearchParams();
  const [clientId, setClientId] = useState(searchParams.get("cliente") ?? "");
  const [programs, setPrograms] = useState<ProgramRow[]>([]);
  const [programId, setProgramId] = useState("");
  const [mesos, setMesos] = useState<MesocycleRow[]>([]);
  const [weeks, setWeeks] = useState<WeekRow[]>([]);
  const [selMeso, setSelMeso] = useState(0);
  const [blockActionBusy, setBlockActionBusy] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProgramRow | null>(null);

  useEffect(() => {
    listClients().then(setClients).catch((e) => notify(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // El plan que el alumno tiene en curso (part4s: los planes nuevos pueden quedar en espera).
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState(false);

  const loadPrograms = async (cId: string, keep?: string) => {
    const [ps, cur] = await Promise.all([listPrograms(cId), getActiveProgramForClient(cId).catch(() => null)]);
    setPrograms(ps);
    setCurrentId(cur?.id ?? null);
    setProgramId(keep && ps.some((p) => p.id === keep) ? keep : cur?.id ?? ps[0]?.id ?? "");
  };

  const planAction = async (fn: () => Promise<void>, msg: string) => {
    setPlanBusy(true);
    try {
      await fn();
      await loadPrograms(clientId, programId);
      notify(msg);
    } catch (e: any) {
      notify(e.message);
    }
    setPlanBusy(false);
  };

  useEffect(() => {
    if (clientId) loadPrograms(clientId);
    else {
      setPrograms([]);
      setProgramId("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const loadProgramDetail = async (pId: string) => {
    setLoading(true);
    try {
      const [m, w] = await Promise.all([listMesocycles(pId), listWeeks(pId)]);
      setMesos(m);
      setWeeks(w);
      setSelMeso(0);
    } catch (e: any) {
      notify(e.message);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (programId) loadProgramDetail(programId);
    else {
      setMesos([]);
      setWeeks([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programId]);

  const program = programs.find((p) => p.id === programId) ?? null;
  const meso = mesos[selMeso];
  const assignedWeeks = mesos.reduce((t, m) => t + (m.duration_weeks ?? 0), 0);
  // El Constructor lee la tabla real de semanas, no la suma de bloques — si alguna vez
  // acortaste un bloque, esa tabla puede tener más semanas de las que los bloques
  // reclaman hoy (a propósito: nunca se borran solas). Mostramos esa cantidad real acá
  // también, para que las dos pantallas coincidan siempre.
  const realWeeksTotal = Math.max(assignedWeeks, weeks.length);
  const unclaimedWeeks = realWeeksTotal - assignedWeeks;

  const weekSeries = useMemo(() => buildWeekSeries(mesos, realWeeksTotal), [mesos, realWeeksTotal]);

  const patchMeso = async (field: keyof MesocycleRow, value: any) => {
    if (!meso) return;
    if (field === "duration_weeks") value = Math.max(1, value);
    setMesos((ms) => ms.map((m, i) => (i === selMeso ? { ...m, [field]: value } : m)));
    try {
      await updateMesocycle(meso.id, { [field]: value });
      flashSaved();
      if (field === "duration_weeks") {
        const newTotal = mesos.reduce((t, m, i) => t + (i === selMeso ? value : m.duration_weeks ?? 0), 0);
        await extendProgramWeeks(programId, newTotal);
        await syncWeekBlocks(programId);
        await loadProgramDetail(programId);
      }
    } catch (e: any) {
      notify(e.message);
    }
  };

  if (!profile) return null;

  return (
    <div className="page">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, marginBottom: 20 }}>
        <div>
          <h1 style={{ marginBottom: 4 }}>Planificación</h1>
          <p className="note">Elige un cliente para ver o crear su programa.</p>
        </div>
        {clientId && (
          <button className="btn" onClick={() => setShowNew(true)}>
            <Plus size={16} /> Nuevo programa
          </button>
        )}
      </div>

      <div style={{ marginBottom: 20, maxWidth: 320 }}>
        <label className="field-label">Cliente</label>
        <SearchSelect className="input" value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">Selecciona un cliente</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.full_name}</option>
          ))}
        </SearchSelect>
      </div>

      {clientId && programs.length === 0 && !loading && (
        <EmptyState title="Este alumno todavía no tiene un plan">
          El plan organiza su entrenamiento por semanas y bloques. Créalo con el botón "Nuevo programa" de arriba (o aplicando
          una plantilla), y después arma la rutina de cada día en el Constructor.
        </EmptyState>
      )}

      {programs.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 16 }}>
          {programs.map((p) => (
            <span
              key={p.id}
              className="chip"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                border: "1px solid var(--line)",
                background: p.id === programId ? "var(--pri)" : "#fff",
                color: p.id === programId ? "#fff" : "var(--muted)",
                paddingRight: 6,
              }}
            >
              <button onClick={() => setProgramId(p.id)} style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", font: "inherit" }}>
                {p.name}
                {p.id === currentId ? " · en curso" : p.status === "completed" ? " · cerrado" : p.status === "active" && p.queued ? " · en espera" : ""}
              </button>
              <button
                aria-label={`Eliminar ${p.name}`}
                onClick={() => setDeleteTarget(p)}
                style={{ border: 0, background: "none", color: "inherit", opacity: 0.75, cursor: "pointer", display: "inline-flex" }}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {program && program.status !== "archived" && (() => {
        const clientFirst = clients.find((c) => c.id === clientId)?.full_name.split(" ")[0] ?? "El alumno";
        const current = programs.find((p) => p.id === currentId) ?? null;
        const newerActives = programs.filter((p) => p.status === "active" && p.created_at > program.created_at);
        let box: { text: string; actions: { label: string; run: () => void }[] } | null = null;
        if (program.status === "completed") {
          box = {
            text: `Este plan está cerrado: ${clientFirst} ya no lo ve en su app. Su historial se conserva.`,
            actions: [{ label: "Volver a abrirlo", run: () => planAction(() => reopenPlan(program.id), "Plan abierto de nuevo.") }],
          };
        } else if (program.id !== currentId && program.queued) {
          box = {
            text: `En espera: ${clientFirst} empieza este plan cuando termine «${current?.name ?? "su plan actual"}».`,
            actions: [{ label: "Empezar ya", run: () => planAction(() => startQueuedNow(program), `Listo: ${clientFirst} ya entrena con «${program.name}».`) }],
          };
        } else if (program.id !== currentId && program.status === "active" && current) {
          box = {
            text: `${clientFirst} ve «${current.name}» en su app; este plan sigue abierto, pero no lo ve.`,
            actions: [
              ...(newerActives.length
                ? [{
                    label: "Que primero termine este",
                    run: () =>
                      planAction(async () => {
                        for (const p of newerActives) await applyHandoff(p.id, clientId, "queue");
                      }, `Listo: ${clientFirst} sigue con «${program.name}» y después pasa al nuevo.`),
                  }]
                : []),
              { label: "Cerrar este plan", run: () => planAction(() => closePlan(program.id), "Plan cerrado.") },
            ],
          };
        } else if (program.id === currentId) {
          const waiting = programs.find((p) => p.status === "active" && p.queued && p.id !== program.id && p.created_at > program.created_at);
          if (waiting) box = { text: `Plan en curso. Cuando lo termine, ${clientFirst} sigue con «${waiting.name}» (en espera).`, actions: [] };
        }
        if (!box) return null;
        return (
          <div className="billing-banner warn" style={{ marginBottom: 14 }}>
            <span style={{ flex: 1 }}>{box.text}</span>
            {box.actions.map((a) => (
              <button key={a.label} className="btn ghost" style={{ padding: "4px 10px", fontSize: 12.5, flex: "none" }} disabled={planBusy} onClick={a.run}>
                {a.label}
              </button>
            ))}
          </div>
        );
      })()}

      {program && (
        <>
          <div className="panel" style={{ marginBottom: 18 }}>
            <div className="hd">
              <h3>Datos del programa</h3>
              <button
                className="btn ghost"
                disabled={savingTemplate}
                onClick={async () => {
                  setSavingTemplate(true);
                  try {
                    await cloneProgram({
                      sourceProgram: program,
                      organizationId: profile.organization_id!,
                      trainerId: (actingTrainerId ?? profile.id),
                      name: `${program.name} (plantilla)`,
                      targetClientId: null,
                    });
                    notify(`Guardado como plantilla. Búscalo en "Plantillas" para usarlo con otro cliente.`);
                  } catch (e: any) {
                    notify(e.message);
                  }
                  setSavingTemplate(false);
                }}
              >
                {savingTemplate ? "Guardando…" : "Guardar como plantilla"}
              </button>
            </div>
            <div className="bd">
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 14, marginBottom: 14 }}>
                <div>
                  <label className="field-label">Nombre del programa</label>
                  <input
                    className="input"
                    value={program.name}
                    onChange={(e) => setPrograms((ps) => ps.map((p) => (p.id === program.id ? { ...p, name: e.target.value } : p)))}
                    onBlur={async (e) => {
                      if (!e.target.value.trim()) return;
                      await updateProgramName(program.id, e.target.value.trim());
                      flashSaved();
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">Cliente</label>
                  <div className="input" style={{ background: "var(--bg)", color: "var(--muted)" }}>
                    {clients.find((c) => c.id === clientId)?.full_name ?? ""}
                  </div>
                </div>
              </div>
              <label className="field-label">Duración total: {realWeeksTotal} semana{realWeeksTotal === 1 ? "" : "s"}</label>
              <p className="note" style={{ marginBottom: unclaimedWeeks > 0 ? 6 : 14 }}>
                Es la suma de los bloques de abajo — crece sola a medida que añades bloques o alargas uno existente. Si acortas un bloque, las semanas ya creadas no se borran (podrían tener rutinas armadas en el Constructor).
              </p>
              {unclaimedWeeks > 0 && (
                <UnclaimedWeeksPanel
                  weeks={weeks.filter((w) => w.week_number > assignedWeeks)}
                  onChanged={() => loadProgramDetail(programId)}
                />
              )}
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={program.allow_multiple_sessions_per_day}
                  onChange={async (e) => {
                    const allow = e.target.checked;
                    setPrograms((ps) => ps.map((p) => (p.id === program.id ? { ...p, allow_multiple_sessions_per_day: allow } : p)));
                    await setAllowMultipleSessionsPerDay(program.id, allow);
                    flashSaved();
                  }}
                />
                <span>Permitir más de una rutina por día (ej. doble turno)</span>
              </label>
              <p className="note" style={{ marginBottom: 14 }}>Por defecto, el cliente solo puede completar una rutina por día en este programa.</p>

              <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <input
                  type="checkbox"
                  checked={program.strict_order !== false}
                  onChange={async (e) => {
                    const strict = e.target.checked;
                    setPrograms((ps) => ps.map((p) => (p.id === program.id ? { ...p, strict_order: strict } : p)));
                    try {
                      await setStrictOrder(program.id, strict);
                      flashSaved();
                    } catch (err: any) {
                      alert(err.message);
                    }
                  }}
                />
                <span>Rutinas en orden: el alumno no puede saltarse ninguna</span>
              </label>
              <p className="note" style={{ marginBottom: 14 }}>
                Solo puede empezar la siguiente en el orden en que las armaste. Si no va a hacer una, márcala como saltada en «Entrenar con
                cliente».
              </p>

              <label className="field-label">Fecha de inicio real (opcional)</label>
              <input
                type="date"
                className="input"
                style={{ maxWidth: 180, marginBottom: 8 }}
                value={weeks[0]?.start_date ?? ""}
                onChange={async (e) => {
                  const date = e.target.value || null;
                  if (!weeks[0]) return;
                  await updateWeekStartDate(weeks[0].id, date);
                  setWeeks((ws) => ws.map((w, i) => (i === 0 ? { ...w, start_date: date } : w)));
                  flashSaved();
                }}
              />
              <p className="note">
                Con esto fijado, el panel de Inicio puede mostrarte qué rutina le toca a cada cliente hoy. Las demás semanas se calculan solas a partir de esta fecha — no hace falta ponerla en cada una.
              </p>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 18 }}>
            <div className="hd">
              <h3>Método de periodización</h3>
              <Chip tone="pri">{METHOD_LABEL[program.method]}</Chip>
            </div>
            <div className="bd">
              <MethodTheoryCard key={program.method} method={program.method} />
              <p className="note" style={{ marginBottom: 14 }}>
                El método se eligió al crear este programa y no se puede cambiar después, porque las fases o bloques
                dependen de él. Si necesitas otro método, crea un programa nuevo.
              </p>

              {loading ? (
                <Loading />
              ) : (
                <>
                  <div style={{ display: "flex", height: 64, borderRadius: 8, overflow: "hidden", gap: 3 }}>
                    {mesos.map((m, i) => (
                      <button
                        key={m.id}
                        onClick={() => setSelMeso(i)}
                        style={{
                          flex: m.duration_weeks || 1,
                          border: 0,
                          color: "#fff",
                          textAlign: "left",
                          padding: "8px 10px",
                          cursor: "pointer",
                          opacity: i === selMeso ? 1 : 0.65,
                          background:
                            program.method === "atr" ? PHASE_COLOR[m.phase] ?? "#1E3FA8" : BLOCK_COLORS[i % BLOCK_COLORS.length],
                        }}
                      >
                        <b style={{ display: "block", fontFamily: "'Barlow Condensed',sans-serif", fontSize: 20 }}>
                          {program.method === "atr" ? m.phase[0].toUpperCase() : m.name}
                        </b>
                        <span style={{ fontSize: 12 }}>Duración: {m.duration_weeks ?? 0} semana{(m.duration_weeks ?? 0) === 1 ? "" : "s"}</span>
                      </button>
                    ))}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: `repeat(${weekSeries.length || 1},minmax(0,1fr))`, gap: 6, marginTop: 14 }}>
                    {weekSeries.map((w) => (
                      <div key={w.n} style={{ textAlign: "center" }} title={w.segIndex === -1 ? "Esta semana ya existe (de un bloque que se acortó antes) pero ningún bloque actual la reclama. Alarga un bloque para asignarla." : undefined}>
                        {w.segIndex === -1 ? (
                          <div style={{ height: 60, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                            <div style={{ width: 8, height: 10, borderRadius: 2, background: "var(--line)" }} />
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 3, height: 60, alignItems: "flex-end", justifyContent: "center" }}>
                            <div title={`Volumen ${w.vol}%`} style={{ width: 8, height: `${w.vol * 0.6}px`, background: "#9FB0E6", borderRadius: 2 }} />
                            <div
                              title={`Intensidad ${w.int}%`}
                              style={{
                                width: 8,
                                height: `${w.int * 0.6}px`,
                                borderRadius: 2,
                                background: program.method === "atr" ? PHASE_COLOR[mesos[w.segIndex]?.phase] ?? "#1E3FA8" : BLOCK_COLORS[w.segIndex % BLOCK_COLORS.length],
                              }}
                            />
                          </div>
                        )}
                        <div className="note" style={{ marginTop: 4, fontSize: 11 }}>S{w.n}</div>
                      </div>
                    ))}
                  </div>

                  <p className="note" style={{ marginTop: 10 }}>
                    {assignedWeeks} semana{assignedWeeks === 1 ? "" : "s"} en total.
                  </p>

                  {program.method !== "atr" && (
                    <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                      <button
                        className="btn ghost"
                        disabled={blockActionBusy}
                        onClick={async () => {
                          setBlockActionBusy(true);
                          try {
                            const macro = mesos[0];
                            const defaultDuration = 2;
                            const created = await addMesocycle(program.id, macro.macrocycle_id, mesos.length, defaultDuration);
                            await extendProgramWeeks(program.id, assignedWeeks + defaultDuration);
                            await syncWeekBlocks(program.id);
                            setMesos((ms) => [...ms, created]);
                            setSelMeso(mesos.length);
                            notify("Bloque añadido. Complétalo abajo.");
                          } catch (e: any) {
                            notify(e.message);
                          }
                          setBlockActionBusy(false);
                        }}
                      >
                        <Plus size={14} /> Añadir bloque
                      </button>
                      <button
                        className="btn ghost"
                        style={{ color: "var(--bad)" }}
                        disabled={mesos.length <= 1 || blockActionBusy}
                        onClick={async () => {
                          if (mesos.length <= 1) return;
                          setBlockActionBusy(true);
                          try {
                            await removeMesocycle(program.id, meso.id);
                            const rest = mesos.filter((_, i) => i !== selMeso);
                            setMesos(rest);
                            setSelMeso(Math.max(0, selMeso - 1));
                            notify("Bloque eliminado");
                          } catch (e: any) {
                            notify(e.message);
                          }
                          setBlockActionBusy(false);
                        }}
                      >
                        Eliminar este bloque
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {meso && (
            <div className="panel">
              <div className="hd">
                <h3>{program.method === "atr" ? `${meso.phase[0].toUpperCase()}: ${meso.name}` : meso.name}</h3>
                {program.method !== "atr" && (
                  <button
                    className="btn ghost"
                    disabled={blockActionBusy}
                    onClick={async () => {
                      setBlockActionBusy(true);
                      try {
                        const created = await duplicateMesocycle(program.id, meso, mesos.length);
                        await extendProgramWeeks(program.id, assignedWeeks + (created.duration_weeks ?? 0));
                        await syncWeekBlocks(program.id);
                        setMesos((ms) => [...ms, created]);
                        notify("Bloque duplicado. Ajusta lo que cambie.");
                      } catch (e: any) {
                        notify(e.message);
                      }
                      setBlockActionBusy(false);
                    }}
                  >
                    <Copy size={14} /> Duplicar bloque
                  </button>
                )}
              </div>
              <div className="bd">
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 14, marginBottom: 14 }}>
                  <div>
                    <label className="field-label">{program.method === "atr" ? "Duración de la fase (semanas)" : "Duración (semanas)"}</label>
                    <DurationInput
                      key={meso.id}
                      value={meso.duration_weeks ?? 1}
                      onCommit={(v) => patchMeso("duration_weeks", v)}
                    />
                  </div>
                  <div>
                    <label className="field-label">Objetivo</label>
                    <input className="input" value={meso.objective ?? ""} onChange={(e) => patchMeso("objective", e.target.value)} />
                  </div>
                  {program.method === "atr" && (
                    <div>
                      <label className="field-label">Frecuencia (días/semana)</label>
                      <input className="input" style={{ maxWidth: 100 }} inputMode="numeric" value={meso.frequency ?? ""} onChange={(e) => patchMeso("frequency", Number(e.target.value.replace(/\D/g, "")) || null)} />
                    </div>
                  )}
                  <div>
                    <label className="field-label">Volumen</label>
                    <input className="input" value={meso.volume_focus ?? ""} onChange={(e) => patchMeso("volume_focus", e.target.value)} />
                  </div>
                  <div>
                    <label className="field-label">Intensidad</label>
                    <input className="input" value={meso.intensity_focus ?? ""} onChange={(e) => patchMeso("intensity_focus", e.target.value)} />
                  </div>
                </div>
                <label className="field-label">Criterio de progresión</label>
                <textarea
                  className="input"
                  style={{ minHeight: 70 }}
                  value={meso.progression_criteria ?? ""}
                  onChange={(e) => patchMeso("progression_criteria", e.target.value)}
                  placeholder={program.method === "atr" ? undefined : "Ej. +2,5 kg por semana mientras se mantenga el RIR objetivo."}
                />
              </div>
            </div>
          )}
        </>
      )}

      {showNew && (
        <NewProgramModal
          organizationId={profile.organization_id!}
          trainerId={(actingTrainerId ?? profile.id)}
          clientId={clientId}
          onClose={() => setShowNew(false)}
          onCreated={async (p) => {
            setShowNew(false);
            await loadPrograms(clientId, p.id);
            notify(`Programa "${p.name}" creado.`);
          }}
        />
      )}

      {deleteTarget && (
        <ConfirmModal
          title="Eliminar programa"
          message={`¿Eliminar "${deleteTarget.name}"? Se borran también sus fases o bloques y, si ya armaste rutinas para alguna de sus semanas en el Constructor, se pierden con él. Esta acción no se puede deshacer.`}
          confirmLabel="Eliminar programa"
          danger
          onClose={() => setDeleteTarget(null)}
          onConfirm={async () => {
            await deleteProgram(deleteTarget.id);
            const rest = programs.filter((p) => p.id !== deleteTarget.id);
            setPrograms(rest);
            if (programId === deleteTarget.id) setProgramId(rest[0]?.id ?? "");
            setDeleteTarget(null);
            notify(`Programa "${deleteTarget.name}" eliminado.`);
          }}
        />
      )}
    </div>
  );
}

function NewProgramModal({
  organizationId,
  trainerId,
  clientId,
  onClose,
  onCreated,
}: {
  organizationId: string;
  trainerId: string;
  clientId: string;
  onClose: () => void;
  onCreated: (p: ProgramRow) => void;
}) {
  const [name, setName] = useState("");
  const [method, setMethod] = useState<ProgramMethod>("atr");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [handoff, setHandoff] = useState<Handoff>("queue");
  const [needsHandoff, setNeedsHandoff] = useState(false);
  const [handoffReady, setHandoffReady] = useState(false);

  const submit = async () => {
    if (!name.trim()) {
      setError("Escribe un nombre para poder crear el programa.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const p = await createProgram({
        organizationId,
        trainerId,
        clientId,
        name: name.trim(),
        method,
      });
      if (needsHandoff) await applyHandoff(p.id, clientId, handoff);
      onCreated(p);
    } catch (e: any) {
      setError(e.message ?? "No pudimos crear el programa.");
    }
    setSaving(false);
  };

  return (
    <Modal title="Nuevo programa" onClose={onClose}>
      <label className="field-label">Nombre del programa</label>
      <input className="input" style={{ marginBottom: 12 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Fuerza máxima, bloque 1" autoFocus />

      <label className="field-label">Método de periodización</label>
      <select className="input" style={{ marginBottom: 12 }} value={method} onChange={(e) => setMethod(e.target.value as ProgramMethod)}>
        {Object.entries(METHOD_LABEL).map(([k, l]) => (
          <option key={k} value={k}>{l}</option>
        ))}
      </select>
      <MethodTheoryCard key={method} method={method} />
      <p className="note" style={{ marginBottom: 18 }}>
        El método no se podrá cambiar después de crear el programa. La duración no se pide ahora — va a ser la suma de los bloques que armes después, dentro del programa.
      </p>

      <PlanHandoffPicker clientId={clientId} value={handoff} onChange={setHandoff} onInfo={(i) => { setNeedsHandoff(!!i); setHandoffReady(true); }} />

      {error && <p className="error-text" style={{ marginBottom: 12 }}>{error}</p>}
      <button className="btn" onClick={submit} disabled={saving || !handoffReady}>
        {saving ? "Creando…" : "Crear programa"}
      </button>
    </Modal>
  );
}

function UnclaimedWeeksPanel({ weeks, onChanged }: { weeks: WeekRow[]; onChanged: () => void }) {
  const { notify } = useToast();
  const [hasContent, setHasContent] = useState<Record<string, boolean>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [showReviewed, setShowReviewed] = useState(false);

  useEffect(() => {
    setLoaded(false);
    Promise.all(weeks.map(async (w) => [w.id, await weekHasSessions(w.id)] as const))
      .then((entries) => setHasContent(Object.fromEntries(entries)))
      .catch((e: any) => notify(e.message))
      .finally(() => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weeks.map((w) => w.id).join(",")]);

  const pending = weeks.filter((w) => !w.reviewed);
  const reviewed = weeks.filter((w) => w.reviewed);

  const run = async (weekId: string, action: () => Promise<void>) => {
    setBusy(weekId);
    try {
      await action();
      onChanged();
    } catch (e: any) {
      notify(e.message);
    }
    setBusy(null);
  };

  if (!loaded) return <p className="note" style={{ marginBottom: 14 }}>Revisando semanas sin reclamar…</p>;

  return (
    <div className="panel" style={{ marginBottom: 14, borderLeft: pending.length > 0 ? "4px solid var(--warn)" : "4px solid var(--line)" }}>
      <div className="bd">
        {pending.length > 0 && (
          <p className="note" style={{ marginBottom: 10 }}>
            {pending.length} semana{pending.length === 1 ? "" : "s"} ya existe{pending.length === 1 ? "" : "n"} (de un bloque que acortaste antes) pero ningún bloque actual {pending.length === 1 ? "la reclama" : "las reclama"} — aparecen en gris en el gráfico de abajo.
          </p>
        )}
        {pending.filter((w) => !hasContent[w.id]).length > 1 && (
          <button
            className="btn ghost"
            style={{ marginBottom: 10, padding: "6px 12px", fontSize: 13, color: "var(--bad)", borderColor: "var(--bad)" }}
            disabled={busy !== null}
            onClick={async () => {
              const empty = pending.filter((w) => !hasContent[w.id]);
              if (!window.confirm(`¿Borrar las ${empty.length} semanas vacías que sobran? Las que tienen rutinas armadas no se tocan.`)) return;
              setBusy("all");
              try {
                // De la última a la primera, para no dejar huecos en la numeración.
                for (const w of [...empty].sort((a, b) => b.week_number - a.week_number)) {
                  if (await weekHasSessions(w.id)) continue;
                  await deleteWeek(w.id);
                }
                notify(`Listo: se borraron las semanas vacías que sobraban.`);
                onChanged();
              } catch (e: any) {
                notify(e.message);
              }
              setBusy(null);
            }}
          >
            {busy === "all" ? "Borrando…" : `Borrar las ${pending.filter((w) => !hasContent[w.id]).length} semanas vacías`}
          </button>
        )}
        {pending.map((w) => (
          <div key={w.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <span>
              Semana {w.week_number}{" "}
              <span className="note">{hasContent[w.id] ? "— tiene rutinas armadas" : "— vacía"}</span>
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              {!hasContent[w.id] && (
                <button
                  className="btn ghost"
                  style={{ padding: "4px 10px", fontSize: 12.5, color: "var(--bad)" }}
                  disabled={busy === w.id}
                  onClick={() => run(w.id, () => deleteWeek(w.id))}
                >
                  Eliminar
                </button>
              )}
              <button
                className="btn ghost"
                style={{ padding: "4px 10px", fontSize: 12.5 }}
                disabled={busy === w.id}
                onClick={() => run(w.id, () => markWeekReviewed(w.id, true))}
              >
                Marcar revisada (OK)
              </button>
            </div>
          </div>
        ))}
        {reviewed.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <button className="btn ghost" style={{ padding: "4px 10px", fontSize: 12.5 }} onClick={() => setShowReviewed((s) => !s)}>
              {showReviewed ? "Ocultar" : "Ver"} {reviewed.length} ya revisada{reviewed.length === 1 ? "" : "s"}
            </button>
            {showReviewed && (
              <div style={{ marginTop: 8 }}>
                {reviewed.map((w) => (
                  <div key={w.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                    <span>Semana {w.week_number}</span>
                    <button
                      className="btn ghost"
                      style={{ padding: "4px 10px", fontSize: 12.5 }}
                      disabled={busy === w.id}
                      onClick={() => run(w.id, () => markWeekReviewed(w.id, false))}
                    >
                      Editar (volver a mostrar el aviso)
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function buildWeekSeries(segments: MesocycleRow[], realTotal?: number) {
  const assigned = segments.reduce((t, s) => t + (s.duration_weeks ?? 0), 0);
  const total = Math.max(assigned, realTotal ?? 0);
  const out: { n: number; segIndex: number; vol: number; int: number }[] = [];
  let wn = 0;
  segments.forEach((seg, si) => {
    const span = Math.max(0, seg.duration_weeks ?? 0);
    for (let i = 0; i < span; i++) {
      wn++;
      const progress = total > 1 ? (wn - 1) / (total - 1) : 0;
      out.push({ n: wn, segIndex: si, vol: Math.round(85 - progress * 50), int: Math.round(55 + progress * 40) });
    }
  });
  // Semanas que ya existen en la tabla real pero ningún bloque actual reclama (de un
  // acortamiento anterior) — se muestran igual, sin color de bloque, para que el total
  // de columnas coincida con lo que ves en el Constructor.
  while (wn < total) {
    wn++;
    out.push({ n: wn, segIndex: -1, vol: 0, int: 0 });
  }
  return out;
}

/**
 * Duración de un bloque, en semanas. Guarda al salir del campo o con Enter
 * (no con cada tecla: un "44" por error creaba 44 semanas al instante), entre
 * 1 y 52, y si son más de 12 pide confirmación antes de crearlas.
 */
function DurationInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.min(52, Math.max(1, Number(draft.replace(/\D/g, "")) || 0));
    if (!n || n === value) {
      setDraft(String(value));
      return;
    }
    if (n > 12 && n > value && !window.confirm(`¿Este bloque dura ${n} semanas? Se van a crear las semanas que falten.`)) {
      setDraft(String(value));
      return;
    }
    setDraft(String(n));
    onCommit(n);
  };
  return (
    <input
      className="input"
      style={{ maxWidth: 100 }}
      inputMode="numeric"
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 2))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      aria-label="Duración en semanas"
    />
  );
}
