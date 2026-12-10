import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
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
  type FichaListaMateriales,
  type ListaMaterialesFila,
  ListasMaterialesService,
} from '@erp/domain/fabricacion';

/**
 * Listas de materiales de la aplicación web (área Product Manager, fase 2a): solo lectura. API
 * nueva, no el contrato de apipos.
 */
@ApiTags('Web: fabricación')
@Controller('web/fabricacion/listas-materiales')
@UseGuards(SesionWebGuard)
@PermisoWeb('bom.read')
export class ListasMaterialesWebController {
  constructor(private readonly listas: ListasMaterialesService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Listado de listas de materiales paginado, filtrado y ordenado (grilla)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'ref', descendente: false },
        filtros: [
          { campo: 'estado', operador: 'igual', valores: ['1'] },
          { campo: 'producto', operador: 'contiene', valores: ['combo'] },
        ],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: ListaMaterialesFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ListaMaterialesFila[]; total: number }> {
    return this.listas.consultar(actor.entity, cuerpo);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Ficha: cabecera, productos, servicios y costo',
    description:
      'Costo como el ERP clásico: componentes a precio de costo, PMP o menor precio de proveedor, ' +
      'con la eficiencia (merma) y las sublistas; servicios por horas × tarifa del puesto de ' +
      'trabajo o por la duración del servicio. Un producto que ya no existe sale con ' +
      'existeProducto = false.',
  })
  @ApiResponse({ status: 404, description: '{ error: "La lista de materiales no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.listas.ficha(actor.entity, id);
  }
}
