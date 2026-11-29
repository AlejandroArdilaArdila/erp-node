import { describe, expect, it, vi } from 'vitest';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { Reloj } from '@erp/shared';
import { AutorizacionPinService } from './autorizacion-pin.service.js';
import type { UsuariosRepositorio } from './usuarios.repositorio.js';

function crear(maximo: string | undefined, minutos = '5') {
  let ahora = new Date(2026, 10, 29, 10, 0, 0).getTime();
  const usuarios = {
    activoPorPin: vi.fn(async (pin: string) =>
      pin === '1234' ? { id: 3, nombre: 'Ana', apellido: 'Gómez' } : null,
    ),
  };
  const valores = new Map<string, string>([['INTEGROSPOS_PIN_MINUTOS_BLOQUEO', minutos]]);
  if (maximo !== undefined) valores.set('INTEGROSPOS_PIN_MAX_INTENTOS', maximo);
  const constantes = { valores: vi.fn(async () => valores) };
  const servicio = new AutorizacionPinService(
    usuarios as unknown as UsuariosRepositorio,
    constantes as unknown as ConstantesService,
    { ahora: () => new Date(ahora) } satisfies Reloj,
  );
  const avanzar = (min: number) => (ahora += min * 60_000);
  return { servicio, usuarios, avanzar };
}

const fallar = (s: AutorizacionPinService, cajero = 7) =>
  expect(s.autorizar({ pin: '0000' }, cajero)).rejects.toMatchObject({ status: 409 });

describe('AutorizacionPinService: límite de intentos (S10)', () => {
  it('por defecto 5 fallos bloquean al cajero; los demás cajeros siguen', async () => {
    const { servicio, usuarios } = crear(undefined);
    for (let i = 0; i < 5; i++) await fallar(servicio);
    usuarios.activoPorPin.mockClear();
    await expect(servicio.autorizar({ pin: '1234' }, 7)).rejects.toMatchObject({ status: 429 });
    expect(usuarios.activoPorPin).not.toHaveBeenCalled();
    await expect(servicio.autorizar({ pin: '1234' }, 8)).resolves.toMatchObject({ status: 0 });
  });

  it('un PIN válido reinicia la cuenta', async () => {
    const { servicio } = crear('2');
    await fallar(servicio);
    await servicio.autorizar({ pin: '1234' }, 7);
    await fallar(servicio);
    await expect(servicio.autorizar({ pin: '1234' }, 7)).resolves.toMatchObject({ status: 0 });
  });

  it('el bloqueo vence a los minutos configurados y la cuenta empieza de nuevo', async () => {
    const { servicio, avanzar } = crear('1', '3');
    await fallar(servicio);
    avanzar(2);
    await expect(servicio.autorizar({ pin: '1234' }, 7)).rejects.toMatchObject({
      status: 429,
      response: { message: 'Demasiados intentos de PIN fallidos. Intente de nuevo en 1 minuto.' },
    });
    avanzar(1);
    await expect(servicio.autorizar({ pin: '1234' }, 7)).resolves.toMatchObject({ status: 0 });
  });

  it('0 = sin límite; también cuentan los fallos con bandera', async () => {
    const sinLimite = crear('0');
    for (let i = 0; i < 20; i++) await fallar(sinLimite.servicio);
    await expect(sinLimite.servicio.autorizar({ pin: '1234' }, 7)).resolves.toMatchObject({
      status: 0,
    });

    const conBandera = crear('1');
    await expect(conBandera.servicio.autorizar({ pin: '0', bandera: 1 }, 7)).resolves.toEqual({
      message: 'Pin no encontrado',
      status: 1,
    });
    await expect(conBandera.servicio.autorizar({ pin: '1234' }, 7)).rejects.toMatchObject({
      status: 429,
    });
  });
});
