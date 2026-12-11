import { createSign } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type { ProveedorCorreo } from '../tipos-correo.js';
import { HttpCorreo, type RespuestaHttp } from './http-correo.js';
import { type MensajeCorreo, mensajeMime, opcionesNodemailer } from './mensaje.js';

/** Configuración de la cuenta ya descifrada (solo vive en memoria, nunca sale al navegador). */
export type ConexionCorreo =
  | {
      proveedor: 'smtp';
      servidor: string;
      puerto: number;
      seguridad: 'ninguna' | 'starttls' | 'ssl';
      usuario: string;
      clave: string;
    }
  | { proveedor: 'graph'; tenant: string; clienteId: string; secreto: string }
  | { proveedor: 'google'; cuentaServicio: string; llavePrivada: string };

/** Error del proveedor con un texto que se puede mostrar (sin claves ni tokens). */
export class ErrorCorreo extends Error {
  constructor(
    mensaje: string,
    /** Vale la pena reintentar (red, límite de envíos, servidor caído). */
    readonly temporal: boolean,
  ) {
    super(mensaje);
    this.name = 'ErrorCorreo';
  }
}

/** Límite de adjuntos por proveedor (Graph con MIME: 4 MB por petición, en base64). */
export const LIMITE_BYTES: Record<ProveedorCorreo, number> = {
  smtp: 20 * 1024 * 1024,
  graph: 3 * 1024 * 1024,
  google: 25 * 1024 * 1024,
};

const corto = (t: string, n = 400) => (t.length > n ? `${t.slice(0, n)}…` : t);

function leerJson(texto: string): Record<string, unknown> | null {
  try {
    const d: unknown = JSON.parse(texto);
    return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const temporalPorStatus = (status: number) => status === 0 || status === 429 || status >= 500;

const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Envía un mensaje con SMTP (nodemailer), Microsoft 365 (Graph, `sendMail` en MIME con el permiso
 * de aplicación Mail.Send) o Google Workspace (Gmail API con una cuenta de servicio con delegación
 * de todo el dominio y el alcance gmail.send). Los tokens se guardan en memoria hasta que vencen.
 */
@Injectable()
export class ProveedoresCorreo {
  private readonly tokens = new Map<string, { token: string; vence: number }>();

  constructor(private readonly http: HttpCorreo) {}

  async enviar(c: ConexionCorreo, m: MensajeCorreo): Promise<{ idMensaje: string | null }> {
    if (c.proveedor === 'smtp') return this.smtp(c, m);
    if (c.proveedor === 'graph') return this.graph(c, m);
    return this.google(c, m);
  }

  private async smtp(
    c: Extract<ConexionCorreo, { proveedor: 'smtp' }>,
    m: MensajeCorreo,
  ): Promise<{ idMensaje: string | null }> {
    const transporte = nodemailer.createTransport({
      host: c.servidor,
      port: c.puerto,
      secure: c.seguridad === 'ssl',
      requireTLS: c.seguridad === 'starttls',
      ...(c.usuario ? { auth: { user: c.usuario, pass: c.clave } } : {}),
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 60_000,
    });
    try {
      const r = (await transporte.sendMail(opcionesNodemailer(m))) as { messageId?: string };
      return { idMensaje: r.messageId ?? null };
    } catch (e) {
      throw errorSmtp(e);
    } finally {
      transporte.close();
    }
  }

  private async pedir(
    url: string,
    init: Parameters<HttpCorreo['enviar']>[1],
  ): Promise<RespuestaHttp> {
    try {
      return await this.http.enviar(url, init);
    } catch (e) {
      const causa =
        e instanceof Error && e.name === 'TimeoutError' ? 'tiempo agotado' : 'sin conexión';
      throw new ErrorCorreo(`No se pudo conectar con el proveedor de correo (${causa}).`, true);
    }
  }

  private async tokenGraph(c: Extract<ConexionCorreo, { proveedor: 'graph' }>): Promise<string> {
    const clave = `graph|${c.tenant}|${c.clienteId}`;
    const guardado = this.tokens.get(clave);
    if (guardado && guardado.vence > Date.now()) return guardado.token;
    const r = await this.pedir(
      `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: c.clienteId,
          client_secret: c.secreto,
          scope: 'https://graph.microsoft.com/.default',
        }).toString(),
      },
    );
    const d = leerJson(r.texto);
    if (r.status !== 200 || typeof d?.access_token !== 'string') {
      const detalle =
        typeof d?.error_description === 'string' ? d.error_description.split('\n')[0] : '';
      throw new ErrorCorreo(
        `Microsoft no autorizó la aplicación${detalle ? `: ${corto(detalle ?? '', 300)}` : '.'} Revise el inquilino, el id de la aplicación y el secreto.`,
        temporalPorStatus(r.status),
      );
    }
    const segundos = Number(d.expires_in ?? 3600);
    this.tokens.set(clave, { token: d.access_token, vence: Date.now() + (segundos - 120) * 1000 });
    return d.access_token;
  }

  private async graph(
    c: Extract<ConexionCorreo, { proveedor: 'graph' }>,
    m: MensajeCorreo,
  ): Promise<{ idMensaje: string | null }> {
    const token = await this.tokenGraph(c);
    const mime = await mensajeMime(m);
    const r = await this.pedir(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(m.de.correo)}/sendMail`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
        body: mime.toString('base64'),
      },
    );
    if (r.status === 202) return { idMensaje: null };
    if (r.status === 401) this.tokens.delete(`graph|${c.tenant}|${c.clienteId}`);
    const e = leerJson(r.texto)?.error as { code?: string; message?: string } | undefined;
    const detalle = e?.message ? corto(e.message, 300) : `respuesta ${r.status}`;
    const ayuda =
      r.status === 403 || e?.code === 'ErrorAccessDenied'
        ? ' La aplicación necesita el permiso de aplicación Mail.Send con consentimiento del administrador.'
        : e?.code === 'MailboxNotEnabledForRESTAPI' || e?.code === 'ResourceNotFound'
          ? ' El remitente debe ser un buzón de Microsoft 365 del inquilino.'
          : '';
    throw new ErrorCorreo(
      `Microsoft 365 no envió el correo: ${detalle}.${ayuda}`,
      temporalPorStatus(r.status),
    );
  }

  private async tokenGoogle(
    c: Extract<ConexionCorreo, { proveedor: 'google' }>,
    remitente: string,
  ): Promise<string> {
    const clave = `google|${c.cuentaServicio}|${remitente}`;
    const guardado = this.tokens.get(clave);
    if (guardado && guardado.vence > Date.now()) return guardado.token;
    const ahora = Math.floor(Date.now() / 1000);
    const cabecera = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const datos = b64url(
      JSON.stringify({
        iss: c.cuentaServicio,
        sub: remitente,
        scope: 'https://www.googleapis.com/auth/gmail.send',
        aud: 'https://oauth2.googleapis.com/token',
        iat: ahora,
        exp: ahora + 3600,
      }),
    );
    let firma: string;
    try {
      firma = b64url(createSign('RSA-SHA256').update(`${cabecera}.${datos}`).sign(c.llavePrivada));
    } catch {
      throw new ErrorCorreo(
        'La llave privada de la cuenta de servicio de Google no es válida.',
        false,
      );
    }
    const r = await this.pedir('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${cabecera}.${datos}.${firma}`,
      }).toString(),
    });
    const d = leerJson(r.texto);
    if (r.status !== 200 || typeof d?.access_token !== 'string') {
      const detalle = typeof d?.error_description === 'string' ? d.error_description : '';
      const ayuda =
        d?.error === 'unauthorized_client'
          ? ' Falta autorizar la cuenta de servicio en la consola de administración de Google (delegación de todo el dominio, alcance https://www.googleapis.com/auth/gmail.send).'
          : '';
      throw new ErrorCorreo(
        `Google no autorizó la cuenta de servicio${detalle ? `: ${corto(detalle, 300)}` : '.'}${ayuda}`,
        temporalPorStatus(r.status),
      );
    }
    this.tokens.set(clave, {
      token: d.access_token,
      vence: Date.now() + (Number(d.expires_in ?? 3600) - 120) * 1000,
    });
    return d.access_token;
  }

  private async google(
    c: Extract<ConexionCorreo, { proveedor: 'google' }>,
    m: MensajeCorreo,
  ): Promise<{ idMensaje: string | null }> {
    const token = await this.tokenGoogle(c, m.de.correo);
    const mime = await mensajeMime(m);
    const r = await this.pedir(
      'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'message/rfc822' },
        body: mime,
      },
    );
    const d = leerJson(r.texto);
    if (r.status === 200) return { idMensaje: typeof d?.id === 'string' ? d.id : null };
    if (r.status === 401) this.tokens.delete(`google|${c.cuentaServicio}|${m.de.correo}`);
    const e = d?.error as { message?: string } | undefined;
    throw new ErrorCorreo(
      `Google no envió el correo: ${e?.message ? corto(e.message, 300) : `respuesta ${r.status}`}.`,
      temporalPorStatus(r.status),
    );
  }
}

/** Traduce los errores de nodemailer a un texto para el usuario. */
function errorSmtp(e: unknown): ErrorCorreo {
  const err = e as { code?: string; responseCode?: number; response?: string; message?: string };
  if (err.code === 'EAUTH') {
    return new ErrorCorreo('El servidor SMTP rechazó el usuario o la clave.', false);
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED'].includes(err.code ?? '')) {
    return new ErrorCorreo(
      `No se pudo conectar con el servidor SMTP (${err.code}). Revise el servidor, el puerto y la seguridad.`,
      true,
    );
  }
  const codigo = err.responseCode ?? 0;
  const detalle = corto(err.response ?? err.message ?? 'error desconocido', 300);
  return new ErrorCorreo(
    `El servidor SMTP no aceptó el correo: ${detalle}`,
    codigo === 0 || (codigo >= 400 && codigo < 500),
  );
}
