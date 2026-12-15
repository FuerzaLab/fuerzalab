import { useEffect, useRef, useState } from "react";
import { discardOp, flushOutbox, subscribeOutbox, type OutboxState } from "../lib/offlineQueue";

/**
 * Aviso del modo sin conexión (abajo, sobre todo lo demás):
 * sin señal, cuántos cambios quedaron guardados en el celular, cuando se
 * están enviando, y si la base de datos rechazó alguno.
 */
export default function OfflineBanner() {
  const [st, setSt] = useState<OutboxState | null>(null);
  const [sentOk, setSentOk] = useState(false);
  const prevPending = useRef(0);

  useEffect(
    () =>
      subscribeOutbox((s) => {
        setSt(s);
        if (prevPending.current > 0 && s.pending === 0 && s.online) {
          setSentOk(true);
          window.setTimeout(() => setSentOk(false), 3500);
        }
        prevPending.current = s.pending;
      }),
    [],
  );

  if (!st) return null;
  const n = st.pending - st.failed.length;
  const cambios = (k: number) => (k === 1 ? "1 cambio" : `${k} cambios`);

  if (st.failed.length) {
    const f = st.failed[0];
    return (
      <div className="offline-bar bad" role="status">
        <span>
          ⚠️ No se pudo guardar {f.what}: {f.error}
        </span>
        <span className="offline-actions">
          <button onClick={() => flushOutbox()}>Reintentar</button>
          <button
            onClick={() => {
              if (window.confirm("¿Descartar ese cambio? No se va a guardar.")) discardOp(f.seq);
            }}
          >
            Descartar
          </button>
        </span>
      </div>
    );
  }
  if (!st.online) {
    return (
      <div className="offline-bar" role="status">
        📴 <b>Sin conexión.</b>{" "}
        {n > 0
          ? `${cambios(n)} guardado${n === 1 ? "" : "s"} en el celular: se envían solos cuando vuelva la señal.`
          : "Puedes seguir entrenando: lo que cargues se guarda en el celular."}
      </div>
    );
  }
  if (st.sending || n > 0) {
    return (
      <div className="offline-bar sending" role="status">
        <span>⏳ Enviando {cambios(n)} que cargaste sin conexión…</span>
        {!st.sending && (
          <span className="offline-actions">
            <button onClick={() => flushOutbox()}>Enviar ahora</button>
          </span>
        )}
      </div>
    );
  }
  if (sentOk) {
    return (
      <div className="offline-bar ok" role="status">
        ✅ Listo: todo lo que cargaste sin conexión ya está guardado.
      </div>
    );
  }
  return null;
}
