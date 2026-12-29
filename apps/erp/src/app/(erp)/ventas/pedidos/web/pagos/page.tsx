import { pendientesPagosWeb, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionMarcarDevolucionHecha, accionResolverPagoARevisar } from "./acciones";
import { CamposCierre } from "./campos-cierre";

export const metadata: Metadata = { title: "Pagos web pendientes" };

// Por qué un cobro quedó «a revisar» (`decidirAviso` en core; cualquier otro código es un error
// al armar la venta, P18).
const MOTIVO_A_REVISAR: Record<string, string> = {
  monto: "lo cobrado no coincide con el total del pedido",
  moneda: "la pasarela cobró en otra moneda",
  estado: "el pedido ya estaba cancelado cuando llegó el pago",
  anonimizado:
    "los datos del pedido ya se borraron: no se puede vender ni enviar, hay que devolver el dinero",
};

function motivoARevisar(codigo: string | null): string {
  if (codigo === null) return "—";
  return MOTIVO_A_REVISAR[codigo] ?? `no se pudo armar la venta (${codigo})`;
}

// El último error de la devolución es `<código>[ HTTP <estado>]` (`mandarDevolucionesPendientes`).
function respuestaPasarela(resultado: string | null): string {
  if (resultado === null) return "—";
  const http = /HTTP (\d{3})/.exec(resultado)?.[1];
  if (resultado.startsWith("http")) {
    return `la pasarela no respondió bien${http ? ` (HTTP ${http})` : ""}`;
  }
  return resultado;
}

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

function Monto({ monto, moneda }: { monto: string; moneda: string }) {
  return <>{moneda === "PEN" ? formatoSoles(monto) : `${moneda} ${monto}`}</>;
}

// Pagos web que necesitan al admin (docs/modulos/pago-web.md, P5, P14, P18; migración 0041):
// cobros «a revisar» que no se volvieron venta y devoluciones que la pasarela no aceptó tras tres
// intentos. El admin lo resuelve en el panel de la pasarela y aquí deja constancia. Sin datos
// personales ni de tarjeta: pedido, monto, transacción, fecha y motivo. `core` autoriza la lectura
// y cada acción (`pagos_web.resolver`, solo admin).
export default async function PaginaPagosWebPendientes() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pagos_web.resolver")) return <SinPermiso />;
  const { pagosARevisar, devolucionesFallidas } = await pendientesPagosWeb(actor);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/ventas/pedidos" className="hover:underline">
            Pedidos
          </Link>{" "}
          / Pagos web pendientes
        </p>
        <h1 className="mt-1 font-display text-2xl font-bold text-aspire-azul">
          Pagos web pendientes
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Lo que la pasarela cobró o debía devolver y quedó sin cerrar. Revísalo en el panel de la
          pasarela con el número de transacción y anota aquí qué hiciste.
        </p>
      </div>

      <section className="space-y-4" data-testid="pagos-a-revisar">
        <h2 className="font-display text-lg font-bold text-aspire-azul">
          Pagos a revisar ({String(pagosARevisar.length)})
        </h2>
        {pagosARevisar.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay pagos a revisar.</p>
        ) : (
          pagosARevisar.map((p) => (
            <Tarjeta key={p.cobroId}>
              <div data-testid="pago-a-revisar" className="space-y-4">
                <dl className="grid gap-3 sm:grid-cols-3">
                  <Dato etiqueta="Pedido">
                    <Link href={`/ventas/pedidos/web/${p.pedidoId}`} className="underline">
                      {p.pedidoNumero}
                    </Link>
                  </Dato>
                  <Dato etiqueta="Cobrado">
                    <Monto monto={p.monto} moneda={p.moneda} />
                  </Dato>
                  <Dato etiqueta="Llegó">{formatoFechaHora(p.recibidoEn)}</Dato>
                  <Dato etiqueta="Transacción">
                    <span className="font-mono text-xs">{p.transaccionId}</span> · {p.proveedor}
                  </Dato>
                  <div className="sm:col-span-2">
                    <Dato etiqueta="Por qué quedó a revisar">{motivoARevisar(p.motivo)}</Dato>
                  </div>
                </dl>
                <p className="text-sm text-muted-foreground">
                  Si hay que devolver el dinero, hazlo en el panel de la pasarela: desde el ERP no
                  se devuelve nada. Ciérralo aquí cuando ya esté resuelto.
                </p>
                <FormularioAccion
                  accion={accionResolverPagoARevisar.bind(null, p.cobroId)}
                  boton="Cerrar pago"
                  variante="outline"
                  confirmar={
                    p.motivo === "anonimizado"
                      ? "¿Cerrar este pago? No se puede volver a abrir."
                      : "¿Cerrar este pago? Le enviaremos un correo a la clienta. No se puede volver a abrir."
                  }
                >
                  <CamposCierre cobroId={p.cobroId} />
                </FormularioAccion>
              </div>
            </Tarjeta>
          ))
        )}
      </section>

      <section className="space-y-4" data-testid="devoluciones-fallidas">
        <h2 className="font-display text-lg font-bold text-aspire-azul">
          Devoluciones fallidas ({String(devolucionesFallidas.length)})
        </h2>
        {devolucionesFallidas.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay devoluciones fallidas.</p>
        ) : (
          devolucionesFallidas.map((d) => (
            <Tarjeta key={d.devolucionId}>
              <div data-testid="devolucion-fallida" className="space-y-4">
                <dl className="grid gap-3 sm:grid-cols-3">
                  <Dato etiqueta="Pedido">
                    <Link href={`/ventas/pedidos/web/${d.pedidoId}`} className="underline">
                      {d.pedidoNumero}
                    </Link>
                  </Dato>
                  <Dato etiqueta="Por devolver">
                    <Monto monto={d.monto} moneda={d.moneda} />
                  </Dato>
                  <Dato etiqueta="Último intento">
                    {formatoFechaHora(d.fallidaEn)} · {String(d.intentos)} intentos
                  </Dato>
                  <Dato etiqueta="Transacción del cobro">
                    <span className="font-mono text-xs">{d.transaccionId}</span> · {d.proveedor}
                  </Dato>
                  <div className="sm:col-span-2">
                    <Dato etiqueta="Respuesta de la pasarela">
                      {respuestaPasarela(d.resultado)}
                    </Dato>
                  </div>
                </dl>
                <p className="text-sm text-muted-foreground">
                  Haz la devolución en el panel de la pasarela y anota el número que te dio.
                </p>
                <FormularioAccion
                  accion={accionMarcarDevolucionHecha.bind(null, d.devolucionId)}
                  boton="Marcar como devuelta"
                  confirmar="¿Ya hiciste la devolución en el panel de la pasarela?"
                >
                  <Campo id={`operacion-${d.devolucionId}`} etiqueta="Número de la devolución">
                    <Input id={`operacion-${d.devolucionId}`} name="operacion" maxLength={60} />
                  </Campo>
                </FormularioAccion>
              </div>
            </Tarjeta>
          ))
        )}
      </section>
    </div>
  );
}
