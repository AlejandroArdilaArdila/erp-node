import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FilaConciliacion } from './retenciones-recibidas.reglas.js';
import {
  correoValido,
  cuerpoSolicitud,
  pesos,
  RetencionesSolicitudesService,
} from './retenciones-solicitudes.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

const fila = (o: Partial<FilaConciliacion>): FilaConciliacion =>
  ({
    clave: '5|iva|0|2026-B1',
    idTercero: 5,
    tercero: 'Cliente <S.A.>',
    nit: '900',
    tipo: 'iva',
    idCiudad: 0,
    municipio: '',
    periodo: '2026-B1',
    periodoTexto: 'Bimestre 1 de 2026',
    registrado: '1000.10',
    ...o,
  }) as FilaConciliacion;

function crear(o: { constantes?: Record<string, string>; falla?: string } = {}) {
  const enviados: Array<{ to: string; html: string; from: unknown }> = [];
  const insertadas: Array<Record<string, unknown>> = [];
  const repositorio = {
    correosTerceros: vi.fn().mockResolvedValue(
      new Map([
        [5, { tercero: 'no-es-correo', contactos: ['', 'conta@cliente.co'] }],
        [6, { tercero: '', contactos: [] }],
      ]),
    ),
    usuarioCorreo: vi.fn().mockResolvedValue({ nombre: 'Ana', email: '' }),
    insertarSolicitud: vi.fn(async (s: Record<string, unknown>) => {
      insertadas.push(s);
    }),
  };
  const conciliacion = {
    conciliacion: vi.fn().mockResolvedValue([
      fila({}),
      fila({
        clave: '5|iva|0|2026-B2',
        periodo: '2026-B2',
        periodoTexto: 'Bimestre 2 de 2026',
        registrado: '0.90',
      }),
      fila({
        clave: '6|renta|0|2026',
        idTercero: 6,
        tercero: 'Banco',
        tipo: 'renta',
        registrado: '5',
      }),
      fila({ clave: '0|renta|0|2026', idTercero: 0 }),
    ]),
  };
  const valores: Record<string, string> = {
    MAIN_INFO_SOCIETE_NOM: 'Mi Empresa',
    MAIN_INFO_SIREN: '901',
    ...o.constantes,
  };
  const constantes = {
    valores: vi.fn(
      async (n: string[]) =>
        new Map(n.filter((k) => k in valores).map((k) => [k, valores[k] ?? ''])),
    ),
  };
  const correo = {
    remitente: vi.fn().mockResolvedValue('facturas@empresa.co'),
    enviar: vi.fn(async (m: { to: string; html: string; from: unknown }) => {
      if (m.to === o.falla) throw new Error('SMTP caído');
      enviados.push(m);
    }),
  };
  const s = new RetencionesSolicitudesService(
    repositorio as never,
    conciliacion as never,
    constantes as never,
    correo as never,
    { ahora: () => new Date(2026, 11, 7, 9, 30, 0) },
  );
  return { s, enviados, insertadas, correo };
}

const ENTRADA = {
  anio: 2026,
  agrupar: 'periodo',
  claves: ['5|iva|0|2026-B1', '5|iva|0|2026-B2', '6|renta|0|2026', '0|renta|0|2026'],
};

describe('utilidades de la solicitud', () => {
  it('pesos exactos y correo válido', () => {
    expect(pesos('1234567.5')).toBe('$ 1.234.567,50');
    expect(pesos('1000')).toBe('$ 1.000');
    expect(correoValido('a@b.co')).toBe(true);
    expect(correoValido('a@b')).toBe(false);
    expect(correoValido('a b@c.co')).toBe(false);
  });
  it('el mensaje se escapa y __DETALLE__ es la tabla', () => {
    const html = cuerpoSolicitud('Hola <b>\n__DETALLE__\nGracias', [fila({})]);
    expect(html).toContain('Hola &lt;b&gt;<br>');
    expect(html).toContain(
      '<td style="border:1px solid #c8ced6;padding:4px 8px">Retención de IVA</td>',
    );
    expect(html).toContain('$ 1.000,10');
  });
});

describe('RetencionesSolicitudesService', () => {
  it('vista previa por agente con el correo del contacto y totales exactos', async () => {
    const { s } = crear();
    const r = await s.vistaPrevia(actor, ENTRADA);
    expect(r.asunto).toBe('Solicitud de certificados de retención 2026 - Mi Empresa');
    expect(r.mensaje).toContain('(Mi Empresa, NIT 901)');
    expect(r.agentes).toEqual([
      expect.objectContaining({ idTercero: 6, email: '', emailValido: false, total: '5.00' }),
      expect.objectContaining({
        idTercero: 5,
        email: 'conta@cliente.co',
        emailValido: true,
        filas: 2,
        total: '1001.00',
        detalle: 'ReteIVA Bimestre 1 de 2026 · ReteIVA Bimestre 2 de 2026',
      }),
    ]);
  });

  it('enviar: un correo por agente, registro de cada uno y el que falla queda en error', async () => {
    const { s, enviados, insertadas } = crear();
    const r = await s.enviar(actor, {
      ...ENTRADA,
      correos: { '6': 'banco@banco.co' },
      asunto: 'Pedido',
    });
    expect(r).toEqual({ enviados: 2, errores: [] });
    expect(enviados.map((e) => e.to).sort()).toEqual(['banco@banco.co', 'conta@cliente.co']);
    expect(enviados[0]?.from).toEqual({ name: 'Mi Empresa', address: 'facturas@empresa.co' });
    expect(insertadas.find((i) => i.idTercero === 5)).toMatchObject({
      claves: '["5|iva|0|2026-B1","5|iva|0|2026-B2"]',
      total: '1001.00',
      estado: 'enviado',
      fecha: '2026-12-07 09:30:00',
    });

    const f = crear({ falla: 'conta@cliente.co' });
    const r2 = await f.s.enviar(actor, ENTRADA);
    expect(r2.enviados).toBe(0);
    expect(r2.errores).toEqual([
      'Banco: Sin correo válido',
      'Cliente <S.A.>: No se pudo enviar el correo',
    ]);
    expect(f.insertadas.map((i) => i.estado)).toEqual(['error', 'error']);
  });

  it('correos apagados, sin remitente o sin filas', async () => {
    await expect(
      crear({ constantes: { MAIN_DISABLE_ALL_MAILS: '1' } }).s.enviar(actor, ENTRADA),
    ).rejects.toMatchObject(error(/desactivado/));
    await expect(
      crear().s.enviar(actor, { ...ENTRADA, remitente: 'usuario' }),
    ).rejects.toMatchObject(error(/no tiene un correo/));
    await expect(crear().s.vistaPrevia(actor, { ...ENTRADA, claves: [] })).rejects.toMatchObject(
      error(/Elija las filas/),
    );
    await expect(
      crear().s.vistaPrevia(actor, { ...ENTRADA, claves: ['9|iva|0|2026-B1'] }),
    ).rejects.toMatchObject(error(/ya no están/));
  });
});
