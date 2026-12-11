import { ConflictException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  type CorreoEncolado,
  type DocumentoCorreo,
  EnvioDocumentoService,
  fechaCorreo,
  pesosCorreo,
  type PreparacionCorreo,
} from '@erp/domain/correo';
import { FacturasWebService } from './facturas-web.service.js';

/**
 * Enviar una factura o una nota crédito por correo desde su ficha (CO4a): el PDF y el ZIP de la
 * DIAN como adjuntos, la plantilla de su tipo y la cuenta asignada en Administración › Correo.
 */
@Injectable()
export class FacturasCorreoService {
  constructor(
    private readonly facturas: FacturasWebService,
    private readonly envio: EnvioDocumentoService,
  ) {}

  private async documento(actor: UsuarioAutenticado, id: number): Promise<DocumentoCorreo> {
    const { factura: f, dian, email, empresa } = await this.facturas.paraCorreo(actor, id);
    if (f.estado === 'borrador') {
      throw new ConflictException({
        error: 'La factura está en borrador: valídela para enviarla por correo.',
      });
    }
    const nota = f.tipo === 2;
    const comunes = {
      EMPRESA: empresa,
      REF: f.ref,
      TERCERO: f.tercero ?? '',
      TERCERO_NIT: f.documento ?? '',
      FECHA: fechaCorreo(f.fecha),
      TOTAL: pesosCorreo(nota ? f.total.replace(/^-/, '') : f.total),
      CUFE: dian?.cufe ?? '',
    };
    const valores: Record<string, string> = nota
      ? { ...comunes, FACTURA_AFECTADA: f.facturaOrigen ?? '' }
      : {
          ...comunes,
          VENCE: fechaCorreo(f.vencimiento),
          SALDO: pesosCorreo(f.pendiente),
        };
    const zip = dian !== null;
    return {
      tipo: nota ? 'nota_credito' : 'factura',
      idDocumento: f.id,
      refDocumento: f.ref,
      para: email ? [email] : [],
      valores,
      adjuntos: [
        { clave: 'pdf', nombre: `${f.ref}.pdf`, marcado: true },
        ...(zip
          ? [
              {
                clave: 'zip',
                nombre: 'ZIP de la DIAN (XML y PDF)',
                marcado: dian.estado === 'aceptada',
                ...(dian.estado === 'aceptada'
                  ? {}
                  : { nota: 'La DIAN todavía no la ha aceptado.' }),
              },
            ]
          : []),
      ],
    };
  }

  async preparar(
    actor: UsuarioAutenticado,
    id: number,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    return this.envio.preparar(actor, await this.documento(actor, id), idPlantilla);
  }

  async enviar(actor: UsuarioAutenticado, id: number, cuerpo: unknown): Promise<CorreoEncolado> {
    const doc = await this.documento(actor, id);
    return this.envio.enviar(actor, doc, EnvioDocumentoService.leerEntrada(cuerpo), async (c) => {
      const r =
        c === 'zip' ? await this.facturas.zip(actor, id) : await this.facturas.pdf(actor, id);
      return {
        nombre: r.nombre,
        contenido: r.contenido,
        tipo: c === 'zip' ? 'application/zip' : 'application/pdf',
      };
    });
  }
}
