import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { GastoGuardado } from './gastos-viatico.repositorio.js';
import { GastosViaticoService, tarifaPositiva } from './gastos-viatico.service.js';
import { uniqidPhp } from './soportes-gasto.archivos.js';
import type { ViaticoGuardado } from './solicitudes-viatico.repositorio.js';
import { listaSoportes } from './viaticos.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const P = (c: string) => `gastosviaticos.solicitudes.${c}`;
const con =
  (...claves: string[]) =>
  (x: string) =>
    claves.map(P).includes(x);

const VIATICO: ViaticoGuardado = {
  id: 5,
  ref: 'VT2612-0005',
  estado: 3,
  idSolicitante: 7,
  descripcion: 'Viaje',
  montoSolicitado: '500000',
  montoAprobado: '450000',
  montoGastado: '100000',
  fechaSolicitud: '2026-12-01 08:30:00',
  fechaAprobacion: '2026-12-02 08:30:00',
  fechaEntrega: '2026-12-03 08:30:00',
  fechaCierre: null,
  idEgreso: 3,
};

const GASTO: GastoGuardado = {
  id: 40,
  idViatico: 5,
  concepto: 'Taxi',
  fecha: '2026-12-08 10:20:30',
  valor: '30000',
  base: '0',
  soportes: ['683b040251099_taxi.jpg'],
  ubicacion: 0,
  cuenta: '51959501',
  cuentaNombre: 'Transportes',
  idCentroCostos: 4,
  centroCostos: 'Ventas',
  tipoResponsable: 2,
  idResponsable: 15,
  responsable: 'Taxis SA',
  sinSoporte: false,
  estado: 1,
};

const ENTRADA = {
  concepto: ' Almuerzo ',
  fecha: '2026-12-09',
  valor: '45000',
  cuenta: '51959501',
  tipoResponsable: 2,
  idResponsable: 15,
};

function crear(
  opc: { v?: ViaticoGuardado | null; g?: GastoGuardado | null; centros?: string } = {},
) {
  const v = opc.v === undefined ? VIATICO : opc.v;
  const g = opc.g === undefined ? GASTO : opc.g;
  const repo = {
    gasto: vi.fn().mockResolvedValue(g),
    insertar: vi.fn().mockResolvedValue(41),
    actualizar: vi.fn(),
    borrar: vi.fn(),
    fijarSoportes: vi.fn(),
    recalcularMontos: vi.fn(),
    cuenta: vi
      .fn()
      .mockImplementation((c: string) =>
        Promise.resolve(
          c === '51959501'
            ? { codigo: c, nombre: 'Transportes', grupo: 5, porcentaje: '0.00000' }
            : c === '23652501'
              ? { codigo: c, nombre: 'Retención', grupo: 6, porcentaje: '0.04000' }
              : c === '23650501'
                ? { codigo: c, nombre: 'Sin tarifa', grupo: 6, porcentaje: '0.00000' }
                : null,
        ),
      ),
    centroExiste: vi.fn().mockResolvedValue(true),
    terceroExiste: vi.fn().mockResolvedValue(true),
  };
  const solicitudes = {
    viatico: vi.fn().mockResolvedValue(v),
    usuarios: vi.fn().mockResolvedValue([
      { id: 7, nombre: 'Ana' },
      { id: 9, nombre: 'Beto' },
    ]),
  };
  const tx = {};
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn(tx) };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map([['MAIN_INFO_COSTCENTER', opc.centros ?? '0']])),
  };
  const documentos = { maximoBytes: vi.fn().mockResolvedValue(2 * 1024 * 1024) };
  const archivos = {
    info: vi.fn().mockResolvedValue({ tamano: 10, modificado: new Date(2026, 11, 8, 10, 0, 0) }),
    abrir: vi.fn(),
    escribir: vi.fn(),
    borrar: vi.fn(),
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 21, 15, 0) };
  return {
    s: new GastosViaticoService(
      repo as never,
      solicitudes as never,
      transacciones as never,
      constantes as never,
      documentos as never,
      archivos as never,
      reloj,
    ),
    repo,
    archivos,
  };
}

describe('GastosViaticoService · crear', () => {
  it('sin permiso de registrar gastos: 403', async () => {
    const { s } = crear();
    await expect(s.crear(USUARIO, 5, ENTRADA, () => false)).rejects.toMatchObject({ status: 403 });
  });

  it('guarda con la hora local, base 0 si la cuenta no lleva base, y recalcula los montos', async () => {
    const { s, repo } = crear();
    const r = await s.crear(USUARIO, 5, ENTRADA, con('save_gasto_viatico'));
    expect(r).toEqual({ id: 41, mensaje: 'Gasto guardado correctamente' });
    expect(repo.insertar.mock.calls[0]?.[2]).toEqual({
      concepto: 'Almuerzo',
      fecha: '2026-12-09 21:15:00',
      valor: '45000',
      base: '0',
      ubicacion: 0,
      cuenta: '51959501',
      idCentroCostos: 0,
      tipoResponsable: 2,
      idResponsable: 15,
      sinSoporte: false,
      estado: 1,
    });
    expect(repo.recalcularMontos).toHaveBeenCalledWith({}, 5);
  });

  it('solo con el viático desembolsado', async () => {
    const { s } = crear({ v: { ...VIATICO, estado: 2 } });
    await expect(s.crear(USUARIO, 5, ENTRADA, con('save_gasto_viatico'))).rejects.toMatchObject({
      status: 409,
      response: {
        error:
          'Los gastos se registran cuando el viático está desembolsado; VT2612-0005 no lo está.',
      },
    });
    const l = crear({ v: { ...VIATICO, estado: 4 } });
    await expect(l.s.crear(USUARIO, 5, ENTRADA, con('save_gasto_viatico'))).rejects.toMatchObject({
      response: {
        error: 'VT2612-0005 ya está legalizado: revierte la legalización para cambiar los gastos.',
      },
    });
  });

  it('viático de otro sin «Ver los viáticos de todos»: 403', async () => {
    const { s } = crear({ v: { ...VIATICO, idSolicitante: 9 } });
    await expect(s.crear(USUARIO, 5, ENTRADA, con('save_gasto_viatico'))).rejects.toMatchObject({
      status: 403,
    });
  });

  it('rechaza valor 0, decimales, fecha futura y concepto vacío', async () => {
    const { s } = crear();
    const t = con('save_gasto_viatico');
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, valor: '0' }, t)).rejects.toMatchObject({
      response: { error: 'No se puede insertar un gasto con valor 0.' },
    });
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, valor: '45000.5' }, t)).rejects.toMatchObject({
      status: 400,
    });
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, fecha: '2026-12-11' }, t)).rejects.toMatchObject(
      { response: { error: 'La fecha del gasto no puede ser futura.' } },
    );
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, concepto: '  ' }, t)).rejects.toMatchObject({
      response: { error: 'El concepto es obligatorio.' },
    });
  });

  it('cuenta con base: guarda la base y exige tarifa', async () => {
    const { s, repo } = crear();
    const t = con('save_gasto_viatico');
    await s.crear(USUARIO, 5, { ...ENTRADA, cuenta: '23652501', base: '1125000' }, t);
    expect(repo.insertar.mock.calls[0]?.[2]).toMatchObject({ base: '1125000' });
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, cuenta: '23650501' }, t)).rejects.toMatchObject({
      response: { error: 'La tarifa de la cuenta es 0 %. Cambia la tarifa de la cuenta.' },
    });
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, cuenta: '99' }, t)).rejects.toMatchObject({
      response: { error: 'La cuenta contable no existe, está inactiva o tiene subcuentas.' },
    });
  });

  it('responsable: obligatorio; un usuario solo él mismo sin «a nombre de otros»', async () => {
    const { s } = crear();
    const t = con('save_gasto_viatico');
    await expect(s.crear(USUARIO, 5, { ...ENTRADA, idResponsable: null }, t)).rejects.toMatchObject(
      { response: { error: 'Debe seleccionar un id tercero.' } },
    );
    await expect(
      s.crear(USUARIO, 5, { ...ENTRADA, tipoResponsable: 1, idResponsable: 9 }, t),
    ).rejects.toMatchObject({ response: { error: 'Elige un usuario válido.' } });
    await expect(
      s.crear(USUARIO, 5, { ...ENTRADA, tipoResponsable: 1, idResponsable: 7 }, t),
    ).resolves.toMatchObject({ id: 41 });
  });

  it('centros activos: lo pide solo a quien lo puede elegir', async () => {
    const { s, repo } = crear({ centros: '1' });
    await expect(
      s.crear(USUARIO, 5, ENTRADA, con('save_gasto_viatico', 'centro_costos_gasto_viatico')),
    ).rejects.toMatchObject({ response: { error: 'Debe seleccionar un centro de costos' } });
    // Corrige gastosviaticos: sin el permiso, antes no podía guardar.
    await s.crear(USUARIO, 5, ENTRADA, con('save_gasto_viatico'));
    expect(repo.insertar.mock.calls[0]?.[2]).toMatchObject({ idCentroCostos: 0 });
  });
});

describe('GastosViaticoService · editar y eliminar', () => {
  it('conserva hora, ubicación, centro y «sin soporte» si no se envían (corrige el 1 del PHP)', async () => {
    const { s, repo } = crear();
    const r = await s.editar(
      USUARIO,
      5,
      40,
      { ...ENTRADA, fecha: '2026-12-08', valor: '32000' },
      con('edit_gasto_viatico'),
    );
    expect(r).toEqual({ id: 40, mensaje: 'Gasto actualizado correctamente.' });
    expect(repo.actualizar.mock.calls[0]?.[2]).toMatchObject({
      fecha: '2026-12-08 10:20:30',
      valor: '32000',
      ubicacion: 0,
      idCentroCostos: 4,
      sinSoporte: false,
      estado: 1,
    });
    expect(repo.recalcularMontos).toHaveBeenCalledWith({}, 5);
  });

  it('el gasto debe ser del viático de la ruta', async () => {
    const { s } = crear({ g: { ...GASTO, idViatico: 6 } });
    await expect(
      s.editar(USUARIO, 5, 40, ENTRADA, con('edit_gasto_viatico')),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('eliminar: borra, recalcula y después quita sus archivos', async () => {
    const { s, repo, archivos } = crear();
    const r = await s.eliminar(USUARIO, 5, 40, con('delete_gasto_viatico'));
    expect(r).toEqual({ mensaje: 'Gasto eliminado correctamente.' });
    expect(repo.borrar).toHaveBeenCalledWith({}, 40);
    expect(repo.recalcularMontos).toHaveBeenCalledWith({}, 5);
    expect(archivos.borrar).toHaveBeenCalledWith('683b040251099_taxi.jpg');
  });
});

describe('GastosViaticoService · soportes', () => {
  const archivo = (nombre: string) => ({
    originalname: Buffer.from(nombre, 'utf8').toString('latin1'),
    buffer: Buffer.from('x'),
    size: 1,
  });

  it('lista con tamaño y fecha; editable solo desembolsado y con permiso', async () => {
    const { s } = crear();
    const r = await s.soportes(USUARIO, 5, 40, con('archivo_gasto_viatico', 'edit_gasto_viatico'));
    expect(r).toEqual({
      documentos: [
        { nombre: '683b040251099_taxi.jpg', tamano: 10, fecha: '2026-12-08 10:00:00', autor: null },
      ],
      editable: true,
      maximoBytes: 2097152,
    });
    const l = crear({ v: { ...VIATICO, estado: 4 } });
    expect(
      (await l.s.soportes(USUARIO, 5, 40, con('archivo_gasto_viatico', 'edit_gasto_viatico')))
        .editable,
    ).toBe(false);
  });

  it('subir: solo pdf o imagen, nombre con prefijo único y se agrega al final', async () => {
    const { s, repo, archivos } = crear();
    const t = con('archivo_gasto_viatico', 'edit_gasto_viatico');
    await expect(s.subirSoporte(USUARIO, 5, 40, archivo('x.exe'), t)).rejects.toMatchObject({
      response: { error: 'Tipo de archivo no permitido. Solo se permiten: pdf, jpg, jpeg, png.' },
    });
    await s.subirSoporte(USUARIO, 5, 40, archivo('Factura café.PDF'), t);
    const nombre = archivos.escribir.mock.calls[0]?.[0] as string;
    expect(nombre).toMatch(/^[0-9a-f]{13}_Factura café\.PDF$/);
    expect(repo.fijarSoportes).toHaveBeenCalledWith({}, 40, ['683b040251099_taxi.jpg', nombre]);
  });

  it('subir: si falla la base, borra el archivo escrito', async () => {
    const { s, repo, archivos } = crear();
    repo.fijarSoportes.mockRejectedValueOnce(new Error('caída'));
    await expect(
      s.subirSoporte(USUARIO, 5, 40, archivo('a.png'), con('edit_gasto_viatico')),
    ).rejects.toThrow('caída');
    expect(archivos.borrar).toHaveBeenCalledWith(archivos.escribir.mock.calls[0]?.[0]);
  });

  it('quitar: sale de la lista aunque el archivo ya no esté (corrige el error del PHP)', async () => {
    const { s, repo, archivos } = crear();
    const t = con('archivo_gasto_viatico', 'edit_gasto_viatico');
    await s.eliminarSoporte(USUARIO, 5, 40, '683b040251099_taxi.jpg', t);
    expect(repo.fijarSoportes).toHaveBeenCalledWith({}, 40, []);
    expect(archivos.borrar).toHaveBeenCalledWith('683b040251099_taxi.jpg');
    await expect(s.eliminarSoporte(USUARIO, 5, 40, 'otro.jpg', t)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('utilidades', () => {
  it('uniqid como PHP: 8 hex de segundos y 5 de microsegundos', () => {
    expect(uniqidPhp(new Date(1_748_698_402_000), 0x51099)).toBe('683b052251099');
  });

  it('tarifa positiva exacta', () => {
    expect(tarifaPositiva('0.00000')).toBe(false);
    expect(tarifaPositiva('0.00410')).toBe(true);
    expect(tarifaPositiva('')).toBe(false);
  });

  it('lista de soportes desde JSON (lista, objeto o texto dañado)', () => {
    expect(listaSoportes('["a.jpg","b.pdf"]')).toEqual(['a.jpg', 'b.pdf']);
    expect(listaSoportes({ 0: 'a.jpg' })).toEqual(['a.jpg']);
    expect(listaSoportes('no')).toEqual([]);
  });
});
