import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AgendaService, categoriaAutomatico, estadoEvento } from './agenda.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const con =
  (...p: string[]) =>
  (x: string) =>
    p.includes(x);

const FILA = {
  id: 1,
  ref: '1',
  codigo: 'AC_RDV',
  codigoTipo: 'AC_RDV',
  clase: 'system',
  tipoOriginal: 'Rendez-vous',
  titulo: 'Visita al cliente',
  inicio: '2026-12-09 09:00:00',
  fin: '2026-12-09 10:00:00',
  todoElDia: false,
  porcentaje: 0,
  lugar: null,
  prioridad: 0,
  idTercero: 2,
  idContacto: null,
  idAsignado: 7,
  idAutor: 7,
  elemento: 'invoice',
  idElemento: 55,
};

function crear() {
  const repo = {
    eventos: vi.fn().mockResolvedValue([FILA]),
    automaticosPorDia: vi.fn().mockResolvedValue([
      { dia: '2026-12-09', codigo: 'AC_BILL_VALIDATE', cantidad: 3 },
      { dia: '2026-12-09', codigo: 'AC_BILL_MODIFY', cantidad: 2 },
      { dia: '2026-12-09', codigo: 'AC_BILL_SUPPLIER_VALIDATE', cantidad: 4 },
    ]),
    pendientes: vi.fn().mockResolvedValue({ vencidos: 1, hoy: 0, proximos: 2 }),
    detalle: vi.fn().mockResolvedValue({
      ...FILA,
      nota: 'Llevar catálogo',
      creado: '2026-12-01 08:00:00',
      modificado: null,
      idModifico: null,
      asignados: [7, 9],
      correo: null,
    }),
  };
  const usuarios = {
    nombresPorIds: vi
      .fn()
      .mockImplementation((ids: number[]) =>
        Promise.resolve(
          new Map(
            ids.map((id) => [id, { id, login: `u${id}`, nombre: 'Ana', apellido: `N${id}` }]),
          ),
        ),
      ),
    activos: vi.fn().mockResolvedValue([{ id: 9, login: 'z', nombre: null, apellido: null }]),
  };
  const terceros = {
    nombresPorIds: vi.fn().mockResolvedValue(new Map([[2, 'ACME']])),
    nombresContactosPorIds: vi.fn().mockResolvedValue(new Map()),
  };
  // 10 de diciembre de 2026, 21:00 en Colombia.
  const s = new AgendaService(repo as never, usuarios as never, terceros as never, {
    ahora: () => new Date(2026, 11, 10, 21, 0, 0),
  });
  return { s, repo, usuarios };
}

describe('agenda', () => {
  it('exige leer los eventos propios', async () => {
    await expect(crear().s.vista(USUARIO, () => false, {})).rejects.toMatchObject(
      e('ver la agenda'),
    );
  });

  it('sin «eventos de los demás» solo ve los suyos aunque pida todos; sin ver clientes, solo sus terceros', async () => {
    const { s, repo, usuarios } = crear();
    const v = await s.vista(USUARIO, con('agenda.myactions.read'), { usuario: 'todos' });
    expect(repo.eventos.mock.calls[0]?.[0]).toEqual({ entity: 1, asignadoA: 7, comercial: 7 });
    expect(v).toMatchObject({ filtroUsuario: 'mios', puedeVerTodos: false, usuarios: [] });
    expect(usuarios.activos).not.toHaveBeenCalled();
  });

  it('con «eventos de los demás» ve todos o los de un usuario', async () => {
    const { s, repo } = crear();
    const tiene = con('agenda.myactions.read', 'agenda.allactions.read', 'societe.client.voir');
    const v = await s.vista(USUARIO, tiene, { usuario: 'todos' });
    expect(repo.eventos.mock.calls[0]?.[0]).toEqual({
      entity: 1,
      asignadoA: null,
      comercial: null,
    });
    expect(v.usuarios).toEqual([{ id: 9, nombre: 'z' }]);
    await s.vista(USUARIO, tiene, { usuario: '9' });
    expect(repo.eventos.mock.calls[1]?.[0]).toMatchObject({ asignadoA: 9 });
  });

  it('rango por defecto el mes, máximo 62 días; el hasta se incluye completo', async () => {
    const { s, repo } = crear();
    const tiene = con('agenda.myactions.read');
    const v = await s.vista(USUARIO, tiene, {});
    expect(v.desde).toBe('2026-12-01');
    await s.vista(USUARIO, tiene, { desde: '2026-12-01', hasta: '2026-12-31' });
    expect(repo.eventos.mock.calls[1]?.slice(1, 3)).toEqual([
      '2026-12-01 00:00:00',
      '2027-01-01 00:00:00',
    ]);
    await expect(
      s.vista(USUARIO, tiene, { desde: '2026-01-01', hasta: '2026-12-31' }),
    ).rejects.toMatchObject(e('62 días'));
    await expect(
      s.vista(USUARIO, tiene, { desde: '2026-12-10', hasta: '2026-12-01' }),
    ).rejects.toMatchObject(e('al revés'));
  });

  it('pendientes de uno mismo con la hora de Colombia', async () => {
    const { s, repo } = crear();
    await s.vista(USUARIO, con('agenda.myactions.read', 'agenda.allactions.read'), {});
    expect(repo.pendientes.mock.calls[0]).toEqual([
      expect.objectContaining({ asignadoA: 7 }),
      '2026-12-10 21:00:00',
      '2026-12-10 00:00:00',
      '2026-12-11 00:00:00',
      '2026-12-18 00:00:00',
    ]);
  });

  it('categoría, estado vencido, tercero, asignado y enlace al documento', async () => {
    const v = await crear().s.vista(USUARIO, con('agenda.myactions.read'), {});
    expect(v.eventos[0]).toMatchObject({
      categoria: 'reunion',
      tipo: 'Reunión',
      automatico: false,
      estado: 'por_hacer',
      vencido: true,
      tercero: { id: 2, nombre: 'ACME' },
      asignado: { id: 7, nombre: 'Ana N7' },
      elemento: { nombre: 'Factura de venta', ruta: '/v/facturas/55' },
    });
  });

  it('automáticos agrupados por día y categoría', async () => {
    const v = await crear().s.vista(USUARIO, con('agenda.myactions.read'), {});
    expect(v.automaticos).toEqual([
      { dia: '2026-12-09', categoria: 'ventas', nombre: 'Facturas de venta', cantidad: 5 },
      { dia: '2026-12-09', categoria: 'compras', nombre: 'Facturas de compra', cantidad: 4 },
    ]);
  });

  it('lista de automáticos de una categoría: solo sus códigos', async () => {
    const { s, repo } = crear();
    await s.automaticos(USUARIO, con('agenda.myactions.read'), { categoria: 'ventas' });
    expect(repo.eventos.mock.calls[0]?.[3]).toEqual({
      automaticos: true,
      codigos: ['AC_BILL_VALIDATE', 'AC_BILL_MODIFY'],
      idTercero: null,
    });
  });

  it('ficha con asignados, autor y nota', async () => {
    const f = await crear().s.ficha(USUARIO, con('agenda.myactions.read'), 1);
    expect(f).toMatchObject({
      nota: 'Llevar catálogo',
      asignados: [
        { id: 7, nombre: 'Ana N7' },
        { id: 9, nombre: 'Ana N9' },
      ],
      autor: 'Ana N7',
    });
  });

  it('estados y categorías de los códigos', () => {
    expect([-1, 0, 50, 100].map(estadoEvento)).toEqual([
      'no_aplica',
      'por_hacer',
      'en_curso',
      'hecho',
    ]);
    expect(categoriaAutomatico('AC_BILL_SUPPLIER_VALIDATE').clave).toBe('compras');
    expect(categoriaAutomatico('AC_PRODUCT_CREATE').clave).toBe('productos');
    expect(categoriaAutomatico('AC_XYZ').clave).toBe('sistema');
  });
});
