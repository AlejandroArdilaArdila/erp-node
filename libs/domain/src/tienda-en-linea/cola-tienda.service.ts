import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConsultasPdoLegado } from '@erp/database';
import { AppConfig } from '@erp/shared';
import type { ElementoCliente } from './envio-clientes-tienda.js';
import {
  EnvioClientesTiendaService,
  type ResultadoEnvioCliente,
  type ResumenClientesEnviados,
  type ResumenPromocionesEnviadas,
} from './envio-clientes-tienda.service.js';
import { EnvioTiendaService, type ResumenEnvioTienda } from './envio-tienda.service.js';

/** Un solo envío a la vez, entre todas las instancias y la pantalla (GET_LOCK). */
const CANDADO_ENVIO = 'envio-tienda';
/** Entidad de la tarea en segundo plano (la del cliente; multiempresa no se usa). */
const ENTIDAD = 1;

/**
 * Tarea en segundo plano del envío a la tienda (cronSyncPending del ERP clásico): cada
 * TIENDA_ENVIO_INTERVALO_SEGUNDOS manda los productos pendientes, si TIENDA_ENVIO_COLA está
 * encendida, el módulo está activo y la sincronización está habilitada y sin pausa.
 * También atiende "Enviar ahora" de la pantalla, con el mismo candado.
 */
@Injectable()
export class ColaTiendaService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ColaTienda');
  private temporizador: NodeJS.Timeout | null = null;
  private enCurso: Promise<unknown> | null = null;

  constructor(
    private readonly consultas: ConsultasPdoLegado,
    private readonly envio: EnvioTiendaService,
    private readonly config: AppConfig,
    private readonly clientes: EnvioClientesTiendaService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.tiendaEnvioCola) return;
    this.logger.log(
      `Envío a la tienda en línea encendido (cada ${this.config.tiendaEnvioIntervaloSegundos} s)`,
    );
    this.temporizador = setInterval(
      () => void this.vuelta(),
      this.config.tiendaEnvioIntervaloSegundos * 1000,
    );
    this.temporizador.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.enCurso?.catch(() => null);
  }

  /** Una vuelta sin solaparse con la anterior; los errores se registran. */
  private async vuelta(): Promise<void> {
    if (this.enCurso) return;
    this.enCurso = this.automatica();
    try {
      await this.enCurso;
    } catch (error) {
      this.logger.error({ err: error }, 'El envío a la tienda en línea falló');
    } finally {
      this.enCurso = null;
    }
  }

  private async automatica(): Promise<void> {
    const { cfg } = await this.envio.preparar();
    if (!cfg.activo || !cfg.habilitado || cfg.pausado) return;
    // Deja tiempo antes de la siguiente vuelta (como los 240 s del cron de 5 minutos).
    const max = Math.max(30, Math.floor(this.config.tiendaEnvioIntervaloSegundos * 0.8));
    const r = await this.conCandado(() => this.envio.enviarPendientes(ENTIDAD, max));
    if (r === null) return;
    const c = r.clientes;
    const p = r.promociones;
    if (r.total === 0 && !c?.enviados && !c?.errores && !p?.enviadas && !p?.errores) return;
    this.logger.log(
      `Productos: ${r.total} (creados ${r.creados}, actualizados ${r.actualizados}, retirados ${r.retirados}, omitidos ${r.omitidos}, errores ${r.errores}). Clientes: ${c?.enviados ?? 0} enviados, ${c?.errores ?? 0} errores. Promociones: ${p?.enviadas ?? 0} enviadas, ${p?.errores ?? 0} errores.`,
    );
    if (r.error) this.logger.warn(r.error);
  }

  /** "Enviar pendientes ahora" de la pantalla (syncPending(100) del ERP clásico). */
  async enviarPendientesAhora(entity: number): Promise<ResumenEnvioTienda> {
    const r = await this.conCandado(() => this.envio.enviarPendientes(entity, 100));
    if (r === null) throw ocupado();
    return r;
  }

  /** "Sincronizar" de los productos elegidos (o "Reenviar imágenes" con `forzar`). */
  async enviarProductosAhora(ids: number[], forzar: boolean): Promise<ResumenEnvioTienda> {
    const r = await this.conCandado(() => this.envio.enviarProductos(ids, forzar));
    if (r === null) throw ocupado();
    return r;
  }

  /** Con la conexión guardada, o el error si la tienda no está configurada. */
  private async conConexion<T>(
    trabajo: (con: { url: string; clave: string }, docTercero: boolean) => Promise<T>,
  ): Promise<T> {
    const r = await this.conCandado(async () => {
      const { cfg, conexion } = await this.envio.preparar();
      if (conexion.url === '') {
        throw new BadRequestException({
          error: 'La tienda no está configurada (URL o clave de API).',
        });
      }
      return trabajo(conexion, cfg.contactoDocTercero);
    });
    if (r === null) throw ocupado();
    return r;
  }

  /** "Sincronizar" de los terceros o contactos elegidos (clientes.php, de a uno). */
  enviarClientesAhora(elemento: ElementoCliente, ids: number[]): Promise<ResumenClientesAhora> {
    return this.conConexion(async (con, doc) => {
      const out: ResumenClientesAhora = { enviados: 0, omitidos: 0, errores: 0, detalle: [] };
      for (const id of ids) {
        const r = await this.clientes.enviarCliente(con, elemento, id, doc);
        if (r.accion === 'omitido') out.omitidos++;
        else if (r.ok) out.enviados++;
        else out.errores++;
        out.detalle.push(`${id}: ${r.accion}${r.error ? ` (${r.error})` : ''}`);
      }
      return out;
    });
  }

  /** "Enviar pendientes" de clientes (syncPendingCustomers(120)). */
  enviarClientesPendientesAhora(): Promise<ResumenClientesEnviados> {
    return this.conConexion((con, doc) => this.clientes.enviarPendientes(con, doc, 100));
  }

  /** "Sincronizar" de las promociones elegidas. */
  enviarPromocionesAhora(ids: number[]): Promise<ResumenPromocionesEnviadas> {
    return this.conConexion((con) => this.clientes.enviarVarias(con, ids));
  }

  /** "Enviar las activas" de promociones.php. */
  enviarPromocionesActivasAhora(): Promise<ResumenPromocionesEnviadas> {
    return this.conConexion((con) => this.clientes.enviarActivas(con));
  }

  /** "Borrar de la tienda" de una promoción. */
  borrarPromocionAhora(id: number): Promise<ResultadoEnvioCliente> {
    return this.conConexion((con) => this.clientes.borrarPromocion(con, id));
  }

  /** Ejecuta con el candado; null si otro envío está en curso. */
  private conCandado<T>(trabajo: () => Promise<T>): Promise<T | null> {
    return this.consultas.sesion(async (s) => {
      try {
        await s.bloquear(CANDADO_ENVIO, 0);
      } catch {
        return null;
      }
      try {
        return await trabajo();
      } finally {
        await s.soltar(CANDADO_ENVIO).catch(() => null);
      }
    });
  }
}

/** Resultado de enviar ya unos clientes, con el detalle por id. */
export interface ResumenClientesAhora extends ResumenClientesEnviados {
  detalle: string[];
}

const ocupado = () =>
  new ConflictException({ error: 'Ya hay un envío a la tienda en curso; intente en un momento.' });
