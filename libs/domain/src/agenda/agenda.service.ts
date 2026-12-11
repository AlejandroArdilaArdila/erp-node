import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { TercerosService } from '@erp/domain/terceros';
import { formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { type AlcanceAgenda, AgendaRepositorio, type EventoFila } from './agenda.repositorio.js';

/** Pregunta si el usuario tiene un permiso de Dolibarr (`modulo.objeto.permiso`). */
export type TienePermisoAgenda = (permiso: string) => boolean;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DIAS = 62;
const MAX_EVENTOS = 3000;
const MAX_AUTOMATICOS = 2000;

export type EstadoEvento = 'no_aplica' | 'por_hacer' | 'en_curso' | 'hecho';

export interface EventoAgenda {
  id: number;
  ref: string | null;
  titulo: string;
  /** Clave de la categoría (color en el calendario). */
  categoria: string;
  /** Nombre del tipo: «Reunión», «Llamada»… o la categoría del automático. */
  tipo: string;
  automatico: boolean;
  /** Quien consulta lo puede modificar (y arrastrar). */
  editable: boolean;
  inicio: string;
  fin: string;
  todoElDia: boolean;
  porcentaje: number;
  estado: EstadoEvento;
  vencido: boolean;
  lugar: string | null;
  prioridad: number;
  tercero: { id: number; nombre: string } | null;
  asignado: { id: number; nombre: string } | null;
  elemento: { nombre: string; ruta: string | null } | null;
}

export interface FichaEvento extends EventoAgenda {
  nota: string | null;
  contacto: { id: number; nombre: string } | null;
  asignados: Array<{ id: number; nombre: string }>;
  autor: string | null;
  creado: string | null;
  modifico: string | null;
  modificado: string | null;
  correo: { asunto: string | null; de: string | null; para: string | null } | null;
  /** Código del tipo (AC_RDV…), para editar. */
  codigoTipo: string | null;
  /** Sin hora de fin guardada. */
  sinFin: boolean;
  idsAsignados: number[];
  puedeEliminar: boolean;
}

export interface CategoriaAgenda {
  clave: string;
  nombre: string;
  automatica: boolean;
}

export interface VistaAgenda {
  desde: string;
  hasta: string;
  eventos: EventoAgenda[];
  /** Automáticos agrupados por día y categoría (son miles: se abren en la lista). */
  automaticos: Array<{ dia: string; categoria: string; nombre: string; cantidad: number }>;
  pendientes: { vencidos: number; hoy: number; proximos: number };
  categorias: CategoriaAgenda[];
  usuarios: Array<{ id: number; nombre: string }>;
  /** «mios», «todos» o el id del usuario cuyos eventos se ven. */
  filtroUsuario: string;
  puedeVerTodos: boolean;
  truncado: boolean;
}

/** Tipos de evento manual (c_actioncomm.code) en español. */
const MANUALES: Record<string, CategoriaAgenda> = {
  AC_RDV: { clave: 'reunion', nombre: 'Reunión', automatica: false },
  AC_TEL: { clave: 'llamada', nombre: 'Llamada', automatica: false },
  AC_INT: { clave: 'visita', nombre: 'Visita en sitio', automatica: false },
  AC_EMAIL: { clave: 'correo', nombre: 'Correo', automatica: false },
  AC_EMAIL_IN: { clave: 'correo', nombre: 'Correo', automatica: false },
  AC_FAX: { clave: 'correo', nombre: 'Correo', automatica: false },
  AC_OTH: { clave: 'otro', nombre: 'Otro', automatica: false },
};
const CONFERENCIA: CategoriaAgenda = {
  clave: 'conferencia',
  nombre: 'Conferencia',
  automatica: false,
};
const OTRO = MANUALES.AC_OTH;

/** Categorías de los eventos automáticos, por el prefijo de su código (el más largo primero). */
const AUTOMATICOS: Array<[string, CategoriaAgenda]> = [
  ['AC_BILL_SUPPLIER_', { clave: 'compras', nombre: 'Facturas de compra', automatica: true }],
  ['AC_ORDER_SUPPLIER_', { clave: 'ordenes', nombre: 'Órdenes de compra', automatica: true }],
  ['AC_BILL_', { clave: 'ventas', nombre: 'Facturas de venta', automatica: true }],
  ['AC_ORDER_', { clave: 'pedidos', nombre: 'Pedidos', automatica: true }],
  ['AC_PROPAL_', { clave: 'presupuestos', nombre: 'Presupuestos', automatica: true }],
  ['AC_PRODUCT_', { clave: 'productos', nombre: 'Productos', automatica: true }],
  ['AC_COMPANY_', { clave: 'terceros', nombre: 'Terceros', automatica: true }],
  ['AC_CONTACT_', { clave: 'terceros', nombre: 'Terceros', automatica: true }],
  ['AC_USER_', { clave: 'usuarios', nombre: 'Usuarios', automatica: true }],
  ['AC_PAYMENT', { clave: 'pagos', nombre: 'Pagos', automatica: true }],
];
const AUTO_OTRO: CategoriaAgenda = {
  clave: 'sistema',
  nombre: 'Otros automáticos',
  automatica: true,
};

const CATEGORIAS: CategoriaAgenda[] = [
  ...new Map(
    [...Object.values(MANUALES), CONFERENCIA, ...AUTOMATICOS.map(([, c]) => c), AUTO_OTRO].map(
      (c) => [c.clave, c],
    ),
  ).values(),
];

export function categoriaAutomatico(codigo: string): CategoriaAgenda {
  return AUTOMATICOS.find(([p]) => codigo.startsWith(p))?.[1] ?? AUTO_OTRO;
}

function categoria(f: EventoFila): CategoriaAgenda {
  if (f.clase === 'systemauto') return categoriaAutomatico(f.codigo ?? '');
  if ((f.codigoTipo ?? '').startsWith('AC_EO_')) return CONFERENCIA;
  return MANUALES[f.codigoTipo ?? ''] ?? OTRO;
}

/** Ventana de la web que abre el objeto vinculado (elementtype de Dolibarr). */
const ELEMENTOS: Record<string, { nombre: string; ruta: string | null }> = {
  invoice: { nombre: 'Factura de venta', ruta: 'facturas' },
  facture: { nombre: 'Factura de venta', ruta: 'facturas' },
  invoice_supplier: { nombre: 'Factura de compra', ruta: 'facturas-proveedor' },
  facture_fournisseur: { nombre: 'Factura de compra', ruta: 'facturas-proveedor' },
  order_supplier: { nombre: 'Orden de compra', ruta: 'ordenes-compra' },
  commande_fournisseur: { nombre: 'Orden de compra', ruta: 'ordenes-compra' },
  order: { nombre: 'Pedido', ruta: 'pedidos' },
  commande: { nombre: 'Pedido', ruta: 'pedidos' },
  propal: { nombre: 'Presupuesto', ruta: 'presupuestos' },
  product: { nombre: 'Producto', ruta: 'productos' },
  societe: { nombre: 'Tercero', ruta: 'terceros' },
  user: { nombre: 'Usuario', ruta: 'usuarios' },
};

export function estadoEvento(porcentaje: number): EstadoEvento {
  if (porcentaje < 0) return 'no_aplica';
  if (porcentaje >= 100) return 'hecho';
  return porcentaje === 0 ? 'por_hacer' : 'en_curso';
}

const nombreDe = (u: { login: string; nombre: string | null; apellido: string | null }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ').trim() || u.login;

function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a ?? 0, (m ?? 1) - 1, (d ?? 1) + dias));
  return f.toISOString().slice(0, 10);
}

/**
 * Agenda (reemplaza comm/action/index.php y list.php, consulta): los eventos del rango con sus
 * tipos, el tercero y el objeto vinculado, los automáticos contados por día y categoría y los
 * pendientes del usuario. Exige «Leer los eventos propios» (agenda.myactions.read); sin «Leer los
 * eventos de los demás» solo los asignados a uno mismo, y sin «Ver todos los clientes» solo los
 * eventos sin tercero o de sus terceros, como list.php.
 */
@Injectable()
export class AgendaService {
  constructor(
    private readonly repositorio: AgendaRepositorio,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly terceros: TercerosService,
    private readonly reloj: Reloj,
  ) {}

  private alcance(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    usuario: unknown,
  ): { alcance: AlcanceAgenda; filtro: string; veTodos: boolean } {
    if (!actor.admin && !tiene('agenda.myactions.read')) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver la agenda.' });
    }
    const veTodos = actor.admin || tiene('agenda.allactions.read');
    const pedido = typeof usuario === 'string' ? usuario.trim() : '';
    let asignadoA: number | null = actor.id;
    let filtro = 'mios';
    if (veTodos) {
      if (pedido === '' || pedido === 'todos') {
        asignadoA = null;
        filtro = 'todos';
      } else if (/^\d+$/.test(pedido) && Number(pedido) > 0) {
        asignadoA = Number(pedido);
        filtro = pedido;
      }
    }
    const comercial = actor.admin || tiene('societe.client.voir') ? null : actor.id;
    return { alcance: { entity: actor.entity, asignadoA, comercial }, filtro, veTodos };
  }

  private rango(desde: unknown, hasta: unknown): { desde: string; hasta: string } {
    const hoy = formatearFecha(this.reloj.ahora());
    const d = typeof desde === 'string' && FECHA.test(desde) ? desde : hoy.slice(0, 8) + '01';
    const h = typeof hasta === 'string' && FECHA.test(hasta) ? hasta : sumarDias(d, 34);
    if (h < d) throw new BadRequestException({ error: 'El rango de fechas está al revés.' });
    if (sumarDias(d, MAX_DIAS) < h) {
      throw new BadRequestException({ error: `Consulte máximo ${MAX_DIAS} días a la vez.` });
    }
    return { desde: d, hasta: h };
  }

  /** card.php $usercancreate / $usercandelete para un evento. */
  private permisoSobre(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    accion: 'create' | 'delete',
  ): (f: EventoFila) => boolean {
    const todos = actor.admin || tiene(`agenda.allactions.${accion}`);
    const propios = actor.admin || tiene(`agenda.myactions.${accion}`);
    return (f) => todos || (propios && (f.idAutor === actor.id || f.idAsignado === actor.id));
  }

  private async enriquecer(
    filas: EventoFila[],
    puedeEditar: (f: EventoFila) => boolean = () => false,
  ): Promise<EventoAgenda[]> {
    const [usuarios, terceros] = await Promise.all([
      this.usuarios.nombresPorIds(filas.flatMap((f) => (f.idAsignado ? [f.idAsignado] : []))),
      this.terceros.nombresPorIds(filas.flatMap((f) => (f.idTercero ? [f.idTercero] : []))),
    ]);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return filas.map((f) => {
      const c = categoria(f);
      const estado = estadoEvento(f.porcentaje);
      const usuario = f.idAsignado ? usuarios.get(f.idAsignado) : undefined;
      const elemento = f.elemento ? ELEMENTOS[f.elemento] : undefined;
      return {
        id: f.id,
        ref: f.ref,
        titulo: f.titulo,
        categoria: c.clave,
        tipo: c.nombre,
        automatico: c.automatica,
        editable: !c.automatica && puedeEditar(f),
        inicio: f.inicio,
        fin: f.fin < f.inicio ? f.inicio : f.fin,
        todoElDia: f.todoElDia,
        porcentaje: f.porcentaje,
        estado,
        vencido: (estado === 'por_hacer' || estado === 'en_curso') && f.fin < ahora,
        lugar: f.lugar,
        prioridad: f.prioridad,
        tercero: f.idTercero
          ? { id: f.idTercero, nombre: terceros.get(f.idTercero) ?? `#${f.idTercero}` }
          : null,
        asignado: usuario ? { id: usuario.id, nombre: nombreDe(usuario) } : null,
        elemento:
          f.elemento && f.idElemento
            ? {
                nombre: elemento?.nombre ?? f.elemento,
                ruta: elemento?.ruta ? `/v/${elemento.ruta}/${f.idElemento}` : null,
              }
            : null,
      };
    });
  }

  /** El calendario del rango: eventos, automáticos por día y pendientes del usuario. */
  async vista(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    consulta: { desde?: unknown; hasta?: unknown; usuario?: unknown; tercero?: unknown },
  ): Promise<VistaAgenda> {
    const { alcance, filtro, veTodos } = this.alcance(actor, tiene, consulta.usuario);
    const { desde, hasta } = this.rango(consulta.desde, consulta.hasta);
    const idTercero = Number(consulta.tercero) > 0 ? Number(consulta.tercero) : null;
    const desdeHora = `${desde} 00:00:00`;
    const hastaHora = `${sumarDias(hasta, 1)} 00:00:00`;
    const ahora = this.reloj.ahora();
    const hoy = formatearFecha(ahora);
    const [filas, porDia, pendientes, usuarios] = await Promise.all([
      this.repositorio.eventos(
        alcance,
        desdeHora,
        hastaHora,
        { automaticos: false, idTercero },
        MAX_EVENTOS,
      ),
      this.repositorio.automaticosPorDia(alcance, desdeHora, hastaHora, idTercero),
      this.repositorio.pendientes(
        { ...alcance, asignadoA: actor.id },
        formatearFechaHora(ahora),
        `${hoy} 00:00:00`,
        `${sumarDias(hoy, 1)} 00:00:00`,
        `${sumarDias(hoy, 8)} 00:00:00`,
      ),
      veTodos ? this.usuarios.activos(actor.entity) : Promise.resolve([]),
    ]);
    const agrupados = new Map<
      string,
      { dia: string; categoria: string; nombre: string; cantidad: number }
    >();
    for (const g of porDia) {
      const c = categoriaAutomatico(g.codigo);
      const clave = `${g.dia}|${c.clave}`;
      const actual = agrupados.get(clave);
      if (actual) actual.cantidad += g.cantidad;
      else
        agrupados.set(clave, {
          dia: g.dia,
          categoria: c.clave,
          nombre: c.nombre,
          cantidad: g.cantidad,
        });
    }
    return {
      desde,
      hasta,
      eventos: await this.enriquecer(
        filas.slice(0, MAX_EVENTOS),
        this.permisoSobre(actor, tiene, 'create'),
      ),
      automaticos: [...agrupados.values()].sort(
        (a, b) => a.dia.localeCompare(b.dia) || b.cantidad - a.cantidad,
      ),
      pendientes,
      categorias: CATEGORIAS,
      usuarios: usuarios.map((u) => ({ id: u.id, nombre: nombreDe(u) })),
      filtroUsuario: filtro,
      puedeVerTodos: veTodos,
      truncado: filas.length > MAX_EVENTOS,
    };
  }

  /** Los eventos automáticos del rango, de una categoría o de todas (hasta 2000). */
  async automaticos(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    consulta: {
      desde?: unknown;
      hasta?: unknown;
      usuario?: unknown;
      tercero?: unknown;
      categoria?: unknown;
    },
  ): Promise<{ eventos: EventoAgenda[]; truncado: boolean }> {
    const { alcance } = this.alcance(actor, tiene, consulta.usuario);
    const { desde, hasta } = this.rango(consulta.desde, consulta.hasta);
    const idTercero = Number(consulta.tercero) > 0 ? Number(consulta.tercero) : null;
    const desdeHora = `${desde} 00:00:00`;
    const hastaHora = `${sumarDias(hasta, 1)} 00:00:00`;
    let codigos: string[] | undefined;
    const cat = typeof consulta.categoria === 'string' ? consulta.categoria : '';
    if (cat) {
      const todos = await this.repositorio.automaticosPorDia(
        alcance,
        desdeHora,
        hastaHora,
        idTercero,
      );
      codigos = [...new Set(todos.map((g) => g.codigo))].filter(
        (c) => categoriaAutomatico(c).clave === cat,
      );
      if (!codigos.length) return { eventos: [], truncado: false };
    }
    const filas = await this.repositorio.eventos(
      alcance,
      desdeHora,
      hastaHora,
      { automaticos: true, codigos, idTercero },
      MAX_AUTOMATICOS,
    );
    return {
      eventos: await this.enriquecer(filas.slice(0, MAX_AUTOMATICOS)),
      truncado: filas.length > MAX_AUTOMATICOS,
    };
  }

  /** Ficha de un evento: datos, nota, asignados, contacto, correo y auditoría. */
  async ficha(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
  ): Promise<FichaEvento> {
    const { alcance } = this.alcance(actor, tiene, 'todos');
    const d = await this.repositorio.detalle(alcance, id);
    if (!d) throw new NotFoundException({ error: 'El evento no existe o no lo puede ver.' });
    const [base] = await this.enriquecer([d], this.permisoSobre(actor, tiene, 'create'));
    const idsUsuarios = [
      ...d.asignados,
      ...(d.idAutor ? [d.idAutor] : []),
      ...(d.idModifico ? [d.idModifico] : []),
    ];
    const [usuarios, contactos] = await Promise.all([
      this.usuarios.nombresPorIds(idsUsuarios),
      d.idContacto
        ? this.terceros.nombresContactosPorIds([d.idContacto])
        : Promise.resolve(new Map<number, string>()),
    ]);
    const nombre = (idU: number | null) => {
      const u = idU ? usuarios.get(idU) : undefined;
      return u ? nombreDe(u) : null;
    };
    return {
      ...base,
      nota: d.nota,
      contacto: d.idContacto
        ? { id: d.idContacto, nombre: contactos.get(d.idContacto) || `#${d.idContacto}` }
        : null,
      asignados: d.asignados.map((x) => ({ id: x, nombre: nombre(x) ?? `#${x}` })),
      autor: nombre(d.idAutor),
      creado: d.creado,
      modifico: nombre(d.idModifico),
      modificado: d.modificado,
      correo: d.correo,
      codigoTipo: d.codigoTipo,
      sinFin: d.sinFin,
      idsAsignados: d.asignados,
      puedeEliminar: this.permisoSobre(actor, tiene, 'delete')(d),
    };
  }
}
