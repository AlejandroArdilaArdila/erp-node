import { zipSync } from 'fflate';
import sharp from 'sharp';
import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import { reducirFotoLector, type FotosLector } from './lector-fotos.archivos.js';
import type { LectorRepositorio, MapeoLector } from './lector.repositorio.js';
import { LectorService, resumenResultado, traducirErrorLector } from './lector.service.js';
import type { RegistrosTiempoService } from './registros-tiempo.service.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;

function crear(mapeos: MapeoLector[] = [], fotoGuardada: Buffer | null = null) {
  const comandos: Array<{
    tipo: string;
    idUsuario: number;
    numero: string | null;
    parametros: Record<string, unknown>;
  }> = [];
  const repo = {
    empleadoActivo: vi.fn(async (_ej: unknown, id: number) =>
      id < 100 ? { nombre: `Emp ${id}` } : null,
    ),
    mapeoPorUsuario: vi.fn(
      async (_ej: unknown, id: number) => mapeos.find((m) => m.idUsuario === id) ?? null,
    ),
    mapeoPorNumero: vi.fn(
      async (_ej: unknown, n: string) => mapeos.find((m) => m.numero === n) ?? null,
    ),
    existeFila: vi.fn(async (_tx: unknown, id: number) => mapeos.some((m) => m.idUsuario === id)),
    siguienteNumero: vi.fn(async () => 8),
    insertarMapeo: vi.fn(async () => undefined),
    actualizarMapeo: vi.fn(async () => undefined),
    borrarMapeo: vi.fn(async () => undefined),
    mapeosNoAdmin: vi.fn(async () => mapeos.filter((m) => !m.esAdmin)),
    crearComando: vi.fn(async (_tx: unknown, c: (typeof comandos)[number]) => {
      comandos.push(c);
      return 40 + comandos.length;
    }),
  };
  const fotos = {
    leer: vi.fn(async () => fotoGuardada),
    guardar: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
    conFoto: vi.fn(async () => new Set<number>()),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
    ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => Promise<unknown>) =>
      fn('tx'),
    ),
  } as unknown as TransaccionesLegado;
  const servicio = new LectorService(
    repo as unknown as LectorRepositorio,
    fotos as unknown as FotosLector,
    {} as RegistrosTiempoService,
    transacciones,
    { ahora: () => new Date(2026, 11, 10, 9, 0, 0) },
    { valores: vi.fn(async () => new Map()) } as unknown as ConstantesService,
  );
  return { servicio, repo, fotos, comandos };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getResponse(): { error: string } }) => e.getResponse().error,
  );

const mapeo = (idUsuario: number, numero: string, sincronizado: boolean): MapeoLector => ({
  idUsuario,
  numero,
  sincronizado,
  esAdmin: false,
  pin: '1234',
});

describe('LectorService (dispositivo_list_ajax.php)', () => {
  it('vincula con el siguiente número libre y no repite números', async () => {
    const { servicio, repo } = crear([mapeo(5, '7', false)]);
    expect(await servicio.vincular(actor, 3, { numero: '' })).toMatchObject({ numero: '8' });
    expect(repo.insertarMapeo).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idUsuario: 3, numero: '8', pin: '' }),
    );
    expect(await error(servicio.vincular(actor, 3, { numero: '7' }))).toBe(
      "El número '7' ya está asignado a otro empleado.",
    );
    expect(await error(servicio.vincular(actor, 3, { numero: '7 OR 1' }))).toBe(
      'El Nro Empleado solo puede tener letras y números (hasta 32).',
    );
    expect(await error(servicio.vincular(actor, 500, { numero: '' }))).toBe('Empleado inválido');
  });

  it('no cambia el número de quien ya está en el lector', async () => {
    const { servicio } = crear([mapeo(5, '7', true)]);
    expect(await error(servicio.vincular(actor, 5, { numero: '9' }))).toBe(
      'Para cambiar el Nro Empleado primero desvincula al empleado del lector.',
    );
    expect(await servicio.vincular(actor, 5, { numero: '' })).toMatchObject({ numero: '7' });
  });

  it('sincroniza con el PIN, el permiso y la foto guardada; sin vínculo no encola', async () => {
    const { servicio, comandos } = crear([mapeo(5, '7', true)], Buffer.from('jpg'));
    expect(await servicio.sincronizar(actor, 5)).toEqual({
      idComando: 41,
      mensaje: 'Comando #41 encolado.',
    });
    expect(comandos[0]).toMatchObject({
      tipo: 'sync_usuario',
      numero: '7',
      parametros: { nombre: 'Emp 5', pin: '1234', es_admin: false, imagen_base64: 'anBn' },
    });
    expect(await error(servicio.sincronizar(actor, 6))).toBe(
      'Este empleado no tiene employeeNo asignado todavía.',
    );
  });

  it('cambia el PIN o el permiso y sincroniza; valida el PIN', async () => {
    const { servicio, repo, comandos } = crear([mapeo(5, '7', true)]);
    expect(await error(servicio.acceso(actor, 5, { pin: '12' }))).toBe(
      'El PIN debe tener entre 4 y 8 dígitos numéricos',
    );
    await servicio.acceso(actor, 5, { esAdmin: true });
    expect(repo.actualizarMapeo).toHaveBeenCalledWith('tx', {
      idUsuario: 5,
      numero: '7',
      pin: '1234',
      esAdmin: true,
    });
    expect(comandos[0]?.parametros).toMatchObject({ pin: '1234', es_admin: true });
    await servicio.acceso(actor, 5, { pin: '' });
    expect(repo.actualizarMapeo).toHaveBeenLastCalledWith('tx', {
      idUsuario: 5,
      numero: '7',
      pin: '',
      esAdmin: false,
    });
  });

  it('sincronizar varios vincula a quien no tenga número', async () => {
    const { servicio, repo, comandos } = crear([mapeo(5, '7', true)]);
    expect(await servicio.sincronizarVarios(actor, { ids: [5, 3, 500] })).toMatchObject({
      encolados: 2,
    });
    expect(repo.insertarMapeo).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idUsuario: 3, numero: '8' }),
    );
    expect(comandos.map((c) => [c.idUsuario, c.numero])).toEqual([
      [3, '8'],
      [5, '7'],
    ]);
  });

  it('desvincula: sin sincronizar borra el vínculo y la foto; sincronizado encola el borrado', async () => {
    const a = crear([mapeo(5, '7', false)]);
    expect(await a.servicio.desvincular(actor, 5)).toEqual({
      idComando: null,
      mensaje: 'Empleado desvinculado del lector.',
    });
    expect(a.repo.borrarMapeo).toHaveBeenCalledWith('tx', 5);
    expect(a.fotos.borrar).toHaveBeenCalledWith(5);
    const b = crear([mapeo(5, '7', true)]);
    expect(await b.servicio.desvincular(actor, 5)).toMatchObject({ idComando: 41 });
    expect(b.comandos[0]).toMatchObject({ tipo: 'eliminar_usuario', numero: '7' });
    expect(b.repo.borrarMapeo).not.toHaveBeenCalled();
    expect(await error(b.servicio.desvincular(actor, 6))).toBe(
      'Este empleado no tiene datos del lector para eliminar.',
    );
  });

  it('el rostro exige sincronizar antes y una imagen real', async () => {
    const foto = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: '#808080' },
    })
      .png()
      .toBuffer();
    const a = crear([mapeo(5, '7', false)]);
    expect(await error(a.servicio.rostro(actor, 5, foto))).toMatch(/^Primero debes sincronizar/);
    const b = crear([mapeo(5, '7', true)]);
    expect(await error(b.servicio.rostro(actor, 5, Buffer.from('no es imagen')))).toBe(
      'La foto debe ser una imagen JPEG o PNG.',
    );
    await b.servicio.rostro(actor, 5, foto);
    expect(b.fotos.guardar).toHaveBeenCalledWith(5, expect.any(Buffer));
    expect(b.comandos[0]).toMatchObject({ tipo: 'enroll_rostro', numero: '7' });
  });

  it('fotos por lote: por Nro Empleado; sin sincronizar solo guarda', async () => {
    const jpg = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer();
    const zip = Buffer.from(
      zipSync({
        '7.jpg': jpg,
        'fotos/8.JPEG': jpg,
        '99.png': jpg,
        'nota.txt': new Uint8Array([1]),
        '__MACOSX/._7.jpg': new Uint8Array([1]),
      }),
    );
    const { servicio, comandos } = crear([mapeo(5, '7', true), mapeo(6, '8', false)]);
    const { resultados } = await servicio.fotosLote(actor, zip);
    expect(resultados).toEqual([
      {
        archivo: '7.jpg',
        numero: '7',
        ok: true,
        idUsuario: 5,
        idComando: 41,
        pendienteSync: false,
      },
      {
        archivo: '8.JPEG',
        numero: '8',
        ok: true,
        idUsuario: 6,
        idComando: null,
        pendienteSync: true,
      },
      {
        archivo: '99.png',
        numero: '99',
        ok: false,
        error: 'No hay ningún empleado vinculado con ese Nro Empleado.',
      },
    ]);
    expect(comandos).toHaveLength(1);
    expect(await error(servicio.fotosLote(actor, Buffer.from('x')))).toBe(
      'No se pudo abrir el archivo .zip.',
    );
  });

  it('huella con el dedo y el tiempo de espera', async () => {
    const { servicio, comandos } = crear([mapeo(5, '7', true)]);
    await servicio.huella(actor, 5, { dedo: 2 });
    expect(comandos[0]).toMatchObject({
      tipo: 'enroll_huella',
      parametros: { fingerPrintID: 2, collectTimeout: 30 },
    });
  });
});

describe('Fotos y resultados del lector', () => {
  it('reduce a 640 px y menos de 200 KB', async () => {
    const grande = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: '#336699' },
    })
      .jpeg({ quality: 100 })
      .toBuffer();
    const r = await reducirFotoLector(grande);
    const m = await sharp(r!).metadata();
    expect([m.format, m.width, m.height]).toEqual(['jpeg', 640, 427]);
    expect(r!.length).toBeLessThanOrEqual(200_000);
    expect(await reducirFotoLector(Buffer.from('nada'))).toBeNull();
  });

  it('traduce los errores del lector y quita las fotos del resultado', () => {
    expect(traducirErrorLector('cURL error: Connection refused')).toMatch(/^No se pudo conectar/);
    expect(traducirErrorLector('HTTP 401')).toMatch(/^El usuario o la clave/);
    expect(resumenResultado('error', '{"error":"employeeNoNotExist"}')).toMatch(
      /^Este empleado todavía no existe/,
    );
    expect(resumenResultado('completado', '{"localUIRight":true,"foto_base64":"AAAA"}')).toBe(
      '{"localUIRight":true}',
    );
    expect(resumenResultado('completado', null)).toBeNull();
  });

  it('elimina en bloque: borra los que no llegaron al lector y encola el resto; solo admin', async () => {
    const { servicio, repo, fotos, comandos } = crear([
      mapeo(3, '7', false),
      mapeo(5, '8', true),
      { ...mapeo(6, '9', true), esAdmin: true },
    ]);
    expect(await error(servicio.desvincularTodos({ ...actor, admin: false }))).toBe(
      'No autorizado',
    );
    const r = await servicio.desvincularTodos(actor);
    expect(r).toMatchObject({ desvinculados: 1, encolados: 1 });
    expect(repo.borrarMapeo).toHaveBeenCalledWith('tx', 3);
    expect(fotos.borrar).toHaveBeenCalledWith(3);
    expect(comandos).toEqual([
      expect.objectContaining({ tipo: 'eliminar_usuario', idUsuario: 5, numero: '8' }),
    ]);
  });
});
