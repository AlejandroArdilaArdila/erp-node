import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { InformacionTributariaService } from './informacion-tributaria.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;

function crear(opciones: { repetido?: boolean; uvt?: number; usos?: number } = {}) {
  const filas = new Map<string, Record<string, unknown>>();
  let siguiente = 10;
  const repo = {
    valorUvt: vi.fn().mockResolvedValue(opciones.uvt ?? 52000),
    uvt: vi.fn().mockResolvedValue([]),
    smmlv: vi.fn().mockResolvedValue([]),
    ciiu: vi.fn().mockResolvedValue([]),
    actividadesIca: vi.fn().mockResolvedValue([]),
    retenciones: vi.fn().mockResolvedValue([]),
    reteica: vi.fn().mockResolvedValue([]),
    repetido: vi.fn().mockResolvedValue(opciones.repetido ?? false),
    cuentaExiste: vi.fn().mockResolvedValue(true),
    ciudadExiste: vi.fn().mockResolvedValue(true),
    agrupacionIcaExiste: vi.fn().mockResolvedValue(true),
    usosReteiva: vi.fn().mockResolvedValue(opciones.usos ?? 0),
    usosReteica: vi.fn().mockResolvedValue(opciones.usos ?? 0),
    usosCiiu: vi.fn().mockResolvedValue(opciones.usos ?? 0),
    nombreCuenta: vi.fn().mockResolvedValue('CUENTA'),
    nombreCiudad: vi.fn().mockResolvedValue('Bogotá (Cundinamarca)'),
    fila: vi.fn(async (tabla: string, id: number) => filas.get(`${tabla}:${id}`) ?? null),
    insertar: vi.fn(async (_tx: unknown, tabla: string, v: Record<string, unknown>) => {
      const id = siguiente++;
      filas.set(`${tabla}:${id}`, { rowid: id, ...v });
      return id;
    }),
    actualizar: vi.fn(
      async (_tx: unknown, tabla: string, id: number, v: Record<string, unknown>) => {
        filas.set(`${tabla}:${id}`, { ...filas.get(`${tabla}:${id}`), ...v });
      },
    ),
    borrar: vi.fn(async (_tx: unknown, tabla: string, id: number) => {
      filas.delete(`${tabla}:${id}`);
    }),
    registrarAuditoria: vi.fn(),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map([['PERIODICIDAD_IVA', '1']])),
    guardar: vi.fn(),
  };
  const s = new InformacionTributariaService(
    repo as never,
    constantes as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 6, 10, 0, 0) },
  );
  return { s, repo, constantes, filas };
}

describe('InformacionTributariaService', () => {
  it('el total del SMMLV lo calcula el servidor y queda en la auditoría', async () => {
    const { s, repo } = crear();
    await s.guardarSmmlv(actor, null, { anio: 2027, smmlv: 1500000, auxilioTransporte: 200000 });
    expect(repo.insertar).toHaveBeenCalledWith(
      expect.anything(),
      'c_salario_minimo_legal_vigente',
      {
        anio: 2027,
        smmlv: 1500000,
        auxilio_transportes: 200000,
        total_smmlv: 1700000,
      },
    );
    const a = repo.registrarAuditoria.mock.calls[0]?.[1] as { card: string; cambios: unknown[] };
    expect(a.card).toContain('#2');
    expect(a.cambios).toContainEqual({
      campo: 'c_salario_minimo_legal_vigente_10_total_smmlv',
      etiqueta: 'SMMLV 2027: Total SMMLV',
      antes: '',
      despues: '1.700.000',
    });
  });

  it('no repite el año de la UVT', async () => {
    const { s } = crear({ repetido: true });
    await expect(s.guardarUvt(actor, null, { anio: 2026, valor: 52000 })).rejects.toThrow(
      ConflictException,
    );
  });

  it('rechaza valores inválidos', async () => {
    const { s } = crear();
    await expect(s.guardarUvt(actor, null, { anio: 'x', valor: 1 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      s.guardarCiiu(actor, null, { codigo: "1' OR 1", descripcion: 'A', agrupacion: 1 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('concepto de retención: base en pesos con la UVT del año; sin UVT no se guarda', async () => {
    const { s, repo } = crear();
    await s.guardarRetencion(actor, null, {
      concepto: 'Rete IVA 15%',
      baseUvt: 27,
      porcentaje: 15,
    });
    expect(repo.insertar).toHaveBeenCalledWith(
      expect.anything(),
      'retenciones_conf',
      expect.objectContaining({ base_imponible: 1404000, tipo: 2, accion: 1, ['año']: 2026 }),
    );
    const sinUvt = crear({ uvt: 0 });
    await expect(
      sinUvt.s.guardarRetencion(actor, null, { concepto: 'X', baseUvt: 1, porcentaje: 1 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('no borra lo que está en uso', async () => {
    const { s, repo } = crear({ usos: 3 });
    await expect(s.borrarRetencion(actor, 3)).rejects.toThrow(ConflictException);
    await expect(s.borrarReteica(actor, 3)).rejects.toThrow(ConflictException);
    expect(repo.borrar).not.toHaveBeenCalled();
  });

  it('periodicidad: guarda solo lo que cambió con su nombre legible', async () => {
    const { s, constantes, repo } = crear();
    await s.guardarPeriodicidad(actor, { iva: '1', ica: '2' });
    expect(constantes.guardar).toHaveBeenCalledTimes(1);
    expect(constantes.guardar).toHaveBeenCalledWith(expect.anything(), 'PERIODICIDAD_ICA', '2', 1);
    const a = repo.registrarAuditoria.mock.calls[0]?.[1] as { cambios: unknown[] };
    expect(a.cambios).toEqual([
      { campo: 'PERIODICIDAD_ICA', etiqueta: 'Periodicidad ICA', antes: '', despues: 'Anual' },
    ]);
  });
});

describe('validación de números', () => {
  it('ReteICA: base vacía o null queda null (la de la actividad), no 0', async () => {
    const { s, repo } = crear();
    await s.guardarReteica(actor, null, {
      idCiudad: 1,
      agrupacion: 0,
      tarifa: 9.66,
      baseUvt: null,
    });
    await s.guardarReteica(actor, null, { idCiudad: 2, agrupacion: 0, tarifa: 9.66, baseUvt: '' });
    for (const c of repo.insertar.mock.calls) {
      expect(c[2].base_imponible).toBeNull();
    }
  });

  it('un obligatorio vacío no pasa como 0', async () => {
    const { s } = crear();
    await expect(
      s.guardarSmmlv(actor, null, { anio: 2027, smmlv: 1500000, auxilioTransporte: '' }),
    ).rejects.toThrow(BadRequestException);
  });
});
