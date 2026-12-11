import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { FacturasProveedorService } from '@erp/domain/compras';
import { ListadoFacturasService } from '@erp/domain/facturacion';
import { ConsultaStockService } from '@erp/domain/inventario';
import { ProductosService } from '@erp/domain/productos';
import { TercerosService } from '@erp/domain/terceros';
import { Decimal, formatearFecha, Reloj } from '@erp/shared';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import {
  type LineaRemisionFila,
  type RemisionFila,
  RemisionesRepositorio,
  type TipoRemision,
} from './remisiones.repositorio.js';

/** Tope de filas del listado; si se alcanza, la respuesta lo avisa. */
export const MAX_REMISIONES = 5000;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** fk_statut de la remisión. 3 = anulada (abandoned, como la factura del ERP clásico). */
export const ESTADOS_REMISION: Record<number, string> = {
  0: 'Borrador',
  1: 'Pendiente de facturación',
  2: 'Factura creada',
  3: 'Anulada',
};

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
  /** Remisión de entrada: la ref. del proveedor (ref_ext). */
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
  /** «Crear remisiones de …»: puede validar o eliminar el borrador. */
  puedeCambiar: boolean;
}

const dec = (v: string) => Decimal.desdeTexto(v || '0').toString();

@Injectable()
export class RemisionesBodegaService {
  constructor(
    private readonly repositorio: RemisionesRepositorio,
    private readonly terceros: TercerosService,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly productos: ProductosService,
    private readonly stock: ConsultaStockService,
    private readonly facturasVenta: ListadoFacturasService,
    private readonly facturasCompra: FacturasProveedorService,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoBodega, clave: string) {
    return actor.admin || tiene(permisoBodega(clave));
  }

  private exigirVer(actor: UsuarioAutenticado, tiene: TienePermisoBodega, tipo: TipoRemision) {
    if (!this.puede(actor, tiene, `ver_remisiones_${tipo}`)) {
      throw new ForbiddenException({
        error: `No tiene permiso para ver las remisiones de ${tipo}.`,
      });
    }
  }

  private async nombres(tipo: TipoRemision, entity: number, filas: RemisionFila[]) {
    const idsUsuario = filas.flatMap((f) => [f.idAutor, f.idValidador]).filter((i) => i !== null);
    const idsFactura = filas.map((f) => f.idFactura).filter((i) => i !== null);
    const [terceros, usuarios, facturas] = await Promise.all([
      this.terceros.nombresPorIds(filas.map((f) => f.idTercero)),
      this.usuarios.nombresPorIds([...new Set(idsUsuario)]),
      tipo === 'salida'
        ? this.facturasVenta.refsPorIds(idsFactura)
        : this.facturasCompra
            .refsPorIds(idsFactura, entity)
            .then((m) => new Map([...m].map(([id, f]) => [id, f.ref]))),
    ]);
    const usuario = (id: number | null) => {
      const u = id === null ? undefined : usuarios.get(id);
      return u ? `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim() || u.login : '';
    };
    return { terceros, facturas, usuario };
  }

  private fila(
    f: RemisionFila,
    n: Awaited<ReturnType<RemisionesBodegaService['nombres']>>,
  ): RemisionListado {
    return {
      id: f.id,
      ref: f.ref,
      refTercero: f.refTercero,
      idTercero: f.idTercero,
      tercero: n.terceros.get(f.idTercero) ?? '',
      fecha: f.fecha,
      fechaLimite: f.fechaLimite,
      estado: ESTADOS_REMISION[f.fkStatut] ?? 'Desconocido',
      fkStatut: f.fkStatut,
      despachada: f.despachada,
      factura: f.idFactura === null ? '' : (n.facturas.get(f.idFactura) ?? ''),
      idFactura: f.idFactura,
      totalSinIva: dec(f.totalSinIva),
      iva: dec(f.iva),
      impoconsumo: dec(f.impoconsumo),
      total: dec(f.total),
      creadoPor: n.usuario(f.idAutor),
    };
  }

  /**
   * Remisiones del rango (por defecto, el mes en curso).
   * Corrige integros: el ERP clásico sumaba un día a todas las fechas del listado
   * en pantalla y mostraba la anulada como "Estado no seteado".
   */
  async listado(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    desde?: string,
    hasta?: string,
  ) {
    this.exigirVer(actor, tiene, tipo);
    const hoy = formatearFecha(this.reloj.ahora());
    const fin = hasta || hoy;
    const inicio = desde || `${fin.slice(0, 8)}01`;
    if (!FECHA.test(inicio) || !FECHA.test(fin)) {
      throw new BadRequestException({ error: 'Las fechas deben tener el formato AAAA-MM-DD.' });
    }
    if (inicio > fin)
      throw new BadRequestException({ error: 'La fecha inicial es posterior a la final.' });
    const filas = await this.repositorio.listado(
      tipo,
      actor.entity,
      inicio,
      fin,
      MAX_REMISIONES + 1,
    );
    const truncado = filas.length > MAX_REMISIONES;
    const visibles = filas.slice(0, MAX_REMISIONES);
    const n = await this.nombres(tipo, actor.entity, visibles);
    const remisiones = visibles.map((f) => this.fila(f, n));
    const suma = (campo: 'totalSinIva' | 'iva' | 'impoconsumo' | 'total') =>
      remisiones.reduce((s, r) => s.sumar(Decimal.desdeTexto(r[campo])), Decimal.CERO).toString();
    return {
      desde: inicio,
      hasta: fin,
      truncado,
      puedeExportar: this.puede(actor, tiene, `export_remisiones_${tipo}`),
      puedeCrear: this.puede(actor, tiene, `create_remisiones_${tipo}`),
      totales: {
        cantidad: remisiones.length,
        totalSinIva: suma('totalSinIva'),
        iva: suma('iva'),
        impoconsumo: suma('impoconsumo'),
        total: suma('total'),
      },
      remisiones,
    };
  }

  async ficha(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    id: number,
  ): Promise<FichaRemision> {
    this.exigirVer(actor, tiene, tipo);
    const cabecera = await this.repositorio.cabecera(tipo, actor.entity, id);
    if (!cabecera) throw new NotFoundException({ error: 'La remisión no existe.' });
    const [n, lineas] = await Promise.all([
      this.nombres(tipo, actor.entity, [cabecera]),
      this.repositorio.lineas(tipo, id),
    ]);
    return {
      ...this.fila(cabecera, n),
      creada: cabecera.creada,
      modificada: cabecera.modificada,
      validada: cabecera.validada,
      validadaPor: n.usuario(cabecera.idValidador),
      notaPublica: cabecera.notaPublica,
      notaPrivada: cabecera.notaPrivada,
      idCondicion: cabecera.idCondicion,
      idModo: cabecera.idModo,
      lineas: await this.lineasConNombres(lineas),
      puedeCambiar: this.puede(actor, tiene, `create_remisiones_${tipo}`),
    };
  }

  private async lineasConNombres(lineas: LineaRemisionFila[]): Promise<LineaRemision[]> {
    const lotesDe = lineas.map((l) => leerLotes(l.lotes));
    const idsProducto = [...new Set(lineas.map((l) => l.idProducto).filter((i) => i !== null))];
    const idsLote = [...new Set(lotesDe.flat().map((l) => l.id))];
    const [productos, lotes] = await Promise.all([
      this.productos.basicosPorIds(idsProducto),
      this.stock.lotesPorIds(idsLote),
    ]);
    return lineas.map((l, i) => {
      const p = l.idProducto === null ? undefined : productos.get(l.idProducto);
      return {
        id: l.id,
        idProducto: l.idProducto,
        ref: p?.ref ?? '',
        producto: p?.etiqueta ?? l.etiqueta,
        descripcion: l.descripcion,
        cantidad: dec(l.cantidad),
        precio: dec(l.precio),
        descuento: dec(l.descuento),
        iva: dec(l.iva),
        totalSinIva: dec(l.totalSinIva),
        total: dec(l.total),
        esServicio: l.esServicio,
        refProveedor: l.refExterna,
        lotes: lotesDe[i].map((x) => ({
          idLote: x.id,
          lote: lotes.get(x.id) ?? `#${x.id}`,
          cantidad: x.cantidad,
        })),
      };
    });
  }
}

/** detalle_lotes: JSON [{loteId, cantidad}]; lo que no se entienda se ignora. */
export function leerLotes(json: string): Array<{ id: number; cantidad: string }> {
  if (!json) return [];
  try {
    const datos: unknown = JSON.parse(json);
    if (!Array.isArray(datos)) return [];
    return datos.flatMap((d: unknown) => {
      const o = d as { loteId?: unknown; cantidad?: unknown };
      const id = Number(o?.loteId);
      if (!Number.isInteger(id) || id <= 0) return [];
      const cantidad =
        typeof o.cantidad === 'number' || typeof o.cantidad === 'string' ? String(o.cantidad) : '0';
      return [{ id, cantidad: /^-?\d+(\.\d+)?$/.test(cantidad) ? dec(cantidad) : '0' }];
    });
  } catch {
    return [];
  }
}
