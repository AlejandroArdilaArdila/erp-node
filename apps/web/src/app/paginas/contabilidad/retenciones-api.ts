import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type TipoRetencion = 'renta' | 'iva' | 'ica';
export type Agrupar = 'periodo' | 'anio';

export const TIPOS_RETENCION: Record<TipoRetencion, string> = {
  renta: 'Renta (retefuente)',
  iva: 'ReteIVA',
  ica: 'ReteICA',
};

export const ESTADOS_CONCILIACION: Record<string, string> = {
  conciliada: 'Conciliada',
  sin_certificado: 'Sin certificado',
  certificada_sin_registrar: 'Certificada sin registrar',
  diferencia: 'Diferencia',
  soportada_factura: 'Soportada con factura',
  reclamada: 'Reclamada al agente',
  aceptada: 'Diferencia aceptada',
};

export const ESTADOS_MANUALES = ['soportada_factura', 'reclamada', 'aceptada'] as const;

export interface FilaConciliacion {
  clave: string;
  idTercero: number;
  tercero: string;
  nit: string;
  tipo: TipoRetencion;
  idCiudad: number;
  municipio: string;
  periodo: string;
  periodoTexto: string;
  registrado: string;
  baseRegistrada: string;
  certificado: string;
  baseCertificada: string;
  diferencia: string;
  certificados: number;
  estadoAuto: string;
  estado: string;
  nota: string;
  consolidado: string;
  disponible: string;
  solicitado: string;
  marcable: boolean;
}

export interface Certificado {
  id: number;
  idTercero: number;
  tercero: string;
  nit: string;
  tipo: TipoRetencion;
  idCiudad: number;
  municipio: string;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string | null;
  fechaExpedicion: string | null;
  fechaRecibido: string | null;
  origen: string;
  archivo: string | null;
  nota: string | null;
}

export interface MovimientoRetencion {
  id: number;
  fecha: string;
  docType: string;
  docRef: string;
  cuenta: string;
  nombreCuenta: string;
  valor: string;
  base: string;
  detalle: string;
}

export interface EntradaCertificado {
  idTercero: number;
  tipo: TipoRetencion;
  idCiudad: number | null;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string;
  fechaExpedicion: string;
  fechaRecibido: string;
  nota: string;
}

const BASE = '/api/web/contabilidad/retenciones';

/** Retenciones que me practicaron (`/api/web/contabilidad/retenciones`). */
@Injectable({ providedIn: 'root' })
export class RetencionesApi {
  private readonly http = inject(HttpClient);

  inicio(): Promise<{
    anios: number[];
    periodicidad: { iva: string; ica: string };
  }> {
    return firstValueFrom(
      this.http.get<{ anios: number[]; periodicidad: { iva: string; ica: string } }>(BASE),
    );
  }

  conciliacion(anio: number, agrupar: Agrupar, tipo: string): Promise<FilaConciliacion[]> {
    return firstValueFrom(
      this.http.get<FilaConciliacion[]>(`${BASE}/conciliacion`, {
        params: { anio, agrupar, tipo },
      }),
    );
  }

  detalle(
    anio: number,
    agrupar: Agrupar,
    f: Pick<FilaConciliacion, 'idTercero' | 'tipo' | 'idCiudad' | 'periodo'>,
  ): Promise<{ movimientos: MovimientoRetencion[]; certificados: Certificado[] }> {
    return firstValueFrom(
      this.http.get<{ movimientos: MovimientoRetencion[]; certificados: Certificado[] }>(
        `${BASE}/detalle`,
        {
          params: {
            anio,
            agrupar,
            idTercero: f.idTercero,
            tipo: f.tipo,
            idCiudad: f.idCiudad,
            periodo: f.periodo,
          },
        },
      ),
    );
  }

  certificados(anio: number): Promise<Certificado[]> {
    return firstValueFrom(
      this.http.get<Certificado[]>(`${BASE}/certificados`, { params: { anio } }),
    );
  }

  terceros(q: string): Promise<Array<{ id: number; nombre: string; nit: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string; nit: string }>>(`${BASE}/terceros`, {
        params: { q },
      }),
    );
  }

  ciudades(q: string): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(`${BASE}/ciudades`, { params: { q } }),
    );
  }

  guardarCertificado(
    id: number | null,
    d: EntradaCertificado,
    archivo: File | null,
  ): Promise<Certificado> {
    const form = new FormData();
    for (const [k, v] of Object.entries(d)) form.append(k, v === null ? '' : String(v));
    if (archivo) form.append('archivo', archivo, archivo.name);
    return firstValueFrom(
      id === null
        ? this.http.post<Certificado>(`${BASE}/certificados`, form)
        : this.http.put<Certificado>(`${BASE}/certificados/${id}`, form),
    );
  }

  eliminarCertificado(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/certificados/${id}`));
  }

  urlSoporte(id: number): string {
    return `${BASE}/certificados/${id}/soporte?ver=1`;
  }

  marcarEstado(
    f: Pick<FilaConciliacion, 'idTercero' | 'tipo' | 'idCiudad' | 'periodo'>,
    agrupar: Agrupar,
    estado: string,
    nota: string,
  ): Promise<void> {
    return firstValueFrom(
      this.http.put<void>(`${BASE}/estado`, {
        idTercero: f.idTercero,
        tipo: f.tipo,
        idCiudad: f.idCiudad,
        periodo: f.periodo,
        agrupar,
        estado,
        nota,
      }),
    );
  }
}

// ── Consolidación (fase 2) ──────────────────────────────────────────────────────────────────

export type SinCertificado = 'avisar' | 'permitir' | 'bloquear';

export const OPCIONES_SIN_CERTIFICADO: Record<SinCertificado, string> = {
  avisar: 'Avisar y pedir confirmación',
  permitir: 'Permitir sin aviso',
  bloquear: 'No dejar consolidarlas',
};

export const TEXTO_VENTANA: Record<string, string> = {
  vigente: 'Vigente',
  ultimo: 'Último periodo',
  vencida: 'Vencida',
  saldo_inicial: 'Saldo inicial',
};

export const TEXTO_SOPORTE: Record<string, string> = {
  certificado: 'Certificado',
  factura: 'Factura o pago',
  aceptada: 'Diferencia aceptada',
  ninguno: 'Sin soporte',
};

export interface ConfigConsolidacion {
  sinCertificado: SinCertificado;
  icaPeriodosSiguientes: number;
  cuentas: Record<TipoRetencion, { codigo: string; nombre: string | null } | null>;
  terceros: Record<TipoRetencion, { id: number; nombre: string; nit: string } | null>;
}

export interface EntradaConfigConsolidacion {
  sinCertificado: SinCertificado;
  icaPeriodosSiguientes: number;
  cuentas: Record<TipoRetencion, string>;
  terceros: Record<TipoRetencion, number>;
}

export interface PeriodoDeclaracion {
  clave: string;
  texto: string;
  desde: string;
  hasta: string;
}

export interface Disponible {
  clave: string;
  idTercero: number;
  tercero: string;
  nit: string;
  cuenta: string;
  nombreCuenta: string;
  idCiudad: number;
  municipio: string;
  periodoOrigen: string;
  periodoTexto: string;
  registrado: string;
  consolidado: string;
  disponible: string;
  soporte: string;
  ventana: string;
  seleccionable: boolean;
  avisos: string;
}

export interface EntradaConsolidar {
  tipo: TipoRetencion;
  periodo: string;
  idCiudad: number;
  fecha: string;
  numeroDeclaracion: string;
  nota: string;
  confirmarAvisos: boolean;
  lineas: Array<{
    idTercero: number;
    cuenta: string;
    idCiudad: number;
    periodoOrigen: string;
    valor: string;
  }>;
}

export interface Consolidacion {
  id: number;
  tipo: TipoRetencion;
  periodo: string;
  periodoTexto: string;
  idCiudad: number;
  municipio: string;
  fecha: string;
  total: string;
  cuentaDestino: string;
  terceroDestino: string;
  numeroDeclaracion: string | null;
  idNota: number | null;
  refNota: string | null;
  estado: 'activa' | 'anulada';
  nota: string | null;
  usuario: string;
  creada: string | null;
  lineas: number;
}

export interface LineaConsolidada {
  idTercero: number;
  tercero: string;
  nit: string;
  cuenta: string;
  idCiudad: number;
  municipio: string;
  periodoOrigen: string;
  periodoTexto: string;
  valor: string;
  soporte: string;
  soporteTexto: string;
}

const BASE_CONS = `${BASE}/consolidacion`;

/** Consolidación de las retenciones que me practicaron (`/api/web/contabilidad/retenciones/consolidacion`). */
@Injectable({ providedIn: 'root' })
export class ConsolidacionRetencionesApi {
  private readonly http = inject(HttpClient);

  config(): Promise<ConfigConsolidacion> {
    return firstValueFrom(this.http.get<ConfigConsolidacion>(`${BASE_CONS}/config`));
  }

  guardarConfig(d: EntradaConfigConsolidacion): Promise<ConfigConsolidacion> {
    return firstValueFrom(this.http.put<ConfigConsolidacion>(`${BASE_CONS}/config`, d));
  }

  cuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string }>>(`${BASE_CONS}/cuentas`, {
        params: { q },
      }),
    );
  }

  periodos(tipo: TipoRetencion, anio: number): Promise<PeriodoDeclaracion[]> {
    return firstValueFrom(
      this.http.get<PeriodoDeclaracion[]>(`${BASE_CONS}/periodos`, { params: { tipo, anio } }),
    );
  }

  disponibles(tipo: TipoRetencion, periodo: string, idCiudad: number): Promise<Disponible[]> {
    return firstValueFrom(
      this.http.get<Disponible[]>(`${BASE_CONS}/disponibles`, {
        params: { tipo, periodo, idCiudad },
      }),
    );
  }

  consolidar(d: EntradaConsolidar): Promise<{ id: number; refNota: string; total: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; refNota: string; total: string }>(BASE_CONS, d),
    );
  }

  historial(anio: number, tipo: string): Promise<Consolidacion[]> {
    return firstValueFrom(
      this.http.get<Consolidacion[]>(`${BASE_CONS}/historial`, { params: { anio, tipo } }),
    );
  }

  detalle(id: number): Promise<LineaConsolidada[]> {
    return firstValueFrom(this.http.get<LineaConsolidada[]>(`${BASE_CONS}/${id}`));
  }

  anular(id: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${BASE_CONS}/${id}/anular`, {}));
  }
}

/* ---------- Fase 2b: ajuste, cargue desde Excel y solicitudes por correo ---------- */

export interface EntradaAjuste {
  idTercero: number;
  tipo: TipoRetencion;
  idCiudad: number;
  periodo: string;
  cuenta: string;
  contrapartida: string;
  idTerceroContrapartida: number;
  fecha: string;
  /** Positivo sube lo registrado; negativo lo baja. */
  valor: string;
  nota: string;
  /** Banco de la contrapartida si su cuenta la tienen varios bancos. */
  idBancoContrapartida?: number | null;
}

export interface FilaCargue {
  fila: number;
  nit: string;
  tercero: string;
  tipo: TipoRetencion | '';
  municipio: string;
  idCiudad: number;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string;
  estado: 'ok' | 'error' | 'duplicado';
  mensaje: string;
}

export interface ResultadoCargue {
  filas: FilaCargue[];
  ok: number;
  error: number;
  duplicado: number;
  guardados: number;
}

export const ESTADOS_CARGUE: Record<FilaCargue['estado'], string> = {
  ok: 'Se guarda',
  error: 'Con error',
  duplicado: 'Repetido',
};

export interface AgenteSolicitud {
  idTercero: number;
  tercero: string;
  nit: string;
  email: string;
  emailValido: boolean;
  filas: number;
  total: string;
  detalle: string;
}

export interface PedidoSolicitud {
  anio: number;
  agrupar: Agrupar;
  claves: string[];
  asunto?: string;
  mensaje?: string;
  remitente?: 'empresa' | 'usuario';
  /** Correo por id de agente (el escrito a mano reemplaza al del tercero). */
  correos?: Record<string, string>;
}

export interface SolicitudCertificados {
  id: number;
  idTercero: number;
  tercero: string;
  nit: string;
  email: string;
  total: string;
  estado: 'enviado' | 'error';
  error: string;
  fecha: string;
  usuario: string;
  filas: number;
}

/** Ajuste, cargue de certificados y solicitudes (`/api/web/contabilidad/retenciones`). */
@Injectable({ providedIn: 'root' })
export class RetencionesGestionApi {
  private readonly http = inject(HttpClient);

  bancosConciliables(): Promise<Array<{ id: number; label: string; cuenta: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; label: string; cuenta: string }>>(
        `${BASE}/bancos-conciliables`,
      ),
    );
  }

  cuentasRetencion(tipo: TipoRetencion): Promise<Array<{ codigo: string; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string }>>(`${BASE}/cuentas-retencion`, {
        params: { tipo },
      }),
    );
  }

  ajustar(d: EntradaAjuste): Promise<{ idNota: number; refNota: string; valor: string }> {
    return firstValueFrom(
      this.http.post<{ idNota: number; refNota: string; valor: string }>(`${BASE}/ajustes`, d),
    );
  }

  /** URL de la plantilla de Excel (se descarga con un enlace). */
  readonly urlPlantilla = `${BASE}/certificados-plantilla`;

  cargarCertificados(archivo: File, confirmar: boolean): Promise<ResultadoCargue> {
    const form = new FormData();
    form.append('archivo', archivo, archivo.name);
    if (confirmar) form.append('confirmar', '1');
    return firstValueFrom(this.http.post<ResultadoCargue>(`${BASE}/certificados-excel`, form));
  }

  vistaPreviaSolicitud(
    p: PedidoSolicitud,
  ): Promise<{ agentes: AgenteSolicitud[]; asunto: string; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ agentes: AgenteSolicitud[]; asunto: string; mensaje: string }>(
        `${BASE}/solicitudes/vista-previa`,
        p,
      ),
    );
  }

  enviarSolicitud(p: PedidoSolicitud): Promise<{ enviados: number; errores: string[] }> {
    return firstValueFrom(
      this.http.post<{ enviados: number; errores: string[] }>(`${BASE}/solicitudes`, p),
    );
  }

  solicitudes(anio: number): Promise<SolicitudCertificados[]> {
    return firstValueFrom(
      this.http.get<SolicitudCertificados[]>(`${BASE}/solicitudes`, { params: { anio } }),
    );
  }
}
