import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { descargarArchivo } from '../../../nucleo/descargar-archivo';
import { BASE } from '../comun/api-comun';

/** Datos del certificado de ingresos y retenciones (Formulario 220). */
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

/** Llamadas a la API de nómina: certificado de ingresos y retenciones (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaCertificado220Api {
  private readonly http = inject(HttpClient);

  certificado220(idUsuario: number, anio?: number): Promise<RespuestaCertificado220> {
    return firstValueFrom(
      this.http.get<RespuestaCertificado220>(`${BASE}/perfil/${idUsuario}/certificado220`, {
        params: anio ? { anio: String(anio) } : {},
      }),
    );
  }
  descargarCertificado220(
    idUsuario: number,
    cuerpo: { anio: number; numeroFormulario: string; casillas: Record<string, string> },
  ): Promise<void> {
    return descargarArchivo(this.http, `${BASE}/perfil/${idUsuario}/certificado220/pdf`, cuerpo);
  }
}
