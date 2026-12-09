import { describe, expect, it, vi } from 'vitest';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { BaseNominaRepositorio } from './base-nomina.repositorio.js';
import { ParametrosNominaService } from './parametros-nomina.service.js';

function crear(
  fila: { smmlv: string; auxilio: string } | null,
  constantes: Record<string, string>,
) {
  const base = { valoresAnioFiscal: vi.fn(async () => fila) };
  const c = { valores: vi.fn(async () => new Map(Object.entries(constantes))) };
  return {
    base,
    servicio: new ParametrosNominaService(
      c as unknown as ConstantesService,
      base as unknown as BaseNominaRepositorio,
    ),
  };
}

const texto = (v: Awaited<ReturnType<ParametrosNominaService['valoresAnio']>>) =>
  v && { smmlv: v.smmlv.toString(), auxilio: v.auxilio.toString() };

describe('ParametrosNominaService.valoresAnio (regla del liquidador)', () => {
  it('usa la fila del año en Nomina Año Fiscal', async () => {
    const { servicio, base } = crear(
      { smmlv: '1423500', auxilio: '200000' },
      { SALARIO_MINIMO: '1750905', AUXILIO_TRANSPORTE: '249095' },
    );
    expect(texto(await servicio.valoresAnio(2025))).toEqual({
      smmlv: '1423500',
      auxilio: '200000',
    });
    expect(base.valoresAnioFiscal).toHaveBeenCalledWith(2025, undefined);
  });

  // Regresión: mercaboy solo tiene 2018–2020 en llx_c_nomina_configuracion. Primas y cesantías
  // tomaban 2020 (mínimo 877.802) y dejaban la base de 2026 sin auxilio de transporte.
  it('sin fila del año: las constantes SALARIO_MINIMO y AUXILIO_TRANSPORTE, no un año anterior', async () => {
    const { servicio } = crear(null, { SALARIO_MINIMO: '1750905', AUXILIO_TRANSPORTE: '249095' });
    expect(texto(await servicio.valoresAnio(2026))).toEqual({
      smmlv: '1750905',
      auxilio: '249095',
    });
  });

  it('sin fila ni constantes válidas: null', async () => {
    expect(await crear(null, {}).servicio.valoresAnio(2026)).toBeNull();
    expect(
      await crear(null, { SALARIO_MINIMO: '0', AUXILIO_TRANSPORTE: '249095' }).servicio.valoresAnio(
        2026,
      ),
    ).toBeNull();
    expect(
      await crear(null, { SALARIO_MINIMO: 'abc', AUXILIO_TRANSPORTE: '1' }).servicio.valoresAnio(
        2026,
      ),
    ).toBeNull();
  });
});
