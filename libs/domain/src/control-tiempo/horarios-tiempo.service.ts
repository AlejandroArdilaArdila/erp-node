import { Injectable } from '@nestjs/common';
import { HorariosTiempoRepositorio } from './horarios-tiempo.repositorio.js';
import { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';

export type EstadoHorario = 'configurado' | 'rotativo' | 'falta';

export interface HorarioEmpleadoFila {
  id: number;
  nombre: string;
  login: string;
  estado: EstadoHorario;
  detalle: string;
}

/**
 * Control de tiempo · Estado de horarios (reemplaza custom/integrostime/horarios_list.php): quién
 * tiene jornada de nómina, quién es rotativo (usa Turnos) y a quién le falta. Corrige el ERP
 * actual: la consulta unía llx_iac_schedule_profile, que solo existe con integrosac instalado, y
 * sin esa tabla (mercaboy) la lista salía vacía; con varias jornadas un empleado salía repetido.
 */
@Injectable()
export class HorariosTiempoService {
  constructor(
    private readonly repositorio: HorariosTiempoRepositorio,
    private readonly registros: RegistrosTiempoRepositorio,
  ) {}

  async estado(entity: number): Promise<HorarioEmpleadoFila[]> {
    const conPerfiles = await this.registros.tablaExiste('iac_schedule_profile');
    return (await this.repositorio.jornadas(entity, conPerfiles)).map((j) => ({
      id: j.id,
      nombre: j.nombre,
      login: j.login,
      ...(j.rotativo
        ? {
            estado: 'rotativo' as const,
            detalle: 'Rotativo: el horario fijo no aplica, se maneja día a día en Turnos',
          }
        : j.configurada
          ? {
              estado: 'configurado' as const,
              detalle: j.perfil ? `Perfil: ${j.perfil}` : `${j.franjas} franja(s) propia(s)`,
            }
          : { estado: 'falta' as const, detalle: 'Sin horario configurado' }),
    }));
  }
}
