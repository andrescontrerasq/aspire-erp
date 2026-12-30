// Bloque «Borrado de datos (Ley 29733)» de la ficha (docs/modulos/clientes.md, sección 14; aprobada
// el 2026-12-16). Solo con `clientes.cancelar_datos` (admin, C1): registrar la solicitud (C2), ver
// cuántos días quedan y anonimizar escribiendo ANONIMIZAR (C13), con el saldo de notas (C5) y las
// fichas unidas que se anonimizan juntas (C15).
import {
  CONFIRMACION_CANCELACION,
  previaCancelacion,
  puedeEnAlgunLocal,
  solicitudesCancelacionDeCliente,
  type Actor,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import {
  CamposSolicitud,
  dia,
  ESTADO_SOLICITUD,
  estadoConPlazo,
  NOMBRE_CANAL_SOLICITUD,
  QueSeBorra,
} from "../partes-cancelacion";
import { accionAnonimizarCliente, accionRegistrarSolicitudCancelacion } from "../acciones";

export async function CancelacionDeCliente({
  actor,
  id,
  tipoDocumento,
  anonimizadaEn,
}: {
  actor: Actor;
  id: string;
  tipoDocumento: string;
  anonimizadaEn: Date | null;
}) {
  if (tipoDocumento === "0" || !puedeEnAlgunLocal(actor, "clientes.cancelar_datos")) return null;
  const [solicitudes, previa] = await Promise.all([
    solicitudesCancelacionDeCliente(actor, id),
    anonimizadaEn ? Promise.resolve(null) : previaCancelacion(actor, id),
  ]);
  const saldo = previa && Number(previa.saldoNotas) > 0 ? previa.saldoNotas : null;

  return (
    <section id="cancelacion" className="scroll-mt-4">
      <Tarjeta titulo="Borrado de datos (Ley 29733)">
        <div className="space-y-5 text-sm" data-testid="cancelacion-datos">
          <p className="max-w-2xl text-muted-foreground">
            Si el cliente pide que borremos sus datos, registra aquí la solicitud: desde ese día
            corre el plazo para responder. Al anonimizar se borran su nombre, documento, contacto y
            consentimientos; sus comprobantes y ventas se conservan porque SUNAT lo exige.
          </p>

          {solicitudes.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full" data-testid="solicitudes-cancelacion">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-semibold">Llegó</th>
                    <th className="py-2 pr-4 font-semibold">Canal</th>
                    <th className="py-2 pr-4 font-semibold">Cómo se verificó</th>
                    <th className="py-2 pr-4 font-semibold">Responder hasta</th>
                    <th className="py-2 font-semibold">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {solicitudes.map((s) => (
                    <tr key={s.id} className="border-b last:border-0" data-testid="solicitud">
                      <td className="py-2 pr-4">{dia(s.recibidaEl)}</td>
                      <td className="py-2 pr-4">{NOMBRE_CANAL_SOLICITUD[s.canal]}</td>
                      <td className="py-2 pr-4">{s.verificacion}</td>
                      <td className="py-2 pr-4">{dia(s.venceEl)}</td>
                      <td className={`py-2 ${ESTADO_SOLICITUD[s.estado].clase}`}>
                        {estadoConPlazo(s)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {anonimizadaEn ? null : (
            <>
              <div>
                <h3 className="mb-2 font-semibold">Registrar una solicitud</h3>
                <FormularioAccion
                  accion={accionRegistrarSolicitudCancelacion.bind(null, id)}
                  boton="Registrar solicitud"
                  variante="outline"
                  limpiar
                  className="grid max-w-xl gap-3 sm:grid-cols-2"
                >
                  <CamposSolicitud />
                </FormularioAccion>
              </div>

              {previa && (
                <div className="space-y-3 rounded-lg border border-destructive/30 p-4">
                  <h3 className="font-semibold text-destructive">Anonimizar datos</h3>
                  {previa.pendientes.length > 0 ? (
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
                      accion={accionAnonimizarCliente.bind(null, id)}
                      boton="Anonimizar datos"
                      variante="destructive"
                      className="grid max-w-xl gap-3"
                    >
                      <p>
                        No se puede deshacer. Si vuelve a comprar, se le crea una ficha nueva.
                        {previa.fichasUnidas > 0 &&
                          ` También se anonimizan ${previa.fichasUnidas === 1 ? "la ficha unida" : `las ${String(previa.fichasUnidas)} fichas unidas`} a esta.`}
                      </p>
                      {saldo && (
                        <label className="flex items-start gap-2" data-testid="saldo-notas">
                          <input type="checkbox" name="saldoInformado" className="mt-1" />
                          <span>
                            Tiene <span className="font-semibold">S/ {saldo}</span> en notas de
                            crédito vigentes. Confirmo que se le informó: la nota sigue valiendo,
                            pero ya no se podrá buscar por su nombre.
                          </span>
                        </label>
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
              )}
            </>
          )}
        </div>
      </Tarjeta>
    </section>
  );
}
