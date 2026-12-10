import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { z } from 'zod';
import { type DiaTiempo, diasPeriodo, resumenDiario, resumenMensual } from './calculo-tiempo.js';
import {
  camposIntentoTiempo,
  camposRegistroTiempo,
  type EmpleadoTiempo,
  type IntentoTiempoFila,
  type PeriodoTiempo,
  type RegistroTiempoFila,
  RegistrosTiempoRepositorio,
  type TarjetasTiempo,
  type TipoMarcacion,
} from './registros-tiempo.repositorio.js';

/** Máximo de días de los resúmenes por día y por empleado (se calculan completos). */
export const MAX_DIAS_RESUMEN_TIEMPO = 186;

const FECHA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const PERIODO = z
  .object({
    desde: FECHA,
    hasta: FECHA,
    empleado: z.coerce.number().int().positive().optional(),
    rotativo: z.enum(['0', '1']).optional(),
  })
  .refine((p) => p.desde <= p.hasta, 'La fecha inicial es posterior a la final');

export interface DiaTiempoFila extends DiaTiempo {
  empleado: string;
  login: string;
}
export interface MesTiempoFila {
  idUsuario: number;
  empleado: string;
  login: string;
  dias: number;
  horasNetas: number;
  horasSemana: number;
  porcentaje: number | null;
}

/** Valida el período de la cabecera (query string). */
export function periodoTiempo(entrada: unknown): PeriodoTiempo {
  const r = PERIODO.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: `Período inválido${p ? ` (${p.path.join('.') || 'período'}: ${p.message})` : ''}.`,
    });
  }
  return {
    desde: r.data.desde,
    hasta: r.data.hasta,
    idUsuario: r.data.empleado ?? null,
    rotativo: r.data.rotativo === undefined ? null : r.data.rotativo === '1' ? 1 : 0,
  };
}

/**
 * Control de tiempo · Registros (reemplaza custom/integrostime/registros_list.php y su AJAX):
 * marcaciones por día, resumen por día y por empleado, intentos y anular una marcación.
 * Importar eventos del lector sigue en el ERP actual.
 */
@Injectable()
export class RegistrosTiempoService {
  constructor(private readonly repositorio: RegistrosTiempoRepositorio) {}

  async catalogos(
    entity: number,
  ): Promise<{ tipos: TipoMarcacion[]; empleados: EmpleadoTiempo[] }> {
    const [tipos, empleados] = await Promise.all([
      this.repositorio.tipos(),
      this.repositorio.empleados(entity),
    ]);
    return { tipos, empleados };
  }

  /** Tipos de marcación (para mostrar el nombre del tipo de cada fila). */
  tipos(): Promise<TipoMarcacion[]> {
    return this.repositorio.tipos();
  }

  private async valoresTipo(): Promise<string[]> {
    return (await this.repositorio.tipos()).map((t) => String(t.id));
  }

  tarjetas(p: PeriodoTiempo): Promise<TarjetasTiempo> {
    return this.repositorio.tarjetas(p.desde, p.hasta);
  }

  async registros(
    p: PeriodoTiempo,
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: RegistroTiempoFila[]; total: number }> {
    const tipos = await this.valoresTipo();
    return this.repositorio.registros(
      p,
      entity,
      tipos,
      validarConsulta(camposRegistroTiempo(tipos), entrada),
    );
  }

  async intentos(
    p: PeriodoTiempo,
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: IntentoTiempoFila[]; total: number }> {
    const tipos = await this.valoresTipo();
    return this.repositorio.intentos(
      p,
      entity,
      tipos,
      validarConsulta(camposIntentoTiempo(tipos), entrada),
    );
  }

  private async dias(p: PeriodoTiempo, entity: number) {
    if (diasPeriodo(p.desde, p.hasta) > MAX_DIAS_RESUMEN_TIEMPO) {
      throw new BadRequestException({
        error: `El resumen admite hasta ${MAX_DIAS_RESUMEN_TIEMPO} días; acorte el período.`,
      });
    }
    const { marcas, empleados } = await this.repositorio.marcas(p, entity);
    return { dias: resumenDiario(marcas), empleados: new Map(empleados.map((e) => [e.id, e])) };
  }

  /** Un día por fila (vista semanal del ERP actual), por empleado y fecha. */
  async porDia(p: PeriodoTiempo, entity: number): Promise<DiaTiempoFila[]> {
    const { dias, empleados } = await this.dias(p, entity);
    return dias
      .map((d) => ({
        ...d,
        empleado: empleados.get(d.idUsuario)?.nombre ?? '',
        login: empleados.get(d.idUsuario)?.login ?? '',
      }))
      .sort((a, b) => a.empleado.localeCompare(b.empleado, 'es') || a.fecha.localeCompare(b.fecha));
  }

  /** Un empleado por fila (vista mensual): días, horas netas y cumplimiento de la jornada. */
  async porEmpleado(p: PeriodoTiempo, entity: number): Promise<MesTiempoFila[]> {
    const { dias, empleados } = await this.dias(p, entity);
    const ids = [...empleados.keys()];
    const conPerfiles = await this.repositorio.tablaExiste('iac_schedule_segment');
    const horas = await this.repositorio.horasSemana(ids, conPerfiles);
    return resumenMensual(dias, horas, p.desde, p.hasta)
      .map((m) => ({
        ...m,
        empleado: empleados.get(m.idUsuario)?.nombre ?? '',
        login: empleados.get(m.idUsuario)?.login ?? '',
      }))
      .sort((a, b) => a.empleado.localeCompare(b.empleado, 'es'));
  }

  /** Anular una marcación (el ERP actual respondía "ok" aunque no existiera). */
  async anular(id: number): Promise<{ ok: true }> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException({ error: 'Registro inválido.' });
    }
    if (!(await this.repositorio.anular(id))) {
      throw new NotFoundException({ error: 'La marcación no existe o ya estaba eliminada.' });
    }
    return { ok: true };
  }
}
