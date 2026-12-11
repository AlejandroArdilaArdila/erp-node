import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { z } from 'zod';
import { ViaticosRepositorio } from './viaticos.repositorio.js';

const TIPO_NOTA = 'GASTOSVIATICOS_TIPO_NOTA';
const DIAS_ALERTA = 'GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR';
const POR_TIPO = 'INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO';
/** Cuentas de anticipos de Integros › Contabilidad: la nota con ellas exige un proveedor. */
const ANTICIPOS_INTEGROS = [
  'INTEGROS_CUENTA_ANTICIPO_RECIBOCAJA',
  'INTEGROS_CUENTA_ANTICIPO_EGRESO',
];

/** Cuentas que usa el módulo (admin/setup.php). */
const CUENTAS = [
  {
    constante: 'GASTOSVIATICOS_CUENTA_ANTICIPO',
    titulo: 'Anticipos de viáticos',
    uso: 'anticipos de viáticos',
    ayuda:
      'Se debita al desembolsar (egreso) y se acredita al legalizar o al recibir el reintegro. Normalmente una subcuenta de 1330 (anticipos a trabajadores).',
  },
  {
    constante: 'GASTOSVIATICOS_CUENTA_CXC',
    titulo: 'Cuenta por cobrar al empleado',
    uso: 'cuenta por cobrar al empleado',
    ayuda:
      'Se debita al legalizar con el dinero que el empleado no gastó, y se acredita cuando lo devuelve (recibo de caja) o se le descuenta por nómina. Normalmente una subcuenta de 1365.',
  },
  {
    constante: 'GASTOSVIATICOS_CUENTA_EXCESO',
    titulo: 'Cuenta por pagar al empleado',
    uso: 'cuenta por pagar al empleado',
    ayuda:
      'Se acredita al legalizar cuando el empleado gastó más de lo aprobado, y se debita con el egreso que le paga esa diferencia. Normalmente una subcuenta de 2335.',
  },
] as const;

/** Permisos del módulo con su explicación y sección (ViaticosPermisos::PERMISOS). */
const PERMISOS: Array<[string, string, string, string]> = [
  [
    'show_list_viaticos',
    'Entrar al módulo y ver el listado de viáticos',
    'Sin «Ver los viáticos de todos», solo aparecen los del propio usuario.',
    'Básico',
  ],
  [
    'view_viatico',
    'Abrir la ficha de un viático',
    'Ver gastos, documentos, validaciones e historial de los viáticos que puede ver.',
    'Básico',
  ],
  [
    'create_viatico',
    'Crear solicitudes de viáticos',
    'Crea viáticos a su propio nombre, en borrador o solicitado.',
    'Básico',
  ],
  [
    'edit_viatico',
    'Editar solicitudes de viáticos',
    'Cambia monto solicitado, descripción y estado borrador/solicitado de los viáticos que puede ver.',
    'Básico',
  ],
  [
    'delete_viatico',
    'Eliminar viáticos en borrador o solicitados',
    'No aplica a viáticos desembolsados o legalizados.',
    'Básico',
  ],
  ['pdf_viatico', 'Descargar el PDF del viático', '', 'Básico'],
  [
    'ver_todos_viaticos',
    'Ver los viáticos de todos los empleados',
    'Sin este permiso cada usuario solo ve y trabaja con los suyos. Lo necesitan aprobadores, tesorería y contabilidad.',
    'Supervisión',
  ],
  [
    'crear_viatico_otros',
    'Crear y editar viáticos a nombre de otros empleados',
    'Permite elegir el solicitante (por ejemplo, una asistente que registra los viajes del equipo).',
    'Supervisión',
  ],
  [
    'aprobar_viatico',
    'Aprobar viáticos',
    'Define el monto y la fecha de aprobación y pasa el viático a Aprobado.',
    'Supervisión',
  ],
  [
    'anular_viatico',
    'Anular viáticos que aún no se han desembolsado',
    'Para los ya desembolsados primero se anula el desembolso.',
    'Supervisión',
  ],
  [
    'save_gasto_viatico',
    'Registrar gastos',
    'Agrega gastos con soporte a un viático desembolsado.',
    'Gastos',
  ],
  [
    'edit_gasto_viatico',
    'Editar gastos y quitar soportes',
    'Solo mientras el viático esté desembolsado.',
    'Gastos',
  ],
  [
    'delete_gasto_viatico',
    'Eliminar gastos',
    'Solo mientras el viático esté desembolsado.',
    'Gastos',
  ],
  ['archivo_gasto_viatico', 'Ver los soportes de los gastos', '', 'Gastos'],
  ['centro_costos_gasto_viatico', 'Elegir el centro de costo de cada gasto', '', 'Gastos'],
  ['create_tercero', 'Crear terceros desde el formulario de gastos', '', 'Gastos'],
  [
    'desembolsar_viatico',
    'Desembolsar y cobrar o pagar la diferencia',
    'Genera el egreso del desembolso, el recibo de reintegro, el cobro por nómina y el egreso del exceso. Tesorería.',
    'Tesorería y contabilidad',
  ],
  [
    'anular_desembolso_viatico',
    'Anular desembolsos, reintegros, cobros por nómina y pagos del exceso',
    'Corrige documentos ya generados; cada anulación reversa su asiento.',
    'Tesorería y contabilidad',
  ],
  [
    'save_viatico',
    'Legalizar viáticos y revertir la legalización',
    'Genera la nota contable con los gastos y cierra el viático.',
    'Tesorería y contabilidad',
  ],
  [
    'show_comprobante_egreso',
    'Abrir los documentos contables del viático',
    'Enlaces a egresos, recibos y notas contables desde la ficha.',
    'Tesorería y contabilidad',
  ],
];

const BASICO = [
  'show_list_viaticos',
  'view_viatico',
  'create_viatico',
  'edit_viatico',
  'delete_viatico',
  'pdf_viatico',
];
const GASTOS = [
  'save_gasto_viatico',
  'edit_gasto_viatico',
  'delete_gasto_viatico',
  'archivo_gasto_viatico',
  'centro_costos_gasto_viatico',
];
/** Grupos de ejemplo que propone el módulo. */
const EJEMPLOS: Array<{ nombre: string; para: string; permisos: string[] }> = [
  {
    nombre: 'Viáticos – Solicitantes',
    para: 'Empleados que viajan: crean sus viáticos, ven solo los suyos y reportan sus gastos.',
    permisos: [...BASICO, ...GASTOS],
  },
  {
    nombre: 'Viáticos – Aprobadores',
    para: 'Jefes de área: ven los de todos, crean para su gente, aprueban y anulan solicitudes.',
    permisos: [
      ...BASICO,
      'ver_todos_viaticos',
      'crear_viatico_otros',
      'aprobar_viatico',
      'anular_viatico',
      'archivo_gasto_viatico',
    ],
  },
  {
    nombre: 'Viáticos – Tesorería y contabilidad',
    para: 'Quien entrega y cobra el dinero y legaliza: desembolsa, legaliza, cobra o paga la diferencia y corrige documentos.',
    permisos: [
      'show_list_viaticos',
      'view_viatico',
      'pdf_viatico',
      'ver_todos_viaticos',
      ...GASTOS,
      'create_tercero',
      'desembolsar_viatico',
      'anular_desembolso_viatico',
      'save_viatico',
      'show_comprobante_egreso',
    ],
  },
];

export interface CuentaConfigViatico {
  constante: string;
  titulo: string;
  ayuda: string;
  /** Código guardado ('' si no está configurada). */
  codigo: string;
  nombre: string;
  /** '' si sirve; si no, por qué no. */
  error: string;
}

export interface ConfiguracionViatico {
  cuentas: CuentaConfigViatico[];
  /** La numeración de notas contables va por tipo: hay que elegir el de la legalización. */
  porTipo: boolean;
  tipoNota: number | null;
  tipos: Array<{ id: number; etiqueta: string }>;
  errorTipo: string;
  diasAlerta: number;
}

export interface PermisoViaticoInfo {
  clave: string;
  titulo: string;
  explicacion: string;
  seccion: string;
  grupos: string[];
  usuarios: number;
}

const ENTRADA = z.object({
  cuentas: z.record(z.string(), z.string().max(32)).default({}),
  tipoNota: z.coerce.number().int().nullable().optional(),
  diasAlerta: z.coerce.number(),
});

/**
 * Configuración de Gastos y viáticos (admin/setup.php y admin/permisos.php): las tres cuentas
 * contables, el tipo de nota de la legalización (si la numeración va por tipo), los días para la
 * alerta de legalizar y la guía de permisos con quién los tiene hoy. Solo el administrador.
 *
 * Corrige setup.php: guardaba las cuentas aunque los días fallaran (quedaba a medias); aceptaba
 * cuentas inexistentes, inactivas o con subcuentas (solo lo mostraba después) y las de anticipos
 * de Integros › Contabilidad, con las que la legalización falla al validar la nota.
 */
@Injectable()
export class ConfiguracionViaticoService {
  constructor(
    private readonly repo: ViaticosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador configura Gastos y viáticos.',
      });
    }
  }

  /** '' si la cuenta sirve para `uso`; si no, por qué no. */
  private async errorCuenta(
    codigo: string,
    uso: string,
    anticipos: Set<string>,
  ): Promise<{ nombre: string; error: string }> {
    if (!codigo) {
      return {
        nombre: '',
        error: `Falta configurar la cuenta de ${uso} en la configuración de Gastos y viáticos.`,
      };
    }
    const c = await this.repo.cuenta(codigo);
    if (!c) {
      return {
        nombre: '',
        error: `La cuenta ${codigo} configurada para ${uso} no existe en el plan de cuentas.`,
      };
    }
    if (!c.activa) {
      return {
        nombre: c.nombre,
        error: `La cuenta ${codigo} configurada para ${uso} está inactiva.`,
      };
    }
    if (c.hijas > 0) {
      return {
        nombre: c.nombre,
        error: `La cuenta ${codigo} configurada para ${uso} tiene subcuentas: elige una cuenta de movimiento.`,
      };
    }
    if (anticipos.has(c.codigo)) {
      return {
        nombre: c.nombre,
        error: `La cuenta ${codigo} es la de anticipos de clientes o proveedores de Contabilidad: con ella la nota de la legalización exige un proveedor. Usa una cuenta propia para ${uso}.`,
      };
    }
    return { nombre: c.nombre, error: '' };
  }

  private async anticiposIntegros(): Promise<Set<string>> {
    const v = await this.constantes.valores(ANTICIPOS_INTEGROS);
    return new Set(ANTICIPOS_INTEGROS.map((k) => (v.get(k) ?? '').trim()).filter(Boolean));
  }

  async leer(actor: UsuarioAutenticado): Promise<ConfiguracionViatico> {
    this.exigirAdmin(actor);
    const cfg = await this.constantes.valores([
      ...CUENTAS.map((c) => c.constante),
      TIPO_NOTA,
      DIAS_ALERTA,
      POR_TIPO,
    ]);
    const anticipos = await this.anticiposIntegros();
    const cuentas: CuentaConfigViatico[] = [];
    for (const c of CUENTAS) {
      const codigo = (cfg.get(c.constante) ?? '').trim();
      const r = await this.errorCuenta(codigo, c.uso, anticipos);
      cuentas.push({ constante: c.constante, titulo: c.titulo, ayuda: c.ayuda, codigo, ...r });
    }
    const porTipo = Number.parseInt(cfg.get(POR_TIPO) ?? '') > 0;
    const tipos = porTipo ? await this.repo.tiposNota() : [];
    const idTipo = Number.parseInt(cfg.get(TIPO_NOTA) ?? '');
    let errorTipo = '';
    if (porTipo) {
      if (!(idTipo > 0)) {
        errorTipo =
          'Falta elegir el tipo de nota contable de la legalización en la configuración de Gastos y viáticos.';
      } else if (!tipos.some((t) => t.id === idTipo)) {
        errorTipo =
          'El tipo de nota contable configurado para la legalización no existe, está inactivo o no tiene numeración.';
      }
    }
    const dias = Number.parseInt(cfg.get(DIAS_ALERTA) ?? '');
    return {
      cuentas,
      porTipo,
      tipoNota: idTipo > 0 ? idTipo : null,
      tipos: tipos.map((t) => ({ id: t.id, etiqueta: `${t.etiqueta} (${t.mascara})` })),
      errorTipo,
      diasAlerta: dias > 0 ? dias : 15,
    };
  }

  /** Guarda todo o nada: primero revisa cada valor. Cuenta vacía la quita. */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const r = ENTRADA.safeParse(cuerpo ?? {});
    if (!r.success) throw new BadRequestException({ error: 'Datos inválidos.' });
    const e = r.data;
    const dias = e.diasAlerta;
    if (!Number.isInteger(dias) || dias < 1 || dias > 365) {
      throw new BadRequestException({ error: 'Los días de alerta deben estar entre 1 y 365.' });
    }
    const anticipos = await this.anticiposIntegros();
    const valores: Array<[string, string]> = [];
    for (const c of CUENTAS) {
      const codigo = (e.cuentas[c.constante] ?? '').trim();
      if (codigo) {
        const v = await this.errorCuenta(codigo, c.uso, anticipos);
        if (v.error) throw new BadRequestException({ error: v.error });
      }
      valores.push([c.constante, codigo]);
    }
    const porTipo =
      Number.parseInt((await this.constantes.valores([POR_TIPO])).get(POR_TIPO) ?? '') > 0;
    if (porTipo) {
      const id = e.tipoNota ?? 0;
      if (id > 0 && !(await this.repo.tiposNota()).some((t) => t.id === id)) {
        throw new BadRequestException({
          error: 'El tipo de nota contable elegido no existe, está inactivo o no tiene numeración.',
        });
      }
      valores.push([TIPO_NOTA, id > 0 ? String(id) : '']);
    }
    valores.push([DIAS_ALERTA, String(dias)]);
    await this.transacciones.ejecutar(async (tx) => {
      for (const [k, v] of valores) await this.constantes.guardar(tx, k, v, actor.entity);
    });
    return { mensaje: 'Configuración guardada.' };
  }

  /**
   * Guía de permisos: cada permiso con su explicación y quién lo tiene hoy (`titulares`, por clave
   * `solicitudes.<permiso>`, lo da el dominio de usuarios), y los grupos de ejemplo.
   */
  permisos(
    actor: UsuarioAutenticado,
    titulares: Map<string, { grupos: string[]; usuarios: number }>,
  ): {
    permisos: PermisoViaticoInfo[];
    ejemplos: Array<{ nombre: string; para: string; permisos: string[] }>;
  } {
    this.exigirAdmin(actor);
    const titulo = new Map(PERMISOS.map(([k, t]) => [k, t]));
    return {
      permisos: PERMISOS.map(([clave, t, explicacion, seccion]) => {
        const h = titulares.get(`solicitudes.${clave}`);
        return {
          clave,
          titulo: t,
          explicacion,
          seccion,
          grupos: h?.grupos ?? [],
          usuarios: h?.usuarios ?? 0,
        };
      }),
      ejemplos: EJEMPLOS.map((x) => ({
        ...x,
        permisos: x.permisos.map((k) => titulo.get(k) ?? k),
      })),
    };
  }
}
