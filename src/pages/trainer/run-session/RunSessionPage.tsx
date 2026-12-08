import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { paths } from "../../../routes/paths";
import { useToast } from "../../../contexts/ToastContext";
import { listClients, type ClientRow } from "../../../services/clients";
import { listWeeks, type ProgramRow, type WeekRow } from "../../../services/programs";
import { listSessions, computeWeekStatuses, WEEK_STATUS_COLOR, WEEK_STATUS_LABEL, type SessionRow, type WeekStatus } from "../../../services/sessions";
import { getActiveProgramForClient, getSessionStatuses, markSessionSkipped, reopenSessionWorkout, deleteSessionWorkoutRecord, type WorkoutLogRow } from "../../../services/training";
import Modal from "../../../components/ui/Modal";
import { TrainSession } from "../../client/Routine";
import Loading from "../../../components/ui/Loading";
import SearchSelect from "../../../components/ui/SearchSelect";
import EmptyState from "../../../components/ui/EmptyState";
import { useClientLocked } from "../../../services/minorLock";

const STATUS_LABEL: Record<WorkoutLogRow["status"], string> = {
  pending: "Pendiente",
  in_progress: "En curso",
  completed: "Completada",
  skipped: "Saltada",
};

export default function RunSessionPage() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [clientId, setClientId] = useState("");
  // Menor de edad sin la autorización de su tutor (part4p): no se le pueden registrar entrenamientos.
  const minorLocked = useClientLocked(clientId);
  const [program, setProgram] = useState<ProgramRow | null>(null);
  const [weeks, setWeeks] = useState<WeekRow[]>([]);
  const [weekStatus, setWeekStatus] = useState<Record<string, WeekStatus>>({});
  const [weekId, setWeekId] = useState("");
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [statuses, setStatuses] = useState<Record<string, WorkoutLogRow["status"]>>({});
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Corregir o borrar una rutina ya realizada (part4x).
  const [deleteAsk, setDeleteAsk] = useState<SessionRow | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listClients().then(setClients).catch((e) => notify(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadSessions = async (wId: string) => {
    const ss = await listSessions(wId);
    setSessions(ss);
    const st = await getSessionStatuses(ss.map((s) => s.id));
    setStatuses(st);
    const status: WeekStatus = ss.length === 0 ? "empty" : ss.some((s) => (st[s.id] ?? "pending") !== "pending") ? "started" : "planned";
    setWeekStatus((prev) => ({ ...prev, [wId]: status }));
  };

  useEffect(() => {
    if (!clientId) {
      setProgram(null);
      setWeeks([]);
      setSessions([]);
      return;
    }
    setLoading(true);
    (async () => {
      try {
        const prog = await getActiveProgramForClient(clientId);
        setProgram(prog);
        if (prog) {
          const ws = await listWeeks(prog.id);
          setWeeks(ws);
          computeWeekStatuses(ws.map((w) => w.id)).then(setWeekStatus).catch(() => {});
          const firstWeek = ws[0]?.id ?? "";
          setWeekId(firstWeek);
          if (firstWeek) await loadSessions(firstWeek);
        } else {
          setWeeks([]);
          setWeekStatus({});
          setSessions([]);
        }
      } catch (e: any) {
        notify(e.message);
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  useEffect(() => {
    if (weekId) loadSessions(weekId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekId]);

  if (activeSessionId) {
    return (
      <TrainSession
        sessionId={activeSessionId}
        backLabel="Volver"
        onExit={async () => {
          setActiveSessionId(null);
          await loadSessions(weekId);
        }}
      />
    );
  }

  // Alumno nuevo que espera el pago de su cupo en FuerzaLab (part4a): no se puede entrenar con él todavía.
  const pendingSeat = !!clientId && !!clients.find((c) => c.id === clientId)?.seat_pending;

  return (
    <div className="page">
      <h1 style={{ marginBottom: 4 }}>Entrenar con un cliente</h1>
      <p className="note" style={{ marginBottom: 20 }}>
        Para cuando das la asesoría en persona: abre la rutina de tu cliente tú mismo y carga las series mientras lo acompañas. Queda guardado en su historial exactamente igual que si lo hubiera cargado él.
      </p>

      <div className="room-cta">
        <span>¿Tienes varios alumnos a la vez en la sala?</span>
        <button className="btn ghost" onClick={() => navigate(paths.trainerRoom)}>👥 Abrir una sala</button>
      </div>

      <div style={{ marginBottom: 20, maxWidth: 320 }}>
        <label className="field-label">Cliente</label>
        <SearchSelect className="input" value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">Selecciona un cliente</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
        </SearchSelect>
      </div>

      {!clientId && <p className="note">Elige un cliente para ver su programa activo.</p>}
      {pendingSeat && (
        <EmptyState title="Este alumno espera el pago de su cupo">
          Mientras su cupo de FuerzaLab no esté pago no se pueden registrar entrenamientos con él. Puedes ir armándole el plan;
          apenas se pague, queda habilitado. El detalle está en Configuración → Mi plan.
        </EmptyState>
      )}
      {!pendingSeat && minorLocked && (
        <EmptyState
          title="Falta la autorización de su tutor"
          action={{ label: "Ir a su ficha", onClick: () => navigate(paths.trainerClientDetail(clientId)) }}
        >
          Este alumno es menor de edad. Hasta que subas la autorización firmada de su madre, padre o tutor no se le pueden
          registrar entrenamientos, evaluaciones ni medidas. Sí puedes ir armándole el plan.
        </EmptyState>
      )}
      {clientId && !pendingSeat && !minorLocked && loading && <Loading />}
      {clientId && !pendingSeat && !minorLocked && !loading && !program && (
        <EmptyState title="Este alumno todavía no tiene un plan activo">
          Para entrenar con él, primero ármale su plan en Planificación y la rutina de cada día en el Constructor de rutinas.
        </EmptyState>
      )}

      {clientId && !pendingSeat && !minorLocked && !loading && program && (
        <>
          <p className="note" style={{ marginBottom: 14 }}>{program.name}</p>
          {weeks.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 18 }}>
              {weeks.map((w) => {
                const status = weekStatus[w.id] ?? "empty";
                return (
                  <button
                    key={w.id}
                    onClick={() => setWeekId(w.id)}
                    className="btn ghost"
                    title={WEEK_STATUS_LABEL[status]}
                    style={{ padding: "6px 14px", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 7, background: w.id === weekId ? "var(--pri)" : "transparent", color: w.id === weekId ? "#fff" : "var(--pri)" }}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: 99, background: WEEK_STATUS_COLOR[status], flex: "none", border: w.id === weekId ? "1px solid rgba(255,255,255,.6)" : "none" }} />
                    Semana {w.week_number}
                  </button>
                );
              })}
            </div>
          )}

          <div style={{ display: "grid", gap: 12 }}>
            {sessions.map((s) => {
              const status = statuses[s.id] ?? "pending";
              return (
                <div key={s.id} className="panel">
                  <div className="bd" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                    <div>
                      <b>{s.name}</b>
                      <div className="note">{STATUS_LABEL[status]}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {(status === "pending" || status === "in_progress") && (
                        <button
                          className="btn ghost"
                          style={{ fontSize: 12.5 }}
                          onClick={async () => {
                            await markSessionSkipped(s.id);
                            await loadSessions(weekId);
                            notify(`"${s.name}" marcada como saltada.`);
                          }}
                        >
                          Marcar como saltada
                        </button>
                      )}
                      {status === "completed" || status === "skipped" ? (
                        <>
                          <button
                            className="btn ghost"
                            style={{ fontSize: 12.5 }}
                            title="Borra las series, el esfuerzo y los comentarios: la rutina vuelve a quedar pendiente."
                            onClick={() => setDeleteAsk(s)}
                          >
                            🗑 Borrar registro
                          </button>
                          <button
                            className="btn"
                            disabled={busy}
                            title="Vuelve a abrir la rutina para completar o corregir series."
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await reopenSessionWorkout(s.id);
                                setActiveSessionId(s.id);
                              } catch (e: any) {
                                notify(e.message);
                              }
                              setBusy(false);
                            }}
                          >
                            ✏️ Corregir
                          </button>
                        </>
                      ) : (
                        <button className="btn" onClick={() => setActiveSessionId(s.id)}>
                          {status === "in_progress" ? "Continuar" : "Entrenar"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {sessions.length === 0 && <p className="note">Esta semana todavía no tiene rutinas armadas.</p>}
          </div>
        </>
      )}

      {deleteAsk && (
        <Modal title="Borrar el registro de esta rutina" onClose={() => setDeleteAsk(null)}>
          <p style={{ marginTop: 0 }}>
            Se borra todo lo que se cargó en <b>"{deleteAsk.name}"</b>: series, cargas, esfuerzo y comentarios. La rutina vuelve
            a quedar <b>pendiente</b>, como si no se hubiera hecho, y los récords y gráficos se recalculan.
          </p>
          <p className="note">Si solo hay que arreglar algún dato, usa mejor <b>✏️ Corregir</b>. Esto no se puede deshacer.</p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 14 }}>
            <button className="btn ghost" onClick={() => setDeleteAsk(null)}>Cancelar</button>
            <button
              className="btn danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await deleteSessionWorkoutRecord(deleteAsk.id);
                  notify(`Se borró el registro de "${deleteAsk.name}". Quedó pendiente otra vez.`);
                  setDeleteAsk(null);
                  await loadSessions(weekId);
                } catch (e: any) {
                  notify(e.message);
                }
                setBusy(false);
              }}
            >
              {busy ? "Borrando…" : "Borrar registro"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
