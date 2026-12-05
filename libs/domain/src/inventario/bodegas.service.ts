import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type BodegaGuardada,
  BodegasRepositorio,
  type DatosBodega,
} from './bodegas.repositorio.js';

export interface FichaBodega extends BodegaGuardada {
  /** Aviso para quien guardó (p. ej. centro de costos sin vincular). */
  aviso: string | null;
}

/** Mismo candado para crear y editar: ref única y jerarquía sin ciclos. */
const CANDADO = 'bodegas-ficha';

const ESTADOS: Record<number, string> = {
  0: 'Cerrado',
  1: 'Abierto',
  2: 'Abierto (solo movimientos internos)',
};

const opcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));

const esquema = z
  .object({
    ref: z
      .string({ error: 'La referencia es obligatoria' })
      .trim()
      .min(1, 'La referencia es obligatoria')
      .max(255, 'Referencia: máximo 255 caracteres'),
    lugar: opcional(255, 'Lugar'),
    descripcion: opcional(65_000, 'Descripción'),
    idPadre: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    estado: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(1),
    direccion: opcional(255, 'Dirección'),
    codigoPostal: opcional(10, 'Código postal'),
    ciudad: opcional(50, 'Ciudad'),
    telefono: opcional(30, 'Teléfono'),
  })
  .strict();

function validar(entrada: unknown): DatosBodega {
  const r = esquema.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

const ETIQUETAS: Record<keyof DatosBodega, [campo: string, etiqueta: string]> = {
  ref: ['ref', 'Referencia'],
  lugar: ['lieu', 'Nombre corto de la ubicación'],
  descripcion: ['description', 'Descripción'],
  idPadre: ['fk_parent', 'Almacén padre'],
  estado: ['statut', 'Estado'],
  direccion: ['address', 'Dirección'],
  codigoPostal: ['zip', 'Código postal'],
  ciudad: ['town', 'Ciudad'],
  telefono: ['phone', 'Teléfono'],
};

/**
 * Ficha de bodega de la aplicación web (reemplaza product/stock/card.php y almacen_card.php de
 * integros): crear y editar. Mismos efectos que Entrepot::create/update y el trigger
 * WAREHOUSE_CREATE/MODIFY de integros: auditoría (módulo almacenes) y, con MAIN_INFO_COSTCENTER,
 * el centro de costos de la bodega (integrosVincularAlmacenACC). Permisos: stock.lire / creer.
 *
 * No se elimina: Entrepot::delete borra los movimientos y existencias de la bodega. Se cierra.
 * Corrige: la referencia repetida se revisa dentro de un candado (antes la rechazaba solo el índice
 * de la base con un error crudo), y el padre no puede ser la bodega ni una de sus hijas también al
 * crear (Dolibarr lo revisaba solo al editar).
 */
@Injectable()
export class BodegasService {
  constructor(
    private readonly repositorio: BodegasRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async ficha(actor: UsuarioAutenticado, id: number): Promise<BodegaGuardada> {
    const f = await this.repositorio.ficha(this.repositorio.ejecutorLectura(), id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'La bodega no existe.' });
    return f;
  }

  /** Bodegas para elegir el padre (o el origen y destino de un traslado). */
  async lista(actor: UsuarioAutenticado) {
    return this.repositorio.todas(this.repositorio.ejecutorLectura(), actor.entity);
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<FichaBodega> {
    const d = validar(entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const centros = await this.usaCentros();
    const r = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const nombres = await this.validar(tx, actor, d, null);
      const id = await this.repositorio.crear(tx, d, {
        entity: actor.entity,
        idAutor: actor.id,
        ahora,
      });
      await this.repositorio.registrarCambios(tx, {
        idBodega: id,
        idAutor: actor.id,
        ahora,
        cambios: diferencias(null, d, nombres),
      });
      const aviso = centros ? await this.vincularCentro(tx, id, d) : null;
      return { id, aviso };
    });
    return { ...(await this.ficha(actor, r.id)), aviso: r.aviso };
  }

  async actualizar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<FichaBodega> {
    const d = validar(entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const centros = await this.usaCentros();
    const aviso = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'La bodega no existe.' });
      const nombres = await this.validar(tx, actor, d, id);
      const cambios = diferencias(antes, d, { ...nombres, padreAntes: antes.padre });
      if (cambios.length === 0) return null;
      await this.repositorio.actualizar(tx, id, d);
      await this.repositorio.registrarCambios(tx, {
        idBodega: id,
        idAutor: actor.id,
        ahora,
        cambios,
      });
      return centros ? this.vincularCentro(tx, id, d) : null;
    });
    return { ...(await this.ficha(actor, id)), aviso };
  }

  private async usaCentros(): Promise<boolean> {
    const v = await this.constantes.valores(['MAIN_INFO_COSTCENTER']);
    const x = (v.get('MAIN_INFO_COSTCENTER') ?? '').trim();
    return x !== '' && x !== '0';
  }

  /** Ref única en la entidad y padre válido. Devuelve el nombre del padre. */
  private async validar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    d: DatosBodega,
    id: number | null,
  ): Promise<{ padre: string | null }> {
    if (await this.repositorio.refEnUso(tx, d.ref, actor.entity, id)) {
      throw new ConflictException({ error: `Ya existe una bodega con la referencia ${d.ref}.` });
    }
    if (d.idPadre === null) return { padre: null };
    const todas = await this.repositorio.todas(tx, actor.entity);
    const porId = new Map(todas.map((b) => [b.id, b]));
    const padre = porId.get(d.idPadre);
    if (!padre) throw new BadRequestException({ error: 'La bodega padre no existe.' });
    // Subiendo desde el padre no se puede llegar a la misma bodega (sería un ciclo).
    const vistos = new Set<number>();
    for (
      let x: number | null = d.idPadre;
      x !== null && !vistos.has(x);
      x = porId.get(x)?.idPadre ?? null
    ) {
      if (x === id) {
        throw new BadRequestException({
          error: 'La bodega padre no puede ser la misma bodega ni una de sus bodegas hijas.',
        });
      }
      vistos.add(x);
    }
    return { padre: padre.ref };
  }

  /**
   * Centro de costos de la bodega (integrosVincularAlmacenACC): si ya tiene uno, se alinea su padre
   * con el de la bodega padre; si no tiene y no existe ningún centro aún, se crea uno con su nombre;
   * si ya hay centros, no se toca nada y se avisa.
   */
  private async vincularCentro(
    tx: LegacyEjecutor,
    id: number,
    d: DatosBodega,
  ): Promise<string | null> {
    let centro = await this.repositorio.centroDe(tx, id);
    if (centro === null) {
      if (await this.repositorio.hayCentros(tx)) {
        return `La bodega "${d.ref}" no tiene un centro de costos vinculado. Vincúlelo en Centros de costos (campo "Almacén vinculado").`;
      }
      centro = await this.repositorio.crearCentro(
        tx,
        d.ref,
        `Es un almacén (creado automáticamente para el almacén "${d.ref}").`,
      );
      await this.repositorio.vincularCentro(tx, id, centro);
    }
    const centroPadre = d.idPadre === null ? null : await this.repositorio.centroDe(tx, d.idPadre);
    // Sin padre: el centro queda sin padre. Padre sin centro: no se toca (no hay con qué alinear).
    if (d.idPadre === null) await this.repositorio.padreDeCentro(tx, centro, null);
    else if (centroPadre !== null && centroPadre !== centro) {
      await this.repositorio.padreDeCentro(tx, centro, centroPadre);
    }
    return null;
  }
}

/** Cambios legibles (como la foto de almacen_tabs_cambios de integros). antes null = nueva. */
export function diferencias(
  antes: DatosBodega | null,
  d: DatosBodega,
  nombres: { padre: string | null; padreAntes?: string | null },
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const v = (x: DatosBodega | null, k: keyof DatosBodega, padre: string | null | undefined) => {
    if (!x) return '';
    if (k === 'idPadre') return x.idPadre === null ? '' : (padre ?? '');
    if (k === 'estado') return ESTADOS[x.estado] ?? String(x.estado);
    const valor = x[k];
    return valor === null ? '' : String(valor);
  };
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const k of Object.keys(ETIQUETAS) as Array<keyof DatosBodega>) {
    const a = v(antes, k, nombres.padreAntes);
    const b = v(d, k, nombres.padre);
    if (a.trim() !== b.trim()) {
      const [campo, etiqueta] = ETIQUETAS[k];
      cambios.push({ campo, etiqueta, antes: a, despues: b });
    }
  }
  return cambios;
}
