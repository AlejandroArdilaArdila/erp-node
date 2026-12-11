import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import { z } from 'zod';
import {
  CAMPOS_PRODUCTO_TIENDA,
  type ProductoTiendaFila,
  ProductosTiendaRepositorio,
  type ResumenColaTienda,
} from './productos-tienda.repositorio.js';

/** Productos por acción (la grilla ofrece hasta 500 por página). */
export const MAX_PRODUCTOS_ACCION = 500;

const CONSTANTES = [
  'INTEGROSECOMMERCE_HABILITADO',
  'INTEGROSECOMMERCE_PAUSADO',
  'INTEGROSECOMMERCE_URL',
  'INTEGROSECOMMERCE_API_KEY',
  'INTEGROSECOMMERCE_CAMPOS',
  'INTEGROSECOMMERCE_ULTIMA_EJECUCION',
];

export interface UltimaEjecucionTienda {
  /** Fecha local 'Y-m-d H:i:s'. */
  fecha: string;
  total: number;
  creados: number;
  actualizados: number;
  retirados: number;
  errores: number;
}

export interface EstadoTienda extends ResumenColaTienda {
  /** Sincronización: activa, en pausa o deshabilitada (integrosecommerce_activo()). */
  sincronizacion: 'activa' | 'pausa' | 'deshabilitada';
  /** Campos que se envían (INTEGROSECOMMERCE_CAMPOS): la columna Stock solo si está "stock". */
  campos: string[];
  /** Dirección pública de la tienda (sin /api/integracion/v1), para buscar un producto. */
  sitio: string | null;
  ultimaEjecucion: UltimaEjecucionTienda | null;
}

const IDS = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(MAX_PRODUCTOS_ACCION),
});
const EXCLUIR = IDS.extend({ excluir: z.boolean() });
/** "Enviar ahora" espera la respuesta de la tienda: hasta 200 productos por vez. */
export const MAX_PRODUCTOS_ENVIO = 200;
const ENVIAR = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(MAX_PRODUCTOS_ENVIO),
  forzar: z.boolean().default(false),
});

function leer<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) throw new BadRequestException({ error: 'Seleccione los productos.' });
  return r.data;
}

const dosDigitos = (x: number) => String(x).padStart(2, '0');
/** Fecha local 'Y-m-d H:i:s' de un timestamp en segundos (dol_now() del PHP). */
function fechaLocal(segundos: number): string {
  const d = new Date(segundos * 1000);
  return `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())} ${dosDigitos(d.getHours())}:${dosDigitos(d.getMinutes())}:${dosDigitos(d.getSeconds())}`;
}

/** INTEGROSECOMMERCE_ULTIMA_EJECUCION (JSON que guarda saveLastRun del PHP). */
export function ultimaEjecucion(valor: string | undefined): UltimaEjecucionTienda | null {
  if (!valor) return null;
  try {
    const v = JSON.parse(valor) as Record<string, unknown>;
    const fecha = Number(v.fecha);
    if (!Number.isFinite(fecha) || fecha <= 0) return null;
    const num = (k: string) => Math.trunc(Number(v[k] ?? 0)) || 0;
    return {
      fecha: fechaLocal(fecha),
      total: num('total'),
      creados: num('creados'),
      actualizados: num('actualizados'),
      retirados: num('retirados'),
      errores: num('errores'),
    };
  } catch {
    return null;
  }
}

/** Dirección pública de la tienda a partir de INTEGROSECOMMERCE_URL (EcommerceClient::normalizeUrl). */
export function sitioTienda(url: string | undefined): string | null {
  const u = (url ?? '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/integracion\/v1$/, '');
  return /^https?:\/\//i.test(u) ? u : null;
}

/** Estado de la sincronización como integrosecommerce_activo() y el aviso de productos.php. */
export function estadoSincronizacion(c: Map<string, string>): EstadoTienda['sincronizacion'] {
  const entero = (k: string) => Number.parseInt(c.get(k) ?? '0', 10) || 0;
  const activo =
    entero('INTEGROSECOMMERCE_HABILITADO') !== 0 &&
    entero('INTEGROSECOMMERCE_PAUSADO') === 0 &&
    (c.get('INTEGROSECOMMERCE_URL') ?? '') !== '' &&
    (c.get('INTEGROSECOMMERCE_API_KEY') ?? '') !== '';
  if (activo) return 'activa';
  return entero('INTEGROSECOMMERCE_PAUSADO') !== 0 ? 'pausa' : 'deshabilitada';
}

/**
 * "Productos a sincronizar" de la tienda en línea (reemplaza custom/integrosecommerce/productos.php
 * salvo el envío): estado de la cola, marcar pendientes, encolar todos y excluir / incluir de la
 * sincronización automática. Enviar ya a la tienda (sincronizar, reenviar imágenes) sigue en el
 * ERP actual; los pendientes los envía su tarea programada.
 */
@Injectable()
export class ProductosTiendaService {
  constructor(
    private readonly repositorio: ProductosTiendaRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ProductoTiendaFila[]; total: number }> {
    return this.repositorio.consultar(entity, validarConsulta(CAMPOS_PRODUCTO_TIENDA, entrada));
  }

  async estado(): Promise<EstadoTienda> {
    const [c, resumen] = await Promise.all([
      this.repositorio.constantes(CONSTANTES),
      this.repositorio.resumen(),
    ]);
    return {
      ...resumen,
      sincronizacion: estadoSincronizacion(c),
      campos: (c.get('INTEGROSECOMMERCE_CAMPOS') ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter((x) => x !== ''),
      sitio: sitioTienda(c.get('INTEGROSECOMMERCE_URL')),
      ultimaEjecucion: ultimaEjecucion(c.get('INTEGROSECOMMERCE_ULTIMA_EJECUCION')),
    };
  }

  private async validarIds(entity: number, ids: number[]): Promise<number[]> {
    const unicos = [...new Set(ids)].sort((a, b) => a - b);
    if ((await this.repositorio.existentes(entity, unicos)) !== unicos.length) {
      throw new NotFoundException({ error: 'Alguno de los productos no existe.' });
    }
    return unicos;
  }

  /** "Marcar como pendientes": datos, precio, imágenes y stock. */
  async marcarPendientes(entity: number, entrada: unknown): Promise<{ productos: number }> {
    const ids = await this.validarIds(entity, leer(IDS, entrada).ids);
    await this.transacciones.ejecutar((tx) => this.repositorio.marcarPendientes(tx, entity, ids));
    return { productos: ids.length };
  }

  /** "Encolar todos los de E-Commerce": primera sincronización o reenvío completo. */
  async encolarTodos(entity: number): Promise<{ productos: number }> {
    const productos = await this.transacciones.ejecutar((tx) =>
      this.repositorio.marcarTodos(tx, entity),
    );
    return { productos };
  }

  /** Excluir de la sincronización automática, o incluir de nuevo. */
  async excluir(entity: number, entrada: unknown): Promise<{ productos: number }> {
    const e = leer(EXCLUIR, entrada);
    const ids = await this.validarIds(entity, e.ids);
    await this.transacciones.ejecutar((tx) => this.repositorio.excluir(tx, entity, ids, e.excluir));
    return { productos: ids.length };
  }

  /** Productos elegidos para "Enviar ahora" (existen en la entidad). */
  async paraEnviar(entity: number, entrada: unknown): Promise<{ ids: number[]; forzar: boolean }> {
    const e = leer(ENVIAR, entrada);
    return { ids: await this.validarIds(entity, e.ids), forzar: e.forzar };
  }
}
