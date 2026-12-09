import { Injectable, NotFoundException } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { tablaInformePdf } from '@erp/domain/informes';
import { logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig, type CeldaXlsx, crearXlsx, crearZip } from '@erp/shared';
import { NominasConsultasService } from '../liquidacion/nominas-consultas.service.js';
import {
  desprendiblePdf,
  type EmpresaPdf,
  observacionesNovedades,
  pesos,
} from './desprendible-pdf.js';
import {
  DocumentosNominaRepositorio,
  type FilaDesprendible,
  type LiquidacionDocumento,
} from './documentos-nomina.repositorio.js';

export interface ArchivoNomina {
  nombre: string;
  tipo: string;
  contenido: Buffer;
}

/** Columnas del Excel del detalle (exportXlsx de api_nomina), con el campo de detalleNomina. */
const COLUMNAS_EXCEL: Array<[string, string, boolean]> = [
  ['Nombre Completo', 'fullname', false],
  ['Referencia', 't_ref', false],
  ['Cedula', 'ue_cedula', false],
  ['Días Trabajados', 't_dias_trabajados', false],
  ['Salario Devengado', 't_salario_devengado', true],
  ['Total Extras', 'totalExtras', true],
  ['Auxilio de Transporte', 't_auxilio_transporte', true],
  ['Bonificación', 't_bono', true],
  ['Prima de Servicios', 't_valor_prima_periodo', true],
  ['Vacaciones', 't_valor_vacaciones_periodo', true],
  ['Licencias Remuneradas', 't_valor_licencia_periodo', true],
  ['Otros Devengos', 't_otros_devengos', true],
  ['Total Devengado', 't_total_devengado', true],
  ['Bono Ocasional', 't_bono_ocasional', true],
  ['Intereses de Cesantías', 't_intereses_cesantias', true],
  ['Salud', 't_salud', true],
  ['Pensión', 't_pension', true],
  ['Fondo de Solidaridad', 't_fondo_solidaridad', true],
  ['Retención', 't_retencion', true],
  ['Otras Deducciones', 't_otras_deducciones', true],
  ['Total Deducido', 't_total_deducido', true],
  ['Total Neto', 't_total_neto', true],
];
/** exportXlsx rechazaba más filas (413). */
const MAX_FILAS_EXCEL = 4500;

const nombreArchivo = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, '')
    .trim()
    .replace(/\s+/g, ' ') || 'archivo';
const fechaBarra = (iso: string) =>
  iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';

/**
 * Documentos de una liquidación de nómina: Excel del detalle, PDF resumen, desprendible de pago por
 * empleado y el ZIP con todos (exportXlsx, exportPdf, exportDesprendibles y getPdfPayroll de
 * custom/nomina). Se generan en memoria: no se escriben en documents como hacía Dolibarr.
 */
@Injectable()
export class DocumentosNominaService {
  constructor(
    private readonly repo: DocumentosNominaRepositorio,
    private readonly consultas: NominasConsultasService,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  private async liquidacion(id: number): Promise<LiquidacionDocumento> {
    const l = await this.repo.liquidacion(id);
    if (!l) throw new NotFoundException({ error: 'La liquidación no existe.' });
    return l;
  }

  private async empresa(): Promise<EmpresaPdf> {
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_LOGO',
      'MAIN_INFO_SOCIETE_LOGO_SMALL',
    ]);
    return {
      nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      nit: v.get('MAIN_INFO_SIREN') ?? '',
      logo: await logoEmpresaPdf(
        this.config.dolibarrDocumentsRoot,
        v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
        v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') || null,
      ),
    };
  }

  /** Excel con el detalle de la liquidación (una fila por empleado y una de totales). */
  async excel(id: number): Promise<ArchivoNomina> {
    const l = await this.liquidacion(id);
    // La consulta del detalle entrega páginas de hasta 500 filas.
    const d = { rowData: [] as Array<Record<string, unknown>> };
    for (let desde = 0; desde < MAX_FILAS_EXCEL; desde += 500) {
      const p = await this.consultas.detalle({ idNomina: id, desde, cantidad: 500 });
      d.rowData.push(...p.rowData);
      if (d.rowData.length >= p.count || p.rowData.length === 0) break;
    }
    const numero = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
    const filas = d.rowData.map((r) => ({
      celdas: COLUMNAS_EXCEL.map(([, campo, dinero]): CeldaXlsx =>
        dinero
          ? { v: numero(r[campo]), estilo: 'moneda' }
          : { v: (r[campo] as string | number | null) ?? '' },
      ),
    }));
    const totales = COLUMNAS_EXCEL.map(([, campo, dinero], i): CeldaXlsx => {
      if (i === 0) return { v: 'Totales', estilo: 'negrita' };
      if (!dinero) return { v: '' };
      return {
        v: d.rowData.reduce((a, r) => a + numero(r[campo]), 0),
        estilo: 'negritaMoneda',
      };
    });
    const contenido = crearXlsx([
      {
        nombre: 'Detalle de Nomina',
        anchos: COLUMNAS_EXCEL.map(([titulo, , dinero]) =>
          dinero ? 16 : Math.max(12, titulo.length + 2),
        ),
        fijarFila: 3,
        filas: [
          {
            celdas: [
              {
                v: `Nómina ${l.ref} (${fechaBarra(l.inicio)} - ${fechaBarra(l.fin)})`,
                estilo: 'titulo',
              },
            ],
            combinarHasta: 6,
          },
          { celdas: [] },
          { celdas: COLUMNAS_EXCEL.map(([titulo]) => ({ v: titulo, estilo: 'encabezado' })) },
          ...filas,
          { celdas: totales },
        ],
      },
    ]);
    return {
      nombre: `${nombreArchivo(`Nomina ${l.ref}`)}.xlsx`,
      tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      contenido,
    };
  }

  /** PDF resumen de la liquidación (getPdfListPayRoll): un renglón por empleado y el consolidado. */
  async pdf(id: number, usuario: string, ahora = new Date()): Promise<ArchivoNomina> {
    const l = await this.liquidacion(id);
    const filas = await this.repo.filasDesprendible(id);
    const empresa = await this.empresa();
    const columnas: Array<[string, (f: FilaDesprendible) => string, boolean, number]> = [
      ['Nombre', (f) => `${f.apellidos} ${f.nombres}`.trim(), false, 170],
      ['Cédula', (f) => f.cedula, false, 90],
      ['Salario básico', (f) => f.basico, true, 95],
      ['Días', (f) => String(Number(f.diasTrabajados)), false, 45],
      ['Salario devengado', (f) => f.salarioDevengado, true, 95],
      ['Horas extras', (f) => f.horasExtras, true, 85],
      ['Aux. transporte', (f) => f.auxilioTransporte, true, 85],
      ['Bonificación', (f) => f.bono, true, 85],
      ['Bonif. ocasional', (f) => f.bonoOcasional, true, 85],
      ['Salud', (f) => f.salud, true, 80],
      ['Pensión', (f) => f.pension, true, 80],
      ['F. solidaridad', (f) => f.fondoSolidaridad, true, 80],
      ['Retención', (f) => f.retencion, true, 80],
      ['Otras deducciones', (f) => f.otrasDeducciones, true, 85],
      ['Total deducciones', (f) => f.totalDeducido, true, 90],
      ['Pago neto', (f) => f.totalNeto, true, 95],
    ];
    const suma = (fn: (f: FilaDesprendible) => string) =>
      filas.reduce((a, f) => a + (Number(fn(f)) || 0), 0);
    const dos = (n: number) => String(n).padStart(2, '0');
    const contenido = await tablaInformePdf(
      {
        titulo: `Nómina ${l.ref}`,
        subtitulo: `Periodo del ${fechaBarra(l.inicio)} al ${fechaBarra(l.fin)}`,
        condiciones: [],
        columnas: columnas.map(([titulo, , dinero, ancho]) => ({
          titulo,
          alinea: dinero ? 'derecha' : 'izquierda',
          ancho,
        })),
        filas: filas.map((f) => columnas.map(([, fn, dinero]) => (dinero ? pesos(fn(f)) : fn(f)))),
        totales: [
          { titulo: 'Total devengado', valor: `$ ${pesos(suma((f) => f.totalDevengado))}` },
          { titulo: 'Total deducciones', valor: `$ ${pesos(suma((f) => f.totalDeducido))}` },
          { titulo: 'Consolidado (neto)', valor: `$ ${pesos(suma((f) => f.totalNeto))}` },
        ],
        totalFilas: filas.length,
      },
      {
        ...empresa,
        generado: `Generado el ${dos(ahora.getDate())}/${dos(ahora.getMonth() + 1)}/${ahora.getFullYear()} ${dos(ahora.getHours())}:${dos(ahora.getMinutes())} por ${usuario}`,
      },
    );
    return {
      nombre: `${nombreArchivo(`Nomina ${l.inicio} ${l.fin}`)}.pdf`,
      tipo: 'application/pdf',
      contenido,
    };
  }

  /** Desprendibles de las filas pedidas, con las observaciones de sus novedades. */
  private async desprendibles(
    l: LiquidacionDocumento,
    filas: FilaDesprendible[],
  ): Promise<Array<{ fila: FilaDesprendible; pdf: Buffer }>> {
    const [empresa, novedades] = await Promise.all([
      this.empresa(),
      this.repo.novedades(
        [...new Set(filas.map((f) => f.idUsuario))],
        filas[0]?.inicio || l.inicio,
        filas[0]?.fin || l.fin,
      ),
    ]);
    const out: Array<{ fila: FilaDesprendible; pdf: Buffer }> = [];
    for (const f of filas) {
      const obs = observacionesNovedades(novedades.filter((n) => n.idUsuario === f.idUsuario));
      out.push({ fila: f, pdf: await desprendiblePdf(f, empresa, obs) });
    }
    return out;
  }

  /** Desprendible de pago de un empleado de la liquidación. */
  async desprendible(id: number, idFila: number): Promise<ArchivoNomina> {
    const l = await this.liquidacion(id);
    const filas = await this.repo.filasDesprendible(id, idFila);
    if (filas.length === 0)
      throw new NotFoundException({ error: 'El empleado no está en la liquidación.' });
    const [d] = await this.desprendibles(l, filas);
    return {
      nombre: `${nombreArchivo(`Desprendible ${d.fila.cedula} ${d.fila.apellidos} ${d.fila.nombres} ${l.ref}`)}.pdf`,
      tipo: 'application/pdf',
      contenido: d.pdf,
    };
  }

  /** ZIP con el desprendible de cada empleado ("cédula apellidos nombres.pdf"). */
  async desprendiblesZip(id: number): Promise<ArchivoNomina> {
    const l = await this.liquidacion(id);
    const filas = await this.repo.filasDesprendible(id);
    if (filas.length === 0) {
      throw new NotFoundException({ error: 'La nómina no tiene empleados liquidados.' });
    }
    const usados = new Set<string>();
    const archivos = (await this.desprendibles(l, filas)).map(({ fila, pdf }) => {
      let nombre = nombreArchivo(`${fila.cedula} ${fila.apellidos} ${fila.nombres}`);
      while (usados.has(nombre)) nombre += '_';
      usados.add(nombre);
      return { nombre: `${nombre}.pdf`, datos: pdf };
    });
    return {
      nombre: `${nombreArchivo(`Desprendibles ${l.ref}`)}.zip`,
      tipo: 'application/zip',
      contenido: crearZip(archivos),
    };
  }
}
