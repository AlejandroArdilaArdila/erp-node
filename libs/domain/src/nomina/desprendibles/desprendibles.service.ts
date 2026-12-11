import { resolveMx } from 'node:dns/promises';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { logoEmpresaPdf } from '@erp/domain/compras';
import type { ArchivoGenerado } from '@erp/domain/contabilidad';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  CorreoService,
  CuentasCorreoService,
  separarCorreos,
  textoAHtml,
} from '@erp/domain/correo';
import { esHtml } from '@erp/dolibarr';
import { DocumentosService, nombreArchivoSeguro } from '@erp/domain/documentos';
import { AppConfig, crearZip } from '@erp/shared';
import { texto } from '../comun/valores.js';
import { NominasService } from '../liquidacion/nominas.service.js';
import {
  ASUNTO_DEFECTO,
  armarDesprendible,
  type ContenidoDesprendible,
  correoEmpleado,
  correoValido,
  direcciones,
  dominioDe,
  type EmpleadoCorreo,
  fechaCorreo,
  MENSAJE_DEFECTO,
  NOMINA_LIQUIDADA,
  predeterminados,
  sustituir,
  VARIABLES_CORREO,
} from './desprendible.js';
import { dibujarDesprendible, type EmpresaDesprendible } from './desprendible-pdf.js';
import {
  DesprendiblesRepositorio,
  type EmpleadoNominaBd,
  type NominaDesprendible,
} from './desprendibles.repositorio.js';

const CONSTANTES_PDF = [
  'MAIN_INFO_SOCIETE_NOM',
  'MAIN_INFO_SOCIETE_MAIL',
  'MAIN_INFO_SOCIETE_WEB',
  'MAIN_INFO_SOCIETE_TEL',
  'MAIN_INFO_SOCIETE_LOGO',
  'MAIN_INFO_SOCIETE_LOGO_SMALL',
  'MAIN_PDF_USE_LARGE_LOGO',
  'PDF_DISABLE_MYCOMPANY_LOGO',
  'MAIN_MAX_DECIMALS_UNIT',
  'MAIN_MAX_DECIMALS_TOT',
];
const CONSTANTES_CORREO = [
  'MAIN_INFO_SOCIETE_NOM',
  'MAIN_INFO_SOCIETE_MAIL',
  'MAIN_INFO_SOCIETE_MAIL_ALIASES',
  'MAIN_MAIL_DEFAULT_FROMTYPE',
  'MAIN_DISABLE_ALL_MAILS',
];
const ZIP = 'application/zip';
/** Desprendibles por ZIP de empleados sueltos (exportZipEmpleados). */
const MAX_IDS_ZIP = 500;

const activa = (v: string | undefined) => !!v && v !== '0';
const decimalesPrecio = (v: Map<string, string>) => {
  const u = Number(v.get('MAIN_MAX_DECIMALS_UNIT') ?? '5');
  const t = Number(v.get('MAIN_MAX_DECIMALS_TOT') ?? '2');
  const n = Math.min(Number.isInteger(u) ? u : 5, Number.isInteger(t) ? t : 2);
  return Math.max(0, Math.min(n, 8));
};
const textoCuerpo = (v: unknown) =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** Cuerpo del envío por correo (desprendibleCorreoEnviar). */
export interface EnvioDesprendible {
  fk_user?: unknown;
  /** Botón "Enviar": plantilla y remitente predeterminados, al correo del empleado. */
  directo?: unknown;
  fromtype?: unknown;
  sendto?: unknown;
  sendtocc?: unknown;
  subject?: unknown;
  message?: unknown;
}

/**
 * Desprendible de pago de nómina (etapa 3): el PDF de un empleado (getPdfPayroll), el ZIP de una
 * nómina (exportDesprendibles) o de empleados sueltos (exportZipEmpleados), el envío por correo
 * (desprendiblesCorreoDatos, desprendibleCorreoEnviar) y la pestaña Documentos de la fila
 * (liquidador_document.php). Los PDF se generan en memoria; no se guardan en documents.
 */
@Injectable()
export class DesprendiblesService {
  private readonly log = new Logger(DesprendiblesService.name);

  constructor(
    private readonly repo: DesprendiblesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly correo: CorreoService,
    private readonly cuentas: CuentasCorreoService,
    private readonly documentos: DocumentosService,
    private readonly nominas: NominasService,
    private readonly config: AppConfig,
  ) {}

  // ─── PDF ─────────────────────────────────────────────────────────────────

  /** Lo que dice el desprendible de la fila (sin dibujar). */
  async contenido(id: number): Promise<ContenidoDesprendible> {
    const v = await this.constantes.valores(CONSTANTES_PDF);
    return this.armar(id, decimalesPrecio(v));
  }

  /** PDF del desprendible de una fila de llx_nomina_liquidador. */
  async pdf(id: number): Promise<ArchivoGenerado> {
    const empresa = await this.empresa();
    return {
      nombre: `nomina-usuario-${id}.pdf`,
      tipo: 'application/pdf',
      contenido: await dibujarDesprendible(await this.armar(id, empresa.decimales), empresa),
    };
  }

  private async armar(id: number, decimales: number): Promise<ContenidoDesprendible> {
    const f = await this.repo.fila(id);
    if (!f) throw new NotFoundException({ error: 'No se encontró la liquidación del empleado.' });
    const inicio = texto(f.fila.periodo_inicio) ?? '';
    const fin = texto(f.fila.periodo_fin) ?? '';
    const idUsuario = Number(f.fila.fk_user) || 0;
    const [novedades, deducciones] = await Promise.all([
      inicio && fin && idUsuario > 0 ? this.repo.novedades(idUsuario, inicio, fin) : [],
      this.repo.deducciones(id),
    ]);
    return armarDesprendible(
      {
        fila: f.fila,
        empleado: {
          nombres: f.nombres,
          apellidos: f.apellidos,
          cedula: f.cedula,
          salarioActual: f.salarioActual,
        },
        novedades,
        libranzas: deducciones.libranzas,
        deduccionesNomina: deducciones.nomina,
      },
      decimales,
    );
  }

  /** Datos de la empresa del encabezado, el logo y los decimales de price(). */
  private async empresa(): Promise<EmpresaDesprendible & { decimales: number }> {
    const v = await this.constantes.valores(CONSTANTES_PDF);
    const logo = activa(v.get('PDF_DISABLE_MYCOMPANY_LOGO'))
      ? null
      : await logoEmpresaPdf(
          this.config.dolibarrDocumentsRoot,
          v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
          activa(v.get('MAIN_PDF_USE_LARGE_LOGO'))
            ? null
            : (v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') ?? ''),
        );
    return {
      nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      email: v.get('MAIN_INFO_SOCIETE_MAIL') ?? '',
      web: v.get('MAIN_INFO_SOCIETE_WEB') ?? '',
      telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
      logo,
      decimales: decimalesPrecio(v),
    };
  }

  // ─── ZIP ─────────────────────────────────────────────────────────────────

  /**
   * Todos los desprendibles de una nómina en un ZIP (exportDesprendibles): uno por empleado
   * liquidado, "<cédula> <apellidos> <nombres>.pdf"; los que fallen, en NO_GENERADOS.txt.
   */
  async zipNomina(idNomina: number): Promise<ArchivoGenerado> {
    const nomina = await this.nominaOError(idNomina);
    const empleados = await this.repo.empleados(idNomina);
    if (empleados.length === 0) {
      throw new BadRequestException({ error: 'La nómina no tiene empleados liquidados.' });
    }
    const contenido = await this.zip(
      empleados.map((e) => ({
        id: e.rowid,
        nombre: `${e.cedula} ${nombreApellidos(e)}`.trim(),
        fallo: nombreApellidos(e),
      })),
    );
    return {
      nombre: `Desprendibles_${nombreArchivoSeguro(nomina.ref) ?? idNomina}.zip`,
      tipo: ZIP,
      contenido,
    };
  }

  /** Los desprendibles de filas sueltas (exportZipEmpleados): "Nomina_empleado_<id>.pdf". */
  async zipEmpleados(ids: unknown): Promise<ArchivoGenerado> {
    const lista = Array.isArray(ids)
      ? [...new Set(ids.map((i) => Number(i)).filter((i) => Number.isInteger(i) && i > 0))]
      : [];
    if (lista.length === 0) throw new BadRequestException({ error: 'No se recibieron IDs' });
    if (lista.length > MAX_IDS_ZIP) {
      throw new BadRequestException({ error: `Máximo ${MAX_IDS_ZIP} desprendibles por archivo.` });
    }
    const contenido = await this.zip(
      lista.map((id) => ({ id, nombre: `Nomina_empleado_${id}`, fallo: `#${id}` })),
    );
    return { nombre: 'nominas_empleados.zip', tipo: ZIP, contenido };
  }

  private async zip(
    filas: ReadonlyArray<{ id: number; nombre: string; fallo: string }>,
  ): Promise<Buffer> {
    const empresa = await this.empresa();
    const archivos: Array<{ nombre: string; datos: Buffer }> = [];
    const usados = new Set<string>();
    const fallidos: string[] = [];
    for (const f of filas) {
      try {
        const datos = await dibujarDesprendible(await this.armar(f.id, empresa.decimales), empresa);
        const base = nombreArchivoSeguro(f.nombre) ?? `desprendible-${f.id}`;
        let nombre = `${base}.pdf`;
        for (let i = 2; usados.has(nombre.toLowerCase()); i++) nombre = `${base} (${i}).pdf`;
        usados.add(nombre.toLowerCase());
        archivos.push({ nombre, datos });
      } catch (e) {
        if (!(e instanceof NotFoundException)) {
          this.log.error(`Desprendible ${f.id}: ${(e as Error).message}`);
        }
        fallidos.push(f.fallo);
      }
    }
    if (archivos.length === 0) {
      throw new InternalServerErrorException({ error: 'No se pudo generar ningún desprendible.' });
    }
    if (fallidos.length > 0) {
      archivos.push({
        nombre: 'NO_GENERADOS.txt',
        datos: Buffer.from(
          `No se pudo generar el desprendible de:\r\n${fallidos.join('\r\n')}`,
          'utf8',
        ),
      });
    }
    return crearZip(archivos);
  }

  // ─── Correo ──────────────────────────────────────────────────────────────

  /** Lo que necesita el diálogo de envío (desprendiblesCorreoDatos). */
  async correoDatos(actor: UsuarioAutenticado, idNomina: number, idUsuario = 0) {
    const nomina = await this.nominaLiquidada(idNomina);
    const v = await this.constantes.valores(CONSTANTES_CORREO);
    const [lista, plantillas] = await Promise.all([
      this.remitentes(actor, v),
      this.repo.plantillas(actor.id, actor.entity),
    ]);
    const def = predeterminados(plantillas, lista, v.get('MAIN_MAIL_DEFAULT_FROMTYPE') ?? '');
    return {
      status: 1,
      nomina: { id: nomina.id, ref: nomina.ref },
      remitentes: lista,
      remitente: def.fromtype,
      plantillas,
      plantilla: def.plantilla,
      plantillaNombre: def.plantillaNombre,
      variables: VARIABLES_CORREO,
      asunto: def.subject,
      mensaje: def.message,
      asuntoDefecto: ASUNTO_DEFECTO,
      mensajeDefecto: MENSAJE_DEFECTO,
      empleados: await this.empleadosCorreo(idNomina, idUsuario),
    };
  }

  /**
   * Envía el desprendible de UN empleado (el envío masivo lo llama una vez por empleado) y lo deja
   * en el historial de la liquidación (acción 'correo').
   */
  async enviarCorreo(
    actor: UsuarioAutenticado,
    idNomina: number,
    cuerpo: EnvioDesprendible,
  ): Promise<{ status: 1; msg: 'En cola'; email: string }> {
    const nomina = await this.nominaLiquidada(idNomina);
    const idUsuario = Number(cuerpo.fk_user) || 0;
    const [empleado] = idUsuario > 0 ? await this.empleadosCorreo(idNomina, idUsuario) : [];
    if (!empleado) throw new NotFoundException({ error: 'El empleado no está en esta nómina.' });

    const v = await this.constantes.valores(CONSTANTES_CORREO);
    const lista = await this.remitentes(actor, v);
    // Botón "Enviar": la plantilla y el remitente predeterminados, al correo del empleado.
    const directo = cuerpo.directo === true || activa(textoCuerpo(cuerpo.directo));
    const def = directo
      ? predeterminados(
          await this.repo.plantillas(actor.id, actor.entity),
          lista,
          v.get('MAIN_MAIL_DEFAULT_FROMTYPE') ?? '',
        )
      : null;
    const datos = def
      ? {
          fromtype: def.fromtype,
          sendto: '',
          sendtocc: '',
          subject: def.subject,
          message: def.message,
        }
      : {
          fromtype: textoCuerpo(cuerpo.fromtype),
          sendto: textoCuerpo(cuerpo.sendto),
          sendtocc: textoCuerpo(cuerpo.sendtocc),
          subject: textoCuerpo(cuerpo.subject),
          message: textoCuerpo(cuerpo.message),
        };

    let para = datos.sendto.trim();
    if (para === '') {
      if (!empleado.emailValido) {
        throw new UnprocessableEntityException({
          error: `${empleado.motivo}.`,
          email: empleado.email,
        });
      }
      para = empleado.email;
    }
    for (const dir of direcciones(para, datos.sendtocc)) {
      if (!correoValido(dir)) {
        throw new UnprocessableEntityException({
          error: `El correo "${dir}" no es válido.`,
          email: para,
        });
      }
    }
    // CO4d: sale la cuenta de correo de nómina (Administración › Correo), no el remitente elegido.
    if (lista.length === 0) {
      throw new UnprocessableEntityException({
        error:
          'No hay una cuenta de correo activa para nómina: configúrela en Administración › Correo.',
        email: para,
      });
    }
    if (datos.subject.trim() === '') {
      throw new UnprocessableEntityException({
        error: 'Escribe el asunto del correo.',
        email: para,
      });
    }
    if (activa(v.get('MAIN_DISABLE_ALL_MAILS'))) {
      throw new ServiceUnavailableException({
        error: 'El envío de correos está desactivado en la configuración.',
        email: para,
      });
    }

    const pdf = await this.pdf(empleado.rowid);
    const usuario = await this.repo.usuario(actor.id);
    const valores: Record<string, string> = {
      __EMPLEADO_NOMBRE__: empleado.nombre,
      __EMPLEADO_CEDULA__: empleado.cedula,
      __NOMINA_REF__: nomina.ref,
      __PERIODO_INICIO__: fechaCorreo(nomina.inicio),
      __PERIODO_FIN__: fechaCorreo(nomina.fin),
      __FECHA_PAGO__: fechaCorreo(nomina.pago),
      __EMPRESA__: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      __USER_FULLNAME__: usuario.nombre,
      __USER_SIGNATURE__: usuario.firma,
    };
    const adjunto =
      nombreArchivoSeguro(`Desprendible ${nomina.ref} ${empleado.nombre}`) ?? 'Desprendible';
    const mensaje = sustituir(datos.message, valores);
    // A la cola del módulo de correo: los avisos del módulo (sin cuenta, adjunto grande…) salen tal
    // cual como error de la petición.
    await this.correo.encolar({
      entidad: actor.entity,
      idUsuario: actor.id,
      tipo: 'nomina',
      idDocumento: empleado.rowid,
      refDocumento: `${nomina.ref} · ${empleado.nombre}`.slice(0, 120),
      para: separarCorreos(para),
      cc: separarCorreos(datos.sendtocc),
      asunto: sustituir(datos.subject.trim(), valores),
      html: esHtml(mensaje) ? mensaje : textoAHtml(mensaje),
      adjuntos: [{ nombre: `${adjunto}.pdf`, contenido: pdf.contenido, tipo: 'application/pdf' }],
      lote: `desprendibles-${nomina.id}`,
    });
    await this.nominas.registrarAccion(actor.id, {
      accion: 'correo',
      idLiquidacion: nomina.id,
      ref: nomina.ref,
      inicio: nomina.inicio,
      fin: nomina.fin,
      descripcion: `${empleado.nombre} <${para}>`,
    });
    return { status: 1, msg: 'En cola', email: para };
  }

  /** Quién envía: la cuenta de correo de nómina (CO4d), con el formato de la lista del diálogo. */
  private async remitentes(actor: UsuarioAutenticado, _v: Map<string, string>) {
    const cuenta = await this.cuentas.cuentaPara(actor.entity, 'nomina').catch(() => null);
    if (!cuenta) return [];
    const nombre = cuenta.nombreRemitente.trim();
    return [
      {
        id: 'cuenta',
        texto: nombre ? `${nombre} <${cuenta.remitente}>` : cuenta.remitente,
      },
    ];
  }

  /** Empleados de la nómina con su correo y si sirve (formato y registro MX del dominio). */
  private async empleadosCorreo(idNomina: number, idUsuario = 0): Promise<EmpleadoCorreo[]> {
    const empleados = await this.repo.empleados(idNomina, idUsuario);
    const dominios = new Set<string>();
    for (const e of empleados) {
      for (const c of [e.email, e.personalEmail]) {
        if (c && correoValido(c.trim())) dominios.add(dominioDe(c.trim()));
      }
    }
    const conMx = new Map(
      await Promise.all([...dominios].map(async (d) => [d, await dominioRecibe(d)] as const)),
    );
    return empleados.map((e) => {
      const { email, motivo } = correoEmpleado(
        [e.email, e.personalEmail],
        (d) => conMx.get(d) ?? true,
      );
      return {
        fk_user: e.fk_user,
        rowid: e.rowid,
        nombre: `${e.nombres} ${e.apellidos}`.trim(),
        cedula: e.cedula,
        email,
        emailValido: motivo === '',
        motivo,
      };
    });
  }

  private async nominaOError(id: number): Promise<NominaDesprendible> {
    const n = await this.repo.nomina(id);
    if (!n) throw new NotFoundException({ error: 'No se encontró la nómina.' });
    return n;
  }

  private async nominaLiquidada(id: number): Promise<NominaDesprendible> {
    const n = await this.nominaOError(id);
    if (n.estado !== NOMINA_LIQUIDADA) {
      throw new ConflictException({
        error: 'Solo se pueden enviar desprendibles de nóminas liquidadas.',
      });
    }
    return n;
  }

  // ─── Documentos (liquidador_document.php) ──────────────────────────────────

  /** Documentos de la fila: documents/nomina/liquidador/<ref>. Solo consulta. */
  async listarDocumentos(actor: UsuarioAutenticado, id: number) {
    const r = await this.documentos.listar(await this.carpeta(id), actor.entity);
    return { ...r, editable: false };
  }

  async abrirDocumento(id: number, nombre: string) {
    return this.documentos.abrir(await this.carpeta(id), nombre);
  }

  private async carpeta(id: number) {
    const f = await this.repo.fila(id);
    if (!f) throw new NotFoundException({ error: 'No se encontró la liquidación del empleado.' });
    const ref = nombreArchivoSeguro(texto(f.fila.ref) ?? '');
    if (!ref) throw new NotFoundException({ error: 'La liquidación no tiene documentos.' });
    return { modulo: 'nomina/liquidador', id, subcarpeta: ref, tipoObjeto: 'nomina_liquidador' };
  }
}

const nombreApellidos = (e: EmpleadoNominaBd) => `${e.apellidos} ${e.nombres}`.trim();

/**
 * isValidMXRecord: si el dominio tiene registro MX. Sin respuesta del DNS (caída, tiempo agotado) se
 * da por bueno, como Dolibarr cuando no puede consultar.
 */
async function dominioRecibe(dominio: string): Promise<boolean> {
  try {
    return (await resolveMx(dominio)).length > 0;
  } catch (e) {
    const codigo = (e as NodeJS.ErrnoException).code;
    return codigo !== 'ENOTFOUND' && codigo !== 'ENODATA';
  }
}
