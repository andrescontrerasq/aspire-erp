import {
  obtenerEstadoSistema,
  puedeEnAlgunLocal,
  type Accion,
  resumenInicio,
  type NumerosDelPeriodo,
  type ResumenVentas,
  type TarjetaPendiente,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

const formatoHora = new Intl.DateTimeFormat("es-PE", {
  timeStyle: "short",
  timeZone: "America/Lima",
});

const ACCESOS: { texto: string; href: string; accion: Accion }[] = [
  { texto: "Vender", href: "/caja/vender", accion: "ventas.vender" },
  { texto: "Nuevo pedido", href: "/ventas/pedidos/nuevo", accion: "pedidos.crear" },
  { texto: "Nueva orden de compra", href: "/compras/ordenes/nueva", accion: "compras.gestionar" },
  { texto: "Stock", href: "/inventario/stock", accion: "stock.ver" },
];

// Inicio por rol (docs/modulos/inicio.md): primero lo pendiente, con un enlace a la pantalla
// que lo resuelve, y luego los números del día. Sin costos ni datos personales (regla 5).
export default async function Inicio() {
  const { actor } = await requerirSesion();
  const { activa } = await tiendaActiva(actor);
  const inicio = await resumenInicio(actor, { localActivo: activa?.id ?? null });
  // Revisión de diseño 2026-12-18 (D2): arriba, en tarjetas, solo lo que pide algo (o no se pudo
  // leer); lo que está en cero sigue a la vista, en una línea «Al día» (inicio.md, sección 8).
  const conAlgo = inicio.pendientes.filter((p) => p.cantidad === null || p.cantidad > 0);
  const alDia = inicio.pendientes.filter((p) => p.cantidad === 0);

  // El primer acceso que el rol tiene es su acción principal (Vender, Nuevo pedido…).
  const accesos = ACCESOS.filter((a) => puedeEnAlgunLocal(actor, a.accion));

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">
            Hola, {actor.nombre.split(" ")[0]}
          </h1>
          <p className="text-sm text-muted-foreground">
            {activa ? `${activa.nombre} · ` : ""}Leído a las {formatoHora.format(inicio.leidoEn)}
          </p>
        </div>
        <form>
          <Button type="submit" variant="outline" size="sm">
            Actualizar
          </Button>
        </form>
      </header>

      {accesos.length > 0 && (
        <nav aria-label="Accesos rápidos" className="flex flex-wrap gap-2">
          {accesos.map((a, i) => (
            <Link
              key={a.href}
              href={a.href}
              className={variantesBoton({ variant: i === 0 ? "default" : "outline" })}
            >
              {a.texto}
            </Link>
          ))}
        </nav>
      )}

      {inicio.pendientes.length > 0 && (
        <section aria-labelledby="titulo-pendientes" className="space-y-3">
          <h2 id="titulo-pendientes" className="font-display text-lg font-semibold">
            Pendientes
          </h2>
          {conAlgo.length > 0 ? (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {conAlgo.map((p) => (
                <li key={p.clave}>
                  <Pendiente tarjeta={p} />
                </li>
              ))}
            </ul>
          ) : (
            <p
              className="rounded-xl border bg-card p-4 text-sm font-semibold text-success-foreground"
              data-testid="todo-al-dia"
            >
              ✓ Todo al día: no tienes nada pendiente.
            </p>
          )}
          {alDia.length > 0 && conAlgo.length > 0 && (
            <p className="text-sm text-muted-foreground" data-testid="pendientes-al-dia">
              <span className="font-semibold">✓ Al día:</span> <EnlacesAlDia tarjetas={alDia} />
            </p>
          )}
          {alDia.length > 0 && conAlgo.length === 0 && (
            <p className="text-sm text-muted-foreground" data-testid="pendientes-al-dia">
              Revisado: <EnlacesAlDia tarjetas={alDia} />
            </p>
          )}
        </section>
      )}

      {(inicio.ventaDelDia || inicio.ventaDelMes || inicio.misVentas) && (
        <section aria-labelledby="titulo-numeros" className="space-y-3">
          <h2 id="titulo-numeros" className="font-display text-lg font-semibold">
            Números
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {inicio.ventaDelDia && (
              <Periodo
                titulo="Venta de hoy"
                comparacion="el mismo día de la semana pasada, hasta esta hora"
                numeros={inicio.ventaDelDia}
                prueba="venta-dia"
              />
            )}
            {inicio.ventaDelMes && (
              <Periodo
                titulo="Venta del mes"
                comparacion="el mismo tramo del mes anterior"
                numeros={inicio.ventaDelMes}
                prueba="venta-mes"
              />
            )}
            {inicio.misVentas && <MisVentas resumen={inicio.misVentas} />}
          </div>
        </section>
      )}

      {actor.rol === "admin" && <EstadoBase />}
    </div>
  );
}

/** Lo que está en cero, en una línea: cada uno sigue siendo un enlace a su pantalla. */
function EnlacesAlDia({ tarjetas }: { tarjetas: TarjetaPendiente[] }) {
  return (
    <>
      {tarjetas.map((t, i) => (
        <span key={t.clave}>
          {i > 0 && " · "}
          <Link
            href={t.href}
            data-testid={`pendiente-${t.clave}`}
            className="underline-offset-2 hover:text-foreground hover:underline"
          >
            {t.titulo}
          </Link>
        </span>
      ))}
    </>
  );
}

function Pendiente({ tarjeta }: { tarjeta: TarjetaPendiente }) {
  const { cantidad } = tarjeta;
  const hay = cantidad !== null && cantidad > 0;
  return (
    <Link
      href={tarjeta.href}
      data-testid={`pendiente-${tarjeta.clave}`}
      className={cn(
        "flex h-full flex-col gap-1 rounded-xl border bg-card p-4 shadow-sm transition-colors hover:bg-muted/50",
        hay && "border-l-4 border-l-aspire-azul",
        !hay && "text-muted-foreground shadow-none",
      )}
    >
      <span className="text-sm">{tarjeta.titulo}</span>
      <span
        className={cn("font-display text-3xl font-bold", hay && "text-aspire-azul")}
        data-testid={`pendiente-${tarjeta.clave}-cantidad`}
      >
        {cantidad === null ? "—" : cantidad}
      </span>
      <span className="text-xs">
        {cantidad === null
          ? "No se pudo leer"
          : cantidad === 0
            ? "Nada pendiente"
            : (tarjeta.nota ?? "")}
      </span>
    </Link>
  );
}

function Variacion({ valor }: { valor: string }) {
  const negativo = valor.startsWith("-");
  return (
    // Verde oscuro, no el verde de marca: sobre blanco no se lee (docs/marca/marca.md).
    <span
      className={cn("font-semibold", negativo ? "text-destructive" : "text-success-foreground")}
    >
      {negativo ? "▼ " : "▲ +"}
      {valor} %
    </span>
  );
}

function Periodo(props: {
  titulo: string;
  comparacion: string;
  numeros: NumerosDelPeriodo;
  prueba: string;
}) {
  const { actual, variacion, porTienda } = props.numeros;
  return (
    <article className="rounded-xl border bg-card p-4 shadow-sm" data-testid={props.prueba}>
      <h3 className="text-sm text-muted-foreground">{props.titulo}</h3>
      <p className="font-display text-3xl font-bold text-aspire-azul">
        {formatoSoles(actual.venta)}
      </p>
      <p className="text-xs text-muted-foreground">
        {variacion === null ? (
          <>Sin comparación con {props.comparacion}</>
        ) : (
          <>
            <Variacion valor={variacion} /> frente a {props.comparacion}
          </>
        )}
      </p>
      <Detalle resumen={actual} />
      {porTienda.length > 0 && (
        <ul className="mt-3 space-y-1 border-t pt-3 text-sm">
          {porTienda.map((t) => (
            <li key={t.local} className="flex justify-between gap-3">
              <span>{t.local}</span>
              <span className="tabular-nums">{formatoSoles(t.actual.venta)}</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function Detalle({ resumen }: { resumen: ResumenVentas }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Devoluciones</dt>
      <dd className="text-right tabular-nums">{formatoSoles(resumen.devoluciones)}</dd>
      <dt className="text-muted-foreground">Venta neta</dt>
      <dd className="text-right tabular-nums">{formatoSoles(resumen.neta)}</dd>
      <dt className="text-muted-foreground">Tickets</dt>
      <dd className="text-right tabular-nums">{resumen.tickets}</dd>
      <dt className="text-muted-foreground">Ticket promedio</dt>
      <dd className="text-right tabular-nums">
        {resumen.ticketPromedio === null ? "—" : formatoSoles(resumen.ticketPromedio)}
      </dd>
    </dl>
  );
}

function MisVentas({ resumen }: { resumen: ResumenVentas }) {
  return (
    <article className="rounded-xl border bg-card p-4 shadow-sm" data-testid="mis-ventas">
      <h3 className="text-sm text-muted-foreground">Mis ventas de hoy</h3>
      <p className="font-display text-3xl font-bold text-aspire-azul">
        {formatoSoles(resumen.venta)}
      </p>
      <p className="text-sm">
        {resumen.tickets} {resumen.tickets === 1 ? "ticket" : "tickets"}
      </p>
    </article>
  );
}

async function EstadoBase() {
  const estado = await obtenerEstadoSistema();
  const conectada = estado.baseDatos === "ok";
  if (!conectada) console.error("[erp] base de datos no disponible:", estado.motivo);
  return (
    <p className="text-xs text-muted-foreground">
      Base de datos:{" "}
      <span
        data-testid="estado-base-datos"
        className={cn(
          "rounded-full px-2 py-0.5 font-semibold",
          conectada
            ? "bg-success text-success-foreground"
            : "bg-destructive text-destructive-foreground",
        )}
      >
        {conectada ? "Conectada" : "Sin conexión"}
      </span>
    </p>
  );
}
