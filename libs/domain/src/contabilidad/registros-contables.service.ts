import { BadRequestException, Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  CAMPOS_CUENTA_LIBRO,
  CAMPOS_REGISTRO,
  type CuentaLibro,
  type RegistroContable,
  RegistrosContablesRepositorio,
  type TotalesLibro,
} from './registros-contables.repositorio.js';

/** Año fiscal pedido (por defecto el actual, en hora local). */
export function anioFiscal(valor: unknown, hoy: Date = new Date()): number {
  if (valor === undefined || valor === null || valor === '') return hoy.getFullYear();
  const a = Number(valor);
  if (!Number.isInteger(a) || a < 1900 || a > 2999) {
    throw new BadRequestException({ error: 'Año fiscal inválido.' });
  }
  return a;
}

/**
 * Registros contables de la aplicación web (reemplaza contabilidad_list.php?action=registrosContables
 * y su API libromayor): el libro por movimiento y agrupado por cuenta, de un año fiscal, con los
 * totales de todo lo filtrado. Permiso integros.contabilidad.read (el controlador).
 */
@Injectable()
export class RegistrosContablesService {
  constructor(
    private readonly repositorio: RegistrosContablesRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  async anios(): Promise<number[]> {
    const a = await this.repositorio.anios();
    const actual = new Date().getFullYear();
    return a.includes(actual) ? a : [actual, ...a].sort((x, y) => y - x);
  }

  async movimientos(
    anio: unknown,
    cuenta: unknown,
    entrada: unknown,
  ): Promise<{ filas: RegistroContable[]; total: number; totales: TotalesLibro }> {
    const c = validarConsulta(CAMPOS_REGISTRO, entrada);
    const cta = typeof cuenta === 'string' && cuenta.trim() !== '' ? cuenta.trim() : null;
    if (cta !== null && !/^\d{1,32}$/.test(cta)) {
      throw new BadRequestException({ error: 'Cuenta inválida.' });
    }
    const r = await this.repositorio.movimientos(c, anioFiscal(anio), cta);
    // Sin tercero (tipo 0) el movimiento es de la empresa, como en integros.
    if (r.filas.some((f) => f.tipoTercero === 0)) {
      const v = await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM']);
      const empresa = v.get('MAIN_INFO_SOCIETE_NOM') ?? null;
      for (const f of r.filas) if (f.tipoTercero === 0) f.tercero = empresa;
    }
    return r;
  }

  porCuenta(
    anio: unknown,
    entrada: unknown,
  ): Promise<{ filas: CuentaLibro[]; total: number; totales: TotalesLibro }> {
    return this.repositorio.porCuenta(
      validarConsulta(CAMPOS_CUENTA_LIBRO, entrada),
      anioFiscal(anio),
    );
  }
}
