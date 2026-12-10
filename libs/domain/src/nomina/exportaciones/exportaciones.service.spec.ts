import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { NominasConsultasService } from '../liquidacion/nominas-consultas.service.js';
import type { PerfilNominaRepositorio } from '../perfil/perfil-nomina.repositorio.js';
import { ExportacionesNominaService } from './exportaciones.service.js';

const actor = { id: 7 } as UsuarioAutenticado;
const fila = { fullname: 'Pérez Ana', ue_cedula: '1', t_total_neto: '10.00' };
const liquidacion = (ref: string | null) => ({
  rowid: '1',
  ref,
  fechainicio: '2026-12-01',
  fechafin: '2026-12-15',
});

function crear(nominas: Record<number, { ref: string | null; filas?: number }>) {
  const consultas = {
    detalleCompleto: vi.fn(async (id: number) => {
      const n = nominas[id];
      if (!n) return null;
      return {
        liquidacion: liquidacion(n.ref),
        filas: Array.from({ length: n.filas ?? 1 }, () => fila),
      };
    }),
  };
  const ej = { execute: vi.fn() };
  const perfil = {
    ejecutorLectura: vi.fn(() => ej),
    registrarHistorial: vi.fn(async () => undefined),
  };
  const reloj = { ahora: () => new Date(2026, 11, 8, 21, 5, 9) };
  const servicio = new ExportacionesNominaService(
    consultas as unknown as NominasConsultasService,
    perfil as unknown as PerfilNominaRepositorio,
    reloj,
  );
  return { servicio, consultas, perfil, ej };
}

describe('ExportacionesNominaService', () => {
  it('xlsx: archivo con fecha y hora, 400 sin id, 404 si no existe, 413 por encima de 4500', async () => {
    const { servicio, consultas } = crear({ 12: { ref: 'NOM' }, 13: { ref: 'G', filas: 4501 } });
    const a = await servicio.xlsx({ exportar: true, action: 'detalleList', idNomina: '12' });
    expect(consultas.detalleCompleto).toHaveBeenCalledWith(12);
    expect(a.nombre).toBe('nomina_20261208210509.xlsx');
    expect(a.tipo).toContain('spreadsheetml');
    expect(a.contenido.subarray(0, 2).toString()).toBe('PK');
    await expect(servicio.xlsx({})).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.xlsx({ idNomina: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.xlsx({ idNomina: 99 })).rejects.toBeInstanceOf(NotFoundException);
    await expect(servicio.xlsx({ idNomina: 13 })).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('pdf: nombre con el período y la línea del log de nómina', async () => {
    const { servicio, perfil, ej } = crear({ 12: { ref: 'NOM' } });
    const a = await servicio.pdf(actor, { idNomina: 12 });
    expect(a).toMatchObject({
      nombre: 'Nomina_2026-12-01_2026-12-15.pdf',
      tipo: 'application/pdf',
    });
    expect(a.contenido.subarray(0, 5).toString()).toBe('%PDF-');
    expect(perfil.registrarHistorial).toHaveBeenCalledWith(ej, {
      idAutor: 7,
      idUsuario: 7,
      descripcion:
        'El usuario 7 presionó el botón para generar PDF de liquidaciones de nómina entre 2026-12-01 - 2026-12-15',
      ahora: '2026-12-08 21:05:09',
    });
    await expect(servicio.pdf(actor, { idNomina: 5 })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('zip: un PDF por liquidación existente, sin nombres repetidos', async () => {
    const { servicio, perfil } = crear({
      1: { ref: 'NOM 1' },
      2: { ref: null },
      3: { ref: 'NOM 1' },
    });
    const a = await servicio.zip(actor, { ids: '[1, 2, 3, 99]' });
    expect(a).toMatchObject({ nombre: 'nominas.zip', tipo: 'application/zip' });
    const texto = a.contenido.toString('latin1');
    expect(texto).toContain('Nomina_NOM_1.pdf');
    expect(texto).toContain('Nomina_2.pdf');
    expect(texto).toContain('Nomina_NOM_1_3.pdf');
    expect(perfil.registrarHistorial).toHaveBeenCalledTimes(3);
  });

  it('zip y combinado: 400 sin ids o con demasiados, 404 si no existe ninguna', async () => {
    const { servicio } = crear({});
    await expect(servicio.zip(actor, {})).rejects.toMatchObject({
      response: { error: 'No se recibieron IDs' },
    });
    const muchos = Array.from({ length: 61 }, (_, i) => i + 1);
    await expect(servicio.combinado(actor, { ids: muchos })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(servicio.combinado(actor, { ids: [1] })).rejects.toMatchObject({
      response: { error: 'No se encontraron PDFs para fusionar' },
    });
    await expect(servicio.zip(actor, { ids: [1] })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('combinado: un solo PDF con una página por liquidación', async () => {
    const { servicio, perfil } = crear({ 1: { ref: 'A' }, 2: { ref: 'B' } });
    const a = await servicio.combinado(actor, { ids: [2, 1] });
    expect(a).toMatchObject({ nombre: 'nominas_merged.pdf', tipo: 'application/pdf' });
    expect(a.contenido.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(2);
    expect(perfil.registrarHistorial).toHaveBeenCalledTimes(2);
  });
});
