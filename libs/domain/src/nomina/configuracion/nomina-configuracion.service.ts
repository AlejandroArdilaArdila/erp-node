import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { motivoViatico } from '../comun/deducciones-externas.js';
import { esFecha } from '../comun/fechas.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import {
  type CuentaPagoEmpleado,
  type CuentaRrhh,
  resolverCuentaPago,
} from '../perfil/cuenta-pago-empleado.js';
import { CuentaPagoEmpleadoService } from '../perfil/cuenta-pago-empleado.service.js';
import { PerfilNominaService } from '../perfil/perfil-nomina.service.js';
import { diferencias, type Foto } from './auditoria-nomina.js';
import { NominaConfiguracionRepositorio } from './nomina-configuracion.repositorio.js';
import {
  type BonoAsignado,
  type ColumnaCuenta,
  type ConceptoNomina,
  type DeduccionAsignada,
  type EmpleadoNomina,
  type EntidadSeguridadSocial,
  type RolNomina,
} from './nomina-configuracion.tipos.js';
import {
  CAMPOS_CONCEPTOS,
  CAMPOS_EMPLEADOS,
  CAMPOS_SEGURIDAD_SOCIAL,
} from './nomina-configuracion.sql.js';
import { NominaConfiguracionAuditoriaRepositorio } from './nomina-configuracion-auditoria.repositorio.js';
import { NominaConfiguracionRecurrentesRepositorio } from './nomina-configuracion-recurrentes.repositorio.js';

/** Entidad de Dolibarr ($conf->entity). */
const ENTIDAD = 1;
const CARD = '/custom/nomina/configuracion.php';

const DECIMAL = /^\d{1,20}(\.\d{1,2})?$/;

/** Valor de dinero: número o texto decimal ≥ 0 con hasta 2 decimales (se guarda como texto). */
const dinero = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const s = (typeof v === 'number' ? String(v) : v).trim().replace(/^\+/, '');
  if (!DECIMAL.test(s)) {
    ctx.addIssue({ code: 'custom', message: 'debe ser un valor positivo con máximo 2 decimales' });
    return z.NEVER;
  }
  return s;
});
const fecha = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    const s = (v ?? '').trim();
    if (s === '') return null;
    if (!esFecha(s)) {
      ctx.addIssue({ code: 'custom', message: 'debe ser una fecha AAAA-MM-DD' });
      return z.NEVER;
    }
    return s;
  });
const id = z.coerce.number().int().min(0).default(0);

const ESQUEMA_ASIGNACION = z
  .object({
    /** Id de la asignación (0 o ausente = nueva). */
    id,
    /** Id del concepto del catálogo (0 o ausente = crear uno con `concepto`). */
    idConcepto: id,
    concepto: z.string().max(300).optional().default(''),
    valor: dinero,
    desde: fecha,
    hasta: fecha,
  })
  .refine((a) => !a.desde || !a.hasta || a.desde <= a.hasta, {
    message: 'la fecha final es anterior a la inicial',
  });

const ESQUEMA_BONOS = z.object({
  bonos: z.array(ESQUEMA_ASIGNACION).max(200).default([]),
  eliminados: z.array(z.coerce.number().int().positive()).max(200).default([]),
});
const ESQUEMA_DEDUCCIONES = z.object({
  deducciones: z.array(ESQUEMA_ASIGNACION).max(200).default([]),
  eliminados: z.array(z.coerce.number().int().positive()).max(200).default([]),
});

const ESQUEMA_CUENTA_EMPRESA = z
  .object({ idCuentaEmpresa: z.union([z.number().int().positive(), z.null()]) })
  .strict();
const ESQUEMA_PREDETERMINADA = z.object({ idCuenta: z.number().int().positive() }).strict();

const cuenta = z
  .union([z.string().max(32), z.null()])
  .optional()
  .transform((v) =>
    v === undefined ? undefined : v === null || v.trim() === '' ? null : v.trim(),
  );
const ESQUEMA_CUENTAS_SS = z.object({ cuentaDebito: cuenta, cuentaCredito: cuenta }).strict();
const ESQUEMA_CUENTAS_CONCEPTO = z
  .object({
    cuentaDebito: cuenta,
    cuentaCredito: cuenta,
    cuentaDebito100: cuenta,
    cuentaCredito100: cuenta,
  })
  .strict();
const COLUMNAS: Record<string, ColumnaCuenta> = {
  cuentaDebito: 'cuenta_debito',
  cuentaCredito: 'cuenta_credito',
  cuentaDebito100: 'cuenta_debito_100',
  cuentaCredito100: 'cuenta_credito_100',
};

const ESQUEMA_TERCERO = z
  .object({ idTercero: z.union([z.number().int().positive(), z.null()]) })
  .strict();

function validar<T extends z.ZodTypeAny>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

const sinCuenta = (): CuentaPagoEmpleado => resolverCuentaPago([], null);

/** "Banco — número (Ahorros)", como la lista de cuentas del perfil de nómina. */
function etiquetaCuenta(c: CuentaRrhh): string {
  const banco = (c.nombreBancoAch ?? '').trim() || (c.banco ?? '').trim();
  const tipo = c.tipoCuenta === 'D' ? 'Corriente' : 'Ahorros';
  return `${banco || 'Sin banco'} — ${(c.numero ?? '').trim() || 'sin número'} (${tipo})`;
}

/** Valor que se guarda en el catálogo de deducciones (texto, como (float) de PHP: sin ceros de más). */
const valorCatalogo = (v: string) => (v.includes('.') ? v.replace(/\.?0+$/, '') : v);

/** Empleado de la grilla con la cuenta a la que se le paga (de RRHH y Banco). */
export interface EmpleadoConCuenta extends EmpleadoNomina {
  cuentaPago: CuentaPagoEmpleado;
}

export interface PantallaEmpleados {
  filas: EmpleadoConCuenta[];
  total: number;
  /** Cuentas abiertas de la empresa, para elegir desde cuál se le paga. */
  cuentasEmpresa: Array<{ id: number; label: string }>;
}

/** Cuentas de RRHH y Banco del empleado, para elegir la predeterminada desde la configuración. */
export interface CuentasEmpleadoNomina {
  cuentaPago: CuentaPagoEmpleado;
  cuentas: Array<{ id: number; etiqueta: string; predeterminada: boolean }>;
}

/**
 * Configuración de nómina (custom/nomina/configuracion.php y class/api_configuracion.class.php):
 * cuenta de la empresa para pagar, cuenta de pago del empleado (solo se muestra y se elige la
 * predeterminada: los datos son los de RRHH y Banco), bonos y deducciones recurrentes de los
 * empleados del grupo NOMINA, entidades de seguridad social (tercero y cuentas por rol) y cuentas
 * de los conceptos por rol. Cada guardado deja la auditoría de integros que tomaba
 * nominaViaticosAuditoriaDesdeApi('configuracion'). Elegir la cuenta predeterminada usa la operación
 * del perfil de nómina (su auditoría es la de la pestaña del usuario).
 *
 * Corrige Dolibarr:
 *  - La API no exigía ningún permiso (cualquier usuario con api key cambiaba cuentas y deducciones de
 *    nómina); ahora nomina.empleados.write, el mismo del menú Configuración.
 *  - Dinero como float: los valores se validan como decimales exactos (≥ 0, hasta 2 decimales).
 *  - Fechas, banco, tipo de cuenta, concepto, rol, tercero y cuentas del PUC no se validaban (se
 *    guardaban ids o cuentas inexistentes, que después la grilla no mostraba); una fecha final
 *    anterior a la inicial también se guardaba.
 *  - "actualizar" respondía "Actualizado correctamente" aunque el usuario no fuera empleado de
 *    nómina (no actualizaba nada): ahora 404.
 *  - "actualizar_seguridad_social" dejaba poner un tercero en cualquier fila del diccionario, también
 *    en las de porcentajes (RIESGO_ARL), que usan `valor` para el porcentaje: ahora solo EPS, ARL,
 *    AFP, CAJA y CESANTIAS.
 *  - Las cuentas por rol se crean con INSERT … ON DUPLICATE KEY (dos guardados a la vez del mismo
 *    rol fallaban con clave duplicada).
 */
@Injectable()
export class NominaConfiguracionService {
  constructor(
    private readonly repositorio: NominaConfiguracionRepositorio,
    private readonly recurrentes: NominaConfiguracionRecurrentesRepositorio,
    private readonly auditoria: NominaConfiguracionAuditoriaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly parametros: ParametrosNominaService,
    private readonly base: BaseNominaRepositorio,
    private readonly cuentaPago: CuentaPagoEmpleadoService,
    private readonly perfil: PerfilNominaService,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  /** Foto antes, escritura y foto después en la misma transacción; registra lo que cambió. */
  private async conAuditoria(
    actor: UsuarioAutenticado,
    a: {
      modulo: string;
      elementtype: string;
      idElemento: number;
      card: string;
      foto: (tx: LegacyEjecutor) => Promise<Foto>;
    },
    escribir: (tx: LegacyEjecutor, ahora: string) => Promise<void>,
  ): Promise<void> {
    await this.transacciones.ejecutar(async (tx) => {
      const ahora = this.ahora();
      const antes = await a.foto(tx);
      await escribir(tx, ahora);
      const cambios = diferencias(antes, await a.foto(tx));
      await this.auditoria.registrarAuditoria(tx, {
        modulo: a.modulo,
        card: a.card,
        elementtype: a.elementtype,
        idElemento: a.idElemento,
        idUsuario: actor.id,
        ahora,
        cambios,
      });
    });
  }

  private auditoriaEmpleado(id: number) {
    return {
      modulo: 'nomina_empleados',
      elementtype: 'nomina_empleado',
      idElemento: id,
      card: CARD,
      foto: (tx: LegacyEjecutor) => this.auditoria.fotoEmpleado(tx, id),
    };
  }

  private auditoriaConfiguracion(tab: 'seguridad_social' | 'conceptos') {
    return {
      modulo: 'nomina_configuracion',
      elementtype: 'nomina_configuracion',
      idElemento: ENTIDAD,
      card: `${CARD}#${tab}`,
      foto: (tx: LegacyEjecutor) =>
        tab === 'seguridad_social'
          ? this.auditoria.fotoSeguridadSocial(tx, ENTIDAD)
          : this.auditoria.fotoConceptos(tx, ENTIDAD),
    };
  }

  private async exigirEmpleado(id: number): Promise<void> {
    const idGrupo = id > 0 ? await this.parametros.idGrupoNomina(ENTIDAD) : null;
    if (idGrupo === null || !(await this.repositorio.esEmpleado(idGrupo, ENTIDAD, id))) {
      throw new NotFoundException({ error: 'El empleado no existe o no es de nómina.' });
    }
  }

  // ------------------------------------------------------------------ empleados (usuarios / actualizar)

  async empleados(entrada: unknown): Promise<PantallaEmpleados> {
    const consulta = validarConsulta(CAMPOS_EMPLEADOS, entrada);
    const idGrupo = await this.parametros.idGrupoNomina(ENTIDAD);
    const [lista, cuentasEmpresa] = await Promise.all([
      idGrupo === null
        ? { filas: [], total: 0 }
        : this.repositorio.empleados(idGrupo, ENTIDAD, consulta),
      this.repositorio.bancosAbiertos(ENTIDAD),
    ]);
    const cuentas = await this.cuentaPago.deEmpleados(lista.filas.map((f) => f.id));
    const filas = lista.filas.map((f) => ({
      ...f,
      cuentaPago: cuentas.get(f.id) ?? sinCuenta(),
    }));
    return { filas, total: lista.total, cuentasEmpresa };
  }

  /**
   * Cuenta de la empresa desde la que se le paga al empleado (llx_user_extrafields.fk_bank). El
   * número y el tipo de la cuenta del empleado ya no se guardan aquí: son los de RRHH y Banco.
   */
  async actualizarCuentaEmpresa(actor: UsuarioAutenticado, idUsuario: number, entrada: unknown) {
    const e = entrada !== null && typeof entrada === 'object' ? entrada : {};
    if ('tipoCuenta' in e || 'numeroCuenta' in e) {
      throw new BadRequestException({
        error: 'El número y el tipo de cuenta del empleado se editan en RRHH y Banco.',
      });
    }
    const { idCuentaEmpresa } = validar(ESQUEMA_CUENTA_EMPRESA, entrada);
    await this.exigirEmpleado(idUsuario);
    if (
      idCuentaEmpresa !== null &&
      !(await this.repositorio.bancosAbiertos(ENTIDAD)).some((b) => b.id === idCuentaEmpresa)
    ) {
      throw new BadRequestException({ error: 'La cuenta bancaria no existe o está cerrada.' });
    }
    await this.conAuditoria(actor, this.auditoriaEmpleado(idUsuario), (tx) =>
      this.repositorio.actualizarCuentaEmpresa(tx, idUsuario, idCuentaEmpresa),
    );
    return { ok: true };
  }

  /** Cuenta de pago del empleado y sus cuentas de RRHH y Banco (para elegir la predeterminada). */
  async cuentasEmpleado(idUsuario: number): Promise<CuentasEmpleadoNomina> {
    await this.exigirEmpleado(idUsuario);
    const { cuentaPago, cuentas } = await this.cuentaPago.detalle(idUsuario);
    return {
      cuentaPago,
      cuentas: cuentas.map((c) => ({
        id: c.id,
        etiqueta: etiquetaCuenta(c),
        predeterminada: c.id === cuentaPago.idCuenta && cuentaPago.origen === 'predeterminada',
      })),
    };
  }

  /**
   * Elige la cuenta predeterminada del empleado (la de pago): la misma operación de RRHH y Banco y
   * del perfil de nómina (bloquea al usuario y la cuenta, transacción, auditoría del perfil y copia
   * al ERP clásico).
   */
  async elegirCuentaPredeterminada(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<CuentasEmpleadoNomina> {
    const { idCuenta } = validar(ESQUEMA_PREDETERMINADA, entrada);
    await this.exigirEmpleado(idUsuario);
    await this.perfil.elegirCuentaPredeterminada(actor, idUsuario, idCuenta);
    return this.cuentasEmpleado(idUsuario);
  }

  // ------------------------------------------------------------------ bonos (bonos / setBonuses)

  async bonos(
    idUsuario: number,
  ): Promise<{ asignados: BonoAsignado[]; catalogo: Array<{ id: number; label: string }> }> {
    await this.exigirEmpleado(idUsuario);
    const [asignados, catalogo] = await Promise.all([
      this.recurrentes.bonos(idUsuario),
      this.recurrentes.catalogoBonos(),
    ]);
    return { asignados, catalogo };
  }

  async guardarBonos(actor: UsuarioAutenticado, idUsuario: number, entrada: unknown) {
    const datos = validar(ESQUEMA_BONOS, entrada);
    await this.exigirEmpleado(idUsuario);
    await this.conAuditoria(actor, this.auditoriaEmpleado(idUsuario), async (tx, ahora) => {
      await this.recurrentes.borrarBonos(tx, idUsuario, datos.eliminados);
      for (const b of datos.bonos) {
        let idConcepto = b.idConcepto;
        const label = b.concepto.trim();
        if (idConcepto === 0 && label !== '') {
          idConcepto = await this.recurrentes.crearConceptoBono(tx, label);
        }
        if (idConcepto === 0) continue;
        if (!(await this.recurrentes.existeConceptoBono(tx, idConcepto))) {
          throw new BadRequestException({ error: `El bono #${idConcepto} no existe.` });
        }
        await this.recurrentes.guardarAsignacion(tx, 'user_bonus', {
          id: b.id,
          idUsuario,
          idConcepto,
          valor: b.valor,
          desde: b.desde,
          hasta: b.hasta,
          ahora,
        });
      }
    });
    return this.bonos(idUsuario);
  }

  // ------------------------------------------------------------------ deducciones (deducciones-usuario / setDeducciones)

  async deducciones(idUsuario: number): Promise<{
    asignadas: DeduccionAsignada[];
    catalogo: Array<{ id: number; label: string; valor: string }>;
  }> {
    await this.exigirEmpleado(idUsuario);
    const [filas, catalogo] = await Promise.all([
      this.recurrentes.deducciones(idUsuario),
      this.recurrentes.catalogoDeducciones(),
    ]);
    const viaticos = await this.base.deduccionesDeViaticos([
      ...filas.map((f) => f.idConcepto),
      ...catalogo.map((c) => c.id),
    ]);
    const motivo = (idConcepto: number) => {
      const ref = viaticos.get(idConcepto);
      return ref === undefined ? '' : motivoViatico(ref);
    };
    return {
      asignadas: filas.map((f) => ({ ...f, bloqueo: motivo(f.idConcepto) })),
      // Las de otro módulo no se asignan a mano a otros empleados.
      catalogo: catalogo.filter((c) => motivo(c.id) === ''),
    };
  }

  async guardarDeducciones(actor: UsuarioAutenticado, idUsuario: number, entrada: unknown) {
    const datos = validar(ESQUEMA_DEDUCCIONES, entrada);
    await this.exigirEmpleado(idUsuario);
    await this.conAuditoria(actor, this.auditoriaEmpleado(idUsuario), async (tx, ahora) => {
      // Deducciones de otro módulo (cobro de un viático): no se borran ni se cambian desde aquí.
      const conceptos = await this.recurrentes.conceptosDeAsignaciones(tx, [
        ...datos.eliminados,
        ...datos.deducciones.map((d) => d.id),
      ]);
      const concepto = (d: { id: number; idConcepto: number }) =>
        d.idConcepto || (conceptos.get(d.id) ?? 0);
      const viaticos = await this.base.deduccionesDeViaticos(
        [...datos.eliminados.map((e) => conceptos.get(e) ?? 0), ...datos.deducciones.map(concepto)],
        tx,
      );
      for (const e of datos.eliminados) {
        const ref = viaticos.get(conceptos.get(e) ?? 0);
        if (ref !== undefined) throw new BadRequestException({ error: motivoViatico(ref) });
      }
      await this.recurrentes.borrarDeducciones(tx, idUsuario, datos.eliminados);
      for (const d of datos.deducciones) {
        if (viaticos.has(concepto(d))) continue;
        let idConcepto = d.idConcepto;
        const label = d.concepto.trim();
        if (idConcepto === 0 && label !== '') {
          idConcepto = await this.recurrentes.crearConceptoDeduccion(
            tx,
            label,
            valorCatalogo(d.valor),
          );
        }
        if (idConcepto === 0) continue;
        if (!(await this.recurrentes.existeConceptoDeduccion(tx, idConcepto))) {
          throw new BadRequestException({ error: `La deducción #${idConcepto} no existe.` });
        }
        await this.recurrentes.guardarAsignacion(tx, 'user_deductions', {
          id: d.id,
          idUsuario,
          idConcepto,
          valor: d.valor,
          desde: d.desde,
          hasta: d.hasta,
          ahora,
        });
      }
    });
    return this.deducciones(idUsuario);
  }

  // ------------------------------------------------------------------ seguridad social

  seguridadSocial(
    entrada: unknown,
  ): Promise<{ filas: EntidadSeguridadSocial[]; total: number; roles: RolNomina[] }> {
    return this.repositorio.seguridadSocial(validarConsulta(CAMPOS_SEGURIDAD_SOCIAL, entrada));
  }

  /** actualizar_seguridad_social: el tercero (columna valor) de la entidad. */
  async asignarTercero(actor: UsuarioAutenticado, idEntidad: number, entrada: unknown) {
    const { idTercero } = validar(ESQUEMA_TERCERO, entrada);
    await this.conAuditoria(actor, this.auditoriaConfiguracion('seguridad_social'), async (tx) => {
      if (!(await this.repositorio.entidadConfigurable(tx, idEntidad))) {
        throw new NotFoundException({ error: 'La entidad de seguridad social no existe.' });
      }
      if (idTercero !== null && !(await this.repositorio.terceroActivo(tx, idTercero))) {
        throw new BadRequestException({ error: 'El tercero no existe o está inactivo.' });
      }
      await this.repositorio.asignarTerceroSeguridadSocial(tx, idEntidad, idTercero);
    });
    return { ok: true };
  }

  private async guardarCuentas(
    actor: UsuarioAutenticado,
    tipo: 'seguridad_social' | 'conceptos',
    idFila: number,
    idRol: number,
    datos: Record<string, string | null | undefined>,
  ) {
    const cambios = Object.entries(datos)
      .filter((e): e is [string, string | null] => e[1] !== undefined)
      .map(([k, valor]) => ({ columna: COLUMNAS[k], valor }));
    if (cambios.length === 0) return { ok: true };
    await this.conAuditoria(actor, this.auditoriaConfiguracion(tipo), async (tx) => {
      const existe =
        tipo === 'seguridad_social'
          ? await this.repositorio.entidadConfigurable(tx, idFila)
          : await this.repositorio.conceptoExiste(tx, idFila);
      if (!existe) {
        throw new NotFoundException({
          error:
            tipo === 'seguridad_social'
              ? 'La entidad de seguridad social no existe.'
              : 'El concepto no existe.',
        });
      }
      if (!(await this.repositorio.rolActivo(tx, idRol))) {
        throw new BadRequestException({ error: 'El rol no existe o está inactivo.' });
      }
      for (const c of cambios) {
        if (c.valor !== null && !(await this.repositorio.cuentaActiva(tx, c.valor))) {
          throw new BadRequestException({
            error: `La cuenta ${c.valor} no existe en el PUC o está inactiva.`,
          });
        }
      }
      await this.repositorio.guardarCuentasRol(
        tx,
        tipo === 'seguridad_social' ? 'c_nomina_config_contable_ss' : 'c_nomina_config_contable',
        {
          columnaFk: tipo === 'seguridad_social' ? 'fk_entidad_ss' : 'fk_concepto',
          idFila,
          idRol,
          entidad: ENTIDAD,
          cambios,
        },
      );
    });
    return { ok: true };
  }

  /** actualizar_config_ss_rol: cuentas débito / crédito de la entidad para un rol. */
  cuentasSeguridadSocial(
    actor: UsuarioAutenticado,
    idEntidad: number,
    idRol: number,
    entrada: unknown,
  ) {
    return this.guardarCuentas(
      actor,
      'seguridad_social',
      idEntidad,
      idRol,
      validar(ESQUEMA_CUENTAS_SS, entrada),
    );
  }

  // ------------------------------------------------------------------ conceptos

  conceptos(
    entrada: unknown,
  ): Promise<{ filas: ConceptoNomina[]; total: number; roles: RolNomina[] }> {
    return this.repositorio.conceptos(validarConsulta(CAMPOS_CONCEPTOS, entrada));
  }

  /** actualizar_config_concepto_rol: cuentas (también las del 100 %) del concepto para un rol. */
  cuentasConcepto(actor: UsuarioAutenticado, idConcepto: number, idRol: number, entrada: unknown) {
    return this.guardarCuentas(
      actor,
      'conceptos',
      idConcepto,
      idRol,
      validar(ESQUEMA_CUENTAS_CONCEPTO, entrada),
    );
  }

  // ------------------------------------------------------------------ combos

  buscarTerceros(q: unknown) {
    return this.repositorio.buscarTerceros(typeof q === 'string' ? q.trim() : '');
  }

  buscarCuentas(q: unknown) {
    return this.repositorio.buscarCuentas(typeof q === 'string' ? q.trim() : '');
  }
}
