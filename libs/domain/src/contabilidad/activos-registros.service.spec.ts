import { describe, expect, it, vi } from 'vitest';
import { claveRepetida, fotoRegistro, type RegistroActivo } from './activos-registros.reglas.js';
import { ActivosRegistrosService } from './activos-registros.service.js';

const actor = { id: 7, entity: 1 } as never;
const error = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: { getResponse(): { error: string } }) => e.getResponse().error,
  );

const vehiculo = (extra: Partial<RegistroActivo> = {}): RegistroActivo => ({
  id: 4,
  tipo: 'vehiculos',
  ref: 'ABC-123',
  estado: 1,
  descripcion: null,
  notaria: null,
  direccion: null,
  marca: 'Chevrolet',
  modelo: 2024,
  cilindraje: '1600',
  color: 'Blanco',
  numeroMatricula: '1002',
  fechaMatricula: '2024-02-01',
  fechaLicencia: null,
  aseguradora: null,
  montoAsegurado: null,
  fechaInicial: null,
  fechaFinal: null,
  ...extra,
});

function servicio(
  o: {
    existentes?: Array<{ id: number; ref: string; aseguradora: string | null }>;
    actual?: RegistroActivo | null;
  } = {},
) {
  let guardado: RegistroActivo | null = o.actual === undefined ? vehiculo() : o.actual;
  const repo = {
    todos: vi.fn(() => Promise.resolve(o.existentes ?? [])),
    uno: vi.fn(() => Promise.resolve(guardado)),
    activos: vi.fn(() => Promise.resolve([])),
    insertar: vi.fn((_tx: unknown, r: RegistroActivo) => {
      guardado = { ...r, id: 9 };
      return Promise.resolve(9);
    }),
    actualizar: vi.fn((_tx: unknown, id: number, r: RegistroActivo) => {
      guardado = { ...r, id };
      return Promise.resolve();
    }),
    auditoria: vi.fn(),
  };
  const tx = {
    ejecutar: (f: (t: unknown) => unknown) => f({}),
    ejecutarConBloqueo: (_n: string, f: (t: unknown) => unknown) => f({}),
  };
  const s = new ActivosRegistrosService(repo as never, tx as never, {
    ahora: () => new Date('2026-12-07T10:00:00'),
  });
  return { s, repo };
}

describe('ActivosRegistrosService', () => {
  it('crea el vehículo sin modelo ni fechas: quedan NULL (integros fallaba o ponía hoy)', async () => {
    const { s, repo } = servicio({ actual: null });
    const r = await s.crear(actor, 'vehiculos', {
      ref: 'XYZ-987',
      modelo: '',
      fechaMatricula: '',
      fechaLicencia: '',
    });
    expect(r.mensaje).toBe('Vehículo creado correctamente.');
    const escrito = repo.insertar.mock.calls[0]?.[1];
    expect(escrito).toMatchObject({
      modelo: null,
      fechaMatricula: null,
      fechaLicencia: null,
      entidad: 1,
    });
    const cambios = repo.auditoria.mock.calls[0]?.[1].cambios as Array<{
      campo: string;
      antes: string;
    }>;
    expect(cambios.map((c) => c.campo)).toEqual(['ref', 'status']);
    expect(cambios.every((c) => c.antes === '')).toBe(true);
  });

  it('el modelo es un año', async () => {
    const { s } = servicio();
    expect(await error(s.crear(actor, 'vehiculos', { ref: 'A1', modelo: 'Hilux' }))).toBe(
      'Modelo: escriba el año (4 dígitos).',
    );
  });

  it('no repite la placa aunque cambien guiones, espacios o mayúsculas', async () => {
    const { s, repo } = servicio({ existentes: [{ id: 4, ref: 'ABC-123', aseguradora: null }] });
    expect(await error(s.crear(actor, 'vehiculos', { ref: 'abc 123' }))).toBe(
      'Ya hay un vehículo con esa placa.',
    );
    expect(repo.insertar).not.toHaveBeenCalled();
    // El mismo vehículo sí se puede volver a guardar.
    await s.actualizar(actor, 'vehiculos', 4, { ref: 'ABC123', marca: 'Chevrolet' });
    expect(repo.actualizar).toHaveBeenCalled();
  });

  it('la póliza exige monto, vigencia completa y fin después del inicio', async () => {
    const { s } = servicio();
    const base = {
      ref: 'P-1',
      montoAsegurado: 1000,
      fechaInicial: '2026-01-01',
      fechaFinal: '2026-12-31',
    };
    expect(await error(s.crear(actor, 'polizas', { ...base, montoAsegurado: 0 }))).toBe(
      'El monto asegurado es requerido.',
    );
    expect(await error(s.crear(actor, 'polizas', { ...base, fechaFinal: '' }))).toBe(
      'Fin de la vigencia: fecha inválida.',
    );
    expect(await error(s.crear(actor, 'polizas', { ...base, fechaFinal: '2025-12-31' }))).toBe(
      'El fin de la vigencia no puede ser anterior al inicio.',
    );
  });

  it('la misma póliza en otra aseguradora no es repetida', () => {
    expect(claveRepetida('polizas', { ref: 'P-1', aseguradora: 'Sura' })).not.toBe(
      claveRepetida('polizas', { ref: 'P-1', aseguradora: 'Bolívar' }),
    );
  });

  it('editar un id que no existe es 404 (integros respondía «actualizado»)', async () => {
    const { s, repo } = servicio({ actual: null });
    expect(await error(s.actualizar(actor, 'inmuebles', 77, { ref: 'M-1' }))).toBe(
      'Inmueble no encontrado.',
    );
    expect(repo.actualizar).not.toHaveBeenCalled();
  });

  it('audita solo lo que cambió y nada si no cambió', async () => {
    const { s, repo } = servicio();
    const entrada = {
      ref: 'ABC-123',
      marca: 'Chevrolet',
      modelo: 2024,
      cilindraje: '1600',
      color: 'Blanco',
      numeroMatricula: '1002',
      fechaMatricula: '2024-02-01',
    };
    await s.actualizar(actor, 'vehiculos', 4, entrada);
    expect(repo.auditoria).not.toHaveBeenCalled();
    await s.actualizar(actor, 'vehiculos', 4, { ...entrada, color: 'Rojo', activo: false });
    expect(repo.auditoria.mock.calls[0]?.[1].cambios).toEqual([
      { campo: 'color', etiqueta: 'Color', antes: 'Blanco', despues: 'Rojo' },
      { campo: 'status', etiqueta: 'Estado', antes: 'Activo', despues: 'Inactivo' },
    ]);
  });

  it('foto de la póliza con las etiquetas de integros', () => {
    const f = fotoRegistro({
      ...vehiculo(),
      tipo: 'polizas',
      ref: 'P-1',
      aseguradora: 'Sura',
      montoAsegurado: '1500000.50',
      fechaInicial: '2026-01-01',
      fechaFinal: '2026-12-31',
      descripcion: 'Todo riesgo',
    });
    expect([...f.entries()].map(([c, v]) => `${c}=${v.etiqueta}:${v.valor}`)).toEqual([
      'ref=Referencia:P-1',
      'aseguradora=Aseguradora:Sura',
      'monto_asegurado=Monto asegurado:1.500.000,50',
      'fecha_inicial=Fecha inicial:01/01/2026',
      'fecha_final=Fecha final:31/12/2026',
      'descripcion=Descripción:Todo riesgo',
      'status=Estado:Activo',
    ]);
  });
});
