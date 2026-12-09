import { Readable } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { DesprendiblesService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const EDITOR = 'e'.repeat(64);
const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read', 'nomina.liquidador.write'],
  6: ['nomina.liquidador.read'],
  7: ['nomina.empleados.read'],
};
const TOKENS: Record<string, number> = { [EDITOR]: 5, [LECTOR]: 6, [SIN]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const PDF = Buffer.from('%PDF-1.3 prueba');
const ZIP = Buffer.from('PK prueba');
const desprendibles = {
  pdf: vi.fn(async () => ({
    nombre: 'nomina-usuario-50.pdf',
    tipo: 'application/pdf',
    contenido: PDF,
  })),
  contenido: vi.fn(async () => ({ id: 50, totalNeto: '805.417,50' })),
  zipNomina: vi.fn(async () => ({
    nombre: 'Desprendibles_NOM-2026-12-I.zip',
    tipo: 'application/zip',
    contenido: ZIP,
  })),
  zipEmpleados: vi.fn(async () => ({
    nombre: 'nominas_empleados.zip',
    tipo: 'application/zip',
    contenido: ZIP,
  })),
  correoDatos: vi.fn(async () => ({ status: 1, empleados: [] })),
  enviarCorreo: vi.fn(async () => ({ status: 1, msg: 'Enviado', email: 'ana@x.co' })),
  listarDocumentos: vi.fn(async () => ({ documentos: [], maximoBytes: 1, editable: false })),
  abrirDocumento: vi.fn(async () => ({
    flujo: Readable.from([Buffer.from('hola')]),
    nombre: 'soporte.pdf',
    tamano: 4,
  })),
};

describe('Desprendibles de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [DesprendiblesService, desprendibles],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const quien = (id: number): unknown => expect.objectContaining({ id });
  const binario = (r: request.Test) =>
    r.buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });

  it('sin sesión 401; sin liquidador.read 403', async () => {
    await http().get('/api/web/nomina/desprendibles/50/pdf').set('x-erp-web', '1').expect(401);
    await con(http().get('/api/web/nomina/desprendibles/50/pdf'), SIN).expect(403);
    await con(http().get('/api/web/nomina/desprendibles/nominas/12/zip'), SIN).expect(403);
    await con(http().get('/api/web/nomina/desprendibles/nominas/12/correo'), SIN).expect(403);
    await con(http().get('/api/web/nomina/desprendibles/50/documentos'), SIN).expect(403);
    expect(desprendibles.pdf).not.toHaveBeenCalled();
  });

  it('PDF en línea y contenido con liquidador.read', async () => {
    const r = await binario(con(http().get('/api/web/nomina/desprendibles/50/pdf'), LECTOR)).expect(
      200,
    );
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['content-disposition']).toBe("inline; filename*=UTF-8''nomina-usuario-50.pdf");
    expect(Buffer.compare(r.body as Buffer, PDF)).toBe(0);
    expect(desprendibles.pdf).toHaveBeenCalledWith(50);
    await con(http().get('/api/web/nomina/desprendibles/x/pdf'), LECTOR).expect(400);
    await con(http().get('/api/web/nomina/desprendibles/50/contenido'), LECTOR).expect(200, {
      id: 50,
      totalNeto: '805.417,50',
    });
  });

  it('ZIP de la nómina y de empleados sueltos', async () => {
    const r = await binario(
      con(http().get('/api/web/nomina/desprendibles/nominas/12/zip'), LECTOR),
    ).expect(200);
    expect(r.headers['content-type']).toContain('application/zip');
    expect(r.headers['content-disposition']).toBe(
      "attachment; filename*=UTF-8''Desprendibles_NOM-2026-12-I.zip",
    );
    expect(desprendibles.zipNomina).toHaveBeenCalledWith(12);
    await binario(con(http().post('/api/web/nomina/desprendibles/zip'), LECTOR))
      .send({ ids: [50, 51] })
      .expect(200);
    expect(desprendibles.zipEmpleados).toHaveBeenCalledWith([50, 51]);
  });

  it('correo: datos con liquidador.read, enviar con liquidador.write', async () => {
    await con(
      http().get('/api/web/nomina/desprendibles/nominas/12/correo?fk_user=3'),
      LECTOR,
    ).expect(200, { status: 1, empleados: [] });
    expect(desprendibles.correoDatos).toHaveBeenCalledWith(quien(6), 12, 3);
    const envio = { fk_user: 3, fromtype: 'company', subject: 'S', message: 'M' };
    await con(http().post('/api/web/nomina/desprendibles/nominas/12/correo'), LECTOR)
      .send(envio)
      .expect(403);
    expect(desprendibles.enviarCorreo).not.toHaveBeenCalled();
    await con(http().post('/api/web/nomina/desprendibles/nominas/12/correo'), EDITOR)
      .send(envio)
      .expect(200, { status: 1, msg: 'Enviado', email: 'ana@x.co' });
    expect(desprendibles.enviarCorreo).toHaveBeenCalledWith(quien(5), 12, envio);
  });

  it('documentos de la fila: listar y descargar', async () => {
    await con(http().get('/api/web/nomina/desprendibles/50/documentos'), LECTOR).expect(200, {
      documentos: [],
      maximoBytes: 1,
      editable: false,
    });
    expect(desprendibles.listarDocumentos).toHaveBeenCalledWith(quien(6), 50);
    const r = await con(
      http().get('/api/web/nomina/desprendibles/50/documentos/soporte.pdf?ver=1'),
      LECTOR,
    ).expect(200);
    expect(r.headers['content-disposition']).toBe("inline; filename*=UTF-8''soporte.pdf");
    expect(desprendibles.abrirDocumento).toHaveBeenCalledWith(50, 'soporte.pdf');
  });
});
