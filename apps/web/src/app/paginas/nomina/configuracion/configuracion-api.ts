import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE, type Opcion } from '../comun/api-comun';

// ---- Configuración: empleados, bonos y deducciones ----

export interface EmpleadoNomina {
  id: number;
  nombres: string;
  apellidos: string;
  nombre: string;
  login: string;
  email: string | null;
  estado: number;
  cedula: string | null;
  /** Cuenta de la empresa desde la que se le paga (texto: columna fk_bank). */
  idCuentaEmpresa: string | null;
  cuentaEmpresa: string;
  /** Cuenta a la que se le paga: la de RRHH y Banco (o el respaldo de la configuración anterior). */
  cuentaPago: CuentaPagoEmpleado;
}

export const ORDENABLES_EMPLEADOS = [
  'nombre',
  'cedula',
  'banco',
  'tipoCuenta',
  'numeroCuenta',
  'cuentaEmpresa',
];

export interface CuentaPagoEmpleado {
  origen: 'predeterminada' | 'unica' | 'clasico' | 'ninguna';
  sinCuentaRrhh: boolean;
  aviso: string | null;
  idCuenta: number | null;
  banco: string;
  idBancoAch: number | null;
  codigoBanco: string;
  tipoCuenta: 'S' | 'D' | null;
  tipoCuentaTexto: string;
  numero: string;
}

export interface CuentasEmpleadoNomina {
  cuentaPago: CuentaPagoEmpleado;
  cuentas: Array<{ id: number; etiqueta: string; predeterminada: boolean }>;
}

export interface PantallaEmpleados {
  filas: EmpleadoNomina[];
  total: number;
  /** Cuentas abiertas de la empresa, para elegir desde cuál se le paga. */
  cuentasEmpresa: Opcion[];
}

export interface Asignacion {
  /** Id de la asignación (0 = nueva). En deducciones llega como idAsignacion. */
  id: number;
  idConcepto: number;
  concepto: string;
  /** Texto decimal. */
  valor: string;
  desde: string | null;
  hasta: string | null;
  /** Solo deducciones: motivo por el que no se edita ni se quita ('' si se puede). */
  bloqueo?: string;
}

interface DeduccionApi extends Omit<Asignacion, 'id'> {
  idAsignacion: number;
  bloqueo: string;
}

// ---- Configuración: seguridad social y conceptos ----

export interface RolNomina {
  id: number;
  codigo: string;
  descripcion: string;
}

export interface CuentasRol {
  idConfiguracion: number | null;
  idRol: number;
  rol: string;
  rolDescripcion: string;
  cuentaDebito: string | null;
  cuentaCredito: string | null;
  nombreDebito: string | null;
  nombreCredito: string | null;
  cuentaDebito100?: string | null;
  cuentaCredito100?: string | null;
  nombreDebito100?: string | null;
  nombreCredito100?: string | null;
}

export interface EntidadSeguridadSocial {
  id: number;
  code: string;
  descripcion: string;
  idTercero: string | null;
  tercero: string;
  /** Por código de rol. */
  cuentasPorRol: Record<string, CuentasRol>;
}

export const ORDENABLES_SEGURIDAD_SOCIAL = ['code', 'descripcion', 'tercero'];

export interface ConceptoNomina {
  id: number;
  codigo: string;
  concepto: string;
  naturaleza: string;
  /** Por código de rol. */
  cuentasPorRol: Record<string, CuentasRol>;
}

export const ORDENABLES_CONCEPTOS = ['codigo', 'concepto'];

export interface CuentaPuc {
  codigo: string;
  nombre: string;
}

// ---- Ajustes y valores del año ----

export interface OpcionAjuste {
  valor: string;
  label: string;
}

export const SECCIONES_AJUSTES = [
  'general',
  'provisiones',
  'seguridad-social',
  'parafiscales',
  'nomina-electronica',
  'certificado',
] as const;

export type SeccionAjustes = (typeof SECCIONES_AJUSTES)[number];

export interface PantallaAjustes {
  secciones: Record<SeccionAjustes, Record<string, string>>;
  claveCertificadoGuardada: boolean;
  ciudad: string;
  etiquetas: Record<string, string>;
  catalogos: {
    ciudades: OpcionAjuste[];
    tiposNota: OpcionAjuste[];
    arl: OpcionAjuste[];
    cajas: OpcionAjuste[];
    riesgosArl: OpcionAjuste[];
    usuarios: OpcionAjuste[];
    listas: Record<string, OpcionAjuste[]>;
  };
}

export interface ValoresAnio {
  id: number;
  anio: number;
  salarioMinimo: string;
  auxilioTransporte: string;
  /** Vacías en años antiguos. */
  uvt: string | null;
  uvtRetencion: string | null;
  activo: boolean;
}

export interface DatosAnio {
  anio: number;
  salarioMinimo: string;
  auxilioTransporte: string;
  uvt: string;
  uvtRetencion: string;
}

const CONF = `${BASE}/configuracion`;

/** Llamadas a la API de nómina: configuración (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaConfiguracionApi {
  private readonly http = inject(HttpClient);


  // Configuración
  empleados(q: ConsultaServidor): Promise<PantallaEmpleados> {
    return firstValueFrom(this.http.post<PantallaEmpleados>(`${CONF}/empleados/consulta`, q));
  }
  guardarCuentaEmpresa(id: number, idCuentaEmpresa: number | null): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`${CONF}/empleados/${id}/cuenta-empresa`, { idCuentaEmpresa }),
    );
  }
  cuentasEmpleado(id: number): Promise<CuentasEmpleadoNomina> {
    return firstValueFrom(
      this.http.get<CuentasEmpleadoNomina>(`${CONF}/empleados/${id}/cuentas`),
    );
  }
  elegirCuentaPredeterminada(id: number, idCuenta: number): Promise<CuentasEmpleadoNomina> {
    return firstValueFrom(
      this.http.put<CuentasEmpleadoNomina>(`${CONF}/empleados/${id}/cuenta-predeterminada`, {
        idCuenta,
      }),
    );
  }
  bonos(id: number): Promise<{ asignados: Asignacion[]; catalogo: Opcion[] }> {
    return firstValueFrom(
      this.http.get<{ asignados: Asignacion[]; catalogo: Opcion[] }>(
        `${CONF}/empleados/${id}/bonos`,
      ),
    );
  }
  guardarBonos(id: number, bonos: Asignacion[], eliminados: number[]): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`${CONF}/empleados/${id}/bonos`, { bonos: bonos.map(sinBloqueo), eliminados }),
    );
  }
  async deducciones(
    id: number,
  ): Promise<{ asignados: Asignacion[]; catalogo: Array<Opcion & { valor: string }> }> {
    const r = await firstValueFrom(
      this.http.get<{ asignadas: DeduccionApi[]; catalogo: Array<Opcion & { valor: string }> }>(
        `${CONF}/empleados/${id}/deducciones`,
      ),
    );
    return {
      asignados: r.asignadas.map(({ idAsignacion, ...d }) => ({ id: idAsignacion, ...d })),
      catalogo: r.catalogo,
    };
  }
  guardarDeducciones(
    id: number,
    deducciones: Asignacion[],
    eliminados: number[],
  ): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`${CONF}/empleados/${id}/deducciones`, {
        deducciones: deducciones.map(sinBloqueo),
        eliminados,
      }),
    );
  }
  seguridadSocial(
    q: ConsultaServidor,
  ): Promise<{ filas: EntidadSeguridadSocial[]; total: number; roles: RolNomina[] }> {
    return firstValueFrom(
      this.http.post<{ filas: EntidadSeguridadSocial[]; total: number; roles: RolNomina[] }>(
        `${CONF}/seguridad-social/consulta`,
        q,
      ),
    );
  }
  asignarTercero(id: number, idTercero: number | null): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/seguridad-social/${id}/tercero`, { idTercero }));
  }
  cuentasSeguridadSocial(
    id: number,
    idRol: number,
    cuentas: { cuentaDebito: string | null; cuentaCredito: string | null },
  ): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/seguridad-social/${id}/roles/${idRol}`, cuentas));
  }
  conceptos(
    q: ConsultaServidor,
  ): Promise<{ filas: ConceptoNomina[]; total: number; roles: RolNomina[] }> {
    return firstValueFrom(
      this.http.post<{ filas: ConceptoNomina[]; total: number; roles: RolNomina[] }>(
        `${CONF}/conceptos/consulta`,
        q,
      ),
    );
  }
  cuentasConcepto(
    id: number,
    idRol: number,
    cuentas: {
      cuentaDebito: string | null;
      cuentaCredito: string | null;
      cuentaDebito100: string | null;
      cuentaCredito100: string | null;
    },
  ): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/conceptos/${id}/roles/${idRol}`, cuentas));
  }
  terceros(q: string): Promise<Opcion[]> {
    return firstValueFrom(this.http.get<Opcion[]>(`${CONF}/terceros`, { params: { q } }));
  }
  cuentasPuc(q: string): Promise<CuentaPuc[]> {
    return firstValueFrom(this.http.get<CuentaPuc[]>(`${CONF}/cuentas-puc`, { params: { q } }));
  }

  // Ajustes y valores del año
  ajustes(): Promise<PantallaAjustes> {
    return firstValueFrom(this.http.get<PantallaAjustes>(`${BASE}/ajustes`));
  }
  guardarAjustes(
    seccion: SeccionAjustes,
    valores: Record<string, string>,
  ): Promise<PantallaAjustes> {
    return firstValueFrom(this.http.put<PantallaAjustes>(`${BASE}/ajustes/${seccion}`, valores));
  }
  valoresAnuales(): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.get<ValoresAnio[]>(`${BASE}/valores-anuales`));
  }
  crearAnio(d: DatosAnio): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.post<ValoresAnio[]>(`${BASE}/valores-anuales`, d));
  }
  modificarAnio(id: number, d: DatosAnio): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.put<ValoresAnio[]>(`${BASE}/valores-anuales/${id}`, d));
  }
  activarAnio(id: number, activo: boolean): Promise<ValoresAnio[]> {
    return firstValueFrom(
      this.http.put<ValoresAnio[]>(`${BASE}/valores-anuales/${id}/activo`, { activo }),
    );
  }
  eliminarAnio(id: number): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.delete<ValoresAnio[]>(`${BASE}/valores-anuales/${id}`));
  }
}

function sinBloqueo({ bloqueo: _b, ...a }: Asignacion): Omit<Asignacion, 'bloqueo'> {
  return a;
}
