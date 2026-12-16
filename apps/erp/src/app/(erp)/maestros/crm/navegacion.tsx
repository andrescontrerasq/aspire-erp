import Link from "next/link";

/** Pestañas de Parámetros del CRM (crm.md, sección 13.10). */
export function NavegacionCrm({ activa }: { activa: "parametros" | "recordatorios" }) {
  const clase = (si: boolean) =>
    si
      ? "border-b-2 border-aspire-indigo pb-1 font-semibold text-aspire-indigo"
      : "pb-1 text-muted-foreground hover:text-foreground";
  return (
    <nav className="flex gap-6 text-sm" aria-label="Secciones">
      <Link href="/maestros/crm" className={clase(activa === "parametros")}>
        Segmentos y mensajes
      </Link>
      <Link href="/maestros/crm/recordatorios" className={clase(activa === "recordatorios")}>
        Recordatorios
      </Link>
    </nav>
  );
}
