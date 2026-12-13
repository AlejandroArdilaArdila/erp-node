import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

const BASE = '/api/web/viaticos';

/** Estados del viático (llx_gastosviaticos_solicitud_viaticos.estado). */
export const ESTADOS_VIATICO: Record<number, string> = {
  0: 'Borrador',
  1: 'Solicitado',
  2: 'Aprobado',
  3: 'Desembolsado',
  4: 'Legalizado',
  5: 'Anulado',
};

/** Fila de `POST /api/web/viaticos/consulta`. Montos: texto decimal. */
export interface ViaticoFila {
  id: number;
  ref: string;
  estado: number;
  estadoTexto: string;
  solicitante: string;
  aprobador: string;
  descripcion: string;
  fechaSolicitud: string | null;
  fechaAprobacion: string | null;
  fechaEntrega: string | null;
  fechaCierre: string | null;
  montoSolicitado: string;
  montoAprobado: string;
  montoGastado: string;
  /** Aprobado − gastado; solo desembolsados y legalizados. Negativo: gastó de más. */
  saldo: string | null;
  idEgreso: number | null;
  refEgreso: string | null;
  diasAbierto: number | null;
}

export interface ResumenViaticos {
  anio: number;
  diasAlerta: number;
  porAprobar: number;
  montoPorAprobar: string;
  sinLegalizar: number;
  saldoAbierto: string;
  vencidos: number;
  legalizadoAnio: string;
  cantLegalizadoAnio: number;
}

export interface GastoViatico {
  id: number;
  fecha: string | null;
  concepto: string;
  tercero: string | null;
  cuenta: string;
  cuentaNombre: string | null;
  centroCostos: string | null;
  valor: string;
  base: string;
  sinSoporte: boolean;
  soportes: number;
}

export interface DocumentoViatico {
  tipo: 'egreso' | 'nota' | 'recibo';
  titulo: string;
  id: number;
  ref: string;
  existe: boolean;
  anulado: boolean;
  valor: string | null;
  fecha: string | null;
}

export interface LineaAsientoViatico {
  cuenta: string;
  nombre: string | null;
  debito: string;
  credito: string;
}

export interface CuotaCobroViatico {
  id: number;
  desde: string;
  hasta: string;
  valor: string;
  estado: 'aplicada' | 'en_borrador' | 'pendiente';
}

export interface FichaViatico {
  viatico: {
    id: number;
    ref: string;
    estado: number;
    estadoTexto: string;
    idSolicitante: number;
    solicitante: string;
    aprobador: string;
    descripcion: string;
    montoSolicitado: string;
    montoAprobado: string;
    fechaSolicitud: string | null;
    fechaAprobacion: string | null;
    fechaEntrega: string | null;
    fechaCierre: string | null;
  };
  totales: {
    aprobado: string;
    gastado: string;
    saldo: string;
    sinSoporte: string;
    cantSinSoporte: number;
    porCobrar: string;
    porPagar: string;
  };
  gastos: GastoViatico[];
  documentos: DocumentoViatico[];
  asiento: { real: boolean; lineas: LineaAsientoViatico[] };
  validaciones: Array<{ nivel: 'ok' | 'aviso' | 'error'; texto: string }>;
  historial: Array<{ fecha: string; accion: string; detalle: string; usuario: string }>;
  cobroNomina: {
    id: number;
    etiqueta: string;
    activo: boolean;
    cuotas: CuotaCobroViatico[];
    total: string;
    aplicado: string;
    programado: string;
    pendiente: string;
    cuotasPorDescontar: string;
    nominas: Array<{ ref: string; validada: boolean; valor: string }>;
  } | null;
  motivoGastosBloqueados: string;
  /** Acciones contables que aplican según el estado y los permisos (el servidor las revisa). */
  acciones: {
    desembolsar: boolean;
    anularDesembolso: boolean;
    legalizar: boolean;
    revertirLegalizacion: boolean;
    reintegro: boolean;
    anularReintegro: boolean;
    cobrarNomina: boolean;
    anularCobroNomina: boolean;
    pagarExceso: boolean;
    anularExceso: boolean;
  };
  permisos: {
    guardarGasto: boolean;
    editarGasto: boolean;
    eliminarGasto: boolean;
    verSoportes: boolean;
    verEgreso: boolean;
    pdf: boolean;
  };
}

/** Banco abierto con cuenta contable, de donde sale el dinero. */
export interface BancoViatico {
  id: number;
  nombre: string;
  cuenta: string;
}

/** Fecha y bancos de un desembolso o del pago del exceso (los valores suman el monto exacto). */
export interface PagoViatico {
  fecha: string;
  medios: Array<{ idCuenta: number; valor: string }>;
}

export interface PagoViaticoHecho {
  mensaje: string;
  idDoc: number;
  ref: string;
}

/** Lo que se envía al crear o editar la solicitud (al editar, solo lo que cambia). */
export interface SolicitudViatico {
  idSolicitante?: number;
  montoSolicitado?: string;
  montoAprobado?: string;
  descripcion?: string;
  fechaSolicitud?: string | null;
  fechaAprobacion?: string | null;
  estado?: number;
}

export interface OpcionesSolicitudViatico {
  solicitantes: Array<{ id: number; nombre: string }>;
  elegirSolicitante: boolean;
  aprobar: boolean;
  anular: boolean;
}

export interface ResultadoViatico {
  id: number;
  ref: string;
  mensaje: string;
}

/** Gasto que se registra o edita (`POST`/`PATCH /api/web/viaticos/:id/gastos`). Pesos enteros. */
export interface GastoEscrito {
  concepto: string;
  fecha: string;
  valor: string;
  base: string | null;
  cuenta: string;
  idCentroCostos: number | null;
  /** 2 tercero, 1 usuario. */
  tipoResponsable: number;
  idResponsable: number | null;
  sinSoporte: boolean;
}

/** Gasto guardado, para editarlo. */
export interface GastoEdicion {
  id: number;
  idViatico: number;
  concepto: string;
  fecha: string;
  valor: string;
  base: string;
  cuenta: string;
  cuentaNombre: string | null;
  idCentroCostos: number;
  centroCostos: string | null;
  tipoResponsable: number;
  idResponsable: number;
  responsable: string | null;
  sinSoporte: boolean;
}

export interface OpcionesGastoViatico {
  /** Se pide el centro de costos (activo y con permiso de elegirlo). */
  centros: boolean;
  usuarios: Array<{ id: number; nombre: string }>;
  gruposConBase: number[];
}

export interface CuentaGasto {
  codigo: string;
  nombre: string;
  grupo: number;
  /** Tarifa (0.15 = 15 %). */
  porcentaje: string;
}

export interface OpcionGasto {
  id: number;
  nombre: string;
}

export const ORDENABLES_VIATICO = [
  'id',
  'ref',
  'estado',
  'solicitante',
  'aprobador',
  'descripcion',
  'fechaSolicitud',
  'fechaAprobacion',
  'fechaEntrega',
  'fechaCierre',
  'montoSolicitado',
  'montoAprobado',
  'montoGastado',
  'saldo',
  'refEgreso',
  'diasAbierto',
] as const;

@Injectable({ providedIn: 'root' })
export class ViaticosApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: ViaticoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ViaticoFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  resumen(): Promise<ResumenViaticos> {
    return firstValueFrom(this.http.get<ResumenViaticos>(`${BASE}/resumen`));
  }

  /** Las mismas tarjetas, solo con los viáticos que pasan los filtros de la grilla. */
  resumenFiltrado(c: ConsultaServidor): Promise<ResumenViaticos> {
    return firstValueFrom(this.http.post<ResumenViaticos>(`${BASE}/consulta/resumen`, c));
  }

  ficha(id: number): Promise<FichaViatico> {
    return firstValueFrom(this.http.get<FichaViatico>(`${BASE}/${id}`));
  }

  opciones(): Promise<OpcionesSolicitudViatico> {
    return firstValueFrom(this.http.get<OpcionesSolicitudViatico>(`${BASE}/opciones`));
  }

  crear(s: SolicitudViatico): Promise<ResultadoViatico> {
    return firstValueFrom(this.http.post<ResultadoViatico>(BASE, s));
  }

  editar(id: number, s: SolicitudViatico): Promise<ResultadoViatico> {
    return firstValueFrom(this.http.patch<ResultadoViatico>(`${BASE}/${id}`, s));
  }

  eliminar(id: number): Promise<{ ok: true; ref: string; mensaje: string }> {
    return firstValueFrom(
      this.http.delete<{ ok: true; ref: string; mensaje: string }>(`${BASE}/${id}`),
    );
  }

  // ── Gastos ──────────────────────────────────────────────────────────────────────────────

  opcionesGasto(): Promise<OpcionesGastoViatico> {
    return firstValueFrom(this.http.get<OpcionesGastoViatico>(`${BASE}/gastos/opciones`));
  }

  cuentasGasto(q: string): Promise<CuentaGasto[]> {
    return firstValueFrom(this.http.get<CuentaGasto[]>(`${BASE}/gastos/cuentas`, { params: { q } }));
  }

  centrosGasto(q: string): Promise<OpcionGasto[]> {
    return firstValueFrom(this.http.get<OpcionGasto[]>(`${BASE}/gastos/centros`, { params: { q } }));
  }

  tercerosGasto(q: string): Promise<OpcionGasto[]> {
    return firstValueFrom(
      this.http.get<OpcionGasto[]>(`${BASE}/gastos/terceros`, { params: { q } }),
    );
  }

  gasto(id: number, idGasto: number): Promise<GastoEdicion> {
    return firstValueFrom(this.http.get<GastoEdicion>(`${BASE}/${id}/gastos/${idGasto}`));
  }

  crearGasto(id: number, g: GastoEscrito): Promise<{ id: number; mensaje: string }> {
    return firstValueFrom(this.http.post<{ id: number; mensaje: string }>(`${BASE}/${id}/gastos`, g));
  }

  editarGasto(id: number, idGasto: number, g: GastoEscrito): Promise<{ id: number; mensaje: string }> {
    return firstValueFrom(
      this.http.patch<{ id: number; mensaje: string }>(`${BASE}/${id}/gastos/${idGasto}`, g),
    );
  }

  eliminarGasto(id: number, idGasto: number): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.delete<{ mensaje: string }>(`${BASE}/${id}/gastos/${idGasto}`));
  }

  // ── Desembolso y pago del exceso ──────────────────────────────────────────────────────────

  bancosPago(): Promise<BancoViatico[]> {
    return firstValueFrom(this.http.get<BancoViatico[]>(`${BASE}/pagos/bancos`));
  }

  desembolsar(id: number, p: PagoViatico): Promise<PagoViaticoHecho> {
    return firstValueFrom(this.http.post<PagoViaticoHecho>(`${BASE}/${id}/desembolsar`, p));
  }

  anularDesembolso(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${id}/anular-desembolso`, {}));
  }

  pagarExceso(id: number, p: PagoViatico): Promise<PagoViaticoHecho> {
    return firstValueFrom(this.http.post<PagoViaticoHecho>(`${BASE}/${id}/pagar-exceso`, p));
  }

  anularExceso(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${id}/anular-exceso`, {}));
  }

  reintegro(id: number, p: PagoViatico): Promise<PagoViaticoHecho> {
    return firstValueFrom(this.http.post<PagoViaticoHecho>(`${BASE}/${id}/reintegro`, p));
  }

  cobrarNomina(
    id: number,
    c: { desde: string; cuotas: number; autorizado: boolean },
  ): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${id}/cobrar-nomina`, c));
  }

  anularCobroNomina(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${BASE}/${id}/anular-cobro-nomina`, {}),
    );
  }

  legalizar(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${id}/legalizar`, {}));
  }

  revertirLegalizacion(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${BASE}/${id}/revertir-legalizacion`, {}),
    );
  }

  anularReintegro(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${BASE}/${id}/anular-reintegro`, {}),
    );
  }

  /** URL base de los soportes del gasto (pestaña de documentos: GET/POST `<base>/documentos`). */
  baseSoportes(id: number, idGasto: number): string {
    return `${BASE}/${id}/gastos/${idGasto}`;
  }
}

export interface CuentaConfigViatico {
  constante: string;
  titulo: string;
  ayuda: string;
  codigo: string;
  nombre: string;
  error: string;
}

export interface ConfiguracionViatico {
  cuentas: CuentaConfigViatico[];
  porTipo: boolean;
  tipoNota: number | null;
  tipos: Array<{ id: number; etiqueta: string }>;
  errorTipo: string;
  diasAlerta: number;
}

export interface PermisosViatico {
  permisos: Array<{
    clave: string;
    titulo: string;
    explicacion: string;
    seccion: string;
    grupos: string[];
    usuarios: number;
  }>;
  ejemplos: Array<{ nombre: string; para: string; permisos: string[] }>;
}

/** Configuración de Gastos y viáticos (solo administradores). */
@Injectable({ providedIn: 'root' })
export class ConfigViaticosApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/viaticos-configuracion';

  leer(): Promise<ConfiguracionViatico> {
    return firstValueFrom(this.http.get<ConfiguracionViatico>(this.base));
  }

  guardar(d: {
    cuentas: Record<string, string>;
    tipoNota: number | null;
    diasAlerta: number;
  }): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.put<{ mensaje: string }>(this.base, d));
  }

  permisos(): Promise<PermisosViatico> {
    return firstValueFrom(this.http.get<PermisosViatico>(`${this.base}/permisos`));
  }
}
