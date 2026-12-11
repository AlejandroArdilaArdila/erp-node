import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE, NOMINAS } from '../comun/api-comun';

// ---- Liquidador (N3d) ----

export interface PantallaLiquidador {
  payTerm: number;
  currentYear: number;
  semanaHabil: number;
  usaCentroCosto: boolean;
  centrosCostos: Array<{ rowid: number; fk_padre: number; titulo: string }>;
  advertenciasHorasExtra: string[];
  /** Empleados del grupo de nómina (solo se usan rowid y nombre). */
  aData: Array<{ rowid: number; nombre?: string }>;
}

export const CATEGORIAS_HORAS = [
  ['diurna', 'Extra diurna'],
  ['extraNocturna', 'Extra nocturna'],
  ['nocturna', 'Recargo nocturno'],
  ['dominical', 'Dominical / festivo'],
  ['dominicalNocturna', 'Dominical nocturno'],
  ['dominicalExtra', 'Extra dominical diurna'],
  ['dominicalExtraNocturna', 'Extra dominical nocturna'],
] as const;

export type CategoriaHoras = (typeof CATEGORIAS_HORAS)[number][0];

/** Valores que nómina digita en una fila (devengos y deducciones de nomina2.js). */
export const CAMPOS_DEVENGO = [
  ['bonoOcasional', 'Bono ocasional'],
  ['bonificacion', 'Bonificación'],
  ['dotacion', 'Dotación'],
  ['helpPay', 'Auxilio salarial'],
  ['helpPayNs', 'Auxilio no salarial'],
  ['viaticos', 'Viáticos salariales'],
  ['viaticosNs', 'Viáticos no salariales'],
  ['primaNs', 'Prima no salarial'],
  ['teletrabajo', 'Auxilio de teletrabajo'],
  ['apoyo_sostenimiento', 'Apoyo de sostenimiento'],
  ['anticipos', 'Anticipo salarial'],
  ['indemnizacion', 'Indemnización'],
  ['reintegro', 'Reintegro'],
] as const;

export const CAMPOS_DEDUCCION = [
  ['deduccionOcasional', 'Deducción ocasional'],
  ['anticiposNegativos', 'Descontar anticipo'],
  ['sancionPrivada', 'Sanción privada'],
  ['sancionPublica', 'Sanción pública'],
  ['retencionIca', 'Retención de ICA'],
] as const;

export type CampoManual = (typeof CAMPOS_DEVENGO)[number][0] | (typeof CAMPOS_DEDUCCION)[number][0];

export interface DetalleOcasional {
  concepto?: string | null;
  valor: string | number;
  cuenta?: string | null;
}

/** Lo digitado en el asistente de retención: id del concepto → valor. */
export interface CatalogosRetencion {
  trabajo?: Record<string, string>;
  noConstitutivos?: Record<string, string>;
  exentas?: Record<string, string>;
}

export const CATALOGOS_RETENCION = [
  ['trabajo', 'retenciones', 'Ingresos laborales (rentas de trabajo)'],
  ['noConstitutivos', 'no-constitutivos', 'Ingresos no constitutivos de renta'],
  ['exentas', 'rentas-exentas', 'Rentas exentas y deducciones'],
] as const;

export interface ManualEmpleado {
  excluido?: boolean;
  ajusteDias?: number;
  ajusteMotivo?: string;
  /** Salario básico guardado en la liquidación que se edita. */
  salario?: string;
  detalleHoras?: Array<{ tipo: string; fecha?: string; horas: number }>;
  bonosOcasionalesJson?: DetalleOcasional[];
  deduccionesOcasionalesJson?: DetalleOcasional[];
  horas?: Partial<Record<CategoriaHoras, number>>;
  valores?: Partial<Record<CampoManual, string>>;
  retencion?: { catalogos?: CatalogosRetencion };
}

export interface FilaLiquidador {
  rowid: number;
  nombre: string;
  /** La fila con la forma de nomina2.js (montos como texto decimal). */
  fila: Record<string, unknown>;
  retencion: string | null;
  catalogosRetencion: 'mensual' | 'semestral' | null;
}

export interface ResultadoCalculo {
  inicio: string;
  fin: string;
  inicioPeriodo: string;
  finPeriodo: string;
  diasComercial: number;
  tipoNomina: number;
  filas: FilaLiquidador[];
}

export interface LiquidacionAbierta {
  id: number;
  ref: string;
  soloLectura: boolean;
  anio: number;
  mes: number;
  periodo: number;
  centroCosto: number;
  fechaPago: string;
  empleados: Record<string, ManualEmpleado>;
}

export interface RespuestaGuardarNomina {
  message: string;
  id_liquidacion: number;
  usuarios_ingresados: Record<string, string>;
}

/** Llamadas a la API de nómina: liquidador (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaLiquidadorApi {
  private readonly http = inject(HttpClient);


  // Liquidador
  pantallaLiquidador(): Promise<PantallaLiquidador> {
    return firstValueFrom(this.http.get<PantallaLiquidador>(`${BASE}/liquidacion/pantalla`));
  }
  calcularNomina(entrada: {
    anio: number;
    mes: number;
    periodo: number;
    centroCosto: number;
    idLiquidacion: number;
    empleados: Record<string, ManualEmpleado>;
  }): Promise<ResultadoCalculo> {
    return firstValueFrom(
      this.http.post<ResultadoCalculo>(`${BASE}/liquidacion/calcular`, entrada),
    );
  }
  /** Catálogo del asistente de retención (mensual o semestral): conceptos con rowid y label. */
  catalogoRetencion(
    tipo: string,
    semestral: boolean,
  ): Promise<Array<{ rowid: string | number; label: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ rowid: string | number; label: string }>>(
        `${BASE}/conceptos/catalogos/${tipo}${semestral ? '/semestrales' : ''}`,
      ),
    );
  }
  abrirLiquidacion(id: number): Promise<LiquidacionAbierta> {
    return firstValueFrom(this.http.get<LiquidacionAbierta>(`${BASE}/liquidacion/${id}/edicion`));
  }
  guardarNomina(cuerpo: {
    starttimepayroll: string;
    endtimepay: string;
    paytime: string;
    centroCosto: number;
    status: 1;
    idLiquidacion: number;
    aPayroll: Array<Record<string, unknown>>;
  }): Promise<RespuestaGuardarNomina> {
    return firstValueFrom(this.http.post<RespuestaGuardarNomina>(NOMINAS, cuerpo));
  }
}
