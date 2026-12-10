import { Injectable } from '@nestjs/common';
import {
  exigirAccesoAUsuario,
  formatearFecha,
  PhpDecimal,
  type PhpJson,
  phpBooleano,
  phpEntero,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  phpJsonDecode,
  phpString,
  phpTrim,
  Reloj,
  type UsuarioConRol,
} from '@erp/shared';
import { FacturasPosRepositorio } from './facturas-pos.repositorio.js';
import {
  type FiltroListadoFacturas,
  ListadoFacturasRepositorio,
} from './listado-facturas.repositorio.js';

/**
 * Consultas de otros dominios para el listado (pos, terceros y productos
 * dependen de facturación). Las arma el controlador.
 */
export interface FuentesListadoFacturas {
  clientes(
    ids: number[],
  ): Promise<Map<number, { nombre: string | null; documento: string | null }>>;
  productos(ids: number[]): Promise<Map<number, { ref: string; etiqueta: string }>>;
  /** rowid de los productos cuyo label, descripción, ref o código de barras contienen el texto. */
  productosQueContienen(texto: string): Promise<number[]>;
  /** rowid de las aperturas con ese ref_local y/o abiertas (estado 1). */
  aperturas(filtro: { refLocal?: string; abiertas?: boolean }): Promise<number[]>;
  /** ref_local de esas aperturas. */
  refLocalesDeAperturas(ids: number[]): Promise<Map<number, string | null>>;
}

/** `(int) $valor` de PHP para un valor de json_decode. */
function enteroJson(valor: PhpJson | undefined): number {
  if (valor === undefined || valor === null || valor === false) return 0;
  if (valor === true) return 1;
  if (valor instanceof PhpDecimal) return Math.trunc(valor.valor) || 0;
  if (valor instanceof Map) return valor.size > 0 ? 1 : 0;
  if (typeof valor === 'bigint') return Number(valor);
  return phpEntero(valor);
}

/** `array_merge($linea, ['metodo' => $m])`: las claves enteras se renumeran desde 0. */
function conMetodo(linea: PhpJson, metodo: string): Map<number | string, PhpJson> {
  const resultado = new Map<number | string, PhpJson>();
  let siguiente = 0;
  if (linea instanceof Map) {
    for (const [clave, valor] of linea) {
      resultado.set(typeof clave === 'number' ? siguiente++ : clave, valor);
    }
  }
  resultado.set('metodo', metodo);
  return resultado;
}

const entero = (n: number | null | undefined) => Math.trunc(n ?? 0) || 0;
/** `(float)`: se escribe como json_encode de PHP. */
const flotante = (n: number | null | undefined) => new PhpDecimal(n ?? 0);

/** Listado de facturas del POS (FacturacionService::listarApp de apipos). */
@Injectable()
export class ListadoFacturasService {
  constructor(
    private readonly repositorio: ListadoFacturasRepositorio,
    private readonly facturasPos: FacturasPosRepositorio,
    private readonly reloj: Reloj,
  ) {}

  /** Referencia de cada factura de venta pedida (para enlazarla desde otros documentos). */
  async refsPorIds(ids: number[]): Promise<Map<number, string>> {
    const filas = await this.repositorio.refsPorIds([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.ref]));
  }

  /**
   * Portado de FacturacionService::listarApp (apipos), que atiende
   * facturepos/facturesPerUser, facturepos/facturesPerProduct y pos/factures/list.
   *
   * Corrige apipos (ADR 0008):
   * - S7: `byUser` debe ser el usuario de la DOLAPIKEY o un administrador
   *   (403); apipos listaba las facturas de cualquier vendedor;
   * - una factura sin extrafields ya no tumba el listado (apipos leía
   *   `extrafields->fk_apertura` sin `?->` y respondía 500): sale con null;
   * - un `metodoPago` guardado que no es una lista ya no da 500: sale vacío.
   */
  async listar(
    entrada: Record<string, unknown>,
    usuario: UsuarioConRol,
    fuentes: FuentesListadoFacturas,
  ) {
    const idVendedor = phpEnteroDeEntrada(entrada.byUser ?? 0);
    const idCliente = !phpEsFalso(entrada.socid)
      ? phpEnteroDeEntrada(entrada.socid)
      : phpEnteroDeEntrada(entrada.byIdClient ?? 0);
    const producto = phpTrim(phpString(entrada.producto));
    const cajaLocal = phpTrim(phpString(entrada.fk_caja_local));
    const cerrado = phpBooleano(entrada.cerrado);
    const limite = phpEnteroDeEntrada(entrada.limit ?? 0);
    const idFactura = phpEnteroDeEntrada(entrada.facid ?? 0);
    const conItems = phpBooleano(entrada.items);

    if (idVendedor !== 0) exigirAccesoAUsuario(usuario, idVendedor);

    const filtro: FiltroListadoFacturas = { provisional: phpBooleano(entrada.provisional) };
    if (idVendedor !== 0) filtro.idAutor = idVendedor;
    if (idCliente !== 0) {
      filtro.idCliente = idCliente;
      filtro.limite = 50;
    }
    if (idFactura !== 0) filtro.idFactura = idFactura;
    // Laravel ignora un limit negativo.
    if (limite > 0) filtro.limite = limite;
    if (cajaLocal !== '' || cerrado) {
      filtro.idsAperturas = await fuentes.aperturas({
        ...(cajaLocal !== '' ? { refLocal: cajaLocal } : {}),
        ...(cerrado ? { abiertas: true } : {}),
      });
    }
    if (producto !== '') filtro.idsProductos = await fuentes.productosQueContienen(producto);

    const filas = await this.repositorio.facturas(filtro);
    if (filas.length === 0) {
      return {
        rows: 0,
        factures: [],
        mensaje: 'No se encontraron facturas con los filtros indicados',
      };
    }

    const ids = filas.map((f) => f.id);
    const [cuentas, domicilios, conteos, clientes, cajas, lineas] = await Promise.all([
      this.facturasPos.todasLasCuentas(),
      this.repositorio.domicilios(ids),
      this.repositorio.conteoLineas(ids),
      fuentes.clientes(filas.map((f) => f.idCliente)),
      fuentes.refLocalesDeAperturas(filas.flatMap((f) => (f.idApertura ? [f.idApertura] : []))),
      conItems ? this.repositorio.lineas(ids) : Promise.resolve([]),
    ]);
    const productos = conItems
      ? await fuentes.productos(lineas.flatMap((l) => (l.idProducto ? [l.idProducto] : [])))
      : new Map<number, { ref: string; etiqueta: string }>();
    const hoy = formatearFecha(this.reloj.ahora());

    const factures = filas.map((f) => {
      const tipoFac = f.tipoFac;
      const esTipo = (n: number) =>
        tipoFac !== null && phpEsNumerico(tipoFac) && Number(phpTrim(tipoFac)) === n;
      const tipo = f.type === 2 ? 'NC' : esTipo(1) ? 'F' : esTipo(2) ? 'P' : esTipo(3) ? 'B' : '';
      const decodificado = phpJsonDecode(f.metodoPago ?? '');
      const metodoPago =
        decodificado instanceof Map
          ? [...decodificado.values()].map((linea) => {
              const id = enteroJson(linea instanceof Map ? linea.get('idMetodo') : undefined);
              const cuenta = cuentas.find((c) => c.id === id);
              return conMetodo(linea, cuenta?.nombre ?? 'Método no encontrado');
            })
          : [];
      const domicilio = domicilios.get(f.id);
      const conteo = conteos.get(f.id) ?? { lineas: 0, deDomicilio: 0 };
      const cliente = clientes.get(f.idCliente);
      const soloDomicilio = conteo.lineas === 1 && conteo.deDomicilio === 1;
      return {
        rowid: f.id,
        ref: f.ref,
        date_valid: f.fecha ?? hoy,
        total_iva: entero(f.totalIva),
        total_sin_iva: entero(f.totalSinIva),
        total_con_iva: entero(f.total),
        type: tipo,
        metodoPago,
        domicilio: domicilio !== undefined,
        domiDireccion: domicilio?.direccion ?? '',
        domiTelefono: domicilio?.telefono ?? '',
        domiBolsas: domicilio?.bolsas ?? 0,
        domiObservaciones: domicilio?.detalle ?? '',
        domiTipo: domicilio?.idTipo ?? 0,
        domiTipoDescripcion: domicilio?.tipo ?? '',
        esFactura: f.type === 0,
        fk_apertura: f.idApertura,
        ref_local: f.refLocal,
        fk_soc: f.idCliente,
        nombreCliente: cliente ? `${cliente.nombre ?? ''}(${cliente.documento ?? ''})` : null,
        fk_caja_local: (f.idApertura ? cajas.get(f.idApertura) : null) ?? '',
        notaPrivada: f.notaPrivada ?? '',
        genera_domicilio: !soloDomicilio,
        items: conItems
          ? lineas
              .filter((l) => l.idFactura === f.id)
              .map((l) => {
                const p = l.idProducto ? productos.get(l.idProducto) : undefined;
                return {
                  rowid: l.rowid,
                  fk_product: l.idProducto ?? 0,
                  ref: p?.ref ?? '',
                  label: p?.etiqueta ?? l.label,
                  description: l.description,
                  qty: flotante(l.qty),
                  price: entero(l.price),
                  subprice: entero(l.subprice),
                  price_ttc: entero(l.subpriceTtc),
                  tva_tx: flotante(l.tvaTx),
                  tipo_descuento: l.tipoDescuento ?? '0',
                  remise_percent: flotante(l.remisePercent),
                  monto_descuento: entero(l.montoDescuento),
                  total_ht: entero(l.totalHt),
                  total_tva: entero(l.totalTva),
                  total_ttc: entero(l.totalTtc),
                  icui: entero(l.icui),
                  ibua: entero(l.ibua),
                  icl: entero(l.icl),
                  adv: entero(l.adv),
                  otros_impuestos: entero(l.otrosImpuestos),
                  fk_plantilla_override: l.idPlantilla ?? 0,
                  plantilla:
                    l.plantillaId !== null ? { rowid: l.plantillaId, ref: l.plantillaRef } : null,
                };
              })
          : [],
      };
    });
    return { rows: factures.length, pages: 1, factures };
  }
}
