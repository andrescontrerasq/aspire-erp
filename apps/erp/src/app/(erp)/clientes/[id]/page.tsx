import {
  esErrorDeNegocio,
  leerFichaCliente,
  leerFusionDeFicha,
  listarListasDeClientes,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import {
  NOMBRE_CANAL_CLIENTE,
  NOMBRE_TIPO_DOCUMENTO_IDENTIDAD,
  formatoFecha,
  formatoFechaHora,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Input } from "@aspire/ui/input";
import {
  accionAsignarLista,
  accionCambiarEstadoCliente,
  accionConsentimientoMarketing,
  accionEditarCliente,
  accionGuardarFechaNacimiento,
  accionQuitarVinculoWeb,
  accionRetirarFechaNacimiento,
} from "../acciones";
import { FormularioCliente } from "../formulario-cliente";
import { CancelacionDeCliente } from "./cancelacion";
import { FichaComercialCliente } from "./ficha-comercial";
import { PuntosDeCliente } from "./puntos";
import { TareasDeCliente } from "./tareas";

export const metadata: Metadata = { title: "Cliente" };

const NOMBRE_CAMPO = { telefono: "Teléfono", email: "Correo", direccion: "Dirección" } as const;

export default async function PaginaCliente({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "clientes.ver")) return <SinPermiso />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const c = await leerFichaCliente(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "CLIENTE_NO_EXISTE") notFound();
    throw error;
  });
  const busqueda = await searchParams;
  const creado = busqueda.creado === "1";
  const unida = busqueda.unida === "1";
  const anonimizada = c.anonimizadaEn !== null;
  const fusion = c.activo ? null : await leerFusionDeFicha(actor, c.id);
  const une = puedeEnAlgunLocal(actor, "clientes.fusionar") && c.activo;
  // Una ficha unida solo queda como rastro (F15) y una anonimizada no guarda datos (C7): se
  // leen, pero ya no se editan.
  const edita = puedeEnAlgunLocal(actor, "clientes.editar") && !fusion && !anonimizada;
  const asignaLista = puedeEnAlgunLocal(actor, "clientes.asignar_lista") && !fusion && !anonimizada;
  const contacto = c.contacto;
  const listas = asignaLista ? await listarListasDeClientes(actor) : [];
  const quitaVinculo = puedeEnAlgunLocal(actor, "clientes.quitar_vinculo_web");

  return (
    <div className="space-y-6">
      <Link href="/clientes" className="text-sm text-aspire-indigo hover:underline">
        ← Clientes
      </Link>
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          {c.nombre}
          {!c.activo && (
            <span
              className="ml-3 align-middle text-sm font-semibold text-destructive"
              data-testid="cliente-desactivado"
            >
              Desactivado
            </span>
          )}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {anonimizada
            ? "Documento borrado"
            : `${NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[c.tipoDocumento]} ${c.numeroDocumento}`}{" "}
          · Lista de precios: {c.listaNombre ?? "Base"} · Llegó por{" "}
          {NOMBRE_CANAL_CLIENTE[c.canalOrigen]} el {formatoFechaHora(c.createdAt)}
        </p>
      </div>
      {creado && <Mensaje estado={{ ok: "Cliente registrado." }} />}
      {busqueda.anonimizada === "1" && (
        <Mensaje
          estado={{ ok: "Datos anonimizados. Los comprobantes y las ventas se conservan." }}
        />
      )}
      {anonimizada && (
        <div
          className="rounded-lg bg-aspire-lavanda px-4 py-3 text-sm"
          data-testid="ficha-anonimizada"
        >
          <span className="font-semibold">Datos anonimizados</span> el{" "}
          {formatoFechaHora(c.anonimizadaEn!)} a pedido del titular (Ley 29733): sus ventas siguen
          aquí sin datos personales.
        </div>
      )}
      {busqueda.solicitud === "1" && (
        <Mensaje
          estado={{ ok: "Solicitud registrada en esta ficha: el documento ya tenía una." }}
        />
      )}
      {unida && (
        <Mensaje
          estado={{ ok: "Fichas unidas. Las compras y pedidos de la otra ficha están aquí." }}
        />
      )}
      {fusion && (
        <div className="rounded-lg bg-aspire-lavanda px-4 py-3 text-sm" data-testid="ficha-unida">
          <span className="font-semibold">Ficha unida</span> a{" "}
          <Link
            href={`/clientes/${fusion.destinoId}`}
            className="text-aspire-indigo hover:underline"
          >
            {fusion.destinoNombre}
          </Link>{" "}
          el {formatoFechaHora(fusion.fusionadoEn)}: sus compras y pedidos están en esa ficha.
        </div>
      )}
      {une && (
        <Link
          href={`/clientes/${c.id}/unir`}
          className="inline-block text-sm text-aspire-indigo hover:underline"
          data-testid="unir-ficha"
        >
          Unir con otra ficha duplicada
        </Link>
      )}

      <FichaComercialCliente actor={actor} id={c.id} />

      <PuntosDeCliente actor={actor} id={c.id} tipoDocumento={c.tipoDocumento} activo={c.activo} />

      <TareasDeCliente actor={actor} id={c.id} activo={c.activo} />

      <CancelacionDeCliente
        actor={actor}
        id={c.id}
        tipoDocumento={c.tipoDocumento}
        anonimizadaEn={c.anonimizadaEn}
      />

      {contacto?.vinculoWeb && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-lg bg-aspire-lavanda px-4 py-3 text-sm"
          data-testid="vinculo-web"
        >
          <span>
            <span className="font-semibold">Vinculada a la web</span> desde el{" "}
            {formatoFechaHora(contacto.vinculoWeb.desde)}: la cliente ve sus compras en «Mis
            compras».
          </span>
          {quitaVinculo && (
            <BotonAccion
              accion={accionQuitarVinculoWeb.bind(null, c.id)}
              variante="outline"
              tamano="sm"
              confirmar="La cuenta de la web dejará de ver las compras hasta que vuelva a verificarse con un código. ¿Quitar el vínculo?"
            >
              Quitar vínculo
            </BotonAccion>
          )}
        </div>
      )}

      {edita && contacto ? (
        <Tarjeta titulo="Datos">
          <FormularioCliente
            accion={accionEditarCliente.bind(null, c.id)}
            valores={{
              tipoDocumento: c.tipoDocumento,
              numeroDocumento: c.numeroDocumento,
              nombre: c.nombre,
              direccion: contacto.direccion,
              telefono: contacto.telefono,
              email: contacto.email,
            }}
            nuevo={false}
            editaDocumento={actor.rol === "admin"}
          />
        </Tarjeta>
      ) : contacto ? (
        <Tarjeta titulo="Datos">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <Dato nombre="Teléfono" valor={contacto.telefono} />
            <Dato nombre="Correo" valor={contacto.email} />
            <Dato nombre="Dirección" valor={contacto.direccion} />
          </dl>
        </Tarjeta>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="sin-contacto">
          Tu rol ve solo los datos básicos del cliente.
        </p>
      )}

      {asignaLista && (
        <Tarjeta titulo="Lista de precios">
          <p className="mb-4 max-w-xl text-sm text-muted-foreground">
            En la caja y en los pedidos se cobra el menor entre el precio normal (con sus escalas
            por volumen) y el de esta lista, para cada producto que la lista tenga. Cambiarla no
            modifica las ventas ya hechas.
          </p>
          <FormularioAccion
            accion={accionAsignarLista.bind(null, c.id)}
            boton="Guardar lista"
            variante="outline"
            className="grid max-w-sm gap-3"
          >
            <Campo id="listaPrecioId" etiqueta="Lista">
              <Selector
                id="listaPrecioId"
                name="listaPrecioId"
                defaultValue={c.listaPrecioId ?? ""}
              >
                <option value="">Sin lista (precio normal)</option>
                {listas
                  .filter((l) => l.activo || l.id === c.listaPrecioId)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.nombre}
                      {l.activo ? "" : " (desactivada: no se aplica)"}
                    </option>
                  ))}
              </Selector>
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

      {contacto && (
        <Tarjeta titulo="Consentimientos">
          <div className="space-y-5 text-sm">
            <div className="space-y-2" data-testid="consentimiento-marketing">
              <p>
                <span className="font-semibold">Marketing:</span>{" "}
                {contacto.aceptaMarketing && contacto.consentimientoEn
                  ? `aceptó el ${formatoFechaHora(contacto.consentimientoEn)}`
                  : "no aceptó"}
              </p>
              {edita && (
                <BotonAccion
                  accion={accionConsentimientoMarketing.bind(null, c.id, !contacto.aceptaMarketing)}
                  variante="outline"
                  tamano="sm"
                  confirmar={
                    contacto.aceptaMarketing
                      ? "¿Retirar el consentimiento de marketing?"
                      : "¿El cliente aceptó recibir promociones?"
                  }
                >
                  {contacto.aceptaMarketing ? "Retirar consentimiento" : "Registrar que aceptó"}
                </BotonAccion>
              )}
            </div>

            <div className="space-y-2" data-testid="consentimiento-nacimiento">
              <p>
                <span className="font-semibold">Fecha de nacimiento:</span>{" "}
                {contacto.consienteFechaNacimiento
                  ? contacto.fechaNacimiento
                    ? formatoFecha(contacto.fechaNacimiento)
                    : "aceptó guardarla, aún sin fecha"
                  : "no aceptó guardarla"}
              </p>
              {edita && contacto.consienteFechaNacimiento && (
                <BotonAccion
                  accion={accionRetirarFechaNacimiento.bind(null, c.id)}
                  variante="outline"
                  tamano="sm"
                  confirmar="Se borrará la fecha de nacimiento y el consentimiento. ¿Continuar?"
                >
                  Retirar consentimiento y borrar la fecha
                </BotonAccion>
              )}
              {edita && !contacto.consienteFechaNacimiento && (
                <FormularioAccion
                  accion={accionGuardarFechaNacimiento.bind(null, c.id)}
                  boton="Guardar (el cliente lo aceptó)"
                  variante="outline"
                  className="grid max-w-xs gap-3"
                >
                  <Campo id="fechaNacimiento" etiqueta="Fecha de nacimiento">
                    <Input id="fechaNacimiento" name="fechaNacimiento" type="date" required />
                  </Campo>
                </FormularioAccion>
              )}
            </div>
          </div>
        </Tarjeta>
      )}

      {contacto && (
        <Tarjeta titulo="Cambios de contacto">
          {contacto.historial.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay cambios.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="historial-contacto">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-semibold">Fecha</th>
                    <th className="py-2 pr-4 font-semibold">Dato</th>
                    <th className="py-2 pr-4 font-semibold">Antes</th>
                    <th className="py-2 pr-4 font-semibold">Ahora</th>
                    <th className="py-2 font-semibold">Quién</th>
                  </tr>
                </thead>
                <tbody>
                  {contacto.historial.map((h, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-2 pr-4">{formatoFechaHora(h.cambiadoEn)}</td>
                      <td className="py-2 pr-4">{NOMBRE_CAMPO[h.campo]}</td>
                      <td className="py-2 pr-4">{h.valorAnterior ?? "—"}</td>
                      <td className="py-2 pr-4">{h.valorNuevo ?? "—"}</td>
                      <td className="py-2">
                        {h.cambiadoPor ?? "La cliente"} ({h.origen === "web" ? "web" : "ERP"})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Tarjeta>
      )}

      {edita && (
        <Tarjeta titulo={c.activo ? "Desactivar" : "Reactivar"}>
          <p className="mb-4 text-sm text-muted-foreground">
            {c.activo
              ? "Un cliente desactivado no aparece en la caja ni en los pedidos. Sus ventas anteriores no cambian."
              : "Al reactivarlo vuelve a aparecer en la caja y en los pedidos."}
          </p>
          <BotonAccion
            accion={accionCambiarEstadoCliente.bind(null, c.id, !c.activo)}
            variante={c.activo ? "destructive" : "default"}
            confirmar={c.activo ? "¿Desactivar a este cliente?" : undefined}
          >
            {c.activo ? "Desactivar cliente" : "Reactivar cliente"}
          </BotonAccion>
        </Tarjeta>
      )}
    </div>
  );
}

function Dato({ nombre, valor }: { nombre: string; valor: string | null }) {
  return (
    <div>
      <dt className="text-muted-foreground">{nombre}</dt>
      <dd className="font-medium">{valor ?? "—"}</dd>
    </div>
  );
}
