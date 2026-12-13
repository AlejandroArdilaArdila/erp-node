import type { HttpException } from '@nestjs/common';
import type { DirectorioUsuariosService, UsuarioAutenticado } from '@erp/domain/auth';
import type { ConsultaIaService } from '../consulta-ia.service.js';
import type { FormatoPdfInformesService } from '../formato-pdf/formato-pdf.service.js';
import type { GeneradorInformesService } from '../generador-informes.service.js';
import { pdfReporteIa } from './reporte-ia-pdf.js';
import type { ReporteIaRepositorio, TipoReporteIa } from './reporte-ia.repositorio.js';
import { datosParaIa, leerAnalisis, leerGuardado, ReporteIaService } from './reporte-ia.service.js';

const usuario = (id: number, admin = false) => ({ id, admin }) as unknown as UsuarioAutenticado;
const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function preparar() {
  const tipos: TipoReporteIa[] = [
    {
      id: 1,
      nombre: 'Ejecutivo',
      descripcion: '',
      icono: 'fa-briefcase',
      color: '#1d4ed8',
      reglas: 'Enfócate en la rentabilidad.',
      porDefecto: true,
      idAutor: 20,
    },
    {
      id: 5,
      nombre: 'Mío',
      descripcion: '',
      icono: 'fa-brain',
      color: '#16a34a',
      reglas: 'Reglas',
      porDefecto: false,
      idAutor: 7,
    },
  ];
  const guardados = new Map<number, { idAutor: number; analisis: string; fecha: string }>();
  const repositorio = {
    tipos: vi.fn(async () => tipos),
    tipo: vi.fn(async (id: number) => tipos.find((t) => t.id === id) ?? null),
    guardarTipo: vi.fn(async (id: number | null) => id ?? 9),
    eliminarTipo: vi.fn(async () => undefined),
    historial: vi.fn(async () => []),
    guardar: vi.fn(async (d: { idAutor: number; analisis: string }) => {
      guardados.set(30, { ...d, fecha: '2026-12-11 10:00:00' });
      return 30;
    }),
    reporte: vi.fn(async (id: number) => {
      const g = guardados.get(id);
      return g
        ? {
            id,
            idConsulta: null,
            titulo: 'Ventas — 11/12/2026 10:00',
            tipoNombre: '',
            fecha: g.fecha,
            idAutor: g.idAutor,
            analisis: g.analisis,
          }
        : null;
    }),
    eliminar: vi.fn(async () => undefined),
  };
  const generador = {
    ejecutar: vi.fn(async () => ({
      sql: 'SELECT …',
      columnas: [
        { nombre: 'mes', formato: '', ancho: 0, tipo: 'string' },
        { nombre: 'total', formato: '', ancho: 0, tipo: 'decimal' },
      ],
      filas: [
        { mes: 'Enero', total: '1500.00' },
        { mes: 'Febrero', total: null },
      ],
      truncado: false,
      limite: 1000,
      ocultas: [],
    })),
  };
  const ia = {
    completar: vi.fn(async (_a: unknown, _s: string, _p: string) => ({
      texto:
        '```json\n{"analisis":[{"titulo":"Ventas","observacion":"Enero concentra todo.","recomendaciones":["Revisar febrero",""]}]}\n```',
      modelo: 'gpt-4o-mini',
      tokensEntrada: 120,
      tokensSalida: 40,
    })),
  };
  const formatoPdf = {
    empresa: vi.fn(async () => ({
      nombre: 'Mercaboy',
      nit: '900',
      direccion: '',
      correo: '',
      logo: null,
    })),
  };
  const usuarios = { nombresPorIds: vi.fn(async () => new Map()) };
  const s = new ReporteIaService(
    repositorio as unknown as ReporteIaRepositorio,
    generador as unknown as GeneradorInformesService,
    ia as unknown as ConsultaIaService,
    formatoPdf as unknown as FormatoPdfInformesService,
    usuarios as unknown as DirectorioUsuariosService,
  );
  return { s, repositorio, generador, ia };
}

async function falla(p: Promise<unknown>): Promise<{ status: number; error: string }> {
  try {
    await p;
  } catch (e) {
    const h = e as HttpException;
    return { status: h.getStatus(), error: (h.getResponse() as { error: string }).error };
  }
  throw new Error('no falló');
}

describe('ReporteIaService', () => {
  it('genera: ejecuta la consulta en el servidor, manda las reglas del tipo y lee el JSON', async () => {
    const { s, generador, ia } = preparar();
    const r = await s.generar(usuario(7), {
      payload: { tipoConsulta: 'sql' },
      id: 4,
      entradas: { 0: '3' },
      tipoId: 1,
      titulo: 'Ventas',
    });
    expect(generador.ejecutar).toHaveBeenCalledWith(usuario(7), {
      payload: { tipoConsulta: 'sql' },
      id: 4,
      entradas: { 0: '3' },
      limite: 1000,
    });
    const pedido = ia.completar.mock.calls[0]?.[2] ?? '';
    expect(pedido).toContain('Enfócate en la rentabilidad.');
    expect(pedido).toContain('["Enero","1500.00"]');
    expect(r).toMatchObject({
      tipoNombre: 'Ejecutivo',
      filasTotal: 2,
      filasAnalizadas: 2,
      observacion: 'Enero concentra todo.',
      recomendaciones: ['Revisar febrero'],
      modelo: 'gpt-4o-mini',
    });
  });

  it('sin filas o con respuesta inválida de la IA, no hay reporte', async () => {
    const { s, generador, ia } = preparar();
    generador.ejecutar.mockResolvedValueOnce({
      sql: '',
      columnas: [],
      filas: [],
      truncado: false,
      limite: 1000,
      ocultas: [],
    });
    expect((await falla(s.generar(usuario(7), {}))).error).toContain('no devolvió filas');
    ia.completar.mockResolvedValueOnce({
      texto: 'Lo siento',
      modelo: 'x',
      tokensEntrada: 0,
      tokensSalida: 0,
    });
    expect((await falla(s.generar(usuario(7), {}))).status).toBe(502);
    expect((await falla(s.generar(usuario(7), { tipoId: 99 }))).status).toBe(404);
  });

  it('tipos: los por defecto solo los cambia un administrador y nunca se borran', async () => {
    const { s, repositorio } = preparar();
    expect(
      (await falla(s.guardarTipo(usuario(7), 1, { nombre: 'X', reglas: 'Y' }, true))).status,
    ).toBe(403);
    expect(await s.guardarTipo(usuario(1, true), 1, { nombre: 'X', reglas: 'Y' }, false)).toEqual({
      id: 1,
    });
    expect((await falla(s.eliminarTipo(usuario(1, true), 1, true))).error).toContain(
      'no se pueden borrar',
    );
    expect((await falla(s.eliminarTipo(usuario(8), 5, false))).status).toBe(403);
    await s.eliminarTipo(usuario(7), 5, false);
    expect(repositorio.eliminarTipo).toHaveBeenCalledWith(5);
    expect(
      (await falla(s.guardarTipo(usuario(7), null, { nombre: ' ', reglas: 'Y' }, false))).error,
    ).toBe('El nombre y las reglas son obligatorios.');
  });

  it('PDF: lo guarda en el historial con el formato de Dolibarr y lo vuelve a imprimir', async () => {
    const { s, repositorio } = preparar();
    const r = await s.pdf(usuario(7), {
      idConsulta: 4,
      titulo: 'Ventas',
      tipoNombre: 'Ejecutivo',
      modelo: 'gpt-4o-mini',
      analisis: [{ titulo: 'Ventas', observacion: 'Obs', recomendaciones: ['Uno', 'Dos'] }],
      graficas: [{ titulo: 'G1', imagen: `data:image/png;base64,${PNG_1x1.toString('base64')}` }],
    });
    expect(r.contenido.subarray(0, 4).toString()).toBe('%PDF');
    expect(r.id).toBe(30);
    const guardado = repositorio.guardar.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(guardado['idConsulta']).toBe(4);
    expect(JSON.parse(guardado['analisis'] as string)).toEqual({
      titulo: 'Ventas',
      tipo_nombre: 'Ejecutivo',
      modelo: 'gpt-4o-mini',
      analisis: [{ titulo: 'Ventas', observacion: 'Obs', recomendaciones: ['Uno', 'Dos'] }],
    });
    const otra = await s.pdfGuardado(30);
    expect(otra.contenido.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('borrar un reporte: su autor o un administrador', async () => {
    const { s, repositorio } = preparar();
    await s.guardar(usuario(7), {
      titulo: 'V',
      analisis: [{ titulo: '', observacion: 'o', recomendaciones: [] }],
    });
    expect((await falla(s.eliminar(usuario(8), 30))).status).toBe(403);
    await s.eliminar(usuario(1, true), 30);
    expect(repositorio.eliminar).toHaveBeenCalledWith(30);
  });
});

describe('ayudas del Reporte IA', () => {
  it('datosParaIa corta por caracteres sin partir filas', () => {
    const filas = Array.from({ length: 100 }, (_, i) => ({ a: `fila ${i}` }));
    const d = datosParaIa(['a'], filas, 100);
    expect(d.filas).toBeGreaterThan(0);
    expect(d.filas).toBeLessThan(100);
    expect(() => JSON.parse(d.texto) as unknown).not.toThrow();
  });

  it('leerAnalisis acepta texto alrededor del JSON', () => {
    expect(
      leerAnalisis('Aquí va:\n{"analisis":[{"observacion":"o","recomendaciones":["r"]}]}')
        ?.recomendaciones,
    ).toEqual(['r']);
    expect(leerAnalisis('nada')).toBeNull();
  });

  it('leerGuardado lee el analisis_json de Dolibarr', () => {
    expect(
      leerGuardado(
        { titulo: '', tipo_nombre: 'T', analisis: [{ titulo: 'a', observacion: 'o' }] },
        'Fila',
      ),
    ).toEqual({
      titulo: 'Fila',
      tipoNombre: 'T',
      modelo: '',
      analisis: [{ titulo: 'a', observacion: 'o', recomendaciones: [] }],
    });
  });

  it('el PDF con muchas recomendaciones y gráficas pasa de página', async () => {
    const pdf = await pdfReporteIa(
      {
        titulo: 'Ventas',
        tipoNombre: '',
        modelo: '',
        analisis: [
          {
            titulo: 'Ventas',
            observacion: 'Texto largo. '.repeat(200),
            recomendaciones: Array.from({ length: 10 }, (_, i) => `Recomendación ${i}`),
          },
        ],
      },
      { nombre: 'Mercaboy', nit: '900', logo: null },
      Array.from({ length: 6 }, (_, i) => ({ titulo: `G${i}`, png: PNG_1x1 })),
      new Date(2026, 11, 11, 10, 0),
    );
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});
