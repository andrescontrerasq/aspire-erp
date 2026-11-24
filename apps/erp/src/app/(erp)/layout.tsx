import { puedeEnAlgunLocal, type Accion } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Logo } from "@aspire/ui/logo";
import type { ReactNode } from "react";
import { NOMBRE_ROL } from "@/componentes/nombres";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";
import { cerrarSesion } from "../acciones-sesion";
import { Menu, type ItemMenu } from "./menu";
import { SelectorTienda } from "./selector-tienda";

// Cada entrada se muestra solo si el rol la permite. Es comodidad: la página y la acción
// vuelven a verificar el permiso en el servidor.
// Con varias acciones, basta con una.
const MENU: (ItemMenu & { accion?: Accion | readonly Accion[] })[] = [
  { href: "/", etiqueta: "Inicio" },
  {
    href: "/caja",
    etiqueta: "Caja",
    accion: ["ventas.vender", "caja.abrir_cerrar", "maestros.gestionar"],
  },
  { href: "/ventas/por-aprobar", etiqueta: "Por aprobar", accion: "ventas.aprobar_bajo_costo" },
  { href: "/ventas/turnos", etiqueta: "Turnos", accion: "reportes.ventas" },
  { href: "/ventas/saldos-notas", etiqueta: "Saldos de notas", accion: "reportes.ventas" },
  { href: "/ventas/devoluciones", etiqueta: "Devoluciones", accion: "reportes.ventas" },
  { href: "/catalogo/productos", etiqueta: "Productos", accion: "catalogo.ver" },
  { href: "/catalogo/etiquetas", etiqueta: "Etiquetas", accion: "etiquetas.imprimir" },
  { href: "/catalogo/precios", etiqueta: "Precios", accion: "precios.gestionar" },
  { href: "/catalogo/valores", etiqueta: "Categorías y tallas", accion: "catalogo.gestionar" },
  { href: "/inventario/stock", etiqueta: "Stock", accion: "stock.ver" },
  { href: "/inventario/tomas", etiqueta: "Tomas de inventario", accion: "inventario.contar" },
  {
    href: "/inventario/transferencias",
    etiqueta: "Transferencias",
    accion: "transferencias.gestionar",
  },
  { href: "/inventario/ajustes", etiqueta: "Ajustes", accion: "inventario.ajustar" },
  { href: "/inventario/valorizacion", etiqueta: "Valorización", accion: "costos.ver" },
  {
    href: "/compras/ordenes",
    etiqueta: "Órdenes de compra",
    accion: "compras.ver_documentos",
  },
  { href: "/compras/por-liberar", etiqueta: "Por liberar", accion: "compras.liberar" },
  { href: "/compras/por-recibir", etiqueta: "Por recibir", accion: "compras.recibir" },
  { href: "/compras/recepciones", etiqueta: "Recepciones", accion: "compras.ver_documentos" },
  {
    href: "/compras/facturas",
    etiqueta: "Facturas de proveedor",
    accion: "compras.ver_documentos",
  },
  // Quien tiene `costos.ver` también tiene `compras.ver_documentos`; la página verifica ambos.
  { href: "/compras/diferencias", etiqueta: "Diferencias de costo", accion: "costos.ver" },
  { href: "/compras/ultimo-costo", etiqueta: "Último costo", accion: "costos.ver" },
  { href: "/compras/proveedores", etiqueta: "Proveedores", accion: "proveedores.gestionar" },
  { href: "/usuarios", etiqueta: "Usuarios", accion: "usuarios.ver" },
  { href: "/maestros/empresa", etiqueta: "Empresa", accion: "maestros.gestionar" },
  { href: "/maestros/locales", etiqueta: "Locales", accion: "maestros.gestionar" },
  {
    href: "/maestros/liberacion",
    etiqueta: "Liberación de compras",
    accion: "maestros.gestionar",
  },
  { href: "/auditoria", etiqueta: "Auditoría", accion: "auditoria.ver" },
  { href: "/mi-cuenta", etiqueta: "Mi cuenta" },
];

export default async function LayoutErp({ children }: { children: ReactNode }) {
  const { actor } = await requerirSesion();
  const items = MENU.filter(
    (i) =>
      !i.accion ||
      (typeof i.accion === "string" ? [i.accion] : i.accion).some((a) =>
        puedeEnAlgunLocal(actor, a),
      ),
  ).map(({ href, etiqueta }) => ({ href, etiqueta }));
  const { tiendas, activa } = await tiendaActiva(actor);

  return (
    <div className="flex min-h-dvh flex-col bg-secondary">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 md:px-6">
        <Logo className="h-7 md:h-8" />
        <div className="flex flex-wrap items-center gap-3 text-sm md:gap-4">
          {tiendas.length > 1 && <SelectorTienda tiendas={tiendas} activaId={activa?.id ?? null} />}
          <span data-testid="usuario-actual">
            <span className="font-semibold">{actor.nombre}</span>
            <span className="hidden text-muted-foreground sm:inline">
              {" "}
              · {NOMBRE_ROL[actor.rol]}
            </span>
          </span>
          <form action={cerrarSesion}>
            <Button type="submit" variant="outline" size="sm">
              Cerrar sesión
            </Button>
          </form>
        </div>
        {/* En celular (contar, consultar stock) el menú va plegado. */}
        <details className="w-full md:hidden">
          <summary className="cursor-pointer rounded-md border px-3 py-2 text-sm font-semibold">
            Menú
          </summary>
          <div className="pt-2">
            <Menu items={items} />
          </div>
        </details>
      </header>
      <div className="flex flex-1">
        <aside className="hidden w-56 shrink-0 border-r bg-card p-4 md:block">
          <Menu items={items} />
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
