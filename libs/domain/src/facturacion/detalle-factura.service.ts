import { randomBytes } from 'node:crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PhpDecimal, type PhpJson, phpJsonDecode, phpEntero } from '@erp/shared';
import {
  DetalleFacturaRepositorio,
  type LineaDetalleFactura,
} from './detalle-factura.repositorio.js';
import { FacturasPosRepositorio } from './facturas-pos.repositorio.js';

/** Producto, tal como lo entrega el dominio productos. */
export interface ProductoParaDetalle {
  ref: string;
  etiqueta: string;
  porLotes: number | null;
  codigoBarras: string | null;
  impuestosExtra: { tipo: number; activo: boolean; tarifa: string | null }[];
  stock: { idAlmacen: number; cantidad: number | null }[];
}

/** Puntos del cliente y de la factura, tal como los entrega el dominio terceros. */
export interface PuntosParaDetalle {
  acumulados: number;
  venta: number;
  redimidos: number;
  proximosVencer: number;
  fechaVencimiento: string;
}

/**
 * Consultas de otros dominios que facturación no puede importar (terceros y
 * productos dependen de facturación). Las arma el controlador.
 */
export interface FuentesDetalleFactura {
  clientes(
    ids: number[],
  ): Promise<Map<number, { nombre: string | null; documento: string | null }>>;
  /** Vence los puntos caducados del cliente y devuelve su resumen y los de la factura. */
  puntos(idCliente: number, idFactura: number): Promise<PuntosParaDetalle>;
  productos(ids: number[]): Promise<Map<number, ProductoParaDetalle>>;
  constantes(nombres: string[]): Promise<Map<string, string>>;
}

/** Campo de facturedet_extrafields de cada tipo de impuesto adicional. */
const CAMPO_IMPUESTO_EXTRA: Record<number, keyof NonNullable<LineaDetalleFactura['extras']>> = {
  1: 'ibua',
  2: 'icl',
  3: 'adv',
  4: 'icui',
  5: 'impuestoConsumo',
  6: 'otrosImpuestos',
};

const NOMBRE_IMPUESTO_EXTRA: Record<number, string> = {
  1: 'IBUA',
  2: 'ICL',
  3: 'ADV',
  4: 'ICUI',
  5: 'Al Consumo',
  6: 'Otros',
};

/** `round()` de PHP: la mitad se aleja de cero (Math.round la sube siempre). */
const redondear = (n: number) => Math.sign(n) * Math.round(Math.abs(n)) || 0;
/** `(int) $float`: trunca hacia cero. */
const entero = (n: number | null | undefined) => Math.trunc(n ?? 0) || 0;

/** `(string) $valor` de PHP para un valor de json_decode (para comparar ids). */
function textoPhp(valor: PhpJson | undefined): string {
  if (valor === null || valor === undefined || valor === false) return '';
  if (valor === true) return '1';
  if (valor instanceof PhpDecimal) return String(valor.valor);
  if (valor instanceof Map) return 'Array';
  return String(valor);
}

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** Detalle completo de una factura como lo arma `ServiceFuncionesService::datosFactura` (apipos). */
@Injectable()
export class DetalleFacturaService {
  constructor(
    private readonly repositorio: DetalleFacturaRepositorio,
    private readonly facturasPos: FacturasPosRepositorio,
  ) {}

  /**
   * Portado de FacturacionService::detalleFactura (apipos). El permiso
   * `backend` lo exige el controlador.
   *
   * Corrige apipos (ADR 0008): con `ref`, primero se busca la factura con
   * ese ref exacto; apipos buscaba `ref LIKE '%texto%'` y devolvía la primera
   * que lo contuviera ("POS1" encontraba "POS10", "POS100"…). Si no hay una
   * exacta se mantiene la búsqueda parecida.
   */
  async detalle(entrada: Record<string, unknown>, fuentes: FuentesDetalleFactura) {
    const idTexto = textoEntrada(entrada.idFacture);
    const referencia = textoEntrada(entrada.ref);
    if (idTexto === '' && referencia === '') {
      throw abortar('El "idFacture" o la "referencia" es obligatoria para realizar la búsqueda.');
    }
    const id =
      referencia !== ''
        ? ((await this.repositorio.idPorRef(referencia)) ??
          (await this.repositorio.idPorRefParecida(referencia)))
        : phpEntero(idTexto);
    if (!id) {
      throw abortar(
        'No existe una factura con esa referencia ni con ese ID, porfavor contacte al administrador.',
      );
    }
    return this.datosFactura(id, fuentes);
  }

  /** Réplica de `datosFactura($id)` de apipos. */
  async datosFactura(id: number, fuentes: FuentesDetalleFactura) {
    const factura = await this.repositorio.encabezado(id);
    if (!factura) {
      throw abortar('No existe una factura con ese ID, porfavor contacte al administrador.');
    }

    const tipoFac = phpEntero(factura.tipoFac);
    let resolucion = { resolucion: '', qr: '', cufe: '', mensajeAlerta: '' };
    if (tipoFac === 1 || tipoFac === 2 || tipoFac === 3) {
      resolucion = await this.datosResolucion(tipoFac, factura.id);
    }

    const metodoPago = await this.metodosPago(factura.metodoPago, factura.total ?? 0);
    const puntos = await fuentes.puntos(factura.idCliente, factura.id);
    const [lineas, devoluciones] = await Promise.all([
      this.repositorio.lineas(factura.id),
      this.repositorio.cantidadesDevueltas(factura.id),
    ]);
    const productos = await fuentes.productos(
      lineas.flatMap((l) => (l.idProducto ? [l.idProducto] : [])),
    );
    const items = this.items(lineas, devoluciones, productos);
    const impuestos = await this.impuestos(factura.id, lineas, productos);
    const [configuracion, clientes, domicilio] = await Promise.all([
      fuentes.constantes(['FOOTERLEGAL', 'FOOTERGRATITUD']),
      fuentes.clientes([factura.idCliente]),
      this.repositorio.domicilio(factura.id),
    ]);
    const cliente = clientes.get(factura.idCliente);

    return {
      id: factura.id,
      numerFactura: factura.ref,
      tipoFac,
      consecutivo: factura.ref,
      refLocal: factura.refLocal,
      nombreCliente: cliente?.nombre ?? null,
      documentoCliente: cliente?.documento ?? null,
      fecha: factura.fecha,
      cambio: factura.regreso ?? 0,
      efectivo: new PhpDecimal(factura.efectivo ?? 0),
      totalPagado: redondear(factura.total ?? 0),
      subTotal: redondear(factura.totalSinIva ?? 0),
      totalIva: redondear(factura.totalIva ?? 0),
      metodoPago,
      otrosImpuestos: redondear(impuestos.totalExtra),
      totalDescuento: items.totalDescuento,
      QR: resolucion.qr,
      CUFE: resolucion.cufe,
      mensajeAlerta: resolucion.mensajeAlerta,
      resolucion: resolucion.resolucion,
      puntosAcumulados: puntos.acumulados,
      puntosVenta: puntos.venta,
      puntosRedimidos: puntos.redimidos,
      puntosVencimiento: puntos.proximosVencer,
      fechaPuntosVencimiento: puntos.fechaVencimiento,
      footerLegal: configuracion.get('FOOTERLEGAL') ?? '',
      footerGratitud: configuracion.get('FOOTERGRATITUD') ?? '',
      footerIntegros:
        'Proveedor del software de facturación: Intégros 365 S.A.S. - Software propio',
      domiDireccion: domicilio?.direccion ?? '',
      domiTelefono: domicilio?.telefono ?? '',
      domiBolsas: domicilio?.bolsas ?? 0,
      domiObservaciones: domicilio?.detalle ?? '',
      domiTipo: domicilio?.idTipo ?? 0,
      domiTipoDescripcion: domicilio?.tipo ?? '',
      notaPrivada: factura.notaPrivada ?? '',
      items: items.items,
      impuestos: impuestos.lista,
      facturaOriginal: '',
    };
  }

  private async datosResolucion(tipoFac: 1 | 2 | 3, idFactura: number) {
    const r = await this.repositorio.resolucionActiva(tipoFac);
    if (!r) throw abortar('Resolución no válida, favor contactar al administrador.');

    let qr = '';
    let cufe = '';
    let mensajeAlerta = '';
    if (tipoFac === 3) {
      // Contrato de apipos: el borrador lleva un CUFE aleatorio de 96 caracteres.
      qr = r.infoQr || '';
      cufe = randomBytes(48).toString('hex');
    } else {
      const guardado = await this.repositorio.cufe(tipoFac, idFactura);
      if (guardado && guardado !== '0') {
        qr = `https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=${guardado}`;
        cufe = guardado;
      } else {
        mensajeAlerta = 'No se encontro QR';
      }
    }
    let texto =
      `Numeración ${r.resolucion} habilitada desde ${r.prefijo}${r.de}     ` +
      `hasta ${r.prefijo}${r.a}`;
    if (tipoFac !== 3) {
      texto += ` - Fecha inicial ${r.fechaDesde.split(' ')[0]} - Fecha final ${r.fechaHasta.split(' ')[0]}`;
    }
    return { resolucion: texto, qr, cufe: `CUFE: ${cufe}`, mensajeAlerta };
  }

  private async metodosPago(json: string | null, total: number) {
    const sinMetodo = [{ metodo: 'Sin método', valor: entero(total) }];
    if (json === null || json === '') return sinMetodo;
    const lineas = phpJsonDecode(json);
    if (!(lineas instanceof Map)) return sinMetodo;
    const cuentas = await this.facturasPos.todasLasCuentas();
    return [...lineas.values()].map((linea) => {
      const datos = linea instanceof Map ? linea : new Map<number | string, PhpJson>();
      const idMetodo = textoPhp(datos.get('idMetodo') ?? '');
      const cuenta = cuentas.find((c) => String(c.id) === idMetodo);
      return {
        metodo: cuenta?.nombre ?? 'Método no encontrado',
        valor: datos.get('valor') ?? 0,
      };
    });
  }

  private items(
    lineas: LineaDetalleFactura[],
    devoluciones: Map<number | null, number | null>,
    productos: Map<number, ProductoParaDetalle>,
  ) {
    let totalDescuento = 0;
    const items = lineas.map((l) => {
      const producto = l.idProducto ? productos.get(l.idProducto) : undefined;
      const impuesto = producto?.impuestosExtra[0];
      const campo = impuesto ? CAMPO_IMPUESTO_EXTRA[impuesto.tipo] : undefined;
      const valorImpuesto = campo ? (l.extras?.[campo] ?? 0) : 0;
      const descuento = entero(l.extras?.montoDescuento);
      totalDescuento += descuento;
      return {
        qty: new PhpDecimal(l.cantidad ?? 0),
        descuento,
        total_iva: entero(l.totalIva),
        total_base: entero(l.precio),
        total_impuestos: entero(l.totalImpuestoLocal),
        total: entero(l.total),
        total_mas_impuesto: entero(l.total) + entero(valorImpuesto),
        label: producto?.etiqueta ?? null,
        ref: producto?.ref ?? null,
        lote: producto && String(producto.porLotes ?? '') === '0' ? '' : (l.lote ?? ''),
        stock: (producto?.stock ?? []).map((s) => ({
          idAlmacen: s.idAlmacen,
          cantidad: entero(s.cantidad),
        })),
        codigo_barras: producto?.codigoBarras ?? producto?.ref ?? '',
        id_producto: l.idProducto && producto ? l.idProducto : 0,
        devolucion: entero(devoluciones.get(l.idProducto)),
      };
    });
    return { items, totalDescuento };
  }

  private async impuestos(
    idFactura: number,
    todas: LineaDetalleFactura[],
    productos: Map<number, ProductoParaDetalle>,
  ) {
    const lista: { tipo: string; tarifa: number | PhpDecimal; base: number; valor: number }[] = [];
    for (const f of await this.repositorio.impuestosPorTarifa(idFactura)) {
      const base = redondear(f.base ?? 0);
      lista.push({ tipo: 'iva', tarifa: entero(f.tarifaIva), base, valor: redondear(f.iva ?? 0) });
      if (entero(f.tarifaLocal) !== 0) {
        lista.push({
          tipo: 'impuesto',
          tarifa: entero(f.tarifaLocal),
          base,
          valor: redondear(f.impuestoLocal ?? 0),
        });
      }
    }

    // Impuestos adicionales (IBUA, ICL…): un JOIN de cada línea con extrafields
    // y con los impuestos ACTIVOS del producto, agrupado por tipo en el orden
    // en que aparecen (igual que apipos).
    const lineas = todas.filter((l) => l.extras !== null);
    const agrupados = new Map<
      number,
      { tipo: string; tarifa: number; base: number; valor: number }
    >();
    for (const l of lineas) {
      const activos =
        (l.idProducto ? productos.get(l.idProducto)?.impuestosExtra : undefined) ?? [];
      for (const ie of activos.filter((i) => i.activo)) {
        const campo = CAMPO_IMPUESTO_EXTRA[ie.tipo];
        const valor = campo ? (l.extras?.[campo] ?? 0) : 0;
        if (valor <= 0) continue;
        let grupo = agrupados.get(ie.tipo);
        if (!grupo) {
          grupo = {
            tipo: NOMBRE_IMPUESTO_EXTRA[ie.tipo] ?? 'Otros',
            tarifa: Number(ie.tarifa ?? 0),
            base: 0,
            valor: 0,
          };
          agrupados.set(ie.tipo, grupo);
        }
        grupo.base += l.totalSinIva ?? 0;
        grupo.valor += valor;
      }
    }
    let totalExtra = 0;
    for (const g of agrupados.values()) {
      lista.push({
        tipo: g.tipo,
        tarifa: new PhpDecimal(g.tarifa),
        base: redondear(g.base),
        valor: redondear(g.valor),
      });
      totalExtra += g.valor;
    }
    return { lista, totalExtra };
  }
}

/** `trim((string) $request->input($clave, ''))`. */
function textoEntrada(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number' || typeof valor === 'boolean')
    return valor === true ? '1' : valor === false ? '' : String(valor);
  return '';
}
