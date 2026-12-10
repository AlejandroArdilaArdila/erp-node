import { unlink } from 'node:fs/promises';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig, Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { esFecha } from '../comun/fechas.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { CATEGORIAS, type Categoria, DEFINICIONES } from '../recargos/tipos.js';
import { CalculoTurnosService } from '../turnos/calculo-turnos.service.js';
import {
  type AjustesLiquidacion,
  ajustesEfectivos,
  type EntradaLiquidacion,
  type HorasTurnos,
  leerAjustes,
  leerEntrada,
  liquidar,
  periodoSinPagar,
  type ResultadoLiquidacion,
} from './liquidacion-contrato.js';
import {
  type EmpleadoRetiro,
  type LiquidacionGuardada,
  LiquidacionContratoRepositorio,
} from './liquidacion-contrato.repositorio.js';
import { novedadesRetiro } from './novedades-retiro.js';

/** Lo que devuelve la aprobación (el PDF todavía lo genera Dolibarr). */
export interface AprobacionLiquidacion {
  status: 'ok';
  message: string;
  pdf_pendiente: true;
  liquidacion: ResultadoLiquidacion & { razon: string };
}

const sinHoras = (): Record<Categoria, Decimal> =>
  Object.fromEntries(CATEGORIAS.map((c) => [c, Decimal.CERO])) as Record<Categoria, Decimal>;

/** La misma fecha n meses antes (el 31 o el 29 de febrero bajan al último día del mes). */
export function mesesAntes(fecha: string, n: number): string {
  const a = Number(fecha.slice(0, 4));
  const m = Number(fecha.slice(5, 7)) - 1 - n;
  const d = Number(fecha.slice(8, 10));
  const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/**
 * Liquidación del contrato al retiro del empleado (reemplaza api_nomina: GET liquidation/{id},
 * POST setPdfLiquidation/{id} sin el PDF, y GET liquidation/rollback/{id} sin la anulación
 * contable). Lee lo necesario y delega el cálculo en `liquidar` (fórmulas de prestaciones/ y
 * recargos/).
 */
/**
 * Si ya hay una liquidación aprobada (con el PDF de Dolibarr) y si ya se pagó: la pantalla lo
 * muestra y decide si se puede aprobar de nuevo o reiniciar. Campo nuevo (el PHP no lo devolvía).
 */
export function estadoAprobacion(g: LiquidacionGuardada | null): {
  aprobada: boolean;
  razon: string | null;
  fecha: string | null;
  con_egreso: boolean;
} {
  const aprobada = g?.estado !== null && g?.estado !== undefined;
  return {
    aprobada,
    razon: aprobada ? (g?.razon ?? null) : null,
    fecha: aprobada ? (g?.fecha ?? null) : null,
    con_egreso: !!g?.idEgreso,
  };
}

@Injectable()
export class LiquidacionContratoService {
  private readonly log = new Logger(LiquidacionContratoService.name);

  constructor(
    private readonly repo: LiquidacionContratoRepositorio,
    private readonly parametros: ParametrosNominaService,
    private readonly constantes: ConstantesService,
    private readonly turnos: CalculoTurnosService,
    private readonly periodos: PeriodosCerradosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly config: AppConfig,
  ) {}

  private hoy(): string {
    return formatearFechaHora(this.reloj.ahora()).slice(0, 10);
  }

  /** Fecha AAAA-MM-DD de un parámetro: timestamp en segundos o fecha (con o sin hora). */
  private fechaDe(v: string): string {
    return /^\d+$/.test(v)
      ? formatearFechaHora(new Date(Number(v) * 1000)).slice(0, 10)
      : v.slice(0, 10);
  }

  private async empleado(id: number, entidad: number): Promise<EmpleadoRetiro> {
    const e = await this.repo.empleado(this.repo.ejecutorLectura(), id, entidad);
    if (!e) throw new NotFoundException({ error: 'Empleado no encontrado' });
    return e;
  }

  /** Liquidación con los parámetros de la consulta (o lo aprobado con el último PDF). */
  async liquidacion(
    actor: UsuarioAutenticado,
    id: number,
    query: Record<string, unknown>,
  ): Promise<ResultadoLiquidacion> {
    const empleado = await this.empleado(id, actor.entity);
    const ej = this.repo.ejecutorLectura();
    const conAjustes = await this.repo.tieneAjustes(ej);
    const guardada = await this.repo.guardada(ej, id, conAjustes);
    return {
      ...(await this.calcular(empleado, guardada, leerEntrada(query))),
      aprobacion: estadoAprobacion(guardada),
    };
  }

  private async calcular(
    empleado: EmpleadoRetiro,
    guardada: LiquidacionGuardada | null,
    entrada: EntradaLiquidacion,
  ): Promise<ResultadoLiquidacion> {
    const id = empleado.id;
    const ej = this.repo.ejecutorLectura();
    const hoy = this.hoy();
    const ajustes: AjustesLiquidacion = ajustesEfectivos(
      leerAjustes(guardada?.ajustes ?? null),
      entrada,
    );

    const fin = entrada.finContrato
      ? this.fechaDe(entrada.finContrato)
      : guardada?.fecha
        ? guardada.fecha.slice(0, 10)
        : hoy;
    if (!esFecha(fin)) throw new BadRequestException({ error: 'Fecha de terminación inválida.' });
    const inicioSociales = entrada.inicioSociales
      ? this.fechaDe(entrada.inicioSociales)
      : (guardada?.inicioSociales ?? null);

    const [p, consts, fechas, ultimoAnioCesantias] = await Promise.all([
      this.parametros.parametros(),
      this.constantes.valores([
        'SALARIO_MINIMO',
        'AUXILIO_TRANSPORTE',
        ...CATEGORIAS.map((c) => DEFINICIONES[c].constante),
      ]),
      this.repo.fechasNomina(ej, id),
      this.repo.ultimoAnioCesantias(ej, id),
    ]);
    const decConst = (n: string) => Decimal.desdeValorPhp(consts.get(n) ?? 0);
    const porcentajes: Partial<Record<Categoria, Decimal>> = {};
    for (const c of CATEGORIAS) {
      const v = consts.get(DEFINICIONES[c].constante);
      if (v !== undefined && v.trim() !== '') porcentajes[c] = Decimal.desdeValorPhp(v);
    }
    const inicioCalculo =
      inicioSociales && esFecha(inicioSociales)
        ? inicioSociales
        : (fechas.primera ?? empleado.fechaIngreso ?? fin);
    const periodo = periodoSinPagar(fin, p.tipoNomina);
    const anio = Number(fin.slice(0, 4));
    const semestre = Number(fin.slice(5, 7)) <= 6 ? 1 : 2;
    const inicioSemestre = `${anio}-${semestre === 1 ? '01' : '07'}-01`;
    const smmlv = decConst('SALARIO_MINIMO');
    // Días de vacaciones y lo ya pagado por vacaciones en nómina se cuentan desde la misma fecha
    // (la "desde" de Cuadrar valores si se movió): lo pagado antes corresponde a días que ya no
    // entran en el cálculo y, restado, dejaba las vacaciones en 0 (Dolibarr 0284074).
    const desdeVacaciones = ajustes.fechas.vacaciones ?? inicioCalculo;

    const [
      variable,
      promedioSeisMeses,
      novedades,
      turnos,
      nominaPagada,
      noComputables,
      vacacionesTomadas,
      vacacionesPagadasNomina,
      registrada,
      primaPagadaNomina,
      anticipada,
      fechaUltimaPrima,
    ] = await Promise.all([
      this.repo.variableNominas(ej, id, mesesAntes(fin, 12), fin),
      this.repo.promedioNeto(ej, id, mesesAntes(hoy, 6)),
      this.repo.novedadesPeriodo(ej, id, periodo.inicio, periodo.fin),
      this.horasTurnos(id, empleado.esRotativo, periodo.inicio, periodo.fin),
      this.repo.nominaPagada(ej, id, periodo.inicio, periodo.fin),
      this.repo.novedadesNoComputables(ej, id, fin),
      this.repo.vacacionesTomadas(ej, id, desdeVacaciones),
      this.repo.pagadoEnNominas(ej, id, 'valor_vacaciones_periodo', desdeVacaciones),
      this.repo.primaRegistrada(ej, id, anio, semestre),
      this.repo.pagadoEnNominas(ej, id, 'valor_prima_periodo', inicioSemestre),
      this.repo.primaAnticipada(ej, id, anio, semestre),
      this.repo.fechaUltimaPrima(ej, id),
    ]);

    return liquidar({
      hoy,
      empleado,
      tipoNomina: p.tipoNomina,
      horasMes: p.horasMes,
      smmlv,
      auxilioTransporte: decConst('AUXILIO_TRANSPORTE'),
      porcentajes,
      fin,
      inicioSocialesExplicito: !!inicioSociales,
      inicioCalculo,
      primeraFechaPago: fechas.primera,
      ultimaFechaPago: fechas.ultima,
      ajustes,
      promedioVariable: entrada.promedioVariable ?? guardada?.promedioVariable ?? null,
      variable,
      promedioSeisMeses,
      periodo,
      novedades: novedadesRetiro({
        inicio: periodo.inicio,
        fin: periodo.fin,
        salario: empleado.salario,
        smmlv,
        ...novedades,
      }),
      turnos,
      nominaPagada,
      ultimoAnioCesantias,
      noComputables,
      vacacionesTomadas,
      vacacionesPagadasNomina,
      prima: { registrada, pagadaNomina: primaPagadaNomina, anticipada },
      fechaUltimaPrima,
      pendientes: entrada.pendientes ?? guardada?.pendientes ?? Decimal.CERO,
      bono: entrada.bono ?? guardada?.bono ?? Decimal.CERO,
    });
  }

  /**
   * Horas del período sin pagar que vienen solas (`_horasTurnosLiquidacion`): recargos de Turnos,
   * horas extra aprobadas y horas manuales, con el mismo cálculo de la nómina
   * (CalculoTurnosService.recargosRotativos). Si falla, se liquida sin ellas y queda en el log,
   * como el PHP.
   */
  private async horasTurnos(
    id: number,
    esRotativo: boolean,
    inicio: string,
    fin: string,
  ): Promise<HorasTurnos> {
    const vacio: HorasTurnos = {
      horas: sinHoras(),
      manual: null,
      manualDetalle: [],
      diasSinConfirmar: 0,
      dominicalDefecto: false,
      dominicalFuente: '',
      esRotativo,
    };
    try {
      const r = await this.turnos.recargosRotativos({ fk_users: [id], inicio, fin });
      const x = r[String(id)];
      if (!x) return vacio;
      const horas = sinHoras();
      const manual: Partial<Record<Categoria, Decimal>> = {};
      for (const c of CATEGORIAS) {
        const base = Decimal.desdeTexto((x as unknown as Record<string, string>)[c] ?? '0');
        const m = x.manual?.[c as Exclude<Categoria, 'nocturna'>];
        const dm = m ? Decimal.desdeTexto(m) : Decimal.CERO;
        if (m) manual[c] = dm;
        horas[c] = base.sumar(dm);
      }
      return {
        horas,
        manual: x.manual ? manual : null,
        manualDetalle: x.manualDetalle,
        diasSinConfirmar: x.diasSinConfirmar,
        dominicalDefecto: x.dominicalJornada?.defecto ?? false,
        dominicalFuente: x.dominicalJornada?.fuente ?? '',
        esRotativo,
      };
    } catch (e) {
      this.log.warn(
        `Liquidación de contrato: no se pudieron leer las horas de Turnos del empleado ${id}: ${String(e)}`,
      );
      return vacio;
    }
  }

  /**
   * Aprueba la liquidación (getPdfLiquidation sin el PDF): guarda razón, fecha, préstamos, bono,
   * promedio variable, inicio de prestaciones y los ajustes, y devuelve la liquidación con esos
   * mismos valores (la que usarán el egreso y la nota contable).
   */
  async aprobar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<AprobacionLiquidacion> {
    const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>;
    const empleado = await this.empleado(id, actor.entity);
    const razon = typeof c.razon === 'string' ? c.razon.trim() : '';
    if (razon.length > 300) {
      throw new BadRequestException({ error: 'La razón no puede pasar de 300 caracteres.' });
    }
    const entrada = leerEntrada(c);
    let fecha: string;
    if (typeof c.finContrato === 'string' && c.finContrato.trim() !== '') {
      const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(c.finContrato.trim());
      if (!m || !esFecha(m[1])) {
        throw new BadRequestException({ error: 'Fecha de terminación inválida.' });
      }
      fecha = `${m[1]} ${m[2] ?? '00:00'}:00`;
    } else {
      fecha = formatearFechaHora(this.reloj.ahora());
    }
    // Corrige Dolibarr: sin inicioSociales el PHP guardaba la fecha de ingreso, pero el cálculo que
    // se veía usaba la primera nómina pagada: al reabrir, la liquidación aprobada daba otros valores
    // (vacaciones y cesantías desde el ingreso). Sin inicioSociales se guarda vacío y se aprueba lo
    // que se calculó. Sin promedio, 0 (como el PHP).
    const inicioSociales = entrada.inicioSociales ? this.fechaDe(entrada.inicioSociales) : null;
    const promedio = entrada.promedioVariable ?? Decimal.CERO;

    await this.transacciones.ejecutar(async (tx) => {
      const conAjustes = await this.repo.tieneAjustes(tx);
      const guardada = await this.repo.guardada(tx, id, conAjustes, true);
      if (!guardada) throw new NotFoundException({ error: 'Empleado sin datos de nómina' });
      // Corrige Dolibarr: aprobar de nuevo una liquidación ya pagada dejaba el egreso con otros valores.
      if (guardada.idEgreso) {
        throw new ConflictException({
          error:
            'Esta liquidación ya tiene egreso registrado; reiníciela antes de aprobarla de nuevo.',
        });
      }
      const anteriores = leerAjustes(guardada.ajustes);
      const ajustes = ajustesEfectivos(
        { ...anteriores, horas_extras: null, fechas: {} },
        { ...entrada, horasExtras: entrada.horasExtras ?? null },
      );
      await this.repo.aprobar(tx, id, {
        razon,
        fecha,
        pendientes: (entrada.pendientes ?? Decimal.CERO).toString(),
        bono: (entrada.bono ?? Decimal.CERO).toString(),
        promedioVariable: promedio.toString(),
        inicioSociales: inicioSociales && esFecha(inicioSociales) ? inicioSociales : null,
        ajustes: conAjustes ? JSON.stringify(ajustes) : undefined,
      });
    });

    // Se recalcula con lo aprobado. Sin la columna de ajustes, con lo enviado (sin guardarlo).
    const ej = this.repo.ejecutorLectura();
    const conAjustes = await this.repo.tieneAjustes(ej);
    const guardada = await this.repo.guardada(ej, id, conAjustes);
    const recalculo: EntradaLiquidacion = conAjustes
      ? { ...leerEntrada({}), finContrato: null }
      : {
          ...leerEntrada({}),
          horasExtras: entrada.horasExtras ?? null,
          fechas: entrada.fechas,
          sinJustaCausa: entrada.sinJustaCausa,
          finPactado: entrada.finPactado,
        };
    const datos = await this.calcular(empleado, guardada, recalculo);
    return {
      status: 'ok',
      message: 'Liquidación aprobada. El PDF todavía se genera desde el ERP clásico.',
      pdf_pendiente: true,
      liquidacion: { ...datos, razon },
    };
  }

  /**
   * Reinicia la liquidación (setLiquidationInitial). Si ya tiene egreso, la anulación contable
   * todavía no está migrada: 409 y se hace desde Dolibarr. Respeta el cierre de periodos contables
   * del asiento de la última nómina del empleado.
   */
  async reiniciar(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ message: string; status: 200 }> {
    await this.empleado(id, actor.entity);
    const ej = this.repo.ejecutorLectura();
    const lote = await this.repo.ultimoLote(ej, id);
    if (lote) {
      for (const fecha of await this.repo.fechasAsientoNomina(ej, lote)) {
        const msg = await this.periodos.validarFecha(
          actor.entity,
          fecha,
          'nomina',
          'reiniciar esta liquidación',
          { idUsuario: actor.id, origen: 'nomina/liquidacion-contrato/reiniciar', idDoc: lote },
        );
        if (msg) throw new ConflictException({ error: msg });
      }
    }
    await this.transacciones.ejecutar(async (tx) => {
      const conAjustes = await this.repo.tieneAjustes(tx);
      const guardada = await this.repo.guardada(tx, id, conAjustes, true);
      if (!guardada) throw new NotFoundException({ error: 'No se encontró un registro valido' });
      if (guardada.idEgreso) {
        throw new ConflictException({
          error:
            'La liquidación ya tiene egreso y nota contable. Su anulación contable aún no está ' +
            'migrada: reiníciela desde el ERP clásico.',
        });
      }
      await this.repo.reiniciar(tx, id, conAjustes);
    });
    // Sin egreso no hay comprobante ni nota: solo el PDF de la liquidación.
    const raiz = this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
    await unlink(`${raiz}/users/${id}/liquidacion-usuario-${id}.pdf`).catch(() => undefined);
    return { message: 'Liquidación regenerada', status: 200 };
  }
}
