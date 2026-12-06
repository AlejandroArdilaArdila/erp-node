import { ConflictException, Injectable } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import {
  errorPartidaDoble,
  type CuentaPlantilla,
  movimientosCompra,
  plantillaDescuento,
} from './asiento-compra.js';
import { AsientoCompraRepositorio, type DocTypeCompra } from './asiento-compra.repositorio.js';

export interface ContextoAsientoCompra {
  entidad: number;
  idUsuario: number;
  /** Clasificación tributaria del proveedor (tipo_contribuyente de la plantilla). */
  clasificacion: number;
  /** getTipoFactura: 1 compra, 3 cuenta de cobro, 5 nota crédito. */
  tipoDoc: number;
  /**
   * Tipo de documento de respaldo para las plantillas que no tienen cuentas del principal (la nota
   * de ajuste del documento soporte, 12, usa las de nota crédito, 5; decisión del usuario).
   */
  tipoDocRespaldo?: number;
  /** credit_note_supplier para la nota crédito (por omisión supplier_invoice). */
  docType?: DocTypeCompra;
  /** Fecha local de hoy (sin fecha de factura). */
  hoy: string;
  plantillasDescuento: { exento: number; cinco: number; diecinueve: number };
  sinDecimales: boolean;
}

/**
 * createAsientosContables2 de integros para una factura de proveedor (doc_type supplier_invoice):
 * revisa que el asiento que ya tenga no esté en un periodo cerrado, lo borra, arma los movimientos
 * por la plantilla contable de cada producto (asiento-compra.ts), corre la fecha al primer día
 * abierto si el periodo está cerrado en modo 'mover', revisa la partida doble e inserta en
 * llx_integros_accounting_bookkeeping. Corre dentro de la transacción de quien valida la factura:
 * cualquier error la deshace completa.
 */
@Injectable()
export class AsientoCompraService {
  constructor(
    private readonly repositorio: AsientoCompraRepositorio,
    private readonly periodos: PeriodosCerradosService,
  ) {}

  async contabilizar(
    tx: LegacyTx,
    id: number,
    c: ContextoAsientoCompra,
    descripcion = 'Validación de factura de proveedor',
  ): Promise<{ plantillasRespaldo: number[] }> {
    const DOC_TYPE = c.docType ?? 'supplier_invoice';
    const fallar = (error: string): never => {
      throw new ConflictException({ error });
    };
    const intento = (origen: string, docRef: string | null) => ({
      idUsuario: c.idUsuario,
      origen,
      idDoc: id,
      docRef,
    });

    for (const a of await this.repositorio.fechasAsiento(tx, id, DOC_TYPE)) {
      const cerrado = await this.periodos.validarFecha(
        c.entidad,
        a.fecha,
        DOC_TYPE,
        'recontabilizar este documento',
        intento('recontabilizar', a.ref),
      );
      if (cerrado) fallar(cerrado);
    }
    try {
      await this.repositorio.borrarAsiento(tx, id, DOC_TYPE);
    } catch (e) {
      fallar(
        (await this.periodos.mensajeDesdeError(c.entidad, e)) ??
          'Ocurrió un error al eliminar los movimientos anteriores, por favor intentelo nuevamente.',
      );
    }

    const lineas = await this.repositorio.lineas(tx, id);
    const descuento = (iva: number) => plantillaDescuento(iva, c.plantillasDescuento);
    const plantillas = new Set<number>();
    for (const l of lineas) {
      if (l.plantilla) plantillas.add(l.plantilla);
      plantillas.add(descuento(l.ivaTasa));
      plantillas.add(descuento(0));
    }
    const cuentas = new Map<number, CuentaPlantilla[]>();
    const plantillasRespaldo: number[] = [];
    for (const p of plantillas) {
      let cs = await this.repositorio.cuentasPlantilla(tx, p, c.tipoDoc, c.clasificacion);
      if (cs.length === 0 && c.tipoDocRespaldo !== undefined) {
        cs = await this.repositorio.cuentasPlantilla(tx, p, c.tipoDocRespaldo, c.clasificacion);
        if (cs.length > 0) plantillasRespaldo.push(p);
      }
      cuentas.set(p, cs);
    }
    const r = movimientosCompra(id, lineas, {
      plantillaDescuento: descuento,
      cuentas: (p) => cuentas.get(p) ?? [],
      cuentaReteicaCiudad: await this.repositorio.cuentaReteicaCiudad(tx, id),
      retefuentePorLinea: await this.repositorio.retefuentePorLinea(tx, id),
      sinDecimales: c.sinDecimales,
    });
    if (!r.ok) return fallar(r.error);

    const fechaFactura = lineas.find((l) => l.fecha)?.fecha ?? null;
    let fecha = fechaFactura ?? c.hoy;
    let fechaDocumento = fecha;
    if (fechaFactura) {
      const f = await this.periodos.fechaParaContabilizar(
        tx,
        c.entidad,
        fechaFactura,
        DOC_TYPE,
        intento('contabilizar', lineas[0]?.refFactura ?? null),
      );
      if ('error' in f) return fallar(f.error);
      fecha = f.fecha;
      fechaDocumento = f.original ?? f.fecha;
    }

    const partida = errorPartidaDoble(r.movimientos);
    if (partida) fallar(partida);

    try {
      await this.repositorio.insertarAsiento(tx, r.movimientos, {
        fecha,
        fechaDocumento,
        idUsuario: c.idUsuario,
        descripcion,
        docType: DOC_TYPE,
      });
    } catch (e) {
      fallar(
        (await this.periodos.mensajeDesdeError(c.entidad, e, 'contabilizar este documento')) ??
          'Ocurrió un error al guardar los asientos contables.',
      );
    }
    return { plantillasRespaldo };
  }
}
