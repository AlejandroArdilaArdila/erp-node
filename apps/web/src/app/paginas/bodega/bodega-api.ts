import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { descargarArchivo } from '../../nucleo/descargar-archivo';

export type LadoRack = 'izquierdo' | 'derecho';

export interface RackBodega {
  id: number;
  idPasillo: number;
  lado: LadoRack;
  niveles: number;
  estibas: number;
  capacidad: number;
  idCategoria: number | null;
  unidades: number;
  posiciones: number;
  nivelMaximo: number;
  estibaMaxima: number;
}

export interface PasilloBodega {
  id: number;
  idAlmacen: number | null;
  codigo: string;
  tipo: string;
  capacidad: number | null;
  color: string;
  rackIzquierdo: boolean;
  rackDerecho: boolean;
  posicion: string | null;
  racks: RackBodega[];
}

export interface CategoriaRack {
  id: number;
  nombre: string;
  activa: boolean;
}

export interface AlmacenBodega {
  id: number;
  nombre: string;
  abierto: boolean;
}

export interface VistaBodega {
  almacenes: AlmacenBodega[];
  categorias: CategoriaRack[];
  pasillos: PasilloBodega[];
  puedeEditar: boolean;
}

export interface PasilloEntrada {
  idAlmacen: number;
  codigo: string;
  tipo: string;
  capacidad: number | null;
  color: string;
  rackIzquierdo: boolean;
  rackDerecho: boolean;
}

export interface RackEntrada {
  niveles: number;
  estibas: number;
  capacidad: number;
  idCategoria: number;
}

/** Bodega (EWM) · Diseño de la bodega: /api/web/bodega. */
@Injectable({ providedIn: 'root' })
export class BodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega';

  vista(idAlmacen: number | null): Promise<VistaBodega> {
    const q = idAlmacen === null ? '' : `?almacen=${idAlmacen}`;
    return firstValueFrom(this.http.get<VistaBodega>(`${this.base}/diseno${q}`));
  }

  guardarPasillo(id: number | null, p: PasilloEntrada): Promise<{ id: number; mensaje: string }> {
    return firstValueFrom(
      id === null
        ? this.http.post<{ id: number; mensaje: string }>(`${this.base}/pasillos`, p)
        : this.http.put<{ id: number; mensaje: string }>(`${this.base}/pasillos/${id}`, p),
    );
  }

  moverPasillo(id: number, left: number, top: number, angle: number): Promise<{ ok: true }> {
    return firstValueFrom(
      this.http.patch<{ ok: true }>(`${this.base}/pasillos/${id}/posicion`, { left, top, angle }),
    );
  }

  eliminarPasillo(id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.delete<{ mensaje: string }>(`${this.base}/pasillos/${id}`));
  }

  guardarRacks(
    id: number,
    racks: { izquierdo: RackEntrada | null; derecho: RackEntrada | null },
  ): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.put<{ mensaje: string }>(`${this.base}/pasillos/${id}/racks`, racks),
    );
  }

  guardarCategoria(
    id: number | null,
    c: { nombre: string; activa: boolean },
  ): Promise<{ id: number; mensaje: string }> {
    return firstValueFrom(
      id === null
        ? this.http.post<{ id: number; mensaje: string }>(`${this.base}/categorias`, c)
        : this.http.put<{ id: number; mensaje: string }>(`${this.base}/categorias/${id}`, c),
    );
  }
}

/** Ancho y alto del pasillo en el plano (misma geometría que el ERP clásico, canvasUtils.js). */
export function tamanoPasillo(p: PasilloBodega): { ancho: number; alto: number; niveles: number } {
  const lados = (p.rackIzquierdo ? 1 : 0) + (p.rackDerecho ? 1 : 0);
  const pos = leerPosicion(p.posicion);
  const nivelesRacks = Math.max(0, ...p.racks.map((r) => r.niveles));
  const niveles = nivelesRacks || Number(pos['niveles']) || 3;
  const ancho = lados === 0 ? 40 + 20 : lados * 50 + 40 + 6 * 2 + 10 * 2;
  const alto = niveles * 35 + 20;
  const sx = Number(pos['scaleX']) || 1;
  const sy = Number(pos['scaleY']) || 1;
  return { ancho: ancho * sx, alto: alto * sy, niveles };
}

export function leerPosicion(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Color de ocupación del ERP clásico (colorPorPorcentaje), con amarillo legible. */
export function colorOcupacion(porcentaje: number): string {
  if (porcentaje <= 0) return '#cfd8dc';
  if (porcentaje <= 25) return '#0d6efd';
  if (porcentaje <= 50) return '#f2c200';
  if (porcentaje <= 85) return '#2e9d4f';
  return '#d32f2f';
}

export function ocupacionRack(r: RackBodega): number {
  const total = r.niveles * r.estibas;
  return total > 0 ? Math.round((r.posiciones / total) * 100) : 0;
}

export interface FacturaPorUbicar {
  id: number;
  ref: string;
  refProveedor: string;
  proveedor: string;
  lineas: number;
  unidades: number;
  fechaIngreso: string;
}

export interface LineaPorUbicar {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  idLote: number | null;
  lote: string;
  cantidad: number;
  almacenada: number;
  pendiente: number;
  completa: boolean;
  fechaIngreso: string;
}

export interface RecepcionFactura {
  factura: { id: number; ref: string; refProveedor: string; proveedor: string };
  lineas: LineaPorUbicar[];
  puedeRecibir: boolean;
}

export interface CeldaRack {
  nivel: number;
  estiba: number;
  unidades: number;
  productos: Array<{
    idProducto: number;
    ref: string;
    etiqueta: string;
    lote: string;
    cantidad: number;
  }>;
}

export interface RackConPosiciones {
  id: number;
  lado: LadoRack;
  niveles: number;
  estibas: number;
  celdas: CeldaRack[];
}

export interface Asignacion {
  idLinea: number;
  idRack: number;
  nivel: number;
  estiba: number;
  cantidad: number;
}

/** Bodega (EWM) · Recepciones y posiciones de los racks: /api/web/bodega. */
@Injectable({ providedIn: 'root' })
export class RecepcionesBodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega';

  facturas(): Promise<FacturaPorUbicar[]> {
    return firstValueFrom(this.http.get<FacturaPorUbicar[]>(`${this.base}/recepciones`));
  }

  recepcion(idFactura: number): Promise<RecepcionFactura> {
    return firstValueFrom(
      this.http.get<RecepcionFactura>(`${this.base}/recepciones/${idFactura}`),
    );
  }

  posiciones(idPasillo: number): Promise<RackConPosiciones[]> {
    return firstValueFrom(
      this.http.get<RackConPosiciones[]>(`${this.base}/pasillos/${idPasillo}/posiciones`),
    );
  }

  recibir(
    idFactura: number,
    asignaciones: Asignacion[],
  ): Promise<{ mensaje: string; unidades: number; lineasCompletas: number }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string; unidades: number; lineasCompletas: number }>(
        `${this.base}/recepciones/${idFactura}`,
        { asignaciones },
      ),
    );
  }
}

export interface ProductoAlmacenado {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  idPasillo: number;
  pasillo: string;
  idRack: number;
  lado: LadoRack;
  nivel: number;
  estiba: number;
}

export interface MovimientoPosicion {
  idUbicacion: number;
  idRack: number;
  nivel: number;
  estiba: number;
  cantidad: number;
}

/** Bodega (EWM) · Productos almacenados: /api/web/bodega/almacenados. */
@Injectable({ providedIn: 'root' })
export class AlmacenadosBodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega/almacenados';

  almacenados(idAlmacen: number): Promise<{ productos: ProductoAlmacenado[]; puedeMover: boolean }> {
    return firstValueFrom(
      this.http.get<{ productos: ProductoAlmacenado[]; puedeMover: boolean }>(
        `${this.base}?almacen=${idAlmacen}`,
      ),
    );
  }

  mover(movimientos: MovimientoPosicion[]): Promise<{ mensaje: string; unidades: number }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string; unidades: number }>(`${this.base}/movimientos`, {
        movimientos,
      }),
    );
  }
}

export interface RemisionSalida {
  id: number;
  ref: string;
  cliente: string;
  fecha: string;
  lineas: number;
  unidades: number;
}

export interface RenglonSalida {
  clave: string;
  idLinea: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  idLote: number | null;
  lote: string;
  cantidad: number;
}

export interface UbicacionSalida {
  id: number;
  idProducto: number;
  idLote: number | null;
  lote: string;
  cantidad: number;
  almacen: string;
  pasillo: string;
  lado: LadoRack;
  nivel: number;
  estiba: number;
}

export interface DetalleSalida {
  remision: { id: number; ref: string; cliente: string };
  renglones: RenglonSalida[];
  ubicaciones: UbicacionSalida[];
}

export interface TomaSalida {
  clave: string;
  idUbicacion: number;
  cantidad: number;
}

/** Bodega (EWM) · Salidas: /api/web/bodega/salidas. */
@Injectable({ providedIn: 'root' })
export class SalidasBodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega/salidas';

  remisiones(): Promise<RemisionSalida[]> {
    return firstValueFrom(this.http.get<RemisionSalida[]>(this.base));
  }

  detalle(id: number): Promise<DetalleSalida> {
    return firstValueFrom(this.http.get<DetalleSalida>(`${this.base}/${id}`));
  }

  despachar(id: number, tomas: TomaSalida[]): Promise<{ mensaje: string; unidades: number }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string; unidades: number }>(`${this.base}/${id}`, { tomas }),
    );
  }
}

export interface ExistenciaBodega {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  almacen: string;
  pasillo: string;
  lado: LadoRack;
  nivel: number;
  estiba: number;
}

export interface MovimientoBodega {
  id: number;
  fecha: string;
  tipo: 'Recepción' | 'Movimiento' | 'Salida' | 'Ajuste por conteo';
  idProducto: number | null;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  origen: string;
  destino: string;
  usuario: string;
}

/** Bodega (EWM) · Informes: /api/web/bodega/existencias y /movimientos. */
@Injectable({ providedIn: 'root' })
export class InformesBodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega';

  existencias(): Promise<{ filas: ExistenciaBodega[]; puedeExportar: boolean }> {
    return firstValueFrom(
      this.http.get<{ filas: ExistenciaBodega[]; puedeExportar: boolean }>(
        `${this.base}/existencias`,
      ),
    );
  }

  movimientos(
    desde: string,
    hasta: string,
  ): Promise<{
    desde: string;
    hasta: string;
    filas: MovimientoBodega[];
    truncado: boolean;
    puedeExportar: boolean;
  }> {
    const q = new URLSearchParams();
    if (desde) q.set('desde', desde);
    if (hasta) q.set('hasta', hasta);
    return firstValueFrom(
      this.http.get<{
        desde: string;
        hasta: string;
        filas: MovimientoBodega[];
        truncado: boolean;
        puedeExportar: boolean;
      }>(`${this.base}/movimientos?${q.toString()}`),
    );
  }
}

export interface PosicionConteo {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  idPasillo: number;
  pasillo: string;
  lado: LadoRack;
  nivel: number;
  estiba: number;
}

export interface AjusteConteo {
  idUbicacion: number;
  sistema: number;
  contado: number;
}

/** Bodega (EWM) · Inventario de bodega: /api/web/bodega/conteos. */
@Injectable({ providedIn: 'root' })
export class ConteoBodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega/conteos';

  posiciones(idAlmacen: number): Promise<PosicionConteo[]> {
    return firstValueFrom(this.http.get<PosicionConteo[]>(`${this.base}?almacen=${idAlmacen}`));
  }

  ajustar(ajustes: AjusteConteo[]): Promise<{ mensaje: string; posiciones: number }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string; posiciones: number }>(this.base, { ajustes }),
    );
  }
}

export type TipoRemision = 'salida' | 'entrada';

export interface RemisionListado {
  id: number;
  ref: string;
  refTercero: string;
  idTercero: number;
  tercero: string;
  fecha: string;
  fechaLimite: string;
  estado: string;
  fkStatut: number;
  despachada: boolean;
  factura: string;
  idFactura: number | null;
  totalSinIva: string;
  iva: string;
  impoconsumo: string;
  total: string;
  creadoPor: string;
}

export interface LineaRemision {
  id: number;
  idProducto: number | null;
  ref: string;
  producto: string;
  descripcion: string;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  total: string;
  esServicio: boolean;
  lotes: Array<{ idLote: number; lote: string; cantidad: string }>;
  refProveedor: string;
}

export interface FichaRemision extends RemisionListado {
  creada: string;
  modificada: string;
  validada: string;
  validadaPor: string;
  notaPublica: string;
  notaPrivada: string;
  idCondicion: number | null;
  idModo: number | null;
  lineas: LineaRemision[];
  puedeCambiar: boolean;
}

export interface OpcionesRemision {
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
}

export interface TerceroRemision {
  id: number;
  nombre: string;
  documento: string | null;
  idCondicion: number | null;
  idModo: number | null;
}

export interface ProductoRemision {
  id: number;
  ref: string;
  nombre: string;
  descripcion: string;
  servicio: boolean;
  /** 0 sin lote, 1 lotes, 2 serie única. */
  porLotes: number;
  base: 'HT' | 'TTC';
  iva: string;
  precio: string;
  precioConIva: string;
  stock: string;
}

export interface LoteRemision {
  id: number;
  lote: string;
  cantidad: string;
  vence: string | null;
  almacen: string;
}

export interface CabeceraRemision {
  idTercero: number;
  fecha: string;
  refTercero: string;
  idCondicion: number | null;
  idModo: number | null;
  notaPublica: string;
  notaPrivada: string;
}

export interface DatosLineaRemision {
  idProducto?: number;
  cantidad: string;
  precio: string;
  precioIncluyeIva: boolean;
  iva: string;
  descuento: string;
  descuentoEnPesos: boolean;
  descripcion: string;
  refProveedor?: string;
  lotes: Array<{ idLote: number; cantidad: string }>;
}

export interface ListadoRemisiones {
  desde: string;
  hasta: string;
  truncado: boolean;
  puedeExportar: boolean;
  puedeCrear: boolean;
  totales: { cantidad: number; totalSinIva: string; iva: string; impoconsumo: string; total: string };
  remisiones: RemisionListado[];
}

/** Bodega (EWM) · Remisiones de salida y de entrada: /api/web/bodega/remisiones/:tipo. */
@Injectable({ providedIn: 'root' })
export class RemisionesBodegaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega/remisiones';

  listado(tipo: TipoRemision, desde: string, hasta: string): Promise<ListadoRemisiones> {
    const q = new URLSearchParams();
    if (desde) q.set('desde', desde);
    if (hasta) q.set('hasta', hasta);
    return firstValueFrom(
      this.http.get<ListadoRemisiones>(`${this.base}/${tipo}?${q.toString()}`),
    );
  }

  ficha(tipo: TipoRemision, id: number): Promise<FichaRemision> {
    return firstValueFrom(this.http.get<FichaRemision>(`${this.base}/${tipo}/${id}`));
  }

  validar(tipo: TipoRemision, id: number): Promise<{ id: number; ref: string; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string; mensaje: string }>(
        `${this.base}/${tipo}/${id}/validar`,
        {},
      ),
    );
  }

  eliminar(tipo: TipoRemision, id: number): Promise<{ mensaje: string }> {
    return firstValueFrom(this.http.delete<{ mensaje: string }>(`${this.base}/${tipo}/${id}`));
  }

  opciones(tipo: TipoRemision): Promise<OpcionesRemision> {
    return firstValueFrom(this.http.get<OpcionesRemision>(`${this.base}/${tipo}/opciones`));
  }

  terceros(tipo: TipoRemision, q: string): Promise<TerceroRemision[]> {
    return firstValueFrom(
      this.http.get<TerceroRemision[]>(`${this.base}/${tipo}/terceros`, { params: { q } }),
    );
  }

  productos(tipo: TipoRemision, q: string): Promise<ProductoRemision[]> {
    return firstValueFrom(
      this.http.get<ProductoRemision[]>(`${this.base}/${tipo}/productos`, { params: { q } }),
    );
  }

  lotes(tipo: TipoRemision, idProducto: number): Promise<LoteRemision[]> {
    return firstValueFrom(
      this.http.get<LoteRemision[]>(`${this.base}/${tipo}/productos/${idProducto}/lotes`),
    );
  }

  crear(tipo: TipoRemision, datos: CabeceraRemision): Promise<{ id: number; ref: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string }>(`${this.base}/${tipo}`, datos),
    );
  }

  cambiar(tipo: TipoRemision, id: number, datos: CabeceraRemision): Promise<unknown> {
    return firstValueFrom(this.http.put(`${this.base}/${tipo}/${id}`, datos));
  }

  agregarLinea(tipo: TipoRemision, id: number, datos: DatosLineaRemision): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.base}/${tipo}/${id}/lineas`, datos));
  }

  cambiarLinea(
    tipo: TipoRemision,
    id: number,
    idLinea: number,
    datos: DatosLineaRemision,
  ): Promise<unknown> {
    return firstValueFrom(this.http.put(`${this.base}/${tipo}/${id}/lineas/${idLinea}`, datos));
  }

  eliminarLinea(tipo: TipoRemision, id: number, idLinea: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${this.base}/${tipo}/${id}/lineas/${idLinea}`));
  }
}

export interface LineaCargue {
  fila: number;
  referencia: string;
  idProducto: number | null;
  producto: string;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
  valida: boolean;
  mensaje: string;
}

export interface VistaCargue {
  archivo: string;
  fecha: string | null;
  fechaTexto: string;
  mensajeFecha: string;
  tercero: {
    documento: string;
    nombreArchivo: string;
    direccion: string;
    ciudad: string;
    telefono: string;
    id: number | null;
    nombre: string | null;
    idCondicion: number | null;
    idModo: number | null;
    mensaje: string;
  };
  lineas: LineaCargue[];
  validas: number;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

export interface DatosCargue {
  idCondicion: number | null;
  idModo: number | null;
  refTercero: string;
  notaPublica: string;
}

/** Cargar remisiones de salida desde Excel. */
@Injectable({ providedIn: 'root' })
export class CargueRemisionesApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/bodega/remisiones/cargue';

  plantilla(): Promise<void> {
    return descargarArchivo(this.http, `${this.base}/plantilla`);
  }

  opciones(): Promise<OpcionesRemision> {
    return firstValueFrom(this.http.get<OpcionesRemision>(`${this.base}/opciones`));
  }

  leer(archivo: File): Promise<VistaCargue> {
    const f = new FormData();
    f.append('archivo', archivo);
    return firstValueFrom(this.http.post<VistaCargue>(this.base, f));
  }

  guardar(
    archivo: File,
    d: DatosCargue,
  ): Promise<{ id: number; ref: string; lineas: number; omitidas: number }> {
    const f = new FormData();
    f.append('archivo', archivo);
    f.append('confirmar', '1');
    if (d.idCondicion) f.append('idCondicion', String(d.idCondicion));
    if (d.idModo) f.append('idModo', String(d.idModo));
    if (d.refTercero.trim()) f.append('refTercero', d.refTercero.trim());
    if (d.notaPublica.trim()) f.append('notaPublica', d.notaPublica.trim());
    return firstValueFrom(
      this.http.post<{ id: number; ref: string; lineas: number; omitidas: number }>(this.base, f),
    );
  }
}
