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

function armar(opciones: { estado?: number; avanzados?: boolean; falla?: boolean } = {}) {
  const enviados: Array<Record<string, unknown>> = [];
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
                : '',
          ]),
        ),
      ),
    descifrar: (v: string) => v,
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
          firma: '',
        }),
      contactosCliente: () =>
        Promise.resolve([{ id: 5, nombre: 'Luis', apellido: 'Paz', correo: 'luis@x.co' }]),
      contactosPresupuesto: () => Promise.resolve([]),
      plantillas: () => Promise.resolve([]),
      comercial: () => Promise.resolve(null),
    } as never,
    { registrarEnvio } as never,
    constantes as never,
    {
      transporte: () => ({
        sendMail: (m: Record<string, unknown>) => {
          if (opciones.falla) return Promise.reject(new Error('smtp: clave inválida'));
          enviados.push(m);
          return Promise.resolve({});
        },
      }),
    } as never,
    { dolibarrUrlPublica: '', dolibarrInstanceKey: 'k', dolibarrDocumentsRoot: '' } as never,
  );
  return { servicio, enviados, registrarEnvio };
}
const actor = { id: 1, login: 'ana', nombre: 'Ana', admin: false, entity: 1 } as never;
const todo = () => true;
const entrada = {
  remitente: 'user',
  destinatarios: ['thirdparty', 5],
  asunto: 'Propuesta',
  mensaje: '<p>Hola</p>',
  adjuntar: false,
};

describe('PresupuestosDocumentoService.enviarCorreo', () => {
  it('envía al cliente y a su contacto y después registra el evento', async () => {
    const { servicio, enviados, registrarEnvio } = armar();
    const r = await servicio.enviarCorreo(actor, 7, entrada, todo);
    expect(r.para).toBe('Cliente  SA <cliente@x.co>,Luis Paz <luis@x.co>');
    expect(enviados[0]).toMatchObject({ from: 'Ana Gómez <ana@x.co>', subject: 'Propuesta' });
    expect(registrarEnvio).toHaveBeenCalledWith(
      actor,
      7,
      expect.objectContaining({
        etiqueta: 'Correo electrónico enviado por Ana Gómez a Cliente  SA...',
        correo: expect.objectContaining({ contactos: [5] }) as unknown,
      }),
    );
  });

  it('Corrige integros: rechaza un contacto que no es del cliente', async () => {
    const { servicio, enviados } = armar();
    await expect(
      servicio.enviarCorreo(actor, 7, { ...entrada, destinatarios: [99] }, todo),
    ).rejects.toMatchObject({ status: 400 });
    expect(enviados).toHaveLength(0);
  });

  it('si el correo falla no registra nada ni muestra el error interno', async () => {
    const { servicio, registrarEnvio } = armar({ falla: true });
    const e = await servicio.enviarCorreo(actor, 7, entrada, todo).catch((x: unknown) => x);
    expect(JSON.stringify((e as { response: unknown }).response)).not.toContain('smtp');
    expect(registrarEnvio).not.toHaveBeenCalled();
  });

  it('en borrador no se envía', async () => {
    const { servicio } = armar({ estado: 0 });
    await expect(servicio.enviarCorreo(actor, 7, entrada, todo)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('con permisos avanzados exige «enviar presupuestos»', async () => {
    const { servicio } = armar({ avanzados: true });
    await expect(servicio.enviarCorreo(actor, 7, entrada, () => false)).rejects.toMatchObject({
      status: 403,
    });
  });
});
