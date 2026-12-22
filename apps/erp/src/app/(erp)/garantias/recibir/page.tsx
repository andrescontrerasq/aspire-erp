import { consultarGarantia, esErrorDeNegocio, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";
import { FormularioRecibir } from "./formulario";

export const metadata: Metadata = { title: "Recibir en garantía" };

const COMPROBANTE = /^[A-Za-z0-9]{4}-\d{1,8}$/;

export default async function PaginaRecibirGarantia({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "garantias.recibir")) return <SinPermiso />;
  const p = await searchParams;
  const linea = z.uuid().safeParse(p.linea);
  const q = typeof p.q === "string" ? p.q.trim() : "";
  if (!linea.success || q === "") notFound();
  const unidades = await consultarGarantia(
    actor,
    COMPROBANTE.test(q) ? { comprobante: q } : { serie: q },
  ).catch((e: unknown) => {
    if (esErrorDeNegocio(e)) return [];
    throw e;
  });
  const u = unidades.find((x) => x.ventaLineaId === linea.data);
  if (!u) notFound();
  const { tiendas, activa } = await tiendaActiva(actor);
  const esAdmin = actor.rol === "admin";

  return (
    <div className="space-y-6">
      <Link
        href={`/garantias/consulta?q=${encodeURIComponent(q)}`}
        className="text-sm text-aspire-indigo hover:underline"
      >
        ← Consulta
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Recibir en garantía</h1>
      <Tarjeta titulo={u.productoNombre}>
        <p className="text-sm">
          {u.serie && <>S/N {u.serie} · </>}
          Comprobante {u.comprobante ?? "—"} ·{" "}
          {u.vence === null
            ? "sin garantía comercial"
            : u.vigente
              ? `vigente hasta el ${formatoFecha(u.vence)}`
              : `vencida desde el ${formatoFecha(u.vence)}`}
        </p>
        {!u.vigente && (
          <p className="mt-2 text-sm font-semibold text-destructive" data-testid="aviso-vencida">
            {esAdmin
              ? "La garantía no cubre esta unidad: puedes recibirla por excepción, con un motivo."
              : "La garantía no cubre esta unidad. Solo el admin puede recibirla por excepción."}
          </p>
        )}
      </Tarjeta>
      <Tarjeta>
        <FormularioRecibir
          ventaLineaId={u.ventaLineaId}
          serie={u.serie}
          maximo={u.cantidad}
          tiendas={tiendas.map((t) => ({ id: t.id, nombre: t.nombre }))}
          tiendaInicial={activa?.id ?? tiendas.find((t) => t.id === u.localId)?.id ?? ""}
          conExcepcion={esAdmin && !u.vigente}
        />
      </Tarjeta>
    </div>
  );
}
