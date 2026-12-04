import { BadRequestException } from '@nestjs/common';
import { Reloj } from '@erp/shared';
import type { Revision } from './bloqueos-periodos.reglas.js';
import { CierreAutomaticoService, listaPendientes } from './cierre-automatico.service.js';

const LIMPIA: Revision = { puede_cerrar: true, bloqueantes: [], alertas: [] };
const hallazgo = (codigo: string, titulo: string, cantidad: number) => ({
  codigo,
  titulo,
  descripcion: '',
  cantidad,
  columnas: {},
  filas: [],
});
const PENDIENTE: Revision = {
  puede_cerrar: false,
  bloqueantes: [hallazgo('borradores', 'Facturas en borrador', 3)],
  alertas: [
    hallazgo('documentos_dian', 'Documentos de la DIAN sin causar', 2),
    hallazgo('inventario_negativo', 'Inventario negativo', 9),
  ],
};

function crear(
  hoy: [number, number, number],
  opciones: {
    constantes?: Record<string, string>;
    cubre?: boolean;
    crear?: () => Promise<{ mensaje: string; ids: number[] }>;
    revision?: Revision;
    rangos?: number;
    responsables?: boolean;
    excedidos?: Array<Record<string, unknown>>;
    revisionJson?: string | null;
  } = {},
) {
  const constantes = {
    INTEGROS_BLOQUEO_AUTO_ACTIVO: '1',
    INTEGROS_BLOQUEO_AUTO_DIA: '8',
    INTEGROS_BLOQUEO_AUTO_AVISO_DIAS: '3',
    INTEGROS_BLOQUEO_AUTO_USUARIOS: '',
    ...opciones.constantes,
  };
  const operacion = {
    bloqueoQueCubre: vi.fn().mockResolvedValue(opciones.cubre ? { estado: 1 } : null),
    crear: vi.fn(opciones.crear ?? (async () => ({ mensaje: 'Periodo bloqueado.', ids: [44] }))),
  };
  const revision = { revisarCierre: vi.fn().mockResolvedValue(opciones.revision ?? LIMPIA) };
  const tardios = {
    hayResponsables: vi.fn().mockResolvedValue(opciones.responsables ?? false),
    excedidos: vi.fn().mockResolvedValue(opciones.excedidos ?? []),
  };
  const avisos: Array<{
    usuarios: readonly number[];
    titulo: string;
    mensaje: string;
    clave: string;
  }> = [];
  const notificaciones = {
    avisarUnaVez: vi.fn(
      async (
        usuarios: readonly number[],
        a: { titulo: string; mensaje: string },
        clave: string,
      ) => {
        avisos.push({ usuarios, titulo: a.titulo, mensaje: a.mensaje, clave });
        return usuarios.length;
      },
    ),
  };
  const directorio = {
    idsActivosEntre: vi.fn(async (ids: number[]) => ids.filter((i) => i !== 99)),
    idsConPermiso: vi.fn().mockResolvedValue([1, 4]),
  };
  const reloj = new Reloj();
  vi.spyOn(reloj, 'ahora').mockReturnValue(new Date(hoy[0], hoy[1] - 1, hoy[2], 6, 30));
  const servicio = new CierreAutomaticoService(
    operacion as never,
    revision as never,
    tardios as never,
    { rangos: vi.fn().mockResolvedValue(Array(opciones.rangos ?? 0).fill({})) } as never,
    { revisionJson: vi.fn().mockResolvedValue(opciones.revisionJson ?? null) } as never,
    notificaciones as never,
    directorio as never,
    {
      valores: vi.fn(
        async (n: string[]) =>
          new Map(
            n.flatMap<[string, string]>((k) => {
              const v = constantes[k as keyof typeof constantes];
              return v !== undefined ? [[k, v]] : [];
            }),
          ),
      ),
    } as never,
    reloj,
  );
  return { servicio, operacion, revision, avisos, directorio };
}

describe('listaPendientes', () => {
  it('bloqueantes y documentos de la DIAN', () => {
    expect(listaPendientes(PENDIENTE)).toBe(
      'Facturas en borrador: 3; Documentos de la DIAN sin causar: 2',
    );
  });
});

describe('CierreAutomaticoService', () => {
  it('desactivado: no cierra ni avisa', async () => {
    const { servicio, operacion } = crear([2026, 12, 8], {
      constantes: { INTEGROS_BLOQUEO_AUTO_ACTIVO: '0' },
    });
    expect(await servicio.ejecutar()).toEqual({
      salida: 'Cierre automático: desactivado.',
      errores: 0,
    });
    expect(operacion.crear).not.toHaveBeenCalled();
  });

  it('día inválido: error', async () => {
    const { servicio } = crear([2026, 12, 8], { constantes: { INTEGROS_BLOQUEO_AUTO_DIA: '30' } });
    expect((await servicio.ejecutar()).errores).toBe(1);
  });

  it('antes del día de cierre no cierra', async () => {
    const { servicio, operacion } = crear([2026, 12, 4]);
    expect((await servicio.ejecutar()).salida).toBe(
      'Cierre automático: no correspondía cerrar ni avisar hoy.',
    );
    expect(operacion.crear).not.toHaveBeenCalled();
  });

  it('el día de cierre bloquea el mes anterior sin usuario y avisa con los avisos del cierre', async () => {
    const { servicio, operacion, avisos } = crear([2026, 12, 8], {
      revisionJson: JSON.stringify({
        fecha: 'x',
        revision: {
          ...LIMPIA,
          alertas: [hallazgo('inventario_negativo', 'Inventario negativo', 9)],
        },
      }),
    });
    const r = await servicio.ejecutar();
    expect(operacion.crear).toHaveBeenCalledWith(null, {
      modo: 'mes',
      desde: '2026-11-01',
      hasta: '2026-11-30',
      alcance: 'todo',
      grupos: [],
      motivo: 'Cierre automático del mes',
    });
    expect(avisos).toEqual([
      {
        usuarios: [1, 4],
        titulo: 'Cierre contable hecho',
        mensaje:
          'Se cerró la contabilidad de noviembre de 2026. Quedó con avisos: Inventario negativo: 9. El detalle está en el acta.',
        clave: 'bloqueo_auto_hecho|2026-11-01',
      },
    ]);
    expect(r).toEqual({
      salida:
        'Cierre automático: se bloqueó noviembre de 2026. Aviso «Cierre contable hecho» enviado a 2 usuario(s).',
      errores: 0,
    });
  });

  it('ya bloqueado: lo dice solo el día de cierre', async () => {
    expect((await crear([2026, 12, 8], { cubre: true }).servicio.ejecutar()).salida).toBe(
      'Cierre automático: noviembre de 2026 ya estaba bloqueado.',
    );
    expect((await crear([2026, 12, 9], { cubre: true }).servicio.ejecutar()).salida).toBe(
      'Cierre automático: no correspondía cerrar ni avisar hoy.',
    );
  });

  it('con pendientes no cierra y avisa una vez por día a los usuarios configurados activos', async () => {
    const { servicio, avisos } = crear([2026, 12, 10], {
      constantes: { INTEGROS_BLOQUEO_AUTO_USUARIOS: '5,99' },
      crear: () =>
        Promise.reject(
          new BadRequestException({
            error: 'No se puede cerrar todavía. Facturas en borrador: 3.',
            revision: PENDIENTE,
          }),
        ),
    });
    const r = await servicio.ejecutar();
    expect(avisos).toEqual([
      {
        usuarios: [5],
        titulo: 'No se pudo cerrar noviembre de 2026',
        mensaje:
          'No se puede cerrar todavía. Facturas en borrador: 3. Corrígelos para que el cierre se haga solo.',
        clave: 'bloqueo_auto_pend|2026-11-01|2026-12-10',
      },
    ]);
    expect(r.errores).toBe(0);
  });

  it('otro error al bloquear cuenta como error', async () => {
    const { servicio } = crear([2026, 12, 8], {
      crear: () => Promise.reject(new BadRequestException({ error: 'Ya hay un bloqueo…' })),
    });
    expect(await servicio.ejecutar()).toEqual({
      salida: 'Cierre automático: no se pudo bloquear noviembre de 2026. Ya hay un bloqueo…',
      errores: 1,
    });
  });

  it('aviso previo: faltan exactamente los días configurados, con lo que falta hoy', async () => {
    const { servicio, avisos, revision } = crear([2026, 12, 5], { revision: PENDIENTE });
    await servicio.ejecutar();
    expect(revision.revisarCierre).toHaveBeenCalledWith('2026-11-01', '2026-11-30', null);
    expect(avisos).toEqual([
      {
        usuarios: [1, 4],
        titulo: 'Cierre contable programado',
        mensaje:
          'El día 8 se cerrará la contabilidad de noviembre de 2026. Termina de contabilizar lo pendiente antes de esa fecha. Hoy faltan: Facturas en borrador: 3; Documentos de la DIAN sin causar: 2.',
        clave: 'bloqueo_auto|2026-12-08',
      },
    ]);
  });

  it('aviso previo del mes siguiente cuando ya pasó el día de cierre', async () => {
    const { servicio, avisos } = crear([2026, 12, 29], {
      constantes: { INTEGROS_BLOQUEO_AUTO_DIA: '1' },
      cubre: true,
    });
    await servicio.ejecutar();
    expect(avisos.map((a) => [a.titulo, a.clave])).toEqual([
      ['Cierre contable programado', 'bloqueo_auto|2027-01-01'],
    ]);
    expect(avisos[0]?.mensaje).toContain(
      'El día 1 se cerrará la contabilidad de diciembre de 2026.',
    );
  });

  it('día 1: avisa los pendientes del mes anterior aunque el cierre automático esté apagado si hay cierres', async () => {
    const { servicio, avisos } = crear([2026, 12, 1], {
      constantes: { INTEGROS_BLOQUEO_AUTO_ACTIVO: '0' },
      rangos: 2,
      revision: PENDIENTE,
    });
    const r = await servicio.ejecutar();
    expect(avisos[0]).toMatchObject({
      titulo: 'Pendientes para cerrar noviembre de 2026',
      clave: 'bloqueo_pend_dia1|2026-11-01',
    });
    expect(r.salida).toBe(
      'Aviso «Pendientes para cerrar noviembre de 2026» enviado a 2 usuario(s). Cierre automático: desactivado.',
    );
    // Sin cierres ni cierre automático: no aplica
    const otro = crear([2026, 12, 1], {
      constantes: { INTEGROS_BLOQUEO_AUTO_ACTIVO: '0' },
      revision: PENDIENTE,
    });
    await otro.servicio.ejecutar();
    expect(otro.avisos).toEqual([]);
  });

  it('el día de cierre avisa a los responsables de las áreas con demasiados tardíos', async () => {
    const { servicio, avisos } = crear([2026, 12, 8], {
      constantes: { INTEGROS_BLOQUEO_AUTO_ACTIVO: '0' },
      responsables: true,
      excedidos: [
        {
          clave: 'ventas',
          etiqueta: 'Ventas',
          actual: 9,
          promedio: 1.3,
          umbral: 3,
          responsables: [3, 99],
        },
        {
          clave: 'compras',
          etiqueta: 'Compras',
          actual: 9,
          promedio: 1,
          umbral: 2,
          responsables: [],
        },
      ],
    });
    await servicio.ejecutar();
    expect(avisos).toEqual([
      {
        usuarios: [3],
        titulo: 'Documentos tardíos en Ventas',
        mensaje:
          'En Ventas se registraron 9 documentos de noviembre de 2026 después de terminado el mes; lo normal son 1.3 (umbral 3). Revisa si hay atraso y toma medidas.',
        clave: 'bloqueo_tardios|2026-11|ventas',
      },
    ]);
  });
});
