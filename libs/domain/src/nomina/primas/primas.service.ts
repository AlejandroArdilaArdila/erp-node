import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { esFecha } from '../comun/fechas.js';
import { SoportesNovedadService } from '../novedades/soportes-novedad.js';
import {
  aPesos,
  aplicaAuxilioTransporte,
  CERO,
  rangoSemestre,
  type Semestre,
  semestreDe,
} from '../prestaciones/index.js';
import {
  CAMPOS_ANTICIPOS,
  CAMPOS_HISTORIAL,
  CAMPOS_PENDIENTES,
  type EmpleadoPrima,
  PrimasRepositorio,
} from './primas.repositorio.js';
import {
  calcularPrima,
  type CalculoPrima,
  corteAnticipo,
  decimalDe,
  detalleDescuentos,
  type EntradaPrima,
  fechaRegistroPrima,
  liquidarAnticipo,
  miles,
  notasPrima,
  notaPrimaCreada,
  periodoPrima,
  primaConBase,
  primaCreada,
  type RangoPrima,
  refAnticipo,
  refPrima,
  sinPrima,
} from './primas.js';

type Cuerpo = Record<string, unknown>;
const cuerpo = (v: unknown): Cuerpo =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Cuerpo) : {};

/** Máximo de empleados que se calculan en una página de la grilla. */
const MAX_PAGINA = 500;
/** Más empleados de los que tiene una nómina real: corta pedidos desbordados. */
const MAX_LOTE = 2000;

/** Fila de la grilla "Crear primas" (mismos campos que el PHP; dinero como texto decimal). */
export interface PrimaPendiente {
  u_rowid: number;
  fullname: string;
  u_gender: string | null;
  photo_name: string;
  u_salary: string;
  ue_fechaingreso: string | null;
  ue_cedula: string | null;
  dias_trabajados: number;
  dias_calculo_base: number;
  dias_descuento: number;
  dias_descuento_detalle: Array<{ dias: number; tipo: string }>;
  dias_liquidados: number;
  auxilio_transporte: string;
  base_calculo: string;
  pagoPrima: string;
  anticipado: string;
  semestre: number;
  periodo: string;
  u_novedades: string;
  has_variation: boolean;
  num_nominas: number;
}

/** Prima causada por un empleado hasta un corte (NominaPrimaAnticipos::causado). */
export interface PrimaCausada {
  status: 1;
  msg: '';
  dias: number;
  base: string;
  causado: string;
  desde: string;
  hasta: string;
  anio: number;
  semestre: Semestre;
}

/**
 * Pantalla de primas de servicios (reemplaza custom/nomina/class/api_primas.class.php y
 * nomina_prima_anticipos.class.php). Todas las fórmulas (días 360, días que no cuentan, base,
 * prima, redondeo) salen de `nomina/prestaciones`. Permisos en el controlador: leer
 * nomina.liquidador.read, registrar nomina.liquidador.write, borrar nomina.liquidador.delete.
 *
 * Corrige Dolibarr:
 *  - La API no pedía permisos y armaba el SQL con los datos del pedido (filtros de la grilla,
 *    año, semestre, paginación).
 *  - "Crear primas" guardaba lo que mandaba el navegador (días, prima): aquí el servidor recalcula
 *    días y prima con las mismas reglas de la grilla; del navegador solo se toma la base digitada
 *    a mano (modo manual) y la anotación.
 *  - La prima se guardaba con la fecha de hoy, y el año de la prima se lee de esa fecha: la del
 *    segundo semestre registrada en enero quedaba en el año siguiente (se podía volver a crear).
 *  - Un empleado sin tipo de contrato quedaba fuera de la grilla (`tipo_contrato NOT IN (106,109)`
 *    con NULL); en anticipos sí salía.
 *  - Las fechas de fin de inasistencias y licencias son el día de regreso: se contaba un día de
 *    más por cada novedad (se descontaba un día de prima de más).
 *  - Dos registros a la vez del mismo semestre podían duplicar primas: empleados bloqueados y
 *    comprobación dentro de la transacción.
 *  - Historial y pendientes de egreso devolvían como total el número de filas de la página.
 *  - Las cuentas bancarias (medios de pago) no se filtraban por entidad.
 *  - Las tarjetas (stats) y la pestaña de anticipos usaban siempre la fecha de MySQL / PHP; aquí
 *    la hora local (Reloj), y se puede pedir otro semestre.
 */
@Injectable()
export class PrimasService {
  constructor(
    private readonly repo: PrimasRepositorio,
    private readonly parametros: ParametrosNominaService,
    private readonly soportes: SoportesNovedadService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private hoy(): string {
    return formatearFechaHora(this.reloj.ahora()).slice(0, 10);
  }

  private semestreDelPedido(c: Cuerpo): { anio: number; semestre: Semestre } {
    const hoy = this.hoy();
    const anio = c.year ?? c.anio;
    const sem = c.semestre ?? c.semester;
    const a =
      anio === undefined || anio === null || anio === '' ? Number(hoy.slice(0, 4)) : Number(anio);
    const s = sem === undefined || sem === null || sem === '' ? semestreDe(hoy) : Number(sem);
    if (!Number.isInteger(a) || a < 1900 || a > 2999) {
      throw new BadRequestException({ error: 'Año inválido' });
    }
    if (s !== 1 && s !== 2) throw new BadRequestException({ error: 'Semestre inválido (1 o 2)' });
    return { anio: a, semestre: s };
  }

  private async grupo(actor: UsuarioAutenticado): Promise<number | null> {
    return this.parametros.idGrupoNomina(actor.entity);
  }

  /** Datos de cálculo de varios empleados para un semestre (consultas por lote). */
  private async entradas(
    empleados: readonly EmpleadoPrima[],
    anio: number,
    semestre: Semestre,
    corte?: string,
  ) {
    const { desde, hasta } = rangoSemestre(anio, semestre);
    const fin = corte && corte < hasta ? corte : hasta;
    const ids = empleados.map((e) => e.id);
    const [nominas, { inasistencias, licencias }, vacaciones, bonos, anticipos, valores] =
      await Promise.all([
        this.repo.nominas(ids, desde, hasta),
        this.repo.noComputables(ids, desde, hasta),
        this.repo.vacaciones(ids, desde, hasta),
        this.repo.bonosRecurrentes(ids, fin),
        this.repo.anticiposVigentes(anio, semestre, ids),
        this.parametros.valoresAnio(anio),
      ]);
    const datos = new Map<number, { entrada: EntradaPrima; vacaciones: RangoPrima[] }>();
    for (const e of empleados) {
      if (!e.ingreso) continue;
      const auxilio =
        valores &&
        aplicaAuxilioTransporte({
          salario: e.salario,
          smmlv: valores.smmlv,
          tipoContrato: e.tipoContrato,
          viveCerca: e.viveCerca,
        })
          ? valores.auxilio
          : CERO;
      datos.set(e.id, {
        entrada: {
          anio,
          semestre,
          ingreso: e.ingreso,
          salario: e.salario,
          tipoContrato: e.tipoContrato,
          bonosRecurrentes: bonos.get(e.id) ?? CERO,
          auxilioMensual: auxilio,
          nominas: nominas.get(e.id) ?? [],
          inasistencias: inasistencias.get(e.id) ?? [],
          licencias: licencias.get(e.id) ?? [],
          anticipado: anticipos.get(e.id) ?? CERO,
          corte,
        },
        vacaciones: vacaciones.get(e.id) ?? [],
      });
    }
    return datos;
  }

  private filaPendiente(
    e: EmpleadoPrima,
    c: CalculoPrima,
    d: { entrada: EntradaPrima; vacaciones: RangoPrima[] },
    foto: string,
  ): PrimaPendiente {
    const n = notasPrima({
      anio: d.entrada.anio,
      semestre: d.entrada.semestre,
      inicio: c.prima.inicio,
      nominas: d.entrada.nominas,
      inasistencias: d.entrada.inasistencias,
      licencias: d.entrada.licencias,
      vacaciones: d.vacaciones,
    });
    return {
      u_rowid: e.id,
      fullname: e.nombre,
      u_gender: e.genero,
      photo_name: foto,
      u_salary: aPesos(c.base.salario).toString(),
      ue_fechaingreso: e.ingreso,
      ue_cedula: e.cedula,
      dias_trabajados: c.prima.dias,
      dias_calculo_base: c.prima.dias360,
      dias_descuento: c.prima.noComputables.total,
      dias_descuento_detalle: detalleDescuentos(c.prima),
      dias_liquidados: c.base.diasLiquidados,
      auxilio_transporte: aPesos(c.base.auxilio).toString(),
      base_calculo: aPesos(c.base.base).toString(),
      pagoPrima: c.prima.valor.toString(),
      anticipado: aPesos(c.prima.anticipado).toString(),
      semestre: d.entrada.semestre,
      periodo: periodoPrima(d.entrada.anio, d.entrada.semestre),
      u_novedades: n.notas,
      has_variation: n.variacion,
      num_nominas: d.entrada.nominas.length,
    };
  }

  /**
   * listPrimasUsuarios: empleados con prima pendiente de registrar en el semestre (con al menos
   * una nómina liquidada y sin prima registrada), con días, base y prima. Pide
   * `{ year, semestre, desde?, cantidad? }`.
   */
  async pendientesDeRegistrar(
    actor: UsuarioAutenticado,
    pedido: unknown,
  ): Promise<{ rowData: PrimaPendiente[]; count: number }> {
    const c = cuerpo(pedido);
    const { anio, semestre } = this.semestreDelPedido(c);
    const desde = Number(c.desde ?? c.skip ?? 0);
    const cantidad = Number(c.cantidad ?? c.take ?? 100);
    if (!Number.isInteger(desde) || desde < 0 || !Number.isInteger(cantidad) || cantidad < 1) {
      throw new BadRequestException({ error: 'Paginación inválida' });
    }
    const idGrupo = await this.grupo(actor);
    if (!idGrupo) return { rowData: [], count: 0 };
    const rango = { ...rangoSemestre(anio, semestre), anio, semestre };
    const { filas, total } = await this.repo.pendientesDeRegistrar(idGrupo, rango, {
      desde,
      cantidad: Math.min(cantidad, MAX_PAGINA),
    });
    const datos = await this.entradas(filas, anio, semestre);
    const rowData: PrimaPendiente[] = [];
    for (const e of filas) {
      const d = datos.get(e.id);
      if (!d) continue;
      const calculo = calcularPrima(d.entrada);
      // Como el PHP: sin días que pagar no sale (sigue en el total)
      if (calculo.prima.dias <= 0) continue;
      rowData.push(this.filaPendiente(e, calculo, d, await this.soportes.foto(e.id)));
    }
    return { rowData, count: total };
  }

  /**
   * guardar: registra la prima del semestre de los empleados (llx_prima). El servidor recalcula
   * días y valor; del pedido se toma la base solo si se digitó a mano (distinta de la calculada)
   * y la anotación. Exige la cuenta débito de "Primas consolidadas" en el rol de cada empleado,
   * como el PHP. Pide `{ year, semestre, aData: [{ idUser, base?, annotation? }] }`.
   */
  async registrar(
    actor: UsuarioAutenticado,
    pedido: unknown,
  ): Promise<{ status: 200; message: string; registradas: number }> {
    const c = cuerpo(pedido);
    const { anio, semestre } = this.semestreDelPedido(c);
    if (!Array.isArray(c.aData) || c.aData.length === 0) {
      throw new BadRequestException({ error: 'Datos inválidos o lote vacío' });
    }
    if (c.aData.length > MAX_LOTE)
      throw new BadRequestException({ error: 'Lote demasiado grande' });
    const pedidas = new Map<number, { base: Decimal | null; nota: string | null }>();
    for (const r of c.aData) {
      const f = cuerpo(r);
      const id = Number(f.idUser);
      if (!Number.isInteger(id) || id <= 0) {
        throw new BadRequestException({ error: 'Empleado inválido en el lote' });
      }
      const base =
        f.base === undefined || f.base === null || f.base === '' ? null : decimalDe(f.base);
      if (base === null && f.base !== undefined && f.base !== null && f.base !== '') {
        throw new BadRequestException({ error: `Base inválida para el empleado ${id}` });
      }
      if (base && !base.mayorQue(CERO)) {
        throw new BadRequestException({
          error: `La base del empleado ${id} debe ser mayor que cero`,
        });
      }
      const nota = typeof f.annotation === 'string' ? f.annotation.slice(0, 65000) : null;
      pedidas.set(id, { base, nota });
    }
    const idGrupo = await this.grupo(actor);
    if (!idGrupo) throw new BadRequestException({ error: 'No hay grupo de empleados de nómina' });

    const ids = [...pedidas.keys()];
    const rango = { ...rangoSemestre(anio, semestre), anio, semestre };
    const { filas } = await this.repo.pendientesDeRegistrar(idGrupo, rango, null, ids);
    const pendientes = new Map(filas.map((e) => [e.id, e]));
    const noPendientes = ids.filter((i) => !pendientes.has(i));
    if (noPendientes.length > 0) {
      throw new ConflictException({
        error: `Estos empleados ya tienen prima del semestre ${semestre} de ${anio} o no la causan: ${noPendientes.join(', ')}.`,
      });
    }
    const datos = await this.entradas(filas, anio, semestre);
    const aGuardar: Array<{
      id: number;
      dias: number;
      valor: Decimal;
      base: Decimal;
      nota: string;
    }> = [];
    for (const e of filas) {
      const d = datos.get(e.id);
      if (!d) continue;
      const calculo = calcularPrima(d.entrada);
      const pedida = pedidas.get(e.id);
      const manual =
        pedida?.base &&
        aPesos(pedida.base).restar(aPesos(calculo.base.base)).absoluto().mayorQue(CERO)
          ? pedida.base
          : null;
      const prima = manual ? primaConBase(calculo, manual, d.entrada) : calculo.prima;
      if (!prima.valor.mayorQue(CERO)) continue;
      const cuenta = await this.repo.cuentaConcepto(e.id, 'primas_consolidadas');
      if (!cuenta?.debito) {
        throw new BadRequestException({
          error: await this.errorCuentaRol(e.id, 'Primas consolidadas', 'débito'),
        });
      }
      const notas = notasPrima({
        anio,
        semestre,
        inicio: calculo.prima.inicio,
        nominas: d.entrada.nominas,
        inasistencias: d.entrada.inasistencias,
        licencias: d.entrada.licencias,
        vacaciones: d.vacaciones,
      }).notas;
      aGuardar.push({
        id: e.id,
        dias: prima.dias,
        valor: prima.valor,
        base: manual ?? aPesos(calculo.base.base),
        nota: pedida?.nota ?? notas,
      });
    }
    if (aGuardar.length === 0) {
      throw new BadRequestException({ error: 'No hay primas con valor para registrar' });
    }

    const ahora = formatearFechaHora(this.reloj.ahora());
    const fecha = fechaRegistroPrima(anio, semestre, ahora.slice(0, 10));
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuarios(
        tx,
        aGuardar.map((g) => g.id),
      );
      const ya = await this.repo.conPrimaRegistrada(
        aGuardar.map((g) => g.id),
        anio,
        semestre,
        tx,
        true,
      );
      if (ya.size > 0) {
        throw new ConflictException({
          error: `El empleado ID ${[...ya][0]} ya tiene prima registrada para el semestre ${semestre} de ${anio}.`,
        });
      }
      for (const g of aGuardar) {
        await this.repo.insertarPrima(tx, {
          idAutor: actor.id,
          semestre,
          idUsuario: g.id,
          fecha,
          tms: ahora,
          acumulado: g.base,
          dias: g.dias,
          valor: g.valor,
          base: g.base,
          novedades: g.nota,
        });
      }
    });
    return {
      status: 200,
      message: 'Primas registradas correctamente',
      registradas: aGuardar.length,
    };
  }

  /** nominaErrorCuentaRol: qué falta configurar en la contabilidad del rol del empleado. */
  private async errorCuentaRol(idUsuario: number, concepto: string, tipo: string): Promise<string> {
    const r = await this.repo.rolDe(idUsuario);
    if (!r.idRol) {
      return `El empleado ${r.nombre} no tiene Rol de nómina asignado; asígnalo en su ficha de usuario.`;
    }
    const rol = r.rol ?? `#${r.idRol}`;
    return `El rol de nómina "${rol}" (de ${r.nombre}) no tiene cuenta${tipo ? ` ${tipo}` : ''} para el concepto "${concepto}"; configúrala en la configuración contable de Nómina.`;
  }

  /** primasPendientesEgreso: primas registradas sin egreso validado, con el saldo tras anticipos. */
  async pendientesDeEgreso(actor: UsuarioAutenticado, consulta: unknown) {
    const c = validarConsulta(CAMPOS_PENDIENTES, consulta);
    const { filas, total } = await this.repo.pendientesDeEgreso(c, actor.entity);
    const rowData = [];
    for (const f of filas) {
      const saldo = f.valor.restar(f.anticipado);
      rowData.push({
        pri_rowid: f.id,
        pri_ref: refPrima(f.id),
        fk_user: f.idUsuario,
        fullname: f.nombre,
        semestre: f.semestre,
        anio: f.anio,
        periodo: periodoPrima(f.anio, f.semestre),
        dias_trabajados: f.dias,
        base_prima: f.base.toString(),
        valor_prima: (saldo.mayorQue(CERO) ? saldo : CERO).toString(),
        fk_egreso: f.idEgreso,
        photo_name: await this.soportes.foto(f.idUsuario),
        gender: f.genero,
      });
    }
    return { rowData, count: total };
  }

  /** Historial: primas registradas agrupadas por año y semestre, con el detalle por empleado. */
  async historial(actor: UsuarioAutenticado, consulta: unknown) {
    const c = cuerpo(consulta);
    const anio = c.year === undefined || c.year === null || c.year === '' ? null : Number(c.year);
    if (anio !== null && (!Number.isInteger(anio) || anio < 1900 || anio > 2999)) {
      throw new BadRequestException({ error: 'Año inválido' });
    }
    const { year: _y, ...grilla } = c;
    const g = validarConsulta(CAMPOS_HISTORIAL, grilla);
    const { grupos, total } = await this.repo.historial(g, anio || null, actor.entity);
    const detalle = await this.repo.detalleHistorial(grupos, actor.entity);
    return {
      rowData: grupos.map((s) => ({
        ref: `${s.anio}-${s.semestre}`,
        anio: s.anio,
        semestre: s.semestre,
        periodo: periodoPrima(s.anio, s.semestre),
        valor_prima: s.valor.toString(),
        total_empleados: s.empleados,
        usuarios: detalle
          .filter((d) => d.anio === s.anio && d.semestre === s.semestre)
          .map((d) => ({
            rowid: d.id,
            u_rowid: d.idUsuario,
            fullname: d.nombre,
            cedula: d.cedula,
            fechaingreso: d.ingreso,
            dias_trabajados: d.dias,
            base_prima: d.base.toString(),
            valor_prima: d.valor.toString(),
            tms: d.tms,
            fk_egreso: d.idEgreso,
            egreso_estado: d.estadoEgreso,
            ref_egreso: d.refEgreso,
          })),
      })),
      count: total,
    };
  }

  /**
   * eliminar: borra las primas de un semestre. No se puede si alguna ya tiene egreso validado
   * (hay que anularlo primero). Pide `{ year, semester }`.
   */
  async eliminar(actor: UsuarioAutenticado, pedido: unknown): Promise<{ status: 1; msg: string }> {
    const c = cuerpo(pedido);
    if (c.year === undefined || (c.semester === undefined && c.semestre === undefined)) {
      throw new BadRequestException({ error: 'Datos de periodo inválidos' });
    }
    const { anio, semestre } = this.semestreDelPedido(c);
    const borradas = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.repo.primasDelSemestre(tx, anio, semestre, actor.entity);
      if (p.ids.length === 0) {
        throw new NotFoundException({ error: 'No hay primas registradas en ese periodo' });
      }
      if (p.conEgresoValidado > 0) {
        throw new ConflictException({
          error: `No se puede eliminar: existen ${p.conEgresoValidado} registro(s) con egreso contable validado en este periodo. Anule los egresos primero.`,
        });
      }
      return this.repo.borrarPrimas(tx, p.ids);
    });
    return { status: 1, msg: `Registros eliminados correctamente (${borradas})` };
  }

  /** Prima causada por un empleado hasta un corte, o el motivo por el que no causa. */
  private async causado(
    e: EmpleadoPrima,
    corte: string,
  ): Promise<PrimaCausada | { status: 0; msg: string }> {
    const motivo = sinPrima({ ingreso: e.ingreso, tipoContrato: e.tipoContrato });
    if (motivo) return { status: 0, msg: motivo };
    const anio = Number(corte.slice(0, 4));
    const semestre = semestreDe(corte);
    const { desde } = rangoSemestre(anio, semestre);
    if (corte < (e.ingreso as string) || corte < desde) {
      return { status: 0, msg: 'El empleado aún no ha causado prima en este semestre.' };
    }
    const d = (await this.entradas([e], anio, semestre, corte)).get(e.id);
    if (!d) return { status: 0, msg: 'El empleado no tiene fecha de ingreso.' };
    const c = calcularPrima(d.entrada);
    return {
      status: 1,
      msg: '',
      dias: c.prima.dias,
      base: aPesos(c.base.base).toString(),
      causado: c.prima.valor.toString(),
      desde: c.prima.inicio,
      hasta: c.prima.corte,
      anio,
      semestre,
    };
  }

  /**
   * anticiposPrima: empleados con lo causado a la fecha (o al cierre del semestre), lo anticipado,
   * lo disponible para anticipar y sus anticipos. Pide `{ year, semestre }` + la consulta de la
   * grilla (desde, cantidad, orden, filtros por fullname / cedula).
   */
  async anticipos(actor: UsuarioAutenticado, pedido: unknown) {
    const c = cuerpo(pedido);
    const { anio, semestre } = this.semestreDelPedido(c);
    const { year: _y, semestre: _s, anio: _a, ...grilla } = c;
    const g = validarConsulta(CAMPOS_ANTICIPOS, grilla);
    const corte = [this.hoy(), rangoSemestre(anio, semestre).hasta].sort()[0];
    const idGrupo = await this.grupo(actor);
    if (!idGrupo) return { rowData: [], count: 0, corte };
    const { filas, total } = await this.repo.empleadosAnticipos(idGrupo, corte, g);
    const ids = filas.map((e) => e.id);
    const [vigentes, liquidadas, anticipos, creadas] = await Promise.all([
      this.repo.anticiposVigentes(anio, semestre, ids),
      this.repo.conPrimaRegistrada(ids, anio, semestre),
      this.repo.anticipos(ids, anio, semestre),
      this.repo.primasCreadas(ids, anio, semestre),
    ]);
    const rowData = [];
    for (const e of filas) {
      const causa = await this.causado(e, corte);
      const causado = causa.status === 1 ? Decimal.desdeTexto(causa.causado) : CERO;
      const anticipado = aPesos(vigentes.get(e.id) ?? CERO);
      const liquidada = liquidadas.has(e.id);
      const disponible = causado.restar(anticipado);
      // Prima creada en "Crear Primas": se paga aquí con egreso si no está pagada ni en una nómina
      // (31d7b63; el pago es el origen `prima` del orquestador de pagos).
      const p = liquidada ? creadas.get(e.id) : undefined;
      const creada = p ? primaCreada(p, anticipado) : null;
      rowData.push({
        prima_creada: creada,
        fk_user: e.id,
        fullname: e.nombre,
        cedula: e.cedula,
        gender: e.genero,
        photo_name: await this.soportes.foto(e.id),
        dias: causa.status === 1 ? causa.dias : 0,
        base: causa.status === 1 ? causa.base : '0',
        causado: causado.toString(),
        anticipado: anticipado.toString(),
        disponible: liquidada || !disponible.mayorQue(CERO) ? '0' : disponible.toString(),
        liquidada,
        nota: p
          ? notaPrimaCreada(p, Decimal.desdeTexto(creada?.saldo ?? '0'))
          : liquidada
            ? 'Prima del semestre ya liquidada: se paga en la nómina.'
            : causa.status === 0
              ? causa.msg
              : '',
        anticipos: (anticipos.get(e.id) ?? []).map((a) => ({
          id: a.id,
          ref: refAnticipo(a.id),
          fecha: a.fecha,
          valor: a.valor.toString(),
          retencion: a.retencion.toString(),
          neto: a.neto.toString(),
          ref_egreso: a.refEgreso,
          vigente: a.vigente,
        })),
      });
    }
    return { rowData, count: total, corte };
  }

  /**
   * liquidarAnticipoPrima: cuánto se puede anticipar y cómo se contabiliza (consume provisión
   * hasta su saldo, el resto al gasto), sin registrar nada. Pide
   * `{ fkUser, fecha, valor?, retencion?, anio?, semestre? }` (valor vacío = todo lo disponible).
   * Los errores de negocio salen como en el PHP: `{ status: 0, msg }` con los valores calculados.
   */
  async liquidarAnticipo(actor: UsuarioAutenticado, pedido: unknown) {
    const c = cuerpo(pedido);
    const idUsuario = Number(c.fkUser);
    if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
      throw new BadRequestException({ error: 'Empleado inválido' });
    }
    const fecha =
      c.fecha === undefined || c.fecha === ''
        ? this.hoy()
        : typeof c.fecha === 'string'
          ? c.fecha.slice(0, 10)
          : '';
    if (!esFecha(fecha)) throw new BadRequestException({ error: 'Fecha inválida (AAAA-MM-DD)' });
    const valor =
      c.valor === undefined || c.valor === null || c.valor === '' ? null : decimalDe(c.valor);
    if (valor === null && !(c.valor === undefined || c.valor === null || c.valor === '')) {
      throw new BadRequestException({ error: 'Valor inválido' });
    }
    const retencion =
      c.retencion === undefined || c.retencion === null || c.retencion === ''
        ? CERO
        : decimalDe(c.retencion);
    if (!retencion) throw new BadRequestException({ error: 'Retención inválida' });
    const semNum = Number(c.semestre);
    const sem: Semestre | null = semNum === 1 || semNum === 2 ? semNum : null;
    const elegido =
      c.anio !== undefined && c.anio !== '' && sem !== null
        ? { anio: Number(c.anio), semestre: sem }
        : null;
    const corte = corteAnticipo(fecha, elegido);
    if ('error' in corte) return { status: 0 as const, msg: corte.error };

    const e = await this.repo.empleadoPorId(idUsuario, actor.entity);
    if (!e) throw new NotFoundException({ error: 'Usuario no encontrado' });
    const causa = await this.causado(e, corte.corte);
    if (causa.status === 0) return causa;
    if ((await this.repo.conPrimaRegistrada([e.id], causa.anio, causa.semestre)).size > 0) {
      return {
        status: 0 as const,
        msg: 'La prima de este semestre ya está liquidada en "Crear Primas": págala en la nómina.',
      };
    }
    const anticipado = aPesos(
      (await this.repo.anticiposVigentes(causa.anio, causa.semestre, [e.id])).get(e.id) ?? CERO,
    );
    const { status: _st, msg: _m, ...datosCausa } = causa;
    const base = { ...datosCausa, anticipado: anticipado.toString() };

    // Cuentas: provisión = crédito del concepto "Prima" (o débito de "Primas consolidadas"),
    // gasto = débito de "Prima"
    const prima = await this.repo.cuentaConcepto(e.id, 'prima');
    const cuentaProv =
      prima?.credito ??
      (await this.repo.cuentaConcepto(e.id, 'primas_consolidadas'))?.debito ??
      null;
    const faltan: string[] = [];
    if (!cuentaProv) faltan.push('el concepto "Prima" (cuenta crédito de la provisión)');
    if (!prima?.debito) faltan.push('el concepto "Prima" (cuenta débito del gasto)');
    if (retencion.mayorQue(CERO) && !(await this.repo.cuentaConcepto(e.id, 'retencion'))?.credito) {
      faltan.push('el concepto "Retención en la Fuente" (cuenta crédito)');
    }
    if (!(await this.repo.cuentaConcepto(e.id, 'salarios_por_pagar'))?.credito) {
      faltan.push('el concepto "Salarios por pagar" (cuenta crédito)');
    }
    const saldo = cuentaProv ? await this.repo.saldoProvision(cuentaProv, e.id) : CERO;
    const liq = liquidarAnticipo({
      causado: Decimal.desdeTexto(causa.causado),
      anticipado,
      valor,
      retencion,
      saldoProvision: saldo,
    });
    if ('error' in liq) {
      return { status: 0 as const, msg: liq.error, ...base, disponible: liq.disponible.toString() };
    }
    if (faltan.length > 0) {
      const r = await this.repo.rolDe(e.id);
      return {
        status: 0 as const,
        msg: r.idRol
          ? `Falta configurar en la contabilidad de nómina del rol del empleado: ${faltan.join(', ')}.`
          : await this.errorCuentaRol(e.id, '', ''),
        sin_rol: !r.idRol,
        fk_user: e.id,
        ...base,
      };
    }
    return {
      ...base,
      status: 1 as const,
      msg: '' as const,
      disponible: liq.disponible.toString(),
      valor: liq.valor.toString(),
      retencion: liq.retencion.toString(),
      neto: liq.neto.toString(),
      provision_usada: liq.provisionUsada.toString(),
      gasto: liq.gasto.toString(),
      saldo_provision: saldo.toString(),
    };
  }

  /** getMetodosPago: cuentas bancarias abiertas de la entidad. */
  metodosPago(actor: UsuarioAutenticado) {
    return this.repo.metodosPago(actor.entity);
  }

  /** stats: tarjetas de la pantalla (empleados, primas registradas y pendientes de pago). */
  async estadisticas(actor: UsuarioAutenticado, pedido: unknown) {
    const { anio, semestre } = this.semestreDelPedido(cuerpo(pedido));
    const idGrupo = await this.grupo(actor);
    const [empleados, r] = await Promise.all([
      idGrupo ? this.repo.empleadosDelGrupo(idGrupo) : Promise.resolve(0),
      this.repo.resumenSemestre(anio, semestre, actor.entity),
    ]);
    return {
      empleados,
      total_registros: r.registros,
      pendientes_pago: r.pendientes,
      valor_pendiente: `$${miles(r.valorPendiente)}`,
      semestre,
      year: anio,
    };
  }
}
