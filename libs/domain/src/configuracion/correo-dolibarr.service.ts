import { readFile } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import { descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { ConstantesService } from './constantes.service.js';
import { DocumentosDolibarr } from './imagenes-pos.archivos.js';

const CONSTANTES_CORREO = [
  'MAIN_MAIL_EMAIL_FROM',
  'MAIN_MAIL_SENDMODE',
  'MAIN_MAIL_SMTP_SERVER',
  'MAIN_MAIL_SMTP_PORT',
  'MAIN_MAIL_SMTPS_ID',
  'MAIN_MAIL_SMTPS_PW',
  'MAIN_MAIL_EMAIL_TLS',
];

/**
 * Envío de correos con la configuración de Dolibarr (llx_const MAIN_MAIL_*):
 * 'mail' (o vacío) usa sendmail; otro valor, SMTP con la clave descifrada.
 */
@Injectable()
export class CorreoDolibarrService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosDolibarr,
    private readonly config: AppConfig,
  ) {}

  /** Transporte de nodemailer para esas constantes. */
  transporte(c: Map<string, string>) {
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

  /** MAIN_MAIL_EMAIL_FROM ('' si no está). */
  async remitente(): Promise<string> {
    return (
      (await this.constantes.valores(['MAIN_MAIL_EMAIL_FROM'])).get('MAIN_MAIL_EMAIL_FROM') ?? ''
    );
  }

  /** Envía el mensaje con el transporte configurado. Lanza el error del transporte. */
  async enviar(mensaje: SendMailOptions): Promise<void> {
    const c = await this.constantes.valores(CONSTANTES_CORREO);
    await this.transporte(c).sendMail(mensaje);
  }

  /** Contenido de un archivo de la carpeta documents de Dolibarr, o null si no existe. */
  async archivoDeDocumentos(relativa: string): Promise<Buffer | null> {
    const absoluta = this.documentos.rutaAbsoluta(relativa);
    if (absoluta === null || (await this.documentos.tipo(absoluta)) !== 'archivo') return null;
    return readFile(absoluta);
  }
}
