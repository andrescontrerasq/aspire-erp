import {
  detalleCasoGarantia,
  esErrorDeNegocio,
  listarProveedores,
  type DetalleCaso,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import {
  formatoFecha,
  formatoFechaHora,
  NOMBRE_ACCION_CASO,
  NOMBRE_DESTINO_UNIDAD,
  NOMBRE_ESTADO_CASO,
  NOMBRE_RESOLUCION_CASO,
  NOMBRE_RESPUESTA_PROVEEDOR,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { puedeEn } from "../../../caja/estado";
import {
  accionAnularCaso,
  accionCerrarCaso,
  accionCerrarConNota,
  accionEnviarCaso,
  accionResponderCaso,
} from "../acciones";

export const metadata: Metadata = { title: "Caso de garantía" };

const AVISO: Record<string, string> = {
  recibido: "Caso recibido. Entrégale la constancia al cliente.",
  enviado: "Caso enviado al proveedor.",
  respondido: "Respuesta del proveedor registrada.",
  cerrado: "Caso cerrado con el cliente.",
  nota: "Caso cerrado con nota de crédito.",
  anulado: "Caso anulado.",
};

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="mt-2 text-xs uppercase tracking-wide text-muted-foreground sm:mt-0 sm:text-sm sm:normal-case sm:tracking-normal">
        {etiqueta}
      </dt>
      <dd>{children}</dd>
    </>
  );
}

export default async function PaginaCasoGarantia({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  let c: DetalleCaso;
  try {
    c = await detalleCasoGarantia(actor, id.data);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "CASO_NO_EXISTE") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return <SinPermiso />;
    throw error;
  }
  const hecho = (await searchParams).hecho;
  const recibe = puedeEn(actor, "garantias.recibir", c.localId);
  const gestiona = puedeEn(actor, "garantias.gestionar", c.localId);
  const resuelve = puedeEn(actor, "garantias.resolver", c.localId);
  const abierto =
    c.estado === "recibido" || c.estado === "en_proveedor" || c.estado === "respondido";
  const proveedores =
    gestiona && c.estado === "recibido" ? await listarProveedores(actor).catch(() => []) : [];

  return (
    <div className="space-y-6">
      <Link href="/garantias" className="text-sm text-aspire-indigo hover:underline">
        ← Garantías
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul" data-testid="caso-numero">
          {c.numero}{" "}
          <span className="text-base font-semibold text-muted-foreground" data-testid="caso-estado">
            {NOMBRE_ESTADO_CASO[c.estado]}
          </span>
        </h1>
        {/* Carga completa: la hoja trae sus estilos con el nonce de la CSP de su propia página. */}
        <a
          href={`/hojas/garantia/${c.id}`}
          className={variantesBoton({ variant: "outline" })}
          data-testid="constancia"
        >
          Constancia para el cliente
        </a>
      </div>
      {typeof hecho === "string" && AVISO[hecho] && <Mensaje estado={{ ok: AVISO[hecho] }} />}

      <Tarjeta titulo="El producto">
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <Dato etiqueta="Producto">{c.producto}</Dato>
          {c.serie && <Dato etiqueta="Serie">{c.serie}</Dato>}
          <Dato etiqueta="Unidades">{c.cantidad}</Dato>
          <Dato etiqueta="Venta">{c.comprobante ?? "—"}</Dato>
          <Dato etiqueta="Tienda">{c.local}</Dato>
          <Dato etiqueta="Garantía hasta">
            {c.venceGarantia ? formatoFecha(c.venceGarantia) : "Sin garantía comercial"}
            {c.porExcepcion && (
              <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">
                Por excepción: {c.motivoExcepcion}
              </span>
            )}
          </Dato>
          <Dato etiqueta="Falla">{c.falla}</Dato>
          <Dato etiqueta="Accesorios y estado">{c.accesorios || "—"}</Dato>
          <Dato etiqueta="Cliente">
            {c.contactoBorradoEn ? (
              <span className="text-muted-foreground" data-testid="contacto-borrado">
                Contacto borrado el {formatoFechaHora(c.contactoBorradoEn)} (Ley 29733).
              </span>
            ) : c.clienteNombre ? (
              <span data-testid="cliente-caso">
                {c.clienteNombre} · {c.clienteTelefono}
              </span>
            ) : (
              <span className="text-muted-foreground" data-testid="cliente-oculto">
                Solo lo ve la tienda que lo recibió.
              </span>
            )}
          </Dato>
          {c.estado !== "recibido" && c.proveedor && (
            <Dato etiqueta="Proveedor">
              {c.proveedor}
              {c.referenciaEnvio && ` · guía ${c.referenciaEnvio}`}
            </Dato>
          )}
          {c.respuesta && (
            <Dato etiqueta="Respuesta">
              {NOMBRE_RESPUESTA_PROVEEDOR[c.respuesta]}
              {c.diagnostico && ` · ${c.diagnostico}`}
              {c.costoReparacion &&
                ` · reparación ${formatoSoles(c.costoReparacion)} (la paga ${c.pagaReparacion ?? "—"})`}
            </Dato>
          )}
          {c.resolucion && (
            <Dato etiqueta="Resolución">{NOMBRE_RESOLUCION_CASO[c.resolucion]}</Dato>
          )}
          {c.notaCreditoId && (
            <Dato etiqueta="Nota de crédito">
              <Link
                href={`/hojas/nota-credito/${c.notaCreditoId}?desde=devoluciones`}
                className="text-aspire-indigo hover:underline"
                data-testid="ver-nota"
              >
                Ver la nota de crédito
              </Link>
            </Dato>
          )}
          {c.unidadDestino && (
            <Dato etiqueta="Unidad fallada">
              {NOMBRE_DESTINO_UNIDAD[c.unidadDestino]}
              {c.unidadDestino === "en_garantia" && (
                <>
                  {" "}
                  ·{" "}
                  <Link href="/garantias/almacen" className="text-aspire-indigo hover:underline">
                    Almacén de garantía
                  </Link>
                </>
              )}
            </Dato>
          )}
          {c.costo && (
            <Dato etiqueta="Costo para la empresa">
              <span data-testid="costo-caso">
                {formatoSoles(c.costo.costoTotal)}
                {c.costo.enRiesgo !== "0.00" && ` · en riesgo ${formatoSoles(c.costo.enRiesgo)}`}
              </span>
            </Dato>
          )}
          {abierto && <Dato etiqueta="Días abierto">{c.diasAbierto}</Dato>}
        </dl>
      </Tarjeta>

      {c.estado === "recibido" && gestiona && (
        <Tarjeta titulo="Enviar al proveedor o servicio técnico">
          <FormularioAccion
            accion={accionEnviarCaso.bind(null, c.id)}
            boton="Enviar"
            className="grid max-w-xl gap-4"
          >
            <Campo id="env-proveedor" etiqueta="Proveedor">
              <Selector id="env-proveedor" name="proveedorId" defaultValue="">
                <option value="">Elige el proveedor</option>
                {proveedores.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.razonSocial}
                  </option>
                ))}
              </Selector>
            </Campo>
            <Campo id="env-ref" etiqueta="Guía o número de servicio">
              <Input id="env-ref" name="referencia" maxLength={60} />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

      {c.estado === "en_proveedor" && gestiona && (
        <Tarjeta titulo="Respuesta del proveedor">
          <FormularioAccion
            accion={accionResponderCaso.bind(null, c.id)}
            boton="Anotar la respuesta"
            className="grid max-w-xl gap-4"
          >
            <Campo id="resp-respuesta" etiqueta="Qué respondió">
              <Selector id="resp-respuesta" name="respuesta" defaultValue="reparado">
                {(["reparado", "reponer", "no_procede", "nota_credito_proveedor"] as const).map(
                  (r) => (
                    <option key={r} value={r}>
                      {NOMBRE_RESPUESTA_PROVEEDOR[r]}
                    </option>
                  ),
                )}
              </Selector>
            </Campo>
            <Campo id="resp-diag" etiqueta="Diagnóstico">
              <Input id="resp-diag" name="diagnostico" maxLength={500} />
            </Campo>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo
                id="resp-costo"
                etiqueta="Costo de reparación (sin IGV)"
                ayuda="Déjalo vacío si no hubo."
              >
                <Input id="resp-costo" name="costoReparacion" inputMode="decimal" />
              </Campo>
              <Campo id="resp-paga" etiqueta="Quién la paga">
                <Selector id="resp-paga" name="paga" defaultValue="empresa">
                  <option value="empresa">La empresa</option>
                  <option value="proveedor">El proveedor</option>
                </Selector>
              </Campo>
            </div>
          </FormularioAccion>
        </Tarjeta>
      )}

      {abierto && c.estado !== "en_proveedor" && resuelve && (
        <>
          <Tarjeta titulo="Resolver con el cliente">
            <FormularioAccion
              accion={accionCerrarCaso.bind(null, c.id)}
              boton="Cerrar el caso"
              className="grid max-w-xl gap-4"
            >
              <Campo
                id="cer-resolucion"
                etiqueta="Resolución"
                ayuda="Sin dinero: no se emite comprobante."
              >
                <Selector
                  id="cer-resolucion"
                  name="resolucion"
                  defaultValue={c.respuesta === "no_procede" ? "no_procede" : "reparado"}
                >
                  <option value="reparado">{NOMBRE_RESOLUCION_CASO.reparado}</option>
                  <option value="cambio_misma_unidad">
                    {NOMBRE_RESOLUCION_CASO.cambio_misma_unidad}
                  </option>
                  <option value="no_procede">{NOMBRE_RESOLUCION_CASO.no_procede}</option>
                </Selector>
              </Campo>
              {c.serie && (
                <Campo
                  id="cer-serie"
                  etiqueta="Serie de la unidad nueva"
                  ayuda="Solo en el cambio por otra unidad igual."
                >
                  <Input id="cer-serie" name="serieNueva" maxLength={60} autoComplete="off" />
                </Campo>
              )}
            </FormularioAccion>
          </Tarjeta>
          <Tarjeta titulo="Resolver con nota de crédito">
            <p className="mb-3 max-w-xl text-sm text-muted-foreground">
              Usa la misma devolución de la caja: pide un turno abierto en este equipo. La unidad
              fallada entra al almacén de garantía.
            </p>
            <FormularioAccion
              accion={accionCerrarConNota.bind(null, c.id)}
              boton="Emitir la nota de crédito y cerrar"
              className="grid max-w-xl gap-4"
              confirmar="Se emite la nota de crédito y el caso se cierra. ¿Continuar?"
            >
              <Campo id="not-resolucion" etiqueta="Resolución">
                <Selector id="not-resolucion" name="resolucion" defaultValue="nota_credito">
                  <option value="nota_credito">{NOMBRE_RESOLUCION_CASO.nota_credito}</option>
                  <option value="cambio_otro_producto">
                    {NOMBRE_RESOLUCION_CASO.cambio_otro_producto}
                  </option>
                </Selector>
              </Campo>
              <div className="grid gap-4 sm:grid-cols-3">
                <Campo id="not-destino" etiqueta="El dinero">
                  <Selector id="not-destino" name="destino" defaultValue="reembolso">
                    <option value="reembolso">Se devuelve</option>
                    <option value="saldo">Queda como saldo de la nota</option>
                  </Selector>
                </Campo>
                <Campo id="not-medio" etiqueta="Se devuelve con">
                  <Selector id="not-medio" name="medio" defaultValue="efectivo">
                    <option value="efectivo">Efectivo</option>
                    <option value="yape">Yape</option>
                    <option value="plin">Plin</option>
                    <option value="tarjeta">Tarjeta</option>
                    <option value="transferencia">Transferencia</option>
                  </Selector>
                </Campo>
                <Campo id="not-operacion" etiqueta="N.º de operación" ayuda="Si el medio la pide.">
                  <Input id="not-operacion" name="numeroOperacion" maxLength={40} />
                </Campo>
              </div>
            </FormularioAccion>
          </Tarjeta>
        </>
      )}

      {c.estado === "recibido" && recibe && (
        <Tarjeta titulo="Anular por error de registro">
          <FormularioAccion
            accion={accionAnularCaso.bind(null, c.id)}
            boton="Anular el caso"
            variante="destructive"
            className="grid max-w-xl gap-4"
            confirmar="El caso queda anulado. ¿Continuar?"
          >
            <Campo id="anu-motivo" etiqueta="Motivo">
              <Input id="anu-motivo" name="motivo" maxLength={300} />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

      <Tarjeta titulo="Historial">
        <ol className="space-y-2 text-sm" data-testid="historial-caso">
          {c.eventos.map((e, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2">
              <span>
                <span className="font-semibold">
                  {NOMBRE_ACCION_CASO[e.accion as keyof typeof NOMBRE_ACCION_CASO] ?? e.accion}
                </span>
                {e.detalle && <span className="text-muted-foreground"> · {e.detalle}</span>}
              </span>
              <span className="text-muted-foreground">
                {e.usuario} · {formatoFechaHora(e.fecha)}
              </span>
            </li>
          ))}
        </ol>
      </Tarjeta>
    </div>
  );
}
