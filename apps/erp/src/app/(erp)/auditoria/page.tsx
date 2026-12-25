import {
  ENTIDADES_AUDITADAS,
  esquemaFiltrosAuditoria,
  listarAuditoria,
  listarUsuariosAuditables,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Filtros } from "@/componentes/filtros";

export const metadata: Metadata = { title: "Auditoría" };

const NOMBRE_ACCION: Record<string, string> = {
  crear: "Creó",
  modificar: "Modificó",
  desactivar: "Desactivó",
  reactivar: "Reactivó",
  aprobar: "Aprobó",
  anular: "Anuló",
  ingresar: "Ingresó",
  salir: "Salió",
  ingreso_fallido: "Ingreso fallido",
  bloquear: "Bloqueo",
  liberar: "Liberó",
  rechazar: "Rechazó",
  cerrar: "Cerró",
  fusionar: "Unió fichas",
  anonimizar: "Anonimizó",
};

const NOMBRE_ENTIDAD: Record<(typeof ENTIDADES_AUDITADAS)[number], string> = {
  usuario: "Usuario",
  sesion: "Sesión",
  empresa: "Empresa",
  local: "Local",
  caja: "Caja",
  serie: "Serie",
  categoria: "Categoría",
  marca: "Marca",
  cupon: "Cupón",
  deporte: "Deporte",
  token_servicio: "Token de la tienda",
  talla: "Talla",
  color: "Color",
  producto: "Producto",
  producto_foto: "Foto de producto",
  sku: "SKU",
  codigo_barras: "Código de barras",
  lista_precio: "Lista de precio",
  precio: "Precio",
  ajuste_inventario: "Ajuste de inventario",
  toma_inventario: "Toma de inventario",
  transferencia: "Transferencia",
  stock_minimo: "Stock mínimo",
  proveedor: "Proveedor",
  politica_liberacion_compra: "Montos de liberación de compras",
  orden_compra: "Orden de compra",
  recepcion: "Recepción de compra",
  factura_proveedor: "Factura de proveedor",
  cliente: "Cliente",
  politica_descuento: "Topes de descuento",
  equipo_caja: "Equipo de caja",
  turno_caja: "Turno de caja",
  movimiento_caja: "Movimiento de caja",
  arqueo: "Arqueo",
  venta: "Venta",
  aprobacion: "Aprobación",
  devolucion: "Devolución",
  comprobante: "Comprobante",
  cola_facturacion: "Envío a SUNAT (cola)",
  guia_remision: "Guía de remisión",
  vehiculo_traslado: "Vehículo de traslado",
  conductor_traslado: "Conductor de traslado",
  outbox: "Eventos a la tienda web",
  reconciliacion_web: "Reconciliación de la web",
  puntos_cuenta: "Cuenta de puntos",
  puntos_parametro: "Parámetros de puntos",
  pedido_personalizacion: "Pedido de personalización",
  personalizacion_tarifa: "Tarifa de personalización",
  trabajador: "Ficha de trabajador",
  horario: "Horario",
  asistencia_excepcion: "Cambio de día de asistencia",
  feriado: "Feriado",
  marca_asistencia: "Marca de asistencia",
  asistencia_extra: "Horas extra",
  comision_esquema: "Esquema de comisión",
  comision_meta: "Meta de comisión",
  comision_ajuste: "Ajuste de comisión",
  comision_cierre: "Cierre de comisiones",
  importacion: "Expediente de importación",
  importacion_dua: "DUA de importación",
  importacion_gasto: "Gasto de importación",
  garantia_caso: "Caso de garantía",
  garantia_unidad: "Unidad en garantía (devolución)",
  numero_serie: "Número de serie",
};

function primero(valor: string | string[] | undefined): string | null {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return v && v.trim() !== "" ? v : null;
}

/** Resumen corto de lo que cambió, para la tabla. El detalle completo va en "Ver". */
function resumenCambio(antes: unknown, despues: unknown): string {
  if (despues && typeof despues === "object") {
    const claves = Object.keys(despues);
    if (antes && typeof antes === "object") {
      const a = antes as Record<string, unknown>;
      const d = despues as Record<string, unknown>;
      const cambiadas = claves.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(d[k]));
      return cambiadas.join(", ");
    }
    return claves.join(", ");
  }
  return "";
}

export default async function PaginaAuditoria({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "auditoria.ver")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltrosAuditoria.parse({
    desde: primero(crudo.desde),
    hasta: primero(crudo.hasta),
    entidad: primero(crudo.entidad),
    usuarioId: primero(crudo.usuarioId),
    pagina: primero(crudo.pagina) ?? 1,
  });
  const [{ filas, hayMas }, usuarios] = await Promise.all([
    listarAuditoria(actor, filtros),
    listarUsuariosAuditables(actor),
  ]);

  const enlacePagina = (pagina: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filtros)) {
      if (k !== "pagina" && v !== null) p.set(k, String(v));
    }
    p.set("pagina", String(pagina));
    return `/auditoria?${p.toString()}`;
  };

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Auditoría</h1>

      <Filtros>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Desde</span>
          <Input type="date" name="desde" defaultValue={filtros.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={filtros.hasta ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Qué</span>
          <Selector name="entidad" defaultValue={filtros.entidad ?? ""} className="w-40">
            <option value="">Todo</option>
            {ENTIDADES_AUDITADAS.map((e) => (
              <option key={e} value={e}>
                {NOMBRE_ENTIDAD[e]}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Quién</span>
          <Selector name="usuarioId" defaultValue={filtros.usuarioId ?? ""} className="w-56">
            <option value="">Todos</option>
            {usuarios.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nombre} ({u.usuario})
              </option>
            ))}
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </Filtros>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Fecha (Lima)</th>
              <th className="px-4 py-3 font-semibold">Quién</th>
              <th className="px-4 py-3 font-semibold">Acción</th>
              <th className="px-4 py-3 font-semibold">Qué</th>
              <th className="px-4 py-3 font-semibold">Cambios</th>
              <th className="px-4 py-3 font-semibold">IP</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr
                key={f.id}
                className="border-b align-top last:border-0"
                data-testid="fila-auditoria"
              >
                <td className="whitespace-nowrap px-4 py-3">{formatoFechaHora(f.fecha)}</td>
                <td className="px-4 py-3">{f.usuario ?? "—"}</td>
                <td className="px-4 py-3">{NOMBRE_ACCION[f.accion] ?? f.accion}</td>
                <td className="px-4 py-3">
                  {NOMBRE_ENTIDAD[f.entidad as keyof typeof NOMBRE_ENTIDAD] ?? f.entidad}
                </td>
                <td className="px-4 py-3">
                  <details>
                    <summary className="cursor-pointer text-aspire-indigo">
                      {resumenCambio(f.antes, f.despues) || "Ver"}
                    </summary>
                    <pre className="mt-2 max-w-md overflow-x-auto whitespace-pre-wrap rounded-md bg-secondary p-3 text-xs">
                      {JSON.stringify({ antes: f.antes, despues: f.despues }, null, 2)}
                    </pre>
                  </details>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{f.ip ?? "—"}</td>
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No hay registros con esos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex gap-3">
        {filtros.pagina > 1 && (
          <Link
            href={enlacePagina(filtros.pagina - 1)}
            className={variantesBoton({ variant: "outline" })}
          >
            ← Más recientes
          </Link>
        )}
        {hayMas && (
          <Link
            href={enlacePagina(filtros.pagina + 1)}
            className={variantesBoton({ variant: "outline" })}
          >
            Más antiguos →
          </Link>
        )}
      </div>
    </div>
  );
}
