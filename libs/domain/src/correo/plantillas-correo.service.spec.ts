import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { PlantillaFila } from './plantillas-correo.repositorio.js';
import { PlantillasCorreoService } from './plantillas-correo.service.js';
import { plantillaSugerida } from './plantillas-sugeridas.js';
import { TIPOS_CORREO } from './tipos-correo.js';
import { aplicarVariables, ejemplosDe, variablesSinValor } from './variables-correo.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const fila = (p: Partial<PlantillaFila>): PlantillaFila => ({
  id: 1,
  entidad: 1,
  tipoPlantilla: 'facture_send',
  nombre: 'Factura',
  asunto: 'Factura __REF__',
  contenido: '<p>Hola __TERCERO__</p>',
  adjuntar: true,
  predeterminada: false,
  activa: true,
  privada: false,
  idUsuario: null,
  posicion: 100,
  modulo: 'erp',
  ...p,
});

function crear(filas: PlantillaFila[] = []) {
  const repo = {
    deTipos: vi
      .fn()
      .mockImplementation((_e: number, _u: number, tipos: string[]) =>
        Promise.resolve(filas.filter((f) => tipos.includes(f.tipoPlantilla))),
      ),
    una: vi
      .fn()
      .mockImplementation((id: number) => Promise.resolve(filas.find((f) => f.id === id) ?? null)),
    nombreUsado: vi.fn().mockResolvedValue(false),
    crear: vi.fn().mockResolvedValue(50),
    editar: vi.fn(),
    eliminar: vi.fn(),
    fijarPredeterminada: vi.fn(),
    quitarPredeterminada: vi.fn(),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 11, 9, 30, 0) };
  return { s: new PlantillasCorreoService(repo as never, transacciones as never, reloj), repo };
}

describe('variables de correo', () => {
  it('reemplaza las nuestras, las de Dolibarr y las de la plantilla de factura de integros', () => {
    const valores = { REF: 'FE-1', TERCERO: 'Andina & Cía', EMPRESA: 'Mi empresa', TOTAL: '$ 10' };
    expect(
      aplicarVariables(
        '__REF__ · __THIRDPARTY_NAME__ · __[MAIN_INFO_SOCIETE_NOM]__ · _NUMERO_FACTURA_ · _VALOR_',
        valores,
        'html',
      ),
    ).toBe('FE-1 · Andina &amp; Cía · Mi empresa · FE-1 · $ 10');
  });

  it('en el asunto no escapa ni deja saltos de línea; las variables HTML no se escapan', () => {
    expect(aplicarVariables('Factura __REF__', { REF: 'A&B\nC' }, 'texto')).toBe('Factura A&B C');
    expect(
      aplicarVariables('__PROPAL_LINES_TABLE__', { PROPAL_LINES_TABLE: '<table></table>' }, 'html'),
    ).toBe('<table></table>');
  });

  it('deja como están las variables sin valor y las informa', () => {
    expect(aplicarVariables('Hola __NO_EXISTE__', {}, 'html')).toBe('Hola __NO_EXISTE__');
    expect(variablesSinValor('__REF__ __OTRA__ _VALOR_', { REF: 'x' })).toEqual([
      '__OTRA__',
      '_VALOR_',
    ]);
  });

  it('cada plantilla sugerida usa solo variables de su tipo', () => {
    for (const { tipo } of TIPOS_CORREO) {
      const p = plantillaSugerida(tipo);
      expect(variablesSinValor(`${p.asunto}\n${p.contenido}`, ejemplosDe(tipo))).toEqual([]);
    }
  });
});

describe('plantillas de correo', () => {
  it('solo el administrador las configura', async () => {
    await expect(crear().s.estado(CAJERO)).rejects.toMatchObject(e('Solo el administrador'));
    expect(() => crear().s.vistaPrevia(CAJERO, { tipo: 'factura' })).toThrow();
  });

  it('agrupa por tipo de documento (incluye las del ERP clásico y las de todos)', async () => {
    const t = crear([
      fila({ id: 1, tipoPlantilla: 'facture_send' }),
      fila({ id: 2, tipoPlantilla: 'all', nombre: 'PLANTILLA_FACTURA' }),
      fila({ id: 3, tipoPlantilla: 'propal', nombre: 'Vieja' }),
    ]);
    const r = await t.s.estado(ADMIN);
    const de = (tipo: string) => r.tipos.find((x) => x.tipo === tipo)!.plantillas.map((p) => p.id);
    expect(de('factura')).toEqual([1]);
    expect(de('todos')).toEqual([2]);
    expect(de('presupuesto')).toEqual([3]);
  });

  it('crea con el tipo del ERP clásico y deja una sola predeterminada', async () => {
    const t = crear();
    await t.s.crear(ADMIN, {
      tipo: 'recibo_caja',
      nombre: 'Recibo',
      asunto: 'Recibo __REF__\n',
      contenido: '<p>x</p>',
      predeterminada: true,
    });
    expect(t.repo.crear).toHaveBeenCalledWith(
      {},
      1,
      1,
      expect.objectContaining({ tipoPlantilla: 'erp_recibo_caja_send', asunto: 'Recibo __REF__' }),
      '2026-12-11 09:30:00',
    );
    expect(t.repo.fijarPredeterminada).toHaveBeenCalledWith({}, 1, 'erp_recibo_caja_send', 50);
  });

  it('una privada o inactiva no queda predeterminada; al editar deja de serlo', async () => {
    const t = crear([fila({ id: 4, predeterminada: true })]);
    await t.s.editar(ADMIN, 4, {
      tipo: 'factura',
      nombre: 'Factura',
      asunto: 'x',
      contenido: 'y',
      predeterminada: true,
      activa: false,
    });
    expect(t.repo.fijarPredeterminada).not.toHaveBeenCalled();
    expect(t.repo.quitarPredeterminada).toHaveBeenCalledWith({}, 4);
  });

  it('valida los datos y no edita plantillas de otros módulos', async () => {
    const t = crear([fila({ id: 9, tipoPlantilla: 'member' })]);
    await expect(
      t.s.crear(ADMIN, { tipo: 'factura', nombre: '', asunto: 'a', contenido: 'b' }),
    ).rejects.toMatchObject(e('Escriba el nombre'));
    await expect(t.s.eliminar(ADMIN, 9)).rejects.toMatchObject(e('no existe'));
  });

  it('vista previa con ejemplos y aviso de variables desconocidas', () => {
    const r = crear().s.vistaPrevia(ADMIN, {
      tipo: 'factura',
      asunto: 'Factura __REF__ (__FECHA_HOY__)',
      contenido: '<p>__TERCERO__ debe __SALDO__ __RARA__</p>',
    });
    expect(r.asunto).toBe('Factura FE-1001 (11/12/2026)');
    expect(r.html).toBe('<p>Comercializadora Andina S.A.S. debe $ 1.250.000 __RARA__</p>');
    expect(r.desconocidas).toEqual(['__RARA__']);
  });

  it('componer: la elegida, si no la predeterminada, si no la primera, si no la sugerida', async () => {
    const valores = { REF: 'FE-9', TERCERO: 'Andina', TOTAL: '$ 5.000' };
    const t = crear([
      fila({ id: 1, nombre: 'Primera', asunto: 'Primera __REF__' }),
      fila({ id: 2, nombre: 'Pred', asunto: 'Pred __REF__', predeterminada: true }),
      fila({ id: 3, tipoPlantilla: 'all', asunto: 'Todos __TOTAL_TTC_FMT__' }),
    ]);
    expect((await t.s.componer(1, 1, 'factura', null, valores)).asunto).toBe('Pred FE-9');
    expect((await t.s.componer(1, 1, 'factura', 3, valores)).asunto).toBe('Todos 5.000');
    await expect(t.s.componer(1, 1, 'factura', 99, valores)).rejects.toMatchObject(
      e('no existe o está inactiva'),
    );
    const sinNinguna = await crear().s.componer(1, 1, 'egreso', null, {
      ...valores,
      EMPRESA: 'Mi empresa',
    });
    expect(sinNinguna).toMatchObject({
      asunto: 'Comprobante de pago FE-9 - Mi empresa',
      idPlantilla: null,
      adjuntar: true,
    });
    expect(sinNinguna.html).toContain('<strong>Andina</strong>');
  });

  it('componer: una plantilla del ERP clásico en texto plano pasa a párrafos, con la firma HTML', async () => {
    const t = crear([
      fila({
        id: 4,
        tipoPlantilla: 'propal_send',
        asunto: 'Propuesta __REF__',
        contenido:
          'Hola __THIRDPARTY_NAME__\n\nAdjunto la propuesta __REF__\n\n__SENDEREMAIL_SIGNATURE__',
      }),
    ]);
    const r = await t.s.componer(1, 1, 'presupuesto', 4, {
      REF: 'PR-1',
      TERCERO: 'A & B',
      USER_SIGNATURE: '<p>Ana<br>Ventas</p>',
    });
    expect(r.html).toBe(
      '<p>Hola A &amp; B</p>\n<p>Adjunto la propuesta PR-1</p>\n<p><p>Ana<br>Ventas</p></p>',
    );
  });
});
