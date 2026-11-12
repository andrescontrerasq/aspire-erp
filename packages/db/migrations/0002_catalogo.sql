CREATE SEQUENCE "erp"."codigo_interno_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9999999999 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "erp"."categoria" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"padre_id" uuid,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "categoria_nombre_por_padre" UNIQUE NULLS NOT DISTINCT("padre_id","nombre"),
	CONSTRAINT "categoria_no_es_su_padre" CHECK ("erp"."categoria"."padre_id" IS DISTINCT FROM "erp"."categoria"."id")
);
--> statement-breakpoint
CREATE TABLE "erp"."codigo_barras" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"sku_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"tipo" text NOT NULL,
	"principal" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "codigo_barras_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "codigo_barras_tipo_valido" CHECK (tipo IN ('ean13', 'interno', 'otro')),
	CONSTRAINT "codigo_barras_formato" CHECK (("erp"."codigo_barras"."tipo" IN ('ean13', 'interno') AND "erp"."codigo_barras"."codigo" ~ '^[0-9]{13}$')
        OR ("erp"."codigo_barras"."tipo" = 'otro' AND "erp"."codigo_barras"."codigo" ~ '^[0-9A-Za-z-]{4,32}$')),
	CONSTRAINT "codigo_barras_interno_prefijo" CHECK ("erp"."codigo_barras"."tipo" <> 'interno' OR "erp"."codigo_barras"."codigo" LIKE '29%')
);
--> statement-breakpoint
CREATE TABLE "erp"."color" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"abreviatura" char(3) NOT NULL,
	"hex" char(7),
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "color_nombre_unique" UNIQUE("nombre"),
	CONSTRAINT "color_abreviatura_unique" UNIQUE("abreviatura"),
	CONSTRAINT "color_abreviatura_formato" CHECK ("erp"."color"."abreviatura" ~ '^[A-Z]{3}$'),
	CONSTRAINT "color_hex_formato" CHECK ("erp"."color"."hex" IS NULL OR "erp"."color"."hex" ~ '^#[0-9a-f]{6}$')
);
--> statement-breakpoint
CREATE TABLE "erp"."grupo_talla" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "grupo_talla_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "grupo_talla_nombre_unique" UNIQUE("nombre"),
	CONSTRAINT "grupo_talla_codigo_formato" CHECK ("erp"."grupo_talla"."codigo" ~ '^[A-Z]{2,10}$')
);
--> statement-breakpoint
CREATE TABLE "erp"."lista_precio" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "lista_precio_nombre_unique" UNIQUE("nombre"),
	CONSTRAINT "lista_precio_tipo_valido" CHECK (tipo IN ('base', 'cliente')),
	CONSTRAINT "lista_precio_base_activa" CHECK ("erp"."lista_precio"."tipo" <> 'base' OR "erp"."lista_precio"."activo")
);
--> statement-breakpoint
CREATE TABLE "erp"."marca" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "marca_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE "erp"."precio" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"lista_precio_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"cantidad_minima" integer DEFAULT 1 NOT NULL,
	"precio" numeric(14, 2) NOT NULL,
	"vigente_desde" timestamp with time zone DEFAULT now() NOT NULL,
	"vigente_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "precio_cantidad_minima" CHECK ("erp"."precio"."cantidad_minima" >= 1),
	CONSTRAINT "precio_positivo" CHECK ("erp"."precio"."precio" > 0),
	CONSTRAINT "precio_vigencia_ordenada" CHECK ("erp"."precio"."vigente_hasta" IS NULL OR "erp"."precio"."vigente_hasta" > "erp"."precio"."vigente_desde")
);
--> statement-breakpoint
CREATE TABLE "erp"."producto" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text,
	"categoria_id" uuid NOT NULL,
	"marca_id" uuid,
	"grupo_talla_id" uuid,
	"unidad_medida" text DEFAULT 'NIU' NOT NULL,
	"afectacion_igv" char(2) DEFAULT '10' NOT NULL,
	"controla_serie" boolean DEFAULT false NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "producto_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "producto_codigo_formato" CHECK ("erp"."producto"."codigo" ~ '^[A-Z0-9]{2,12}$'),
	CONSTRAINT "producto_unidad_valida" CHECK (unidad_medida IN ('NIU', 'ZZ')),
	CONSTRAINT "producto_afectacion_valida" CHECK (afectacion_igv IN ('10', '20', '30'))
);
--> statement-breakpoint
CREATE TABLE "erp"."sku" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"producto_id" uuid NOT NULL,
	"codigo_sku" text NOT NULL,
	"talla_id" uuid,
	"color_id" uuid,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "sku_codigo_sku_unique" UNIQUE("codigo_sku"),
	CONSTRAINT "sku_combinacion_unica" UNIQUE NULLS NOT DISTINCT("producto_id","talla_id","color_id"),
	CONSTRAINT "sku_codigo_formato" CHECK ("erp"."sku"."codigo_sku" ~ '^[A-Z0-9.-]{2,40}$')
);
--> statement-breakpoint
CREATE TABLE "erp"."talla" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"grupo_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"orden" integer NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "talla_codigo_por_grupo" UNIQUE("grupo_id","codigo"),
	CONSTRAINT "talla_codigo_formato" CHECK ("erp"."talla"."codigo" ~ '^[A-Z0-9.]{1,6}$')
);
--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD COLUMN "etiqueta_ancho_mm" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD COLUMN "etiqueta_alto_mm" integer DEFAULT 25 NOT NULL;--> statement-breakpoint
ALTER TABLE "erp"."categoria" ADD CONSTRAINT "categoria_padre_id_categoria_id_fk" FOREIGN KEY ("padre_id") REFERENCES "erp"."categoria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."categoria" ADD CONSTRAINT "categoria_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."codigo_barras" ADD CONSTRAINT "codigo_barras_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."codigo_barras" ADD CONSTRAINT "codigo_barras_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."color" ADD CONSTRAINT "color_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."grupo_talla" ADD CONSTRAINT "grupo_talla_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."lista_precio" ADD CONSTRAINT "lista_precio_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."marca" ADD CONSTRAINT "marca_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."precio" ADD CONSTRAINT "precio_lista_precio_id_lista_precio_id_fk" FOREIGN KEY ("lista_precio_id") REFERENCES "erp"."lista_precio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."precio" ADD CONSTRAINT "precio_sku_id_sku_id_fk" FOREIGN KEY ("sku_id") REFERENCES "erp"."sku"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."precio" ADD CONSTRAINT "precio_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_categoria_id_categoria_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "erp"."categoria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_marca_id_marca_id_fk" FOREIGN KEY ("marca_id") REFERENCES "erp"."marca"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_grupo_talla_id_grupo_talla_id_fk" FOREIGN KEY ("grupo_talla_id") REFERENCES "erp"."grupo_talla"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."producto" ADD CONSTRAINT "producto_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."sku" ADD CONSTRAINT "sku_producto_id_producto_id_fk" FOREIGN KEY ("producto_id") REFERENCES "erp"."producto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."sku" ADD CONSTRAINT "sku_talla_id_talla_id_fk" FOREIGN KEY ("talla_id") REFERENCES "erp"."talla"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."sku" ADD CONSTRAINT "sku_color_id_color_id_fk" FOREIGN KEY ("color_id") REFERENCES "erp"."color"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."sku" ADD CONSTRAINT "sku_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."talla" ADD CONSTRAINT "talla_grupo_id_grupo_talla_id_fk" FOREIGN KEY ("grupo_id") REFERENCES "erp"."grupo_talla"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."talla" ADD CONSTRAINT "talla_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "codigo_barras_un_principal" ON "erp"."codigo_barras" USING btree ("sku_id") WHERE "erp"."codigo_barras"."principal";--> statement-breakpoint
CREATE INDEX "codigo_barras_sku_idx" ON "erp"."codigo_barras" USING btree ("sku_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lista_precio_una_base" ON "erp"."lista_precio" USING btree ("tipo") WHERE "erp"."lista_precio"."tipo" = 'base';--> statement-breakpoint
CREATE UNIQUE INDEX "precio_vigente_unico" ON "erp"."precio" USING btree ("lista_precio_id","sku_id","cantidad_minima") WHERE "erp"."precio"."vigente_hasta" IS NULL;--> statement-breakpoint
CREATE INDEX "precio_sku_idx" ON "erp"."precio" USING btree ("sku_id","lista_precio_id");--> statement-breakpoint
CREATE INDEX "producto_categoria_idx" ON "erp"."producto" USING btree ("categoria_id");--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD CONSTRAINT "empresa_etiqueta_tamano" CHECK ("erp"."empresa"."etiqueta_ancho_mm" BETWEEN 20 AND 110 AND "erp"."empresa"."etiqueta_alto_mm" BETWEEN 10 AND 150);