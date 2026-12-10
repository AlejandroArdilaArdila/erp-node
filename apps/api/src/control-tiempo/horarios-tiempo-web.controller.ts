import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { type HorarioEmpleadoFila, HorariosTiempoService } from '@erp/domain/control-tiempo';

/** Control de tiempo · Estado de horarios (reemplaza custom/integrostime/horarios_list.php). */
@ApiTags('Web: control de tiempo')
@Controller('web/control-tiempo/horarios')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrostime.admin.read')
export class HorariosTiempoWebController {
  constructor(private readonly horarios: HorariosTiempoService) {}

  @Get()
  @ApiOperation({
    summary: 'Jornada de cada usuario activo: configurada, rotativo o sin configurar',
  })
  estado(@UsuarioActual() actor: UsuarioAutenticado): Promise<HorarioEmpleadoFila[]> {
    return this.horarios.estado(actor.entity);
  }
}
