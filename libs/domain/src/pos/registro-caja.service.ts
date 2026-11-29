import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  Decimal,
  exigirAccesoAUsuario,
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
import {
  type InformeCierreLegado,
  InformeCierreService,
  type NombreDeUsuario,
} from './informe-cierre.service.js';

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

/** Respuesta de POST cashcontrol/cierreCaja (contrato apipos). */
export interface CierreLegado {
  status: 0;
  message: 'Cierre de caja realizado correctamente';
  /** Repite el mensaje: compatibilidad con POS viejos que lo leían de aquí. */
  error: 'Cierre de caja realizado correctamente';
  rowid: number;
  nombreEmpresa: string;
  monto_contado_cajero: number | null;
  id_almacen: number;
  id_turno: number;
  cierre: InformeCierreLegado | null;
}

/** `$data['datos']` para la columna JSON: texto JSON tal cual, o el valor codificado. */
function datosComoJson(valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor === 'string') {
    // Un texto que no es JSON se guarda como cadena JSON (MySQL rechazaría el texto suelto).
    return phpJsonDecode(valor) === null && valor.trim() !== 'null' ? phpJsonEncode(valor) : valor;
  }
  return phpJsonEncode(valor);
}

/** Campo de un objeto de la entrada, o undefined. */
function campo(valor: unknown, clave: string): unknown {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)[clave]
    : undefined;
}

const error = (status: HttpStatus, texto: string) => new HttpException({ error: texto }, status);

/** Error 1062 (clave duplicada) de MySQL, aunque venga envuelto por Drizzle. */
function esClaveDuplicada(error: unknown): boolean {
  for (let actual = error, i = 0; actual && typeof actual === 'object' && i < 5; i++) {
    const { errno, code } = actual as { errno?: number; code?: string };
    if (errno === 1062 || code === 'ER_DUP_ENTRY') return true;
    actual = (actual as { cause?: unknown }).cause;
  }
  return false;
}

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
    private readonly informes: InformeCierreService,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * POST cashcontrol/cierreCaja: cierra la caja `fk_caja_local` con lo que
   * manda el POS y devuelve el informe de cierre.
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - Idempotente: si la caja ya está cerrada no se reescribe y se responde
   *   igual (el POS reintenta desde su cola). apipos volvía a cerrarla y
   *   sobreescribía el cierre anterior.
   * - Concurrencia: la fila se bloquea (FOR UPDATE) durante el cierre.
   * - S7: la caja debe ser del usuario de la DOLAPIKEY (o ser administrador).
   * - Sin `fk_caja_local` → 401 "no se encontró" (apipos cerraba la primera
   *   apertura con ref_local vacío, de cualquier usuario).
   * - Sin `datos` → NULL (apipos: 500); un objeto se guarda como JSON.
   * - `fecha` con zona → hora local; montos con decimal exacto.
   */
  async cerrar(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
    nombreDe: NombreDeUsuario,
  ): Promise<CierreLegado> {
    const refLocal = textoRecortado(entrada.fk_caja_local ?? '');
    const noEncontrada = () =>
      error(HttpStatus.UNAUTHORIZED, 'No se encontró ninguna caja abierta para este usuario');
    if (refLocal === '') throw noEncontrada();

    const montoCajero =
      entrada.cajero === undefined || entrada.cajero === null
        ? null
        : Decimal.desdeValorPhp(entrada.cajero);
    const efectivoEntregado =
      entrada.efectivo_entregado === undefined || entrada.efectivo_entregado === null
        ? null
        : Decimal.desdeValorPhp(entrada.efectivo_entregado);
    const resumen = entrada.cierreCaja;

    const cerrada = await this.transacciones.ejecutar(async (tx) => {
      const apertura = await this.aperturas.completaPorRefLocal(tx, refLocal, true);
      if (!apertura) throw noEncontrada();
      exigirAccesoAUsuario(actual, apertura.idUsuario);

      if (apertura.estado !== 1) {
        // Ya cerrada: se responde con lo que quedó guardado.
        const guardado = apertura.montoContadoCajero;
        return { apertura, montoCajero: guardado === null ? null : Decimal.desdeTexto(guardado) };
      }
      await this.aperturas.cerrar(tx, apertura.id, {
        fechaCierre: fechaDelPosEnHoraLocal(entrada.fecha, this.reloj.ahora()),
        datos: datosComoJson(entrada.datos),
        totalVentas: Math.round(
          Decimal.desdeValorPhp(campo(resumen, 'totalVentas') ?? 0).aNumero(),
        ),
        ventasMedios: phpJsonEncode(campo(resumen, 'ventasTotales') ?? []),
        dispositivo: phpEsFalso(entrada.deviceid) ? '' : textoRecortado(entrada.deviceid),
        montoContadoCajero: montoCajero?.toString() ?? null,
        efectivoEntregado: efectivoEntregado?.toString() ?? null,
      });
      return { apertura, montoCajero };
    });

    // Después del commit: nada de lecturas largas con la fila bloqueada.
    const [empresa, informe] = await Promise.all([
      this.constantes.valores(['MAIN_INFO_SOCIETE_NOM']),
      this.informes.informe(cerrada.apertura.id, nombreDe),
    ]);
    return {
      status: 0,
      message: 'Cierre de caja realizado correctamente',
      error: 'Cierre de caja realizado correctamente',
      rowid: cerrada.apertura.id,
      nombreEmpresa: empresa.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      monto_contado_cajero: cerrada.montoCajero?.aNumero() ?? null,
      id_almacen: cerrada.apertura.idAlmacen ?? 0,
      id_turno: cerrada.apertura.idTurno ?? 0,
      cierre: informe,
    };
  }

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

      let id: number;
      try {
        id = await this.aperturas.insertar(tx, {
          idUsuario,
          fechaApertura: fecha,
          base,
          refLocal: refLocal === '' ? null : refLocal,
          dispositivo,
          idAlmacen: idAlmacen > 0 ? idAlmacen : null,
          idTurno: idTurno > 0 ? idTurno : null,
        });
      } catch (e) {
        // El índice único de ref_local (uk_aperturacierre_ref_local) rechazó el
        // INSERT: apipos o Dolibarr crearon la misma apertura al mismo tiempo.
        const existente = esClaveDuplicada(e)
          ? await this.aperturas.completaPorRefLocal(tx, refLocal)
          : null;
        if (!existente) throw e;
        exigirAccesoAUsuario(actual, existente.idUsuario);
        return this.respuestaExistente(existente);
      }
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
