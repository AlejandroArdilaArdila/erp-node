import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConsultasPdoLegado } from '@erp/database';
import { AppConfig } from '@erp/shared';
import { CorreoService } from './correo.service.js';

/** Una sola vuelta a la vez entre todas las instancias (GET_LOCK). */
const CANDADO = 'cola-correo';
/** Correos por vuelta (el resto sale en la siguiente). */
const POR_VUELTA = 50;

/**
 * Cola de correo: cada CORREO_COLA_INTERVALO_SEGUNDOS envía los correos listos y programa los
 * reintentos. Al encolar se despierta enseguida, así el usuario no espera al intervalo.
 */
@Injectable()
export class ColaCorreoService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ColaCorreo');
  private temporizador: NodeJS.Timeout | null = null;
  private enCurso: Promise<void> | null = null;
  private otraVuelta = false;
  private apagando = false;

  constructor(
    private readonly correo: CorreoService,
    private readonly consultas: ConsultasPdoLegado,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.correoCola) return;
    this.correo.alEncolar(() => this.despertar());
    this.temporizador = setInterval(
      () => this.despertar(),
      this.config.correoColaIntervaloSegundos * 1000,
    );
    this.temporizador.unref();
    this.despertar();
  }

  async onApplicationShutdown(): Promise<void> {
    this.apagando = true;
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.enCurso?.catch(() => null);
  }

  /** Corre una vuelta; si ya hay una, deja pedida otra al terminar. */
  despertar(): void {
    if (this.apagando) return;
    if (this.enCurso) {
      this.otraVuelta = true;
      return;
    }
    this.enCurso = (async () => {
      do {
        this.otraVuelta = false;
        try {
          await this.vuelta();
        } catch (error) {
          this.logger.error({ err: error }, 'La cola de correo falló');
        }
      } while (this.otraVuelta && !this.apagando);
    })().finally(() => {
      this.enCurso = null;
    });
  }

  /** Envía los listos con el candado; los errores de cada correo quedan en su fila. */
  async vuelta(): Promise<void> {
    await this.consultas.sesion(async (s) => {
      try {
        await s.bloquear(CANDADO, 0);
      } catch {
        return;
      }
      try {
        const ids = await this.correo.listos(POR_VUELTA);
        let enviados = 0;
        let fallidos = 0;
        let reintentos = 0;
        for (const id of ids) {
          if (this.apagando) break;
          const r = await this.correo.enviarUno(id);
          if (r === 'enviado') enviados++;
          else if (r === 'fallido') fallidos++;
          else if (r === 'pendiente') reintentos++;
        }
        if (ids.length > 0) {
          this.logger.log(
            `Correo: ${enviados} enviados, ${reintentos} para reintentar, ${fallidos} fallidos.`,
          );
        }
        if (ids.length === POR_VUELTA) this.otraVuelta = true;
      } finally {
        await s.soltar(CANDADO).catch(() => null);
      }
    });
  }
}
