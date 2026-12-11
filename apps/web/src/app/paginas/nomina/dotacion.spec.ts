import { HttpErrorResponse } from '@angular/common/http';
import {
  avancePeriodo,
  avisoCargosSinGrupo,
  claseEstado,
  detalleEntrega,
  esSinTablas,
  fechaCorta,
  fechaPropuesta,
  mesDiaATexto,
  nombrePeriodo,
  textoActas,
  textoAMesDia,
  textoCargo,
  textoPeriodo,
} from './dotacion';
import type { EntregaDotacion, PeriodoDotacion } from './dotacion/dotacion-api';

const entrega = (e: Partial<EntregaDotacion>): EntregaDotacion => ({
  rowid: 1,
  fk_periodo: 1,
  fk_user: 3,
  nombre: 'Ana Gómez',
  cedula: '123',
  cargo: 'AUXILIAR',
  fk_grupo: 1,
  grupo: 'Operativos',
  forma_entrega: 'FISICA',
  forma_label: 'Física',
  estado: 'PENDIENTE',
  estado_label: 'Pendiente',
  fecha_entrega: null,
  entregado_por: '',
  fk_emisor: null,
  emisor: null,
  referencia: null,
  valor: '0',
  motivo: null,
  observaciones: null,
  elementos: '2 × Camisa (M)',
  sin_medida: 0,
  tiene_acta: 0,
  acta_firmada: 0,
  devoluciones: '',
  fk_entrepot: null,
  bodega: '',
  ...e,
});

const periodo: PeriodoDotacion = {
  rowid: 1,
  fecha_limite: '2026-04-30',
  label: 'Entrega de abril 2026',
  estado: 'ABIERTO',
  valor_defecto: '0',
  note: null,
  total: 8,
  entregadas: 3,
  pendientes: 4,
  no_entregadas: 1,
};

describe('dotación: fechas límite', () => {
  it('pasa de MM-DD a DD/MM y de vuelta', () => {
    expect(mesDiaATexto('04-30')).toBe('30/04');
    expect(textoAMesDia('30/04')).toBe('04-30');
    expect(textoAMesDia(' 1/8 ')).toBe('08-01');
    expect(textoAMesDia('20-12')).toBe('12-20');
  });

  it('rechaza fechas que no existen (y el 29 de febrero, que el servidor no acepta)', () => {
    expect(textoAMesDia('31/04')).toBeNull();
    expect(textoAMesDia('29/02')).toBeNull();
    expect(textoAMesDia('10/13')).toBeNull();
    expect(textoAMesDia('abril')).toBeNull();
    expect(textoAMesDia('')).toBeNull();
  });

  it('fecha corta, nombre del periodo y la fecha que se propone', () => {
    expect(fechaCorta('2026-04-20')).toBe('20/04/2026');
    expect(fechaCorta(null)).toBe('—');
    expect(nombrePeriodo('2026-08-31')).toBe('Entrega de agosto 2026');
    expect(nombrePeriodo('')).toBe('');
    const sugeridas = [
      { fecha: '2026-08-31', label: 'Entrega de agosto 2026' },
      { fecha: '2026-12-20', label: 'Entrega de diciembre 2026' },
    ];
    expect(fechaPropuesta(sugeridas, '2026-09-10')?.fecha).toBe('2026-12-20');
    expect(fechaPropuesta(sugeridas, '2026-12-21')?.fecha).toBe('2026-12-20');
    expect(fechaPropuesta([], '2026-12-21')).toBeNull();
  });
});

describe('dotación: entregas', () => {
  it('qué se entrega: elementos, devoluciones o motivo en la física', () => {
    expect(detalleEntrega(entrega({}))).toBe('2 × Camisa (M)');
    expect(detalleEntrega(entrega({ devoluciones: '1 × Camisa' }))).toBe(
      '2 × Camisa (M) · Devolvió: 1 × Camisa',
    );
    expect(detalleEntrega(entrega({ elementos: '', grupo: null }))).toBe('Sin grupo de dotación');
    expect(detalleEntrega(entrega({ estado: 'NO_ENTREGADO', motivo: 'En licencia' }))).toBe(
      'En licencia',
    );
  });

  it('qué se entrega: emisor, número y valor en vale o tarjeta', () => {
    const t = entrega({
      forma_entrega: 'TARJETA',
      emisor: 'Pluxee',
      referencia: '99',
      valor: '150000',
    });
    expect(detalleEntrega(t)).toBe(`Pluxee · No. 99 · $ ${(150000).toLocaleString('es-CO')}`);
    expect(detalleEntrega(entrega({ forma_entrega: 'VALE' }))).toBe('Falta el emisor');
  });

  it('actas, avance, estado y texto del periodo', () => {
    expect(textoActas({ tiene_acta: 1, acta_firmada: 1 })).toBe('Generada · Firmada');
    expect(textoActas({ tiene_acta: 0, acta_firmada: 0 })).toBe('Sin generar');
    expect(avancePeriodo(periodo)).toBe(38);
    expect(avancePeriodo({ total: 0, entregadas: 0 })).toBe(0);
    expect(claseEstado('ENTREGADO')).toBe('activo');
    expect(claseEstado('NO_ENTREGADO')).toBe('peligro');
    expect(claseEstado('PENDIENTE')).toBe('alerta');
    expect(textoPeriodo(periodo)).toBe('Entrega de abril 2026 — abierto (3 de 8)');
    expect(textoPeriodo({ ...periodo, estado: 'CERRADO' })).toContain('cerrado');
  });
});

describe('dotación: grupos por cargo', () => {
  const cargos = [
    { cargo: 'AUXILIAR', empleados: 2, fk_grupo: 1, grupo: 'Operativos' },
    { cargo: 'CAJERO', empleados: 1, fk_grupo: null, grupo: null },
    { cargo: '', empleados: 3, fk_grupo: null, grupo: null },
    { cargo: 'VACANTE', empleados: 0, fk_grupo: null, grupo: null },
  ];

  it('el cargo dice en qué otro grupo está', () => {
    expect(textoCargo(cargos[0], 2)).toBe('AUXILIAR (2 empleados) — en Operativos');
    expect(textoCargo(cargos[0], 1)).toBe('AUXILIAR (2 empleados)');
    expect(textoCargo(cargos[1], null)).toBe('CAJERO (1 empleado)');
  });

  it('avisa de los cargos con empleados sin grupo', () => {
    expect(avisoCargosSinGrupo(cargos)).toBe(
      '2 cargos con empleados no tienen grupo de dotación: CAJERO (1), (Sin cargo) (3)',
    );
    expect(avisoCargosSinGrupo([cargos[0]])).toBeNull();
  });
});

describe('dotación: módulo sin actualizar', () => {
  it('reconoce el 503 de las tablas que faltan', () => {
    expect(esSinTablas(new HttpErrorResponse({ status: 503, error: { error: 'x' } }))).toBe(true);
    expect(esSinTablas(new HttpErrorResponse({ status: 403 }))).toBe(false);
    expect(esSinTablas(new Error('x'))).toBe(false);
  });
});
