import { BadRequestException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  crearXlsx,
  type CeldaXlsx,
  type EstiloCeldaXlsx,
  type FilaXlsx,
  type HojaXlsx,
  Reloj,
} from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  ComprasSugeridasRepositorio,
  type FilaCompraSugerida,
} from './compras-sugeridas.repositorio.js';
import { ComprasSugeridasService } from './compras-sugeridas.service.js';
import { FORMULAS_PEDIDO } from './formulas-compras-sugeridas.service.js';

/** Proveedores por libro (integros: 5). */
export const MAX_PROVEEDORES_EXCEL = 20;
const PERIODOS: Record<string, { grupo: string; columna: string }> = {
  week: { grupo: 'ANÁLISIS SEMANAL', columna: 'Semanal' },
  '15d': { grupo: 'ANÁLISIS QUINCENAL', columna: 'Quincenal' },
  month: { grupo: 'ANÁLISIS MENSUAL', columna: 'Mensual' },
};

const ENTRADA = z
  .object({
    proveedores: z
      .array(z.number().int().positive())
      .min(1, 'No se especificaron proveedores.')
      .max(MAX_PROVEEDORES_EXCEL, `Máximo ${MAX_PROVEEDORES_EXCEL} proveedores por exportación.`),
    /** Los parámetros de la grilla (período, fechas, almacenes, categorías, solo pendientes). */
    parametros: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

// Estilos de la hoja (los colores de integros).
const E = {
  cabecera: { negrita: true, tamano: 11 },
  proveedor: { negrita: true, tamano: 12, color: '1A1A2E' },
  grupoRojo: {
    negrita: true,
    color: 'FFFFFF',
    fondo: 'D03030',
    horizontal: 'centro',
    vertical: 'centro',
  },
  grupoAzul: {
    negrita: true,
    color: 'FFFFFF',
    fondo: '4472C4',
    horizontal: 'centro',
    vertical: 'centro',
  },
  encabezado: {
    negrita: true,
    tamano: 9,
    fondo: 'F2DCDB',
    horizontal: 'centro',
    vertical: 'centro',
    ajustar: true,
    borde: true,
  },
  total: { negrita: true, fondo: 'F2F2F2' },
} satisfies Record<string, EstiloCeldaXlsx>;

const formulaEstilo = (conFormula: boolean, negrita: boolean, tamano = 9): EstiloCeldaXlsx => ({
  negrita,
  tamano,
  color: conFormula ? '4A3FA0' : '1E4FA0',
  fondo: conFormula ? 'EDE9FC' : 'EFF6FF',
});

const numero = (v: string | null): number | null => {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Excel por proveedor de Compras sugeridas (integros api_compraspendientes
 * exportarAnalisisPorProveedores y _generarSheetProveedor): una hoja por proveedor con los productos
 * cuyo mejor precio es de ese proveedor (los mismos de la grilla), con su rotación, proyección,
 * inventario, lo que viene en camino, el pedido sugerido y los precios. Mismo diseño de integros
 * (colores, grupos, formatos), sin el texto rotado de los encabezados.
 *
 * Corrige integros: usa el mismo cálculo de la grilla (almacenes elegidos, "solo pendientes" y lo
 * que viene en camino) en vez del global; la proyección es la misma con que se calcula el pedido
 * (integros redondeaba distinto y sin fórmula tomaba el stock sugerido aunque hubiera deseado), así
 * que Proyección − Inventario − En camino = Pedido; no corta los decimales; hasta 20 proveedores.
 */
@Injectable()
export class ExcelComprasSugeridasService {
  constructor(
    private readonly sugeridas: ComprasSugeridasService,
    private readonly repositorio: ComprasSugeridasRepositorio,
    private readonly reloj: Reloj,
  ) {}

  async generar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ nombre: string; tipo: string; contenido: Buffer }> {
    const r = ENTRADA.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const ids = [...new Set(r.data.proveedores)];
    const parametros = r.data.parametros;
    const proveedores = new Map(
      (await this.repositorio.proveedoresConFormula(actor.entity, '')).map((p) => [p.id, p]),
    );
    const falta = ids.find((id) => !proveedores.has(id));
    if (falta !== undefined) {
      throw new BadRequestException({
        error: `El tercero #${falta} no es un proveedor con precios de proveedor.`,
      });
    }
    const op = await this.sugeridas.opciones(actor, tiene);
    const periodo = PERIODOS[String(parametros.periodo)] ?? PERIODOS.week;
    const ahora = this.reloj.ahora();
    const dd = (n: number) => String(n).padStart(2, '0');
    const fecha = `${dd(ahora.getDate())}/${dd(ahora.getMonth() + 1)}/${ahora.getFullYear()}`;
    const contexto = {
      fecha,
      periodo,
      costo: op.fuente.conIva ? 'Costo c/IVA' : 'Costo',
      margen: op.tipoMargen === 'rentabilidad' ? 'Rentab.%' : 'Utilidad %',
    };

    const hojas: HojaXlsx[] = [];
    const usados = new Set<string>();
    for (const id of ids) {
      const p = proveedores.get(id)!;
      const filas: FilaCompraSugerida[] = [];
      for (let desde = 0; ; desde += 500) {
        const pagina = await this.sugeridas.consultar(
          actor,
          {
            desde,
            cantidad: 500,
            orden: { campo: 'producto', descendente: false },
            filtros: [{ campo: 'idProveedor', operador: 'igual', valores: [id] }],
            parametros,
          },
          tiene,
        );
        if (pagina.almacenRequerido) {
          throw new BadRequestException({ error: 'Seleccione al menos un almacén.' });
        }
        filas.push(...pagina.filas);
        if (filas.length >= pagina.total || pagina.filas.length === 0) break;
      }
      let nombre = p.nombre.replace(/[[\]:*?/\\]/g, '').slice(0, 31) || `Proveedor ${id}`;
      if (usados.has(nombre.toLowerCase())) nombre = `${nombre.slice(0, 24)} (${id})`;
      usados.add(nombre.toLowerCase());
      hojas.push(this.hoja(nombre, p.nombre, p.formula, filas, contexto));
    }
    const aaaammdd = `${ahora.getFullYear()}${dd(ahora.getMonth() + 1)}${dd(ahora.getDate())}`;
    return {
      nombre: `analisis_compras_${aaaammdd}.xlsx`,
      tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      contenido: crearXlsx(hojas),
    };
  }

  /** _generarSheetProveedor: encabezado, fórmula, grupos, columnas, productos y total. */
  private hoja(
    nombre: string,
    proveedor: string,
    formula: string,
    filas: FilaCompraSugerida[],
    c: {
      fecha: string;
      periodo: { grupo: string; columna: string };
      costo: string;
      margen: string;
    },
  ): HojaXlsx {
    const f = FORMULAS_PEDIDO.find((x) => x.codigo === formula);
    const factor = f ? f.factor.replace('.', ',') : '';
    const vacio = (n: number, estilo?: CeldaXlsx['estilo']): CeldaXlsx[] =>
      Array.from({ length: n }, () => ({ v: null, estilo }));
    const fm = (negrita: boolean, tamano?: number) => formulaEstilo(!!f, negrita, tamano);

    const salida: FilaXlsx[] = [
      {
        alto: 22,
        celdas: [
          { v: 'FECHA:', estilo: E.cabecera },
          { v: null },
          { v: c.fecha, estilo: E.cabecera },
          { v: null },
          { v: 'PROVEEDOR:', estilo: E.cabecera },
          { v: null },
          { v: proveedor, estilo: E.proveedor },
          ...vacio(4),
        ],
        combinar: [
          [0, 1],
          [4, 5],
          [6, 10],
        ],
      },
      {
        alto: 18,
        celdas: [
          { v: 'FÓRMULA:', estilo: fm(true) },
          { v: null, estilo: fm(false) },
          {
            v: f ? f.etiqueta : 'Automático (stock deseado o sugerido)',
            estilo: fm(true, 10),
          },
          ...vacio(3, fm(false)),
          {
            v: f
              ? `Proyección = Rot. mensual × ${factor}  −  Inventario  −  En camino`
              : 'Proyección = Stock deseado del producto, o el sugerido por la tendencia de ventas',
            estilo: fm(false),
          },
          ...vacio(4, fm(false)),
        ],
        combinar: [
          [0, 1],
          [2, 5],
          [6, 10],
        ],
      },
      { alto: 4, celdas: [] },
      {
        alto: 20,
        celdas: [
          { v: null },
          { v: null },
          { v: c.periodo.grupo, estilo: E.grupoRojo },
          ...vacio(5, E.grupoRojo),
          { v: 'PRECIOS', estilo: E.grupoAzul },
          ...vacio(2, E.grupoAzul),
        ],
        combinar: [
          [0, 1],
          [2, 7],
          [8, 10],
        ],
      },
      {
        alto: 32,
        celdas: [
          'ÍTEM',
          'PRODUCTO',
          'Mensual',
          c.periodo.columna,
          'Proyección',
          'Inv. Real',
          'En camino',
          'PEDIDO',
          c.costo,
          'Venta',
          c.margen,
        ].map((v) => ({ v, estilo: E.encabezado })),
      },
    ];

    filas.forEach((x, i) => {
      const fondo =
        x.urgencia === 'quiebre' || x.urgencia === 'critico'
          ? 'FFFF99'
          : x.urgencia === 'sin_historia'
            ? 'F5F5F5'
            : undefined;
      const base: EstiloCeldaXlsx = { vertical: 'centro', ...(fondo ? { fondo } : {}) };
      const cantidad = (v: string | null): CeldaXlsx => {
        const n = numero(v);
        return {
          v: n,
          estilo: {
            ...base,
            horizontal: 'derecha',
            formato: n !== null && !Number.isInteger(n) ? 'decimal' : 'entero',
          },
        };
      };
      const margen = numero(x.margen);
      salida.push({
        alto: 16,
        celdas: [
          { v: i + 1, estilo: { ...base, horizontal: 'centro' } },
          { v: x.producto ?? x.ref, estilo: base },
          cantidad(x.promedioMensual),
          cantidad(x.promedioPeriodo),
          cantidad(x.proyeccion),
          cantidad(x.stock),
          cantidad(x.enCamino),
          cantidad(x.sugerencia),
          {
            v: numero(x.precioMostrado),
            estilo: { ...base, horizontal: 'derecha', formato: 'entero' },
          },
          {
            v: numero(x.precioVenta),
            estilo: { ...base, horizontal: 'derecha', formato: 'entero' },
          },
          {
            // La fracción sin error de coma flotante (20.67 → 0.2067).
            v: margen === null ? null : Number(`${x.margen}e-2`),
            estilo: {
              ...base,
              horizontal: 'derecha',
              formato: 'porcentaje',
              ...(margen === null
                ? {}
                : margen < 5
                  ? { color: 'C00000' }
                  : margen >= 15
                    ? { color: '375623' }
                    : {}),
            },
          },
        ],
      });
    });
    salida.push({
      celdas: [
        { v: null, estilo: E.total },
        { v: `TOTAL PRODUCTOS: ${filas.length}`, estilo: E.total },
        ...vacio(9, E.total),
      ],
    });
    return {
      nombre,
      anchos: [7, 38, 10, 10, 11, 10, 10, 9, 13, 13, 10],
      fijarFila: 6,
      filas: salida,
    };
  }
}
