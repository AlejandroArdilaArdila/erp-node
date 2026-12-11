import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { descargarArchivo } from '../../../nucleo/descargar-archivo';
import { BASE } from '../comun/api-comun';

/** Documento de nómina electrónica de un empleado en el mes (vista previa sin firmar). */
export interface DocumentoNominaElectronica {
  fk_user: number;
  nombre: string;
  cedula: string;
  consecutivo: number;
  periodo_inicio: string;
  periodo_fin: string;
  fecha_ingreso: string;
  dias: number;
  devengados: string;
  deducciones: string;
  neto: string;
  listo: boolean;
  avisos: string[];
  conceptos: Array<{
    grupo: 'devengado' | 'deduccion';
    concepto: string;
    cantidad: string;
    valor: string;
  }>;
}

/** Vista previa de la nómina electrónica del mes. */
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
  empleados: DocumentoNominaElectronica[];
}

/** Llamadas a la API de nómina: nómina electrónica (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaElectronicaApi {
  private readonly http = inject(HttpClient);

  nominaElectronica(anio: number, mes: number): Promise<PreviaNominaElectronica> {
    return firstValueFrom(
      this.http.get<PreviaNominaElectronica>(`${BASE}/electronica/previa`, {
        params: { anio: String(anio), mes: String(mes) },
      }),
    );
  }
  descargarXmlNominaElectronica(anio: number, mes: number, idUsuario: number): Promise<void> {
    return descargarArchivo(
      this.http,
      `${BASE}/electronica/xml?anio=${anio}&mes=${mes}&usuario=${idUsuario}`,
    );
  }
}
