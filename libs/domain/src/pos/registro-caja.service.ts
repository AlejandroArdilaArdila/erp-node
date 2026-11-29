import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { exigirAccesoAUsuario, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  Decimal,
  fechaDelPosEnHoraLocal,
  formatearFechaHora,
  phpEnteroDeEntrada,
  phpEsFalso,
  type PhpJson,
  phpJsonDecode,
  phpJsonEncode,
  Reloj,
} from '@erp/shared';
import { type AperturaPorRef, AperturasRepositorio } from './aperturas.repositorio.js';
import { textoRecortado } from './entrada.js';

/** Respuesta de POST cashcontrol/aperturaCaja (contrato apipos). */
export type AperturaLegado =
  | {
      status: 0;
      message: 'Apertura de caja ya existe';
      rowid: number;
      fk_user: number;
      fecha_apertura: string;
      base: number;
      estado: number;
      ref_local: string | null;
      id_almacen: number;
      id_turno: number;
    }
  | {
      status: 0;
      message: 'Apertura de caja registrada correctamente';
      fk_user: number;
      fecha_apertura: string;
      base: number;
      estado: 1;
      ref_local: string;
      id_almacen: number;
      id_turno: number;
      fk_apertura: number;
    };

/** Respuesta de POST cashcontrol/cajaObservacion (contrato apipos). */
export interface ObservacionLegado {
  status: 0;
  message: 'Observación registrada correctamente';
  /** El historial completo, como lo devuelve json_encode de PHP. */
  observacion: Map<number | string, PhpJson>;
}

const error = (status: HttpStatus, texto: string) => new HttpException({ error: texto }, status);

/** `$log[] = $x` de PHP: la siguiente clave entera (la mayor + 1, o 0). */
function agregarAlFinal(log: Map<number | string, PhpJson>, valor: PhpJson): void {
  const enteras = [...log.keys()].filter((k): k is number => typeof k === 'number');
  log.set(enteras.length === 0 ? 0 : Math.max(...enteras, -1) + 1, valor);
}

/**
 * Escrituras de la caja del POS: apertura y observaciones (el cierre va aparte).
 * Réplicas corregidas de AperturaCierreService de apipos (ADR 0004 y 0008).
 */
@Injectable()
export class RegistroCajaService {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * POST cashcontrol/aperturaCaja (entradaCaja de apipos).
   *
   * - Con `fk_caja_local` que ya existe → devuelve la apertura existente (el
   *   POS reintenta las peticiones de su cola de sincronización).
   * - Sin `fk_caja_local` → 403 si el usuario ya tiene una caja abierta.
   * - Si no, crea la apertura.
   *
   * Corrige apipos:
   * - Concurrencia (ADR 0004): todo ocurre con un candado por usuario que se
   *   libera después del commit; dos reintentos simultáneos ya no crean dos
   *   aperturas (apipos no tenía índice único ni bloqueo).
   * - Revisa la caja abierta de `fk_user`, el usuario que se guarda (apipos
   *   revisaba `idTerminal`). Sin `fk_user` → 400 (apipos fallaba al insertar NULL).
   * - S7: `fk_user` debe ser el usuario de la DOLAPIKEY o un administrador.
   * - `fecha` con zona horaria se convierte a hora local.
   * - Sin `fk_caja_local` guarda NULL y no '' (para el índice único propuesto
   *   en sql/2026-11-29_aperturas-ref-local-unico.sql); la respuesta sigue con ''.
   * - `base` se guarda redondeada a pesos (la columna es INT) y se responde así.
   */
  async abrir(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<AperturaLegado> {
    const refLocal = textoRecortado(entrada.fk_caja_local ?? '');
    const idUsuario = phpEnteroDeEntrada(entrada.fk_user ?? 0);
    if (!idUsuario) throw error(HttpStatus.BAD_REQUEST, 'El campo fk_user es requerido');
    exigirAccesoAUsuario(actual, idUsuario);

    const fecha = fechaDelPosEnHoraLocal(entrada.fecha, this.reloj.ahora());
    const dispositivo = phpEsFalso(entrada.deviceid) ? '' : textoRecortado(entrada.deviceid);
    const base = Math.round(Decimal.desdeValorPhp(entrada.base ?? 0).aNumero());
    const idAlmacen = phpEnteroDeEntrada(entrada.id_almacen ?? 0);
    const idTurno = phpEnteroDeEntrada(entrada.id_turno ?? 0);

    return this.transacciones.ejecutarConBloqueo(`apertura-caja:${idUsuario}`, async (tx) => {
      if (refLocal !== '') {
        const existente = await this.aperturas.completaPorRefLocal(tx, refLocal);
        if (existente) {
          exigirAccesoAUsuario(actual, existente.idUsuario);
          return this.respuestaExistente(existente);
        }
      } else {
        const abierta = await this.aperturas.fechaDeAbierta(tx, idUsuario);
        if (abierta !== null) {
          throw error(HttpStatus.FORBIDDEN, `La caja ya se encuentra abierta [${abierta}]`);
        }
      }

      const id = await this.aperturas.insertar(tx, {
        idUsuario,
        fechaApertura: fecha,
        base,
        refLocal: refLocal === '' ? null : refLocal,
        dispositivo,
        idAlmacen: idAlmacen > 0 ? idAlmacen : null,
        idTurno: idTurno > 0 ? idTurno : null,
      });
      return {
        status: 0,
        message: 'Apertura de caja registrada correctamente',
        fk_user: idUsuario,
        fecha_apertura: fecha,
        base,
        estado: 1,
        ref_local: refLocal,
        id_almacen: idAlmacen,
        id_turno: idTurno,
        fk_apertura: id,
      };
    });
  }

  /**
   * POST cashcontrol/cajaObservacion: agrega una observación al historial de
   * la caja `fk_caja_local`.
   *
   * Corrige apipos:
   * - Concurrencia: la fila se bloquea (FOR UPDATE) mientras se lee y se
   *   reescribe el JSON; dos observaciones simultáneas ya no se pisan.
   * - S7: la caja debe ser del usuario de la DOLAPIKEY (o ser administrador).
   * - La fecha de la observación en hora local (apipos: UTC).
   */
  async agregarObservacion(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<ObservacionLegado> {
    const refLocal = textoRecortado(entrada.fk_caja_local ?? '');
    const observacion = textoRecortado(entrada.observacion ?? '');
    const dispositivo = textoRecortado(entrada.device ?? '');
    if (refLocal === '' || observacion === '') {
      throw error(HttpStatus.BAD_REQUEST, 'Se requieren fk_caja_local y observacion');
    }

    return this.transacciones.ejecutar(async (tx) => {
      const apertura = await this.aperturas.completaPorRefLocal(tx, refLocal, true);
      if (!apertura) {
        throw error(HttpStatus.NOT_FOUND, `No se encontró la caja con ref_local: ${refLocal}`);
      }
      exigirAccesoAUsuario(actual, apertura.idUsuario);

      // !empty($observacion) && is_array(json_decode(...)): si no, historial vacío.
      const previo = phpEsFalso(apertura.observacion)
        ? null
        : phpJsonDecode(apertura.observacion as string);
      const log = previo instanceof Map ? previo : new Map<number | string, PhpJson>();
      agregarAlFinal(
        log,
        new Map<string, PhpJson>([
          ['obs', observacion],
          ['fecha', formatearFechaHora(this.reloj.ahora())],
          ['deviceid', dispositivo],
        ]),
      );
      await this.aperturas.guardarObservacion(tx, apertura.id, phpJsonEncode(log));
      return { status: 0, message: 'Observación registrada correctamente', observacion: log };
    });
  }

  private respuestaExistente(a: AperturaPorRef): AperturaLegado {
    return {
      status: 0,
      message: 'Apertura de caja ya existe',
      rowid: a.id,
      fk_user: a.idUsuario,
      fecha_apertura: a.fechaApertura,
      base: a.base,
      estado: a.estado,
      ref_local: a.refLocal,
      id_almacen: a.idAlmacen ?? 0,
      id_turno: a.idTurno ?? 0,
    };
  }
}
