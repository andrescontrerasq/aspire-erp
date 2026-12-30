import { esquemaFiltrosPedidos, listarBandeja, puedeEnAlgunLocal } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import Link from "next/link";
import type { Metadata } from "next";
import { Selector } from "@/componentes/campos";
import { NOMBRE_CANAL_BANDEJA, NOMBRE_ESTADO_PEDIDO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { z } from "zod";
import { Bandeja } from "./bandeja";

export const metadata: Metadata = { title: "Pedidos" };

/** El filtro de la bandeja: los canales del chat y la web. */
const esquemaFiltrosBandeja = esquemaFiltrosPedidos.extend({
  canal: z.enum(["whatsapp", "instagram", "facebook", "telefono", "web"]).optional(),
});

function valor(v: string | string[] | undefined): string | undefined {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : undefined;
}

// «Pedidos» (docs/modulos/pedidos-mensaje.md, sección 12; pedido-web.md, sección 8): lo que se vende
// por WhatsApp, Instagram, teléfono y la tienda web, por estado. Lo autoriza `core` (`pedidos.ver`):
// la vendedora online ve los suyos del chat y todos los de la web; la encargada y la vendedora, los
// de su tienda; operaciones, gerente y admin, todos.
export default async function PaginaPedidos({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.ver")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltrosBandeja.safeParse({
    estado: valor(crudo.estado),
    canal: valor(crudo.canal),
  });
  const { estado, canal } = filtros.success
    ? filtros.data
    : { estado: undefined, canal: undefined };
  const todos = await listarBandeja(actor, { estado, canal });
  const atendedoras = [
    ...new Map(
      todos.flatMap((p) =>
        p.atendidoPor === null ? [] : [[p.atendidoPor, p.atendidoPorNombre] as const],
      ),
    ).entries(),
  ];
  const atiende = valor(crudo.atendidoPor);
  const pedidos = atiende ? todos.filter((p) => p.atendidoPor === atiende) : todos;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Pedidos</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Lo que se vende por WhatsApp, Instagram, teléfono y la tienda web. Un pedido por mensaje
            reserva el stock 3 horas mientras la cliente paga; uno de la web, 30 minutos.
          </p>
        </div>
        {puedeEnAlgunLocal(actor, "pedidos.crear") && (
          <Link
            href="/ventas/pedidos/nuevo"
            className={variantesBoton({ variant: "default" })}
            data-testid="nuevo-pedido"
          >
            Nuevo pedido
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={estado ?? ""} className="w-44">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_ESTADO_PEDIDO).map(([clave, nombre]) => (
              <option key={clave} value={clave}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Canal</span>
          <Selector name="canal" defaultValue={canal ?? ""} className="w-40">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_CANAL_BANDEJA).map(([clave, nombre]) => (
              <option key={clave} value={clave}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        {atendedoras.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Atiende</span>
            <Selector name="atendidoPor" defaultValue={atiende ?? ""} className="w-48">
              <option value="">Todas</option>
              {atendedoras.map(([id, nombre]) => (
                <option key={id} value={id}>
                  {nombre}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      <Bandeja
        pedidos={pedidos.map((p) => ({
          id: p.id,
          origen: p.origen,
          numero: p.numero,
          canal: p.canal,
          estado: p.estado,
          nombre: p.nombre,
          entrega: p.entrega,
          atendidoPorNombre: p.atendidoPorNombre,
          venceEn: p.venceEn ? p.venceEn.toISOString() : null,
          total: p.total,
        }))}
      />
    </div>
  );
}
