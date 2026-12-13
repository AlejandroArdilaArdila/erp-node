import { Injectable, Logger } from '@nestjs/common';
import { CorreoService } from '@erp/domain/correo';
import { NotificacionesService } from '@erp/domain/informes';
import { Reloj } from '@erp/shared';
import { type CanalAviso } from './dotacion.js';
import {
  avisoEntregaRegistrada,
  avisoPeriodoAbierto,
  type Entrega,
  type MensajeAviso,
} from './dotacion-actas.reglas.js';
import { type ConfigDotacion } from './dotacion-config.reglas.js';
import { DotacionRepositorio } from './dotacion.repositorio.js';

/** Pantalla de entregas en Dolibarr (enlace de la campana y del correo). */
const URL_ENTREGAS = '/custom/nomina/dotacion_entregas.php';

const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Avisos de dotación (NominaDotacionAvisos de custom/nomina): a quienes entregan al abrir un
 * periodo y al empleado cuando se registra su entrega. Canal 'app' = campana del inicio
 * (NotificacionesService), 'email' = correo a la cola del módulo de correo (cuenta de nómina; CO4d).
 * Se mandan después del commit y nunca hacen fallar la operación. Los recordatorios diarios (cronRecordatorios)
 * siguen en la tarea programada de Dolibarr.
 */
@Injectable()
export class AvisosDotacion {
  private readonly logger = new Logger(AvisosDotacion.name);

  constructor(
    private readonly repo: DotacionRepositorio,
    private readonly notificaciones: NotificacionesService,
    private readonly correo: CorreoService,
    private readonly reloj: Reloj,
  ) {}

  private async enviar(
    entidad: number,
    usuarios: readonly number[],
    m: MensajeAviso,
    url: string | null,
    canal: CanalAviso,
    clave: string,
  ): Promise<number> {
    if (canal === 'no' || usuarios.length === 0) return 0;
    const canales = canal.split(',');
    let n = 0;
    if (canales.includes('app')) {
      try {
        n = await this.notificaciones.avisarUnaVez(
          usuarios,
          { ...m, url, icono: 'fas fa-tshirt', color: '#3bbfa8' },
          clave,
        );
      } catch (err) {
        this.logger.warn({ err }, 'Dotación: no se pudo dejar el aviso en la campana');
      }
    }
    if (canales.includes('email')) {
      const enlace = url ? `<p>Ver en el sistema: ${escapar(url)}</p>` : '';
      const html = `<p><b>${escapar(m.titulo)}</b></p><p>${escapar(m.mensaje).replace(/\n/g, '<br>')}</p>${enlace}`;
      for (const u of usuarios) {
        try {
          const para = await this.repo.correoUsuario(this.repo.ejecutorLectura(), u);
          if (!para) continue;
          await this.correo.encolar({
            entidad,
            idUsuario: null,
            tipo: 'nomina',
            para: [para],
            asunto: m.titulo,
            html,
          });
          if (!canales.includes('app')) n++;
        } catch (err) {
          this.logger.warn({ err }, 'Dotación: no se pudo enviar el aviso por correo');
        }
      }
    }
    return n;
  }

  /** Quiénes entregan: los elegidos o los que tienen el permiso de registrar entregas. */
  private async entregadores(config: ConfigDotacion, entidad: number): Promise<number[]> {
    if (config.avisos.entregadores.length > 0) return config.avisos.entregadores;
    return this.repo.conPermisoEntregar(this.repo.ejecutorLectura(), entidad);
  }

  /** Periodo recién abierto: a quienes entregan. */
  async periodoAbierto(
    config: ConfigDotacion,
    entidad: number,
    periodo: { rowid: number; label: string; fecha_limite: string },
    cuantos: number,
  ): Promise<void> {
    try {
      const usuarios = await this.entregadores(config, entidad);
      await this.enviar(
        entidad,
        usuarios,
        avisoPeriodoAbierto(periodo, cuantos),
        URL_ENTREGAS,
        config.avisos.aviso_entregadores,
        `nomina-dotacion-periodo-abierto-${periodo.rowid}`,
      );
    } catch (err) {
      this.logger.warn({ err }, 'Dotación: no se pudo avisar la apertura del periodo');
    }
  }

  /** Entrega registrada: al empleado (solo cuando pasa a entregada). */
  async entregaRegistrada(
    config: ConfigDotacion,
    entidad: number,
    entrega: Entrega,
    periodo: string,
  ) {
    try {
      await this.enviar(
        entidad,
        [entrega.fk_user],
        avisoEntregaRegistrada(entrega, periodo),
        null,
        config.avisos.aviso_empleado,
        `nomina-dotacion-entrega-${entrega.rowid}-${this.reloj.ahora().getTime()}`,
      );
    } catch (err) {
      this.logger.warn({ err }, 'Dotación: no se pudo avisar la entrega al empleado');
    }
  }
}
