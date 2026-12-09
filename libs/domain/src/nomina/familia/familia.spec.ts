import { leerPrimeraHojaXlsx, crearXlsx } from '@erp/shared';
import {
  agrupar,
  columnasExcel,
  edad,
  type FilaFamiliaBd,
  filaListado,
  filtroListado,
  hojaContactos,
  persona,
  validarPersona,
  variablesFamilia,
} from './familia.js';

const HOY = '2026-12-09';

const fila = (sobre: Partial<FilaFamiliaBd> = {}): FilaFamiliaBd => ({
  rowid: 1,
  fk_user: 3,
  tipo: 'EMERGENCIA',
  nombre: 'María Pérez',
  parentesco: 'Madre',
  tipo_referencia: null,
  tipo_documento: null,
  documento: null,
  fecha_nacimiento: null,
  telefono: '3001234567',
  telefono2: null,
  direccion: null,
  ocupacion: null,
  principal: 1,
  dependiente: 0,
  observaciones: null,
  ...sobre,
});

const error = (
  d: Record<string, unknown>,
  existente: { fkUser: number; tipo: string } | null = null,
) => {
  const r = validarPersona(d, existente, HOY);
  return r.ok ? null : r.error;
};

describe('familia del empleado', () => {
  it('edad en años cumplidos', () => {
    expect(edad('2010-12-09', HOY)).toBe(16);
    expect(edad('2010-12-10', HOY)).toBe(15);
    expect(edad('2020-02-29', '2021-02-28')).toBe(0);
    expect(edad(null, HOY)).toBeNull();
  });

  it('valida como NominaFamilia::guardar', () => {
    const base = { fk_user: 3, tipo: 'EMERGENCIA', nombre: 'Ana Ruiz', parentesco: 'Madre' };
    expect(error({ ...base, fk_user: 0 })).toBe('Falta el empleado.');
    expect(error({ ...base, tipo: 'OTRO' })).toBe('El tipo de registro no es válido.');
    expect(error({ ...base, nombre: ' Al ' })).toBe('Escribe el nombre completo.');
    expect(error({ ...base, parentesco: '' })).toBe('Indica el parentesco.');
    expect(error({ ...base, telefono: '300-abc' })).toMatch(/solo puede tener números/);
    expect(error(base)).toBe('Escribe al menos un número de teléfono.');
    expect(error({ ...base, telefono: '+57 (300) 123-4567 ext. 12' })).toBeNull();
    const cargo = { fk_user: 3, tipo: 'CARGO', nombre: 'Luis Ruiz', parentesco: 'Hijo(a)' };
    expect(error({ ...cargo, fecha_nacimiento: '2026-02-30' })).toBe(
      'La fecha de nacimiento no es válida.',
    );
    expect(error({ ...cargo, fecha_nacimiento: '2026-12-10' })).toBe(
      'La fecha de nacimiento no puede ser futura.',
    );
    const ref = { fk_user: 3, tipo: 'REFERENCIA', nombre: 'Pedro Gil', telefono: '311' };
    expect(error(ref)).toBe('Indica si la referencia es familiar o personal.');
    expect(error({ ...ref, tipo_referencia: 'PERSONAL' })).toMatch(/relación con el empleado/);
    expect(error({ ...ref, tipo_referencia: 'FAMILIAR' })).toBe('Indica el parentesco.');
  });

  it('al editar mandan el empleado y el tipo guardados; limpia campos por tipo', () => {
    const r = validarPersona(
      {
        fk_user: 99,
        tipo: 'REFERENCIA',
        nombre: '  Luis Ruiz  ',
        parentesco: 'Hijo(a)',
        fecha_nacimiento: '2015-01-01',
        tipo_documento: 'XX',
        ocupacion: 'Estudiante',
        principal: 1,
        dependiente: '1',
      },
      { fkUser: 3, tipo: 'CARGO' },
      HOY,
    );
    expect(r).toMatchObject({
      ok: true,
      datos: {
        fkUser: 3,
        tipo: 'CARGO',
        nombre: 'Luis Ruiz',
        fechaNacimiento: '2015-01-01',
        tipoDocumento: null,
        ocupacion: null,
        principal: false,
        dependiente: true,
      },
    });
  });

  it('agrupa, arma el listado y las variables de documentos', () => {
    const fam = agrupar(
      [
        fila(),
        fila({ rowid: 2, tipo: 'CARGO', parentesco: 'Hijo(a)', fecha_nacimiento: '2015-01-01' }),
        fila({ rowid: 3, tipo: 'CARGO', parentesco: 'Madre', principal: 0, dependiente: 1 }),
        fila({ rowid: 4, tipo: 'REFERENCIA', tipo_referencia: 'PERSONAL', parentesco: 'Amigo(a)' }),
        fila({ rowid: 5, tipo: 'RARO' }),
      ],
      HOY,
    );
    expect(fam.CARGO[0]).toMatchObject({ edad: 11, tipo_label: 'Hijo o persona a cargo' });
    expect(variablesFamilia(fam)).toEqual({
      '[CONTACTO_EMERGENCIA]': 'María Pérez (Madre)',
      '[TELEFONO_EMERGENCIA]': '3001234567',
      '[NUMERO_HIJOS]': '1',
      '[PERSONAS_A_CARGO]': '2',
    });
    const emp = {
      fk_user: 3,
      firstname: 'Ana',
      lastname: 'Ruiz',
      job: 'Cajera',
      statut: 0,
      personal_mobile: '',
      user_mobile: '315',
      cedula: '123',
    };
    expect(filaListado(emp, fam.REFERENCIA[0] ?? null)).toMatchObject({
      empleado: 'Ana Ruiz',
      celular_empleado: '315',
      estado_empleado: 'Retirado',
      parentesco: 'Personal · Amigo(a)',
      principal_txt: '',
    });
    expect(filaListado(emp, null)).toMatchObject({
      rowid: 3,
      tipo_label: 'Sin contacto de emergencia',
    });
    expect(filaListado(emp, persona(fila(), HOY))).toMatchObject({ principal_txt: 'Sí' });
  });

  it('filtro del listado y columnas del Excel', () => {
    expect(filtroListado('CARGO')).toBe('CARGO');
    expect(filtroListado('SIN_EMERGENCIA')).toBe('SIN_EMERGENCIA');
    expect(filtroListado('x')).toBe('TODOS');
    const cols = columnasExcel([
      { dataField: 'empleado', label: 'Empleado', width: 140 },
      { dataField: 'fecha_nacimiento', label: '' },
      { dataField: 'DROP TABLE' },
      'x',
    ]);
    expect(cols.map((c) => c.dataField)).toEqual(['empleado', 'fecha_nacimiento']);
    const hoja = hojaContactos(cols, [{ empleado: 'Ana', fecha_nacimiento: '2015-01-02' }]);
    expect(leerPrimeraHojaXlsx(crearXlsx([hoja]))).toEqual([
      ['Empleado', 'fecha_nacimiento'],
      ['Ana', '02/01/2015'],
    ]);
  });
});
