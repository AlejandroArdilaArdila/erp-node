import MailComposer from 'nodemailer/lib/mail-composer';

export interface AdjuntoCorreo {
  nombre: string;
  contenido: Buffer;
  tipo?: string;
}

/** Mensaje listo para cualquier proveedor. */
export interface MensajeCorreo {
  de: { correo: string; nombre?: string };
  para: string[];
  cc?: string[];
  cco?: string[];
  responderA?: string;
  asunto: string;
  html: string;
  adjuntos?: AdjuntoCorreo[];
}

export const opcionesNodemailer = (m: MensajeCorreo) => ({
  from: m.de.nombre ? { name: m.de.nombre, address: m.de.correo } : m.de.correo,
  to: m.para,
  cc: m.cc?.length ? m.cc : undefined,
  bcc: m.cco?.length ? m.cco : undefined,
  replyTo: m.responderA || undefined,
  subject: m.asunto,
  html: m.html,
  attachments: (m.adjuntos ?? []).map((a) => ({
    filename: a.nombre,
    content: a.contenido,
    contentType: a.tipo,
  })),
});

/**
 * El mensaje en MIME (RFC 822), el mismo para Graph y Gmail. Conserva la cabecera Bcc: los dos
 * leen de ahí las copias ocultas y la quitan antes de entregar.
 */
export async function mensajeMime(m: MensajeCorreo): Promise<Buffer> {
  const compilado = new MailComposer(opcionesNodemailer(m)).compile();
  compilado.keepBcc = true;
  return compilado.build();
}

/** Tamaño total de los adjuntos en bytes. */
export const bytesAdjuntos = (m: MensajeCorreo) =>
  (m.adjuntos ?? []).reduce((t, a) => t + a.contenido.length, 0);
