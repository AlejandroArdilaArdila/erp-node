import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type Apariencia,
  AparienciaService,
  SesionWebGuard,
  UsuarioActual,
  type TamanoLogoCuadrado,
  type UsuarioAutenticado,
} from '@erp/domain/auth';

/** Entidad de la pantalla de ingreso (sin sesión): la principal, como el login de Dolibarr. */
const ENTIDAD_PUBLICA = 1;

/**
 * Apariencia de la aplicación web: paleta de colores de la empresa y su logo. Leer es público (la
 * pantalla de ingreso también usa los colores y el logo, como el login de Dolibarr); cambiarla es
 * solo de administradores.
 */
@ApiTags('Web: apariencia')
@Controller('web/apariencia')
export class AparienciaWebController {
  constructor(private readonly apariencia: AparienciaService) {}

  @Get()
  @ApiOperation({ summary: 'Paleta de colores de la interfaz (null = la de fábrica)' })
  leer(): Promise<Apariencia> {
    return this.apariencia.leer(ENTIDAD_PUBLICA);
  }

  @Get('logo')
  @ApiOperation({ summary: 'Logo de la empresa (Configuración > Empresa de Dolibarr)' })
  @ApiResponse({ status: 404, description: '{ error: "No hay logo de la empresa." }' })
  async logo(): Promise<StreamableFile> {
    const l = await this.apariencia.logo(ENTIDAD_PUBLICA);
    if (!l) throw new NotFoundException({ error: 'No hay logo de la empresa.' });
    return new StreamableFile(l.flujo, {
      type: l.tipo,
      length: l.tamano,
      disposition: 'inline',
    });
  }

  @Get('logo-cuadrado')
  @ApiOperation({
    summary:
      'Logotipo cuadrado de la empresa (favicon y encabezado); tamano: mini, pequeno o grande',
  })
  @ApiResponse({ status: 404, description: '{ error: "No hay logotipo cuadrado de la empresa." }' })
  async logoCuadrado(@Query('tamano') tamano?: string): Promise<StreamableFile> {
    const t: TamanoLogoCuadrado = tamano === 'mini' || tamano === 'grande' ? tamano : 'pequeno';
    const l = await this.apariencia.logoCuadrado(ENTIDAD_PUBLICA, t);
    if (!l) throw new NotFoundException({ error: 'No hay logotipo cuadrado de la empresa.' });
    return new StreamableFile(l.flujo, { type: l.tipo, length: l.tamano, disposition: 'inline' });
  }

  @Put()
  @UseGuards(SesionWebGuard)
  @ApiOperation({ summary: 'Guardar la paleta para todos (solo administradores)' })
  @ApiBody({ schema: { example: { primario: '#c8102e', secundario: '#1f3a93', terciario: null } } })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<Apariencia> {
    return this.apariencia.guardar(actor, cuerpo);
  }

  @Delete()
  @UseGuards(SesionWebGuard)
  @ApiOperation({ summary: 'Volver a la paleta de fábrica (solo administradores)' })
  restablecer(@UsuarioActual() actor: UsuarioAutenticado): Promise<Apariencia> {
    return this.apariencia.restablecer(actor);
  }
}
