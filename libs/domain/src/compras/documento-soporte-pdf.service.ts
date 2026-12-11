import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  type CorreoEncolado,
  type DocumentoCorreo,
  EnvioDocumentoService,
  fechaCorreo,
  pesosCorreo,
  type PreparacionCorreo,
} from '@erp/domain/correo';
import { traduccionDolibarr } from '@erp/domain/facturacion';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  contenidoDocumentoSoporte,
  type DatosDocumentoSoportePdf,
  dibujarDocumentoSoporte,
} from './documento-soporte-pdf.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { esDocumentoSoporte, FacturasProveedorService } from './facturas-proveedor.service.js';
import { logoEmpresaPdf } from './logo-empresa-pdf.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';

/** Texto plano del cuerpo HTML, para la nota del evento de la agenda. */
const htmlATexto = (html: string) =>
  html
    .replace(/<(br|\/p|\/div|\/tr|\/h\d)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

/** Traducción de Dolibarr (PaymentType<código>, PaymentCondition<código>) o el respaldo. */
function traducir(prefijo: string, codigo: string | null, respaldo: string | null): string | null {
  if (!codigo) return respaldo;
  return traduccionDolibarr(`${prefijo}${codigo}`) ?? (respaldo || codigo);
}

/**
 * PDF del documento soporte y de su nota de ajuste (pdf_wapp_documento_soporte de integros) y su
 * envío por correo por la cola del módulo de correo (el "Enviar correo" de la ficha de Dolibarr
 * con el PDF adjunto, que deja el evento AC_BILL_SUPPLIER_SENTBYMAIL). El PDF se genera al
 * pedirlo y no se guarda.
 *
 * Corrige integros: el correo solo sale con el documento validado (en borrador no tiene número
 * de la DIAN); el envío va antes de registrar el evento, fuera de la transacción.
 */
@Injectable()
export class DocumentoSoportePdfService {
  constructor(
    private readonly facturas: FacturasProveedorService,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly edicion: FacturasProveedorEdicionRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly envio: EnvioDocumentoService,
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

  /** El correo del documento: el proveedor, sus variables y el PDF adjunto (solo validados). */
  private async documentoCorreo(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<DocumentoCorreo> {
    if (!actor.admin && !tiene('fournisseur.facture.creer') && !tiene('supplier_invoice.creer')) {
      throw new ForbiddenException({
        error: 'No tiene permiso para enviar documentos de proveedor por correo.',
      });
    }
    const f = await this.facturas.ficha(actor, id, tiene);
    if (!esDocumentoSoporte(f.tipo)) {
      throw new ConflictException({
        error: `${f.ref} no es un documento soporte: se envía por correo desde el ERP clásico.`,
      });
    }
    if (f.estado === 'borrador') {
      throw new ConflictException({
        error: `${f.ref} está en borrador: se envía por correo después de validarlo.`,
      });
    }
    const [extra, v] = await Promise.all([
      this.consulta.datosPdfSoporte(id),
      this.constantes.valores(['MAIN_INFO_SOCIETE_NOM']),
    ]);
    if (!extra) throw new ConflictException({ error: 'La factura de proveedor no existe.' });
    return {
      tipo: 'documento_soporte',
      idDocumento: id,
      refDocumento: f.ref,
      para: extra.proveedor.correo ? [extra.proveedor.correo] : [],
      valores: {
        EMPRESA: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        REF: f.ref,
        TERCERO: extra.proveedor.nombre,
        TERCERO_NIT: extra.proveedor.nit ?? '',
        FECHA: fechaCorreo(f.fecha),
        TOTAL: pesosCorreo(f.total),
        CUFE: extra.dian?.cuds ?? '',
      },
      adjuntos: [
        { clave: 'pdf', nombre: `${f.ref.replace(/[^\w.()-]+/g, '_')}.pdf`, marcado: true },
      ],
    };
  }

  /** El panel «Enviar por correo» del documento soporte o de su nota de ajuste. */
  async prepararCorreo(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    return this.envio.preparar(actor, await this.documentoCorreo(actor, id, tiene), idPlantilla);
  }

  /**
   * Deja el correo en la cola del módulo de correo (con la cuenta asignada a documentos soporte)
   * y registra el evento AC_BILL_SUPPLIER_SENTBYMAIL de la agenda, como el «Enviar correo» de
   * Dolibarr. El evento queda al encolarlo: el estado real del envío está en el historial.
   */
  async enviarCorreo(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    tiene: TienePermisoCompras,
  ): Promise<CorreoEncolado> {
    const doc = await this.documentoCorreo(actor, id, tiene);
    const entrada = EnvioDocumentoService.leerEntrada(cuerpo);
    const r = await this.envio.enviar(actor, doc, entrada, async () => {
      const p = await this.pdf(actor, id, tiene);
      return { nombre: p.nombre, contenido: p.contenido, tipo: 'application/pdf' };
    });
    const c = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL',
    ]);
    if (
      activa(c.get('MAIN_MODULE_AGENDA')) &&
      activa(c.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL'))
    ) {
      const ahora = formatearFechaHora(this.reloj.ahora());
      const f = await this.facturas.factura(actor, id, tiene);
      const para = [...entrada.para, ...entrada.cc].join(', ');
      const adjuntos = doc.adjuntos
        .filter((a) => entrada.adjuntos.includes(a.clave))
        .map((a) => a.nombre)
        .join(', ');
      await this.transacciones.ejecutar((tx) =>
        this.edicion.registrarEvento(tx, {
          codigo: 'AC_BILL_SUPPLIER_SENTBYMAIL',
          etiqueta: `Factura de proveedor ${doc.refDocumento} enviada por e-mail`,
          nota:
            `Autor: ${actor.login}\nDestinatario: ${para}\nAsunto: ${entrada.asunto}\n` +
            `Cuerpo:\n${htmlATexto(entrada.html)}\nAdjunto: ${adjuntos}`,
          idFactura: id,
          idTercero: f.idTercero,
          idUsuario: actor.id,
          entidad: actor.entity,
          ahora,
          correo: { de: r.remitente, para, asunto: entrada.asunto },
        }),
      );
    }
    return r;
  }
}
