import { Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import {
  CAMPOS_EGRESO,
  type EgresoDetalle,
  type EgresoFila,
  EgresosListadoRepositorio,
  type ResumenEgresos,
} from './egresos-listado.repositorio.js';
import { EgresosLibresRepositorio } from './egresos-libres.repositorio.js';

export interface EgresoFicha extends EgresoDetalle {
  /** Por qué no se gestiona desde Egresos (lo generó Nómina o Gastos y viáticos); null si se puede. */
  bloqueo: string | null;
}

/**
 * Listado de comprobantes de egreso con grilla del servidor (reemplaza contabilidad_list.php
 * ?action=egresos y getListEgresosSF) y ficha de solo lectura con medios de pago, facturas,
 * líneas y asiento. El permiso (integros.egresos.write) lo exige el controlador; integros no
 * revisaba ninguno.
 */
@Injectable()
export class EgresosListadoService {
  constructor(
    private readonly repositorio: EgresosListadoRepositorio,
    private readonly libres: EgresosLibresRepositorio,
  ) {}

  async consultar(
    entrada: unknown,
  ): Promise<{ filas: EgresoFila[]; total: number; valorTotal: string }> {
    return await this.repositorio.consultar(validarConsulta(CAMPOS_EGRESO, entrada));
  }

  /** Indicadores (KPI) del listado con los mismos filtros que la grilla; la página y el orden no cuentan. */
  async resumen(entrada: unknown): Promise<ResumenEgresos> {
    return await this.repositorio.resumen(validarConsulta(CAMPOS_EGRESO, entrada));
  }

  async ficha(id: number): Promise<EgresoFicha> {
    const e = await this.repositorio.ficha(id);
    if (!e) throw new NotFoundException({ error: 'El comprobante de egreso no existe.' });
    return { ...e, bloqueo: await this.libres.origenDe(id) };
  }
}
