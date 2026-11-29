import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '@erp/shared';
import type { ConstantesService } from './constantes.service.js';
import { DocumentosDolibarr, normalizarRutaFlysystem } from './imagenes-pos.archivos.js';
import { ImagenesPosService, tipoImagenDeQuery } from './imagenes-pos.service.js';

describe('normalizarRutaFlysystem (vectores de WhitespacePathNormalizer, PHP 8.4)', () => {
  it.each([
    ['integrospos/images/logo.png', 'integrospos/images/logo.png'],
    ['integrospos/images/../x.png', 'integrospos/x.png'],
    ['integrospos/images/./a//b.png', 'integrospos/images/a/b.png'],
    ['integrospos/images/a\\b.png', 'integrospos/images/a/b.png'],
    ['integrospos/images/ a .png', 'integrospos/images/ a .png'],
    ['integrospos/images//abs.png', 'integrospos/images/abs.png'],
    ['integrospos/images/sub/', 'integrospos/images/sub'],
  ])('%j → %j', (entrada, salida) => {
    expect(normalizarRutaFlysystem(entrada)).toBe(salida);
  });

  it.each([
    ['integrospos/images/../../../etc/passwd'], // PathTraversalDetected
    ['integrospos/images/a\u0000b'], // CorruptedPathDetected
  ])('%j → null (Flysystem lanza excepción)', (entrada) => {
    expect(normalizarRutaFlysystem(entrada)).toBeNull();
  });
});

describe('tipoImagenDeQuery ((int) de PHP, vectores de PHP 8.4)', () => {
  it.each([
    ['1', 1],
    ['2abc', 2],
    ['abc', 0],
    ['1.9', 1],
    ['-1', -1],
    ['0x1', 0],
    ['4e-1', 0],
    [['x'], 1],
    [[], 0],
  ])('%j → %j', (entrada, salida) => {
    expect(tipoImagenDeQuery(entrada)).toBe(salida);
  });

  it('sin valor (null tras ConvertEmptyStringsToNull) → null', () => {
    expect(tipoImagenDeQuery(null)).toBeNull();
    expect(tipoImagenDeQuery(undefined)).toBeNull();
  });
});

describe('ImagenesPosService.resolver', () => {
  let raiz: string;
  let servicio: ImagenesPosService;
  const valores = vi.fn<(nombres: string[]) => Promise<Map<string, string>>>();

  const crear = (documentos: string) =>
    new ImagenesPosService(
      { valores } as unknown as ConstantesService,
      new DocumentosDolibarr({ dolibarrDocumentsRoot: documentos } as unknown as AppConfig),
    );

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'imagenes-pos-'));
    await mkdir(join(raiz, 'integrospos/images/carpeta'), { recursive: true });
    await writeFile(join(raiz, 'integrospos/images/logo.png'), Buffer.from([1]));
    await writeFile(join(raiz, 'integrospos/fuera.png'), Buffer.from([2]));
    servicio = crear(`${raiz}/`);
  });

  afterAll(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  beforeEach(() => valores.mockReset());

  const conValor = (nombre: string, valor: string) =>
    valores.mockResolvedValue(new Map([[nombre, valor]]));

  it('tipo null → 400 "no especificado"', async () => {
    await expect(servicio.resolver(null)).rejects.toMatchObject({
      status: 400,
      response: { message: 'Parámetro "tipo" no especificado.' },
    });
  });

  it.each([0, 4, -1])('tipo %j → 400 "Tipo no válido."', async (tipo) => {
    await expect(servicio.resolver(tipo)).rejects.toMatchObject({
      status: 400,
      response: { message: 'Tipo no válido.' },
    });
    expect(valores).not.toHaveBeenCalled();
  });

  it.each([
    [1, 'MAIN_INFO_POS_IMAGE_LOGO'],
    [2, 'MAIN_INFO_POS_IMAGE_HOME'],
    [3, 'MAIN_INFO_POS_IMAGE_OTHER'],
  ])('tipo %j consulta %s', async (tipo, constante) => {
    conValor(constante, 'logo.png');
    await servicio.resolver(tipo);
    expect(valores).toHaveBeenCalledWith([constante]);
  });

  it.each([[''], ['0']])('constante %j (falsa en PHP) → 404 no configurado', async (valor) => {
    conValor('MAIN_INFO_POS_IMAGE_HOME', valor);
    await expect(servicio.resolver(2)).rejects.toMatchObject({
      status: 404,
      response: { message: 'Archivo no configurado para el tipo: 2' },
    });
  });

  it('constante inexistente → 404 no configurado', async () => {
    valores.mockResolvedValue(new Map());
    await expect(servicio.resolver(1)).rejects.toMatchObject({ status: 404 });
  });

  it('archivo existente → ruta normalizada y nombre', async () => {
    conValor('MAIN_INFO_POS_IMAGE_LOGO', './logo.png');
    await expect(servicio.resolver(1)).resolves.toEqual({
      ruta: `${raiz}/integrospos/images/logo.png`,
      nombre: 'logo.png',
    });
  });

  it('".." dentro de documents se resuelve como Flysystem', async () => {
    conValor('MAIN_INFO_POS_IMAGE_LOGO', '../fuera.png');
    await expect(servicio.resolver(1)).resolves.toMatchObject({ nombre: 'fuera.png' });
  });

  it.each([['no-existe.png'], ['carpeta'], ['../../../etc/passwd']])(
    'archivo %j → 404 "Archivo no encontrado"',
    async (archivo) => {
      conValor('MAIN_INFO_POS_IMAGE_LOGO', archivo);
      await expect(servicio.resolver(1)).rejects.toMatchObject({
        status: 404,
        response: { message: `Archivo no encontrado: integrospos/images/${archivo}` },
      });
    },
  );

  it('DOL_DOCUMENTS_ROOT vacío → 404', async () => {
    conValor('MAIN_INFO_POS_IMAGE_LOGO', 'logo.png');
    await expect(crear('').resolver(1)).rejects.toMatchObject({ status: 404 });
  });
});
