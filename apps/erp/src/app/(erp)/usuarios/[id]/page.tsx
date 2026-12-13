import {
  esErrorDeNegocio,
  exigeDosFactores,
  listarLocalesAsignables,
  obtenerUsuario,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionBorrarPin,
  accionCambiarEstado,
  accionEditarUsuario,
  accionQuitarDosFactores,
  accionRestablecerClave,
} from "../acciones";
import { FormularioUsuario } from "../formulario-usuario";
import { BotonAccion } from "@/componentes/boton-accion";
import { FormularioQuitarDosFactores, FormularioRestablecer } from "./controles";

export const metadata: Metadata = { title: "Usuario" };

export default async function PaginaUsuario({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "usuarios.gestionar")) return <SinPermiso />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const usuario = await obtenerUsuario(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "USUARIO_NO_EXISTE") notFound();
    throw error;
  });
  const locales = await listarLocalesAsignables(actor);
  const creado = (await searchParams).creado === "1";
  const esUnoMismo = usuario.id === actor.id;

  return (
    <div className="space-y-6">
      <Link href="/usuarios" className="text-sm text-aspire-indigo hover:underline">
        ← Usuarios
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {usuario.nombre}
        {!usuario.activo && (
          <span className="ml-3 align-middle text-sm font-semibold text-destructive">Inactivo</span>
        )}
      </h1>
      {creado && (
        <Mensaje estado={{ ok: "Usuario creado. Ya puede entrar con su contraseña inicial." }} />
      )}

      <Tarjeta titulo="Datos">
        <FormularioUsuario
          accion={accionEditarUsuario.bind(null, usuario.id)}
          locales={locales}
          valores={{ ...usuario, locales: usuario.locales.map((l) => l.id) }}
          nuevo={false}
        />
      </Tarjeta>

      <Tarjeta titulo="Contraseña">
        <FormularioRestablecer accion={accionRestablecerClave.bind(null, usuario.id)} />
      </Tarjeta>

      {(usuario.rol === "admin" || usuario.rol === "encargada") && (
        <Tarjeta titulo="PIN de aprobación">
          <p className="mb-4 text-sm text-muted-foreground">
            {usuario.tienePin
              ? "Tiene PIN definido. Si lo olvidó, bórralo y que lo defina de nuevo en Mi cuenta."
              : "Todavía no definió su PIN. Lo hace en Mi cuenta."}
          </p>
          {usuario.tienePin && (
            <BotonAccion accion={accionBorrarPin.bind(null, usuario.id)} variante="outline">
              Borrar PIN
            </BotonAccion>
          )}
        </Tarjeta>
      )}

      {(usuario.dosFactoresActivo || exigeDosFactores(usuario.rol)) && (
        <Tarjeta titulo="Doble factor (app autenticadora)">
          <p data-testid="estado-2fa" className="mb-4 text-sm text-muted-foreground">
            {usuario.dosFactoresActivo
              ? "Activo: al entrar usa el código de su app."
              : "Pendiente: lo configura en su siguiente ingreso; hasta entonces no entra a ninguna pantalla."}
            {usuario.dosFactoresActivo &&
              !esUnoMismo &&
              " Si perdió el celular, quítalo: se cierran sus sesiones y al entrar lo configura de nuevo."}
            {usuario.dosFactoresActivo &&
              esUnoMismo &&
              " Tu propio doble factor solo lo puede quitar otro admin."}
          </p>
          {usuario.dosFactoresActivo && !esUnoMismo && (
            <FormularioQuitarDosFactores accion={accionQuitarDosFactores.bind(null, usuario.id)} />
          )}
        </Tarjeta>
      )}

      {!esUnoMismo && (
        <Tarjeta titulo="Acceso">
          <p className="mb-4 text-sm text-muted-foreground">
            {usuario.activo
              ? "Desactivar cierra sus sesiones y le impide entrar. No se borra nada."
              : "Reactivar le permite volver a entrar con su contraseña."}
          </p>
          <BotonAccion
            accion={accionCambiarEstado.bind(null, usuario.id, !usuario.activo)}
            variante={usuario.activo ? "destructive" : "default"}
          >
            {usuario.activo ? "Desactivar usuario" : "Reactivar usuario"}
          </BotonAccion>
        </Tarjeta>
      )}
    </div>
  );
}
