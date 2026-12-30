import { describe, expect, it } from "vitest";
import {
  ACCIONES,
  ROLES,
  ROLES_CON_LOCAL,
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Accion,
  type Actor,
  type Rol,
} from ".";

// Matriz aprobada en docs/modulos/acceso.md, sección 4 (roles `compras` y `gerente` y
// `compras.liberar`: docs/modulos/compras.md, sección 9, 2026-11-12; rol `ventas_online` y acciones `pedidos.*`:
// docs/modulos/pedidos-mensaje.md, sección 10, 2026-11-28). Esta tabla ES la especificación:
// si la matriz cambia, cambia primero el documento y luego esta prueba.
// "todos" = cualquier local · "local" = solo sus locales · "no" = nunca.
type Alcance = "todos" | "local" | "no";
type Fila = [
  admin: Alcance,
  operaciones: Alcance,
  encargada: Alcance,
  vendedora: Alcance,
  contador: Alcance,
  compras: Alcance,
  gerente: Alcance,
  ventas_online: Alcance,
];

const MATRIZ: Record<Accion, Fila> = {
  // Acceso
  "usuarios.ver": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "usuarios.gestionar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "maestros.gestionar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "auditoria.ver": ["todos", "no", "no", "no", "todos", "no", "no", "no"],
  // Catálogo
  "catalogo.ver": ["todos", "todos", "todos", "todos", "no", "todos", "todos", "todos"],
  "catalogo.gestionar": ["todos", "todos", "no", "no", "no", "no", "no", "no"],
  "etiquetas.imprimir": ["todos", "todos", "local", "no", "no", "todos", "no", "no"],
  "precios.gestionar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "costos.ver": ["todos", "todos", "no", "no", "no", "todos", "todos", "no"],
  // Clientes
  "clientes.gestionar": ["todos", "no", "local", "local", "no", "no", "no", "todos"],
  "clientes.ver": ["todos", "no", "todos", "no", "no", "no", "todos", "todos"],
  "clientes.ver_contacto": ["todos", "no", "todos", "no", "no", "no", "no", "todos"],
  "clientes.editar": ["todos", "no", "todos", "no", "no", "no", "no", "todos"],
  "clientes.asignar_lista": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "clientes.exportar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // «Mis compras» (mis-compras.md, regla 9, aprobada el 2026-12-13): solo admin quita el vínculo.
  "clientes.quitar_vinculo_web": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Fusión de fichas (clientes.md, F1 y FU-P1; aprobada el 2026-12-16): solo admin.
  "clientes.fusionar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Derecho de cancelación (clientes.md, C1 y CA-P1; aprobada el 2026-12-16): solo admin (CA-02).
  "clientes.cancelar_datos": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // CRM (crm.md, sección 5; aprobada por Andrés el 2026-12-15).
  "crm.ver": ["todos", "no", "local", "no", "no", "no", "todos", "todos"],
  "crm.ver_margen": ["todos", "no", "no", "no", "no", "no", "todos", "no"],
  "crm.contactar": ["todos", "no", "local", "no", "no", "no", "no", "todos"],
  "crm.parametros": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "crm.ver_en_caja": ["todos", "no", "local", "local", "no", "no", "no", "no"],
  // Seguimiento y campañas (crm.md, sección 13.9; aprobada el 2026-12-16).
  "crm.tareas": ["todos", "no", "local", "local", "no", "no", "no", "todos"],
  "crm.tareas_asignar": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "crm.recordatorios": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "crm.campanas": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Puntos (puntos.md, sección 3; aprobada por Andrés el 2026-12-15).
  "puntos.ver": ["todos", "no", "local", "local", "no", "no", "todos", "todos"],
  "puntos.inscribir": ["todos", "no", "local", "local", "no", "no", "no", "todos"],
  "puntos.canjear": ["todos", "no", "local", "local", "no", "no", "no", "todos"],
  "puntos.ajustar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "puntos.parametros": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "puntos.reportes": ["todos", "no", "no", "no", "todos", "no", "todos", "no"],
  // Proveedores
  "proveedores.gestionar": ["todos", "todos", "no", "no", "no", "todos", "no", "no"],
  // Inventario
  "stock.ver": ["todos", "todos", "todos", "todos", "no", "todos", "todos", "todos"],
  "inventario.contar": ["todos", "todos", "local", "local", "no", "no", "no", "no"],
  "inventario.ajustar": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "inventario.aprobar_ajuste": ["todos", "todos", "no", "no", "no", "no", "no", "no"],
  "transferencias.gestionar": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "transferencias.recibir": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  // Stock mínimo (inventario.md, sección 16.4)
  "stock_minimo.gestionar": ["todos", "todos", "no", "no", "no", "no", "no", "no"],
  // Compras
  "compras.gestionar": ["todos", "todos", "no", "no", "no", "todos", "no", "no"],
  "compras.liberar": ["todos", "todos", "no", "no", "no", "no", "todos", "no"],
  "compras.recibir": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "compras.ver_documentos": ["todos", "todos", "no", "no", "todos", "todos", "todos", "no"],
  // Caja y POS
  "caja.abrir_cerrar": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "caja.movimientos": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "ventas.vender": ["todos", "no", "local", "local", "no", "no", "no", "no"],
  "ventas.aprobar": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "ventas.aprobar_bajo_costo": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "ventas.devolver": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  // Comprobantes
  "comprobantes.ver": ["todos", "no", "local", "local", "todos", "no", "no", "no"],
  "comprobantes.reintentar": ["todos", "no", "no", "no", "todos", "no", "no", "no"],
  "comprobantes.reanudar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Guías de remisión (facturacion.md, 13.11)
  "guias.ver": ["todos", "todos", "local", "no", "todos", "no", "no", "no"],
  "guias.emitir": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "guias.registrar_sunat": ["todos", "todos", "no", "no", "todos", "no", "no", "no"],
  "guias.ver_conductor": ["todos", "todos", "local", "no", "todos", "no", "no", "no"],
  // Tienda virtual
  "tienda.eventos": ["todos", "todos", "no", "no", "no", "no", "no", "no"],
  // Cupones (cupones.md, sección 5)
  "cupones.gestionar": ["todos", "no", "no", "no", "no", "no", "todos", "no"],
  "envios.gestionar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Personalización con adelanto (personalizacion.md, sección 9; aprobada el 2026-12-17).
  "personalizacion.registrar": ["todos", "no", "local", "local", "no", "no", "no", "no"],
  "personalizacion.gestionar": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "personalizacion.cancelar": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "personalizacion.tarifas": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Personal y asistencia (trabajador.md, sección 9; aprobada el 2026-12-17).
  "personal.fichas": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "personal.datos_personales": ["todos", "no", "no", "no", "todos", "no", "no", "no"],
  "personal.horarios": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "personal.corregir": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "personal.asistencia": ["todos", "no", "local", "no", "todos", "no", "todos", "no"],
  "personal.analisis": ["todos", "no", "no", "no", "no", "no", "todos", "no"],
  "comisiones.esquema": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "comisiones.metas": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "comisiones.ver": ["todos", "no", "local", "no", "todos", "no", "todos", "no"],
  "comisiones.cerrar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Impuestos del mes y límite del RER (contabilidad.md §12; aprobada el 2026-12-30)
  "impuestos.ver": ["todos", "no", "no", "no", "todos", "no", "todos", "no"],
  "impuestos.registros": ["todos", "no", "no", "no", "todos", "no", "no", "no"],
  "dinero.ver": ["todos", "no", "no", "no", "todos", "no", "todos", "no"],
  "dinero.registrar": ["todos", "no", "no", "no", "todos", "no", "no", "no"],
  "dinero.cuentas": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Importaciones (importaciones.md, sección 11; aprobada el 2026-12-19)
  "importaciones.gestionar": ["todos", "todos", "no", "no", "no", "todos", "no", "no"],
  "importaciones.liquidar": ["todos", "no", "no", "no", "no", "no", "todos", "no"],
  // Número de serie y garantía (garantias.md, sección 11; aprobada el 2026-12-19)
  "series.consultar": ["todos", "todos", "todos", "todos", "no", "no", "no", "todos"],
  "series.activar": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "garantias.ver": ["todos", "todos", "local", "local", "no", "todos", "no", "todos"],
  "garantias.recibir": ["todos", "no", "local", "local", "no", "no", "no", "todos"],
  "garantias.gestionar": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "garantias.resolver": ["todos", "no", "local", "no", "no", "no", "no", "no"],
  "garantias.excepcion": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "garantias.plazos": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  "garantias.analisis": ["todos", "todos", "no", "no", "no", "no", "todos", "no"],
  // Pedidos por mensaje
  "pedidos.crear": ["todos", "todos", "local", "no", "no", "no", "no", "todos"],
  "pedidos.ver": ["todos", "todos", "local", "local", "no", "no", "todos", "todos"],
  "pedidos.confirmar_pago": ["todos", "no", "no", "no", "no", "no", "todos", "no"],
  "pedidos.despachar": ["todos", "todos", "no", "no", "no", "no", "no", "no"],
  "pedidos.despachar_tienda": ["todos", "no", "local", "local", "no", "no", "no", "no"],
  "pedidos.entregar_recojo": ["todos", "no", "local", "local", "no", "no", "no", "no"],
  "pedidos.cancelar": ["todos", "todos", "local", "no", "no", "no", "no", "no"],
  "pedidos.cancelar_pagado": ["todos", "no", "no", "no", "no", "no", "todos", "no"],
  // Pago web (pago-web.md, sección 6)
  "pagos_web.resolver": ["todos", "no", "no", "no", "no", "no", "no", "no"],
  // Reportes
  "reportes.ventas": ["todos", "todos", "local", "no", "todos", "no", "todos", "no"],
  "reportes.margen": ["todos", "todos", "no", "no", "no", "no", "todos", "no"],
  "reportes.stock": ["todos", "todos", "local", "no", "no", "todos", "todos", "no"],
};

const TIENDA_1 = "local-tienda-1";
const TIENDA_2 = "local-tienda-2";
const AHORA = new Date("2026-11-11T15:00:00Z"); // 10:00 en Lima

function actor(rol: Rol, cambios: Partial<Actor> = {}): Actor {
  const conLocal = rol === "encargada" || rol === "vendedora";
  return {
    id: `usuario-${rol}`,
    rol,
    locales: conLocal ? [TIENDA_1] : [],
    activo: true,
    vigenteHasta: null,
    ...cambios,
  };
}

function permitido(...args: Parameters<typeof autorizar>): boolean {
  try {
    autorizar(...args);
    return true;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return false;
    throw error;
  }
}

/** Contexto mínimo para acciones con separación de funciones: lo creó otra persona. */
const creadoPorOtro = { creadoPor: "otro-usuario" };

describe("matriz de permisos", () => {
  it("cubre exactamente las acciones y los roles definidos", () => {
    expect([...ACCIONES].sort()).toEqual(Object.keys(MATRIZ).sort());
    expect([...ROLES]).toEqual([
      "admin",
      "operaciones",
      "encargada",
      "vendedora",
      "contador",
      "compras",
      "gerente",
      "ventas_online",
    ]);
  });

  for (const accion of ACCIONES) {
    ROLES.forEach((rol, i) => {
      const alcance = MATRIZ[accion][i];
      const a = actor(rol);

      it(`${rol} · ${accion} → ${alcance}`, () => {
        const enPropio = permitido(a, accion, {
          localId: TIENDA_1,
          ahora: AHORA,
          ...creadoPorOtro,
        });
        const enAjeno = permitido(a, accion, { localId: TIENDA_2, ahora: AHORA, ...creadoPorOtro });
        const sinLocal = permitido(a, accion, { ahora: AHORA, ...creadoPorOtro });

        expect({ enPropio, enAjeno, sinLocal }).toEqual({
          enPropio: alcance !== "no",
          enAjeno: alcance === "todos",
          sinLocal: alcance === "todos",
        });
      });
    });
  }
});

function motivo(...args: Parameters<typeof autorizar>): string | undefined {
  try {
    autorizar(...args);
    return undefined;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return error.motivo;
    throw error;
  }
}

describe("autorizar · motivos de rechazo", () => {
  it("rechaza por rol con código NO_AUTORIZADO y la acción en el error", () => {
    let capturado: unknown;
    try {
      autorizar(actor("vendedora"), "usuarios.gestionar", { ahora: AHORA });
    } catch (error) {
      capturado = error;
    }
    expect(capturado).toBeInstanceOf(ErrorNoAutorizado);
    const error = capturado as ErrorNoAutorizado;
    expect(error.codigo).toBe("NO_AUTORIZADO");
    expect(error.accion).toBe("usuarios.gestionar");
    expect(error.motivo).toBe("rol");
  });

  it("rechaza por local cuando la encargada actúa en otra tienda", () => {
    expect(
      motivo(actor("encargada"), "caja.abrir_cerrar", { localId: TIENDA_2, ahora: AHORA }),
    ).toBe("local");
  });

  it("rechaza al usuario desactivado aunque sea admin", () => {
    expect(motivo(actor("admin", { activo: false }), "catalogo.ver", { ahora: AHORA })).toBe(
      "inactivo",
    );
  });

  it("rechaza al usuario con la vigencia vencida", () => {
    const a = actor("vendedora", { vigenteHasta: "2026-11-10" });
    expect(motivo(a, "ventas.vender", { localId: TIENDA_1, ahora: AHORA })).toBe("vencido");
  });

  it("una encargada sin locales asignados no puede actuar en ninguno", () => {
    const a = actor("encargada", { locales: [] });
    expect(motivo(a, "caja.abrir_cerrar", { localId: TIENDA_1, ahora: AHORA })).toBe("local");
  });

  it("una vendedora asignada a las dos tiendas vende en ambas", () => {
    const a = actor("vendedora", { locales: [TIENDA_1, TIENDA_2] });
    expect(permitido(a, "ventas.vender", { localId: TIENDA_1, ahora: AHORA })).toBe(true);
    expect(permitido(a, "ventas.vender", { localId: TIENDA_2, ahora: AHORA })).toBe(true);
  });

  it("una vendedora ve el stock de otra tienda, pero no vende ni cuenta en ella", () => {
    const a = actor("vendedora");
    expect(permitido(a, "stock.ver", { localId: TIENDA_2, ahora: AHORA })).toBe(true);
    expect(motivo(a, "ventas.vender", { localId: TIENDA_2, ahora: AHORA })).toBe("local");
    expect(motivo(a, "inventario.contar", { localId: TIENDA_2, ahora: AHORA })).toBe("local");
  });
});

describe("separación de funciones", () => {
  const ACCIONES_CON_SEPARACION: Accion[] = [
    "inventario.aprobar_ajuste",
    "transferencias.recibir",
    "compras.liberar",
    "pedidos.confirmar_pago",
    "importaciones.liquidar",
  ];

  for (const accion of ACCIONES_CON_SEPARACION) {
    it(`${accion}: quien creó el documento no puede aprobarlo o recibirlo, aunque sea admin`, () => {
      const admin = actor("admin");
      expect(() =>
        autorizar(admin, accion, { localId: TIENDA_1, ahora: AHORA, creadoPor: admin.id }),
      ).toThrow(expect.objectContaining({ motivo: "separacion_funciones" }));
    });

    it(`${accion}: exige saber quién creó el documento`, () => {
      // Olvidar el creador es un error de programación, no una falta de permiso.
      expect(() => autorizar(actor("admin"), accion, { localId: TIENDA_1, ahora: AHORA })).toThrow(
        /creadoPor/,
      );
    });
  }

  it("el resto de acciones no exige creador", () => {
    expect(permitido(actor("admin"), "inventario.ajustar", { ahora: AHORA })).toBe(true);
  });
});

describe("roles compras y gerente", () => {
  it("compras y gerente ven todos los locales sin tener locales asignados", () => {
    expect(ROLES_CON_LOCAL).toEqual(["encargada", "vendedora"]);
    expect(localesPermitidos(actor("compras"), "compras.gestionar")).toBe("todos");
    expect(localesPermitidos(actor("gerente"), "reportes.ventas")).toBe("todos");
  });

  it("compras crea compras y ve costos, pero no las libera ni las recibe contra una orden", () => {
    const a = actor("compras");
    expect(permitido(a, "compras.gestionar", { ahora: AHORA })).toBe(true);
    expect(permitido(a, "costos.ver", { ahora: AHORA })).toBe(true);
    expect(motivo(a, "compras.liberar", { ahora: AHORA, ...creadoPorOtro })).toBe("rol");
    expect(motivo(a, "compras.recibir", { localId: TIENDA_1, ahora: AHORA })).toBe("rol");
  });

  it("compras no vende, no maneja caja, no cambia precios ni toca inventario", () => {
    const a = actor("compras");
    const prohibidas: Accion[] = [
      "ventas.vender",
      "caja.abrir_cerrar",
      "precios.gestionar",
      "catalogo.gestionar",
      "inventario.ajustar",
      "transferencias.gestionar",
      "usuarios.gestionar",
    ];
    for (const accion of prohibidas) {
      expect(motivo(a, accion, { localId: TIENDA_1, ahora: AHORA }), accion).toBe("rol");
    }
  });

  it("gerente libera compras de otros y consulta, pero no registra compras ni administra", () => {
    const a = actor("gerente");
    expect(permitido(a, "compras.liberar", { ahora: AHORA, ...creadoPorOtro })).toBe(true);
    expect(permitido(a, "reportes.margen", { ahora: AHORA })).toBe(true);
    const prohibidas: Accion[] = [
      "compras.gestionar",
      "proveedores.gestionar",
      "usuarios.gestionar",
      "maestros.gestionar",
      "precios.gestionar",
      "auditoria.ver",
      "ventas.vender",
    ];
    for (const accion of prohibidas) {
      expect(motivo(a, accion, { localId: TIENDA_1, ahora: AHORA }), accion).toBe("rol");
    }
  });

  it("operaciones ahora libera compras (antes solo aprobaba admin), nunca las suyas", () => {
    const a = actor("operaciones");
    expect(permitido(a, "compras.liberar", { ahora: AHORA, ...creadoPorOtro })).toBe(true);
    expect(motivo(a, "compras.liberar", { ahora: AHORA, creadoPor: a.id })).toBe(
      "separacion_funciones",
    );
  });

  it("gerente tampoco libera una compra que él mismo creó", () => {
    const a = actor("gerente");
    expect(motivo(a, "compras.liberar", { ahora: AHORA, creadoPor: a.id })).toBe(
      "separacion_funciones",
    );
  });
});

describe("rol ventas_online (la vendedora online)", () => {
  it("ve todos los locales sin tener locales asignados", () => {
    expect(ROLES_CON_LOCAL).toEqual(["encargada", "vendedora"]);
    expect(localesPermitidos(actor("ventas_online"), "pedidos.crear")).toBe("todos");
    expect(localesPermitidos(actor("ventas_online"), "stock.ver")).toBe("todos");
  });

  it("arma y ve pedidos por mensaje, consulta catálogo y stock y atiende clientes", () => {
    const a = actor("ventas_online");
    const permitidas: Accion[] = [
      "pedidos.crear",
      "pedidos.ver",
      "catalogo.ver",
      "stock.ver",
      "clientes.gestionar",
      "clientes.ver",
      "clientes.ver_contacto",
      "clientes.editar",
    ];
    for (const accion of permitidas) {
      expect(permitido(a, accion, { ahora: AHORA }), accion).toBe(true);
    }
  });

  it("no cambia precios, no ve costos, no vende en caja, no ajusta inventario ni administra", () => {
    const a = actor("ventas_online");
    const prohibidas: Accion[] = [
      "precios.gestionar",
      "clientes.asignar_lista",
      "clientes.exportar",
      "clientes.quitar_vinculo_web",
      "clientes.fusionar",
      "clientes.cancelar_datos",
      "costos.ver",
      "catalogo.gestionar",
      "ventas.vender",
      "ventas.aprobar",
      "ventas.aprobar_bajo_costo",
      "ventas.devolver",
      "cupones.gestionar",
      "envios.gestionar",
      "caja.abrir_cerrar",
      "inventario.ajustar",
      "transferencias.gestionar",
      "compras.gestionar",
      "comprobantes.ver",
      "reportes.ventas",
      "reportes.margen",
      "usuarios.gestionar",
      "maestros.gestionar",
    ];
    for (const accion of prohibidas) {
      expect(motivo(a, accion, { localId: TIENDA_1, ahora: AHORA }), accion).toBe("rol");
    }
  });

  it("no confirma pagos, no despacha ni entrega recojos", () => {
    const a = actor("ventas_online");
    for (const accion of [
      "pedidos.confirmar_pago",
      "pedidos.despachar",
      "pedidos.despachar_tienda",
      "pedidos.entregar_recojo",
      "pedidos.cancelar",
      "pedidos.cancelar_pagado",
    ] as const) {
      expect(motivo(a, accion, { localId: TIENDA_1, ahora: AHORA, ...creadoPorOtro }), accion).toBe(
        "rol",
      );
    }
  });
});

describe("clientes: datos personales (Ley 29733; clientes.md, sección 5)", () => {
  // Revisión manual del 2026-12-09 (roadmap maestro, entrega 1.2). Quien edita la ficha escribe
  // teléfono, correo y dirección, y el formulario se los muestra: no puede editar sin poder verlos.
  // Si un rol futuro (`comercial`) recibe `clientes.editar`, esta prueba exige darle también los
  // permisos de lectura, o separar la edición del contacto.
  it("quien edita la ficha también la ve con su contacto, en el mismo alcance", () => {
    for (const [i, rol] of ROLES.entries()) {
      const editar = MATRIZ["clientes.editar"][i];
      if (editar === "no") continue;
      expect(MATRIZ["clientes.ver"][i], `${rol}: clientes.ver`).toBe(editar);
      expect(MATRIZ["clientes.ver_contacto"][i], `${rol}: clientes.ver_contacto`).toBe(editar);
    }
  });

  it("contactar desde el CRM exige ver el contacto (crm.md, sección 5)", () => {
    for (const [i, rol] of ROLES.entries()) {
      if (MATRIZ["crm.contactar"][i] === "no") continue;
      expect(MATRIZ["clientes.ver_contacto"][i], rol).not.toBe("no");
      expect(MATRIZ["crm.ver"][i], rol).not.toBe("no");
    }
  });

  it("ver el contacto exige ver la ficha", () => {
    for (const [i, rol] of ROLES.entries()) {
      if (MATRIZ["clientes.ver_contacto"][i] === "no") continue;
      expect(MATRIZ["clientes.ver"][i], rol).not.toBe("no");
    }
  });
});

describe("pedidos por mensaje: quién confirma el pago", () => {
  it("confirman admin y gerente, pero nunca el pedido que ellos mismos crearon", () => {
    for (const rol of ["admin", "gerente"] as const) {
      const a = actor(rol);
      expect(permitido(a, "pedidos.confirmar_pago", { ahora: AHORA, ...creadoPorOtro }), rol).toBe(
        true,
      );
      expect(motivo(a, "pedidos.confirmar_pago", { ahora: AHORA, creadoPor: a.id }), rol).toBe(
        "separacion_funciones",
      );
    }
  });

  it("no confirman operaciones, encargada, vendedora, contador ni compras", () => {
    for (const rol of ["operaciones", "encargada", "vendedora", "contador", "compras"] as const) {
      expect(
        motivo(actor(rol), "pedidos.confirmar_pago", {
          localId: TIENDA_1,
          ahora: AHORA,
          ...creadoPorOtro,
        }),
        rol,
      ).toBe("rol");
    }
  });

  it("la vendedora de tienda entrega recojos solo en su local", () => {
    const a = actor("vendedora");
    expect(permitido(a, "pedidos.entregar_recojo", { localId: TIENDA_1, ahora: AHORA })).toBe(true);
    expect(motivo(a, "pedidos.entregar_recojo", { localId: TIENDA_2, ahora: AHORA })).toBe("local");
    expect(motivo(a, "pedidos.crear", { localId: TIENDA_1, ahora: AHORA })).toBe("rol");
  });
});

describe("importaciones (importaciones.md, sección 11)", () => {
  it("liquidan admin y gerente, nunca el expediente que crearon (IM-36, IM-P12)", () => {
    for (const rol of ["admin", "gerente"] as const) {
      const a = actor(rol);
      expect(permitido(a, "importaciones.liquidar", { ahora: AHORA, ...creadoPorOtro }), rol).toBe(
        true,
      );
      expect(motivo(a, "importaciones.liquidar", { ahora: AHORA, creadoPor: a.id }), rol).toBe(
        "separacion_funciones",
      );
    }
  });

  it("IM-38: el contador ve la DUA y los gastos, no el costo por SKU ni la liquidación", () => {
    const a = actor("contador");
    expect(permitido(a, "compras.ver_documentos", { ahora: AHORA })).toBe(true);
    expect(motivo(a, "costos.ver", { ahora: AHORA })).toBe("rol");
    expect(motivo(a, "importaciones.liquidar", { ahora: AHORA, ...creadoPorOtro })).toBe("rol");
    expect(motivo(a, "importaciones.gestionar", { ahora: AHORA })).toBe("rol");
  });

  it("IM-39: la encargada recibe en su local, sin ver costos ni gestionar el expediente", () => {
    const a = actor("encargada");
    expect(permitido(a, "compras.recibir", { localId: TIENDA_1, ahora: AHORA })).toBe(true);
    expect(motivo(a, "compras.recibir", { localId: TIENDA_2, ahora: AHORA })).toBe("local");
    expect(motivo(a, "costos.ver", { localId: TIENDA_1, ahora: AHORA })).toBe("rol");
    expect(motivo(a, "compras.ver_documentos", { localId: TIENDA_1, ahora: AHORA })).toBe("rol");
    expect(motivo(a, "importaciones.gestionar", { localId: TIENDA_1, ahora: AHORA })).toBe("rol");
  });
});

describe("garantías (garantias.md, sección 11)", () => {
  it("GS-40: la vendedora recibe el caso pero no lo resuelve; operaciones no recibe", () => {
    const vendedora = actor("vendedora");
    expect(permitido(vendedora, "garantias.recibir", { localId: TIENDA_1, ahora: AHORA })).toBe(
      true,
    );
    expect(motivo(vendedora, "garantias.resolver", { localId: TIENDA_1, ahora: AHORA })).toBe(
      "rol",
    );
    const operaciones = actor("operaciones");
    expect(permitido(operaciones, "garantias.gestionar", { localId: TIENDA_1, ahora: AHORA })).toBe(
      true,
    );
    expect(motivo(operaciones, "garantias.recibir", { localId: TIENDA_1, ahora: AHORA })).toBe(
      "rol",
    );
  });

  it("la encargada resuelve solo en su tienda; la excepción y los plazos son del admin", () => {
    const encargada = actor("encargada");
    expect(permitido(encargada, "garantias.resolver", { localId: TIENDA_1, ahora: AHORA })).toBe(
      true,
    );
    expect(motivo(encargada, "garantias.resolver", { localId: TIENDA_2, ahora: AHORA })).toBe(
      "local",
    );
    expect(motivo(encargada, "garantias.excepcion", { localId: TIENDA_1, ahora: AHORA })).toBe(
      "rol",
    );
    expect(permitido(actor("admin"), "garantias.excepcion", { ahora: AHORA })).toBe(true);
    expect(motivo(actor("contador"), "garantias.ver", { ahora: AHORA })).toBe("rol");
  });
});

describe("pedido web que sale de una tienda (pago-web.md, DW-02, sección 6)", () => {
  it("lo despachan la encargada y la vendedora de esa tienda, y el admin", () => {
    for (const rol of ["encargada", "vendedora"] as const) {
      const a = actor(rol);
      expect(
        permitido(a, "pedidos.despachar_tienda", { localId: TIENDA_1, ahora: AHORA }),
        rol,
      ).toBe(true);
      expect(motivo(a, "pedidos.despachar_tienda", { localId: TIENDA_2, ahora: AHORA }), rol).toBe(
        "local",
      );
    }
    expect(
      permitido(actor("admin"), "pedidos.despachar_tienda", { localId: TIENDA_2, ahora: AHORA }),
    ).toBe(true);
  });

  it("operaciones despacha el central, no una tienda; la encargada, al revés", () => {
    expect(
      motivo(actor("operaciones"), "pedidos.despachar_tienda", { localId: TIENDA_1, ahora: AHORA }),
    ).toBe("rol");
    expect(permitido(actor("operaciones"), "pedidos.despachar", { ahora: AHORA })).toBe(true);
    expect(motivo(actor("encargada"), "pedidos.despachar", { ahora: AHORA })).toBe("rol");
  });

  it("DW-12: contador, compras, gerente y ventas_online no despachan", () => {
    for (const rol of ["contador", "compras", "gerente", "ventas_online"] as const) {
      for (const accion of ["pedidos.despachar", "pedidos.despachar_tienda"] as const) {
        expect(motivo(actor(rol), accion, { localId: TIENDA_1, ahora: AHORA }), rol).toBe("rol");
      }
    }
  });
});

describe("localesPermitidos (para filtrar listados)", () => {
  it("devuelve 'todos' cuando el rol tiene alcance total", () => {
    expect(localesPermitidos(actor("operaciones"), "reportes.stock")).toBe("todos");
    expect(localesPermitidos(actor("vendedora"), "stock.ver")).toBe("todos");
  });

  it("devuelve los locales asignados cuando el alcance es por local", () => {
    const a = actor("encargada", { locales: [TIENDA_1, TIENDA_2] });
    expect(localesPermitidos(a, "reportes.ventas")).toEqual([TIENDA_1, TIENDA_2]);
  });

  it("devuelve una lista vacía cuando el rol no tiene la acción", () => {
    expect(localesPermitidos(actor("contador"), "stock.ver")).toEqual([]);
  });

  it("devuelve una lista vacía a un usuario desactivado", () => {
    expect(localesPermitidos(actor("admin", { activo: false }), "catalogo.ver")).toEqual([]);
  });
});

describe("puedeEnAlgunLocal (menús y botones)", () => {
  it("es verdadero con alcance total o con algún local, falso sin permiso", () => {
    expect(puedeEnAlgunLocal(actor("admin"), "usuarios.gestionar", AHORA)).toBe(true);
    expect(puedeEnAlgunLocal(actor("encargada"), "usuarios.ver", AHORA)).toBe(true);
    expect(puedeEnAlgunLocal(actor("encargada", { locales: [] }), "usuarios.ver", AHORA)).toBe(
      false,
    );
    expect(puedeEnAlgunLocal(actor("vendedora"), "usuarios.ver", AHORA)).toBe(false);
  });
});
