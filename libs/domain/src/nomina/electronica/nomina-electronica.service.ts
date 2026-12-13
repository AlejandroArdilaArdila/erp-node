import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora } from '@erp/shared';
import { masDias } from '../comun/fechas.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { entero, texto } from '../comun/valores.js';
import { dv, nitSinDv } from '../pila/pila-formato.js';
import { CERO } from '../prestaciones/redondeo.js';
import { ProvisionesRepositorio } from '../provisiones/provisiones.repositorio.js';
import { rangoMes } from '../provisiones/provisiones.sql.js';
import {
  armarDocumento,
  CONTRATOS_SIN_NOMINA,
  type FilaDocumentoNe,
  filaDocumento,
  SIN_PAGOS,
} from './nomina-electronica.js';
import { xmlNominaIndividual } from './nomina-electronica-xml.reglas.js';
import {
  type Generacion,
  type LiquidacionNe,
  type PagosEgresoNe,
  type VacacionesEgresoNe,
  type DocumentoNe,
  type EmisorNe,
  type EmpleadoNe,
  type NominaNe,
  type NovedadNe,
  type ClaveHora,
} from './nomina-electronica.tipos.js';
import { type Fila, NominaElectronicaRepositorio } from './nomina-electronica.repositorio.js';

const CONSTANTES = [
  'MAIN_INFO_SOCIETE_NOM',
  'MAIN_INFO_SIREN',
  'MAIN_INFO_SOCIETE_ADDRESS',
  'DEPARTAMENTO',
  'MUNICIPIO',
  'dian_softwareId',
  'dian_Code',
  'dian_Ambiente',
  'TIPO_NOMINA',
  'TIPO_PAGO',
  'SALUD',
  'PENSION',
];

/**
 * Período de nómina de la DIAN según TIPO_NOMINA (1 semanal, 2 quincenal, 3 mensual).
 *
 * Corrige Dolibarr: enviaba la quincenal como 5 (mensual) y la mensual como 4 (quincenal); la tabla
 * de la DIAN es 1 semanal, 4 quincenal y 5 mensual.
 */
export function periodoNominaDian(tipoNomina: string | undefined): string {
  const t = entero(tipoNomina);
  return t === 1 ? '1' : t === 2 ? '4' : '5';
}

const dinero = (v: unknown): Decimal => Decimal.desdeValorPhp(v);
const cadena = (v: unknown): string => (texto(v) ?? '').trim();

/** Software sin configurar: vacío, "0" o el relleno "40" que tiene el banco de pruebas. */
const sinConfigurar = (v: string | undefined) => !v || v === '0' || v === '40';

/** Año y mes pedidos; 400 si faltan o no son válidos. */
function mesPedido(anio: unknown, mes: unknown): { anio: number; mes: number } {
  const a = entero(anio);
  const m = entero(mes);
  if (a < 2000 || a > 9999 || m < 1 || m > 12) {
    throw new BadRequestException({ error: 'Indica el año y el mes.' });
  }
  return { anio: a, mes: m };
}

export interface PreviaNominaElectronica {
  status: 0 | 1;
  anio: number;
  mes: number;
  avisos: string[];
  resumen: {
    empleados: number;
    listos: number;
    devengados: string;
    deducciones: string;
    neto: string;
  };
  empleados: FilaDocumentoNe[];
}

/**
 * Nómina electrónica del mes sin firmar (reemplaza Liquidador::getPreXml de custom/nomina): un
 * documento por empleado con las nóminas validadas del mes. Las reglas están en
 * `nomina-electronica.ts`. Firmar, numerar y enviar a la DIAN queda para cuando se defina cómo
 * transmite la empresa.
 */
@Injectable()
export class NominaElectronicaService {
  constructor(
    private readonly repo: NominaElectronicaRepositorio,
    private readonly provisiones: ProvisionesRepositorio,
    private readonly parametros: ParametrosNominaService,
    private readonly constantes: ConstantesService,
  ) {}

  /** Documentos del mes, con los avisos del emisor. */
  private async documentos(
    anio: number,
    mes: number,
  ): Promise<{ docs: DocumentoNe[]; emisor: EmisorNe; avisos: string[] }> {
    const [v, valores] = await Promise.all([
      this.constantes.valores(CONSTANTES),
      this.parametros.valoresAnio(anio),
    ]);
    const siren = v.get('MAIN_INFO_SIREN') ?? '';
    const nit = nitSinDv(siren);
    const emisor: EmisorNe = {
      razonSocial: (v.get('MAIN_INFO_SOCIETE_NOM') ?? '').trim(),
      nit,
      dv: nit ? dv(nit) : '',
      departamento: (v.get('DEPARTAMENTO') ?? '').trim(),
      municipio: `${(v.get('DEPARTAMENTO') ?? '').trim()}${(v.get('MUNICIPIO') ?? '').trim()}`,
      direccion: (v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '').trim(),
      softwareId: (v.get('dian_softwareId') ?? '').trim(),
      pin: (v.get('dian_Code') ?? '').trim(),
      ambiente: (v.get('dian_Ambiente') ?? '').trim() === '1' ? 1 : 2,
      periodoNomina: periodoNominaDian(v.get('TIPO_NOMINA')),
      metodoPago: (v.get('TIPO_PAGO') ?? '').trim() || '1',
      tasaSalud: dinero(v.get('SALUD')),
      tasaPension: dinero(v.get('PENSION')),
      smmlv: valores?.smmlv ?? null,
    };
    const avisos: string[] = [];
    if (!emisor.razonSocial || !emisor.nit || !emisor.direccion) {
      avisos.push('Faltan la razón social, el NIT o la dirección de la empresa.');
    }
    if (emisor.departamento.length !== 2 || emisor.municipio.length !== 5) {
      avisos.push(
        'Falta el departamento o el municipio de la empresa en la configuración de nómina.',
      );
    }
    if (sinConfigurar(v.get('dian_softwareId')) || sinConfigurar(v.get('dian_Code'))) {
      avisos.push(
        'Falta el software de nómina electrónica de la DIAN (identificador y PIN): el CUNE de esta vista previa no es el definitivo.',
      );
    }

    const [crudas, vacEgreso, primaAnt, primasEg, cesEg, liqs] = await Promise.all([
      this.repo.nominasMes(anio, mes),
      this.repo.vacacionesAnticipo(anio, mes),
      this.repo.primaAnticipos(anio, mes),
      this.repo.primasEgreso(anio, mes),
      this.repo.cesantiasEgreso(anio, mes),
      this.repo.liquidaciones(anio, mes),
    ]);
    const pagosPorUsuario = pagosDe(vacEgreso, primaAnt, primasEg, cesEg, liqs);
    if (crudas.length === 0 && pagosPorUsuario.size === 0) return { docs: [], emisor, avisos };

    const ids = [...new Set([...crudas.map((f) => entero(f.fk_user)), ...pagosPorUsuario.keys()])];
    const idsNominas = crudas.map((f) => entero(f.rowid));
    const { desde: inicioMes, hasta: sigMes } = rangoMes(anio, mes);
    const finMes = masDias(sigMes, -1);
    const ini = [inicioMes, ...crudas.map((f) => cadena(f.periodo_inicio))].sort()[0];
    const fin = [finMes, ...crudas.map((f) => cadena(f.periodo_fin))].sort().at(-1) as string;
    const semestre = mes <= 6 ? 1 : 2;
    const conVacaciones = crudas.filter((f) => dinero(f.valor_vacaciones_periodo).mayorQue(CERO));
    const [empleados, libranzas, novedades, diasPrima, compensadas] = await Promise.all([
      this.repo.empleados(ids),
      this.repo.libranzas(idsNominas),
      this.repo.novedades(ids, ini, fin),
      this.repo.diasPrima(ids, anio, semestre),
      conVacaciones.length > 0
        ? this.provisiones.vacacionesCompensadas(
            this.provisiones.ejecutorLectura(),
            [...new Set(conVacaciones.map((f) => entero(f.fk_user)))],
            ini,
            fin,
          )
        : Promise.resolve([] as Fila[]),
    ]);

    const libranzasPorNomina = new Map<number, Array<{ descripcion: string; valor: Decimal }>>();
    for (const l of libranzas) {
      const id = entero(l.fk_nomina);
      const lista = libranzasPorNomina.get(id) ?? [];
      lista.push({ descripcion: cadena(l.descripcion), valor: dinero(l.valor) });
      libranzasPorNomina.set(id, lista);
    }
    const primaPorUsuario = new Map(diasPrima.map((f) => [entero(f.fk_user), entero(f.dias)]));
    const novedadesPorUsuario = new Map<number, NovedadNe[]>();
    const agregar = (n: NovedadNe) => {
      const lista = novedadesPorUsuario.get(n.idUsuario) ?? [];
      lista.push(n);
      novedadesPorUsuario.set(n.idUsuario, lista);
    };
    // El fin guardado es el día de regreso: el último día de la novedad es el anterior
    for (const f of novedades.incapacidades) {
      agregar({
        idUsuario: entero(f.fk_user),
        clase: 'incapacidad',
        desde: cadena(f.desde),
        hasta: masDias(cadena(f.hasta), -1),
        tipo: entero(f.origen) || 1,
      });
    }
    for (const f of novedades.licencias) {
      agregar({
        idUsuario: entero(f.fk_user),
        clase: 'licencia',
        desde: cadena(f.desde),
        hasta: masDias(cadena(f.hasta), -1),
        tipo: entero(f.tipo),
      });
    }

    const nominasPorUsuario = new Map<number, NominaNe[]>();
    for (const f of crudas) {
      const u = entero(f.fk_user);
      const n = nominaDe(
        f,
        libranzasPorNomina.get(entero(f.rowid)) ?? [],
        primaPorUsuario.get(u) ?? 0,
      );
      // Vacaciones compensadas en dinero que empiezan en el período de la nómina
      if (n.vacaciones.mayorQue(CERO)) {
        let comp = CERO;
        for (const c of compensadas) {
          const i = cadena(c.inicia);
          if (entero(c.fk_user) === u && i >= n.periodoInicio && i <= n.periodoFin) {
            comp = comp.sumar(dinero(c.valor_vacaciones));
          }
        }
        n.vacacionesCompensadas = comp.mayorQue(n.vacaciones) ? n.vacaciones : comp;
      }
      const lista = nominasPorUsuario.get(u) ?? [];
      lista.push(n);
      nominasPorUsuario.set(u, lista);
    }

    const docs: DocumentoNe[] = [];
    for (const fe of empleados) {
      const emp = empleadoDe(fe);
      const nominas = nominasPorUsuario.get(emp.id) ?? [];
      const pagos = pagosPorUsuario.get(emp.id);
      if (nominas.length === 0 && !pagos) continue;
      if ((CONTRATOS_SIN_NOMINA as readonly number[]).includes(emp.idContrato)) continue;
      docs.push(
        armarDocumento({
          anio,
          mes,
          empleado: emp,
          salario: dinero(fe.salary),
          nominas,
          pagos,
          novedades: novedadesPorUsuario.get(emp.id) ?? [],
          emisor,
        }),
      );
    }
    docs.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.idUsuario - b.idUsuario);
    return { docs, emisor, avisos };
  }

  /** Vista previa del mes: un documento por empleado con sus conceptos y avisos. */
  async previa(anio: unknown, mes: unknown): Promise<PreviaNominaElectronica> {
    const m = mesPedido(anio, mes);
    const { docs, avisos } = await this.documentos(m.anio, m.mes);
    if (docs.length === 0)
      avisos.unshift('No hay nóminas validadas ni pagos por egreso en ese mes.');
    const total = (f: (d: DocumentoNe) => Decimal) => docs.reduce((a, d) => a.sumar(f(d)), CERO);
    const filas = docs.map(filaDocumento);
    return {
      status: docs.length > 0 ? 1 : 0,
      anio: m.anio,
      mes: m.mes,
      avisos,
      resumen: {
        empleados: docs.length,
        listos: docs.filter((d) => d.listo).length,
        devengados: dosDec(total((d) => d.devengados)),
        deducciones: dosDec(total((d) => d.deducciones)),
        neto: dosDec(total((d) => d.comprobante)),
      },
      empleados: filas,
    };
  }

  /** XML sin firmar de un empleado en el mes; 404 si no tiene nómina validada en el mes. */
  async xml(
    anio: unknown,
    mes: unknown,
    idUsuario: unknown,
    ahora: Date = new Date(),
  ): Promise<{ nombre: string; contenido: string }> {
    const m = mesPedido(anio, mes);
    const id = entero(idUsuario);
    const { docs, emisor } = await this.documentos(m.anio, m.mes);
    const d = docs.find((x) => x.idUsuario === id);
    if (!d) {
      throw new NotFoundException({
        error: 'El empleado no tiene nómina validada ni pagos por egreso en ese mes.',
      });
    }
    const contenido = xmlNominaIndividual(d, emisor, generacion(ahora));
    const mm = String(m.mes).padStart(2, '0');
    return {
      nombre: `nomina_electronica_${m.anio}${mm}_${d.cedula || d.idUsuario}.xml`,
      contenido,
    };
  }
}

const dosDec = (d: Decimal) => {
  const [e, f = ''] = d.redondear(2).toString().split('.');
  return `${e}.${f.padEnd(2, '0')}`;
};

/** Fecha y hora de generación en hora de Colombia (UTC−5 todo el año). */
export function generacion(ahora: Date): Generacion {
  const f = formatearFechaHora(ahora);
  return { fecha: f.slice(0, 10), hora: `${f.slice(11, 19)}-05:00` };
}

const HORAS: ReadonlyArray<[ClaveHora, string, string]> = [
  ['HED', 'no_horas_extras_diurnas', 'horas_extras_diurnas'],
  ['HEN', 'no_horas_extras_nocturnas', 'horas_extras_nocturnas'],
  ['HRN', 'no_horas_nocturnas', 'horas_nocturnas'],
  ['HEDDF', 'no_horas_extras_festivas', 'horas_extras_festivas'],
  ['HRDDF', 'no_horas_festivas', 'horas_festivas'],
  ['HENDF', 'no_horas_extras_festivas_nocturnas', 'horas_extras_festivas_nocturnas'],
  ['HRNDF', 'no_horas_festivas_nocturnas', 'horas_festivas_nocturnas'],
];

function nominaDe(
  f: Fila,
  libranzas: Array<{ descripcion: string; valor: Decimal }>,
  diasPrima: number,
): NominaNe {
  const horas = {} as NominaNe['horas'];
  for (const [clave, cant, valor] of HORAS) {
    horas[clave] = { cantidad: dinero(f[cant]), pago: dinero(f[valor]) };
  }
  return {
    id: entero(f.rowid),
    periodoInicio: cadena(f.periodo_inicio),
    periodoFin: cadena(f.periodo_fin),
    fechaLiquidacion: cadena(f.fecha_liquidacion),
    diasTrabajados: entero(f.dias_trabajados),
    diasDescansoVacaciones: entero(f.dias_descanso_vacaciones),
    basico: dinero(f.basico),
    totalDevengado: dinero(f.total_devengado),
    totalDeducido: dinero(f.total_deducido),
    totalNeto: dinero(f.total_neto),
    salarioDevengado: dinero(f.salario_devengado),
    auxilioTransporte: dinero(f.auxilio_transporte),
    bono: dinero(f.bono),
    bonoOcasional: dinero(f.bono_ocasional),
    comision: dinero(f.comision),
    horas,
    incapacidadComun: dinero(f.sueldo_incapacidad_empresa)
      .sumar(dinero(f.sueldo_incapacidad_eps))
      .sumar(dinero(f.sueldo_incapacidad_100)),
    incapacidadLaboral: dinero(f.sueldo_incapacidad_arl),
    vacaciones: dinero(f.valor_vacaciones_periodo),
    vacacionesCompensadas: CERO,
    diasVacaciones: entero(f.dias_vacaciones),
    licencias: dinero(f.valor_licencia_periodo),
    prima: dinero(f.valor_prima_periodo),
    diasPrima,
    interesesCesantias: dinero(f.intereses_cesantias),
    anticipos: dinero(f.anticipos),
    auxiliosS: dinero(f.auxilios_s),
    auxiliosNs: dinero(f.auxilios_ns),
    dotacion: dinero(f.dotacion),
    apoyoSostenimiento: dinero(f.apoyo_sostenimiento),
    teletrabajo: dinero(f.teletrabajo),
    bonifRetiro: dinero(f.bonificacion),
    indemnizacion: dinero(f.indemnizacion),
    reintegro: dinero(f.reintegro),
    viaticos: dinero(f.viaticos),
    viaticosNs: dinero(f.viaticos_ns),
    salud: dinero(f.salud),
    pension: dinero(f.pension),
    fondoSolidaridad: dinero(f.fondo_solidaridad),
    retencion: dinero(f.retencion),
    retencionIca: dinero(f.retencion_ica),
    otrasDeducciones: dinero(f.otras_deducciones),
    deduccionOcasional: dinero(f.deduccion_ocasional),
    sancionPublica: dinero(f.sancion_publica),
    sancionPrivada: dinero(f.sancion_privada),
    anticiposDescontados: dinero(f.anticipos_descontados),
    libranzas,
  };
}

/** Pagos por egreso del mes agrupados por empleado. */
function pagosDe(
  vacaciones: readonly Fila[],
  primaAnticipos: readonly Fila[],
  primas: readonly Fila[],
  cesantias: readonly Fila[],
  liquidaciones: readonly Fila[],
): Map<number, PagosEgresoNe> {
  const out = new Map<
    number,
    {
      vacaciones: VacacionesEgresoNe[];
      primaAnticipos: Array<PagosEgresoNe['primaAnticipos'][number]>;
      primas: Array<PagosEgresoNe['primas'][number]>;
      cesantias: Array<PagosEgresoNe['cesantias'][number]>;
      liquidacion: LiquidacionNe | null;
    }
  >();
  const de = (u: unknown) => {
    const id = entero(u);
    let p = out.get(id);
    if (!p) {
      p = { ...SIN_PAGOS, vacaciones: [], primaAnticipos: [], primas: [], cesantias: [] };
      out.set(id, p);
    }
    return p;
  };
  for (const f of vacaciones) {
    de(f.fk_user).vacaciones.push({
      fecha: cadena(f.fecha),
      desde: cadena(f.desde),
      hasta: cadena(f.hasta),
      dias: Number(dinero(f.dias).toString()),
      valor: dinero(f.valor),
      compensada: entero(f.trabajadas) === 1,
      descanso: dinero(f.valor_descanso),
      salud: dinero(f.salud),
      pension: dinero(f.pension),
      fondoSolidaridad: dinero(f.fondo_solidaridad),
      retencion: dinero(f.retencion),
      neto: dinero(f.neto),
    });
  }
  for (const f of primaAnticipos) {
    de(f.fk_user).primaAnticipos.push({
      fecha: cadena(f.fecha),
      dias: entero(f.dias_causados),
      valor: dinero(f.valor),
      retencion: dinero(f.retencion),
      neto: dinero(f.neto),
    });
  }
  for (const f of primas) {
    // Lo anticipado en el semestre ya salió: el egreso de la prima paga solo el saldo
    const saldo = dinero(f.valor_prima).restar(dinero(f.anticipado));
    if (!saldo.mayorQue(CERO)) continue;
    de(f.fk_user).primas.push({
      fecha: cadena(f.fecha),
      dias: entero(f.dias_trabajados),
      valor: saldo,
    });
  }
  for (const f of cesantias) {
    de(f.fk_user).cesantias.push({
      fecha: cadena(f.fecha),
      valor: dinero(f.valor_cesantias),
      intereses: dinero(f.interes_cesantias),
    });
  }
  // Si hubiera dos liquidaciones vivas pagadas en el mes, la última (como el PHP)
  for (const f of liquidaciones) {
    de(f.fk_user).liquidacion = {
      id: entero(f.rowid),
      fecha: cadena(f.fecha),
      fechaRetiro: cadena(f.fecha_retiro),
      diasSueldo: entero(f.dias_sueldo),
      sueldo: dinero(f.sueldo),
      auxilio: dinero(f.auxilio),
      horasExtras: dinero(f.horas_extras),
      incapacidades: dinero(f.incapacidades),
      licencias: dinero(f.licencias),
      prima: dinero(f.prima),
      diasPrima: entero(f.dias_prima),
      cesantias: dinero(f.cesantias),
      intereses: dinero(f.intereses),
      vacaciones: dinero(f.vacaciones),
      diasVacaciones: entero(f.dias_vacaciones),
      indemnizacion: dinero(f.indemnizacion),
      bono: dinero(f.bono),
      salud: dinero(f.salud),
      pension: dinero(f.pension),
      prestamos: dinero(f.prestamos),
    };
  }
  return out;
}

function empleadoDe(f: Fila): EmpleadoNe {
  const ingreso = cadena(f.fechaingreso) || cadena(f.dateemployment);
  const tipoDoc = cadena(f.tipo_documento);
  return {
    id: entero(f.rowid),
    nombres: cadena(f.firstname),
    apellidos: cadena(f.lastname),
    cedula: cadena(f.cedula),
    tipoDocumento: tipoDoc === '0' ? '' : tipoDoc,
    idContrato: entero(f.tipo_contrato),
    fechaIngreso: ingreso.startsWith('0000') ? '' : ingreso,
    fechaRetiro: cadena(f.dateemploymentend),
    departamento: cadena(f.departamento) ? cadena(f.departamento).padStart(2, '0') : '',
    ciudad: cadena(f.ciudad) ? cadena(f.ciudad).padStart(5, '0') : '',
    pais: cadena(f.pais) || 'CO',
  };
}
