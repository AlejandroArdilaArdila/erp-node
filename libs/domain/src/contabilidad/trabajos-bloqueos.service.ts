import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { AppConfig, formatearFecha, Reloj } from '@erp/shared';
import { CierreAutomaticoService } from './cierre-automatico.service.js';
import { OperacionBloqueosService } from './operacion-bloqueos.service.js';

/** Cada cuánto corre la vuelta (el cron de integros era cada 15 minutos). */
const INTERVALO_MS = 15 * 60_000;
/** Hora local desde la que corre la verificación diaria. */
const HORA_VERIFICACION = 2;
/** Hora local desde la que corre el cierre automático y sus avisos (una vez al día). */
const HORA_CIERRE = 6;
/** Con varias instancias de erp-node, una sola hace la vuelta. */
const CANDADO = 'bloqueos-periodos-trabajos';

/**
 * Trabajos de los bloqueos de periodos contables que integros dejaba al cron de Dolibarr (que en
 * este servidor nunca corrió): ejecutar los programados cuya hora llegó y volver a bloquear las
 * reaperturas vencidas, cada 15 minutos; verificar los vigentes contra su foto una vez al día (desde
 * las 2) y el cierre automático del mes anterior con sus avisos, una vez al día (desde las 6).
 * Se apaga con BLOQUEOS_TRABAJOS=false.
 */
@Injectable()
export class TrabajosBloqueosService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TrabajosBloqueosService.name);
  private temporizador: NodeJS.Timeout | null = null;
  private enCurso: Promise<void> | null = null;
  /** Día (local) de la última verificación completa. */
  private ultimaVerificacion = '';
  /** Día (local) del último cierre automático. */
  private ultimoCierre = '';

  constructor(
    private readonly operacion: OperacionBloqueosService,
    private readonly cierre: CierreAutomaticoService,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.bloqueosTrabajos) return;
    this.temporizador = setInterval(() => void this.vuelta(), INTERVALO_MS);
    this.temporizador.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.enCurso?.catch(() => undefined);
  }

  /** Una vuelta sin solaparse con la anterior; los errores se registran. */
  async vuelta(): Promise<void> {
    if (this.enCurso) return;
    this.enCurso = this.trabajar();
    try {
      await this.enCurso;
    } catch (err) {
      this.logger.error({ err }, 'Los trabajos de bloqueos de periodos fallaron');
    } finally {
      this.enCurso = null;
    }
  }

  private async trabajar(): Promise<void> {
    try {
      await this.transacciones.conBloqueo(CANDADO, () => this.pendientes(), 0);
    } catch (err) {
      // Otra instancia tiene el candado: le toca a ella.
      if ((err as { status?: number }).status !== 503) throw err;
    }
  }

  private async pendientes(): Promise<void> {
    const programados = await this.operacion.ejecutarProgramados();
    const vencidos = await this.operacion.rebloquearVencidos();
    if (programados || vencidos) {
      this.logger.warn({ programados, vencidos }, 'Bloqueos de periodos sin ejecutar');
    }
    const ahora = this.reloj.ahora();
    const hoy = formatearFecha(ahora);
    if (ahora.getHours() >= HORA_VERIFICACION && this.ultimaVerificacion !== hoy) {
      const conDiferencias = await this.operacion.verificarTodos();
      this.ultimaVerificacion = hoy;
      if (conDiferencias) {
        this.logger.warn(
          { conDiferencias },
          'Periodos bloqueados con diferencias frente a su foto',
        );
      }
    }
    // Se marca el día antes de terminar: si falla, se intenta mañana (como el cron diario)
    if (ahora.getHours() >= HORA_CIERRE && this.ultimoCierre !== hoy) {
      this.ultimoCierre = hoy;
      const { salida, errores } = await this.cierre.ejecutar();
      if (errores) this.logger.warn({ salida }, 'Cierre automático con errores');
      else this.logger.log({ salida }, 'Cierre automático');
    }
  }
}
