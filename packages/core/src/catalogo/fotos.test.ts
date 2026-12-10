// Fotos de producto: reglas puras (docs/modulos/catalogo.md, sección 13.3; casos 1 a 14 de 13.10).
// Las imágenes se generan en la propia prueba con sharp.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { claveFoto, detectarFormato, FotoInvalida, LIMITES_FOTO, procesarFoto } from "./fotos";

const P = "0190a5c4-0000-7000-8000-000000000001";
const C = "0190a5c4-0000-7000-8000-000000000002";

async function jpg(
  ancho: number,
  alto: number,
  opciones: { ruido?: boolean; calidad?: number } = {},
): Promise<Buffer> {
  return sharp({
    create: {
      width: ancho,
      height: alto,
      channels: 3,
      background: "#3366cc",
      ...(opciones.ruido ? { noise: { type: "gaussian", mean: 128, sigma: 30 } } : {}),
    },
  })
    .jpeg({ quality: opciones.calidad ?? 80 })
    .toBuffer();
}

async function png(ancho: number, alto: number, transparente = false): Promise<Buffer> {
  return sharp({
    create: {
      width: ancho,
      height: alto,
      channels: transparente ? 4 : 3,
      background: transparente ? { r: 0, g: 0, b: 0, alpha: 0 } : "#cc3333",
    },
  })
    .png()
    .toBuffer();
}

/**
 * Lleva un JPG a un tamaño exacto con segmentos de comentario (COM) después del SOI: sigue siendo
 * una foto válida y el contenido no cambia.
 */
function rellenarJpg(foto: Buffer, total: number): Buffer {
  let falta = total - foto.length;
  if (falta < 0) throw new Error("La foto ya es más grande que el total pedido.");
  const segmentos: Buffer[] = [];
  while (falta > 0) {
    // Un segmento ocupa 4 bytes de cabecera (FF FE + largo) y hasta 65 533 de datos.
    let datos = Math.min(65_533, falta - 4);
    // Si el resto no alcanza para otro segmento, este se achica para dejar sitio.
    if (falta - (datos + 4) > 0 && falta - (datos + 4) < 4) datos -= 4;
    const s = Buffer.alloc(datos + 4, 0x20);
    s[0] = 0xff;
    s[1] = 0xfe;
    s.writeUInt16BE(datos + 2, 2);
    segmentos.push(s);
    falta -= datos + 4;
  }
  return Buffer.concat([foto.subarray(0, 2), ...segmentos, foto.subarray(2)]);
}

async function rechazo(promesa: Promise<unknown>): Promise<FotoInvalida> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof FotoInvalida) return error;
    throw error;
  }
  throw new Error("Se esperaba un rechazo.");
}

describe("procesarFoto", () => {
  it("1. un JPG real de 1600 × 1600 y 3 MB se acepta y se guarda JPG de 1600 × 1600", async () => {
    const foto = rellenarJpg(await jpg(1600, 1600, { ruido: true, calidad: 100 }), 3_000_000);
    expect(foto.length).toBe(3_000_000);
    const r = await procesarFoto(foto);
    expect(r.formatoOriginal).toBe("jpg");
    expect([r.ancho, r.alto]).toEqual([1600, 1600]);
    const meta = await sharp(r.principal).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([1600, 1600]);
    expect(r.bytes).toBe(r.principal.length);
  });

  it("2. un PDF llamado foto.jpg es formato_no_admitido", async () => {
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
    const e = await rechazo(procesarFoto(pdf));
    expect(e.codigo).toBe("formato_no_admitido");
    expect(e.message).toBe("El archivo no es una foto JPG, PNG o WebP.");
  });

  it("3. un PNG llamado foto.jpg se acepta como PNG y se guarda como JPG", async () => {
    const r = await procesarFoto(await png(900, 900));
    expect(r.formatoOriginal).toBe("png");
    expect((await sharp(r.principal).metadata()).format).toBe("jpeg");
  });

  it("también acepta WebP", async () => {
    const webp = await sharp({
      create: { width: 1000, height: 800, channels: 3, background: "#00aa00" },
    })
      .webp()
      .toBuffer();
    expect(detectarFormato(webp)).toBe("webp");
    const r = await procesarFoto(webp);
    expect([r.ancho, r.alto]).toEqual([1000, 800]);
  });

  it("4. una foto HEIC se rechaza con la pista de guardarla como JPG", async () => {
    // Cabecera ISO BMFF de un HEIC: tamaño de la caja, «ftyp» y la marca «heic».
    const heic = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from("ftypheic"),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from("mif1heic"),
      Buffer.alloc(64),
    ]);
    const e = await rechazo(procesarFoto(heic));
    expect(e.codigo).toBe("formato_no_admitido");
    expect(e.message).toContain("Guárdala como JPG y vuelve a subirla");
  });

  it("5. 5 242 880 bytes exactos se aceptan; uno más es archivo_muy_grande", async () => {
    expect(LIMITES_FOTO.bytesMaximos).toBe(5_242_880);
    const base = await jpg(1000, 1000, { ruido: true, calidad: 90 });
    const justo = rellenarJpg(base, 5_242_880);
    expect(justo.length).toBe(5_242_880);
    await expect(procesarFoto(justo)).resolves.toMatchObject({ ancho: 1000, alto: 1000 });

    const e = await rechazo(procesarFoto(rellenarJpg(base, 5_242_881)));
    expect(e.codigo).toBe("archivo_muy_grande");
    expect(e.message).toBe("La foto pesa más de 5 MB.");
  });

  it("6. 800 × 800 se acepta; 799 × 1200 es foto_muy_chica", async () => {
    await expect(procesarFoto(await jpg(800, 800))).resolves.toMatchObject({
      ancho: 800,
      alto: 800,
    });
    const e = await rechazo(procesarFoto(await jpg(799, 1200)));
    expect(e.codigo).toBe("foto_muy_chica");
    expect(e.message).toBe("La foto es muy chica: mínimo 800 px por lado.");
  });

  it("7. 10 001 × 900 y 8000 × 6000 (48 millones de píxeles) son foto_demasiado_grande, sin procesarlas", async () => {
    for (const [ancho, alto] of [
      [10_001, 900],
      [8000, 6000],
    ] as const) {
      let procesada = false;
      const e = await rechazo(
        procesarFoto(await png(ancho, alto), {
          alProcesar: () => {
            procesada = true;
          },
        }),
      );
      expect(e.codigo).toBe("foto_demasiado_grande");
      expect(procesada).toBe(false);
    }
  });

  it("8. el EXIF con GPS y modelo de cámara no llega al archivo guardado", async () => {
    const conExif = await sharp({
      create: { width: 1200, height: 1000, channels: 3, background: "#777777" },
    })
      .withExif({
        IFD0: { Make: "MarcaCelular", Model: "ModeloX" },
        IFD3: { GPSLatitudeRef: "S", GPSLatitude: "12/1 2/1 0/1" },
      })
      .jpeg()
      .toBuffer();
    expect((await sharp(conExif).metadata()).exif).toBeDefined();

    const r = await procesarFoto(conExif);
    const meta = await sharp(r.principal).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(r.principal.includes(Buffer.from("ModeloX"))).toBe(false);
    expect(r.principal.includes(Buffer.from("MarcaCelular"))).toBe(false);
    const miniatura = await sharp(r.miniatura).metadata();
    expect(miniatura.exif).toBeUndefined();
  });

  it("9. un JPG de 3000 × 2000 con orientación EXIF 6 se guarda derecho, 1333 × 2000", async () => {
    const girada = await sharp(await jpg(3000, 2000))
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const r = await procesarFoto(girada);
    expect([r.ancho, r.alto]).toEqual([1333, 2000]);
    const meta = await sharp(r.principal).metadata();
    expect([meta.width, meta.height]).toEqual([1333, 2000]);
    expect(meta.orientation).toBeUndefined();
  });

  it("10. 4000 × 3000 se reduce a 2000 × 1500; 1200 × 900 no se agranda", async () => {
    expect(await procesarFoto(await jpg(4000, 3000))).toMatchObject({ ancho: 2000, alto: 1500 });
    expect(await procesarFoto(await jpg(1200, 900))).toMatchObject({ ancho: 1200, alto: 900 });
  });

  it("11. un PNG transparente queda con fondo blanco", async () => {
    const r = await procesarFoto(await png(1000, 1000, true));
    const { data, info } = await sharp(r.principal).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    // El centro y una esquina: blanco (el JPG puede mover un punto el valor).
    for (const pixel of [0, (500 * 1000 + 500) * 3]) {
      for (const canal of [0, 1, 2]) expect(data[pixel + canal]).toBeGreaterThanOrEqual(254);
    }
  });

  it("12. la miniatura de una foto de 2000 × 1500 mide 240 × 180", async () => {
    const r = await procesarFoto(await jpg(2000, 1500));
    const meta = await sharp(r.miniatura).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 240, 180]);
  });

  it("13. el hash es el SHA-256 de lo guardado y la misma foto da el mismo hash", async () => {
    const foto = await jpg(1500, 1000, { ruido: true });
    const a = await procesarFoto(foto);
    const b = await procesarFoto(foto);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).toBe(createHash("sha256").update(a.principal).digest("hex"));
    expect(b.hash).toBe(a.hash);
  });

  it("26. 2400 × 1000 se guarda 2000 × 833, sin recortar", async () => {
    expect(await procesarFoto(await jpg(2400, 1000))).toMatchObject({ ancho: 2000, alto: 833 });
  });

  it("un archivo que empieza como JPG pero está dañado se rechaza sin romper", async () => {
    const roto = (await jpg(1000, 1000)).subarray(0, 300);
    const e = await rechazo(procesarFoto(roto));
    expect(e.codigo).toBe("formato_no_admitido");
  });
});

describe("detectarFormato", () => {
  it("lee los primeros bytes, no la extensión", async () => {
    expect(detectarFormato(await jpg(10, 10))).toBe("jpg");
    expect(detectarFormato(await png(10, 10))).toBe("png");
    expect(() => detectarFormato(Buffer.from("GIF89a"))).toThrow(FotoInvalida);
    expect(() => detectarFormato(Buffer.alloc(0))).toThrow(FotoInvalida);
  });
});

describe("claveFoto", () => {
  it("14. con color y sin color", () => {
    const h = "ab".repeat(32);
    expect(claveFoto(P, C, h)).toEqual({
      clave: `productos/${P}/${C}/${h}.jpg`,
      claveMiniatura: `productos/${P}/${C}/${h}-min.jpg`,
    });
    expect(claveFoto(P, null, h)).toEqual({
      clave: `productos/${P}/sin-color/${h}.jpg`,
      claveMiniatura: `productos/${P}/sin-color/${h}-min.jpg`,
    });
  });
});
