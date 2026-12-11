import { z } from 'zod';

/**
 * Única fuente de verdad de las variables de entorno.
 * Si falta una variable obligatoria o tiene un formato inválido, la
 * aplicación NO arranca y dice exactamente cuál es. Documentar cada
 * variable nueva también en `.env.example`.
 */
export const esquemaEnv = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Cliente (tenant) que atiende este proceso: un proceso y una base por cliente (ADR 0007)
    TENANT_ID: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, 'solo minúsculas, números y guiones (p. ej. mercaboy)'),
    TZ: z.string().default('America/Bogota'),

    // HTTP
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().positive().default(3100),
    API_PREFIX: z.string().default('api'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    // Documentación Swagger (/api/docs), protegida con usuario y contraseña (HTTP Basic)
    SWAGGER_ENABLED: z.stringbool().default(false),
    SWAGGER_USER: z.string().default(''),
    SWAGGER_PASSWORD: z.string().default(''),

    // Base de datos legado (MySQL de Dolibarr)
    LEGACY_DB_HOST: z.string().min(1),
    LEGACY_DB_PORT: z.coerce.number().int().positive().default(3306),
    LEGACY_DB_NAME: z.string().min(1),
    LEGACY_DB_USER: z.string().min(1),
    LEGACY_DB_PASSWORD: z.string().default(''),
    LEGACY_DB_PREFIX: z.string().default('llx_'),
    LEGACY_DB_POOL_SIZE: z.coerce.number().int().positive().default(10),

    // Compatibilidad Dolibarr: $dolibarr_main_instance_unique_id de conf.php
    DOLIBARR_INSTANCE_KEY: z.string().default(''),

    // URL pública de apipos del cliente (su APP_URL). De ahí descarga el POS de
    // escritorio sus instaladores: <url>/pos.exe y <url>/pos.deb.
    // Mismo valor por defecto que APP_URL en Laravel.
    POS_ACTUALIZACION_URL_BASE: z.string().default('http://localhost'),

    // Carpeta del disco que publica POS_ACTUALIZACION_URL_BASE: ahí se escriben pos.exe y pos.deb al
    // subirlos desde Configuración del POS → Actualización (p. ej. /var/www/<cliente>/apipos/public).
    // Vacía = la subida de instaladores no está disponible.
    POS_INSTALADORES_DIR: z.string().default(''),

    // Carpeta "documents" de Dolibarr ($dolibarr_main_data_root), igual que
    // DOL_DOCUMENTS_ROOT de apipos. Su carpeta padre es la raíz del sitio, donde
    // está htdocs/ (de ahí se leen, p. ej., las imágenes del carrusel del POS).
    DOL_DOCUMENTS_ROOT: z.string().default(''),

    // NIT de la licencia contable de integros (CODLICENCE de
    // custom/integros/core/modules/conf/autorization.php). El motor contable de integros solo corre
    // si el NIT de la empresa (MAIN_INFO_SIREN) es este; si no, no se registran pagos con recibo de
    // caja y asientos (como integros). Vacío = contabilidad desactivada.
    INTEGROS_LICENCIA_NIT: z.string().default(''),

    // URL base del ERP (Dolibarr) para llamar su API (/api/api.php/...), igual
    // que DOLIBARR_URL de apipos. Vacía = el mismo esquema y host de la petición.
    DOLIBARR_URL: z.string().default(''),

    // URL pública del ERP (Dolibarr), $dolibarr_main_url_root de su conf.php: los enlaces que
    // salen en los correos (aprobación en línea de presupuestos). Vacía = DOLIBARR_URL.
    DOLIBARR_URL_PUBLICA: z.string().default(''),

    // Servidor de eventos WSS del POS (WSS_URL de apipos): avisos como "bold_pago".
    WSS_URL: z.string().default('http://127.0.0.1:3036'),
    // Venta POS orquestada en TypeScript (VentaPosNativa) en vez de sp_pos_validar_factura_pos.
    // Apagada hasta aprobar las pruebas de referencia (docs/venta-pos-nativa.md).
    VENTA_POS_NATIVA: z.stringbool().default(false),
    // Rutas de nómina de la web (/api/web/nomina). Apagadas (404) hasta aplicar en el cliente el
    // script de permisos de las tablas de nómina y aprobar sus comparadores (docs/nomina.md).
    NOMINA_WEB: z.stringbool().default(false),
    // Cola de envío a la DIAN (docs/envio-dian.md, etapa 3). Apagada: el envío sigue en el lote de
    // Dolibarr. Al encenderla hay que APAGAR la tarea programada de Dolibarr del mismo cliente.
    DIAN_ENVIO_COLA: z.stringbool().default(false),
    DIAN_ENVIO_INTERVALO_SEGUNDOS: z.coerce.number().int().min(15).max(3600).default(60),
    // Solo envía documentos creados desde esta fecha (hora local): para encender la cola sin
    // mandar los pendientes viejos (p. ej. en habilitación). Vacía o ausente: todos.
    DIAN_ENVIO_DESDE: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(
          /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/,
          'DIAN_ENVIO_DESDE: AAAA-MM-DD o AAAA-MM-DD HH:MM[:SS]',
        )
        .optional(),
    ),
    // Trabajos de bloqueos de periodos contables (los cron de integros, que nunca corrieron): cada
    // 15 minutos ejecuta los bloqueos programados y vuelve a bloquear las reaperturas vencidas, y
    // una vez al día verifica los vigentes. Apagarlo solo si el cron de Dolibarr los hace.
    BLOQUEOS_TRABAJOS: z.stringbool().default(true),
    // Envío a la tienda en línea (integrosecommerce): cada intervalo manda los productos
    // pendientes, como la tarea "sincronizar pendientes" del ERP clásico. Apagado por defecto; al
    // encenderlo, la tarea del ERP clásico (cron sync_pendientes.php) debe quedar apagada.
    TIENDA_ENVIO_COLA: z.stringbool().default(false),
    TIENDA_ENVIO_INTERVALO_SEGUNDOS: z.coerce.number().int().min(60).max(3600).default(300),
    // Cola de correo (Administración › Correo): envía los correos encolados por las funciones del
    // ERP, con reintentos. Encendida: solo manda lo que un usuario pidió enviar.
    CORREO_COLA: z.stringbool().default(true),
    CORREO_COLA_INTERVALO_SEGUNDOS: z.coerce.number().int().min(10).max(600).default(30),
  })
  .superRefine((env, ctx) => {
    // Swagger nunca queda expuesto sin credenciales fuertes.
    if (env.SWAGGER_ENABLED && (env.SWAGGER_USER === '' || env.SWAGGER_PASSWORD.length < 16)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SWAGGER_PASSWORD'],
        message:
          'Con SWAGGER_ENABLED=true se requieren SWAGGER_USER y SWAGGER_PASSWORD (mín. 16 caracteres).',
      });
    }
  });

export type Env = z.infer<typeof esquemaEnv>;

/** Valida process.env y produce un mensaje legible si algo falta. */
export function validarEnv(raw: Record<string, unknown>): Env {
  const resultado = esquemaEnv.safeParse(raw);
  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuración inválida (.env):\n${detalle}`);
  }
  return resultado.data;
}
