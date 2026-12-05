import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import {
  diaSiguiente,
  esDiaValido,
  phpEntero,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  PhpDecimal,
  phpString,
  phpTrim,
} from '@erp/shared';
import {
  COLUMNAS_DOMICILIO,
  type CampoDomicilio,
  type DatosDomicilio,
  DomiciliosRepositorio,
  type FiltroDomicilios,
  type OperadorSyncfusion,
  type PredicadoDomicilio,
} from './domicilios.repositorio.js';
import type { UsuarioVisible } from './cotizaciones.service.js';

/** Nombres de usuario (vendedor y domiciliario), que facturación no puede consultar. */
export type NombresDeUsuarios = (ids: number[]) => Promise<Map<number, UsuarioVisible>>;

/** Fila del listado tal como la devuelve apipos (formatearDomicilio). */
export interface DomicilioPos {
  rowid: number;
  fk_facture: number;
  direccion_entrega: string;
  telefono_entrega: string;
  detalle_entrega: string;
  numero_bolsas: number;
  fk_tipo_domicilio: number | null;
  estado: number;
  fk_domiciliario: number | null;
  fecha_asignacion: string | null;
  fecha_entrega: string | null;
  comentario: string | null;
  auditoria: string | null;
  ref: string | null;
  datec: string | null;
  /** `(float)` en PHP: se escribe con json_encode de PHP (p. ej. 1.0E+25). */
  total_ttc: PhpDecimal;
  idVendedor: number | null;
  nomVendedor: string | null;
  nomDomiciliario: string | null;
}

const OPERADORES = new Set<string>([
  'startswith',
  'endswith',
  'contains',
  'equal',
  'notequal',
  'greaterthan',
  'greaterthanorequal',
  'lessthan',
  'lessthanorequal',
]);

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** Un array de PHP: lista u objeto JSON (sus valores en orden). */
function elementos(valor: unknown): unknown[] {
  if (Array.isArray(valor)) return valor;
  if (valor !== null && typeof valor === 'object') return Object.values(valor);
  return [];
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === 'object';
}

/** Valor del predicado, con la fecha ISO recortada a 'YYYY-MM-DD' (normalizarValorFechaSyncfusion). */
function valorPredicado(valor: unknown): string | number | null | undefined {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'boolean') return valor ? 1 : 0;
  if (typeof valor === 'number') return valor;
  if (typeof valor === 'string')
    return /^\d{4}-\d{2}-\d{2}T/.test(valor) ? valor.slice(0, 10) : valor;
  return undefined; // array u objeto: Eloquent no puede compararlo; se ignora.
}

/** Réplica de aplicarPredicadosSyncfusion (apipos): todo se combina con AND. */
function predicados(lista: unknown[]): PredicadoDomicilio[] {
  return lista.flatMap((p): PredicadoDomicilio[] => {
    if (!esObjeto(p)) return [];
    if (!phpEsFalso(p.isComplex) && !phpEsFalso(p.predicates)) {
      return [{ grupo: predicados(elementos(p.predicates)) }];
    }
    const campo = p.field;
    if (typeof campo !== 'string' || !Object.hasOwn(COLUMNAS_DOMICILIO, campo)) return [];
    const operador = p.operator;
    if (typeof operador !== 'string' || !OPERADORES.has(operador)) return [];
    const valor = valorPredicado(p.value);
    if (valor === undefined) return [];
    return [{ campo: campo as CampoDomicilio, operador: operador as OperadorSyncfusion, valor }];
  });
}

/** Réplica de aplicarFiltrosSyncfusion (apipos). */
function filtrosSyncfusion(where: unknown): PredicadoDomicilio[] {
  return elementos(where).flatMap((grupo): PredicadoDomicilio[] => {
    if (!esObjeto(grupo)) return [];
    if (!phpEsFalso(grupo.predicates)) return [{ grupo: predicados(elementos(grupo.predicates)) }];
    if (!phpEsFalso(grupo.field)) return predicados([grupo]);
    return [];
  });
}

/** 'YYYY-MM-DD' de lo que manda el grid (acepta 'YYYY-MM-DDTHH:…'); null si no es una fecha. */
function dia(texto: string): string | null {
  const candidato = texto.slice(0, 10);
  return esDiaValido(candidato) && (texto.length === 10 || /^.{10}[T ]/.test(texto))
    ? candidato
    : null;
}

const nombreCompleto = (u: UsuarioVisible | undefined) =>
  u ? phpTrim(`${u.nombre ?? ''} ${u.apellido ?? ''}`) : null;

/** Texto obligatorio del formulario de domicilio (null si falta o no es un texto). */
function textoObligatorio(valor: unknown): string | null {
  if (typeof valor === 'number') return String(valor);
  return typeof valor === 'string' && valor !== '' ? valor : null;
}

/** Pedidos facturados que se entregan a domicilio (DomicilioServices de apipos). */
@Injectable()
export class DomiciliosService {
  constructor(
    private readonly repositorio: DomiciliosRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /**
   * Portado de DomicilioServices::listarDomiciliosPos (apipos).
   *
   * Corrige apipos (ADR 0008):
   * - el rango de fechas de la factura es [inicio, día siguiente al fin), no
   *   hasta las 23:59:59 (perdía el último segundo con fracciones);
   * - una fecha que no es válida no se compara como texto: no hay resultados;
   * - el orden desempata por rowid para que las páginas no repitan filas.
   */
  async listar(
    entrada: Record<string, unknown>,
    nombres: NombresDeUsuarios,
  ): Promise<{ rowData: DomicilioPos[]; rowCount: number }> {
    const saltar = Math.max(0, phpEnteroDeEntrada(entrada.skip));
    const tomar = phpEnteroDeEntrada(entrada.take);
    const filtro: FiltroDomicilios = { predicados: filtrosSyncfusion(entrada.where) };

    const inicio = phpTrim(phpString(entrada.date_valid_ini));
    const fin = phpTrim(phpString(entrada.date_valid));
    if (inicio !== '' && fin !== '') {
      const desde = dia(inicio);
      const hasta = dia(fin);
      filtro.rangoFactura =
        desde && hasta
          ? { desde: `${desde} 00:00:00`, hasta: `${diaSiguiente(hasta)} 00:00:00` }
          : null;
    }
    if ('domiciliario' in entrada) {
      const valor = phpString(entrada.domiciliario);
      filtro.domiciliario = valor === 'T' ? 'T' : phpEntero(valor);
    }

    let orden: { campo: CampoDomicilio; descendente: boolean } = {
      campo: 'rowid',
      descendente: false,
    };
    const primero = elementos(entrada.sorted)[0];
    if (esObjeto(primero) && typeof primero.name === 'string') {
      if (Object.hasOwn(COLUMNAS_DOMICILIO, primero.name)) {
        orden = {
          campo: primero.name as CampoDomicilio,
          descendente: primero.direction === 'descending',
        };
      }
    }

    const [total, filas] = await Promise.all([
      this.repositorio.contar(filtro),
      this.repositorio.listar(filtro, orden, { saltar, tomar }),
    ]);
    const ids = filas
      .flatMap((f) => [f.idVendedor ?? 0, f.fkDomiciliario ?? 0])
      .filter((id) => id > 0);
    const usuarios = ids.length > 0 ? await nombres(ids) : new Map<number, UsuarioVisible>();

    const rowData = filas.map((f): DomicilioPos => {
      const idVendedor = f.idVendedor ? f.idVendedor : null;
      const hayFactura = f.ref !== null;
      return {
        rowid: f.rowid,
        fk_facture: f.fkFacture,
        direccion_entrega: f.direccionEntrega,
        telefono_entrega: f.telefonoEntrega,
        detalle_entrega: f.detalleEntrega,
        numero_bolsas: f.numeroBolsas,
        fk_tipo_domicilio: f.fkTipoDomicilio ? f.fkTipoDomicilio : null,
        estado: f.estado,
        fk_domiciliario: f.fkDomiciliario ? f.fkDomiciliario : null,
        fecha_asignacion: f.fechaAsignacion,
        fecha_entrega: f.fechaEntrega,
        comentario: f.comentario,
        auditoria: f.auditoria,
        ref: f.ref,
        datec: f.datec,
        total_ttc: new PhpDecimal(hayFactura ? Number(f.totalTtc ?? 0) : 0),
        idVendedor: hayFactura ? idVendedor : null,
        nomVendedor: hayFactura && idVendedor ? nombreCompleto(usuarios.get(idVendedor)) : null,
        nomDomiciliario: f.fkDomiciliario ? nombreCompleto(usuarios.get(f.fkDomiciliario)) : null,
      };
    });
    return { rowData, rowCount: total };
  }

  /**
   * Portado de DomicilioServices::confirmarDomicilio (apipos).
   *
   * Corrige apipos (ADR 0008):
   * - la factura debe existir: apipos guardaba el domicilio de cualquier
   *   fk_facture (incluso vacío, que quedaba en 0);
   * - dos confirmaciones simultáneas de la misma factura creaban dos
   *   domicilios (no hay índice único): se serializan con un candado por
   *   factura y la fila existente se bloquea (FOR UPDATE);
   * - el número de bolsas se guarda redondeado a entero (la columna es INT).
   */
  async confirmar(entrada: Record<string, unknown>): Promise<{ message: string; status: 0 }> {
    const idTexto = phpTrim(phpString(entrada.fk_facture));

    const direccion = textoObligatorio(entrada.domiDireccion);
    if (direccion === null) throw abortar('La dirección del pedido es obligatoria.');
    const telefono = textoObligatorio(entrada.domiTelefono);
    if (telefono === null) throw abortar('El teléfono de contacto es obligatorio.');
    const bolsas = entrada.domiBolsas;
    if (bolsas === null || bolsas === undefined || bolsas === '') {
      throw abortar('La cantidad de bolsas es obligatoria.');
    }
    if (!phpEsNumerico(bolsas)) throw abortar('La cantidad de bolsas debe ser un valor numérico.');

    const idFactura = /^\d+$/.test(idTexto) ? Number(idTexto) : 0;
    if (idFactura <= 0 || !(await this.repositorio.facturaExiste(idFactura))) {
      throw abortar('No existe una factura con ese ID.');
    }

    const tipo = entrada.domiTipo;
    const datos: DatosDomicilio = {
      direccionEntrega: direccion,
      telefonoEntrega: telefono,
      detalleEntrega: phpString(entrada.domiObservaciones),
      numeroBolsas: Math.round(Number(phpTrim(phpString(bolsas)))),
      fkTipoDomicilio:
        tipo !== null && tipo !== undefined && tipo !== '' ? phpEnteroDeEntrada(tipo) : null,
    };

    await this.transacciones.ejecutarConBloqueo(`domicilio:${idFactura}`, async (tx) => {
      const existente = await this.repositorio.deFacturaParaActualizar(tx, idFactura);
      if (existente && existente.estado !== 0) {
        throw abortar('No se puede editar un domicilio asignado o entregado.');
      }
      if (existente) await this.repositorio.actualizar(tx, existente.rowid, datos);
      else await this.repositorio.crear(tx, idFactura, datos);
    });
    return { message: 'Domicilio confirmado', status: 0 };
  }
}
