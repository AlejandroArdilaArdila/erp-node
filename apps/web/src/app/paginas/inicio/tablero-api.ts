import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * Contrato de `GET /api/web/tablero` y `GET /api/web/tablero/:clave` (apps/api, TableroService).
 * Montos: texto decimal exacto ("1234.50"). Fechas: `YYYY-MM-DD[ HH:mm:ss]`, hora local.
 */
export type Periodo = 'hoy' | 'semana' | 'mes' | 'anio' | '12m';

export type ClaveWidget =
  | 'indicadores'
  | 'movimiento-hoy'
  | 'cajas-pos'
  | 'ventas-mensuales'
  | 'dian'
  | 'facturas-clientes'
  | 'mejores-clientes'
  | 'productos-vendidos'
  | 'stock'
  | 'pedidos'
  | 'facturas-proveedores'
  | 'agenda'
  | 'actividad';

/** Colores que se pueden elegir para un panel (COLORES_TABLERO en la API). */
export type ColorTablero =
  'azul' | 'violeta' | 'turquesa' | 'verde' | 'naranja' | 'magenta' | 'ocre' | 'petroleo' | 'gris';

export interface WidgetCatalogo {
  clave: ClaveWidget;
  titulo: string;
  descripcion: string;
  icono: string;
  permisos: string[];
  reemplaza: string[];
  /** 1 = un tercio, 2 = dos tercios, 3 = todo el ancho. */
  ancho: 1 | 2 | 3;
  periodo?: Periodo;
  /** El usuario lo ocultó: no se muestra ni se piden sus datos. */
  oculto: boolean;
  /** El usuario lo contrajo: solo el título, sin pedir datos. */
  contraido: boolean;
  /** Ancho sin la preferencia del usuario (`ancho` ya la trae aplicada). */
  anchoPorDefecto: 1 | 2 | 3;
  /** Color elegido por el usuario; null = el de su área. */
  color: ColorTablero | null;
}

/** Lo que se guarda del tablero de cada usuario (PUT /api/web/tablero/preferencias). */
export interface PreferenciasTablero {
  orden: ClaveWidget[];
  ocultos: ClaveWidget[];
  contraidos: ClaveWidget[];
  /** Solo los anchos que el usuario cambió. */
  anchos: Partial<Record<ClaveWidget, 1 | 2 | 3>>;
  /** Solo los colores que el usuario eligió. */
  colores: Partial<Record<ClaveWidget, ColorTablero>>;
}

export interface TotalVentas {
  total: string;
  cantidad: number;
}
export interface PuntoSerie {
  clave: string;
  total: string;
  cantidad: number;
}
export interface Cartera {
  total: string;
  cantidad: number;
  vencido: string;
  cantidadVencidas: number;
}
export interface FacturaResumen {
  id: number;
  ref: string;
  idTercero: number | null;
  tercero: string | null;
  fecha: string | null;
  vence: string | null;
  total: string;
  saldo: string;
  estado: number;
  pagada: boolean;
  diasVencida?: number;
}
export interface DocumentoResumen {
  id: number;
  ref: string;
  tercero: string | null;
  fecha: string | null;
  total: string;
  estado: number;
}
export interface ResumenDocumentos {
  cantidad: number;
  total: string;
  recientes: DocumentoResumen[];
}
export interface ProductoStock {
  id: number;
  ref: string;
  nombre: string;
  stock: string;
  minimo: string | null;
}

export interface DatosIndicadores {
  fecha: string;
  hoy: TotalVentas & { anterior: TotalVentas; variacion: number | null };
  mes: TotalVentas & { anterior: TotalVentas; variacion: number | null; ticketPromedio: string };
  cartera: Cartera;
}
export interface DatosMovimientoHoy {
  horaActual: number;
  horas: PuntoSerie[];
  horasSemanaPasada: PuntoSerie[];
  recaudo: Array<{ medio: string; total: string; pagos: number }>;
}
export interface DatosCajasPos {
  abiertas: Array<{
    id: number;
    usuario: string;
    apertura: string;
    base: string;
    ventas: string;
    facturas: number;
    deDiaAnterior: boolean;
  }>;
  cierresHoy: { cantidad: number; total: string };
}
export interface DatosVentasMensuales {
  meses: PuntoSerie[];
  mesesAnioAnterior: PuntoSerie[];
  total: string;
  totalAnterior: string;
  variacion: number | null;
}
export interface DatosDian {
  dias: number;
  aceptados: number;
  rechazados: number;
  sinEnviar: number;
  pendientes: Array<{
    idFactura: number;
    ref: string | null;
    tercero: string | null;
    fecha: string;
    estado: number;
    mensaje: string | null;
  }>;
}
export interface DatosFacturasClientes {
  cartera: Cartera;
  ultimas: FacturaResumen[];
  pendientes: FacturaResumen[];
  sobreCupo: Array<{ id: number; nombre: string; cupo: string; saldo: string }>;
}
export interface DatosMejoresClientes {
  periodo: Periodo;
  totalVentas: string;
  clientes: Array<{
    id: number;
    nombre: string;
    total: string;
    facturas: number;
    participacion: number;
  }>;
  consumidorFinal: TotalVentas & { participacion: number };
  tercerosCreados: number;
  recientes: Array<{
    id: number;
    nombre: string;
    fecha: string | null;
    cliente: boolean;
    proveedor: boolean;
    prospecto: boolean;
  }>;
}
export interface DatosProductosVendidos {
  periodo: Periodo;
  totalVentas: string;
  productos: Array<{
    id: number;
    ref: string;
    nombre: string;
    cantidad: string;
    total: string;
    participacion: number;
  }>;
}
export interface DatosStock {
  bajoMinimo: { cantidad: number; productos: ProductoStock[] };
  negativos: { cantidad: number; productos: ProductoStock[] };
  hoy: { entradas: number; unidadesEntrada: string; salidas: number; unidadesSalida: string };
  movimientos: Array<{
    id: number;
    fecha: string;
    idProducto: number;
    ref: string | null;
    producto: string | null;
    almacen: string | null;
    cantidad: string;
    etiqueta: string | null;
    usuario: string | null;
  }>;
}
export interface DatosPedidos {
  presupuestos: (ResumenDocumentos & { vencidos: number | null }) | null;
  pedidosPorEntregar: ResumenDocumentos | null;
  pedidosPorFacturar: ResumenDocumentos | null;
  pedidosProveedorPorRecibir: ResumenDocumentos | null;
  pedidosProveedorPorAprobar: ResumenDocumentos | null;
}
export interface DatosFacturasProveedores {
  porPagar: Cartera;
  pendientes: FacturaResumen[];
  compras: PuntoSerie[];
}
export interface EventoAgenda {
  id: number;
  titulo: string;
  inicio: string;
  fin: string | null;
  diaCompleto: boolean;
  porcentaje: number;
  lugar: string | null;
  tercero: string | null;
  responsable: string | null;
}
export interface DatosAgenda {
  todos: boolean;
  proximos: EventoAgenda[];
  vencidos: EventoAgenda[];
  cumpleanos: Array<{ id: number; nombre: string; fecha: string }>;
}
export interface DatosActividad {
  usuariosHoy: number;
  ingresos: Array<{ id: number; nombre: string; fecha: string; admin: boolean }>;
  eventos: Array<{
    id: number;
    fecha: string;
    codigo: string | null;
    titulo: string;
    usuario: string | null;
  }>;
}

@Injectable({ providedIn: 'root' })
export class TableroApi {
  private readonly http = inject(HttpClient);

  catalogo(): Promise<{ widgets: WidgetCatalogo[]; noMigrados: Record<string, string> }> {
    return firstValueFrom(
      this.http.get<{ widgets: WidgetCatalogo[]; noMigrados: Record<string, string> }>(
        '/api/web/tablero',
      ),
    );
  }

  /** Guarda las preferencias del usuario; devuelve el catálogo ya aplicado. */
  guardarPreferencias(preferencias: PreferenciasTablero): Promise<WidgetCatalogo[]> {
    return firstValueFrom(
      this.http.put<{ widgets: WidgetCatalogo[] }>('/api/web/tablero/preferencias', preferencias),
    ).then((r) => r.widgets);
  }

  /** Vuelve al orden por defecto con todo visible. */
  restablecerPreferencias(): Promise<WidgetCatalogo[]> {
    return firstValueFrom(
      this.http.delete<{ widgets: WidgetCatalogo[] }>('/api/web/tablero/preferencias'),
    ).then((r) => r.widgets);
  }

  datos<T>(clave: ClaveWidget, periodo?: Periodo): Promise<T> {
    const params: Record<string, string> = periodo ? { periodo } : {};
    return firstValueFrom(this.http.get<T>(`/api/web/tablero/${clave}`, { params }));
  }
}
