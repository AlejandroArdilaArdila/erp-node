import { DocumentoSoporteService } from './documento-soporte.service.js';

const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const RES = (o: Record<string, unknown>) => ({
  id: 1,
  prefijo: 'DS',
  resolucion: '18760000001',
  desde: 1,
  hasta: 100,
  fechaDesde: '2026-01-01',
  fechaHasta: '2027-12-31',
  ...o,
});

function crear(vigentes: unknown[], ultimos: Record<string, number> = {}) {
  const repositorio = {
    resolucionesVigentes: vi.fn().mockResolvedValue(vigentes),
    ultimoNumero: vi.fn(async (_tx: unknown, prefijo: string) => ultimos[prefijo] ?? 0),
  };
  // 6 de diciembre a las 8 p. m. de Bogotá (en UTC ya es el 7).
  const servicio = new DocumentoSoporteService(repositorio as never, {
    ahora: () => new Date(2026, 11, 6, 20, 0, 0),
  });
  return { servicio, repositorio };
}

describe('DocumentoSoporteService (getNextRefCC)', () => {
  it('último + 1, al menos el "desde", con la fecha de Bogotá', async () => {
    const { servicio, repositorio } = crear([RES({}), RES({ id: 2, prefijo: 'DSE', desde: 50 })], {
      DS: 7,
    });
    await expect(servicio.siguiente('TX' as never, false, 1, 1)).resolves.toMatchObject({
      ref: 'DS8',
    });
    await expect(servicio.siguiente('TX' as never, false, 1, 2)).resolves.toMatchObject({
      ref: 'DSE50',
    });
    expect(repositorio.resolucionesVigentes).toHaveBeenCalledWith('TX', false, '2026-12-06');
  });

  it('sin elegir toma la vigente más reciente; errores claros si no sirve', async () => {
    await expect(
      crear([RES({ id: 9, prefijo: 'X' })]).servicio.siguiente('TX' as never, true, 1, null),
    ).resolves.toMatchObject({
      ref: 'X1',
    });
    await expect(crear([]).servicio.siguiente('TX' as never, false, 1, null)).rejects.toMatchObject(
      error(/No hay una resolución de documento soporte activa y vigente/),
    );
    await expect(
      crear([RES({})]).servicio.siguiente('TX' as never, false, 1, 5),
    ).rejects.toMatchObject(error(/#5\) ya no está activa o vigente/));
    await expect(
      crear([RES({ hasta: 3 })], { DS: 3 }).servicio.siguiente('TX' as never, false, 1, 1),
    ).rejects.toMatchObject(error(/agotó su rango \(1 a 3\)/));
  });

  it('opciones: las vigentes con su siguiente ref, sin las agotadas', async () => {
    const { servicio } = crear([RES({}), RES({ id: 2, prefijo: 'DSX', hasta: 3 })], { DSX: 3 });
    await expect(servicio.opciones('TX' as never, false, 1)).resolves.toEqual([
      expect.objectContaining({ id: 1, siguiente: 'DS1' }),
    ]);
  });
});
