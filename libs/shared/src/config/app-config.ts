import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.schema.js';

export interface LegacyDbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  prefijo: string;
  poolSize: number;
}

/**
 * Acceso tipado a la configuración. Inyectar `AppConfig` en vez de leer
 * `process.env` directamente: así todo pasa por la validación de env.schema.ts.
 */
@Injectable()
export class AppConfig {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get<K extends keyof Env>(clave: K): Env[K] {
    return this.config.get(clave, { infer: true });
  }

  get entorno(): Env['NODE_ENV'] {
    return this.get('NODE_ENV');
  }

  /** Cliente (tenant) de este proceso. */
  get tenant(): string {
    return this.get('TENANT_ID');
  }

  get esProduccion(): boolean {
    return this.entorno === 'production';
  }

  get http() {
    return {
      host: this.get('HOST'),
      puerto: this.get('PORT'),
      prefijo: this.get('API_PREFIX'),
    };
  }

  get swagger() {
    return {
      habilitado: this.get('SWAGGER_ENABLED'),
      usuario: this.get('SWAGGER_USER'),
      password: this.get('SWAGGER_PASSWORD'),
    };
  }

  get nivelLog(): Env['LOG_LEVEL'] {
    return this.get('LOG_LEVEL');
  }

  get legacyDb(): LegacyDbConfig {
    return {
      host: this.get('LEGACY_DB_HOST'),
      port: this.get('LEGACY_DB_PORT'),
      database: this.get('LEGACY_DB_NAME'),
      user: this.get('LEGACY_DB_USER'),
      password: this.get('LEGACY_DB_PASSWORD'),
      prefijo: this.get('LEGACY_DB_PREFIX'),
      poolSize: this.get('LEGACY_DB_POOL_SIZE'),
    };
  }

  get dolibarrInstanceKey(): string {
    return this.get('DOLIBARR_INSTANCE_KEY');
  }

  /** URL base de los instaladores del POS de escritorio (APP_URL de apipos). */
  get urlBaseActualizacionPos(): string {
    return this.get('POS_ACTUALIZACION_URL_BASE');
  }

  /** Carpeta donde se escriben pos.exe y pos.deb (la que publica la URL base); '' = no configurada. */
  get carpetaInstaladoresPos(): string {
    return this.get('POS_INSTALADORES_DIR');
  }

  /** Carpeta "documents" de Dolibarr (DOL_DOCUMENTS_ROOT de apipos). */
  get dolibarrDocumentsRoot(): string {
    return this.get('DOL_DOCUMENTS_ROOT');
  }

  /** NIT de la licencia contable de integros (CODLICENCE); '' = contabilidad desactivada. */
  get licenciaContableNit(): string {
    return this.get('INTEGROS_LICENCIA_NIT').trim();
  }

  /** URL base de la API del ERP (DOLIBARR_URL de apipos); '' = el host de la petición. */
  get dolibarrUrl(): string {
    return this.get('DOLIBARR_URL');
  }

  /** URL pública de Dolibarr para los enlaces de los correos ('' = no configurada). */
  get dolibarrUrlPublica(): string {
    return (this.get('DOLIBARR_URL_PUBLICA') || this.get('DOLIBARR_URL'))
      .trim()
      .replace(/\/+$/, '');
  }

  /** Rutas de nómina de la web encendidas (NOMINA_WEB). */
  get nominaWeb(): boolean {
    return this.get('NOMINA_WEB');
  }

  /** Venta POS orquestada en TypeScript (VENTA_POS_NATIVA). */
  get ventaPosNativa(): boolean {
    return this.get('VENTA_POS_NATIVA');
  }

  /** Trabajos periódicos de bloqueos de periodos contables (BLOQUEOS_TRABAJOS). */
  get bloqueosTrabajos(): boolean {
    return this.get('BLOQUEOS_TRABAJOS');
  }

  /** Cola de envío a la DIAN encendida (DIAN_ENVIO_COLA). */
  /** Envío automático a la tienda en línea (TIENDA_ENVIO_COLA). */
  get tiendaEnvioCola(): boolean {
    return this.get('TIENDA_ENVIO_COLA');
  }

  /** Cola de envío de correos (CORREO_COLA). */
  get correoCola(): boolean {
    return this.get('CORREO_COLA');
  }

  get correoColaIntervaloSegundos(): number {
    return this.get('CORREO_COLA_INTERVALO_SEGUNDOS');
  }

  get tiendaEnvioIntervaloSegundos(): number {
    return this.get('TIENDA_ENVIO_INTERVALO_SEGUNDOS');
  }

  get dianEnvioCola(): boolean {
    return this.get('DIAN_ENVIO_COLA');
  }

  /** Cada cuántos segundos revisa la cola de envío a la DIAN. */
  get dianEnvioIntervaloSegundos(): number {
    return this.get('DIAN_ENVIO_INTERVALO_SEGUNDOS');
  }

  /** Fecha desde la que la cola DIAN envía documentos (DIAN_ENVIO_DESDE), o null: todos. */
  get dianEnvioDesde(): string | null {
    return this.get('DIAN_ENVIO_DESDE') ?? null;
  }

  /** Servidor de eventos WSS del POS (WSS_URL de apipos). */
  get wssUrl(): string {
    return this.get('WSS_URL');
  }
}
