import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EgresosDocumentoService } from './egresos-documento.service.js';

const actor = { id: 7, entity: 1, nombre: 'Ana' } as unknown as UsuarioAutenticado;
const datos = {
  ref: 'RC1',
  validado: true,
  fecha: '2026-12-10',
  valor: '1000',
  observacion: null,
  email: 'c@ejemplo.co',
  tercero: { nombre: 'Cliente', nit: '9', telefono: '', direccion: '', ciudad: '' },
  mediosPago: ['Caja'],
  movimientos: [],
};

function crear(d: typeof datos | null = datos) {
  const repo = { datosPdf: vi.fn().mockResolvedValue(d) };
  const pdfs = {
    pdf: vi
      .fn()
      .mockResolvedValue({ contenido: Buffer.from('%PDF'), nombre: 'comprobante_egreso_RC1.pdf' }),
  };
  const envio = {
    preparar: vi.fn().mockResolvedValue({ disponible: true }),
    enviar: vi
      .fn()
      .mockImplementation(async (_a, _d, _e, archivos: (c: string) => Promise<unknown>) => ({
        archivo: await archivos('pdf'),
      })),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map([['MAIN_INFO_SOCIETE_NOM', 'EMPRESA']])),
  };
  const s = new EgresosDocumentoService(
    repo as never,
    pdfs as never,
    envio as never,
    constantes as never,
  );
  return { s, repo, pdfs, envio };
}

describe('EgresosDocumentoService', () => {
  it('404 si el egreso no existe en la entidad del usuario', async () => {
    const t = crear(null);
    await expect(t.s.pdf(actor, 5, {})).rejects.toBeInstanceOf(NotFoundException);
    expect(t.repo.datosPdf).toHaveBeenCalledWith(5, 1, 'externa');
  });

  it('el correo solo para documentos validados (el PDF sí sale)', async () => {
    const t = crear({ ...datos, validado: false });
    await expect(t.s.prepararCorreo(actor, 5, null)).rejects.toMatchObject({ status: 409 });
    await expect(t.s.enviarCorreo(actor, 5, {})).rejects.toMatchObject({ status: 409 });
    await t.s.pdf(actor, 5, {});
    expect(t.pdfs.pdf).toHaveBeenCalled();
  });

  it('el PDF usa las opciones del diálogo de descarga, también la referencia', async () => {
    const t = crear();
    await t.s.pdf(actor, 5, { papel: 'LEGAL', copias: '2', referencia: 'ambas' });
    expect(t.repo.datosPdf).toHaveBeenCalledWith(5, 1, 'ambas');
    expect(t.pdfs.pdf).toHaveBeenCalledWith(
      'egreso',
      datos,
      expect.objectContaining({ papel: 'LEGAL', copias: '2' }),
    );
  });

  it('prepara el correo del egreso y al enviar adjunta el PDF con las opciones por defecto', async () => {
    const t = crear();
    await t.s.prepararCorreo(actor, 5, null);
    expect(t.envio.preparar).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ tipo: 'egreso', idDocumento: 5, para: ['c@ejemplo.co'] }),
      null,
    );
    const r = await t.s.enviarCorreo(actor, 5, {
      para: ['c@ejemplo.co'],
      asunto: 'x',
      html: 'y',
      adjuntos: ['pdf'],
    });
    expect(r).toEqual({
      archivo: {
        nombre: 'comprobante_egreso_RC1.pdf',
        contenido: Buffer.from('%PDF'),
        tipo: 'application/pdf',
      },
    });
    expect(t.pdfs.pdf).toHaveBeenCalledWith(
      'egreso',
      datos,
      expect.objectContaining({ papel: 'LETTER' }),
    );
  });
});
