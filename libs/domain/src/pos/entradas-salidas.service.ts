import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConsultasPdoLegado, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  AppConfig,
  carbonParse,
  Decimal,
  exigirAccesoAUsuario,
  fechaDelPosEnHoraLocal,
  formatearFechaHora,
  laravelFilled,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  phpJsonEncode,
  phpValorEnlazado,
  Reloj,
} from '@erp/shared';
import {
  DocumentosCajaRepositorio,
  type ResultadoProcedimiento,
} from './documentos-caja.repositorio.js';
import { textoRecortado } from './entrada.js';
import { crearEntradaSalida } from './entradas-salidas-nativa.js';
import { crearReciboCaja } from './recibo-caja-nativo.js';

/**
 * Candado de numeración compartido por las entradas/salidas y los recibos de
 * caja: los dos procedimientos numeran con MAX()+1 (ES…, RC…, CE…) y la
 * verificación de duplicados por refLocal no tiene índice único.
 */
const CANDADO_DOCUMENTOS = 'documentos-caja-pos';

/** Mensaje de éxito de sp_pos_recibo_caja_crear (también la respuesta de un reintento, B49). */
const MENSAJE_RECIBO_CREADO =
  'Recibo de caja creado, validado y con entrada de caja registrada correctamente.';

/** `abort(401, $mensaje)` de apipos: { message } con status 401. */
const rechazo = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** `json_encode($valor)` o null. */
const jsonNulable = (valor: unknown) =>
  valor === null || valor === undefined ? null : phpJsonEncode(valor);

/** `(float) $valor` como número para el JSON del procedimiento. */
const decimalPhp = (valor: unknown) => Decimal.desdeValorPhp(valor ?? 0).aNumero();

const esListaConElementos = (valor: unknown) =>
  (Array.isArray(valor) && valor.length > 0) ||
  (valor !== null && typeof valor === 'object' && Object.keys(valor).length > 0);

@Injectable()
export class EntradasSalidasService {
  private readonly logger = new Logger(EntradasSalidasService.name);

  constructor(
    private readonly documentos: DocumentosCajaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly consultas: ConsultasPdoLegado,
    private readonly config: AppConfig,
  ) {}

  /**
   * POST entradasalidas/create (createApp de apipos): registra una entrada (1)
   * o salida (2) de caja con `sp_pos_entrada_salida_crear`, que también genera
   * el documento contable si trae `fk_product`.
   *
   * Corrige apipos:
   * - Concurrencia (ADR 0004): el CALL corre con el candado de numeración;
   *   dos movimientos simultáneos ya no reciben el mismo consecutivo ES…/RC…/CE…
   *   ni un reintento duplica el movimiento.
   * - S7: `fk_usuario` debe ser el usuario de la DOLAPIKEY o un administrador.
   * - Si el procedimiento falla, la respuesta no expone el error de MySQL (queda
   *   en el log); apipos devolvía el mensaje de la excepción.
   */
  async crear(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<ResultadoProcedimiento> {
    const tipo = phpEnteroDeEntrada(entrada.tipo ?? 0);
    if (tipo !== 1 && tipo !== 2) {
      throw rechazo("El campo 'tipo' debe ser 1 (entrada) o 2 (salida).");
    }
    const idUsuario = phpEnteroDeEntrada(entrada.fk_usuario ?? null);
    if (idUsuario !== 0) exigirAccesoAUsuario(actual, idUsuario);

    // Mismo JSON que arma apipos, en el mismo orden de claves.
    const datos = {
      monto: decimalPhp(entrada.monto),
      tipo,
      fk_usuario: idUsuario,
      fk_client: phpEnteroDeEntrada(entrada.fk_client ?? 0),
      descripcion: textoRecortado(entrada.descripcion ?? ''),
      facturas_afectadas:
        entrada.facturas_afectadas === undefined ? [] : entrada.facturas_afectadas,
      refLocal: textoRecortado(entrada.refLocal ?? ''),
      fk_caja_local: textoRecortado(entrada.fk_caja_local ?? ''),
      fk_product: phpEnteroDeEntrada(entrada.fk_product ?? 0),
      metodos_pago: entrada.metodos_pago ?? null,
    };

    const resultado = await this.llamar('sp_pos_entrada_salida_crear', async () =>
      this.config.ventaPosNativa
        ? // Etapa 14: en TypeScript (sin procedimientos), mismo candado, JSON y respuesta.
          {
            ...(await this.consultas.sesion(async (s) => {
              await s.bloquear(CANDADO_DOCUMENTOS, 5);
              return crearEntradaSalida(s, phpJsonEncode(datos));
            })),
          }
        : this.transacciones.conBloqueo(CANDADO_DOCUMENTOS, (db) =>
            this.documentos.crearEntradaSalida(db, phpJsonEncode(datos)),
          ),
    );
    if (
      phpEnteroDeEntrada(resultado.id ?? 0) <= 0 ||
      phpEnteroDeEntrada(resultado.status ?? 1) !== 0
    ) {
      throw new HttpException(resultado, HttpStatus.BAD_REQUEST);
    }
    return resultado;
  }

  /**
   * POST integros/contabilidad/crearReciboCajaPOS (crearReciboCaja de apipos):
   * recibo de caja (1 abono a factura, 2 anticipo, 3 libre) con
   * `sp_pos_recibo_caja_crear`, que numera, contabiliza, abona y ajusta el cupo.
   * Ojo: este procedimiento responde `status: 1` cuando sale bien.
   *
   * Corrige apipos: mismo candado de numeración que las entradas/salidas (el
   * consecutivo RC… es compartido), S7 sobre `fk_user` y sin exponer el error
   * de MySQL.
   */
  async crearReciboCaja(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<ResultadoProcedimiento> {
    const tipo = phpEnteroDeEntrada(entrada.tipo ?? 0);
    const { amount, metodos_pago: metodosPago, facturas, lineas_libres: lineasLibres } = entrada;

    if (phpEsFalso(entrada.fk_soc)) throw rechazo("El campo 'fk_soc' es obligatorio.");
    if (tipo !== 1 && tipo !== 2 && tipo !== 3) {
      throw rechazo("El campo 'tipo' debe ser 1 (abono), 2 (anticipo) o 3 (libre).");
    }
    if (!phpEsNumerico(amount) || decimalPhp(amount) <= 0) {
      throw rechazo("El campo 'amount' es obligatorio y debe ser mayor a 0.");
    }
    if (!esListaConElementos(metodosPago)) {
      throw rechazo("El campo 'metodos_pago' es obligatorio.");
    }
    if (tipo === 1 && !esListaConElementos(facturas)) {
      throw rechazo("El campo 'facturas' es obligatorio cuando 'tipo' es 1 (abono).");
    }
    if (tipo === 3 && !esListaConElementos(lineasLibres)) {
      throw rechazo("El campo 'lineas_libres' es obligatorio cuando 'tipo' es 3 (libre).");
    }
    if (phpEsFalso(entrada.fk_user)) throw rechazo("El campo 'fk_user' es obligatorio.");
    const idUsuario = phpEnteroDeEntrada(entrada.fk_user);
    exigirAccesoAUsuario(actual, idUsuario);

    const datos = {
      fk_soc: phpEnteroDeEntrada(entrada.fk_soc),
      // Corrige B51: la clave va solo si el POS la trae; `null` hacía fallar el procedimiento
      // ("Invalid JSON value for CAST to DOUBLE") y el recibo respondía error.
      ...(laravelFilled(entrada, 'tipo_fk_soc')
        ? { tipo_fk_soc: phpEnteroDeEntrada(entrada.tipo_fk_soc) }
        : {}),
      tipo,
      amount: decimalPhp(amount),
      observacion: textoRecortado(entrada.observacion ?? ''),
      metodos_pago: metodosPago,
      lineas_libres: tipo === 3 ? lineasLibres : null,
      facturas: tipo === 1 ? facturas : null,
      fk_user: idUsuario,
      refLocal: textoRecortado(entrada.refLocal ?? ''),
      fk_caja_local: textoRecortado(entrada.fk_caja_local ?? ''),
      fk_client: phpEnteroDeEntrada(entrada.fk_client ?? 0),
    };

    const json = phpJsonEncode(datos);
    const resultado = await this.llamar('sp_pos_recibo_caja_crear', async () =>
      this.config.ventaPosNativa
        ? // Etapa 15: en TypeScript (sin procedimientos), mismo candado, JSON y respuesta.
          {
            ...(await this.consultas.sesion(async (s) => {
              await s.bloquear(CANDADO_DOCUMENTOS, 5);
              return (await this.reciboRepetido(datos)) ?? crearReciboCaja(s, json);
            })),
          }
        : this.transacciones.conBloqueo(
            CANDADO_DOCUMENTOS,
            async (db) =>
              (await this.reciboRepetido(datos)) ?? this.documentos.crearReciboCaja(db, json),
          ),
    );
    if (phpEnteroDeEntrada(resultado.status ?? 0) !== 1) {
      throw new HttpException(resultado, HttpStatus.BAD_REQUEST);
    }
    return resultado;
  }

  /**
   * Corrige B49: un reintento del POS (mismo refLocal) creaba otro recibo de caja con su
   * contabilidad, pagos y cupo. Se llama con el candado de documentos tomado (el recibo anterior
   * ya confirmó) y devuelve el mismo recibo con la misma fila que la primera vez, o null.
   */
  private async reciboRepetido(datos: {
    refLocal: string;
    fk_soc: number;
  }): Promise<ResultadoProcedimiento | null> {
    if (datos.refLocal === '') return null;
    const previo = await this.documentos.reciboPorRefLocal(datos.refLocal, datos.fk_soc);
    if (!previo) return null;
    this.logger.log({ idRecibo: previo.idRecibo }, 'Recibo de caja repetido por refLocal');
    return {
      idRecibo: previo.idRecibo,
      ref: previo.ref,
      status: 1,
      message: MENSAJE_RECIBO_CREADO,
      idEntradaCaja: previo.idEntradaCaja,
      refEntradaCaja: previo.refEntradaCaja,
      docContableStatus: null,
      docContableMessage: null,
      docContableId: null,
      tipoDocContable: null,
    };
  }

  /**
   * POST pos/backup/entradaSalida (backupEntradaSalida de apipos): guarda o
   * actualiza la copia del movimiento tal como lo mandó el POS.
   *
   * Corrige apipos: `fecha` se guarda en hora local (con zona se convierte) y
   * una fecha inválida queda NULL (apipos fallaba con 500 y se perdía el
   * respaldo); `fecha_recibido` en hora local de erp-node (apipos: NOW() de MySQL).
   */
  async respaldar(entrada: Record<string, unknown>): Promise<{ ok: true }> {
    const refLocal = textoRecortado(entrada.refLocal ?? '');
    if (refLocal === '') throw rechazo("El campo 'refLocal' es obligatorio.");

    const entero = (clave: string) =>
      laravelFilled(entrada, clave) ? phpEnteroDeEntrada(entrada[clave]) : null;
    const textoFecha = typeof entrada.fecha === 'string' ? entrada.fecha : null;
    const fecha = textoFecha === null ? null : carbonParse(textoFecha);

    await this.documentos.respaldarEntradaSalida({
      refLocal,
      monto: laravelFilled(entrada, 'monto')
        ? Decimal.desdeValorPhp(entrada.monto).toString()
        : null,
      tipo: entero('tipo'),
      fkUsuario: entero('fkUsuario'),
      fkClient: entero('fkClient'),
      nombreCliente: phpValorEnlazado(entrada.nombreCliente),
      descripcion: phpValorEnlazado(entrada.descripcion),
      facturasAfectadasJson: jsonNulable(entrada.facturasAfectadas),
      fecha:
        fecha === null || textoFecha === null
          ? null
          : fechaDelPosEnHoraLocal(textoFecha, this.reloj.ahora()),
      idServicio: entero('idServicio'),
      metodoPagoJson: jsonNulable(entrada.metodoPago),
      datosServerJson: jsonNulable(entrada.datosServer),
      fechaRecibido: formatearFechaHora(this.reloj.ahora()),
    });
    return { ok: true };
  }

  /**
   * Ejecuta el procedimiento. Si falla (error de MySQL), lo registra en el log
   * y responde 500 { status: 0, message } sin el detalle interno.
   */
  private async llamar(
    procedimiento: string,
    trabajo: () => Promise<ResultadoProcedimiento>,
  ): Promise<ResultadoProcedimiento> {
    try {
      return await trabajo();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error({ err: error, procedimiento }, 'Falló el procedimiento de caja');
      throw new HttpException(
        { status: 0, message: 'No se pudo registrar el documento de caja.' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
