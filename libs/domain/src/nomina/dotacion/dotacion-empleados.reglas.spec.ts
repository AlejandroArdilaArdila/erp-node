import { Decimal } from '@erp/shared';
import { evaluarEmpleado } from './dotacion-empleados.reglas.js';
import { leerConfig } from './dotacion-config.reglas.js';

const D = (v: string) => Decimal.desdeTexto(v);

describe('dotación: derecho del empleado', () => {
  const cx = {
    config: leerConfig(new Map([['NOMINA_DOTACION_ACTIVA', '1']])),
    contratos: [{ id: 1, label: 'Indefinido', por_defecto: true, aplica: true }],
    smmlv: { valor: D('1423500'), anio: 2026 },
    gruposCargo: new Map([['AUXILIAR', 1]]),
    fecha: '2026-04-30',
  };
  const base = {
    fk_user: 3,
    nombre: 'Ana',
    cedula: '1',
    job: ' auxiliar ',
    activo: true,
    salario: D('1500000'),
    fechaIngreso: '2026-01-30',
    tipoContrato: 1,
    aplicaManual: null,
    motivo: null,
    grupoManual: null,
    formaManual: null,
  };

  it('cumple contrato, tope de 2 SMMLV y 3 meses de antigüedad', () => {
    const e = evaluarEmpleado(base, cx);
    expect(e.criterios.map((c) => c.ok)).toEqual([true, true, true]);
    expect(e).toMatchObject({ aplica: true, cargo: 'AUXILIAR', fk_grupo: 1, fk_grupo_cargo: 1 });
  });

  it('salario sobre el tope, ingreso reciente o decisión manual', () => {
    expect(evaluarEmpleado({ ...base, salario: D('2847001') }, cx).aplica).toBe(false);
    expect(evaluarEmpleado({ ...base, fechaIngreso: '2026-01-31' }, cx).aplica).toBe(false);
    const manual = evaluarEmpleado(
      { ...base, salario: D('9000000'), aplicaManual: 'SI', grupoManual: 2, formaManual: 'VALE' },
      cx,
    );
    expect(manual).toMatchObject({ aplica: true, aplica_automatico: false, fk_grupo: 2 });
    expect(manual.forma_manual).toBe('VALE');
  });
});
