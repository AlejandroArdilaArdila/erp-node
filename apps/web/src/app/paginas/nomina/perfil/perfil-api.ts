import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE } from '../comun/api-comun';

// ---- Perfil del empleado (ficha del usuario) ----

export interface OpcionLista {
  id: string;
  label: string;
}

export interface LibranzaPerfil {
  id: number;
  descripcion: string | null;
  nombre_tercero: string | null;
  valor: string;
  cuotas: number;
  pagadas: number;
  resta: string;
}

export interface CiudadIca {
  ciudad: string;
  actividades: Array<{
    nombre: string;
    opciones: Array<{ id: string; label: string; value: string }>;
  }>;
}

export interface PerfilNomina {
  id: number;
  salary: string;
  options: Record<string, string | null>;
  rib_default: number;
  fk_soc: string | null;
  tercero_asignado: { id: number; label: string } | null;
  bancos: Array<{ id: number; label: string; number: string; tipo_cuenta: string }>;
  tipos_cuenta: OpcionLista[];
  metodos_retencion: OpcionLista[];
  tipos_contrato: OpcionLista[];
  servicios_list: Array<{ id: string; label: string; value: string }>;
  ica_list: CiudadIca[];
  semana_habil: OpcionLista[];
  dias_semana: OpcionLista[];
  tipos_arl: OpcionLista[];
  riesgos_arl: OpcionLista[];
  tipos_eps: OpcionLista[];
  tipos_caja: OpcionLista[];
  tipos_afp: OpcionLista[];
  tipos_cesantias: OpcionLista[];
  libranzas_list: LibranzaPerfil[];
  roles_nomina: OpcionLista[];
  centros_costos: OpcionLista[];
}

export interface LiquidacionPerfil {
  rowid: number;
  ref: string | null;
  fecha: string | null;
  periodo_inicio: string | null;
  periodo_fin: string | null;
  fecha_liquidacion: string | null;
  total_devengado: string | null;
}

export const ORDENABLES_LIQUIDACIONES = [
  'rowid',
  'ref',
  'fecha',
  'periodo_inicio',
  'periodo_fin',
  'fecha_liquidacion',
  'total_devengado',
];

export interface NuevaLibranza {
  descripcion: string;
  valor: string;
  cuotas: number;
  pagadas: number;
  fk_tercero: number;
}

export interface CuentaEmpleado {
  rowid: number;
  label: string | null;
  bank: string | null;
  number: string | null;
  iban: string | null;
  bic: string | null;
  default_rib: number;
  fk_banco_pago: number;
  tipo_cuenta: string;
}

export interface BancoAch {
  rowid: number;
  codigo: string;
  nombre: string;
}

export interface DatosCuentaEmpleado {
  label: string;
  bank: string;
  number: string;
  iban: string;
  bic: string;
  fk_banco_pago: number | null;
  tipo_cuenta: 'S' | 'D';
}

/** Llamadas a la API de nómina: perfil del empleado (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaPerfilApi {
  private readonly http = inject(HttpClient);


  // Perfil del empleado
  perfil(idUsuario: number): Promise<PerfilNomina> {
    return firstValueFrom(this.http.get<PerfilNomina>(`${BASE}/perfil/${idUsuario}`));
  }
  guardarCampo(idUsuario: number, campo: string, valor: string | null): Promise<{ msg: string }> {
    return firstValueFrom(
      this.http.put<{ msg: string }>(`${BASE}/perfil/${idUsuario}/campos/${campo}`, { valor }),
    );
  }
  agregarLibranza(
    idUsuario: number,
    l: NuevaLibranza,
  ): Promise<{ msg: string; libranzas_list: LibranzaPerfil[] }> {
    return firstValueFrom(
      this.http.post<{ msg: string; libranzas_list: LibranzaPerfil[] }>(
        `${BASE}/perfil/${idUsuario}/libranzas`,
        l,
      ),
    );
  }
  anularLibranza(
    idUsuario: number,
    id: number,
  ): Promise<{ msg: string; libranzas_list: LibranzaPerfil[] }> {
    return firstValueFrom(
      this.http.delete<{ msg: string; libranzas_list: LibranzaPerfil[] }>(
        `${BASE}/perfil/${idUsuario}/libranzas/${id}`,
      ),
    );
  }
  guardarDeduccion(idUsuario: number, concepto: string, valor: string): Promise<{ msg: string }> {
    return firstValueFrom(
      this.http.put<{ msg: string }>(`${BASE}/perfil/${idUsuario}/deducciones/${concepto}`, {
        valor,
      }),
    );
  }
  liquidaciones(
    idUsuario: number,
    q: ConsultaServidor,
  ): Promise<{ filas: LiquidacionPerfil[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: LiquidacionPerfil[]; total: number }>(
        `${BASE}/perfil/${idUsuario}/liquidaciones/consulta`,
        q,
      ),
    );
  }
  cuentas(
    idUsuario: number,
  ): Promise<{ ribs: CuentaEmpleado[]; bancos: BancoAch[]; editable: boolean }> {
    return firstValueFrom(
      this.http.get<{ ribs: CuentaEmpleado[]; bancos: BancoAch[]; editable: boolean }>(
        `${BASE}/perfil/${idUsuario}/bancos`,
      ),
    );
  }
  guardarCuenta(
    idUsuario: number,
    idCuenta: number | null,
    d: DatosCuentaEmpleado,
  ): Promise<{ rowid: number }> {
    const url = `${BASE}/perfil/${idUsuario}/bancos`;
    return firstValueFrom(
      idCuenta === null
        ? this.http.post<{ rowid: number }>(url, d)
        : this.http.put<{ rowid: number }>(`${url}/${idCuenta}`, d),
    );
  }
  eliminarCuenta(idUsuario: number, idCuenta: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/perfil/${idUsuario}/bancos/${idCuenta}`));
  }
}
