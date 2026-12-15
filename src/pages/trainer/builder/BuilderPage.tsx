import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Trash2, X, Copy, FileUp, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, MessageSquare } from "lucide-react";
import ImportRoutineModal, { applyImportedRows } from "./ImportRoutineModal";
import Modal from "../../../components/ui/Modal";
import { useToast } from "../../../contexts/ToastContext";
import { useAuth } from "../../../contexts/AuthContext";
import { listWorkoutTemplates, saveSessionAsTemplateDay, type WorkoutTemplateRow } from "../../../services/templates";
import { computeWeekStatuses, WEEK_STATUS_COLOR, WEEK_STATUS_LABEL, type WeekStatus } from "../../../services/sessions";
import { listClients, type ClientRow } from "../../../services/clients";
import { listPrograms, listWeeks, listMesocycles, createWeek, type ProgramRow, type WeekRow, type MesocycleRow } from "../../../services/programs";
import {
  listExercises,
  listCatalog,
  createExercise,
  bodyRegionOf,
  exerciseRegion,
  type ExerciseRow,
  type CatalogItem,
} from "../../../services/exercises";
import {
  listSessions,
  createSession,
  deleteSession,
  duplicateSession,
  reorderSessions,
  getAutoregulationPreview,
  type AutoregulationSuggestion,
  updateSessionName,
  updateSessionStrengthType,
  updateSessionDay,
  DAY_OF_WEEK_LABEL,
  listSessionBlocks,
  listWorkoutExercises,
  addWorkoutExercise,
  updateWorkoutExercise,
  deleteWorkoutExercise,
  groupAsSuperset,
  ungroupSuperset,
  applyStrengthSuggestion,
  copyWeek,
  listSetNotesForExercises,
  upsertSetNote,
  BLOCK_LABEL,
  BLOCK_ORDER,
  reorderSessionBlocks,
  STRENGTH_TYPES,
  HR_ZONES,
  type SessionRow,
  type SessionBlockRow,
  type WorkoutExerciseRow,
  type BlockKind,
  type StrengthType,
  listDoneSessions,
} from "../../../services/sessions";
import SearchSelect from "../../../components/ui/SearchSelect";
import { loadInputValue, parseLoadToKg, type LoadUnit } from "../../../lib/units";
import { getDefaultGymUnits, getEffectiveGymUnits, getEquipmentNames, makeUnitResolver } from "../../../services/units";
import { supabase } from "../../../lib/supabase";
import { lastPerformanceByExercise, type LastPerformance } from "../../../services/training";
import { suggestLoad, trendLabel, type LoadSuggestion } from "../../../lib/loadSuggestion";
import FixedRoutinesBuilder from "./FixedRoutinesBuilder";
import { createFixedProgram } from "../../../services/fixedRoutines";
import { paths } from "../../../routes/paths";
import ExportRoutineButton from "../../../components/ExportRoutineButton";
import WeekVolumePanel from "./WeekVolumePanel";

/** El programa archivado "Clases grupales" (Sala · Misma rutina para todos) no se edita acá. */
const notGroupArchive = (p: { name: string; status: string }) => !(p.name === "Clases grupales" && p.status === "archived");

export default function BuilderPage() {
  const navigate = useNavigate();
  const { profile: me, actingTrainerId: meActing } = useAuth();
  const { notify } = useToast();

  const [clients, setClients] = useState<ClientRow[]>([]);
  const [clientId, setClientId] = useState("");
  const [programs, setPrograms] = useState<ProgramRow[]>([]);
  const [programId, setProgramId] = useState("");
  const [weeks, setWeeks] = useState<WeekRow[]>([]);
  const [weekStatus, setWeekStatus] = useState<Record<string, WeekStatus>>({});
  const [mesos, setMesos] = useState<MesocycleRow[]>([]);
  const [creatingWeek, setCreatingWeek] = useState(false);
  const plannedWeeks = mesos.reduce((t, m) => t + (m.duration_weeks ?? 0), 0);
  const [weekId, setWeekId] = useState("");

  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [sessionId, setSessionId] = useState("");

  const [exercises, setExercises] = useState<ExerciseRow[]>([]);
  const [muscles, setMuscles] = useState<CatalogItem[]>([]);

  const selectedProgram = programs.find((p) => p.id === programId);
  const isFixed = (selectedProgram as any)?.plan_mode === "fixed";
  const [choosingMode, setChoosingMode] = useState<"fixed" | "weekly">("fixed");
  const [creatingFixed, setCreatingFixed] = useState(false);
  const reloadPrograms = async (selectId?: string) => {
    const ps = (await listPrograms(clientId)).filter(notGroupArchive);
    setPrograms(ps);
    setProgramId(selectId ?? ps[0]?.id ?? "");
  };

  const [autoRegPreview, setAutoRegPreview] = useState<AutoregulationSuggestion[] | null>(null);
  const [autoRegTarget, setAutoRegTarget] = useState<{ fromWeekId: string; toWeek: WeekRow } | null>(null);
  const [loadingAutoReg, setLoadingAutoReg] = useState(false);

  useEffect(() => {
    listClients().then(setClients).catch((e) => notify(e.message));
    listExercises().then(setExercises).catch((e) => notify(e.message));
    listCatalog("muscle_group").then(setMuscles).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!clientId) {
      setPrograms([]);
      setProgramId("");
      return;
    }
    listPrograms(clientId).then((all) => {
      const ps = all.filter(notGroupArchive);
      setPrograms(ps);
      setProgramId(ps[0]?.id ?? "");
    });
  }, [clientId]);

  useEffect(() => {
    if (!programId) {
      setWeeks([]);
      setWeekId("");
      setWeekStatus({});
      return;
    }
    Promise.all([listWeeks(programId), listMesocycles(programId)]).then(async ([ws, ms]) => {
      setWeeks(ws);
      setMesos(ms);
      setWeekId(ws[0]?.id ?? "");

      try {
        setWeekStatus(await computeWeekStatuses(ws.map((w) => w.id)));
      } catch (e: any) {
        notify(`No pudimos calcular el estado de las semanas: ${e.message}`);
      }
    });
  }, [programId]);

  const [doneSessions, setDoneSessions] = useState<Record<string, string>>({});
  // Arrastrar las rutinas de la semana para cambiarlas de lugar.
  const [dragSession, setDragSession] = useState<string | null>(null);
  const [dragOverSession, setDragOverSession] = useState<string | null>(null);
  const dropSessionOn = async (targetId: string) => {
    const from = dragSession;
    setDragSession(null);
    setDragOverSession(null);
    if (!from || from === targetId) return;
    const ids = sessions.map((x) => x.id);
    const fromIdx = ids.indexOf(from);
    const toIdx = ids.indexOf(targetId);
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, from);
    try {
      await reorderSessions(ids);
      await loadSessions(weekId);
    } catch (err: any) {
      notify(err.message ?? "No pudimos mover esta rutina.");
    }
  };

  const loadSessions = async (wId: string) => {
    const ss = await listSessions(wId);
    setSessions(ss);
    // Se mantiene la rutina abierta si sigue en la semana (al reordenar, por ejemplo).
    setSessionId((prev) => (ss.some((x) => x.id === prev) ? prev : ss[0]?.id ?? ""));
    // Rutinas que el alumno ya realizó: quedan en solo lectura.
    listDoneSessions(ss.map((x) => x.id)).then(setDoneSessions).catch(() => setDoneSessions({}));

    const result = await computeWeekStatuses([wId]).catch(() => ({ [wId]: "empty" as WeekStatus }));
    setWeekStatus((prev) => ({ ...prev, ...result }));
  };

  useEffect(() => {
    if (weekId) loadSessions(weekId);
    else {
      setSessions([]);
      setSessionId("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekId]);

  const muscleById = useMemo(() => Object.fromEntries(muscles.map((m) => [m.id, m])), [muscles]);

  return (
    <div className="page">
      <h1 style={{ marginBottom: 4 }}>Constructor de rutinas</h1>
      <p className="note" style={{ marginBottom: 20 }}>Elige cliente, programa y semana para armar las sesiones.</p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 12, marginBottom: 18 }}>
        <div>
          <label className="field-label">Cliente</label>
          <SearchSelect className="input" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">Selecciona</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.full_name}</option>
            ))}
          </SearchSelect>
        </div>
        <div>
          <label className="field-label">Programa</label>
          <SearchSelect className="input" value={programId} onChange={(e) => setProgramId(e.target.value)} disabled={!clientId}>
            <option value="">{programs.length ? "Selecciona" : "Sin programas"}</option>
            {programs.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </SearchSelect>
        </div>
      </div>

      {clientId && !programs.length && (
        <ModeChoice
          clientName={clients.find((c) => c.id === clientId)?.full_name ?? ""}
          mode={choosingMode}
          onMode={setChoosingMode}
          busy={creatingFixed}
          onStart={async () => {
            if (choosingMode === "weekly") {
              navigate(paths.trainerPrograms);
              notify("Crea su programa por semanas en Planificación; después vuelve acá para armar cada día.");
              return;
            }
            if (!me) return;
            setCreatingFixed(true);
            try {
              const id = await createFixedProgram({
                organizationId: me.organization_id!,
                trainerId: meActing ?? me.id,
                clientId,
                clientName: clients.find((c) => c.id === clientId)?.full_name ?? "",
              });
              await reloadPrograms(id);
              notify("Listo: arma el Día A y agrega los días que necesites.");
            } catch (e: any) {
              notify(e.message);
            }
            setCreatingFixed(false);
          }}
        />
      )}

      {isFixed && programId && (
        <FixedRoutinesBuilder
          programId={programId}
          clientName={clients.find((c) => c.id === clientId)?.full_name ?? ""}
          onSwitchedToWeekly={() => reloadPrograms(programId)}
          renderEditor={(session, onChanged) => (
            <SessionEditor
              key={session.id}
              sessionId={session.id}
              initialSession={session}
              exercises={exercises}
              muscles={muscles}
              muscleById={muscleById}
              onRenamed={onChanged}
              onExerciseCreated={(ex) => setExercises((xs) => [ex, ...xs])}
              fixedMode
            />
          )}
        />
      )}
      {isFixed && programId && (
        <WeekVolumePanel mode="fixed" programId={programId} exercises={exercises} muscles={muscles} />
      )}

      {!isFixed && weeks.length > 0 && (
        <>
          <p className="note" style={{ marginBottom: 4 }}>
            Planificación tiene {plannedWeeks} semana{plannedWeeks === 1 ? "" : "s"} en total
            {weeks.length > plannedWeeks ? ` — las que aparecen en gris abajo (${weeks.length - plannedWeeks}) existen pero no pertenecen a ningún bloque actual; revisalas en Planificación.` : "."}
          </p>
          <p className="note" style={{ marginBottom: 8, display: "flex", gap: 14, flexWrap: "wrap" }}>
            <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 99, background: "var(--muted)", marginRight: 5 }} />Vacía</span>
            <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 99, background: "var(--pri)", marginRight: 5 }} />Con rutinas</span>
            <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 99, background: "var(--ok)", marginRight: 5 }} />Ya en curso</span>
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10, alignItems: "center" }}>
            {weeks.map((w) => {
              const beyondPlan = w.week_number > plannedWeeks;
              const status = weekStatus[w.id] ?? "empty";
              const dotColor = WEEK_STATUS_COLOR[status];
              const dotTitle = WEEK_STATUS_LABEL[status];
              return (
                <button
                  key={w.id}
                  onClick={() => setWeekId(w.id)}
                  className="btn ghost"
                  title={dotTitle}
                  style={{
                    padding: "6px 14px",
                    fontSize: 13,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 7,
                    background: w.id === weekId ? "var(--pri)" : "transparent",
                    color: w.id === weekId ? "#fff" : beyondPlan ? "var(--muted)" : "var(--pri)",
                    borderStyle: beyondPlan ? "dashed" : "solid",
                  }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: 99, background: dotColor, flex: "none", border: w.id === weekId ? "1px solid rgba(255,255,255,.6)" : "none" }} />
                  Semana {w.week_number}
                </button>
              );
            })}
            {weeks.length < plannedWeeks && (
              <button
                className="btn ghost"
                style={{ padding: "6px 14px", fontSize: 13 }}
                disabled={creatingWeek}
                onClick={async () => {
                  setCreatingWeek(true);
                  try {
                    const created = await createWeek(programId, weeks.length + 1);
                    setWeeks((ws) => [...ws, created]);
                    setWeekId(created.id);
                    notify(`Semana ${created.week_number} creada.`);
                  } catch (e: any) {
                    notify(e.message);
                  }
                  setCreatingWeek(false);
                }}
              >
                <Plus size={14} /> {creatingWeek ? "Creando…" : "Crear semana"}
              </button>
            )}
          </div>
        </>
      )}

      {!isFixed && weekId && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 18 }}>
            {sessions.map((s, i) => (
              <span
                key={s.id}
                className={`chip session-chip${dragOverSession === s.id ? " drag-over" : ""}${dragSession === s.id ? " dragging" : ""}`}
                draggable
                title="Arrastra para cambiar de lugar"
                onDragStart={(e) => {
                  setDragSession(s.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (!dragSession) return;
                  e.preventDefault();
                  setDragOverSession(s.id);
                }}
                onDragLeave={() => setDragOverSession((x) => (x === s.id ? null : x))}
                onDrop={(e) => {
                  e.preventDefault();
                  dropSessionOn(s.id);
                }}
                onDragEnd={() => {
                  setDragSession(null);
                  setDragOverSession(null);
                }}
                style={{ background: s.id === sessionId ? "var(--pri)" : "#fff", color: s.id === sessionId ? "#fff" : "var(--muted)", border: "1px solid var(--line)", display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                {i > 0 && (
                  <button
                    aria-label={`Mover ${s.name} antes`}
                    onClick={async (e) => {
                      e.stopPropagation();
                      try {
                        const ids = sessions.map((x) => x.id);
                        [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                        await reorderSessions(ids);
                        await loadSessions(weekId);
                      } catch (err: any) {
                        notify(err.message ?? "No pudimos mover esta rutina.");
                      }
                    }}
                    style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", display: "inline-flex", opacity: 0.8 }}
                  >
                    <ChevronLeft size={13} />
                  </button>
                )}
                <button onClick={() => setSessionId(s.id)} style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", font: "inherit" }}>
                  {doneSessions[s.id] !== undefined && <span title="Ya realizada: solo lectura" aria-label="Realizada">🔒 </span>}
                  {s.name}
                  {s.day_of_week && <span style={{ opacity: 0.75 }}> · {DAY_OF_WEEK_LABEL[s.day_of_week].slice(0, 3)}</span>}
                </button>
                {i < sessions.length - 1 && (
                  <button
                    aria-label={`Mover ${s.name} después`}
                    onClick={async (e) => {
                      e.stopPropagation();
                      try {
                        const ids = sessions.map((x) => x.id);
                        [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
                        await reorderSessions(ids);
                        await loadSessions(weekId);
                      } catch (err: any) {
                        notify(err.message ?? "No pudimos mover esta rutina.");
                      }
                    }}
                    style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", display: "inline-flex", opacity: 0.8 }}
                  >
                    <ChevronRight size={13} />
                  </button>
                )}
                <button
                  aria-label={`Duplicar ${s.name}`}
                  title="Duplicar en esta misma semana"
                  onClick={async (e) => {
                    e.stopPropagation();
                    const nextOrder = Math.max(-1, ...sessions.map((x) => x.sort_order)) + 1;
                    const created = await duplicateSession(s, nextOrder);
                    await loadSessions(weekId);
                    setSessionId(created.id);
                    notify(`"${s.name}" duplicada.`);
                  }}
                  style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", display: "inline-flex" }}
                >
                  <Copy size={12} />
                </button>
                {doneSessions[s.id] === undefined && (
                  <button
                    aria-label={`Eliminar ${s.name}`}
                    onClick={async () => {
                      try {
                        await deleteSession(s.id);
                        await loadSessions(weekId);
                        notify("Rutina eliminada");
                      } catch (err: any) {
                        notify(err.message ?? "No se pudo eliminar la rutina.");
                      }
                    }}
                    style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", display: "inline-flex" }}
                  >
                    <X size={12} />
                  </button>
                )}
              </span>
            ))}
            <button
              className="btn ghost"
              style={{ padding: "5px 10px", fontSize: 13 }}
              onClick={async () => {
                const nextOrder = Math.max(-1, ...sessions.map((x) => x.sort_order)) + 1;
                const created = await createSession(weekId, `Rutina ${sessions.length + 1}`, nextOrder);
                await loadSessions(weekId);
                setSessionId(created.id);
              }}
            >
              <Plus size={14} /> Nueva rutina
            </button>
            {sessions.length > 0 && (
              <button
                className="btn ghost"
                style={{ padding: "5px 10px", fontSize: 13, marginLeft: "auto" }}
                onClick={async () => {
                  const idx = weeks.findIndex((w) => w.id === weekId);
                  const nextWeek = weeks[idx + 1];
                  if (!nextWeek) {
                    notify("Esta es la última semana del programa; no hay una siguiente para copiar.");
                    return;
                  }
                  setLoadingAutoReg(true);
                  try {
                    const preview = await getAutoregulationPreview(weekId, clientId);
                    setAutoRegPreview(preview);
                    setAutoRegTarget({ fromWeekId: weekId, toWeek: nextWeek });
                  } catch (e: any) {
                    notify(e.message);
                  }
                  setLoadingAutoReg(false);
                }}
                disabled={loadingAutoReg}
              >
                <Copy size={14} /> {loadingAutoReg ? "Calculando…" : "Copiar a la semana siguiente"}
              </button>
            )}
          </div>

          {sessionId && (
            <SessionEditor
              key={sessionId}
              sessionId={sessionId}
              initialSession={sessions.find((s) => s.id === sessionId)!}
              exercises={exercises}
              muscles={muscles}
              muscleById={muscleById}
              onRenamed={() => loadSessions(weekId)}
              onExerciseCreated={(ex) => setExercises((xs) => [ex, ...xs])}
              doneAt={doneSessions[sessionId]}
            />
          )}
          {programId && sessions.length > 0 && (
            <WeekVolumePanel mode="week" sessions={sessions} programId={programId} exercises={exercises} muscles={muscles} />
          )}
        </>
      )}

      {autoRegPreview && autoRegTarget && (
        <AutoregulationModal
          preview={autoRegPreview}
          sourceWeekLabel={weeks.find((w) => w.id === autoRegTarget.fromWeekId)?.week_number}
          targetWeekLabel={autoRegTarget.toWeek.week_number}
          onClose={() => {
            setAutoRegPreview(null);
            setAutoRegTarget(null);
          }}
          onConfirm={async (overrides) => {
            await copyWeek(programId, autoRegTarget.fromWeekId, autoRegTarget.toWeek.id, 2.5, overrides);
            notify(`Semana ${autoRegTarget.toWeek.week_number} completada, con cargas ajustadas según el rendimiento real.`);
            setWeekId(autoRegTarget.toWeek.id);
            setAutoRegPreview(null);
            setAutoRegTarget(null);
          }}
        />
      )}
    </div>
  );
}

function SessionEditor({
  sessionId,
  initialSession,
  exercises,
  muscles,
  muscleById,
  onRenamed,
  onExerciseCreated,
  doneAt,
  fixedMode,
}: {
  sessionId: string;
  initialSession: SessionRow;
  exercises: ExerciseRow[];
  muscles: CatalogItem[];
  muscleById: Record<string, CatalogItem>;
  onRenamed: () => void;
  onExerciseCreated?: (ex: ExerciseRow) => void;
  /** Si el alumno ya la realizó: fecha. La rutina queda en solo lectura. */
  doneAt?: string;
  /** Rutinas fijas: sin las herramientas de planificación por semanas. */
  fixedMode?: boolean;
}) {
  const { notify, flashSaved } = useToast();
  const { profile, actingTrainerId, can } = useAuth();
  const [session, setSession] = useState<SessionRow>(initialSession);
  // kg o lb para cada ejercicio, según el gimnasio del alumno de este programa (ver lib/units.ts).
  const [unitResolver, setUnitResolver] = useState<{ fn: (ex: WorkoutExerciseRow) => LoadUnit }>({ fn: () => "kg" });
  // Alumno de este programa y la carga de la última vez que hizo cada ejercicio.
  const [editorClientId, setEditorClientId] = useState<string | null>(null);
  // Lo que hizo el alumno la última vez en cada ejercicio (para la carga sugerida).
  const [lastPerfs, setLastPerfs] = useState<Record<string, LastPerformance>>({});
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data } = await supabase.from("programs").select("client_id").eq("id", initialSession.program_id).maybeSingle();
      const orgId = profile?.organization_id ?? null;
      if (alive) setEditorClientId((data?.client_id as string) ?? null);
      const gym = data?.client_id ? await getEffectiveGymUnits(data.client_id as string, orgId) : orgId ? await getDefaultGymUnits(orgId) : "kg";
      const eq = await getEquipmentNames();
      if (alive) setUnitResolver({ fn: makeUnitResolver(gym, eq) });
    })().catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSession.program_id]);
  const [setNotes, setSetNotes] = useState<Record<string, Record<number, string>>>({});
  const [notesExpandedId, setNotesExpandedId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});
  const [savingNotes, setSavingNotes] = useState(false);
  const [blocks, setBlocks] = useState<SessionBlockRow[]>([]);
  const [items, setItems] = useState<WorkoutExerciseRow[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [showSaveAsTemplate, setShowSaveAsTemplate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [bodyFilter, setBodyFilter] = useState<"all" | "Superior" | "Inferior" | "Full body">("all");
  const [muscleFilter, setMuscleFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [pickExercise, setPickExercise] = useState("");
  const [pickBlock, setPickBlock] = useState<BlockKind>("main");
  // Crear un ejercicio que no está en la biblioteca, sin salir del Constructor.
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newMuscle, setNewMuscle] = useState("");
  const [newEquipment, setNewEquipment] = useState("");
  const [equipmentList, setEquipmentList] = useState<CatalogItem[]>([]);
  const [savingNew, setSavingNew] = useState(false);

  const load = async () => {
    const [bl, ex] = await Promise.all([listSessionBlocks(sessionId), listWorkoutExercises(sessionId)]);
    setBlocks(bl);
    setItems(ex);
    setSetNotes(await listSetNotesForExercises(ex.map((e) => e.id)).catch(() => ({})));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const filteredExercises = useMemo(() => {
    return exercises.filter((e) => {
      const region = exerciseRegion(e, muscleById);
      const okBody = bodyFilter === "all" || region === bodyFilter;
      const okMuscle = muscleFilter === "all" || e.primary_muscle_id === muscleFilter;
      const okSearch = e.name.toLowerCase().includes(search.toLowerCase());
      return okBody && okMuscle && okSearch;
    });
  }, [exercises, bodyFilter, muscleFilter, search, muscleById]);

  const blockByKind = Object.fromEntries(blocks.map((b) => [b.kind, b]));

  const exerciseKey = [...new Set(items.map((it) => it.exercise_id))].sort().join(",");
  useEffect(() => {
    let alive = true;
    if (!editorClientId || !exerciseKey) {
      setLastPerfs({});
      return;
    }
    lastPerformanceByExercise(editorClientId, exerciseKey.split(",")).then((r) => alive && setLastPerfs(r)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [editorClientId, exerciseKey]);

  const toggleSelect = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const groupLabels = (rows: WorkoutExerciseRow[]) => {
    const letters: Record<number, string> = {};
    let li = 0;
    rows.forEach((r) => {
      if (r.superset_group != null && !(r.superset_group in letters)) letters[r.superset_group] = String.fromCharCode(65 + li++);
    });
    const counters: Record<number, number> = {};
    const labels: Record<string, string> = {};
    rows.forEach((r) => {
      if (r.superset_group != null) {
        counters[r.superset_group] = (counters[r.superset_group] ?? 0) + 1;
        labels[r.id] = `${letters[r.superset_group]}${counters[r.superset_group]}`;
      }
    });
    return labels;
  };

  const patchItem = (id: string, field: keyof WorkoutExerciseRow, value: any) => {
    setItems((its) => its.map((it) => (it.id === id ? { ...it, [field]: value } : it)));
    updateWorkoutExercise(id, { [field]: value } as any)
      .then(() => flashSaved())
      .catch((e) => notify(e.message));
  };

  const toggleNotesPanel = (item: WorkoutExerciseRow) => {
    if (notesExpandedId === item.id) {
      setNotesExpandedId(null);
      return;
    }
    const existing = setNotes[item.id] ?? {};
    const drafts: Record<number, string> = {};
    const totalSets = item.sets ?? 3;
    for (let n = 1; n <= totalSets; n++) drafts[n] = existing[n] ?? "";
    setNoteDrafts(drafts);
    setNotesExpandedId(item.id);
  };

  const saveNotes = async (workoutExerciseId: string) => {
    setSavingNotes(true);
    try {
      await Promise.all(Object.entries(noteDrafts).map(([setNumber, note]) => upsertSetNote(workoutExerciseId, Number(setNumber), note)));
      const refreshed: Record<number, string> = {};
      for (const [setNumber, note] of Object.entries(noteDrafts)) {
        if (note.trim()) refreshed[Number(setNumber)] = note.trim();
      }
      setSetNotes((sn) => ({ ...sn, [workoutExerciseId]: refreshed }));
      setNotesExpandedId(null);
      flashSaved();
    } catch (e: any) {
      notify(e.message);
    }
    setSavingNotes(false);
  };

  const removeItem = async (id: string) => {
    await deleteWorkoutExercise(id);
    setItems((its) => its.filter((it) => it.id !== id));
  };

  // Orden de los BLOQUES (Calentamiento, Principal…): arrastrando el título o con ▲ ▼.
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const moveBlock = async (visibleIds: string[], fromId: string, toIndex: number) => {
    const order = visibleIds.filter((id) => id !== fromId);
    order.splice(Math.max(0, Math.min(order.length, toIndex)), 0, fromId);
    // Los bloques vacíos (que no se ven) quedan al final, en su orden.
    const full = [...order, ...blocks.filter((b) => !order.includes(b.id)).map((b) => b.id)];
    if (full.join() === blocks.map((b) => b.id).join()) return;
    const prev = blocks;
    setBlocks(full.map((id, i) => ({ ...blocks.find((b) => b.id === id)!, sort_order: i })));
    try {
      await reorderSessionBlocks(sessionId, full);
      flashSaved();
    } catch (e: any) {
      setBlocks(prev);
      notify(e.message);
    }
  };

  // Arrastrar y soltar para reordenar (en computadora; en el celular siguen los botones ▲ ▼).
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  // Solo se arrastra desde el ícono ⋮⋮ (así escribir en los campos no mueve la fila).
  const [dragArmed, setDragArmed] = useState<string | null>(null);
  const dropOn = async (targetId: string) => {
    const from = items.find((it) => it.id === dragId);
    const to = items.find((it) => it.id === targetId);
    setDragId(null);
    setDragOverId(null);
    if (!from || !to || from.id === to.id || from.block_id !== to.block_id) return; // solo dentro del mismo bloque
    const ids = items.filter((it) => it.block_id === from.block_id).sort((a, b) => a.sort_order - b.sort_order).map((r) => r.id);
    ids.splice(ids.indexOf(from.id), 1);
    ids.splice(ids.indexOf(to.id) + (from.sort_order < to.sort_order ? 1 : 0), 0, from.id);
    try {
      await Promise.all(ids.map((rid, i) => updateWorkoutExercise(rid, { sort_order: i })));
      setItems((its) => its.map((it) => (ids.includes(it.id) ? { ...it, sort_order: ids.indexOf(it.id) } : it)));
    } catch (e: any) {
      notify(e.message);
    }
  };

  const moveItem = async (id: string, direction: -1 | 1) => {
    const moved = items.find((it) => it.id === id);
    if (!moved) return;
    const blockRows = items.filter((it) => it.block_id === moved.block_id).sort((a, b) => a.sort_order - b.sort_order);
    const idx = blockRows.findIndex((r) => r.id === id);
    const swapIdx = idx + direction;
    if (swapIdx < 0 || swapIdx >= blockRows.length) return;
    const ids = blockRows.map((r) => r.id);
    [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
    try {
      await Promise.all(ids.map((rid, i) => updateWorkoutExercise(rid, { sort_order: i })));
      setItems((its) => its.map((it) => (ids.includes(it.id) ? { ...it, sort_order: ids.indexOf(it.id) } : it)));
    } catch (e: any) {
      notify(e.message);
    }
  };

  const canCreateExercise = profile?.role === "super_admin" || can("exercises", "write");
  const normName = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  // Si ya existe uno con el mismo nombre (sin tildes ni mayúsculas), se ofrece usar ese.
  const sameName = newName.trim() ? exercises.find((e) => normName(e.name) === normName(newName)) : undefined;

  const openCreate = () => {
    setNewName(search.trim());
    setNewMuscle(muscleFilter !== "all" ? muscleFilter : "");
    setNewEquipment("");
    setCreating(true);
    if (!equipmentList.length) listCatalog("equipment").then(setEquipmentList).catch(() => {});
  };

  const createAndAdd = async () => {
    if (!newName.trim() || !profile) return;
    setSavingNew(true);
    try {
      const isAdmin = profile.role === "super_admin";
      const ex = await createExercise(
        {
          name: newName.trim(),
          primary_muscle_id: newMuscle || null,
          movement_pattern_id: null,
          equipment_ids: newEquipment ? [newEquipment] : [],
          difficulty: "intermediate",
          goals: [],
          instructions: "",
          technical_cues: "",
          common_mistakes: "",
        },
        isAdmin ? "global" : "trainer",
        isAdmin ? null : profile.organization_id,
        isAdmin ? null : actingTrainerId ?? profile.id,
      );
      onExerciseCreated?.(ex);
      setCreating(false);
      setSearch("");
      await addExercise(ex.id);
    } catch (e: any) {
      notify("No se pudo crear el ejercicio: " + e.message);
    }
    setSavingNew(false);
  };

  const addExercise = async (exerciseId: string = pickExercise) => {
    if (!exerciseId) {
      notify("Elige un ejercicio de la lista.");
      return;
    }
    const block = blockByKind[pickBlock];
    if (!block) return;
    const created = await addWorkoutExercise({
      sessionId,
      blockId: block.id,
      exerciseId,
      sortOrder: items.length,
      isCardio: pickBlock === "cardio",
    });
    setItems((its) => [...its, created]);
    setPickExercise("");
    notify(`"${created.exercise_name}" añadido a ${BLOCK_LABEL[pickBlock]}.`);
  };

  const locked = doneAt !== undefined;
  return (
    <div>
      {locked && (
        <div className="locked-banner" role="status">
          🔒 <b>Esta rutina ya fue realizada{doneAt ? ` el ${new Date(doneAt).toLocaleDateString("es")}` : ""}</b> y queda como historial: no se puede
          modificar. Para cambiarla, duplícala (ícono de copiar, arriba) o cópiala a la semana siguiente.
        </div>
      )}
      <fieldset disabled={locked} className="locked-fieldset">
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="bd">
          <label className="field-label">Nombre de la rutina</label>
          <input
            className="input"
            style={{ marginBottom: 14, maxWidth: 360 }}
            value={session.name}
            placeholder="Nombre de la rutina"
            onChange={(e) => setSession((s) => ({ ...s, name: e.target.value }))}
            onBlur={async (e) => {
              if (!e.target.value.trim()) return;
              await updateSessionName(sessionId, e.target.value.trim());
              flashSaved();
              onRenamed();
            }}
          />

          <label className="field-label">Día de la semana (opcional)</label>
          <select
            className="input"
            style={{ marginBottom: 10, maxWidth: 260 }}
            value={session.day_of_week ?? ""}
            onChange={async (e) => {
              const day = e.target.value ? Number(e.target.value) : null;
              await updateSessionDay(sessionId, day);
              setSession((s) => (s ? { ...s, day_of_week: day } : s));
              flashSaved();
            }}
          >
            <option value="">Sin día asignado</option>
            {Object.entries(DAY_OF_WEEK_LABEL).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <p className="note" style={{ marginBottom: 14 }}>Si le asignas un día, el cliente la ve marcada como "Hoy" cuando corresponda, en vez de tener que adivinar cuál le toca.</p>

          <label className="field-label">Tipo de fuerza a trabajar</label>
          <select
            className="input"
            style={{ marginBottom: 10, maxWidth: 260 }}
            value={session.strength_type ?? ""}
            onChange={async (e) => {
              const st = e.target.value as StrengthType;
              await updateSessionStrengthType(sessionId, st);
              setSession((s) => (s ? { ...s, strength_type: st } : s));
              flashSaved();
            }}
          >
            <option value="">Sin definir</option>
            {Object.entries(STRENGTH_TYPES).map(([k, t]) => (
              <option key={k} value={k}>{t.label}</option>
            ))}
          </select>

          {session.strength_type && (
            <>
              <div style={{ overflowX: "auto", marginBottom: 10 }}>
                <table style={{ borderCollapse: "collapse", fontSize: 13.5, width: "100%" }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "var(--muted)" }}>
                      <th style={{ padding: "4px 10px" }}>Objetivo</th>
                      <th style={{ padding: "4px 10px" }}>Intensidad</th>
                      <th style={{ padding: "4px 10px" }}>Reps</th>
                      <th style={{ padding: "4px 10px" }}>Series</th>
                      <th style={{ padding: "4px 10px" }}>Descanso</th>
                      <th style={{ padding: "4px 10px" }}>RIR</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td style={{ padding: "4px 10px" }}>{STRENGTH_TYPES[session.strength_type].obj}</td>
                      <td style={{ padding: "4px 10px" }}>{STRENGTH_TYPES[session.strength_type].load}</td>
                      <td style={{ padding: "4px 10px" }}>{STRENGTH_TYPES[session.strength_type].reps}</td>
                      <td style={{ padding: "4px 10px" }}>{STRENGTH_TYPES[session.strength_type].sets}</td>
                      <td style={{ padding: "4px 10px" }}>{STRENGTH_TYPES[session.strength_type].rest}</td>
                      <td style={{ padding: "4px 10px" }}>{STRENGTH_TYPES[session.strength_type].rir}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <button
                className="btn ghost"
                style={{ fontSize: 13 }}
                onClick={async () => {
                  const n = await applyStrengthSuggestion(sessionId, session.strength_type!);
                  await load();
                  notify(`Series, repeticiones y descanso sugeridos aplicados a ${n} ejercicios de fuerza.`);
                }}
              >
                Sugerir series, repeticiones y descanso
              </button>
            </>
          )}
        </div>
      </div>

      {selected.length > 0 && (
        <div className="panel" style={{ marginBottom: 14, padding: "10px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <span className="note">{selected.length} seleccionados</span>
          <div style={{ display: "flex", gap: 8 }}>
            {selected.length >= 2 && (
              <button
                className="btn"
                style={{ padding: "6px 12px", fontSize: 13 }}
                onClick={async () => {
                  if (selected.length >= 3) {
                    const order = items.map((it) => it.id);
                    const positions = selected.map((id) => order.indexOf(id)).sort((a, b) => a - b);
                    const isContiguous = positions.every((pos, i) => i === 0 || pos === positions[i - 1] + 1);
                    if (!isContiguous) {
                      notify("Para armar una serie gigante (3 o más ejercicios), tienen que estar uno justo después del otro en la lista, sin ningún otro ejercicio en el medio. Para una biserie (2 ejercicios) no hace falta que estén seguidos.");
                      return;
                    }
                  }
                  await groupAsSuperset(selected);
                  setSelected([]);
                  await load();
                  notify(selected.length === 2 ? "Biserie creada" : "Superserie creada");
                }}
              >
                Agrupar como superserie
              </button>
            )}
            <button className="btn ghost" style={{ padding: "6px 12px", fontSize: 13 }} onClick={() => setSelected([])}>
              Cancelar selección
            </button>
          </div>
        </div>
      )}

      {(() => {
        // Los bloques con ejercicios, en el orden que eligió el entrenador (session_blocks.sort_order).
        const visible = [...blocks].sort((a, b) => a.sort_order - b.sort_order).filter((b) => items.some((it) => it.block_id === b.id));
        const visibleIds = visible.map((b) => b.id);
        return visible.map((block, bi) => {
        const kind = block.kind as BlockKind;
        const rows = items.filter((it) => it.block_id === block.id).sort((a, b) => a.sort_order - b.sort_order);
        const labels = groupLabels(rows);
        const isCardio = kind === "cardio";
        return (
          <div
            className={`panel${dragOverBlockId === block.id ? " block-drag-over" : ""}${dragBlockId === block.id ? " block-dragging" : ""}`}
            key={block.id}
            style={{ marginBottom: 14 }}
            onDragOver={(e) => {
              if (!dragBlockId) return;
              e.preventDefault();
              if (dragOverBlockId !== block.id) setDragOverBlockId(block.id);
            }}
            onDragLeave={() => dragOverBlockId === block.id && setDragOverBlockId(null)}
            onDrop={(e) => {
              if (!dragBlockId) return;
              e.preventDefault();
              const from = dragBlockId;
              setDragBlockId(null);
              setDragOverBlockId(null);
              if (from !== block.id) moveBlock(visibleIds, from, bi);
            }}
          >
            <div className="hd" style={{ gap: 8 }}>
              <div
                draggable={!locked && visible.length > 1}
                onDragStart={(e) => {
                  setDragBlockId(block.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", block.id);
                }}
                onDragEnd={() => {
                  setDragBlockId(null);
                  setDragOverBlockId(null);
                }}
                style={{ display: "flex", alignItems: "center", gap: 8, cursor: !locked && visible.length > 1 ? "grab" : undefined }}
                title={!locked && visible.length > 1 ? "Arrastra para cambiar el orden de los bloques" : undefined}
              >
                {!locked && visible.length > 1 && <span aria-hidden="true" style={{ color: "var(--muted)", fontSize: 16, lineHeight: 1 }}>⋮⋮</span>}
                <h3>{BLOCK_LABEL[kind] ?? kind}</h3>
              </div>
              {!locked && visible.length > 1 && (
                <span style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "2px 9px", fontSize: 12 }}
                    disabled={bi === 0}
                    aria-label={`Subir el bloque ${BLOCK_LABEL[kind] ?? kind}`}
                    onClick={() => moveBlock(visibleIds, block.id, bi - 1)}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "2px 9px", fontSize: 12 }}
                    disabled={bi === visible.length - 1}
                    aria-label={`Bajar el bloque ${BLOCK_LABEL[kind] ?? kind}`}
                    onClick={() => moveBlock(visibleIds, block.id, bi + 1)}
                  >
                    ▼
                  </button>
                </span>
              )}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="rtable builder-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 12.5 }}>
                    <th style={{ padding: "8px 10px" }} />
                    <th style={{ padding: "8px 10px" }}>Grupo</th>
                    <th style={{ padding: "8px 10px" }}>Ejercicio</th>
                    {isCardio ? (
                      <>
                        <th style={{ padding: "8px 10px" }}>Duración (min)</th>
                        <th style={{ padding: "8px 10px" }}>Distancia (km)</th>
                        <th style={{ padding: "8px 10px" }}>Pasos diarios</th>
                        <th style={{ padding: "8px 10px" }}>Zona de FC</th>
                        <th style={{ padding: "8px 10px" }}>Descanso (s)</th>
                      </>
                    ) : (
                      <>
                        <th style={{ padding: "8px 10px" }}>Series</th>
                        <th style={{ padding: "8px 10px" }}>Reps</th>
                        <th style={{ padding: "8px 10px" }} title="Toca kg / lb para cambiar la unidad de ese ejercicio">Carga</th>
                        <th style={{ padding: "8px 10px" }}>RIR</th>
                        <th style={{ padding: "8px 10px" }}>Descanso (s)</th>
                        <th style={{ padding: "8px 10px" }}>Tempo</th>
                      </>
                    )}
                    <th style={{ padding: "8px 10px" }} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((it, i) => (
                    <Fragment key={it.id}>
                    <tr
                      className={`rt-row${dragOverId === it.id ? " drag-over" : ""}${dragId === it.id ? " dragging" : ""}`}
                      style={{ borderTop: "1px solid var(--line)" }}
                      draggable={!locked && dragArmed === it.id}
                      onDragStart={(e) => {
                        setDragId(it.id);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        if (!dragId) return;
                        e.preventDefault();
                        if (dragOverId !== it.id) setDragOverId(it.id);
                      }}
                      onDragLeave={() => dragOverId === it.id && setDragOverId(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        dropOn(it.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setDragOverId(null);
                        setDragArmed(null);
                      }}
                    >
                      <td className="rt-select" style={{ padding: "8px 10px" }}>
                        <span
                          className="drag-handle"
                          title="Arrastra para cambiar el orden"
                          onMouseDown={() => setDragArmed(it.id)}
                          onMouseUp={() => setDragArmed(null)}
                        >
                          ⋮⋮
                        </span>
                        <input type="checkbox" aria-label="Elegir para agrupar" checked={selected.includes(it.id)} onChange={() => toggleSelect(it.id)} />
                      </td>
                      <td className="rt-group" style={{ padding: "8px 10px" }}>
                        {labels[it.id] ? (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <span className="chip pri">{labels[it.id]}</span>
                            <button
                              aria-label="Desagrupar"
                              onClick={async () => {
                                await ungroupSuperset(sessionId, it.superset_group!);
                                await load();
                              }}
                              style={{ border: 0, background: "none", color: "var(--muted)", cursor: "pointer" }}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ) : (
                          <span className="note">—</span>
                        )}
                      </td>
                      <td className="rt-name" style={{ padding: "8px 10px", minWidth: 160 }}><b>{it.exercise_name}</b></td>
                      {isCardio ? (
                        <>
                          <td data-label="Duración (min)" style={{ padding: "6px" }}><NumCell value={it.duration_min} onChange={(v) => patchItem(it.id, "duration_min", v)} /></td>
                          <td data-label="Distancia (km)" style={{ padding: "6px" }}><NumCell value={it.distance_km} onChange={(v) => patchItem(it.id, "distance_km", v)} /></td>
                          <td data-label="Pasos diarios" style={{ padding: "6px" }}><NumCell value={it.steps_target} onChange={(v) => patchItem(it.id, "steps_target", v)} /></td>
                          <td data-label="Zona de FC" className="rt-wide" style={{ padding: "6px", minWidth: 160 }}>
                            <select className="input" style={{ padding: "6px 8px" }} value={it.hr_zone ?? ""} onChange={(e) => patchItem(it.id, "hr_zone", e.target.value)}>
                              {HR_ZONES.map((z) => <option key={z}>{z}</option>)}
                            </select>
                          </td>
                          <td data-label="Descanso (s)" style={{ padding: "6px" }}><NumCell value={it.rest_s} onChange={(v) => patchItem(it.id, "rest_s", v)} /></td>
                        </>
                      ) : (
                        <>
                          <td data-label="Series" style={{ padding: "6px" }}><NumCell value={it.sets} onChange={(v) => patchItem(it.id, "sets", v)} /></td>
                          <td data-label="Reps (mín–máx)" style={{ padding: "6px", minWidth: 90 }}>
                            <div style={{ display: "flex", gap: 3 }}>
                              <NumCell value={it.reps_min} onChange={(v) => patchItem(it.id, "reps_min", v)} small />
                              <NumCell value={it.reps_max} onChange={(v) => patchItem(it.id, "reps_max", v)} small />
                            </div>
                          </td>
                          <td data-label="Carga" style={{ padding: "6px" }}>
                            <LoadCell
                              kg={it.load_value}
                              unit={unitResolver.fn(it)}
                              onChangeKg={(v) => patchItem(it.id, "load_value", v)}
                              onChangeUnit={(u) => patchItem(it.id, "load_unit", u)}
                              {...lastLoadHints(lastPerfs[it.exercise_id], it, unitResolver.fn(it))}
                            />
                          </td>
                          <td data-label="RIR" style={{ padding: "6px" }}><NumCell value={it.rir} onChange={(v) => patchItem(it.id, "rir", v)} /></td>
                          <td data-label="Descanso (s)" style={{ padding: "6px" }}><NumCell value={it.rest_s} onChange={(v) => patchItem(it.id, "rest_s", v)} /></td>
                          <td data-label="Tempo" style={{ padding: "6px" }}>
                            <input className="input" style={{ width: 80, padding: "6px 8px", textAlign: "center" }} value={it.tempo ?? ""} onChange={(e) => patchItem(it.id, "tempo", e.target.value)} />
                          </td>
                        </>
                      )}
                      <td className="rt-actions" style={{ padding: "8px 10px" }}>
                        <button
                          aria-label={`Subir ${it.exercise_name}`}
                          onClick={() => moveItem(it.id, -1)}
                          disabled={i === 0}
                          style={{ border: 0, background: "none", color: i === 0 ? "var(--line)" : "var(--muted)", cursor: i === 0 ? "default" : "pointer" }}
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          aria-label={`Bajar ${it.exercise_name}`}
                          onClick={() => moveItem(it.id, 1)}
                          disabled={i === rows.length - 1}
                          style={{ border: 0, background: "none", color: i === rows.length - 1 ? "var(--line)" : "var(--muted)", cursor: i === rows.length - 1 ? "default" : "pointer" }}
                        >
                          <ChevronDown size={14} />
                        </button>
                        <button
                          aria-label={`Notas por serie de ${it.exercise_name}`}
                          title="Notas por serie (ej. TUT, Myo-reps)"
                          onClick={() => toggleNotesPanel(it)}
                          style={{ border: 0, background: "none", color: setNotes[it.id] && Object.keys(setNotes[it.id]).length > 0 ? "var(--warn)" : "var(--muted)", cursor: "pointer" }}
                        >
                          <MessageSquare size={14} />
                        </button>
                        <button aria-label="Quitar ejercicio" onClick={() => removeItem(it.id)} style={{ border: 0, background: "none", color: "var(--muted)", cursor: "pointer" }}>
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                    {notesExpandedId === it.id && !isCardio && (
                      <tr>
                        <td colSpan={10} className="rt-full" style={{ padding: "10px 14px", background: "var(--bg)" }}>
                          <p className="note" style={{ marginBottom: 8 }}>
                            Notas por serie — se muestran destacadas al cliente mientras entrena esa serie en particular. Deja vacío lo que no necesite nota.
                          </p>
                          <div style={{ display: "grid", gap: 6, marginBottom: 10 }}>
                            {Array.from({ length: it.sets ?? 3 }, (_, idx) => idx + 1).map((n) => (
                              <div key={n} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <span className="note" style={{ width: 54, flex: "none" }}>Serie {n}</span>
                                <input
                                  className="input"
                                  style={{ flex: 1 }}
                                  placeholder="Ej. TUT 4-0-2, continuar hasta el fallo…"
                                  value={noteDrafts[n] ?? ""}
                                  onChange={(e) => setNoteDrafts((d) => ({ ...d, [n]: e.target.value }))}
                                />
                              </div>
                            ))}
                          </div>
                          <div style={{ display: "flex", gap: 8 }}>
                            <button className="btn" style={{ padding: "6px 14px", fontSize: 13 }} onClick={() => saveNotes(it.id)} disabled={savingNotes}>
                              {savingNotes ? "Guardando…" : "Guardar notas"}
                            </button>
                            <button className="btn ghost" style={{ padding: "6px 14px", fontSize: 13 }} onClick={() => setNotesExpandedId(null)}>
                              Cancelar
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
        });
      })()}

      <div className="panel">
        <div className="hd">
          <h3>Añadir ejercicio</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn ghost" onClick={() => setShowImport(true)}>
              <FileUp size={15} /> Importar rutina
            </button>
            <button className="btn ghost" onClick={() => setShowSaveAsTemplate(true)}>
              <FileUp size={15} /> Guardar como plantilla
            </button>
            <ExportRoutineButton session={session ?? initialSession} fixedMode={fixedMode} />
          </div>
        </div>
        <div className="bd">
          <label className="field-label">Tren del cuerpo a entrenar</label>
          <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
            {(["all", "Superior", "Inferior", "Full body"] as const).map((b) => (
              <button
                key={b}
                onClick={() => { setBodyFilter(b); setMuscleFilter("all"); }}
                className="btn ghost"
                style={{ padding: "6px 12px", fontSize: 13, background: bodyFilter === b ? "var(--pri)" : "transparent", color: bodyFilter === b ? "#fff" : "var(--pri)" }}
              >
                {b === "all" ? "Todos" : b}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
            <div style={{ flex: "0 1 180px" }}>
              <label className="field-label">Músculo</label>
              <SearchSelect className="input" value={muscleFilter} onChange={(e) => setMuscleFilter(e.target.value)}>
                <option value="all">Todos</option>
                {muscles
                  .filter((m) => bodyFilter === "all" || bodyRegionOf(m.key) === bodyFilter)
                  .map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </SearchSelect>
            </div>
            <div style={{ flex: "1 1 220px" }}>
              <label className="field-label">Buscar ejercicio ({filteredExercises.length} disponibles)</label>
              <input className="input" style={{ marginBottom: 6 }} placeholder="Escribe para buscar" value={search} onChange={(e) => setSearch(e.target.value)} />
              <SearchSelect className="input" value={pickExercise} onChange={(e) => setPickExercise(e.target.value)}>
                <option value="">Elige un ejercicio</option>
                {filteredExercises.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </SearchSelect>
            </div>
            <div style={{ flex: "0 1 170px" }}>
              <label className="field-label">Bloque</label>
              <select className="input" value={pickBlock} onChange={(e) => setPickBlock(e.target.value as BlockKind)}>
                {BLOCK_ORDER.map((k) => <option key={k} value={k}>{BLOCK_LABEL[k]}</option>)}
              </select>
            </div>
            <button className="btn" onClick={() => addExercise()}>
              <Plus size={16} /> Añadir a la sesión
            </button>
          </div>

          {canCreateExercise && !creating && (
            <p className="note" style={{ margin: "10px 0 0", fontSize: 13.5 }}>
              {search.trim() && filteredExercises.length === 0 ? `No hay ningún ejercicio que se llame «${search.trim()}». ` : "¿No está en la lista? "}
              <button type="button" className="link-btn" onClick={openCreate}>
                {search.trim() && filteredExercises.length === 0 ? `Crear «${search.trim()}»` : "Crear un ejercicio nuevo"}
              </button>
            </p>
          )}

          {creating && (
            <div className="builder-new-ex">
              <b style={{ fontSize: 14 }}>Ejercicio nuevo</b>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
                <div>
                  <label className="field-label">Nombre</label>
                  <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ej. Remo en máquina" autoFocus />
                </div>
                <div>
                  <label className="field-label">Grupo muscular (opcional)</label>
                  <select className="input" value={newMuscle} onChange={(e) => setNewMuscle(e.target.value)}>
                    <option value="">Sin elegir</option>
                    {muscles.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="field-label">Equipamiento (opcional)</label>
                  <select className="input" value={newEquipment} onChange={(e) => setNewEquipment(e.target.value)}>
                    <option value="">Sin elegir</option>
                    {equipmentList.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
                  </select>
                </div>
              </div>
              {sameName && (
                <p className="note" style={{ margin: 0, color: "#7A4F00" }}>
                  Ya tienes un ejercicio que se llama «{sameName.name}».{" "}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={async () => {
                      setCreating(false);
                      await addExercise(sameName.id);
                    }}
                  >
                    Usar ese
                  </button>
                </p>
              )}
              <p className="note" style={{ margin: 0, fontSize: 12.5 }}>
                Se agrega a tu biblioteca y a esta sesión, en el bloque {BLOCK_LABEL[pickBlock]}. Después puedes completarlo en
                Ejercicios (instrucciones, foto o video). El equipamiento sirve para saber si va en kg o en libras en gimnasios mixtos.
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn" onClick={createAndAdd} disabled={savingNew || !newName.trim()}>
                  <Plus size={15} /> {savingNew ? "Creando…" : "Crear y añadir a la sesión"}
                </button>
                <button className="btn ghost" onClick={() => setCreating(false)}>Cancelar</button>
              </div>
            </div>
          )}
        </div>
      </div>

      </fieldset>

      {showImport && (
        <ImportRoutineModal
          blocks={blocks}
          exercises={exercises}
          muscles={muscles}
          onExerciseCreated={onExerciseCreated}
          existingCount={items.length}
          onClose={() => setShowImport(false)}
          onImport={async (rows) => {
            const count = await applyImportedRows({ rows, sessionId, blocks, startSortOrder: items.length });
            await load();
            setShowImport(false);
            notify(`${count} ejercicios importados a la rutina. Revísalos y ajusta lo que haga falta.`);
          }}
        />
      )}

      {showSaveAsTemplate && profile && (
        <SaveAsTemplateModal
          organizationId={profile.organization_id!}
          trainerId={(actingTrainerId ?? profile.id)}
          session={session}
          exercises={items}
          onClose={() => setShowSaveAsTemplate(false)}
          onSaved={() => {
            setShowSaveAsTemplate(false);
            notify(`"${session.name}" guardada como plantilla. Búscala en "Plantillas" para reutilizarla.`);
          }}
        />
      )}
    </div>
  );
}

function SaveAsTemplateModal({
  organizationId,
  trainerId,
  session,
  exercises,
  onClose,
  onSaved,
}: {
  organizationId: string;
  trainerId: string;
  session: SessionRow;
  exercises: WorkoutExerciseRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const [templates, setTemplates] = useState<WorkoutTemplateRow[]>([]);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [templateId, setTemplateId] = useState("");
  const [name, setName] = useState(session.name);
  const [description, setDescription] = useState("");
  const [goal, setGoal] = useState("");
  const [level, setLevel] = useState("");
  const [visibility, setVisibility] = useState<"private" | "organization">("private");
  const [dayIndex, setDayIndex] = useState("1");
  const [dayName, setDayName] = useState(session.name);
  const [focus, setFocus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listWorkoutTemplates().then(setTemplates).catch((e: any) => notify(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (exercises.length === 0) {
      setError("Esta rutina todavía no tiene ejercicios para guardar.");
      return;
    }
    if (mode === "new" && !name.trim()) {
      setError("Completa el nombre de la plantilla.");
      return;
    }
    if (mode === "existing" && !templateId) {
      setError("Elige a qué plantilla sumar este día.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await saveSessionAsTemplateDay({
        organizationId,
        trainerId,
        session,
        exercises,
        target:
          mode === "new"
            ? { kind: "new", name: name.trim(), description, goal, level, visibility }
            : { kind: "existing", templateId },
        dayIndex: Number(dayIndex) || 1,
        dayName: dayName.trim() || session.name,
        focus,
      });
      onSaved();
    } catch (e: any) {
      setError(e.message ?? "No pudimos guardar la plantilla.");
      setSaving(false);
    }
  };

  return (
    <Modal title="Guardar como plantilla" onClose={onClose}>
      <p className="note" style={{ marginBottom: 16 }}>
        Guarda esta rutina (con sus ejercicios, series y cargas) como un día reutilizable, sin atarla a este cliente ni a este programa.
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button className={`btn ${mode === "new" ? "" : "ghost"}`} style={{ padding: "6px 14px", fontSize: 13 }} onClick={() => setMode("new")}>
          Nueva plantilla
        </button>
        <button className={`btn ${mode === "existing" ? "" : "ghost"}`} style={{ padding: "6px 14px", fontSize: 13 }} onClick={() => setMode("existing")} disabled={templates.length === 0}>
          Sumar a una existente
        </button>
      </div>

      {mode === "new" ? (
        <>
          <label className="field-label">Nombre de la plantilla</label>
          <input className="input" style={{ marginBottom: 12 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Mi split de empuje-tirón-pierna" />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <div>
              <label className="field-label">Objetivo (opcional)</label>
              <input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Nivel (opcional)</label>
              <input className="input" value={level} onChange={(e) => setLevel(e.target.value)} placeholder="Ej. Principiante" />
            </div>
          </div>
          <label className="field-label">Descripción (opcional)</label>
          <textarea className="input" style={{ minHeight: 50, marginBottom: 12 }} value={description} onChange={(e) => setDescription(e.target.value)} />
          <label className="field-label">Visibilidad</label>
          <select className="input" style={{ marginBottom: 16 }} value={visibility} onChange={(e) => setVisibility(e.target.value as "private" | "organization")}>
            <option value="private">Solo yo</option>
            <option value="organization">Todo mi equipo (si trabajas con asistentes)</option>
          </select>
        </>
      ) : (
        <>
          <label className="field-label">Plantilla</label>
          <SearchSelect className="input" style={{ marginBottom: 16 }} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Elige una plantilla</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </SearchSelect>
        </>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 12, marginBottom: 16 }}>
        <div>
          <label className="field-label">Día N°</label>
          <input className="input" inputMode="numeric" value={dayIndex} onChange={(e) => setDayIndex(e.target.value.replace(/\D/g, ""))} />
        </div>
        <div>
          <label className="field-label">Nombre de este día</label>
          <input className="input" value={dayName} onChange={(e) => setDayName(e.target.value)} />
        </div>
      </div>
      <label className="field-label">Foco de este día (opcional)</label>
      <input className="input" style={{ marginBottom: 18 }} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Ej. Espalda y bíceps" />

      {error && <p className="error-text" style={{ marginBottom: 12 }}>{error}</p>}
      <button className="btn" onClick={submit} disabled={saving}>{saving ? "Guardando…" : "Guardar"}</button>
    </Modal>
  );
}

function AutoregulationModal({
  preview,
  sourceWeekLabel,
  targetWeekLabel,
  onClose,
  onConfirm,
}: {
  preview: AutoregulationSuggestion[];
  sourceWeekLabel: number | undefined;
  targetWeekLabel: number;
  onClose: () => void;
  onConfirm: (overrides: Record<string, number>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(preview.map((p) => [p.workoutExerciseId, String(p.suggestedLoad ?? p.currentLoad ?? "")]))
  );
  const [saving, setSaving] = useState(false);

  const confirm = async () => {
    setSaving(true);
    const overrides: Record<string, number> = {};
    for (const p of preview) {
      const v = values[p.workoutExerciseId];
      if (v !== "" && v != null) overrides[p.workoutExerciseId] = Number(v.replace(",", "."));
    }
    await onConfirm(overrides);
    setSaving(false);
  };

  return (
    <Modal title={`Copiar semana ${sourceWeekLabel ?? "?"} → semana ${targetWeekLabel}`} onClose={onClose}>
      <p className="note" style={{ marginBottom: 14 }}>
        Carga sugerida según el RIR real que logró el cliente contra el que prescribiste. Revisa y ajusta lo que haga falta antes de confirmar — los ejercicios sin series registradas usan el incremento estándar de +2,5 kg.
      </p>
      {preview.length === 0 ? (
        <p className="note" style={{ marginBottom: 16 }}>Esta semana no tiene ejercicios con carga para progresar.</p>
      ) : (
        <div style={{ maxHeight: 360, overflowY: "auto", marginBottom: 16 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 12 }}>
                <th style={{ padding: "4px 6px" }}>Ejercicio</th>
                <th style={{ padding: "4px 6px" }}>Actual</th>
                <th style={{ padding: "4px 6px" }}>Nueva carga</th>
              </tr>
            </thead>
            <tbody>
              {preview.map((p) => (
                <tr key={p.workoutExerciseId} style={{ borderTop: "1px solid var(--line)" }}>
                  <td style={{ padding: "6px" }}>
                    {p.exerciseName}
                    <div className="note" style={{ fontSize: 11.5 }}>{p.reason}</div>
                  </td>
                  <td style={{ padding: "6px" }}>{p.currentLoad ?? "—"} kg</td>
                  <td style={{ padding: "6px" }}>
                    <input
                      className="input"
                      style={{ width: 80, padding: "4px 6px" }}
                      value={values[p.workoutExerciseId] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [p.workoutExerciseId]: e.target.value }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button className="btn" onClick={confirm} disabled={saving}>{saving ? "Copiando…" : `Confirmar y crear semana ${targetWeekLabel}`}</button>
    </Modal>
  );
}

/**
 * Carga prescripta: se escribe en la unidad del ejercicio (kg o lb) y se
 * guarda siempre en kg. El botón cambia la unidad de ese ejercicio en esta
 * rutina (el peso no cambia: 45,4 kg se muestra como 100 lb).
 */
/** Carga de la última vez y carga sugerida para la próxima (lib/loadSuggestion). */
function lastLoadHints(
  perf: LastPerformance | undefined,
  it: { reps_min: number | null; reps_max: number | null; rir: number | null },
  unit: LoadUnit,
): { lastKg: number | null; lastDate: string | null; sugg: LoadSuggestion | null } {
  if (!perf) return { lastKg: null, lastDate: null, sugg: null };
  const loads = Object.values(perf.bySet).map((s) => Number(s.loadKg)).filter((v) => v > 0);
  return {
    lastKg: loads.length ? Math.max(...loads) : null,
    lastDate: perf.date,
    sugg: suggestLoad(Object.values(perf.bySet), { repsMin: it.reps_min, repsMax: it.reps_max, rir: it.rir }, unit),
  };
}

function LoadCell({
  kg,
  unit,
  onChangeKg,
  onChangeUnit,
  lastKg,
  lastDate,
  sugg,
}: {
  kg: number | null;
  unit: LoadUnit;
  onChangeKg: (kg: number | null) => void;
  onChangeUnit: (u: LoadUnit) => void;
  /** Carga de la última vez que el alumno hizo este ejercicio (se muestra si la carga está vacía). */
  lastKg?: number | null;
  lastDate?: string | null;
  /** Carga sugerida para la próxima vez (si la carga queda vacía, el alumno arranca con esta). */
  sugg?: LoadSuggestion | null;
}) {
  const lastText = sugg ? loadInputValue(sugg.kg, unit) : lastKg != null ? loadInputValue(lastKg, unit) : "";
  const [text, setText] = useState(loadInputValue(kg, unit));
  useEffect(() => setText(loadInputValue(kg, unit)), [kg, unit]);
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
      <input
        className="input"
        inputMode="decimal"
        style={{ width: 64, padding: "6px 4px", textAlign: "center" }}
        value={text}
        placeholder={lastText}
        title={
          !text && sugg
            ? `Sugerida: ${lastText} ${unit} (${trendLabel(sugg, unit)}). ${sugg.reason} Si la dejas vacía, tu alumno arranca con esta carga; escribe otra si quieres cambiarla.`
            : lastKg != null && !text
              ? `Última vez${lastDate ? ` (${new Date(lastDate).toLocaleDateString("es")})` : ""}: ${lastText} ${unit}. Tu alumno arranca con esa carga; escribe otra si quieres cambiarla.`
              : undefined
        }
        aria-label={`Carga en ${unit}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onChangeKg(parseLoadToKg(text, unit))}
      />
      <button type="button" className="unit-toggle" title="Cambiar entre kg y libras" onClick={() => onChangeUnit(unit === "kg" ? "lb" : "kg")}>
        {unit}
      </button>
      </div>
      {sugg && !text && (
        <button
          type="button"
          className={`sugg-chip ${sugg.trend}`}
          title={`${sugg.reason} Toca para fijarla en la rutina.`}
          onClick={() => onChangeKg(sugg.kg)}
        >
          💡 {sugg.trend === "up" ? "↑" : sugg.trend === "down" ? "↓" : "="} {loadInputValue(sugg.kg, unit)} {unit}
        </button>
      )}
    </div>
  );
}

function NumCell({ value, onChange, small }: { value: number | null; onChange: (v: number | null) => void; small?: boolean }) {
  const [text, setText] = useState(value != null ? String(value) : "");
  useEffect(() => setText(value != null ? String(value) : ""), [value]);
  return (
    <input
      className="input"
      style={{ width: small ? 44 : 64, padding: "6px 4px", textAlign: "center" }}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(text === "" ? null : Number(text.replace(",", ".")) || null)}
    />
  );
}

/** Primera vez que se arma algo para un alumno: ¿rutinas fijas o plan por semanas? */
function ModeChoice({
  clientName,
  mode,
  onMode,
  onStart,
  busy,
}: {
  clientName: string;
  mode: "fixed" | "weekly";
  onMode: (m: "fixed" | "weekly") => void;
  onStart: () => void;
  busy: boolean;
}) {
  return (
    <div className="panel mode-choice" style={{ marginBottom: 18 }}>
      <div className="bd">
        <h2 style={{ margin: 0 }}>¿Cómo quieres trabajar con {clientName.split(" ")[0] || "este alumno"}?</h2>
        <p className="note" style={{ margin: "4px 0 0" }}>Puedes cambiarlo más adelante.</p>
        <div className="mode-opts">
          <button type="button" className={`mode-opt${mode === "fixed" ? " sel" : ""}`} onClick={() => onMode("fixed")}>
            <span className="ic">🔁</span>
            <b>Rutinas fijas</b>
            <span className="chip ok" style={{ justifySelf: "start" }}>Lo más simple</span>
            <span className="note">Armas los días (Día A, B, C…) y se repiten cada semana. Sin semanas ni bloques.</span>
          </button>
          <button type="button" className={`mode-opt${mode === "weekly" ? " sel" : ""}`} onClick={() => onMode("weekly")}>
            <span className="ic">📅</span>
            <b>Plan por semanas</b>
            <span className="chip pri" style={{ justifySelf: "start" }}>Para planificar</span>
            <span className="note">Organizas el entrenamiento en semanas y bloques, con progresión de carga.</span>
          </button>
        </div>
        <button className="btn" onClick={onStart} disabled={busy}>
          {busy ? "Preparando…" : mode === "fixed" ? "Empezar con rutinas fijas" : "Ir a Planificación"}
        </button>
      </div>
    </div>
  );
}
