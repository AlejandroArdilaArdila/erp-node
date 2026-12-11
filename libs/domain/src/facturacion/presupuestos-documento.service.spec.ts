import { describe, expect, it, vi } from 'vitest';
import { PresupuestosDocumentoService } from './presupuestos-documento.service.js';

const dic = { id: 0, codigo: null, etiqueta: null };
const presupuesto = (estado: number) => ({
  id: 7,
  ref: 'PR2612-0007',
  refCliente: null,
  estado,
  fecha: '2026-12-07',
  finValidez: null,
  entrega: null,
  fechaCreacion: '2026-12-07 10:00:00',
  totalSinIva: '1000',
  totalIva: '190',
  total: '1190',
  moneda: 'COP',
  notaPublica: null,
  idAutor: 1,
  condicion: { ...dic, documento: null },
  modo: dic,
  disponibilidad: dic,
  origen: dic,
  envio: dic,
  proyecto: '',
  cuenta: null,
  cliente: { id: 3, nombre: 'Cliente, SA', alias: null, nit: '9', correo: 'cliente@x.co' },
  lineas: [],
});

function armar(
  opciones: { estado?: number; avanzados?: boolean; externos?: number[]; falla?: boolean } = {},
) {
  const registrarEnvio = vi.fn(() => Promise.resolve());
  const constantes = {
    valores: (claves: string[]) =>
      Promise.resolve(
        new Map(
          claves.map((k) => [
            k,
            k === 'MAIN_USE_ADVANCED_PERMS'
              ? opciones.avanzados
                ? '1'
                : '0'
              : k === 'MAIN_INFO_SOCIETE_NOM'
                ? 'Empresa'
                : k === 'MAIN_MAIL_AUTOCOPY_PROPOSAL_TO'
                  ? 'archivo@x.co'
                  : '',
          ]),
        ),
      ),
    descifrar: (v: string) => v,
  };
  const envio = {
    preparar: vi.fn((_a: unknown, doc: unknown) => Promise.resolve(doc)),
    enviar: vi.fn(
      async (_a: unknown, _d: unknown, _e: unknown, archivos: (c: string) => Promise<unknown>) => {
        if (opciones.falla) throw new Error('No se pudo generar el PDF.');
        await archivos('pdf');
        return { id: 4, remitente: 'Ventas <ventas@x.co>', mensaje: 'En cola' };
      },
    ),
  };
  const servicio = new PresupuestosDocumentoService(
    { ficha: () => Promise.resolve({}) } as never,
    {
      presupuesto: () => Promise.resolve(presupuesto(opciones.estado ?? 1)),
      usuario: () =>
        Promise.resolve({
          id: 1,
          nombre: 'Ana',
          apellido: 'Gómez',
          correo: 'ana@x.co',
          celular: '',
          telefono: '',
          firma: 'Ana Gómez\nVentas',
        }),
      contactosCliente: () =>
        Promise.resolve([{ id: 5, nombre: 'Luis', apellido: 'Paz', correo: 'luis@x.co' }]),
      contactosPresupuesto: () => Promise.resolve(opciones.externos ?? []),
      comercial: () => Promise.resolve(null),
    } as never,
    { registrarEnvio } as never,
    constantes as never,
    envio as never,
    { dolibarrUrlPublica: '', dolibarrInstanceKey: 'k', dolibarrDocumentsRoot: '' } as never,
  );
  vi.spyOn(servicio, 'pdf').mockResolvedValue({
    nombre: 'PR2612-0007.pdf',
    contenido: Buffer.from('%PDF'),
  });
  return { servicio, envio, registrarEnvio };
}
const actor = { id: 1, login: 'ana', nombre: 'Ana', admin: false, entity: 1 } as never;
const todo = () => true;

describe('PresupuestosDocumentoService: correo por la cola', () => {
  it('propone el cliente, las variables del ERP clásico y el PDF', async () => {
    const { servicio, envio } = armar();
    await servicio.prepararCorreo(actor, 7, todo, 12);
    const [, doc, plantilla] = envio.preparar.mock.calls[0] as unknown as [
      unknown,
      { para: string[]; valores: Record<string, string>; adjuntos: unknown },
      number,
    ];
    expect(plantilla).toBe(12);
    expect(doc.para).toEqual(['cliente@x.co']);
    expect(doc.valores).toMatchObject({
      REF: 'PR2612-0007',
      TERCERO: 'Cliente, SA',
      TERCERO_NIT: '9',
      FECHA: '07/12/2026',
      TOTAL: '$ 1.190',
      EMPRESA: 'Empresa',
      // Sin URL pública no hay enlace de firma: la variable queda vacía.
      ONLINE_SIGN_BUTTON: '',
      // La firma en texto plano pasa a HTML.
      USER_SIGNATURE: '<p>Ana Gómez<br>Ventas</p>',
    });
    expect(doc.valores).toHaveProperty('PROPAL_LINES_TABLE');
    expect(doc.adjuntos).toEqual([{ clave: 'pdf', nombre: 'PR2612-0007.pdf', marcado: true }]);
  });

  it('con contactos externos en el presupuesto, ellos son los destinatarios', async () => {
    const { servicio, envio } = armar({ externos: [5] });
    await servicio.prepararCorreo(actor, 7, todo, null);
    expect((envio.preparar.mock.calls[0][1] as { para: string[] }).para).toEqual(['luis@x.co']);
  });

  it('encola con la copia oculta automática y registra el evento con el contacto', async () => {
    const { servicio, envio, registrarEnvio } = armar();
    const r = await servicio.enviarCorreo(
      actor,
      7,
      {
        para: ['cliente@x.co', 'luis@x.co'],
        asunto: 'Propuesta',
        html: '<p>Hola</p>',
        adjuntos: ['pdf'],
      },
      todo,
    );
    expect(r).toEqual({ id: 4, remitente: 'Ventas <ventas@x.co>', mensaje: 'En cola' });
    expect(envio.enviar.mock.calls[0][2]).toMatchObject({ cco: ['archivo@x.co'] });
    expect(registrarEnvio).toHaveBeenCalledWith(
      actor,
      7,
      expect.objectContaining({
        etiqueta: 'Correo electrónico enviado por Ventas a cliente@x.co...',
        idTercero: 3,
        correo: expect.objectContaining({
          de: 'Ventas <ventas@x.co>',
          copiaOculta: 'archivo@x.co',
          contactos: [5],
        }) as unknown,
      }),
    );
    expect(
      (registrarEnvio.mock.calls[0] as unknown as [unknown, unknown, { nota: string }])[2].nota,
    ).toContain('Archivos y documentos adjuntos: PR2612-0007.pdf');
  });

  it('si no se pudo encolar no registra el evento', async () => {
    const { servicio, registrarEnvio } = armar({ falla: true });
    await expect(
      servicio.enviarCorreo(
        actor,
        7,
        { para: ['a@x.co'], html: '<p>x</p>', adjuntos: ['pdf'] },
        todo,
      ),
    ).rejects.toThrow();
    expect(registrarEnvio).not.toHaveBeenCalled();
  });

  it('en borrador no se envía', async () => {
    const { servicio } = armar({ estado: 0 });
    await expect(servicio.prepararCorreo(actor, 7, todo, null)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('con permisos avanzados exige «enviar presupuestos»', async () => {
    const { servicio } = armar({ avanzados: true });
    await expect(servicio.enviarCorreo(actor, 7, {}, () => false)).rejects.toMatchObject({
      status: 403,
    });
  });
});
