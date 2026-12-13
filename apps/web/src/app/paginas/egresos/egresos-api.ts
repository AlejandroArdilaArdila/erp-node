import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';
import type { EgresoAnulado } from '../compras/compras-api';

export type TipoTerceroEgreso = 'proveedor' | 'cliente' | 'empleado';

/** Fila de `GET /api/web/egresos`. */
export interface EgresoReciente {
  id: number;
  ref: string;
  fecha: string | null;
  tipo: 'pago' | 'anticipo' | 'libre';
  tipoTercero: TipoTerceroEgreso;
  tercero: string | null;
  valor: string;
  estado: 'borrador' | 'validado' | 'anulado';
  observacion: string | null;
  /** Saldo por aplicar (solo anticipos validados). */
  saldo: string | null;
}

/** Fila del listado (`POST /api/web/egresos/consulta`). */
/** Indicadores (KPI) del listado (`POST …/consulta/resumen`). Montos: texto decimal. */
export interface ResumenEgresos {
  egresos: number;
  anulados: number;
  validados: number;
  pagado: string;
  pagos: number;
  montoPagos: string;
  anticipos: number;
  montoAnticipos: string;
  borradores: number;
  montoBorradores: string;
}

export interface EgresoFila extends EgresoReciente {
  idTercero: number;
  medioPago: string | null;
  creador: string | null;
  fechaCreacion: string | null;
  modificador: string | null;
  fechaModificacion: string | null;
}

/** Ficha (`GET /api/web/egresos/:id`). */
export interface EgresoFicha extends EgresoFila {
  medios: Array<{ banco: string; valor: string }>;
  facturas: Array<{ id: number; ref: string; refProveedor: string | null; valor: string }>;
  otrosConceptos: Array<{ concepto: string; valor: string }>;
  lineas: Array<{
    cuenta: string;
    nombreCuenta: string | null;
    tercero: string | null;
    detalle: string | null;
    descripcion: string | null;
    debito: string;
    credito: string;
  }>;
  asiento: Array<{
    cuenta: string;
    nombre: string;
    tercero: string | null;
    detalle: string | null;
    debito: string;
    credito: string;
    fecha: string | null;
  }>;
  /** Lo generó Nómina o Gastos y viáticos: se gestiona allí. */
  bloqueo: string | null;
}

export const ORDENABLES_EGRESO = [
  'id',
  'ref',
  'tercero',
  'tipo',
  'valor',
  'medioPago',
  'estado',
  'fecha',
  'observacion',
  'creador',
  'fechaCreacion',
  'modificador',
  'fechaModificacion',
];

export interface AnticipoNuevo {
  idProveedor: number;
  fecha: string;
  observacion: string;
  medios: Array<{ idCuenta: number; valor: string }>;
}

export interface OpcionesEgresoLibre {
  cuentas: Array<{
    id: number;
    nombre: string;
    cuentaContable: string | null;
    conCuentaContable: boolean;
  }>;
  /** Cuenta contable → cuentas bancarias conciliables que la usan. */
  bancosPorCuenta: Record<string, Array<{ id: number; nombre: string }>>;
  motivo: string | null;
  hoy: string;
}

export interface TerceroEgreso {
  id: number;
  nombre: string;
  codigo: string | null;
  documento: string | null;
}

export interface CuentaContable {
  codigo: string;
  nombre: string;
  grupo: number | null;
}

export interface FacturaParaCruzar {
  id: number;
  ref: string;
  refProveedor: string | null;
  pendiente: string;
}

export interface EgresoLibre {
  tipoTercero: TipoTerceroEgreso;
  idTercero: number;
  fecha: string;
  observacion: string;
  medios: Array<{ idCuenta: number; valor: string }>;
  lineas: Array<{
    cuenta: string;
    detalle: string;
    descripcion: string;
    debito?: string;
    credito?: string;
    base?: string;
    idCuentaBancaria?: number;
    idFactura?: number;
  }>;
}

export interface EgresoLibreRegistrado {
  idEgreso: number;
  ref: string;
  pagadas: number[];
}

const BASE = '/api/web/egresos';

@Injectable({ providedIn: 'root' })
export class EgresosApi {
  private readonly http = inject(HttpClient);

  resumen(c: ConsultaServidor): Promise<ResumenEgresos> {
    return firstValueFrom(this.http.post<ResumenEgresos>(`${BASE}/consulta/resumen`, c));
  }

  consultar(
    c: ConsultaServidor,
  ): Promise<{ filas: EgresoFila[]; total: number; valorTotal: string }> {
    return firstValueFrom(
      this.http.post<{ filas: EgresoFila[]; total: number; valorTotal: string }>(
        `${BASE}/consulta`,
        c,
      ),
    );
  }

  ficha(id: number): Promise<EgresoFicha> {
    return firstValueFrom(this.http.get<EgresoFicha>(`${BASE}/${id}`));
  }

  recientes(q: string): Promise<EgresoReciente[]> {
    return firstValueFrom(this.http.get<EgresoReciente[]>(BASE, { params: { q } }));
  }

  opciones(): Promise<OpcionesEgresoLibre> {
    return firstValueFrom(this.http.get<OpcionesEgresoLibre>(`${BASE}/libre/opciones`));
  }

  terceros(tipo: TipoTerceroEgreso, q: string): Promise<TerceroEgreso[]> {
    return firstValueFrom(
      this.http.get<TerceroEgreso[]>(`${BASE}/terceros`, { params: { tipo, q } }),
    );
  }

  cuentas(q: string): Promise<CuentaContable[]> {
    return firstValueFrom(this.http.get<CuentaContable[]>(`${BASE}/cuentas`, { params: { q } }));
  }

  facturasPendientes(idProveedor: number): Promise<FacturaParaCruzar[]> {
    return firstValueFrom(
      this.http.get<FacturaParaCruzar[]>(`${BASE}/facturas-pendientes`, {
        params: { proveedor: idProveedor },
      }),
    );
  }

  registrar(e: EgresoLibre): Promise<EgresoLibreRegistrado> {
    return firstValueFrom(this.http.post<EgresoLibreRegistrado>(`${BASE}/libre`, e));
  }

  registrarAnticipo(a: AnticipoNuevo): Promise<EgresoLibreRegistrado> {
    return firstValueFrom(this.http.post<EgresoLibreRegistrado>(`${BASE}/anticipo`, a));
  }

  anular(id: number): Promise<EgresoAnulado> {
    return firstValueFrom(this.http.post<EgresoAnulado>(`${BASE}/${id}/anular`, {}));
  }
}
