import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Opción de una lista: id y texto. */
export interface Opcion {
  id: number;
  label: string;
}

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
  /** Texto (columna de llx_user_extrafields). */
  idBanco: string | null;
  banco: string;
  tipoCuenta: string | null;
  numeroCuenta: string | null;
}
export const ORDENABLES_EMPLEADOS = ['nombre', 'cedula', 'banco', 'tipoCuenta', 'numeroCuenta'];

export interface PantallaEmpleados {
  filas: EmpleadoNomina[];
  total: number;
  bancos: Opcion[];
  tiposCuenta: string[];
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

const BASE = '/api/web/nomina';
const CONF = `${BASE}/configuracion`;

/** Llamadas a la API de nómina (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaApi {
  private readonly http = inject(HttpClient);

  // Configuración
  empleados(q: ConsultaServidor): Promise<PantallaEmpleados> {
    return firstValueFrom(this.http.post<PantallaEmpleados>(`${CONF}/empleados/consulta`, q));
  }
  guardarBanco(
    id: number,
    datos: { idBanco: number | null; tipoCuenta: string | null; numeroCuenta: string | null },
  ): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/empleados/${id}/banco`, datos));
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
  guardarDeducciones(id: number, deducciones: Asignacion[], eliminados: number[]): Promise<unknown> {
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
  guardarAjustes(seccion: SeccionAjustes, valores: Record<string, string>): Promise<PantallaAjustes> {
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

function sinBloqueo({ bloqueo: _b, ...a }: Asignacion): Omit<Asignacion, 'bloqueo'> {
  return a;
}
