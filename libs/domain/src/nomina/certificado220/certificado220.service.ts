import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora } from '@erp/shared';
import { LiquidacionContratoService } from '../liquidacion-contrato/liquidacion-contrato.service.js';
import { dv, nitSinDv, partirNombre } from '../pila/pila-formato.js';
import { CERO, dec } from '../prestaciones/redondeo.js';
import {
  aplicarCasillas,
  calcularCasillas,
  type Casillas,
  casillasJson,
  CONTRATOS_NO_APLICA,
  type LiquidacionAnio,
  periodoCertificado,
} from './certificado220.js';
import { certificado220Pdf } from './certificado220-pdf.js';
import {
  Certificado220Repositorio,
  type EmpleadoCertificado,
} from './certificado220.repositorio.js';

export interface DatosCertificado220 {
  anio: number;
  retenedor: { nit: string; dv: string; razon_social: string };
  trabajador: {
    tipo_documento: string;
    documento: string;
    primer_apellido: string;
    segundo_apellido: string;
    primer_nombre: string;
    otros_nombres: string;
  };
  periodo: {
    desde: string;
    hasta: string;
    fecha_expedicion: string;
    lugar: string;
    cod_dpto: string;
    cod_ciudad: string;
  };
  casillas: Record<string, number>;
  tiene_liquidacion_contrato: boolean;
}

export type RespuestaCertificado220 =
  | { status: 0; msg: string; anios: [] }
  | { status: 1; anios: number[]; datos: DatosCertificado220 };

export interface ArchivoCertificado220 {
  contenido: Buffer;
  nombre: string;
}

const NO_APLICA = 'El certificado 220 no aplica para este empleado.';

/**
 * Certificado de Ingresos y Retenciones (Formulario 220) de un empleado: Certificado220.service.php
 * y los endpoints certificado220 de api_perfil.class.php (custom/nomina).
 */
@Injectable()
export class Certificado220Service {
  constructor(
    private readonly repo: Certificado220Repositorio,
    private readonly constantes: ConstantesService,
    private readonly liquidacionContrato: LiquidacionContratoService,
  ) {}

  /** Años con nómina; vacío si no tiene o su contrato es de servicios u honorarios. */
  private async anios(e: EmpleadoCertificado | null, id: number): Promise<number[]> {
    if (!e) return [];
    if (e.tipoContrato !== null && CONTRATOS_NO_APLICA.includes(e.tipoContrato)) return [];
    return this.repo.anios(id);
  }

  /** Datos del certificado del año pedido (o el más reciente con nómina). */
  async consultar(
    actor: UsuarioAutenticado,
    id: number,
    anioPedido: unknown,
  ): Promise<RespuestaCertificado220> {
    const empleado = await this.repo.empleado(id);
    const anios = await this.anios(empleado, id);
    if (!empleado || anios.length === 0) return { status: 0, msg: NO_APLICA, anios: [] };
    const pedido = Number(anioPedido);
    const anio = anios.includes(pedido) ? pedido : anios[0];
    const { datos, casillas } = await this.datos(actor, id, empleado, anio);
    const { tiene_liquidacion_contrato, ...encabezado } = datos;
    return {
      status: 1,
      anios,
      datos: { ...encabezado, casillas: casillasJson(casillas), tiene_liquidacion_contrato },
    };
  }

  /** PDF del formulario con las casillas ajustadas en pantalla. */
  async pdf(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: Record<string, unknown>,
  ): Promise<ArchivoCertificado220> {
    const anio = Number(cuerpo.anio);
    if (!id || !Number.isInteger(anio) || anio <= 0) {
      throw new BadRequestException({ error: 'Empleado y año son requeridos' });
    }
    const empleado = await this.repo.empleado(id);
    if (!empleado || !(await this.anios(empleado, id)).includes(anio)) {
      throw new NotFoundException({ error: `No hay nómina del año ${anio} para este empleado` });
    }
    const { datos, casillas } = await this.datos(actor, id, empleado, anio);
    const ajustadas = aplicarCasillas(casillas, cuerpo.casillas);
    if (!ajustadas) {
      throw new BadRequestException({
        error: 'Las casillas deben ser valores en pesos, sin signo negativo.',
      });
    }
    const numero = cuerpo.numeroFormulario;
    const contenido = await certificado220Pdf({
      ...datos,
      numeroFormulario: (typeof numero === 'string' || typeof numero === 'number'
        ? String(numero)
        : ''
      ).trim(),
      casillas: ajustadas,
    });
    return { contenido, nombre: `certificado_220_${anio}.pdf` };
  }

  /**
   * Liquidación de contrato pagada en el año. Corrige Dolibarr: la recalculaba con los datos de hoy
   * (getLiquidation), que pueden haber cambiado desde el pago (salario, nóminas, novedades); aquí
   * se usan los valores guardados al pagarla. Solo si se pagó antes de que existiera esa tabla
   * (sin fila guardada) se recalcula como en Dolibarr.
   */
  private async liquidacion(
    actor: UsuarioAutenticado,
    id: number,
    anio: number,
  ): Promise<LiquidacionAnio | null> {
    const guardada = await this.repo.liquidacionGuardada(id, anio);
    if (guardada) return guardada;
    const fecha = await this.repo.liquidacionSinFila(id, anio);
    if (fecha === null) return null;
    const r = await this.liquidacionContrato.liquidacion(actor, id, {});
    const v = (k: string) => {
      const x = r[k];
      return typeof x === 'string' || typeof x === 'number' ? dec(x) : CERO;
    };
    return {
      fechaRetiro: fecha,
      sueldo: v('liquidacion_base'),
      auxilio: v('aux_trans_base'),
      prima: v('valor_prima'),
      vacaciones: v('vacaciones_valor'),
      cesantias: v('valor_cesantias'),
      intereses: v('interes_cesantias'),
      bono: v('bono'),
      salud: v('salud_resumen'),
      pension: v('pension_resumen'),
    };
  }

  private async datos(
    actor: UsuarioAutenticado,
    id: number,
    empleado: EmpleadoCertificado,
    anio: number,
  ): Promise<{ datos: Omit<DatosCertificado220, 'casillas'>; casillas: Casillas }> {
    const [
      nomina,
      primaEgreso,
      vacacionesEgreso,
      cesantiasEgreso,
      anticipoVacaciones,
      anticipoPrima,
      liquidacion,
    ] = await Promise.all([
      this.repo.nominaAnio(id, anio),
      this.repo.pagadoPorEgreso('prima', id, anio),
      this.repo.pagadoPorEgreso('vacaciones', id, anio),
      this.repo.pagadoPorEgreso('cesantias', id, anio),
      this.repo.anticiposVacaciones(id, anio),
      this.repo.anticiposPrima(id, anio),
      this.liquidacion(actor, id, anio),
    ]);
    const casillas = await calcularCasillas({
      nomina,
      primaEgreso,
      vacacionesEgreso,
      cesantiasEgreso,
      anticipoVacaciones,
      anticipoPrima,
      liquidacion,
      promedioSeisMeses: async (hasta) => {
        const { total, meses } = await this.repo.devengadoSeisMeses(id, hasta);
        return meses > 0 ? total.dividir(dec(meses)) : CERO;
      },
    });

    const c = await this.constantes.valores([
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SOCIETE_TOWN',
      'DEPARTAMENTO',
      'MUNICIPIO',
    ]);
    // Corrige Dolibarr: con el NIT guardado como "830075637-4" el DV quedaba pegado al número.
    const nit = nitSinDv(c.get('MAIN_INFO_SIREN') ?? '');
    const [primerApellido, segundoApellido] = partirNombre(empleado.apellidos);
    const [primerNombre, otrosNombres] = partirNombre(empleado.nombres);
    const tipo = empleado.tipoDocumento;
    return {
      casillas,
      datos: {
        anio,
        retenedor: {
          nit,
          dv: nit !== '' ? dv(nit) : '',
          razon_social: c.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        },
        trabajador: {
          tipo_documento: tipo !== '' && tipo !== '0' ? tipo : '13',
          documento: documento(empleado.cedula),
          primer_apellido: primerApellido,
          segundo_apellido: segundoApellido,
          primer_nombre: primerNombre,
          otros_nombres: otrosNombres,
        },
        periodo: {
          ...periodoCertificado(anio, nomina, liquidacion),
          // Corrige Dolibarr: date('Y-m-d') del servidor sin zona horaria daba el día UTC.
          fecha_expedicion: formatearFechaHora(new Date()).slice(0, 10),
          lugar: c.get('MAIN_INFO_SOCIETE_TOWN') ?? '',
          cod_dpto: c.get('DEPARTAMENTO') ?? '',
          cod_ciudad: c.get('MUNICIPIO') ?? '',
        },
        tiene_liquidacion_contrato: liquidacion !== null,
      },
    };
  }
}

/** Cédula sin decimales (la columna es double): "1032456789" o "1.03e9" → "1032456789". */
export function documento(cedula: string): string {
  const t = cedula.trim();
  if (t === '' || !Number.isFinite(Number(t))) return t;
  return BigInt(Math.round(Number(t))).toString();
}
