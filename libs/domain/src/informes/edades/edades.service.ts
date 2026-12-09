import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { esDiaValido, formatearFecha, Reloj } from '@erp/shared';
import { z } from 'zod';
import { FECHA, separarParametros } from '../ventas/filtros-ventas.js';
import {
  CAMPOS_EDADES,
  CAMPOS_POR_TERCERO,
  CAMPOS_PROYECCION,
  type Corte,
  SEMANAS_PROYECCION,
  type TipoEdades,
} from './edades-sql.js';
import {
  type DatosTercero,
  type EdadDocumentoFila,
  EdadesRepositorio,
  type EdadPorTerceroFila,
  type EdadProyeccionFila,
  type MesTercero,
  type PagoTerceroFila,
  type TotalesEdades,
  type TotalesPorTercero,
  type TotalesProyeccion,
} from './edades.repositorio.js';
import { condicionPagoTraducida, medioPagoTraducido } from './textos-pago.js';

/** Fecha de corte opcional: vacía = hoy (hora local). */
const fechaCorte = z
  .string()
  .regex(FECHA)
  .refine(esDiaValido, 'Fecha inválida')
  .optional()
  .or(z.literal('').transform(() => undefined));

const esquemaDocumento = z
  .object({
    fechaCorte,
    /** Solo los documentos de este tercero (lista de la ficha). */
    tercero: z.number().int().positive().optional(),
  })
  .strict();
const esquemaAgrupado = z.object({ fechaCorte }).strict();

/** Semana de la proyección: rango de fechas ('Y-m-d', ambos incluidos). */
export interface SemanaProyeccion {
  desde: string;
  hasta: string;
}

export interface FichaTerceroEdades {
  corte: string;
  tercero: DatosTercero;
  /** Su fila de "Por tercero"; null si no tiene documentos abiertos al corte. */
  resumen: EdadPorTerceroFila | null;
  pagos: PagoTerceroFila[];
  /** 12 meses hasta el del corte, del más antiguo al más reciente. */
  mensual: MesTercero[];
}

/** Suma días a un 'Y-m-d' (aritmética de calendario, sin zona horaria). */
function masDias(dia: string, dias: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

/** Rango de cada semana de la proyección (etiquetasSemanas): semana k = corte + 7(k−1) … +6. */
export function semanasProyeccion(corte: string): Record<string, SemanaProyeccion> {
  return Object.fromEntries(
    Array.from({ length: SEMANAS_PROYECCION }, (_, i) => [
      `semana${i + 1}`,
      { desde: masDias(corte, 7 * i), hasta: masDias(corte, 7 * i + 6) },
    ]),
  );
}

/** Los 12 meses ('Y-m') que terminan en el del corte (mensualTercero). */
export function mesesHastaCorte(corte: string): string[] {
  const [a, m] = corte.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const f = new Date(Date.UTC(a, m - 1 - 11 + i, 1));
    return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

/**
 * Informes de edades de cartera de clientes y proveedores de la aplicación web (reemplazan
 * custom/informes: edades_clientes y edades_proveedores). Solo consulta; la exportación y la
 * configuración siguen en Dolibarr. Los permisos los exige el controlador.
 *
 * Fecha de corte: la que se pida o, si no viene, hoy en hora local (TZ), nunca UTC. Corte en el
 * pasado = cartera reconstruida a esa fecha; hoy o futuro = cartera actual con la mora contada al
 * corte. Corrige Dolibarr: una fecha de corte inválida (p. ej. 2026-02-30) se tomaba en silencio
 * como hoy; aquí es un 400.
 */
@Injectable()
export class EdadesService {
  constructor(
    private readonly repositorio: EdadesRepositorio,
    private readonly reloj: Reloj,
  ) {}

  private corte(entity: number, fecha: string | undefined): Corte {
    const hoy = formatearFecha(this.reloj.ahora());
    const corte = fecha ?? hoy;
    return { corte, historico: corte < hoy, entity };
  }

  /** Grilla por documento (listEdadesTerceros / listEdadesSuplier). */
  async porDocumento(
    tipo: TipoEdades,
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: EdadDocumentoFila[]; total: number; totales: TotalesEdades; corte: string }> {
    const { grilla, parametros } = separarParametros(entrada, esquemaDocumento);
    const consulta = validarConsulta(CAMPOS_EDADES, grilla);
    const c = this.corte(entity, parametros.fechaCorte);
    const r = await this.repositorio.porDocumento(tipo, c, consulta, parametros.tercero);
    return { ...r, corte: c.corte };
  }

  /** Estudio de cartera por tercero (edadesPorTercero). */
  async porTercero(
    tipo: TipoEdades,
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: EdadPorTerceroFila[];
    total: number;
    totales: TotalesPorTercero;
    corte: string;
  }> {
    const { grilla, parametros } = separarParametros(entrada, esquemaAgrupado);
    const consulta = validarConsulta(CAMPOS_POR_TERCERO, grilla);
    const c = this.corte(entity, parametros.fechaCorte);
    return { ...(await this.repositorio.porTercero(tipo, c, consulta)), corte: c.corte };
  }

  /** Proyección de vencimientos por semana (edadesProyeccion). */
  async proyeccion(
    tipo: TipoEdades,
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: EdadProyeccionFila[];
    total: number;
    totales: TotalesProyeccion;
    corte: string;
    semanas: Record<string, SemanaProyeccion>;
  }> {
    const { grilla, parametros } = separarParametros(entrada, esquemaAgrupado);
    const consulta = validarConsulta(CAMPOS_PROYECCION, grilla);
    const c = this.corte(entity, parametros.fechaCorte);
    const r = await this.repositorio.proyeccion(tipo, c, consulta);
    return { ...r, corte: c.corte, semanas: semanasProyeccion(c.corte) };
  }

  /** Ficha del tercero dentro del informe (fichaTerceroEdades). */
  async ficha(
    tipo: TipoEdades,
    entity: number,
    idTercero: number,
    fecha?: string,
  ): Promise<FichaTerceroEdades> {
    if (!Number.isInteger(idTercero) || idTercero <= 0) {
      throw new BadRequestException({ error: 'Falta el tercero.' });
    }
    const f = fechaCorte.safeParse(fecha);
    if (!f.success) throw new BadRequestException({ error: 'Parámetros inválidos (fechaCorte).' });
    const c = this.corte(entity, f.data);
    const meses = mesesHastaCorte(c.corte);
    const [tercero, resumen, pagos, mensual] = await Promise.all([
      this.repositorio.datosTercero(tipo, idTercero),
      this.repositorio.resumenTercero(tipo, c, idTercero),
      this.repositorio.pagosTercero(tipo, c, idTercero),
      this.repositorio.mensualTercero(tipo, c, idTercero, `${meses[0]}-01`),
    ]);
    if (!tercero) throw new HttpException({ error: 'Tercero no encontrado.' }, 404);
    return {
      corte: c.corte,
      tercero: {
        ...tercero,
        condicionPago: tercero.codigoCondicionPago
          ? condicionPagoTraducida(tercero.codigoCondicionPago, tercero.condicionPago)
          : tercero.condicionPago,
        medioPago: tercero.codigoMedioPago
          ? medioPagoTraducido(tercero.codigoMedioPago, tercero.medioPago)
          : tercero.medioPago,
      },
      resumen,
      pagos: pagos.map((p) => ({ ...p, medio: medioPagoTraducido(p.codigoMedio, p.medio) })),
      mensual: meses.map((mes) => ({
        mes,
        ...(mensual.get(mes) ?? { facturado: '0.00', notas: '0.00', pagado: '0.00' }),
      })),
    };
  }
}
