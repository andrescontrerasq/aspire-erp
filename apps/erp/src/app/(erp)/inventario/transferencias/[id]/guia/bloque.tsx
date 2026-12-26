// Bloque «Guía de remisión» de una transferencia (docs/modulos/facturacion.md, 13.13, pantalla 1).
// `core` ya entrega solo lo que la persona puede ver: quien va a recibir no conoce el contenido.
import {
  esGuiaViva,
  permiteEnviar,
  TEXTO_DETENCION,
  type GuiaCompleta,
  type GuiasDeTransferencia,
  type GuiaVisible,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import Link from "next/link";
import type { ReactNode } from "react";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { EstadoGuiaRemision } from "@/componentes/estado-guia";
import { formatoKilos } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFecha, formatoFechaHora } from "@/componentes/nombres";
import { Refrescar } from "@/componentes/refrescar";
import {
  accionConsultarGuia,
  accionDescartarGuia,
  accionRegistrarBajaGuia,
  accionRegistrarEventoGuia,
} from "./acciones";

export const REFRESCO_MS = 5_000;

const ruta = (transferenciaId: string) => `/inventario/transferencias/${transferenciaId}/guia`;
const detenidaDe = (g: GuiaVisible) => (g.vista === "completa" ? g.detenida : null);
const enEspera = (g: GuiaVisible) => g.estado === "pendiente" || g.estado === "enviado";
/** El worker la sigue moviendo: la pantalla se refresca. */
export const sigueSola = (g: GuiaVisible) => enEspera(g) && detenidaDe(g) === null;
/** Falta una guía aceptada y la persona puede registrar la que se hizo en SUNAT. */
export const puedeRegistrarOtra = (g: GuiasDeTransferencia) =>
  g.guiaObligatoria && g.puedeRegistrar && !g.guias.some((x) => permiteEnviar(x.estado));

export function BloqueGuia({
  guias: g,
  enBorrador,
}: {
  guias: GuiasDeTransferencia;
  /** La mercadería todavía no sale. */
  enBorrador: boolean;
}) {
  // La viva o, si no hay, la última: es la que decide qué se puede hacer.
  const actual = g.guias.find((x) => esGuiaViva(x.estado)) ?? g.guias[0];
  const anteriores = g.guias.filter((x) => x !== actual);
  const viva = actual !== undefined && esGuiaViva(actual.estado);
  const emite = g.guiaObligatoria && g.puedeEmitir && !viva;
  const registra = puedeRegistrarOtra(g);
  const refresca = g.guias.some(sigueSola);

  return (
    <Tarjeta titulo="Guía de remisión">
      {refresca && <Refrescar cadaMs={REFRESCO_MS} />}
      <div className="space-y-6" data-testid="bloque-guia">
        {actual ? (
          <Guia guia={actual} contexto={g} enBorrador={enBorrador} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Para salir a otro local, la mercadería necesita una guía aceptada por SUNAT. Emítela
            cuando la carga esté lista: suele tardar unos segundos.
          </p>
        )}

        {(emite || registra) && (
          <div className="flex flex-wrap items-center gap-3">
            {emite && (
              <Link href={`${ruta(g.transferenciaId)}/nueva`} className={variantesBoton()}>
                {actual ? "Emitir otra guía" : "Emitir guía"}
              </Link>
            )}
            {registra && (
              <Link
                href={`${ruta(g.transferenciaId)}/sunat`}
                className={variantesBoton({ variant: "outline" })}
              >
                Registrar guía hecha en SUNAT
              </Link>
            )}
          </div>
        )}

        {anteriores.length > 0 && (
          <details className="text-sm" data-testid="guias-anteriores">
            <summary className="cursor-pointer font-semibold">
              Guías anteriores ({anteriores.length})
            </summary>
            <div className="mt-4 space-y-6 border-l-2 pl-4">
              {anteriores.map((x) => (
                <Guia key={x.id} guia={x} contexto={g} enBorrador={enBorrador} />
              ))}
            </div>
          </details>
        )}
      </div>
    </Tarjeta>
  );
}

/** Una guía con su estado y lo que la persona puede hacer con ella. También la usa la lista. */
export function Guia({
  guia,
  contexto,
  enBorrador,
}: {
  guia: GuiaVisible;
  contexto: GuiasDeTransferencia;
  enBorrador: boolean;
}) {
  const detenida = detenidaDe(guia);
  return (
    <div className="space-y-4" data-testid={`guia-${guia.numero}`}>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`/inventario/guias/${guia.id}`}
          className="font-display text-lg font-bold tabular-nums hover:underline"
        >
          {guia.numero}
        </Link>
        <EstadoGuiaRemision estado={guia.estado} detenida={detenida !== null} />
        {permiteEnviar(guia.estado) && (
          <Link
            href={`/hojas/guia/${guia.id}`}
            target="_blank"
            className={variantesBoton({ variant: "outline", size: "sm" })}
          >
            Imprimir constancia
          </Link>
        )}
        {guia.vista === "completa" && guia.enlacePdf && (
          <a
            href={guia.enlacePdf}
            target="_blank"
            rel="noreferrer"
            className="text-sm font-semibold text-aspire-indigo hover:underline"
          >
            PDF completo
          </a>
        )}
      </div>
      {guia.vista === "completa" ? (
        <Detalle guia={guia} contexto={contexto} enBorrador={enBorrador} />
      ) : (
        <Datos>
          <Dato nombre="Placa">{guia.placa ?? "Sin placa"}</Dato>
          <Dato nombre="Bultos">{guia.bultos}</Dato>
        </Datos>
      )}
    </div>
  );
}

function Detalle({
  guia: g,
  contexto,
  enBorrador,
}: {
  guia: GuiaCompleta;
  contexto: GuiasDeTransferencia;
  enBorrador: boolean;
}) {
  const id = contexto.transferenciaId;
  const abierta = enEspera(g) || (g.estado === "sustituida" && !g.dosGuias);
  const aceptada = permiteEnviar(g.estado);
  const textoDetencion = textoDe(g.detenida);
  return (
    <>
      {textoDetencion && <Aviso>{textoDetencion}</Aviso>}
      {g.dosGuias && (
        <Aviso>
          SUNAT aceptó esta guía y también la que la reemplazó: hay dos para la misma transferencia.
          Revisa con el contador cuál se da de baja.
        </Aviso>
      )}
      {g.viajoConSobrante && (
        <Aviso>Llegó mercadería que esta guía no declaraba. Revísalo con operaciones.</Aviso>
      )}
      {g.descripcionRespuesta && (g.estado === "rechazado" || g.estado === "observado") && (
        <p className="text-sm" data-testid="respuesta-sunat">
          <span className="font-semibold">SUNAT dice:</span> {g.descripcionRespuesta}
        </p>
      )}
      {g.estado === "rechazado" && enBorrador && contexto.puedeEmitir && (
        <p className="text-sm text-muted-foreground">
          Esta guía no ampara el traslado. Emite otra con el dato corregido: lo demás ya sale lleno.
        </p>
      )}

      <Datos>
        <Dato nombre="Fecha del traslado">{formatoFecha(g.fechaTraslado)}</Dato>
        <Dato nombre="Placa">{g.placa ?? "Sin placa"}</Dato>
        <Dato nombre="Bultos">
          {g.bultos} · {formatoKilos(g.pesoBrutoKg)} kg
        </Dato>
        {g.conductor && (
          <Dato nombre="Conductor">
            {g.conductor.nombres} {g.conductor.apellidos}
            <span className="block font-normal text-muted-foreground">
              Doc. {g.conductor.numeroDocumento}
              {g.conductor.licencia && ` · Lic. ${g.conductor.licencia}`}
            </span>
          </Dato>
        )}
        {g.transportista && (
          <Dato nombre="Transportista">
            {g.transportista.razonSocial}
            <span className="block font-normal text-muted-foreground">
              RUC {g.transportista.ruc}
            </span>
          </Dato>
        )}
      </Datos>

      {g.baja && (
        <p className="text-sm">
          <span className="font-semibold">Baja del {formatoFecha(g.baja.fecha)}:</span>{" "}
          {g.baja.motivo}
        </p>
      )}
      {g.evento && (
        <p className="text-sm" data-testid="evento-guia">
          <span className="font-semibold">Guía por evento {g.evento.numero}</span> (
          {formatoFechaHora(g.evento.en)}): {g.evento.nota}
        </p>
      )}

      {abierta && contexto.puedeEmitir && (
        <div className="flex flex-wrap items-start gap-3">
          <BotonAccion accion={accionConsultarGuia.bind(null, id, g.id)} variante="outline">
            Consultar ahora
          </BotonAccion>
          {(g.estado === "pendiente" || (g.estado === "enviado" && g.detenida !== null)) && (
            <BotonAccion
              accion={accionDescartarGuia.bind(null, id, g.id)}
              variante="outline"
              confirmar="¿Descartar esta guía? Solo se puede si nunca llegó a Nubefact. Su número no se vuelve a usar."
            >
              Descartar
            </BotonAccion>
          )}
        </div>
      )}

      {aceptada && enBorrador && contexto.puedeRegistrar && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">Registrar baja</summary>
          <p className="mt-2 max-w-xl text-muted-foreground">
            Si no se viaja, o cambia el conductor, el vehículo, la fecha o la carga: primero dala de
            baja en el portal de SUNAT con clave SOL. El ERP no la da de baja, solo la registra.
          </p>
          <FormularioAccion
            accion={accionRegistrarBajaGuia.bind(null, id, g.id)}
            boton="Registrar baja"
            variante="outline"
            confirmar="¿Ya la diste de baja en SUNAT? Aquí se liberan sus unidades."
            className="mt-4 grid max-w-xl gap-4"
          >
            <Campo id="fecha" etiqueta="Fecha de la baja en SUNAT">
              <Input id="fecha" name="fecha" type="date" />
            </Campo>
            <Campo id="motivo" etiqueta="Motivo">
              <Input id="motivo" name="motivo" maxLength={250} />
            </Campo>
          </FormularioAccion>
        </details>
      )}
      {aceptada && !enBorrador && contexto.puedeRegistrar && !g.evento && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">Anotar guía por evento</summary>
          <p className="mt-2 max-w-xl text-muted-foreground">
            Si algo cambió en el camino (otro vehículo u otro conductor), se emite una guía por
            evento en el portal de SUNAT antes de seguir. Anota aquí su número y qué pasó.
          </p>
          <FormularioAccion
            accion={accionRegistrarEventoGuia.bind(null, id, g.id)}
            boton="Anotar"
            variante="outline"
            className="mt-4 grid max-w-xl gap-4"
          >
            <Campo id="numero" etiqueta="Número de la guía por evento">
              <Input id="numero" name="numero" maxLength={20} />
            </Campo>
            <Campo id="nota" etiqueta="Qué pasó" ayuda="Sin documentos ni teléfonos de personas.">
              <Input id="nota" name="nota" maxLength={500} />
            </Campo>
          </FormularioAccion>
        </details>
      )}
    </>
  );
}

/** `detenida` viene de la bitácora de envíos: un motivo conocido o, si no, uno general. */
function textoDe(detenida: string | null): string | null {
  if (detenida === null) return null;
  const textos: Record<string, string> = {
    ...TEXTO_DETENCION,
    corregir: "Nubefact no la recibió por un dato: descártala y emite otra corregida.",
    fuera_de_plazo: "Pasó el plazo para enviarla: descártala y emite otra.",
    intentos_agotados:
      "SUNAT no respondió después de muchos intentos. Consúltala o haz la guía en el portal de SUNAT.",
    correlativo_usado:
      "Ese número ya existe con otra guía. Revísalo en el portal de SUNAT antes de seguir.",
  };
  return (
    textos[detenida] ?? "El envío automático se detuvo: consúltala o avisa a un administrador."
  );
}

function Aviso({ children }: { children: ReactNode }) {
  return (
    <p
      className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
      data-testid="aviso-guia"
    >
      {children}
    </p>
  );
}

function Datos({ children }: { children: ReactNode }) {
  return <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">{children}</dl>;
}

function Dato({ nombre, children }: { nombre: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{nombre}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}
