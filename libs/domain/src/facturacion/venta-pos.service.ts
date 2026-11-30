import { setTimeout as esperar } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import {
  phpEnteroDeEntrada,
  type PhpJson,
  phpJsonDecode,
  phpString,
  phpTrim,
  AppConfig,
  Reloj,
} from '@erp/shared';
import { VentaPosNativa } from './venta-pos-nativa.js';
import { lineasParaSp, lineasSinTotales, parametrosVentaPos } from './venta-pos.parametros.js';
import { type MarcasCotizacion, VentaPosRepositorio } from './venta-pos.repositorio.js';

/** Respuesta para el POS: status HTTP y cuerpo (JSON del procedimiento). */
export interface RespuestaVentaPos {
  status: number;
  cuerpo: PhpJson | never[];
}

/** Razón del procedimiento → status HTTP (lo que no puede decidir MySQL). */
const STATUS_POR_RAZON: Record<string, number> = {
  REQUIRED_FIELD: 401,
  FACTURAS_VENCIDAS: 406,
  CUPO_EXCEDIDO: 407,
  DUPLICATE_NUMBERING: 409,
  REJECTED: 409,
  AUTH_ERROR: 400,
};

/** Errores de bloqueo que el procedimiento devuelve como mensaje (ya hizo ROLLBACK). */
const ERROR_DE_BLOQUEO = /Error SQL \[40001\]|Deadlock found|Lock wait timeout exceeded/i;
const INTENTOS = 3;

@Injectable()
export class VentaPosService {
  private readonly logger = new Logger(VentaPosService.name);

  constructor(
    private readonly ventas: VentaPosRepositorio,
    private readonly reloj: Reloj,
    private readonly nativa: VentaPosNativa,
    private readonly config: AppConfig,
  ) {}

  /**
   * POST /api.php/integrospos/pos/ticket/payment (validarFacturaPos de apipos):
   * crea, actualiza o valida la venta con `sp_pos_validar_factura_pos`.
   *
   * Corrige apipos (docs/analisis-venta-pos.md):
   * - READ COMMITTED en la sesión del procedimiento (mitad del arreglo de los
   *   deadlocks; la otra mitad es el bloqueo ordenado de productos en
   *   sp_pos_crear_ticket_v1, sql/propuestas-apipos/).
   * - H8: un deadlock o lock wait timeout se reintenta (hasta 3 veces): el
   *   procedimiento ya hizo ROLLBACK y liberó el número. apipos se lo mostraba
   *   al cajero como error.
   * - Un reenvío simultáneo de la misma venta (mismo refLocal) espera al
   *   primero en vez de crear una factura duplicada (H2: sin índice único).
   * - H5: no se escribe el CALL con los datos del cliente en un log.
   * - `fecha` en hora local; una línea sin `lote` ya no es un 500.
   */
  async validar(entrada: Record<string, unknown>): Promise<RespuestaVentaPos> {
    const lineas = lineasParaSp(entrada.lines);
    const sinTotales = lineasSinTotales(entrada.lines);
    if (sinTotales > 0) {
      // B37: se calculan aquí (lineasParaSp). apipos guardaba el cuerpo completo; aquí solo
      // lo necesario para ubicar al POS que todavía no manda los totales.
      this.logger.warn(
        { lineasSinTotales: sinTotales, usuario: entrada.employeeId },
        'Venta con líneas sin totales: se calcularon en el servidor',
      );
    }

    const refLocal = phpTrim(phpString(entrada.refLocal ?? ''));
    const parametros = parametrosVentaPos(entrada, lineas, this.reloj.ahora());
    await this.marcarCotizacion(entrada, refLocal);

    for (let intento = 1; ; intento++) {
      let resultado;
      try {
        resultado = this.config.ventaPosNativa
          ? await this.nativa.validar(parametros, refLocal)
          : await this.ventas.validar(parametros, refLocal);
      } catch (error) {
        // H8 (venta nativa): un deadlock lanza la excepción; se reintenta la venta completa.
        const codigo = (error as { code?: string }).code;
        if (
          (codigo === 'ER_LOCK_DEADLOCK' || codigo === 'ER_LOCK_WAIT_TIMEOUT') &&
          intento < INTENTOS
        ) {
          this.logger.warn({ intento, refLocal }, 'Venta reintentada por bloqueo de la base');
          await esperar(50 * 2 ** intento + Math.random() * 50);
          continue;
        }
        throw error;
      }
      const { reason, responseJson } = resultado;
      // json_decode(...) ?? []
      const cuerpo = phpJsonDecode(responseJson ?? '{}') ?? [];
      if (reason === 'OK') return { status: 200, cuerpo };

      const mensaje = cuerpo instanceof Map ? phpString(cuerpo.get('message') ?? '') : '';
      if (reason === 'AUTH_ERROR' && ERROR_DE_BLOQUEO.test(mensaje) && intento < INTENTOS) {
        this.logger.warn({ intento, refLocal }, 'Venta reintentada por bloqueo de la base');
        await esperar(50 * 2 ** intento + Math.random() * 50);
        continue;
      }
      this.logger.warn({ razon: reason, refLocal }, 'Venta rechazada por el procedimiento');
      return { status: STATUS_POR_RAZON[reason ?? ''] ?? 400, cuerpo };
    }
  }

  /** bloqueoUsuario / enPedido: solo los que vienen y si hay refLocal (como apipos). */
  private async marcarCotizacion(entrada: Record<string, unknown>, refLocal: string) {
    const marcas: MarcasCotizacion = {};
    if ('bloqueoUsuario' in entrada) {
      marcas.bloqueoUsuario = phpEnteroDeEntrada(entrada.bloqueoUsuario);
    }
    if ('enPedido' in entrada) {
      const enPedido = phpEnteroDeEntrada(entrada.enPedido);
      marcas.enPedido = enPedido === 0 ? null : enPedido;
    }
    if (refLocal !== '' && Object.keys(marcas).length > 0) {
      await this.ventas.marcarCotizacion(refLocal, marcas);
    }
  }
}
