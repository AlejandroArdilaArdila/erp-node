import { BadRequestException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import {
  condicionesTerceros,
  type FiltroTerceros,
  type ListadoTercerosRepositorio,
} from './listado-terceros.repositorio.js';
import { ListadoTercerosService } from './listado-terceros.service.js';

const dialecto = new MySqlDialect();
const aSql = (filtros: FiltroTerceros[]) => dialecto.sqlToQuery(condicionesTerceros(filtros));

describe('condicionesTerceros (WHERE de la grilla)', () => {
  it('sin filtros: 1 = 1', () => {
    expect(aSql([]).sql).toBe('1 = 1');
  });

  it('valores de un filtro con OR y filtros con AND; todo como parámetros', () => {
    const q = aSql([
      { campo: 'ciudad', operador: 'igual', valores: ['Bogotá', 'Cali'] },
      { campo: 'nombre', operador: 'contiene', valores: ['pérez'] },
    ]);
    expect(q.sql).toBe(
      '(COALESCE(ciudad.ciudad, s.town) = ? OR COALESCE(ciudad.ciudad, s.town) = ?) AND (s.nom LIKE ?)',
    );
    expect(q.params).toEqual(['Bogotá', 'Cali', '%pérez%']);
  });

  it('regresión: % y _ del usuario son literales en LIKE (en el original eran comodines)', () => {
    expect(
      aSql([{ campo: 'nombre', operador: 'empiezaCon', valores: ['50%_a\\b'] }]).params,
    ).toEqual(['50\\%\\_a\\\\b%']);
  });

  it('fecha "igual" = todo el día, como rango sobre la columna (usa índice)', () => {
    const q = aSql([{ campo: 'fechaCreacion', operador: 'igual', valores: ['2026-11-30'] }]);
    expect(q.sql).toBe(
      '((s.datec >= CAST(? AS DATE) AND s.datec < DATE_ADD(CAST(? AS DATE), INTERVAL 1 DAY)))',
    );
    expect(q.params).toEqual(['2026-11-30', '2026-11-30']);
  });

  it('naturaleza: cliente incluye client = 3 (cliente y prospecto); valores desconocidos no filtran', () => {
    expect(
      aSql([{ campo: 'naturaleza', operador: 'igual', valores: ['cliente', 'proveedor'] }]).sql,
    ).toBe('(s.client IN (1, 3) OR s.fournisseur = 1)');
  });

  it('distinto en texto incluye los vacíos (NULL)', () => {
    expect(aSql([{ campo: 'correo', operador: 'distinto', valores: ['x'] }]).sql).toBe(
      '((s.email <> ? OR s.email IS NULL))',
    );
  });
});

const ALCANCE = { entidad: 1, comercial: null };

describe('ListadoTercerosService (validación de la consulta)', () => {
  const repo = { consultar: vi.fn(async () => ({ filas: [], total: 0 })) };
  const servicio = new ListadoTercerosService(repo as unknown as ListadoTercerosRepositorio);

  it('valores por defecto: página de 50 desde 0, orden por defecto y sin filtros', async () => {
    await servicio.consultar({}, ALCANCE);
    expect(repo.consultar).toHaveBeenLastCalledWith(
      {
        desde: 0,
        cantidad: 50,
        orden: null,
        filtros: [],
      },
      ALCANCE,
    );
  });

  it.each([
    [{ cantidad: 5001 }, 'más de 5.000 filas'],
    [{ desde: -1 }, 'desde negativo'],
    [{ orden: { campo: 's.nom; DROP TABLE x' } }, 'columna de orden fuera de la lista'],
    [{ orden: { campo: 'naturaleza' } }, 'orden por naturaleza'],
    [
      { filtros: [{ campo: 'pass', operador: 'igual', valores: ['x'] }] },
      'campo fuera de la lista',
    ],
    [{ filtros: [{ campo: 'nombre', operador: 'like', valores: ['x'] }] }, 'operador desconocido'],
    [
      { filtros: [{ campo: 'fechaCreacion', operador: 'igual', valores: ["2026-01-01' OR 1=1"] }] },
      'fecha inválida',
    ],
    [{ filtros: [{ campo: 'id', operador: 'igual', valores: ['abc'] }] }, 'número inválido'],
    [
      { filtros: [{ campo: 'naturaleza', operador: 'igual', valores: ['todos'] }] },
      'naturaleza desconocida',
    ],
    [{ filtros: [{ campo: 'nombre', operador: 'igual', valores: [] }] }, 'filtro sin valores'],
    [{ otro: 1 }, 'propiedad desconocida'],
  ] as Array<[unknown, string]>)('rechaza con 400: %j (%s)', async (entrada) => {
    await expect(servicio.consultar(entrada, ALCANCE)).rejects.toBeInstanceOf(BadRequestException);
  });
});
