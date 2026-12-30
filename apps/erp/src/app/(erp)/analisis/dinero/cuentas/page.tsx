import {
  cuadroDinero,
  MEDIOS_CON_CUENTA,
  NOMBRE_TIPO_CUENTA,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAsignarMedio, accionCrearCuenta, accionEditarCuenta } from "../acciones";

export const metadata: Metadata = { title: "Cuentas de dinero" };

const NOMBRE_MEDIO: Record<(typeof MEDIOS_CON_CUENTA)[number], string> = {
  yape: "Yape",
  plin: "Plin",
  tarjeta: "Tarjeta (POS)",
  transferencia: "Transferencia",
  pasarela: "Izipay (tienda web)",
};

// Cuentas de dinero, a qué cuenta va cada medio de cobro y saldos iniciales (contabilidad.md
// §12.6, reglas 1 y 7, CB-P1 y CB-P2). Solo el admin (dinero.cuentas).
export default async function PaginaCuentasDinero() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "dinero.cuentas")) return <SinPermiso />;
  const { cuentas } = await cuadroDinero(actor, {});
  const asignables = cuentas.filter((c) => c.activa && c.tipo !== "caja" && c.tipo !== "boveda");
  const cuentaDeMedio = (medio: string) => cuentas.find((c) => c.medios.some((m) => m === medio));

  return (
    <div className="space-y-6">
      <Link href="/analisis/dinero" className="text-sm text-aspire-indigo hover:underline">
        ← Banco y efectivo
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Cuentas de dinero</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        La cuenta de cada caja y la bóveda de cada tienda se crean solas. Crea aquí las cuentas del
        banco, las billeteras y las de «por liquidar» (lo cobrado con tarjeta o Izipay que el banco
        aún no abona), y elige a cuál llega cada medio de cobro.
      </p>

      <Tarjeta titulo="A qué cuenta llega cada medio">
        {asignables.length === 0 ? (
          <p className="text-sm text-muted-foreground">Primero crea una cuenta abajo.</p>
        ) : (
          <div className="grid gap-3" data-testid="medios">
            {MEDIOS_CON_CUENTA.map((medio) => (
              <FormularioAccion
                key={medio}
                accion={accionAsignarMedio}
                boton="Guardar"
                tamano="sm"
                className="grid items-end gap-2 sm:grid-cols-[12rem_1fr_auto]"
              >
                <input type="hidden" name="medio" value={medio} />
                <span className="text-sm font-semibold sm:pb-2">{NOMBRE_MEDIO[medio]}</span>
                <Selector
                  name="cuentaId"
                  aria-label={`Cuenta de ${NOMBRE_MEDIO[medio]}`}
                  defaultValue={cuentaDeMedio(medio)?.id ?? ""}
                >
                  <option value="" disabled>
                    Sin cuenta
                  </option>
                  {asignables.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </Selector>
              </FormularioAccion>
            ))}
          </div>
        )}
      </Tarjeta>

      <Tarjeta titulo="Nueva cuenta">
        <FormularioAccion
          accion={accionCrearCuenta}
          boton="Crear"
          limpiar
          className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-end"
        >
          <Campo id="tipo" etiqueta="Tipo">
            <Selector id="tipo" name="tipo" defaultValue="banco" className="sm:w-48">
              <option value="banco">Banco</option>
              <option value="billetera">Billetera</option>
              <option value="por_liquidar">Por liquidar</option>
            </Selector>
          </Campo>
          <Campo id="nombre" etiqueta="Nombre">
            <Input
              id="nombre"
              name="nombre"
              maxLength={80}
              placeholder="BCP cuenta corriente soles"
            />
          </Campo>
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="Cuentas">
        <div className="grid gap-4" data-testid="cuentas">
          {cuentas.map((c) => (
            <details key={c.id} className="rounded-lg border p-3" data-testid="cuenta">
              <summary className="cursor-pointer text-sm">
                <span className="font-semibold">{c.nombre}</span>{" "}
                <span className="text-muted-foreground">
                  · {NOMBRE_TIPO_CUENTA[c.tipo]}
                  {c.activa ? "" : " · desactivada"}
                  {c.saldoInicialFecha ? "" : " · sin saldo inicial"}
                </span>
              </summary>
              <FormularioAccion
                accion={accionEditarCuenta}
                boton="Guardar"
                className="mt-3 grid gap-4"
              >
                <input type="hidden" name="id" value={c.id} />
                <div className="grid gap-4 sm:grid-cols-3">
                  <Campo id={`nombre-${c.id}`} etiqueta="Nombre">
                    <Input
                      id={`nombre-${c.id}`}
                      name="nombre"
                      defaultValue={c.nombre}
                      maxLength={80}
                    />
                  </Campo>
                  <Campo
                    id={`saldo-${c.id}`}
                    etiqueta="Saldo inicial (S/)"
                    ayuda="Lo que había ese día al empezar."
                  >
                    <Input
                      id={`saldo-${c.id}`}
                      name="saldoInicial"
                      inputMode="decimal"
                      defaultValue={c.saldoInicial ?? ""}
                    />
                  </Campo>
                  <Campo id={`fecha-${c.id}`} etiqueta="Desde el día">
                    <Input
                      id={`fecha-${c.id}`}
                      name="saldoInicialFecha"
                      type="date"
                      defaultValue={c.saldoInicialFecha ?? ""}
                    />
                  </Campo>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="activa" defaultChecked={c.activa} /> Activa
                </label>
              </FormularioAccion>
            </details>
          ))}
        </div>
      </Tarjeta>
    </div>
  );
}
