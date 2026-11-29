import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { ConstantesService } from '@erp/domain/configuracion';
import { descifrarDolibarr } from '@erp/dolibarr';
import {
  AppConfig,
  formatearFechaHora,
  mbSubstr,
  phpNumberFormat,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { DocumentoDianRepositorio } from './documento-dian.repositorio.js';
import { type DocumentoDian, DocumentoDianService } from './documento-dian.service.js';

/** Respuesta con su status HTTP (enviarFactura responde 200, 400, 404, 409, 422, 500 o 502). */
export interface RespuestaEnvio {
  status: number;
  cuerpo: Record<string, unknown>;
}

const error = (status: number, mensaje: string, codigo?: string): RespuestaEnvio => ({
  status,
  cuerpo: { success: false, error: mensaje, ...(codigo ? { codigo } : {}) },
});
const escapar = (t: string) =>
  t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
/** filter_var(FILTER_VALIDATE_EMAIL), suficiente para un destinatario. */
const correoValido = (c: string) =>
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(c);

/** Envío de la factura al cliente por correo o WhatsApp Business (FacturaEnvioService de apipos). */
@Injectable()
export class EnvioFacturaService {
  private readonly logger = new Logger(EnvioFacturaService.name);

  constructor(
    private readonly documentos: DocumentoDianService,
    private readonly repositorio: DocumentoDianRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Portado de FacturaEnvioService::enviar (apipos). Cada intento queda en
   * integros_facture_envio.
   *
   * Corrige apipos (ADR 0008, S7): el envío se registra a nombre del usuario
   * de la DOLAPIKEY (apipos aceptaba cualquier `idUsuario` del cuerpo); los
   * errores del proveedor de correo no se devuelven con su texto interno.
   */
  async enviar(entrada: Record<string, unknown>, idUsuario: number): Promise<RespuestaEnvio> {
    const idFactura = Math.trunc(Number(entrada.idFactura ?? 0) || 0);
    const canal = phpTrim(phpString(entrada.canal)).toLowerCase();
    let destino = phpTrim(phpString(entrada.destino));
    if (idFactura <= 0) return error(422, 'Falta el número de la factura a enviar.');
    if (!['email', 'whatsapp'].includes(canal))
      return error(422, 'El canal de envío debe ser correo o WhatsApp.');
    if (canal === 'email' && !correoValido(destino))
      return error(422, 'El correo de destino no es válido.');
    if (canal === 'whatsapp') {
      destino = destino.replace(/\D/g, '');
      if (!/^\d{10,15}$/.test(destino)) {
        return error(
          422,
          'El número de celular no es válido. Debe incluir el indicativo del país, por ejemplo 573001234567.',
        );
      }
    }
    const idTercero = await this.documentos.idTercero(idFactura);
    if (idTercero === null) return error(404, 'No se encontró la factura.');

    const documento = await this.documentos.armarDocumento(idFactura);
    if (!this.documentos.validadaDian(documento)) {
      return error(
        409,
        'La factura aún no ha sido validada por la DIAN. Intenta de nuevo en unos minutos.',
      );
    }
    const url = await this.documentos.urlPublica(idFactura);
    const empresa =
      (await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM'])).get('MAIN_INFO_SOCIETE_NOM') ?? '';

    let fallo: string | null;
    if (canal === 'whatsapp') {
      const config = await this.configWhatsapp();
      if (!config)
        return error(
          400,
          'La empresa no tiene WhatsApp Business configurado.',
          'whatsapp_no_configurado',
        );
      if (url === null)
        return error(500, 'No se pudo generar el enlace de la factura. Intenta de nuevo.');
      fallo = await this.enviarWhatsapp(config, destino, documento, url);
    } else {
      fallo = await this.enviarCorreo(entrada, idFactura, destino, documento, empresa, url);
    }

    try {
      await this.repositorio.registrarEnvio({
        idFactura,
        canal,
        destino: mbSubstr(destino, 255),
        idUsuario: idUsuario || null,
        idTercero: Math.trunc(Number(entrada.idCliente ?? 0) || 0) || idTercero || null,
        exito: fallo === null,
        error: fallo !== null ? mbSubstr(fallo, 500) : null,
        url,
        fecha: formatearFechaHora(this.reloj.ahora()),
      });
    } catch (e) {
      this.logger.warn(
        `enviarFactura: no se pudo registrar el envío de la factura ${idFactura} (${(e as Error).name})`,
      );
    }

    if (fallo !== null) return error(502, fallo);
    return {
      status: 200,
      cuerpo: { success: true, canal, destino, ...(url !== null ? { url } : {}) },
    };
  }

  private async enviarCorreo(
    entrada: Record<string, unknown>,
    idFactura: number,
    destino: string,
    documento: DocumentoDian,
    empresa: string,
    url: string | null,
  ): Promise<string | null> {
    const c = await this.constantes.valores([
      'MAIN_MAIL_EMAIL_FROM',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_MAIL_SENDMODE',
      'MAIN_MAIL_SMTP_SERVER',
      'MAIN_MAIL_SMTP_PORT',
      'MAIN_MAIL_SMTPS_ID',
      'MAIN_MAIL_SMTPS_PW',
      'MAIN_MAIL_EMAIL_TLS',
    ]);
    const de = phpTrim(c.get('MAIN_MAIL_EMAIL_FROM') ?? '');
    if (!correoValido(de)) {
      return 'La empresa no tiene configurado el correo de envío. Revisa la configuración de correo del ERP.';
    }
    let asunto = phpTrim(phpString(entrada.asunto));
    if (asunto === '')
      asunto = `${empresa} · Factura N° ${documento.numero}`.replace(/^[ ·]+|[ ·]+$/g, '');
    let cuerpo = phpTrim(phpString(entrada.mensaje));
    if (cuerpo === '') cuerpo = this.plantillaCorreo(documento, empresa, url);
    else if (url !== null && !cuerpo.includes(url)) {
      cuerpo += `<p>Puedes ver tu factura aquí: <a href="${escapar(url)}">${escapar(url)}</a></p>`;
    }
    try {
      const pdf = await this.documentos.pdf(idFactura);
      const responder = phpTrim(c.get('MAIN_INFO_SOCIETE_MAIL') ?? '');
      await this.transporte(c).sendMail({
        from: { name: empresa, address: de },
        to: destino,
        subject: asunto,
        html: cuerpo,
        attachments: [
          { filename: pdf.nombreArchivo, content: pdf.contenido, contentType: 'application/pdf' },
        ],
        ...(correoValido(responder) && responder.toLowerCase() !== de.toLowerCase()
          ? { replyTo: { name: empresa, address: responder } }
          : {}),
      });
      return null;
    } catch (e) {
      this.logger.warn(
        `enviarFactura: error enviando la factura ${idFactura} por correo (${(e as Error).name})`,
      );
      return 'No se pudo enviar el correo. Intenta de nuevo; si sigue fallando, revisa la configuración de correo de la empresa.';
    }
  }

  /** Transporte con las constantes de Dolibarr: 'mail' (o vacío) usa sendmail; otro valor, SMTP. */
  private transporte(c: Map<string, string>) {
    const modo = c.get('MAIN_MAIL_SENDMODE') ?? 'mail';
    if (modo === 'mail' || modo === '') return nodemailer.createTransport({ sendmail: true });
    const usuario = c.get('MAIN_MAIL_SMTPS_ID') ?? '';
    const clave =
      descifrarDolibarr(c.get('MAIN_MAIL_SMTPS_PW') ?? '', this.config.dolibarrInstanceKey) ?? '';
    return nodemailer.createTransport({
      host: c.get('MAIN_MAIL_SMTP_SERVER') ?? '',
      port: Number(c.get('MAIN_MAIL_SMTP_PORT') ?? '25') || 25,
      secure: (c.get('MAIN_MAIL_EMAIL_TLS') ?? '0') === '1',
      ...(usuario !== '' ? { auth: { user: usuario, pass: clave } } : {}),
    });
  }

  private plantillaCorreo(documento: DocumentoDian, empresa: string, url: string | null): string {
    const cliente = documento.cliente.nombre;
    const total = `$ ${phpNumberFormat(documento.totales.total ?? 0, 0, ',', '.')}`;
    const enlace =
      url !== null
        ? `<p style="margin:24px 0"><a href="${escapar(url)}" style="background:#1f6feb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Ver factura</a></p>`
        : '';
    return (
      '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;line-height:1.5">' +
      `<p>Hola${cliente !== '' ? ` ${escapar(cliente)}` : ''},</p>` +
      `<p>Te enviamos la factura <b>${escapar(documento.numero)}</b> por un total de <b>${escapar(total)}</b>. ` +
      'La encuentras adjunta en este correo.</p>' +
      enlace +
      '<p>Gracias por tu compra.</p>' +
      `<p>${escapar(empresa)}</p>` +
      '</div>'
    );
  }

  /** Configuración de WhatsApp Business (Meta Cloud API) en llx_const; null si falta algo. */
  private async configWhatsapp() {
    const v = await this.constantes.valores([
      'INTEGROS_WHATSAPP_TOKEN',
      'INTEGROS_WHATSAPP_PHONE_ID',
      'INTEGROS_WHATSAPP_PLANTILLA',
      'INTEGROS_WHATSAPP_IDIOMA',
      'INTEGROS_WHATSAPP_API_VERSION',
    ]);
    const token = phpTrim(
      descifrarDolibarr(v.get('INTEGROS_WHATSAPP_TOKEN') ?? '', this.config.dolibarrInstanceKey) ??
        '',
    );
    const telefono = phpTrim(v.get('INTEGROS_WHATSAPP_PHONE_ID') ?? '');
    const plantilla = phpTrim(v.get('INTEGROS_WHATSAPP_PLANTILLA') ?? '');
    if (token === '' || telefono === '' || plantilla === '') return null;
    return {
      token,
      telefono,
      plantilla,
      idioma: phpTrim(v.get('INTEGROS_WHATSAPP_IDIOMA') ?? '') || 'es_CO',
      version: phpTrim(v.get('INTEGROS_WHATSAPP_API_VERSION') ?? '') || 'v21.0',
    };
  }

  /** Plantilla con el PDF como documento: {{1}} cliente, {{2}} número, {{3}} total. */
  private async enviarWhatsapp(
    config: { token: string; telefono: string; plantilla: string; idioma: string; version: string },
    destino: string,
    documento: DocumentoDian,
    url: string,
  ): Promise<string | null> {
    const total = `$ ${phpNumberFormat(documento.totales.total ?? 0, 0, ',', '.')}`;
    const cliente = documento.cliente.nombre.trim() || 'cliente';
    let respuesta: Response;
    try {
      respuesta = await fetch(
        `https://graph.facebook.com/${config.version}/${config.telefono}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: destino,
            type: 'template',
            template: {
              name: config.plantilla,
              language: { code: config.idioma },
              components: [
                {
                  type: 'header',
                  parameters: [
                    {
                      type: 'document',
                      document: { link: url, filename: `${documento.numero}.pdf` },
                    },
                  ],
                },
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: cliente },
                    { type: 'text', text: documento.numero },
                    { type: 'text', text: total },
                  ],
                },
              ],
            },
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
    } catch (e) {
      this.logger.warn(`enviarFactura: error de conexión con WhatsApp (${(e as Error).name})`);
      return 'No se pudo conectar con WhatsApp. Intenta de nuevo.';
    }
    if (!respuesta.ok) {
      const texto = await respuesta.text();
      let detalle = texto;
      try {
        const json = JSON.parse(texto) as { error?: { message?: unknown } };
        if (typeof json.error?.message === 'string') detalle = json.error.message;
      } catch {
        /* cuerpo no JSON: se usa tal cual */
      }
      this.logger.warn(
        `enviarFactura: WhatsApp respondió ${respuesta.status} enviando ${documento.numero}`,
      );
      return `WhatsApp rechazó el envío: ${mbSubstr(detalle, 200)}`;
    }
    return null;
  }
}
