import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type EdadDocumentoFila,
  EdadesService,
  type EdadPorTerceroFila,
  type EdadProyeccionFila,
  type FichaTerceroEdades,
  type SemanaProyeccion,
  type TotalesEdades,
  type TotalesPorTercero,
  type TotalesProyeccion,
} from '@erp/domain/informes';

const VER_CLIENTES = 'informes.informes.ver_informe_edades_terceros';
const VER_PROVEEDORES = 'informes.informes.ver_informe_edades_proveedor';

const EJEMPLO_DOCUMENTO = {
  desde: 0,
  cantidad: 50,
  orden: { campo: 'diasMora', descendente: true },
  filtros: [{ campo: 'tercero', operador: 'contiene', valores: ['abc'] }],
  parametros: { fechaCorte: '2026-11-30' },
};
const EJEMPLO_AGRUPADO = {
  desde: 0,
  cantidad: 50,
  orden: { campo: 'saldo', descendente: true },
  filtros: [],
  parametros: { fechaCorte: '2026-11-30' },
};
const DESC_DOCUMENTO =
  '{ filas: [{ idAsiento, idDocumento, idTercero, cuenta, tercero, identificacion, documento, refProveedor (solo proveedores), fecha, fechaVencimiento, diasMora, valor, abono, valorVencido, valor1a30, valor31a60, valor61a90, valorMas90, estado, posibleRedondeo }], total, totales: { valor, valor1a30, valor31a60, valor61a90, valorMas90 }, corte } (montos como texto decimal). parametros: { fechaCorte?: "Y-m-d" (por defecto hoy), tercero?: id }';
const DESC_POR_TERCERO =
  '{ filas: [{ idTercero, tercero, identificacion, documentos, saldo, porVencer, vencido, notas, pctVencido, valor1a30, valor31a60, valor61a90, valorMas90, mayorMora, proximoVencimiento, calificacion, facturado12m, pagado12m, plazoPromedio, diasPago, ultimaFactura, ultimoPago, cupo, pctCupo }], total, totales, corte }';
const DESC_PROYECCION =
  '{ filas: [{ idTercero, tercero, identificacion, saldo, vencido, semana1…semana8, posterior, sinVencimiento, notas }], total, totales, corte, semanas: { semana1: { desde, hasta }, … } }';

type RespDocumento = {
  filas: EdadDocumentoFila[];
  total: number;
  totales: TotalesEdades;
  corte: string;
};
type RespPorTercero = {
  filas: EdadPorTerceroFila[];
  total: number;
  totales: TotalesPorTercero;
  corte: string;
};
type RespProyeccion = {
  filas: EdadProyeccionFila[];
  total: number;
  totales: TotalesProyeccion;
  corte: string;
  semanas: Record<string, SemanaProyeccion>;
};

/**
 * Edades de cartera de clientes y proveedores de la aplicación web (apps/web, ADR 0009). Solo
 * consulta. Reemplaza custom/informes EdadestercerosApi (la exportación sigue en Dolibarr).
 */
@ApiTags('Web: edades de cartera')
@Controller('web/informes/edades')
@UseGuards(SesionWebGuard)
export class InformesEdadesWebController {
  constructor(private readonly edades: EdadesService) {}

  // ── Clientes ─────────────────────────────────────────────────────────────────────────────

  @Post('clientes/consulta')
  @HttpCode(200)
  @PermisoWeb(VER_CLIENTES)
  @ApiOperation({ summary: 'Edades de cartera de clientes por documento (grilla + totales)' })
  @ApiBody({ schema: { example: EJEMPLO_DOCUMENTO } })
  @ApiResponse({ status: 200, description: DESC_DOCUMENTO })
  @ApiResponse({
    status: 400,
    description: '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }',
  })
  clientes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<RespDocumento> {
    return this.edades.porDocumento('clientes', actor.entity, cuerpo);
  }

  @Post('clientes/por-tercero')
  @HttpCode(200)
  @PermisoWeb(VER_CLIENTES)
  @ApiOperation({ summary: 'Estudio de cartera de clientes por tercero' })
  @ApiBody({ schema: { example: EJEMPLO_AGRUPADO } })
  @ApiResponse({ status: 200, description: DESC_POR_TERCERO })
  clientesPorTercero(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<RespPorTercero> {
    return this.edades.porTercero('clientes', actor.entity, cuerpo);
  }

  @Post('clientes/proyeccion')
  @HttpCode(200)
  @PermisoWeb(VER_CLIENTES)
  @ApiOperation({ summary: 'Proyección de vencimientos de clientes por semana' })
  @ApiBody({ schema: { example: EJEMPLO_AGRUPADO } })
  @ApiResponse({ status: 200, description: DESC_PROYECCION })
  clientesProyeccion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<RespProyeccion> {
    return this.edades.proyeccion('clientes', actor.entity, cuerpo);
  }

  @Get('clientes/terceros/:id')
  @PermisoWeb(VER_CLIENTES)
  @ApiOperation({
    summary: 'Ficha del cliente en el informe: datos, resumen, pagos de 12 meses y mes a mes',
  })
  @ApiQuery({ name: 'fechaCorte', required: false, example: '2026-11-30' })
  @ApiResponse({ status: 404, description: '{ error: "Tercero no encontrado." }' })
  fichaCliente(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('fechaCorte') fechaCorte?: string,
  ): Promise<FichaTerceroEdades> {
    return this.edades.ficha('clientes', actor.entity, id, fechaCorte);
  }

  // ── Proveedores ──────────────────────────────────────────────────────────────────────────

  @Post('proveedores/consulta')
  @HttpCode(200)
  @PermisoWeb(VER_PROVEEDORES)
  @ApiOperation({ summary: 'Edades de cartera de proveedores por documento (grilla + totales)' })
  @ApiBody({ schema: { example: EJEMPLO_DOCUMENTO } })
  @ApiResponse({ status: 200, description: DESC_DOCUMENTO })
  @ApiResponse({
    status: 400,
    description: '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }',
  })
  proveedores(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<RespDocumento> {
    return this.edades.porDocumento('proveedores', actor.entity, cuerpo);
  }

  @Post('proveedores/por-tercero')
  @HttpCode(200)
  @PermisoWeb(VER_PROVEEDORES)
  @ApiOperation({ summary: 'Estudio de cartera de proveedores por tercero' })
  @ApiBody({ schema: { example: EJEMPLO_AGRUPADO } })
  @ApiResponse({ status: 200, description: DESC_POR_TERCERO })
  proveedoresPorTercero(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<RespPorTercero> {
    return this.edades.porTercero('proveedores', actor.entity, cuerpo);
  }

  @Post('proveedores/proyeccion')
  @HttpCode(200)
  @PermisoWeb(VER_PROVEEDORES)
  @ApiOperation({ summary: 'Proyección de pagos a proveedores por semana' })
  @ApiBody({ schema: { example: EJEMPLO_AGRUPADO } })
  @ApiResponse({ status: 200, description: DESC_PROYECCION })
  proveedoresProyeccion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<RespProyeccion> {
    return this.edades.proyeccion('proveedores', actor.entity, cuerpo);
  }

  @Get('proveedores/terceros/:id')
  @PermisoWeb(VER_PROVEEDORES)
  @ApiOperation({
    summary: 'Ficha del proveedor en el informe: datos, resumen, pagos de 12 meses y mes a mes',
  })
  @ApiQuery({ name: 'fechaCorte', required: false, example: '2026-11-30' })
  @ApiResponse({ status: 404, description: '{ error: "Tercero no encontrado." }' })
  fichaProveedor(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('fechaCorte') fechaCorte?: string,
  ): Promise<FichaTerceroEdades> {
    return this.edades.ficha('proveedores', actor.entity, id, fechaCorte);
  }
}
