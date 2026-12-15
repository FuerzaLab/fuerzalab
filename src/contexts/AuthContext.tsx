import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type { Profile, StaffAccess, StaffModule, StaffLevel } from "../types/auth";
import { hasLevel } from "../lib/staffModules";
import { setOutboxUser, hasPending } from "../lib/offlineQueue";

/**
 * Sin conexión, Supabase no puede renovar una sesión vencida y responde
 * "sin sesión": la app mandaría al alumno al login en pleno gimnasio. En ese
 * caso se usa la sesión guardada en el celular (las consultas salen de la
 * copia local y la sesión se renueva sola al volver la señal).
 */
function storedSession(): Session | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      if (!/^sb-.*-auth-token$/.test(k)) continue;
      const v = JSON.parse(localStorage.getItem(k) || "null");
      const sess = v?.currentSession ?? v;
      if (sess?.user?.id && sess?.access_token) return sess as Session;
    }
  } catch {
    /* nada */
  }
  return null;
}

/** Le avisa al service worker que borre la copia local de datos (al cerrar sesión). */
function clearOfflineData() {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "clear-data" });
  } catch {
    /* nada */
  }
}
import { fetchMyOrgBilling, type OrgBilling } from "../services/orgBilling";

import { LEGAL_VERSION } from "../lib/legalVersion";

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  /** true una vez que ya sabemos con certeza si hay sesión o no */
  initialized: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (params: {
    email: string;
    password: string;
    fullName: string;
    inviteCode?: string;
    /** Consentimientos separados (Términos punto 5): datos de salud (solo alumnos) y servidores fuera de Bolivia. */
    healthConsent?: boolean;
    abroadConsent?: boolean;
  }) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  refreshProfile: () => Promise<void>;
  /** Solo para cuentas de staff: a qué entrenador asiste y con qué permisos. */
  staffAccess: StaffAccess | null;
  /**
   * El entrenador "dueño" de los datos con los que se está trabajando: el
   * propio perfil si eres entrenador, el entrenador al que asistes si eres
   * staff, null para Super Admin y clientes. Es el valor que va en
   * trainer_id/owner_id al crear cosas nuevas.
   */
  actingTrainerId: string | null;
  /** ¿Puede este usuario usar este módulo? El entrenador siempre puede. */
  can: (module: StaffModule, level?: StaffLevel) => boolean;
  /** Cobro de FuerzaLab a la organización (part3y): plan, prueba, vencimientos, bloqueo. */
  orgBilling: OrgBilling | null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [staffAccess, setStaffAccess] = useState<StaffAccess | null>(null);
  const [orgBilling, setOrgBilling] = useState<OrgBilling | null>(null);

  const loadProfile = async (userId: string) => {
    // Primero el estado de cobro: si la organización está bloqueada, el
    // perfil no se puede leer (las reglas de seguridad lo impiden) y hay que
    // saber por qué, para mostrarlo en vez de una pantalla vacía.
    setOrgBilling(await fetchMyOrgBilling().catch(() => null));
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      console.error("No se pudo cargar el perfil:", error.message);
      setProfile(null);
      return;
    }
    const p = data as Profile | null;
    // Para el staff, se carga también a quién asiste antes de soltar el
    // perfil — así ninguna pantalla llega a dibujarse sin saberlo.
    setStaffAccess(p?.role === "staff" ? await loadStaffAccess(p.id) : null);
    setProfile(p);
  };

  // Último ingreso real (part4w): la sesión queda iniciada, así que se avisa
  // cada vez que alguien abre la app o vuelve a ella (la base de datos lo
  // guarda como mucho una vez por hora).
  const profileId = profile?.id ?? null;
  useEffect(() => {
    if (!profileId) return;
    let last = 0;
    const touch = () => {
      if (Date.now() - last < 10 * 60 * 1000) return;
      last = Date.now();
      supabase.rpc("touch_last_seen").then(() => null, () => null);
    };
    touch();
    const onVisible = () => document.visibilityState === "visible" && touch();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [profileId]);

  useEffect(() => {
    let isMounted = true;

    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!isMounted) return;
      let current = data.session;
      if (!current && (error || !navigator.onLine)) current = storedSession();
      setSession(current);
      setOutboxUser(current?.user.id ?? null);
      if (current) await loadProfile(current.user.id);
      setLoading(false);
      setInitialized(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      if (!isMounted) return;
      setSession(newSession);
      setOutboxUser(newSession?.user.id ?? null);
      if (newSession) {
        await loadProfile(newSession.user.id);
      } else {
        setProfile(null);
        setStaffAccess(null);
        setOrgBilling(null);
      }
      setLoading(false);
      setInitialized(true);
    });

    return () => {
      isMounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signIn: AuthContextValue["signIn"] = async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? traducirErrorAuth(error.message) : null };
  };

  const signUp: AuthContextValue["signUp"] = async ({ email, password, fullName, inviteCode, healthConsent, abroadConsent }) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          invite_code: inviteCode ? inviteCode.trim().toUpperCase() : "",
          // Constancia de que aceptó los Términos y la Política de privacidad
          // (queda en los datos de la cuenta, en Supabase → Authentication).
          terms_accepted_at: new Date().toISOString(),
          terms_version: LEGAL_VERSION,
          health_consent_at: healthConsent ? new Date().toISOString() : null,
          abroad_storage_consent_at: abroadConsent ? new Date().toISOString() : null,
        },
      },
    });
    return { error: error ? traducirErrorAuth(error.message) : null };
  };

  const signOut = async () => {
    // Si quedaron entrenamientos sin enviar, se guardan en el celular a nombre
    // de este usuario y se envían la próxima vez que entre.
    if (hasPending()) {
      const ok = window.confirm(
        "Tienes entrenamientos guardados en este celular que todavía no se enviaron (falta conexión). Si cierras sesión, se enviarán la próxima vez que entres con tu cuenta. ¿Cerrar sesión igual?",
      );
      if (!ok) return;
    }
    clearOfflineData();
    await supabase.auth.signOut();
  };

  const requestPasswordReset: AuthContextValue["requestPasswordReset"] = async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/restablecer-clave`,
    });
    return { error: error ? traducirErrorAuth(error.message) : null };
  };

  const updatePassword: AuthContextValue["updatePassword"] = async (newPassword) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: error ? traducirErrorAuth(error.message) : null };
  };

  const refreshProfile = async () => {
    if (session) await loadProfile(session.user.id);
  };

  const actingTrainerId =
    profile?.role === "trainer" ? profile.id : profile?.role === "staff" ? staffAccess?.trainerId ?? null : null;

  const can: AuthContextValue["can"] = (module, level = "read") => {
    if (profile?.role === "trainer") return true;
    if (profile?.role === "staff") return !!staffAccess && hasLevel(staffAccess.permissions, module, level);
    return false;
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        loading,
        initialized,
        signIn,
        signUp,
        signOut,
        requestPasswordReset,
        updatePassword,
        refreshProfile,
        staffAccess,
        actingTrainerId,
        can,
        orgBilling,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  return ctx;
}

async function loadStaffAccess(staffId: string): Promise<StaffAccess | null> {
  const { data, error } = await supabase
    .from("staff_permissions")
    .select("*, trainer:profiles!staff_permissions_trainer_id_fkey(full_name)")
    .eq("staff_id", staffId)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("No se pudo cargar el acceso de staff:", error.message);
    return null;
  }
  const row = data as any;
  const trainer = Array.isArray(row.trainer) ? row.trainer[0] : row.trainer;
  return {
    trainerId: row.trainer_id as string,
    trainerName: (trainer?.full_name as string | undefined) ?? "tu entrenador",
    permissions: (row.permissions ?? {}) as StaffAccess["permissions"],
    // "*" en vez de nombrar la columna: si todavía no se corrió
    // part3p_migration.sql, client_scope no existe y se asume "all".
    clientScope: row.client_scope === "assigned" ? "assigned" : "all",
  };
}

/** Traduce los mensajes de error más comunes de Supabase Auth al español. */
function traducirErrorAuth(mensaje: string): string {
  const m = mensaje.toLowerCase();
  if (m.includes("invalid login credentials")) return "Correo o contraseña incorrectos.";
  if (m.includes("email not confirmed")) return "Confirma tu correo antes de ingresar. Revisa tu bandeja de entrada.";
  if (m.includes("user already registered")) return "Ese correo ya tiene una cuenta. Intenta iniciar sesión.";
  if (m.includes("password should be at least")) return "La contraseña debe tener al menos 6 caracteres.";
  if (m.includes("invite_code") || m.includes("invitación") || m.includes("invalid") && m.includes("code")) return "El código de invitación no es válido o venció.";
  return mensaje;
}
