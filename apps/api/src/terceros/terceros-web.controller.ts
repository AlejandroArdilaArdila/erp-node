import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PermisoWeb, SesionWebGuard } from '@erp/domain/auth';
import { ListadoTercerosService, type TerceroFila } from '@erp/domain/terceros';

/** Terceros de la aplicación web (apps/web, ADR 0009). API nueva, no el contrato de apipos. */
@ApiTags('Web: terceros')
@Controller('web/terceros')
@UseGuards(SesionWebGuard)
@PermisoWeb('societe.lire')
export class TercerosWebController {
  constructor(private readonly listado: ListadoTercerosService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de terceros paginado, filtrado y ordenado (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'nombre', descendente: false },
        filtros: [
          { campo: 'nombre', operador: 'contiene', valores: ['pérez'] },
          { campo: 'naturaleza', operador: 'igual', valores: ['cliente', 'proveedor'] },
          { campo: 'fechaCreacion', operador: 'mayorIgual', valores: ['2026-01-01'] },
        ],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: TerceroFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  @ApiResponse({ status: 403, description: 'Sin el permiso societe.lire' })
  consulta(@Body() cuerpo: unknown): Promise<{ filas: TerceroFila[]; total: number }> {
    return this.listado.consultar(cuerpo);
  }
}
