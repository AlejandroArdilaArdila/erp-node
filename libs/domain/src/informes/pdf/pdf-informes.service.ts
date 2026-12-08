import { BadRequestException, Injectable } from '@nestjs/common';
import { logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { z } from 'zod';
import { ConfigInformesService } from '../costos/config-informes.service.js';
import { tablaInformePdf } from './tabla-informe-pdf.js';

/** Filas como máximo en un PDF (unas 200 páginas); para más, Excel. */
export const MAX_FILAS_PDF = 5000;

const texto = (max: number) => z.string().max(max);

const esquema = z
  .object({
    nombre: z.string().regex(/^[a-z0-9-]{1,60}$/),
    titulo: texto(200).min(1),
    subtitulo: texto(400).optional(),
    condiciones: z.array(texto(300)).max(40).default([]),
    columnas: z
      .array(
        z.object({
          titulo: texto(120),
          alinea: z.enum(['izquierda', 'derecha', 'centro']),
          ancho: z.number().min(20).max(2000),
        }),
      )
      .min(1)
      .max(60),
    filas: z.array(z.array(texto(500)).max(60)).max(MAX_FILAS_PDF),
    totales: z
      .array(z.object({ titulo: texto(120), valor: texto(120) }))
      .max(60)
      .default([]),
    totalFilas: z.number().int().min(0),
  })
  .strict()
  .refine((d) => d.filas.every((f) => f.length === d.columnas.length), {
    message: 'cada fila lleva un valor por columna',
  });

/** "08/12/2026 10:30" en la hora local. */
function fechaHora(d: Date): string {
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

/**
 * PDF de la grilla de un informe web. El navegador manda lo que muestra (columnas visibles en el
 * orden de la vista, valores formateados, filas filtradas y totales); aquí solo se maqueta con
 * los datos de la empresa. No consulta informes: lo que el usuario ve ya lo pudo ver.
 */
@Injectable()
export class PdfInformesService {
  constructor(
    private readonly config: ConfigInformesService,
    private readonly app: AppConfig,
  ) {}

  async pdf(
    entrada: unknown,
    usuario: string,
    ahora = new Date(),
  ): Promise<{ contenido: Buffer; nombre: string }> {
    const r = esquema.safeParse(entrada);
    if (!r.success) {
      const i = r.error.issues[0];
      throw new BadRequestException({
        error: `PDF inválido (${i?.path.join('.') || 'cuerpo'}: ${i?.message ?? 'datos'}).`,
      });
    }
    const d = r.data;
    const v = await this.config.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_LOGO',
      'MAIN_INFO_SOCIETE_LOGO_SMALL',
    ]);
    const logo = await logoEmpresaPdf(
      this.app.dolibarrDocumentsRoot,
      v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
      v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') || null,
    );
    const contenido = await tablaInformePdf(
      {
        titulo: d.titulo,
        subtitulo: d.subtitulo,
        condiciones: d.condiciones,
        columnas: d.columnas,
        filas: d.filas,
        totales: d.totales,
        totalFilas: Math.max(d.totalFilas, d.filas.length),
      },
      {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        logo,
        generado: `Generado el ${fechaHora(ahora)} por ${usuario}`,
      },
    );
    const dos = (n: number) => String(n).padStart(2, '0');
    const dia = `${ahora.getFullYear()}${dos(ahora.getMonth() + 1)}${dos(ahora.getDate())}`;
    return { contenido, nombre: `${d.nombre}-${dia}.pdf` };
  }
}
