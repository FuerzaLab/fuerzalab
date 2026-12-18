import { useState } from "react";
import type { ProgramMethod } from "../services/programs";
import { METHOD_THEORY, PERIODIZATION_PRINCIPLES } from "../lib/periodizationTheory";

/** Curvas ilustrativas de volumen e intensidad (0–10). */
function Curve({ volume, intensity, labels }: { volume: number[]; intensity: number[]; labels: string[] }) {
  const W = 320;
  const H = 120;
  const pad = { l: 8, r: 8, t: 10, b: 20 };
  const n = labels.length;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, n - 1);
  const y = (v: number) => pad.t + (1 - v / 10) * (H - pad.t - pad.b);
  const path = (arr: number[]) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <div className="mt-curve">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Cómo cambian el volumen y la intensidad">
        {[2.5, 5, 7.5].map((g) => (
          <line key={g} x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} stroke="currentColor" strokeOpacity={0.08} />
        ))}
        <path d={path(volume)} fill="none" stroke="var(--pri)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        <path d={path(intensity)} fill="none" stroke="var(--bad)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        {labels.map((l, i) => (
          <text key={i} x={x(i)} y={H - 5} textAnchor="middle" fontSize="10" fill="currentColor" fillOpacity={0.55}>
            {l}
          </text>
        ))}
      </svg>
      <div className="mt-legend">
        <span><i style={{ background: "var(--pri)" }} /> Volumen</span>
        <span><i style={{ background: "var(--bad)" }} /> Intensidad</span>
        <span className="note">(ilustrativo)</span>
      </div>
    </div>
  );
}

/**
 * Teoría del método de periodización: la idea en una línea siempre visible
 * y, al abrirla, concepto, cómo funciona, para quién, cuidados y un ejemplo.
 */
export default function MethodTheoryCard({ method, defaultOpen = false }: { method: ProgramMethod; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const t = METHOD_THEORY[method];
  if (!t) return null;
  return (
    <div className="mt-card">
      <div className="mt-head">
        <span className="mt-icon">📖</span>
        <div style={{ flex: 1 }}>
          <b>{t.tagline}</b>
        </div>
      </div>
      {open && (
        <div className="mt-body">
          {t.concept.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {t.curve && <Curve {...t.curve} />}
          <h4>Cómo se organiza</h4>
          <ul>{t.howItWorks.map((p, i) => <li key={i}>{p}</li>)}</ul>
          <h4>Conviene para</h4>
          <ul>{t.bestFor.map((p, i) => <li key={i}>{p}</li>)}</ul>
          <h4>Ten en cuenta</h4>
          <ul>{t.watchOut.map((p, i) => <li key={i}>{p}</li>)}</ul>
          <h4>{t.exampleTitle}</h4>
          <div className="mt-example">
            {t.example.map((e, i) => (
              <div key={i}>
                <b>{e.label}</b>
                <span>{e.detail}</span>
              </div>
            ))}
          </div>
          <p className="note" style={{ marginTop: 10 }}>Origen: {t.origin}</p>
          <p className="note">{PERIODIZATION_PRINCIPLES}</p>
        </div>
      )}
      <button type="button" className="link-btn" onClick={() => setOpen((o) => !o)}>
        {open ? "Ocultar teoría" : "Ver la teoría del método"}
      </button>
    </div>
  );
}
