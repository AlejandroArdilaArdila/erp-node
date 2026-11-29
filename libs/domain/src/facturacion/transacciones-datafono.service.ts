import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import {
  carbonParse,
  fechaDelPosEnHoraLocal,
  laravelFilled,
  mbSubstr,
  phpBooleano,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  phpJsonEncode,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { TransaccionesDatafonoRepositorio } from './transacciones-datafono.repositorio.js';

export interface RespuestaTransaccionDatafono {
  ok: true;
  id: number | null;
  rowid: number;
  fk_facture: number | null;
}

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/**
 * Transacciones del datáfono (Credibanco) que el POS sube desde su cola local
 * (TransaccionDatafonoService de apipos).
 */
@Injectable()
export class TransaccionesDatafonoService {
  constructor(
    private readonly repositorio: TransaccionesDatafonoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Portado de TransaccionDatafonoService::registrar (apipos). Responde 201.
   *
   * Corrige apipos (ADR 0008):
   * - dos reenvíos simultáneos del mismo (numero_local, id_local) registraban
   *   la transacción dos veces: se serializan con un candado;
   * - una fecha con zona ("…Z") se guarda en hora local (apipos guardaba la
   *   hora escrita, 5 horas adelantada);
   * - un monto que no es numérico responde 401 en vez de un 500 de MySQL.
   */
  async registrar(entrada: Record<string, unknown>): Promise<RespuestaTransaccionDatafono> {
    const refLocal = phpTrim(phpString(entrada.numero_local));
    const idLocal = laravelFilled(entrada, 'id_local')
      ? phpEnteroDeEntrada(entrada.id_local)
      : null;
    if (refLocal === '') throw abortar("El campo 'numero_local' es obligatorio.");

    if (idLocal === null) return this.registrarNueva(entrada, refLocal, null, undefined);
    return this.transacciones.conBloqueo(`datafono:${refLocal}:${idLocal}`, async (db) => {
      const existente = await this.repositorio.existente(db, refLocal, idLocal);
      if (existente) {
        return { ok: true, id: idLocal, rowid: existente.rowid, fk_facture: existente.fkFacture };
      }
      return this.registrarNueva(entrada, refLocal, idLocal, db);
    });
  }

  private async registrarNueva(
    entrada: Record<string, unknown>,
    refLocal: string,
    idLocal: number | null,
    ej: LegacyEjecutor | undefined,
  ): Promise<RespuestaTransaccionDatafono> {
    const fecha = entrada.fecha_registro;
    const ahora = this.reloj.ahora();
    if (!phpEsFalso(fecha) && carbonParse(phpString(fecha)) === null) {
      throw abortar("El campo 'fecha_registro' no es una fecha valida.");
    }
    const fechaRegistro = fechaDelPosEnHoraLocal(phpEsFalso(fecha) ? '' : fecha, ahora);

    const monto = entrada.monto;
    if (monto !== null && monto !== undefined && !phpEsNumerico(monto)) {
      throw abortar("El campo 'monto' debe ser numérico.");
    }

    const respuesta = entrada.respuesta_json;
    const respuestaDatafono =
      respuesta === null || respuesta === undefined
        ? null
        : typeof respuesta === 'object'
          ? phpJsonEncode(respuesta)
          : phpString(respuesta);

    const refFactura = phpTrim(phpString(entrada.ref_factura));
    const fkFacture = await this.resolverFactura(refFactura, refLocal);
    const caja = entrada.fk_caja_local;

    const datos = {
      idLocal,
      fkFacture,
      refLocal,
      refFactura: refFactura !== '' ? refFactura : null,
      fkSoc: laravelFilled(entrada, 'fk_soc') ? phpEnteroDeEntrada(entrada.fk_soc) : null,
      fkCajaLocal: caja === null || caja === undefined ? null : phpString(caja),
      monto: monto === null || monto === undefined ? null : phpTrim(phpString(monto)),
      mensaje: mbSubstr(phpString(entrada.mensaje), 200),
      responseDatafono: respuestaDatafono,
      fechaRegistro,
      aprobado: phpBooleano(entrada.aprobado) ? 1 : 0,
    } as const;
    const rowid = ej
      ? await this.repositorio.crear(ej, datos)
      : await this.transacciones.ejecutar((tx) => this.repositorio.crear(tx, datos));
    return { ok: true, id: idLocal, rowid, fk_facture: fkFacture };
  }

  /** Factura por ref (p. ej. POS8588) y, si no, por el ref_local del POS. Puede no existir aún. */
  private async resolverFactura(refFactura: string, refLocal: string): Promise<number | null> {
    if (refFactura !== '') {
      const id = await this.repositorio.idFacturaPorRef(refFactura);
      if (id) return id;
    }
    return (await this.repositorio.idFacturaPorRefLocal(refLocal)) || null;
  }
}
