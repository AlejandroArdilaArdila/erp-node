import { ipAutorizada, normalizarIp, revisarReglaIp } from './ip.js';

describe('reglas de IP del control de acceso', () => {
  it('normaliza la IPv4 que Node entrega dentro de IPv6', () => {
    expect(normalizarIp('::ffff:190.25.10.4')).toBe('190.25.10.4');
    expect(normalizarIp(' ::1 ')).toBe('::1');
    expect(normalizarIp(null)).toBe('');
  });

  it('acepta IPv4, IPv6 y rangos, y los deja en su forma guardada', () => {
    expect(revisarReglaIp(' 10.0.0.5 ')).toMatchObject({ ok: true, regla: '10.0.0.5' });
    expect(revisarReglaIp('192.168.1.0 / 24')).toMatchObject({ ok: true, regla: '192.168.1.0/24' });
    expect(revisarReglaIp('2001:db8::/32')).toMatchObject({
      ok: true,
      regla: '2001:db8::/32',
      familia: 6,
    });
  });

  it('rechaza direcciones y máscaras inválidas (corrige el ERP clásico, que aceptaba /99)', () => {
    expect(revisarReglaIp('')).toMatchObject({ ok: false, error: 'Escriba la IP o el rango.' });
    expect(revisarReglaIp('300.1.1.1')).toMatchObject({
      ok: false,
      error: 'Dirección IP no válida.',
    });
    expect(revisarReglaIp('10.0.0.0/99')).toMatchObject({
      ok: false,
      error: expect.stringContaining('0 a 32') as string,
    });
    expect(revisarReglaIp('10.0.0.0/-1')).toMatchObject({ ok: false });
    expect(revisarReglaIp('10.0.0.0/8/2')).toMatchObject({ ok: false });
    expect(revisarReglaIp('2001:db8::/129')).toMatchObject({
      ok: false,
      error: expect.stringContaining('0 a 128') as string,
    });
  });

  it('autoriza por IP exacta o por rango, en IPv4 e IPv6', () => {
    const reglas = ['190.25.10.0/24', '10.0.0.5', '2001:db8::/32', 'basura'];
    expect(ipAutorizada('190.25.10.200', reglas)).toBe(true);
    expect(ipAutorizada('::ffff:190.25.10.7', reglas)).toBe(true);
    expect(ipAutorizada('190.25.11.1', reglas)).toBe(false);
    expect(ipAutorizada('10.0.0.5', reglas)).toBe(true);
    expect(ipAutorizada('10.0.0.6', reglas)).toBe(false);
    expect(ipAutorizada('2001:db8:1::9', reglas)).toBe(true);
    expect(ipAutorizada('2001:db9::1', reglas)).toBe(false);
    expect(ipAutorizada('no-es-ip', reglas)).toBe(false);
    expect(ipAutorizada('10.0.0.5', [])).toBe(false);
  });

  it('un rango escrito con una dirección de en medio cubre toda la red', () => {
    expect(ipAutorizada('192.168.1.250', ['192.168.1.37/24'])).toBe(true);
  });
});
