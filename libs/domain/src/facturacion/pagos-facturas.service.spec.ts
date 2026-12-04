import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  armarConsecutivo,
  dineroAuditoria,
  ordenarComoIntegros,
  PagosFacturasService,
  repartirAbono,
  trimPhp,
} from './pagos-facturas.service.js';
import type { LineaAsiento } from './pagos-facturas.repositorio.js';

const actor = { id: 1, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

describe('funciones del pago', () => {
  it('dinero como la auditoría de integros', () => {
    expect(dineroAuditoria('10450')).toBe('$ 10.450');
    expect(dineroAuditoria('1234567.5')).toBe('$ 1.234.567,50');
    expect(dineroAuditoria('0')).toBe('$ 0');
  });

  it('trim como PHP: no quita el espacio duro (nombres de cuentas del PUC)', () => {
    expect(trimPhp('  DESCUENTOS\u00a0 ')).toBe('DESCUENTOS\u00a0');
    expect(trimPhp('\tX\n')).toBe('X');
  });

  it('reparte el abono por el saldo de cada cuenta; la última toma el residuo', () => {
    const c = (codigo: string, neto: string) => ({ codigo, nombre: null, grupo: 12, neto });
    expect(repartirAbono('100', [c('A', '1')])).toEqual([[c('A', '1'), '100']]);
    const r = repartirAbono('100', [c('A', '2'), c('B', '1')]);
    expect(r.map(([, v]) => v)).toEqual(['66.67', '33.33']);
  });

  it('consecutivo con máscara: texto, fecha y contador global', () => {
    expect(
      armarConsecutivo('RC{yy}{mm}-{0000}', '2026-12-01', ['RC2611-0007', 'RC2612-0002']),
    ).toEqual({
      like: 'RC____-%',
      ref: 'RC2612-0008',
    });
    expect(armarConsecutivo('RC-{000}', '2026-12-01', [])?.ref).toBe('RC-001');
    expect(armarConsecutivo('RC{0000@1}', '2026-12-01', [])).toBeNull();
    expect(armarConsecutivo('SIN-CONTADOR', '2026-12-01', [])).toBeNull();
  });

  it('ordena el asiento por grupo y cuenta en el orden en que aparecen (como integros)', () => {
    const l = (grupo: number, cuenta: string): LineaAsiento => ({
      grupo,
      cuenta,
      nombre: null,
      valor: '1',
      naturaleza: 'C',
      fkDoc: 1,
      amarreRef: null,
      amarreTipo: null,
      tipoTercero: 1,
      codigoTercero: null,
      base: '0',
    });
    expect(
      ordenarComoIntegros([l(5, '11'), l(12, '13A'), l(12, '13B'), l(12, '13A')]).map(
        (x) => x.cuenta,
      ),
    ).toEqual(['11', '13A', '13A', '13B']);
  });
});

describe('PagosFacturasService: reglas', () => {
  function crear(
    o: {
      licencia?: string;
      contable?: boolean;
      pendiente?: string;
      cuentaDescuento?: string;
      cerrado?: string | null;
    } = {},
  ) {
    const repo = {
      facturas: vi.fn(async () => [
        {
          id: 9,
          ref: 'F9',
          tipo: 0,
          estado: 1,
          pagada: false,
          idTercero: 2,
          total: o.pendiente ?? '1000',
          subtotal: '840',
          pagado: '0',
          monedaCodigo: 'COP',
          monedaTasa: '1',
        },
      ]),
      tercero: vi.fn(async () => ({ id: 2, nombre: 'C', codigoCliente: 'CU1', clasificacion: 3 })),
      cuentaBancaria: vi.fn(async () => ({
        id: 12,
        nombre: 'Caja',
        cerrada: false,
        numeroCuenta: '11050501',
        contable: o.contable === false ? null : { codigo: '11050501', nombre: 'CAJA', grupo: 5 },
      })),
      modoPago: vi.fn(async () => ({ id: 4, codigo: 'LIQ' })),
      crearPago: vi.fn(),
      cuentaContable: vi.fn(async (_t: unknown, codigo: string) =>
        codigo === '53053501' ? { codigo, nombre: 'DESCUENTOS', grupo: 5 } : null,
      ),
    };
    const periodos = {
      validarFecha: vi.fn().mockResolvedValue(o.cerrado ?? null),
      mensajeDesdeError: vi.fn().mockResolvedValue(null),
    };
    const servicio = new PagosFacturasService(
      repo as never,
      { ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX') } as never,
      {
        valores: async () =>
          new Map([
            ['MAIN_INFO_SIREN', '900'],
            ['INTEGROS_RECIBOCAJA_MASCARA', ''],
            ['INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE', o.cuentaDescuento ?? ''],
          ]),
      } as never,
      { licenciaContableNit: o.licencia ?? '900' } as never,
      { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
      periodos as never,
    );
    return { servicio, repo, periodos };
  }
  const entrada = (valor = '1000') => ({
    facturas: [{ id: 9, valor }],
    idCuenta: 12,
    modo: 'LIQ',
    fecha: '2026-12-01',
  });
  const error = async (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e);

  it('fecha en un periodo cerrado → 409 con el mensaje de integros, sin escribir nada', async () => {
    const msg =
      'No se puede crear un documento con esa fecha: noviembre de 2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.';
    const { servicio, repo, periodos } = crear({ cerrado: msg });
    const e = await error(servicio.registrar(actor, entrada(), true));
    expect(e).toBeInstanceOf(ConflictException);
    expect((e as ConflictException).getResponse()).toEqual({ error: msg });
    expect(periodos.validarFecha).toHaveBeenCalledWith(
      actor.entity,
      '2026-12-01',
      'recibo_caja',
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen: 'pagos-facturas' },
    );
    expect(repo.facturas).not.toHaveBeenCalled();
  });

  it('sin permiso facture.paiement → 403', async () => {
    const { servicio } = crear();
    expect(await error(servicio.registrar(actor, entrada(), false))).toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('sin la licencia contable de la empresa → 409, como integros', async () => {
    const { servicio, repo } = crear({ licencia: '123' });
    expect(await error(servicio.registrar(actor, entrada(), true))).toBeInstanceOf(
      ConflictException,
    );
    expect(repo.facturas).not.toHaveBeenCalled();
  });

  it('pagar más de lo pendiente → 409 sin escribir (integros solo avisaba)', async () => {
    const { servicio, repo } = crear();
    expect(await error(servicio.registrar(actor, entrada('1000.01'), true))).toBeInstanceOf(
      ConflictException,
    );
    expect(repo.crearPago).not.toHaveBeenCalled();
  });

  it('cuenta del dinero sin cuenta contable → 409 (integros dejaba el asiento descuadrado)', async () => {
    const { servicio, repo } = crear({ contable: false });
    const e = (await error(servicio.registrar(actor, entrada(), true))) as ConflictException;
    expect(e).toBeInstanceOf(ConflictException);
    expect(JSON.stringify(e.getResponse())).toContain('no tiene cuenta contable');
    expect(repo.crearPago).not.toHaveBeenCalled();
  });

  it('descuento: pago + descuento debe ser lo pendiente; sin cuenta configurada → 409', async () => {
    const con = (valor: string, descuento: string) => ({
      ...entrada(valor),
      facturas: [{ id: 9, valor, descuento }],
    });
    const a = crear({ cuentaDescuento: '53053501' });
    const e1 = (await error(
      a.servicio.registrar(actor, con('900', '50'), true),
    )) as ConflictException;
    expect(JSON.stringify(e1.getResponse())).toContain('el pago más el descuento');
    const b = crear();
    const e2 = (await error(
      b.servicio.registrar(actor, con('900', '100'), true),
    )) as ConflictException;
    expect(JSON.stringify(e2.getResponse())).toContain('Falta configurar la cuenta del descuento');
    const c = crear({ cuentaDescuento: '999' });
    const e3 = (await error(
      c.servicio.registrar(actor, con('900', '100'), true),
    )) as ConflictException;
    expect(JSON.stringify(e3.getResponse())).toContain('no existe en el plan de cuentas');
    for (const x of [a, b, c]) expect(x.repo.crearPago).not.toHaveBeenCalled();
    expect(await error(a.servicio.registrar(actor, con('900', '-5'), true))).toBeInstanceOf(Error);
  });
});
