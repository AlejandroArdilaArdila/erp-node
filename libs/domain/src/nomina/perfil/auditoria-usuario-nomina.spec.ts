import {
  type DatosFotoNomina,
  type DefinicionExtra,
  diferencias,
  dineroAuditoria,
  eventoAuditoria,
  fotoBanco,
  fotoNomina,
} from './auditoria-usuario-nomina.js';

const def = (d: Partial<DefinicionExtra> & { nombre: string }): DefinicionExtra => ({
  etiqueta: d.nombre,
  tipo: 'varchar',
  visible: false,
  calculado: false,
  opciones: {},
  lista: null,
  ...d,
});

const EXTRAS: DefinicionExtra[] = [
  def({ nombre: 'eps', etiqueta: 'EPS', tipo: 'sellist', lista: 'c_x:descripcion:rowid' }),
  def({
    nombre: 'afp',
    etiqueta: 'AFP',
    tipo: 'sellist',
    visible: true,
    lista: 'c_x:descripcion:rowid',
  }),
  def({ nombre: 'withholdingaply', etiqueta: 'Aplica retención', tipo: 'boolean', visible: true }),
  def({ nombre: 'cedula', etiqueta: 'Cédula', tipo: 'double', visible: true }),
  def({ nombre: 'dependents', etiqueta: 'Número de dependientes', tipo: 'double' }),
  def({ nombre: 'fechaingreso', etiqueta: 'Fecha de ingreso', tipo: 'date' }),
];

const base = (extras: Record<string, string | null>): DatosFotoNomina => ({
  salario: '3000000.00000000',
  fechaIngreso: null,
  fechaRetiro: null,
  estadoNomina: null,
  extras: {
    valores: { rowid: '1', tms: 'x', fk_object: '3', ...extras },
    etiquetas: { afp: 'Colfondos' },
  },
  libranzas: [],
  liquidaciones: [],
  jornada: [],
});

describe('auditoría de las pestañas de nómina del usuario', () => {
  it('dinero como integrosAuditoriaDinero (es_CO)', () => {
    expect(dineroAuditoria('3000000.00000000')).toBe('3.000.000,00');
    expect(dineroAuditoria('1234.5')).toBe('1.234,50');
    expect(dineroAuditoria(null)).toBe('');
  });

  it('campos adicionales: ocultos con el valor guardado, visibles con su texto; cero = vacío', () => {
    const f = fotoNomina(
      base({
        eps: '50',
        afp: '99',
        withholdingaply: '1',
        cedula: '1033801141',
        dependents: '0.00',
        fechaingreso: '2019-10-12',
        columna_suelta: 'x',
      }),
      EXTRAS,
    );
    expect(f.get('salary')?.valor).toBe('3.000.000,00');
    expect(f.get('options_eps')?.valor).toBe('50'); // list = 0: sin texto de la lista
    expect(f.get('options_afp')?.valor).toBe('Colfondos');
    expect(f.get('options_withholdingaply')?.valor).toBe('1');
    expect(f.get('options_cedula')?.valor).toBe('1.033.801.141');
    expect(f.get('options_dependents')?.valor).toBe('');
    expect(f.get('options_fechaingreso')?.valor).toBe('2019-10-12');
    expect(f.get('options_columna_suelta')).toEqual({ etiqueta: 'Columna suelta', valor: 'x' });
    expect(f.has('options_rowid')).toBe(false);
  });

  it('libranzas, liquidaciones y jornada en la foto de nómina', () => {
    const d = base({});
    d.libranzas = [
      {
        id: 7,
        valor: '150000',
        cuotas: '10',
        cuotasPagadas: '2',
        descripcion: 'Crédito',
        status: '0',
        tercero: 'Banco',
      },
    ];
    d.liquidaciones = [
      {
        id: 9,
        ref: 'NOM-1',
        periodoInicio: '2026-11-01',
        periodoFin: '2026-11-30',
        totalNeto: '900000',
      },
    ];
    d.jornada = [{ activa: '1', idSegmento: 4, dia: '1', inicio: '08:00:00', fin: '17:00:00' }];
    const f = fotoNomina(d, []);
    expect(f.get('libranza_7')?.valor).toBe(
      '150.000,00 en 10 cuotas (2 pagadas) - Banco - Crédito - anulada',
    );
    expect(f.get('liquidacion_9')?.valor).toBe('NOM-1 2026-11-01 a 2026-11-30 - neto 900.000,00');
    expect(f.get('jornada_activa')?.valor).toBe('Sí');
    expect(f.get('jornada_seg_4')).toEqual({ etiqueta: 'Jornada: lunes', valor: '08:00 a 17:00' });
  });

  it('foto de cuentas: principal, tipo de cuenta (select) y columna sin registrar', () => {
    const tipo = def({
      nombre: 'tipo_cuenta',
      etiqueta: 'Tipo de cuenta',
      tipo: 'select',
      visible: true,
      opciones: { S: 'Ahorros', D: 'Corriente' },
    });
    const f = fotoBanco(
      {
        cuentas: [
          {
            id: 1,
            banco: 'Bancolombia',
            numero: '123',
            etiqueta: 'Nómina',
            predeterminada: true,
            titular: null,
            iban: '',
            bic: 'COLO',
            extras: {
              valores: { tipo_cuenta: 'D', codigo_banco_pago: null },
              etiquetas: {},
            },
          },
        ],
      },
      [tipo],
    );
    expect(f.get('rib_1')?.valor).toBe('Bancolombia 123 Nómina (principal)');
    expect(f.get('rib_1_options_tipo_cuenta')).toEqual({
      etiqueta: 'Cuenta bancaria #1 - Tipo de cuenta',
      valor: 'Corriente',
    });
    expect(f.get('rib_1_options_codigo_banco_pago')?.etiqueta).toBe(
      'Cuenta bancaria #1 - Codigo banco pago',
    );
  });

  it('diferencias y evento: "creado" si la foto de antes estaba vacía', () => {
    const antes = new Map([['a', { etiqueta: 'A', valor: '1' }]]);
    const despues = new Map([
      ['a', { etiqueta: 'A', valor: '1' }],
      ['b', { etiqueta: 'B', valor: 'x'.repeat(100) }],
    ]);
    const cambios = diferencias(antes, despues);
    expect(cambios).toEqual([{ campo: 'b', etiqueta: 'B', antes: '', despues: 'x'.repeat(100) }]);
    const u = { login: 'ana', nombre: 'Ana Pérez' };
    const e = eventoAuditoria(u, 'nomina', cambios);
    expect(e.titulo).toBe('Usuario ana modificado (Perfil de Nómina)');
    expect(e.nota).toBe(
      `Usuario ana - Ana Pérez\nPestaña: Perfil de Nómina\nB: (vacío) -> ${'x'.repeat(80)}…`,
    );
    expect(eventoAuditoria(u, 'banco', cambios, true).titulo).toBe(
      'Usuario ana creado (RRHH y Banco)',
    );
  });
});
