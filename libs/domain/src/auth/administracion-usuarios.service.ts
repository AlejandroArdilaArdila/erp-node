import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { hashPasswordDolibarr } from '@erp/dolibarr';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  AdministracionUsuariosRepositorio,
  COLUMNAS_USUARIO,
  type DatosUsuario,
  type UsuarioFicha,
  type UsuarioFila,
} from './administracion-usuarios.repositorio.js';
import { ReferenciasUsuarioRepositorio } from './referencias-usuario.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

/** Caracteres que Dolibarr no acepta en el login (MAIN_LOGIN_BADCHARUNAUTHORIZED) y espacios. */
const LOGIN = /^[^\s,@<>"'`;\\/]+$/;
/** bcrypt solo usa los primeros 72 bytes: una clave más larga daría una falsa sensación de seguridad. */
const MAX_BYTES_CLAVE = 72;

const opcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));

const esquemaDatos = z
  .object({
    login: z
      .string()
      .trim()
      .min(1, 'El usuario es obligatorio')
      .max(50, 'Usuario: máximo 50 caracteres')
      .regex(LOGIN, 'El usuario no puede tener espacios ni , @ < > " \' ` ; \\ /'),
    nombre: opcional(50, 'Nombre'),
    apellido: opcional(50, 'Apellido'),
    correo: z
      .string()
      .trim()
      .max(255, 'Correo: máximo 255 caracteres')
      .nullish()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || z.email().safeParse(v).success, 'Correo inválido'),
    telefono: opcional(20, 'Teléfono'),
    movil: opcional(20, 'Móvil'),
    cargo: opcional(128, 'Cargo'),
    admin: z.boolean().default(false),
    empleado: z.boolean().default(true),
    idSupervisor: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
  })
  .strict();

const esquemaClave = z
  .string()
  .min(8, 'La clave debe tener al menos 8 caracteres')
  .refine((c) => Buffer.byteLength(c, 'utf8') <= MAX_BYTES_CLAVE, 'La clave es demasiado larga')
  .refine((c) => c.trim() === c, 'La clave no puede empezar ni terminar con espacios');

const esquemaNuevo = esquemaDatos.extend({ clave: esquemaClave }).strict();

/** Nombres legibles de las tablas más comunes para explicar por qué no se puede eliminar. */
const NOMBRE_TABLA: Record<string, string> = {
  facture: 'facturas de venta',
  facturedet: 'líneas de facturas',
  facture_fourn: 'facturas de proveedor',
  paiement: 'pagos de clientes',
  paiementfourn: 'pagos a proveedores',
  propal: 'presupuestos',
  commande: 'pedidos de venta',
  commande_fournisseur: 'pedidos a proveedor',
  societe: 'terceros',
  socpeople: 'contactos',
  product: 'productos',
  product_price: 'precios de productos',
  stock_mouvement: 'movimientos de inventario',
  actioncomm: 'eventos de agenda y auditoría',
  bank: 'movimientos bancarios',
  user: 'otros usuarios (los creó, modificó o los supervisa)',
  integrospos_terminal_aperturacierre: 'aperturas y cierres de caja',
  pos_entrada_salidas: 'entradas y salidas de caja',
  pos_auditoria: 'auditoría del POS',
  pos_login_logout: 'ingresos al POS',
  pos_cash: 'cajas del POS',
  integros_tomafisica: 'tomas físicas',
  user_employment: 'datos de empleo (nómina)',
  user_bonus: 'bonificaciones (nómina)',
  user_deductions: 'deducciones (nómina)',
  user_historial: 'historial laboral (nómina)',
  user_rib: 'cuentas bancarias del empleado',
};

export interface Eliminable {
  eliminable: boolean;
  /** Por qué no se puede (vacío si se puede). */
  motivos: string[];
}

/**
 * Administración de usuarios de Dolibarr desde la aplicación web: listado, ficha, crear, editar,
 * activar/desactivar, cambiar clave y eliminar (solo si no generó ningún registro). Imita los
 * efectos de User::create/update/setstatus/setPassword/delete de Dolibarr y deja el evento de
 * agenda que deja el módulo de auditoría de integros (AC_USER_*).
 *
 * Reglas:
 *  - Solo un administrador crea, edita, desactiva o elimina a un administrador, o da ese rol.
 *  - Nadie se desactiva, se elimina ni se quita el rol de administrador a sí mismo.
 *  - Siempre queda al menos un administrador activo.
 *  - Desactivar o cambiar la clave de otro cierra sus sesiones (web y POS).
 */
@Injectable()
export class AdministracionUsuariosService {
  constructor(
    private readonly repositorio: AdministracionUsuariosRepositorio,
    private readonly referencias: ReferenciasUsuarioRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  listar(actor: UsuarioAutenticado): Promise<UsuarioFila[]> {
    return this.repositorio.listar(actor.entity);
  }

  async ficha(actor: UsuarioAutenticado, id: number): Promise<UsuarioFicha> {
    const f = await this.repositorio.ficha(this.transaccionesDb(), id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'El usuario no existe.' });
    return f;
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<UsuarioFicha> {
    const { clave, ...datos } = validar(esquemaNuevo, entrada);
    if (datos.admin && !actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador puede crear administradores.' });
    }
    // bcrypt es lento a propósito: se calcula antes de abrir la transacción.
    const hash = await hashPasswordDolibarr(clave);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const eventos = await this.eventosActivos();
    const id = await this.transacciones.ejecutar(async (tx) => {
      await this.validarUnicoYSupervisor(tx, datos, actor.entity, null);
      const nuevo = await this.repositorio.crear(tx, datos, hash, actor.entity, actor.id, ahora);
      if (eventos.has('CREATE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_USER_CREATE',
          titulo: `Usuario ${datos.login} creado`,
          nota: `Usuario ${datos.login} - ${nombreCompleto(datos)}\nCreado desde la aplicación web.`,
          idUsuario: nuevo,
          idAutor: actor.id,
          ahora,
        });
      }
      return nuevo;
    });
    return this.ficha(actor, id);
  }

  async actualizar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<UsuarioFicha> {
    const datos = validar(esquemaDatos, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const eventos = await this.eventosActivos();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El usuario no existe.' });
      if ((antes.admin || datos.admin) && !actor.admin) {
        throw new ForbiddenException({
          error: 'Solo un administrador puede editar administradores o dar ese rol.',
        });
      }
      if (antes.admin && !datos.admin) {
        if (actor.id === id) {
          throw new BadRequestException({
            error: 'No puede quitarse a sí mismo el rol de administrador.',
          });
        }
        await this.exigirOtroAdmin(tx, actor.entity, id);
      }
      if (datos.idSupervisor === id) {
        throw new BadRequestException({ error: 'Un usuario no puede ser su propio supervisor.' });
      }
      await this.validarUnicoYSupervisor(tx, datos, actor.entity, id);
      const cambios = diferencias(antes, datos);
      if (cambios.length === 0) return;
      await this.repositorio.actualizar(tx, id, datos, actor.id);
      if (eventos.has('MODIFY')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_USER_MODIFY',
          titulo: `Usuario ${datos.login} modificado`,
          nota: `Usuario ${datos.login} - ${nombreCompleto(datos)}\n${cambios.join('\n')}`,
          idUsuario: id,
          idAutor: actor.id,
          ahora,
        });
      }
    });
    return this.ficha(actor, id);
  }

  async cambiarEstado(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<UsuarioFicha> {
    const { activo } = validar(z.object({ activo: z.boolean() }).strict(), entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const eventos = await this.eventosActivos();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const u = await this.repositorio.ficha(tx, id, actor.entity);
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      if (u.activo === activo) return;
      if (u.admin && !actor.admin) {
        throw new ForbiddenException({
          error: 'Solo un administrador puede activar o desactivar administradores.',
        });
      }
      if (!activo) {
        if (actor.id === id) {
          throw new BadRequestException({ error: 'No puede desactivar su propio usuario.' });
        }
        if (u.admin) await this.exigirOtroAdmin(tx, actor.entity, id);
      }
      await this.repositorio.cambiarEstado(tx, id, activo, actor.id);
      if (!activo) await this.repositorio.cerrarSesiones(tx, id);
      if (eventos.has('ENABLEDISABLE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_USER_ENABLEDISABLE',
          titulo: `Usuario ${u.login} ${activo ? 'activado' : 'desactivado'}`,
          nota: `Usuario ${u.login} - ${nombreCompleto(u)}\nEstado: ${activo ? 'activo' : 'inactivo'}`,
          idUsuario: id,
          idAutor: actor.id,
          ahora,
        });
      }
    });
    return this.ficha(actor, id);
  }

  async cambiarClave(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<void> {
    const { clave } = validar(z.object({ clave: esquemaClave }).strict(), entrada);
    const hash = await hashPasswordDolibarr(clave);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const u = await this.repositorio.ficha(tx, id, actor.entity);
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      if (u.admin && !actor.admin && actor.id !== id) {
        throw new ForbiddenException({
          error: 'Solo un administrador puede cambiar la clave de un administrador.',
        });
      }
      await this.repositorio.cambiarClave(tx, id, hash, ahora, actor.id);
      // Las sesiones de otro se cierran; las propias siguen (si no, el usuario se sacaría solo).
      if (actor.id !== id) await this.repositorio.cerrarSesiones(tx, id);
      await this.repositorio.registrarEvento(tx, {
        codigo: 'AC_USER_NEW_PASSWORD',
        titulo: `Contraseña modificada para ${u.login}`,
        nota: `Contraseña modificada para ${u.login} desde la aplicación web.`,
        idUsuario: id,
        idAutor: actor.id,
        ahora,
      });
    });
  }

  /** ¿Se puede eliminar? Revisa reglas y que no tenga ningún registro en todo el ERP. */
  async eliminable(actor: UsuarioAutenticado, id: number): Promise<Eliminable> {
    const u = await this.ficha(actor, id);
    const motivos: string[] = [];
    if (actor.id === id) motivos.push('No puede eliminar su propio usuario.');
    if (u.admin && !actor.admin)
      motivos.push('Solo un administrador puede eliminar administradores.');
    if (u.admin && u.activo) {
      const otros = await this.repositorio.otrosAdminsActivos(
        this.transaccionesDb(),
        actor.entity,
        id,
      );
      if (otros === 0) motivos.push('Es el único administrador activo.');
    }
    if (motivos.length > 0) return { eliminable: false, motivos };
    const { tablas, sinRevisar } = await this.referencias.registrosDe(id);
    if (tablas.length > 0) {
      motivos.push(
        `Tiene registros en: ${tablas.map((t) => NOMBRE_TABLA[t] ?? t).join(', ')}. Desactívelo en su lugar.`,
      );
    }
    if (sinRevisar.length > 0) {
      motivos.push(
        `No se pudo verificar ${sinRevisar.length === 1 ? 'la tabla' : 'las tablas'} ${sinRevisar.join(', ')} (tardó demasiado). Desactívelo en su lugar o intente más tarde.`,
      );
    }
    return { eliminable: motivos.length === 0, motivos };
  }

  /**
   * Elimina el usuario y sus datos propios (permisos, grupos, preferencias, favoritos, sesiones).
   * Antes revisa que no tenga registros (409 con los motivos si los tiene).
   */
  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const revision = await this.eliminable(actor, id);
    if (!revision.eliminable) throw new ConflictException({ error: revision.motivos.join(' ') });
    const ahora = formatearFechaHora(this.reloj.ahora());
    const eventos = await this.eventosActivos();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const u = await this.repositorio.ficha(tx, id, actor.entity);
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      await this.repositorio.eliminar(tx, id);
      if (eventos.has('DELETE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_USER_DELETE',
          titulo: `Usuario ${u.login} eliminado`,
          nota: `Usuario ${u.login} - ${nombreCompleto(u)}\nEliminado desde la aplicación web.`,
          idUsuario: id,
          idAutor: actor.id,
          ahora,
        });
      }
    });
  }

  private async validarUnicoYSupervisor(
    tx: Parameters<AdministracionUsuariosRepositorio['loginEnUso']>[0],
    datos: DatosUsuario,
    entity: number,
    id: number | null,
  ): Promise<void> {
    if (await this.repositorio.loginEnUso(tx, datos.login, entity, id)) {
      throw new ConflictException({ error: `El usuario "${datos.login}" ya existe.` });
    }
    if (
      datos.idSupervisor !== null &&
      !(await this.repositorio.existeUsuario(tx, datos.idSupervisor, entity))
    ) {
      throw new BadRequestException({ error: 'El supervisor no existe.' });
    }
  }

  private async exigirOtroAdmin(
    tx: Parameters<AdministracionUsuariosRepositorio['otrosAdminsActivos']>[0],
    entity: number,
    id: number,
  ): Promise<void> {
    if ((await this.repositorio.otrosAdminsActivos(tx, entity, id)) === 0) {
      throw new BadRequestException({
        error: 'Debe quedar al menos un administrador activo.',
      });
    }
  }

  /** Eventos de agenda de usuarios encendidos (MAIN_AGENDA_ACTIONAUTO_USER_*). */
  private async eventosActivos(): Promise<Set<string>> {
    const tipos = ['CREATE', 'MODIFY', 'ENABLEDISABLE', 'DELETE'];
    const valores = await this.constantes.valores(
      tipos.map((t) => `MAIN_AGENDA_ACTIONAUTO_USER_${t}`),
    );
    return new Set(
      tipos.filter((t) => (valores.get(`MAIN_AGENDA_ACTIONAUTO_USER_${t}`) ?? '') === '1'),
    );
  }

  /** Lecturas fuera de transacción: el repositorio acepta el ejecutor de la base. */
  private transaccionesDb() {
    return this.repositorio.ejecutorLectura();
  }
}

/**
 * Valida con zod y responde 400 { error } en español: los mensajes propios ya son completos; tipos
 * equivocados o campos de más (errores del cliente, no del usuario) dicen qué campo.
 */
function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  const mensaje =
    !p || p.code === 'invalid_type' || p.code === 'unrecognized_keys'
      ? `Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : campo})`
      : p.message;
  throw new BadRequestException({ error: `${mensaje}.` });
}

function nombreCompleto(u: {
  nombre: string | null;
  apellido: string | null;
  login: string;
}): string {
  return [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login;
}

const ETIQUETA_CAMPO: Record<keyof DatosUsuario, string> = {
  login: 'Usuario',
  nombre: 'Nombre',
  apellido: 'Apellido',
  correo: 'Correo',
  telefono: 'Teléfono',
  movil: 'Móvil',
  cargo: 'Cargo',
  admin: 'Administrador',
  empleado: 'Empleado',
  idSupervisor: 'Supervisor',
};

/** "Campo: antes -> después" de lo que cambió (como el registro de auditoría de integros). */
export function diferencias(antes: UsuarioFicha, despues: DatosUsuario): string[] {
  const mostrar = (v: string | number | boolean | null) =>
    v === null || v === '' ? '(vacío)' : typeof v === 'boolean' ? (v ? 'sí' : 'no') : `${v}`;
  return (Object.keys(COLUMNAS_USUARIO) as Array<keyof DatosUsuario>)
    .filter((k) => (antes[k] ?? null) !== (despues[k] ?? null))
    .map((k) => `${ETIQUETA_CAMPO[k]}: ${mostrar(antes[k])} -> ${mostrar(despues[k])}`);
}
