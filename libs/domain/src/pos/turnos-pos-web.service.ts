import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { escaparHtmlDolibarr } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ConfiguracionPosWebRepositorio } from './configuracion-pos-web.repositorio.js';
import { type FilaTurno, TurnosPosWebRepositorio } from './turnos-pos-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/turnosPos.php';
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface TurnoWeb {
  id: number;
  nombre: string;
  horaInicio: string;
  horaFin: string;
  activo: boolean;
  usos: number;
}

const esquema = z.object({
  nombre: z
    .string()
    .transform(sinHtml)
    .refine((v) => v.length <= 60, 'El nombre admite máximo 60 caracteres'),
  horaInicio: z.string(),
  horaFin: z.string(),
  activo: z.boolean().optional().default(true),
});

/**
 * GETPOST(…, 'alphanohtml') de Dolibarr, como recibe integros el nombre: sin etiquetas HTML ni
 * comillas dobles, ni secuencias como ../ o entidades numéricas de & / \ ".
 */
export function sinHtml(v: string): string {
  let out = v.trim();
  for (;;) {
    const antes = out;
    out = out
      .replace(/<[^>]*>/g, '')
      .trim()
      .replace(/\\([0-9xu])/g, '/$1')
      .replace(
        /\.\.\/|\.\.\\|&#0000038|&#38|&#x26|&quot|"|&#0000034|&#34|&#x22|&#0000047|&#47|&#x2F|&#0000092|&#92|&#x5C/gi,
        '',
      );
    if (out === antes) return out;
  }
}

/** date('g:i A') de PHP: "6:00 AM", "12:30 PM". */
function hora12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
/** Texto de la auditoría (integrosConfigPosTabsFoto, sección Turnos). */
const textoAuditoria = (x: FilaTurno) =>
  `${x.nombre} · ${x.hora_inicio} a ${x.hora_fin} · ${x.activo === 1 ? 'activo' : 'inactivo'}`;
const aWeb = (x: FilaTurno): TurnoWeb => ({
  id: x.rowid,
  nombre: x.nombre,
  horaInicio: x.hora_inicio,
  horaFin: x.hora_fin,
  activo: x.activo === 1,
  usos: x.usos,
});

/**
 * Turnos del POS (custom/integrospos/admin/turnosPos.php): nombre y horario; el POS los ofrece al
 * abrir caja. Solo administradores. Auditoría config_pos (pestaña turnos) y aviso TurnoCambiado
 * (entidad turno) con el turno, como iposTurnosEmitir.
 *
 * Corrige integrospos:
 *  - Editar, activar o eliminar un turno que no existe respondía "correctamente": ahora 404.
 *  - Eliminar un turno usado en aperturas de caja las dejaba apuntando a nada: ahora se pide
 *    desactivarlo.
 *  - Activar / desactivar invertía el valor (dos clics a la vez se anulaban): ahora se guarda el
 *    valor pedido.
 *  - Un nombre de más de 60 caracteres era un error de base de datos.
 *  - El chequeo de horas repetidas no estaba en una transacción: ahora se bloquea.
 */
@Injectable()
export class TurnosPosWebService {
  constructor(
    private readonly repositorio: TurnosPosWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador configura los turnos.' });
    }
  }

  async listar(actor: UsuarioAutenticado): Promise<TurnoWeb[]> {
    this.exigirAdmin(actor);
    return (await this.repositorio.listar(ENTIDAD)).map(aWeb);
  }

  async guardar(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
  ): Promise<{ turnos: TurnoWeb[]; mensaje: string }> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    const invalido = 'Debe indicar un nombre y horas de inicio/fin válidas.';
    if (!p.success) {
      const e = p.error.issues[0];
      throw new BadRequestException({ error: e?.code === 'custom' ? `${e.message}.` : invalido });
    }
    const d = p.data;
    if (d.nombre === '' || !HORA.test(d.horaInicio) || !HORA.test(d.horaFin)) {
      throw new BadRequestException({ error: invalido });
    }
    if (d.horaInicio === d.horaFin) {
      throw new BadRequestException({
        error: 'La hora de inicio y la hora de fin no pueden ser iguales.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const despues = await this.transacciones.ejecutar(async (tx) => {
      let antes: FilaTurno | null = null;
      if (id !== null) {
        antes = await this.repositorio.unoParaCambiar(tx, ENTIDAD, id);
        if (!antes) throw new NotFoundException({ error: 'Turno no encontrado.' });
      }
      if (
        await this.repositorio.horaRepetida(tx, {
          entidad: ENTIDAD,
          excepto: id ?? 0,
          inicio: d.horaInicio,
          fin: d.horaFin,
        })
      ) {
        throw new BadRequestException({
          error: 'Ya existe otro turno con la misma hora de inicio o de fin.',
        });
      }
      const datos = {
        nombre: d.nombre,
        inicio: d.horaInicio,
        fin: d.horaFin,
        activo: d.activo,
        ahora,
      };
      let nuevoId = id ?? 0;
      if (id === null) {
        nuevoId = await this.repositorio.crear(tx, {
          ...datos,
          entidad: ENTIDAD,
          idUsuario: actor.id,
        });
      } else {
        await this.repositorio.actualizar(tx, { ...datos, id });
      }
      return this.auditar(tx, actor, ahora, antes, nuevoId);
    });
    if (despues) this.avisarCajas(id === null ? 'create' : 'modify', despues);
    return {
      turnos: await this.listar(actor),
      mensaje: id === null ? 'Turno creado correctamente.' : 'Turno actualizado correctamente.',
    };
  }

  async activar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ turnos: TurnoWeb[]; mensaje: string }> {
    this.exigirAdmin(actor);
    const p = z.object({ activo: z.boolean() }).safeParse(cuerpo);
    if (!p.success) throw new BadRequestException({ error: 'Turno inválido.' });
    const activo = p.data.activo;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const despues = await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.unoParaCambiar(tx, ENTIDAD, id);
      if (!antes) throw new NotFoundException({ error: 'Turno no encontrado.' });
      if ((antes.activo === 1) === activo) return null;
      await this.repositorio.ponerActivo(tx, { id, activo, ahora });
      return this.auditar(tx, actor, ahora, antes, id);
    });
    if (despues) this.avisarCajas('toggle', despues);
    return { turnos: await this.listar(actor), mensaje: 'Estado del turno actualizado.' };
  }

  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ turnos: TurnoWeb[]; mensaje: string }> {
    this.exigirAdmin(actor);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const antes = await this.transacciones.ejecutar(async (tx) => {
      const x = await this.repositorio.unoParaCambiar(tx, ENTIDAD, id);
      if (!x) throw new NotFoundException({ error: 'Turno no encontrado.' });
      if (x.usos > 0) {
        throw new ConflictException({
          error: `El turno "${x.nombre}" está en ${x.usos} apertura(s) de caja: desactívelo en lugar de eliminarlo.`,
        });
      }
      await this.repositorio.eliminar(tx, id);
      await this.auditar(tx, actor, ahora, x, null);
      return x;
    });
    this.avisarCajas('delete', antes);
    return { turnos: await this.listar(actor), mensaje: 'Turno eliminado.' };
  }

  /** Audita antes / después y devuelve el turno como quedó (null si se eliminó). */
  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaTurno | null,
    idDespues: number | null,
  ): Promise<FilaTurno | null> {
    const despues =
      idDespues === null
        ? null
        : ((await this.repositorio.listar(ENTIDAD, tx)).find((x) => x.rowid === idDespues) ?? null);
    const fila = despues ?? antes;
    const a = antes ? textoAuditoria(antes) : '';
    const d = despues ? textoAuditoria(despues) : '';
    if (fila && a !== d) {
      await this.auditoria.registrarAuditoria(tx, {
        entidad: ENTIDAD,
        idUsuario: actor.id,
        ahora,
        cambios: [
          { campo: `turno_${fila.rowid}`, etiqueta: `Turno #${fila.rowid}`, antes: a, despues: d },
        ],
        card: CARD,
      });
    }
    return despues;
  }

  /** iposTurnosEmitir → integrospos_wss_emit_turno: evento TurnoCambiado con el turno. */
  private avisarCajas(tipo: 'create' | 'modify' | 'toggle' | 'delete', x: FilaTurno): void {
    const etiqueta = {
      create: 'Turno creado',
      modify: 'Turno modificado',
      toggle: x.activo === 1 ? 'Turno activado' : 'Turno desactivado',
      delete: 'Turno eliminado',
    }[tipo];
    const nombre = escaparHtmlDolibarr(x.nombre);
    this.avisos.avisar({
      evento: 'TurnoCambiado',
      tipo,
      entidad: 'turno',
      datos: {
        type: tipo,
        mensaje: `${etiqueta}: <b>${nombre}</b> — <i>${hora12(x.hora_inicio)} a ${hora12(x.hora_fin)}</i>`,
        turno: {
          rowid: x.rowid,
          nombre: x.nombre,
          hora_inicio: x.hora_inicio,
          hora_fin: x.hora_fin,
          activo: x.activo,
        },
      },
    });
  }
}
