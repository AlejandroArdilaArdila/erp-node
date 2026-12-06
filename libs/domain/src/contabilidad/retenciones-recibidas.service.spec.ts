import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { Certificado } from './retenciones-recibidas.repositorio.js';
import { RetencionesRecibidasService } from './retenciones-recibidas.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

const CERT: Certificado = {
  id: 9,
  idTercero: 5,
  tercero: 'Cliente',
  nit: '900',
  tipo: 'renta',
  idCiudad: 0,
  municipio: '',
  fechaDesde: '2026-01-01',
  fechaHasta: '2026-12-31',
  base: '1000.00',
  valor: '25.00',
  numero: null,
  fechaExpedicion: null,
  fechaRecibido: null,
  origen: 'manual',
  archivo: 'viejo.pdf',
  nota: null,
};

function crear(o: { periodicidad?: Record<string, string>; existe?: boolean } = {}) {
  const repo = {
    terceroExiste: vi.fn(async (id: number) => id !== 404),
    ciudadExiste: vi.fn(async (id: number) => id !== 404),
    certificadoPorId: vi.fn().mockResolvedValue(o.existe === false ? null : CERT),
    insertarCertificado: vi.fn().mockResolvedValue(9),
    actualizarCertificado: vi.fn().mockResolvedValue(undefined),
    ponerArchivo: vi.fn().mockResolvedValue(undefined),
    eliminarCertificado: vi.fn().mockResolvedValue(o.existe !== false),
    guardarEstado: vi.fn().mockResolvedValue(undefined),
    quitarEstado: vi.fn().mockResolvedValue(undefined),
    municipiosPorCuenta: vi.fn().mockResolvedValue(new Map([['135518', 77]])),
    fechaSaldoInicial: vi.fn().mockResolvedValue(''),
    movimientos: vi.fn().mockResolvedValue([
      {
        id: 1,
        fecha: '2026-03-10',
        docType: 'customer_invoice',
        docRef: 'F1',
        cuenta: '135518',
        nombreCuenta: '',
        valor: '10.00',
        base: '0.00',
        detalle: '',
        idCiudadDocumento: 0,
      },
      {
        id: 2,
        fecha: '2026-05-10',
        docType: 'customer_invoice',
        docRef: 'F2',
        cuenta: '135518',
        nombreCuenta: '',
        valor: '20.00',
        base: '0.00',
        detalle: '',
        idCiudadDocumento: 0,
      },
      {
        id: 3,
        fecha: '2026-03-11',
        docType: 'customer_invoice',
        docRef: 'F3',
        cuenta: '135518',
        nombreCuenta: '',
        valor: '30.00',
        base: '0.00',
        detalle: '',
        idCiudadDocumento: 88,
      },
    ]),
    certificados: vi.fn().mockResolvedValue([]),
  };
  const valores = { PERIODICIDAD_IVA: '1', PERIODICIDAD_ICA: '1', ...o.periodicidad };
  const constantes = {
    valores: vi.fn(
      async (n: string[]) =>
        new Map(n.filter((k) => k in valores).map((k) => [k, valores[k as keyof typeof valores]])),
    ),
  };
  const documentos = {
    eliminar: vi.fn().mockResolvedValue(undefined),
    subir: vi.fn().mockResolvedValue(undefined),
    eliminarCarpeta: vi.fn().mockResolvedValue(undefined),
    abrir: vi.fn(),
  };
  const transacciones = { ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})) };
  const reloj = { ahora: () => new Date(2026, 11, 6, 10, 0, 0) };
  const s = new RetencionesRecibidasService(
    repo as never,
    constantes as never,
    documentos as never,
    transacciones as never,
    reloj,
  );
  return { s, repo, documentos };
}

const ENTRADA = {
  idTercero: '5',
  tipo: 'renta',
  idCiudad: '77',
  fechaDesde: '2026-01-01',
  fechaHasta: '2026-12-31',
  base: '1000',
  valor: '25',
  numero: '',
  fechaExpedicion: '',
  fechaRecibido: '2026-02-10',
  nota: '',
};
const pdf = { originalname: 'cert.pdf', buffer: Buffer.from('%PDF-1.4 ...'), size: 12 };

describe('RetencionesRecibidasService.guardarCertificado', () => {
  it('crea sin municipio si no es ICA y vacíos como null', async () => {
    const { s, repo } = crear();
    await s.guardarCertificado(actor, null, ENTRADA);
    expect(repo.insertarCertificado).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({
        idCiudad: null,
        numero: null,
        fechaExpedicion: null,
        fechaRecibido: '2026-02-10',
      }),
      7,
      expect.any(String),
    );
  });

  it('valida agente, municipio, periodo, valor y fechas (corrige integros)', async () => {
    const { s } = crear();
    await expect(
      s.guardarCertificado(actor, null, { ...ENTRADA, idTercero: '404' }),
    ).rejects.toMatchObject(error(/agente retenedor no existe/));
    await expect(
      s.guardarCertificado(actor, null, { ...ENTRADA, tipo: 'ica', idCiudad: '404' }),
    ).rejects.toMatchObject(error(/municipio no existe/));
    await expect(
      s.guardarCertificado(actor, null, { ...ENTRADA, fechaDesde: '2027-01-01' }),
    ).rejects.toMatchObject(error(/periodo del certificado/));
    await expect(
      s.guardarCertificado(actor, null, { ...ENTRADA, valor: '0' }),
    ).rejects.toMatchObject(error(/mayor que cero/));
    await expect(
      s.guardarCertificado(actor, null, { ...ENTRADA, fechaHasta: '2026-02-30' }),
    ).rejects.toMatchObject(error(/Fecha inválida/));
  });

  it('el soporte se valida por su contenido', async () => {
    const { s } = crear();
    await expect(
      s.guardarCertificado(actor, null, ENTRADA, { ...pdf, buffer: Buffer.from('<?php echo 1;') }),
    ).rejects.toMatchObject(error(/PDF o imagen/));
    await expect(
      s.guardarCertificado(actor, null, ENTRADA, { ...pdf, originalname: 'cert.exe' }),
    ).rejects.toMatchObject(error(/PDF o imagen/));
  });

  it('el soporte nuevo reemplaza al anterior después de guardar', async () => {
    const { s, repo, documentos } = crear();
    await s.guardarCertificado(actor, 9, ENTRADA, pdf);
    expect(repo.actualizarCertificado).toHaveBeenCalled();
    expect(documentos.eliminar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 9 }),
      'viejo.pdf',
      1,
    );
    expect(documentos.subir).toHaveBeenCalled();
    expect(repo.ponerArchivo).toHaveBeenCalledWith(9, 1, 'cert.pdf');
  });

  it('editar uno que no existe', async () => {
    const { s } = crear({ existe: false });
    await expect(s.guardarCertificado(actor, 9, ENTRADA)).rejects.toMatchObject(error(/no existe/));
  });
});

describe('RetencionesRecibidasService.eliminarCertificado', () => {
  it('borra la carpeta solo si el certificado existía (corrige integros)', async () => {
    const a = crear();
    await a.s.eliminarCertificado(actor, 9);
    expect(a.documentos.eliminarCarpeta).toHaveBeenCalled();
    const b = crear({ existe: false });
    await expect(b.s.eliminarCertificado(actor, 9)).rejects.toMatchObject(error(/no existe/));
    expect(b.documentos.eliminarCarpeta).not.toHaveBeenCalled();
  });
});

describe('RetencionesRecibidasService.marcarEstado', () => {
  const fila = {
    idTercero: 5,
    tipo: 'iva',
    idCiudad: 0,
    periodo: '2026-B2',
    agrupar: 'periodo',
    estado: 'reclamada',
    nota: 'x',
  };

  it('guarda, quita y valida el periodo según la periodicidad', async () => {
    const { s, repo } = crear();
    await s.marcarEstado(actor, fila);
    expect(repo.guardarEstado).toHaveBeenCalledWith(
      1,
      { idTercero: 5, tipo: 'iva', idCiudad: 0, periodo: '2026-B2' },
      'reclamada',
      'x',
      7,
    );
    await s.marcarEstado(actor, { ...fila, estado: '' });
    expect(repo.quitarEstado).toHaveBeenCalled();
    await expect(s.marcarEstado(actor, { ...fila, periodo: '2026-B9' })).rejects.toMatchObject(
      error(/Periodo/),
    );
    await expect(s.marcarEstado(actor, { ...fila, estado: 'inventado' })).rejects.toMatchObject(
      error(/Estado no válido/),
    );
  });

  it('en la vista por año no marca filas que agrupan periodos', async () => {
    const { s } = crear();
    await expect(
      s.marcarEstado(actor, { ...fila, periodo: '2026', agrupar: 'anio' }),
    ).rejects.toMatchObject(error(/vista por periodo/));
    await s.marcarEstado(actor, { ...fila, tipo: 'renta', periodo: '2026', agrupar: 'anio' });
  });
});

describe('RetencionesRecibidasService.detalle', () => {
  it('filtra los movimientos por municipio (documento o cuenta) y periodo', async () => {
    const { s } = crear();
    const d = await s.detalle(actor, {
      anio: '2026',
      idTercero: '5',
      tipo: 'ica',
      idCiudad: '77',
      periodo: '2026-B2',
    });
    expect(d.movimientos.map((m) => m.id)).toEqual([1]);
  });
});
