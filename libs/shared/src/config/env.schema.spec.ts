import { describe, expect, it } from 'vitest';
import { esquemaEnv } from './env.schema.js';

const BASE = {
  TENANT_ID: 'prueba',
  LEGACY_DB_HOST: '127.0.0.1',
  LEGACY_DB_NAME: 'base',
  LEGACY_DB_USER: 'erp_node',
};

describe('DIAN_ENVIO_DESDE', () => {
  it('acepta fecha, fecha con hora y fecha con segundos', () => {
    for (const v of ['2026-12-01', '2026-12-01 08:00', '2026-12-01 08:00:30']) {
      expect(esquemaEnv.parse({ ...BASE, DIAN_ENVIO_DESDE: v }).DIAN_ENVIO_DESDE).toBe(v);
    }
  });

  it('vacía o ausente: sin filtro (todos los pendientes)', () => {
    expect(esquemaEnv.parse({ ...BASE, DIAN_ENVIO_DESDE: '' }).DIAN_ENVIO_DESDE).toBeUndefined();
    expect(esquemaEnv.parse({ ...BASE, DIAN_ENVIO_DESDE: '  ' }).DIAN_ENVIO_DESDE).toBeUndefined();
    expect(esquemaEnv.parse(BASE).DIAN_ENVIO_DESDE).toBeUndefined();
  });

  it('rechaza formatos que MySQL leería distinto', () => {
    for (const v of ['01/12/2026', '2026-12-1', '2026-12-01T08:00', 'mañana']) {
      expect(esquemaEnv.safeParse({ ...BASE, DIAN_ENVIO_DESDE: v }).success).toBe(false);
    }
  });
});

describe('NOMINA_WEB', () => {
  it('apagada si no está en el entorno del cliente', () => {
    expect(esquemaEnv.parse(BASE).NOMINA_WEB).toBe(false);
  });

  it('se enciende con true', () => {
    expect(esquemaEnv.parse({ ...BASE, NOMINA_WEB: 'true' }).NOMINA_WEB).toBe(true);
  });
});
