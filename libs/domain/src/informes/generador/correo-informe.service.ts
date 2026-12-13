import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { z } from 'zod';
import { sustituirVariables } from './formato-pdf/formato-pdf.js';
import { FormatoPdfInformesService } from './formato-pdf/formato-pdf.service.js';

/** Destinatarios principales como máximo en un envío. */
export const MAX_DESTINATARIOS_CORREO = 50;
/** Direcciones en copia como máximo. */
export const MAX_CC_CORREO = 20;

// Formato práctico de correo (el de filter_var es más laxo en casos raros que ningún SMTP acepta).
const CORREO = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[^\s@<>()[\],;:"\\]+$/;

const esquema = z
  .object({
    asunto: z.string().max(500),
    cuerpo: z.string().max(50_000).default(''),
    destinatarios: z
      .array(z.string().max(254))
      .max(MAX_DESTINATARIOS_CORREO * 2)
      .default([]),
    cc: z.string().max(5000).default(''),
    variables: z.record(z.string().max(120), z.string().max(2000)).default({}),
    vistaPrevia: z.boolean().default(false),
    /** El mismo cuerpo de POST pdf: si llega, se genera el PDF aquí y se adjunta. */
    pdf: z.unknown().optional(),
  })
  .strict()
  .refine((d) => Object.keys(d.variables).length <= 300, { message: 'demasiadas variables' });

function error(mensaje: string, status = HttpStatus.BAD_REQUEST): HttpException {
  return new HttpException({ error: mensaje }, status);
}

function escaparHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Texto del cuerpo → HTML: se escapa todo (nada de HTML del usuario) y los saltos son <br>. */
export function cuerpoHtml(texto: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${escaparHtml(
    texto,
  ).replace(/\r?\n/g, '<br>')}</div>`;
}

/** Asunto en una sola línea y sin etiquetas (evita inyectar cabeceras), como el módulo original. */
export function asuntoLimpio(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

/** Nombre para «Nombre <correo>»: sin caracteres que rompan la cabecera From. */
function nombreRemitente(s: string): string {
  return s.replace(/[\r\n<>"]/g, '').trim();
}

/**
 * «Enviar por correo» del generador de informes (consulta_correo_enviar): el asunto y el cuerpo
 * con las variables `$_xxx` sustituidas, a los destinatarios escritos o tomados del resultado, y
 * el PDF con el «Formato PDF» adjunto si se pide. Con `vistaPrevia` solo devuelve el texto final.
 */
@Injectable()
export class CorreoInformeService {
  private readonly logger = new Logger(CorreoInformeService.name);

  constructor(
    private readonly correo: CorreoDolibarrService,
    private readonly constantes: ConstantesService,
    private readonly formatoPdf: FormatoPdfInformesService,
  ) {}

  async enviar(
    cuerpo: unknown,
  ): Promise<
    { asunto: string; cuerpo: string } | { ok: true; enviados: number; adjuntoPdf: boolean }
  > {
    const r = esquema.safeParse(cuerpo);
    if (!r.success) {
      const i = r.error.issues[0];
      throw error(`Correo inválido (${i?.path.join('.') || 'cuerpo'}: ${i?.message ?? 'datos'}).`);
    }
    const d = r.data;
    const asunto = asuntoLimpio(d.asunto);
    if (asunto === '') throw error('El asunto es obligatorio.');

    // Las variables del PDF (si llega) son las mismas que ve el usuario en el informe.
    const variablesPdf =
      d.pdf && typeof d.pdf === 'object' && 'variables' in d.pdf
        ? ((d.pdf as { variables?: unknown }).variables ?? {})
        : {};
    const base: Record<string, string> = {};
    if (typeof variablesPdf === 'object' && variablesPdf !== null) {
      for (const [k, v] of Object.entries(variablesPdf)) if (typeof v === 'string') base[k] = v;
    }
    const variables = await this.formatoPdf.variablesInforme({ ...base, ...d.variables });
    const asuntoFinal = asuntoLimpio(sustituirVariables(asunto, variables));
    const cuerpoFinal = sustituirVariables(d.cuerpo.trim(), variables);
    if (d.vistaPrevia) return { asunto: asuntoFinal, cuerpo: cuerpoFinal };

    const destinatarios = [...new Set(d.destinatarios.map((x) => x.trim()).filter(Boolean))];
    if (destinatarios.length === 0) throw error('Agregue al menos un destinatario.');
    if (destinatarios.length > MAX_DESTINATARIOS_CORREO)
      throw error(`Máximo ${MAX_DESTINATARIOS_CORREO} destinatarios por envío.`);
    for (const x of destinatarios) if (!CORREO.test(x)) throw error(`Correo inválido: ${x}`);
    const cc = [
      ...new Set(
        d.cc
          .split(/[,;]/)
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ];
    if (cc.length > MAX_CC_CORREO) throw error(`Máximo ${MAX_CC_CORREO} correos en copia.`);
    for (const x of cc) if (!CORREO.test(x)) throw error(`Correo CC inválido: ${x}`);

    const desde = (await this.correo.remitente()).trim();
    if (desde === '')
      throw error(
        'No hay remitente de correo configurado (Configuración → Correo).',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const nombre = nombreRemitente(
      (await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM'])).get('MAIN_INFO_SOCIETE_NOM') ?? '',
    );

    // Primero el PDF (puede fallar por datos inválidos con 400) y después el envío.
    const adjunto = d.pdf !== undefined ? await this.formatoPdf.pdf(d.pdf) : null;
    try {
      await this.correo.enviar({
        from: nombre !== '' ? { name: nombre, address: desde } : desde,
        to: destinatarios,
        ...(cc.length > 0 ? { cc } : {}),
        subject: asuntoFinal,
        text: cuerpoFinal,
        html: cuerpoHtml(cuerpoFinal),
        ...(adjunto
          ? {
              attachments: [
                {
                  filename: adjunto.nombre,
                  content: adjunto.contenido,
                  contentType: 'application/pdf',
                },
              ],
            }
          : {}),
      });
    } catch (e) {
      // Sin el detalle del transporte: puede llevar el servidor o el usuario SMTP.
      this.logger.warn(`Correo de informe: no se pudo enviar (${(e as Error).name})`);
      throw error(
        'No se pudo enviar el correo. Revise la configuración de correo de la empresa.',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return { ok: true, enviados: destinatarios.length + cc.length, adjuntoPdf: adjunto !== null };
  }
}
