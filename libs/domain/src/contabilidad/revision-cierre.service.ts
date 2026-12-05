import { Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { diaSiguiente } from '@erp/shared';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import {
  cuentasRevisionTercero,
  docTypesDeGrupos,
  esGrupoBloqueo,
  GRUPOS_BLOQUEO,
  type Hallazgo,
  MAX_FILAS_REVISION,
  mayusculaInicial,
  mesesSinCerrar,
  naturalezaCuenta,
  nombreTipo,
  type Revision,
  saldoContrario,
} from './bloqueos-periodos.reglas.js';
import {
  type CompraCandidata,
  type Limitado,
  RevisionCierreRepositorio,
} from './revision-cierre.repositorio.js';
import { type EstadoRadian, estadoRadian } from './radian.reglas.js';

const ENTIDAD = 1;

/** Documento del listado de la DIAN con su estado frente a las compras. */
export interface DocumentoRadianEstado {
  id: number;
  cufe: string;
  tipo: string;
  numero: string;
  fecha: string;
  nit: string;
  emisor: string;
  iva: string;
  total: string;
  estado_dian: string;
  estado: EstadoRadian;
  factura_id: number | null;
  factura_ref: string | null;
  revisado: number;
  motivo_revision: string;
}

/** Bloqueo que se revisa: el cierre anual o un periodo normal (integrosPeriodoRevisarBloqueo). */
export interface PeriodoARevisar {
  modo: string;
  desde: string;
  hasta: string;
  alcance: string;
  grupos: readonly string[];
}

const conHallazgo = (
  codigo: string,
  titulo: string,
  descripcion: string,
  columnas: Record<string, string>,
  l: Limitado,
): Hallazgo => ({ codigo, titulo, descripcion, cantidad: l.cantidad, columnas, filas: l.filas });

/** integrosRadianNormalizarNit: sin dígito de verificación ni separadores. */
const normalizarNit = (nit: string) => (nit.trim().split('-')[0] ?? '').replace(/\D/g, '');
/** integrosRadianNormalizarNumero: solo letras y números, en mayúscula. */
const normalizarNumero = (numero: string) => numero.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/**
 * Revisión de un periodo antes de cerrarlo (periodo_bloqueo_revision.lib.php de integros). Solo
 * lee. Impiden el cierre: borradores, facturas validadas sin comprobante y comprobantes
 * descuadrados (y las cuentas con saldo contrario si INTEGROS_BLOQUEO_VOLTEADAS = 'bloquear').
 * Avisan: saldos contrarios por cuenta y por tercero, inventario negativo y documentos de la DIAN
 * sin causar. El cierre anual (periodo 13) tiene su propia revisión.
 */
@Injectable()
export class RevisionCierreService {
  constructor(
    private readonly repositorio: RevisionCierreRepositorio,
    private readonly bloqueos: BloqueosPeriodosRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  revisarBloqueo(b: PeriodoARevisar): Promise<Revision> {
    if (b.modo === 'periodo13') return this.revisarPeriodo13(Number(b.hasta.slice(0, 4)));
    return this.revisarCierre(b.desde, b.hasta, b.alcance === 'grupos' ? b.grupos : null);
  }

  /** integrosPeriodoRevisarCierre: grupos null (o vacío) = todo el libro. */
  async revisarCierre(
    desde: string,
    hasta: string,
    grupos: readonly string[] | null,
  ): Promise<Revision> {
    const todo = !grupos || grupos.length === 0;
    const claves = todo ? Object.keys(GRUPOS_BLOQUEO) : grupos.filter(esGrupoBloqueo);
    const docTypes = docTypesDeGrupos(claves);
    const ventas = claves.includes('ventas');
    const compras = claves.includes('compras');
    const v = await this.constantes.valores([
      'CONTABILIZAR_FACTURAS_BORRADOR',
      'INTEGROS_BLOQUEO_VOLTEADAS',
      'INTEGROS_BLOQUEO_CUENTAS_TERCERO',
    ]);

    const bloqueantes: Hallazgo[] = [];
    const alertas: Hallazgo[] = [];
    const agregar = (lista: Hallazgo[], h: Hallazgo | null) => {
      if (h && h.cantidad > 0) lista.push(h);
    };

    if (ventas || compras) {
      agregar(
        bloqueantes,
        conHallazgo(
          'borradores',
          'Facturas en borrador',
          'Facturas con fecha del periodo que siguen en borrador: hay que validarlas, cambiarles la fecha o eliminarlas.',
          { origen: 'Tipo', ref: 'Referencia', fecha: 'Fecha', tercero: 'Tercero', total: 'Total' },
          await this.repositorio.borradores(ENTIDAD, desde, hasta, ventas, compras),
        ),
      );
    }
    if (ventas) {
      const contarBorradorDian =
        Number.parseInt(v.get('CONTABILIZAR_FACTURAS_BORRADOR') ?? '0', 10) === 1;
      agregar(
        bloqueantes,
        conHallazgo(
          'ventas_sin_comprobante',
          'Facturas de venta sin contabilizar',
          'Facturas y notas crédito validadas sin asiento contable. Se corrigen en Facturas no contabilizadas.',
          {
            ref: 'Referencia',
            fecha: 'Fecha',
            tercero: 'Cliente',
            total: 'Total',
            motivo: 'Motivo',
          },
          await this.repositorio.ventasSinComprobante(ENTIDAD, desde, hasta, contarBorradorDian),
        ),
      );
    }
    if (compras) {
      agregar(
        bloqueantes,
        conHallazgo(
          'compras_sin_comprobante',
          'Facturas de compra sin contabilizar',
          'Facturas y notas crédito de proveedor validadas sin asiento contable.',
          { ref: 'Referencia', fecha: 'Fecha', tercero: 'Proveedor', total: 'Total' },
          await this.repositorio.comprasSinComprobante(ENTIDAD, desde, hasta),
        ),
      );
    }
    if (docTypes.length) {
      const d = await this.repositorio.descuadres(ENTIDAD, desde, hasta, docTypes);
      for (const f of d.filas) f.tipo = mayusculaInicial(nombreTipo(String(f.doc_type)));
      agregar(
        bloqueantes,
        conHallazgo(
          'descuadres',
          'Comprobantes descuadrados',
          'Comprobantes cuyo débito y crédito no son iguales. Hay que corregirlos antes de cerrar.',
          {
            tipo: 'Tipo',
            ref: 'Documento',
            fecha: 'Fecha',
            debito: 'Débito',
            credito: 'Crédito',
            diferencia: 'Diferencia',
          },
          d,
        ),
      );
    }

    // Saldos e inventario son de toda la empresa: solo se revisan al cerrar todo el libro
    if (todo) {
      const excepciones = await this.bloqueos.excepciones(ENTIDAD);
      const volteadas = await this.volteadasCuenta(hasta, excepciones);
      agregar(
        v.get('INTEGROS_BLOQUEO_VOLTEADAS') === 'bloquear' ? bloqueantes : alertas,
        volteadas,
      );
      agregar(
        alertas,
        await this.volteadasTercero(
          hasta,
          cuentasRevisionTercero(v.get('INTEGROS_BLOQUEO_CUENTAS_TERCERO')),
          excepciones,
        ),
      );
      agregar(
        alertas,
        conHallazgo(
          'inventario_negativo',
          'Productos con inventario negativo',
          'Productos que al cierre quedaron con existencia negativa en una bodega. No impide el cierre; queda informado en el acta.',
          { producto: 'Producto', bodega: 'Bodega', cantidad: 'Cantidad' },
          await this.repositorio.inventarioNegativo(diaSiguiente(hasta)),
        ),
      );
    }
    if (compras) agregar(alertas, await this.documentosDian(desde, hasta));

    return { puede_cerrar: bloqueantes.length === 0, bloqueantes, alertas };
  }

  private async volteadasCuenta(
    hasta: string,
    excepciones: ReadonlyArray<{ prefijo: string; naturaleza: string }>,
  ): Promise<Hallazgo> {
    const filas = (await this.repositorio.saldosPorCuenta(ENTIDAD, hasta)).flatMap((o) => {
      const nat = naturalezaCuenta(o.cuenta, excepciones);
      return saldoContrario(nat, Number(o.saldo))
        ? [
            {
              cuenta: o.cuenta,
              nombre: o.nombre,
              saldo: o.saldo,
              naturaleza: nat === 'debito' ? 'Débito' : 'Crédito',
            },
          ]
        : [];
    });
    return {
      codigo: 'volteadas_cuenta',
      titulo: 'Cuentas con saldo contrario a su naturaleza',
      descripcion:
        'Saldo acumulado al cierre contrario a la naturaleza de la cuenta (por ejemplo, una caja con saldo crédito). Si la cuenta puede tener ese saldo por política de la empresa, agrégala a las excepciones.',
      cantidad: filas.length,
      columnas: {
        cuenta: 'Cuenta',
        nombre: 'Nombre',
        naturaleza: 'Naturaleza',
        saldo: 'Saldo (débito − crédito)',
      },
      filas: filas.slice(0, MAX_FILAS_REVISION),
    };
  }

  private async volteadasTercero(
    hasta: string,
    prefijos: string[],
    excepciones: ReadonlyArray<{ prefijo: string; naturaleza: string }>,
  ): Promise<Hallazgo | null> {
    if (!prefijos.length) return null;
    const todas = (await this.repositorio.saldosPorTercero(ENTIDAD, hasta, prefijos))
      .filter((o) => saldoContrario(naturalezaCuenta(o.cuenta, excepciones), Number(o.saldo)))
      .sort((a, b) => Math.abs(Number(b.saldo)) - Math.abs(Number(a.saldo)));
    const filas = todas.slice(0, MAX_FILAS_REVISION);
    const nombres = await this.repositorio.nombresTerceros(
      [...new Set(filas.filter((f) => f.tipoTercero === 2).map((f) => f.idTercero))],
      [...new Set(filas.filter((f) => f.tipoTercero !== 2).map((f) => f.idTercero))],
    );
    return {
      codigo: 'volteadas_tercero',
      titulo: 'Terceros con saldo contrario',
      descripcion:
        'Terceros cuyo saldo en una cuenta es contrario a su naturaleza aunque la cuenta en total esté bien (pagos dobles, anticipos, cruces errados). Conviene revisarlos para que la cartera y las cuentas por pagar queden limpias.',
      cantidad: todas.length,
      columnas: {
        cuenta: 'Cuenta',
        nombre_cuenta: 'Nombre de la cuenta',
        tercero: 'Tercero',
        saldo: 'Saldo (débito − crédito)',
      },
      filas: filas.map((f) => ({
        cuenta: f.cuenta,
        nombre_cuenta: f.nombreCuenta,
        tipo_tercero: f.tipoTercero,
        fk_tercero: f.idTercero,
        saldo: f.saldo,
        tercero:
          (f.tipoTercero === 2
            ? nombres.terceros.get(f.idTercero)
            : nombres.usuarios.get(f.idTercero)) || `Tercero #${f.idTercero}`,
      })),
    };
  }

  /**
   * integrosRadianDocumentos: documentos del listado de la DIAN emitidos en el periodo, con su
   * estado frente a las compras. Se cruzan por CUFE y, si no, por NIT del emisor + número (con
   * prefijo y sin él). Sin listado cargado, ninguno. Corrige integros: el CUFE del listado se
   * comparaba sin pasarlo a minúscula, como sí se hace con el de la compra.
   */
  async documentosRadian(desde: string, hasta: string): Promise<DocumentoRadianEstado[]> {
    if (!(await this.repositorio.existeRadian())) return [];
    const docs = await this.repositorio.documentosRadian(ENTIDAD, desde, hasta);
    if (!docs.length) return [];
    const candidatas = await this.repositorio.comprasCandidatas(
      ENTIDAD,
      [...new Set(docs.map((d) => d.cufe.trim().toLowerCase()).filter((c) => c !== ''))],
      [...new Set(docs.map((d) => d.nitEmisor))],
    );
    // Si hay varias, gana la validada o pagada, luego el borrador, luego la anulada
    const rango: Record<number, number> = { 1: 3, 2: 3, 0: 2, 3: 1 };
    const mejor = (mapa: Map<string, CompraCandidata>, clave: string, c: CompraCandidata) => {
      const actual = mapa.get(clave);
      if (!actual || (rango[c.estado] ?? 0) > (rango[actual.estado] ?? 0)) mapa.set(clave, c);
    };
    const porCufe = new Map<string, CompraCandidata>();
    const porNumero = new Map<string, CompraCandidata>();
    for (const c of candidatas) {
      if (c.cufe !== '') mejor(porCufe, c.cufe, c);
      mejor(porNumero, `${normalizarNit(c.nit)}|${normalizarNumero(c.refProveedor)}`, c);
    }
    return docs.map((d) => {
      const factura =
        porCufe.get(d.cufe.trim().toLowerCase()) ??
        porNumero.get(`${d.nitEmisor}|${normalizarNumero(d.numero)}`) ??
        porNumero.get(`${d.nitEmisor}|${normalizarNumero(d.folio)}`) ??
        null;
      return {
        id: d.id,
        cufe: d.cufe,
        tipo: d.tipo,
        numero: d.numero,
        fecha: d.fecha,
        nit: d.nitEmisor,
        emisor: d.emisor,
        iva: d.iva,
        total: d.total,
        estado_dian: d.estadoDian,
        estado: estadoRadian(d.estadoDian, d.revisado === 1, factura ? factura.estado : null),
        factura_id: factura ? factura.id : null,
        factura_ref: factura ? factura.ref : null,
        revisado: d.revisado,
        motivo_revision: d.motivoRevision,
      };
    });
  }

  /**
   * integrosRevisionDocumentosDian: documentos que la DIAN tiene a nombre de la empresa y no están
   * causados. Sin listado cargado no hay aviso.
   */
  private async documentosDian(desde: string, hasta: string): Promise<Hallazgo | null> {
    const docs = await this.documentosRadian(desde, hasta);
    if (!docs.length) return null;
    const situacion: Partial<Record<EstadoRadian, string>> = {
      faltante: 'Sin registrar',
      borrador: 'En borrador',
      anulada: 'Anulada en el sistema',
    };
    const filas = docs.flatMap((d) => {
      const nombre = situacion[d.estado];
      return nombre ? [{ ...d, situacion: nombre }] : [];
    });
    return {
      codigo: 'documentos_dian',
      titulo: 'Documentos de la DIAN sin causar',
      descripcion:
        'Documentos que la DIAN tiene a nombre de la empresa en este periodo y no están causados. Si alguno no se debe causar, márcalo como revisado con su motivo.',
      cantidad: filas.length,
      columnas: {
        numero: 'Número',
        fecha: 'Fecha',
        emisor: 'Emisor',
        total: 'Total',
        situacion: 'Situación',
      },
      filas: filas.slice(0, MAX_FILAS_REVISION),
    };
  }

  /**
   * integrosPeriodoRevisarPeriodo13: los 12 meses cerrados para todo el libro, la nota de cierre
   * fiscal validada con su asiento y las clases 4 a 7 en cero. Todo impide el cierre.
   */
  async revisarPeriodo13(anio: number): Promise<Revision> {
    const desde = `${anio}-01-01`;
    const hasta = `${anio}-12-31`;
    const bloqueantes: Hallazgo[] = [];

    const rangos = (await this.bloqueos.rangos(ENTIDAD)).filter((r) => r.docType === null);
    const meses = mesesSinCerrar(desde, hasta, rangos);
    if (meses.length) {
      bloqueantes.push({
        codigo: 'meses_abiertos',
        titulo: 'Meses sin cerrar',
        descripcion:
          'El cierre anual exige los 12 meses del año cerrados para todo el libro, mes a mes o con un solo bloqueo del año completo.',
        cantidad: meses.length,
        columnas: { mes: 'Mes' },
        filas: meses.map((mes) => ({ mes })),
      });
    }

    const nota = await this.repositorio.notaCierre(ENTIDAD, desde, hasta);
    if (!nota) {
      bloqueantes.push({
        codigo: 'sin_nota_cierre',
        titulo: 'Falta la nota de cierre fiscal',
        descripcion:
          'Genera el cierre en Contabilidad › Cierre fiscal; esa nota es el asiento del periodo 13.',
        cantidad: 1,
        columnas: { detalle: 'Detalle' },
        filas: [{ detalle: `No hay una nota de cierre fiscal validada para ${anio}.` }],
      });
    } else if (!nota.filas) {
      bloqueantes.push({
        codigo: 'nota_sin_asiento',
        titulo: 'La nota de cierre no tiene asiento',
        descripcion: 'Anula la nota de cierre fiscal y genérala de nuevo.',
        cantidad: 1,
        columnas: { detalle: 'Nota' },
        filas: [{ detalle: nota.ref }],
      });
    } else {
      const h = conHallazgo(
        'resultado_sin_cerrar',
        'Cuentas de resultado sin cerrar',
        `Con el asiento de cierre, las cuentas de las clases 4 a 7 del año deben quedar en cero. Si quedó saldo, hubo movimientos después de generar el cierre: anula la nota de cierre fiscal (${nota.ref}) y genérala de nuevo.`,
        { cuenta: 'Cuenta', saldo: 'Saldo' },
        await this.repositorio.resultadoSinCerrar(ENTIDAD, desde, hasta),
      );
      if (h.cantidad > 0) bloqueantes.push(h);
    }

    return { puede_cerrar: bloqueantes.length === 0, bloqueantes, alertas: [] };
  }
}
