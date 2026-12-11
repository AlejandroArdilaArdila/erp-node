import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { cifrarDolibarr, descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CuentaCorreoFila,
  CuentasCorreoRepositorio,
  type DatosCuenta,
} from './cuentas-correo.repositorio.js';
import { type MensajeCorreo, bytesAdjuntos } from './proveedores/mensaje.js';
import {
  type ConexionCorreo,
  ErrorCorreo,
  LIMITE_BYTES,
  ProveedoresCorreo,
} from './proveedores/proveedores.js';
import {
  correoValido,
  esTipoCorreo,
  NOMBRE_PROVEEDOR,
  type ProveedorCorreo,
  TIPOS_CORREO,
} from './tipos-correo.js';

const SCRIPT = 'sql/2026-12-11_correo.sql';

/** Conexión sin secretos, para la pantalla. */
export type ConexionVisible =
  | { servidor: string; puerto: number; seguridad: string; usuario: string; tieneClave: boolean }
  | { tenant: string; clienteId: string; tieneSecreto: boolean }
  | { cuentaServicio: string; tieneLlave: boolean };

export interface CuentaCorreo {
  id: number;
  nombre: string;
  proveedor: ProveedorCorreo;
  proveedorNombre: string;
  remitente: string;
  nombreRemitente: string;
  responderA: string;
  porDefecto: boolean;
  activa: boolean;
  ultimaPrueba: string | null;
  pruebaOk: boolean | null;
  ultimoError: string;
  conexion: ConexionVisible;
  /** Tipos de documento asignados a esta cuenta. */
  tipos: string[];
}

export interface EstadoCorreo {
  instalado: boolean;
  script: string;
  cuentas: CuentaCorreo[];
  tipos: Array<{ tipo: string; nombre: string; idCuenta: number | null }>;
  limitesMb: Record<ProveedorCorreo, number>;
}

const texto = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres.`);
const correo = z.string().trim().toLowerCase().refine(correoValido, 'Escriba un correo válido.');
const base = {
  nombre: texto(100).min(1, 'Escriba el nombre de la cuenta.'),
  remitente: correo,
  nombreRemitente: texto(255).default(''),
  responderA: z
    .string()
    .trim()
    .toLowerCase()
    .refine((c) => c === '' || correoValido(c), 'El correo para responder no es válido.')
    .default(''),
  activa: z.boolean().default(true),
};
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esquemaCuenta = z.discriminatedUnion('proveedor', [
  z.object({
    ...base,
    proveedor: z.literal('smtp'),
    servidor: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]{1,253}$/, 'Escriba el servidor SMTP (p. ej. smtp.dominio.com).'),
    puerto: z.coerce.number().int().min(1, 'Puerto no válido.').max(65535, 'Puerto no válido.'),
    seguridad: z.enum(['ninguna', 'starttls', 'ssl']),
    usuario: texto(255).default(''),
    clave: z.string().max(500).default(''),
  }),
  z.object({
    ...base,
    proveedor: z.literal('graph'),
    tenant: z
      .string()
      .trim()
      .refine(
        (v) => GUID.test(v) || /^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v),
        'El inquilino es el id del directorio (GUID) o el dominio (empresa.onmicrosoft.com).',
      ),
    clienteId: z.string().trim().regex(GUID, 'El id de la aplicación (cliente) es un GUID.'),
    secreto: z.string().max(500).default(''),
  }),
  z.object({
    ...base,
    proveedor: z.literal('google'),
    /** El archivo JSON de la llave de la cuenta de servicio (vacío al editar: se conserva). */
    credencial: z.string().max(20_000).default(''),
  }),
]);
type EntradaCuenta = z.infer<typeof esquemaCuenta>;

const esquemaPrueba = z.object({ para: correo });
const esquemaUso = z.object({
  tipo: z.string().refine(esTipoCorreo, 'Tipo de documento no válido.'),
  idCuenta: z.number().int().positive().nullable(),
});

function leer<T>(esquema: z.ZodType<T>, cuerpo: unknown): T {
  const r = esquema.safeParse(cuerpo);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
  }
  return r.data;
}

function leerConfig(json: string): Record<string, unknown> {
  try {
    const d: unknown = JSON.parse(json);
    return d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const cad = (v: unknown) => (typeof v === 'string' ? v : '');

/** Lee la llave JSON de una cuenta de servicio de Google. */
function credencialGoogle(json: string): { cuentaServicio: string; llavePrivada: string } {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new BadRequestException({
      error: 'Pegue el contenido completo del archivo JSON de la llave de la cuenta de servicio.',
    });
  }
  const cuentaServicio = cad(d.client_email);
  const llavePrivada = cad(d.private_key);
  if (
    d.type !== 'service_account' ||
    !correoValido(cuentaServicio) ||
    !llavePrivada.includes('PRIVATE KEY')
  ) {
    throw new BadRequestException({
      error: 'El archivo no es una llave de cuenta de servicio de Google (type "service_account").',
    });
  }
  return { cuentaServicio, llavePrivada };
}

/**
 * Administración → Correo: cuentas de envío (SMTP, Microsoft 365 o Google Workspace), cuenta por
 * defecto, cuenta por tipo de documento y prueba de envío. Solo administradores. Los secretos se
 * guardan cifrados con la clave de la instancia y nunca vuelven al navegador.
 */
@Injectable()
export class CuentasCorreoService {
  constructor(
    private readonly repo: CuentasCorreoRepositorio,
    private readonly proveedores: ProveedoresCorreo,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo el administrador puede configurar el correo.' });
    }
  }

  private async exigir(actor: UsuarioAutenticado): Promise<void> {
    this.exigirAdmin(actor);
    if (!(await this.repo.instalado())) {
      throw new BadRequestException({
        error: `Faltan las tablas del correo: hay que correr ${SCRIPT} en la base.`,
      });
    }
  }

  private cifrar(valor: string): string {
    const clave = this.config.dolibarrInstanceKey;
    if (valor !== '' && clave === '') {
      throw new BadRequestException({
        error:
          'Falta la clave de cifrado de la instancia en la configuración del servidor: no se pueden guardar claves.',
      });
    }
    return cifrarDolibarr(valor, clave);
  }

  private descifrar(valor: unknown): string {
    const v = descifrarDolibarr(cad(valor), this.config.dolibarrInstanceKey);
    if (v === null) {
      throw new ErrorCorreo(
        'La clave guardada no se puede descifrar: vuelva a escribirla en la cuenta.',
        false,
      );
    }
    return v;
  }

  private visible(c: CuentaCorreoFila, tipos: string[]): CuentaCorreo {
    const cfg = leerConfig(c.config);
    const conexion: ConexionVisible =
      c.proveedor === 'smtp'
        ? {
            servidor: cad(cfg.servidor),
            puerto: Number(cfg.puerto ?? 0),
            seguridad: cad(cfg.seguridad),
            usuario: cad(cfg.usuario),
            tieneClave: cad(cfg.clave) !== '',
          }
        : c.proveedor === 'graph'
          ? {
              tenant: cad(cfg.tenant),
              clienteId: cad(cfg.clienteId),
              tieneSecreto: cad(cfg.secreto) !== '',
            }
          : { cuentaServicio: cad(cfg.cuentaServicio), tieneLlave: cad(cfg.llavePrivada) !== '' };
    return {
      id: c.id,
      nombre: c.nombre,
      proveedor: c.proveedor,
      proveedorNombre: NOMBRE_PROVEEDOR[c.proveedor] ?? c.proveedor,
      remitente: c.remitente,
      nombreRemitente: c.nombreRemitente,
      responderA: c.responderA,
      porDefecto: c.porDefecto,
      activa: c.activa,
      ultimaPrueba: c.ultimaPrueba,
      pruebaOk: c.pruebaOk,
      ultimoError: c.ultimoError,
      conexion,
      tipos,
    };
  }

  async estado(actor: UsuarioAutenticado): Promise<EstadoCorreo> {
    this.exigirAdmin(actor);
    const limitesMb = {
      smtp: LIMITE_BYTES.smtp / 1048576,
      graph: LIMITE_BYTES.graph / 1048576,
      google: LIMITE_BYTES.google / 1048576,
    };
    if (!(await this.repo.instalado())) {
      return {
        instalado: false,
        script: SCRIPT,
        cuentas: [],
        tipos: TIPOS_CORREO.map((x) => ({ ...x, idCuenta: null })),
        limitesMb,
      };
    }
    const [cuentas, usos] = await Promise.all([
      this.repo.cuentas(actor.entity),
      this.repo.usos(actor.entity),
    ]);
    const deCuenta = (id: number) => usos.filter((u) => u.idCuenta === id).map((u) => u.tipo);
    return {
      instalado: true,
      script: SCRIPT,
      cuentas: cuentas.map((c) => this.visible(c, deCuenta(c.id))),
      tipos: TIPOS_CORREO.map((x) => ({
        ...x,
        idCuenta: usos.find((u) => u.tipo === x.tipo)?.idCuenta ?? null,
      })),
      limitesMb,
    };
  }

  /** Arma el JSON de la configuración; en una edición, los secretos vacíos se conservan. */
  private configDe(d: EntradaCuenta, anterior: CuentaCorreoFila | null): string {
    const previa =
      anterior && anterior.proveedor === d.proveedor ? leerConfig(anterior.config) : {};
    if (d.proveedor === 'smtp') {
      const clave = d.clave !== '' ? this.cifrar(d.clave) : cad(previa.clave);
      if (d.usuario !== '' && clave === '') {
        throw new BadRequestException({ error: 'Escriba la clave del usuario SMTP.' });
      }
      return JSON.stringify({
        servidor: d.servidor,
        puerto: d.puerto,
        seguridad: d.seguridad,
        usuario: d.usuario,
        clave: d.usuario === '' ? '' : clave,
      });
    }
    if (d.proveedor === 'graph') {
      const secreto = d.secreto.trim() !== '' ? this.cifrar(d.secreto.trim()) : cad(previa.secreto);
      if (secreto === '') {
        throw new BadRequestException({
          error: 'Escriba el secreto de la aplicación de Microsoft.',
        });
      }
      return JSON.stringify({ tenant: d.tenant, clienteId: d.clienteId, secreto });
    }
    if (d.credencial.trim() === '') {
      if (!cad(previa.llavePrivada)) {
        throw new BadRequestException({
          error: 'Pegue el archivo JSON de la llave de la cuenta de servicio de Google.',
        });
      }
      return JSON.stringify({
        cuentaServicio: cad(previa.cuentaServicio),
        llavePrivada: cad(previa.llavePrivada),
      });
    }
    const g = credencialGoogle(d.credencial);
    return JSON.stringify({
      cuentaServicio: g.cuentaServicio,
      llavePrivada: this.cifrar(g.llavePrivada),
    });
  }

  private datos(d: EntradaCuenta, config: string): DatosCuenta {
    return {
      nombre: d.nombre,
      proveedor: d.proveedor,
      remitente: d.remitente,
      nombreRemitente: d.nombreRemitente,
      responderA: d.responderA,
      config,
      activa: d.activa,
    };
  }

  async crear(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaCuenta, cuerpo);
    if (await this.repo.nombreUsado(actor.entity, d.nombre, 0)) {
      throw new BadRequestException({ error: `Ya hay una cuenta llamada «${d.nombre}».` });
    }
    const config = this.configDe(d, null);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar(async (tx) => {
      // La primera cuenta queda por defecto.
      const primera = (await this.repo.contar(actor.entity, tx)) === 0;
      return this.repo.crear(tx, actor.entity, {
        ...this.datos(d, config),
        porDefecto: primera,
        idUsuario: actor.id,
        ahora,
      });
    });
    return {
      id,
      mensaje: `Cuenta «${d.nombre}» creada. Use «Probar» para enviar un correo de prueba.`,
    };
  }

  async editar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaCuenta, cuerpo);
    const anterior = await this.repo.cuenta(id, actor.entity);
    if (!anterior) throw new NotFoundException({ error: 'La cuenta no existe.' });
    if (await this.repo.nombreUsado(actor.entity, d.nombre, id)) {
      throw new BadRequestException({ error: `Ya hay una cuenta llamada «${d.nombre}».` });
    }
    if (anterior.porDefecto && !d.activa) {
      throw new BadRequestException({
        error: 'No se puede desactivar la cuenta por defecto: marque otra por defecto primero.',
      });
    }
    const config = this.configDe(d, anterior);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar((tx) =>
      this.repo.editar(tx, id, { ...this.datos(d, config), idUsuario: actor.id, ahora }),
    );
    return { mensaje: `Cuenta «${d.nombre}» guardada.` };
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const c = await this.repo.cuenta(id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    if (c.porDefecto && (await this.repo.contar(actor.entity)) > 1) {
      throw new BadRequestException({
        error: 'Es la cuenta por defecto: marque otra por defecto antes de eliminarla.',
      });
    }
    // Sus asignaciones por documento caen por la llave foránea; esos documentos usarán la por defecto.
    await this.transacciones.ejecutar((tx) => this.repo.eliminar(tx, id));
    return { mensaje: `Cuenta «${c.nombre}» eliminada.` };
  }

  async porDefecto(actor: UsuarioAutenticado, id: number): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const c = await this.repo.cuenta(id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    if (!c.activa) {
      throw new BadRequestException({ error: 'Active la cuenta antes de marcarla por defecto.' });
    }
    await this.transacciones.ejecutar((tx) => this.repo.fijarPorDefecto(tx, actor.entity, id));
    return { mensaje: `«${c.nombre}» es ahora la cuenta por defecto.` };
  }

  async asignarUso(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaUso, cuerpo);
    const nombreTipo = TIPOS_CORREO.find((x) => x.tipo === d.tipo)?.nombre ?? d.tipo;
    if (d.idCuenta !== null) {
      const c = await this.repo.cuenta(d.idCuenta, actor.entity);
      if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
      await this.repo.fijarUso(actor.entity, d.tipo, c.id);
      return { mensaje: `${nombreTipo}: sale desde «${c.nombre}».` };
    }
    await this.repo.fijarUso(actor.entity, d.tipo, null);
    return { mensaje: `${nombreTipo}: sale desde la cuenta por defecto.` };
  }

  /** La conexión descifrada de una cuenta (solo en memoria). */
  conexion(c: CuentaCorreoFila): ConexionCorreo {
    const cfg = leerConfig(c.config);
    if (c.proveedor === 'smtp') {
      const seguridad = cad(cfg.seguridad);
      return {
        proveedor: 'smtp',
        servidor: cad(cfg.servidor),
        puerto: Number(cfg.puerto ?? 25) || 25,
        seguridad: seguridad === 'ssl' || seguridad === 'starttls' ? seguridad : 'ninguna',
        usuario: cad(cfg.usuario),
        clave: this.descifrar(cfg.clave),
      };
    }
    if (c.proveedor === 'graph') {
      return {
        proveedor: 'graph',
        tenant: cad(cfg.tenant),
        clienteId: cad(cfg.clienteId),
        secreto: this.descifrar(cfg.secreto),
      };
    }
    return {
      proveedor: 'google',
      cuentaServicio: cad(cfg.cuentaServicio),
      llavePrivada: this.descifrar(cfg.llavePrivada),
    };
  }

  /**
   * Envía ya, con esa cuenta (el remitente es el de la cuenta). Lanza ErrorCorreo. Nunca dentro de
   * una transacción.
   */
  async enviarCon(
    c: CuentaCorreoFila,
    m: Omit<MensajeCorreo, 'de' | 'responderA'>,
  ): Promise<{ idMensaje: string | null }> {
    const mensaje: MensajeCorreo = {
      ...m,
      de: { correo: c.remitente, nombre: c.nombreRemitente || undefined },
      responderA: c.responderA || undefined,
    };
    const limite = LIMITE_BYTES[c.proveedor];
    if (bytesAdjuntos(mensaje) > limite) {
      throw new ErrorCorreo(
        `Los adjuntos pasan de ${limite / 1048576} MB, el máximo de ${NOMBRE_PROVEEDOR[c.proveedor]}.`,
        false,
      );
    }
    return this.proveedores.enviar(this.conexion(c), mensaje);
  }

  /** Cuenta activa para el tipo de documento (la asignada o la por defecto), o null. */
  cuentaPara(entidad: number, tipo: string): Promise<CuentaCorreoFila | null> {
    return this.repo.cuentaPara(entidad, tipo);
  }

  /** Envía un correo de prueba y deja el resultado en la cuenta. */
  async probar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ ok: boolean; mensaje: string }> {
    await this.exigir(actor);
    const { para } = leer(esquemaPrueba, cuerpo);
    const c = await this.repo.cuenta(id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    const ahora = formatearFechaHora(this.reloj.ahora());
    try {
      await this.enviarCon(c, {
        para: [para],
        asunto: `Prueba de correo · ${c.nombre}`,
        html:
          `<p>Este es un correo de prueba de la cuenta <strong>${escaparHtml(c.nombre)}</strong> ` +
          `(${NOMBRE_PROVEEDOR[c.proveedor]}), enviado desde el ERP el ${ahora}.</p>` +
          '<p>Si lo recibió, la cuenta está lista para enviar documentos.</p>',
      });
    } catch (e) {
      const mensaje =
        e instanceof ErrorCorreo ? e.message : 'Error inesperado al enviar el correo de prueba.';
      await this.repo.guardarPrueba(c.id, { ahora, ok: false, error: mensaje });
      return { ok: false, mensaje };
    }
    await this.repo.guardarPrueba(c.id, { ahora, ok: true, error: '' });
    return { ok: true, mensaje: `Correo de prueba enviado a ${para} desde ${c.remitente}.` };
  }
}

export const escaparHtml = (t: string) =>
  t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
