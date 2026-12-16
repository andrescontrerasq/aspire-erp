import {
  esErrorDeNegocio,
  leerPuntosCliente,
  puedeEnAlgunLocal,
  TERMINOS_PUNTOS,
  type Actor,
  type PuntosCliente,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_MOVIMIENTO_PUNTOS, formatoFechaHora } from "@/componentes/nombres";
import {
  accionAjustarPuntos,
  accionInscribirPuntosFicha,
  accionRetirarPuntosFicha,
} from "../acciones-puntos";

const diaLima = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});

const puntosTexto = (n: number) => n.toLocaleString("es-PE");

function Dato({ etiqueta, valor, testId }: { etiqueta: string; valor: string; testId?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-semibold tabular-nums" data-testid={testId}>
        {valor}
      </dd>
    </div>
  );
}

/**
 * Bloque «Puntos» de la ficha (puntos.md, entrega 7.1d-b): estado, saldo, últimos movimientos,
 * inscribir o retirar (`puntos.inscribir`) y el ajuste del admin con motivo (`puntos.ajustar`).
 * La encargada y la vendedora lo ven desde una de sus tiendas: el programa es de toda la empresa.
 */
export async function PuntosDeCliente({
  actor,
  id,
  tipoDocumento,
  activo,
}: {
  actor: Actor;
  id: string;
  tipoDocumento: string;
  activo: boolean;
}) {
  if (!puedeEnAlgunLocal(actor, "puntos.ver")) return null;
  const localId = actor.locales[0];
  let p: PuntosCliente;
  try {
    p = await leerPuntosCliente(actor, id, localId === undefined ? {} : { localId });
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  }
  const inscribe = puedeEnAlgunLocal(actor, "puntos.inscribir");
  const ajusta = puedeEnAlgunLocal(actor, "puntos.ajustar");
  const inscribible = tipoDocumento === "1" || tipoDocumento === "4";
  const s = p.saldo;

  return (
    <Tarjeta titulo="Puntos">
      <div className="space-y-5 text-sm" data-testid="puntos-ficha">
        <p data-testid="puntos-estado">
          {p.estado === "inscrito" && p.inscritoEn
            ? `En el programa desde el ${diaLima.format(p.inscritoEn)}.`
            : p.estado === "retirado"
              ? "Se retiró del programa. Puede volver a inscribirse."
              : "No está en el programa."}
        </p>

        {p.estado !== "no_inscrito" && (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <Dato etiqueta="Saldo" valor={puntosTexto(s.saldo)} testId="puntos-saldo" />
            <Dato
              etiqueta="Disponible"
              valor={puntosTexto(Math.max(0, s.disponible))}
              testId="puntos-disponible"
            />
            <Dato etiqueta="Por liberar" valor={puntosTexto(s.porLiberar)} />
            <Dato etiqueta="Reservado" valor={puntosTexto(s.reservado)} />
            <Dato etiqueta="Vale hoy" valor={formatoSoles(p.valorDisponible)} />
          </dl>
        )}

        {p.movimientos.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full" data-testid="puntos-movimientos">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-semibold">Fecha</th>
                  <th className="py-2 pr-4 font-semibold">Movimiento</th>
                  <th className="py-2 pr-4 text-right font-semibold">Puntos</th>
                  <th className="py-2 pr-4 font-semibold">Disponibles desde</th>
                  <th className="py-2 font-semibold">Motivo</th>
                </tr>
              </thead>
              <tbody>
                {p.movimientos.map((m) => (
                  <tr key={m.id} className="border-b last:border-0">
                    <td className="py-2 pr-4">{formatoFechaHora(m.fecha)}</td>
                    <td className="py-2 pr-4">{NOMBRE_MOVIMIENTO_PUNTOS[m.tipo]}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {m.puntos > 0 ? "+" : ""}
                      {puntosTexto(m.puntos)}
                    </td>
                    <td className="py-2 pr-4">
                      {m.tipo === "gana" ? diaLima.format(m.disponibleDesde) : "—"}
                    </td>
                    <td className="py-2">{m.motivo ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {inscribe && p.estado !== "inscrito" && activo && inscribible && (
          <FormularioAccion
            accion={accionInscribirPuntosFicha.bind(null, id)}
            boton="Inscribir en el programa"
            variante="outline"
            className="grid max-w-2xl gap-3"
          >
            <details className="rounded-lg bg-muted/40 px-4 py-3">
              <summary className="cursor-pointer font-semibold">Términos del programa</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {TERMINOS_PUNTOS.parrafos.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </details>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="aceptaTerminos" value="si" />
              El cliente acepta los términos del programa
            </label>
          </FormularioAccion>
        )}
        {inscribe && p.estado !== "inscrito" && !inscribible && (
          <p className="text-muted-foreground">
            Solo se inscribe un cliente con DNI o carné de extranjería.
          </p>
        )}

        {inscribe && p.estado === "inscrito" && (
          <BotonAccion
            accion={accionRetirarPuntosFicha.bind(null, id)}
            variante="outline"
            tamano="sm"
            confirmar={`El cliente pierde sus ${puntosTexto(Math.max(0, s.saldo))} puntos y se liberan sus canjes pendientes. ¿Retirarlo del programa?`}
          >
            Retirar del programa
          </BotonAccion>
        )}

        {ajusta && p.estado !== "no_inscrito" && (
          <div className="space-y-2 border-t pt-4">
            <h3 className="font-semibold">Ajuste a mano</h3>
            <p className="text-muted-foreground">
              Suma o resta puntos (con signo menos). Queda en la auditoría con el motivo.
            </p>
            <FormularioAccion
              accion={accionAjustarPuntos.bind(null, id)}
              boton="Registrar ajuste"
              variante="outline"
              limpiar
              className="grid max-w-2xl gap-3 sm:grid-cols-[8rem_1fr]"
            >
              <Campo id="puntosAjuste" etiqueta="Puntos">
                <Input id="puntosAjuste" name="puntos" inputMode="numeric" placeholder="-50" />
              </Campo>
              <Campo id="motivoAjuste" etiqueta="Motivo">
                <Input id="motivoAjuste" name="motivo" maxLength={200} />
              </Campo>
            </FormularioAccion>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}
