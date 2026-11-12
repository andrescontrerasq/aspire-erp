import { esErrorDeNegocio, puedeEnAlgunLocal, vistaConteo } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Contador } from "./contador";

export const metadata: Metadata = { title: "Contar" };

export default async function PaginaContar({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "inventario.contar")) return <SinPermiso />;
  const { id } = await params;
  const zona = (await searchParams).zona;
  const zonaId = typeof zona === "string" && z.uuid().safeParse(zona).success ? zona : null;
  if (!z.uuid().safeParse(id).success) notFound();

  const vista = await vistaConteo(actor, id, zonaId).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && ["TOMA_NO_EXISTE", "ZONA_INVALIDA"].includes(error.codigo)) {
      return null;
    }
    throw error;
  });
  if (!vista) notFound();

  const volver = (
    <Link href={`/inventario/tomas/${id}`} className="text-sm text-aspire-indigo hover:underline">
      Volver a {vista.toma.numero}
    </Link>
  );
  const cerrada =
    (vista.toma.estado !== "abierta" && vista.toma.estado !== "en_recuento") ||
    (vista.zona !== null && vista.zona.estado === "contada");
  if (cerrada) {
    return (
      <section className="space-y-3 rounded-xl border bg-card p-6">
        <h1 className="font-display text-xl font-bold text-aspire-azul">
          {vista.zona?.nombre ?? vista.toma.numero}
        </h1>
        <p className="text-sm text-muted-foreground" data-testid="conteo-cerrado">
          {vista.zona?.estado === "contada"
            ? "Esta zona ya está contada."
            : "Esta toma ya no admite lecturas."}
        </p>
        {volver}
      </section>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div>
        {volver}
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          {vista.ronda === "recuento" ? "Recuento" : vista.zona?.nombre}
        </h1>
        <p className="text-sm text-muted-foreground">
          {vista.toma.numero} · {vista.toma.almacen}
        </p>
      </div>
      <Contador
        tomaId={vista.toma.id}
        zonaId={vista.zona?.id ?? null}
        ronda={vista.ronda}
        contado={vista.contado}
        ultima={vista.ultima}
      />
    </div>
  );
}
