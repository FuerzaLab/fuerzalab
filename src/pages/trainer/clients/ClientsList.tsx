import { useEffect, useMemo, useState } from "react";
import { fetchPlatformSettings, trainerViewOfClient, type PlatformSettings } from "../../../services/studentBilling";
import AgeConfirmCheckbox from "../../../components/AgeConfirmCheckbox";
import { useNavigate } from "react-router-dom";
import { Search, UserPlus, Copy } from "lucide-react";
import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import Modal from "../../../components/ui/Modal";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import Chip from "../../../components/ui/Chip";
import {
  listClients,
  updateClientStatus,
  createClientWithInvite,
  getLastSignInByProfileId,
  type ClientRow,
  type ClientStatus,
} from "../../../services/clients";
import { paths } from "../../../routes/paths";
import Loading from "../../../components/ui/Loading";
import IntakeFormView from "../../../components/IntakeFormView";
import EmptyState from "../../../components/ui/EmptyState";
import WhatsAppButton from "../../../components/WhatsAppButton";
import { inviteMessage } from "../../../lib/whatsapp";
import BulkInviteModal from "./BulkInviteModal";
import { firstName } from "../../../lib/whatsapp";
import { planStatusByClient, type PlanStatus } from "../../../services/planStatus";
import { isMinor } from "../../../lib/minors";
import { supabase } from "../../../lib/supabase";

const STATUS_LABEL: Record<ClientStatus, string> = {
  prospect: "Prospecto",
  active: "Activo",
  paused: "En pausa",
  archived: "Dado de baja",
};
const STATUS_TONE: Record<ClientStatus, "ok" | "warn" | "bad" | ""> = {
  prospect: "",
  active: "ok",
  paused: "warn",
  archived: "bad",
};

export default function ClientsList() {
  const { profile, staffAccess } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [clients, setClients] = useState<ClientRow[]>([]);
  // Estado del plan de cada alumno activo (por terminar, terminado, sin plan).
  const [plans, setPlans] = useState<Record<string, PlanStatus>>({});
  // Menores de edad (por la fecha de nacimiento del formulario de ingreso).
  const [minors, setMinors] = useState<Set<string>>(new Set());
  // ¿Se cobra a los alumnos? (part4t; en la etapa de prueba, no: nadie tiene la app pausada).
  const [billingSettings, setBillingSettings] = useState<PlatformSettings | null>(null);
  useEffect(() => {
    fetchPlatformSettings().then(setBillingSettings).catch(() => setBillingSettings(null));
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | ClientStatus>("all");
  const [showInvite, setShowInvite] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [toArchive, setToArchive] = useState<ClientRow | null>(null);
  const [lastSignIn, setLastSignIn] = useState<Record<string, string | null>>({});

  const load = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const cs = await listClients();
      setClients(cs);
      const profileIds = cs.map((c) => c.profile_id).filter((id): id is string => !!id);
      setLastSignIn(await getLastSignInByProfileId(profileIds));
      planStatusByClient(cs.filter((c) => c.status === "active").map((c) => c.id)).then(setPlans).catch(() => {});
      supabase
        .from("client_profiles")
        .select("client_id, birth_date")
        .in("client_id", cs.map((c) => c.id))
        .then(({ data }) => setMinors(new Set((data ?? []).filter((r: any) => isMinor(r.birth_date)).map((r: any) => r.client_id as string))));
    } catch (err: any) {
      setLoadError(err.message ?? "No pudimos cargar tus clientes.");
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(
    () =>
      clients.filter(
        (c) =>
          c.full_name.toLowerCase().includes(query.toLowerCase()) &&
          (filter === "all" || c.status === filter)
      ),
    [clients, query, filter]
  );

  const changeStatus = async (client: ClientRow, status: ClientStatus) => {
    try {
      await updateClientStatus(client.id, status);
      setClients((cs) => cs.map((c) => (c.id === client.id ? { ...c, status } : c)));
      notify(`${client.full_name}: ahora está "${STATUS_LABEL[status]}".`);
    } catch (err: any) {
      notify(`No se pudo actualizar: ${err.message}`);
    }
  };

  if (!profile) return null;

  return (
    <div className="page">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, marginBottom: 20 }}>
        <div>
          <h1 style={{ marginBottom: 4 }}>Clientes</h1>
          <p className="note">
            {staffAccess?.clientScope === "assigned"
              ? `${clients.length} cliente${clients.length === 1 ? "" : "s"} que te asignó ${staffAccess.trainerName}`
              : `${clients.length} clientes en tu cartera`}
          </p>
        </div>
        {/* Invitar clientes nuevos queda reservado al entrenador (la base de datos tampoco se lo permite al staff). */}
        {profile.role === "trainer" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn ghost" onClick={() => setShowBulk(true)}>Cargar varios</button>
            <button className="btn" onClick={() => setShowInvite(true)}>
              <UserPlus size={16} /> Invitar cliente
            </button>
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 16, alignItems: "center" }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320 }}>
          <Search size={16} style={{ position: "absolute", left: 10, top: 12, color: "var(--muted)" }} />
          <input
            className="input"
            style={{ paddingLeft: 32 }}
            placeholder="Buscar cliente"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Buscar cliente"
          />
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(["all", "active", "paused", "archived"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className="btn ghost"
              style={{
                padding: "6px 12px",
                fontSize: 13,
                background: filter === f ? "var(--pri)" : "transparent",
                color: filter === f ? "#fff" : "var(--pri)",
              }}
            >
              {f === "all" ? "Todos" : STATUS_LABEL[f]}
            </button>
          ))}
        </div>
      </div>

      {loadError && <p className="error-text" style={{ marginBottom: 14 }}>{loadError}</p>}
      {loading ? (
        <Loading />
      ) : (
        <div className="panel">
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14.5 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 13 }}>
                  <th style={{ padding: "10px 16px" }}>Cliente</th>
                  <th style={{ padding: "10px 16px" }}>Estado</th>
                  <th style={{ padding: "10px 16px" }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id} style={{ borderTop: "1px solid var(--line)" }}>
                    <td
                      style={{ padding: "11px 16px", cursor: "pointer" }}
                      onClick={() => navigate(paths.trainerClientDetail(c.id))}
                    >
                      <b>{c.full_name}</b>
                      {c.email && <div className="note">{c.email}</div>}
                      {c.phone && <div className="note">📱 {c.phone}</div>}
                    </td>
                    <td style={{ padding: "11px 16px" }}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <Chip tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Chip>
                        {c.seat_pending && (
                          <div style={{ marginTop: 4 }} title="Puede registrarse y llenar su formulario, pero no ve su rutina hasta que se pague su cupo en FuerzaLab">
                            <Chip tone="warn">Esperando pago del cupo</Chip>
                          </div>
                        )}
                        {!c.profile_id && <Chip tone="warn">Sin aceptar invitación</Chip>}
                        {c.profile_id && trainerViewOfClient(c.access_until, c.student_billing_exempt, billingSettings) === "suspended" && (
                          <Chip tone="bad">App pausada: su plan FuerzaLab venció</Chip>
                        )}
                        {c.profile_id && trainerViewOfClient(c.access_until, c.student_billing_exempt, billingSettings) === "hidden" && (
                          <Chip tone="bad">Datos ocultos: su plan FuerzaLab venció hace más de {billingSettings?.trainer_access_days ?? 30} días</Chip>
                        )}
                        {minors.has(c.id) && (c.guardian_consent_at ? <Chip tone="pri">Menor de edad</Chip> : <Chip tone="warn">Menor · falta autorización</Chip>)}
                        {c.status === "active" && plans[c.id]?.state === "ending" && (
                          <span title="Está en la última semana con rutinas armadas: arma lo que sigue">
                            <Chip tone="warn">Plan por terminar</Chip>
                          </span>
                        )}
                        {c.status === "active" && plans[c.id]?.state === "done" && (
                          <span title="Ya hizo todas sus rutinas: está esperando su nuevo plan">
                            <Chip tone="bad">Terminó su plan</Chip>
                          </span>
                        )}
                        {c.status === "active" && plans[c.id]?.state === "none" && <Chip tone="">Sin plan</Chip>}
                      </div>
                      {c.profile_id && (
                        <div className="note" style={{ marginTop: 3 }}>
                          {lastSignIn[c.profile_id] ? `Último ingreso: ${new Date(lastSignIn[c.profile_id]!).toLocaleDateString("es")}` : "Todavía no ingresó"}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "11px 16px" }}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {c.phone && (
                          <WhatsAppButton small phone={c.phone} label="WhatsApp" text={`Hola ${firstName(c.full_name)}! `} />
                        )}
                        {c.status !== "active" && (
                          <button className="btn ghost" style={{ padding: "5px 10px", fontSize: 13 }} onClick={() => changeStatus(c, "active")}>
                            Reactivar
                          </button>
                        )}
                        {c.status === "active" && (
                          <button className="btn ghost" style={{ padding: "5px 10px", fontSize: 13 }} onClick={() => changeStatus(c, "paused")}>
                            Suspender
                          </button>
                        )}
                        {c.status !== "archived" && (
                          <button
                            className="btn ghost"
                            style={{ padding: "5px 10px", fontSize: 13, color: "var(--bad)" }}
                            onClick={() => setToArchive(c)}
                          >
                            Dar de baja
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={3} style={{ padding: clients.length === 0 ? 8 : 16 }} className={clients.length === 0 ? undefined : "note"}>
                      {clients.length === 0 ? (
                        profile.role === "trainer" ? (
                          <EmptyState title="Todavía no tienes alumnos" action={{ label: "Invitar a mi primer alumno", onClick: () => setShowInvite(true) }}>
                            Al invitarlo se crea su ficha y un enlace para que se registre. Cuando entre, completa su
                            formulario de ingreso y ya puedes armarle su plan.
                          </EmptyState>
                        ) : (
                          <EmptyState title="Todavía no tienes alumnos asignados">
                            Cuando el entrenador te asigne alumnos, van a aparecer acá.
                          </EmptyState>
                        )
                      ) : (
                        "Ningún cliente coincide con el filtro."
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showInvite && (
        <InviteClientModal
          organizationId={profile.organization_id!}
          trainerId={profile.id}
          onClose={() => setShowInvite(false)}
          onCreated={(client) => {
            setClients((cs) => [client, ...cs]);
            if (client.seat_pending)
              notify(`${client.full_name} queda esperando el pago de su cupo: puede registrarse y llenar su formulario, y ve su rutina apenas se pague. Lo ves en Configuración → Mi plan.`);
          }}
        />
      )}

      {showBulk && (
        <BulkInviteModal
          organizationId={profile.organization_id!}
          trainerId={profile.id}
          onClose={() => setShowBulk(false)}
          onCreated={(cs) => setClients((prev) => [...cs, ...prev])}
        />
      )}

      {toArchive && (
        <ConfirmModal
          title="Dar de baja"
          message={`¿Dar de baja a ${toArchive.full_name}? Desde ese momento no puede cargar nada: al abrir la app verá un aviso de que su cuenta fue dada de baja, con tu WhatsApp para volver. Su historial se conserva. Puedes reactivarlo cuando quieras.`}
          confirmLabel="Dar de baja"
          danger
          onClose={() => setToArchive(null)}
          onConfirm={async () => {
            await changeStatus(toArchive, "archived");
            setToArchive(null);
          }}
        />
      )}
    </div>
  );
}

function InviteClientModal({
  organizationId,
  trainerId,
  onClose,
  onCreated,
}: {
  organizationId: string;
  trainerId: string;
  onClose: () => void;
  onCreated: (client: ClientRow) => void;
}) {
  const { notify } = useToast();
  const [showBlankForm, setShowBlankForm] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [ageOk, setAgeOk] = useState(false);

  const submit = async () => {
    if (!fullName.trim()) {
      setError("Escribe el nombre del cliente.");
      return;
    }
    if (!ageOk) {
      setError("Marca la casilla de confirmación de edad.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const { client, code: inviteCode } = await createClientWithInvite({
        organizationId,
        trainerId,
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        ageConfirmed: true,
      });
      onCreated(client);
      setCode(inviteCode);
    } catch (err: any) {
      setError(err.message ?? "No pudimos crear la invitación.");
    }
    setLoading(false);
  };

  const link = code ? `${window.location.origin}${paths.register}?codigo=${code}` : "";

  return (
    <>
    <Modal title="Invitar cliente" onClose={onClose}>
      {!code ? (
        <>
          <p className="note" style={{ marginBottom: 14 }}>
            Se crea la ficha del cliente y un código de un solo uso que vence en 14 días. Al entrar por primera vez, tu
            cliente completa su formulario de ingreso.{" "}
            <button type="button" className="link-btn" onClick={() => setShowBlankForm(true)}>
              Ver cómo es el formulario
            </button>
          </p>
          <label className="field-label">Nombre completo</label>
          <input className="input" style={{ marginBottom: 12 }} value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus />
          <label className="field-label">WhatsApp (opcional, para mandarle la invitación con un toque)</label>
          <input className="input" style={{ marginBottom: 12 }} inputMode="tel" placeholder="Ej. 71234567" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <label className="field-label">Email (opcional, fija el código a ese correo)</label>
          <input className="input" style={{ marginBottom: 16 }} value={email} onChange={(e) => setEmail(e.target.value)} />
          <AgeConfirmCheckbox checked={ageOk} onChange={setAgeOk} />
          {error && <p className="error-text" style={{ marginBottom: 12 }}>{error}</p>}
          <button className="btn" onClick={submit} disabled={loading || !ageOk}>
            {loading ? "Creando…" : "Generar código"}
          </button>
        </>
      ) : (
        <>
          <p className="note" style={{ marginBottom: 12 }}>Comparte este enlace. Al registrarse, la cuenta queda vinculada automáticamente.</p>
          <div
            style={{
              background: "var(--bg)",
              borderRadius: 8,
              padding: 14,
              marginBottom: 12,
              fontFamily: "'Barlow Condensed',sans-serif",
              fontSize: 26,
              letterSpacing: 2,
              textAlign: "center",
            }}
          >
            {code}
          </div>
          <p className="note" style={{ wordBreak: "break-all", marginBottom: 16 }}>{link}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <WhatsAppButton
              primary
              phone={phone}
              label="Enviar por WhatsApp"
              text={inviteMessage(fullName, link)}
            />
            <button
              className="btn ghost"
              onClick={() => {
                navigator.clipboard?.writeText(link);
                notify("Enlace copiado");
                onClose();
              }}
            >
              <Copy size={16} /> Copiar enlace y cerrar
            </button>
          </div>
        </>
      )}
    </Modal>
    {showBlankForm && (
      <Modal title="Así es el formulario de ingreso" onClose={() => setShowBlankForm(false)} wide>
        <IntakeFormView />
        <button className="btn" style={{ marginTop: 16 }} onClick={() => setShowBlankForm(false)}>Volver a la invitación</button>
      </Modal>
    )}
    </>
  );
}
