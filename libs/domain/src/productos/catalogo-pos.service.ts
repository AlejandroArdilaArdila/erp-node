import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  laravelFilled,
  phpEntero,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  phpHtmlEntityDecode,
  phpNumberFormat,
  phpRound,
  phpString,
  phpStrtolower,
  phpTrim,
  phpUcfirst,
} from '@erp/shared';
import { ConstantesService } from '@erp/domain/configuracion';
import { CatalogoPosRepositorio } from './catalogo-pos.repositorio.js';
import { PromocionesRepositorio } from './promociones.repositorio.js';
import {
  descuentoParaPos,
  flotante,
  precioConPromocion,
  type Promocion,
  PromocionesService,
} from './promociones.service.js';

type Fila = Record<string, unknown>;
type Json = Record<string, unknown>;

const TIPOS_IMPUESTO_EXTRA: Record<number, string> = {
  1: 'IBUA',
  2: 'ICL',
  3: 'ADV',
  4: 'ICUI',
  5: 'Al Consumo',
  6: 'Otros',
};

/** `(bool) $valor` de PHP. */
const booleano = (v: unknown) => !phpEsFalso(v);
/** `(string) $valor` de PHP para un valor de la base o de json_decode. */
const texto = (v: unknown) => phpString(v);
/** json_decode($json, true) ?? []. */
function decodificar(json: unknown): unknown {
  if (typeof json !== 'string') return [];
  try {
    return (JSON.parse(json) as unknown) ?? [];
  } catch {
    return [];
  }
}
const lista = (v: unknown): Json[] =>
  Array.isArray(v)
    ? (v as Json[])
    : v && typeof v === 'object'
      ? (Object.values(v as Json) as Json[])
      : [];

/** html_entity_decode(ucfirst(strtolower((string) $descripcion))). */
const descripcionPos = (v: unknown) => phpHtmlEntityDecode(phpUcfirst(phpStrtolower(texto(v))));

/** `$a <=> $b` de PHP 8 para textos: numérico si ambos son numéricos; si no, por bytes. */
function compararPhp(a: string, b: string): number {
  if (phpEsNumerico(a) && phpEsNumerico(b)) return Math.sign(Number(a) - Number(b));
  return Math.sign(Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/** `$a == $b` de PHP 8 entre números de la base (o null). */
const igualSuelto = (a: unknown, b: unknown) => flotante(a ?? 0) === flotante(b ?? 0);

/** URL de la imagen en Dolibarr: el path sin su primer segmento. */
const urlImagen = (host: string, ruta: string) =>
  `https://${host}/viewimage.php?modulepart=product&file=${ruta.replace(/^[^/]+/, '')}&publictakepos=1`;

function stock(json: unknown) {
  return lista(decodificar(json)).map((s) => ({
    idAlmacen: phpEntero(s.idAlmacen),
    almacen: texto(s.almacen ?? ''),
    cantidad: phpEntero(s.cantidad),
  }));
}

/** CaracteristicasProducto::lista de apipos. */
function caracteristicas(json: unknown): string[] {
  const datos = typeof json === 'string' ? decodificar(json) : null;
  if (datos === null || typeof datos !== 'object') return [];
  return lista(datos)
    .map((v) =>
      typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
        ? phpTrim(texto(v))
        : '',
    )
    .filter((v) => v !== '');
}

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** Producto normalizado para armar un obsequio (formatearObsequio de apipos). */
interface ProductoObsequio {
  rowid: number;
  ref: string;
  label: string;
  description: string;
  price: number;
  price_ttc: number;
  price_min: number;
  tva_tx: number;
  localtax1_tx: number;
  stock: unknown;
  venta_gramos: boolean;
  venta_precio: boolean;
  venta_cantidad: boolean;
  fk_plantilla_contable: number;
  barcodes: unknown[];
  impuestosExtra: Json[];
  precios: Json[];
  imagen_principal: string;
  caracteristicas: unknown;
}

/** Productos del POS: búsqueda, productos de una promoción y validación (apipos). */
@Injectable()
export class CatalogoPosService {
  private caracteristicasCache: boolean | undefined;

  constructor(
    private readonly repositorio: CatalogoPosRepositorio,
    private readonly promociones: PromocionesService,
    private readonly promocionesRepositorio: PromocionesRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /** INTEGROS_CARACTERISTICAS_PRODUCTO = 1 (para otros servicios del dominio). */
  caracteristicasActivas(): Promise<boolean> {
    return this.conCaracteristicas();
  }

  /** CaracteristicasProducto::lista de apipos (JSON guardado → textos sin vacíos). */
  listaCaracteristicas(json: unknown): string[] {
    return caracteristicas(json);
  }

  /** INTEGROS_CARACTERISTICAS_PRODUCTO = 1 (se lee una vez por proceso, como apipos). */
  private async conCaracteristicas(): Promise<boolean> {
    this.caracteristicasCache ??=
      phpEntero(
        (await this.constantes.valores(['INTEGROS_CARACTERISTICAS_PRODUCTO'])).get(
          'INTEGROS_CARACTERISTICAS_PRODUCTO',
        ) ?? 0,
      ) === 1;
    return this.caracteristicasCache;
  }

  private async nivelCliente(idCliente: number): Promise<number | null> {
    if (idCliente === 0) return null;
    const nivel = phpEntero(await this.repositorio.nivelDeCliente(idCliente));
    return nivel > 0 ? nivel : null;
  }

  // ---------------------------------------------------------------- validateProduct

  /** Portado de ProductosService::validarProducto (apipos). */
  async validar(entrada: Record<string, unknown>): Promise<{ msg: string }> {
    const ref = phpTrim(phpString(entrada.ref));
    const codigos = listaCodigos(entrada.codigoBarras);
    if (ref === '' && codigos.length === 0) {
      throw abortar('No se enviaron parámetros de ref/codigo de barras');
    }
    const error = await this.productoUnico(
      ref,
      codigos,
      phpEnteroDeEntrada(entrada.idProducto ?? 0),
    );
    if (error !== '') throw abortar(error);
    return { msg: 'Producto disponible' };
  }

  /** validarProductoUnico de apipos: '' si todo está libre; si no, el mensaje. */
  async productoUnico(ref: string, codigos: string[], excluir: number): Promise<string> {
    const errores: string[] = [];
    if (ref !== '') {
      const o = await this.repositorio.duenoDeRef(ref, excluir);
      if (o)
        errores.push(
          `La referencia ${ref} ya la tiene el producto [${texto(o.ref)} - ${texto(o.label)}]`,
        );
    }
    const vistos = new Set<string>();
    for (const codigo of codigos) {
      if (vistos.has(codigo)) {
        errores.push(`El código de barras ${codigo} está repetido en la lista`);
        continue;
      }
      vistos.add(codigo);
      if (Buffer.byteLength(codigo) > 20) {
        errores.push(`El código de barras ${codigo} supera los 20 caracteres`);
        continue;
      }
      if (ref !== '' && codigo === ref) continue;
      const o = await this.repositorio.duenoDeCodigo(codigo, excluir);
      if (o) {
        errores.push(
          `El código de barras ${codigo} ya lo tiene el producto [${texto(o.ref)} - ${texto(o.label)}]`,
        );
      }
    }
    return errores.length > 0 ? `${errores.join('. ')}.` : '';
  }

  // ---------------------------------------------------------------- searchProducto

  /**
   * Portado de ProductoService::listarApp (apipos).
   *
   * Corrige apipos (ADR 0008): un `Descuento` del producto que no es numérico
   * (ni porcentaje) cuenta como 0; apipos respondía 500 a toda la búsqueda.
   */
  async buscar(entrada: Record<string, unknown>, host: string): Promise<unknown[]> {
    const porRefODescripcion = phpTrim(phpString(entrada.byRefODesc));
    const ref = phpTrim(phpString(entrada.ref));
    const codigoBarras = phpTrim(phpString(entrada.codigoBarras));
    const porCodigoBarras = phpTrim(phpString(entrada.byCodigoBarras));
    const puntos = phpEnteroDeEntrada(entrada.puntos ?? 0);
    const idCliente = phpEnteroDeEntrada(entrada.clienteId ?? 0);
    const limite = laravelFilled(entrada, 'limit')
      ? Math.max(1, phpEnteroDeEntrada(entrada.limit))
      : null;

    const nivelCliente = await this.nivelCliente(idCliente);
    const conCaracteristicas = await this.conCaracteristicas();
    const filtro = {
      porCodigoBarras,
      porRefODescripcion,
      ref,
      codigoBarras,
      limite,
      porPack: false,
    };
    let filas = await this.repositorio.buscar(filtro, conCaracteristicas);
    if (filas.length === 0 && (porCodigoBarras !== '' || (ref === '' && codigoBarras !== ''))) {
      filas = await this.repositorio.buscar({ ...filtro, porPack: true }, conCaracteristicas);
    }
    if (porCodigoBarras !== '' && filas.length > 1) return [];
    if (filas.length === 0) return [];

    const ids = filas.map((f) => phpEntero(f.rowid));
    const promos = await this.promociones.resolverParaProductos(ids, idCliente || null);
    const { regalosPorPp, obsequios } = await this.regalosTipo3(promos, conCaracteristicas);
    const unidades = await this.repositorio.unidadesMedida();
    const idsPlantilla = [
      ...new Set(filas.map((f) => phpEntero(f.fk_plantilla_contable)).filter((i) => i !== 0)),
    ];
    const [retefuente, reteiva, modo] = await Promise.all([
      this.cuentasRetencion(idsPlantilla, 11),
      this.cuentasRetencion(idsPlantilla, 10),
      this.constantes.valores(['INTEGROS_MODO_RETENCION']),
    ]);
    const retefuentePorProducto = (modo.get('INTEGROS_MODO_RETENCION') ?? '') === 'producto';

    const productos: unknown[] = [];
    for (const row of filas) {
      const precioOriginal = row.price as number | null;
      const original = flotante(precioOriginal);
      let descuento = descuentoDelProducto(row.descuento_raw, original, false);

      let ivaPorcentaje = flotante(row.tva_tx);
      let ivaFinal = (original * ivaPorcentaje) / 100;
      let impuestos = (original * flotante(row.localtax1_tx)) / 100;
      if (ivaPorcentaje > 0 && descuento > 0) {
        const ivaDescuento = ((original - descuento) * ivaPorcentaje) / 100;
        descuento += ivaDescuento === 0 ? Math.ceil(ivaFinal) : ivaDescuento;
      }
      let totalP = flotante(row.price_ttc) + impuestos;
      let precio: unknown = puntos === 1 ? phpEntero(row.cantidad_puntos ?? 0) : precioOriginal;
      if (flotante(precio) <= 0 && phpEntero(row.fk_product_type) !== 1) continue;

      const impuestosExtraRaw = lista(decodificar(row.impuestos_json));
      const impuestosExtras = impuestosExtraRaw.map((imp) => ({
        tipo: TIPOS_IMPUESTO_EXTRA[phpEntero(imp.fk_type)] ?? 'Otros',
        valor: phpEntero(imp.impuesto),
      }));

      const preciosRaw = lista(decodificar(row.precios_json)).sort(
        (a, b) => flotante(b.rowid) - flotante(a.rowid),
      );
      const nivelesUnicos = unicosPorNivel(preciosRaw);
      const niveles = nivelCliente
        ? nivelesUnicos.filter((n) => igualSuelto(n.price_level, nivelCliente))
        : nivelesUnicos;
      if (niveles.length > 0) {
        const primero = nivelCliente
          ? niveles[0]
          : (niveles.find((n) => igualSuelto(n.price_level, 1)) ?? niveles[0]);
        totalP = flotante(primero.price_ttc);
        impuestos = (flotante(primero.price) * flotante(primero.tva_tx)) / 100;
        ivaFinal = flotante(primero.price_ttc) - flotante(primero.price);
        ivaPorcentaje = flotante(primero.tva_tx);
        precio = primero.price;
      }
      const nivelesSalida =
        niveles.length > 1
          ? niveles.map((n) => ({
              nivel: phpEntero(n.price_level),
              precioSinIva: n.price,
              precioConIva: n.price_ttc,
              iva: n.tva_tx,
            }))
          : [];

      const id = phpEntero(row.rowid);
      const promo = promos.get(id) ?? null;
      const totalSinPromo = totalP;
      if (promo && promo.discount_type === 1) {
        totalP = precioConPromocion(totalP, promo, flotante(precio));
      }

      const barcodes = lista(decodificar(row.barcodes_json)) as unknown[];
      const categorias = lista(decodificar(row.categorias_json)) as unknown[];
      const packs = lista(decodificar(row.packs_json)).sort(
        (a, b) => flotante(a.unidades) - flotante(b.unidades),
      );
      const proveedorJson = decodificar(row.proveedor_json);
      const proveedor = (
        proveedorJson && typeof proveedorJson === 'object' && !Array.isArray(proveedorJson)
          ? proveedorJson
          : {}
      ) as Json;
      const stockArr = stock(row.stock_json);

      const actual: ProductoObsequio = {
        rowid: id,
        ref: texto(row.ref),
        label: texto(row.label),
        description: texto(row.description),
        price: flotante(row.price),
        price_ttc: flotante(row.price_ttc),
        price_min: flotante(row.price_min),
        tva_tx: flotante(row.tva_tx),
        localtax1_tx: flotante(row.localtax1_tx),
        stock: stockArr,
        venta_gramos: booleano(row.venta_gramos),
        venta_precio: booleano(row.venta_precio),
        venta_cantidad: booleano(row.venta_cantidad),
        fk_plantilla_contable: phpEntero(row.fk_plantilla_contable ?? 0),
        barcodes,
        impuestosExtra: impuestosExtraRaw,
        precios: preciosRaw,
        imagen_principal: texto(row.imagen_principal ?? ''),
        caracteristicas: row.caracteristicas,
      };
      const campos = this.camposPromo(promo, nivelCliente, host, conCaracteristicas, {
        actual,
        regalosPorPp,
        obsequios,
      });

      const precioVentaPum = row.precio_venta_pum ?? row.price_ttc;
      const pum = calcularPum(row, unidades, flotante(precioVentaPum));
      const imagen = texto(row.imagen_principal);
      const tipo1 = promo !== null && promo.discount_type === 1 && campos.descuento > 0;
      const descuentoPos = tipo1
        ? descuentoParaPos(
            promo.discount,
            promo.discount_type_promotion === 3,
            promo.descuentoConIva,
            ivaPorcentaje,
          )
        : campos.descuento > 0
          ? campos.descuento
          : Math.trunc(descuento) || 0;
      const descuentoReal = campos.descuento > 0 ? campos.descuento : Math.trunc(descuento) || 0;

      productos.push({
        rowid: id,
        ref: texto(row.ref),
        label: texto(row.label),
        description: descripcionPos(row.description),
        precio,
        iva: phpRound(ivaFinal, 6),
        porcentajeIva: ivaPorcentaje,
        impuestos: phpRound(impuestos, 6),
        precio_total: phpRound(totalP, 6),
        precio_total_sin_promo: phpRound(totalSinPromo, 6),
        precio_minimo: row.price_min_ttc,
        descuento: descuentoPos,
        descuentoReal,
        descuentoPromocion: descuentoReal,
        descuentoPos,
        descuentoConIva: promo?.descuentoConIva ?? false,
        cantidad_descuento: campos.cantidadDescuento,
        urlImagen: imagen !== '' ? urlImagen(host, imagen) : '',
        ventaGramos: booleano(row.venta_gramos),
        stock: stockArr,
        codigo_barras: barcodes.map(texto).join('|'),
        lotes: [],
        ventaPrecio: booleano(row.venta_precio),
        ventaCantidad: booleano(row.venta_cantidad),
        impuestosExtras,
        nivelesPrecios: nivelesSalida,
        obsequio: campos.obsequio,
        fechaDesde: promo?.date_start ?? null,
        fechaHasta: promo?.date_end ?? null,
        descuentoGlobal: phpEntero(row.descuento_global ?? 0),
        tipoProducto: phpEntero(row.fk_product_type),
        packs: packs.map((p) => ({
          ref: p.ref ?? null,
          cantidad: phpEntero(p.unidades),
          precio: flotante(p.precio),
          minimo: flotante(p.precio_minimo),
        })),
        fk_plantilla: phpEntero(row.fk_plantilla_contable ?? 0),
        resumen_cierre_caja:
          row.resumen_cierre_caja === null ? null : phpEntero(row.resumen_cierre_caja),
        redimible: phpEntero(row.producto_puntos ?? 0) === 1,
        puntos: phpEntero(row.cantidad_puntos ?? 0),
        idcategorias: categorias.map((c) => phpEntero(c)),
        precio_compra: flotante(row.cost_price ?? 0),
        proveedor: { id: phpEntero(proveedor.fk_soc ?? 0), nombre: texto(proveedor.nombre ?? '') },
        estadoVenta: phpEntero(row.tosell),
        estadoCompra: phpEntero(row.tobuy),
        almacen: phpEntero(row.fk_default_warehouse),
        pum,
        baseUvt: flotante(row.base_retencion_venta ?? 0),
        retencionUvt: flotante(row.tarifa_retencion_venta ?? 0),
        retefuente: retefuenteEfectiva(row, retefuente, retefuentePorProducto),
        reteiva: reteivaProducto(row, reteiva),
        variantes: variantes(row.variantes_json),
        ...(conCaracteristicas ? { caracteristicas: caracteristicas(row.caracteristicas) } : {}),
      });
    }
    return productos;
  }

  /** cuentasRetencionPorPlantilla de apipos: [plantilla][tipo_contribuyente] → la de mayor rowid. */
  private async cuentasRetencion(ids: number[], grupo: number) {
    const mapa: CuentasRetencion = new Map();
    for (const r of await this.repositorio.cuentasRetencion(ids, grupo)) {
      const plantilla = phpEntero(r.fk_plantilla);
      const tipo = phpEntero(r.tipo_contribuyente);
      const porTipo = mapa.get(plantilla) ?? new Map<number, CuentaRetencion>();
      if (!porTipo.has(tipo)) {
        porTipo.set(tipo, {
          cuenta: texto(r.codigo),
          porcentaje: flotante(r.porcentaje) * 100,
          baseUvt: flotante(r.base),
        });
      }
      mapa.set(plantilla, porTipo);
    }
    return mapa;
  }

  /** cargarRegalosTipo3 de apipos. */
  private async regalosTipo3(promos: Map<number, Promocion | null>, conCaracteristicas: boolean) {
    const idsPp = [
      ...new Set(
        [...promos.values()].filter((p) => p?.discount_type === 3).map((p) => p!.pp_rowid),
      ),
    ];
    const regalosPorPp = new Map<number, number[]>();
    const obsequios = new Map<number, ProductoObsequio>();
    if (idsPp.length === 0) return { regalosPorPp, obsequios };
    for (const r of await this.repositorio.regalos(idsPp)) {
      const pp = phpEntero(r.fk_pp);
      regalosPorPp.set(pp, [...(regalosPorPp.get(pp) ?? []), phpEntero(r.fk_product)]);
    }
    const ids = [...new Set([...regalosPorPp.values()].flat())];
    for (const p of await this.repositorio.productosConRelaciones(ids, conCaracteristicas)) {
      obsequios.set(phpEntero(p.rowid), {
        rowid: phpEntero(p.rowid),
        ref: texto(p.ref),
        label: texto(p.label),
        description: texto(p.description),
        price: flotante(p.price),
        price_ttc: flotante(p.price_ttc),
        price_min: flotante(p.price_min),
        tva_tx: flotante(p.tva_tx),
        localtax1_tx: flotante(p.localtax1_tx),
        stock: stock(p.stock_json),
        venta_gramos: booleano(p.venta_gramos),
        venta_precio: booleano(p.venta_precio),
        venta_cantidad: booleano(p.venta_cantidad),
        fk_plantilla_contable: phpEntero(p.fk_plantilla_contable ?? 0),
        imagen_principal: texto(p.imagen_principal ?? ''),
        caracteristicas: p.caracteristicas,
        barcodes: p.barcodes,
        impuestosExtra: p.impuestosExtra.map((i) => ({
          fk_type: phpEntero(i.fk_type),
          impuesto: flotante(i.impuesto),
        })),
        precios: p.precios.map((r) => ({
          price_level: phpEntero(r.price_level),
          price: flotante(r.price),
          price_ttc: flotante(r.price_ttc),
          tva_tx: flotante(r.tva_tx),
        })),
      });
    }
    return { regalosPorPp, obsequios };
  }

  /** resolverCamposPromo de ProductoService (apipos). */
  private camposPromo(
    promo: Promocion | null,
    nivelCliente: number | null,
    host: string,
    conCaracteristicas: boolean,
    ctx: {
      actual: ProductoObsequio;
      regalosPorPp: Map<number, number[]>;
      obsequios: Map<number, ProductoObsequio>;
    },
  ) {
    let descuento = 0;
    let cantidadDescuento = 0;
    const obsequio: Json[] = [];
    if (!promo) return { descuento, cantidadDescuento, obsequio };

    if (promo.discount_type === 1) {
      descuento = Math.trunc(promo.discount) || 0;
    } else if (promo.discount_type === 2) {
      cantidadDescuento = promo.buy_quantity;
      const regalo = formatearObsequio(ctx.actual, nivelCliente, host, conCaracteristicas);
      if (regalo) {
        aplicarObsequioTipo2(regalo, promo, ctx.actual.tva_tx);
        obsequio.push(regalo);
      }
    } else if (promo.discount_type === 3) {
      cantidadDescuento = promo.cantidad_compra;
      for (const idRegalo of ctx.regalosPorPp.get(promo.pp_rowid) ?? []) {
        const producto = ctx.obsequios.get(idRegalo);
        if (!producto) continue;
        const regalo = formatearObsequio(producto, nivelCliente, host, conCaracteristicas);
        if (regalo) obsequio.push(regaloTipo3(regalo, promo));
      }
    }
    return { descuento, cantidadDescuento, obsequio };
  }

  // ---------------------------------------------------------------- getProductosByPromo

  /** Portado de ProductosService::productosPorPromocion (apipos). */
  async porPromocion(
    idPromo: number,
    entrada: Record<string, unknown>,
    idUsuario: number,
    host: string,
  ) {
    if (idPromo <= 0) return { error: 'ID de promoción inválido' };
    const idCliente = phpEnteroDeEntrada(entrada.clienteId ?? 0);
    const ids = await this.promocionesRepo().productosDePromocion(idPromo);
    const clientesPromocion = {
      promocion: idPromo,
      clientes: await this.promocionesRepo().clientesDePromocion(idPromo),
    };
    if (ids.length === 0) {
      return {
        productos: [],
        clientes_promocion: clientesPromocion,
        totalEncontrados: 0,
        totalNoEncontrados: 0,
        idsNoEncontrados: [],
      };
    }
    const resultado = await this.porIds(ids, idCliente > 0 ? idCliente : null, idUsuario, host);
    return { ...resultado, clientes_promocion: clientesPromocion };
  }

  private promocionesRepo() {
    return this.promocionesRepositorio;
  }

  /** buscarProductosPorIds de apipos. */
  private async porIds(ids: number[], idCliente: number | null, idUsuario: number, host: string) {
    const idAlmacen = await this.repositorio.almacenDeUsuario(idUsuario);
    const nivelCliente = idCliente ? await this.nivelCliente(idCliente) : null;
    const conCaracteristicas = await this.conCaracteristicas();
    const [productos, packs, lotes, promos] = await Promise.all([
      this.repositorio.productosConRelaciones(ids, conCaracteristicas),
      this.repositorio.packs(ids),
      this.repositorio.lotes(ids, idAlmacen),
      this.promociones.resolverParaProductos(ids, idCliente),
    ]);
    const lotesDe = (id: number) =>
      lotes
        .filter((l) => phpEntero(l.fk_product) === id)
        .map((l) => ({ lote: l.batch, stock: phpEntero(l.qty) }));

    const salida: Json[] = [];
    for (const p of productos) {
      const id = phpEntero(p.rowid);
      const original = flotante(p.price);
      let descuento =
        p.extra_rowid === null ? 0 : descuentoDelProducto(p.descuento, original, true);
      const ivaPorcentaje = flotante(p.tva_tx);
      let ivaFinal = (original * ivaPorcentaje) / 100;
      let impuestos = (original * flotante(p.localtax1_tx)) / 100;
      if (ivaPorcentaje > 0 && descuento > 0) {
        const ivaDescuento = ((original - descuento) * ivaPorcentaje) / 100;
        descuento += ivaDescuento === 0 ? Math.ceil(ivaFinal) : ivaDescuento;
      }
      let totalP = flotante(p.price_ttc) + impuestos;
      let precio = original;
      const niveles = unicosPorNivel(p.precios as Json[]).filter(
        (n) => !nivelCliente || igualSuelto(n.price_level, nivelCliente),
      );
      if (niveles.length > 0) {
        const primero = niveles[0];
        totalP = flotante(primero.price_ttc);
        impuestos = (flotante(primero.price) * flotante(primero.tva_tx)) / 100;
        ivaFinal = flotante(primero.price_ttc) - flotante(primero.price);
        precio = flotante(primero.price);
      }
      const nivelesSalida =
        niveles.length > 1
          ? niveles.map((n) => ({
              nivel: phpEntero(n.price_level),
              precioSinIva: flotante(n.price),
              precioConIva: flotante(n.price_ttc),
              iva: flotante(n.tva_tx),
            }))
          : [];
      const promo = promos.get(id) ?? null;
      const totalSinPromo = totalP;
      if (promo && promo.discount_type === 1) totalP = precioConPromocion(totalP, promo, precio);
      const campos = await this.camposPromoPorAlmacen(
        promo,
        idAlmacen,
        nivelCliente,
        host,
        conCaracteristicas,
      );
      const tipo1 = promo !== null && promo.discount_type === 1 && campos.descuento > 0;
      const base = campos.descuento > 0 ? campos.descuento : Math.trunc(descuento) || 0;
      const descuentoPos = tipo1
        ? descuentoParaPos(
            promo.discount,
            promo.discount_type_promotion === 3,
            promo.descuentoConIva,
            ivaPorcentaje,
          )
        : base;
      salida.push({
        rowid: id,
        ref: texto(p.ref),
        label: texto(p.label),
        description: descripcionPos(p.description),
        precio,
        iva: phpRound(ivaFinal, 6),
        porcentajeIva: ivaPorcentaje,
        impuestos: phpRound(impuestos, 6),
        precio_total: phpRound(totalP, 6),
        precio_total_sin_promo: phpRound(totalSinPromo, 6),
        precio_minimo: flotante(p.price_min_ttc),
        descuento: descuentoPos,
        descuentoReal: base,
        descuentoPromocion: base,
        descuentoPos,
        descuentoConIva: promo?.descuentoConIva ?? false,
        cantidad_descuento: campos.cantidadDescuento,
        urlImagen: p.imagen_archivo ? urlImagen(host, texto(p.imagen_ruta)) : '',
        ventaGramos: booleano(p.venta_gramos),
        stock: phpEntero(p.stock ?? 0),
        codigo_barras: p.barcodes.map(texto).join('|'),
        lotes: lotesDe(id),
        ventaPrecio: booleano(p.venta_precio),
        ventaCantidad: booleano(p.venta_cantidad),
        impuestosExtras: p.impuestosExtra.map((imp) => ({
          tipo: TIPOS_IMPUESTO_EXTRA[phpEntero(imp.fk_type)] ?? 'Otros',
          valor: phpEntero(imp.impuesto),
        })),
        nivelesPrecios: nivelesSalida,
        obsequio: campos.obsequio,
        fechaDesde: promo?.date_start ?? null,
        fechaHasta: promo?.date_end ?? null,
        descuentoGlobal: phpEntero(p.descuento_global ?? 0),
        tipoProducto: phpEntero(p.fk_product_type),
        packs: packs
          .filter((k) => phpEntero(k.fk_product) === id)
          .map((k) => ({
            cantidad: phpEntero(k.unidades),
            precio: flotante(k.precio),
            minimo: flotante(k.precio_minimo),
          })),
        ...(conCaracteristicas ? { caracteristicas: caracteristicas(p.caracteristicas) } : {}),
      });
    }
    const encontrados = new Set(productos.map((p) => phpEntero(p.rowid)));
    const noEncontrados = ids.filter((id) => !encontrados.has(id));
    return {
      productos: salida,
      idsNoEncontrados: noEncontrados,
      totalEncontrados: salida.length,
      totalNoEncontrados: noEncontrados.length,
    };
  }

  /** resolverCamposPromo de ProductosService (apipos): obsequios con stock y lotes de la bodega. */
  private async camposPromoPorAlmacen(
    promo: Promocion | null,
    idAlmacen: number,
    nivelCliente: number | null,
    host: string,
    conCaracteristicas: boolean,
  ) {
    let descuento = 0;
    let cantidadDescuento = 0;
    const obsequio: Json[] = [];
    if (!promo) return { descuento, cantidadDescuento, obsequio };
    if (promo.discount_type === 1) {
      descuento = Math.trunc(promo.discount) || 0;
    } else if (promo.discount_type === 2) {
      cantidadDescuento = promo.buy_quantity;
      const regalo = await this.obsequioDeAlmacen(
        promo.fk_product,
        idAlmacen,
        nivelCliente,
        host,
        conCaracteristicas,
      );
      if (regalo) {
        aplicarObsequioTipo2(regalo.obsequio, promo, regalo.porcentajeIva);
        obsequio.push(regalo.obsequio);
      }
    } else if (promo.discount_type === 3) {
      cantidadDescuento = promo.cantidad_compra;
      if (promo.pp_rowid > 0) {
        for (const r of await this.repositorio.regalos([promo.pp_rowid])) {
          const regalo = await this.obsequioDeAlmacen(
            phpEntero(r.fk_product),
            idAlmacen,
            nivelCliente,
            host,
            conCaracteristicas,
          );
          if (regalo) obsequio.push(regaloTipo3(regalo.obsequio, promo));
        }
      }
    }
    return { descuento, cantidadDescuento, obsequio };
  }

  /** construirProductoObsequio de apipos. */
  private async obsequioDeAlmacen(
    idProducto: number,
    idAlmacen: number,
    nivelCliente: number | null,
    host: string,
    conCaracteristicas: boolean,
  ): Promise<{ obsequio: Json; porcentajeIva: number } | null> {
    if (idProducto <= 0) return null;
    const [p] = await this.repositorio.productosConRelaciones([idProducto], conCaracteristicas);
    if (!p) return null;
    const original = flotante(p.price);
    let ivaFinal = (original * flotante(p.tva_tx)) / 100;
    let impuestos = (original * flotante(p.localtax1_tx)) / 100;
    let totalP = flotante(p.price_ttc) + impuestos;
    let precioSinIva = original;
    const niveles = unicosPorNivel(p.precios as Json[]).filter(
      (n) => !nivelCliente || igualSuelto(n.price_level, nivelCliente),
    );
    if (niveles.length > 0) {
      const primero = niveles[0];
      totalP = flotante(primero.price_ttc);
      impuestos = (flotante(primero.price) * flotante(primero.tva_tx)) / 100;
      ivaFinal = flotante(primero.price_ttc) - flotante(primero.price);
      precioSinIva = flotante(primero.price);
    }
    const primerCodigo = p.barcodes[0];
    const [lotes, stockAlmacen] = await Promise.all([
      this.repositorio.lotes([idProducto], idAlmacen),
      this.repositorio.stockEnAlmacen(idProducto, idAlmacen),
    ]);
    const obsequio: Json = {
      rowid: phpEntero(p.rowid),
      ref: p.ref,
      label: p.label,
      description: descripcionPos(p.description),
      precio: precioSinIva,
      iva: phpRound(ivaFinal, 6),
      impuestos: phpRound(impuestos, 6),
      precio_total: phpRound(totalP, 6),
      precio_total_sin_promo: phpRound(totalP, 6),
      precio_minimo: flotante(p.price_min),
      descuento: 0,
      cantidad_descuento: 0,
      urlImagen: p.imagen_archivo ? urlImagen(host, texto(p.imagen_ruta)) : '',
      ventaGramos: booleano(p.venta_gramos),
      stock: phpEntero(stockAlmacen ?? 0),
      codigo_barras:
        primerCodigo !== undefined && primerCodigo !== null && primerCodigo !== ''
          ? primerCodigo
          : p.ref,
      lotes: lotes.map((l) => ({ lote: l.batch, stock: phpEntero(l.qty) })),
      ventaPrecio: booleano(p.venta_precio),
      ventaCantidad: booleano(p.venta_cantidad),
      impuestosExtras: p.impuestosExtra.map((imp) => ({
        tipo: TIPOS_IMPUESTO_EXTRA[phpEntero(imp.fk_type)] ?? 'Otros',
        valor: phpEntero(imp.impuesto),
      })),
      nivelesPrecios: [],
      obsequio: [],
      fk_plantilla: phpEntero(p.fk_plantilla_contable ?? 0),
      ...(conCaracteristicas ? { caracteristicas: caracteristicas(p.caracteristicas) } : {}),
    };
    return { obsequio, porcentajeIva: flotante(p.tva_tx) };
  }
}

/** Códigos de barras del request: texto (uno) o lista; sin espacios ni vacíos. */
export function listaCodigos(valor: unknown): string[] {
  const entrada = Array.isArray(valor)
    ? valor
    : valor !== null && typeof valor === 'object'
      ? Object.values(valor)
      : valor === null || valor === undefined || valor === ''
        ? []
        : [valor];
  return entrada.map((c) => phpTrim(phpString(c))).filter((c) => c !== '');
}

/**
 * Descuento propio del producto (extrafield `Descuento`): "10%" → % del precio
 * (máximo 100); un número → ese valor. Corrige apipos: un texto no numérico
 * cuenta como 0 (allá era un 500).
 */
function descuentoDelProducto(raw: unknown, precio: number, aEntero: boolean): number {
  if (raw === null || raw === undefined) return 0;
  const t = texto(raw);
  if (t.includes('%')) {
    const porcentaje = Math.min(100, phpEntero(phpTrim(t.replaceAll('%', ''))));
    return (precio * porcentaje) / 100;
  }
  if (aEntero) return phpEntero(raw);
  return phpEsNumerico(raw) ? flotante(raw) : 0;
}

/** `collect($precios)->unique('price_level')`: el primero de cada nivel. */
function unicosPorNivel(precios: Json[]): Json[] {
  const vistos: unknown[] = [];
  return precios.filter((p) => {
    if (vistos.some((v) => igualSuelto(v, p.price_level))) return false;
    vistos.push(p.price_level);
    return true;
  });
}

/** formatearObsequio de ProductoService (apipos). */
function formatearObsequio(
  p: ProductoObsequio,
  nivelCliente: number | null,
  host: string,
  conCaracteristicas: boolean,
): Json | null {
  if (!p.rowid) return null;
  const original = p.price;
  let ivaFinal = (original * p.tva_tx) / 100;
  let impuestos = (original * p.localtax1_tx) / 100;
  let totalP = p.price_ttc + impuestos;
  let precioSinIva = original;
  const niveles = unicosPorNivel(p.precios).filter(
    (n) => !nivelCliente || igualSuelto(n.price_level, nivelCliente),
  );
  if (niveles.length > 0) {
    const primero = niveles[0];
    totalP = flotante(primero.price_ttc);
    impuestos = (flotante(primero.price) * flotante(primero.tva_tx)) / 100;
    ivaFinal = flotante(primero.price_ttc) - flotante(primero.price);
    precioSinIva = flotante(primero.price);
  }
  const primerCodigo = p.barcodes[0];
  return {
    rowid: p.rowid,
    ref: p.ref,
    label: p.label,
    description: descripcionPos(p.description),
    precio: precioSinIva,
    iva: phpRound(ivaFinal, 6),
    impuestos: phpRound(impuestos, 6),
    precio_total: phpRound(totalP, 6),
    precio_total_sin_promo: phpRound(totalP, 6),
    precio_minimo: p.price_min,
    descuento: 0,
    cantidad_descuento: 0,
    urlImagen: p.imagen_principal !== '' ? urlImagen(host, p.imagen_principal) : '',
    ventaGramos: p.venta_gramos,
    stock: p.stock ?? [],
    codigo_barras:
      primerCodigo !== undefined && primerCodigo !== null && primerCodigo !== ''
        ? primerCodigo
        : p.ref,
    lotes: [],
    ventaPrecio: p.venta_precio,
    ventaCantidad: p.venta_cantidad,
    impuestosExtras: p.impuestosExtra.map((imp) => ({
      tipo: TIPOS_IMPUESTO_EXTRA[phpEntero(imp.fk_type)] ?? 'Otros',
      valor: phpEntero(imp.impuesto),
    })),
    nivelesPrecios: [],
    obsequio: [],
    fk_plantilla: p.fk_plantilla_contable,
    ...(conCaracteristicas ? { caracteristicas: caracteristicas(p.caracteristicas) } : {}),
  };
}

/** Rama discount_type 2 de resolverCamposPromo: el mismo producto, regalado o con %. */
function aplicarObsequioTipo2(regalo: Json, promo: Promocion, porcentajeIva: number): void {
  if (promo.discount_type_promotion === 2) {
    regalo.cantidad_descuento = Math.trunc(promo.discount) || 0;
    regalo.cantidad_maxima_regalo = promo.cantidad_maxima_regalo;
    regalo.descuento = 0;
    regalo.precio_total_sin_promo = regalo.precio_total;
    regalo.precio_total = 0;
  } else if (promo.discount_type_promotion === 1) {
    const pct = Math.trunc(promo.discount) || 0;
    regalo.descuento = pct;
    regalo.cantidad_descuento = 0;
    regalo.precio_total_sin_promo = regalo.precio_total;
    // Corrige apipos (B24): con el IVA del producto (apipos usaba 0 porque el
    // obsequio no trae porcentajeIva), igual que en el producto principal.
    const pctPos = descuentoParaPos(pct, false, promo.descuentoConIva, porcentajeIva);
    regalo.descuentoPos = pctPos;
    regalo.descuentoPromocion = pct;
    regalo.descuentoReal = pct;
    regalo.descuentoConIva = promo.descuentoConIva;
    regalo.descuento = pctPos;
    regalo.precio_total = phpRound(flotante(regalo.precio_total) * (1 - pctPos / 100), 6);
  }
  regalo.fk_prom = promo.promo_id;
}

/** Producto regalo de una promo tipo 3 (compra X lleva Y). */
function regaloTipo3(regalo: Json, promo: Promocion): Json {
  regalo.cantidad_descuento = promo.cantidad_regalo;
  regalo.cantidad_maxima_regalo = promo.cantidad_maxima_regalo;
  regalo.descuento = 0;
  regalo.precio_total_sin_promo = regalo.precio_total;
  regalo.precio_total = 0;
  regalo.fk_prom = promo.promo_id;
  return regalo;
}

/**
 * calcularPum de apipos: precio por unidad de medida de la primera dimensión
 * con valor (peso, largo, ancho, alto, superficie, volumen).
 */
function calcularPum(row: Fila, unidades: Fila[], precioVenta: number): string {
  for (const campo of ['weight', 'length', 'width', 'height', 'surface', 'volume']) {
    const valor = row[campo];
    if (valor !== null && valor !== undefined && valor !== '' && flotante(valor) !== 0) {
      const escala = row[`${campo}_units`];
      const unidad = unidades.find((u) => u.unit_type === campo && igualSuelto(escala, u.scale));
      if (!unidad) return '';
      return `PUM $${phpNumberFormat(precioVenta / flotante(valor), 2, ',', '.')} ${texto(unidad.short_label)}`;
    }
  }
  return '';
}

type CuentaRetencion = { cuenta: string; porcentaje: number; baseUvt: number };
type CuentasRetencion = Map<number, Map<number, CuentaRetencion>>;

/** retefuenteEfectiva de apipos. */
function retefuenteEfectiva(row: Fila, porPlantilla: CuentasRetencion, porProducto: boolean) {
  let cuentas = [
    ...(porPlantilla.get(phpEntero(row.fk_plantilla_contable ?? 0)) ??
      new Map<number, CuentaRetencion>()),
  ];
  if (porProducto) {
    const porcentaje = flotante(row.tarifa_retencion_venta ?? 0);
    const baseUvt = flotante(row.base_retencion_venta ?? 0);
    if (porcentaje === 0 || baseUvt === 0) return [];
    cuentas = cuentas.map(([t, c]) => [t, { ...c, porcentaje, baseUvt }]);
  }
  return cuentas
    .sort(([a], [b]) => a - b)
    .map(([tipo, c]) => ({
      tipoContribuyente: tipo,
      cuenta: c.cuenta,
      porcentaje: c.porcentaje,
      baseUvt: c.baseUvt,
    }));
}

/** reteivaProducto de apipos. */
function reteivaProducto(row: Fila, porPlantilla: CuentasRetencion) {
  return [
    ...(porPlantilla.get(phpEntero(row.fk_plantilla_contable ?? 0)) ??
      new Map<number, CuentaRetencion>()),
  ]
    .sort(([a], [b]) => a - b)
    .map(([tipo, c]) => ({ tipoContribuyente: tipo, cuenta: c.cuenta }));
}

/** formatearVariantes de apipos: atributo y valor, ordenados. */
function variantes(json: unknown) {
  return lista(decodificar(json))
    .map((v) => ({ atributo: texto(v.atributo ?? ''), valor: texto(v.valor ?? '') }))
    .sort((a, b) => compararPhp(a.atributo, b.atributo) || compararPhp(a.valor, b.valor));
}
