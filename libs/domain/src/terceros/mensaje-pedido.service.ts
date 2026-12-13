import { Injectable, Logger } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CorreoDolibarrService } from '@erp/domain/configuracion';
import { CorreoService, textoAHtml } from '@erp/domain/correo';
import { FacturasPosService } from '@erp/domain/facturacion';
import { esHtml } from '@erp/dolibarr';
import {
  phpBooleano,
  phpEnteroDeEntrada,
  phpString,
  phpTrim,
  validarComoLaravel,
} from '@erp/shared';
import { TercerosRepositorio } from './terceros.repositorio.js';

/** Respuesta [status HTTP, cuerpo]. */
export interface RespuestaMensaje {
  status: number;
  cuerpo: Record<string, unknown>;
}

const falla = (error: string): RespuestaMensaje => ({ status: 401, cuerpo: { ok: false, error } });

const ok = (
  destinatarios: string[],
  cliente: string | null,
  conPdf: boolean,
): RespuestaMensaje => ({
  status: 200,
  cuerpo: { ok: true, to: destinatarios.join(', '), cliente, adjunto_pdf: conPdf },
});

/**
 * POST integrosapk/app/enviarMensajePedido (CorreoController + CorreoService
 * de apipos): correo al cliente y, si se pide, el PDF de la factura adjunto.
 *
 * Si hay cuenta de «Otros avisos» en Administración › Correo, el correo va a la cola del módulo
 * (reintentos e historial) y `ok: true` significa que quedó en la cola; si no, sale como antes por
 * el correo del ERP clásico. La respuesta es la misma en los dos casos (contrato de la app).
 */
@Injectable()
export class MensajePedidoService {
  private readonly logger = new Logger(MensajePedidoService.name);

  constructor(
    private readonly terceros: TercerosRepositorio,
    private readonly facturas: FacturasPosService,
    private readonly correo: CorreoDolibarrService,
    private readonly cola: CorreoService,
  ) {}

  /**
   * Corrige apipos:
   * - B29: el PDF solo se adjunta si la factura es de ese cliente (apipos
   *   adjuntaba la factura de cualquier cliente, a cualquier correo);
   * - B30: el PDF se busca donde lo guarda Dolibarr (`documents/facture/REF/REF.pdf`);
   *   apipos lo buscaba en `compta/facture/…`, que no existe, y nunca lo adjuntaba;
   * - un error del servidor de correo no se devuelve al cliente (puede traer
   *   el servidor y el usuario SMTP): queda en el log;
   * - S17: con la DOLAPIKEY de un proveedor (`esProveedor`), el destino debe
   *   ser el correo del cliente o de uno de sus contactos activos (apipos
   *   dejaba enviar a cualquier dirección desde el remitente de la empresa).
   */
  async enviar(
    entrada: Record<string, unknown>,
    usuario: UsuarioAutenticado | null,
  ): Promise<RespuestaMensaje> {
    /** Con la DOLAPIKEY de un proveedor no hay usuario del ERP. */
    const esProveedor = usuario === null;
    const entidad = usuario?.entity ?? 1;
    const errores = validarComoLaravel(entrada, {
      id_cliente: ['required', 'integer'],
      id_factura: ['nullable', 'integer'],
      enviar_pdf: ['nullable', 'boolean'],
      email: ['nullable', 'string', 'max:255'],
      asunto: ['required', 'string', 'max:255'],
      cuerpo: ['required', 'string'],
    });
    if (errores) {
      return { status: 422, cuerpo: { message: 'Parámetros inválidos.', errors: errores } };
    }

    const idCliente = phpEnteroDeEntrada(entrada.id_cliente);
    const idFactura = phpEnteroDeEntrada(entrada.id_factura ?? 0);
    const enviarPdf = phpBooleano(entrada.enviar_pdf ?? false);
    const email = phpTrim(phpString(entrada.email ?? ''));
    const asunto = phpTrim(phpString(entrada.asunto));
    const cuerpo = phpTrim(phpString(entrada.cuerpo));
    if (idCliente <= 0) return falla('id_cliente requerido');
    if (asunto === '') return falla('asunto requerido');
    if (cuerpo === '') return falla('cuerpo requerido');

    const cliente = await this.terceros.paraMensaje(idCliente);
    if (!cliente) return falla('Cliente no encontrado');

    let destinatarios: string[];
    if (email !== '')
      destinatarios = email
        .split(';')
        .map((d) => phpTrim(d))
        .filter((d) => d !== '' && d !== '0'); // array_filter de PHP
    else if (cliente.email) destinatarios = [cliente.email];
    else return falla('El cliente no tiene correo electrónico registrado');
    if (destinatarios.length === 0) {
      return falla('El cliente no tiene correo electrónico registrado');
    }

    if (esProveedor && email !== '') {
      const permitidos = new Set(
        (await this.terceros.correosDeCliente(idCliente)).map((c) => phpTrim(c).toLowerCase()),
      );
      if (destinatarios.some((d) => !permitidos.has(d.toLowerCase()))) {
        return falla('El correo de destino no está registrado para este cliente');
      }
    }

    if (await this.cola.hayCuenta(entidad, 'general')) {
      const adjunto =
        enviarPdf && idFactura > 0 ? await this.pdfDeFactura(idFactura, idCliente) : null;
      try {
        await this.cola.encolar({
          entidad,
          idUsuario: usuario?.id ?? null,
          tipo: 'general',
          refDocumento: `Mensaje a ${cliente.nombre ?? idCliente}`,
          para: destinatarios,
          asunto,
          html: esHtml(cuerpo) ? cuerpo : textoAHtml(cuerpo),
          adjuntos: adjunto
            ? [{ nombre: adjunto.filename, contenido: adjunto.content, tipo: adjunto.contentType }]
            : [],
        });
      } catch (e) {
        const error = (e as { response?: { error?: unknown } }).response?.error;
        if (typeof error === 'string') return falla(error);
        this.logger.warn(
          `enviarMensajePedido: no se pudo encolar el correo (${(e as Error).name})`,
        );
        return falla('Error enviando correo. Revisa la configuración de correo de la empresa.');
      }
      return ok(destinatarios, cliente.nombre, adjunto !== null);
    }

    const de = await this.correo.remitente();
    if (de === '') {
      return falla('No hay remitente de correo configurado en el ERP (MAIN_MAIL_EMAIL_FROM)');
    }

    const adjunto =
      enviarPdf && idFactura > 0 ? await this.pdfDeFactura(idFactura, idCliente) : null;
    try {
      await this.correo.enviar({
        from: de,
        to: destinatarios,
        subject: asunto,
        html: cuerpo,
        ...(adjunto ? { attachments: [adjunto] } : {}),
      });
    } catch (e) {
      this.logger.warn(`enviarMensajePedido: no se pudo enviar el correo (${(e as Error).name})`);
      return falla('Error enviando correo. Revisa la configuración de correo de la empresa.');
    }
    return ok(destinatarios, cliente.nombre, adjunto !== null);
  }

  /** PDF ya generado de la factura (si es de ese cliente), o null. */
  private async pdfDeFactura(idFactura: number, idCliente: number) {
    const factura = await this.facturas.refYCliente(idFactura);
    if (!factura || !factura.ref || factura.idCliente !== idCliente) return null;
    // dol_sanitizeFileName, como sanitizarNombreArchivo de apipos.
    const ref = factura.ref.replace(/[/:*?"<>|\\]/g, '_');
    if (ref === '.' || ref === '..') return null;
    const contenido = await this.correo.archivoDeDocumentos(`facture/${ref}/${ref}.pdf`);
    return contenido
      ? { filename: `${ref}.pdf`, content: contenido, contentType: 'application/pdf' }
      : null;
  }
}
