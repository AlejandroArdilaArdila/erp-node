import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { CanalTiempoReal } from '@erp/domain/tiempo-real';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { NotificacionesRepositorio } from './notificaciones.repositorio.js';

const ENTIDAD = 1;

export interface Aviso {
  titulo: string;
  mensaje: string;
  /** Ruta relativa a la raíz de Dolibarr que abre la campana. */
  url: string | null;
  /** Icono de Font Awesome (fa-lock) y color (#3bbfa8) con que la campana lo muestra. */
  icono: string;
  color: string;
}

/** Título truncado a 250 caracteres como dol_trunc(..., 250): con "…" al final. */
function truncar(texto: string, maximo: number): string {
  const letras = [...texto];
  return letras.length > maximo ? `${letras.slice(0, maximo).join('')}…` : texto;
}

/**
 * Avisos a usuarios por la campana del inicio (dashboardNotificar de custom/informes, canal
 * 'app'): una fila en llx_informes_notificacion y, si el usuario está conectado, el evento
 * NotificacionIntegros por el socket.
 */
@Injectable()
export class NotificacionesService {
  private readonly logger = new Logger(NotificacionesService.name);

  constructor(
    private readonly repositorio: NotificacionesRepositorio,
    private readonly canal: CanalTiempoReal,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Avisa una sola vez por clave y usuario: la huella es md5("clave|idUsuario"), la misma que usa
   * integros, así no se repite un aviso que ya mandó el cron de Dolibarr. Devuelve a cuántos se
   * envió.
   */
  async avisarUnaVez(usuarios: readonly number[], aviso: Aviso, clave: string): Promise<number> {
    let enviados = 0;
    for (const idUsuario of usuarios) {
      const hash = createHash('md5').update(`${clave}|${idUsuario}`).digest('hex');
      if (await this.repositorio.existe(idUsuario, hash)) continue;
      const titulo = truncar(aviso.titulo, 250);
      const id = await this.repositorio.insertar({
        entidad: ENTIDAD,
        idUsuario,
        titulo,
        mensaje: aviso.mensaje,
        url: aviso.url,
        icono: aviso.icono,
        color: aviso.color,
        hash,
        fecha: formatearFechaHora(this.reloj.ahora()),
      });
      enviados++;
      this.emitir(idUsuario, { rowid: id, ...aviso, titulo, url: aviso.url ?? '' });
    }
    return enviados;
  }

  /** El socket es un extra: si falla, el aviso ya quedó en la bandeja. */
  private emitir(idUsuario: number, datos: Record<string, unknown>): void {
    try {
      this.canal.emitirAUsuario(idUsuario, 'NotificacionIntegros', datos);
    } catch (err) {
      this.logger.debug({ err }, 'No se pudo emitir la notificación por el socket');
    }
  }
}
