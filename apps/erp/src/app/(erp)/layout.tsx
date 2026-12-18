import {
  avisoAprobacionesPedido,
  avisoBloqueoPin,
  avisoSolicitudesCancelacion,
  avisosFacturacion,
  avisoReconciliacion,
  avisosPedidosWeb,
  avisosTienda,
  puedeEnAlgunLocal,
  puedeVerListaComprobantes,
  type Accion,
  type Actor,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Logo } from "@aspire/ui/logo";
import Link from "next/link";
import type { ReactNode } from "react";
import { NOMBRE_ROL } from "@/componentes/nombres";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";
import { cerrarSesion } from "../acciones-sesion";
import { AvisoAprobacionesPedidoRespondidas } from "./aviso-aprobaciones-pedido";
import { AvisoBloqueoPinCaja } from "./aviso-bloqueo-pin";
import { AvisoCancelacionDatos } from "./aviso-cancelacion-datos";
import { AvisoPedidosWeb } from "./aviso-pedidos-web";
import { AvisoColaPausada, EnlacePorRevisar } from "./avisos-facturacion";
import { AvisoEventosTienda, AvisoReconciliacionWeb } from "./avisos-tienda";
import { Menu, type GrupoMenu, type ItemMenu } from "./menu";
import { SelectorTienda } from "./selector-tienda";

type EntradaMenu = ItemMenu & {
  accion?: Accion | readonly Accion[];
  /** Cuando el permiso no alcanza para decidir (por ejemplo, un rol que lo tiene y no entra). */
  visible?: (actor: Actor) => boolean;
};
interface ModuloMenu {
  id: string;
  titulo: string;
  items: EntradaMenu[];
}

// Cada entrada se muestra solo si el rol la permite, y un módulo solo si queda con alguna.
// Es comodidad: la página y la acción vuelven a verificar el permiso en el servidor.
// Con varias acciones, basta con una.
// "Análisis" reúne las lecturas para decidir (márgenes, costos, valorización, turnos); lo
// operativo queda en su módulo. Las rutas no cambian, solo dónde se listan.
const INICIO: ItemMenu = { href: "/", etiqueta: "Inicio" };

const MODULOS: ModuloMenu[] = [
  {
    id: "analisis",
    titulo: "Análisis",
    items: [
      { href: "/analisis/clientes", etiqueta: "Clientes por segmento", accion: "crm.ver" },
      { href: "/analisis/margen", etiqueta: "Margen real", accion: "reportes.margen" },
      { href: "/analisis/stock-parado", etiqueta: "Stock parado", accion: "reportes.stock" },
      { href: "/analisis/rotacion", etiqueta: "Rotación", accion: "reportes.margen" },
      { href: "/analisis/abc", etiqueta: "ABC", accion: "reportes.ventas" },
      { href: "/analisis/personalizacion", etiqueta: "Personalización", accion: "reportes.margen" },
      { href: "/analisis/personal", etiqueta: "Venta por persona", accion: "personal.analisis" },
      {
        href: "/analisis/curva-tallas",
        etiqueta: "Curva de tallas",
        accion: "reportes.stock",
        // Pide también `reportes.ventas` (compras tiene stock pero no ventas).
        visible: (actor) => puedeEnAlgunLocal(actor, "reportes.ventas"),
      },
      { href: "/ventas/turnos", etiqueta: "Turnos", accion: "reportes.ventas" },
      { href: "/ventas/saldos-notas", etiqueta: "Saldos de notas", accion: "reportes.ventas" },
      { href: "/inventario/valorizacion", etiqueta: "Valorización", accion: "costos.ver" },
      // Quien tiene `costos.ver` también tiene `compras.ver_documentos`; la página verifica ambos.
      { href: "/compras/diferencias", etiqueta: "Diferencias de costo", accion: "costos.ver" },
      { href: "/compras/ultimo-costo", etiqueta: "Último costo", accion: "costos.ver" },
    ],
  },
  {
    id: "ventas",
    titulo: "Ventas y caja",
    items: [
      {
        href: "/caja",
        etiqueta: "Caja",
        accion: ["ventas.vender", "caja.abrir_cerrar", "maestros.gestionar"],
      },
      {
        href: "/ventas/por-aprobar",
        etiqueta: "Por aprobar",
        accion: ["ventas.aprobar_bajo_costo", "ventas.aprobar"],
      },
      { href: "/ventas/pedidos", etiqueta: "Pedidos", accion: "pedidos.ver" },
      {
        href: "/ventas/personalizacion",
        etiqueta: "Personalización",
        accion: [
          "personalizacion.registrar",
          "personalizacion.gestionar",
          "personalizacion.cancelar",
        ],
      },
      { href: "/ventas/cupones", etiqueta: "Cupones", accion: "cupones.gestionar" },
      { href: "/clientes", etiqueta: "Clientes", accion: "clientes.ver" },
      {
        href: "/clientes/contactar",
        etiqueta: "Para contactar",
        accion: "crm.contactar",
        // Pide también ver el contacto (crm.md, sección 5).
        visible: (actor) => puedeEnAlgunLocal(actor, "clientes.ver_contacto"),
      },
      { href: "/clientes/tareas", etiqueta: "Tareas", accion: "crm.tareas" },
      { href: "/clientes/campanas", etiqueta: "Campañas", accion: ["crm.campanas", "crm.ver"] },
      { href: "/ventas/devoluciones", etiqueta: "Devoluciones", accion: "reportes.ventas" },
      {
        href: "/ventas/comprobantes",
        etiqueta: "Comprobantes",
        visible: puedeVerListaComprobantes,
      },
    ],
  },
  {
    id: "catalogo",
    titulo: "Catálogo",
    items: [
      { href: "/catalogo/productos", etiqueta: "Productos", accion: "catalogo.ver" },
      { href: "/catalogo/precios", etiqueta: "Precios", accion: "precios.gestionar" },
      { href: "/catalogo/valores", etiqueta: "Categorías y tallas", accion: "catalogo.gestionar" },
      { href: "/catalogo/etiquetas", etiqueta: "Etiquetas", accion: "etiquetas.imprimir" },
    ],
  },
  {
    id: "inventario",
    titulo: "Inventario",
    items: [
      { href: "/inventario/stock", etiqueta: "Stock", accion: "stock.ver" },
      {
        href: "/inventario/transferencias",
        etiqueta: "Transferencias",
        accion: "transferencias.gestionar",
      },
      { href: "/inventario/reposicion", etiqueta: "Reposición", accion: "reportes.stock" },
      {
        href: "/inventario/stock-minimo",
        etiqueta: "Stock mínimo",
        accion: "stock_minimo.gestionar",
      },
      { href: "/inventario/tomas", etiqueta: "Tomas de inventario", accion: "inventario.contar" },
      { href: "/inventario/ajustes", etiqueta: "Ajustes", accion: "inventario.ajustar" },
    ],
  },
  {
    id: "compras",
    titulo: "Compras",
    items: [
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
      { href: "/compras/proveedores", etiqueta: "Proveedores", accion: "proveedores.gestionar" },
    ],
  },
  {
    // Ficha de trabajador y asistencia (trabajador.md, sección 8).
    id: "personal",
    titulo: "Personal",
    items: [
      {
        href: "/personal",
        etiqueta: "Trabajadores",
        accion: ["personal.fichas", "personal.asistencia"],
      },
      { href: "/personal/asistencia", etiqueta: "Asistencia", accion: "personal.asistencia" },
      { href: "/personal/feriados", etiqueta: "Feriados", accion: "personal.fichas" },
      { href: "/personal/comisiones", etiqueta: "Comisiones", accion: "comisiones.ver" },
      { href: "/personal/mi-asistencia", etiqueta: "Mi asistencia" },
      { href: "/personal/mi-comision", etiqueta: "Mi comisión" },
    ],
  },
  {
    id: "administracion",
    titulo: "Administración",
    items: [
      { href: "/usuarios", etiqueta: "Usuarios", accion: "usuarios.ver" },
      { href: "/maestros/empresa", etiqueta: "Empresa", accion: "maestros.gestionar" },
      { href: "/maestros/locales", etiqueta: "Locales", accion: "maestros.gestionar" },
      {
        href: "/maestros/liberacion",
        etiqueta: "Liberación de compras",
        accion: "maestros.gestionar",
      },
      { href: "/maestros/envios", etiqueta: "Envíos", accion: "envios.gestionar" },
      {
        href: "/maestros/personalizacion",
        etiqueta: "Tarifas de personalización",
        accion: "personalizacion.tarifas",
      },
      { href: "/maestros/crm", etiqueta: "Parámetros del CRM", accion: "crm.parametros" },
      { href: "/maestros/puntos", etiqueta: "Parámetros de puntos", accion: "puntos.parametros" },
      { href: "/auditoria", etiqueta: "Auditoría", accion: "auditoria.ver" },
    ],
  },
];

export default async function LayoutErp({ children }: { children: ReactNode }) {
  const { actor } = await requerirSesion();
  const grupos: GrupoMenu[] = MODULOS.map((m) => ({
    id: m.id,
    titulo: m.titulo,
    items: m.items
      .filter(
        (i) =>
          (!i.visible || i.visible(actor)) &&
          (!i.accion ||
            (typeof i.accion === "string" ? [i.accion] : i.accion).some((a) =>
              puedeEnAlgunLocal(actor, a),
            )),
      )
      .map(({ href, etiqueta }) => ({ href, etiqueta })),
  })).filter((g) => g.items.length > 0);
  const [
    { tiendas, activa },
    avisos,
    avisosWeb,
    reconciliacion,
    aprobacionesRespondidas,
    pedidosWeb,
    bloqueosPin,
    cancelacionDatos,
  ] = await Promise.all([
    tiendaActiva(actor),
    avisosFacturacion(actor),
    avisosTienda(actor),
    avisoReconciliacion(actor),
    avisoAprobacionesPedido(actor),
    avisosPedidosWeb(actor),
    avisoBloqueoPin(actor),
    avisoSolicitudesCancelacion(actor),
  ]);

  return (
    <div className="flex min-h-dvh flex-col bg-secondary">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 md:px-6">
        <Logo className="h-7 md:h-8" />
        <div className="flex flex-wrap items-center gap-3 text-sm md:gap-4">
          <EnlacePorRevisar avisos={avisos} />
          {tiendas.length > 1 && <SelectorTienda tiendas={tiendas} activaId={activa?.id ?? null} />}
          <Link
            href="/mi-cuenta"
            className="underline-offset-2 hover:underline"
            data-testid="usuario-actual"
          >
            <span className="font-semibold">{actor.nombre}</span>
            <span className="hidden text-muted-foreground sm:inline">
              {" "}
              · {NOMBRE_ROL[actor.rol]}
            </span>
          </Link>
          <form action={cerrarSesion}>
            <Button type="submit" variant="outline" size="sm">
              Cerrar sesión
            </Button>
          </form>
        </div>
        <AvisoColaPausada avisos={avisos} />
        <AvisoPedidosWeb avisos={pedidosWeb} />
        <AvisoEventosTienda avisos={avisosWeb} />
        <AvisoReconciliacionWeb aviso={reconciliacion} />
        <AvisoBloqueoPinCaja aviso={bloqueosPin} />
        <AvisoCancelacionDatos aviso={cancelacionDatos} />
        <AvisoAprobacionesPedidoRespondidas aviso={aprobacionesRespondidas} />
        {/* En celular (contar, consultar stock) el menú va plegado. */}
        <details className="w-full md:hidden">
          <summary className="cursor-pointer rounded-md border px-3 py-2 text-sm font-semibold">
            Menú
          </summary>
          <div className="pt-2">
            <Menu inicio={INICIO} grupos={grupos} />
          </div>
        </details>
      </header>
      <div className="flex flex-1">
        <aside className="hidden w-56 shrink-0 border-r bg-card p-4 md:block">
          <Menu inicio={INICIO} grupos={grupos} />
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
