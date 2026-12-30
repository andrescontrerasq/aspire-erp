import {
  cuadroDinero,
  esquemaFiltrosCuadro,
  NOMBRE_TIPO_CUENTA,
  puedeEnAlgunLocal,
  type FilaCuadro,
  type MovimientoCuadro,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFecha, formatoFechaHora, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { CampoFiltro, consultaDe, Filtros, parametro, type ParametrosUrl } from "../comunes";
import { accionAnotarMovimiento, accionAnular, accionSustentar, accionTraslado } from "./acciones";

export const metadata: Metadata = { title: "Banco y efectivo" };

/** En pantalla, los últimos; el Excel trae todos. */
const MAX_FILAS = 300;

const NOMBRE_MEDIO: Record<string, string> = {
  yape: "Yape",
  plin: "Plin",
  tarjeta: "Tarjeta",
  transferencia: "Transferencia",
  pasarela: "Izipay (web)",
};

function Sustento({ m }: { m: MovimientoCuadro }) {
  if (m.anulado) return <span className="text-muted-foreground">Anulado</span>;
  return m.sustento === "sustentado" ? (
    <span className="text-emerald-700">Sustentado</span>
  ) : (
    <span className="font-semibold text-amber-700">Por sustentar</span>
  );
}

function Acciones({ m }: { m: MovimientoCuadro }) {
  if (m.anulado) return null;
  return (
    <div className="flex flex-col gap-2">
      {m.sustento === "por_sustentar" && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-aspire-indigo">
            Sustentar
          </summary>
          <FormularioAccion
            accion={accionSustentar}
            boton="Guardar"
            tamano="sm"
            className="mt-2 grid gap-2"
          >
            <input type="hidden" name="origen" value={m.origen} />
            <input type="hidden" name="origenId" value={m.origenId} />
            <Input
              name="comprobante"
              aria-label="Comprobante"
              placeholder="F001-123, recibo…"
              maxLength={60}
            />
            <Input name="nota" aria-label="Nota" placeholder="Nota (opcional)" maxLength={300} />
          </FormularioAccion>
        </details>
      )}
      {m.origen === "manual" && (
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">Anular</summary>
          <FormularioAccion
            accion={accionAnular}
            boton="Anular"
            variante="destructive"
            tamano="sm"
            confirmar="¿Anular este movimiento? Se sigue viendo tachado y deja de sumar."
            className="mt-2 grid gap-2"
          >
            <input type="hidden" name="id" value={m.origenId} />
            <Input name="motivo" aria-label="Motivo" placeholder="Motivo" maxLength={300} />
          </FormularioAccion>
        </details>
      )}
    </div>
  );
}

function Tabla({
  filas,
  conSaldo,
  puedeRegistrar,
}: {
  filas: FilaCuadro[];
  conSaldo: boolean;
  puedeRegistrar: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="tabla-dinero">
        <thead className="border-b text-left text-muted-foreground">
          <tr>
            <th className="py-2 pr-4 font-semibold">Fecha</th>
            {!conSaldo && <th className="py-2 pr-4 font-semibold">Cuenta</th>}
            <th className="py-2 pr-4 font-semibold">Descripción</th>
            <th className="py-2 pr-4 font-semibold">N.º operación</th>
            <th className="py-2 pr-4 text-right font-semibold">Ingreso</th>
            <th className="py-2 pr-4 text-right font-semibold">Salida</th>
            {conSaldo && <th className="py-2 pr-4 text-right font-semibold">Saldo</th>}
            <th className="py-2 pr-4 font-semibold">Comprobante</th>
            <th className="py-2 pr-4 font-semibold">Sustento</th>
            {puedeRegistrar && <th className="py-2 font-semibold" />}
          </tr>
        </thead>
        <tbody>
          {filas.map(({ movimiento: m, cuenta, saldo }) => (
            <tr
              key={`${m.origen}-${m.origenId}-${m.cuentaId ?? ""}-${m.sentido}`}
              className={`border-b align-top last:border-0 ${m.anulado ? "text-muted-foreground line-through" : ""}`}
              data-testid="fila-dinero"
            >
              <td className="py-2 pr-4 whitespace-nowrap">{formatoFechaHora(m.fecha)}</td>
              {!conSaldo && <td className="py-2 pr-4 whitespace-nowrap">{cuenta}</td>}
              <td className="py-2 pr-4">
                {m.descripcion}
                {m.nota && <span className="block text-xs text-muted-foreground">{m.nota}</span>}
              </td>
              <td className="py-2 pr-4 whitespace-nowrap">{m.numeroOperacion ?? ""}</td>
              <td className="py-2 pr-4 text-right whitespace-nowrap tabular-nums">
                {m.sentido === "ingreso" ? formatoSoles(m.monto) : ""}
              </td>
              <td className="py-2 pr-4 text-right whitespace-nowrap tabular-nums">
                {m.sentido === "salida" ? formatoSoles(m.monto) : ""}
              </td>
              {conSaldo && (
                <td className="py-2 pr-4 text-right whitespace-nowrap tabular-nums">
                  {saldo ? formatoSoles(saldo) : ""}
                </td>
              )}
              <td className="py-2 pr-4 whitespace-nowrap">{m.comprobante ?? ""}</td>
              <td className="py-2 pr-4 whitespace-nowrap no-underline">
                <Sustento m={m} />
              </td>
              {puedeRegistrar && (
                <td className="py-2 no-underline">
                  <Acciones m={m} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Cuadro de movimientos de banco y efectivo (docs/modulos/contabilidad.md §11 y §12.6): cuánta
// plata hay en cada cuenta, de dónde vino y qué falta sustentar para el contador.
export default async function PaginaDinero({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "dinero.ver")) return <SinPermiso />;
  const p = await searchParams;
  const r = await cuadroDinero(
    actor,
    esquemaFiltrosCuadro.parse({
      desde: parametro(p, "desde"),
      hasta: parametro(p, "hasta"),
      cuentaId: parametro(p, "cuenta"),
    }),
  );
  const puedeRegistrar = puedeEnAlgunLocal(actor, "dinero.registrar");
  const puedeCuentas = puedeEnAlgunLocal(actor, "dinero.cuentas");
  const activas = r.cuentas.filter((c) => c.activa);
  // Una caja nueva o una bóveda sin uso no ocupa lugar: se cuenta abajo.
  const conSaldo = activas.filter((c) => c.saldo !== "0.00" || c.saldoInicialFecha);
  const enCero = activas.length - conSaldo.length;
  const filas = r.filas.slice(-MAX_FILAS);
  const hoy = hoyLima();
  const consulta = consultaDe({ desde: r.desde, hasta: r.hasta, cuenta: r.cuentaId });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Banco y efectivo</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Cada ingreso y salida de plata, por cuenta. Lo que ya está en el sistema (ventas,
            devoluciones, caja) entra solo; lo demás se anota aquí. Lo que no tiene comprobante
            queda «por sustentar» hasta que se le ponga.
          </p>
        </div>
        {puedeCuentas && (
          <Link
            href="/analisis/dinero/cuentas"
            className="text-sm font-semibold text-aspire-azul underline underline-offset-4"
          >
            Cuentas y medios de cobro
          </Link>
        )}
      </div>

      {r.mediosSinCuenta.length > 0 && (
        <p
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          data-testid="aviso-medios-sin-cuenta"
        >
          {r.mediosSinCuenta.map((m) => NOMBRE_MEDIO[m] ?? m).join(", ")}{" "}
          {r.mediosSinCuenta.length === 1 ? "no tiene" : "no tienen"} cuenta asignada: sus cobros no
          suman en ninguna cuenta.
          {puedeCuentas
            ? " Asígnala en «Cuentas y medios de cobro»."
            : " Pídele al admin que la asigne."}
        </p>
      )}

      <Filtros excel={`/analisis/dinero/excel?${consulta}`}>
        <CampoFiltro etiqueta="Desde">
          <Input type="date" name="desde" defaultValue={r.desde} max={hoy} />
        </CampoFiltro>
        <CampoFiltro etiqueta="Hasta">
          <Input type="date" name="hasta" defaultValue={r.hasta} max={hoy} />
        </CampoFiltro>
        <CampoFiltro etiqueta="Cuenta">
          <Selector name="cuenta" defaultValue={r.cuentaId ?? ""}>
            <option value="">Todas</option>
            {r.cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </Selector>
        </CampoFiltro>
      </Filtros>

      <Tarjeta titulo={`Saldos al ${formatoFecha(r.hasta)}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="saldos">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-semibold">Cuenta</th>
                <th className="py-2 pr-4 font-semibold">Tipo</th>
                <th className="py-2 text-right font-semibold">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {conSaldo.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-2 pr-4">
                    <Link
                      href={`/analisis/dinero?${consultaDe({ desde: r.desde, hasta: r.hasta, cuenta: c.id })}`}
                      className="font-semibold text-aspire-azul hover:underline"
                    >
                      {c.nombre}
                    </Link>
                    {!c.saldoInicialFecha && (
                      <span className="block text-xs text-muted-foreground">Sin saldo inicial</span>
                    )}
                  </td>
                  <td className="py-2 pr-4">{NOMBRE_TIPO_CUENTA[c.tipo]}</td>
                  <td
                    className={`py-2 text-right font-semibold whitespace-nowrap tabular-nums ${c.saldo.startsWith("-") ? "text-destructive" : ""}`}
                  >
                    {formatoSoles(c.saldo)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {enCero > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            {enCero === 1 ? "1 cuenta más" : `${enCero} cuentas más`} en S/ 0.00, sin saldo inicial.
          </p>
        )}
      </Tarjeta>

      <Tarjeta
        titulo={
          r.cuentaId
            ? `Movimientos de ${r.cuentas.find((c) => c.id === r.cuentaId)?.nombre ?? ""}`
            : "Movimientos"
        }
      >
        {r.porSustentar > 0 && (
          <p className="mb-3 text-sm text-amber-800" data-testid="por-sustentar">
            {r.porSustentar === 1
              ? "1 movimiento por sustentar."
              : `${r.porSustentar} movimientos por sustentar.`}
          </p>
        )}
        {r.filas.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="sin-movimientos">
            No hay movimientos en estas fechas.
          </p>
        ) : (
          <>
            {r.filas.length > MAX_FILAS && (
              <p className="mb-3 text-sm text-muted-foreground" data-testid="filas-recortadas">
                Se ven los últimos {MAX_FILAS} de {r.filas.length}. Elige una cuenta o menos días, o
                descarga el Excel para verlos todos.
              </p>
            )}
            <Tabla filas={filas} conSaldo={r.cuentaId !== null} puedeRegistrar={puedeRegistrar} />
          </>
        )}
        {r.sinCuenta.length > 0 && (
          <p className="mt-3 text-sm text-amber-800" data-testid="sin-cuenta">
            {r.sinCuenta.length} cobros o reembolsos de medios sin cuenta no se muestran aquí.
          </p>
        )}
      </Tarjeta>

      {puedeRegistrar && activas.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Tarjeta titulo="Anotar un movimiento">
            <FormularioAccion
              accion={accionAnotarMovimiento}
              boton="Anotar"
              limpiar
              className="grid gap-4"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="cuentaId" etiqueta="Cuenta">
                  <Selector id="cuentaId" name="cuentaId" defaultValue={r.cuentaId ?? ""}>
                    {activas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre}
                      </option>
                    ))}
                  </Selector>
                </Campo>
                <Campo id="fecha" etiqueta="Fecha">
                  <Input id="fecha" name="fecha" type="date" defaultValue={hoy} max={hoy} />
                </Campo>
                <Campo id="sentido" etiqueta="Tipo">
                  <Selector id="sentido" name="sentido" defaultValue="salida">
                    <option value="salida">Salida (pago)</option>
                    <option value="ingreso">Ingreso</option>
                  </Selector>
                </Campo>
                <Campo id="monto" etiqueta="Monto (S/)">
                  <Input id="monto" name="monto" inputMode="decimal" />
                </Campo>
              </div>
              <Campo id="descripcion" etiqueta="Descripción">
                <Input
                  id="descripcion"
                  name="descripcion"
                  maxLength={200}
                  placeholder="Alquiler de diciembre, comisión del banco…"
                />
              </Campo>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="numeroOperacion" etiqueta="N.º de operación">
                  <Input id="numeroOperacion" name="numeroOperacion" maxLength={60} />
                </Campo>
                <Campo id="comprobante" etiqueta="Comprobante" ayuda="Vacío: queda por sustentar.">
                  <Input id="comprobante" name="comprobante" maxLength={60} placeholder="F001-55" />
                </Campo>
              </div>
              <Campo id="nota" etiqueta="Nota">
                <Input
                  id="nota"
                  name="nota"
                  maxLength={300}
                  placeholder="Cómo se va a sustentar, si falta el comprobante"
                />
              </Campo>
            </FormularioAccion>
          </Tarjeta>

          <Tarjeta titulo="Pasar plata entre cuentas">
            <p className="mb-4 text-sm text-muted-foreground">
              Por ejemplo, depositar la bóveda en el banco. Sale de una cuenta y entra en la otra.
            </p>
            <FormularioAccion
              accion={accionTraslado}
              boton="Anotar traslado"
              limpiar
              className="grid gap-4"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="desdeCuentaId" etiqueta="Sale de">
                  <Selector id="desdeCuentaId" name="desdeCuentaId">
                    {activas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre}
                      </option>
                    ))}
                  </Selector>
                </Campo>
                <Campo id="haciaCuentaId" etiqueta="Entra en">
                  <Selector id="haciaCuentaId" name="haciaCuentaId">
                    {activas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre}
                      </option>
                    ))}
                  </Selector>
                </Campo>
                <Campo id="fechaTraslado" etiqueta="Fecha">
                  <Input id="fechaTraslado" name="fecha" type="date" defaultValue={hoy} max={hoy} />
                </Campo>
                <Campo id="montoTraslado" etiqueta="Monto (S/)">
                  <Input id="montoTraslado" name="monto" inputMode="decimal" />
                </Campo>
              </div>
              <Campo id="descripcionTraslado" etiqueta="Descripción">
                <Input
                  id="descripcionTraslado"
                  name="descripcion"
                  maxLength={200}
                  defaultValue="Depósito de bóveda"
                />
              </Campo>
              <Campo id="operacionTraslado" etiqueta="N.º de operación">
                <Input id="operacionTraslado" name="numeroOperacion" maxLength={60} />
              </Campo>
            </FormularioAccion>
          </Tarjeta>
        </div>
      )}
    </div>
  );
}
