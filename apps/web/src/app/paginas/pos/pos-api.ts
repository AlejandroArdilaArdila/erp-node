import { HttpClient, HttpParams } from '@angular/common/http';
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

const BASE = '/api/web/pos';

@Injectable({ providedIn: 'root' })
export class PosApi {
  private readonly http = inject(HttpClient);

  aperturas(desde: string, hasta: string): Promise<ListaAperturas> {
    const params = new HttpParams().set('desde', desde).set('hasta', hasta);
    return firstValueFrom(this.http.get<ListaAperturas>(`${BASE}/aperturas`, { params }));
  }

  informe(id: number): Promise<InformeCaja> {
    return firstValueFrom(this.http.get<InformeCaja>(`${BASE}/aperturas/${id}/informe`));
  }
}
