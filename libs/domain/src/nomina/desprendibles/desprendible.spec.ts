import {
  armarDesprendible,
  correoEmpleado,
  type DatosDesprendible,
  diasEnPeriodo,
  direcciones,
  fechaCorreo,
  MENSAJE_DEFECTO,
  type NovedadDesprendible,
  novedadesDelPeriodo,
  precio,
  predeterminados,
  remitentes,
  resolverRemitente,
  sustituir,
} from './desprendible.js';

const fila = {
  rowid: 50,
  ref: 'LIQ3-2026-12-01',
  fk_user: 3,
  periodo_inicio: '2026-12-01',
  periodo_fin: '2026-12-15',
  basico: '1750905.00000000',
  dias_trabajados: '15.00',
  dias_vacaciones: '0',
  dias_vacaciones_cal: '0',
  dias_descanso_vacaciones: '0',
  salario_devengado: '875452.50000000',
  horas_extras_diurnas: '10000',
  horas_extras_nocturnas: '0',
  horas_nocturnas: '2500.5',
  horas_festivas: null,
  horas_festivas_nocturnas: '0',
  horas_extras_festivas: '0',
  horas_extras_festivas_nocturnas: '0',
  bono: '0',
  bono_ocasional: '50000',
  auxilio_transporte: '100000',
  salud: '35018',
  pension: '35018',
  fondo_solidaridad: '0',
  retencion: '0',
  otras_deducciones: '0',
  deduccion_ocasional: '20000',
  total_deducido: '150036',
  intereses_cesantias: '0',
  total_neto: '887919',
};

const datos = (sobre: Partial<DatosDesprendible> = {}): DatosDesprendible => ({
  fila,
  empleado: { nombres: 'Ana', apellidos: 'Pérez', cedula: '1020', salarioActual: '2000000' },
  novedades: [],
  libranzas: '30000',
  deduccionesNomina: { sancionPublica: '10000', sancionPrivada: '5000', anticipos: '0' },
  ...sobre,
});

const nov = (n: Partial<NovedadDesprendible>): NovedadDesprendible => ({
  tipo: 'incapacidad',
  origen: 1,
  nombre: null,
  dias: 3,
  inicio: '2026-12-03',
  regreso: '2026-12-06',
  ...n,
});

describe('precio (price de Dolibarr en es_CO)', () => {
  it('miles con punto, coma decimal y al menos los decimales configurados', () => {
    expect(precio('1750905.00000000')).toBe('1.750.905,00');
    expect(precio('875452.5')).toBe('875.452,50');
    expect(precio('0')).toBe('0,00');
    expect(precio(null)).toBe('0,00');
    expect(precio('-1234.5')).toBe('-1.234,50');
    expect(precio('1000', 0)).toBe('1.000');
    expect(precio('12.345', 2)).toBe('12,345');
  });
});

describe('novedades del desprendible', () => {
  it('dentro del período: los días registrados', () => {
    expect(diasEnPeriodo(nov({}), '2026-12-01', '2026-12-15')).toBe(3);
  });

  it('cruzando el período: solo los días calendario de adentro (Corrige Dolibarr)', () => {
    // Del 28/11 con regreso el 04/12: ausente 28/11..03/12 → 3 días en diciembre
    expect(
      diasEnPeriodo(
        nov({ inicio: '2026-11-28', regreso: '2026-12-04', dias: 6 }),
        '2026-12-01',
        '2026-12-15',
      ),
    ).toBe(3);
    // Regresa el primer día del período: no lo toca
    expect(
      diasEnPeriodo(
        nov({ inicio: '2026-11-28', regreso: '2026-12-01', dias: 3 }),
        '2026-12-01',
        '2026-12-15',
      ),
    ).toBe(0);
  });

  it('observaciones por tipo, en el orden de Dolibarr', () => {
    const r = novedadesDelPeriodo(
      [
        nov({
          tipo: 'inasistencia',
          nombre: null,
          dias: 1,
          inicio: '2026-12-10',
          regreso: '2026-12-11',
        }),
        nov({
          tipo: 'licencia',
          nombre: 'Licencia de luto',
          dias: 5,
          inicio: '2026-12-07',
          regreso: '2026-12-12',
        }),
        nov({ origen: 2 }),
      ],
      '2026-12-01',
      '2026-12-15',
    );
    expect(r.dias).toBe(9);
    expect(r.observaciones).toBe(
      'Novedades del periodo: Incapacidad (Origen Laboral): 3 días (03/12/2026 - 06/12/2026) | ' +
        'Licencia de luto: 5 días (07/12/2026 - 12/12/2026) | Inasistencia: 1 día (10/12/2026 - 11/12/2026).',
    );
    expect(novedadesDelPeriodo([], '2026-12-01', '2026-12-15')).toEqual({
      dias: 0,
      observaciones: null,
    });
  });
});

describe('armarDesprendible', () => {
  it('devengado y deducciones como el PDF de Dolibarr', () => {
    const c = armarDesprendible(datos());
    expect(c.empleado).toBe('Ana Pérez');
    expect(c.periodo).toBe('01-12-2026  A  15-12-2026');
    expect(c.devengado).toEqual([
      // Corrige Dolibarr: el básico de la fila, no el salario actual (2.000.000)
      ['Salario Basico Mensual', '1.750.905,00'],
      ['Días Trabajados', '15'],
      ['Salario devengado', '875.452,50'],
      ['Horas Extras Total', '12.500,50'],
      ['Bonificaciones', '0,00'],
      ['Bonificación ocasional', '50.000,00'],
      ['Subsidio de transporte', '100.000,00'],
    ]);
    expect(c.deducciones).toEqual([
      ['Salud', '$ 35.018,00'],
      ['Pensión', '$ 35.018,00'],
      ['Fondo de solidaridad pensional', '$ 0,00'],
      ['Retención en la fuente', '$ 0,00'],
      ['Otras deducciones', '$ 0,00'],
      ['Libranzas', '$ 30.000,00'],
      ['Deducción ocasional', '$ 20.000,00'],
      ['Sanciones', '$ 15.000,00'],
    ]);
    expect(c.totalDeducciones).toBe('$ 150.036,00');
    expect(c.interesesCesantias).toBeNull();
    expect(c.totalNeto).toBe('887.919,00');
    expect(c.observaciones).toBeNull();
  });

  it('vacaciones, novedades e intereses de cesantías ya incluidos en el neto', () => {
    const c = armarDesprendible(
      datos({
        fila: {
          ...fila,
          basico: '0',
          dias_vacaciones: '6',
          dias_vacaciones_cal: '8',
          dias_descanso_vacaciones: '2',
          intereses_cesantias: '264000',
          total_neto: '1151919',
        },
        novedades: [nov({})],
        deduccionesNomina: null,
        libranzas: 0,
      }),
    );
    expect(c.devengado.slice(0, 5)).toEqual([
      // Sin básico en la fila: el salario actual
      ['Salario Basico Mensual', '2.000.000,00'],
      ['Días Trabajados', '15'],
      ['Vacaciones', '8 (6 hábiles)'],
      ['Descanso remunerado en vacaciones', '2'],
      ['Días por novedad', '3'],
    ]);
    expect(c.deducciones.map((d) => d[0])).not.toContain('Libranzas');
    // Corrige Dolibarr: el neto guardado (ya con intereses), no el interés en su lugar
    expect(c.interesesCesantias).toBe('264.000,00');
    expect(c.totalNeto).toBe('1.151.919,00');
    expect(c.observaciones).toContain('Incapacidad (Origen Común): 3 días');
  });
});

describe('correo del desprendible', () => {
  it('el correo del empleado: el primero que sirva, o el motivo', () => {
    const conMx = (d: string) => d !== 'sinmx.co';
    expect(correoEmpleado(['ana@x.co', 'otra@x.co'], conMx)).toEqual({
      email: 'ana@x.co',
      motivo: '',
    });
    expect(correoEmpleado(['malo', 'ana@x.co'], conMx)).toEqual({ email: 'ana@x.co', motivo: '' });
    expect(correoEmpleado(['ana@sinmx.co', null], conMx)).toEqual({
      email: 'ana@sinmx.co',
      motivo: 'El dominio del correo no recibe correos',
    });
    expect(correoEmpleado(['malo', ''], conMx)).toEqual({
      email: 'malo',
      motivo: 'Correo con formato inválido',
    });
    expect(correoEmpleado([null, ' '], conMx)).toEqual({
      email: '',
      motivo: 'Sin correo registrado',
    });
  });

  it('remitentes y su dirección', () => {
    const lista = remitentes({
      usuario: { nombre: 'Luis', email: 'luis@x.co', alias: 'a@x.co, ' },
      empresa: { nombre: 'Mi, Empresa', email: 'info@x.co', alias: 'n@x.co' },
      perfiles: [{ id: 4, nombre: 'Nómina', email: 'nomina@x.co' }],
    });
    expect(lista.map((r) => r.id)).toEqual([
      'user',
      'company',
      'user_aliases_1',
      'global_aliases_1',
      'senderprofile_4_1',
    ]);
    expect(resolverRemitente(lista, 'company')).toBe('Mi  Empresa <info@x.co>');
    expect(resolverRemitente(lista, 'user_aliases_1')).toBe('a@x.co');
    expect(resolverRemitente(lista, 'otro')).toBe('');
  });

  it('predeterminados: la primera plantilla de nómina y el remitente configurado', () => {
    const lista = [
      { id: 'user', texto: 'L <l@x.co>' },
      { id: 'company', texto: 'E <e@x.co>' },
    ];
    expect(predeterminados([], lista, 'company')).toEqual({
      plantilla: 0,
      plantillaNombre: 'Mensaje predeterminado',
      subject: 'Desprendible de pago __NOMINA_REF__',
      message: MENSAJE_DEFECTO,
      fromtype: 'company',
    });
    const p = { id: 9, nombre: 'Colilla', asunto: 'A', mensaje: 'M', propia: true };
    expect(predeterminados([p], lista, 'nada')).toMatchObject({
      plantilla: 9,
      subject: 'A',
      fromtype: 'user',
    });
    expect(predeterminados([{ ...p, propia: false }], lista, '').plantilla).toBe(0);
  });

  it('sustituciones, fechas y direcciones', () => {
    expect(sustituir('Hola __A__ y __A__ (__B__)', { __A__: 'Ana', __B__: '1' })).toBe(
      'Hola Ana y Ana (1)',
    );
    expect(fechaCorreo('2026-12-15')).toBe('15/12/2026');
    expect(fechaCorreo(null)).toBe('');
    expect(direcciones('a@x.co, b@x.co', ' ,c@x.co')).toEqual(['a@x.co', 'b@x.co', 'c@x.co']);
  });
});
