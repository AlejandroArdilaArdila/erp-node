import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface MedioPagoCaja {
  medio: string;
  valor: string;
}

/** Totales de la sesión o del día (montos como texto decimal). */
interface TotalesCaja {
  base: string;
  ventas: string;
  medios: MedioPagoCaja[];
  totalMedios: string;
  mediosEditados: number;
  entradas: string;
  salidas: string;
  notasCredito: string;
  totalCaja: string;
  contadoCajero: string | null;
  diferencia: string | null;
  efectivoEntregado: string | null;
}

export interface SesionCaja extends TotalesCaja {
  id: number;
  idUsuario: number;
  usuario: string;
  fecha: string;
  refLocal: string;
  almacen: string | null;
  sucursal: string | null;
  turno: string | null;
  fechaApertura: string;
  fechaCierre: string | null;
  dispositivoApertura: string;
  dispositivoCierre: string;
  estado: number;
  estadoTexto: string;
  observaciones: Array<{ fecha: string; dispositivo: string; texto: string }>;
  cuadreCerrado: boolean;
}

export interface DiaCaja extends TotalesCaja {
  clave: string;
  idUsuario: number;
  usuario: string;
  fecha: string;
  sesiones: number;
  refsLocales: string;
  almacenes: string;
  sucursales: string;
  fechaApertura: string;
  fechaCierre: string | null;
  estado: number;
  estadoTexto: string;
  syncPendientes: number;
  idsSesiones: number[];
}

export interface ListaAperturas {
  desde: string;
  hasta: string;
  dias: DiaCaja[];
  sesiones: SesionCaja[];
  totalVentas: string;
}

interface FacturaInforme {
  ref: string;
  fecha_fmt: string | null;
  total_ttc: number;
  metodo: string;
}

/** Informe de cierre de una sesión (obtenerDatosCierreApertura de integros). */
export interface InformeCaja {
  rowid: number;
  usuario: string;
  almacen: string | null;
  turno: string | null;
  sucursal: string | null;
  estado: number;
  fmtFechaAp: string;
  fmtFechaCi: string;
  base: number;
  totalVentas: number;
  mEntradas: number;
  mSalidas: number;
  facturasPos: FacturaInforme[];
  facturasElec: FacturaInforme[];
  facturasBorrador: FacturaInforme[];
  devoluciones: FacturaInforme[];
  totalPos: number;
  totalElec: number;
  totalBorrador: number;
  totalDev: number;
  monto_contado_cajero: number | null;
  entradasSalidas: Array<{
    tipo: number;
    monto: number;
    fecha_fmt: string | null;
    descripcion: string;
    metodo_nombre: string;
  }>;
  device_ape: string;
  device_cierre: string;
  metodos: Array<[string, number]>;
}

/** Un medio del cuadre (cuenta bancaria) con lo que entregó el cajero. */
export interface ItemCuadre {
  id: number;
  label: string;
  valor: string;
}

export interface CuadreSesion {
  id: number;
  cerrado: boolean;
  medios: ItemCuadre[];
  contado: string | null;
  efectivo: string | null;
}

export interface MedioCuadre {
  id: number;
  nombre: string;
}

export interface EstadoHistorialCuadre {
  medios: ItemCuadre[];
  contado: string | null;
  efectivo: string | null;
  cerrado: boolean | null;
}

export interface CambioCuadre {
  id: number;
  accion: string;
  fecha: string;
  usuario: string;
  anteriores: EstadoHistorialCuadre | null;
  nuevos: EstadoHistorialCuadre | null;
}

export interface FacturasPosteriores {
  cuadreCerrado: boolean;
  referencia: string | null;
  facturas: Array<{
    id: number;
    ref: string;
    tipo: string;
    fechaCreacion: string | null;
    sincronizada: string;
    total: string;
    estado: number;
  }>;
  total: string;
}

const BASE = '/api/web/pos';

@Injectable({ providedIn: 'root' })
export class PosApi {
  private readonly http = inject(HttpClient);

  /**
   * Informe de cierres del rango (PDF). Con error, el cuerpo llega como Blob: se lee el JSON para
   * que el mensaje del servidor llegue a mensajeDeError.
   */
  async informeCierres(filtros: {
    desde: string;
    hasta: string;
    modo: 'comprimido' | 'detallado';
    ids?: number[];
  }): Promise<Blob> {
    try {
      return await firstValueFrom(
        this.http.post(`${BASE}/aperturas/pdf-rango`, filtros, { responseType: 'blob' }),
      );
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
        let cuerpo: unknown = null;
        try {
          cuerpo = JSON.parse(await e.error.text());
        } catch {
          // sin JSON: mensaje genérico
        }
        throw new HttpErrorResponse({ error: cuerpo, status: e.status, url: e.url ?? undefined });
      }
      throw e;
    }
  }

  aperturas(desde: string, hasta: string): Promise<ListaAperturas> {
    const params = new HttpParams().set('desde', desde).set('hasta', hasta);
    return firstValueFrom(this.http.get<ListaAperturas>(`${BASE}/aperturas`, { params }));
  }

  informe(id: number): Promise<InformeCaja> {
    return firstValueFrom(this.http.get<InformeCaja>(`${BASE}/aperturas/${id}/informe`));
  }

  mediosCuadre(): Promise<MedioCuadre[]> {
    return firstValueFrom(this.http.get<MedioCuadre[]>(`${BASE}/aperturas/cuadre/medios`));
  }

  cuadre(id: number): Promise<CuadreSesion> {
    return firstValueFrom(this.http.get<CuadreSesion>(`${BASE}/aperturas/${id}/cuadre`));
  }

  guardarCuadre(id: number, cuadre: Array<{ id: number; valor: string }>): Promise<CuadreSesion> {
    return firstValueFrom(
      this.http.put<CuadreSesion>(`${BASE}/aperturas/${id}/cuadre`, { cuadre }),
    );
  }

  /** Cierra el cuadre; con `cuadre`, lo guarda antes en la misma operación. */
  cerrarCuadre(id: number, cuadre?: Array<{ id: number; valor: string }>): Promise<CuadreSesion> {
    return firstValueFrom(
      this.http.post<CuadreSesion>(
        `${BASE}/aperturas/${id}/cuadre/cerrar`,
        cuadre ? { cuadre } : {},
      ),
    );
  }

  abrirCuadre(id: number): Promise<CuadreSesion> {
    return firstValueFrom(
      this.http.post<CuadreSesion>(`${BASE}/aperturas/${id}/cuadre/abrir`, {}),
    );
  }

  historialCuadre(id: number): Promise<CambioCuadre[]> {
    return firstValueFrom(
      this.http.get<CambioCuadre[]>(`${BASE}/aperturas/${id}/cuadre/historial`),
    );
  }

  facturasPosteriores(id: number): Promise<FacturasPosteriores> {
    return firstValueFrom(
      this.http.get<FacturasPosteriores>(`${BASE}/aperturas/${id}/cuadre/facturas-posteriores`),
    );
  }
}
