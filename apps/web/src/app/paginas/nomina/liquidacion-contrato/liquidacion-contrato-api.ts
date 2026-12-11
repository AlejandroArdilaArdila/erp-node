import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE } from '../comun/api-comun';

// ---- Liquidación de contrato / retiro (T7b) ----

/** Parámetros de la liquidación (los mismos de la consulta y de aprobar). */
export interface ParametrosRetiro {
  finContrato?: string;
  inicioSociales?: string;
  promedioVariable?: string;
  pendientes?: string;
  bono?: string;
  sinJustaCausa?: string;
  finPactado?: string;
}

/** Lo que usa la pantalla de la liquidación (montos como texto decimal). */
export interface LiquidacionRetiro {
  user: {
    name: string;
    salary: string;
    cedula: string | null;
    fechaingreso: string | null;
    tipo_contrato: string | number | null;
  };
  total_dias_trabajados: { y: number; m: number; d: number; totaldays: number };
  inicio_sociales_calculo: string | null;
  promedio_variable_sugerido: string;
  promedio_variable_manual: string;
  periodo_sin_pagar: { inicio: string; fin: string; dias: number };
  horas_extras: {
    advertencias?: string[];
    tipos: Record<string, { label: string; horas: string; valor: string }>;
  };
  dias_sueldo_pendiente: string;
  novedades: unknown[];
  inicio_cesantia: string;
  dias_trabajados_cesantias: number;
  fecha_termina_contrato: string;
  indemnizacion: {
    aplica: boolean;
    motivo: string;
    dias: string;
    valor: string;
    sin_justa_causa: boolean;
    fin_pactado: string | null;
  };
  total_dias_restantes_vacaciones: string;
  fecha_ultima_vacaciones: string | null;
  prima_ya_pagada: boolean;
  fecha_prima: string | null;
  total_dias_restantes_prima: number;
  base_seguridad_social: string;
  base_prestaciones: string;
  base_vacaciones: string;
  pendientes: string;
  bono: string;
  contrato_civil: boolean;
  resumen_liquidacion: {
    devengos: Record<string, string>;
    deducciones: Record<string, string>;
    total_devengos: string;
    total_deducciones: string;
    neto: string;
  };
  ajustes: { retiro?: { sin_justa_causa: boolean; fin_pactado: string | null } };
  aprobacion?: {
    aprobada: boolean;
    razon: string | null;
    fecha: string | null;
    con_egreso: boolean;
  };
}

/** Llamadas a la API de nómina: liquidación de contrato (retiro) (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaLiquidacionContratoApi {
  private readonly http = inject(HttpClient);


  // Liquidación de contrato / retiro
  liquidacionRetiro(idUsuario: number, p: ParametrosRetiro): Promise<LiquidacionRetiro> {
    const params = Object.fromEntries(
      Object.entries(p).filter(([, v]) => v !== undefined && v !== ''),
    );
    return firstValueFrom(
      this.http.get<LiquidacionRetiro>(`${BASE}/liquidacion-contrato/${idUsuario}`, { params }),
    );
  }
  aprobarRetiro(
    idUsuario: number,
    cuerpo: ParametrosRetiro & { razon: string },
  ): Promise<{ status: string; message: string; liquidacion: LiquidacionRetiro }> {
    return firstValueFrom(
      this.http.post<{ status: string; message: string; liquidacion: LiquidacionRetiro }>(
        `${BASE}/liquidacion-contrato/${idUsuario}/aprobar`,
        cuerpo,
      ),
    );
  }
  reiniciarRetiro(idUsuario: number): Promise<{ status: number; message: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string }>(
        `${BASE}/liquidacion-contrato/${idUsuario}/reiniciar`,
        {},
      ),
    );
  }
}
