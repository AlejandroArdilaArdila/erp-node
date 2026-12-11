import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  type CorreoEncolado,
  type DocumentoCorreo,
  EnvioDocumentoService,
  fechaCorreo,
  pesosCorreo,
  type PreparacionCorreo,
  textoAHtml,
} from '@erp/domain/correo';
import { dolConcatDesc, esHtml, logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import type { TienePermisoFactura } from './facturas-web.service.js';
import {
  type ConfigCorreoPresupuesto,
  type DatosCorreoPresupuesto,
  urlFirmaPresupuesto,
  variablesCorreo,
} from './presupuesto-correo.js';
import {
  contenidoPresupuesto,
  type DatosPresupuestoPdf,
  dibujarPresupuesto,
  type OpcionesPdfPresupuesto,
  type VariablesPresupuesto,
} from './presupuesto-pdf.js';
import {
  type CodigoEtiqueta,
  type PresupuestoDocumento,
  PresupuestosDocumentoRepositorio,
  type UsuarioCorreo,
} from './presupuestos-documento.repositorio.js';
import { PresupuestosEdicionService } from './presupuestos-edicion.service.js';
import { PresupuestosService } from './presupuestos.service.js';
import { traduccionDolibarr } from './traducciones-dolibarr.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';
/** filter_var(FILTER_VALIDATE_EMAIL), suficiente para un destinatario. */
const correoValido = (c: string) =>
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(c);
/** dolGetFirstLastname con MAIN_FIRSTNAME_NAME_POSITION = 0: «nombre apellido». */
const nombreCompleto = (nombre: string, apellido: string) =>
  `${nombre.trim()}${nombre.trim() && apellido.trim() ? ' ' : ''}${apellido.trim()}`;

/**
 * Traducciones del formato que no están en la instantánea de Dolibarr (archivos de idioma
 * es_CO/es_ES): disponibilidad y origen de la propuesta. Sin traducción, la etiqueta del
 * diccionario, como Translate::transnoentities.
 */
const TRADUCCIONES_FORMATO: Readonly<Record<string, string>> = {
  AvailabilityTypeAV_NOW: 'Inmediato',
  AvailabilityTypeAV_1W: '1 semana',
  AvailabilityTypeAV_2W: '2 semanas',
  AvailabilityTypeAV_3W: '3 semanas',
  DemandReasonTypeSRC_INTE: 'Internet',
  DemandReasonTypeSRC_CAMP_MAIL: 'Campaña de mailing',
  DemandReasonTypeSRC_CAMP_PHO: 'Campaña telefónica',
  DemandReasonTypeSRC_COMM: 'Contacto comercial',
  DemandReasonTypeSRC_SHOP: 'Contacto de la tienda',
  DemandReasonTypeSRC_CAMP_EMAIL: 'Campaña de correo electrónico',
  DemandReasonTypeSRC_WOM: 'Boca a boca',
  DemandReasonTypeSRC_PARTNER: 'Pareja',
  DemandReasonTypeSRC_EMPLOYEE: 'Empleado',
  DemandReasonTypeSRC_SPONSORING: 'Patrocinio',
};

/** $trad de integros_pdf_variablesDocumento: la traducción, o el respaldo, o el código. */
function traducir(prefijo: string, d: CodigoEtiqueta, respaldo: string | null): string {
  if (!d.codigo && !d.id) return '';
  if (!d.codigo) return respaldo ?? '';
  const clave = `${prefijo}${d.codigo}`;
  return (
    traduccionDolibarr(clave) ??
    TRADUCCIONES_FORMATO[clave] ??
    (respaldo !== null && respaldo !== '' ? respaldo : d.codigo)
  );
}

/** Variables propias del formato (integros_pdf_variablesDocumento) de un presupuesto. */
export function variablesPresupuesto(p: PresupuestoDocumento): VariablesPresupuesto {
  const c = p.cuenta;
  return {
    __METODO_PAGO__: traducir('PaymentType', p.modo, p.modo.etiqueta),
    __CONDICION_PAGO__: traducir(
      'PaymentCondition',
      p.condicion,
      p.condicion.documento || p.condicion.etiqueta,
    ),
    __TIEMPO_ENTREGA__: traducir('AvailabilityType', p.disponibilidad, p.disponibilidad.etiqueta),
    __FECHA_ENTREGA__: p.entrega ?? '',
    __VALIDA_HASTA__: p.finValidez ?? '',
    __REF_CLIENTE__: p.refCliente ?? '',
    __REF_PROVEEDOR__: '',
    __PROYECTO__: p.proyecto,
    __CUENTA_BANCARIA__: c
      ? `${c.banco || c.label || ''}${c.numero ? ` No. ${c.numero}` : ''}`.trim()
      : '',
    __METODO_ENVIO__:
      p.envio.id > 0
        ? traducir(
            'SendingMethod',
            { ...p.envio, codigo: p.envio.codigo?.toUpperCase() ?? null },
            p.envio.etiqueta,
          )
        : '',
    __ORIGEN__: traducir('DemandReasonType', p.origen, p.origen.etiqueta),
  };
}

/**
 * PDF del presupuesto (formato cotizacion_simple de integros) y su envío por correo (el
 * «Enviar correo» de la ficha de cotizaciones: plantilla propal_send, destinatarios del cliente,
 * el PDF adjunto, el evento AC_PROPAL_SENTBYMAIL y la auditoría). El PDF se genera al pedirlo y
 * no se guarda en los documentos del presupuesto.
 *
 * El correo va a la cola del módulo de correo (CO4c2): cuenta del tipo de documento, plantillas,
 * historial y reintentos; el evento y la auditoría se registran al encolar, fuera de cualquier
 * transacción con el proveedor de correo.
 */
@Injectable()
export class PresupuestosDocumentoService {
  constructor(
    private readonly presupuestos: PresupuestosService,
    private readonly repositorio: PresupuestosDocumentoRepositorio,
    private readonly edicion: PresupuestosEdicionService,
    private readonly constantes: ConstantesService,
    private readonly envio: EnvioDocumentoService,
    private readonly config: AppConfig,
  ) {}

  // ── PDF ──────────────────────────────────────────────────────────────────────────────────

  async pdf(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<{ nombre: string; contenido: Buffer }> {
    const { datos, opciones } = await this.datosPdf(actor, id, tiene);
    const contenido = await dibujarPresupuesto(contenidoPresupuesto(datos), datos, opciones);
    return { nombre: nombreArchivo(datos.ref), contenido };
  }

  /** Datos y opciones de dibujo del PDF (los usa el comparador con integros). */
  async datosPdf(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<{ datos: DatosPresupuestoPdf; opciones: OpcionesPdfPresupuesto }> {
    await this.presupuestos.ficha(actor, id, tiene);
    const p = await this.repositorio.presupuesto(id, actor.entity);
    if (!p) throw new NotFoundException({ error: 'El presupuesto no existe.' });
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_ADDRESS',
      'MAIN_INFO_SOCIETE_TEL',
      'MAIN_INFO_SOCIETE_TOWN',
      'MAIN_INFO_SOCIETE_COUNTRY',
      'MAIN_INFO_SOCIETE_LOGO',
      'MAIN_INFO_SOCIETE_LOGO_SMALL',
      'MAIN_PDF_USE_LARGE_LOGO',
      'PDF_DISABLE_MYCOMPANY_LOGO',
      'MAIN_PDF_FORMAT',
      'MAIN_MONNAIE',
      'PROPALE_DRAFT_WATERMARK',
      'INTEGROS_FMT_COTIZACION_INTRO',
      'INTEGROS_FMT_COTIZACION_CIERRE',
      'INTEGROS_FMT_COTIZACION_IMAGEN',
    ]);
    const monedaEmpresa = v.get('MAIN_MONNAIE') || 'COP';
    if (p.moneda && p.moneda !== monedaEmpresa) {
      throw new ConflictException({
        error: `El presupuesto ${p.ref} está en ${p.moneda}: su PDF en otra moneda se genera en el ERP clásico.`,
      });
    }
    const idComercial = (await this.repositorio.comercial(id)) ?? (p.idAutor || null);
    const u = idComercial ? await this.repositorio.usuario(idComercial) : null;
    const nombreComercial = u ? nombreCompleto(u.nombre, u.apellido) : '';
    const datos: DatosPresupuestoPdf = {
      ref: p.ref,
      estadoDolibarr: p.estado,
      fecha: p.fecha ?? '',
      finValidez: p.finValidez,
      cliente: { nombre: p.cliente.nombre, nit: p.cliente.nit },
      empresa: {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
        telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
        ciudad: v.get('MAIN_INFO_SOCIETE_TOWN') ?? '',
        pais: (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '',
      },
      moneda: p.moneda || monedaEmpresa,
      lineas: p.lineas.map((l) => ({
        especial: l.especial === 104777,
        nombre: l.etiqueta || l.producto,
        descripcion: l.descripcion,
        ref: l.ref,
        cantidad: l.cantidad,
        precio: l.precio,
        descuento: l.descuento,
        iva: l.iva,
        subtotal: l.subtotal,
        total: l.total,
      })),
      total: p.total,
      variables: variablesPresupuesto(p),
      notaPublica: p.notaPublica,
      intro: v.get('INTEGROS_FMT_COTIZACION_INTRO') ?? '',
      cierre: v.get('INTEGROS_FMT_COTIZACION_CIERRE') ?? '',
      comercial:
        u && nombreComercial !== ''
          ? {
              nombre: nombreComercial,
              correo: u.correo || null,
              telefono: u.celular || u.telefono || null,
            }
          : null,
    };
    const opciones: OpcionesPdfPresupuesto = {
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
      imagen: await this.imagenFormato(v.get('INTEGROS_FMT_COTIZACION_IMAGEN') ?? ''),
      marcaAgua: v.get('PROPALE_DRAFT_WATERMARK') || null,
    };
    return { datos, opciones };
  }

  /** integros_pdf_getImagenFormato: documents/integros/formatos/<archivo>, PNG o JPEG. */
  private async imagenFormato(archivo: string): Promise<Buffer | null> {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/\/+$/, '');
    if (archivo.trim() === '' || raiz === '') return null;
    try {
      const b = await readFile(join(raiz, 'integros', 'formatos', basename(archivo)));
      const png = b.subarray(0, 4).toString('hex') === '89504e47';
      const jpg = b.subarray(0, 2).toString('hex') === 'ffd8';
      return png || jpg ? b : null;
    } catch {
      return null;
    }
  }

  // ── Correo ───────────────────────────────────────────────────────────────────────────────

  /**
   * El correo del presupuesto para el panel «Enviar por correo» (CO4c2): plantilla propal_send
   * (o la sugerida) con las variables del ERP clásico (__PROPAL_LINES_TABLE__, enlace de firma en
   * línea…), los contactos externos del presupuesto (o el cliente) como destinatarios y el PDF.
   */
  async prepararCorreo(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    const { doc } = await this.documentoCorreo(actor, id, tiene);
    return this.envio.preparar(actor, doc, idPlantilla);
  }

  /**
   * Deja el correo en la cola (con la copia oculta automática MAIN_MAIL_AUTOCOPY_PROPOSAL_TO) y
   * registra el evento AC_PROPAL_SENTBYMAIL y la auditoría al encolar; el historial del correo
   * dice si salió.
   */
  async enviarCorreo(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    tiene: TienePermisoFactura,
  ): Promise<CorreoEncolado> {
    const { doc, p, cfg } = await this.documentoCorreo(actor, id, tiene);
    const entrada = EnvioDocumentoService.leerEntrada(cuerpo);
    const automatica = (cfg.get('MAIN_MAIL_AUTOCOPY_PROPOSAL_TO') ?? '')
      .split(/[,;]/)
      .map((x) => x.trim())
      .filter((x) => correoValido(direccion(x)));
    const cco = [...new Set([...entrada.cco, ...automatica])];
    const r = await this.envio.enviar(actor, doc, { ...entrada, cco }, async () => {
      const pdf = await this.pdf(actor, id, tiene);
      return { nombre: pdf.nombre, contenido: pdf.contenido, tipo: 'application/pdf' };
    });

    // Contactos del cliente a los que se envió (actioncomm_resources y fk_contact del evento).
    const destinos = new Set(entrada.para.map((x) => direccion(x).toLowerCase()));
    const contactos = (await this.repositorio.contactosCliente(p.cliente.id))
      .filter((c) => destinos.has(c.correo.trim().toLowerCase()))
      .map((c) => c.id);
    const paraTexto = entrada.para.join(',');
    const etiqueta = activa(cfg.get('MAIN_MAIL_REPLACE_EVENT_TITLE_BY_EMAIL_SUBJECT'))
      ? entrada.asunto
      : `Correo electrónico enviado por ${nombreDireccion(r.remitente)} a ${nombreDireccion(paraTexto, 1)}`;
    const adjuntos = doc.adjuntos
      .filter((a) => entrada.adjuntos.includes(a.clave))
      .map((a) => a.nombre);
    const nota =
      adjuntos.length > 0
        ? dolConcatDesc(entrada.html, `\nArchivos y documentos adjuntos: ${adjuntos.join(';')}`)
        : entrada.html;
    await this.edicion.registrarEnvio(actor, id, {
      etiqueta,
      nota,
      idTercero: p.cliente.id,
      correo: {
        // El Message-ID lo pone la cola al enviar.
        msgid: '',
        de: r.remitente,
        para: paraTexto,
        copia: entrada.cc.join(','),
        copiaOculta: cco.join(','),
        asunto: entrada.asunto,
        contactos,
      },
    });
    return r;
  }

  private async documentoCorreo(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<{ doc: DocumentoCorreo; p: PresupuestoDocumento; cfg: Map<string, string> }> {
    const { p, u, cfg, url } = await this.previoCorreo(actor, id, tiene);
    // Las variables del ERP clásico (sin los __) y después las del módulo de correo.
    const clasicas: Record<string, string> = {};
    for (const [k, v] of variablesCorreo(await this.datosCorreo(p, u, url), configCorreo(cfg))) {
      clasicas[k.slice(2, -2)] = v;
    }
    const firma = clasicas['USER_SIGNATURE'] ?? '';
    const valores: Record<string, string> = {
      ...clasicas,
      EMPRESA: cfg.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      REF: p.ref,
      REF_CLIENTE: p.refCliente ?? '',
      TERCERO: p.cliente.nombre,
      TERCERO_NIT: p.cliente.nit ?? '',
      FECHA: fechaCorreo(p.fecha),
      TOTAL: pesosCorreo(p.total),
      TOTAL_NUMERO: clasicas['TOTAL_TTC_FMT'] ?? '',
      VALIDA_HASTA: fechaCorreo(p.finValidez),
      FECHA_ENTREGA: fechaCorreo(p.entrega),
      USER_SIGNATURE: firma === '' || esHtml(firma) ? firma : textoAHtml(firma),
      // Sin URL pública del ERP clásico no hay enlace: la variable queda vacía, no en el correo.
      ONLINE_SIGN_URL: clasicas['ONLINE_SIGN_URL'] ?? '',
      ONLINE_SIGN_BUTTON: clasicas['ONLINE_SIGN_BUTTON'] ?? '',
    };
    // Destinatarios: los contactos externos del presupuesto o, si no hay, el cliente (presend).
    const externos = new Set(await this.repositorio.contactosPresupuesto(id));
    const elegidos = (await this.repositorio.contactosCliente(p.cliente.id))
      .filter((c) => externos.has(c.id))
      .map((c) => c.correo);
    const para = elegidos.length > 0 ? elegidos : p.cliente.correo ? [p.cliente.correo] : [];
    return {
      doc: {
        tipo: 'presupuesto',
        idDocumento: id,
        refDocumento: p.ref,
        para,
        valores,
        adjuntos: [{ clave: 'pdf', nombre: nombreArchivo(p.ref), marcado: true }],
      },
      p,
      cfg,
    };
  }

  /** Permiso, estado y datos comunes del formulario y del envío. */
  private async previoCorreo(actor: UsuarioAutenticado, id: number, tiene: TienePermisoFactura) {
    const cfg = await this.constantes.valores([
      'MAIN_USE_ADVANCED_PERMS',
      'PROPOSAL_SENDBYEMAIL_FOR_ALL_STATUS',
      'MAIN_MAIL_DEFAULT_FROMTYPE',
      'MAIN_MAIL_EMAIL_FROM',
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_MAIL_AUTOCOPY_PROPOSAL_TO',
      'MAIN_MAIL_REPLACE_EVENT_TITLE_BY_EMAIL_SUBJECT',
      'MAIN_MAIL_DO_NOT_USE_SIGN',
      'MAIN_MAIL_SENDMODE',
      'MAIN_MAIL_SMTP_SERVER',
      'MAIN_MAIL_SMTP_PORT',
      'MAIN_MAIL_SMTPS_ID',
      'MAIN_MAIL_SMTPS_PW',
      'MAIN_MAIL_EMAIL_TLS',
      'MAIL_PREFIX_FOR_EMAIL_ID',
      'MAIN_MAX_DECIMALS_UNIT',
      'MAIN_MAX_DECIMALS_TOT',
      'MAIN_MAX_DECIMALS_SHOWN',
      'PROPOSAL_ONLINE_SIGNATURE_SECURITY_TOKEN',
      'MAIN_SECURITY_HASH_ALGO',
      'MAIN_SECURITY_SALT',
    ]);
    if (
      !actor.admin &&
      activa(cfg.get('MAIN_USE_ADVANCED_PERMS')) &&
      !tiene('propale.propal_advance.send')
    ) {
      throw new ForbiddenException({
        error: 'No tiene permiso para enviar presupuestos por correo.',
      });
    }
    await this.presupuestos.ficha(actor, id, tiene);
    const p = await this.repositorio.presupuesto(id, actor.entity);
    if (!p) throw new NotFoundException({ error: 'El presupuesto no existe.' });
    if (![1, 2].includes(p.estado) && !activa(cfg.get('PROPOSAL_SENDBYEMAIL_FOR_ALL_STATUS'))) {
      throw new ConflictException({
        error: `El presupuesto ${p.ref} se envía por correo validado o firmado.`,
      });
    }
    const u = await this.repositorio.usuario(actor.id);
    if (!u) throw new ForbiddenException({ error: 'Usuario no encontrado.' });
    const raiz = this.config.dolibarrUrlPublica;
    let url: string | undefined;
    if (raiz !== '') {
      const token = cfg.get('PROPOSAL_ONLINE_SIGNATURE_SECURITY_TOKEN') ?? '';
      url = urlFirmaPresupuesto({
        raiz,
        ref: p.ref,
        token: token.startsWith('dolcrypt:') ? this.constantes.descifrar(token) : token,
        algoritmo: cfg.get('MAIN_SECURITY_HASH_ALGO') ?? '',
        sal: cfg.get('MAIN_SECURITY_SALT') ?? '',
        instancia: this.config.dolibarrInstanceKey,
      });
    }
    return { p, u, cfg, url };
  }

  private async datosCorreo(
    p: PresupuestoDocumento,
    u: UsuarioCorreo,
    urlFirma: string | undefined,
  ): Promise<DatosCorreoPresupuesto> {
    const cfg = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_MAIL_DO_NOT_USE_SIGN',
    ]);
    const firma = activa(cfg.get('MAIN_MAIL_DO_NOT_USE_SIGN')) ? '' : u.firma;
    return {
      ref: p.ref,
      refCliente: p.refCliente,
      fechaCreacion: p.fechaCreacion,
      entrega: p.entrega,
      cliente: { nombre: p.cliente.nombre, alias: p.cliente.alias, correo: p.cliente.correo },
      totales: { sinIva: p.totalSinIva, iva: p.totalIva, total: p.total },
      lineas: p.lineas.map((l) => ({
        tipo: l.tipo,
        producto: l.producto,
        descripcion: l.descripcion,
        ref: l.ref,
        cantidad: l.cantidad,
        precio: l.precio,
        descuento: l.descuento,
        subtotal: l.subtotal,
      })),
      usuario: { nombre: nombreCompleto(u.nombre, u.apellido), correo: u.correo, firma },
      empresa: {
        nombre: cfg.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        correo: cfg.get('MAIN_INFO_SOCIETE_MAIL') ?? '',
      },
      urlFirma: urlFirma ?? null,
    };
  }
}

/** dol_sanitizeFileName(ref).pdf */
const nombreArchivo = (ref: string) => `${ref.replace(/[^\w.()-]+/g, '_')}.pdf`;

/** La dirección de «Nombre <correo>». */
const direccion = (x: string) => /<([^>]*)>\s*$/.exec(x)?.[1]?.trim() ?? x.trim();

/** CMailFile::getValidAddress($lista, 4, 0, $max): los nombres (o correos), «...» si hay más. */
function nombreDireccion(lista: string, max = 0): string {
  const partes = lista.split(',');
  let salida = '';
  let i = 0;
  for (const parte of partes) {
    const m = /^(.*)<(.*)>$/i.exec(parte.trim());
    const nombre = m ? m[1].trim() : '';
    const correo = m ? m[2].trim() : parte.trim();
    if (!correo) continue;
    i++;
    salida = (salida ? `${salida},` : '') + (nombre || correo);
    if (max && i >= max) {
      if (partes.length > max) salida += '...';
      break;
    }
  }
  return salida;
}

function configCorreo(cfg: Map<string, string>): ConfigCorreoPresupuesto {
  const entero = (v: string | undefined, defecto: number) =>
    v !== undefined && /^\d+$/.test(v.trim()) ? Number(v.trim()) : defecto;
  return {
    decimalesUnidad: entero(cfg.get('MAIN_MAX_DECIMALS_UNIT'), 5),
    decimalesTotal: entero(cfg.get('MAIN_MAX_DECIMALS_TOT'), 2),
    decimalesMostrados: (cfg.get('MAIN_MAX_DECIMALS_SHOWN') ?? '').trim() || '8',
  };
}
