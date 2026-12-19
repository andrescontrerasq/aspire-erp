import {
  DIAS_PARA_ABANDONO,
  enlaceWhatsapp,
  esErrorDeNegocio,
  listarTalleres,
  verPedidoPersonalizacion,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import {
  formatoFecha,
  formatoFechaHora,
  NOMBRE_ACCION_PERSONALIZACION,
  NOMBRE_ESTADO_PERSONALIZACION,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { z } from "zod";
import {
  accionAbandonar,
  accionCancelar,
  accionCorregirCosto,
  accionEnviarAlTaller,
  accionRecibirDelTaller,
  accionRehacer,
} from "./acciones";

export const metadata: Metadata = { title: "Pedido de personalización" };

/** Días enteros desde ese instante (la regla exacta, en días de Lima, la aplica `core`). */
function diasDesde(fecha: Date): number {
  return Math.floor((Date.now() - fecha.getTime()) / (24 * 60 * 60 * 1000));
}

function CamposCosto({ prefijo }: { prefijo: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Campo id={`${prefijo}-monto`} etiqueta="Lo que cobró el taller (S/)">
        <Input id={`${prefijo}-monto`} name="monto" inputMode="decimal" />
      </Campo>
      <Campo id={`${prefijo}-comprobante`} etiqueta="Su comprobante" ayuda="Opcional.">
        <Input id={`${prefijo}-comprobante`} name="comprobante" maxLength={40} />
      </Campo>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="conFactura" />
        Con factura (el costo va sin IGV)
      </label>
    </div>
  );
}

// Detalle del pedido de personalización (personalizacion.md, sección 9): historial, costo del
// taller (quien gestiona), margen (`costos.ver`) y los pasos según estado y permiso. Cobrar el
// adelanto y entregar con el saldo se hacen en la caja.
export default async function PaginaPedidoPersonalizacion({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { actor } = await requerirSesion();
  if (!z.uuid().safeParse(id).success) notFound();
  let p: Awaited<ReturnType<typeof verPedidoPersonalizacion>>;
  try {
    p = await verPedidoPersonalizacion(actor, id);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return <SinPermiso />;
    throw error;
  }
  if (!p) notFound();
  const talleres =
    p.puede.gestionar && p.estado === "registrado" ? await listarTalleres(actor) : [];
  const whatsapp =
    p.estado === "listo"
      ? enlaceWhatsapp(
          p.clienta.telefono,
          `Hola, tu pedido ${p.numero} ya está listo para recoger en ${p.local}. Saldo por pagar: ${formatoSoles(p.saldo)}.`,
        )
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/ventas/personalizacion"
            className="text-sm text-aspire-indigo hover:underline"
          >
            ← Personalización
          </Link>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">{p.numero}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {NOMBRE_ESTADO_PERSONALIZACION[p.estado]} · {p.local} · atendió {p.atendio}
            {p.atrasado && " · atrasado"}
          </p>
        </div>
        {whatsapp && (
          <a
            href={whatsapp}
            target="_blank"
            rel="noreferrer"
            className="rounded-md border px-4 py-2 text-sm font-semibold hover:bg-muted"
          >
            Avisar por WhatsApp
          </a>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Tarjeta>
          <p className="text-xs text-muted-foreground">Clienta</p>
          <Link href={`/clientes/${p.clienta.id}`} className="font-semibold hover:underline">
            {p.clienta.nombre}
          </Link>
          {p.clienta.telefono && <p className="text-sm">{p.clienta.telefono}</p>}
        </Tarjeta>
        <Tarjeta>
          <p className="text-xs text-muted-foreground">Prometido para</p>
          <p className="font-semibold">{formatoFecha(p.fechaPrometida)}</p>
        </Tarjeta>
        <Tarjeta>
          <p className="text-xs text-muted-foreground">Total · adelanto</p>
          <p className="font-semibold tabular-nums">
            {formatoSoles(p.total)} · {formatoSoles(p.adelanto)}
          </p>
        </Tarjeta>
        <Tarjeta>
          <p className="text-xs text-muted-foreground">Saldo</p>
          <p className="font-semibold tabular-nums" data-testid="saldo">
            {formatoSoles(p.saldo)}
          </p>
        </Tarjeta>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Línea</th>
              <th className="px-4 py-3 text-right font-semibold">Cant.</th>
              <th className="px-4 py-3 text-right font-semibold">Precio</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {p.lineas.map((l, i) => (
              <tr key={i} className="border-b last:border-0">
                <td className="px-4 py-3">
                  {l.descripcion}
                  {l.detalle && (
                    <span className="block whitespace-pre-line text-xs text-muted-foreground">
                      {l.detalle}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{l.cantidad}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {l.precioUnitario ? formatoSoles(l.precioUnitario) : "—"}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {l.total ? formatoSoles(l.total) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(p.costo || p.margen !== null || p.taller) && (
        <Tarjeta titulo="Taller">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            {p.taller && (
              <div>
                <dt className="text-muted-foreground">Taller</dt>
                <dd>{p.taller.nombre}</dd>
              </div>
            )}
            {p.costo?.monto && (
              <div>
                <dt className="text-muted-foreground">Cobró</dt>
                <dd className="tabular-nums">
                  {formatoSoles(p.costo.monto)} {p.costo.conFactura ? "con factura" : "sin factura"}
                  {p.costo.comprobante && ` (${p.costo.comprobante})`} · costo{" "}
                  {formatoSoles(p.costo.costoSinIgv ?? "0")}
                </dd>
              </div>
            )}
            {p.margen !== null && (
              <div>
                <dt className="text-muted-foreground">Margen del pedido (sin IGV)</dt>
                <dd className="font-semibold tabular-nums" data-testid="margen">
                  {formatoSoles(p.margen)}
                </dd>
              </div>
            )}
          </dl>
        </Tarjeta>
      )}

      {p.estado === "registrado" && p.puede.gestionar && (
        <Tarjeta titulo="Enviar al taller">
          <FormularioAccion accion={accionEnviarAlTaller.bind(null, p.id)} boton="Enviar al taller">
            <Campo id="tallerId" etiqueta="Taller">
              <Selector id="tallerId" name="tallerId" defaultValue="">
                <option value="" disabled>
                  Elige el taller
                </option>
                {talleres.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nombre}
                  </option>
                ))}
              </Selector>
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

      {p.estado === "en_taller" && p.puede.gestionar && (
        <Tarjeta titulo="Recibir del taller">
          <FormularioAccion
            accion={accionRecibirDelTaller.bind(null, p.id)}
            boton="Marcar listo"
            className="grid gap-4"
          >
            <CamposCosto prefijo="recibir" />
          </FormularioAccion>
        </Tarjeta>
      )}

      {p.estado === "listo" && (
        <Tarjeta titulo="Entregar">
          <p className="text-sm text-muted-foreground">
            Se entrega en la caja: cobra el saldo de {formatoSoles(p.saldo)} y emite el comprobante
            que descuenta el adelanto.
          </p>
          {p.puede.registrar && (
            <Link
              href={`/caja/personalizacion/${p.id}`}
              className="mt-3 inline-block text-sm font-semibold text-aspire-indigo hover:underline"
            >
              Entregar en la caja de este equipo →
            </Link>
          )}
        </Tarjeta>
      )}

      {p.estado === "listo" && p.puede.gestionar && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Tarjeta titulo="Corregir el costo del taller">
            <FormularioAccion
              accion={accionCorregirCosto.bind(null, p.id)}
              boton="Corregir costo"
              variante="outline"
              className="grid gap-4"
            >
              <CamposCosto prefijo="corregir" />
            </FormularioAccion>
          </Tarjeta>
          <Tarjeta titulo="Rehacer">
            <FormularioAccion
              accion={accionRehacer.bind(null, p.id)}
              boton="Devolver al taller"
              variante="outline"
            >
              <Campo id="motivo-rehacer" etiqueta="Qué salió mal">
                <Input id="motivo-rehacer" name="motivo" maxLength={500} />
              </Campo>
            </FormularioAccion>
          </Tarjeta>
        </div>
      )}

      {p.estado === "registrado" && p.puede.cancelar && (
        <Tarjeta titulo="Cancelar el pedido">
          <FormularioAccion
            accion={accionCancelar.bind(null, p.id)}
            boton="Cancelar y devolver el adelanto"
            variante="destructive"
            confirmar={`Se devuelve ${formatoSoles(p.adelanto)} con nota de crédito desde la caja de este equipo. No se deshace. ¿Seguir?`}
          >
            <p className="text-sm text-muted-foreground">
              Solo antes de ir al taller. Se hace desde la caja con el turno abierto.
            </p>
            <Campo id="motivo-cancelar" etiqueta="Motivo">
              <Input id="motivo-cancelar" name="motivo" maxLength={500} />
            </Campo>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="medio" etiqueta="Se devuelve por">
                <Selector id="medio" name="medio" defaultValue="efectivo">
                  <option value="efectivo">Efectivo</option>
                  <option value="yape">Yape</option>
                  <option value="plin">Plin</option>
                  <option value="tarjeta">Tarjeta</option>
                  <option value="transferencia">Transferencia</option>
                </Selector>
              </Campo>
              <Campo id="numeroOperacion" etiqueta="N.° de operación" ayuda="Si no es efectivo.">
                <Input id="numeroOperacion" name="numeroOperacion" maxLength={40} />
              </Campo>
            </div>
          </FormularioAccion>
        </Tarjeta>
      )}

      {p.estado === "listo" &&
        p.puede.cancelar &&
        p.listoEn &&
        diasDesde(p.listoEn) >= DIAS_PARA_ABANDONO && (
          <Tarjeta titulo="No recogido">
            <FormularioAccion
              accion={accionAbandonar.bind(null, p.id)}
              boton="Dar por no recogido"
              variante="destructive"
              confirmar="La prenda sale del stock y el adelanto no se devuelve. No se deshace. ¿Seguir?"
            >
              <p className="text-sm text-muted-foreground">
                Lleva {diasDesde(p.listoEn)} días listo y la clienta no vino.
              </p>
              <Campo id="motivo-abandonar" etiqueta="Motivo">
                <Input id="motivo-abandonar" name="motivo" maxLength={500} />
              </Campo>
            </FormularioAccion>
          </Tarjeta>
        )}

      <Tarjeta titulo="Historial">
        <ol className="space-y-2 text-sm">
          {p.eventos.map((e, i) => (
            <li key={i}>
              <span className="text-muted-foreground">{formatoFechaHora(e.fecha)}</span> ·{" "}
              {NOMBRE_ACCION_PERSONALIZACION[e.accion] ?? e.accion} · {e.usuario}
              {e.motivo && <span className="block text-muted-foreground">{e.motivo}</span>}
            </li>
          ))}
        </ol>
      </Tarjeta>
    </div>
  );
}
