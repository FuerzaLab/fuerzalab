/**
 * Modo sin conexión: cola de cambios pendientes ("bandeja de salida").
 *
 * Cuando el alumno entrena sin señal, lo que carga (empezar la rutina, cada
 * serie y el cierre con su esfuerzo) se guarda aquí, en el celular, y se
 * envía solo, en el mismo orden, apenas vuelve la conexión. Mientras tanto
 * la app muestra esos datos como si ya estuvieran guardados.
 *
 * - Se guarda en localStorage, separado por usuario (si en el mismo celular
 *   entra otra persona, no se mezcla nada).
 * - Las filas nuevas llevan un id generado en el celular, así la base de
 *   datos recibe exactamente el mismo id: reintentar nunca duplica.
 * - Si la rutina ya se había empezado en otro celular, se usa la que ya
 *   existe y las series se cuelgan de esa.
 */
import { supabase } from "./supabase";

export interface QueuedLog {
  id: string;
  session_id: string;
  started_at: string;
  client_id: string | null;
}

export interface QueuedSet {
  id: string;
  /** true si la serie ya existía en el servidor (se actualiza en vez de crearse). */
  onServer: boolean;
  workout_log_id: string;
  workout_exercise_id: string;
  exercise_id: string;
  set_number: number;
  reps: number;
  load_kg: number | null;
  rir: number | null;
  completed: boolean;
  comment: string | null;
  load_unit: "kg" | "lb" | null;
  performed_at: string;
}

export interface QueuedFinish {
  workout_log_id: string;
  status: "completed" | "skipped";
  completed_at: string;
  session_rpe: number | null;
  comments: string | null;
  duration_min: number | null;
}

type Op =
  | { seq: number; kind: "log"; data: QueuedLog; error?: string }
  | { seq: number; kind: "set"; data: QueuedSet; error?: string }
  | { seq: number; kind: "finish"; data: QueuedFinish; error?: string };

export interface OutboxState {
  pending: number;
  sending: boolean;
  online: boolean;
  /** Último error que no es de conexión (por ejemplo, la rutina se borró). */
  failed: { seq: number; what: string; error: string }[];
}

let userKey = "anon";
const storeKey = () => `fl-outbox-v1:${userKey}`;
const listeners = new Set<(s: OutboxState) => void>();
let sending = false;

function read(): Op[] {
  try {
    const raw = localStorage.getItem(storeKey());
    return raw ? (JSON.parse(raw) as Op[]) : [];
  } catch {
    return [];
  }
}
function write(ops: Op[]) {
  try {
    if (ops.length) localStorage.setItem(storeKey(), JSON.stringify(ops));
    else localStorage.removeItem(storeKey());
  } catch {
    /* sin espacio: seguimos con lo que hay */
  }
  emit();
}

export function outboxState(): OutboxState {
  const ops = read();
  return {
    pending: ops.length,
    sending,
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    failed: ops
      .filter((o) => o.error)
      .map((o) => ({ seq: o.seq, what: o.kind === "set" ? "una serie" : o.kind === "log" ? "el inicio de una rutina" : "el cierre de una rutina", error: o.error! })),
  };
}
function emit() {
  const s = outboxState();
  listeners.forEach((fn) => fn(s));
}
export function subscribeOutbox(fn: (s: OutboxState) => void): () => void {
  listeners.add(fn);
  fn(outboxState());
  return () => listeners.delete(fn);
}

/** El usuario actual (lo llama AuthContext al iniciar o cambiar la sesión). */
export function setOutboxUser(id: string | null) {
  userKey = id ?? "anon";
  emit();
  if (id) void flushOutbox();
}

export const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
      });

/** ¿Es un problema de conexión (y no un error de datos)? */
export function isNetworkError(e: any): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const msg = String(e?.message ?? e ?? "");
  return /failed to fetch|networkerror|load failed|network request failed|fetch|timeout|offline/i.test(msg);
}

export const hasPending = () => read().length > 0;
/** Hay cambios esperando turno (sin contar los que la base de datos rechazó). */
export const hasQueued = () => read().some((o) => !o.error);

/** De qué alumno es cada rutina (para poder empezarla sin conexión). */
export function rememberSessionClient(sessionId: string, clientId: string | null | undefined) {
  if (!clientId) return;
  try {
    const m = JSON.parse(localStorage.getItem("fl-session-client") || "{}");
    if (m[sessionId] === clientId) return;
    m[sessionId] = clientId;
    localStorage.setItem("fl-session-client", JSON.stringify(m));
  } catch {
    /* nada */
  }
}
export function clientOfSession(sessionId: string): string | null {
  try {
    return JSON.parse(localStorage.getItem("fl-session-client") || "{}")[sessionId] ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- encolar

export function queueLog(data: QueuedLog) {
  const ops = read();
  if (!ops.some((o) => o.kind === "log" && o.data.session_id === data.session_id)) {
    ops.push({ seq: nextSeq(ops), kind: "log", data });
    write(ops);
  }
}

export function queueSet(data: QueuedSet) {
  const ops = read();
  // Si esa misma serie todavía no se envió, se reemplaza (queda la última versión).
  const i = ops.findIndex((o) => o.kind === "set" && o.data.id === data.id);
  if (i >= 0) ops[i] = { ...ops[i], data: { ...data, onServer: (ops[i] as any).data.onServer }, error: undefined } as Op;
  else ops.push({ seq: nextSeq(ops), kind: "set", data });
  write(ops);
}

export function queueFinish(data: QueuedFinish) {
  const ops = read().filter((o) => !(o.kind === "finish" && o.data.workout_log_id === data.workout_log_id));
  ops.push({ seq: nextSeq(ops), kind: "finish", data });
  write(ops);
}

const nextSeq = (ops: Op[]) => (ops.length ? Math.max(...ops.map((o) => o.seq)) + 1 : 1);

// ------------------------------------------------- lo pendiente, para mostrar

export function pendingLogForSession(sessionId: string): QueuedLog | null {
  const op = read().find((o) => o.kind === "log" && o.data.session_id === sessionId);
  return op ? (op.data as QueuedLog) : null;
}
export function isLocalLog(logId: string): boolean {
  return read().some((o) => o.kind === "log" && o.data.id === logId);
}
export function isQueuedSet(setId: string): boolean {
  return read().some((o) => o.kind === "set" && o.data.id === setId);
}
export function pendingSetsForLog(logId: string): QueuedSet[] {
  return read()
    .filter((o) => o.kind === "set" && o.data.workout_log_id === logId)
    .map((o) => o.data as QueuedSet);
}
export function pendingFinishForLog(logId: string): QueuedFinish | null {
  const op = read().find((o) => o.kind === "finish" && o.data.workout_log_id === logId);
  return op ? (op.data as QueuedFinish) : null;
}
/** Estado local de cada sesión con cambios sin enviar (para la lista de rutinas). */
export function pendingSessionStatuses(): Record<string, "in_progress" | "completed" | "skipped"> {
  const ops = read();
  const out: Record<string, "in_progress" | "completed" | "skipped"> = {};
  for (const o of ops) if (o.kind === "log") out[o.data.session_id] = "in_progress";
  for (const o of ops) {
    if (o.kind !== "finish") continue;
    const log = ops.find((x) => x.kind === "log" && x.data.id === o.data.workout_log_id) as any;
    const sid = log?.data.session_id ?? knownSessionOfLog[o.data.workout_log_id];
    if (sid) out[sid] = o.data.status;
  }
  return out;
}
/** Para rutinas que ya existían en el servidor: qué sesión es cada registro. */
const knownSessionOfLog: Record<string, string> = {};
export function rememberLogSession(logId: string, sessionId: string) {
  knownSessionOfLog[logId] = sessionId;
  try {
    const m = JSON.parse(localStorage.getItem("fl-log-sessions") || "{}");
    m[logId] = sessionId;
    localStorage.setItem("fl-log-sessions", JSON.stringify(m));
  } catch {
    /* nada */
  }
}
try {
  Object.assign(knownSessionOfLog, JSON.parse(localStorage.getItem("fl-log-sessions") || "{}"));
} catch {
  /* nada */
}

/** Descartar un cambio que la base de datos rechazó (no por conexión). */
export function discardOp(seq: number) {
  write(read().filter((o) => o.seq !== seq));
}

// ------------------------------------------------------------------ enviar

const isDup = (e: any) => e?.code === "23505" || /duplicate key/i.test(String(e?.message ?? ""));
const isJwt = (e: any) => /jwt/i.test(String(e?.message ?? "")) || e?.code === "PGRST301";

async function sendOne(op: Op): Promise<{ remap?: [string, string] }> {
  if (op.kind === "log") {
    const d = op.data;
    const { error } = await supabase.from("workout_logs").insert({ id: d.id, session_id: d.session_id, status: "in_progress", started_at: d.started_at });
    if (!error) return {};
    if (!isDup(error)) throw error;
    // Ya existía: o la creamos en un intento anterior, o se empezó en otro celular.
    const { data, error: e2 } = await supabase.from("workout_logs").select("id").eq("session_id", d.session_id).maybeSingle();
    if (e2) throw e2;
    if (data && data.id !== d.id) return { remap: [d.id, data.id] };
    return {};
  }
  if (op.kind === "set") {
    const d = op.data;
    const fields = {
      reps: d.reps,
      load_kg: d.load_kg,
      rir: d.rir,
      completed: d.completed,
      comment: d.comment,
      performed_at: d.performed_at,
      ...(d.load_unit ? { load_unit: d.load_unit } : {}),
    };
    if (d.onServer) {
      const { error } = await supabase.from("workout_set_logs").update(fields).eq("id", d.id);
      if (error) throw error;
      return {};
    }
    const { error } = await supabase.from("workout_set_logs").insert({
      id: d.id,
      workout_log_id: d.workout_log_id,
      workout_exercise_id: d.workout_exercise_id,
      exercise_id: d.exercise_id,
      set_number: d.set_number,
      ...fields,
    });
    if (!error) return {};
    if (!isDup(error)) throw error;
    const { error: e2 } = await supabase.from("workout_set_logs").update(fields).eq("id", d.id);
    if (e2) throw e2;
    return {};
  }
  const d = op.data;
  const { error } = await supabase
    .from("workout_logs")
    .update({ status: d.status, completed_at: d.completed_at, session_rpe: d.session_rpe, comments: d.comments, duration_min: d.duration_min })
    .eq("id", d.workout_log_id);
  if (error) throw error;
  return {};
}

/** Envía todo lo pendiente, en orden. Se detiene si se corta la conexión. */
export async function flushOutbox(): Promise<void> {
  if (sending || !read().length) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  sending = true;
  emit();
  try {
    let refreshed = false;
    for (;;) {
      const ops = read();
      const op = ops.find((o) => !o.error);
      if (!op) break;
      try {
        const { remap } = await sendOne(op);
        let rest = read().filter((o) => o.seq !== op.seq);
        if (remap) {
          const [from, to] = remap;
          rest = rest.map((o) =>
            (o.kind === "set" || o.kind === "finish") && o.data.workout_log_id === from ? ({ ...o, data: { ...o.data, workout_log_id: to } } as Op) : o,
          );
          if (op.kind === "log") rememberLogSession(to, op.data.session_id);
        }
        write(rest);
      } catch (e: any) {
        if (isNetworkError(e)) break;
        if (isJwt(e) && !refreshed) {
          refreshed = true;
          await supabase.auth.refreshSession().catch(() => null);
          continue;
        }
        // Error de datos: se marca y se sigue con lo demás.
        write(read().map((o) => (o.seq === op.seq ? ({ ...o, error: e?.message ?? "Error desconocido" } as Op) : o)));
      }
    }
  } finally {
    sending = false;
    emit();
  }
}

// Reintentos automáticos: al volver la señal, al volver a la app y cada 30 s.
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    emit();
    void flushOutbox();
  });
  window.addEventListener("offline", emit);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void flushOutbox();
  });
  window.setInterval(() => {
    if (read().length) void flushOutbox();
  }, 30000);
}
