import type { OpcionesInformes } from './informes-api';
import { hoy, inicioMes } from './formato-informe';
import type {
  CampoConfig,
  ColumnaInforme,
  ConfigInforme,
  DefInforme,
  OpcionConfig,
  OpcionParametro,
  ParametroInforme,
  TipoColumna,
  TotalInforme,
} from './informes-def';
import type { InformesApi } from './informes-api';

/** Base de las rutas de la API de informes. */
export const API = '/api/web/informes';

const filtroDe = (tipo: TipoColumna): ColumnaInforme['filtro'] =>
  tipo === 'texto' ? 'texto' : tipo === 'fecha' ? 'fecha' : tipo === 'siNo' ? undefined : 'numero';

/** Columna del servidor: se filtra (según el tipo) y se ordena, salvo que `extra` diga otra cosa. */
export function col(
  campo: string,
  titulo: string,
  tipo: TipoColumna,
  extra: Partial<ColumnaInforme> = {},
): ColumnaInforme {
  return { campo, titulo, tipo, filtro: filtroDe(tipo), ordenable: true, ...extra };
}

/** Columna que solo se muestra (el servidor no la filtra ni la ordena). */
export function soloVer(
  campo: string,
  titulo: string,
  tipo: TipoColumna,
  extra: Partial<ColumnaInforme> = {},
): ColumnaInforme {
  return { campo, titulo, tipo, ...extra };
}

/** Columna 'Sí'/'No' del servidor (filtro de lista). */
export function siNoTexto(campo: string, titulo: string): ColumnaInforme {
  return {
    campo,
    titulo,
    tipo: 'texto',
    ancho: 90,
    filtro: 'lista',
    opciones: [
      { valor: 'Sí', texto: 'Sí' },
      { valor: 'No', texto: 'No' },
    ],
    ordenable: true,
  };
}

/** Columna con filtro de lista de valores fijos. */
export function lista(
  campo: string,
  titulo: string,
  valores: string[],
  extra: Partial<ColumnaInforme> = {},
): ColumnaInforme {
  return {
    campo,
    titulo,
    tipo: 'texto',
    filtro: 'lista',
    opciones: valores.map((v) => ({ valor: v, texto: v })),
    ordenable: true,
    ...extra,
  };
}

export const total = (campo: string, titulo: string, tipo: TipoColumna = 'moneda'): TotalInforme => ({
  campo,
  titulo,
  tipo,
});

// ── Parámetros ────────────────────────────────────────────────────────────────────────────────

export const fechaDesde = (requerido = true, defecto: () => string = inicioMes): ParametroInforme => ({
  clave: 'fechaDesde',
  etiqueta: 'Desde',
  tipo: 'fecha',
  requerido,
  defecto: requerido ? defecto : undefined,
});

export const fechaHasta = (requerido = true): ParametroInforme => ({
  clave: 'fechaHasta',
  etiqueta: 'Hasta',
  tipo: 'fecha',
  requerido,
  defecto: requerido ? hoy : undefined,
});

const aOpciones = (l: Array<{ id: number; texto: string }>): OpcionParametro[] =>
  l.map((o) => ({ valor: o.id, texto: o.texto }));

function deOpciones(
  clave: string,
  etiqueta: string,
  de: (o: OpcionesInformes) => Array<{ id: number; texto: string }>,
  extra: Partial<ParametroInforme> = {},
): ParametroInforme {
  return {
    clave,
    etiqueta,
    tipo: 'varias',
    cargar: async (api) => aOpciones(de(await api.opciones())),
    ...extra,
  };
}

export const usuarios = (etiqueta = 'Vendedores'): ParametroInforme =>
  deOpciones('usuarios', etiqueta, (o) => o.usuarios);
export const categoriasProducto = (clave = 'categorias'): ParametroInforme =>
  deOpciones(clave, 'Categorías de producto', (o) => o.categoriasProducto);
export const categoriasProveedor = (): ParametroInforme =>
  deOpciones('categoriasProveedor', 'Categorías de proveedor', (o) => o.categoriasProveedor);
export const centrosCosto = (): ParametroInforme =>
  deOpciones('centrosCosto', 'Centros de costo', (o) => o.centrosCosto, {
    ocultarSinOpciones: true,
  });

/** Lista cargada de un GET del informe (`[{ id, label | texto | nombre }]`). */
export function variasDe(clave: string, etiqueta: string, ruta: string): ParametroInforme {
  return {
    clave,
    etiqueta,
    tipo: 'varias',
    cargar: async (api) =>
      (await api.get<Array<{ id: number; label?: string; texto?: string; nombre?: string }>>(ruta)).map(
        (o) => ({ valor: o.id, texto: o.label ?? o.texto ?? o.nombre ?? String(o.id) }),
      ),
  };
}

/** Un id buscado con `GET ruta?q=` (`[{ id, texto | nombre }]`). */
export function buscarEn(clave: string, etiqueta: string, ruta: string): ParametroInforme {
  return {
    clave,
    etiqueta,
    tipo: 'busqueda',
    buscar: async (api, q) =>
      (await api.get<Array<{ id: number; texto?: string | null; nombre?: string | null }>>(ruta, { q })).map(
        (o) => ({ valor: o.id, texto: o.texto ?? o.nombre ?? String(o.id) }),
      ),
  };
}

export const TIPO_TERCERO: OpcionParametro[] = [
  { valor: 'asociado', texto: 'Asociado' },
  { valor: 'accionista', texto: 'Accionista' },
  { valor: 'asociado_accionista', texto: 'Asociado y accionista' },
];

export function opcion(
  clave: string,
  etiqueta: string,
  opciones: OpcionParametro[],
  extra: Partial<ParametroInforme> = {},
): ParametroInforme {
  return { clave, etiqueta, tipo: 'opcion', opciones, ...extra };
}

// ── Notas de configuración ───────────────────────────────────────────────────────────────────

const MARGEN: Record<string, string> = {
  rentabilidad: 'rentabilidad, (venta − costo) ÷ venta',
  utilidad: 'utilidad, (venta − costo) ÷ costo',
};

/** "Costo: <fuente> (con IVA). Margen %: <fórmula>." de un GET …/costo o …/margen. */
export function notaCosto(ruta: string): (api: InformesApi) => Promise<string | null> {
  return async (api) => {
    const c = await api.get<{
      fuente?: string;
      opciones?: Array<{ clave: string; etiqueta: string }>;
      opcionesFuente?: Array<{ clave: string; etiqueta: string }>;
      iva?: 'con' | 'sin';
      tipoMargen?: string;
      forma?: 'valor' | 'pct';
      almacenes?: 'todos' | 'suyos';
    }>(ruta);
    const opciones = c.opciones ?? c.opcionesFuente ?? [];
    const fuente = opciones.find((o) => o.clave === c.fuente)?.etiqueta ?? c.fuente;
    const partes = [`Costo: ${fuente}${c.iva ? (c.iva === 'con' ? ' (con IVA)' : ' (sin IVA)') : ''}`];
    if (c.forma) partes.push(`margen en ${c.forma === 'valor' ? 'pesos' : 'porcentaje'}`);
    if (c.tipoMargen && c.forma !== 'valor')
      partes.push(`margen % como ${MARGEN[c.tipoMargen] ?? c.tipoMargen}`);
    if (c.almacenes) partes.push(c.almacenes === 'todos' ? 'todos los almacenes' : 'solo los almacenes de cada producto');
    return `${partes.join('; ')}.`;
  };
}

// ── Configuración del costo y el margen ─────────────────────────────────────────────────────

/** Opciones de una lista del GET de configuración (`[{ clave, etiqueta, descripcion? }]`). */
const deLista =
  (clave: string) =>
  (c: Record<string, unknown>): OpcionConfig[] =>
    ((c[clave] as Array<{ clave: string; etiqueta: string; descripcion?: string }>) ?? []).map(
      (o) => ({ valor: o.clave, texto: o.etiqueta, descripcion: o.descripcion }),
    );

/** IVA del costo (informesOpcionesIvaCosto): de la línea vendida o, en Inventario, de la ficha. */
const iva = (deDonde: string): CampoConfig => ({
  clave: 'iva',
  etiqueta: 'IVA del costo',
  opciones: () => [
    {
      valor: 'sin',
      texto: 'Costo sin IVA',
      descripcion:
        'El costo tal como está en la fuente elegida: todas guardan el costo sin IVA (el IVA de la compra es descontable, no es costo).',
    },
    {
      valor: 'con',
      texto: 'Costo con IVA',
      descripcion: `Al costo de la fuente elegida se le suma el IVA del producto (${deDonde}), para compararlo con la venta con IVA. El margen siempre se calcula sin IVA.`,
    },
  ],
});

/** Fuente del costo y su IVA (y en Inventario, los almacenes): costoConfig. */
export function configCosto(ruta: string, permiso: string, almacenes = false): ConfigInforme {
  const campos: CampoConfig[] = [
    { clave: 'fuente', etiqueta: 'Fuente del costo', opciones: deLista('opciones') },
    iva(almacenes ? 'el % de IVA de la ficha del producto' : 'el % de IVA con que se vendió cada línea'),
  ];
  if (almacenes) {
    campos.push({
      clave: 'almacenes',
      etiqueta: 'Almacenes',
      opciones: () => [
        {
          valor: 'todos',
          texto: 'En todos los almacenes',
          descripcion: 'Cada producto sale una vez por cada almacén, con 0 donde no tiene existencias.',
        },
        {
          valor: 'suyos',
          texto: 'Solo en sus almacenes',
          descripcion:
            'Cada producto sale solo en los almacenes donde tiene existencias, donde ha tenido movimientos o en su almacén predeterminado (con o sin stock). Un producto que nunca ha estado en un almacén no sale.',
        },
      ],
    });
  }
  return { ruta, permiso, campos };
}

/** Fuente del costo y forma del margen (pesos o %): margenConfig de rentabilidad. */
export function configMargen(ruta: string, permiso: string): ConfigInforme {
  return {
    ruta,
    permiso,
    campos: [
      { clave: 'fuente', etiqueta: 'Fuente del costo', opciones: deLista('opcionesFuente') },
      { clave: 'forma', etiqueta: 'Margen', opciones: deLista('opcionesForma') },
    ],
  };
}

/** Precio de venta contra el que se compara y forma del margen: margenConfig de compras. */
export function configMargenCompras(ruta: string, permiso: string): ConfigInforme {
  return {
    ruta,
    permiso,
    campos: [
      { clave: 'precio', etiqueta: 'Margen frente a', opciones: deLista('opcionesPrecio') },
      { clave: 'tipo', etiqueta: 'Margen', opciones: deLista('opcionesTipo') },
    ],
  };
}

/** Columna `margen` según la forma que devuelve el servidor (`forma: 'valor' | 'pct'`). */
export function margenSegunForma(titulo = 'Margen'): DefInforme['columnasDe'] {
  return (r) => [
    col('margen', r['forma'] === 'valor' ? `${titulo} $` : `${titulo} %`, r['forma'] === 'valor' ? 'moneda' : 'porcentaje'),
  ];
}
