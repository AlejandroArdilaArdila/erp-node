import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AuditoriaUsuarioNominaService } from './auditoria-usuario-nomina.service.js';
import { CuentaPagoEmpleadoService } from './cuenta-pago-empleado.service.js';
import {
  type BancoAch,
  type CuentaUsuario,
  CuentasUsuarioRepositorio,
  type DatosCuenta,
} from './cuentas-usuario.repositorio.js';
import { PerfilNominaRepositorio } from './perfil-nomina.repositorio.js';

/** Quien consulta: permiso de Dolibarr `modulo.permiso[.subpermiso]` (o el administrador). */
export type TienePermisoNomina = (permiso: string) => boolean;

const texto = (max: number) =>
  z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v) => (v === null || v === undefined ? '' : String(v)))
    .refine((v) => [...v].length <= max, `máximo ${max} caracteres`);

// Corrige Dolibarr: sin validar, un texto más largo que la columna hacía fallar el INSERT en modo
// estricto y la API respondía éxito (y creaba los campos adicionales de la cuenta 0).
const esquemaCuenta = z.object({
  label: texto(30),
  bank: texto(255),
  number: texto(255),
  iban: texto(100),
  bic: texto(11),
  fk_banco_pago: z.coerce.number().int().min(0).max(999_999_999).nullish(),
  // Como api_perfil: lo que no sea S o D queda S (ahorros).
  tipo_cuenta: z.unknown().optional(),
});

/**
 * Cuentas bancarias del empleado: pestaña "RRHH y Banco" de la ficha del usuario (reemplaza
 * custom/nomina/admin/user_bank.php y bancos-usuario, guardar-banco-usuario y
 * eliminar-banco-usuario de api_perfil.class.php), con la auditoría de integros (pestaña 'banco').
 */
@Injectable()
export class CuentasUsuarioService {
  constructor(
    private readonly repositorio: CuentasUsuarioRepositorio,
    private readonly perfil: PerfilNominaRepositorio,
    private readonly auditoria: AuditoriaUsuarioNominaService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly cuentaPago: CuentaPagoEmpleadoService,
  ) {}

  /** Ver la pestaña: user/user_bank.php (user.user.lire, administrador o el propio usuario). */
  private puedeVer(actor: UsuarioAutenticado, id: number, tiene: TienePermisoNomina) {
    return actor.admin || tiene('user.user.lire') || actor.id === id;
  }

  /**
   * Editar las cuentas: el $permissiontoaddbankaccount de user/bank.php de Dolibarr (pestaña que
   * user_bank.php reemplaza). Corrige Dolibarr: la API de nómina no revisaba ningún permiso.
   */
  private puedeEditar(actor: UsuarioAutenticado, id: number, tiene: TienePermisoNomina) {
    return (
      actor.admin ||
      tiene('salaries.write') ||
      tiene('hrm.employee.write') ||
      tiene('user.user.creer') ||
      (actor.id === id && tiene('user.self.creer'))
    );
  }

  private prohibido(): never {
    throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
  }

  private async exigirUsuario(actor: UsuarioAutenticado, id: number) {
    const u = await this.perfil.usuario(this.perfil.ejecutorLectura(), id, actor.entity);
    if (!u) throw new NotFoundException({ error: 'Usuario no encontrado' });
  }

  /** bancos-usuario: las cuentas del empleado y los bancos ACH para elegir. */
  async listar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoNomina,
  ): Promise<{ ribs: CuentaUsuario[]; bancos: BancoAch[]; editable: boolean }> {
    if (!this.puedeVer(actor, id, tiene)) this.prohibido();
    await this.exigirUsuario(actor, id);
    const ej = this.repositorio.ejecutorLectura();
    const [ribs, bancos] = await Promise.all([
      this.repositorio.cuentas(ej, id),
      this.repositorio.bancosAch(ej),
    ]);
    return { ribs, bancos, editable: this.puedeEditar(actor, id, tiene) };
  }

  private async datos(entrada: unknown): Promise<DatosCuenta> {
    const r = esquemaCuenta.safeParse(entrada ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error: `Datos inválidos${p ? ` (${p.path.join('.') || 'cuerpo'}: ${p.message})` : ''}.`,
      });
    }
    const d = r.data;
    const idBanco = d.fk_banco_pago && d.fk_banco_pago > 0 ? d.fk_banco_pago : null;
    if (
      idBanco &&
      !(await this.repositorio.existeBancoAch(this.repositorio.ejecutorLectura(), idBanco))
    ) {
      throw new BadRequestException({ error: 'El banco ACH no existe.' });
    }
    return {
      label: d.label,
      bank: d.bank,
      number: d.number,
      iban: d.iban,
      bic: d.bic,
      idBancoPago: idBanco,
      tipoCuenta: d.tipo_cuenta === 'D' ? 'D' : 'S',
    };
  }

  /** Cambio en la pestaña con su auditoría, en una transacción corta. */
  private async conAuditoria<T>(
    actor: UsuarioAutenticado,
    id: number,
    cambio: (tx: LegacyTx) => Promise<T>,
  ): Promise<T> {
    const agenda = await this.auditoria.agendaActiva();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      if (!(await this.perfil.bloquearUsuario(tx, id, actor.entity))) {
        throw new NotFoundException({ error: 'Usuario no encontrado' });
      }
      const antes = await this.auditoria.foto(tx, id, 'banco', actor.entity);
      const r = await cambio(tx);
      // Mientras conviva el ERP clásico: la cuenta que manda, copiada a los campos que lee el PHP.
      await this.cuentaPago.sincronizarClasico(tx, id);
      await this.auditoria.registrar(tx, {
        pestana: 'banco',
        idUsuario: id,
        antes,
        idAutor: actor.id,
        entidad: actor.entity,
        ahora,
        agenda,
      });
      return r;
    });
  }

  /** guardar-banco-usuario: crea (idCuenta null) o edita una cuenta del empleado. */
  async guardar(
    actor: UsuarioAutenticado,
    id: number,
    idCuenta: number | null,
    entrada: unknown,
    tiene: TienePermisoNomina,
  ): Promise<{ rowid: number }> {
    if (!this.puedeEditar(actor, id, tiene)) this.prohibido();
    const d = await this.datos(entrada);
    const rowid = await this.conAuditoria(actor, id, async (tx) => {
      let cuenta = idCuenta;
      if (cuenta) {
        // Corrige Dolibarr: con una cuenta de otro usuario no la editaba, pero sí cambiaba sus
        // campos adicionales (banco ACH y tipo).
        if (!(await this.repositorio.bloquearCuenta(tx, cuenta, id))) {
          throw new NotFoundException({ error: 'La cuenta bancaria no existe.' });
        }
        await this.repositorio.actualizar(tx, cuenta, id, d);
      } else {
        cuenta = await this.repositorio.crear(tx, id, actor.entity, d);
        // Corrige Dolibarr: la cuenta nueva entraba como predeterminada sin quitárselo a las
        // demás (quedaban varias; la pantalla mostraba la de mayor id, que sigue siendo esta).
        await this.repositorio.marcarPredeterminada(tx, cuenta, id);
      }
      await this.repositorio.guardarExtras(tx, cuenta, d);
      return cuenta;
    });
    return { rowid };
  }

  /** eliminar-banco-usuario. */
  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
    idCuenta: number,
    tiene: TienePermisoNomina,
  ): Promise<{ rowid: number }> {
    if (!this.puedeEditar(actor, id, tiene)) this.prohibido();
    await this.conAuditoria(actor, id, async (tx) => {
      // Corrige Dolibarr: borraba la cuenta con ese id fuera de quien fuera, sin transacción.
      if (!(await this.repositorio.bloquearCuenta(tx, idCuenta, id))) {
        throw new NotFoundException({ error: 'La cuenta bancaria no existe.' });
      }
      await this.repositorio.eliminar(tx, idCuenta, id);
    });
    return { rowid: idCuenta };
  }
}
