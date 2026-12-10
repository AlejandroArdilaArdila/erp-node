import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { traduccionDolibarr } from '@erp/domain/facturacion';
import { AppConfig, formatearFechaHora, phpNumberFormat, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  contenidoDocumentoSoporte,
  type DatosDocumentoSoportePdf,
  dibujarDocumentoSoporte,
  urlCatalogoDian,
} from './documento-soporte-pdf.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { esDocumentoSoporte, FacturasProveedorService } from './facturas-proveedor.service.js';
import { logoEmpresaPdf } from './logo-empresa-pdf.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';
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

/** Traducción de Dolibarr (PaymentType<código>, PaymentCondition<código>) o el respaldo. */
function traducir(prefijo: string, codigo: string | null, respaldo: string | null): string | null {
  if (!codigo) return respaldo;
  return traduccionDolibarr(`${prefijo}${codigo}`) ?? (respaldo || codigo);
}

const ENTRADA_CORREO = z
  .object({
    para: z.string().trim().min(1).max(500),
    asunto: z.string().trim().max(255).optional(),
    mensaje: z.string().max(20000).optional(),
  })
  .strict();

/**
 * PDF del documento soporte y de su nota de ajuste (pdf_wapp_documento_soporte de integros) y su
 * envío por correo (el "Enviar correo" de la ficha de Dolibarr con el PDF adjunto, que deja el
 * evento AC_BILL_SUPPLIER_SENTBYMAIL). El PDF se genera al pedirlo y no se guarda.
 *
 * Corrige integros: el correo solo sale con el documento validado (en borrador no tiene número
 * de la DIAN); el envío va antes de registrar el evento, fuera de la transacción.
 */
@Injectable()
export class DocumentoSoportePdfService {
  private readonly logger = new Logger(DocumentoSoportePdfService.name);

  constructor(
    private readonly facturas: FacturasProveedorService,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly edicion: FacturasProveedorEdicionRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly correo: CorreoDolibarrService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  async pdf(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<{ nombre: string; contenido: Buffer; datos: DatosDocumentoSoportePdf }> {
    const f = await this.facturas.ficha(actor, id, tiene);
    if (!esDocumentoSoporte(f.tipo)) {
      throw new ConflictException({
        error: `${f.ref} no es un documento soporte: su PDF se genera en el ERP clásico.`,
      });
    }
    const [extra, v] = await Promise.all([
      this.consulta.datosPdfSoporte(id),
      this.constantes.valores([
        'MAIN_INFO_SOCIETE_NOM',
        'MAIN_INFO_SIREN',
        'MAIN_INFO_SOCIETE_ADDRESS',
        'MAIN_INFO_SOCIETE_ZIP',
        'MAIN_INFO_SOCIETE_TOWN',
        'MAIN_INFO_SOCIETE_TEL',
        'MAIN_INFO_SOCIETE_MAIL',
        'MAIN_INFO_SOCIETE_WEB',
        'MAIN_INFO_CLAS_TRIBUTARIA',
        'LEGAL_MENTIONS',
        'MAIN_INFO_SOCIETE_LOGO',
        'MAIN_INFO_SOCIETE_LOGO_SMALL',
        'MAIN_PDF_USE_LARGE_LOGO',
        'PDF_DISABLE_MYCOMPANY_LOGO',
        'MAIN_PDF_FORMAT',
        'MAIN_MONNAIE',
      ]),
    ]);
    if (!extra) throw new ConflictException({ error: 'La factura de proveedor no existe.' });
    const clasificacion = Math.trunc(Number(v.get('MAIN_INFO_CLAS_TRIBUTARIA') ?? 0)) || 0;
    const ciudad = (zip?: string | null, town?: string | null) =>
      [zip ?? '', town ?? ''].filter((x) => x.trim() !== '').join(' ');
    const datos: DatosDocumentoSoportePdf = {
      nota: f.tipo === 'nota_ajuste',
      ref: f.ref,
      borrador: f.estado === 'borrador',
      fecha: f.fecha,
      vencimiento: f.vencimiento,
      refProveedor: f.refProveedor,
      empresa: {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        clasificacion:
          clasificacion > 0 ? await this.consulta.nombreClasificacion(clasificacion) : null,
        direccion: (v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '').replace(/\s*\n\s*/g, ', '),
        ciudad: ciudad(v.get('MAIN_INFO_SOCIETE_ZIP'), v.get('MAIN_INFO_SOCIETE_TOWN')),
        telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
        correo: v.get('MAIN_INFO_SOCIETE_MAIL') ?? '',
        web: v.get('MAIN_INFO_SOCIETE_WEB') ?? '',
        menciones: (v.get('LEGAL_MENTIONS') ?? '')
          .replace(/\\n/g, '\n')
          .split(/\r\n|\r|\n/)
          .map((l) => l.trim())
          .filter((l) => l !== ''),
      },
      proveedor: {
        ...extra.proveedor,
        direccion: extra.proveedor.direccion?.replace(/\s*\n\s*/g, ', ') ?? null,
        ciudad: ciudad(extra.proveedor.codigoPostal, extra.proveedor.ciudad) || null,
      },
      condicionPago: traducir(
        'PaymentCondition',
        extra.condicion.codigo,
        extra.condicion.documento || extra.condicion.nombre,
      ),
      medioPago: traducir('PaymentType', extra.modo.codigo, extra.modo.nombre),
      moneda: extra.moneda || v.get('MAIN_MONNAIE') || 'COP',
      lineas: f.lineas.map((l) => ({
        ref: l.ref,
        nombre: l.nombre,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        precio: l.precio,
        descuento: l.descuento,
        iva: l.iva,
        subtotal: l.subtotal,
        totalIva: l.totalIva,
      })),
      subtotal: f.subtotal,
      inc: f.inc,
      retenciones: f.retenciones,
      total: f.total,
      notaPublica: f.notaPublica,
      dian: extra.dian,
      resolucion: extra.resolucion,
      origen: f.facturaOrigen ? { ref: f.facturaOrigen, cuds: extra.origen?.cuds ?? null } : null,
    };
    const contenido = await dibujarDocumentoSoporte(contenidoDocumentoSoporte(datos), {
      papel: v.get('MAIN_PDF_FORMAT') === 'USLetter' ? 'LETTER' : 'A4',
      logo: activa(v.get('PDF_DISABLE_MYCOMPANY_LOGO'))
        ? null
        : await logoEmpresaPdf(
            this.config.dolibarrDocumentsRoot,
            v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
            activa(v.get('MAIN_PDF_USE_LARGE_LOGO'))
              ? null
              : (v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') ?? ''),
          ),
    });
    return { nombre: `${f.ref.replace(/[^\w.()-]+/g, '_')}.pdf`, contenido, datos };
  }

  /** Destinatario propuesto: el correo del proveedor. */
  async propuestaCorreo(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const f = await this.facturas.factura(actor, id, tiene);
    const extra = await this.consulta.datosPdfSoporte(id);
    const nota = f.tipo === 'nota_ajuste';
    const empresa = (await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM'])).get(
      'MAIN_INFO_SOCIETE_NOM',
    );
    return {
      para: extra?.proveedor.correo ?? '',
      asunto: `${empresa ? `${empresa} · ` : ''}${nota ? 'Nota de ajuste' : 'Documento soporte'} ${f.ref}`,
    };
  }

  async enviarCorreo(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ ok: true; para: string }> {
    if (!actor.admin && !tiene('fournisseur.facture.creer') && !tiene('supplier_invoice.creer')) {
      throw new ForbiddenException({
        error: 'No tiene permiso para enviar documentos de proveedor por correo.',
      });
    }
    const r = ENTRADA_CORREO.safeParse(entrada);
    if (!r.success) {
      throw new ConflictException({ error: 'Escriba el correo del destinatario.' });
    }
    const para = r.data.para
      .split(/[,;]/)
      .map((x) => x.trim())
      .filter((x) => x !== '');
    if (para.length === 0 || para.some((x) => !correoValido(x))) {
      throw new ConflictException({ error: `"${r.data.para}" no es un correo válido.` });
    }
    const { nombre, contenido, datos } = await this.pdf(actor, id, tiene);
    if (datos.borrador) {
      throw new ConflictException({
        error: `${datos.ref} está en borrador: se envía por correo después de validarlo.`,
      });
    }
    const c = await this.constantes.valores([
      'MAIN_MAIL_EMAIL_FROM',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_MAIL_SENDMODE',
      'MAIN_MAIL_SMTP_SERVER',
      'MAIN_MAIL_SMTP_PORT',
      'MAIN_MAIL_SMTPS_ID',
      'MAIN_MAIL_SMTPS_PW',
      'MAIN_MAIL_EMAIL_TLS',
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL',
    ]);
    const de = (c.get('MAIN_MAIL_EMAIL_FROM') ?? '').trim();
    if (!correoValido(de)) {
      throw new ConflictException({
        error:
          'La empresa no tiene configurado el correo de envío. Revise la configuración de correo del ERP.',
      });
    }
    const empresa = datos.empresa.nombre;
    const documento = datos.nota ? 'la nota de ajuste' : 'el documento soporte';
    const asunto =
      r.data.asunto ||
      `${empresa ? `${empresa} · ` : ''}${datos.nota ? 'Nota de ajuste' : 'Documento soporte'} ${datos.ref}`;
    const texto =
      r.data.mensaje?.trim() ||
      `Le enviamos ${documento} ${datos.ref} por $ ${phpNumberFormat(Math.abs(Number(datos.total)), 0, ',', '.')}; lo encuentra adjunto en este correo.`;
    const cuds = datos.dian?.cuds;
    const cuerpo =
      '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;line-height:1.5">' +
      escapar(texto)
        .split('\n')
        .map((l) => `<p>${l}</p>`)
        .join('') +
      (cuds
        ? `<p>Consúltelo en la DIAN: <a href="${escapar(urlCatalogoDian(cuds))}">${escapar(cuds)}</a></p>`
        : '') +
      `<p>${escapar(empresa)}</p></div>`;
    try {
      const responder = (c.get('MAIN_INFO_SOCIETE_MAIL') ?? '').trim();
      await this.correo.transporte(c).sendMail({
        from: { name: empresa, address: de },
        to: para,
        subject: asunto,
        html: cuerpo,
        attachments: [{ filename: nombre, content: contenido, contentType: 'application/pdf' }],
        ...(correoValido(responder) && responder.toLowerCase() !== de.toLowerCase()
          ? { replyTo: { name: empresa, address: responder } }
          : {}),
      });
    } catch (e) {
      this.logger.warn(`Correo del documento soporte ${id}: ${(e as Error).name}`);
      throw new ConflictException({
        error:
          'No se pudo enviar el correo. Intente de nuevo; si sigue fallando, revise la configuración de correo de la empresa.',
      });
    }
    // Después del envío: el evento de la agenda, como el "Enviar correo" de Dolibarr.
    if (
      activa(c.get('MAIN_MODULE_AGENDA')) &&
      activa(c.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL'))
    ) {
      const ahora = formatearFechaHora(this.reloj.ahora());
      const f = await this.facturas.factura(actor, id, tiene);
      await this.transacciones.ejecutar((tx) =>
        this.edicion.registrarEvento(tx, {
          codigo: 'AC_BILL_SUPPLIER_SENTBYMAIL',
          etiqueta: `Factura de proveedor ${datos.ref} enviada por e-mail`,
          nota:
            `Autor: ${actor.login}\nDestinatario: ${para.join(', ')}\nAsunto: ${asunto}\n` +
            `Cuerpo:\n${texto}\nAdjunto: ${nombre}`,
          idFactura: id,
          idTercero: f.idTercero,
          idUsuario: actor.id,
          entidad: actor.entity,
          ahora,
          correo: { de, para: para.join(', '), asunto },
        }),
      );
    }
    return { ok: true, para: para.join(', ') };
  }
}
