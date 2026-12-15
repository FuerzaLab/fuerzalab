import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../contexts/AuthContext";
import { paths } from "../../routes/paths";

interface Access {
  status: string;
  trainer_name: string | null;
  trainer_phone: string | null;
}

// WhatsApp de Bolivia: si el número tiene 8 dígitos, se le agrega el 591.
const waNumber = (phone: string | null) => {
  const d = (phone ?? "").replace(/\D/g, "");
  if (!d) return "";
  return d.length === 8 ? `591${d}` : d;
};

/**
 * Alumno dado de baja (part4y): en vez de ver la app vacía o errores al
 * guardar, ve un aviso claro y cómo volver. Si la función todavía no existe
 * en la base de datos, deja pasar (como antes).
 */
export default function ClientArchivedGate({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [access, setAccess] = useState<Access | null | undefined>(undefined);

  const check = async () => {
    const { data, error } = await supabase.rpc("my_client_access");
    if (error) return setAccess(null);
    setAccess((Array.isArray(data) ? data[0] : data) ?? null);
  };

  useEffect(() => {
    check();
    // Si le dan de baja con la app abierta, se entera al volver a ella.
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  if (access === undefined) {
    return (
      <div className="auth-shell">
        <p className="note">Cargando…</p>
      </div>
    );
  }
  if (!access || access.status !== "archived") return <>{children}</>;

  const wa = waNumber(access.trainer_phone);
  const trainer = access.trainer_name?.trim() || "tu entrenador";

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <h2 style={{ marginBottom: 10 }}>Tu cuenta fue dada de baja</h2>
        <p className="note">
          {trainer === "tu entrenador" ? "Tu entrenador" : trainer} dio de baja tu cuenta, así que por ahora no puedes ver tu rutina ni
          cargar entrenamientos.
        </p>
        <p className="note" style={{ marginTop: 8 }}>
          Tu historial <b>no se borró</b>: si quieres volver a entrenar, escríbele y, apenas te reactive, encuentras todo como lo dejaste.
        </p>
        {wa && (
          <a
            className="btn"
            style={{ width: "100%", justifyContent: "center", textAlign: "center", marginTop: 14, textDecoration: "none" }}
            href={`https://wa.me/${wa}?text=${encodeURIComponent("Hola, quiero volver a entrenar. ¿Me reactivas en FuerzaLab?")}`}
            target="_blank"
            rel="noreferrer"
          >
            Escribirle a {trainer} por WhatsApp
          </a>
        )}
        <button className="btn ghost" style={{ width: "100%", justifyContent: "center", marginTop: 10 }} onClick={check}>
          Ya me reactivó, volver a intentar
        </button>
        <button
          className="btn ghost"
          style={{ width: "100%", justifyContent: "center", marginTop: 10 }}
          onClick={async () => {
            await signOut();
            navigate(paths.login, { replace: true });
          }}
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  );
}
