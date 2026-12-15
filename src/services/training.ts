import { supabase } from "../lib/supabase";
import type { ProgramRow } from "./programs";

export interface WorkoutLogRow {
  id: string;
  session_id: string;
  client_id: string;
  status: "pending" | "in_progress" | "completed" | "skipped";
  started_at: string | null;
  completed_at: string | null;
  session_rpe: number | null;
  sensations: string | null;
  comments: string | null;
  duration_min: number | null;
}

export interface SetLogRow {
  id: string;
  workout_log_id: string;
  workout_exercise_id: string | null;
  exercise_id: string;
  set_number: number;
  reps: number;
  load_kg: number | null;
  rir: number | null;
  completed: boolean;
  comment: string | null;
  /** En qué unidad se cargó (part3v). null = kg. La carga siempre está en load_kg. */
  load_unit?: "kg" | "lb" | null;
}

/**
 * El plan que el alumno tiene "en curso" (el que ve en su app y con el que
 * entrena el entrenador):
 *  1. Si está haciendo una rutina ahora (empezada en las últimas 12 horas y
 *     sin terminar), el plan de esa rutina — aunque se haya cerrado o haya un
 *     plan más nuevo: nunca se le corta una rutina a la mitad.
 *  2. Si no, el plan activo más nuevo; pero si ese plan está EN ESPERA
 *     (part4s) y el anterior todavía tiene rutinas sin hacer, el anterior.
 */
export async function getActiveProgramForClient(clientId: string): Promise<ProgramRow | null> {
  const { data, error } = await supabase
    .from("programs")
    .select("*")
    .eq("client_id", clientId)
    .eq("is_template", false)
    .in("status", ["active", "completed"])
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw error;
  const all = (data ?? []) as ProgramRow[];
  if (!all.length) return null;

  // 1. Una rutina a la mitad.
  const since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
  const { data: live } = await supabase
    .from("workout_logs")
    .select("started_at, sessions(program_id)")
    .eq("client_id", clientId)
    .eq("status", "in_progress")
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const liveProgram = (live as any)?.sessions?.program_id as string | undefined;
  const inProgress = liveProgram ? all.find((p) => p.id === liveProgram) : undefined;
  if (inProgress) return inProgress;

  // 2. El más nuevo, salvo que esté en espera de que termine el anterior.
  const actives = all.filter((p) => p.status === "active");
  if (!actives.length) return null;
  let i = 0;
  while (actives[i].queued && i + 1 < actives.length && !(await programFinished(actives[i + 1]))) i++;
  return actives[i];
}

/** ¿Ya no le queda ninguna rutina por hacer en este plan? Las rutinas fijas nunca terminan solas. */
export async function programFinished(program: Pick<ProgramRow, "id" | "plan_mode">): Promise<boolean> {
  if (program.plan_mode === "fixed") return false;
  const { data, error } = await supabase.from("sessions").select("id").eq("program_id", program.id);
  if (error) return false;
  const ids = (data ?? []).map((s: any) => s.id as string);
  if (!ids.length) return true;
  const st = await getSessionStatuses(ids);
  return ids.every((id) => st[id] === "completed" || st[id] === "skipped");
}

/** Cuántas rutinas le quedan por hacer en un plan (null si son rutinas fijas). */
export async function pendingSessionsCount(program: Pick<ProgramRow, "id" | "plan_mode">): Promise<number | null> {
  if (program.plan_mode === "fixed") return null;
  const { data, error } = await supabase.from("sessions").select("id").eq("program_id", program.id);
  if (error) return 0;
  const ids = (data ?? []).map((s: any) => s.id as string);
  if (!ids.length) return 0;
  const st = await getSessionStatuses(ids);
  return ids.filter((id) => st[id] !== "completed" && st[id] !== "skipped").length;
}

/** Si el cliente ya completó alguna rutina hoy, devuelve el nombre de esa sesión; si no, null. Para el límite de una rutina por día. */
export async function getTodayCompletedSessionName(clientId: string): Promise<string | null> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const { data, error } = await supabase
    .from("workout_logs")
    .select("completed_at, sessions(name)")
    .eq("client_id", clientId)
    .eq("status", "completed")
    .gte("completed_at", todayStart.toISOString())
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as any)?.sessions?.name ?? null;
}

/** Trae (o crea si no existe) el registro de ejecución de una sesión. Una sesión solo puede tener un registro. */
export async function getOrCreateWorkoutLog(sessionId: string): Promise<WorkoutLogRow> {
  const { data: existing, error: selErr } = await supabase
    .from("workout_logs")
    .select("id, session_id, client_id, status, started_at, completed_at, session_rpe, sensations, comments, duration_min")
    .eq("session_id", sessionId)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) return existing as WorkoutLogRow;

  const { data: created, error: insErr } = await supabase
    .from("workout_logs")
    .insert({ session_id: sessionId, status: "in_progress", started_at: new Date().toISOString() })
    .select("id, session_id, client_id, status, started_at, completed_at, session_rpe, sensations, comments, duration_min")
    .single();
  if (insErr) throw insErr;
  return created as WorkoutLogRow;
}

export interface LastPerformance {
  date: string;
  bySet: Record<number, { reps: number; loadKg: number | null; unit: "kg" | "lb"; rir?: number | null; rpe?: number | null }>;
}

/**
 * Busca la sesión anterior más reciente (distinta a la actual) donde el
 * cliente entrenó este mismo ejercicio, y devuelve lo que hizo en cada
 * serie — para que lo vea mientras entrena y decida si repetir o subir.
 * null si nunca lo entrenó antes.
 */
export async function getLastPerformance(clientId: string, exerciseId: string, excludeWorkoutLogId: string): Promise<LastPerformance | null> {
  const { data, error } = await supabase
    .from("workout_set_logs")
    .select("*")
    .eq("client_id", clientId)
    .eq("exercise_id", exerciseId)
    .eq("completed", true)
    .neq("workout_log_id", excludeWorkoutLogId)
    .order("performed_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  if (!data?.length) return null;

  const mostRecentLogId = data[0].workout_log_id;
  const bySet: LastPerformance["bySet"] = {};
  for (const row of data) {
    if (row.workout_log_id !== mostRecentLogId) continue;
    bySet[row.set_number] = { reps: row.reps, loadKg: row.load_kg, unit: (row as any).load_unit === "lb" ? "lb" : "kg", rir: (row as any).rir, rpe: (row as any).rpe };
  }
  return { date: data[0].performed_at, bySet };
}

/**
 * Lo que hizo el alumno la última vez en cada ejercicio (todas las series de
 * esa sesión), para calcular la sugerencia de carga en el Constructor.
 */
export async function lastPerformanceByExercise(clientId: string, exerciseIds: string[]): Promise<Record<string, LastPerformance>> {
  const ids = [...new Set(exerciseIds)];
  if (!clientId || !ids.length) return {};
  const { data, error } = await supabase
    .from("workout_set_logs")
    .select("exercise_id, workout_log_id, set_number, reps, load_kg, load_unit, rir, rpe, performed_at")
    .eq("client_id", clientId)
    .in("exercise_id", ids)
    .eq("completed", true)
    .order("performed_at", { ascending: false })
    .limit(1500);
  if (error) return {};
  const out: Record<string, LastPerformance & { log: string }> = {};
  for (const r of (data ?? []) as any[]) {
    const cur = out[r.exercise_id] ?? (out[r.exercise_id] = { date: r.performed_at, bySet: {}, log: r.workout_log_id });
    if (cur.log !== r.workout_log_id) continue;
    cur.bySet[r.set_number] = { reps: r.reps, loadKg: r.load_kg, unit: r.load_unit === "lb" ? "lb" : "kg", rir: r.rir, rpe: r.rpe };
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { date: v.date, bySet: v.bySet }]));
}

/**
 * La carga de la última vez que el alumno hizo cada ejercicio (la serie más
 * pesada de esa sesión), para mostrarla en el Constructor cuando la carga
 * está vacía. exerciseIds: los ejercicios de la rutina.
 */
export async function lastLoadsByExercise(
  clientId: string,
  exerciseIds: string[],
): Promise<Record<string, { kg: number; unit: "kg" | "lb"; date: string }>> {
  const ids = [...new Set(exerciseIds)];
  if (!clientId || !ids.length) return {};
  const { data, error } = await supabase
    .from("workout_set_logs")
    .select("exercise_id, workout_log_id, load_kg, load_unit, performed_at")
    .eq("client_id", clientId)
    .in("exercise_id", ids)
    .eq("completed", true)
    .not("load_kg", "is", null)
    .order("performed_at", { ascending: false })
    .limit(1000);
  if (error) return {};
  const out: Record<string, { kg: number; unit: "kg" | "lb"; date: string; log: string }> = {};
  for (const r of (data ?? []) as any[]) {
    const kg = Number(r.load_kg);
    if (!(kg > 0)) continue;
    const cur = out[r.exercise_id];
    if (!cur) out[r.exercise_id] = { kg, unit: r.load_unit === "lb" ? "lb" : "kg", date: r.performed_at, log: r.workout_log_id };
    else if (cur.log === r.workout_log_id && kg > cur.kg) cur.kg = kg; // la serie más pesada de esa misma sesión
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { kg: v.kg, unit: v.unit, date: v.date }]));
}

export async function listSetLogs(workoutLogId: string): Promise<SetLogRow[]> {
  const { data, error } = await supabase
    .from("workout_set_logs")
    .select("*")
    .eq("workout_log_id", workoutLogId);
  if (error) throw error;
  return (data ?? []) as SetLogRow[];
}

/** Guarda (crea o actualiza) una serie puntual de un ejercicio. */
export async function upsertSetLog(params: {
  existingId?: string;
  workoutLogId: string;
  workoutExerciseId: string;
  exerciseId: string;
  setNumber: number;
  reps: number;
  loadKg: number | null;
  rir: number | null;
  completed: boolean;
  comment?: string | null;
  /** Unidad en que se cargó (la carga va igual en kg en loadKg). */
  loadUnit?: "kg" | "lb";
}): Promise<SetLogRow> {
  try {
    return await upsertSetLogRaw(params, true);
  } catch (e: any) {
    // Si todavía no se corrió part3v_migration.sql, la columna load_unit no
    // existe: se guarda igual, en kg, sin la unidad (solo se pierde el dato
    // de en qué unidad se cargó, la carga queda bien).
    if (/load_unit/.test(e?.message ?? "") && params.loadUnit !== "lb") return upsertSetLogRaw(params, false);
    if (/load_unit/.test(e?.message ?? "")) throw new Error("Para cargar en libras falta correr part3v_migration.sql en Supabase.");
    throw e;
  }
}

async function upsertSetLogRaw(
  params: Parameters<typeof upsertSetLog>[0],
  withUnit: boolean,
): Promise<SetLogRow> {
  const unitField = withUnit ? { load_unit: params.loadUnit === "lb" ? "lb" : params.loadUnit === "kg" ? "kg" : null } : {};
  if (params.existingId) {
    const { data, error } = await supabase
      .from("workout_set_logs")
      .update({
        reps: params.reps,
        load_kg: params.loadKg,
        rir: params.rir,
        completed: params.completed,
        comment: params.comment ?? null,
        performed_at: new Date().toISOString(),
        ...unitField,
      })
      .eq("id", params.existingId)
      .select("*")
      .single();
    if (error) throw error;
    return data as SetLogRow;
  }
  const { data, error } = await supabase
    .from("workout_set_logs")
    .insert({
      workout_log_id: params.workoutLogId,
      workout_exercise_id: params.workoutExerciseId,
      exercise_id: params.exerciseId,
      set_number: params.setNumber,
      reps: params.reps,
      load_kg: params.loadKg,
      rir: params.rir,
      completed: params.completed,
      comment: params.comment ?? null,
      ...unitField,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as SetLogRow;
}

export async function completeWorkout(params: {
  workoutLogId: string;
  sessionRpe: number | null;
  comments: string;
  startedAt: string | null;
  /** Si la rutina se reabrió para corregirla (part4x), se conserva la duración original. */
  previousDurationMin?: number | null;
}): Promise<void> {
  const now = new Date();
  const durationMin = params.previousDurationMin != null ? params.previousDurationMin : params.startedAt ? Math.max(1, Math.round((now.getTime() - new Date(params.startedAt).getTime()) / 60000)) : null;
  const { error } = await supabase
    .from("workout_logs")
    .update({
      status: "completed",
      completed_at: now.toISOString(),
      session_rpe: params.sessionRpe,
      comments: params.comments || null,
      duration_min: durationMin,
    })
    .eq("id", params.workoutLogId);
  if (error) throw error;
}

/**
 * El entrenador marca una rutina como saltada — por ejemplo si el cliente
 * nunca la va a completar (una lesión, un viaje) y quedó trabada una
 * semana anterior. Resuelve el aviso de "semana sin terminar" sin que el
 * cliente tenga que forzar nada.
 */
export async function markSessionSkipped(sessionId: string): Promise<void> {
  const log = await getOrCreateWorkoutLog(sessionId);
  const { error } = await supabase.from("workout_logs").update({ status: "skipped", completed_at: new Date().toISOString() }).eq("id", log.id);
  if (error) throw error;
}

/**
 * Reabre una rutina terminada para completar o corregir series (part4x).
 * Alumno: hasta 24 h después de terminarla por primera vez. Entrenador: siempre.
 */
export async function reopenWorkout(workoutLogId: string): Promise<void> {
  const { error } = await supabase.rpc("reopen_workout", { p_log: workoutLogId });
  if (error) throw error;
}

/** Reabre la rutina de una sesión (busca su registro). */
export async function reopenSessionWorkout(sessionId: string): Promise<void> {
  const log = await getOrCreateWorkoutLog(sessionId);
  await reopenWorkout(log.id);
}

/**
 * El entrenador borra el registro entero de una rutina realizada (series,
 * esfuerzo, comentarios). La rutina vuelve a quedar pendiente y los récords
 * se recalculan solos (part4x).
 */
export async function deleteSessionWorkoutRecord(sessionId: string): Promise<void> {
  const { data, error } = await supabase.from("workout_logs").select("id").eq("session_id", sessionId).maybeSingle();
  if (error) throw error;
  if (!data) return;
  const { error: delErr } = await supabase.rpc("delete_workout_record", { p_log: data.id });
  if (delErr) throw delErr;
}

/** Cuándo se terminó cada sesión (para saber si el alumno todavía puede corregirla). */
export async function getSessionCompletedAt(sessionIds: string[]): Promise<Record<string, string>> {
  if (!sessionIds.length) return {};
  const { data, error } = await supabase
    .from("workout_logs")
    .select("session_id, completed_at")
    .in("session_id", sessionIds)
    .eq("status", "completed");
  if (error) throw error;
  const out: Record<string, string> = {};
  for (const row of data ?? []) if (row.completed_at) out[row.session_id] = row.completed_at;
  return out;
}

/** Estado (pendiente/en curso/completada) de cada sesión de una semana, para mostrar en la lista. */
export async function getSessionStatuses(sessionIds: string[]): Promise<Record<string, WorkoutLogRow["status"]>> {
  if (!sessionIds.length) return {};
  const { data, error } = await supabase.from("workout_logs").select("session_id, status").in("session_id", sessionIds);
  if (error) throw error;
  const out: Record<string, WorkoutLogRow["status"]> = {};
  for (const row of data ?? []) out[row.session_id] = row.status;
  return out;
}
