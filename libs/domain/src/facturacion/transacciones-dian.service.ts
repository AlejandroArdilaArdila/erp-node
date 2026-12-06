import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import {
  esDiaValido,
  phpBooleano,
  phpEnteroDeEntrada,
  type PhpJson,
  phpJsonDecode,
  phpJsonEncode,
  phpString,
  phpTrim,
} from '@erp/shared';
import {
  TABLAS_TRANSACCION_DIAN,
  TransaccionesDianRepositorio,
} from './transacciones-dian.repositorio.js';

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** `$valor` de un Map de json_decode por clave. */
const obtener = (m: PhpJson | undefined, clave: string): PhpJson | undefined =>
  m instanceof Map ? m.get(clave) : undefined;

/** JSON DIAN de las facturas: reconstrucción y corrección de descripciones (FacturacionService de apipos). */
@Injectable()
export class TransaccionesDianService {
  private readonly logger = new Logger(TransaccionesDianService.name);

  constructor(
    private readonly repositorio: TransaccionesDianRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /**
   * Arma el JSON DIAN del documento soporte (type 0) o de su nota de ajuste (type 2) con la
   * resolución con que se numeró, la hora de Bogotá y el usuario que valida
   * (documento-soporte-json.ts). status 1: armado; 0: ya validado por la DIAN; 2: error.
   */
  armarJsonDocumentoSoporte(
    idFactura: number,
    nota: boolean,
    datos: { idResolucion: number | null; idUsuario: number; ahora: string },
  ) {
    return this.repositorio.armarJsonDocumentoSoporte(idFactura, { regenerar: 1, nota, ...datos });
  }

  /**
   * Portado de FacturacionService::actualizarTransaccionDian (apipos): arma de
   * nuevo el JSON DIAN de la factura (o de la nota crédito) con su
   * procedimiento; con idFactura 0, de todas las transacciones pendientes.
   *
   * Corrige apipos (ADR 0008): cada factura se arma con un candado (dos
   * reprocesos simultáneos ya no se cruzan) y el modo masivo no corre dos
   * veces a la vez; `fecha` debe ser 'YYYY-MM-DD'. La ruta exige DOLAPIKEY
   * (en apipos era pública, ver S12).
   */
  async actualizar(entrada: Record<string, unknown>): Promise<Record<string, unknown>> {
    const idFactura = phpEnteroDeEntrada(entrada.idFactura ?? 0);
    const regenerarCufe = phpBooleano(entrada.regenerarCufe);
    const fechaTexto = entrada.fecha;
    let desde: string | null = null;
    if (
      fechaTexto !== null &&
      fechaTexto !== undefined &&
      fechaTexto !== '' &&
      fechaTexto !== '0'
    ) {
      desde = phpString(fechaTexto);
      if (!esDiaValido(desde.slice(0, 10)))
        throw abortar("El campo 'fecha' no es una fecha válida.");
    }
    if (idFactura === 0) {
      return this.transacciones.conBloqueo(
        'dian-recalculo-masivo',
        () => this.masivo(regenerarCufe, desde),
        1,
      );
    }
    if (idFactura < 0) throw abortar("El campo 'idFactura' es obligatorio.");

    const tipos = await this.repositorio.tiposDeFacturas([idFactura]);
    const resultado = await this.repositorio.armarJson(
      idFactura,
      tipos.get(idFactura) === 2,
      regenerarCufe,
    );
    if (Number(resultado.status ?? 0) !== 1) {
      this.logger.error(`Fallo al armar el JSON DIAN de la factura ${idFactura}`);
    }
    return resultado;
  }

  private async masivo(regenerarCufe: boolean, desde: string | null) {
    for (const tabla of TABLAS_TRANSACCION_DIAN) {
      await this.repositorio.cerrarProcesadasAnteriormente(tabla, desde);
    }
    const pendientes = [
      ...(await this.repositorio.pendientes(TABLAS_TRANSACCION_DIAN[0], desde)),
      ...(await this.repositorio.pendientes(TABLAS_TRANSACCION_DIAN[1], desde)),
    ];
    const tipos = await this.repositorio.tiposDeFacturas([
      ...new Set(pendientes.map((p) => Number(p.fk_factura))),
    ]);
    const exitosas: Record<string, unknown>[] = [];
    const fallidas: Record<string, unknown>[] = [];
    for (const p of pendientes) {
      const id = Number(p.fk_factura);
      try {
        const r = await this.repositorio.armarJson(id, tipos.get(id) === 2, regenerarCufe);
        if (Number(r.status ?? 0) === 1)
          exitosas.push({ idFactura: id, cufe: r.cufe ?? r.cude ?? null });
        else {
          fallidas.push({ idFactura: id, message: r.message ?? null });
          this.logger.error(`Fallo al recalcular el JSON DIAN de la factura ${id} (masivo)`);
        }
      } catch (error) {
        // Corrige apipos: no se devuelve el texto de la excepción (traía el SQL).
        fallidas.push({ idFactura: id, message: 'Error al armar el JSON DIAN.' });
        this.logger.error(
          `Excepción al recalcular el JSON DIAN de la factura ${id} (${(error as Error).name})`,
        );
      }
    }
    return {
      status: 1,
      message: 'Recalculo masivo de transacciones DIAN pendientes completado.',
      total_pendientes: pendientes.length,
      total_exitosas: exitosas.length,
      total_fallidas: fallidas.length,
      exitosas,
      fallidas,
    };
  }

  /**
   * Portado de FacturacionService::validarDescripcionesJsonDian (apipos):
   * completa con el label del producto las líneas del JSON DIAN sin
   * descripción y marca cada fila revisada (validado 1, o -1 si el JSON no
   * tiene la estructura esperada). La ruta exige DOLAPIKEY (S12).
   */
  async validarDescripciones(idFactura: number) {
    const etiquetas = new Map<string, unknown>();
    const etiqueta = async (ref: string) => {
      if (!etiquetas.has(ref)) etiquetas.set(ref, await this.repositorio.etiquetaPorRef(ref));
      return etiquetas.get(ref);
    };
    const resumen: Record<string, unknown> = {};
    for (const tabla of TABLAS_TRANSACCION_DIAN) {
      const filas = await this.repositorio.conJson(tabla, idFactura);
      const corregidas: Record<string, unknown>[] = [];
      const lineasTexto: string[] = [];
      const invalidas: number[] = [];
      for (const fila of filas) {
        const rowid = Number(fila.rowid);
        const datos = phpJsonDecode(phpString(fila.json_dian));
        const lineas = obtener(obtener(datos, 'dataFactura'), 'invoice_lines');
        if (!(lineas instanceof Map)) {
          await this.repositorio.marcarValidado(tabla, rowid, -1);
          invalidas.push(rowid);
          continue;
        }
        const refs: string[] = [];
        for (const linea of lineas.values()) {
          if (!(linea instanceof Map)) continue;
          if (phpTrim(phpString(linea.get('description') ?? '')) !== '') continue;
          const ref = phpTrim(phpString(linea.get('ref') ?? ''));
          if (ref === '') continue;
          const label = await etiqueta(ref);
          if (label !== null && label !== undefined && label !== '' && label !== '0') {
            linea.set('description', phpString(label));
            refs.push(ref);
          }
        }
        if (refs.length > 0) {
          await this.repositorio.marcarValidado(tabla, rowid, 1, phpJsonEncode(datos));
          corregidas.push({ rowid, fk_factura: Number(fila.fk_factura), refs });
          for (const ref of refs)
            lineasTexto.push(`fk_factura=${Number(fila.fk_factura)} ref=${ref}`);
        } else {
          await this.repositorio.marcarValidado(tabla, rowid, 1);
        }
      }
      resumen[tabla] = {
        revisadas: filas.length,
        corregidas,
        corregidas_texto: lineasTexto.join('\n'),
        invalidas,
      };
    }
    return resumen;
  }
}
