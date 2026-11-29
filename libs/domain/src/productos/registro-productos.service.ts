import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import {
  formatearFechaHora,
  phpEntero,
  phpEnteroDeEntrada,
  phpEsNumerico,
  phpRound,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { ConstantesService } from '@erp/domain/configuracion';
import { CatalogoPosRepositorio } from './catalogo-pos.repositorio.js';
import { CatalogoPosService, listaCodigos } from './catalogo-pos.service.js';
import { flotante } from './promociones.service.js';
import {
  type DatosProducto,
  type PrecioProducto,
  RegistroProductosRepositorio,
} from './registro-productos.repositorio.js';

/** Plantilla contable por tasa de IVA (PLANTILLA_CONTABLE_POR_IVA de apipos). */
const PLANTILLA_POR_IVA: Record<number, number> = { 0: 17, 5: 16, 19: 15 };

/**
 * Candado de las altas y ediciones de productos: la ref y los códigos de
 * barras se validan y se guardan sin que otra alta se cruce.
 */
const CANDADO_CATALOGO = 'productos-alta-edicion';

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

interface CorreccionStock {
  almacen: number;
  anterior: number;
  nuevo: number;
  diferencia: number;
  movimiento: number | null;
}

/** Contabiliza el movimiento de stock en el ERP (POST a su API con la misma DOLAPIKEY). */
export type ContabilizarMovimiento = (
  idMovimiento: number,
  observacion: string,
) => Promise<unknown>;

const PENDIENTE = {
  activo: true,
  contabilizados: 0,
  pendientes: 1,
  alerta:
    'El movimiento quedó pendiente de contabilizar: no se pudo conectar con el ERP. Puede contabilizarlo desde Movimientos.',
};

/** Alta y edición de productos desde el POS (ProductosService::guardarProducto de apipos). */
@Injectable()
export class RegistroProductosService {
  private readonly logger = new Logger(RegistroProductosService.name);

  constructor(
    private readonly repositorio: RegistroProductosRepositorio,
    private readonly catalogoRepositorio: CatalogoPosRepositorio,
    private readonly catalogo: CatalogoPosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Portado de ProductosService::guardarProducto (apipos): con `idProducto`
   * edita, sin él crea. Con `stock` deja la existencia de la bodega en ese
   * valor con un movimiento de corrección, que después del commit se manda a
   * contabilizar al ERP.
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - las altas y ediciones se serializan con un candado y la ref y los
   *   códigos se vuelven a validar adentro: dos altas simultáneas con la misma
   *   ref ya no terminan en un 500 por el índice único (ni con dos productos
   *   con el mismo código de barras);
   * - se bloquea primero el producto y después sus existencias (apipos
   *   bloqueaba la bodega y luego el producto: deadlock posible);
   * - la existencia se suma con un UPDATE atómico (`reel = reel + x`).
   */
  async guardar(
    entrada: Record<string, unknown>,
    idUsuario: number,
    contabilizar: ContabilizarMovimiento,
  ): Promise<Record<string, unknown>> {
    const ref = phpTrim(phpString(entrada.ref));
    if (ref === '') throw abortar('La referencia del producto es obligatoria.');
    const idProducto = phpEnteroDeEntrada(entrada.idProducto ?? 0);
    const edita = idProducto > 0;
    const etiqueta = phpTrim(phpString(entrada.etiqueta));
    if (etiqueta === '') throw abortar('La etiqueta del producto es obligatoria.');
    const falta = (v: unknown) => v === undefined || v === null || v === '';
    if (falta(entrada.estadoVenta)) throw abortar('El estado de venta es obligatorio.');
    if (falta(entrada.estadoCompra)) throw abortar('El estado de compra es obligatorio.');
    if (falta(entrada.precioConIva))
      throw abortar('El precio del producto con IVA es obligatorio.');
    if (falta(entrada.iva)) throw abortar('La tasa del IVA es obligatoria.');

    const codigos = listaCodigos(entrada.codigoBarras);
    const errorUnico = await this.catalogo.productoUnico(ref, codigos, edita ? idProducto : 0);
    if (errorUnico !== '') throw abortar(errorUnico);

    const stockTexto = phpTrim(phpString(entrada.stock));
    const conStock = stockTexto !== '';
    if (conStock && (!phpEsNumerico(stockTexto) || flotante(stockTexto) < 0)) {
      throw abortar('El stock ingresado no es numérico o es negativo, por favor valídelo.');
    }
    const almacen = conStock ? await this.almacenStock(idUsuario, entrada.almacen ?? 0) : 0;
    if (conStock && almacen <= 0) {
      throw abortar(
        'No se encontró la bodega para el stock: envíe "almacen" o asigne una bodega a la terminal.',
      );
    }
    const costo = flotante(entrada.costo ?? 0);

    const iva = flotante(entrada.iva);
    const precioConIva = flotante(entrada.precioConIva);
    const conMinimo = !falta(entrada.precioMin);
    const precios: PrecioProducto = {
      nivel: 0,
      precio: Math.trunc(phpRound(precioConIva / (1 + iva / 100))),
      precioConIva: Math.trunc(phpRound(precioConIva)),
      precioMinimo: conMinimo
        ? Math.trunc(phpRound(flotante(entrada.precioMin) / (1 + iva / 100)))
        : 0,
      precioMinimoConIva: conMinimo ? Math.trunc(phpRound(flotante(entrada.precioMin))) : 0,
      iva,
    };
    const plantilla = PLANTILLA_POR_IVA[Math.trunc(iva)] ?? null;
    const constantes = await this.constantes.valores([
      'PRODUIT_MULTIPRICES',
      'EDITAR_PRECIOS',
      'CREAR_PRODUCTOS',
    ]);
    // `(valor ?? null) == 1` de PHP 8: solo un texto numérico igual a 1.
    const activa = (n: string) => {
      const v = constantes.get(n);
      return v !== undefined && phpEsNumerico(v) && Number(v) === 1;
    };
    precios.nivel = activa('PRODUIT_MULTIPRICES') ? 1 : 0;
    const datos: DatosProducto = {
      ref,
      etiqueta,
      descripcion: entrada.descripcion ?? '',
      precio: precios.precio,
      precioConIva: edita ? precioConIva : precios.precioConIva,
      iva,
      estadoVenta: entrada.estadoVenta,
      estadoCompra: entrada.estadoCompra,
    };
    const ahora = () => formatearFechaHora(this.reloj.ahora());
    const corregir = (tx: LegacyTx, id: number) =>
      conStock
        ? this.corregirStock(tx, idUsuario, almacen, id, flotante(stockTexto), costo, ahora())
        : Promise.resolve(null);

    if (edita) {
      const resultado = await this.transacciones.ejecutarConBloqueo(
        CANDADO_CATALOGO,
        async (tx) => {
          const producto = await this.repositorio.productoParaActualizar(tx, idProducto);
          if (!producto) {
            throw abortar(
              `El ID [${idProducto}] No está asociado a ningun producto, validelo e intente nuevamente.`,
            );
          }
          if (
            precioConIva !== Math.trunc(flotante(producto.price_ttc)) &&
            !activa('EDITAR_PRECIOS')
          ) {
            throw abortar('Esta terminal no tiene permisos para editar el precio del producto.');
          }
          await this.revalidar(ref, codigos, idProducto);
          await this.repositorio.actualizar(tx, idProducto, datos);
          if (codigos.length > 0)
            await this.repositorio.reemplazarCodigos(tx, idProducto, codigos, true, ahora());
          await this.repositorio.publicar(tx, idProducto, plantilla);
          await this.repositorio.registrarPrecio(tx, idProducto, precios, ahora());
          await this.repositorio.fijarPrecios(tx, idProducto, precios);
          return corregir(tx, idProducto);
        },
      );
      return {
        status: 1,
        msg: 'Producto editado correctamente',
        ...(await this.respuestaStock(resultado, ref, contabilizar)),
      };
    }

    if (!activa('CREAR_PRODUCTOS'))
      throw abortar('Esta terminal no tiene permisos para crear productos.');
    const [idNuevo, resultado] = await this.transacciones.ejecutarConBloqueo(
      CANDADO_CATALOGO,
      async (tx) => {
        await this.revalidar(ref, codigos, 0);
        const id = await this.repositorio.crear(tx, datos);
        await this.repositorio.crearExtrafields(tx, id, plantilla);
        await this.repositorio.reemplazarCodigos(tx, id, codigos, false, ahora());
        await this.repositorio.registrarPrecio(tx, id, precios, ahora());
        return [id, await corregir(tx, id)] as const;
      },
    );
    return {
      status: 1,
      msg: 'Producto agregado correctamente',
      idProduct: idNuevo,
      ...(await this.respuestaStock(resultado, ref, contabilizar)),
    };
  }

  /** La ref y los códigos, otra vez, ya con el candado tomado. */
  private async revalidar(ref: string, codigos: string[], excluir: number): Promise<void> {
    const error = await this.catalogo.productoUnico(ref, codigos, excluir);
    if (error !== '') throw abortar(error);
  }

  /** Bodega del stock: la enviada en "almacen" si existe; si no, la de la terminal del usuario. */
  private async almacenStock(idUsuario: number, almacen: unknown): Promise<number> {
    const id = phpEnteroDeEntrada(almacen);
    if (id > 0 && (await this.repositorio.almacenExiste(id))) return id;
    return this.catalogoRepositorio.almacenDeUsuario(idUsuario);
  }

  /**
   * CorreccionStockService::corregirA + movimiento (apipos): deja la existencia
   * de la bodega en `nuevo` con un movimiento por la diferencia (Product::correct_stock).
   */
  private async corregirStock(
    tx: LegacyTx,
    idUsuario: number,
    idAlmacen: number,
    idProducto: number,
    nuevo: number,
    costoEnviado: number,
    ahora: string,
  ): Promise<CorreccionStock> {
    const producto = await this.repositorio.productoParaActualizar(tx, idProducto);
    if (!producto) throw abortar('Producto no encontrado para corregir el stock.');
    if (phpEntero(producto.tobatch) > 0) {
      throw abortar('El producto maneja lotes: corrija el stock desde el ERP indicando el lote.');
    }
    const existencias = await this.repositorio.stockParaActualizar(tx, idProducto);
    const fila = existencias.find((e) => phpEntero(e.fk_entrepot) === idAlmacen);
    const anterior = flotante(fila?.reel ?? 0);
    const diferencia = phpRound(nuevo - anterior, 6);
    const salida: CorreccionStock = {
      almacen: idAlmacen,
      anterior,
      nuevo,
      diferencia,
      movimiento: null,
    };
    if (diferencia === 0) return salida;

    const pmp = flotante(producto.pmp);
    const costo = costoEnviado > 0 ? costoEnviado : pmp > 0 ? pmp : flotante(producto.cost_price);
    const sentido = diferencia > 0 ? 0 : 1;
    const movimiento = await this.repositorio.insertarMovimiento(tx, {
      fecha: ahora,
      idProducto,
      idAlmacen,
      cantidad: diferencia,
      sentido,
      idUsuario,
      etiqueta: 'Corrección de stock desde el POS',
      codigo: `POS-${ahora.replace(/[- :]/g, '')}`,
      precio: costo,
    });
    // PMP solo se recalcula en entradas con precio > 0 (igual que Dolibarr).
    const cantidadAnterior = existencias.reduce((s, e) => s + flotante(e.reel), 0);
    let nuevoPmp = pmp;
    if (sentido === 0 && costo > 0) {
      const base = cantidadAnterior >= 0 ? cantidadAnterior : 0;
      nuevoPmp =
        pmp > 0 && base + diferencia !== 0
          ? (base * pmp + diferencia * costo) / (base + diferencia)
          : costo;
    }
    if (fila) await this.repositorio.sumarStock(tx, phpEntero(fila.rowid), diferencia);
    else await this.repositorio.crearStock(tx, idProducto, idAlmacen, diferencia);
    await this.repositorio.cerrarMovimiento(tx, idProducto, idAlmacen, nuevoPmp, movimiento);
    return { ...salida, movimiento };
  }

  /** Bloque "stock" + "contabilizacion" de la respuesta (después del commit). */
  private async respuestaStock(
    stock: CorreccionStock | null,
    ref: string,
    contabilizar: ContabilizarMovimiento,
  ): Promise<Record<string, unknown>> {
    if (stock === null) return {};
    let contabilizacion: unknown = null;
    if (stock.movimiento) {
      try {
        contabilizacion = await contabilizar(
          stock.movimiento,
          `Corrección de stock desde el POS ${ref}`,
        );
      } catch (error) {
        this.logger.warn(
          `Contabilización de corrección de stock POS: ${error instanceof Error ? error.message : 'error'}`,
        );
        contabilizacion = PENDIENTE;
      }
    }
    return { stock, contabilizacion };
  }
}

/**
 * contabilizar() de CorreccionStockService (apipos): POST a
 * `<base>/api/api.php/integrospos/products/contabilizarMovimientoPos` con la
 * DOLAPIKEY del usuario. Si no responde un JSON con 2xx, el movimiento queda
 * pendiente (nunca falla: el producto y el stock ya se guardaron).
 */
export function contabilizadorHttp(
  base: string,
  apiKey: string,
  logger: Logger,
): ContabilizarMovimiento {
  return async (idMovimiento, observacion) => {
    try {
      const res = await fetch(
        `${base.replace(/\/+$/, '')}/api/api.php/integrospos/products/contabilizarMovimientoPos`,
        {
          method: 'POST',
          headers: {
            DOLAPIKEY: apiKey,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ idMovimiento, observacion }),
          signal: AbortSignal.timeout(60_000),
        },
      );
      const cuerpo = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(cuerpo);
      } catch {
        json = null;
      }
      if (res.ok && json !== null && typeof json === 'object') return json;
      logger.warn(`Contabilización de corrección de stock POS: HTTP ${res.status}`);
    } catch (error) {
      logger.warn(
        `Contabilización de corrección de stock POS: ${error instanceof Error ? error.message : 'error'}`,
      );
    }
    return PENDIENTE;
  };
}
