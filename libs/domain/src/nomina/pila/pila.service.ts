import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal } from '@erp/shared';
import { masDias } from '../comun/fechas.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { entero, texto } from '../comun/valores.js';
import { normalizarTasa, TASAS_LEGALES } from '../prestaciones/aportes.js';
import { CERO } from '../prestaciones/redondeo.js';
import { ProvisionesRepositorio } from '../provisiones/provisiones.repositorio.js';
import { sinTildes } from './pila-formato.js';
import {
  type ConfigPila,
  type EmpleadoPila,
  type FilaNominaPila,
  generarPila,
  limitesMes,
  type LiquidacionContratoPila,
  type NovedadPila,
  type ResultadoPila,
  tipoLicencia,
} from './pila.js';
import { type Fila, PilaRepositorio } from './pila.repositorio.js';

/** Constantes que lee la planilla. */
const CONSTANTES = [
  'NOMINA_PILA_ACTIVIDAD_ARL',
  'NOMINA_PILA_HORAS_DIA',
  'NOMINA_PILA_TIPO_APORTANTE',
  'NOMINA_PILA_CENTRO_TRABAJO',
  'SALARIO_MINIMO',
  'exempt_from_payment',
  'CAJA',
  'SENA',
  'ICBF',
  'MAIN_INFO_SIREN',
  'MAIN_INFO_SOCIETE_NOM',
];

/** Códigos PILA conocidos por nombre de la entidad: solo se sugieren, el usuario los confirma. */
const SUGERIDOS: Readonly<Record<string, ReadonlyArray<[string, string]>>> = {
  AFP: [
    ['colpensiones', '25-14'],
    ['porvenir', '230301'],
    ['proteccion', '230201'],
    ['colfondos', '231001'],
    ['skandia', '230901'],
    ['old mutual', '230901'],
  ],
  EPS: [
    ['aliansalud', 'EPS001'],
    ['salud total', 'EPS002'],
    ['sanitas', 'EPS005'],
    ['compensar', 'EPS008'],
    ['sura', 'EPS010'],
    ['comfenalco valle', 'EPS012'],
    ['coomeva', 'EPS016'],
    ['famisanar', 'EPS017'],
    ['servicio occidental', 'EPS018'],
    ['s.o.s', 'EPS018'],
    ['nueva eps', 'EPS037'],
  ],
};

/** Entidad del mes con su código PILA (entidadesDelMes). */
export interface EntidadMesPila {
  rowid: number;
  tipo: string;
  nombre: string;
  codigo_pila: string;
  sugerido: string;
  empleados: number;
}

/** Configuración de la planilla como la devuelve el PHP (PilaArchivo::config). */
export interface ConfigPilaRespuesta {
  actividad_arl: string;
  horas_dia: number;
  tipo_aportante: string;
  centro_trabajo: number;
}

const flotante = (v: unknown): Decimal => Decimal.desdeValorPhp(v);
const cadena = (v: unknown): string => texto(v) ?? '';
/** `!empty()` de PHP para un valor de la base. */
const lleno = (v: unknown): boolean => {
  const s = cadena(v);
  return s !== '' && s !== '0';
};

/** Año y mes pedidos; 400 si faltan o no son válidos. */
function mesPedido(anio: unknown, mes: unknown): { anio: number; mes: number } {
  const a = entero(anio);
  const m = entero(mes);
  if (a <= 0 || a > 9999 || m < 1 || m > 12) {
    throw new BadRequestException({ error: 'Indica el año y el mes.' });
  }
  return { anio: a, mes: m };
}

/**
 * Planilla PILA del mes (reemplaza PilaArchivo y pila/revisar, pila/config de api_provisiones y
 * la descarga pilaTxt de provisiones_card.php, en custom/nomina). La fórmula está en `pila.ts`.
 *
 * Corrige Dolibarr: guardar la configuración no validaba el rowid de las entidades ni la
 * cambiaba en una transacción (un error a la mitad dejaba unos códigos guardados y otros no).
 */
@Injectable()
export class PilaService {
  constructor(
    private readonly repo: PilaRepositorio,
    private readonly provisiones: ProvisionesRepositorio,
    private readonly parametros: ParametrosNominaService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /** Constantes NOMINA_PILA_* interpretadas como PilaArchivo::config. */
  private configDe(v: ReadonlyMap<string, string>): ConfigPila {
    const horas = v.get('NOMINA_PILA_HORAS_DIA') ?? '';
    const tipo = v.get('NOMINA_PILA_TIPO_APORTANTE') ?? '';
    const centro = Math.trunc(Number(v.get('NOMINA_PILA_CENTRO_TRABAJO') ?? 0)) || 0;
    return {
      actividadArl: v.get('NOMINA_PILA_ACTIVIDAD_ARL') ?? '',
      horasDia: horas !== '' ? Number(flotante(horas).toString()) : 7,
      tipoAportante: tipo === '' || tipo === '0' ? '01' : tipo,
      centroTrabajo: centro || 1,
    };
  }

  /** Configuración de la empresa para la planilla. */
  async config(): Promise<ConfigPilaRespuesta> {
    const c = this.configDe(await this.constantes.valores(CONSTANTES));
    return {
      actividad_arl: c.actividadArl,
      horas_dia: c.horasDia,
      tipo_aportante: c.tipoAportante,
      centro_trabajo: c.centroTrabajo,
    };
  }

  /** Genera la planilla del mes (PilaArchivo::generar). */
  async generar(anio: number, mes: number): Promise<ResultadoPila> {
    const v = await this.constantes.valores(CONSTANTES);
    const estado = await this.provisiones.estadoNominaMes(anio, mes);
    const liqs = await this.repo.liquidacionesContrato(anio, mes);
    // Un mes sin nómina pero con liquidaciones de contrato igual lleva planilla
    const status = estado.status === 0 && liqs.length > 0 ? 2 : estado.status;
    if (status === 0) return { ok: false, avisos: ['No hay nómina en ese mes.'], resumen: null };

    const { ini, fin } = limitesMes(anio, mes);
    const crudas = await this.repo.filasNomina(anio, mes, status);
    const ids = [...new Set([...crudas, ...liqs].map((f) => entero(f.fk_user)))];
    const [empleadosCrudos, novedades, filas, valoresAnio] = await Promise.all([
      this.repo.empleados(ids),
      this.novedades(ids, ini, fin),
      this.filasNomina(crudas),
      this.parametros.valoresAnio(anio),
    ]);
    const empleados = empleadosCrudos.map(empleadoDe);
    const idsEntidades = [
      ...new Set(
        empleados.flatMap((e) => [e.idAfp, e.idEps, e.idCaja, e.idArl]).filter((x) => x > 0),
      ),
    ];
    const entidades = (await this.repo.entidades(idsEntidades)).map((f) => ({
      id: entero(f.rowid),
      tipo: cadena(f.code),
      descripcion: cadena(f.descripcion),
    }));
    const caja = v.get('CAJA') ?? '';
    return generarPila({
      anio,
      mes,
      status,
      config: this.configDe(v),
      smmlv: valoresAnio?.smmlv ?? flotante(v.get('SALARIO_MINIMO')),
      empresaExonerada: (v.get('exempt_from_payment') ?? '') !== '0',
      tasas: {
        caja: normalizarTasa(caja, TASAS_LEGALES.CAJA),
        sena: normalizarTasa(v.get('SENA'), TASAS_LEGALES.SENA),
        icbf: normalizarTasa(v.get('ICBF'), TASAS_LEGALES.ICBF),
      },
      razonSocial: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      siren: v.get('MAIN_INFO_SIREN') ?? '',
      filas,
      liquidaciones: liqs.map(liquidacionDe),
      empleados,
      novedades,
      entidades,
    });
  }

  /** Filas de nómina con las vacaciones compensadas de su período (vacacionesCompensadasFila). */
  private async filasNomina(crudas: readonly Fila[]): Promise<FilaNominaPila[]> {
    const conVacaciones = crudas.filter((f) => flotante(f.valor_vacaciones_periodo).mayorQue(CERO));
    let compensadas: Fila[] = [];
    if (conVacaciones.length > 0) {
      const ids = [...new Set(conVacaciones.map((f) => entero(f.fk_user)))];
      const inicios = conVacaciones
        .map((f) => cadena(f.periodo_inicio))
        .filter(Boolean)
        .sort();
      const fines = conVacaciones
        .map((f) => cadena(f.periodo_fin))
        .filter(Boolean)
        .sort();
      if (inicios.length && fines.length) {
        compensadas = await this.provisiones.vacacionesCompensadas(
          this.provisiones.ejecutorLectura(),
          ids,
          inicios[0],
          fines[fines.length - 1],
        );
      }
    }
    return crudas.map((f): FilaNominaPila => {
      const u = entero(f.fk_user);
      const vac = flotante(f.valor_vacaciones_periodo);
      const ini = cadena(f.periodo_inicio);
      const fin = cadena(f.periodo_fin);
      let comp = CERO;
      if (vac.mayorQue(CERO) && ini && fin) {
        for (const c of compensadas) {
          const i = cadena(c.inicia);
          if (entero(c.fk_user) === u && i >= ini && i <= fin)
            comp = comp.sumar(flotante(c.valor_vacaciones));
        }
        if (comp.mayorQue(vac)) comp = vac;
      }
      return {
        idUsuario: u,
        totalDevengado: flotante(f.total_devengado),
        auxilioTransporte: flotante(f.auxilio_transporte),
        primaPagada: flotante(f.valor_prima_periodo),
        vacacionesPagadas: vac,
        vacacionesCompensadas: comp,
        interesesPagados: flotante(f.intereses_cesantias),
        incapacidades: flotante(f.sueldo_incapacidad_eps)
          .sumar(flotante(f.sueldo_incapacidad_empresa))
          .sumar(flotante(f.sueldo_incapacidad_arl))
          .sumar(flotante(f.sueldo_incapacidad_100)),
        licencias: flotante(f.valor_licencia_periodo),
        bonoOcasional: flotante(f.bono_ocasional),
        auxiliosNs: flotante(f.auxilios_ns),
        diasDescansoVacaciones: entero(f.dias_descanso_vacaciones),
        basico: flotante(f.basico),
      };
    });
  }

  /** Novedades del mes recortadas al mes, con el último día inclusive. */
  private async novedades(
    ids: readonly number[],
    ini: string,
    fin: string,
  ): Promise<NovedadPila[]> {
    const n = await this.repo.novedades(ids, ini, fin);
    const out: NovedadPila[] = [];
    const agregar = (u: unknown, tipo: NovedadPila['tipo'], desde: string, hasta: string) => {
      const d = desde > ini ? desde : ini;
      const h = hasta < fin ? hasta : fin;
      if (d && h && d <= h) out.push({ idUsuario: entero(u), tipo, desde: d, hasta: h });
    };
    const menosUno = (f: unknown) => masDias(cadena(f), -1);
    for (const f of n.incapacidades) {
      agregar(
        f.fk_user,
        entero(f.origen) === 1 ? 'IGE' : 'IRL',
        cadena(f.desde),
        menosUno(f.hasta),
      );
    }
    for (const f of n.licencias) {
      agregar(f.fk_user, tipoLicencia(cadena(f.label)), cadena(f.desde), menosUno(f.hasta));
    }
    for (const f of n.vacaciones) agregar(f.fk_user, 'VAC', cadena(f.desde), cadena(f.hasta));
    for (const f of n.suspensiones) agregar(f.fk_user, 'SLN', cadena(f.desde), menosUno(f.hasta));
    return out;
  }

  /** Entidades (AFP, EPS, caja, ARL) de los empleados del mes, con su código PILA y una sugerencia. */
  async entidadesDelMes(anio: number, mes: number): Promise<EntidadMesPila[]> {
    const filas = await this.repo.entidadesDelMes(anio, mes);
    return filas.map((f) => {
      const tipo = cadena(f.code);
      const nombre = sinTildes(cadena(f.descripcion)).toLowerCase();
      const sugerido = (SUGERIDOS[tipo] ?? []).find(([clave]) => nombre.includes(clave))?.[1] ?? '';
      return {
        rowid: entero(f.rowid),
        tipo,
        nombre: cadena(f.descripcion).trim(),
        codigo_pila: cadena(f.codigo_pila),
        sugerido,
        empleados: entero(f.empleados),
      };
    });
  }

  /** Revisión previa del archivo del mes (pila/revisar). */
  async revisar(cuerpo: unknown, puedeConfigurar: boolean) {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const { anio, mes } = mesPedido(c.year, c.month);
    const [r, entidades, config] = await Promise.all([
      this.generar(anio, mes),
      this.entidadesDelMes(anio, mes),
      this.config(),
    ]);
    return {
      status: r.ok ? 1 : 0,
      avisos: r.avisos,
      faltan_codigos: r.faltan_codigos ?? [],
      resumen: r.resumen,
      borrador: !!r.borrador,
      archivo: r.nombre_archivo ?? '',
      aportes_empleador: r.aportes_empleador ?? null,
      entidades,
      config,
      puede_configurar: puedeConfigurar,
    };
  }

  /** Archivo plano del mes (pilaTxt); 404 sin nómina en el mes. */
  async archivo(anio: unknown, mes: unknown): Promise<{ nombre: string; contenido: string }> {
    const m = mesPedido(anio, mes);
    const r = await this.generar(m.anio, m.mes);
    if (!r.ok || r.txt === undefined) throw new NotFoundException({ error: r.avisos.join(' ') });
    return { nombre: r.nombre_archivo ?? 'Pila.txt', contenido: r.txt };
  }

  /** Guarda los códigos PILA de las entidades y la configuración de la planilla (pila/config). */
  async guardarConfig(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ status: number; msg: string }> {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const codigosCrudos =
      c.codigos && typeof c.codigos === 'object' ? (c.codigos as Record<string, unknown>) : {};
    const cfg =
      c.config && typeof c.config === 'object' ? (c.config as Record<string, unknown>) : {};
    const codigos: Array<[number, string | null]> = [];
    for (const [id, valor] of Object.entries(codigosCrudos)) {
      const rowid = entero(id);
      if (rowid <= 0 || String(rowid) !== id.trim()) {
        throw new BadRequestException({ error: `Entidad inválida: ${id}` });
      }
      const codigo = cadena(valor)
        .replace(/[^A-Za-z0-9-]/g, '')
        .toUpperCase()
        .slice(0, 10);
      codigos.push([rowid, codigo === '' ? null : codigo]);
    }
    const constantes: Array<[string, string]> = [];
    if ('actividad_arl' in cfg) {
      constantes.push(['NOMINA_PILA_ACTIVIDAD_ARL', cadena(cfg.actividad_arl).replace(/\D/g, '')]);
    }
    if ('horas_dia' in cfg) {
      const h = Number(cadena(cfg.horas_dia).replace(',', '.'));
      if (Number.isFinite(h) && h > 0) constantes.push(['NOMINA_PILA_HORAS_DIA', String(h)]);
    }
    if ('tipo_aportante' in cfg && /^\d{1,2}$/.test(cadena(cfg.tipo_aportante))) {
      constantes.push(['NOMINA_PILA_TIPO_APORTANTE', cadena(cfg.tipo_aportante).padStart(2, '0')]);
    }
    if ('centro_trabajo' in cfg) {
      const centro = entero(cfg.centro_trabajo);
      if (centro > 0) constantes.push(['NOMINA_PILA_CENTRO_TRABAJO', String(centro)]);
    }
    await this.transacciones.ejecutar(async (tx) => {
      for (const [rowid, codigo] of codigos) await this.repo.guardarCodigo(tx, rowid, codigo);
      for (const [nombre, valor] of constantes) {
        await this.constantes.guardar(tx, nombre, valor, actor.entity);
      }
    });
    return { status: 1, msg: 'Configuración guardada' };
  }
}

/** Empleado de la consulta. */
function empleadoDe(f: Fila): EmpleadoPila {
  const ingreso = cadena(f.fechaingreso);
  return {
    id: entero(f.rowid),
    nombres: cadena(f.firstname),
    apellidos: cadena(f.lastname),
    salarioFicha: flotante(f.salary),
    cedula: cadena(f.cedula),
    tipoDocumento: entero(f.tipo_documento),
    tipoContrato: entero(f.tipo_contrato),
    departamento: cadena(f.departamento),
    ciudad: cadena(f.ciudad),
    pensionado: lleno(f.pensionado),
    fechaIngreso: ingreso !== '' ? ingreso : cadena(f.dateemployment),
    fechaRetiro: cadena(f.dateemploymentend),
    idAfp: entero(f.afp),
    idEps: entero(f.eps),
    idCaja: entero(f.caja),
    idArl: entero(f.arl),
    codigoAfp: cadena(f.cod_afp),
    codigoEps: cadena(f.cod_eps),
    codigoCaja: cadena(f.cod_caja),
    codigoArl: cadena(f.cod_arl),
    tarifaArlPct: flotante(f.tarifa_arl),
  };
}

/** Liquidación de contrato de la consulta. */
function liquidacionDe(f: Fila): LiquidacionContratoPila {
  return {
    idUsuario: entero(f.fk_user),
    fechaRetiro: cadena(f.fecha_retiro),
    ibc: flotante(f.ibc),
    vacaciones: flotante(f.vacaciones),
    licencias: flotante(f.licencias),
    incapacidades: flotante(f.incapacidades),
    pensionEmpleador: flotante(f.pension_empleador),
    caja: flotante(f.caja),
    arl: flotante(f.arl),
    salud: flotante(f.salud),
    pension: flotante(f.pension),
  };
}
