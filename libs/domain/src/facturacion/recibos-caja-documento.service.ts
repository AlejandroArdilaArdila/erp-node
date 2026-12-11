import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { ComprobantePdfService } from '@erp/domain/contabilidad';
import {
  type CorreoEncolado,
  documentoCorreoComprobante,
  EnvioDocumentoService,
  type PreparacionCorreo,
} from '@erp/domain/correo';
import { RecibosCajaRepositorio } from './recibos-caja.repositorio.js';

/** PDF del recibo de caja (dowloadPdf tipo 2 de integros) y su envío por correo (CO4b). */
@Injectable()
export class RecibosCajaDocumentoService {
  constructor(
    private readonly repositorio: RecibosCajaRepositorio,
    private readonly pdfs: ComprobantePdfService,
    private readonly envio: EnvioDocumentoService,
    private readonly constantes: ConstantesService,
  ) {}

  private async datos(actor: UsuarioAutenticado, id: number) {
    const d = await this.repositorio.datosPdf(id, actor.entity);
    if (!d) throw new NotFoundException({ error: 'El recibo de caja no existe.' });
    return d;
  }

  async pdf(actor: UsuarioAutenticado, id: number, consulta: unknown) {
    const op = ComprobantePdfService.opciones(consulta);
    return this.pdfs.pdf('recibo', await this.datos(actor, id), op);
  }

  private async documento(actor: UsuarioAutenticado, id: number) {
    const [d, v] = await Promise.all([
      this.datos(actor, id),
      this.constantes.valores(['MAIN_INFO_SOCIETE_NOM']),
    ]);
    if (!d.validado)
      throw new ConflictException({
        error: 'Solo se envían por correo los recibos de caja validados.',
      });
    return {
      d,
      doc: documentoCorreoComprobante('recibo_caja', id, d, v.get('MAIN_INFO_SOCIETE_NOM') ?? ''),
    };
  }

  async prepararCorreo(
    actor: UsuarioAutenticado,
    id: number,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    return this.envio.preparar(actor, (await this.documento(actor, id)).doc, idPlantilla);
  }

  async enviarCorreo(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    const { d, doc } = await this.documento(actor, id);
    return this.envio.enviar(actor, doc, EnvioDocumentoService.leerEntrada(cuerpo), async () => {
      const r = await this.pdfs.pdf('recibo', d, ComprobantePdfService.opciones({}));
      return { nombre: r.nombre, contenido: r.contenido, tipo: 'application/pdf' };
    });
  }
}
