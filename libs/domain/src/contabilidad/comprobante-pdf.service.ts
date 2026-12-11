import { BadRequestException, Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { logoEmpresaPdf, medidasImagenPdf, pintarLienzoTcpdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { z } from 'zod';
import {
  type DatosComprobantePdf,
  maquetarComprobante,
  type TipoComprobantePdf,
} from './comprobante-pdf.js';

/** El diálogo de descarga de integros: papel, copias, columnas y la referencia (egresos). */
const OPCIONES = z.object({
  papel: z.enum(['LETTER', 'LEGAL']).optional().default('LETTER'),
  copias: z.enum(['1', '2']).optional().default('1'),
  detalle: z.enum(['0', '1']).optional().default('0'),
  cuenta: z.enum(['0', '1']).optional().default('1'),
  referencia: z.enum(['interna', 'externa', 'ambas']).optional().default('externa'),
});
export type OpcionesDescargaComprobante = z.infer<typeof OPCIONES>;

/**
 * PDF del recibo de caja y del comprobante de egreso (dowloadPdf tipos 2 y 1 de integros). Cada
 * dominio lee sus datos; este servicio pone la empresa y el logo y lo pinta. Se genera al pedirlo
 * (integros lo guardaba en documents/integros/... solo en la descarga en ZIP).
 */
@Injectable()
export class ComprobantePdfService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  static opciones(consulta: unknown): OpcionesDescargaComprobante {
    const r = OPCIONES.safeParse(consulta ?? {});
    if (!r.success) {
      throw new BadRequestException({
        error: 'Opciones del PDF no válidas (papel LETTER o LEGAL, copias 1 o 2).',
      });
    }
    return r.data;
  }

  async pdf(
    tipo: TipoComprobantePdf,
    d: Omit<DatosComprobantePdf, 'empresa'>,
    op: OpcionesDescargaComprobante,
  ): Promise<{ contenido: Buffer; nombre: string }> {
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_ADDRESS',
      'MAIN_INFO_SOCIETE_STATE',
      'MAIN_INFO_SOCIETE_COUNTRY',
      'MAIN_INFO_SOCIETE_LOGO',
    ]);
    const logo = await logoEmpresaPdf(
      this.config.dolibarrDocumentsRoot,
      v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
      null,
    );
    const medidas = logo ? medidasImagenPdf(logo) : null;
    const lienzo = maquetarComprobante(
      tipo,
      {
        ...d,
        empresa: {
          nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
          nit: v.get('MAIN_INFO_SIREN') ?? '',
          direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
          departamento: (v.get('MAIN_INFO_SOCIETE_STATE') ?? '').split(':')[2] ?? '',
          pais: (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '',
        },
      },
      {
        papel: op.papel,
        copias: op.copias === '2' ? 2 : 1,
        mostrarCuenta: op.cuenta === '1',
        mostrarDetalle: op.detalle === '1',
        logo: medidas,
      },
    );
    const contenido = await pintarLienzoTcpdf(lienzo, {
      titulo: d.ref,
      logo: medidas ? logo : null,
      papel: op.papel,
    });
    const prefijo = tipo === 'egreso' ? 'comprobante_egreso_' : 'recibo_caja_';
    return { contenido, nombre: `${prefijo}${d.ref.replace(/[^A-Za-z0-9_.-]/g, '_')}.pdf` };
  }
}
