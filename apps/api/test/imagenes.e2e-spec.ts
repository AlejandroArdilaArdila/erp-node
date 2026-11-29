import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Constante } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base y al disco.
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { DocumentosDolibarr } from '../../../libs/domain/src/configuracion/imagenes-pos.archivos.js';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearAppPrueba } from './crear-app.js';

const RUTA = '/api/api.php/integrospos/imagepath/getImagePath';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let filasConstantes: Constante[] = [];
const constantesFalso = { porNombres: vi.fn(async () => filasConstantes) };

describe('contrato apipos: GET /api/api.php/integrospos/imagepath/getImagePath', () => {
  let app: NestExpressApplication;
  let raiz: string;

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'imagenes-e2e-'));
    await mkdir(join(raiz, 'integrospos/images'), { recursive: true });
    await writeFile(join(raiz, 'integrospos/images/logo empresa.png'), PNG);
    await writeFile(join(raiz, 'integrospos/images/tirilla-ñ.png'), PNG);
    const documentos = new DocumentosDolibarr({
      dolibarrDocumentsRoot: raiz,
    } as never);
    app = await crearAppPrueba({
      reemplazos: [
        [ConstantesRepositorio, constantesFalso],
        [DocumentosDolibarr, documentos],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await rm(raiz, { recursive: true, force: true });
  });

  beforeEach(() => {
    filasConstantes = [];
  });

  it('es pública: no pide DOLAPIKEY', async () => {
    filasConstantes = [
      { nombre: 'MAIN_INFO_POS_IMAGE_LOGO', entidad: 1, valor: 'logo empresa.png' },
    ];
    await request(app.getHttpServer()).get(`${RUTA}?tipo=1`).expect(200);
  });

  it('200 con la imagen, Content-Type y Content-Disposition inline', async () => {
    filasConstantes = [
      { nombre: 'MAIN_INFO_POS_IMAGE_LOGO', entidad: 1, valor: 'logo empresa.png' },
    ];
    const res = await request(app.getHttpServer())
      .get(`${RUTA}?tipo=1`)
      .buffer(true)
      .parse((r, cb) => {
        const partes: Buffer[] = [];
        r.on('data', (c: Buffer) => partes.push(c));
        r.on('end', () => cb(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toBe('inline; filename="logo empresa.png"');
    expect(res.body).toEqual(PNG);
  });

  it('nombre con caracteres no ASCII: los bytes UTF-8 tal cual, como PHP', async () => {
    filasConstantes = [{ nombre: 'MAIN_INFO_POS_IMAGE_OTHER', entidad: 1, valor: 'tirilla-ñ.png' }];
    const res = await request(app.getHttpServer()).get(`${RUTA}?tipo=3`).expect(200);
    const bytes = Buffer.from(res.headers['content-disposition'], 'latin1');
    expect(bytes.toString('utf8')).toBe('inline; filename="tirilla-ñ.png"');
  });

  it.each([[''], ['?tipo='], ['?tipo=%20']])(
    'sin tipo (%j) → 400 "no especificado"',
    async (query) => {
      const res = await request(app.getHttpServer()).get(`${RUTA}${query}`).expect(400);
      expect(res.body).toEqual({
        message: 'Parámetro "tipo" no especificado.',
        requestId: expect.any(String),
      });
    },
  );

  it.each([['abc'], ['4'], ['0']])('tipo=%s → 400 "Tipo no válido."', async (tipo) => {
    const res = await request(app.getHttpServer()).get(`${RUTA}?tipo=${tipo}`).expect(400);
    expect(res.body).toEqual({ message: 'Tipo no válido.', requestId: expect.any(String) });
  });

  it('tipo sin constante → 404 "Archivo no configurado"', async () => {
    const res = await request(app.getHttpServer()).get(`${RUTA}?tipo=2`).expect(404);
    expect(res.body).toEqual({
      message: 'Archivo no configurado para el tipo: 2',
      requestId: expect.any(String),
    });
  });

  it('archivo configurado que no está en disco → 404 "Archivo no encontrado"', async () => {
    filasConstantes = [{ nombre: 'MAIN_INFO_POS_IMAGE_HOME', entidad: 1, valor: 'fondo.jpg' }];
    const res = await request(app.getHttpServer()).get(`${RUTA}?tipo=2`).expect(404);
    expect(res.body).toEqual({
      message: 'Archivo no encontrado: integrospos/images/fondo.jpg',
      requestId: expect.any(String),
    });
  });
});
