CREATE SCHEMA "auditoria";
--> statement-breakpoint
CREATE SCHEMA "erp";
--> statement-breakpoint
CREATE TABLE "auditoria"."registro" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	"usuario_id" uuid,
	"accion" text NOT NULL,
	"entidad" text NOT NULL,
	"entidad_id" uuid,
	"antes" jsonb,
	"despues" jsonb,
	"ip" "inet",
	CONSTRAINT "registro_accion_valida" CHECK (accion IN ('crear', 'modificar', 'desactivar', 'reactivar', 'aprobar', 'anular', 'ingresar', 'salir', 'ingreso_fallido', 'bloquear'))
);
--> statement-breakpoint
CREATE TABLE "erp"."almacen" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"local_id" uuid,
	"nombre" text NOT NULL,
	"tipo" text DEFAULT 'normal' NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "almacen_nombre_por_local" UNIQUE("local_id","nombre"),
	CONSTRAINT "almacen_tipo_valido" CHECK (tipo IN ('normal', 'transito')),
	CONSTRAINT "almacen_local_segun_tipo" CHECK (("erp"."almacen"."tipo" = 'transito') = ("erp"."almacen"."local_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "erp"."caja" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"local_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "caja_nombre_por_local" UNIQUE("local_id","nombre")
);
--> statement-breakpoint
CREATE TABLE "erp"."empresa" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"unica" boolean DEFAULT true NOT NULL,
	"ruc" char(11) NOT NULL,
	"razon_social" text NOT NULL,
	"nombre_comercial" text,
	"direccion_fiscal" text NOT NULL,
	"ubigeo" char(6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "empresa_unica_unique" UNIQUE("unica"),
	CONSTRAINT "empresa_una_fila" CHECK ("erp"."empresa"."unica"),
	CONSTRAINT "empresa_ruc_formato" CHECK ("erp"."empresa"."ruc" ~ '^(10|15|16|17|20)[0-9]{9}$'),
	CONSTRAINT "empresa_ubigeo_formato" CHECK ("erp"."empresa"."ubigeo" ~ '^[0-9]{6}$')
);
--> statement-breakpoint
CREATE TABLE "erp"."local" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"direccion" text NOT NULL,
	"ubigeo" char(6) NOT NULL,
	"codigo_establecimiento_sunat" char(4) NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "local_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "local_establecimiento_unico" UNIQUE("codigo_establecimiento_sunat"),
	CONSTRAINT "local_tipo_valido" CHECK (tipo IN ('tienda', 'almacen')),
	CONSTRAINT "local_ubigeo_formato" CHECK ("erp"."local"."ubigeo" ~ '^[0-9]{6}$'),
	CONSTRAINT "local_establecimiento_formato" CHECK ("erp"."local"."codigo_establecimiento_sunat" ~ '^[0-9]{4}$')
);
--> statement-breakpoint
CREATE TABLE "erp"."serie" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"local_id" uuid NOT NULL,
	"caja_id" uuid,
	"tipo_documento" char(2) NOT NULL,
	"serie" char(4) NOT NULL,
	"ultimo_correlativo" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "serie_unica_por_tipo" UNIQUE("tipo_documento","serie"),
	CONSTRAINT "serie_tipo_valido" CHECK (tipo_documento IN ('01', '03', '07', '09')),
	CONSTRAINT "serie_formato_por_tipo" CHECK (("erp"."serie"."tipo_documento" = '01' AND "erp"."serie"."serie" ~ '^F[A-Z0-9]{3}$')
        OR ("erp"."serie"."tipo_documento" = '03' AND "erp"."serie"."serie" ~ '^B[A-Z0-9]{3}$')
        OR ("erp"."serie"."tipo_documento" = '07' AND "erp"."serie"."serie" ~ '^[FB][A-Z0-9]{3}$')
        OR ("erp"."serie"."tipo_documento" = '09' AND "erp"."serie"."serie" ~ '^T[A-Z0-9]{3}$')),
	CONSTRAINT "serie_correlativo_rango" CHECK ("erp"."serie"."ultimo_correlativo" BETWEEN 0 AND 99999999)
);
--> statement-breakpoint
CREATE TABLE "erp"."usuario_local" (
	"usuario_id" uuid NOT NULL,
	"local_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "usuario_local_usuario_id_local_id_pk" PRIMARY KEY("usuario_id","local_id")
);
--> statement-breakpoint
CREATE TABLE "erp"."cuenta" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cuenta_id" text NOT NULL,
	"proveedor_id" text NOT NULL,
	"usuario_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expira_en" timestamp with time zone,
	"refresh_token_expira_en" timestamp with time zone,
	"scope" text,
	"clave_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erp"."sesion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip" text,
	"agente" text,
	"usuario_id" uuid NOT NULL,
	"contexto" text DEFAULT 'erp' NOT NULL,
	"ultima_actividad_en" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sesion_token_unique" UNIQUE("token"),
	CONSTRAINT "sesion_contexto_valido" CHECK (contexto IN ('erp', 'pos'))
);
--> statement-breakpoint
CREATE TABLE "erp"."usuario" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"nombre" text NOT NULL,
	"email" text NOT NULL,
	"email_verificado" boolean DEFAULT false NOT NULL,
	"imagen" text,
	"usuario" text NOT NULL,
	"usuario_visible" text,
	"rol" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"vigente_hasta" date,
	"debe_cambiar_clave" boolean DEFAULT true NOT NULL,
	"intentos_fallidos" integer DEFAULT 0 NOT NULL,
	"bloqueado_hasta" timestamp with time zone,
	"pin_aprobacion_hash" text,
	"pin_intentos_fallidos" integer DEFAULT 0 NOT NULL,
	"pin_bloqueado_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "usuario_email_unique" UNIQUE("email"),
	CONSTRAINT "usuario_usuario_unique" UNIQUE("usuario"),
	CONSTRAINT "usuario_rol_valido" CHECK (rol IN ('admin', 'operaciones', 'encargada', 'vendedora', 'contador')),
	CONSTRAINT "usuario_formato_usuario" CHECK ("erp"."usuario"."usuario" ~ '^[a-z0-9._]{3,30}$'),
	CONSTRAINT "usuario_intentos_no_negativos" CHECK ("erp"."usuario"."intentos_fallidos" >= 0 AND "erp"."usuario"."pin_intentos_fallidos" >= 0),
	CONSTRAINT "usuario_pin_solo_aprobadores" CHECK ("erp"."usuario"."pin_aprobacion_hash" IS NULL OR "erp"."usuario"."rol" IN ('admin', 'encargada'))
);
--> statement-breakpoint
CREATE TABLE "erp"."verificacion" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"identificador" text NOT NULL,
	"valor" text NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auditoria"."registro" ADD CONSTRAINT "registro_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."almacen" ADD CONSTRAINT "almacen_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."almacen" ADD CONSTRAINT "almacen_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."caja" ADD CONSTRAINT "caja_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."caja" ADD CONSTRAINT "caja_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."empresa" ADD CONSTRAINT "empresa_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."local" ADD CONSTRAINT "local_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."serie" ADD CONSTRAINT "serie_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."serie" ADD CONSTRAINT "serie_caja_id_caja_id_fk" FOREIGN KEY ("caja_id") REFERENCES "erp"."caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."serie" ADD CONSTRAINT "serie_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."usuario_local" ADD CONSTRAINT "usuario_local_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."usuario_local" ADD CONSTRAINT "usuario_local_local_id_local_id_fk" FOREIGN KEY ("local_id") REFERENCES "erp"."local"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."usuario_local" ADD CONSTRAINT "usuario_local_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."cuenta" ADD CONSTRAINT "cuenta_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."sesion" ADD CONSTRAINT "sesion_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "erp"."usuario"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erp"."usuario" ADD CONSTRAINT "usuario_created_by_usuario_id_fk" FOREIGN KEY ("created_by") REFERENCES "erp"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "registro_entidad_idx" ON "auditoria"."registro" USING btree ("entidad","entidad_id");--> statement-breakpoint
CREATE INDEX "registro_fecha_idx" ON "auditoria"."registro" USING btree ("fecha");--> statement-breakpoint
CREATE INDEX "registro_usuario_idx" ON "auditoria"."registro" USING btree ("usuario_id");--> statement-breakpoint
CREATE UNIQUE INDEX "almacen_un_solo_transito" ON "erp"."almacen" USING btree ("tipo") WHERE "erp"."almacen"."tipo" = 'transito';--> statement-breakpoint
CREATE INDEX "cuenta_usuario_idx" ON "erp"."cuenta" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "sesion_usuario_idx" ON "erp"."sesion" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "verificacion_identificador_idx" ON "erp"."verificacion" USING btree ("identificador");