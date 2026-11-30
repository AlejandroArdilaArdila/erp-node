import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard } from '@erp/domain/auth';
import { ConsultasDinamicasService } from '@erp/domain/informes';
import {
  entradaLaravel,
  LimiteSolicitudes,
  LimiteSolicitudesGuard,
  phpEnteroDeEntrada,
} from '@erp/shared';

/** `int $rowid` de la ruta de Laravel: otro valor no coincide (404). */
function idDeRuta(valor: string): number {
  if (!/^\d+$/.test(valor)) throw new NotFoundException();
  return Number(valor);
}

/** Consultas dinámicas del módulo informes para la App (InformeDinamicoController de apipos). */
@ApiTags('InformeDinamico')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos/consultadinamica/consultas')
@UseGuards(LimiteSolicitudesGuard, ApiKeyGuard)
export class ConsultasDinamicasController {
  constructor(private readonly consultas: ConsultasDinamicasService) {}

  @Get()
  @ApiOperation({ summary: 'Consultas dinámicas marcadas para la App' })
  listar(@Query('app') app: unknown) {
    return this.consultas.listar(app);
  }

  @Get(':rowid')
  @ApiOperation({ summary: 'Detalle de una consulta: columnas y entradas' })
  obtener(@Param('rowid') rowid: string) {
    return this.consultas.obtener(idDeRuta(rowid));
  }

  @Post(':rowid/ejecutar')
  @HttpCode(200)
  @LimiteSolicitudes(60)
  @ApiOperation({
    summary: 'Ejecuta la consulta (solo lectura) con entradas, paginación, orden y búsqueda',
  })
  ejecutar(@Param('rowid') rowid: string, @Query() q: unknown, @Body() c: unknown) {
    if (rowid === 'ejecutar') throw new NotFoundException();
    return this.consultas.ejecutar(idDeRuta(rowid), entradaLaravel(q, c));
  }

  @Post('ejecutar')
  @HttpCode(200)
  @LimiteSolicitudes(60)
  @ApiOperation({ summary: 'Ejecuta la consulta indicada en el cuerpo (rowid)' })
  ejecutarPorCuerpo(@Query() q: unknown, @Body() c: unknown) {
    const entrada = entradaLaravel(q, c);
    const rowid = phpEnteroDeEntrada(entrada.rowid ?? 0);
    if (rowid <= 0) {
      throw new HttpException(
        { error: "El campo 'rowid' es obligatorio." },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.consultas.ejecutar(rowid, entrada);
  }
}
