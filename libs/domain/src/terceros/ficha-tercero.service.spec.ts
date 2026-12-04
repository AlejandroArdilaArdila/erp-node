import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { TerceroFicha } from './ficha-tercero.repositorio.js';
import { claveDepartamento, FichaTerceroService } from './ficha-tercero.service.js';

const AHORA = new Date(2026, 11, 1, 11, 0, 0);
/** Argumento `i` de la primera llamada a un mock. */
const arg = (fn: { mock: { calls: unknown[][] } }, i: number): unknown => fn.mock.calls[0]?.[i];
const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

const BASE: TerceroFicha = {
  id: 10,
  nombre: 'Distribuidora Andina',
  alias: null,
  tipoDocumento: 'NIT',
  documento: '900123456',
  cliente: 1,
  proveedor: false,
  codigoCliente: 'CU2611-00003',
  codigoProveedor: null,
  activo: true,
  direccion: null,
  idPais: 70,
  pais: 'Colombia',
  codigoPais: 'CO',
  idDepartamento: 250,
  departamento: 'Bogotá',
  idCiudad: 169,
  ciudad: 'Bogotá D.C.',
  codigoPostal: '11001',
  ciudadExtranjera: null,
  telefono: null,
  movil: null,
  fax: null,
  correo: null,
  web: null,
  ciiu: [],
  sujetoIva: true,
  idTipoTercero: null,
  idEmpleados: null,
  capital: null,
  idRetencionIva: null,
  idsComerciales: [],
  idsCategoriasCliente: [31],
  idsCategoriasProveedor: [],
  idClasificacionTributaria: null,
  cupoBase: '1000000.00',
  cupoActual: '1000000.00',
  diasPlazoCupo: 0,
  retefuente: true,
  reteica: true,
  reteiva: true,
  reteicaCiudadTercero: false,
  accionista: false,
  asociado: false,
  aplicaPuntos: false,
  aplicaFlete: false,
  venderSinCupo: false,
  venderConFacturasVencidas: false,
  porActualizar: false,
  sincronizarEcommerce: false,
  creado: null,
  modificado: null,
  idCreadoPor: null,
  creadoPor: null,
};

/** Lo que manda el formulario para el tercero BASE. */
const ENTRADA = {
  nombre: BASE.nombre,
  tipoDocumento: 'NIT',
  documento: '900123456',
  cliente: 1,
  proveedor: false,
  codigoCliente: 'CU2611-00003',
  idPais: 70,
  idCiudad: 169,
  cupoBase: '1000000',
};

function crear(
  o: {
    tercero?: TerceroFicha | null;
    duplicado?: boolean;
    registros?: string[];
    enEcommerce?: boolean;
    pendientes?: Array<{ total: string; pagos: string; notasCredito: string }>;
    consts?: Record<string, string>;
  } = {},
) {
  let tercero = o.tercero === undefined ? { ...BASE } : o.tercero;
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    ficha: vi.fn(async () => (tercero ? { ...tercero } : null)),
    bloquear: vi.fn(),
    codigoEnUso: vi.fn(async () => false),
    maxConsecutivo: vi.fn(async () => 41),
    conDocumento: vi.fn(async () => (o.duplicado ? [{ id: 2, nombre: 'Otro' }] : [])),
    crear: vi.fn(async () => {
      tercero = { ...BASE, id: 11 };
      return 11;
    }),
    actualizar: vi.fn(),
    guardarExtras: vi.fn(),
    guardarCiiu: vi.fn(),
    guardarComerciales: vi.fn(),
    guardarCategorias: vi.fn(),
    categorias: vi.fn(async () => [
      { id: 30, tipo: 2, nombre: 'Mayoristas', codigo: 'MAY', idPadre: 0 },
      { id: 31, tipo: 2, nombre: 'Tiendas', codigo: null, idPadre: 30 },
      { id: 40, tipo: 1, nombre: 'Licores', codigo: 'LIC', idPadre: 0 },
    ]),
    actualizarCupoActual: vi.fn(),
    enEcommerce: vi.fn(async () => o.enEcommerce ?? false),
    marcarEcommerce: vi.fn(),
    registrarEvento: vi.fn(async () => 77),
    registrarCambios: vi.fn(),
    eliminar: vi.fn(),
    registrosDe: vi.fn(async () => ({ tablas: o.registros ?? [], sinRevisar: [] })),
    catalogos: vi.fn(async () => ({
      tiposDocumento: [
        { codigo: 'NIT', texto: 'NIT' },
        { codigo: 'CC', texto: 'Cédula' },
      ],
      paises: [{ id: 70, codigo: 'CO', texto: 'Colombia' }],
      tiposTercero: [{ id: 8, codigo: 'TE_PRIVATE', texto: 'Particulier' }],
      empleados: [],
      clasificacionesTributarias: [],
      retencionesIva: [],
      ciiu: [{ codigo: '4631', texto: 'Comercio' }],
      ciudades: [
        { id: 169, codigo: '11001', texto: 'Bogotá D.C.', departamento: 'BOGOTÁ D.C.' },
        { id: 1, codigo: '05001', texto: 'Medellín', departamento: 'ANTIOQUIA' },
      ],
    })),
    departamentos: vi.fn(async () => [
      { id: 250, texto: 'Bogotá' },
      { id: 244, texto: 'Antioquia' },
    ]),
    existeCiudad: vi.fn(async (_e: unknown, id: number) =>
      id === 1
        ? { codigo: '05001', departamento: 'ANTIOQUIA' }
        : id === 169
          ? { codigo: '11001', departamento: 'BOGOTÁ D.C.' }
          : null,
    ),
    existePais: vi.fn(async () => true),
    existentes: vi.fn(async (_e: unknown, _t: string, ids: number[]) => new Set(ids)),
    tiposDocumentoValidos: vi.fn(async () => new Set(['NIT', 'CC', 'CE'])),
    ciiuValidos: vi.fn(async (_e: unknown, c: string[]) => new Set(c.filter((x) => x !== '9999'))),
  };
  const consts: Record<string, string> = {
    MAIN_MODULE_AGENDA: '1',
    MAIN_AGENDA_ACTIONAUTO_COMPANY_CREATE: '1',
    MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY: '1',
    MAIN_AGENDA_ACTIONAUTO_COMPANY_DELETE: '1',
    ...o.consts,
  };
  const avisos = { avisar: vi.fn() };
  const servicio = new FichaTerceroService(
    repo as never,
    {
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    {
      nombresPorIds: async () => new Map(),
      activos: async () => [{ id: 4, login: 'ana', nombre: 'Ana', apellido: null }],
    } as never,
    { valores: async (n: string[]) => new Map(n.map((k) => [k, consts[k] ?? ''])) } as never,
    {
      noPagadasPorCliente: async () =>
        new Map([[10, (o.pendientes ?? []).map((p) => ({ ...p, idCliente: 10 }))]]),
    } as never,
    { listar: async () => [{ rowid: 10, nom: 'Distribuidora Andina' }] } as never,
    avisos as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo, avisos };
}

describe('claveDepartamento', () => {
  it('cruza los nombres de c_departements y c_ciudades_fe (getCiudadesDepartamentoMap)', () => {
    expect(claveDepartamento('BOGOTÁ D.C.')).toBe(claveDepartamento('Bogotá'));
    expect(claveDepartamento('Risalda')).toBe(claveDepartamento('RISARALDA'));
    expect(claveDepartamento('San Andrés, Providencia y Santa Catalina')).toBe(
      claveDepartamento('Archipiélago de San Andrés'),
    );
  });
});

describe('FichaTerceroService', () => {
  it('ficha: DV del NIT y CIIU viejos "[0081]" limpios; 404 si no existe', async () => {
    const { servicio } = crear({ tercero: { ...BASE, ciiu: ['[0081]'] } });
    const f = await servicio.ficha(actor, 10);
    expect(f.dv).toBe(8);
    expect(f.ciiu).toEqual(['0081']);
    await expect(crear({ tercero: null }).servicio.ficha(actor, 9)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('crear: asigna el código siguiente dentro del candado, normaliza el documento y avisa', async () => {
    const { servicio, repo, avisos } = crear();
    await servicio.crear(actor, {
      ...ENTRADA,
      documento: '900.123.456',
      codigoCliente: null,
      idCiudad: 1,
      idDepartamento: 250,
    });
    const datos = arg(repo.crear, 1) as Record<string, unknown>;
    expect(datos).toMatchObject({
      documento: '900123456',
      codigoCliente: 'CU2612-00042',
      codigoProveedor: null,
      // La ciudad manda: código DANE y departamento de la ciudad (no el que llegó).
      codigoPostal: '05001',
      idDepartamento: 244,
    });
    expect(arg(repo.registrarEvento, 1)).toMatchObject({
      codigo: 'AC_COMPANY_CREATE',
      idTercero: 11,
    });
    expect(avisos.avisar).toHaveBeenCalledOnce();
  });

  it('crear: rechaza documento repetido, NIT con letras, correo, web y CIIU inválidos', async () => {
    await expect(crear({ duplicado: true }).servicio.crear(actor, ENTRADA)).rejects.toBeInstanceOf(
      ConflictException,
    );
    const { servicio } = crear();
    for (const malo of [
      { documento: '900123456-8A' },
      { correo: 'no-es-correo' },
      { web: 'no es web' },
      { ciiu: ['9999'] },
      { tipoDocumento: 'XX' },
      { nombre: '  ' },
    ]) {
      await expect(servicio.crear(actor, { ...ENTRADA, ...malo })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('crear: un código escrito a mano que ya existe es 409', async () => {
    const { servicio, repo } = crear();
    repo.codigoEnUso.mockResolvedValueOnce(true);
    await expect(servicio.crear(actor, ENTRADA)).rejects.toBeInstanceOf(ConflictException);
  });

  it('actualizar sin cambios no escribe ni avisa', async () => {
    const { servicio, repo, avisos } = crear();
    await servicio.actualizar(actor, 10, ENTRADA);
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(repo.registrarCambios).not.toHaveBeenCalled();
    expect(avisos.avisar).not.toHaveBeenCalled();
  });

  it('actualizar: guarda, deja evento y detalle legible de auditoría, y avisa', async () => {
    const { servicio, repo, avisos } = crear();
    await servicio.actualizar(actor, 10, { ...ENTRADA, nombre: 'Andina SAS', idTipoTercero: 8 });
    expect(repo.actualizar).toHaveBeenCalledOnce();
    const cambios = (arg(repo.registrarCambios, 1) as { cambios: unknown[] }).cambios;
    expect(cambios).toEqual([
      { campo: 'nombre', etiqueta: 'Nombre', antes: 'Distribuidora Andina', despues: 'Andina SAS' },
      {
        campo: 'idTipoTercero',
        etiqueta: 'Tipo de tercero',
        antes: '',
        despues: 'Persona natural',
      },
    ]);
    expect(arg(repo.registrarCambios, 1)).toMatchObject({ idEvento: 77 });
    expect(avisos.avisar).toHaveBeenCalledOnce();
  });

  it('actualizar: el documento repetido de antes no impide editar otros datos', async () => {
    const { servicio, repo } = crear({ duplicado: true });
    await servicio.actualizar(actor, 10, { ...ENTRADA, telefono: '3001234567' });
    expect(repo.actualizar).toHaveBeenCalledOnce();
  });

  it('actualizar: dejar de ser cliente conserva el código (como Dolibarr)', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, { ...ENTRADA, cliente: 0, codigoCliente: null });
    const datos = arg(repo.actualizar, 2) as Record<string, unknown>;
    expect(datos.codigoCliente).toBe('CU2611-00003');
  });

  it('corrige integros: guardar no apaga e-commerce y, si ya estaba en la tienda, lo marca', async () => {
    const { servicio, repo } = crear({ enEcommerce: true });
    await servicio.actualizar(actor, 10, { ...ENTRADA, telefono: '1' });
    expect(repo.marcarEcommerce).toHaveBeenCalledOnce();
    const sinTienda = crear();
    await sinTienda.servicio.actualizar(actor, 10, { ...ENTRADA, sincronizarEcommerce: true });
    expect(sinTienda.repo.marcarEcommerce).toHaveBeenCalledOnce();
  });

  it('categorías: el catálogo trae la ruta y el código de cada tipo', async () => {
    const { servicio } = crear();
    const c = await servicio.catalogos(actor);
    expect(c.categoriasCliente).toEqual([
      { id: 30, texto: 'Mayoristas', codigo: 'MAY' },
      { id: 31, texto: 'Mayoristas › Tiendas', codigo: null },
    ]);
    expect(c.categoriasProveedor).toEqual([{ id: 40, texto: 'Licores', codigo: 'LIC' }]);
  });

  it('categorías: se cambian y auditan; las de otro tipo o inexistentes son 400', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, { ...ENTRADA, idsCategoriasCliente: [30, 31] });
    expect(repo.guardarCategorias).toHaveBeenCalledWith('TX', 10, 'cliente', [30, 31]);
    expect(repo.guardarCategorias).toHaveBeenCalledOnce();
    const cambios = (arg(repo.registrarCambios, 1) as { cambios: unknown[] }).cambios;
    expect(cambios).toContainEqual({
      campo: 'idsCategoriasCliente',
      etiqueta: 'Categorías de cliente',
      antes: 'Mayoristas › Tiendas',
      despues: 'Mayoristas, Mayoristas › Tiendas',
    });
    for (const ids of [[40], [999]]) {
      await expect(
        servicio.actualizar(actor, 10, { ...ENTRADA, idsCategoriasCliente: ids }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('categorías: sin la lista se conservan; las de proveedor solo cambian si es proveedor', async () => {
    const { servicio, repo } = crear();
    // ENTRADA no trae categorías: no cambia nada.
    await servicio.actualizar(actor, 10, { ...ENTRADA, telefono: '1' });
    expect(repo.guardarCategorias).not.toHaveBeenCalled();
    // No es proveedor: las de proveedor que mande no se aplican (Societe::setCategories).
    await servicio.actualizar(actor, 10, {
      ...ENTRADA,
      telefono: '2',
      idsCategoriasProveedor: [40],
    });
    expect(repo.guardarCategorias).not.toHaveBeenCalled();
    await servicio.actualizar(actor, 10, {
      ...ENTRADA,
      proveedor: true,
      idsCategoriasProveedor: [40],
    });
    expect(repo.guardarCategorias).toHaveBeenCalledWith('TX', 10, 'proveedor', [40]);
  });

  it('comercial inactivo: no se puede asignar uno nuevo', async () => {
    const { servicio } = crear();
    await expect(
      servicio.actualizar(actor, 10, { ...ENTRADA, idsComerciales: [99] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('recalcular cupo: base − saldos pendientes mayores a 1, con auditoría', async () => {
    const { servicio, repo } = crear({
      pendientes: [
        { total: '300000', pagos: '100000', notasCredito: '0' },
        { total: '50000', pagos: '49999.5', notasCredito: '0' }, // saldo 0,5: no cuenta
        { total: '120000', pagos: '0', notasCredito: '20000' },
      ],
    });
    await servicio.recalcularCupo(actor, 10);
    expect(repo.actualizarCupoActual).toHaveBeenCalledWith('TX', 10, '700000.00');
    expect(arg(repo.registrarCambios, 1)).toMatchObject({
      cambios: [{ campo: 'cupo_actual', antes: '1000000.00', despues: '700000.00' }],
    });
  });

  it('eliminar: con registros es 409 con los motivos; sin registros borra, deja evento y avisa', async () => {
    const conDocs = crear({ registros: ['facture', 'pos_ticket'] });
    expect(await conDocs.servicio.eliminable(actor, 10)).toEqual({
      eliminable: false,
      motivos: ['facturas de venta', 'tickets del POS'],
    });
    await expect(conDocs.servicio.eliminar(actor, 10)).rejects.toBeInstanceOf(ConflictException);
    expect(conDocs.repo.eliminar).not.toHaveBeenCalled();

    const { servicio, repo, avisos } = crear();
    await servicio.eliminar(actor, 10);
    expect(repo.eliminar).toHaveBeenCalledWith('TX', 10);
    expect(arg(repo.registrarEvento, 1)).toMatchObject({
      codigo: 'AC_COMPANY_DELETE',
      idTercero: null,
    });
    expect(avisos.avisar).toHaveBeenCalledOnce();
  });

  it('sin la agenda activa no registra eventos', async () => {
    const { servicio, repo } = crear({ consts: { MAIN_MODULE_AGENDA: '' } });
    await servicio.actualizar(actor, 10, { ...ENTRADA, telefono: '1' });
    expect(repo.registrarEvento).not.toHaveBeenCalled();
    expect(arg(repo.registrarCambios, 1)).toMatchObject({ idEvento: null });
  });
});
