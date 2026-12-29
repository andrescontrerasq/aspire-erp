"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Campo } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { cerrarSesion } from "../acciones-sesion";
import {
  confirmarConfiguracion,
  empezarConfiguracion,
  type EstadoConfirmacion,
  type EstadoInicio,
} from "./acciones";

/** La clave en grupos de 4 para copiarla a mano sin perderse. */
const enGrupos = (clave: string) => clave.match(/.{1,4}/g)?.join(" ") ?? clave;

function Paso({ numero, titulo }: { numero: number; titulo: string }) {
  return (
    <h2 className="flex items-center gap-2 font-display text-base font-bold text-aspire-azul">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-aspire-indigo text-xs text-white">
        {numero}
      </span>
      {titulo}
    </h2>
  );
}

/** Va dentro de los formularios del asistente: usa `formAction` porque HTML no permite anidar `<form>`. */
function Salir() {
  return (
    <Button type="submit" formAction={cerrarSesion} variant="ghost" size="sm">
      Salir
    </Button>
  );
}

export function AsistenteDosFactores({
  destino,
  yaActivo,
}: {
  destino: string;
  yaActivo: boolean;
}) {
  const [inicio, empezar, empezando] = useActionState<EstadoInicio, FormData>(
    empezarConfiguracion,
    {},
  );
  const [confirmacion, confirmar, confirmando] = useActionState<EstadoConfirmacion, FormData>(
    confirmarConfiguracion,
    {},
  );

  if (confirmacion.codigosRespaldo) {
    return <CodigosRespaldo codigos={confirmacion.codigosRespaldo} destino={destino} />;
  }
  if (yaActivo) {
    return (
      <div className="mt-6 space-y-4">
        <p className="text-sm">Tu app autenticadora ya está configurada.</p>
        <Link href={destino} className={variantesBoton()}>
          Continuar
        </Link>
      </div>
    );
  }
  if (inicio.salir || confirmacion.salir) {
    return (
      <div className="mt-6 space-y-4">
        <Mensaje estado={{ error: inicio.error ?? confirmacion.error }} />
        <Link href="/ingresar" className={variantesBoton()}>
          Volver a ingresar
        </Link>
      </div>
    );
  }

  if (!inicio.qrSvg || !inicio.clave) {
    return (
      <form action={empezar} className="mt-6 space-y-5" noValidate>
        <Paso numero={1} titulo="Instala una app autenticadora" />
        <p className="text-sm text-muted-foreground">
          En tu celular, instala <strong>Google Authenticator</strong> o{" "}
          <strong>Microsoft Authenticator</strong> (o cualquier otra compatible) desde la tienda de
          apps. Luego confirma tu contraseña para ver el código QR.
        </p>
        <Campo id="clave" etiqueta="Tu contraseña">
          <Input id="clave" name="clave" type="password" autoComplete="current-password" required />
        </Campo>
        <Mensaje estado={inicio} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="submit" disabled={empezando}>
            {empezando ? "Preparando…" : "Mostrar el código QR"}
          </Button>
          <Salir />
        </div>
      </form>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="space-y-3">
        <Paso numero={2} titulo="Escanea el código con la app" />
        <p className="text-sm text-muted-foreground">
          En la app, toca «+» o «Agregar cuenta» y elige escanear un código QR.
        </p>
        <div className="flex justify-center">
          <div
            data-testid="qr-2fa"
            role="img"
            aria-label="Código QR para la app autenticadora"
            className="w-52 rounded-lg border bg-white p-3 [&_svg]:h-auto [&_svg]:w-full"
            dangerouslySetInnerHTML={{ __html: inicio.qrSvg }}
          />
        </div>
        <details className="rounded-md border bg-secondary/50 p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            ¿No puedes escanear? Escribe la clave
          </summary>
          <p className="mt-2 text-muted-foreground">
            En la app elige «Ingresar clave de configuración», pon «Aspire ERP» como nombre y esta
            clave (basada en el tiempo):
          </p>
          <p
            data-testid="clave-2fa"
            className="mt-2 select-all break-all font-mono text-base font-semibold tracking-wider"
          >
            {enGrupos(inicio.clave)}
          </p>
        </details>
      </div>

      <form action={confirmar} className="space-y-4" noValidate>
        <Paso numero={3} titulo="Escribe el código que muestra la app" />
        <Campo id="codigo" etiqueta="Código de 6 dígitos" ayuda="Cambia cada 30 segundos.">
          <Input
            id="codigo"
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            placeholder="123456"
            className="max-w-40 font-mono text-lg tracking-widest"
            required
          />
        </Campo>
        <Mensaje estado={confirmacion} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="submit" disabled={confirmando}>
            {confirmando ? "Verificando…" : "Confirmar"}
          </Button>
          <Salir />
        </div>
      </form>
    </div>
  );
}

function CodigosRespaldo({ codigos, destino }: { codigos: string[]; destino: string }) {
  const [copiados, setCopiados] = useState(false);
  return (
    <div className="mt-6 space-y-5">
      <Mensaje estado={{ ok: "Listo: tu app autenticadora quedó configurada." }} />
      <div className="space-y-2">
        <Paso numero={4} titulo="Guarda tus códigos de respaldo" />
        <p className="text-sm text-muted-foreground">
          Si pierdes el celular, cada código te deja entrar <strong>una sola vez</strong> en lugar
          del código de la app. Anótalos en papel o guárdalos en un lugar seguro:{" "}
          <strong>no se vuelven a mostrar</strong>.
        </p>
      </div>
      <ol
        data-testid="codigos-respaldo"
        className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-secondary/50 p-4 font-mono text-sm sm:text-base"
      >
        {codigos.map((c) => (
          <li key={c} className="select-all">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            void navigator.clipboard?.writeText(codigos.join("\n")).then(() => setCopiados(true));
          }}
        >
          {copiados ? "Copiados" : "Copiar códigos"}
        </Button>
        <Link href={destino} className={variantesBoton()}>
          Ya los guardé, continuar
        </Link>
      </div>
    </div>
  );
}
