import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type DatosResolucion,
  type Resolucion,
  ResolucionesWebRepositorio,
  TIPOS_RESOLUCION,
  type TipoResolucion,
} from './resoluciones-web.repositorio.js';

export interface GrupoResoluciones {
  grupo: string;
  /** Interruptor del POS del grupo (FACTURA_ELECTRONICA, FACTURA_POS, FACTURA_BORRADOR). */
  constante: string | null;
  tipos: Array<{
    id: number;
    nombre: string;
    claveTecnica: boolean;
    fechas: boolean;
    fechasOpcionales: boolean;
    infoQr: boolean;
    resoluciones: Array<Omit<Resolucion, 'claveTecnica'> & { tieneClaveTecnica: boolean }>;
  }>;
}

type Cambio = { campo: string; etiqueta: string; antes: string; despues: string };

const ENTIDAD = 1;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (v: string) => FECHA.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

const esquema = z.object({
  prefijo: z
    .string()
    .trim()
    .min(1, 'El prefijo es obligatorio.')
    .max(10, 'Prefijo: máximo 10 caracteres.'),
  resolucion: z
    .string()
    .trim()
    .regex(/^\d{1,18}$/, 'El número de resolución debe tener solo dígitos.'),
  claveTecnica: z.string().trim().max(255).nullable().optional(),
  tipoFactura: z.union([z.literal(1), z.literal(2)]).default(1),
  desde: z.number().int().min(0, 'El rango debe ser positivo.').max(2_000_000_000),
  hasta: z.number().int().min(0, 'El rango debe ser positivo.').max(2_000_000_000),
  fechaDesde: z.string().nullable().optional(),
  fechaHasta: z.string().nullable().optional(),
  infoQr: z.string().trim().max(255).nullable().optional(),
});

/** integrosConfigTabsValor para la clave técnica: huella, nunca el valor. */
const huella = (v: string | null) =>
  v ? `(oculto, huella ${createHash('md5').update(v).digest('hex').slice(0, 6)})` : '';

/**
 * Resoluciones de facturación (custom/integros/admin/setupFacturacion.php y la copia de
 * integrospos): facturación electrónica, documento equivalente POS, borrador y documento soporte,
 * cada uno con sus notas. Solo administradores, como integros. Auditoría global config_integros.
 *
 * Corrige integros:
 *  - Sin validación: prefijo vacío, rangos invertidos o fechas imposibles se guardaban; los campos
 *    vacíos quedaban con el texto 'null'.
 *  - Eliminar una resolución con documentos emitidos o asignada a cajas / terminales las dejaba
 *    apuntando a una resolución que no existe: ahora se rechaza (se puede desactivar).
 *  - Las notas de ajuste del documento soporte no quedaban en la auditoría.
 */
@Injectable()
export class ResolucionesWebService {
  constructor(
    private readonly repositorio: ResolucionesWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador cambia las resoluciones.' });
    }
  }

  private tipo(id: number): TipoResolucion {
    const t = TIPOS_RESOLUCION.find((x) => x.id === id);
    if (!t) throw new NotFoundException({ error: 'Tipo de resolución desconocido.' });
    return t;
  }

  async listar(actor: UsuarioAutenticado): Promise<GrupoResoluciones[]> {
    this.exigirAdmin(actor);
    const grupos: GrupoResoluciones[] = [];
    for (const t of TIPOS_RESOLUCION) {
      let g = grupos.find((x) => x.grupo === t.grupo);
      if (!g) {
        g = { grupo: t.grupo, constante: t.constante ?? null, tipos: [] };
        grupos.push(g);
      }
      const resoluciones = (await this.repositorio.listar(t)).map(({ claveTecnica, ...r }) => ({
        ...r,
        tieneClaveTecnica: !!claveTecnica,
      }));
      g.tipos.push({
        id: t.id,
        nombre: t.nombre,
        claveTecnica: t.claveTecnica,
        fechas: t.fechas,
        fechasOpcionales: !!t.fechasOpcionales,
        infoQr: !!t.infoQr,
        resoluciones,
      });
    }
    return grupos;
  }

  private validar(
    t: TipoResolucion,
    entrada: unknown,
    anterior: Resolucion | null,
  ): DatosResolucion {
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const d = r.data;
    if (d.desde > d.hasta) {
      throw new BadRequestException({ error: 'El rango "desde" no puede ser mayor que "hasta".' });
    }
    let fechaDesde: string | null = null;
    let fechaHasta: string | null = null;
    if (t.fechas) {
      fechaDesde = d.fechaDesde?.trim() || null;
      fechaHasta = d.fechaHasta?.trim() || null;
      if (!t.fechasOpcionales && (!fechaDesde || !fechaHasta)) {
        throw new BadRequestException({ error: 'Las fechas de vigencia son obligatorias.' });
      }
      for (const f of [fechaDesde, fechaHasta]) {
        if (f && !fechaValida(f)) throw new BadRequestException({ error: 'Fecha inválida.' });
      }
      if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
        throw new BadRequestException({
          error: 'La vigencia "desde" no puede ser posterior a "hasta".',
        });
      }
    }
    // La clave técnica no se devuelve a la pantalla: vacía al editar = se conserva la guardada.
    let claveTecnica: string | null = null;
    if (t.claveTecnica) {
      const nueva = d.claveTecnica?.trim() ?? '';
      claveTecnica = nueva !== '' ? nueva : (anterior?.claveTecnica ?? null);
    }
    return {
      prefijo: d.prefijo.trim(),
      resolucion: d.resolucion.trim(),
      claveTecnica,
      tipoFactura: d.tipoFactura,
      desde: d.desde,
      hasta: d.hasta,
      fechaDesde,
      fechaHasta,
      infoQr: t.infoQr ? d.infoQr?.trim() || null : null,
    };
  }

  /** Foto de la auditoría de una resolución (integrosConfigTabsFoto, resoluciones). */
  private foto(
    t: TipoResolucion,
    r: Resolucion | null,
  ): Map<string, { etiqueta: string; valor: string }> {
    const f = new Map<string, { etiqueta: string; valor: string }>();
    if (!r) return f;
    const tabla = t.tabla;
    const titulo = `Resolución ${t.auditoria} ${r.prefijo} (#${r.id})`;
    f.set(`res_${tabla}_${r.id}`, {
      etiqueta: titulo,
      valor:
        `${r.prefijo} · ${r.resolucion} · rango ${r.desde} a ${r.hasta} · vigente ${r.fechaDesde ?? ''} a ${r.fechaHasta ?? ''} · ${r.activa ? 'activa' : 'inactiva'}`.trim(),
    });
    const pon = (col: string, etq: string, v: string) =>
      f.set(`res_${tabla}_${r.id}_${col}`, { etiqueta: `${titulo} - ${etq}`, valor: v.trim() });
    pon('prefijo', 'Prefijo', r.prefijo);
    pon('resolucion', 'Resolución', r.resolucion);
    if (t.claveTecnica) pon('clave_tecnica', 'Clave técnica', huella(r.claveTecnica));
    pon('tipo_factura', 'Tipo', String(r.tipoFactura));
    pon('de', 'Desde', String(r.desde));
    pon('a', 'Hasta', String(r.hasta));
    if (t.fechas) {
      pon('fecha_desde', 'Vigente desde', r.fechaDesde ?? '');
      pon('fecha_hasta', 'Vigente hasta', r.fechaHasta ?? '');
    }
    if (t.infoQr) pon('info_qr', 'Información QR', r.infoQr ?? '');
    pon('estado', 'Activa', r.activa ? 'Sí' : 'No');
    return f;
  }

  /** integrosAuditoriaDiff + vacio_igual_cero. */
  private diferencias(
    antes: Map<string, { etiqueta: string; valor: string }>,
    despues: Map<string, { etiqueta: string; valor: string }>,
  ): Cambio[] {
    const cambios: Cambio[] = [];
    for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
      const a = antes.get(campo)?.valor ?? '';
      const d = despues.get(campo)?.valor ?? '';
      if (a === d || ((a === '' || a === '0') && (d === '' || d === '0'))) continue;
      cambios.push({
        campo,
        etiqueta: despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo,
        antes: a,
        despues: d,
      });
    }
    return cambios;
  }

  private async operar(
    actor: UsuarioAutenticado,
    idTipo: number,
    trabajo: (
      tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
      t: TipoResolucion,
    ) => Promise<{ id: number; antes: Resolucion | null }>,
  ): Promise<{ id: number }> {
    this.exigirAdmin(actor);
    const t = this.tipo(idTipo);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo(`erp_resoluciones_${t.id}`, async (tx) => {
      const { id, antes } = await trabajo(tx, t);
      const despues = await this.repositorio.una(t, id, tx);
      const cambios = this.diferencias(this.foto(t, antes), this.foto(t, despues));
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          idTipo: t.id,
          entidad: ENTIDAD,
          idUsuario: actor.id,
          ahora,
          cambios,
        });
      }
      return { id };
    });
  }

  private async existente(
    tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
    t: TipoResolucion,
    id: number,
  ) {
    const r = await this.repositorio.una(t, id, tx);
    if (!r) throw new NotFoundException({ error: 'La resolución no existe.' });
    return r;
  }

  crear(actor: UsuarioAutenticado, idTipo: number, entrada: unknown) {
    return this.operar(actor, idTipo, async (tx, t) => {
      const id = await this.repositorio.insertar(tx, t, this.validar(t, entrada, null));
      return { id, antes: null };
    });
  }

  editar(actor: UsuarioAutenticado, idTipo: number, id: number, entrada: unknown) {
    return this.operar(actor, idTipo, async (tx, t) => {
      const antes = await this.existente(tx, t, id);
      await this.repositorio.actualizar(tx, t, id, this.validar(t, entrada, antes));
      return { id, antes };
    });
  }

  activar(actor: UsuarioAutenticado, idTipo: number, id: number, activa: boolean) {
    return this.operar(actor, idTipo, async (tx, t) => {
      const antes = await this.existente(tx, t, id);
      await this.repositorio.estado(tx, t, id, activa);
      return { id, antes };
    });
  }

  eliminar(actor: UsuarioAutenticado, idTipo: number, id: number) {
    return this.operar(actor, idTipo, async (tx, t) => {
      const antes = await this.existente(tx, t, id);
      const u = await this.repositorio.usos(tx, t, id);
      if (u.documentos > 0 || u.cajas > 0) {
        const partes = [
          u.documentos > 0 ? `${u.documentos} documento(s) emitido(s)` : '',
          u.cajas > 0 ? `${u.cajas} caja(s) o terminal(es)` : '',
        ].filter(Boolean);
        throw new ConflictException({
          error: `No se puede eliminar: la usan ${partes.join(' y ')}. Desactívela en su lugar.`,
        });
      }
      await this.repositorio.eliminar(tx, t, id);
      return { id, antes };
    });
  }
}
