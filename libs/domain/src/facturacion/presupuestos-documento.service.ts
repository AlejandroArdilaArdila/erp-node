import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { dolConcatDesc, esHtml, logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoFactura } from './facturas-web.service.js';
import {
  type ConfigCorreoPresupuesto,
  type DatosCorreoPresupuesto,
  sustituirCorreo,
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
/** dol_string_nospecial($nombre, ' ', array(',')): la coma separa direcciones. */
const sinComas = (t: string) => t.replace(/,/g, ' ');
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

const DESTINATARIO = z.union([z.literal('thirdparty'), z.number().int().positive()]);
const ENTRADA_CORREO = z
  .object({
    remitente: z.enum(['user', 'company', 'robot']),
    destinatarios: z.array(DESTINATARIO).max(50).default([]),
    paraLibre: z.string().trim().max(1000).default(''),
    copia: z.string().trim().max(1000).default(''),
    asunto: z.string().trim().min(1, 'Escriba el asunto.').max(255),
    mensaje: z.string().max(500_000),
    adjuntar: z.boolean().default(true),
    plantilla: z.number().int().positive().nullish(),
  })
  .strict();

/** Formulario del correo (presend de la ficha de cotizaciones). */
export interface FormularioCorreoPresupuesto {
  remitentes: Array<{ tipo: 'user' | 'company' | 'robot'; etiqueta: string }>;
  remitente: 'user' | 'company' | 'robot' | null;
  destinatarios: Array<{ id: 'thirdparty' | number; etiqueta: string }>;
  seleccionados: Array<'thirdparty' | number>;
  plantillas: Array<{ id: number; etiqueta: string }>;
  plantilla: number | null;
  asunto: string;
  mensaje: string;
  adjunto: string | null;
  /** Variables que quedaron sin reemplazar en el asunto o el mensaje. */
  sinReemplazar: string[];
}

/**
 * PDF del presupuesto (formato cotizacion_simple de integros) y su envío por correo (el
 * «Enviar correo» de la ficha de cotizaciones: plantilla propal_send, destinatarios del cliente,
 * el PDF adjunto, el evento AC_PROPAL_SENTBYMAIL y la auditoría). El PDF se genera al pedirlo y
 * no se guarda en los documentos del presupuesto.
 *
 * Corrige integros: los destinatarios elegidos solo pueden ser el cliente y sus contactos (la
 * ficha aceptaba el id de cualquier contacto); el correo sale antes de registrar el evento, fuera
 * de la transacción (como Dolibarr), y un fallo del proveedor de correo no muestra su texto interno.
 */
@Injectable()
export class PresupuestosDocumentoService {
  private readonly logger = new Logger(PresupuestosDocumentoService.name);

  constructor(
    private readonly presupuestos: PresupuestosService,
    private readonly repositorio: PresupuestosDocumentoRepositorio,
    private readonly edicion: PresupuestosEdicionService,
    private readonly constantes: ConstantesService,
    private readonly correo: CorreoDolibarrService,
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
   * El formulario del correo como lo abre la ficha (action=presend&mode=init): remitentes,
   * destinatarios (el cliente y sus contactos; preseleccionados los contactos externos del
   * presupuesto o, si no hay, el cliente), la plantilla por defecto (o la elegida) con sus
   * variables reemplazadas y el PDF adjunto si la plantilla lo pide.
   */
  async formularioCorreo(
    actor: UsuarioAutenticado,
    id: number,
    plantillaElegida: number | null,
    tiene: TienePermisoFactura,
  ): Promise<FormularioCorreoPresupuesto> {
    const { p, u, cfg, url } = await this.previoCorreo(actor, id, tiene);
    const plantillas = await this.repositorio.plantillas(actor.id, actor.entity);
    // null: la predeterminada (defaultfortype); 0: ninguna, con los textos de Dolibarr.
    const plantilla =
      plantillaElegida === null
        ? plantillas.find((x) => x.predeterminada)
        : plantillas.find((x) => x.id === plantillaElegida);
    if (plantillaElegida !== null && plantillaElegida !== 0 && !plantilla) {
      throw new NotFoundException({ error: 'La plantilla de correo no existe.' });
    }
    // Sin plantilla: los textos de Dolibarr (SendPropalRef y PredefinedMailContentSendProposal).
    const asuntoBase = plantilla?.asunto || 'Presentación de propuesta comercial __REF__';
    const mensajeBase =
      plantilla?.contenido ||
      'Hola\n\nEn el archivo adjunto encontrará la propuesta comercial __REF__\n\nAtentamente\n\n__SENDEREMAIL_SIGNATURE__';
    const valores = variablesCorreo(await this.datosCorreo(p, u, url), configCorreo(cfg));
    const asunto = sustituirCorreo(asuntoBase, valores);
    const mensaje = sustituirCorreo(mensajeBase, valores);

    const remitentes = this.remitentes(u, cfg);
    const porDefecto = (cfg.get('MAIN_MAIL_DEFAULT_FROMTYPE') || 'user') as
      'user' | 'company' | 'robot';
    const contactos = await this.repositorio.contactosCliente(p.cliente.id);
    const destinatarios: FormularioCorreoPresupuesto['destinatarios'] = [];
    if (p.cliente.correo) {
      destinatarios.push({
        id: 'thirdparty',
        etiqueta: `${p.cliente.nombre} <${p.cliente.correo}>`,
      });
    }
    for (const c of contactos) {
      destinatarios.push({
        id: c.id,
        etiqueta: `${nombreCompleto(c.nombre, c.apellido)} <${c.correo}>`,
      });
    }
    const externos = new Set(await this.repositorio.contactosPresupuesto(id));
    let seleccionados: Array<'thirdparty' | number> = contactos
      .filter((c) => externos.has(c.id))
      .map((c) => c.id);
    if (seleccionados.length === 0 && p.cliente.correo) seleccionados = ['thirdparty'];
    const adjuntar = plantilla ? plantilla.adjuntar : true;
    return {
      remitentes,
      remitente: remitentes.some((r) => r.tipo === porDefecto)
        ? porDefecto
        : (remitentes[0]?.tipo ?? null),
      destinatarios,
      seleccionados,
      plantillas: plantillas.map((x) => ({ id: x.id, etiqueta: x.etiqueta })),
      plantilla: plantilla?.id ?? null,
      asunto: asunto.texto,
      mensaje: mensaje.texto,
      adjunto: adjuntar ? nombreArchivo(p.ref) : null,
      sinReemplazar: [...new Set([...asunto.sinReemplazar, ...mensaje.sinReemplazar])],
    };
  }

  /** action=send: envía el correo y después registra el evento y la auditoría. */
  async enviarCorreo(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<{ ok: true; para: string }> {
    const r = ENTRADA_CORREO.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({
        error: r.error.issues[0]?.message ?? 'Datos del correo inválidos.',
      });
    }
    const e = r.data;
    const { p, u, cfg, url } = await this.previoCorreo(actor, id, tiene);

    // Destinatarios (actions_sendmails.inc.php): lo escrito, luego los elegidos.
    const para: string[] = [];
    const contactosEnvio: number[] = [];
    for (const libre of [e.paraLibre]) {
      if (libre === '') continue;
      for (const x of libre
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter((s) => s !== '')) {
        if (!correoValido(direccion(x))) {
          throw new BadRequestException({ error: `"${x}" no es un correo válido.` });
        }
        para.push(x);
      }
    }
    const contactos = new Map(
      (await this.repositorio.contactosCliente(p.cliente.id)).map((c) => [c.id, c]),
    );
    for (const d of e.destinatarios) {
      if (d === 'thirdparty') {
        if (p.cliente.correo) para.push(`${sinComas(p.cliente.nombre)} <${p.cliente.correo}>`);
        continue;
      }
      // Corrige integros: solo contactos del cliente del presupuesto.
      const c = contactos.get(d);
      if (!c) {
        throw new BadRequestException({
          error: 'Uno de los destinatarios no es contacto del cliente del presupuesto.',
        });
      }
      para.push(`${sinComas(nombreCompleto(c.nombre, c.apellido))} <${c.correo}>`);
      contactosEnvio.push(c.id);
    }
    if (para.length === 0) {
      throw new BadRequestException({ error: 'Escriba o elija al menos un destinatario.' });
    }
    const copia: string[] = [];
    for (const x of e.copia
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter((s) => s !== '')) {
      if (!correoValido(direccion(x))) {
        throw new BadRequestException({ error: `"${x}" no es un correo válido.` });
      }
      copia.push(x);
    }
    const copiaOculta = (cfg.get('MAIN_MAIL_AUTOCOPY_PROPOSAL_TO') ?? '').trim();

    const remitente = this.remitentes(u, cfg).find((x) => x.tipo === e.remitente);
    if (!remitente) {
      throw new ConflictException({
        error:
          e.remitente === 'user'
            ? 'Su usuario no tiene correo: elija otro remitente o agréguelo en su ficha.'
            : 'Ese remitente no tiene correo configurado. Revise la configuración de correo del ERP.',
      });
    }
    const de = remitente.etiqueta;

    // Las variables que queden (el formulario ya las reemplazó) se reemplazan al enviar.
    const valores = variablesCorreo(await this.datosCorreo(p, u, url), configCorreo(cfg));
    valores.set('__EMAIL__', para.join(','));
    const asunto = sustituirCorreo(e.asunto, valores).texto;
    const mensaje = sustituirCorreo(e.mensaje, valores).texto;

    const adjuntos: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    if (e.adjuntar) {
      const pdf = await this.pdf(actor, id, tiene);
      adjuntos.push({
        filename: pdf.nombre,
        content: pdf.contenido,
        contentType: 'application/pdf',
      });
    }

    const msgid = idMensaje(cfg, `pro${id}`, this.config.dolibarrInstanceKey);
    try {
      await this.correo.transporte(cfg).sendMail({
        from: de,
        to: para.join(','),
        ...(copia.length ? { cc: copia.join(',') } : {}),
        ...(copiaOculta ? { bcc: copiaOculta } : {}),
        subject: asunto,
        // CMailFile (msgishtml -1): dol_textishtml decide si va como HTML o texto plano.
        ...(esHtml(mensaje) ? { html: mensaje } : { text: mensaje }),
        messageId: `<${msgid}>`,
        attachments: adjuntos,
      });
    } catch (err) {
      this.logger.warn(`Correo del presupuesto ${id}: ${(err as Error).name}`);
      throw new ConflictException({
        error:
          'No se pudo enviar el correo. Intente de nuevo; si sigue fallando, revise la configuración de correo de la empresa.',
      });
    }

    const paraTexto = para.join(',');
    const etiqueta = activa(cfg.get('MAIN_MAIL_REPLACE_EVENT_TITLE_BY_EMAIL_SUBJECT'))
      ? asunto
      : `Correo electrónico enviado por ${nombreDireccion(de)} a ${nombreDireccion(paraTexto, 1)}`;
    const nota =
      adjuntos.length > 0
        ? dolConcatDesc(
            mensaje,
            `\nArchivos y documentos adjuntos: ${adjuntos.map((a) => a.filename).join(';')}`,
          )
        : mensaje;
    await this.edicion.registrarEnvio(actor, id, {
      etiqueta,
      nota,
      idTercero: p.cliente.id,
      correo: {
        msgid,
        de,
        para: paraTexto,
        copia: copia.join(','),
        copiaOculta,
        asunto,
        contactos: contactosEnvio,
      },
    });
    return { ok: true, para: paraTexto };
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

  /** Remitentes con correo: el usuario, la empresa y el robot (fromtype de FormMail). */
  private remitentes(u: UsuarioCorreo, cfg: Map<string, string>) {
    const r: FormularioCorreoPresupuesto['remitentes'] = [];
    if (correoValido(u.correo.trim())) {
      r.push({
        tipo: 'user',
        etiqueta: `${sinComas(nombreCompleto(u.nombre, u.apellido))} <${u.correo.trim()}>`,
      });
    }
    const empresa = (cfg.get('MAIN_INFO_SOCIETE_MAIL') ?? '').trim();
    if (correoValido(empresa)) {
      r.push({
        tipo: 'company',
        etiqueta: `${sinComas(cfg.get('MAIN_INFO_SOCIETE_NOM') ?? '')} <${empresa}>`,
      });
    }
    const robot = (cfg.get('MAIN_MAIL_EMAIL_FROM') ?? '').trim();
    if (correoValido(robot)) r.push({ tipo: 'robot', etiqueta: `${sinComas(robot)} <${robot}>` });
    return r;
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

/**
 * Message-ID como CMailFile: uniqid('', true).'.<modo>-dolibarr-<trackid>@'.dol_getprefix('email')
 * (MAIL_PREFIX_FOR_EMAIL_ID o sha1('dolibarr'.instancia)). El trackid permite ligar las respuestas.
 */
function idMensaje(cfg: Map<string, string>, trackid: string, instancia: string): string {
  const modo = cfg.get('MAIN_MAIL_SENDMODE') ?? 'mail';
  const tipo = modo === 'smtps' ? 'SMTPs' : modo === 'swiftmailer' ? 'swiftmailer' : 'phpmail';
  const prefijo =
    cfg.get('MAIL_PREFIX_FOR_EMAIL_ID') && cfg.get('MAIL_PREFIX_FOR_EMAIL_ID') !== 'SERVER_NAME'
      ? (cfg.get('MAIL_PREFIX_FOR_EMAIL_ID') ?? '')
      : createHash('sha1').update(`dolibarr${instancia}`).digest('hex');
  const ahora = Date.now() * 1000;
  const uniq = `${Math.floor(ahora / 1e6).toString(16)}${(ahora % 1e6).toString(16).padStart(5, '0')}`;
  const extra = (randomBytes(4).readUInt32BE() / 0xffffffff) * 10;
  return `${uniq}${extra.toFixed(8)}.${tipo}-dolibarr-${trackid}@${prefijo}`;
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
