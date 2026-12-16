import {
  esErrorDeNegocio,
  leerFichaCliente,
  listarClientes,
  previaFusion,
  puedeEnAlgunLocal,
  type FichaEnFusion,
  type ListaClientes,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { accionFusionarClientes } from "../../acciones";

export const metadata: Metadata = { title: "Unir fichas" };

// Unir dos fichas duplicadas (docs/modulos/clientes.md, sección 13.5; solo `admin`). Paso 1:
// buscar la otra ficha. Paso 2: las dos lado a lado, cuál queda y qué contacto conservar. Paso 3:
// motivo y confirmar. La autorización la hace core (`clientes.fusionar`).

const filtros = z.object({
  q: z.string().trim().max(100).optional(),
  con: z.uuid().optional(),
  queda: z.uuid().optional(),
});

type Documento = keyof typeof NOMBRE_TIPO_DOCUMENTO_IDENTIDAD;
const documento = (f: { tipoDocumento: string; numeroDocumento: string }) =>
  `${NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[f.tipoDocumento as Documento] ?? "Doc."} ${f.numeroDocumento}`;

const CAMPOS = [
  { campo: "telefono", nombre: "Teléfono" },
  { campo: "correo", nombre: "Correo" },
  { campo: "direccion", nombre: "Dirección" },
] as const;

export default async function PaginaUnirFichas({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "clientes.fusionar")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const f = filtros.safeParse(await searchParams);
  const { q, con, queda } = f.success ? f.data : {};
  const esta = await leerFichaCliente(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "CLIENTE_NO_EXISTE") notFound();
    throw error;
  });

  return (
    <div className="space-y-6">
      <Link href={`/clientes/${esta.id}`} className="text-sm text-aspire-indigo hover:underline">
        ← {esta.nombre}
      </Link>
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Unir con otra ficha</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Para cuando la misma persona quedó registrada dos veces. Las compras, pedidos y puntos de
          la ficha absorbida pasan a la que queda; los comprobantes emitidos no cambian.
        </p>
      </div>
      {con && con !== esta.id ? (
        <Comparar idEsta={esta.id} idOtra={con} queda={queda} />
      ) : (
        <Buscar idEsta={esta.id} q={q} />
      )}
    </div>
  );
}

async function Buscar({ idEsta, q }: { idEsta: string; q: string | undefined }) {
  const { actor } = await requerirSesion();
  let lista: ListaClientes | null = null;
  let aviso: string | null = null;
  if (q) {
    try {
      lista = await listarClientes(actor, {
        ...(/^[0-9A-Za-z]+$/.test(q) && /[0-9]/.test(q) ? { documento: q } : { nombre: q }),
        estado: "todos",
      });
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      aviso = error.message;
    }
  }
  const filas = lista?.filas.filter((fila) => fila.id !== idEsta) ?? [];
  return (
    <Tarjeta titulo="1. Busca la otra ficha">
      <form className="flex max-w-xl flex-wrap items-end gap-3" method="get">
        <Campo id="q" etiqueta="Documento o nombre">
          <Input id="q" name="q" defaultValue={q ?? ""} placeholder="41234576 o Rosa Quispe" />
        </Campo>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>
      {aviso && <p className="mt-3 text-sm text-muted-foreground">{aviso}</p>}
      {q && !aviso && (
        <ul className="mt-4 divide-y rounded-md border text-sm" data-testid="resultados-unir">
          {filas.length === 0 && (
            <li className="px-3 py-2 text-muted-foreground">Sin resultados.</li>
          )}
          {filas.map((fila) => (
            <li
              key={fila.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span>
                <span className="font-medium">{fila.nombre}</span>{" "}
                <span className="text-muted-foreground">
                  · {documento(fila)}
                  {!fila.activo && " · desactivada"}
                </span>
              </span>
              <Link
                href={`/clientes/${idEsta}/unir?con=${fila.id}`}
                className="text-aspire-indigo hover:underline"
              >
                Comparar
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

async function Comparar({
  idEsta,
  idOtra,
  queda,
}: {
  idEsta: string;
  idOtra: string;
  queda: string | undefined;
}) {
  const { actor } = await requerirSesion();
  const previa = await previaFusion(actor, idEsta, idOtra);
  const destinoId =
    queda === previa.a.id || queda === previa.b.id ? queda : previa.propuestaDestinoId;
  const destino = destinoId === previa.a.id ? previa.a : previa.b;
  const origen = destinoId === previa.a.id ? previa.b : previa.a;
  const enlace = (otraQueda: string) => `/clientes/${idEsta}/unir?con=${idOtra}&queda=${otraQueda}`;

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2" data-testid="comparar-fichas">
        <ColumnaFicha ficha={destino} titulo="Queda" />
        <ColumnaFicha ficha={origen} titulo="Se une a la otra">
          <Link href={enlace(origen.id)} className="text-sm text-aspire-indigo hover:underline">
            Que quede esta
          </Link>
        </ColumnaFicha>
      </div>
      {previa.bloqueo && destinoId === previa.propuestaDestinoId ? (
        <div
          className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
          role="alert"
          data-testid="bloqueo-unir"
        >
          No se pueden unir: {previa.bloqueo.mensaje}
        </div>
      ) : (
        <Tarjeta titulo="2. Confirma">
          <FormularioAccion
            accion={accionFusionarClientes}
            boton="Unir fichas"
            confirmar={`La ficha de ${origen.nombre} se unirá a la de ${destino.nombre}. Esto no se puede deshacer desde la pantalla. ¿Unir?`}
            className="grid max-w-2xl gap-4"
          >
            <input type="hidden" name="origenId" value={origen.id} />
            <input type="hidden" name="destinoId" value={destino.id} />
            {CAMPOS.filter(
              ({ campo }) => origen[campo] !== null && origen[campo] !== destino[campo],
            ).map(({ campo, nombre }) => (
              <fieldset key={campo} className="space-y-1 text-sm">
                <legend className="font-medium">{nombre}</legend>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={campo}
                    value="destino"
                    defaultChecked={destino[campo] !== null}
                  />
                  {destino[campo] ?? "(vacío)"}{" "}
                  <span className="text-muted-foreground">· queda</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={campo}
                    value="origen"
                    defaultChecked={destino[campo] === null}
                  />
                  {origen[campo]} <span className="text-muted-foreground">· se une</span>
                </label>
              </fieldset>
            ))}
            <p className="text-sm text-muted-foreground">
              Los consentimientos de marketing y de fecha de nacimiento no pasan: se conservan los
              de la ficha que queda.
            </p>
            <Campo id="motivo" etiqueta="Motivo (de 5 a 300 caracteres)">
              <Input
                id="motivo"
                name="motivo"
                maxLength={300}
                placeholder="DNI mal digitado en caja"
              />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}
    </>
  );
}

function ColumnaFicha({
  ficha,
  titulo,
  children,
}: {
  ficha: FichaEnFusion;
  titulo: string;
  children?: React.ReactNode;
}) {
  return (
    <Tarjeta titulo={titulo}>
      <dl className="grid gap-1 text-sm">
        <div className="font-semibold">{ficha.nombre}</div>
        <div>{documento(ficha)}</div>
        <div>
          {ficha.compras} compra{ficha.compras === 1 ? "" : "s"}
          {!ficha.activo && " · desactivada"}
        </div>
        <div>Puntos: {ficha.puntos === null ? "no está en el programa" : ficha.puntos}</div>
        <div>Web: {ficha.vinculoWeb ? "vinculada" : "sin vínculo"}</div>
        <div className="text-muted-foreground">
          {[ficha.telefono, ficha.correo, ficha.direccion].filter(Boolean).join(" · ") ||
            "Sin contacto"}
        </div>
      </dl>
      {children && <div className="mt-3">{children}</div>}
    </Tarjeta>
  );
}
