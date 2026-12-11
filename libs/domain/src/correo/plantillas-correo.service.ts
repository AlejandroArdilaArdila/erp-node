import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { esHtml } from '@erp/dolibarr';
import { formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type DatosPlantilla,
  type PlantillaFila,
  PlantillasCorreoRepositorio,
} from './plantillas-correo.repositorio.js';
import { textoAHtml } from './correo.service.js';
import { plantillaSugerida } from './plantillas-sugeridas.js';
import { TIPOS_CORREO, type TipoCorreo } from './tipos-correo.js';
import {
  aplicarVariables,
  ejemplosDe,
  type VariableCorreo,
  variablesDe,
  variablesSinValor,
} from './variables-correo.js';

/** «Todos los documentos»: las plantillas `all` del ERP clásico, que valen para cualquier tipo. */
export const TODOS = 'todos';
export type TipoPlantilla = TipoCorreo | typeof TODOS;

/**
 * Tipo de plantilla del ERP clásico (type_template) con el que se guarda cada tipo de documento, y
 * los que además se leen (los de Dolibarr que ya existían).
 */
const TIPO_PLANTILLA: Record<TipoPlantilla, { guardar: string; leer: string[] }> = {
  factura: { guardar: 'facture_send', leer: ['facture_send'] },
  nota_credito: { guardar: 'erp_nota_credito_send', leer: ['erp_nota_credito_send'] },
  recibo_caja: { guardar: 'erp_recibo_caja_send', leer: ['erp_recibo_caja_send'] },
  egreso: { guardar: 'erp_egreso_send', leer: ['erp_egreso_send'] },
  orden_compra: { guardar: 'order_supplier_send', leer: ['order_supplier_send'] },
  documento_soporte: { guardar: 'invoice_supplier_send', leer: ['invoice_supplier_send'] },
  pedido: { guardar: 'order_send', leer: ['order_send'] },
  presupuesto: { guardar: 'propal_send', leer: ['propal_send', 'propal'] },
  nomina: { guardar: 'nomina_send', leer: ['nomina_send'] },
  general: { guardar: 'erp_general_send', leer: ['erp_general_send'] },
  todos: { guardar: 'all', leer: ['all'] },
};

const TIPO_DE = new Map<string, TipoPlantilla>(
  (Object.entries(TIPO_PLANTILLA) as Array<[TipoPlantilla, { leer: string[] }]>).flatMap(
    ([tipo, x]) => x.leer.map((l) => [l, tipo] as [string, TipoPlantilla]),
  ),
);

const TIPOS_PLANTILLA = [...TIPOS_CORREO.map((x) => x.tipo), TODOS] as TipoPlantilla[];

/** Una plantilla para la pantalla y para el panel «Enviar por correo». */
export interface PlantillaCorreo {
  id: number;
  tipo: TipoPlantilla;
  nombre: string;
  asunto: string;
  contenido: string;
  adjuntar: boolean;
  predeterminada: boolean;
  activa: boolean;
  privada: boolean;
  /** Es de todas las entidades (entity 0, del ERP clásico). */
  global: boolean;
}

export interface EstadoPlantillas {
  tipos: Array<{
    tipo: TipoPlantilla;
    nombre: string;
    /** Con `previa`: el contenido con los valores de ejemplo (para la miniatura). */
    plantillas: Array<PlantillaCorreo & { previa: string }>;
    variables: VariableCorreo[];
  }>;
}

/** Asunto y cuerpo listos para encolar. */
export interface CorreoCompuesto {
  asunto: string;
  html: string;
  adjuntar: boolean;
  idPlantilla: number | null;
}

const esquema = z.object({
  tipo: z.enum(TIPOS_PLANTILLA as [TipoPlantilla, ...TipoPlantilla[]], {
    error: 'Tipo de documento inválido.',
  }),
  nombre: z.string().trim().min(1, 'Escriba el nombre.').max(180, 'Máximo 180 caracteres.'),
  asunto: z.string().trim().min(1, 'Escriba el asunto.').max(255, 'Máximo 255 caracteres.'),
  contenido: z
    .string()
    .trim()
    .min(1, 'Escriba el contenido.')
    .max(200_000, 'El contenido es demasiado largo.'),
  adjuntar: z.boolean().default(true),
  activa: z.boolean().default(true),
  privada: z.boolean().default(false),
  predeterminada: z.boolean().default(false),
  posicion: z.coerce.number().int().min(0).max(9999).default(100),
});

const esquemaVista = z.object({
  tipo: z.enum(TIPOS_PLANTILLA as [TipoPlantilla, ...TipoPlantilla[]]),
  asunto: z.string().max(255).default(''),
  contenido: z.string().max(200_000).default(''),
});

function leer<T>(e: z.ZodType<T>, cuerpo: unknown): T {
  const r = e.safeParse(cuerpo);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

const nombreTipo = (t: TipoPlantilla) =>
  t === TODOS ? 'Todos los documentos' : (TIPOS_CORREO.find((x) => x.tipo === t)?.nombre ?? t);

/**
 * Plantillas de correo por tipo de documento (llx_c_email_templates, compatibles con el ERP
 * clásico) con variables (`__REF__`, `__TERCERO__`…) y vista previa. `componer` arma el asunto y el
 * cuerpo de un envío con la plantilla elegida, la predeterminada o la sugerida.
 */
@Injectable()
export class PlantillasCorreoService {
  constructor(
    private readonly repo: PlantillasCorreoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede configurar las plantillas de correo.',
      });
    }
  }

  private aVista(f: PlantillaFila): PlantillaCorreo {
    return {
      id: f.id,
      tipo: TIPO_DE.get(f.tipoPlantilla) ?? TODOS,
      nombre: f.nombre,
      asunto: f.asunto,
      contenido: f.contenido,
      adjuntar: f.adjuntar,
      predeterminada: f.predeterminada,
      activa: f.activa,
      privada: f.privada,
      global: f.entidad === 0,
    };
  }

  async estado(actor: UsuarioAutenticado): Promise<EstadoPlantillas> {
    this.exigirAdmin(actor);
    const todas = await this.repo.deTipos(actor.entity, actor.id, [...TIPO_DE.keys()]);
    const vistas = todas.map((f) => this.aVista(f));
    return {
      tipos: TIPOS_PLANTILLA.map((tipo) => ({
        tipo,
        nombre: nombreTipo(tipo),
        plantillas: vistas
          .filter((p) => p.tipo === tipo)
          .map((p) => ({
            ...p,
            previa: aplicarVariables(
              p.contenido,
              ejemplosDe(tipo === TODOS ? 'general' : tipo),
              'html',
            ),
          })),
        variables: variablesDe(tipo === TODOS ? 'general' : tipo),
      })),
    };
  }

  /** La plantilla sugerida de un tipo (para «Usar la sugerida»). */
  sugerida(actor: UsuarioAutenticado, tipo: string) {
    this.exigirAdmin(actor);
    const t = TIPOS_CORREO.find((x) => x.tipo === tipo)?.tipo ?? 'general';
    return plantillaSugerida(t);
  }

  private datos(d: z.infer<typeof esquema>): DatosPlantilla {
    return {
      tipoPlantilla: TIPO_PLANTILLA[d.tipo].guardar,
      nombre: d.nombre,
      asunto: d.asunto.replace(/[\r\n]+/g, ' '),
      contenido: d.contenido,
      adjuntar: d.adjuntar,
      activa: d.activa,
      privada: d.privada,
      posicion: d.posicion,
    };
  }

  async crear(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    this.exigirAdmin(actor);
    const d = leer(esquema, cuerpo);
    const datos = this.datos(d);
    if (await this.repo.nombreUsado(actor.entity, datos.tipoPlantilla, d.nombre, 0)) {
      throw new ConflictException({
        error: `Ya hay una plantilla «${d.nombre}» para ese documento.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar(async (tx) => {
      const id = await this.repo.crear(tx, actor.entity, actor.id, datos, ahora);
      if (d.predeterminada && d.activa && !d.privada) {
        await this.repo.fijarPredeterminada(tx, actor.entity, datos.tipoPlantilla, id);
      }
      return id;
    });
    return { id, mensaje: `Plantilla «${d.nombre}» creada.` };
  }

  private async propia(actor: UsuarioAutenticado, id: number): Promise<PlantillaFila> {
    this.exigirAdmin(actor);
    const p = await this.repo.una(id, actor.entity, actor.id);
    if (!p || !TIPO_DE.has(p.tipoPlantilla)) {
      throw new NotFoundException({ error: 'La plantilla no existe.' });
    }
    return p;
  }

  async editar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    const antes = await this.propia(actor, id);
    const d = leer(esquema, cuerpo);
    const datos = this.datos(d);
    if (await this.repo.nombreUsado(actor.entity, datos.tipoPlantilla, d.nombre, id)) {
      throw new ConflictException({
        error: `Ya hay una plantilla «${d.nombre}» para ese documento.`,
      });
    }
    const queda = d.predeterminada && d.activa && !d.privada;
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.una(id, actor.entity, actor.id, tx, true);
      await this.repo.editar(tx, id, actor.id, datos);
      if (queda) {
        await this.repo.fijarPredeterminada(tx, actor.entity, datos.tipoPlantilla, id);
      } else if (antes.predeterminada) {
        await this.repo.quitarPredeterminada(tx, id);
      }
    });
    return { mensaje: `Plantilla «${d.nombre}» guardada.` };
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<{ mensaje: string }> {
    const p = await this.propia(actor, id);
    await this.repo.eliminar(id);
    return { mensaje: `Plantilla «${p.nombre}» eliminada.` };
  }

  /** Vista previa con valores de ejemplo, y las variables que no se reconocen. */
  vistaPrevia(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): { asunto: string; html: string; desconocidas: string[] } {
    this.exigirAdmin(actor);
    const d = leer(esquemaVista, cuerpo);
    const ejemplos = ejemplosDe(d.tipo === TODOS ? 'general' : d.tipo);
    ejemplos['FECHA_HOY'] = formatearFecha(this.reloj.ahora()).split('-').reverse().join('/');
    return {
      asunto: aplicarVariables(d.asunto, ejemplos, 'texto'),
      html: aplicarVariables(d.contenido, ejemplos, 'html'),
      desconocidas: variablesSinValor(`${d.asunto}\n${d.contenido}`, ejemplos),
    };
  }

  /** Plantillas activas para enviar un documento: las del tipo y las de todos. */
  async plantillasPara(
    entidad: number,
    idUsuario: number,
    tipo: TipoCorreo,
  ): Promise<PlantillaCorreo[]> {
    const filas = await this.repo.deTipos(entidad, idUsuario, [
      ...TIPO_PLANTILLA[tipo].leer,
      ...TIPO_PLANTILLA.todos.leer,
    ]);
    return filas
      .filter((f) => f.activa)
      .map((f) => this.aVista(f))
      .sort((a, b) => Number(a.tipo === TODOS) - Number(b.tipo === TODOS));
  }

  /**
   * Asunto y cuerpo de un envío: con la plantilla `idPlantilla`, o la predeterminada del tipo, o la
   * primera activa, o la sugerida. `valores` son las variables del documento (sin los __).
   */
  async componer(
    entidad: number,
    idUsuario: number,
    tipo: TipoCorreo,
    idPlantilla: number | null,
    valores: Record<string, string>,
  ): Promise<CorreoCompuesto> {
    const lista = await this.plantillasPara(entidad, idUsuario, tipo);
    const elegida =
      idPlantilla !== null
        ? lista.find((p) => p.id === idPlantilla)
        : (lista.find((p) => p.predeterminada && p.tipo === tipo) ??
          lista.find((p) => p.tipo === tipo));
    if (idPlantilla !== null && !elegida) {
      throw new BadRequestException({ error: 'La plantilla elegida no existe o está inactiva.' });
    }
    const p = elegida ?? { ...plantillaSugerida(tipo), id: null };
    const todos: Record<string, string> = {
      FECHA_HOY: formatearFecha(this.reloj.ahora()).split('-').reverse().join('/'),
      ...valores,
    };
    if (todos['TOTAL'] && todos['TOTAL_NUMERO'] === undefined) {
      todos['TOTAL_NUMERO'] = todos['TOTAL'].replace(/^\$\s*/, '');
    }
    // Una plantilla del ERP clásico en texto plano (dol_textishtml) pasa a párrafos HTML.
    const contenido = esHtml(p.contenido) ? p.contenido : textoAHtml(p.contenido);
    return {
      asunto: aplicarVariables(p.asunto, todos, 'texto').trim(),
      html: aplicarVariables(contenido, todos, 'html'),
      adjuntar: p.adjuntar,
      idPlantilla: p.id,
    };
  }
}
