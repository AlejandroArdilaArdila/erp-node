import { API, col, lista, total } from './comunes-informes';
import { fechaCorta, MESES } from './formato-informe';
import type { InformesApi } from './informes-api';
import type { ColumnaInforme, DefInforme, DetalleInforme, ParametroInforme } from './informes-def';

const E = `${API}/edades`;

type Lado = 'clientes' | 'proveedores';
type Fila = Record<string, unknown>;

const PERMISO: Record<Lado, string> = {
  clientes: 'informes.informes.ver_informe_edades_terceros',
  proveedores: 'informes.informes.ver_informe_edades_proveedor',
};
const QUIEN: Record<Lado, string> = { clientes: 'Cliente', proveedores: 'Proveedor' };

const corte: ParametroInforme = {
  clave: 'fechaCorte',
  etiqueta: 'Fecha de corte',
  tipo: 'fecha',
  ayuda: 'Vacía = hoy; una fecha pasada reconstruye la cartera a ese día',
};

const EDADES: ColumnaInforme[] = [
  col('valor1a30', '1 a 30 días', 'moneda'),
  col('valor31a60', '31 a 60 días', 'moneda'),
  col('valor61a90', '61 a 90 días', 'moneda'),
  col('valorMas90', 'Más de 90 días', 'moneda'),
];
const TOTALES_EDADES = [
  total('valor1a30', '1–30'),
  total('valor31a60', '31–60'),
  total('valor61a90', '61–90'),
  total('valorMas90', '+90'),
];

/** "Mar 2026" de 'YYYY-MM'. */
const mesCorto = (ym: unknown): string => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym ?? ''));
  return m ? `${MESES[Number(m[2]) - 1]!.slice(0, 3)} ${m[1]}` : String(ym ?? '');
};

/** Ficha del tercero (GET …/terceros/:id): datos, resumen, pagos de 12 meses y movimiento mensual. */
async function fichaTercero(
  api: InformesApi,
  lado: Lado,
  id: unknown,
  fechaCorte: unknown,
): Promise<DetalleInforme> {
  if (!id) throw new Error('La fila no tiene tercero.');
  const r = await api.get<{
    corte: string;
    tercero: Fila;
    resumen: Fila | null;
    pagos: Fila[];
    mensual: Fila[];
  }>(`${E}/${lado}/terceros/${id}`, { fechaCorte: (fechaCorte as string | null) ?? null });
  const t = r.tercero;
  const s = r.resumen ?? {};
  return {
    titulo: String(t['nombre'] ?? QUIEN[lado]),
    subtitulo: `Cartera al ${fechaCorta(r.corte)}`,
    resumen: [
      { etiqueta: 'Identificación', valor: t['identificacion'], tipo: 'texto' },
      { etiqueta: 'Teléfono', valor: t['telefono'], tipo: 'texto' },
      { etiqueta: 'Correo', valor: t['correo'], tipo: 'texto' },
      { etiqueta: 'Ciudad', valor: t['ciudad'], tipo: 'texto' },
      { etiqueta: 'Condición de pago', valor: t['condicionPago'], tipo: 'texto' },
      { etiqueta: 'Medio de pago', valor: t['medioPago'], tipo: 'texto' },
      ...(lado === 'clientes'
        ? [{ etiqueta: 'Cupo', valor: t['cupo'], tipo: 'moneda' as const }]
        : []),
      { etiqueta: 'Saldo', valor: s['saldo'] ?? '0', tipo: 'moneda' },
      { etiqueta: 'Vencido', valor: s['vencido'] ?? '0', tipo: 'moneda' },
      { etiqueta: 'Mayor mora (días)', valor: s['mayorMora'], tipo: 'entero' },
      { etiqueta: 'Calificación', valor: s['calificacion'], tipo: 'texto' },
      { etiqueta: 'Días de pago', valor: s['diasPago'], tipo: 'entero' },
    ],
    secciones: [
      {
        titulo: 'Pagos de los últimos 12 meses',
        columnas: [
          { campo: 'fechaPago', titulo: 'Fecha', tipo: 'fecha' },
          { campo: 'pago', titulo: 'Pago', tipo: 'texto', ancho: 130 },
          { campo: 'documento', titulo: 'Documento', tipo: 'texto', ancho: 140 },
          { campo: 'fechaDocumento', titulo: 'Fecha documento', tipo: 'fecha' },
          { campo: 'vencimiento', titulo: 'Vencimiento', tipo: 'fecha' },
          { campo: 'diasDesdeFactura', titulo: 'Días desde factura', tipo: 'entero' },
          { campo: 'diasVsVencimiento', titulo: 'Días vs. vencimiento', tipo: 'entero' },
          { campo: 'valor', titulo: 'Valor', tipo: 'moneda' },
          { campo: 'medio', titulo: 'Medio', tipo: 'texto', ancho: 130 },
          { campo: 'origen', titulo: 'Origen', tipo: 'texto', ancho: 170 },
        ],
        filas: r.pagos,
      },
      {
        titulo: 'Movimiento mensual',
        columnas: [
          { campo: 'mes', titulo: 'Mes', tipo: 'texto', ancho: 110 },
          { campo: 'facturado', titulo: 'Facturado', tipo: 'moneda' },
          { campo: 'notas', titulo: 'Notas crédito', tipo: 'moneda' },
          { campo: 'pagado', titulo: 'Pagado', tipo: 'moneda' },
        ],
        filas: r.mensual.map((m) => ({ ...m, mes: mesCorto(m['mes']) })),
      },
    ],
  };
}

function porDocumento(lado: Lado): DefInforme {
  const proveedores = lado === 'proveedores';
  return {
    clave: `cartera-${lado}-documentos`,
    titulo: proveedores ? 'Cuentas por pagar por documento' : 'Cartera por documento',
    grupo: 'Cartera',
    icono: proveedores ? 'receipt' : 'request_quote',
    permiso: PERMISO[lado],
    descripcion: `Edades de ${proveedores ? 'las facturas de proveedor' : 'las facturas de venta'} con saldo al corte. Clic en una fila para ver la ficha del ${QUIEN[lado].toLowerCase()}.`,
    consulta: `${E}/${lado}/consulta`,
    parametros: [corte],
    columnas: [
      col('tercero', QUIEN[lado], 'texto', { ancho: 220, enlace: true }),
      col('identificacion', 'Identificación', 'texto', { ancho: 130 }),
      col('documento', 'Documento', 'texto', { ancho: 140 }),
      ...(proveedores ? [col('refProveedor', 'Factura del proveedor', 'texto', { ancho: 150 })] : []),
      col('cuenta', 'Cuenta', 'texto', { ancho: 110, visible: false }),
      col('fecha', 'Fecha', 'fecha'),
      col('fechaVencimiento', 'Vencimiento', 'fecha'),
      col('diasMora', 'Días de mora', 'entero'),
      col('valor', 'Saldo', 'moneda'),
      col('abono', 'Abonos', 'moneda'),
      col('valorVencido', 'Vencido', 'moneda'),
      ...EDADES,
      lista('estado', 'Estado', ['Pendiente de pago', 'Pago parcial', 'Sin aplicar', 'Aplicada parcialmente'], {
        ancho: 160,
      }),
    ],
    totales: [total('valor', 'Saldo'), ...TOTALES_EDADES],
    orden: { campo: 'diasMora', descendente: true },
    url: (f) =>
      f['idDocumento'] ? `/v/${proveedores ? 'facturas-proveedor' : 'facturas'}/${f['idDocumento']}` : null,
    detalle: (api, f, p) => fichaTercero(api, lado, f['idTercero'], p['fechaCorte']),
  };
}

function porTercero(lado: Lado): DefInforme {
  const proveedores = lado === 'proveedores';
  return {
    clave: `cartera-${lado}-terceros`,
    titulo: proveedores ? 'Cuentas por pagar por proveedor' : 'Cartera por cliente',
    grupo: 'Cartera',
    icono: proveedores ? 'store' : 'account_balance_wallet',
    permiso: PERMISO[lado],
    descripcion: `Saldo, vencido, edades, calificación y comportamiento de pago de cada ${QUIEN[lado].toLowerCase()}. Clic en una fila para ver su ficha.`,
    consulta: `${E}/${lado}/por-tercero`,
    parametros: [corte],
    columnas: [
      col('tercero', QUIEN[lado], 'texto', { ancho: 220 }),
      col('identificacion', 'Identificación', 'texto', { ancho: 130 }),
      col('documentos', 'Documentos', 'entero'),
      col('saldo', 'Saldo', 'moneda'),
      col('porVencer', 'Por vencer', 'moneda'),
      col('vencido', 'Vencido', 'moneda'),
      col('notas', 'Notas sin aplicar', 'moneda'),
      col('pctVencido', 'Vencido %', 'porcentaje', { ancho: 110 }),
      ...EDADES,
      col('mayorMora', 'Mayor mora', 'entero'),
      col('proximoVencimiento', 'Próximo vencimiento', 'fecha', { ancho: 140 }),
      lista('calificacion', 'Calificación', ['A', 'B', 'C', 'D'], { ancho: 110 }),
      col('facturado12m', 'Facturado 12 meses', 'moneda', { ancho: 150 }),
      col('pagado12m', 'Pagado 12 meses', 'moneda', { ancho: 150 }),
      col('plazoPromedio', 'Plazo promedio', 'entero', { ancho: 120 }),
      col('diasPago', 'Días de pago', 'entero'),
      col('ultimaFactura', 'Última factura', 'fecha'),
      col('ultimoPago', 'Último pago', 'fecha'),
      ...(proveedores
        ? []
        : [col('cupo', 'Cupo', 'moneda'), col('pctCupo', 'Cupo usado %', 'porcentaje', { ancho: 120 })]),
    ],
    totales: [
      total('documentos', 'Documentos', 'entero'),
      total('saldo', 'Saldo'),
      total('porVencer', 'Por vencer'),
      total('vencido', 'Vencido'),
      total('notas', 'Notas'),
      ...TOTALES_EDADES,
    ],
    orden: { campo: 'saldo', descendente: true },
    url: (f) => (f['idTercero'] ? `/v/terceros/${f['idTercero']}` : null),
    detalle: (api, f, p) => fichaTercero(api, lado, f['idTercero'], p['fechaCorte']),
  };
}

function proyeccion(lado: Lado): DefInforme {
  const proveedores = lado === 'proveedores';
  const semanas = (r: Fila) => {
    const s = (r['semanas'] ?? {}) as Record<string, { desde: string; hasta: string }>;
    return Array.from({ length: 8 }, (_, i) => {
      const k = `semana${i + 1}`;
      const d = s[k];
      return { campo: k, titulo: d ? `${fechaCorta(d.desde).slice(0, 5)}–${fechaCorta(d.hasta).slice(0, 5)}` : `Semana ${i + 1}` };
    });
  };
  return {
    clave: `cartera-${lado}-proyeccion`,
    titulo: proveedores ? 'Proyección de pagos' : 'Proyección de recaudo',
    grupo: 'Cartera',
    icono: 'event_upcoming',
    permiso: PERMISO[lado],
    descripcion: `Lo que vence cada semana de las próximas ocho, por ${QUIEN[lado].toLowerCase()}.`,
    consulta: `${E}/${lado}/proyeccion`,
    parametros: [corte],
    columnas: [
      col('tercero', QUIEN[lado], 'texto', { ancho: 220 }),
      col('identificacion', 'Identificación', 'texto', { ancho: 130 }),
      col('saldo', 'Saldo', 'moneda'),
      col('vencido', 'Vencido', 'moneda'),
    ],
    columnasDe: (r) => [
      ...semanas(r).map((s) => col(s.campo, s.titulo, 'moneda', { ancho: 130 })),
      col('posterior', 'Posterior', 'moneda'),
      col('sinVencimiento', 'Sin vencimiento', 'moneda'),
      col('notas', 'Notas sin aplicar', 'moneda'),
    ],
    totales: [total('saldo', 'Saldo'), total('vencido', 'Vencido')],
    totalesDe: (r) => [
      ...semanas(r).map((s) => total(s.campo, s.titulo)),
      total('posterior', 'Posterior'),
      total('sinVencimiento', 'Sin vencimiento'),
      total('notas', 'Notas'),
    ],
    orden: { campo: 'saldo', descendente: true },
    url: (f) => (f['idTercero'] ? `/v/terceros/${f['idTercero']}` : null),
    detalle: (api, f, p) => fichaTercero(api, lado, f['idTercero'], p['fechaCorte']),
  };
}

export const INFORMES_CARTERA: DefInforme[] = [
  porTercero('clientes'),
  porDocumento('clientes'),
  proyeccion('clientes'),
  porTercero('proveedores'),
  porDocumento('proveedores'),
  proyeccion('proveedores'),
];
