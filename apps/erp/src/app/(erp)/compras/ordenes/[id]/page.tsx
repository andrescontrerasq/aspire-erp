import {
  esErrorDeNegocio,
  listarPorLiberar,
  obtenerOrden,
  puedeEnAlgunLocal,
  type OrdenDetalle,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import {
  formatoFecha,
  formatoFechaHora,
  NOMBRE_AFECTACION_IGV,
  NOMBRE_ESTADO_ORDEN,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionAnularOrden,
  accionCerrarOrden,
  accionCopiarOrden,
  accionEnviarOrden,
  accionLiberarOrden,
  accionRechazarOrden,
  accionRetirarOrden,
} from "../acciones";

export const metadata: Metadata = { title: "Orden de compra" };

const SE_IMPRIME = new Set(["emitida", "recibida_parcial", "recibida", "cerrada"]);
const SE_COPIA = new Set(["rechazada", "anulada"]);
const SE_ANULA = new Set(["borrador", "por_liberar", "emitida"]);

const AVISO: Record<string, string> = {
  creada: "Borrador guardado. Revísalo y envíalo a liberación.",
  guardada: "Cambios guardados.",
  copiada: "Copia creada como borrador nuevo. Revísala y envíala a liberación.",
};

/** El aviso tras una acción que cambia el estado (`?hecho=`), según cómo quedó la orden. */
const AVISO_DE_ACCION: Record<string, (o: OrdenDetalle) => string> = {
  enviada: (o) =>
    o.nivelesRequeridos === 1
      ? "Enviada a liberación. Necesita 1 liberación."
      : `Enviada a liberación. Necesita ${String(o.nivelesRequeridos)} liberaciones.`,
  retirada: () => "La orden volvió a borrador. Las liberaciones que tenía ya no cuentan.",
  liberada: (o) =>
    o.estado === "por_liberar"
      ? "Diste tu liberación. Falta la siguiente."
      : "Liberada. La orden quedó emitida.",
  rechazada: () => "Orden rechazada.",
  cerrada: () => "Orden cerrada. Lo pendiente ya no se recibirá.",
  anulada: () => "Orden anulada.",
};

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/** Lo que le toca hacer a quien mira, según su rol, si la creó y el estado. */
async function accionesPara(
  actor: Awaited<ReturnType<typeof requerirSesion>>["actor"],
  o: OrdenDetalle,
) {
  const gestiona = puedeEnAlgunLocal(actor, "compras.gestionar");
  const esSuya = o.creadoPorId === actor.id;
  // «Le toca liberar» usa la misma regla que liberar: lo que lista «Por liberar» para quien mira.
  const pendiente =
    o.estado === "por_liberar" && puedeEnAlgunLocal(actor, "compras.liberar")
      ? (await listarPorLiberar(actor)).find((c) => c.tipo === "orden" && c.id === o.id)
      : undefined;
  return {
    editar: gestiona && esSuya && o.estado === "borrador",
    enviar: gestiona && esSuya && o.estado === "borrador",
    retirar: gestiona && esSuya && o.estado === "por_liberar",
    liberar: pendiente,
    copiar: gestiona && SE_COPIA.has(o.estado),
    cerrar: gestiona && o.estado === "recibida_parcial",
    anular: gestiona && SE_ANULA.has(o.estado),
    imprimir: SE_IMPRIME.has(o.estado),
    // La pantalla de recepción vuelve a verificar el local de destino.
    recibir:
      puedeEnAlgunLocal(actor, "compras.recibir") &&
      (o.estado === "emitida" || o.estado === "recibida_parcial"),
  };
}

export default async function PaginaOrden({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const o = await obtenerOrden(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "ORDEN_NO_EXISTE") notFound();
    throw error;
  });
  const puede = await accionesPara(actor, o);
  const consulta = await searchParams;
  const clave = Object.keys(AVISO).find((k) => consulta[k] === "1");
  // `hasOwn`: un `?hecho=constructor` no debe alcanzar lo heredado del objeto.
  const hecho =
    typeof consulta.hecho === "string" && Object.hasOwn(AVISO_DE_ACCION, consulta.hecho)
      ? AVISO_DE_ACCION[consulta.hecho]
      : undefined;
  const aviso = (clave ? AVISO[clave] : null) ?? hecho?.(o) ?? null;
  const vigentes = o.liberaciones.filter((l) => l.vigente && l.decision === "liberada").length;
  const unidades = o.lineas.reduce((n, l) => n + l.cantidad, 0);

  return (
    <div className="space-y-6">
      <Link href="/compras/ordenes" className="text-sm text-aspire-indigo hover:underline">
        ← Órdenes de compra
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Orden {o.numero}{" "}
          <span
            className="align-middle text-base font-semibold text-muted-foreground"
            data-testid="estado-orden"
          >
            {NOMBRE_ESTADO_ORDEN[o.estado]}
          </span>
        </h1>
        <div className="flex flex-wrap gap-2">
          {puede.recibir && (
            <Link href={`/compras/por-recibir/${o.id}`} className={variantesBoton()}>
              Recibir
            </Link>
          )}
          {puede.editar && (
            <Link
              href={`/compras/ordenes/${o.id}/editar`}
              className={variantesBoton({ variant: "outline" })}
            >
              Editar
            </Link>
          )}
          {puede.imprimir && (
            <Link
              href={`/hojas/orden-compra/${o.id}`}
              className={variantesBoton({ variant: "outline" })}
            >
              Hoja para el proveedor
            </Link>
          )}
        </div>
      </div>
      {aviso && <Mensaje estado={{ ok: aviso }} />}

      <Tarjeta>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <Dato etiqueta="Proveedor">{o.proveedor}</Dato>
          <Dato etiqueta="Se recibe en">{o.local}</Dato>
          <Dato etiqueta="Fecha">{formatoFecha(o.fecha)}</Dato>
          <Dato etiqueta="Comprobante esperado">
            {o.conCreditoFiscal ? "Factura" : "Boleta o sin comprobante"}
          </Dato>
          <Dato etiqueta="Registrada por">{o.creadoPor}</Dato>
          <Dato etiqueta="Liberaciones">
            {o.nivelesRequeridos === null
              ? "Se fijan al enviarla"
              : `${String(vigentes)} de ${String(o.nivelesRequeridos)}`}
          </Dato>
          {o.observacion && (
            <div className="sm:col-span-3">
              <Dato etiqueta="Observación">{o.observacion}</Dato>
            </div>
          )}
        </dl>
      </Tarjeta>

      <Tarjeta titulo="Productos">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-semibold">SKU</th>
                <th className="py-2 pr-3 font-semibold">Producto</th>
                <th className="py-2 pr-3 text-right font-semibold">Pedido</th>
                <th className="py-2 pr-3 text-right font-semibold">Recibido</th>
                <th className="py-2 pr-3 text-right font-semibold">Pendiente</th>
                <th className="py-2 pr-3 text-right font-semibold">Unitario sin IGV</th>
                <th className="py-2 pr-3 font-semibold">IGV</th>
                <th className="py-2 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {o.lineas.map((l) => (
                <tr
                  key={l.id}
                  className="border-b last:border-0"
                  data-testid={`linea-${l.codigoSku}`}
                >
                  <td className="py-2 pr-3 font-medium whitespace-nowrap">{l.codigoSku}</td>
                  <td className="py-2 pr-3">{l.producto}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{l.cantidad}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{l.cantidadRecibida}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{l.pendiente}</td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                    {formatoCosto(l.valorUnitario)}
                  </td>
                  <td className="py-2 pr-3">
                    {NOMBRE_AFECTACION_IGV[l.afectacionIgv as keyof typeof NOMBRE_AFECTACION_IGV] ??
                      l.afectacionIgv}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap tabular-nums">
                    {formatoSoles(l.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="mt-4 ml-auto grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm tabular-nums">
          <dt className="text-muted-foreground">Unidades</dt>
          <dd className="text-right">{unidades}</dd>
          <dt className="text-muted-foreground">Base imponible</dt>
          <dd className="text-right">{formatoSoles(o.baseImponible)}</dd>
          <dt className="text-muted-foreground">IGV</dt>
          <dd className="text-right">{formatoSoles(o.igv)}</dd>
          <dt className="font-semibold">Total</dt>
          <dd className="text-right font-semibold" data-testid="total-orden">
            {formatoSoles(o.total)}
          </dd>
        </dl>
      </Tarjeta>

      {puede.liberar && (
        <Tarjeta titulo="Te toca liberarla">
          <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
            Darías la liberación {puede.liberar.nivel} de {puede.liberar.nivelesRequeridos}. Revisa
            proveedor, productos, precios y total antes de liberar.
          </p>
          <div className="flex flex-wrap items-start gap-6">
            <BotonAccion accion={accionLiberarOrden.bind(null, o.id)} variante="default">
              Liberar
            </BotonAccion>
            <FormularioAccion
              accion={accionRechazarOrden.bind(null, o.id)}
              boton="Rechazar"
              variante="destructive"
              className="flex flex-wrap items-end gap-3"
            >
              <Campo id="motivo" etiqueta="Motivo del rechazo">
                <Input id="motivo" name="motivo" maxLength={500} className="w-72 max-w-full" />
              </Campo>
            </FormularioAccion>
          </div>
        </Tarjeta>
      )}

      {(puede.enviar || puede.retirar || puede.copiar || puede.cerrar || puede.anular) && (
        <Tarjeta titulo="Acciones">
          <div className="flex flex-wrap items-start gap-3">
            {puede.enviar && (
              <BotonAccion accion={accionEnviarOrden.bind(null, o.id)} variante="default">
                Enviar a liberación
              </BotonAccion>
            )}
            {puede.retirar && (
              <BotonAccion accion={accionRetirarOrden.bind(null, o.id)} variante="outline">
                Retirar a borrador
              </BotonAccion>
            )}
            {puede.copiar && (
              <BotonAccion accion={accionCopiarOrden.bind(null, o.id)} variante="outline">
                Copiar a un borrador nuevo
              </BotonAccion>
            )}
            {puede.cerrar && (
              <BotonAccion accion={accionCerrarOrden.bind(null, o.id)} variante="outline">
                Cerrar (lo pendiente no llegará)
              </BotonAccion>
            )}
            {puede.anular && (
              <BotonAccion
                accion={accionAnularOrden.bind(null, o.id)}
                variante="destructive"
                confirmar={`¿Anular la orden ${o.numero}? No se puede deshacer.`}
              >
                Anular orden
              </BotonAccion>
            )}
          </div>
          {puede.retirar && (
            <p className="mt-3 text-xs text-muted-foreground">
              Retirarla a borrador permite cambiarla; las liberaciones que ya tenga dejan de contar.
            </p>
          )}
        </Tarjeta>
      )}

      {o.liberaciones.length > 0 && (
        <Tarjeta titulo="Liberaciones">
          <ul className="divide-y text-sm" data-testid="historial-liberaciones">
            {o.liberaciones.map((l) => (
              <li
                key={`${String(l.ronda)}-${String(l.nivel)}-${l.usuarioId}`}
                className={l.vigente ? "py-2" : "py-2 text-muted-foreground"}
              >
                <span className="font-medium">
                  {l.decision === "liberada" ? "Liberó" : "Rechazó"}
                </span>{" "}
                {l.usuario} · nivel {l.nivel} · {formatoFechaHora(l.fecha)}
                {!l.vigente && " · ronda anterior, ya no cuenta"}
                {l.motivo && <span className="block">Motivo: {l.motivo}</span>}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}

      {o.recepciones.length > 0 && (
        <Tarjeta titulo="Recepciones">
          <ul className="divide-y text-sm">
            {o.recepciones.map((r) => (
              <li key={r.id} className="py-2">
                {r.numero} · {formatoFechaHora(r.fecha)}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
    </div>
  );
}
