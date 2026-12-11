import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { AppConfig } from '@erp/shared';
import { ClienteTienda, errorTienda, type RespuestaEnvioTienda } from './cliente-tienda.js';
import {
  EnvioClientesTiendaService,
  type ResumenClientesEnviados,
  type ResumenPromocionesEnviadas,
} from './envio-clientes-tienda.service.js';
import {
  armarProducto,
  carpetaReferencia,
  CONSTANTES_ENVIO_TIENDA,
  type ConfigEnvioTienda,
  configEnvio,
  type ContextoEnvio,
  externalIdProducto,
  huellaImagenes,
  type ImagenProducto,
  LOTE_BYTES,
  LOTE_MAX,
  MAX_BYTES_IMAGEN,
  type ProductoEnvio,
} from './envio-tienda.js';
import { EnvioTiendaRepositorio } from './envio-tienda.repositorio.js';
import { ProductosTiendaRepositorio } from './productos-tienda.repositorio.js';
import { TiendaConfigService } from './tienda-config.service.js';

const md5 = (b: string | Buffer) => createHash('md5').update(b).digest('hex');
const IMAGEN = /\.(jpe?g|png|gif|webp|avif)$/i;

/** Resumen de un envío de productos (lo que muestran la pantalla y la última ejecución). */
export interface ResumenEnvioTienda {
  total: number;
  creados: number;
  actualizados: number;
  retirados: number;
  omitidos: number;
  errores: number;
  /** "REF: creado", "REF: error…" por producto. */
  detalle: string[];
  /** Error general (tienda sin configurar, sin conexión…). */
  error: string | null;
  /** Solo al enviar los pendientes: clientes y promociones de la misma pasada. */
  clientes?: ResumenClientesEnviados;
  promociones?: ResumenPromocionesEnviadas | null;
}

const vacio = (): ResumenEnvioTienda => ({
  total: 0,
  creados: 0,
  actualizados: 0,
  retirados: 0,
  omitidos: 0,
  errores: 0,
  detalle: [],
  error: null,
});

interface Conexion {
  url: string;
  clave: string;
}

interface ElementoLote {
  id: number;
  ref: string;
  datos: Record<string, unknown>;
  imagenes: ImagenProducto[] | null;
  huella: string | null;
  retirar: boolean;
}

/**
 * Motor de envío de productos a la tienda en línea (EcommerceSync::syncProducts y syncPending del
 * módulo integrosecommerce). Arma cada producto con sus datos, precio, stock, categoría e imágenes,
 * lo envía por lotes a POST /productos/lote y guarda el resultado en la cola.
 *
 * Nada se envía dentro de una transacción: cada producto se guarda aparte después de la
 * respuesta, y la tarea retoma lo que quede pendiente.
 */
@Injectable()
export class EnvioTiendaService {
  private readonly logger = new Logger('EnvioTienda');

  constructor(
    private readonly repositorio: EnvioTiendaRepositorio,
    private readonly productos: ProductosTiendaRepositorio,
    private readonly config: TiendaConfigService,
    private readonly cliente: ClienteTienda,
    private readonly app: AppConfig,
    private readonly transacciones: TransaccionesLegado,
    private readonly clientesEnvio: EnvioClientesTiendaService,
  ) {}

  /** Configuración del envío y la conexión guardada. */
  async preparar(): Promise<{ cfg: ConfigEnvioTienda; conexion: Conexion }> {
    const [c, conexion] = await Promise.all([
      this.productos.constantes([...CONSTANTES_ENVIO_TIENDA]),
      this.config.conexionGuardada(),
    ]);
    return { cfg: configEnvio(c), conexion };
  }

  /**
   * Envía los productos, clientes y promociones pendientes (syncPending) durante `maxSegundos` como mucho y
   * guarda el resumen de la última ejecución.
   */
  async enviarPendientes(entity: number, maxSegundos = 240): Promise<ResumenEnvioTienda> {
    const inicio = Date.now();
    const { cfg, conexion } = await this.preparar();
    const total = vacio();
    if (conexion.url === '') {
      total.error = 'La tienda no está configurada (URL o clave de API).';
      return total;
    }
    const conciliados = await this.repositorio.conciliar(entity);
    if (conciliados > 0) {
      this.logger.log(
        `Conciliación de E-Commerce/En venta: ${conciliados} producto(s) pendientes.`,
      );
      // Las marcas tienen precisión de segundos: se espera al siguiente para que el envío las
      // limpie (las del mismo segundo de la carga se dejan pendientes por si llegaron después).
      await new Promise((ok) => setTimeout(ok, 1100));
    }
    const vistos: number[] = [];
    while (Date.now() - inicio < maxSegundos * 1000) {
      const ids = await this.repositorio.pendientes(200, vistos);
      if (ids.length === 0) break;
      vistos.push(...ids);
      const r = await this.enviar(ids, cfg, conexion);
      sumar(total, r);
      if (r.error) break;
    }
    // Después de los productos, los clientes y las promociones (syncPending del ERP clásico).
    const restante = maxSegundos - (Date.now() - inicio) / 1000;
    total.clientes = await this.clientesEnvio.enviarPendientes(
      conexion,
      cfg.contactoDocTercero,
      Math.max(30, restante),
    );
    total.promociones = cfg.promocionesManual
      ? null
      : await this.clientesEnvio.enviarCambiadas(conexion);
    const json = JSON.stringify({
      fecha: Math.floor(Date.now() / 1000),
      total: total.total,
      creados: total.creados,
      actualizados: total.actualizados,
      retirados: total.retirados,
      omitidos: total.omitidos,
      errores: total.errores,
      clientes: total.clientes,
    });
    await this.transacciones.ejecutar((tx) => this.repositorio.guardarUltimaEjecucion(tx, json));
    return total;
  }

  /** Envía ya los productos indicados ("Sincronizar" de la pantalla). */
  async enviarProductos(ids: number[], forzar = false): Promise<ResumenEnvioTienda> {
    const { cfg, conexion } = await this.preparar();
    if (conexion.url === '') {
      return {
        ...vacio(),
        errores: ids.length,
        error: 'La tienda no está configurada (URL o clave de API).',
      };
    }
    return this.enviar(ids, cfg, conexion, forzar);
  }

  /** syncProducts: en bloques de 200, cada uno en lotes de hasta 50 productos o 18 MB. */
  private async enviar(
    ids: number[],
    cfg: ConfigEnvioTienda,
    conexion: Conexion,
    forzar = false,
  ): Promise<ResumenEnvioTienda> {
    const suma = vacio();
    const unicos = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))];
    const [padres, mapa] = await Promise.all([this.repositorio.padres(), this.repositorio.mapa()]);
    const ctx: ContextoEnvio = { cfg, padres, mapa };
    for (let i = 0; i < unicos.length; i += 200) {
      const bloque = unicos.slice(i, i + 200);
      const cargado = await this.repositorio.ahoraUtc();
      const filas = await this.repositorio.productos(bloque, cfg.bodegas);
      let lote: ElementoLote[] = [];
      let bytes = 0;
      for (const id of bloque) {
        suma.total++;
        const p = filas.get(id);
        if (!p) {
          await this.borradoEnErp(id, cfg, conexion, suma);
          continue;
        }
        const imagenes = cfg.campos.has('imagenes') ? await this.imagenes(p, cfg) : [];
        const huella = huellaImagenes(
          imagenes.map((x) => x.md5),
          md5,
        );
        const a = armarProducto(p, imagenes, huella, ctx, forzar);
        if (a.omitir !== '') {
          await this.repositorio.guardarResultado(
            id,
            { accion: 'omitido', nota: a.omitir },
            cargado,
          );
          suma.omitidos++;
          suma.detalle.push(`${p.ref}: omitido (${a.omitir})`);
          continue;
        }
        if (a.error !== '' || !a.datos) {
          await this.fallo(id, p.ref, a.error, 'datos', cargado, suma);
          continue;
        }
        if (a.buscar) {
          const encontrado = await this.buscarEnTienda(p, cfg, conexion);
          if (encontrado === null) {
            await this.fallo(id, p.ref, this.ultimoError, 'red', cargado, suma);
            continue;
          }
          if (encontrado === 0) {
            if (a.buscar.sinImagen && cfg.exigirImagen && cfg.campos.has('imagenes')) {
              await this.fallo(
                id,
                p.ref,
                'No se crea en la tienda porque no tiene imagen.',
                'datos',
                cargado,
                suma,
              );
              continue;
            }
            if (a.buscar.sinCategoria) {
              if (cfg.categoriaDefecto === '') {
                await this.fallo(
                  id,
                  p.ref,
                  'Ninguna de sus categorías está asociada a una categoría de la tienda (Tienda en línea → Categorías de la tienda).',
                  'datos',
                  cargado,
                  suma,
                );
                continue;
              }
              a.datos.categoria = cfg.categoriaDefecto;
            }
          } else {
            await this.repositorio.fijarIdTienda(id, encontrado);
          }
        }
        if (lote.length > 0 && (lote.length >= LOTE_MAX || bytes + a.bytes > LOTE_BYTES)) {
          await this.enviarLote(lote, cfg, conexion, cargado, suma);
          lote = [];
          bytes = 0;
        }
        lote.push({
          id,
          ref: p.ref,
          datos: a.datos,
          imagenes: a.imagenes,
          huella: a.huella,
          retirar: a.retirar,
        });
        bytes += a.bytes;
      }
      if (lote.length > 0) await this.enviarLote(lote, cfg, conexion, cargado, suma);
    }
    return suma;
  }

  private ultimoError = '';

  private async fallo(
    id: number,
    ref: string,
    error: string,
    tipo: 'datos' | 'red',
    cargado: string,
    suma: ResumenEnvioTienda,
  ): Promise<void> {
    await this.repositorio.guardarResultado(
      id,
      { accion: 'error', error, tipoError: tipo },
      cargado,
    );
    suma.errores++;
    suma.detalle.push(`${ref}: ${error}`);
  }

  /** Borrado en el ERP: si estaba en la tienda se retira; si no, se quita de la cola. */
  private async borradoEnErp(
    id: number,
    cfg: ConfigEnvioTienda,
    conexion: Conexion,
    suma: ResumenEnvioTienda,
  ): Promise<void> {
    const c = await this.repositorio.control(id);
    if (c?.idTienda && c.ref !== '') {
      const r = await this.cliente.enviar(conexion.url, conexion.clave, 'POST', '/productos', {
        externalId: externalIdProducto(cfg.prefijo, id),
        sku: c.ref,
        activo: false,
      });
      // 422: no existía en la tienda, no hay nada que retirar.
      if (r.ok || r.status === 422) {
        await this.repositorio.borrarControl(id);
        suma.retirados++;
        suma.detalle.push(`${c.ref}: retirado (borrado en el ERP)`);
      } else {
        await this.repositorio.guardarResultado(
          id,
          {
            accion: 'error',
            error: `Producto borrado en el ERP; no se pudo retirar de la tienda: ${r.error}`,
            tipoError: r.red ? 'red' : 'datos',
          },
          '1970-01-01 00:00:00',
        );
        suma.errores++;
        suma.detalle.push(`${c.ref}: ${r.error}`);
      }
      return;
    }
    await this.repositorio.borrarControl(id);
    suma.omitidos++;
  }

  /** findStoreProduct: id en la tienda, 0 si no existe, null si hubo error. */
  private async buscarEnTienda(
    p: ProductoEnvio,
    cfg: ConfigEnvioTienda,
    conexion: Conexion,
  ): Promise<number | null> {
    const pruebas: Array<[string, string]> = [
      ['externalId', externalIdProducto(cfg.prefijo, p.id)],
      ['sku', p.ref],
    ];
    for (const [k, v] of pruebas) {
      const r = await this.cliente.enviar(
        conexion.url,
        conexion.clave,
        'GET',
        `/productos?${new URLSearchParams({ [k]: v }).toString()}`,
      );
      const producto = r.datos?.producto as { id?: unknown } | undefined;
      if (r.status === 200 && producto?.id) return Number(producto.id);
      if (r.status !== 404) {
        this.ultimoError = r.error;
        return null;
      }
    }
    return 0;
  }

  /** sendProductBatch: uno solo va a POST /productos; varios a /productos/lote. */
  private async enviarLote(
    lote: ElementoLote[],
    cfg: ConfigEnvioTienda,
    conexion: Conexion,
    cargado: string,
    suma: ResumenEnvioTienda,
  ): Promise<void> {
    const cuerpos: Array<Record<string, unknown>> = [];
    for (const x of lote) cuerpos.push(await this.conImagenes(x));
    let resultados: Array<Record<string, unknown> | undefined>;
    if (lote.length === 1) {
      const r = await this.cliente.enviar(
        conexion.url,
        conexion.clave,
        'POST',
        '/productos',
        cuerpos[0],
      );
      resultados = [{ ...(r.datos ?? {}), ok: r.ok, error: r.error, status: r.status, red: r.red }];
    } else {
      const r = await this.cliente.enviar(conexion.url, conexion.clave, 'POST', '/productos/lote', {
        items: cuerpos,
      });
      resultados = [];
      const lista = r.datos?.resultados;
      if (Array.isArray(lista)) {
        for (const x of lista as Array<Record<string, unknown>>) {
          const status = Number(x.status ?? 0);
          const fila: Record<string, unknown> = { ...x, red: status >= 500 || status === 429 };
          if (!x.ok) {
            fila.error = errorDeResultado(x);
          }
          resultados[Number(x.indice ?? -1)] = fila;
        }
      } else if (r.status === 413) {
        // Muy grande: uno por uno.
        for (const x of lote) await this.enviarLote([x], cfg, conexion, cargado, suma);
        return;
      } else {
        resultados = lote.map(() => ({ ok: false, error: r.error, red: r.red, status: r.status }));
      }
    }
    for (const [i, x] of lote.entries()) {
      const r = resultados[i] ?? {
        ok: false,
        error: 'Sin respuesta para este producto.',
        red: true,
      };
      if (r.ok) {
        const accion = x.retirar
          ? 'retirado'
          : typeof r.accion === 'string'
            ? r.accion
            : 'actualizado';
        const producto = r.producto as { id?: unknown } | undefined;
        await this.repositorio.guardarResultado(
          x.id,
          {
            accion,
            idTienda: producto?.id ? Number(producto.id) : null,
            huella: x.retirar ? null : x.huella,
            externalId: externalIdProducto(cfg.prefijo, x.id),
          },
          cargado,
        );
        if (accion === 'creado') suma.creados++;
        else if (accion === 'retirado') suma.retirados++;
        else suma.actualizados++;
        suma.detalle.push(`${x.ref}: ${accion}`);
      } else {
        const error = typeof r.error === 'string' ? r.error : 'Error';
        await this.fallo(x.id, x.ref, error, r.red ? 'red' : 'datos', cargado, suma);
      }
    }
  }

  /** El JSON del producto con sus imágenes en base64 (se leen justo antes de enviar). */
  private async conImagenes(x: ElementoLote): Promise<Record<string, unknown>> {
    if (x.imagenes === null) return x.datos;
    const lista: Array<{ base64: string; nombreArchivo: string }> = [];
    for (const img of x.imagenes) {
      const datos = await readFile(img.ruta).catch(() => null);
      if (datos) lista.push({ base64: datos.toString('base64'), nombreArchivo: img.nombre });
    }
    // Sin poder leer ninguna, no se manda la lista (no se borran las de la tienda).
    if (x.imagenes.length > 0 && lista.length === 0) return x.datos;
    return { ...x.datos, imagenes: lista };
  }

  /**
   * productImages: las imágenes de documents/produit/<ref>, en el orden de la ficha (posición en
   * ecm_files, luego por nombre), sin miniaturas, hasta INTEGROSECOMMERCE_MAX_IMAGENES y de 15 MB
   * como mucho cada una.
   */
  private async imagenes(p: ProductoEnvio, cfg: ConfigEnvioTienda): Promise<ImagenProducto[]> {
    const raiz = this.app.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
    if (raiz === '') return [];
    const sub = carpetaReferencia(p.ref);
    if (sub === '' || sub === '.' || sub.includes('/')) return [];
    const carpeta = join(raiz, 'produit', sub);
    const nombres = await readdir(carpeta).catch(() => null);
    if (!nombres) return [];
    const archivos: Array<{ nombre: string; bytes: number }> = [];
    for (const nombre of nombres) {
      if (!IMAGEN.test(nombre)) continue;
      const info = await stat(join(carpeta, nombre)).catch(() => null);
      if (info?.isFile()) archivos.push({ nombre, bytes: info.size });
    }
    if (archivos.length === 0) return [];
    const pos = await this.repositorio.posiciones(`produit/${sub}`);
    archivos.sort((a, b) => {
      const pa = pos.get(a.nombre) ?? 9999;
      const pb = pos.get(b.nombre) ?? 9999;
      return pa === pb ? (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0) : pa - pb;
    });
    const out: ImagenProducto[] = [];
    for (const a of archivos.slice(0, cfg.maxImagenes)) {
      if (a.bytes > MAX_BYTES_IMAGEN) continue;
      const ruta = join(carpeta, a.nombre);
      const datos = await readFile(ruta).catch(() => null);
      if (!datos) continue;
      out.push({ ruta, nombre: a.nombre, bytes: a.bytes, md5: md5(datos) });
    }
    return out;
  }
}

/** Error de un producto del lote, con sus campos y su código (formatError). */
function errorDeResultado(x: Record<string, unknown>): string {
  const campos =
    x.campos && typeof x.campos === 'object' && !Array.isArray(x.campos)
      ? (x.campos as Record<string, unknown>)
      : {};
  return errorTienda(
    typeof x.error === 'string' ? x.error : 'Error',
    campos,
    Number(x.status ?? 0),
  );
}

function sumar(a: ResumenEnvioTienda, b: ResumenEnvioTienda): void {
  a.total += b.total;
  a.creados += b.creados;
  a.actualizados += b.actualizados;
  a.retirados += b.retirados;
  a.omitidos += b.omitidos;
  a.errores += b.errores;
  a.detalle.push(...b.detalle);
  if (b.error) a.error = b.error;
}

export type { RespuestaEnvioTienda };
