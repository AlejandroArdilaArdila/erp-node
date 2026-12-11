import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { CorreoService, CuentasCorreoService } from '@erp/domain/correo';
import type { DocumentosService } from '@erp/domain/documentos';
import { type AppConfig, leerZip } from '@erp/shared';
import type { NominasService } from '../liquidacion/nominas.service.js';
import type { DesprendiblesRepositorio } from './desprendibles.repositorio.js';
import { DesprendiblesService } from './desprendibles.service.js';

vi.mock('node:dns/promises', () => ({
  resolveMx: vi.fn(async (d: string) => {
    if (d === 'sinmx.co') throw Object.assign(new Error('no'), { code: 'ENODATA' });
    if (d === 'caido.co') throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
    return [{ exchange: `mx.${d}`, priority: 10 }];
  }),
}));

const actor = { id: 7, login: 'n', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const filaBd = (id: number) => ({
  fila: {
    rowid: id,
    ref: `LIQ${id}-2026-12-01`,
    fk_user: id === 50 ? 3 : 4,
    periodo_inicio: '2026-12-01',
    periodo_fin: '2026-12-15',
    basico: '1750905',
    dias_trabajados: '15',
    total_neto: '805417.5',
  },
  nombres: 'Ana',
  apellidos: 'Pérez',
  cedula: '1020',
  salarioActual: '1750905',
});

const empleado = (rowid: number, fk: number, email: string | null, nombres = 'Ana') => ({
  rowid,
  fk_user: fk,
  nombres,
  apellidos: 'Pérez',
  cedula: String(1000 + fk),
  email,
  personalEmail: null,
});

function crear(constantes: Record<string, string> = {}, nominaEstado = 2) {
  const repo = {
    fila: vi.fn(async (id: number) => (id === 99 ? null : filaBd(id))),
    nomina: vi.fn(async (id: number) =>
      id === 12
        ? {
            id: 12,
            ref: 'NOM-2026-12-I',
            estado: nominaEstado,
            inicio: '2026-12-01',
            fin: '2026-12-15',
            pago: '2026-12-16',
          }
        : null,
    ),
    empleados: vi.fn(async (_n: number, fk = 0) =>
      [
        empleado(50, 3, 'ana@x.co'),
        empleado(99, 5, 'sin@sinmx.co', 'Beto'),
        empleado(51, 4, null, 'Ana'),
      ].filter((e) => fk === 0 || e.fk_user === fk),
    ),
    novedades: vi.fn(async () => []),
    deducciones: vi.fn(async () => ({ libranzas: 0, nomina: null })),
    usuario: vi.fn(async () => ({
      nombre: 'Luis Gómez',
      email: 'luis@x.co',
      alias: '',
      firma: '--LG',
    })),
    perfilesRemitente: vi.fn(async () => []),
    plantillas: vi.fn(async () => []),
  };
  const cfg: Record<string, string> = {
    MAIN_INFO_SOCIETE_NOM: 'Mi Empresa',
    MAIN_INFO_SOCIETE_MAIL: 'info@empresa.co',
    MAIN_MAIL_DEFAULT_FROMTYPE: 'company',
    ...constantes,
  };
  const valores = { valores: vi.fn(async () => new Map(Object.entries(cfg))) };
  const correo = {
    encolar: vi.fn(async () => ({ id: 1, remitente: 'nomina@x.co', mensaje: 'En cola' })),
  };
  const cuentas = {
    cuentaPara: vi.fn(async () =>
      cfg['SIN_CUENTA'] ? null : { remitente: 'nomina@x.co', nombreRemitente: 'Nómina' },
    ),
  };
  const documentos = {
    listar: vi.fn(async () => ({ documentos: [], maximoBytes: 1 })),
    abrir: vi.fn(async () => ({ flujo: null, nombre: 'a.pdf', tamano: 1 })),
  };
  const nominas = { registrarAccion: vi.fn(async () => 40) };
  const servicio = new DesprendiblesService(
    repo as unknown as DesprendiblesRepositorio,
    valores as unknown as ConstantesService,
    correo as unknown as CorreoService,
    cuentas as unknown as CuentasCorreoService,
    documentos as unknown as DocumentosService,
    nominas as unknown as NominasService,
    { dolibarrDocumentsRoot: '' } as AppConfig,
  );
  return { repo, correo, documentos, nominas, servicio };
}

async function error(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    const x = e as { getStatus(): number; getResponse(): object };
    return { status: x.getStatus(), ...x.getResponse() };
  }
  throw new Error('no falló');
}

describe('DesprendiblesService', () => {
  it('PDF de una fila; 404 si no existe', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.pdf(50);
    expect(r.nombre).toBe('nomina-usuario-50.pdf');
    expect(r.tipo).toBe('application/pdf');
    expect(r.contenido.subarray(0, 5).toString()).toBe('%PDF-');
    expect(repo.novedades).toHaveBeenCalledWith(3, '2026-12-01', '2026-12-15');
    expect(await error(servicio.pdf(99))).toEqual({
      status: 404,
      error: 'No se encontró la liquidación del empleado.',
    });
  });

  it('ZIP de la nómina: un PDF por empleado y NO_GENERADOS.txt con los que fallaron', async () => {
    const { servicio } = crear();
    const r = await servicio.zipNomina(12);
    expect(r.nombre).toBe('Desprendibles_NOM-2026-12-I.zip');
    const entradas = leerZip(r.contenido);
    expect(entradas.map((e) => e.nombre)).toEqual([
      '1003 Pérez Ana.pdf',
      '1004 Pérez Ana.pdf',
      'NO_GENERADOS.txt',
    ]);
    expect(entradas[2].leer().toString()).toBe(
      'No se pudo generar el desprendible de:\r\nPérez Beto',
    );
    expect(await error(servicio.zipNomina(13))).toEqual({
      status: 404,
      error: 'No se encontró la nómina.',
    });
  });

  it('ZIP de empleados sueltos: valida los ids y repite nombres sin pisarlos', async () => {
    const { servicio } = crear();
    const r = await servicio.zipEmpleados([50, '51', 50, 'x']);
    expect(r.nombre).toBe('nominas_empleados.zip');
    expect(leerZip(r.contenido).map((e) => e.nombre)).toEqual([
      'Nomina_empleado_50.pdf',
      'Nomina_empleado_51.pdf',
    ]);
    expect(await error(servicio.zipEmpleados([]))).toEqual({
      status: 400,
      error: 'No se recibieron IDs',
    });
    expect(await error(servicio.zipEmpleados([99]))).toEqual({
      status: 500,
      error: 'No se pudo generar ningún desprendible.',
    });
  });

  it('datos del correo: remitentes, predeterminados y empleados con su correo validado', async () => {
    const { servicio } = crear();
    const r = await servicio.correoDatos(actor, 12);
    expect(r.nomina).toEqual({ id: 12, ref: 'NOM-2026-12-I' });
    // CO4d: sale la cuenta de correo de nómina.
    expect(r.remitentes).toEqual([{ id: 'cuenta', texto: 'Nómina <nomina@x.co>' }]);
    expect(r.remitente).toBe('cuenta');
    expect(r.plantillaNombre).toBe('Mensaje predeterminado');
    expect(r.empleados).toEqual([
      expect.objectContaining({ fk_user: 3, email: 'ana@x.co', emailValido: true, motivo: '' }),
      expect.objectContaining({
        fk_user: 5,
        email: 'sin@sinmx.co',
        emailValido: false,
        motivo: 'El dominio del correo no recibe correos',
      }),
      expect.objectContaining({ fk_user: 4, email: '', motivo: 'Sin correo registrado' }),
    ]);
  });

  it('solo nóminas liquidadas', async () => {
    const { servicio } = crear({}, 1);
    expect(await error(servicio.correoDatos(actor, 12))).toEqual({
      status: 409,
      error: 'Solo se pueden enviar desprendibles de nóminas liquidadas.',
    });
    expect(await error(servicio.enviarCorreo(actor, 12, { fk_user: 3, directo: 1 }))).toMatchObject(
      {
        status: 409,
      },
    );
  });

  it('envía con el PDF adjunto en memoria, sustituye variables y deja historial', async () => {
    const { servicio, correo, nominas } = crear();
    expect(
      await servicio.enviarCorreo(actor, 12, {
        fk_user: 3,
        fromtype: 'company',
        sendto: '',
        sendtocc: 'jefe@x.co',
        subject: 'Desprendible __NOMINA_REF__',
        message:
          'Hola __EMPLEADO_NOMBRE__ (__PERIODO_INICIO__ al __PERIODO_FIN__) __USER_SIGNATURE__',
      }),
    ).toEqual({ status: 1, msg: 'En cola', email: 'ana@x.co' });
    expect(correo.encolar).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: 'nomina',
        para: ['ana@x.co'],
        cc: ['jefe@x.co'],
        asunto: 'Desprendible NOM-2026-12-I',
        html: '<p>Hola Ana Pérez (01/12/2026 al 15/12/2026) --LG</p>',
        lote: 'desprendibles-12',
        adjuntos: [
          expect.objectContaining({
            nombre: 'Desprendible NOM-2026-12-I Ana Pérez.pdf',
            tipo: 'application/pdf',
          }),
        ],
      }),
    );
    expect(nominas.registrarAccion).toHaveBeenCalledWith(7, {
      accion: 'correo',
      idLiquidacion: 12,
      ref: 'NOM-2026-12-I',
      inicio: '2026-12-01',
      fin: '2026-12-15',
      descripcion: 'Ana Pérez <ana@x.co>',
    });
  });

  it('directo: plantilla y remitente predeterminados', async () => {
    const { servicio, correo } = crear();
    await servicio.enviarCorreo(actor, 12, { fk_user: 3, directo: true, sendto: 'otro@x.co' });
    expect(correo.encolar).toHaveBeenCalledWith(
      expect.objectContaining({
        para: ['ana@x.co'],
        asunto: 'Desprendible de pago NOM-2026-12-I',
      }),
    );
  });

  it('errores del envío', async () => {
    const { servicio, correo, nominas } = crear();
    const base = { fromtype: 'company', subject: 'S', message: 'M' };
    expect(await error(servicio.enviarCorreo(actor, 12, { ...base, fk_user: 9 }))).toEqual({
      status: 404,
      error: 'El empleado no está en esta nómina.',
    });
    expect(await error(servicio.enviarCorreo(actor, 12, { ...base, fk_user: 4 }))).toEqual({
      status: 422,
      error: 'Sin correo registrado.',
      email: '',
    });
    expect(
      await error(servicio.enviarCorreo(actor, 12, { ...base, fk_user: 3, sendtocc: 'malo' })),
    ).toEqual({ status: 422, error: 'El correo "malo" no es válido.', email: 'ana@x.co' });
    expect(
      await error(servicio.enviarCorreo(actor, 12, { ...base, fk_user: 3, subject: ' ' })),
    ).toMatchObject({ status: 422, error: 'Escribe el asunto del correo.' });
    correo.encolar.mockRejectedValueOnce(
      new BadRequestException({ error: 'Los adjuntos pasan del límite de la cuenta.' }),
    );
    expect(await error(servicio.enviarCorreo(actor, 12, { ...base, fk_user: 3 }))).toEqual({
      status: 400,
      error: 'Los adjuntos pasan del límite de la cuenta.',
    });
    expect(nominas.registrarAccion).not.toHaveBeenCalled();

    const sinCuenta = crear({ SIN_CUENTA: '1' });
    expect(
      await error(sinCuenta.servicio.enviarCorreo(actor, 12, { ...base, fk_user: 3 })),
    ).toMatchObject({ status: 422, error: expect.stringContaining('Administración › Correo') });
    expect(sinCuenta.correo.encolar).not.toHaveBeenCalled();

    const apagado = crear({ MAIN_DISABLE_ALL_MAILS: '1' });
    expect(
      await error(apagado.servicio.enviarCorreo(actor, 12, { ...base, fk_user: 3 })),
    ).toMatchObject({
      status: 503,
      error: 'El envío de correos está desactivado en la configuración.',
    });
    expect(apagado.correo.encolar).not.toHaveBeenCalled();
  });

  it('documentos de la fila: documents/nomina/liquidador/<ref>, solo consulta', async () => {
    const { servicio, documentos } = crear();
    expect(await servicio.listarDocumentos(actor, 50)).toEqual({
      documentos: [],
      maximoBytes: 1,
      editable: false,
    });
    const carpeta = {
      modulo: 'nomina/liquidador',
      id: 50,
      subcarpeta: 'LIQ50-2026-12-01',
      tipoObjeto: 'nomina_liquidador',
    };
    expect(documentos.listar).toHaveBeenCalledWith(carpeta, 1);
    await servicio.abrirDocumento(50, 'a.pdf');
    expect(documentos.abrir).toHaveBeenCalledWith(carpeta, 'a.pdf');
    expect(await error(servicio.listarDocumentos(actor, 99))).toMatchObject({ status: 404 });
  });
});
