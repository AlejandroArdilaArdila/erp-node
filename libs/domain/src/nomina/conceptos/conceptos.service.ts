import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  type Catalogo,
  ConceptosRepositorio,
  type FilaCatalogo,
  type LibranzaFila,
} from './conceptos.repositorio.js';
import {
  aplicaEnPeriodo,
  type BonoVigente,
  bonosVigentes,
  type DeduccionVigente,
  deduccionesVigentes,
  esFechaIso,
  periodoDeNomina,
  rangoVigencia,
  valorConcepto,
  valorMoneda,
} from './conceptos.js';

/** Catálogos de retención por tipo de la URL. */
const TIPOS: Record<string, { mensual: Catalogo; semestral: Catalogo }> = {
  retenciones: { mensual: 'retenciones', semestral: 'retencionesSemestrales' },
  'no-constitutivos': { mensual: 'noConstitutivos', semestral: 'noConstitutivosSemestrales' },
  'rentas-exentas': { mensual: 'rentasExentas', semestral: 'rentasExentasSemestrales' },
};

/** Más empleados de los que tiene una nómina real: corta pedidos desbordados. */
const MAX_EMPLEADOS = 2000;

type Cuerpo = Record<string, unknown>;
const cuerpo = (v: unknown): Cuerpo =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Cuerpo) : {};

export interface BonoUsuario {
  rowid: number;
  label: string;
  idbonus: number;
  value: string;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  cuenta_contable: string;
  cuenta_nombre: string;
}

export interface ListaDeducciones {
  aResult: Record<string, DeduccionVigente>;
  sum: string;
}

export interface RecurrentesEmpleado {
  bonosRecurrentes: string;
  bonosRecurrentesJson: Record<string, BonoVigente>;
  deduccionesRecurrentes: string;
  deduccionesRecurrentesJson: Record<string, DeduccionVigente>;
}

/**
 * Conceptos recurrentes del liquidador de nómina (reemplaza en api_nomina.class.php los
 * catálogos de retención, bonos, deducciones y libranzas, y Liquidador::getSumBonuses,
 * getListBonuses y getRetListAdditional). Los permisos los exige el controlador: leer,
 * nomina.liquidador.read; cambiar, nomina.liquidador.write.
 *
 * Corrige Dolibarr:
 *  - Ninguna ruta pedía permiso, y todas armaban el SQL con los datos del pedido (inyección).
 *  - Valores, fechas, cuentas y empleados sin validar: aquí 400/404 (un valor que no es número
 *    quedaba en 0; un concepto o empleado inexistente dejaba asignaciones huérfanas).
 *  - Desactivar o cambiar la cuenta de un bono o deducción que no existe decía "éxito": 404.
 *  - Crear una deducción sin nombre se aceptaba si traía valor.
 *  - saveDeductions con {label, rowid, value} (como lo manda nomina.js) guardaba 1: se toma value.
 *  - Los valores en JSON como número (1500.5) se leían como pesos con puntos de miles (15005).
 *  - Las horas (tms) se guardaban con formato de 12 horas o con NOW() del servidor MySQL: aquí la
 *    hora local (Reloj).
 *  - Quitar bonos desde el perfil (saveBonus.eliminados) BORRABA el concepto del catálogo, que
 *    usan otros empleados y las nóminas ya guardadas: aquí se desactiva y se quita a todos.
 *  - deduction/payroll/delete borraba el detalle (llx_deducciones) de nóminas ya liquidadas del
 *    empleado: aquí desactiva la deducción y quita solo su asignación (user_deductions).
 *  - Las escrituras de varias sentencias no iban en transacción.
 */
@Injectable()
export class ConceptosService {
  constructor(
    private readonly repositorio: ConceptosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  private tipo(tipo: string) {
    const t = Object.hasOwn(TIPOS, tipo) ? TIPOS[tipo] : undefined;
    if (!t) throw new NotFoundException({ error: 'Catálogo de retención desconocido.' });
    return t;
  }

  private label(v: unknown, max: number): string {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) throw new BadRequestException({ error: 'El nombre es obligatorio.' });
    if (s.length > max) {
      throw new BadRequestException({ error: `El nombre admite ${max} caracteres.` });
    }
    return s;
  }

  private idEmpleado(v: unknown, opcional: true): number | null;
  private idEmpleado(v: unknown, opcional?: false): number;
  private idEmpleado(v: unknown, opcional = false): number | null {
    if (opcional && (v === undefined || v === null || v === '' || v === 0 || v === '0')) {
      return null;
    }
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0) {
      throw new BadRequestException({ error: 'Empleado inválido.' });
    }
    return n;
  }

  private async exigirEmpleado(ej: LegacyEjecutor, actor: UsuarioAutenticado, id: number) {
    if (!(await this.repositorio.existeUsuario(ej, id, actor.entity))) {
      throw new NotFoundException({ error: 'El empleado no existe.' });
    }
  }

  private valor(v: unknown, moneda = false): string {
    const d = moneda ? valorMoneda(v) : valorConcepto(v ?? 0);
    if (!d) throw new BadRequestException({ error: 'Valor inválido.' });
    return d.toString();
  }

  private fechaOpcional(v: unknown, campo: string): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !esFechaIso(v)) {
      throw new BadRequestException({ error: `${campo}: fecha AAAA-MM-DD.` });
    }
    return v;
  }

  private vigencia(e: Cuerpo): { inicio: string | null; fin: string | null } {
    const inicio = this.fechaOpcional(e.fecha_inicio, 'fecha_inicio');
    const fin = this.fechaOpcional(e.fecha_fin, 'fecha_fin');
    if (inicio && fin && fin < inicio) {
      throw new BadRequestException({ error: 'La vigencia termina antes de empezar.' });
    }
    return { inicio, fin };
  }

  /** Cuenta contable propia ('' o ausente = la del rol del empleado). */
  private async cuenta(ej: LegacyEjecutor, v: unknown): Promise<string | null> {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string')
      throw new BadRequestException({ error: 'Cuenta contable inválida.' });
    const c = v.trim();
    if (c === '') return null;
    if (c.length > 32 || !(await this.repositorio.existeCuenta(ej, c))) {
      throw new BadRequestException({ error: 'La cuenta contable no existe.' });
    }
    return c;
  }

  private hoy(): string {
    return this.ahora().slice(0, 10);
  }

  // ── Catálogos de retención ─────────────────────────────────────────────────

  /** withholdings, non-constitutives-incomes y exempt-incomes (code 1). */
  async catalogo(tipo: string): Promise<FilaCatalogo[]> {
    return this.repositorio.catalogo(
      this.repositorio.ejecutorLectura(),
      this.tipo(tipo).mensual,
      1,
    );
  }

  /** …/semester: los catálogos semestrales (code 1). */
  async catalogoSemestral(tipo: string): Promise<FilaCatalogo[]> {
    return this.repositorio.catalogo(
      this.repositorio.ejecutorLectura(),
      this.tipo(tipo).semestral,
      1,
    );
  }

  /** …/additional: los que agregó el usuario (code 2). */
  async adicionales(tipo: string): Promise<FilaCatalogo[]> {
    return this.repositorio.catalogo(
      this.repositorio.ejecutorLectura(),
      this.tipo(tipo).mensual,
      2,
    );
  }

  /** POST …/additional: agrega uno y devuelve los adicionales. */
  async agregarAdicional(tipo: string, entrada: unknown): Promise<FilaCatalogo[]> {
    const catalogo = this.tipo(tipo).mensual;
    const label = this.label(cuerpo(entrada).label, 300);
    await this.transacciones.ejecutar((tx) =>
      this.repositorio.agregarAlCatalogo(tx, catalogo, label),
    );
    return this.adicionales(tipo);
  }

  // ── Vigentes en el período (lo que lee el liquidador) ──────────────────────

  private async deduccionesDe(
    ej: LegacyEjecutor,
    idUsuario: number,
    rango: [string, string],
  ): Promise<ListaDeducciones> {
    const [asignadas, globales, antiguas] = await Promise.all([
      this.repositorio.deduccionesAsignadas(ej, idUsuario, rango[0], rango[1]),
      this.repositorio.deduccionesSinAsignar(ej, idUsuario, 'globales'),
      this.repositorio.deduccionesSinAsignar(ej, idUsuario, 'antiguas'),
    ]);
    const todas = [...asignadas, ...globales, ...antiguas];
    const [protegidas, nombres] = await Promise.all([
      this.repositorio.deduccionesProtegidas(
        ej,
        asignadas.map((d) => d.id),
      ),
      this.repositorio.nombresCuentas(
        ej,
        todas.map((d) => d.cuenta ?? ''),
      ),
    ]);
    return deduccionesVigentes(asignadas, globales, antiguas, protegidas, nombres);
  }

  /**
   * GET ret/additional: deducciones del empleado vigentes en el período de la nómina abierta
   * (inicioPeriodo/finPeriodo dd/mm/aaaa; sin período, hoy). Sin empleado, solo las globales.
   */
  deducciones(idUsuario: number, periodo: { inicioPeriodo?: unknown; finPeriodo?: unknown }) {
    return this.deduccionesDe(
      this.repositorio.ejecutorLectura(),
      idUsuario,
      rangoVigencia(periodoDeNomina(periodo), this.hoy()),
    );
  }

  /** POST recurrentes-periodo: bonos y deducciones vigentes en el período de varios empleados. */
  async recurrentesPeriodo(entrada: unknown): Promise<Record<string, RecurrentesEmpleado>> {
    const e = cuerpo(entrada);
    const periodo = periodoDeNomina(e);
    if (!periodo) {
      throw new BadRequestException({
        error: 'Período inválido: se esperan inicioPeriodo y finPeriodo en dd/mm/yyyy',
      });
    }
    if (!fechaValida(e.inicioPeriodo) || !fechaValida(e.finPeriodo)) {
      throw new BadRequestException({
        error: 'Período inválido: se esperan inicioPeriodo y finPeriodo en dd/mm/yyyy',
      });
    }
    if (!Array.isArray(e.fk_users) || e.fk_users.length > MAX_EMPLEADOS) {
      throw new BadRequestException({ error: `fk_users: lista de hasta ${MAX_EMPLEADOS} ids.` });
    }
    const ids = [...new Set(e.fk_users.map((v) => Math.trunc(Number(v))))].filter(
      (n) => Number.isSafeInteger(n) && n > 0,
    );
    const rango = rangoVigencia(periodo, this.hoy());
    const ej = this.repositorio.ejecutorLectura();
    const salida: Record<string, RecurrentesEmpleado> = {};
    for (const id of ids) {
      const [bonos, deducciones] = await Promise.all([
        this.repositorio.bonosVigentes(ej, id, rango[0], rango[1]),
        this.deduccionesDe(ej, id, rango),
      ]);
      const b = bonosVigentes(bonos);
      salida[String(id)] = {
        bonosRecurrentes: b.suma.toString(),
        bonosRecurrentesJson: b.lista,
        deduccionesRecurrentes: deducciones.sum,
        deduccionesRecurrentesJson: deducciones.aResult,
      };
    }
    return salida;
  }

  // ── Bonos ──────────────────────────────────────────────────────────────────

  /** getBonuses/{id}: bonos activos asignados al empleado con el nombre de su cuenta. */
  async bonosUsuario(idUsuario: number): Promise<Record<string, BonoUsuario>> {
    const ej = this.repositorio.ejecutorLectura();
    const filas = await this.repositorio.bonosUsuario(ej, idUsuario);
    const nombres = await this.repositorio.nombresCuentas(
      ej,
      filas.map((f) => f.cuenta ?? ''),
    );
    const salida: Record<string, BonoUsuario> = {};
    // Como el PHP: un bono con dos vigencias deja la última asignación
    for (const f of filas) {
      salida[String(f.id)] = {
        rowid: f.id,
        label: f.label,
        idbonus: f.idAsignacion,
        value: Decimal.desdeTexto(f.valor).toString(),
        fecha_inicio: f.fechaInicio,
        fecha_fin: f.fechaFin,
        cuenta_contable: f.cuenta ?? '',
        cuenta_nombre: nombres.get(f.cuenta ?? '') ?? '',
      };
    }
    return salida;
  }

  /**
   * POST bonus/additional: crea un bono. Recurrente (active 1): se asigna al empleado con su
   * vigencia. De una sola vez (active 0): solo queda en el catálogo, inactivo.
   */
  async crearBono(actor: UsuarioAutenticado, entrada: unknown) {
    const e = cuerpo(entrada);
    const label = this.label(e.label, 300);
    const valor = this.valor(e.default);
    const idUsuario = this.idEmpleado(e.fkuser, true);
    const activo = activoDe(e.active);
    const { inicio, fin } = this.vigencia(e);
    const periodo = periodoDeNomina(e);
    const ahora = this.ahora();
    const id = await this.transacciones.ejecutar(async (tx) => {
      const cuenta = await this.cuenta(tx, e.cuenta);
      if (idUsuario !== null) await this.exigirEmpleado(tx, actor, idUsuario);
      const nuevo = await this.repositorio.crearBono(tx, { label, activo, cuenta });
      if (activo && idUsuario !== null) {
        await this.repositorio.asignarBono(tx, {
          idConcepto: nuevo,
          idUsuario,
          valor,
          fechaInicio: inicio,
          fechaFin: fin,
          ahora,
        });
      }
      return { nuevo, cuenta };
    });
    const elemento = { rowid: id.nuevo, label, value: valor, global: 0, fk_user: idUsuario };
    if (!activo) {
      return { status: 200, isOneTime: true, aResult: { [String(id.nuevo)]: elemento } };
    }
    return {
      status: 200,
      aResult: {
        [String(id.nuevo)]: {
          ...elemento,
          fecha_inicio: inicio,
          fecha_fin: fin,
          cuenta_contable: id.cuenta ?? '',
        },
      },
      // Con el período de la nómina abierta: si la vigencia no se solapa, el bono queda creado
      // pero no suma en esta nómina
      aplicaEnPeriodo: aplicaEnPeriodo(inicio, fin, periodo),
    };
  }

  private async exigirBono(tx: LegacyEjecutor, id: number) {
    if (!(await this.repositorio.bono(tx, id))) {
      throw new NotFoundException({ error: 'El bono no existe.' });
    }
  }

  /** POST bonus/disable/{id}: el bono deja de aplicar (a todos los empleados). */
  async desactivarBono(id: number): Promise<{ status: true; msg: string }> {
    await this.transacciones.ejecutar(async (tx) => {
      await this.exigirBono(tx, id);
      await this.repositorio.desactivarBono(tx, id);
    });
    return { status: true, msg: 'Se eliminó el bono' };
  }

  /** POST bonus/account/{id}: cuenta contable propia del bono (vacía = la del rol). */
  async cuentaBono(id: number, entrada: unknown): Promise<{ status: true; msg: string }> {
    await this.transacciones.ejecutar(async (tx) => {
      await this.exigirBono(tx, id);
      await this.repositorio.cuentaBono(
        tx,
        id,
        await this.cuenta(tx, cuerpo(entrada).cuenta ?? ''),
      );
    });
    return { status: true, msg: 'Cuenta contable actualizada' };
  }

  /** GET bonus/payroll/delete: desactiva el bono y lo quita a todos los empleados. */
  async eliminarBono(id: number): Promise<{ status: 200 }> {
    await this.transacciones.ejecutar(async (tx) => {
      await this.exigirBono(tx, id);
      await this.repositorio.desactivarBono(tx, id);
      await this.repositorio.quitarBonoATodos(tx, id);
    });
    return { status: 200 };
  }

  /** POST bonus/update: valor del bono para el empleado (lo asigna si no lo tenía, sin vigencia). */
  async valorBono(
    actor: UsuarioAutenticado,
    idBono: number,
    idUsuario: number,
    entrada: unknown,
  ): Promise<{ status: 200 }> {
    const valor = this.valor(cuerpo(entrada).value);
    const ahora = this.ahora();
    await this.transacciones.ejecutar(async (tx) => {
      await this.exigirBono(tx, idBono);
      await this.exigirEmpleado(tx, actor, idUsuario);
      const asignaciones = await this.repositorio.asignacionesBono(tx, idBono, idUsuario);
      if (asignaciones.length) {
        await this.repositorio.valorBonoUsuario(tx, idBono, idUsuario, valor);
      } else {
        await this.repositorio.asignarBono(tx, {
          idConcepto: idBono,
          idUsuario,
          valor,
          fechaInicio: null,
          fechaFin: null,
          ahora,
        });
      }
    });
    return { status: 200 };
  }

  /**
   * POST saveBonus/{id} (porcentaje.js): guarda los bonos del empleado. aData: { idBono |
   * 'nuevo_N': { label, value } } (value con formato de pesos); eliminados: ids de bonos que se
   * desactivan y se quitan a todos.
   */
  async guardarBonos(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<{ status: true; message: string }> {
    const e = cuerpo(entrada);
    const eliminados = e.eliminados ?? [];
    if (!Array.isArray(eliminados)) {
      throw new BadRequestException({ error: 'eliminados: lista de ids.' });
    }
    const idsEliminar = eliminados.map((v) => this.idConcepto(v));
    const datos = cuerpo(e.aData);
    const cambios = Object.entries(datos).map(([clave, v]) => {
      const d = cuerpo(v);
      const valor = this.valor(d.value, true);
      if (clave.startsWith('nuevo_')) {
        return { nuevo: true as const, label: this.label(d.label, 300), valor };
      }
      return { nuevo: false as const, id: this.idConcepto(clave), valor };
    });
    const ahora = this.ahora();
    await this.transacciones.ejecutar(async (tx) => {
      await this.exigirEmpleado(tx, actor, idUsuario);
      for (const id of idsEliminar) {
        await this.exigirBono(tx, id);
        await this.repositorio.desactivarBono(tx, id);
        await this.repositorio.quitarBonoATodos(tx, id);
      }
      for (const c of cambios) {
        if (c.nuevo) {
          const id = await this.repositorio.crearBono(tx, {
            label: c.label,
            activo: true,
            cuenta: null,
          });
          await this.repositorio.asignarBono(tx, {
            idConcepto: id,
            idUsuario,
            valor: c.valor,
            fechaInicio: null,
            fechaFin: null,
            ahora,
          });
          continue;
        }
        await this.exigirBono(tx, c.id);
        const [asignacion] = await this.repositorio.asignacionesBono(tx, c.id, idUsuario);
        if (asignacion) {
          await this.repositorio.valorAsignacionBono(tx, asignacion, c.valor, ahora);
        } else {
          await this.repositorio.asignarBono(tx, {
            idConcepto: c.id,
            idUsuario,
            valor: c.valor,
            fechaInicio: null,
            fechaFin: null,
            ahora,
          });
        }
      }
    });
    return { status: true, message: 'Bonos actualizados correctamente.' };
  }

  private idConcepto(v: unknown): number {
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0) {
      throw new BadRequestException({ error: 'Concepto inválido.' });
    }
    return n;
  }

  // ── Deducciones ────────────────────────────────────────────────────────────

  /**
   * POST ret/additional: crea una deducción. Recurrente (active 1): se asigna al empleado con su
   * vigencia y devuelve sus deducciones vigentes en el período. De una sola vez (active 0): solo
   * el elemento nuevo.
   */
  async crearDeduccion(actor: UsuarioAutenticado, entrada: unknown) {
    const e = cuerpo(entrada);
    const label = this.label(e.label, 300);
    const valor = this.valor(e.default);
    const global = siNo(e.global);
    const idUsuario = this.idEmpleado(e.fkuser, true);
    const activo = activoDe(e.active);
    const { inicio, fin } = this.vigencia(e);
    const ahora = this.ahora();
    const id = await this.transacciones.ejecutar(async (tx) => {
      const cuenta = await this.cuenta(tx, e.cuenta);
      if (idUsuario !== null) await this.exigirEmpleado(tx, actor, idUsuario);
      const nuevo = await this.repositorio.crearDeduccion(tx, {
        label,
        valor,
        global,
        idUsuario,
        activo,
        cuenta,
      });
      if (activo && idUsuario !== null) {
        await this.repositorio.asignarDeduccion(tx, {
          idConcepto: nuevo,
          idUsuario,
          valor,
          fechaInicio: inicio,
          fechaFin: fin,
          ahora,
        });
      }
      return nuevo;
    });
    if (!activo) {
      return {
        aResult: {
          [String(id)]: {
            rowid: id,
            label,
            value: valor,
            valueSet: valor,
            global: 0,
            fk_user: idUsuario,
          },
        },
        isOneTime: true,
      };
    }
    // La lista que se devuelve es la vigente en el período de la nómina abierta
    return this.deducciones(idUsuario ?? 0, e);
  }

  /** La deducción existe y no la generó otro módulo. */
  private async deduccionEditable(tx: LegacyEjecutor, id: number): Promise<string> {
    if (!(await this.repositorio.deduccion(tx, id))) {
      throw new NotFoundException({ error: 'La deducción no existe.' });
    }
    return (await this.repositorio.deduccionesProtegidas(tx, [id])).get(id) ?? '';
  }

  /** POST deduction/disable/{id}. */
  async desactivarDeduccion(id: number): Promise<{ status: boolean; msg: string }> {
    return this.transacciones.ejecutar(async (tx) => {
      const bloqueo = await this.deduccionEditable(tx, id);
      if (bloqueo) return { status: false, msg: bloqueo };
      await this.repositorio.desactivarDeduccion(tx, id);
      return { status: true, msg: 'Se eliminó la deducción' };
    });
  }

  /** POST deduction/account/{id}: cuenta contable propia (vacía = "Otras deducciones" del rol). */
  async cuentaDeduccion(id: number, entrada: unknown): Promise<{ status: boolean; msg: string }> {
    return this.transacciones.ejecutar(async (tx) => {
      const bloqueo = await this.deduccionEditable(tx, id);
      if (bloqueo) return { status: false, msg: bloqueo };
      const cuenta = await this.cuenta(tx, cuerpo(entrada).cuenta ?? '');
      await this.repositorio.cuentaDeduccion(tx, id, cuenta);
      return { status: true, msg: 'Cuenta contable actualizada' };
    });
  }

  /** GET deduction/payroll/delete: desactiva la deducción y se la quita al empleado. */
  async eliminarDeduccion(
    actor: UsuarioAutenticado,
    id: number,
    idUsuario: number,
  ): Promise<{ status: 200 | 300 }> {
    return this.transacciones.ejecutar(async (tx) => {
      if (await this.deduccionEditable(tx, id)) return { status: 300 as const };
      await this.exigirEmpleado(tx, actor, idUsuario);
      await this.repositorio.desactivarDeduccion(tx, id);
      await this.repositorio.quitarDeduccionAUsuario(tx, id, idUsuario);
      return { status: 200 as const };
    });
  }

  /** GET getDeductions/{id}: todo el catálogo de deducciones con el valor del empleado. */
  async catalogoDeducciones(
    idUsuario: number,
  ): Promise<Record<string, { rowid: number; label: string; value: string | null }>> {
    const filas = await this.repositorio.catalogoDeduccionesConValor(
      this.repositorio.ejecutorLectura(),
      idUsuario,
    );
    return Object.fromEntries(
      filas.map((f) => [
        String(f.id),
        {
          rowid: f.id,
          label: f.label,
          value: f.valor === null ? null : Decimal.desdeTexto(f.valor).toString(),
        },
      ]),
    );
  }

  /**
   * POST saveDeductions/{id}: valor de cada deducción para el empleado. aData: { idDeduccion:
   * valor | { value } }. Las que generó otro módulo se saltan, como en el PHP.
   */
  async guardarDeducciones(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<{ message: string }> {
    const datos = cuerpo(cuerpo(entrada).aData);
    const cambios = Object.entries(datos).map(([clave, v]) => ({
      id: this.idConcepto(clave),
      valor: this.valor(v !== null && typeof v === 'object' ? cuerpo(v).value : v),
    }));
    if (!cambios.length) {
      throw new BadRequestException({ error: 'No se recibieron deducciones' });
    }
    const ahora = this.ahora();
    await this.transacciones.ejecutar(async (tx) => {
      await this.exigirEmpleado(tx, actor, idUsuario);
      for (const c of cambios) {
        // Las cuotas de otro módulo no se cambian desde aquí
        if (await this.deduccionEditable(tx, c.id)) continue;
        const [asignacion] = await this.repositorio.asignacionesDeduccion(tx, c.id, idUsuario);
        if (asignacion) {
          await this.repositorio.valorAsignacionDeduccion(tx, asignacion, c.valor, ahora);
        } else {
          await this.repositorio.asignarDeduccion(tx, {
            idConcepto: c.id,
            idUsuario,
            valor: c.valor,
            fechaInicio: null,
            fechaFin: null,
            ahora,
          });
        }
      }
    });
    return { message: 'Deducciones guardadas' };
  }

  // ── Libranzas ──────────────────────────────────────────────────────────────

  /**
   * GET getLibranzas/{id}: libranzas activas con cuotas pendientes y la suma de sus cuotas, con la
   * forma del PHP ({ "0": libranza, "1": libranza, …, suma }).
   */
  async libranzas(idUsuario: number): Promise<Record<string, LibranzaFila | string>> {
    const filas = await this.repositorio.libranzasPendientes(
      this.repositorio.ejecutorLectura(),
      idUsuario,
    );
    const salida: Record<string, LibranzaFila | string> = {};
    let suma = Decimal.CERO;
    filas.forEach((f, i) => {
      salida[String(i)] = f;
      suma = suma.sumar(Decimal.desdeValorPhp(f.valor));
    });
    salida.suma = suma.toString();
    return salida;
  }
}

/** ¿El texto dd/mm/aaaa es una fecha real? (periodoDeNomina acepta que falte uno). */
function fechaValida(v: unknown): boolean {
  return (
    v === undefined || v === null || v === '' || periodoDeNomina({ inicioPeriodo: v }) !== null
  );
}

/** active del pedido: 1 por omisión, 0 = de una sola vez. */
function activoDe(v: unknown): boolean {
  if (v === undefined || v === null || v === '') return true;
  const n = Number(v);
  if (n !== 0 && n !== 1) throw new BadRequestException({ error: 'active: 0 o 1.' });
  return n === 1;
}

/** Booleano de un formulario ('true'/'1'/true). */
function siNo(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}
