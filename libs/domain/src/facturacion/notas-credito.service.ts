import { HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConsultasPdoLegado } from '@erp/database';
import {
  AppConfig,
  laravelFilled,
  phpBooleano,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpJsonEncode,
  phpString,
  phpValorEnlazado,
} from '@erp/shared';
import { DetalleFacturaService, type FuentesDetalleFactura } from './detalle-factura.service.js';
import { crearNotaCredito, PARAMETROS_NOTA_CREDITO } from './venta-pos-nota-credito.js';

/** `(float) $valor` de PHP para lo que llega en la entrada. */
function phpFlotante(valor: unknown): number {
  if (typeof valor === 'number') return valor;
  if (typeof valor === 'boolean') return valor ? 1 : 0;
  if (typeof valor !== 'string') return 0;
  const m = /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(valor);
  return m ? Number(m[0]) : 0;
}

type Linea = Record<string, unknown>;
const primero = (l: Linea, ...claves: string[]) => {
  for (const c of claves) if (l[c] !== null && l[c] !== undefined) return l[c];
  return null;
};

/**
 * Línea en el formato que espera sp_pos_nota_credito_crear (mapearLineas de
 * apipos): valores positivos, el procedimiento les pone el signo.
 */
function mapearLinea(l: Linea) {
  return {
    idProduct: phpEnteroDeEntrada(l.idProduct ?? 0),
    cant: phpFlotante(l.cant ?? 0),
    precio: primero(l, 'precio'),
    tva_tx: primero(l, 'tva_tx'),
    nivelPrecioConIva: primero(l, 'nivelPrecioConIva'),
    nivelPrecioSinIva: primero(l, 'nivelPrecioSinIva'),
    lote: phpEsFalso(l.lote ?? null) ? null : l.lote,
    fk_plantilla: phpEnteroDeEntrada(l.fk_plantilla ?? 0),
    observaciones: primero(l, 'observaciones'),
    note: primero(l, 'note'),
    localtax1_tx: primero(l, 'localtax1_tx'),
    localtax1_type: primero(l, 'localtax1_type'),
    localtax2_tx: primero(l, 'localtax2_tx'),
    localtax2_type: primero(l, 'localtax2_type'),
    descuentoPorcentaje: primero(l, 'descuentoPorcentaje', 'discount'),
    precioUnitario: primero(l, 'precioUnitario', 'nivelPrecioSinIva'),
    precioUnitarioConIva: primero(l, 'precioUnitarioConIva', 'nivelPrecioConIva'),
    totalSinIva: primero(l, 'totalSinIva', 'precioTotalSinIva'),
    totalIva: primero(l, 'totalIva', 'ivaTotal', 'valorIva', 'ivaConDescuento'),
    totalConIva: primero(l, 'totalConIva', 'precioTotalConDescuento'),
    totalImpuestoLocal1: primero(l, 'totalImpuestoLocal1'),
    totalImpuestoLocal2: primero(l, 'totalImpuestoLocal2'),
    costoUnitario: primero(l, 'costoUnitario'),
    ibua: primero(l, 'ibua'),
    icl: primero(l, 'icl'),
    adv: primero(l, 'adv'),
    icui: primero(l, 'icui'),
    impuestoConsumo: primero(l, 'impuestoConsumo'),
    otrosImpuestos: primero(l, 'otrosImpuestos'),
    retefuente: primero(l, 'retefuente'),
    reteica: primero(l, 'reteica'),
    reteiva: primero(l, 'reteiva'),
    ventilation_retefuente: primero(l, 'ventilation_retefuente'),
    ventilation_reteica: primero(l, 'ventilation_reteica'),
    ventilation_reteiva: primero(l, 'ventilation_reteiva'),
    tarifa_retencion_aplicada: primero(l, 'tarifa_retencion_aplicada'),
    base_retencion_aplicada: primero(l, 'base_retencion_aplicada'),
  };
}

const esArreglo = (v: unknown): v is unknown[] | Record<string, unknown> =>
  v !== null && typeof v === 'object';
/** `$v ?: null`. */
const oNulo = (v: unknown) => (phpEsFalso(v) ? null : v);

/** Mensaje de MySQL (SIGNAL del procedimiento) sin la consulta ni sus valores. */
function mensajeMysql(error: unknown): string {
  for (let e = error, i = 0; e && typeof e === 'object' && i < 5; i++) {
    const { sqlMessage } = e as { sqlMessage?: unknown };
    if (typeof sqlMessage === 'string') return sqlMessage;
    e = (e as { cause?: unknown }).cause;
  }
  return 'Error al crear la nota crédito.';
}

/** Notas crédito del POS (NotaCreditoService de apipos). */
@Injectable()
export class NotasCreditoService {
  constructor(
    private readonly consultas: ConsultasPdoLegado,
    private readonly detalle: DetalleFacturaService,
    private readonly config: AppConfig,
  ) {}

  /**
   * Portado de NotaCreditoService::crear (apipos): arma los 21 parámetros de
   * sp_pos_nota_credito_crear y responde el detalle de la nota creada.
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - candado por `refLocal`: el procedimiento busca la nota por ref_local
   *   antes de crearla, y dos reenvíos simultáneos creaban dos notas;
   * - READ COMMITTED (como la venta POS);
   * - un error del procedimiento responde 500 con el mensaje de MySQL, sin la
   *   consulta ni sus parámetros (apipos devolvía el SQL completo).
   */
  async crear(entrada: Record<string, unknown>, idUsuario: number, fuentes: FuentesDetalleFactura) {
    const lineas = entrada.lines;
    const metodosPago = entrada.metodoPago;
    const parametros = [
      laravelFilled(entrada, 'idTercero') ? phpEnteroDeEntrada(entrada.idTercero) : null,
      laravelFilled(entrada, 'idFacture') ? phpEnteroDeEntrada(entrada.idFacture) : null,
      oNulo(entrada.ref),
      esArreglo(lineas)
        ? phpJsonEncode(
            Object.values(lineas).map((l) => mapearLinea(esArreglo(l) ? (l as Linea) : {})),
          )
        : null,
      laravelFilled(entrada, 'tipo_factura')
        ? String(phpValorEnlazado(entrada.tipo_factura))
        : null,
      entrada.refLocal ?? null,
      oNulo(entrada.fk_caja_local),
      esArreglo(metodosPago) ? phpJsonEncode(metodosPago) : null,
      phpEnteroDeEntrada(entrada.fk_bank_terminal ?? 0),
      phpEnteroDeEntrada(entrada.idwarehouse ?? 0),
      oNulo(entrada.notaPrivada),
      idUsuario,
      phpBooleano(entrada.numeracionLocal),
      entrada.numNcLocal ?? null,
      laravelFilled(entrada, 'consecutivoLocal')
        ? phpEnteroDeEntrada(entrada.consecutivoLocal)
        : null,
      entrada.cufeLocal ?? null,
      entrada.qrLocal ?? null,
      entrada.resolucionLocal ?? null,
      entrada.resolucionNumeroLocal ?? null,
      entrada.softwareIdLocal ?? null,
      entrada.fechaNcLocal ?? null,
    ].map((v) => (typeof v === 'boolean' ? v : phpValorEnlazado(v)));

    const refLocal = phpString(entrada.refLocal);
    let resultado: Record<string, unknown>;
    try {
      resultado = this.config.ventaPosNativa
        ? // Etapa 12: la nota crédito en TypeScript (sin procedimientos), mismo candado y respuesta.
          {
            ...(await this.consultas.sesion(async (s) => {
              await s.bloquear(`nota-credito:${refLocal}`, 15);
              return crearNotaCredito(
                s,
                Object.fromEntries(
                  PARAMETROS_NOTA_CREDITO.map((nombre, i) => [nombre, parametros[i]]),
                ) as Parameters<typeof crearNotaCredito>[1],
              );
            })),
          }
        : await this.consultas.llamarProcedimientoConBloqueo(
            'sp_pos_nota_credito_crear',
            parametros,
            `nota-credito:${refLocal}`,
          );
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new HttpException(
        { status: 0, message: mensajeMysql(error) },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const idFactura = resultado.idFactura;
    if (idFactura === null || idFactura === undefined || phpEnteroDeEntrada(idFactura) <= 0) {
      throw new HttpException(resultado, HttpStatus.BAD_REQUEST);
    }
    return this.detalle.datosFactura(phpEnteroDeEntrada(idFactura), fuentes);
  }
}
