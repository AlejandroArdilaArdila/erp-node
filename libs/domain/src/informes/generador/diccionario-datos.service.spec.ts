import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type {
  CampoDiccionario,
  DiccionarioDatosRepositorio,
} from './diccionario-datos.repositorio.js';
import { DiccionarioDatosService } from './diccionario-datos.service.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'a', nombre: 'A', admin: true, entity: 1 };
const ANA: UsuarioAutenticado = { id: 5, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

const campo = (nombre: string, o: Partial<CampoDiccionario> = {}): CampoDiccionario => ({
  nombre,
  tipo: 'varchar(30)',
  pk: false,
  nulo: true,
  id: null,
  alias: '',
  descripcion: '',
  visible: true,
  orden: 0,
  formato: '',
  fija: '',
  ancho: 0,
  ...o,
});

function crear() {
  const repo = {
    tablas: vi.fn(async () => [
      {
        nombre: 'llx_facture',
        id: 3,
        alias: 'Facturas',
        descripcion: null,
        palabrasClaveIa: null,
        visible: true,
      },
      {
        nombre: 'llx_const',
        id: null,
        alias: null,
        descripcion: null,
        palabrasClaveIa: null,
        visible: false,
      },
    ]),
    tabla: vi.fn(async (n: string) =>
      n === 'llx_facture'
        ? {
            nombre: n,
            id: 3,
            alias: 'Facturas',
            descripcion: null,
            palabrasClaveIa: null,
            visible: true,
          }
        : null,
    ),
    campos: vi.fn(async () => [campo('ref'), campo('total_ttc'), campo('pass')]),
    guardarTabla: vi.fn(async () => 3),
    guardarCampo: vi.fn(async () => undefined),
    quitarCampo: vi.fn(async () => undefined),
  };
  const tx = {};
  const transacciones = {
    ejecutar: vi.fn(async (trabajo: (t: unknown) => Promise<unknown>) => trabajo(tx)),
  };
  const s = new DiccionarioDatosService(
    repo as unknown as DiccionarioDatosRepositorio,
    transacciones as unknown as TransaccionesLegado,
  );
  return { s, repo, transacciones };
}

const estado = async (p: Promise<unknown>) => {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
};

describe('DiccionarioDatosService', () => {
  it('no lista tablas protegidas ni muestra columnas protegidas', async () => {
    const { s } = crear();
    expect((await s.tablas()).map((t) => t.nombre)).toEqual(['llx_facture']);
    expect((await s.detalle('llx_facture')).campos.map((c) => c.nombre)).toEqual([
      'ref',
      'total_ttc',
    ]);
    expect(await estado(s.detalle('llx_const'))).toBe(404);
    expect(await estado(s.detalle('llx_no_existe'))).toBe(404);
  });

  it('solo un administrador o quien pueda actualizar todas cambia el diccionario', async () => {
    const { s, repo } = crear();
    expect(await estado(s.guardar(ANA, 'llx_facture', {}, false))).toBe(403);
    expect(repo.guardarTabla).not.toHaveBeenCalled();
    expect(await estado(s.guardar(ANA, 'llx_facture', {}, true))).toBe(0);
  });

  it('guarda en una transacción; quita los campos sin datos y conserva los ocultos', async () => {
    const { s, repo, transacciones } = crear();
    await s.guardar(
      ADMIN,
      'llx_facture',
      {
        alias: '',
        campos: [
          { nombre: 'ref', alias: 'Factura' },
          { nombre: 'total_ttc', visible: false },
        ],
      },
      false,
    );
    expect(transacciones.ejecutar).toHaveBeenCalledTimes(1);
    expect(repo.guardarTabla).toHaveBeenCalledWith(
      {},
      'llx_facture',
      expect.objectContaining({ alias: 'llx_facture' }),
      1,
    );
    expect(repo.guardarCampo).toHaveBeenCalledWith(
      {},
      3,
      expect.objectContaining({ nombre: 'ref', alias: 'Factura' }),
      1,
    );
    // Regresión: en Dolibarr un campo oculto sin otros datos se borraba (y volvía a verse).
    expect(repo.guardarCampo).toHaveBeenCalledWith(
      {},
      3,
      expect.objectContaining({ nombre: 'total_ttc', visible: false, alias: 'total_ttc' }),
      1,
    );
    await s.guardar(ADMIN, 'llx_facture', { campos: [{ nombre: 'ref' }] }, false);
    expect(repo.quitarCampo).toHaveBeenCalledWith({}, 3, 'ref');
  });

  it('rechaza columnas que no existen o protegidas, y formatos desconocidos', async () => {
    const { s } = crear();
    expect(
      await estado(s.guardar(ADMIN, 'llx_facture', { campos: [{ nombre: 'x' }] }, false)),
    ).toBe(400);
    expect(
      await estado(
        s.guardar(ADMIN, 'llx_facture', { campos: [{ nombre: 'pass', alias: 'p' }] }, false),
      ),
    ).toBe(400);
    expect(
      await estado(
        s.guardar(ADMIN, 'llx_facture', { campos: [{ nombre: 'ref', formato: 'raro' }] }, false),
      ),
    ).toBe(400);
  });
});
