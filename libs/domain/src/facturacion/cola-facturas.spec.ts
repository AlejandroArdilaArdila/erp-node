import { describe, expect, it, vi } from 'vitest';
import type { ConsultasPdoLegado, SesionLegado } from '@erp/database';
import type { AppConfig } from '@erp/shared';
import { ColaFacturasService } from './cola-facturas.service.js';
import { procesarAsientos, procesarJsonDian } from './venta-pos-tareas.js';

// El JSON DIAN en TypeScript se compara con el procedimiento sobre copias de la base
// (sql/diagnostico/comparar-json-dian-factura.mts); aquí se reemplaza por la sesión falsa
// para probar solo la cola.
vi.mock('./venta-pos-asientos.js', () => ({
  generarAsientosContables: (
    s: SesionLegado,
    id: number,
    descripcion: string,
    usuario: unknown,
    nc: number,
  ) => s.llamar('sp_pos_generar_asientos_contables', [id, descripcion, usuario, nc, 0], 2),
}));
vi.mock('./venta-pos-json-dian.js', () => ({
  sembrarNumeracionLocal: async (s: SesionLegado, id: number, tipo: unknown, local: unknown[]) => {
    await s.llamar('sp_pos_dian_sembrar_numeracion_local', [id, tipo, ...local], 4);
  },
  armarJsonFacturaDian: (s: SesionLegado, id: number, regenerar: number) =>
    s.llamar('sp_pos_dian_armar_json_factura_interna', [id, regenerar], 4),
}));

/** Sesión falsa: registra todo y responde los CALL con lo que se le indique. */
function sesionFalsa(opciones: {
  llamar?: (sp: string, entradas: unknown[]) => unknown[] | Error;
  pendientes?: Array<Record<string, unknown>>;
  vigente?: boolean;
  candadosOcupados?: string[];
}) {
  const registro: string[] = [];
  const s: SesionLegado = {
    filas: (sql) => {
      if (sql.includes('LIMIT 20')) return Promise.resolve(opciones.pendientes ?? []);
      if (sql.includes('estado = 0'))
        return Promise.resolve(opciones.vigente === false ? [] : [{ ok: 1 }]);
      return Promise.resolve([]);
    },
    ejecutar: (sql, valores = []) => {
      const tipo = sql.includes('estado = 1')
        ? 'terminar'
        : sql.includes('ultimo_error = LEFT')
          ? 'posponer'
          : 'sql';
      registro.push(`${tipo}:${valores.slice(-2).join('/')}`);
      return Promise.resolve({ insertId: 0, filasAfectadas: 1 });
    },
    llamar: (sp, entradas) => {
      registro.push(`call:${sp}`);
      const r = opciones.llamar?.(sp, entradas) ?? [1, 'OK'];
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    },
    iniciar: () => {
      registro.push('iniciar');
      return Promise.resolve();
    },
    confirmar: () => {
      registro.push('confirmar');
      return Promise.resolve();
    },
    deshacer: () => {
      registro.push('deshacer');
      return Promise.resolve();
    },
    bloquear: (nombre) => {
      if (opciones.candadosOcupados?.includes(nombre)) return Promise.reject(new Error('ocupado'));
      registro.push(`bloquear:${nombre}`);
      return Promise.resolve();
    },
    soltar: (nombre) => {
      registro.push(`soltar:${nombre}`);
      return Promise.resolve();
    },
  };
  return { s, registro };
}

const errorSql = Object.assign(new Error('Deadlock'), {
  sqlState: '40001',
  sqlMessage: 'Deadlock found',
});

describe('procesarAsientos', () => {
  it('bien: transacción propia, tarea terminada', async () => {
    const { s, registro } = sesionFalsa({});
    const r = await procesarAsientos(s, 7, 3);
    expect(r).toEqual({ status: 1, mensaje: 'OK', errorSql: null });
    expect(registro).toEqual([
      'iniciar',
      'call:sp_pos_generar_asientos_contables',
      'terminar:7/asientos',
      'confirmar',
    ]);
  });

  it('error de configuración: responde el error del procedimiento y la tarea queda pendiente', async () => {
    const { s, registro } = sesionFalsa({ llamar: () => [2, 'Sin clasificación tributaria'] });
    const r = await procesarAsientos(s, 7, 3);
    expect(r.status).toBe(2);
    expect(r.mensaje).toBe('Sin clasificación tributaria');
    expect(registro).toContain('posponer:7/asientos');
    expect(registro.at(-1)).toBe('confirmar');
  });

  it('error de SQL: deshace solo lo contable, la tarea queda pendiente y no lanza (B35)', async () => {
    const { s, registro } = sesionFalsa({ llamar: () => errorSql });
    const r = await procesarAsientos(s, 7, 3);
    expect(r).toEqual({
      status: 2,
      mensaje: 'Error SQL [40001]: Deadlock found',
      errorSql: 'Error SQL [40001]: Deadlock found',
    });
    expect(registro.slice(-2)).toEqual(['deshacer', 'posponer:7/asientos']);
  });

  it('un error que no es de SQL se lanza', async () => {
    const { s } = sesionFalsa({ llamar: () => new Error('conexión perdida') });
    await expect(procesarAsientos(s, 7, 3)).rejects.toThrow('conexión perdida');
  });
});

describe('procesarJsonDian', () => {
  it('con numeración local siembra primero y luego arma el JSON', async () => {
    const { s, registro } = sesionFalsa({});
    await procesarJsonDian(s, 9, '2', ['cufe', 'qr']);
    expect(registro).toEqual([
      'call:sp_pos_dian_sembrar_numeracion_local',
      'call:sp_pos_dian_armar_json_factura_interna',
      'terminar:9/json_dian',
    ]);
  });

  it('status 0 (ya validada en la DIAN) cuenta como hecha; status 2 queda pendiente', async () => {
    const cero = sesionFalsa({ llamar: () => [0, 'ya validada'] });
    await procesarJsonDian(cero.s, 9, '1', null);
    expect(cero.registro).toEqual([
      'call:sp_pos_dian_armar_json_factura_interna',
      'terminar:9/json_dian',
    ]);
    const dos = sesionFalsa({ llamar: () => [2, 'falta la resolución'] });
    await procesarJsonDian(dos.s, 9, '1', null);
    expect(dos.registro).toContain('posponer:9/json_dian');
  });

  it('error de SQL: la tarea queda pendiente y no lanza (B35)', async () => {
    const { s, registro } = sesionFalsa({ llamar: () => errorSql });
    const r = await procesarJsonDian(s, 9, '1', null);
    expect(r.errorSql).toBe('Error SQL [40001]: Deadlock found');
    expect(registro).toContain('posponer:9/json_dian');
  });
});

describe('ColaFacturasService', () => {
  const crear = (s: SesionLegado, nativa = true) =>
    new ColaFacturasService(
      {
        sesion: <T>(fn: (x: SesionLegado) => Promise<T>) => fn(s),
      } as unknown as ConsultasPdoLegado,
      { ventaPosNativa: nativa } as AppConfig,
    );

  it('procesa las tareas vencidas con los datos guardados de la venta', async () => {
    const llamadas: Array<[string, unknown[]]> = [];
    const { s, registro } = sesionFalsa({
      pendientes: [
        { fk_facture: 5, tipo: 'asientos', datos: '{"usuario":3}' },
        { fk_facture: 6, tipo: 'json_dian', datos: { tipoFac: '2', local: null } },
      ],
      llamar: (sp, entradas) => {
        llamadas.push([sp, entradas]);
        return [1, 'OK'];
      },
    });
    await expect(crear(s).procesarPendientes()).resolves.toBe(2);
    expect(llamadas).toEqual([
      ['sp_pos_generar_asientos_contables', [5, 'Validación de factura de cliente', 3, 0, 0]],
      ['sp_pos_dian_armar_json_factura_interna', [6, 0]],
    ]);
    expect(registro).toContain('soltar:tarea-factura:5');
    expect(registro).toContain('soltar:tarea-factura:6');
  });

  it('otra instancia con la cola: no hace nada', async () => {
    const { s, registro } = sesionFalsa({
      pendientes: [{ fk_facture: 5, tipo: 'asientos', datos: '{}' }],
      candadosOcupados: ['cola-facturas'],
    });
    await expect(crear(s).procesarPendientes()).resolves.toBe(0);
    expect(registro).toEqual([]);
  });

  it('salta la tarea que la venta está ejecutando o que ya terminó', async () => {
    const ocupada = sesionFalsa({
      pendientes: [{ fk_facture: 5, tipo: 'asientos', datos: '{}' }],
      candadosOcupados: ['tarea-factura:5'],
    });
    await expect(crear(ocupada.s).procesarPendientes()).resolves.toBe(0);
    const terminada = sesionFalsa({
      pendientes: [{ fk_facture: 5, tipo: 'asientos', datos: '{}' }],
      vigente: false,
    });
    await expect(crear(terminada.s).procesarPendientes()).resolves.toBe(0);
    expect(terminada.registro.some((r) => r.startsWith('call:'))).toBe(false);
  });

  it('con la venta nativa apagada no arranca el temporizador', () => {
    const { s } = sesionFalsa({});
    const cola = crear(s, false);
    cola.onApplicationBootstrap();
    expect((cola as unknown as { temporizador: unknown }).temporizador).toBeNull();
  });
});
