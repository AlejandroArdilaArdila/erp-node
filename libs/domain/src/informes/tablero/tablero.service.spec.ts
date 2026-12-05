import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TableroRepositorio } from './tablero.repositorio.js';
import {
  CLAVES_WIDGET,
  completarSerie,
  participacion,
  sumarTextos,
  TableroService,
  ticketPromedio,
  WIDGETS,
} from './tablero.service.js';

const AHORA = new Date(2026, 11, 15, 14, 30, 0);
const usuario = (admin = false) => ({ id: 9, login: 'u9', nombre: 'U', admin, entity: 1 });
const vacio = { cantidad: 0, total: '0.00', recientes: [] };

function crear(permisos: string[]) {
  const repo = {
    ventas: vi.fn(async () => ({ total: '1000.00', cantidad: 4 })),
    ventasHastaHora: vi.fn(async () => ({ total: '800.00', cantidad: 3 })),
    ventasPorMes: vi.fn(async () => [{ clave: '2026-12', total: '500.50', cantidad: 2 }]),
    ventasPorHora: vi.fn(async () => [{ clave: '09', total: '10.00', cantidad: 1 }]),
    ventasConsumidorFinal: vi.fn(async () => ({ total: '600.00', cantidad: 3 })),
    recaudoPorMedio: vi.fn(async () => []),
    cartera: vi.fn(async () => ({
      total: '0.00',
      cantidad: 0,
      vencido: '0.00',
      cantidadVencidas: 0,
    })),
    cuentasPorPagar: vi.fn(async () => ({
      total: '0.00',
      cantidad: 0,
      vencido: '0.00',
      cantidadVencidas: 0,
    })),
    ultimasFacturas: vi.fn(async () => []),
    facturasPendientes: vi.fn(async () => [
      { id: 1, ref: 'F1', vence: '2026-12-10', saldo: '5.00' },
      { id: 2, ref: 'F2', vence: '2026-12-20', saldo: '5.00' },
      { id: 3, ref: 'F3', vence: null, saldo: '5.00' },
    ]),
    clientesSobreCupo: vi.fn(async () => []),
    facturasProveedorPendientes: vi.fn(async () => []),
    comprasPorMes: vi.fn(async () => []),
    presupuestosAbiertos: vi.fn(async () => vacio),
    presupuestosVencidos: vi.fn(async () => 2),
    pedidosPorEntregar: vi.fn(async () => vacio),
    pedidosPorFacturar: vi.fn(async () => vacio),
    pedidosProveedorPorRecibir: vi.fn(async () => vacio),
    pedidosProveedorPorAprobar: vi.fn(async () => vacio),
    mejoresClientes: vi.fn(async (_rango: unknown, _limite: number) => [
      { id: 3, nombre: 'Cliente', total: '250.00', facturas: 1 },
    ]),
    tercerosCreados: vi.fn(async () => 1),
    ultimosTerceros: vi.fn(async () => []),
    productosMasVendidos: vi.fn(async () => []),
    productosBajoMinimo: vi.fn(async () => ({ cantidad: 0, productos: [] })),
    productosStockNegativo: vi.fn(async () => ({ cantidad: 0, productos: [] })),
    resumenMovimientos: vi.fn(async () => ({})),
    ultimosMovimientos: vi.fn(async () => []),
    cajasAbiertas: vi.fn(async () => [
      { id: 1, apertura: '2026-12-14 07:00:00' },
      { id: 2, apertura: '2026-12-15 07:00:00' },
    ]),
    cierres: vi.fn(async () => ({ cantidad: 0, total: '0.00' })),
    estadosDian: vi.fn(async () => [
      { estado: 1, cantidad: 7 },
      { estado: -1, cantidad: 2 },
    ]),
    documentosDianPendientes: vi.fn(async () => []),
    eventos: vi.fn(async (_id: number | null, _filtro: unknown, _limite: number) => []),
    cumpleanos: vi.fn(async () => []),
    ultimosIngresos: vi.fn(async () => []),
    usuariosConIngreso: vi.fn(async () => 0),
    eventosSistema: vi.fn(async () => []),
  };
  const sesiones = { perfil: vi.fn(async () => ({ usuario: {}, permisos })) };
  const guardadas = new Map<string, string>();
  const preferencias = {
    leer: vi.fn(
      async (u: { id: number }, clave: string) => guardadas.get(`${u.id}:${clave}`) ?? null,
    ),
    guardar: vi.fn(async (u: { id: number }, clave: string, valor: string) => {
      guardadas.set(`${u.id}:${clave}`, valor);
    }),
    borrar: vi.fn(async (u: { id: number }, clave: string) => {
      guardadas.delete(`${u.id}:${clave}`);
    }),
  };
  const servicio = new TableroService(
    repo as unknown as TableroRepositorio,
    sesiones as never,
    { ahora: () => AHORA },
    preferencias as never,
  );
  return { servicio, repo, sesiones, preferencias, guardadas };
}

describe('TableroService: catálogo y permisos', () => {
  it('el administrador ve todos los widgets sin consultar sus permisos', async () => {
    const { servicio, sesiones } = crear([]);
    const catalogo = await servicio.catalogo(usuario(true));
    expect(catalogo.map((w) => w.clave)).toEqual(CLAVES_WIDGET);
    expect(sesiones.perfil).not.toHaveBeenCalled();
  });

  it('un usuario ve solo los widgets de sus permisos (subpermiso cuenta para el módulo)', async () => {
    const { servicio } = crear(['stock.lire', 'integrospos.backend.read']);
    const claves = (await servicio.catalogo(usuario())).map((w) => w.clave);
    expect(claves).toEqual(['cajas-pos', 'stock']);
  });

  it('pedidos aparece con cualquiera de sus permisos', async () => {
    const { servicio } = crear(['fournisseur.commande.lire']);
    expect((await servicio.catalogo(usuario())).map((w) => w.clave)).toEqual(['pedidos']);
  });

  it('403 al pedir un widget sin permiso, sin tocar la base', async () => {
    const { servicio, repo } = crear(['stock.lire']);
    await expect(servicio.datos(usuario(), 'indicadores')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repo.ventas).not.toHaveBeenCalled();
  });

  it('404 con un widget que no existe; 400 con periodo inválido o en un widget sin periodo', async () => {
    const { servicio } = crear([]);
    await expect(servicio.datos(usuario(true), 'nada')).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      servicio.datos(usuario(true), 'productos-vendidos', 'siglo'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.datos(usuario(true), 'indicadores', 'mes')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('pedidos: cada sección es null sin su permiso y no se consulta', async () => {
    const { servicio, repo } = crear(['commande.lire']);
    const datos = (await servicio.datos(usuario(), 'pedidos')) as Record<string, unknown>;
    expect(datos.presupuestos).toBeNull();
    expect(datos.pedidosProveedorPorRecibir).toBeNull();
    expect(datos.pedidosPorEntregar).toEqual(vacio);
    expect(repo.presupuestosAbiertos).not.toHaveBeenCalled();
  });

  it('agenda: sin agenda.allactions.read solo los eventos propios', async () => {
    const propio = crear(['agenda.myactions.read']);
    await propio.servicio.datos(usuario(), 'agenda');
    expect(propio.repo.eventos.mock.calls[0][0]).toBe(9);
    const todos = crear(['agenda.allactions.read']);
    await todos.servicio.datos(usuario(), 'agenda');
    expect(todos.repo.eventos.mock.calls[0][0]).toBeNull();
  });
});

describe('TableroService: orden y ocultos del usuario', () => {
  it('guarda orden y ocultos (sin repetidos) y devuelve el catálogo ya aplicado', async () => {
    const { servicio, guardadas } = crear(['stock.lire', 'facture.lire']);
    const widgets = await servicio.guardarPreferencias(usuario(), {
      orden: ['stock', 'dian', 'stock'],
      ocultos: ['agenda', 'dian'],
    });
    expect(widgets.slice(0, 2).map((w) => [w.clave, w.oculto])).toEqual([
      ['stock', false],
      ['dian', true],
    ]);
    // Los demás permitidos siguen, en el orden por defecto y visibles.
    expect(widgets[2]).toMatchObject({ clave: 'indicadores', oculto: false });
    expect(JSON.parse(guardadas.get('9:ERP_WEB_TABLERO')!)).toEqual({
      v: 1,
      orden: ['stock', 'dian'],
      ocultos: ['agenda', 'dian'],
      contraidos: [],
      anchos: {},
      colores: {},
    });
    // El catálogo lo vuelve a leer igual.
    expect((await servicio.catalogo(usuario())).map((w) => w.clave)).toEqual(
      widgets.map((w) => w.clave),
    );
  });

  it('contraídos y ancho elegido: el catálogo los devuelve y lo demás sigue igual', async () => {
    const { servicio } = crear([]);
    const widgets = await servicio.guardarPreferencias(usuario(true), {
      orden: [],
      ocultos: [],
      contraidos: ['stock'],
      anchos: { dian: 3 },
    });
    const porClave = new Map(widgets.map((w) => [w.clave, w]));
    expect(porClave.get('stock')).toMatchObject({ contraido: true, ancho: 2 });
    expect(porClave.get('dian')).toMatchObject({ contraido: false, ancho: 3 });
    expect(porClave.get('agenda')).toMatchObject({ contraido: false, ancho: 1 });
  });

  it('color elegido de la paleta; 400 con un color fuera de ella', async () => {
    const { servicio } = crear([]);
    const widgets = await servicio.guardarPreferencias(usuario(true), {
      orden: [],
      ocultos: [],
      colores: { stock: 'violeta' },
    });
    expect(widgets.find((w) => w.clave === 'stock')?.color).toBe('violeta');
    expect(widgets.find((w) => w.clave === 'dian')?.color).toBeNull();
    await expect(
      servicio.guardarPreferencias(usuario(true), {
        orden: [],
        ocultos: [],
        colores: { stock: '#ff0000' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('400 con un ancho fuera de 1 a 3', async () => {
    const { servicio } = crear([]);
    await expect(
      servicio.guardarPreferencias(usuario(true), { orden: [], ocultos: [], anchos: { dian: 4 } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('400 con una clave que no existe o campos de más, sin guardar', async () => {
    const { servicio, preferencias } = crear([]);
    await expect(
      servicio.guardarPreferencias(usuario(true), { orden: ['nada'], ocultos: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.guardarPreferencias(usuario(true), { orden: [], ocultos: [], x: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(preferencias.guardar).not.toHaveBeenCalled();
  });

  it('restablecer borra lo guardado y vuelve al orden por defecto', async () => {
    const { servicio, guardadas } = crear([]);
    await servicio.guardarPreferencias(usuario(true), { orden: ['actividad'], ocultos: ['dian'] });
    const widgets = await servicio.restablecerPreferencias(usuario(true));
    expect(guardadas.size).toBe(0);
    expect(widgets.map((w) => w.clave)).toEqual(CLAVES_WIDGET);
    expect(widgets.every((w) => !w.oculto)).toBe(true);
  });
});

describe('TableroService: datos', () => {
  it('indicadores: hoy contra el mismo día de la semana pasada hasta la misma hora', async () => {
    const { servicio, repo } = crear([]);
    const datos = (await servicio.datos(usuario(true), 'indicadores')) as {
      hoy: { variacion: number };
      mes: { ticketPromedio: string };
    };
    expect(repo.ventasHastaHora).toHaveBeenCalledWith(
      { desde: '2026-12-08 00:00:00', hasta: '2026-12-09 00:00:00' },
      '2026-12-08 14:30:00',
    );
    expect(datos.hoy.variacion).toBe(25);
    expect(datos.mes.ticketPromedio).toBe('250.00');
  });

  it('ventas mensuales: 12 meses completos en cero donde no hubo ventas, con totales exactos', async () => {
    const { servicio } = crear([]);
    const datos = (await servicio.datos(usuario(true), 'ventas-mensuales')) as {
      meses: Array<{ clave: string; total: string }>;
      total: string;
    };
    expect(datos.meses).toHaveLength(12);
    expect(datos.meses[0]).toEqual({ clave: '2026-01', total: '0.00', cantidad: 0 });
    expect(datos.meses[11].total).toBe('500.50');
    expect(datos.total).toBe('500.50');
  });

  it('facturas de clientes: días de mora (0 si no vence o no tiene fecha)', async () => {
    const { servicio } = crear([]);
    const datos = (await servicio.datos(usuario(true), 'facturas-clientes')) as {
      pendientes: Array<{ diasVencida: number }>;
    };
    expect(datos.pendientes.map((f) => f.diasVencida)).toEqual([5, 0, 0]);
  });

  it('cajas: marca las abiertas desde un día anterior', async () => {
    const { servicio } = crear(['integrospos']);
    const datos = (await servicio.datos(usuario(), 'cajas-pos')) as {
      abiertas: Array<{ deDiaAnterior: boolean }>;
    };
    expect(datos.abiertas.map((c) => c.deDiaAnterior)).toEqual([true, false]);
  });

  it('DIAN: últimos 30 días contados por estado', async () => {
    const { servicio, repo } = crear([]);
    const datos = await servicio.datos(usuario(true), 'dian');
    expect(datos).toMatchObject({ aceptados: 7, rechazados: 0, sinEnviar: 2 });
    expect(repo.estadosDian).toHaveBeenCalledWith({
      desde: '2026-11-16 00:00:00',
      hasta: '2026-12-16 00:00:00',
    });
  });

  it('mejores clientes: periodo por defecto (mes) y consumidor final aparte con su participación', async () => {
    const { servicio, repo } = crear([]);
    const datos = (await servicio.datos(usuario(true), 'mejores-clientes')) as {
      periodo: string;
      clientes: Array<{ participacion: number }>;
      consumidorFinal: { participacion: number };
    };
    expect(datos.periodo).toBe('mes');
    expect(repo.mejoresClientes.mock.calls[0][0]).toEqual({
      desde: '2026-12-01 00:00:00',
      hasta: '2026-12-16 00:00:00',
    });
    expect(datos.clientes[0].participacion).toBe(25);
    expect(datos.consumidorFinal.participacion).toBe(60);
  });

  it('todas las claves del catálogo responden', async () => {
    const { servicio } = crear([]);
    for (const clave of CLAVES_WIDGET) {
      const periodo = 'periodo' in WIDGETS[clave] ? 'anio' : undefined;
      await expect(servicio.datos(usuario(true), clave, periodo)).resolves.toBeDefined();
    }
  });
});

describe('cálculos exactos', () => {
  it('sumarTextos suma centavos sin errores de coma flotante', () => {
    expect(sumarTextos(['0.10', '0.20'])).toBe('0.30');
    expect(sumarTextos(['11129326.00', '-47200.50'])).toBe('11082125.50');
    expect(sumarTextos(['-0.05', '0.01'])).toBe('-0.04');
    expect(sumarTextos([])).toBe('0.00');
  });

  it('ticketPromedio redondea a centavos (mitad hacia arriba)', () => {
    expect(ticketPromedio('11129326.00', 57)).toBe('195251.33');
    expect(ticketPromedio('10.00', 3)).toBe('3.33');
    expect(ticketPromedio('0.05', 2)).toBe('0.03');
    expect(ticketPromedio('100.00', 0)).toBe('0.00');
  });

  it('participacion y completarSerie', () => {
    expect(participacion('25.00', '100.00')).toBe(25);
    expect(participacion('5.00', '0.00')).toBe(0);
    expect(completarSerie(['01', '02'], [{ clave: '02', total: '3.00', cantidad: 1 }])).toEqual([
      { clave: '01', total: '0.00', cantidad: 0 },
      { clave: '02', total: '3.00', cantidad: 1 },
    ]);
  });
});
