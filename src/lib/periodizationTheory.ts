/**
 * Teoría de cada método de periodización, para mostrar al elegirlo
 * (Nuevo programa) y dentro del programa. Texto pensado para entrenadores:
 * concepto, cómo se mueven volumen e intensidad, para quién sirve, cuidados
 * y un ejemplo concreto. Las curvas (0–10) son ilustrativas, no prescriptivas.
 */
import type { ProgramMethod } from "../services/programs";

export interface MethodTheory {
  /** Una línea: la idea central. */
  tagline: string;
  /** El concepto, en 2–3 párrafos cortos. */
  concept: string[];
  /** Cómo se organizan volumen e intensidad. */
  howItWorks: string[];
  /** Para quién o para qué conviene. */
  bestFor: string[];
  /** Cuidados o limitaciones. */
  watchOut: string[];
  /** Ejemplo práctico (semana por semana o día por día). */
  example: { label: string; detail: string }[];
  exampleTitle: string;
  /** Curvas ilustrativas por semana (0–10). Vacías si no aplica. */
  curve?: { volume: number[]; intensity: number[]; labels: string[] };
  /** De dónde viene la idea. */
  origin: string;
}

export const METHOD_THEORY: Record<ProgramMethod, MethodTheory> = {
  simple: {
    tagline: "Una misma rutina que se repite y progresa de a poco, sin fases planificadas.",
    concept: [
      "No hay fases: el alumno repite una estructura de entrenamiento y la progresión se da sesión a sesión (más carga, más repeticiones o más series) según cómo responde.",
      "Funciona porque en principiantes casi cualquier estímulo un poco mayor que el anterior produce adaptación. La planificación a largo plazo pesa menos que la constancia y la técnica.",
    ],
    howItWorks: [
      "Volumen e intensidad se mantienen estables y suben de forma gradual.",
      "La regla de progresión típica es la doble progresión: llegar al máximo del rango de repeticiones en todas las series y recién ahí subir la carga.",
    ],
    bestFor: [
      "Principiantes (primeros 6–12 meses de entrenamiento serio).",
      "Personas que buscan salud y estado físico general.",
      "Alumnos con agenda irregular, donde planificar fases no tiene sentido.",
    ],
    watchOut: [
      "Con el tiempo el progreso se frena: si un alumno se estanca varias semanas, es momento de pasar a un método periodizado.",
      "Sin semanas de descarga programadas, conviene vigilar la fatiga (RPE alto, bienestar bajo).",
    ],
    exampleTitle: "Ejemplo: sentadilla 3×8–12",
    example: [
      { label: "Sesión 1", detail: "60 kg: 10, 9, 8 reps" },
      { label: "Sesión 2", detail: "60 kg: 12, 11, 10 reps" },
      { label: "Sesión 3", detail: "60 kg: 12, 12, 12 reps → subir" },
      { label: "Sesión 4", detail: "62,5 kg: 9, 8, 8 reps (vuelve a empezar)" },
    ],
    curve: { volume: [5, 5, 5.5, 5.5, 6, 6, 6.5, 6.5], intensity: [5, 5.3, 5.5, 5.8, 6, 6.3, 6.5, 6.8], labels: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"] },
    origin: "Es la base de las rutinas para principiantes (progresión lineal sesión a sesión y doble progresión).",
  },

  linear: {
    tagline: "De más volumen y menos carga, a menos volumen y más carga, semana a semana.",
    concept: [
      "También llamada periodización tradicional o clásica. El ciclo arranca con mucho volumen e intensidad moderada, y a medida que pasan las semanas el volumen baja y la intensidad sube, hasta llegar al pico de fuerza al final.",
      "La lógica es construir primero una base (trabajo, masa muscular, técnica) y después convertirla en fuerza máxima, cuando la fatiga acumulada ya bajó.",
    ],
    howItWorks: [
      "Volumen: alto al inicio, baja progresivamente.",
      "Intensidad: moderada al inicio (≈65–70 % 1RM), sube hasta ≈85–95 % 1RM.",
      "Las repeticiones bajan a medida que la carga sube (por ejemplo 12 → 10 → 8 → 6 → 4).",
      "Suele cerrar con una semana de descarga o de prueba.",
    ],
    bestFor: [
      "Principiantes avanzados e intermedios.",
      "Alumnos con un objetivo con fecha (una prueba, un test de 1RM, una competencia).",
      "Quien necesita un plan fácil de entender y de seguir.",
    ],
    watchOut: [
      "Las cualidades de la primera fase (volumen, hipertrofia) se pueden perder parcialmente al final, cuando ya no se entrenan.",
      "En avanzados, un solo pico por ciclo largo puede quedarse corto.",
    ],
    exampleTitle: "Ejemplo: bloque de 8 semanas",
    example: [
      { label: "Semanas 1–2", detail: "4×12 al 65–70 % 1RM" },
      { label: "Semanas 3–4", detail: "4×10 al 70–75 %" },
      { label: "Semanas 5–6", detail: "4×6 al 80–85 %" },
      { label: "Semana 7", detail: "3×3 al 88–92 %" },
      { label: "Semana 8", detail: "Descarga o test de 1RM" },
    ],
    curve: { volume: [9, 9, 8, 8, 6, 6, 4, 2.5], intensity: [4.5, 4.8, 5.5, 5.8, 7, 7.3, 8.8, 6], labels: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"] },
    origin: "Modelo clásico de periodización (Matveyev, década de 1960), adaptado al entrenamiento de fuerza por Stone y colaboradores.",
  },

  undulating: {
    tagline: "Volumen e intensidad cambian dentro de la misma semana, de un día a otro.",
    concept: [
      "En lugar de dedicar semanas enteras a un objetivo, cada sesión de la semana tiene un énfasis distinto: un día pesado, uno de hipertrofia y otro de potencia o técnica, por ejemplo.",
      "Así se entrenan varias cualidades a la vez y ninguna se pierde. El cambio frecuente de estímulo también hace el plan más variado para el alumno.",
    ],
    howItWorks: [
      "Ondulación diaria (DUP): cada día de la semana cambia el rango de repeticiones e intensidad.",
      "Ondulación semanal: el énfasis cambia de semana a semana (una de volumen, una de intensidad, una de descarga…).",
      "A lo largo del ciclo, cada tipo de día progresa por su cuenta (más carga en el día pesado, más repeticiones en el de volumen).",
    ],
    bestFor: [
      "Intermedios y avanzados que buscan fuerza e hipertrofia al mismo tiempo.",
      "Alumnos que se aburren con la repetición.",
      "Deportistas en temporada, que necesitan mantener varias cualidades.",
    ],
    watchOut: [
      "Más difícil de programar y de seguir: el alumno tiene que tener claro qué tipo de día le toca.",
      "Si los días pesados quedan muy juntos, la recuperación se complica: ordena la semana pensando en la fatiga.",
    ],
    exampleTitle: "Ejemplo: semana de ondulación diaria",
    example: [
      { label: "Lunes · Hipertrofia", detail: "4×10 al 70 % 1RM, RIR 2" },
      { label: "Miércoles · Fuerza", detail: "5×5 al 80–85 %, RIR 2" },
      { label: "Viernes · Potencia", detail: "6×3 al 60–70 %, máxima velocidad" },
    ],
    curve: { volume: [8, 5, 3, 8, 5, 3, 8, 5], intensity: [5, 7.5, 6, 5.3, 7.8, 6.2, 5.5, 8], labels: ["L", "X", "V", "L", "X", "V", "L", "X"] },
    origin: "Propuesta por Poliquin (1988) y estudiada por Rhea y colaboradores (2002), entre otros.",
  },

  block: {
    tagline: "Bloques cortos y concentrados, cada uno enfocado en una cualidad, en secuencia.",
    concept: [
      "El ciclo se divide en bloques de 2 a 6 semanas. Cada bloque se concentra en pocas cualidades (por ejemplo, volumen e hipertrofia), y el siguiente aprovecha lo construido para enfocarse en otra (fuerza máxima, potencia).",
      "La idea es que un estímulo concentrado produce más adaptación que repartir el esfuerzo entre muchas cualidades a la vez, y que las adaptaciones de un bloque se mantienen un tiempo (efecto residual) mientras se trabaja el siguiente.",
    ],
    howItWorks: [
      "Cada bloque tiene un objetivo, una duración y su propio rango de volumen e intensidad.",
      "Bloques típicos: acumulación (volumen alto), transformación (fuerza, intensidad alta), realización o pico (volumen bajo, intensidad muy alta).",
      "Entre bloques suele haber una semana de descarga.",
    ],
    bestFor: [
      "Intermedios avanzados y avanzados.",
      "Deportistas con varias competencias en el año (varios picos).",
      "Planificaciones de pretemporada y temporada (por ejemplo, fútbol).",
    ],
    watchOut: [
      "Las cualidades que no se entrenan en un bloque se pierden si el bloque se alarga demasiado.",
      "Requiere planificar bien el orden y la duración de cada bloque.",
    ],
    exampleTitle: "Ejemplo: ciclo de 10 semanas",
    example: [
      { label: "Bloque 1 · Hipertrofia (4 sem.)", detail: "Volumen alto: 4–5×8–12, RIR 2–3" },
      { label: "Bloque 2 · Fuerza (4 sem.)", detail: "4×4–6 al 80–87 % 1RM" },
      { label: "Bloque 3 · Pico (2 sem.)", detail: "3×1–3 al 90 %+, volumen bajo" },
    ],
    curve: { volume: [8.5, 9, 9, 8, 6, 6, 5.5, 5, 3, 2], intensity: [5, 5.2, 5.5, 5.5, 7.3, 7.5, 7.8, 8, 9, 9.3], labels: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10"] },
    origin: "Desarrollada por Verkhoshansky e Issurin a partir de la experiencia con deportistas de élite.",
  },

  atr: {
    tagline: "Tres bloques en secuencia: Acumulación, Transformación y Realización.",
    concept: [
      "Es un modelo de periodización por bloques con tres fases fijas que se repiten en ciclos cortos (de 6 a 10 semanas en total). Cada ciclo termina con un pico de rendimiento.",
      "Acumulación construye la base (volumen alto); Transformación convierte esa base en la cualidad específica (fuerza máxima, potencia); Realización baja la fatiga para expresar el rendimiento.",
    ],
    howItWorks: [
      "Acumulación (≈3–4 semanas): volumen alto, intensidad moderada (70–78 % 1RM).",
      "Transformación (≈2–3 semanas): volumen medio, intensidad alta (80–90 % 1RM).",
      "Realización (≈1–2 semanas): volumen bajo, intensidad muy alta (90–95 % 1RM). Puede cerrar con un test.",
      "FuerzaLab crea las tres fases solas con valores sugeridos que puedes editar.",
    ],
    bestFor: [
      "Deportistas que necesitan varios picos en el año.",
      "Alumnos con un objetivo puntual (test de fuerza, prueba física).",
      "Intermedios y avanzados.",
    ],
    watchOut: [
      "Ciclos cortos: si un alumno falta mucho, la secuencia pierde sentido.",
      "La realización es breve: no la alargues, porque el efecto de la base se va perdiendo.",
    ],
    exampleTitle: "Ejemplo: ciclo de 9 semanas",
    example: [
      { label: "Acumulación (4 sem.)", detail: "4×8–10 al 70–75 %, RIR 2–3" },
      { label: "Transformación (3 sem.)", detail: "4×4–6 al 80–88 %" },
      { label: "Realización (2 sem.)", detail: "Volumen −40 %, 3×1–3 al 90–95 %; test al final" },
    ],
    curve: { volume: [8.5, 9, 9, 8.5, 6, 6, 5.5, 3, 2], intensity: [5.5, 5.5, 5.8, 6, 7.5, 7.8, 8, 9, 9.5], labels: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"] },
    origin: "Modelo ATR de Issurin y Kaverin (década de 1980), dentro de la periodización por bloques.",
  },

  custom: {
    tagline: "Tú defines los bloques, su orden y su duración.",
    concept: [
      "Sirve cuando ningún modelo encaja tal cual: combinar ideas (por ejemplo, bloques con ondulación diaria dentro), adaptar el plan al calendario de un deportista o al de un alumno con poco tiempo.",
      "La regla de oro sigue siendo la misma de cualquier periodización: progresión, variación planificada y manejo de la fatiga.",
    ],
    howItWorks: [
      "Creas los bloques que quieras, con su objetivo, duración, volumen e intensidad.",
      "Puedes mezclar enfoques: un bloque de hipertrofia ondulante, otro de fuerza lineal, semanas de descarga donde las necesites.",
    ],
    bestFor: [
      "Entrenadores con experiencia que ya tienen su propio sistema.",
      "Casos especiales: lesiones, calendarios competitivos irregulares, adultos mayores.",
    ],
    watchOut: [
      "Sin un modelo detrás es fácil olvidar las descargas o progresar demasiado rápido: anota en cada bloque su criterio de progresión.",
    ],
    exampleTitle: "Ejemplo: deportista en temporada",
    example: [
      { label: "Pretemporada (6 sem.)", detail: "Bloque de fuerza base, 3 sesiones por semana" },
      { label: "Temporada (16 sem.)", detail: "2 sesiones de mantenimiento: 1 pesada, 1 de potencia" },
      { label: "Cada 4 semanas", detail: "Semana de descarga según el calendario de partidos" },
    ],
    origin: "Combina principios de los modelos clásicos según el criterio del entrenador.",
  },
};

/** Ideas comunes a todos los métodos (se muestran al pie). */
export const PERIODIZATION_PRINCIPLES =
  "Más allá del método, lo que más pesa en los resultados es entrenar con suficiente volumen, progresar la carga de forma gradual, manejar la fatiga y ser constante. La periodización es la forma de organizar esos principios en el tiempo.";
