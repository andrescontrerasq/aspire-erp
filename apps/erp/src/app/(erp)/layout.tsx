import {
  administraTraslados,
  avisoAprobacionesPedido,
  avisoBloqueoPin,
  avisoSolicitudesCancelacion,
  avisoGuiasPorRevisar,
  avisosFacturacion,
  avisoReconciliacion,
  avisosPedidosWeb,
  avisosTienda,
  pendientesInicio,
  puedeEnAlgunLocal,
  puedeVerListaComprobantes,
  type Accion,
  type Actor,
  type Rol,
  unidadesOlvidadas,
} from "@aspire/core";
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
import { AvisoColaPausada, EnlaceGuiasPorRevisar, EnlacePorRevisar } from "./avisos-facturacion";
import { AvisoEventosTienda, AvisoReconciliacionWeb } from "./avisos-tienda";
import { BarraInferior } from "./barra-inferior";
import { BuscadorGeneral } from "./buscador-general";
import { Menu, type GrupoMenu, type ItemMenu } from "./menu";
import { MenuMovil } from "./menu-movil";
import { MenuUsuario } from "./menu-usuario";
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
      { href: "/analisis/abc", etiqueta: "ABC de productos", accion: "reportes.ventas" },
      {
        href: "/analisis/personalizacion",
        etiqueta: "Margen de personalización",
        accion: "reportes.margen",
      },
      { href: "/analisis/personal", etiqueta: "Venta por persona", accion: "personal.analisis" },
      {
        href: "/analisis/curva-tallas",
        etiqueta: "Curva de tallas",
        accion: "reportes.stock",
        // Pide también `reportes.ventas` (compras tiene stock pero no ventas).
        visible: (actor) => puedeEnAlgunLocal(actor, "reportes.ventas"),
      },
      { href: "/ventas/turnos", etiqueta: "Turnos de caja", accion: "reportes.ventas" },
      { href: "/ventas/saldos-notas", etiqueta: "Saldos de notas", accion: "reportes.ventas" },
      { href: "/analisis/bolsas", etiqueta: "Bolsas (ICBPER)", accion: "reportes.ventas" },
      { href: "/analisis/impuestos", etiqueta: "Impuestos del mes", accion: "impuestos.ver" },
      { href: "/analisis/dinero", etiqueta: "Banco y efectivo", accion: "dinero.ver" },
      { href: "/inventario/valorizacion", etiqueta: "Valorización", accion: "costos.ver" },
      // Quien tiene `costos.ver` también tiene `compras.ver_documentos`; la página verifica ambos.
      { href: "/compras/diferencias", etiqueta: "Diferencias de costo", accion: "costos.ver" },
      { href: "/compras/ultimo-costo", etiqueta: "Último costo", accion: "costos.ver" },
      {
        href: "/analisis/importaciones",
        etiqueta: "Costeo de importaciones",
        accion: "costos.ver",
      },
      { href: "/analisis/garantias", etiqueta: "Garantías", accion: "garantias.analisis" },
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
      {
        href: "/clientes/borrado-datos",
        etiqueta: "Borrado de datos",
        accion: "clientes.cancelar_datos",
      },
      { href: "/ventas/devoluciones", etiqueta: "Devoluciones", accion: "reportes.ventas" },
      { href: "/garantias", etiqueta: "Garantías", accion: "garantias.ver" },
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
      { href: "/inventario/guias", etiqueta: "Guías de remisión", accion: "guias.ver" },
      { href: "/inventario/reposicion", etiqueta: "Reposición", accion: "reportes.stock" },
      {
        href: "/inventario/stock-minimo",
        etiqueta: "Stock mínimo",
        accion: "stock_minimo.gestionar",
      },
      { href: "/inventario/tomas", etiqueta: "Tomas de inventario", accion: "inventario.contar" },
      { href: "/inventario/ajustes", etiqueta: "Ajustes", accion: "inventario.ajustar" },
      {
        href: "/garantias/almacen",
        etiqueta: "Almacén de garantía",
        accion: "garantias.gestionar",
      },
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
      {
        href: "/compras/importaciones",
        etiqueta: "Importaciones",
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
    // Ficha de trabajador y asistencia (trabajador.md, sección 8). «Mi asistencia» y «Mi comisión»
    // van en «Mi espacio», bajo el nombre (menu-usuario.tsx).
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
        href: "/maestros/traslados",
        etiqueta: "Vehículos y conductores",
        visible: administraTraslados,
      },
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

// Orden de los módulos por rol (revisión de diseño 2026-12-18, hallazgo 1): primero lo que la
// persona hace todo el día. Quien decide (admin, gerente) ve «Análisis» arriba; quien opera, su
// módulo. Un módulo que el rol no ve no aparece aunque esté en la lista; uno que falte va al final.
const ORDEN_MODULOS: Record<Rol, readonly string[]> = {
  admin: ["analisis", "ventas", "inventario", "compras", "catalogo", "personal", "administracion"],
  gerente: ["analisis", "compras", "inventario", "ventas", "catalogo", "personal"],
  contador: ["ventas", "compras", "inventario", "analisis", "personal", "administracion"],
  encargada: ["ventas", "inventario", "catalogo", "compras", "personal", "analisis"],
  vendedora: ["ventas", "inventario", "catalogo"],
  ventas_online: ["ventas", "inventario", "catalogo", "analisis"],
  operaciones: [
    "inventario",
    "compras",
    "catalogo",
    "ventas",
    "analisis",
    "personal",
    "administracion",
  ],
  compras: ["compras", "catalogo", "inventario", "analisis"],
};

/** Accesos de la barra inferior del celular, en este orden; se muestran los 4 primeros que el rol ve. */
const ACCESOS_CELULAR: Partial<Record<Rol, readonly ItemMenu[]>> = {
  vendedora: [
    INICIO,
    // Directo a vender: sin caja lista, /caja/vender devuelve a /caja (diseño D4, 2026-12-19).
    { href: "/caja/vender", etiqueta: "Vender" },
    { href: "/inventario/stock", etiqueta: "Stock" },
    { href: "/ventas/pedidos", etiqueta: "Pedidos" },
  ],
  ventas_online: [
    INICIO,
    { href: "/ventas/pedidos", etiqueta: "Pedidos" },
    { href: "/inventario/stock", etiqueta: "Stock" },
    { href: "/clientes", etiqueta: "Clientes" },
  ],
};

/**
 * Qué tarjeta de pendientes del inicio va junto a qué enlace del menú. Las que no tienen un
 * enlace propio (aprobaciones respondidas, eventos de la tienda) se quedan solo en el inicio.
 */
const PENDIENTE_EN_MENU: Record<string, string> = {
  por_aprobar: "/ventas/por-aprobar",
  ajustes: "/inventario/ajustes",
  por_liberar: "/compras/por-liberar",
  por_recibir: "/compras/por-recibir",
  transferencias: "/inventario/transferencias",
  esperando_pago: "/ventas/pedidos",
  por_despachar: "/ventas/pedidos",
  recojos: "/ventas/pedidos",
  comprobantes: "/ventas/comprobantes",
  facturas_por_registrar: "/compras/recepciones",
};

async function contadoresMenu(actor: Actor): Promise<Record<string, number>> {
  const tarjetas = await pendientesInicio(actor);
  const porEnlace: Record<string, number> = {};
  for (const t of tarjetas) {
    const href = PENDIENTE_EN_MENU[t.clave];
    if (!href || !t.cantidad) continue;
    porEnlace[href] = (porEnlace[href] ?? 0) + t.cantidad;
  }
  // Garantías (garantias.md, GS-P11): unidades olvidadas en el almacén de garantía (60 días).
  if (puedeEnAlgunLocal(actor, "garantias.gestionar")) {
    const olvidadas = (await unidadesOlvidadas(actor)).length;
    if (olvidadas > 0) porEnlace["/garantias/almacen"] = olvidadas;
  }
  return porEnlace;
}

export default async function LayoutErp({ children }: { children: ReactNode }) {
  const { actor } = await requerirSesion();
  const orden = ORDEN_MODULOS[actor.rol] ?? [];
  const posicion = (id: string) => (orden.includes(id) ? orden.indexOf(id) : orden.length);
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
  }))
    .filter((g) => g.items.length > 0)
    .sort((a, b) => posicion(a.id) - posicion(b.id));
  const permitidos = new Set(["/", ...grupos.flatMap((g) => g.items.map((i) => i.href))]);
  const accesosCelular = (ACCESOS_CELULAR[actor.rol] ?? [])
    .filter((a) => permitidos.has(a.href.startsWith("/caja") ? "/caja" : a.href))
    .slice(0, 4);
  // No se espera: el menú pinta los números cuando llegan, sin frenar la página.
  const contadores = contadoresMenu(actor).catch(() => ({}));
  const [
    { tiendas, activa },
    avisos,
    avisosWeb,
    reconciliacion,
    aprobacionesRespondidas,
    pedidosWeb,
    bloqueosPin,
    cancelacionDatos,
    guiasPorRevisar,
  ] = await Promise.all([
    tiendaActiva(actor),
    avisosFacturacion(actor),
    avisosTienda(actor),
    avisoReconciliacion(actor),
    avisoAprobacionesPedido(actor),
    avisosPedidosWeb(actor),
    avisoBloqueoPin(actor),
    avisoSolicitudesCancelacion(actor),
    avisoGuiasPorRevisar(actor),
  ]);
  const selector =
    tiendas.length > 1 ? <SelectorTienda tiendas={tiendas} activaId={activa?.id ?? null} /> : null;

  return (
    <div className="flex min-h-dvh flex-col bg-secondary">
      {/* En celular, una sola fila (revisión de diseño 2026-12-18, hallazgo 2). */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b bg-card px-4 py-2 md:static md:px-6 md:py-3">
        <Link href="/" aria-label="Ir al inicio" className="flex items-center">
          <Logo className="h-6 md:h-8" />
        </Link>
        <BuscadorGeneral grupos={grupos} className="hidden max-w-md flex-1 md:block" />
        <div className="flex items-center gap-3 text-sm md:gap-4">
          <EnlacePorRevisar avisos={avisos} />
          <EnlaceGuiasPorRevisar cantidad={guiasPorRevisar} />
          <div className="hidden md:block">{selector}</div>
          <MenuUsuario
            nombre={actor.nombre}
            rol={NOMBRE_ROL[actor.rol]}
            cerrarSesion={cerrarSesion}
          />
          <MenuMovil
            inicio={INICIO}
            grupos={grupos}
            contadores={contadores}
            selectorTienda={selector}
          />
        </div>
        <AvisoColaPausada avisos={avisos} />
        <AvisoPedidosWeb avisos={pedidosWeb} />
        <AvisoEventosTienda avisos={avisosWeb} />
        <AvisoReconciliacionWeb aviso={reconciliacion} />
        <AvisoBloqueoPinCaja aviso={bloqueosPin} />
        <AvisoCancelacionDatos aviso={cancelacionDatos} />
        <AvisoAprobacionesPedidoRespondidas aviso={aprobacionesRespondidas} />
      </header>
      <div className="flex flex-1">
        <aside className="hidden w-60 shrink-0 border-r bg-card p-4 md:block">
          <Menu inicio={INICIO} grupos={grupos} contadores={contadores} />
        </aside>
        <main
          className={
            accesosCelular.length > 0
              ? "min-w-0 flex-1 p-4 pb-20 md:p-6"
              : "min-w-0 flex-1 p-4 md:p-6"
          }
        >
          {children}
        </main>
      </div>
      <BarraInferior accesos={accesosCelular} />
    </div>
  );
}
