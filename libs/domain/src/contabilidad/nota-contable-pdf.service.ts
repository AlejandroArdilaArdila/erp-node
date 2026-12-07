import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { logoEmpresaPdf, medidasImagenPdf, pintarLienzoTcpdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { z } from 'zod';
import { maquetarNotaContable } from './nota-contable-pdf.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';

/** Las opciones del diálogo de descarga de integros (tipo de documento, copias, columnas). */
const OPCIONES = z.object({
  papel: z.enum(['LETTER', 'LEGAL']).optional().default('LETTER'),
  copias: z.enum(['1', '2']).optional().default('1'),
  detalle: z.enum(['0', '1']).optional().default('0'),
  cuenta: z.enum(['0', '1']).optional().default('1'),
});

/**
 * PDF de la nota contable (dowloadPdf tipo 3 de integros, que también es el PDF del cierre
 * fiscal): carta u oficio, una o dos copias por página, con o sin la columna de la cuenta y la del
 * detalle de las líneas libres. Se genera al pedirlo; no se guarda (integros lo guardaba en
 * documents/integros/notasContables solo en la descarga en ZIP, que lo borraba después).
 */
@Injectable()
export class NotaContablePdfService {
  constructor(
    private readonly repositorio: NotasContablesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  async pdf(
    id: number,
    consulta: unknown,
    soloCierre = false,
  ): Promise<{ contenido: Buffer; nombre: string }> {
    const r = OPCIONES.safeParse(consulta ?? {});
    if (!r.success) {
      throw new BadRequestException({
        error: 'Opciones del PDF no válidas (papel LETTER o LEGAL, copias 1 o 2).',
      });
    }
    const op = r.data;
    const d = await this.repositorio.datosPdf(id);
    if (!d || (soloCierre && d.tipoNota !== 'cierre_fiscal')) {
      throw new NotFoundException({
        error: soloCierre ? 'El cierre fiscal no existe.' : 'La nota contable no existe.',
      });
    }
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
    const lienzo = maquetarNotaContable(
      {
        ref: d.ref,
        fecha: d.fecha,
        observacion: d.observacion,
        empresa: {
          nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
          nit: v.get('MAIN_INFO_SIREN') ?? '',
          direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
          departamento: (v.get('MAIN_INFO_SOCIETE_STATE') ?? '').split(':')[2] ?? '',
          pais: (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '',
        },
        movimientos: d.movimientos,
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
    const nombre = `${d.tipoNota === 'cierre_fiscal' ? 'Cierre_fiscal' : 'Nota_contable'}_${d.ref.replace(/[^A-Za-z0-9_.-]/g, '_')}.pdf`;
    return { contenido, nombre };
  }
}
