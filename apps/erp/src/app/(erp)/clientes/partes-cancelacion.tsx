// Piezas comunes del borrado de datos (docs/modulos/clientes.md, sección 14): las usan el bloque de
// la ficha y las solicitudes de quien no tiene ficha (14.8).
import {
  CANALES_SOLICITUD_CANCELACION,
  diaEnLima,
  type AlcanceCancelacion,
  type CanalSolicitudCancelacion,
  type SolicitudCancelacionVista,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { Campo, Selector } from "@/componentes/campos";
import { formatoFechaHora, NOMBRE_ESTADO_PEDIDO } from "@/componentes/nombres";

export const NOMBRE_CANAL_SOLICITUD: Record<CanalSolicitudCancelacion, string> = {
  tienda: "En tienda",
  chat: "Por chat",
  correo: "Por correo",
  web: "Por la web",
};

export const ESTADO_SOLICITUD = {
  pendiente: { texto: "Pendiente", clase: "text-amber-800" },
  vencida: { texto: "Vencida", clase: "font-semibold text-destructive" },
  atendida: { texto: "Atendida", clase: "text-muted-foreground" },
} as const;

const fechaCorta = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});
/** Una fecha `AAAA-MM-DD` (día de Lima) en texto corto. */
export const dia = (d: string) => fechaCorta.format(new Date(`${d}T12:00:00-05:00`));

/** «Pendiente · quedan 3 días hábiles» o «Atendida el …». */
export function estadoConPlazo(
  s: Pick<SolicitudCancelacionVista, "estado" | "diasRestantes" | "atendidaEn">,
): string {
  const texto = ESTADO_SOLICITUD[s.estado].texto;
  if (s.atendidaEn) return `${texto} el ${formatoFechaHora(s.atendidaEn)}`;
  if (s.estado !== "pendiente") return texto;
  return `${texto} · quedan ${String(s.diasRestantes)} ${s.diasRestantes === 1 ? "día hábil" : "días hábiles"}`;
}

/** Por dónde llegó, qué día y cómo se comprobó quién la pide (C2). */
export function CamposSolicitud() {
  return (
    <>
      <Campo id="canal" etiqueta="Por dónde llegó">
        <Selector id="canal" name="canal" defaultValue="tienda">
          {CANALES_SOLICITUD_CANCELACION.map((c) => (
            <option key={c} value={c}>
              {NOMBRE_CANAL_SOLICITUD[c]}
            </option>
          ))}
        </Selector>
      </Campo>
      <Campo id="recibidaEl" etiqueta="Día en que llegó">
        <Input
          id="recibidaEl"
          name="recibidaEl"
          type="date"
          defaultValue={diaEnLima(new Date())}
          max={diaEnLima(new Date())}
          required
        />
      </Campo>
      <div className="sm:col-span-2">
        <Campo id="verificacion" etiqueta="Cómo se verificó que es el titular">
          <Input
            id="verificacion"
            name="verificacion"
            maxLength={300}
            placeholder="Ej.: vino a la tienda y mostró su DNI"
            required
          />
        </Campo>
        <p className="mt-1 text-xs text-muted-foreground">
          Solo cómo se comprobó; no copies el número ni adjuntes el documento.
        </p>
      </div>
    </>
  );
}

const cuantos = (n: number, uno: string, varios: string) =>
  `${String(n)} ${n === 1 ? uno : varios}`;

/**
 * Lo que se borra además de la ficha y lo que el admin decide marcar. Nada llega marcado (C17 y
 * C29): un pedido con su correo y otro documento, o una cuenta web, pueden ser de otra persona.
 */
export function QueSeBorra({ previa }: { previa: AlcanceCancelacion }) {
  const tambien = [
    previa.pedidosSinFicha > 0 &&
      cuantos(
        previa.pedidosSinFicha,
        "pedido web que no llegó a venta",
        "pedidos web que no llegaron a venta",
      ),
    previa.casosGarantia > 0 &&
      `el contacto de ${cuantos(previa.casosGarantia, "caso de garantía", "casos de garantía")}`,
    previa.cuentasVerificadas > 0 &&
      cuantos(
        previa.cuentasVerificadas,
        "cuenta de la tienda web, verificada con código",
        "cuentas de la tienda web, verificadas con código",
      ),
  ].filter((t) => t !== false);
  return (
    <>
      {tambien.length > 0 && (
        <div data-testid="tambien-se-borra">
          <p>También se borran sus datos en:</p>
          <ul className="mt-1 list-disc pl-5">
            {tambien.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {previa.cuponesReutilizables.length > 0 && (
        <p data-testid="cupones-reutilizables">
          Podría volver a usar{" "}
          {previa.cuponesReutilizables.length === 1 ? "este cupón" : "estos cupones"} de uso
          limitado por documento:{" "}
          <span className="font-semibold">{previa.cuponesReutilizables.join(", ")}</span>.
        </p>
      )}
      {previa.pedidosPorMarcar.length > 0 && (
        <fieldset className="space-y-2" data-testid="pedidos-por-marcar">
          <legend className="font-semibold">Pedidos web con su correo y otro documento</legend>
          <p className="text-xs text-muted-foreground">
            Marca solo los que comprobaste que son suyos. Los demás quedan como están.
          </p>
          {previa.pedidosPorMarcar.map((p) => (
            <label key={p.id} className="flex items-start gap-2">
              <input type="checkbox" name="pedidosMarcados" value={p.id} className="mt-1" />
              <span>
                {p.numero} · {NOMBRE_ESTADO_PEDIDO[p.estado]} · {formatoFechaHora(p.creadoEn)} ·
                documento terminado en {p.documentoTermina}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {previa.cuentasSinVerificar.length > 0 && (
        <fieldset className="space-y-2" data-testid="cuentas-sin-verificar">
          <legend className="font-semibold">
            {cuantos(
              previa.cuentasSinVerificar.length,
              "cuenta web sin verificar",
              "cuentas web sin verificar",
            )}
          </legend>
          <p className="text-xs text-muted-foreground">
            Marcar una cuenta la borra de la tienda. Hazlo solo si comprobaste que es de quien pide
            el borrado, por ejemplo porque escribió desde el correo de esa cuenta.
          </p>
          {previa.cuentasSinVerificar.map((c) => (
            <label key={c.id} className="flex items-start gap-2">
              <input type="checkbox" name="cuentasMarcadas" value={c.id} className="mt-1" />
              <span>
                {c.pedidos.length > 0
                  ? `Cuenta usada en ${c.pedidos.join(", ")}`
                  : "Cuenta guardada en su ficha"}
                {c.conPedidoPorMarcar &&
                  (c.pedidos.length === 1
                    ? " (marca también ese pedido)"
                    : " (marca también uno de esos pedidos)")}
                {c.tambienOtroDocumento && (
                  <span className="block text-amber-800">
                    También compró con otro documento: puede ser de otra persona.
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
