import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type FichaPuestoTrabajo,
  type OpcionesPuestoTrabajo,
  type PuestoTrabajoFila,
  PuestosTrabajoService,
} from '@erp/domain/fabricacion';

const EJEMPLO = {
  ref: '',
  etiqueta: 'Ensamble',
  tipo: 'BOTH',
  operarios: 2,
  tarifaOperario: '12500',
  tarifaMaquina: '3000.5',
  grupos: [8],
  recursos: [],
};

/**
 * Puestos de trabajo de la aplicación web (área Product Manager, fase 3; reemplaza
 * workstation/workstation_list.php y workstation_card.php del ERP clásico). Ver con
 * workstation.workstation.read, crear / editar / activar con .write y eliminar con .delete. API
 * nueva, no el contrato de apipos.
 */
@ApiTags('Web: fabricación')
@Controller('web/fabricacion/puestos-trabajo')
@UseGuards(SesionWebGuard)
@PermisoWeb('workstation.workstation.read')
export class PuestosTrabajoWebController {
  constructor(private readonly puestos: PuestosTrabajoService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de puestos de trabajo paginado, filtrado y ordenado (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'ref', descendente: false },
        filtros: [{ campo: 'tipo', operador: 'igual', valores: ['HUMAN', 'BOTH'] }],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: PuestoTrabajoFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: PuestoTrabajoFila[]; total: number }> {
    return this.puestos.consultar(actor.entity, cuerpo);
  }

  @Get('opciones')
  @PermisoWeb('workstation.workstation.write')
  @ApiOperation({
    summary: 'Grupos de usuarios y recursos elegibles, y la referencia que tomaría uno nuevo',
    description:
      'siguienteRef es orientativa (WKSTATION-0001…): la definitiva se calcula al crear, bajo ' +
      'candado. null si el ERP clásico usa otra numeración (hay que escribir la referencia).',
  })
  opciones(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesPuestoTrabajo> {
    return this.puestos.opciones(actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha: datos, grupos de usuarios y recursos' })
  @ApiResponse({ status: 404, description: '{ error: "El puesto de trabajo no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaPuestoTrabajo> {
    return this.puestos.ficha(actor.entity, id);
  }

  @Post()
  @PermisoWeb('workstation.workstation.write')
  @ApiOperation({
    summary: 'Crear puesto de trabajo',
    description:
      'ref vacía: la siguiente de la numeración (WKSTATION-0001…). tipo: HUMAN, MACHINE o BOTH. ' +
      'estado: 1 activo (por defecto) o 0. Tarifas por hora como texto decimal (o null).',
  })
  @ApiBody({ schema: { example: { ...EJEMPLO, estado: 1 } } })
  @ApiResponse({ status: 400, description: '{ error: "La etiqueta es obligatoria." }' })
  @ApiResponse({
    status: 409,
    description: '{ error: "Ya existe un puesto de trabajo con la referencia …" }',
  })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<FichaPuestoTrabajo> {
    return this.puestos.crear(actor, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('workstation.workstation.write')
  @ApiOperation({
    summary: 'Editar puesto de trabajo',
    description: 'grupos y recursos omitidos se conservan; [] los quita todos.',
  })
  @ApiBody({ schema: { example: { ...EJEMPLO, ref: 'WKSTATION-0001' } } })
  @ApiResponse({ status: 404, description: '{ error: "El puesto de trabajo no existe." }' })
  @ApiResponse({
    status: 409,
    description: '{ error: "Ya existe un puesto de trabajo con la referencia …" }',
  })
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaPuestoTrabajo> {
    return this.puestos.editar(actor, id, cuerpo);
  }

  @Put(':id/estado')
  @PermisoWeb('workstation.workstation.write')
  @ApiOperation({ summary: 'Activar o desactivar el puesto de trabajo' })
  @ApiBody({ schema: { example: { activo: false } } })
  estado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaPuestoTrabajo> {
    return this.puestos.cambiarEstado(actor, id, cuerpo);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('workstation.workstation.delete')
  @ApiOperation({
    summary: 'Eliminar puesto de trabajo (con sus grupos y recursos)',
    description:
      'No se puede si lo usa una línea de lista de materiales, de orden de fabricación o un ' +
      'producto como puesto por defecto: 409 con el detalle en usos.',
  })
  @ApiResponse({
    status: 409,
    description:
      '{ error: "No se puede eliminar el puesto …: lo usan 2 líneas de listas de materiales…", usos }',
  })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.puestos.eliminar(actor, id);
  }
}
