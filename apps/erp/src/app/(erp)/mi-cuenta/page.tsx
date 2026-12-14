import { codigosRespaldoRestantes, exigeDosFactores, tienePinDefinido } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { NOMBRE_ROL, formatoFecha } from "@/componentes/nombres";
import { obtenerAuth } from "@/servidor/auth";
import { requerirSesion } from "@/servidor/sesion";
import { FormularioCodigos } from "./formulario-codigos";
import { FormularioPin } from "./formulario-pin";

export const metadata: Metadata = { title: "Mi cuenta" };

export default async function PaginaMiCuenta({
  searchParams,
}: {
  searchParams: Promise<{ respaldo?: string | string[] }>;
}) {
  const { actor } = await requerirSesion();
  const usaPin = actor.rol === "admin" || actor.rol === "encargada";
  const tienePin = usaPin && (await tienePinDefinido(actor.id));
  const restantes = actor.dosFactoresActivo
    ? await codigosRespaldoRestantes(obtenerAuth(), actor.id)
    : null;
  const usoRespaldo = (await searchParams).respaldo === "usado" && restantes !== null;

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Mi cuenta</h1>

      {usoRespaldo && (
        <p
          role="status"
          data-testid="aviso-respaldo"
          className="rounded-md border border-aspire-indigo/30 bg-secondary px-4 py-3 text-sm"
        >
          Entraste con un código de respaldo. Te quedan <strong>{restantes}</strong>. Si perdiste el
          celular, pide a otro admin que quite tu doble factor para configurarlo de nuevo; si solo
          te quedan pocos códigos, genera otros abajo.
        </p>
      )}

      <Tarjeta titulo="Tus datos">
        <dl className="grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Nombre</dt>
          <dd className="font-medium">{actor.nombre}</dd>
          <dt className="text-muted-foreground">Usuario</dt>
          <dd className="font-medium">{actor.username}</dd>
          <dt className="text-muted-foreground">Rol</dt>
          <dd className="font-medium">{NOMBRE_ROL[actor.rol]}</dd>
          {actor.vigenteHasta && (
            <>
              <dt className="text-muted-foreground">Acceso hasta</dt>
              <dd className="font-medium">{formatoFecha(actor.vigenteHasta)}</dd>
            </>
          )}
        </dl>
        <p className="mt-4 text-xs text-muted-foreground">
          Para cambiar tus datos, pídelo a la central.
        </p>
      </Tarjeta>

      <Tarjeta titulo="Contraseña">
        <Link href="/cambiar-clave" className={variantesBoton({ variant: "outline" })}>
          Cambiar contraseña
        </Link>
      </Tarjeta>

      {(actor.dosFactoresActivo || exigeDosFactores(actor.rol)) && (
        <Tarjeta titulo="Doble factor (app autenticadora)">
          <p data-testid="estado-2fa" className="mb-4 text-sm text-muted-foreground">
            Activo: al entrar te pedimos el código de tu app.{" "}
            {restantes === null
              ? null
              : restantes === 1
                ? "Te queda 1 código de respaldo."
                : `Te quedan ${restantes} códigos de respaldo.`}{" "}
            Si generas códigos nuevos, los anteriores dejan de servir.
          </p>
          <FormularioCodigos />
        </Tarjeta>
      )}

      {usaPin && (
        <Tarjeta titulo="PIN de aprobación">
          <p className="mb-4 text-sm text-muted-foreground">
            Lo usas para aprobar descuentos sobre el tope y anulaciones en la caja.{" "}
            {tienePin ? "Ya tienes uno definido." : "Todavía no tienes uno."}
          </p>
          <FormularioPin tienePin={tienePin} />
        </Tarjeta>
      )}
    </div>
  );
}
