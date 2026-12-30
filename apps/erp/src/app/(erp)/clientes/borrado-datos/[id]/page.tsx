// Atender una solicitud sin ficha (docs/modulos/clientes.md, 14.8): qué se borra, qué lo frena y la
// confirmación. Solo admin; `core` vuelve a revisar todo al confirmar.
import {
  CONFIRMACION_CANCELACION,
  previaSolicitudSinFicha,
  puedeEnAlgunLocal,
  solicitudesSinFicha,
  type TipoDocumentoIdentidad,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  dia,
  ESTADO_SOLICITUD,
  estadoConPlazo,
  NOMBRE_CANAL_SOLICITUD,
  QueSeBorra,
} from "../../partes-cancelacion";
import { accionAtenderSolicitudSinFicha } from "../acciones";

export const metadata: Metadata = { title: "Atender solicitud" };

export default async function PaginaAtenderSolicitud({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "clientes.cancelar_datos")) return <SinPermiso />;
  const { id } = await params;
  const s = (await solicitudesSinFicha(actor)).find((x) => x.id === id);
  if (!s) notFound();
  const previa = s.atendidaEn ? null : await previaSolicitudSinFicha(actor, s.id);
  const nada =
    previa !== null &&
    previa.pedidosSinFicha + previa.casosGarantia + previa.pedidosPorMarcar.length === 0;

  return (
    <div className="space-y-6">
      <Link href="/clientes/borrado-datos" className="text-sm text-aspire-indigo hover:underline">
        ← Borrado de datos
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Atender solicitud</h1>

      <Tarjeta titulo="La solicitud">
        <dl className="grid max-w-2xl gap-3 text-sm sm:grid-cols-2" data-testid="datos-solicitud">
          {s.documento && (
            <Dato
              etiqueta={NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[s.documento.tipo as TipoDocumentoIdentidad]}
            >
              {s.documento.numero}
            </Dato>
          )}
          {s.correo && <Dato etiqueta="Correo">{s.correo}</Dato>}
          {s.casoNumero && <Dato etiqueta="Caso de garantía">{s.casoNumero}</Dato>}
          <Dato etiqueta="Llegó">
            {dia(s.recibidaEl)} · {NOMBRE_CANAL_SOLICITUD[s.canal]}
          </Dato>
          <Dato etiqueta="Responder hasta">{dia(s.venceEl)}</Dato>
          <Dato etiqueta="Estado">
            <span className={ESTADO_SOLICITUD[s.estado].clase}>{estadoConPlazo(s)}</span>
          </Dato>
          <Dato etiqueta="Cómo se verificó">{s.verificacion}</Dato>
        </dl>
      </Tarjeta>

      {previa && previa.fichasConSuCorreo.length > 0 && !previa.fichaId && (
        <div
          className="rounded-lg bg-aspire-lavanda px-4 py-3 text-sm"
          data-testid="fichas-con-su-correo"
        >
          Hay fichas de cliente con este correo. Si una es suya, su borrado se hace desde ahí:{" "}
          {previa.fichasConSuCorreo.map((f, i) => (
            <span key={f}>
              {i > 0 && ", "}
              <Link href={`/clientes/${f}#cancelacion`} className="font-semibold underline">
                ver ficha {String(i + 1)}
              </Link>
            </span>
          ))}
          .
        </div>
      )}

      {previa && (
        <Tarjeta titulo="Borrar sus datos">
          <div className="space-y-3 text-sm" data-testid="atender-solicitud">
            {previa.fichaId ? (
              <p data-testid="ya-tiene-ficha">
                Esta persona ya tiene ficha.{" "}
                <Link
                  href={`/clientes/${previa.fichaId}#cancelacion`}
                  className="font-semibold text-aspire-indigo hover:underline"
                >
                  Anonimízala desde ahí
                </Link>{" "}
                y esta solicitud quedará atendida.
              </p>
            ) : previa.pendientes.length > 0 ? (
              <div data-testid="cancelacion-pendientes">
                <p>Antes hay que cerrar lo que está abierto:</p>
                <ul className="mt-1 list-disc pl-5">
                  {previa.pendientes.map((p) => (
                    <li key={p.referencia}>{p.referencia}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <FormularioAccion
                accion={accionAtenderSolicitudSinFicha.bind(null, s.id)}
                boton={nada ? "Marcar como atendida" : "Borrar datos"}
                variante="destructive"
                className="grid max-w-xl gap-3"
              >
                <p>
                  No se puede deshacer. También se borran los datos de esta solicitud; los
                  comprobantes se conservan porque SUNAT lo exige.
                </p>
                {nada && (
                  <p className="font-semibold" data-testid="sin-datos">
                    No encontramos datos suyos. Al confirmar, la solicitud queda atendida.
                  </p>
                )}
                <QueSeBorra previa={previa} />
                <Campo
                  id="confirmacion"
                  etiqueta={`Escribe ${CONFIRMACION_CANCELACION} para confirmar`}
                >
                  <Input id="confirmacion" name="confirmacion" autoComplete="off" required />
                </Campo>
              </FormularioAccion>
            )}
          </div>
        </Tarjeta>
      )}
    </div>
  );
}

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
