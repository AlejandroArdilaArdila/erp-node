import { describe, expect, it, vi } from 'vitest';
import type { TransaccionesLegado } from '@erp/database';
import type { DirectorioUsuariosService, UsuarioAutenticado } from '@erp/domain/auth';
import type { FacturasPosService } from '@erp/domain/facturacion';
import {
  cuadreNuevo,
  diffAuditoria,
  dineroAuditoria,
  estadoParaHistorial,
  fotoCuadre,
  mismoCuadre,
  validarCuadre,
} from './cuadre-caja.reglas.js';
import type { CuadreCajaRepositorio, SesionCuadre } from './cuadre-caja.repositorio.js';
import { CuadreCajaService } from './cuadre-caja.service.js';

const MEDIOS = [
  { id: 3, nombre: 'Efectivo' },
  { id: 12, nombre: 'CREDIBANCO' },
  { id: 1, nombre: 'Nequi' },
];

describe('validarCuadre', () => {
  it('toma el nombre de la cuenta (no el que manda la pantalla) y omite los ceros', () => {
    const items = validarCuadre(
      {
        cuadre: [
          { id: 12, label: 'otro nombre', valor: 12000000 },
          { id: '3', valor: '15000000.5' },
          { id: 1, valor: '0' },
        ],
      },
      MEDIOS,
    );
    expect(items).toEqual([
      { id: 12, label: 'CREDIBANCO', valor: '12000000' },
      { id: 3, label: 'Efectivo', valor: '15000000.5' },
    ]);
  });

  it.each([
    [{ cuadre: [{ id: 99, valor: 1 }] }, 'La cuenta 99 no existe.'],
    [{ cuadre: [{ id: 3, valor: -5 }] }, 'El valor de Efectivo no es válido'],
    [{ cuadre: [{ id: 3, valor: '1.234' }] }, 'El valor de Efectivo no es válido'],
    [{ cuadre: [{ id: 3, valor: 'abc' }] }, 'El valor de Efectivo no es válido'],
    [
      {
        cuadre: [
          { id: 3, valor: 1 },
          { id: 3, valor: 2 },
        ],
      },
      'Efectivo está dos veces en el cuadre.',
    ],
    [{ cuadre: [{ valor: 1 }] }, 'Cada medio del cuadre necesita su cuenta.'],
    [{}, 'Envíe el cuadre como una lista de medios.'],
  ])('rechaza %j', (cuerpo, error) => {
    expect(() => validarCuadre(cuerpo, MEDIOS)).toThrow(error);
  });
});

describe('cuadreNuevo', () => {
  it('suma el total y toma como efectivo el primer medio con «efec» en el nombre', () => {
    expect(
      cuadreNuevo([
        { id: 12, label: 'CREDIBANCO', valor: '12000000' },
        { id: 3, label: 'Efectivo', valor: '15000000.25' },
      ]),
    ).toEqual({
      cuadreJson:
        '[{"id":12,"label":"CREDIBANCO","valor":12000000},{"id":3,"label":"Efectivo","valor":15000000.25}]',
      total: '27000000.25',
      efectivo: '15000000.25',
    });
  });

  it('sin medios: cuadre NULL, total 0 y sin efectivo (guardarCuadre)', () => {
    expect(cuadreNuevo([])).toEqual({ cuadreJson: null, total: '0', efectivo: null });
  });
});

const VACIO = { cuadreJson: null, contado: '0.00', efectivo: '0.00', cerrado: false };
const GUARDADO = {
  cuadreJson:
    '[{"id": 12, "label": "CREDIBANCO", "valor": 12000000}, {"id": 3, "label": "Efectivo", "valor": 15000000}]',
  contado: '27000000.00',
  efectivo: '15000000.00',
  cerrado: false,
};

describe('auditoría e historial como integros', () => {
  it('reproduce el registro real de integros (auditoría 905 de la sesión 14)', () => {
    expect(JSON.stringify(diffAuditoria(fotoCuadre(VACIO), fotoCuadre(GUARDADO)))).toBe(
      '[{"campo":"monto_contado_cajero","etiqueta":"Monto contado por el cajero","antes":"$ 0","despues":"$ 27.000.000"},{"campo":"efectivo_entregado","etiqueta":"Efectivo entregado","antes":"$ 0","despues":"$ 15.000.000"},{"campo":"cuadre_12","etiqueta":"Cuadre: CREDIBANCO","antes":"","despues":"$ 12.000.000"},{"campo":"cuadre_3","etiqueta":"Cuadre: Efectivo","antes":"","despues":"$ 15.000.000"}]',
    );
  });

  it('cerrar solo cambia el estado del cuadre', () => {
    expect(diffAuditoria(fotoCuadre(GUARDADO), fotoCuadre({ ...GUARDADO, cerrado: true }))).toEqual(
      [{ campo: 'cuadre_estado', etiqueta: 'Cuadre', antes: 'Abierto', despues: 'Cerrado' }],
    );
  });

  it('el historial guarda el estado como _snapshotCuadre', () => {
    expect(JSON.parse(estadoParaHistorial(VACIO, false))).toEqual({
      cuadre: [],
      monto_contado_cajero: 0,
      efectivo_entregado: 0,
    });
    expect(JSON.parse(estadoParaHistorial({ ...GUARDADO, cerrado: true }, true))).toEqual({
      cuadre: [
        { id: 12, label: 'CREDIBANCO', valor: 12000000 },
        { id: 3, label: 'Efectivo', valor: 15000000 },
      ],
      monto_contado_cajero: 27000000,
      efectivo_entregado: 15000000,
      cuadre_estado: 1,
    });
    expect(
      JSON.parse(estadoParaHistorial({ ...VACIO, contado: null, efectivo: null }, false)),
    ).toEqual({ cuadre: [], monto_contado_cajero: null, efectivo_entregado: null });
  });

  it('dinero con decimales solo si los tiene', () => {
    expect(dineroAuditoria('1234.50')).toBe('$ 1.234,50');
    expect(dineroAuditoria('-1234')).toBe('$ -1.234');
    expect(dineroAuditoria(null)).toBe('');
  });

  it('el mismo cuadre con otro formato de JSON o de decimales no es un cambio', () => {
    const otro = {
      ...GUARDADO,
      cuadreJson:
        '[{"id":12,"label":"CREDIBANCO","valor":12000000.0},{"id":3,"label":"Efectivo","valor":15000000}]',
      contado: '27000000',
    };
    expect(mismoCuadre(GUARDADO, otro)).toBe(true);
    expect(mismoCuadre(GUARDADO, { ...otro, efectivo: null })).toBe(false);
  });
});

const ACTOR = { id: 7, login: 'ana', nombre: 'Ana', admin: false, entity: 1 } as UsuarioAutenticado;

function servicio(inicial: Partial<SesionCuadre> | null) {
  let fila: SesionCuadre | null =
    inicial === null ? null : { id: 14, estado: 2, ...VACIO, cuadreJson: null, ...inicial };
  const historial: Array<{ accion: string; anteriores: string; nuevos: string; fecha: string }> =
    [];
  const auditoria: Array<{ cambios: unknown[]; fecha: string }> = [];
  const repo = {
    paraActualizar: vi.fn(() => Promise.resolve(fila && { ...fila })),
    releer: vi.fn(() => Promise.resolve(fila && { ...fila })),
    sesion: vi.fn(() => Promise.resolve(fila && { ...fila })),
    guardar: vi.fn(
      (_tx, _id, c: { cuadreJson: string | null; total: string; efectivo: string | null }) => {
        fila = {
          ...fila!,
          cuadreJson: c.cuadreJson,
          contado: `${c.total}.00`.replace(/\.(\d+)\.00$/, '.$1'),
          efectivo: c.efectivo,
        };
        return Promise.resolve();
      },
    ),
    cambiarEstado: vi.fn((_tx, _id, cerrado: boolean) => {
      fila = { ...fila!, cerrado };
      return Promise.resolve();
    }),
    registrarHistorial: vi.fn((_tx, h: (typeof historial)[number]) => {
      historial.push(h);
      return Promise.resolve();
    }),
    registrarAuditoria: vi.fn((_tx, a: (typeof auditoria)[number]) => {
      auditoria.push(a);
      return Promise.resolve();
    }),
    historial: vi.fn(() =>
      Promise.resolve([
        {
          id: 2,
          accion: 'cerrar',
          fecha: '2026-12-07 10:00:00',
          idUsuario: 7,
          anteriores:
            '{"cuadre": [], "monto_contado_cajero": 0, "efectivo_entregado": null, "cuadre_estado": 0}',
          nuevos:
            '{"cuadre": [], "monto_contado_cajero": 0, "efectivo_entregado": null, "cuadre_estado": 1}',
        },
      ]),
    ),
    referencia: vi.fn(() => Promise.resolve('2026-12-07 10:00:00')),
  };
  const facturas = {
    todasLasCuentas: vi.fn(() => Promise.resolve(MEDIOS)),
    sincronizadasDespuesDe: vi.fn(() =>
      Promise.resolve([
        {
          id: 5,
          ref: 'FP-1',
          tipo: 0,
          tipoFac: '2',
          datec: '2026-12-07 10:30:00',
          fechas: '2026-12-07 15:31:00',
          total: '50000.00000000',
          estado: 1,
        },
        {
          id: 6,
          ref: 'NC-1',
          tipo: 2,
          tipoFac: '2',
          datec: '2026-12-07 10:40:00',
          fechas: '2026-12-07 15:41:00',
          total: '-10000.00000000',
          estado: 1,
        },
      ]),
    ),
  };
  const directorio = {
    nombresPorIds: vi.fn(() =>
      Promise.resolve(new Map([[7, { id: 7, login: 'ana', nombre: 'Ana', apellido: 'Ríos' }]])),
    ),
  };
  const tx = { ejecutar: (f: (t: unknown) => unknown) => f({}) };
  const reloj = { ahora: () => new Date(2026, 11, 7, 14, 5, 0) };
  const s = new CuadreCajaService(
    repo as unknown as CuadreCajaRepositorio,
    tx as unknown as TransaccionesLegado,
    facturas as unknown as FacturasPosService,
    directorio as unknown as DirectorioUsuariosService,
    reloj,
  );
  return { s, repo, facturas, historial, auditoria, fila: () => fila };
}

const CUERPO = {
  cuadre: [
    { id: 12, valor: '12000000' },
    { id: 3, valor: '15000000' },
  ],
};

describe('CuadreCajaService', () => {
  it('guarda, deja historial «editar» y auditoría en hora local', async () => {
    const { s, historial, auditoria } = servicio({});
    const r = await s.guardar(ACTOR, 14, CUERPO);
    expect(r).toMatchObject({ cerrado: false, contado: '27000000', efectivo: '15000000' });
    expect(historial.map((h) => [h.accion, h.fecha])).toEqual([['editar', '2026-12-07 14:05:00']]);
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].fecha).toBe('2026-12-07 14:05:00');
  });

  it('guardar sin cambios no deja historial ni auditoría', async () => {
    const { s, historial, auditoria } = servicio({});
    await s.guardar(ACTOR, 14, CUERPO);
    await s.guardar(ACTOR, 14, CUERPO);
    expect(historial).toHaveLength(1);
    expect(auditoria).toHaveLength(1);
  });

  it('corrige integros: con la caja abierta no se cuadra (409)', async () => {
    const { s, repo } = servicio({ estado: 1 });
    await expect(s.guardar(ACTOR, 14, CUERPO)).rejects.toMatchObject({
      status: 409,
      response: { error: 'La caja está abierta: el cuadre se registra cuando se cierre.' },
    });
    await expect(s.cerrar(ACTOR, 14, {})).rejects.toMatchObject({ status: 409 });
    expect(repo.guardar).not.toHaveBeenCalled();
  });

  it('con el cuadre cerrado no se edita (409, texto de integros)', async () => {
    const { s } = servicio({ cerrado: true });
    await expect(s.guardar(ACTOR, 14, CUERPO)).rejects.toMatchObject({
      status: 409,
      response: { error: 'El cuadre está cerrado. Debe reabrirse para poder editarlo.' },
    });
    await expect(s.cerrar(ACTOR, 14, {})).rejects.toMatchObject({
      response: { error: 'El cuadre ya está cerrado.' },
    });
  });

  it('cerrar con lo escrito guarda y cierra en la misma operación', async () => {
    const { s, historial, auditoria, fila } = servicio({});
    const r = await s.cerrar(ACTOR, 14, CUERPO);
    expect(r.cerrado).toBe(true);
    expect(fila()?.contado).toBe('27000000.00');
    expect(historial.map((h) => h.accion)).toEqual(['editar', 'cerrar']);
    expect(JSON.parse(historial[1].nuevos)).toMatchObject({ cuadre_estado: 1 });
    expect(auditoria).toHaveLength(2);
  });

  it('cerrar sin cuadre solo cambia el estado', async () => {
    const { s, repo, historial } = servicio({});
    await s.cerrar(ACTOR, 14, {});
    expect(repo.guardar).not.toHaveBeenCalled();
    expect(historial.map((h) => h.accion)).toEqual(['cerrar']);
  });

  it('abrir: solo un cuadre cerrado', async () => {
    await expect(servicio({}).s.abrir(ACTOR, 14)).rejects.toMatchObject({
      response: { error: 'El cuadre ya está abierto.' },
    });
    const { s, historial } = servicio({ cerrado: true });
    expect((await s.abrir(ACTOR, 14)).cerrado).toBe(false);
    expect(historial.map((h) => h.accion)).toEqual(['abrir']);
  });

  it('sesión inexistente: 404', async () => {
    await expect(servicio(null).s.guardar(ACTOR, 14, CUERPO)).rejects.toMatchObject({
      status: 404,
      response: { error: 'Sesión no encontrada' },
    });
  });

  it('un valor inválido es 400 y no abre la transacción', async () => {
    const { s, repo } = servicio({});
    await expect(s.guardar(ACTOR, 14, { cuadre: [{ id: 3, valor: -1 }] })).rejects.toMatchObject({
      status: 400,
    });
    expect(repo.paraActualizar).not.toHaveBeenCalled();
  });

  it('historial con el nombre del usuario y los estados legibles', async () => {
    const [h] = await servicio({}).s.historial(14);
    expect(h).toEqual({
      id: 2,
      accion: 'cerrar',
      fecha: '2026-12-07 10:00:00',
      usuario: 'Ana Ríos',
      anteriores: { medios: [], contado: '0', efectivo: null, cerrado: false },
      nuevos: { medios: [], contado: '0', efectivo: null, cerrado: true },
    });
  });

  it('facturas posteriores: la referencia local se compara en UTC y se muestra en hora local', async () => {
    const { s, facturas } = servicio({ cerrado: true });
    const r = await s.facturasPosteriores(14);
    expect(facturas.sincronizadasDespuesDe).toHaveBeenCalledWith(14, '2026-12-07 15:00:00');
    expect(r).toEqual({
      cuadreCerrado: true,
      referencia: '2026-12-07 10:00:00',
      total: '40000',
      facturas: [
        expect.objectContaining({ ref: 'FP-1', tipo: 'POS', sincronizada: '2026-12-07 10:31:00' }),
        expect.objectContaining({ ref: 'NC-1', tipo: 'Nota crédito', total: '-10000' }),
      ],
    });
  });
});
