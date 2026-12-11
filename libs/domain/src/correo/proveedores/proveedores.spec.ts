import { generateKeyPairSync } from 'node:crypto';
import { ProveedoresCorreo } from './proveedores.js';

const MENSAJE = {
  de: { correo: 'facturacion@empresa.com', nombre: 'Empresa' },
  para: ['cliente@correo.com'],
  cco: ['archivo@empresa.com'],
  asunto: 'Factura FE-1',
  html: '<p>Hola</p>',
  adjuntos: [{ nombre: 'FE-1.pdf', contenido: Buffer.from('%PDF-1.4'), tipo: 'application/pdf' }],
};

function crear(respuestas: Array<{ status: number; texto: string }>) {
  const llamadas: Array<{
    url: string;
    init: { method: string; headers: Record<string, string>; body: string | Buffer };
  }> = [];
  const http = {
    enviar: vi.fn().mockImplementation((url: string, init: (typeof llamadas)[number]['init']) => {
      llamadas.push({ url, init });
      return Promise.resolve(respuestas.shift() ?? { status: 500, texto: '' });
    }),
  };
  return { p: new ProveedoresCorreo(http), llamadas, http };
}

describe('Microsoft 365 (Graph)', () => {
  const graph = {
    proveedor: 'graph' as const,
    tenant: 'empresa.onmicrosoft.com',
    clienteId: 'id-app',
    secreto: 'Valor-S3creto-123',
  };

  it('pide el token de aplicación y envía el MIME en base64 con las copias ocultas', async () => {
    const { p, llamadas } = crear([
      { status: 200, texto: JSON.stringify({ access_token: 'tok', expires_in: 3600 }) },
      { status: 202, texto: '' },
      { status: 202, texto: '' },
    ]);
    await p.enviar(graph, MENSAJE);
    expect(llamadas[0]?.url).toBe(
      'https://login.microsoftonline.com/empresa.onmicrosoft.com/oauth2/v2.0/token',
    );
    expect(String(llamadas[0]?.init.body)).toContain('grant_type=client_credentials');
    expect(llamadas[1]?.url).toBe(
      'https://graph.microsoft.com/v1.0/users/facturacion%40empresa.com/sendMail',
    );
    expect(llamadas[1]?.init.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'Content-Type': 'text/plain',
    });
    const mime = Buffer.from(String(llamadas[1]?.init.body), 'base64').toString();
    expect(mime).toContain('Bcc: archivo@empresa.com');
    expect(mime).toContain('FE-1.pdf');
    // El token se reutiliza.
    await p.enviar(graph, MENSAJE);
    expect(llamadas).toHaveLength(3);
  });

  it('sin el permiso Mail.Send lo explica; un 503 se puede reintentar', async () => {
    const { p } = crear([
      { status: 200, texto: JSON.stringify({ access_token: 'tok', expires_in: 3600 }) },
      {
        status: 403,
        texto: JSON.stringify({
          error: { code: 'ErrorAccessDenied', message: 'Access is denied.' },
        }),
      },
      { status: 503, texto: '' },
    ]);
    await expect(p.enviar(graph, MENSAJE)).rejects.toMatchObject({
      message: expect.stringContaining('Mail.Send') as string,
      temporal: false,
    });
    await expect(p.enviar(graph, MENSAJE)).rejects.toMatchObject({ temporal: true });
  });

  it('el error de autorización no muestra el secreto', async () => {
    const { p } = crear([
      {
        status: 401,
        texto: JSON.stringify({
          error: 'invalid_client',
          error_description: 'AADSTS7000215: Invalid client secret provided.\nTrace ID: x',
        }),
      },
    ]);
    const err = (await p.enviar(graph, MENSAJE).catch((x: unknown) => x)) as Error;
    expect(err.message).toContain('AADSTS7000215');
    expect(err.message).not.toContain('Valor-S3creto-123');
    expect(err.message).not.toContain('Trace ID');
  });
});

describe('Google Workspace (Gmail API)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const google = {
    proveedor: 'google' as const,
    cuentaServicio: 'erp@proyecto.iam.gserviceaccount.com',
    llavePrivada: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };

  it('firma el JWT a nombre del remitente y sube el mensaje en rfc822', async () => {
    const { p, llamadas } = crear([
      { status: 200, texto: JSON.stringify({ access_token: 'g-tok', expires_in: 3600 }) },
      { status: 200, texto: JSON.stringify({ id: '18c0ffee' }) },
    ]);
    expect(await p.enviar(google, MENSAJE)).toEqual({ idMensaje: '18c0ffee' });
    const assertion = new URLSearchParams(String(llamadas[0]?.init.body)).get('assertion') ?? '';
    const [cab, datos, firma] = assertion.split('.');
    const reclamo = JSON.parse(Buffer.from(datos ?? '', 'base64url').toString()) as Record<
      string,
      unknown
    >;
    expect(reclamo).toMatchObject({
      iss: 'erp@proyecto.iam.gserviceaccount.com',
      sub: 'facturacion@empresa.com',
      scope: 'https://www.googleapis.com/auth/gmail.send',
    });
    const { createVerify } = await import('node:crypto');
    expect(
      createVerify('RSA-SHA256')
        .update(`${cab}.${datos}`)
        .verify(publicKey, Buffer.from(firma ?? '', 'base64url')),
    ).toBe(true);
    expect(llamadas[1]?.url).toContain('/upload/gmail/v1/users/me/messages/send?uploadType=media');
    expect(llamadas[1]?.init.headers['Content-Type']).toBe('message/rfc822');
    expect(String(llamadas[1]?.init.body)).toContain('Bcc: archivo@empresa.com');
  });

  it('sin delegación de dominio dice qué autorizar', async () => {
    const { p } = crear([
      {
        status: 401,
        texto: JSON.stringify({
          error: 'unauthorized_client',
          error_description: 'Client is unauthorized',
        }),
      },
    ]);
    await expect(p.enviar(google, MENSAJE)).rejects.toThrow('delegación de todo el dominio');
  });

  it('una llave privada dañada se rechaza sin llamar a Google', async () => {
    const { p, http } = crear([]);
    await expect(p.enviar({ ...google, llavePrivada: 'no es una llave' }, MENSAJE)).rejects.toThrow(
      'llave privada',
    );
    expect(http.enviar).not.toHaveBeenCalled();
  });
});
