import { describe, expect, it } from "vitest";
import {
  ACCIONES,
  ROLES,
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Accion,
  type Actor,
  type Rol,
} from ".";

// Matriz aprobada en docs/modulos/acceso.md, sección 4. Esta tabla ES la especificación:
// si la matriz cambia, cambia primero el documento y luego esta prueba.
// "todos" = cualquier local · "local" = solo sus locales · "no" = nunca.
type Alcance = "todos" | "local" | "no";
type Fila = [
  admin: Alcance,
  operaciones: Alcance,
  encargada: Alcance,
  vendedora: Alcance,
  contador: Alcance,
];

const MATRIZ: Record<Accion, Fila> = {
  // Acceso
  "usuarios.ver": ["todos", "no", "local", "no", "no"],
  "usuarios.gestionar": ["todos", "no", "no", "no", "no"],
  "maestros.gestionar": ["todos", "no", "no", "no", "no"],
  "auditoria.ver": ["todos", "no", "no", "no", "todos"],
  // Catálogo
  "catalogo.ver": ["todos", "todos", "todos", "todos", "no"],
  "catalogo.gestionar": ["todos", "todos", "no", "no", "no"],
  "etiquetas.imprimir": ["todos", "todos", "local", "no", "no"],
  "precios.gestionar": ["todos", "no", "no", "no", "no"],
  "costos.ver": ["todos", "todos", "no", "no", "no"],
  // Clientes
  "clientes.gestionar": ["todos", "no", "local", "local", "no"],
  "clientes.asignar_lista": ["todos", "no", "no", "no", "no"],
  "clientes.exportar": ["todos", "no", "no", "no", "no"],
  // Proveedores
  "proveedores.gestionar": ["todos", "todos", "no", "no", "no"],
  // Inventario
  "stock.ver": ["todos", "todos", "todos", "todos", "no"],
  "inventario.contar": ["todos", "todos", "local", "local", "no"],
  "inventario.ajustar": ["todos", "todos", "local", "no", "no"],
  "inventario.aprobar_ajuste": ["todos", "todos", "no", "no", "no"],
  "transferencias.gestionar": ["todos", "todos", "local", "no", "no"],
  "transferencias.recibir": ["todos", "todos", "local", "no", "no"],
  // Compras
  "compras.gestionar": ["todos", "todos", "no", "no", "no"],
  "compras.aprobar": ["todos", "no", "no", "no", "no"],
  "compras.recibir": ["todos", "todos", "local", "no", "no"],
  "compras.ver_documentos": ["todos", "todos", "no", "no", "todos"],
  // Caja y POS
  "caja.abrir_cerrar": ["todos", "no", "local", "no", "no"],
  "caja.movimientos": ["todos", "no", "local", "no", "no"],
  "ventas.vender": ["todos", "no", "local", "local", "no"],
  "ventas.aprobar": ["todos", "no", "local", "no", "no"],
  "ventas.aprobar_bajo_costo": ["todos", "no", "no", "no", "no"],
  "ventas.devolver": ["todos", "no", "local", "no", "no"],
  // Comprobantes
  "comprobantes.ver": ["todos", "no", "local", "local", "todos"],
  "comprobantes.reintentar": ["todos", "no", "no", "no", "todos"],
  // Reportes
  "reportes.ventas": ["todos", "todos", "local", "no", "todos"],
  "reportes.margen": ["todos", "todos", "no", "no", "no"],
  "reportes.stock": ["todos", "todos", "local", "no", "no"],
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
    expect([...ROLES]).toEqual(["admin", "operaciones", "encargada", "vendedora", "contador"]);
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

describe("autorizar · motivos de rechazo", () => {
  function motivo(...args: Parameters<typeof autorizar>): string | undefined {
    try {
      autorizar(...args);
      return undefined;
    } catch (error) {
      if (error instanceof ErrorNoAutorizado) return error.motivo;
      throw error;
    }
  }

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
    "compras.aprobar",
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
