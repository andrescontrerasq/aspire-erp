// Solicitudes de borrado de datos de quien no tiene ficha (docs/modulos/clientes.md, 14.8, C16):
// compró sin cliente, no llegó a pagar en la web o solo dejó un caso de garantía. Solo admin.
import {
  puedeEnAlgunLocal,
  solicitudesSinFicha,
  type SolicitudSinFichaVista,
  type TipoDocumentoIdentidad,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  CamposSolicitud,
  dia,
  ESTADO_SOLICITUD,
  estadoConPlazo,
  NOMBRE_CANAL_SOLICITUD,
} from "../partes-cancelacion";
import { accionRegistrarSolicitudSinFicha } from "./acciones";

export const metadata: Metadata = { title: "Borrado de datos" };

/** Con qué se busca a la persona; al atenderla ya no queda nada. */
function quien(s: SolicitudSinFichaVista): string {
  const partes = [
    s.documento &&
      `${NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[s.documento.tipo as TipoDocumentoIdentidad]} ${s.documento.numero}`,
    s.correo,
    s.casoNumero,
  ].filter(Boolean);
  return partes.length > 0 ? partes.join(" · ") : "Datos borrados";
}

export default async function PaginaBorradoDatos({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "clientes.cancelar_datos")) return <SinPermiso />;
  const [solicitudes, busqueda] = await Promise.all([solicitudesSinFicha(actor), searchParams]);

  const pendientes = solicitudes.filter((s) => s.atendidaEn === null);
  const atendidas = solicitudes.filter((s) => s.atendidaEn !== null);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Borrado de datos</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Solicitudes de quien no tiene ficha de cliente (Ley 29733): no llegó a pagar en la web o
          compró sin registrarse. Si tiene ficha, regístrala desde{" "}
          <Link href="/clientes" className="text-aspire-indigo hover:underline">
            Clientes
          </Link>
          .
        </p>
      </div>
      {busqueda.atendida === "1" && (
        <Mensaje estado={{ ok: "Solicitud atendida: sus datos ya se borraron." }} />
      )}

      <Tarjeta titulo="Por atender">
        {pendientes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay solicitudes por atender.</p>
        ) : (
          <TablaSolicitudes solicitudes={pendientes} />
        )}
      </Tarjeta>

      <Tarjeta titulo="Registrar una solicitud">
        <FormularioAccion
          accion={accionRegistrarSolicitudSinFicha}
          boton="Registrar solicitud"
          limpiar
          className="grid max-w-xl gap-3 sm:grid-cols-2"
        >
          <p className="text-sm text-muted-foreground sm:col-span-2">
            Anota al menos uno: su documento, su correo o el número de su caso de garantía. Se
            borran al atender la solicitud.
          </p>
          <Campo id="tipoDocumento" etiqueta="Tipo de documento">
            <Selector id="tipoDocumento" name="tipoDocumento" defaultValue="1">
              {(["1", "4", "7", "6"] as const).map((t) => (
                <option key={t} value={t}>
                  {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[t]}
                </option>
              ))}
            </Selector>
          </Campo>
          <Campo id="numeroDocumento" etiqueta="Número de documento">
            <Input id="numeroDocumento" name="numeroDocumento" maxLength={20} autoComplete="off" />
          </Campo>
          <Campo id="correo" etiqueta="Correo">
            <Input id="correo" name="correo" type="email" maxLength={200} autoComplete="off" />
          </Campo>
          <Campo id="casoNumero" etiqueta="Caso de garantía">
            <Input id="casoNumero" name="casoNumero" maxLength={20} placeholder="GR-000012" />
          </Campo>
          <CamposSolicitud />
        </FormularioAccion>
      </Tarjeta>

      {atendidas.length > 0 && (
        <Tarjeta>
          <details className="text-sm" data-testid="solicitudes-atendidas">
            <summary className="cursor-pointer font-semibold">
              Atendidas ({String(atendidas.length)})
            </summary>
            <div className="mt-3">
              <TablaSolicitudes solicitudes={atendidas} />
            </div>
          </details>
        </Tarjeta>
      )}
    </div>
  );
}

function TablaSolicitudes({ solicitudes }: { solicitudes: SolicitudSinFichaVista[] }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b text-left text-muted-foreground">
          <tr>
            <th className="py-2 pr-4 font-semibold">De quién</th>
            <th className="py-2 pr-4 font-semibold">Llegó</th>
            <th className="py-2 pr-4 font-semibold">Canal</th>
            <th className="py-2 pr-4 font-semibold">Responder hasta</th>
            <th className="py-2 pr-4 font-semibold">Estado</th>
            <th className="py-2">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {solicitudes.map((s) => (
            <tr key={s.id} className="border-b last:border-0" data-testid="solicitud">
              <td className="py-2 pr-4 font-medium">{quien(s)}</td>
              <td className="py-2 pr-4 whitespace-nowrap">{dia(s.recibidaEl)}</td>
              <td className="py-2 pr-4 whitespace-nowrap">{NOMBRE_CANAL_SOLICITUD[s.canal]}</td>
              <td className="py-2 pr-4 whitespace-nowrap">{dia(s.venceEl)}</td>
              <td className={`py-2 pr-4 ${ESTADO_SOLICITUD[s.estado].clase}`}>
                {estadoConPlazo(s)}
              </td>
              <td className="py-2">
                {!s.atendidaEn && (
                  <Link
                    href={`/clientes/borrado-datos/${s.id}`}
                    className="font-semibold text-aspire-indigo hover:underline"
                  >
                    Atender
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
