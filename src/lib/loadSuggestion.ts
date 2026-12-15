/**
 * Sugerencia de carga para la próxima sesión de un ejercicio.
 *
 * Mira lo que el alumno hizo la ÚLTIMA vez (repeticiones, carga y RIR de cada
 * serie) y lo que pide la rutina de hoy (rango de repeticiones y RIR), y
 * propone con qué carga arrancar:
 *
 *  - Con RIR registrado (lo normal: el alumno lo anota en cada serie), estima
 *    su 1RM del día con la serie más exigente (Epley ajustado por RIR:
 *    1RM ≈ carga × (1 + (reps + RIR) / 30)) y calcula la carga que le deja
 *    hacer el mínimo de repeticiones de hoy con el RIR pedido. Es la misma
 *    idea de autorregulación por RPE/RIR que usan Helms y Tuchscherer.
 *  - Sin RIR: doble progresión. Si completó el máximo del rango en todas las
 *    series, sube; si quedó lejos del mínimo, baja; si no, repite la carga y
 *    busca una repetición más.
 *
 * Límites de seguridad: nunca cambia más de un 10 % de una vez, redondea a
 * los discos/mancuernas habituales (2,5 kg o 1 kg; 5 lb o 2,5 lb) y no sugiere
 * nada si no hay datos suficientes. La carga que escribe el entrenador SIEMPRE
 * manda sobre la sugerencia.
 */

export interface PastSet {
  reps: number;
  loadKg: number | null;
  rir?: number | null;
  rpe?: number | null;
}

export interface LoadTarget {
  repsMin: number | null;
  repsMax: number | null;
  rir: number | null;
  rpe?: number | null;
}

export type SuggestionTrend = "up" | "same" | "down";

export interface LoadSuggestion {
  /** Carga sugerida para la serie más pesada, en kg. */
  kg: number;
  /** Carga más pesada de la última vez, en kg. */
  lastKg: number;
  /** Factor a aplicar a cada serie de la última vez (respeta pirámides). */
  factor: number;
  trend: SuggestionTrend;
  /** Explicación corta, para el alumno y el entrenador. */
  reason: string;
}

const KG_PER_LB = 0.45359237;
const MAX_CHANGE = 0.1;

const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString("es", { maximumFractionDigits: 1 });

/** Redondea a lo que se puede cargar de verdad, en la unidad que usa el alumno. */
export function roundLoad(kg: number, unit: "kg" | "lb" = "kg"): number {
  if (unit === "lb") {
    const lb = kg / KG_PER_LB;
    const step = lb < 45 ? 2.5 : 5;
    return (Math.round(lb / step) * step) * KG_PER_LB;
  }
  const step = kg < 20 ? 1 : 2.5;
  return Math.round(kg / step) * step;
}

function stepFor(kg: number, unit: "kg" | "lb"): number {
  if (unit === "lb") return (kg / KG_PER_LB < 45 ? 2.5 : 5) * KG_PER_LB;
  return kg < 20 ? 1 : 2.5;
}

const effortRir = (s: PastSet): number | null => {
  if (s.rir != null && Number.isFinite(Number(s.rir))) return Math.max(0, Number(s.rir));
  if (s.rpe != null && Number.isFinite(Number(s.rpe))) return Math.max(0, 10 - Number(s.rpe));
  return null;
};

const e1rm = (kg: number, reps: number, rir: number) => kg * (1 + (reps + rir) / 30);

export function suggestLoad(past: PastSet[] | null | undefined, target: LoadTarget, unit: "kg" | "lb" = "kg"): LoadSuggestion | null {
  const work = (past ?? []).filter((s) => s.loadKg != null && Number(s.loadKg) > 0 && s.reps > 0);
  if (!work.length) return null;

  const lastKg = Math.max(...work.map((s) => Number(s.loadKg)));
  const lo = target.repsMin ?? target.repsMax ?? null;
  const hi = target.repsMax ?? target.repsMin ?? null;
  const targetRir = target.rir != null ? Number(target.rir) : target.rpe != null ? 10 - Number(target.rpe) : 2;
  const step = stepFor(lastKg, unit);

  const top = [...work].sort((a, b) => Number(b.loadKg) - Number(a.loadKg) || b.reps - a.reps)[0];
  const heavySets = work.filter((s) => Number(s.loadKg) === lastKg);
  const minReps = Math.min(...heavySets.map((s) => s.reps));
  const withRir = heavySets.filter((s) => effortRir(s) != null);

  const show = (v: number) => `${fmt(unit === "lb" ? v / KG_PER_LB : v)} ${unit}`;
  let raw: number;
  let reason: string;

  if (withRir.length && lo != null) {
    // La serie más exigente: la de menor 1RM estimado (la que más le costó).
    const est = Math.min(...withRir.map((s) => e1rm(Number(s.loadKg), s.reps, effortRir(s)!)));
    raw = est / (1 + (lo + targetRir) / 30);
    const r = withRir.find((s) => e1rm(Number(s.loadKg), s.reps, effortRir(s)!) === est)!;
    reason = `La vez pasada: ${r.reps} reps con ${show(Number(r.loadKg))} dejando ${fmt(effortRir(r)!)} en reserva. Para ${lo}${hi && hi !== lo ? `–${hi}` : ""} reps con RIR ${fmt(targetRir)}`;
  } else if (lo != null && hi != null) {
    if (minReps >= hi) {
      raw = lastKg + step;
      reason = `La vez pasada completaste ${hi} reps en todas las series`;
    } else if (minReps < lo - 1) {
      raw = lastKg * 0.95;
      reason = `La vez pasada no llegaste a ${lo} reps`;
    } else {
      raw = lastKg;
      reason = `Repite la carga y busca una repetición más (hasta ${hi})`;
    }
  } else {
    // Sin rango de repeticiones ni RIR: repetir lo de la última vez.
    raw = lastKg;
    reason = `Lo mismo que la vez pasada (${top.reps} reps)`;
  }

  // Límite de seguridad y redondeo.
  raw = Math.min(lastKg * (1 + MAX_CHANGE), Math.max(lastKg * (1 - MAX_CHANGE), raw));
  let kg = roundLoad(raw, unit);
  // Cambios menores a medio disco: no vale la pena moverse.
  if (Math.abs(raw - lastKg) < step / 2) kg = lastKg;
  if (kg <= 0) return null;

  const trend: SuggestionTrend = kg > lastKg + 0.01 ? "up" : kg < lastKg - 0.01 ? "down" : "same";
  if (withRir.length && lo != null) {
    reason += trend === "up" ? ", conviene subir." : trend === "down" ? ", conviene bajar un poco." : ", la misma carga está bien.";
  } else if (!reason.endsWith(")")) {
    reason += trend === "up" ? ": toca subir." : trend === "down" ? ": mejor bajar un poco." : ".";
  } else {
    reason += ".";
  }

  return { kg, lastKg, factor: kg / lastKg, trend, reason };
}

/** Texto corto para mostrar el cambio: "↑ +2,5 kg", "= igual", "↓ −2,5 kg". */
export function trendLabel(s: LoadSuggestion, unit: "kg" | "lb" = "kg"): string {
  const diff = s.kg - s.lastKg;
  const v = unit === "lb" ? diff / KG_PER_LB : diff;
  if (s.trend === "same") return "= igual que la vez pasada";
  return `${s.trend === "up" ? "↑ +" : "↓ −"}${fmt(Math.abs(v))} ${unit}`;
}
