import { TERMINOS_PUNTOS, type PuntosDelPedido } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import {
  accionConfirmarCodigoPuntosPedido,
  accionInscribirPuntosPedido,
  accionPedirCodigoPuntosPedido,
  accionQuitarCanjePedido,
} from "./acciones-puntos";

const puntosTexto = (n: number) => n.toLocaleString("es-PE");

/**
 * Puntos del cliente en el pedido nuevo (puntos.md, entrega 7.1d-c): inscribir con los términos,
 * pedir el código al correo del cliente, confirmarlo con lo que dicte por el chat y quitar el
 * canje. El canje se aplica al confirmar el pago; nunca muestra el correo sin enmascarar.
 */
export function PuntosPedido({
  pedidoId,
  puntos,
  edita,
  inscribe,
  canjea,
}: {
  pedidoId: string;
  puntos: PuntosDelPedido;
  /** Quien puede tocar el pedido (lo atiende o tiene `pedidos.crear`). */
  edita: boolean;
  inscribe: boolean;
  canjea: boolean;
}) {
  const p = puntos;
  return (
    <Tarjeta titulo="Puntos del cliente">
      <div className="space-y-4 text-sm" data-testid="puntos-pedido">
        {p.estado !== "inscrito" ? (
          <>
            <p className="text-muted-foreground">
              {p.estado === "retirado"
                ? "Se retiró del programa de puntos."
                : "No está en el programa de puntos."}
              {!p.puedeInscribirse &&
                " Solo se inscribe un cliente con DNI o carné de extranjería."}
            </p>
            {edita && inscribe && p.puedeInscribirse && (
              <FormularioAccion
                accion={accionInscribirPuntosPedido.bind(null, pedidoId)}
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
          </>
        ) : (
          <>
            <p data-testid="puntos-pedido-saldo">
              <span className="font-semibold">{puntosTexto(Math.max(0, p.saldo.disponible))}</span>{" "}
              puntos disponibles ({formatoSoles(p.valorDisponible)})
              {p.saldo.porLiberar > 0 && ` · ${puntosTexto(p.saldo.porLiberar)} por liberar`}
            </p>

            {p.canje ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="font-semibold text-aspire-indigo" data-testid="puntos-pedido-canje">
                  Canje de {puntosTexto(p.canje.puntos)} puntos: −{formatoSoles(p.canje.monto)}
                </p>
                {edita && canjea && (
                  <BotonAccion
                    accion={accionQuitarCanjePedido.bind(null, pedidoId)}
                    variante="outline"
                    tamano="sm"
                  >
                    Quitar canje
                  </BotonAccion>
                )}
              </div>
            ) : p.codigoPendiente && edita && canjea ? (
              <div className="space-y-3">
                <FormularioAccion
                  accion={accionConfirmarCodigoPuntosPedido.bind(
                    null,
                    pedidoId,
                    p.codigoPendiente.id,
                  )}
                  boton="Confirmar código"
                  className="grid max-w-md gap-3"
                >
                  <p>
                    Enviamos un código a {p.correo ?? "su correo"} para canjear{" "}
                    {puntosTexto(p.codigoPendiente.puntos)} puntos (
                    {formatoSoles(p.codigoPendiente.monto)}). Vence en 10 minutos.
                  </p>
                  <Campo id="codigoPuntos" etiqueta="Código que dicta el cliente">
                    <Input
                      id="codigoPuntos"
                      name="codigo"
                      inputMode="numeric"
                      maxLength={6}
                      autoComplete="off"
                      className="w-32"
                    />
                  </Campo>
                </FormularioAccion>
                <BotonAccion
                  accion={accionQuitarCanjePedido.bind(null, pedidoId)}
                  variante="outline"
                  tamano="sm"
                >
                  Anular el código y pedir otro
                </BotonAccion>
              </div>
            ) : !p.correo ? (
              <p className="text-muted-foreground">
                Para canjear, el cliente necesita un correo en su ficha: el código llega ahí.
              </p>
            ) : p.maximo.puntos === 0 ? (
              <p className="text-muted-foreground">
                Aún no puede canjear en este pedido: se canjea desde {puntosTexto(p.minimo)} puntos,
                hasta el 30 % de los productos.
              </p>
            ) : (
              edita &&
              canjea && (
                <FormularioAccion
                  accion={accionPedirCodigoPuntosPedido.bind(null, pedidoId)}
                  boton="Enviar código al cliente"
                  variante="outline"
                  className="grid max-w-md gap-3"
                >
                  <Campo
                    id="puntosCanje"
                    etiqueta="Puntos a canjear"
                    ayuda={`Hasta ${puntosTexto(p.maximo.puntos)} (${formatoSoles(p.maximo.monto)}), de ${String(p.multiplo)} en ${String(p.multiplo)}. El código va a ${p.correo}.`}
                  >
                    <Input
                      id="puntosCanje"
                      name="puntos"
                      inputMode="numeric"
                      defaultValue={String(p.maximo.puntos)}
                      className="w-32"
                    />
                  </Campo>
                </FormularioAccion>
              )
            )}
          </>
        )}
      </div>
    </Tarjeta>
  );
}
