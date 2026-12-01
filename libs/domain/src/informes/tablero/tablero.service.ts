import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PreferenciasUsuarioService,
  SesionWebService,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { z } from 'zod';
import { formatearFecha, formatearFechaHora, inicioDelDia, Reloj, sumarDias } from '@erp/shared';
import {
  PERIODOS,
  type Periodo,
  rangoAnterior,
  rangoPeriodo,
  ultimosDoceMeses,
  variacion,
} from './periodos.js';
import {
  aplicarPreferencias,
  CLAVE_PREFERENCIAS_TABLERO,
  COLORES_TABLERO,
  type ColorTablero,
  escribirPreferencias,
  leerPreferencias,
} from './preferencias.js';
import { type PuntoSerie, TableroRepositorio } from './tablero.repositorio.js';

/**
 * Widgets del tablero de inicio de la aplicación web. Cada uno reemplaza uno o varios widgets
 * (`box_*`) de la página de inicio de Dolibarr y exige el permiso que pedía el original
 * (cualquiera de la lista). `periodo`: el widget acepta `?periodo=` (por defecto, el indicado).
 */
export interface DefinicionWidget {
  titulo: string;
  descripcion: string;
  icono: string;
  /** Basta con uno (permiso de Dolibarr `modulo.permiso[.subpermiso]` o solo `modulo`). */
  permisos: string[];
  /** Widgets de Dolibarr que reemplaza (core/boxes y custom/<modulo>/core/boxes). */
  reemplaza: string[];
  /** Ancho en la grilla del tablero: 1 = un tercio, 2 = dos tercios, 3 = todo el ancho. */
  ancho: 1 | 2 | 3;
  periodo?: Periodo;
}

export const WIDGETS = {
  indicadores: {
    titulo: 'Indicadores',
    descripcion: 'Ventas de hoy y del mes frente al periodo anterior, ticket promedio y cartera.',
    icono: 'monitoring',
    permisos: ['facture.lire'],
    reemplaza: ['box_dolibarr_state_board'],
    ancho: 3,
  },
  'movimiento-hoy': {
    titulo: 'Movimiento de hoy',
    descripcion:
      'Ventas por hora frente al mismo día de la semana pasada y recaudo por medio de pago.',
    icono: 'schedule',
    permisos: ['facture.lire'],
    reemplaza: [],
    ancho: 2,
  },
  'cajas-pos': {
    titulo: 'Cajas del POS',
    descripcion: 'Cajas abiertas con lo vendido en cada apertura y cierres del día.',
    icono: 'point_of_sale',
    permisos: ['integrospos'],
    reemplaza: [],
    ancho: 1,
  },
  'ventas-mensuales': {
    titulo: 'Ventas por mes',
    descripcion: 'Últimos 12 meses frente a los mismos meses del año anterior.',
    icono: 'bar_chart',
    permisos: ['facture.lire'],
    reemplaza: ['box_graph_invoices_permonth', 'box_graph_invoices_peryear'],
    ancho: 2,
  },
  dian: {
    titulo: 'Facturación electrónica',
    descripcion:
      'Estado ante la DIAN de los documentos de los últimos 30 días y los que no se aceptaron.',
    icono: 'verified',
    permisos: ['facture.lire'],
    reemplaza: ['box_integros_dian'],
    ancho: 1,
  },
  'facturas-clientes': {
    titulo: 'Facturas de clientes',
    descripcion:
      'Últimas facturas, pendientes de pago (vencidas primero) y clientes sobre su cupo.',
    icono: 'receipt',
    permisos: ['facture.lire'],
    reemplaza: ['box_factures', 'box_factures_imp', 'box_customers_outstanding_bill_reached'],
    ancho: 2,
  },
  'mejores-clientes': {
    titulo: 'Mejores clientes',
    descripcion: 'Clientes que más compraron en el periodo y terceros creados recientemente.',
    icono: 'star',
    permisos: ['facture.lire'],
    reemplaza: [
      'box_goodcustomers',
      'box_clients',
      'box_prospect',
      'box_fournisseurs',
      'box_contacts',
    ],
    ancho: 1,
    periodo: 'mes',
  },
  'productos-vendidos': {
    titulo: 'Productos más vendidos',
    descripcion: 'Productos con más ventas en el periodo, por importe y cantidad.',
    icono: 'trending_up',
    permisos: ['facture.lire'],
    reemplaza: ['box_graph_product_distribution', 'box_produits'],
    ancho: 1,
    periodo: 'mes',
  },
  stock: {
    titulo: 'Inventario',
    descripcion: 'Productos bajo el mínimo o con stock negativo y movimientos de hoy.',
    icono: 'inventory_2',
    permisos: ['stock.lire'],
    reemplaza: ['box_produits_alerte_stock'],
    ancho: 2,
  },
  pedidos: {
    titulo: 'Presupuestos y pedidos',
    descripcion:
      'Presupuestos abiertos, pedidos por entregar o facturar y pedidos a proveedor por recibir.',
    icono: 'inbox',
    permisos: ['propale.lire', 'commande.lire', 'fournisseur.commande.lire'],
    reemplaza: [
      'box_propales',
      'box_commandes',
      'box_supplier_orders',
      'box_supplier_orders_awaiting_reception',
      'box_graph_propales_permonth',
      'box_graph_orders_permonth',
      'box_graph_orders_supplier_permonth',
    ],
    ancho: 1,
  },
  'facturas-proveedores': {
    titulo: 'Cuentas por pagar',
    descripcion: 'Saldo con proveedores, facturas por pagar (vencidas primero) y compras por mes.',
    icono: 'input',
    permisos: ['fournisseur.facture.lire'],
    reemplaza: [
      'box_factures_fourn',
      'box_factures_fourn_imp',
      'box_graph_invoices_supplier_permonth',
    ],
    ancho: 2,
  },
  agenda: {
    titulo: 'Agenda',
    descripcion: 'Próximos eventos, pendientes vencidos y cumpleaños de la semana.',
    icono: 'calendar_month',
    permisos: ['agenda.myactions.read', 'agenda.allactions.read'],
    reemplaza: ['box_actions', 'box_actions_future', 'box_birthdays'],
    ancho: 1,
  },
  actividad: {
    titulo: 'Actividad del sistema',
    descripcion: 'Últimos ingresos de usuarios y últimas acciones registradas en el ERP.',
    icono: 'history',
    permisos: ['user.user.lire'],
    reemplaza: ['box_lastlogin', 'box_activity'],
    ancho: 2,
  },
} as const satisfies Record<string, DefinicionWidget>;

export type ClaveWidget = keyof typeof WIDGETS;
export const CLAVES_WIDGET = Object.keys(WIDGETS) as ClaveWidget[];

/**
 * Widgets de Dolibarr activos en mercaboy que no tienen equivalente, y por qué (también en el
 * catálogo para que el equipo lo vea en Swagger).
 */
export const NO_MIGRADOS: Record<string, string> = {
  box_comptes:
    'Saldos de llx_bank: el POS no registra sus pagos en bancos, así que el saldo saldría incompleto. ' +
    'Lo reemplaza el recaudo por medio de pago (Movimiento de hoy). Ver docs/pendientes-equipo.md (T1).',
  box_boms: 'Listas de materiales: módulo sin uso (0 registros).',
  box_mos: 'Órdenes de fabricación: módulo sin uso (0 registros).',
  box_services_contracts: 'Contratos de servicios: módulo sin uso (0 registros).',
};

export interface WidgetCatalogo extends DefinicionWidget {
  clave: ClaveWidget;
  /** El usuario lo ocultó: el tablero no lo muestra ni pide sus datos. */
  oculto: boolean;
  /** El usuario lo contrajo: solo se ve el título y no se piden sus datos. */
  contraido: boolean;
  /** Ancho del widget sin la preferencia del usuario (`ancho` ya la trae aplicada). */
  anchoPorDefecto: 1 | 2 | 3;
  /** Color elegido por el usuario (de COLORES_TABLERO); null = el de su área. */
  color: ColorTablero | null;
}

const LIMITE = 8;

const claveWidget = z.enum(CLAVES_WIDGET as [ClaveWidget, ...ClaveWidget[]]);
const lista = z.array(claveWidget).max(CLAVES_WIDGET.length * 2);
const esquemaPreferencias = z
  .object({
    orden: lista,
    ocultos: lista,
    contraidos: lista.default([]),
    anchos: z
      .partialRecord(claveWidget, z.union([z.literal(1), z.literal(2), z.literal(3)]))
      .default({}),
    colores: z.partialRecord(claveWidget, z.enum(COLORES_TABLERO)).default({}),
  })
  .strict()
  .transform((p) => ({
    orden: [...new Set(p.orden)],
    ocultos: [...new Set(p.ocultos)],
    contraidos: [...new Set(p.contraidos)],
    anchos: p.anchos,
    colores: p.colores,
  }));

@Injectable()
export class TableroService {
  constructor(
    private readonly repositorio: TableroRepositorio,
    private readonly sesiones: SesionWebService,
    private readonly reloj: Reloj,
    private readonly preferencias: PreferenciasUsuarioService,
  ) {}

  /** Permisos del usuario como predicado (una sola consulta para todo el catálogo). */
  private async permisosDe(usuario: UsuarioAutenticado): Promise<(permiso: string) => boolean> {
    if (usuario.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(usuario);
    return (permiso) => permisos.some((p) => p === permiso || p.startsWith(`${permiso}.`));
  }

  /**
   * Widgets que el usuario puede ver, en su orden guardado, con su ancho y con los que ocultó o
   * contrajo marcados; sin preferencias, en el orden y ancho por defecto.
   */
  async catalogo(usuario: UsuarioAutenticado): Promise<WidgetCatalogo[]> {
    const [tiene, guardado] = await Promise.all([
      this.permisosDe(usuario),
      this.preferencias.leer(usuario, CLAVE_PREFERENCIAS_TABLERO),
    ]);
    const permitidos = CLAVES_WIDGET.filter((c) => WIDGETS[c].permisos.some(tiene));
    return aplicarPreferencias(permitidos, leerPreferencias(guardado)).map(
      ({ clave, oculto, contraido, ancho, color }) => {
        const def: DefinicionWidget = WIDGETS[clave];
        return {
          clave,
          ...def,
          ancho: ancho ?? def.ancho,
          anchoPorDefecto: def.ancho,
          color,
          oculto,
          contraido,
        };
      },
    );
  }

  /**
   * Guarda el orden, ocultos, contraídos y anchos del usuario y devuelve su catálogo ya aplicado. Solo claves de
   * widgets existentes (400 con otra); se guardan aunque hoy no tenga el permiso, para que el orden
   * se conserve si se lo dan.
   */
  async guardarPreferencias(
    usuario: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<WidgetCatalogo[]> {
    const r = esquemaPreferencias.safeParse(entrada ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error: `Preferencias inválidas${p ? ` (${p.path.join('.') || 'cuerpo'}: ${p.message})` : ''}.`,
      });
    }
    await this.preferencias.guardar(
      usuario,
      CLAVE_PREFERENCIAS_TABLERO,
      escribirPreferencias(r.data),
    );
    return this.catalogo(usuario);
  }

  /** Vuelve al orden por defecto con todos los widgets visibles. */
  async restablecerPreferencias(usuario: UsuarioAutenticado): Promise<WidgetCatalogo[]> {
    await this.preferencias.borrar(usuario, CLAVE_PREFERENCIAS_TABLERO);
    return this.catalogo(usuario);
  }

  /** Datos de un widget; 404 si no existe, 403 sin permiso, 400 con un periodo inválido. */
  async datos(usuario: UsuarioAutenticado, clave: string, periodoTexto?: string): Promise<unknown> {
    if (!(CLAVES_WIDGET as string[]).includes(clave)) {
      throw new NotFoundException({ error: 'El widget no existe.' });
    }
    const def: DefinicionWidget = WIDGETS[clave as ClaveWidget];
    const tiene = await this.permisosDe(usuario);
    if (!def.permisos.some(tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
    let periodo = def.periodo;
    if (periodoTexto !== undefined && periodoTexto !== '') {
      if (!def.periodo) throw new BadRequestException({ error: 'Este widget no usa periodo.' });
      if (!(PERIODOS as readonly string[]).includes(periodoTexto)) {
        throw new BadRequestException({ error: `Periodo inválido (${PERIODOS.join(', ')}).` });
      }
      periodo = periodoTexto as Periodo;
    }
    const ahora = this.reloj.ahora();
    switch (clave as ClaveWidget) {
      case 'indicadores':
        return this.indicadores(ahora);
      case 'movimiento-hoy':
        return this.movimientoHoy(ahora);
      case 'cajas-pos':
        return this.cajasPos(ahora);
      case 'ventas-mensuales':
        return this.ventasMensuales(ahora);
      case 'dian':
        return this.dian(ahora);
      case 'facturas-clientes':
        return this.facturasClientes(ahora);
      case 'mejores-clientes':
        return this.mejoresClientes(ahora, periodo!);
      case 'productos-vendidos':
        return this.productosVendidos(ahora, periodo!);
      case 'stock':
        return this.stock(ahora);
      case 'pedidos':
        return this.pedidos(ahora, tiene);
      case 'facturas-proveedores':
        return this.facturasProveedores(ahora);
      case 'agenda':
        return this.agenda(usuario, ahora, tiene);
      case 'actividad':
        return this.actividad(ahora);
    }
  }

  private async indicadores(ahora: Date) {
    const hoy = rangoPeriodo('hoy', ahora);
    const semanaPasada = rangoAnterior('hoy', ahora);
    const mes = rangoPeriodo('mes', ahora);
    const mesAnterior = rangoAnterior('mes', ahora);
    const [ventasHoy, ventasSemanaPasada, ventasMes, ventasMesAnterior, cartera] =
      await Promise.all([
        this.repositorio.ventas(hoy),
        // El mismo día de la semana pasada, solo hasta la hora actual: comparación justa a media jornada.
        this.repositorio.ventasHastaHora(semanaPasada, formatearFechaHora(sumarDias(ahora, -7))),
        this.repositorio.ventas(mes),
        this.repositorio.ventas(mesAnterior),
        this.repositorio.cartera(formatearFecha(ahora)),
      ]);
    return {
      fecha: formatearFechaHora(ahora),
      hoy: {
        ...ventasHoy,
        anterior: ventasSemanaPasada,
        variacion: variacion(ventasHoy.total, ventasSemanaPasada.total),
      },
      mes: {
        ...ventasMes,
        anterior: ventasMesAnterior,
        variacion: variacion(ventasMes.total, ventasMesAnterior.total),
        ticketPromedio: ticketPromedio(ventasMes.total, ventasMes.cantidad),
      },
      cartera,
    };
  }

  private async movimientoHoy(ahora: Date) {
    const hoy = rangoPeriodo('hoy', ahora);
    const [porHora, porHoraSemanaPasada, recaudo] = await Promise.all([
      this.repositorio.ventasPorHora(hoy),
      this.repositorio.ventasPorHora(rangoAnterior('hoy', ahora)),
      this.repositorio.recaudoPorMedio(hoy),
    ]);
    const horas = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
    return {
      horaActual: ahora.getHours(),
      horas: completarSerie(horas, porHora),
      horasSemanaPasada: completarSerie(horas, porHoraSemanaPasada),
      recaudo,
    };
  }

  private async cajasPos(ahora: Date) {
    const [abiertas, cierres] = await Promise.all([
      this.repositorio.cajasAbiertas(),
      this.repositorio.cierres(rangoPeriodo('hoy', ahora)),
    ]);
    const hoy = formatearFecha(ahora);
    return {
      // Una caja abierta desde un día anterior se marca: el POS debería cerrarla cada día.
      abiertas: abiertas.map((c) => ({ ...c, deDiaAnterior: c.apertura.slice(0, 10) < hoy })),
      cierresHoy: cierres,
    };
  }

  private async ventasMensuales(ahora: Date) {
    const meses = ultimosDoceMeses(ahora);
    const [actual, anterior] = await Promise.all([
      this.repositorio.ventasPorMes(rangoPeriodo('12m', ahora)),
      this.repositorio.ventasPorMes(rangoAnterior('12m', ahora)),
    ]);
    const mesesAnteriores = meses.map((m) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`);
    const serie = completarSerie(meses, actual);
    const serieAnterior = completarSerie(mesesAnteriores, anterior);
    const total = sumarTextos(serie.map((p) => p.total));
    const totalAnterior = sumarTextos(serieAnterior.map((p) => p.total));
    return {
      meses: serie,
      mesesAnioAnterior: serieAnterior,
      total,
      totalAnterior,
      variacion: variacion(total, totalAnterior),
    };
  }

  private async dian(ahora: Date) {
    const desde = formatearFechaHora(sumarDias(inicioDelDia(ahora), -29));
    const hasta = formatearFechaHora(sumarDias(inicioDelDia(ahora), 1));
    const [estados, pendientes] = await Promise.all([
      this.repositorio.estadosDian({ desde, hasta }),
      this.repositorio.documentosDianPendientes(LIMITE),
    ]);
    const cantidad = (e: number) => estados.find((x) => x.estado === e)?.cantidad ?? 0;
    return {
      dias: 30,
      aceptados: cantidad(1),
      rechazados: cantidad(0),
      sinEnviar: cantidad(-1),
      pendientes,
    };
  }

  private async facturasClientes(ahora: Date) {
    const [ultimas, pendientes, sobreCupo, cartera] = await Promise.all([
      this.repositorio.ultimasFacturas(LIMITE),
      this.repositorio.facturasPendientes(LIMITE),
      this.repositorio.clientesSobreCupo(LIMITE),
      this.repositorio.cartera(formatearFecha(ahora)),
    ]);
    return { cartera, ultimas, pendientes: conDiasVencida(pendientes, ahora), sobreCupo };
  }

  private async mejoresClientes(ahora: Date, periodo: Periodo) {
    const rango = rangoPeriodo(periodo, ahora);
    const [clientes, ventas, consumidorFinal, creados, recientes] = await Promise.all([
      this.repositorio.mejoresClientes(rango, LIMITE),
      this.repositorio.ventas(rango),
      this.repositorio.ventasConsumidorFinal(rango),
      this.repositorio.tercerosCreados(rango),
      this.repositorio.ultimosTerceros(5),
    ]);
    return {
      periodo,
      totalVentas: ventas.total,
      clientes: clientes.map((c) => ({
        ...c,
        participacion: participacion(c.total, ventas.total),
      })),
      consumidorFinal: {
        ...consumidorFinal,
        participacion: participacion(consumidorFinal.total, ventas.total),
      },
      tercerosCreados: creados,
      recientes,
    };
  }

  private async productosVendidos(ahora: Date, periodo: Periodo) {
    const rango = rangoPeriodo(periodo, ahora);
    const [productos, ventas] = await Promise.all([
      this.repositorio.productosMasVendidos(rango, LIMITE),
      this.repositorio.ventas(rango),
    ]);
    return {
      periodo,
      totalVentas: ventas.total,
      productos: productos.map((p) => ({
        ...p,
        participacion: participacion(p.total, ventas.total),
      })),
    };
  }

  private async stock(ahora: Date) {
    const [bajoMinimo, negativos, hoy, movimientos] = await Promise.all([
      this.repositorio.productosBajoMinimo(LIMITE),
      this.repositorio.productosStockNegativo(LIMITE),
      this.repositorio.resumenMovimientos(rangoPeriodo('hoy', ahora)),
      this.repositorio.ultimosMovimientos(LIMITE),
    ]);
    return { bajoMinimo, negativos, hoy, movimientos };
  }

  private async pedidos(ahora: Date, tiene: (p: string) => boolean) {
    const hoy = formatearFecha(ahora);
    const [presupuestos, vencidos, porEntregar, porFacturar, porRecibir, porAprobar] =
      await Promise.all([
        tiene('propale.lire') ? this.repositorio.presupuestosAbiertos(5) : null,
        tiene('propale.lire') ? this.repositorio.presupuestosVencidos(hoy) : null,
        tiene('commande.lire') ? this.repositorio.pedidosPorEntregar(5) : null,
        tiene('commande.lire') ? this.repositorio.pedidosPorFacturar(5) : null,
        tiene('fournisseur.commande.lire') ? this.repositorio.pedidosProveedorPorRecibir(5) : null,
        tiene('fournisseur.commande.lire') ? this.repositorio.pedidosProveedorPorAprobar(5) : null,
      ]);
    // Cada sección es null si el usuario no tiene el permiso de ese tipo de documento.
    return {
      presupuestos: presupuestos && { ...presupuestos, vencidos },
      pedidosPorEntregar: porEntregar,
      pedidosPorFacturar: porFacturar,
      pedidosProveedorPorRecibir: porRecibir,
      pedidosProveedorPorAprobar: porAprobar,
    };
  }

  private async facturasProveedores(ahora: Date) {
    const meses = ultimosDoceMeses(ahora);
    const [porPagar, pendientes, compras] = await Promise.all([
      this.repositorio.cuentasPorPagar(formatearFecha(ahora)),
      this.repositorio.facturasProveedorPendientes(LIMITE),
      this.repositorio.comprasPorMes(rangoPeriodo('12m', ahora)),
    ]);
    return {
      porPagar,
      pendientes: conDiasVencida(pendientes, ahora),
      compras: completarSerie(meses, compras),
    };
  }

  private async agenda(usuario: UsuarioAutenticado, ahora: Date, tiene: (p: string) => boolean) {
    // Con agenda.allactions.read ve los eventos de todos; si no, solo los suyos.
    const idUsuario = tiene('agenda.allactions.read') ? null : usuario.id;
    const hoy = inicioDelDia(ahora);
    const dias = Array.from({ length: 7 }, (_, i) => formatearFecha(sumarDias(hoy, i)).slice(5));
    const [proximos, vencidos, cumpleanos] = await Promise.all([
      this.repositorio.eventos(
        idUsuario,
        { rango: { desde: formatearFechaHora(hoy), hasta: formatearFechaHora(sumarDias(hoy, 7)) } },
        LIMITE,
      ),
      this.repositorio.eventos(idUsuario, { vencidosAntesDe: formatearFechaHora(ahora) }, LIMITE),
      this.repositorio.cumpleanos(dias),
    ]);
    return { todos: idUsuario === null, proximos, vencidos, cumpleanos };
  }

  private async actividad(ahora: Date) {
    const [ingresosHoy, ingresos, eventos] = await Promise.all([
      this.repositorio.usuariosConIngreso(rangoPeriodo('hoy', ahora)),
      this.repositorio.ultimosIngresos(LIMITE),
      this.repositorio.eventosSistema(12),
    ]);
    return { usuariosHoy: ingresosHoy, ingresos, eventos };
  }
}

/** Serie con un punto por clave (las que no vinieron de la base, en cero). */
export function completarSerie(claves: string[], puntos: PuntoSerie[]): PuntoSerie[] {
  const porClave = new Map(puntos.map((p) => [p.clave, p]));
  return claves.map((clave) => porClave.get(clave) ?? { clave, total: '0.00', cantidad: 0 });
}

/** Suma exacta de montos en texto con 2 decimales (centavos enteros). */
export function sumarTextos(montos: string[]): string {
  return deCentavos(montos.reduce((s, m) => s + aCentavos(m), 0n));
}

function aCentavos(m: string): bigint {
  const [entero = '0', dec = ''] = m.trim().split('.');
  const negativo = entero.startsWith('-');
  const valor = BigInt(entero.replace('-', '') || '0') * 100n + BigInt((dec + '00').slice(0, 2));
  return negativo ? -valor : valor;
}

function deCentavos(c: bigint): string {
  const abs = c < 0n ? -c : c;
  return `${c < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Ticket promedio exacto (2 decimales, mitad hacia arriba); '0.00' sin facturas. */
export function ticketPromedio(total: string, cantidad: number): string {
  if (cantidad <= 0) return '0.00';
  const c = aCentavos(total);
  const n = BigInt(cantidad);
  // División entera con redondeo: (2c ± n) / 2n.
  return deCentavos((2n * c + (c < 0n ? -n : n)) / (2n * n));
}

/** Porcentaje (1 decimal) de una parte sobre el total, para la barra de participación. */
export function participacion(parte: string, total: string): number {
  const p = Number(parte);
  const t = Number(total);
  if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return 0;
  return Math.round((p / t) * 1000) / 10;
}

/** Agrega los días de mora (0 si no ha vencido o no tiene fecha límite). */
function conDiasVencida<T extends { vence: string | null }>(facturas: T[], ahora: Date) {
  const hoy = inicioDelDia(ahora).getTime();
  return facturas.map((f) => {
    if (!f.vence) return { ...f, diasVencida: 0 };
    const [a, m, d] = f.vence.split('-').map(Number);
    const dias = Math.round((hoy - new Date(a, m - 1, d).getTime()) / 86_400_000);
    return { ...f, diasVencida: Math.max(0, dias) };
  });
}
