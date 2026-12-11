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

function crear(estado = 2, conCuenta = true) {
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
    {
      encolar: (m: Record<string, unknown>) => (
        enviados.push(m),
        Promise.resolve({ id: 1, remitente: 'nomina@empresa.co', mensaje: 'En cola' })
      ),
    } as never,
    {
      cuentaPara: () =>
        Promise.resolve(
          conCuenta ? { remitente: 'nomina@empresa.co', nombreRemitente: 'Nómina' } : null,
        ),
    } as never,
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

  it('datos: la cuenta de nómina como remitente, plantilla predeterminada y empleados', async () => {
    const r = await c.s.datos(actor, 6);
    expect(r.status).toBe(1);
    if (r.status !== 1) return;
    expect(r.remitentes).toEqual([{ id: 'cuenta', texto: 'Nómina <nomina@empresa.co>' }]);
    expect(r.plantilla).toBe(45);
    expect(r.empleados[0]).toMatchObject({ email: 'ana@empresa.co', emailValido: true });
  });

  it('envío directo: a la cola con plantilla, variables, adjunto, lote e historial', async () => {
    const r = await c.s.enviar(actor, 6, { fk_user: 140, directo: 1 });
    expect(r).toEqual({ status: 1, msg: 'En cola', email: 'ana@empresa.co' });
    expect(c.enviados[0]).toMatchObject({
      tipo: 'nomina',
      para: ['ana@empresa.co'],
      cc: [],
      asunto: 'Pago NOM-2026-2-II',
      // La plantilla en texto plano pasa a HTML.
      html: '<p>Hola Ana Pérez</p>',
      lote: 'desprendibles-6',
    });
    expect((c.enviados[0].adjuntos as Array<{ nombre: string }>)[0].nombre).toBe(
      'Desprendible NOM-2026-2-II Ana Perez.pdf',
    );
    expect(c.historial).toHaveLength(1);
  });

  it('sin cuenta de correo para nómina no encola ni registra', async () => {
    const t = crear(2, false);
    const r = await t.s.enviar(actor, 6, { fk_user: 140, directo: 1 });
    expect(r).toMatchObject({ status: 0, msg: expect.stringContaining('Administración › Correo') });
    expect(t.enviados).toHaveLength(0);
    expect(t.historial).toHaveLength(0);
  });

  it('rechaza una copia inválida', async () => {
    expect(
      (
        await c.s.enviar(actor, 6, {
          fk_user: 140,
          fromtype: 'cuenta',
          subject: 'x',
          sendtocc: 'mal',
        })
      ).msg,
    ).toBe('El correo "mal" no es válido.');
    expect(c.enviados).toHaveLength(0);
  });
});
