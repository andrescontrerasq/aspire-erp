// Lo común de «Emitir guía» y «Registrar guía hecha en SUNAT»: la lectura con sus permisos, el
// encabezado y las direcciones que se van a declarar.
import {
  ErrorNoAutorizado,
  esErrorDeNegocio,
  leerFormularioGuia,
  puedeEnAlgunLocal,
  type ActorConDatos,
  type FormularioGuia,
} from "@aspire/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";

/** `null` si la persona no tiene permiso en el local de partida. */
export async function leerFormulario(
  actor: ActorConDatos,
  transferenciaId: string,
): Promise<FormularioGuia | null> {
  if (!z.uuid().safeParse(transferenciaId).success) notFound();
  try {
    return await leerFormularioGuia(actor, transferenciaId);
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return null;
    if (esErrorDeNegocio(error) && error.codigo === "TRANSFERENCIA_NO_EXISTE") notFound();
    throw error;
  }
}

export function EncabezadoGuia({
  actor,
  datos,
  titulo,
  children,
}: {
  actor: ActorConDatos;
  datos: FormularioGuia;
  titulo: string;
  children: ReactNode;
}) {
  // El contador registra guías, pero no abre transferencias.
  const abre = puedeEnAlgunLocal(actor, "transferencias.gestionar");
  return (
    <>
      <div>
        <p className="text-sm text-muted-foreground">
          {abre ? (
            <Link
              href={`/inventario/transferencias/${datos.transferenciaId}`}
              className="hover:underline"
            >
              {datos.numeroTransferencia}
            </Link>
          ) : (
            datos.numeroTransferencia
          )}{" "}
          / Guía de remisión
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">{titulo}</h1>
        <div className="mt-1 max-w-2xl text-sm text-muted-foreground">{children}</div>
      </div>
      <Tarjeta titulo="Ruta que se declara">
        <dl className="grid gap-4 text-sm sm:grid-cols-2" data-testid="ruta-guia">
          <Lugar nombre="Sale de" lugar={datos.partida} />
          <Lugar nombre="Llega a" lugar={datos.llegada} />
        </dl>
        <p className="mt-4 text-xs text-muted-foreground">
          Si una dirección no es la real, corrígela en Maestros → Locales antes de seguir.
        </p>
      </Tarjeta>
    </>
  );
}

function Lugar({ nombre, lugar }: { nombre: string; lugar: FormularioGuia["partida"] }) {
  return (
    <div>
      <dt className="text-muted-foreground">{nombre}</dt>
      <dd>
        <span className="font-semibold">{lugar.nombre}</span>
        <span className="block">{lugar.direccion || "Sin dirección"}</span>
        <span className="block text-muted-foreground">
          Ubigeo {lugar.ubigeo || "sin registrar"}
        </span>
      </dd>
    </div>
  );
}
