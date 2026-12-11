import {
  copiaParaClasico,
  type CuentaRrhh,
  elegirCuentaRrhh,
  resolverCuentaPago,
  tipoAchDesdeClasico,
  tipoCuentaClasico,
} from './cuenta-pago-empleado.js';
import { CuentaPagoEmpleadoService } from './cuenta-pago-empleado.service.js';

const cuenta = (c: Partial<CuentaRrhh> & { id: number }): CuentaRrhh => ({
  banco: 'Bancolombia',
  numero: `00${c.id}`,
  predeterminada: false,
  idBancoAch: null,
  nombreBancoAch: null,
  codigoBanco: null,
  tipoCuenta: null,
  ...c,
});
const VIEJA = { numero: '12345', tipo: 'Cuenta de ahorro' };

describe('resolverCuentaPago: prioridades', () => {
  it('1. la predeterminada manda sobre las demás y sobre los campos viejos', () => {
    const r = resolverCuentaPago(
      [
        cuenta({ id: 3 }),
        cuenta({
          id: 7,
          predeterminada: true,
          idBancoAch: 2,
          nombreBancoAch: ' BANCO DAVIVIENDA ',
          codigoBanco: '1051',
          tipoCuenta: 'D',
          numero: ' 0451 ',
        }),
      ],
      VIEJA,
    );
    expect(r).toEqual({
      origen: 'predeterminada',
      sinCuentaRrhh: false,
      aviso: null,
      idCuenta: 7,
      banco: 'BANCO DAVIVIENDA',
      idBancoAch: 2,
      codigoBanco: '1051',
      tipoCuenta: 'D',
      tipoCuentaTexto: 'Cuenta corriente',
      numero: '0451',
    });
  });

  it('varias predeterminadas (Dolibarr lo permitía): la de mayor id, como la pantalla', () => {
    const cuentas = [
      cuenta({ id: 9, predeterminada: true }),
      cuenta({ id: 4, predeterminada: true }),
      cuenta({ id: 12 }),
    ];
    expect(elegirCuentaRrhh(cuentas)).toMatchObject({
      origen: 'predeterminada',
      cuenta: { id: 9 },
    });
  });

  it('2. sin predeterminada y una sola cuenta: esa (sin banco ACH: el nombre escrito; tipo S)', () => {
    const r = resolverCuentaPago([cuenta({ id: 5 })], VIEJA);
    expect(r).toMatchObject({
      origen: 'unica',
      sinCuentaRrhh: false,
      idCuenta: 5,
      banco: 'Bancolombia',
      codigoBanco: '',
      tipoCuenta: 'S',
      tipoCuentaTexto: 'Cuenta de ahorro',
      numero: '005',
    });
  });

  it('3. sin cuentas en RRHH: los campos viejos, marcada sin cuenta en RRHH', () => {
    const r = resolverCuentaPago([], { numero: ' 987 ', tipo: 'Cuenta corriente' });
    expect(r).toEqual({
      origen: 'clasico',
      sinCuentaRrhh: true,
      aviso: 'Sin cuenta en RRHH y Banco: se usa la de la configuración anterior.',
      idCuenta: null,
      banco: '',
      idBancoAch: null,
      codigoBanco: '',
      tipoCuenta: 'D',
      tipoCuentaTexto: 'Cuenta corriente',
      numero: '987',
    });
    // Un tipo clásico que no es ahorro ni corriente se conserva como texto, sin tipo ACH.
    expect(resolverCuentaPago([], { numero: '1', tipo: 'Cuenta para pensión' })).toMatchObject({
      tipoCuenta: null,
      tipoCuentaTexto: 'Cuenta para pensión',
    });
  });

  it('varias cuentas y ninguna predeterminada: no adivina; campos viejos y aviso', () => {
    const r = resolverCuentaPago([cuenta({ id: 1 }), cuenta({ id: 2 })], VIEJA);
    expect(r).toMatchObject({
      origen: 'clasico',
      sinCuentaRrhh: true,
      idCuenta: null,
      numero: '12345',
      aviso: 'Tiene varias cuentas en RRHH y Banco y ninguna es la predeterminada.',
    });
  });

  it('4. nada en ningún lado: origen ninguna', () => {
    for (const vieja of [null, { numero: '  ', tipo: 'Cuenta de ahorro' }]) {
      expect(resolverCuentaPago([], vieja)).toMatchObject({
        origen: 'ninguna',
        sinCuentaRrhh: true,
        numero: '',
        tipoCuenta: null,
        tipoCuentaTexto: '',
        aviso: 'Sin cuenta bancaria: agréguela en RRHH y Banco.',
      });
    }
  });
});

describe('formato del ERP clásico', () => {
  it('S/D ↔ los textos que guarda la configuración de Dolibarr', () => {
    expect(tipoCuentaClasico('S')).toBe('Cuenta de ahorro');
    expect(tipoCuentaClasico('D')).toBe('Cuenta corriente');
    expect(tipoAchDesdeClasico('Cuenta corriente')).toBe('D');
    expect(tipoAchDesdeClasico('Cuenta de nómina')).toBe('S');
    expect(tipoAchDesdeClasico('Certificado de depósito o CDT')).toBeNull();
    expect(tipoAchDesdeClasico(null)).toBeNull();
  });

  it('copia: solo si la cuenta salió de RRHH y Banco (número tal cual, con sus ceros)', () => {
    expect(
      copiaParaClasico(
        resolverCuentaPago([cuenta({ id: 2, numero: '0012', tipoCuenta: 'D' })], null),
      ),
    ).toEqual({ numero: '0012', tipo: 'Cuenta corriente' });
    expect(copiaParaClasico(resolverCuentaPago([], VIEJA))).toBeNull();
    expect(copiaParaClasico(resolverCuentaPago([], null))).toBeNull();
    // account_number es varchar(100); sin número queda NULL.
    expect(
      copiaParaClasico(resolverCuentaPago([cuenta({ id: 2, numero: '9'.repeat(120) })], null))
        ?.numero,
    ).toHaveLength(100);
    expect(
      copiaParaClasico(resolverCuentaPago([cuenta({ id: 2, numero: null })], null))?.numero,
    ).toBeNull();
  });
});

describe('CuentaPagoEmpleadoService', () => {
  function crear(rrhh: Map<number, CuentaRrhh[]>, clasicas: Map<number, typeof VIEJA>) {
    const repo = {
      ejecutorLectura: () => 'db',
      cuentasRrhh: vi.fn(async () => rrhh),
      cuentasClasicas: vi.fn(async () => clasicas),
      copiarAlClasico: vi.fn(async () => undefined),
    };
    return { repo, servicio: new CuentaPagoEmpleadoService(repo as never) };
  }

  it('deEmpleados: una entrada por id (sin repetir), con la regla de prioridades', async () => {
    const { servicio, repo } = crear(
      new Map([[3, [cuenta({ id: 8, predeterminada: true })]]]),
      new Map([[4, VIEJA]]),
    );
    const r = await servicio.deEmpleados([3, 4, 5, 3]);
    expect(repo.cuentasRrhh).toHaveBeenCalledWith('db', [3, 4, 5]);
    expect(r.get(3)).toMatchObject({ origen: 'predeterminada', idCuenta: 8 });
    expect(r.get(4)).toMatchObject({ origen: 'clasico', numero: '12345' });
    expect(r.get(5)).toMatchObject({ origen: 'ninguna' });
  });

  it('sincronizarClasico: copia en la transacción si cambió; si no hay cuenta en RRHH no toca nada', async () => {
    const a = crear(
      new Map([[3, [cuenta({ id: 8, predeterminada: true, numero: '0451', tipoCuenta: 'D' })]]]),
      new Map([[3, { numero: '451', tipo: 'Cuenta de ahorro' }]]),
    );
    await a.servicio.sincronizarClasico('tx' as never, 3);
    expect(a.repo.cuentasRrhh).toHaveBeenCalledWith('tx', [3]);
    expect(a.repo.copiarAlClasico).toHaveBeenCalledWith('tx', 3, {
      numero: '0451',
      tipo: 'Cuenta corriente',
    });

    const igual = crear(
      new Map([[3, [cuenta({ id: 8, numero: '0451' })]]]),
      new Map([[3, { numero: '0451', tipo: 'Cuenta de ahorro' }]]),
    );
    await igual.servicio.sincronizarClasico('tx' as never, 3);
    expect(igual.repo.copiarAlClasico).not.toHaveBeenCalled();

    const sinRrhh = crear(new Map(), new Map([[3, VIEJA]]));
    await sinRrhh.servicio.sincronizarClasico('tx' as never, 3);
    expect(sinRrhh.repo.copiarAlClasico).not.toHaveBeenCalled();
  });
});
