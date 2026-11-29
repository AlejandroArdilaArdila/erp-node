import { Injectable, Logger } from '@nestjs/common';
import { esClaveDuplicada, TransaccionesLegado } from '@erp/database';
import {
  esDiaValido,
  formatearFecha,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpString,
  Reloj,
} from '@erp/shared';
import { BoletosRepositorio, type NuevoBoleto } from './boletos.repositorio.js';

/** Respuesta con su status HTTP: apipos responde 200 con status 1, o 409 con { error }. */
export interface RespuestaBoletos {
  status: 200 | 409;
  cuerpo:
    | { status: 1; message: string }
    | { error: string }
    | {
        status: 0;
        message: string;
        boletos: {
          rowid: number;
          fk_sorteo: number;
          numero_boleto: number;
          codigo: unknown;
          estado: number;
        }[];
      };
}

const fallo = (message: string): RespuestaBoletos => ({
  status: 200,
  cuerpo: { status: 1, message },
});
const conflicto = (error: string): RespuestaBoletos => ({ status: 409, cuerpo: { error } });

/** `(int) $v` si `!empty($v)`, si no null. */
const enteroOpcional = (v: unknown) => (phpEsFalso(v) ? null : phpEnteroDeEntrada(v));

/** Código de error de MySQL (ER_…) de la cadena de causas, sin el texto de la consulta. */
function codigoMysql(error: unknown): string {
  for (let e = error, i = 0; e && typeof e === 'object' && i < 5; i++) {
    const { code } = e as { code?: unknown };
    if (typeof code === 'string') return code;
    e = (e as { cause?: unknown }).cause;
  }
  return 'desconocido';
}

/** Boletos de sorteo que el POS genera en la venta (SorteosService de apipos). */
@Injectable()
export class BoletosService {
  private readonly logger = new Logger(BoletosService.name);

  constructor(
    private readonly repositorio: BoletosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Portado de SorteosService::insertarBoletosDirectoPos (apipos). Todos los
   * boletos se insertan en una sola transacción: o entran todos o ninguno.
   *
   * Corrige apipos (ADR 0008):
   * - un error de la base ya no se devuelve con el texto de MySQL (que incluía
   *   la consulta y sus valores): se registra en el log y se responde un
   *   mensaje genérico;
   * - fk_sorteo debe ser un id (apipos guardaba 0 si llegaba un texto);
   * - fecha_registro debe ser una fecha 'YYYY-MM-DD' (se ignora la hora);
   *   apipos la mandaba tal cual a MySQL, que fallaba con un 'status 1';
   * - la fecha por defecto es la del día local.
   */
  async insertarDirecto(entrada: Record<string, unknown>): Promise<RespuestaBoletos> {
    const boletos = entrada.boletos;
    if (!Array.isArray(boletos) || boletos.length === 0) {
      return fallo('El array boletos es obligatorio y no puede estar vacío');
    }

    const hoy = formatearFecha(this.reloj.ahora());
    const nuevos: NuevoBoleto[] = [];
    for (const [indice, valor] of boletos.entries()) {
      const numero = indice + 1;
      const boleto: Record<string, unknown> =
        valor !== null && typeof valor === 'object' ? (valor as Record<string, unknown>) : {};
      if (phpEsFalso(boleto.fk_sorteo) || phpEnteroDeEntrada(boleto.fk_sorteo) <= 0) {
        return fallo(`Boleto #${numero}: fk_sorteo es obligatorio`);
      }
      if (phpEsFalso(boleto.codigo) || typeof boleto.codigo === 'object') {
        return fallo(`Boleto #${numero}: codigo es obligatorio`);
      }
      let fecha = hoy;
      if (!phpEsFalso(boleto.fecha_registro)) {
        fecha = phpString(boleto.fecha_registro).slice(0, 10);
        if (!esDiaValido(fecha)) {
          return fallo(`Boleto #${numero}: fecha_registro no es una fecha válida`);
        }
      }
      const estado = phpEnteroDeEntrada(boleto.estado ?? 0);
      nuevos.push({
        fkSorteo: phpEnteroDeEntrada(boleto.fk_sorteo),
        fkCliente: enteroOpcional(boleto.fk_cliente),
        fkFactura: enteroOpcional(boleto.fk_factura),
        refFactura: phpString(boleto.ref_factura ?? ''),
        fkVendedor: enteroOpcional(boleto.fk_vendedor),
        valorCompra: phpEnteroDeEntrada(boleto.valor_compra ?? 0),
        numeroBoleto: phpEnteroDeEntrada(boleto.numero_boleto ?? 1),
        codigo: phpString(boleto.codigo),
        codigoSeguridad:
          boleto.codigo_seguridad === null || boleto.codigo_seguridad === undefined
            ? null
            : phpString(boleto.codigo_seguridad),
        estado: [0, 1, 2, 3].includes(estado) ? estado : 0,
        fechaRegistro: fecha,
      });
    }

    // Duplicados dentro del payload (array_count_values: distingue mayúsculas).
    const conteos = new Map<string, number>();
    for (const b of nuevos) conteos.set(b.codigo, (conteos.get(b.codigo) ?? 0) + 1);
    const repetidos = [...conteos].filter(([, veces]) => veces > 1).map(([c]) => c);
    if (repetidos.length > 0) {
      return conflicto(`Códigos duplicados dentro del payload: ${repetidos.join(', ')}`);
    }

    const existentes = await this.repositorio.codigosExistentes(nuevos.map((b) => b.codigo));
    if (existentes.length > 0) {
      return conflicto(
        `Los siguientes códigos ya existen en la base de datos: ${existentes.join(', ')}`,
      );
    }

    // El índice único de `codigo` (y de codigo_seguridad) resuelve las carreras.
    let actual: NuevoBoleto | undefined;
    try {
      const insertados = await this.transacciones.ejecutar(async (tx) => {
        const filas = [];
        for (const [i, boleto] of nuevos.entries()) {
          actual = boleto;
          const rowid = await this.repositorio.crear(tx, boleto);
          filas.push({
            rowid,
            fk_sorteo: boleto.fkSorteo,
            numero_boleto: boleto.numeroBoleto,
            codigo: (boletos[i] as Record<string, unknown>).codigo,
            estado: boleto.estado,
          });
        }
        return filas;
      });
      return {
        status: 200,
        cuerpo: {
          status: 0,
          message: `Se insertaron ${insertados.length} boleto(s) correctamente`,
          boletos: insertados,
        },
      };
    } catch (error) {
      const codigo = actual?.codigo ?? '';
      if (esClaveDuplicada(error)) {
        return conflicto(`Código duplicado detectado en la inserción: "${codigo}"`);
      }
      // Solo el código de MySQL: el mensaje de Drizzle trae la consulta y sus valores.
      this.logger.error(`No se pudo insertar el boleto "${codigo}" (${codigoMysql(error)})`);
      return fallo(`Error al insertar boleto con código "${codigo}".`);
    }
  }
}
