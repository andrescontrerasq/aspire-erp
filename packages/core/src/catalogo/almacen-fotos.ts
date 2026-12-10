// Dónde se guardan los archivos de las fotos (docs/modulos/catalogo.md, sección 13.4): una interfaz
// con guardar, leer y borrar por clave, y dos implementaciones: una carpeta (desarrollo y pruebas) y
// Cloudflare R2 (producción, bucket privado `aspire-fotos` con su propia llave). En la base va la
// clave, nunca una URL, y el bucket nunca queda abierto: el ERP y la API leen el archivo y lo sirven.
//
// Cliente de R2: aws4fetch (firma SigV4 sobre `fetch`, sin dependencias). Se descartó
// @aws-sdk/client-s3: decenas de paquetes para tres operaciones.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { z } from "zod";

export interface AlmacenFotos {
  /** Guarda el archivo. Las claves llevan el hash: guardar dos veces la misma clave es inofensivo. */
  guardar(clave: string, bytes: Uint8Array): Promise<void>;
  /** Los bytes del archivo, o `null` si no existe. */
  leer(clave: string): Promise<Uint8Array | null>;
  /** Borra el archivo; si ya no existe, no hace nada. */
  borrar(clave: string): Promise<void>;
}

/** `productos/<uuid>/<uuid o sin-color>/<hash>[-min].jpg`: nada más entra al almacenamiento. */
const FORMATO_CLAVE =
  /^productos\/[0-9a-f-]{36}\/(?:[0-9a-f-]{36}|sin-color)\/[0-9a-f]{64}(?:-min)?\.jpg$/;

export function esClaveDeFoto(clave: string): boolean {
  return FORMATO_CLAVE.test(clave);
}

function exigirClave(clave: string): string {
  // Defensa ante una clave armada a mano: nunca se sale de la carpeta ni del prefijo.
  if (!esClaveDeFoto(clave)) throw new Error("Clave de foto con formato inválido.");
  return clave;
}

// ── Carpeta ─────────────────────────────────────────────────────────────────

export function almacenEnCarpeta(raiz: string): AlmacenFotos {
  const ruta = (clave: string) => path.join(raiz, ...exigirClave(clave).split("/"));
  return {
    async guardar(clave, bytes) {
      const destino = ruta(clave);
      await mkdir(path.dirname(destino), { recursive: true });
      // Se escribe aparte y se renombra: nadie lee un archivo a medias.
      const temporal = `${destino}.${randomBytes(6).toString("hex")}.tmp`;
      await writeFile(temporal, bytes);
      await rename(temporal, destino);
    },
    async leer(clave) {
      try {
        return await readFile(ruta(clave));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async borrar(clave) {
      await rm(ruta(clave), { force: true });
    },
  };
}

// ── Cloudflare R2 ───────────────────────────────────────────────────────────

export interface ConfigR2 {
  cuentaId: string;
  bucket: string;
  llaveId: string;
  llaveSecreta: string;
}

/** `fetch` se recibe para poder probar sin red. */
export function almacenEnR2(config: ConfigR2, hacerFetch: typeof fetch = fetch): AlmacenFotos {
  const cliente = new AwsClient({
    accessKeyId: config.llaveId,
    secretAccessKey: config.llaveSecreta,
    service: "s3",
    region: "auto",
  });
  const base = `https://${config.cuentaId}.r2.cloudflarestorage.com/${config.bucket}`;
  const pedir = async (metodo: string, clave: string, cuerpo?: Uint8Array) => {
    const firmado = await cliente.sign(`${base}/${exigirClave(clave)}`, {
      method: metodo,
      ...(cuerpo
        ? { body: new Uint8Array(cuerpo), headers: { "content-type": "image/jpeg" } }
        : {}),
    });
    return hacerFetch(firmado);
  };
  // El error dice la operación y el estado; nunca la URL firmada ni la llave.
  const fallo = (operacion: string, estado: number) =>
    new Error(`R2 respondió ${String(estado)} al ${operacion} una foto.`);

  return {
    async guardar(clave, bytes) {
      const r = await pedir("PUT", clave, bytes);
      if (!r.ok) throw fallo("guardar", r.status);
    },
    async leer(clave) {
      const r = await pedir("GET", clave);
      if (r.status === 404) return null;
      if (!r.ok) throw fallo("leer", r.status);
      return new Uint8Array(await r.arrayBuffer());
    },
    async borrar(clave) {
      const r = await pedir("DELETE", clave);
      if (!r.ok && r.status !== 404) throw fallo("borrar", r.status);
    },
  };
}

// ── Desde el entorno ────────────────────────────────────────────────────────

const esquemaEntorno = z.discriminatedUnion("FOTOS_ALMACEN", [
  z.object({
    FOTOS_ALMACEN: z.literal("carpeta"),
    FOTOS_CARPETA: z.string().min(1).optional(),
    NODE_ENV: z.string().optional(),
  }),
  z.object({
    FOTOS_ALMACEN: z.literal("r2"),
    R2_CUENTA_ID: z.string().regex(/^[0-9a-f]{32}$/),
    R2_FOTOS_BUCKET: z.string().min(3).default("aspire-fotos"),
    R2_FOTOS_LLAVE_ID: z.string().min(16),
    R2_FOTOS_LLAVE_SECRETA: z.string().min(32),
  }),
]);

/**
 * Lee `FOTOS_ALMACEN` (`carpeta` o `r2`) y lo que cada una necesita. Sin `FOTOS_ALMACEN`, fuera de
 * producción se usa la carpeta `.fotos` de la raíz del repo (las apps corren dos niveles abajo);
 * en producción falta la variable y falla: nunca se guardan fotos en el disco del servidor por
 * olvido. Los mensajes nombran las variables, nunca sus valores.
 */
export function almacenFotosDesdeEntorno(
  env: NodeJS.ProcessEnv = process.env,
  directorio: string = process.cwd(),
): AlmacenFotos {
  // Una variable vacía (como quedan al copiar .env.example) cuenta como no puesta.
  const v = Object.fromEntries(Object.entries(env).filter(([, x]) => x !== undefined && x !== ""));
  const tipo = v.FOTOS_ALMACEN ?? (v.NODE_ENV === "production" ? undefined : "carpeta");
  const r = esquemaEntorno.safeParse({ ...v, FOTOS_ALMACEN: tipo });
  if (!r.success) {
    const variables = [...new Set(r.error.issues.map((i) => String(i.path[0])))];
    throw new Error(
      `Faltan o son inválidas estas variables de las fotos: ${variables.join(", ")}. Mira .env.example.`,
    );
  }
  const datos = r.data;
  if (datos.FOTOS_ALMACEN === "carpeta") {
    if (datos.NODE_ENV === "production") {
      throw new Error("En producción las fotos van en R2: FOTOS_ALMACEN=r2.");
    }
    return almacenEnCarpeta(path.resolve(directorio, datos.FOTOS_CARPETA ?? "../../.fotos"));
  }
  return almacenEnR2({
    cuentaId: datos.R2_CUENTA_ID,
    bucket: datos.R2_FOTOS_BUCKET,
    llaveId: datos.R2_FOTOS_LLAVE_ID,
    llaveSecreta: datos.R2_FOTOS_LLAVE_SECRETA,
  });
}

let almacenGlobal: AlmacenFotos | undefined;

/** El almacenamiento del proceso, leído del entorno la primera vez que se usa. */
export function obtenerAlmacenFotos(): AlmacenFotos {
  almacenGlobal ??= almacenFotosDesdeEntorno();
  return almacenGlobal;
}
