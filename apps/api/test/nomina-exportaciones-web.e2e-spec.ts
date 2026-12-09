import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ExportacionesNominaService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN_PERMISO = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = { 5: ['nomina.liquidador.read'], 6: [] };
const TOKENS: Record<string, number> = { [LECTOR]: 5, [SIN_PERMISO]: 6 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const archivo = (nombre: string, tipo: string) => ({
  nombre,
  tipo,
  contenido: Buffer.from('contenido'),
});
const exportaciones = {
  xlsx: vi.fn(async () =>
    archivo(
      'nomina_20261208210509.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
  ),
  pdf: vi.fn(async () => archivo('Nomina_2026-12-01_2026-12-15.pdf', 'application/pdf')),
  zip: vi.fn(async () => archivo('nominas.zip', 'application/zip')),
  combinado: vi.fn(async () => archivo('nominas_merged.pdf', 'application/pdf')),
};

describe('Exportaciones del listado de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ExportacionesNominaService, exportaciones],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const binario = (r: request.Test) =>
    r.buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });

  it('sin sesión 401; sin nomina.liquidador.read 403', async () => {
    await http().post('/api/web/nomina/exportaciones/xlsx').set('x-erp-web', '1').expect(401);
    await con(http().post('/api/web/nomina/exportaciones/pdf'), SIN_PERMISO)
      .send({ idNomina: 1 })
      .expect(403);
    expect(exportaciones.pdf).not.toHaveBeenCalled();
  });

  it('xlsx: descarga con su nombre y tipo', async () => {
    const r = await binario(
      con(http().post('/api/web/nomina/exportaciones/xlsx'), LECTOR).send({ idNomina: 12 }),
    ).expect(200);
    expect(exportaciones.xlsx).toHaveBeenCalledWith({ idNomina: 12 });
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.headers['content-disposition']).toBe(
      'attachment; filename="nomina_20261208210509.xlsx"',
    );
    expect((r.body as Buffer).toString()).toBe('contenido');
  });

  it('pdf, zip y pdf combinado con el usuario de la sesión', async () => {
    const pdf = await binario(
      con(http().post('/api/web/nomina/exportaciones/pdf'), LECTOR).send({ idNomina: 12 }),
    ).expect(200);
    expect(pdf.headers['content-disposition']).toBe(
      'attachment; filename="Nomina_2026-12-01_2026-12-15.pdf"',
    );
    expect(exportaciones.pdf).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), {
      idNomina: 12,
    });
    const zip = await binario(
      con(http().post('/api/web/nomina/exportaciones/zip'), LECTOR).send({ ids: [1, 2] }),
    ).expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    expect(exportaciones.zip).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), {
      ids: [1, 2],
    });
    const combinado = await binario(
      con(http().post('/api/web/nomina/exportaciones/pdf-combinado'), LECTOR).send({ ids: '[3]' }),
    ).expect(200);
    expect(combinado.headers['content-disposition']).toBe(
      'attachment; filename="nominas_merged.pdf"',
    );
    expect(exportaciones.combinado).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), {
      ids: '[3]',
    });
  });
});
