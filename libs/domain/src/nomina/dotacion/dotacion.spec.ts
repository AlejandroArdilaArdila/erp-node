import { Decimal } from '@erp/shared';
import {
  claveStock,
  contratosConDerecho,
  type ContextoRegistro,
  type DetalleEntrega,
  diferenciasStock,
  type Entrega,
  evaluarEmpleado,
  extensionActa,
  fechasSugeridas,
  leerConfig,
  mesesAntes,
  planRegistro,
  productoPara,
  proximaFechaLimite,
  resumenPazYSalvo,
  validarConfig,
} from './dotacion.js';

const D = (v: string) => Decimal.desdeTexto(v);

const entrega = (e: Partial<Entrega> = {}): Entrega => ({
  rowid: 10,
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
  elementos: 'Camisa x3 (M)',
  sin_medida: 0,
  tiene_acta: 0,
  acta_firmada: 0,
  devoluciones: '',
  fk_entrepot: null,
  bodega: '',
  ...e,
});

const det = (d: Partial<DetalleEntrega> = {}): DetalleEntrega => ({
  rowid: 31,
  label: 'Camisa',
  tipo: 'LEY',
  tipo_medida: 'CAMISA',
  tipo_medida_label: 'Camisa',
  medida: 'M',
  cantidad: 3,
  entregado: 0,
  fk_elemento: 4,
  fk_product: null,
  producto_ref: '',
  devuelto: 0,
  ...d,
});

const contexto = (c: Partial<ContextoRegistro> = {}): ContextoRegistro => ({
  entrega: entrega(),
  detalle: [det()],
  hoy: '2026-04-20',
  idAutor: 9,
  yaMovida: false,
  inventario: {
    activo: true,
    bodegaDefecto: 1,
    bodegas: [1, 2],
    productos: new Map([
      [
        4,
        [
          { medida: 'M', fk_product: 50, ref: 'CAM-M', label: 'Camisa M' },
          { medida: 'L', fk_product: 51, ref: 'CAM-L', label: 'Camisa L' },
        ],
      ],
    ]),
  },
  emisores: [7],
  ...c,
});

describe('dotación: fechas', () => {
  it('mesesAntes ajusta al último día del mes (Dolibarr se desbordaba al mes siguiente)', () => {
    expect(mesesAntes('2026-05-31', 3)).toBe('2026-02-28');
    expect(mesesAntes('2026-03-15', 3)).toBe('2025-12-15');
    expect(mesesAntes('2024-05-31', 3)).toBe('2024-02-29');
  });

  it('próxima fecha límite y fechas sugeridas sin las ya abiertas ni las muy viejas', () => {
    expect(proximaFechaLimite(['04-30', '08-31', '12-20'], '2026-09-01')).toBe('2026-12-20');
    expect(proximaFechaLimite(['04-30', '08-31', '12-20'], '2026-12-21')).toBe('2027-04-30');
    const s = fechasSugeridas(['04-30', '08-31', '12-20'], ['2026-08-31'], '2026-09-10');
    expect(s.map((x) => x.fecha)).toEqual(['2026-12-20', '2027-04-30', '2027-08-31', '2027-12-20']);
  });
});

describe('dotación: configuración', () => {
  it('lee las constantes con los valores por defecto de Dolibarr', () => {
    const c = leerConfig(new Map());
    expect(c).toMatchObject({
      activa: 0,
      forma: 'TARJETA',
      tope_smmlv: '2',
      meses_minimos: 3,
      fechas: ['04-30', '08-31', '12-20'],
      contratos: null,
      moduloStock: false,
      contabilizarAuto: false,
    });
    const c2 = leerConfig(
      new Map([
        ['NOMINA_DOTACION_ACTIVA', '1'],
        ['NOMINA_DOTACION_FORMA', 'FISICA'],
        ['NOMINA_DOTACION_CONTRATOS', '1,3'],
        ['MAIN_MODULE_STOCK', '1'],
        ['INTEGROS_STOCK_CONTABILIZAR_AUTO', '1'],
      ]),
    );
    expect(c2).toMatchObject({
      activa: 1,
      forma: 'FISICA',
      contratos: [1, 3],
      contabilizarAuto: true,
    });
  });

  it('contratos con derecho: por defecto todos menos prestación, honorarios y aprendizaje', () => {
    const filas = [
      { id: 1, descripcion: 'Término indefinido' },
      { id: 2, descripcion: 'Prestación de servicios' },
      { id: 3, descripcion: 'Contrato de aprendizaje' },
    ];
    expect(contratosConDerecho(filas, null).map((c) => c.aplica)).toEqual([true, false, false]);
    expect(contratosConDerecho(filas, [2]).map((c) => c.aplica)).toEqual([false, true, false]);
  });

  it('validarConfig rechaza una forma inválida sin escribir nada', () => {
    const r = validarConfig({ activa: 1, forma: 'EFECTIVO' });
    expect(r.ok).toBe(false);
  });
});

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

describe('dotación: inventario', () => {
  it('productoPara: la talla, la de cualquier talla, 0 sin productos y -1 si falta', () => {
    const prods = [
      { medida: 'M', fk_product: 50, ref: 'A', label: 'A' },
      { medida: '', fk_product: 60, ref: 'B', label: 'B' },
    ];
    expect(productoPara(prods, 'm')).toBe(50);
    expect(productoPara(prods, 'XL')).toBe(60);
    expect(productoPara([], 'M')).toBe(0);
    expect(productoPara([prods[0]], 'L')).toBe(-1);
  });

  it('diferenciasStock: solo lo que falta mover, ordenado por producto', () => {
    const actual = new Map([
      [claveStock(51, 1), D('-3')],
      [claveStock(50, 1), D('-2')],
    ]);
    const deseado = new Map([
      [claveStock(50, 1), D('-2')],
      [claveStock(52, 1), D('-1')],
    ]);
    expect(
      diferenciasStock(actual, deseado).map((x) => [x.producto, x.bodega, x.cantidad.toString()]),
    ).toEqual([
      [51, 1, '3'],
      [52, 1, '-1'],
    ]);
  });
});

describe('dotación: registro de una entrega', () => {
  it('física con inventario: saca el producto de cada talla y guarda la talla en la ficha', () => {
    const r = planRegistro(
      {
        estado: 'ENTREGADO',
        fecha_entrega: '2026-04-20',
        detalle: [{ rowid: 31, entregado: 1, cantidad: 2, medida: 'l' }],
      },
      contexto(),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.cambios).toMatchObject({
      estado: 'ENTREGADO',
      fechaEntrega: '2026-04-20',
      fkUserEntrega: 9,
      fkEntrepot: 1,
      valor: '0',
    });
    expect(r.valor.detalle).toEqual([
      { det: 31, entregado: true, cantidad: 2, medida: 'L', producto: 51 },
    ]);
    expect(r.valor.medidas).toEqual([['CAMISA', 'L']]);
    expect(
      [...(r.valor.deseado ?? new Map<string, Decimal>())].map(([k, v]) => [k, v.toString()]),
    ).toEqual([['51|1', '-2']]);
  });

  it('de nuevo pendiente con inventario movido: lo deseado queda vacío (se devuelve todo)', () => {
    const r = planRegistro(
      { estado: 'PENDIENTE' },
      contexto({ entrega: entrega({ estado: 'ENTREGADO' }), yaMovida: true }),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.deseado?.size).toBe(0);
    expect(r.valor.limpiarProductos).toBe(true);
    expect(r.valor.cambios).toMatchObject({ estado: 'PENDIENTE', fechaEntrega: null });
  });

  it('errores: fecha futura, sin talla, talla sin producto, bodega cerrada, devoluciones', () => {
    const ok = { estado: 'ENTREGADO', fecha_entrega: '2026-04-20' };
    const err = (d: Record<string, unknown>, c = contexto()) => {
      const r = planRegistro(d, c);
      return r.ok ? null : r.error;
    };
    expect(err({ ...ok, fecha_entrega: '2026-04-21' })).toBe(
      'La fecha de entrega no puede ser futura.',
    );
    expect(err({ ...ok, detalle: [{ rowid: 31, entregado: 1, medida: '' }] })).toBe(
      'Falta la talla de Camisa.',
    );
    expect(err({ ...ok, detalle: [{ rowid: 31, entregado: 1, medida: 'XL' }] })).toContain(
      'No hay producto del inventario para Camisa talla XL',
    );
    expect(
      err({ ...ok, fk_entrepot: 8, detalle: [{ rowid: 31, entregado: 1, medida: 'M' }] }),
    ).toBe('La bodega elegida no existe o está cerrada.');
    expect(err({ ...ok, detalle: [{ rowid: 31, entregado: 0 }] })).toBe(
      'Marca al menos un elemento entregado.',
    );
    expect(err({ estado: 'NO_ENTREGADO', motivo: 'no' })).toBe('Escribe por qué no se entregó.');
    expect(err(ok, contexto({ entrega: entrega({ devoluciones: '1 Camisa' }) }))).toContain(
      'tiene devoluciones registradas',
    );
  });

  it('vale o tarjeta: emisor activo y valor positivo; sin tocar el inventario', () => {
    const c = contexto({ entrega: entrega({ forma_entrega: 'TARJETA' }), detalle: [] });
    const r = planRegistro(
      {
        estado: 'ENTREGADO',
        fecha_entrega: '2026-04-20',
        fk_emisor: 7,
        valor: '150000.004',
        referencia: ' 99 ',
      },
      c,
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.cambios).toMatchObject({ fkEmisor: 7, valor: '150000', referencia: '99' });
    expect(r.valor.deseado).toBeNull();
    const sinEmisor = planRegistro(
      { estado: 'ENTREGADO', fecha_entrega: '2026-04-20', valor: 1 },
      c,
    );
    expect(sinEmisor).toEqual({ ok: false, error: 'Elige el emisor de la tarjeta.' });
  });
});

describe('dotación: acta y paz y salvo', () => {
  it('extensionActa por los primeros bytes', () => {
    expect(extensionActa(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(extensionActa(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(extensionActa(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe('png');
    expect(extensionActa(Buffer.from('GIF89a'))).toBeNull();
  });

  it('resumen del paz y salvo: recibidas, pendientes y no entregadas', () => {
    const r = resumenPazYSalvo(true, [
      {
        periodo: 'Abril 2026',
        entrega: entrega({ estado: 'ENTREGADO', fecha_entrega: '2026-04-20' }),
      },
      { periodo: 'Agosto 2026', entrega: entrega() },
    ]);
    expect(r.vars['[DOTACION_ESTADO]']).toBe('Tiene dotación pendiente');
    expect(r.vars['[DOTACION_PENDIENTES]']).toBe('Agosto 2026');
    expect(r.vars['[DOTACION_RESUMEN]']).toBe(
      'Dotación: recibió la dotación de Abril 2026 (física, 20/04/2026); queda pendiente la de Agosto 2026.',
    );
    expect(r.listas[0]?.filas).toHaveLength(2);
    expect(resumenPazYSalvo(false, []).vars['[DOTACION_RESUMEN]']).toBe('');
    expect(resumenPazYSalvo(true, []).vars['[DOTACION_ESTADO]']).toBe('A paz y salvo en dotación');
  });
});
