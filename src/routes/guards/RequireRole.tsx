import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import type { Role } from "../../types/auth";
import { paths } from "../paths";
import BillingBlocked from "../../pages/shared/BillingBlocked";
import { billingBlock } from "../../services/orgBilling";
import TermsReaccept, { needsTermsReaccept } from "../../components/TermsReaccept";
import ClientArchivedGate from "../../pages/shared/ClientArchived";

export default function RequireRole({ allow }: { allow: Role[] }) {
  const { profile, loading, orgBilling, user } = useAuth();

  if (loading) {
    return (
      <div className="auth-shell">
        <p className="note">Cargando…</p>
      </div>
    );
  }

  if (billingBlock(orgBilling)) return <BillingBlocked />;

  if (!profile || !profile.is_active) {
    return <Navigate to={paths.noAccess} replace />;
  }

  if (!allow.includes(profile.role)) {
    return <Navigate to={paths.noAccess} replace />;
  }

  // Versión nueva de los Términos y la Privacidad: aceptarla antes de seguir.
  if (needsTermsReaccept(user, profile.role)) return <TermsReaccept />;

  // Alumno dado de baja: aviso claro en vez de la app vacía (part4y).
  if (profile.role === "client") {
    return (
      <ClientArchivedGate>
        <Outlet />
      </ClientArchivedGate>
    );
  }

  return <Outlet />;
}
