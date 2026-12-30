import { esErrorDeNegocio, obtenerTransferencia, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { nombreAlmacen } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionBuscarParaTransferencia, accionRecibirTransferencia } from "../../acciones";
import { ListaEscaneo } from "@/componentes/lista-escaneo";

export const metadata: Metadata = { title: "Recibir transferencia" };

export default async function PaginaRecibir({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "transferencias.recibir")) return <SinPermiso />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const t = await obtenerTransferencia(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "TRANSFERENCIA_NO_EXISTE") notFound();
    throw error;
  });
  const volver = (
    <Link href={`/inventario/transferencias/${t.id}`} className="text-sm hover:underline">
      Volver a {t.numero}
    </Link>
  );
  if (!t.puedeRecibir) {
    return (
      <section className="space-y-3 rounded-xl border bg-card p-6" data-testid="no-puede-recibir">
        <h1 className="font-display text-xl font-bold text-aspire-azul">Recibir {t.numero}</h1>
        <p className="text-sm text-muted-foreground">
          {t.estado === "enviada"
            ? "La recibe otra persona en el destino: quien la envió no la recibe."
            : "Esta transferencia no está en camino."}
        </p>
        {volver}
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">{volver}</p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Recibir {t.numero}</h1>
        <p className="mt-1 text-sm">
          De <span className="font-semibold">{nombreAlmacen(t.origen)}</span> a{" "}
          <span className="font-semibold">{nombreAlmacen(t.destino)}</span>
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Escanea todo lo que llegó. No se muestra lo enviado: así se cuenta lo que hay de verdad.
        </p>
      </div>
      <FormularioAccion
        accion={accionRecibirTransferencia.bind(null, t.id)}
        boton="Confirmar recepción"
        className="space-y-5"
      >
        <ListaEscaneo
          nombreSeries="series"
          buscar={accionBuscarParaTransferencia}
          nombreCampo="lecturas"
          etiqueta="Escanear lo recibido"
          vacio="Escanea o busca lo que llegó."
        />
      </FormularioAccion>
    </div>
  );
}
