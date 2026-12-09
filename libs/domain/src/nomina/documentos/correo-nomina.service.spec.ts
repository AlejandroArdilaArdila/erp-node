import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';

vi.mock('node:dns/promises', () => ({
  resolveMx: (d: string) =>
    d === 'sinmx.co'
      ? Promise.reject(new Error('NXDOMAIN'))
      : Promise.resolve([{ exchange: 'mx', priority: 1 }]),
}));
const { CorreoNominaService } = await import('./correo-nomina.service.js');

const actor = { id: 1, entity: 1, login: 'ana' } as unknown as UsuarioAutenticado;
const nomina = {
  id: 6,
  ref: 'NOM-2026-2-II',
  estado: 2,
  inicio: '2026-02-16',
  fin: '2026-02-28',
  pago: '2026-02-28',
};

function crear(estado = 2) {
  const enviados: Array<Record<string, unknown>> = [];
  const historial: unknown[] = [];
  const repo = {
    nomina: () => Promise.resolve({ ...nomina, estado }),
    empleados: () =>
      Promise.resolve([
        {
          idFila: 10,
          idUsuario: 140,
          nombres: 'Ana',
          apellidos: 'Pérez',
          cedula: '123',
          correos: ['ana@empresa.co'],
        },
      ]),
    usuario: () =>
      Promise.resolve({ nombre: 'Luis', email: 'luis@empresa.co', alias: '', firma: '' }),
    perfilesEnvio: () => Promise.resolve([]),
    plantillas: () =>
      Promise.resolve([
        {
          id: 45,
          nombre: 'Desprendible',
          asunto: 'Pago __NOMINA_REF__',
          mensaje: 'Hola __EMPLEADO_NOMBRE__',
          propia: true,
        },
      ]),
  };
  const valores = new Map([
    ['MAIN_INFO_SOCIETE_NOM', 'Empresa'],
    ['MAIN_INFO_SOCIETE_MAIL', 'nomina@empresa.co'],
  ]);
  const s = new CorreoNominaService(
    repo as never,
    { desprendible: () => Promise.resolve({ contenido: Buffer.from('%PDF') }) } as never,
    {
      registrarHistorial: (_tx: unknown, d: unknown) => (historial.push(d), Promise.resolve(1)),
    } as never,
    { valores: () => Promise.resolve(valores) } as never,
    { enviar: (m: Record<string, unknown>) => (enviados.push(m), Promise.resolve()) } as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date('2026-03-01T10:00:00') },
  );
  return { s, enviados, historial };
}

describe('CorreoNominaService', () => {
  let c: ReturnType<typeof crear>;
  beforeEach(() => (c = crear()));

  it('motivo del correo: formato y dominio sin MX', async () => {
    expect(await c.s.motivoCorreoInvalido('no-es-correo')).toBe('Correo con formato inválido');
    expect(await c.s.motivoCorreoInvalido('x@sinmx.co')).toBe(
      'El dominio del correo no recibe correos',
    );
    expect(await c.s.motivoCorreoInvalido('x@empresa.co')).toBe('');
  });

  it('solo nóminas liquidadas', async () => {
    const r = await crear(1).s.datos(actor, 6);
    expect(r).toEqual({
      status: 0,
      msg: 'Solo se pueden enviar desprendibles de nóminas liquidadas.',
    });
  });

  it('datos: remitentes, plantilla predeterminada y empleados', async () => {
    const r = await c.s.datos(actor, 6);
    expect(r.status).toBe(1);
    if (r.status !== 1) return;
    expect(r.remitentes.map((x) => x.id)).toEqual(['user', 'company']);
    expect(r.plantilla).toBe(45);
    expect(r.empleados[0]).toMatchObject({ email: 'ana@empresa.co', emailValido: true });
  });

  it('envío directo: plantilla, variables, adjunto e historial', async () => {
    const r = await c.s.enviar(actor, 6, { fk_user: 140, directo: 1 });
    expect(r).toEqual({ status: 1, msg: 'Enviado', email: 'ana@empresa.co' });
    expect(c.enviados[0]).toMatchObject({
      to: 'ana@empresa.co',
      subject: 'Pago NOM-2026-2-II',
      html: 'Hola Ana Pérez',
    });
    expect((c.enviados[0].attachments as Array<{ filename: string }>)[0].filename).toBe(
      'Desprendible NOM-2026-2-II Ana Perez.pdf',
    );
    expect(c.historial).toHaveLength(1);
  });

  it('rechaza remitente inexistente y copia inválida', async () => {
    expect((await c.s.enviar(actor, 6, { fk_user: 140, fromtype: 'otro', subject: 'x' })).msg).toBe(
      'Elige quién envía el correo.',
    );
    expect(
      (
        await c.s.enviar(actor, 6, {
          fk_user: 140,
          fromtype: 'user',
          subject: 'x',
          sendtocc: 'mal',
        })
      ).msg,
    ).toBe('El correo "mal" no es válido.');
    expect(c.enviados).toHaveLength(0);
  });
});
