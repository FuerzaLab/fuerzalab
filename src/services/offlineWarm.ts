/**
 * Modo sin conexión: "deja lista" la semana del alumno mientras tiene señal.
 *
 * Hace, en segundo plano, las mismas consultas que hace la app al abrir y al
 * entrenar cada rutina de la semana. El service worker (public/sw.js) guarda
 * una copia de cada respuesta, así en el gimnasio, sin señal, la rutina se
 * abre igual: ejercicios, bloques, "Última vez", carga sugerida, alternativas
 * y notas. Se hace como mucho una vez cada 3 horas por semana de rutina.
 */
import { supabase } from "../lib/supabase";
import { rememberSessionClient } from "../lib/offlineQueue";
import { listSessionBlocks, listWorkoutExercises, listSetNotesForExercises } from "./sessions";
import { getLastPerformance, listSetLogs } from "./training";
import { listVariationsFor } from "./exercises";
import { getEffectiveGymUnits, getEquipmentNames } from "./units";

const EVERY_MS = 3 * 3600 * 1000;

export async function warmOfflineCache(params: { clientId: string; orgId: string | null; weekId: string; sessionIds: string[]; programId?: string | null }) {
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller || !navigator.onLine) return;
  const stampKey = `fl-warm:${params.clientId}:${params.weekId}`;
  try {
    const last = Number(localStorage.getItem(stampKey) || 0);
    if (Date.now() - last < EVERY_MS) return;
    localStorage.setItem(stampKey, String(Date.now()));
  } catch {
    /* nada */
  }

  const ignore = () => null;
  await Promise.all([getEffectiveGymUnits(params.clientId, params.orgId).catch(ignore), getEquipmentNames().catch(ignore)]);
  if (params.programId) await supabase.from("programs").select("*").eq("id", params.programId).maybeSingle().then(ignore, ignore);

  const exerciseIds = new Set<string>();
  for (const sessionId of params.sessionIds) {
    if (!navigator.onLine) return;
    rememberSessionClient(sessionId, params.clientId);
    try {
      // Las mismas consultas (y en la misma forma) que al abrir la rutina para entrenar.
      const { data: log } = await supabase
        .from("workout_logs")
        .select("id, session_id, client_id, status, started_at, completed_at, session_rpe, sensations, comments, duration_min")
        .eq("session_id", sessionId)
        .maybeSingle();
      const [, ex] = await Promise.all([listSessionBlocks(sessionId), listWorkoutExercises(sessionId)]);
      if (log?.id) await listSetLogs(log.id).catch(ignore);
      await supabase.from("sessions").select("program_id").eq("id", sessionId).maybeSingle().then(ignore, ignore);
      await listSetNotesForExercises(ex.map((e) => e.id)).catch(ignore);
      ex.forEach((e) => exerciseIds.add(e.exercise_id));
    } catch {
      /* esa rutina no se deja lista; las demás sí */
    }
  }
  const ids = [...exerciseIds];
  for (let i = 0; i < ids.length; i += 4) {
    if (!navigator.onLine) return;
    await Promise.all(
      ids.slice(i, i + 4).map((id) =>
        Promise.all([getLastPerformance(params.clientId, id, "").catch(ignore), listVariationsFor(id).catch(ignore)]),
      ),
    );
  }
}
