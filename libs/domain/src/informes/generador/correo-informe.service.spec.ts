import { type HttpException } from '@nestjs/common';
import type { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { asuntoLimpio, CorreoInformeService, cuerpoHtml } from './correo-informe.service.js';
import type { FormatoPdfInformesService } from './formato-pdf/formato-pdf.service.js';

function preparar(remitente = 'ventas@mercaboy.co') {
  const correo = {
    remitente: vi.fn(async () => remitente),
    enviar: vi.fn(async () => undefined),
  };
  const constantes = {
    valores: vi.fn(async () => new Map([['MAIN_INFO_SOCIETE_NOM', 'Mercaboy "SAS"']])),
  };
  const formatoPdf = {
    variablesInforme: vi.fn(async (v: Record<string, string>) => ({
      ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^\$_/, ''), x])),
      empresa_nombre: 'Mercaboy',
    })),
    pdf: vi.fn(async () => ({ contenido: Buffer.from('%PDF'), nombre: 'informe.pdf' })),
  };
  const s = new CorreoInformeService(
    correo as unknown as CorreoDolibarrService,
    constantes as unknown as ConstantesService,
    formatoPdf as unknown as FormatoPdfInformesService,
  );
  return { s, correo, formatoPdf };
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

describe('CorreoInformeService', () => {
  it('vista previa: sustituye las variables (las del PDF y las de la empresa) sin enviar', async () => {
    const { s, correo } = preparar();
    const r = await s.enviar({
      asunto: 'Informe $_empresa_nombre',
      cuerpo: 'Total: $_total_valor\n$_desconocida',
      vistaPrevia: true,
      pdf: { variables: { total_valor: '1.500' } },
    });
    expect(r).toEqual({ asunto: 'Informe Mercaboy', cuerpo: 'Total: 1.500\n$_desconocida' });
    expect(correo.enviar).not.toHaveBeenCalled();
  });

  it('exige asunto, destinatarios y correos válidos', async () => {
    const { s } = preparar();
    expect((await falla(s.enviar({ asunto: ' <b></b> ', destinatarios: ['a@b.co'] }))).error).toBe(
      'El asunto es obligatorio.',
    );
    expect((await falla(s.enviar({ asunto: 'X' }))).error).toBe(
      'Agregue al menos un destinatario.',
    );
    expect((await falla(s.enviar({ asunto: 'X', destinatarios: ['malo'] }))).error).toBe(
      'Correo inválido: malo',
    );
    expect(
      (await falla(s.enviar({ asunto: 'X', destinatarios: ['a@b.co'], cc: 'c@d.co, x' }))).error,
    ).toBe('Correo CC inválido: x');
    expect(
      (
        await falla(
          s.enviar({
            asunto: 'X',
            destinatarios: Array.from({ length: 51 }, (_, i) => `u${i}@b.co`),
          }),
        )
      ).error,
    ).toBe('Máximo 50 destinatarios por envío.');
  });

  it('envía con el nombre de la empresa, CC, cuerpo escapado y el PDF adjunto', async () => {
    const { s, correo, formatoPdf } = preparar();
    const pdf = { titulo: 'Ventas', variables: {} };
    const r = await s.enviar({
      asunto: 'Ventas\r\nBcc: otro@x.co',
      cuerpo: '<script>x</script>\nHola',
      destinatarios: ['a@b.co', 'a@b.co ', 'c@d.co'],
      cc: 'e@f.co; g@h.co',
      pdf,
    });
    expect(r).toEqual({ ok: true, enviados: 4, adjuntoPdf: true });
    expect(formatoPdf.pdf).toHaveBeenCalledWith(pdf);
    const m = (correo.enviar.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(m.from).toEqual({ name: 'Mercaboy SAS', address: 'ventas@mercaboy.co' });
    expect(m.to).toEqual(['a@b.co', 'c@d.co']);
    expect(m.cc).toEqual(['e@f.co', 'g@h.co']);
    expect(m.subject).toBe('Ventas Bcc: otro@x.co');
    expect(m.html).toContain('&lt;script&gt;x&lt;/script&gt;<br>Hola');
    expect((m.attachments as Array<{ filename: string }>)[0]?.filename).toBe('informe.pdf');
  });

  it('sin PDF no adjunta nada', async () => {
    const { s, correo, formatoPdf } = preparar();
    await s.enviar({ asunto: 'X', destinatarios: ['a@b.co'] });
    expect(formatoPdf.pdf).not.toHaveBeenCalled();
    expect(correo.enviar.mock.calls[0]).toBeDefined();
    expect('attachments' in ((correo.enviar.mock.calls[0] as unknown[])[0] as object)).toBe(false);
  });

  it('sin remitente configurado responde 503 y un fallo del SMTP, 502 sin detalles', async () => {
    expect(
      (await falla(preparar('').s.enviar({ asunto: 'X', destinatarios: ['a@b.co'] }))).status,
    ).toBe(503);
    const { s, correo } = preparar();
    correo.enviar.mockRejectedValueOnce(new Error('smtp.secreto:587 auth usuario'));
    const f = await falla(s.enviar({ asunto: 'X', destinatarios: ['a@b.co'] }));
    expect(f.status).toBe(502);
    expect(f.error).not.toContain('smtp');
  });

  it('asuntoLimpio y cuerpoHtml', () => {
    expect(asuntoLimpio(' <i>Hola</i>\n mundo ')).toBe('Hola  mundo');
    expect(cuerpoHtml('a & "b"')).toContain('a &amp; &quot;b&quot;');
  });
});
