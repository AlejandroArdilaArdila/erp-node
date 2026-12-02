import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { numeroAuditoria } from './promociones-auditoria.js';
import { PromocionesAuditoriaService } from './promociones-auditoria.service.js';
import { ACTIVA, PromocionesEstadoService } from './promociones-estado.service.js';
import {
  type AuditoriaProducto,
  type ColumnaPaso4,
  type ProductoBuscado,
  type PromocionProductos,
  PromocionesProductosRepositorio,
} from './promociones-productos.repositorio.js';

const malo = (error: string) => new BadRequestException({ error });
const D = (v: string) => Decimal.desdeTexto(v);
const CERO = Decimal.desdeTexto('0');

/**
 * numeroEsCo de integros: "30.000,5", "30000.5" o "12,5" → número (texto con punto); "" → null;
 * algo que no es número → NaN (texto 'NaN').
 */
export function numeroEsCo(v: string | number | null | undefined): string | null {
  let t = String(v ?? '').trim();
  if (t === '') return null;
  if (t.includes(',') || /\.\d{3}(\D|$)/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(t) ? t : 'NaN';
}

/** textoDescuentoPaso5: "$ 1.500" (monto) o "12,5 %" (porcentaje); null si no hay. */
export function textoDescuentoPaso5(tipo: number | null, valor: string | null): string | null {
  if (valor === null || tipo === null) return null;
  const d = D(valor);
  if (tipo === 2) {
    const entero = d.redondear(0).toString();
    return `$ ${entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  }
  const [e = '0', dec = ''] = d.redondear(2).toString().split('.');
  const miles = e.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimales = dec.replace(/0+$/, '');
  return `${miles}${decimales ? `,${decimales}` : ''} %`;
}

const ids = z.array(z.number().int().positive()).min(1).max(5000);
const esquemaIds = z.object({ ids }).strict();
const esquemaCampo = z
  .object({
    campo: z.enum(['cantidadCompra', 'cantidadRegalo', 'cantidadMaximaRegalo', 'descuento']),
    valor: z.union([z.string(), z.number()]).nullable(),
  })
  .strict();
const esquemaRegalo = z
  .object({
    accion: z.enum(['agregar', 'quitar', 'cantidad']),
    idRegalo: z.number().int().positive(),
    cantidad: z.number().int().nullish(),
  })
  .strict();
const esquemaPaso5 = z
  .object({
    accion: z.enum(['seleccionar', 'quitar', 'aplicar', 'limpiarDescuento']),
    ids,
    /** Texto: "" o null = no cambia. */
    descuento: z.union([z.string(), z.number()]).nullish(),
    cantidadMaxima: z.union([z.string(), z.number()]).nullish(),
    cantidadMinima: z.union([z.string(), z.number()]).nullish(),
    /** true / false; null = no cambia. */
    aplicaPack: z.boolean().nullish(),
  })
  .strict();

function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  throw malo(`Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : campo}).`);
}

const COLUMNAS: Record<
  z.output<typeof esquemaCampo>['campo'],
  { columna: ColumnaPaso4; etiqueta: string }
> = {
  cantidadCompra: { columna: 'cantidad_compra', etiqueta: 'Qty a comprar' },
  cantidadRegalo: { columna: 'cantidad_regalo', etiqueta: 'Qty de regalo' },
  cantidadMaximaRegalo: { columna: 'cantidad_maxima_regalo', etiqueta: 'Qty máxima a regalar' },
  descuento: { columna: 'descuento', etiqueta: 'Descuento ($)' },
};

export interface ResultadoProductos {
  /** Productos que cambiaron. */
  cambios: number;
  /** Lo que no se hizo y por qué (mensajes de integros). */
  avisos: string[];
}

/**
 * Productos de una promoción (pasos 4 y 5 del asistente de integros): procesarProductosPromo,
 * actualizarProductosPromo, procesarRegalosProducto y guardarDescuentoProductosPromo de
 * custom/integros/class/api_promociones.class.php, con las mismas reglas, mensajes y auditoría de
 * productos (llx_integros_promociones_products_audit); el paso 4 también deja la auditoría global
 * (paso "productos"). Ver docs/promociones.md (etapa 5).
 *
 * Corrige integros:
 *  - una promoción activa no se cambia (hay que suspenderla, como sus parámetros): integros dejaba
 *    cambiar productos de una activa sin avisar a los POS (salvo las de tipo 4);
 *  - agregar varios productos también revisa el cruce con otra promoción activa (integros solo lo
 *    revisaba de a uno) y un producto del paso 5 no se agrega al paso 4 (integros solo lo detectaba
 *    al lanzar);
 *  - quitar un producto quita también sus regalos (integros los dejaba huérfanos);
 *  - todo en una transacción con la promoción bloqueada.
 */
@Injectable()
export class PromocionesProductosService {
  constructor(
    private readonly repositorio: PromocionesProductosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly auditoriaGlobal: PromocionesAuditoriaService,
    private readonly estado: PromocionesEstadoService,
    private readonly reloj: Reloj,
  ) {}

  async buscar(id: number, texto: unknown): Promise<ProductoBuscado[]> {
    const q = typeof texto === 'string' ? texto.trim() : '';
    if (q.length < 2) return [];
    const p = await this.repositorio.promocion(this.repositorio.ejecutorLectura(), id);
    if (!p) throw new NotFoundException({ error: 'La promoción no existe.' });
    return this.repositorio.buscar(p, q.slice(0, 100), 30);
  }

  /**
   * Corre `fn` con la promoción bloqueada y editable; deja la auditoría de productos y, si `paso4`,
   * la global. Después del commit avisa a los POS si es de tipo 4 (avisarPromoEspecial de integros).
   */
  private async editar<T>(
    actor: UsuarioAutenticado,
    id: number,
    paso4: boolean,
    fn: (tx: LegacyEjecutor, p: PromocionProductos, auditoria: AuditoriaProducto[]) => Promise<T>,
  ): Promise<T> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    let tipo = 0;
    let auditados = 0;
    const r = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.repositorio.promocion(tx, id, true);
      if (!p) throw new NotFoundException({ error: 'La promoción no existe.' });
      if (p.status === ACTIVA) {
        throw new ConflictException({
          error: 'No se puede editar una promoción activa. Suspéndala primero.',
        });
      }
      tipo = p.tipo;
      const fotos = paso4 ? await this.auditoriaGlobal.antes(tx, id, ['productos']) : null;
      const auditoria: AuditoriaProducto[] = [];
      const r = await fn(tx, p, auditoria);
      await this.repositorio.auditar(tx, id, actor.id, ahora, auditoria);
      if (fotos) await this.auditoriaGlobal.registrar(tx, fotos, actor.id, ahora);
      auditados = auditoria.length;
      return r;
    });
    if (tipo === 4 && auditados > 0) await this.estado.avisarGuardada(id, 'modify');
    return r;
  }

  /** Agregar productos al paso 4 (procesarProductosPromo add). */
  async agregar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<ResultadoProductos> {
    const pedidos = [...new Set(validar(esquemaIds, entrada).ids)];
    return this.editar(actor, id, true, async (tx, p, auditoria) => {
      const existentes = await this.repositorio.productos(tx, pedidos);
      const ya = await this.repositorio.enPaso4(tx, id);
      const paso5 = p.tipo === 4 ? await this.repositorio.enPaso5(tx, id) : new Set<number>();
      const cruces = await this.repositorio.crucesPaso4(tx, id, pedidos);
      const avisos: string[] = [];
      const agregar: number[] = [];
      for (const idProducto of pedidos) {
        const prod = existentes.get(idProducto);
        if (!prod || ya.has(idProducto)) continue;
        if (paso5.has(idProducto)) {
          avisos.push(`${prod.ref}: ya está en los productos con descuento (paso 5).`);
          continue;
        }
        const otra = cruces.get(idProducto);
        if (otra) {
          avisos.push(
            `${prod.ref}: ya está asignado a la promoción ${otra}, activa con fechas que se cruzan.`,
          );
          continue;
        }
        agregar.push(idProducto);
      }
      await this.repositorio.agregarPaso4(tx, id, agregar);
      for (const idProducto of agregar) auditoria.push([idProducto, 'Agregado', null, null, null]);
      return { cambios: agregar.length, avisos };
    });
  }

  /** Quitar productos del paso 4 (procesarProductosPromo remove), con sus regalos. */
  async quitar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<ResultadoProductos> {
    const pedidos = [...new Set(validar(esquemaIds, entrada).ids)];
    return this.editar(actor, id, true, async (tx, _p, auditoria) => {
      const ya = await this.repositorio.enPaso4(tx, id);
      const quitar = pedidos.filter((x) => ya.has(x));
      await this.repositorio.quitarPaso4(tx, id, quitar);
      for (const idProducto of quitar) auditoria.push([idProducto, 'Retirado', null, null, null]);
      return { cambios: quitar.length, avisos: [] };
    });
  }

  /** Cantidades o descuento propio de un producto del paso 4 (actualizarProductosPromo). */
  async actualizar(
    actor: UsuarioAutenticado,
    id: number,
    idProducto: number,
    entrada: unknown,
  ): Promise<ResultadoProductos> {
    const e = validar(esquemaCampo, entrada);
    const { columna, etiqueta } = COLUMNAS[e.campo];
    return this.editar(actor, id, true, async (tx, _p, auditoria) => {
      const antes = await this.repositorio.valorPaso4(tx, id, idProducto, columna);
      if (antes === undefined) {
        throw new NotFoundException({ error: 'El producto no está en la promoción.' });
      }
      let valor: string | number | null;
      if (e.campo === 'descuento') {
        // Monto variable: en pesos, mayor a cero y menor al precio; cero o vacío lo quita.
        const v = numeroEsCo(e.valor);
        if (v === 'NaN') throw malo('El descuento no es un número válido.');
        if (v === null || !D(v).mayorQue(CERO)) valor = null;
        else {
          const precio = (await this.repositorio.productos(tx, [idProducto])).get(
            idProducto,
          )?.precio;
          const p = D(precio ?? '0');
          if (p.mayorQue(CERO) && !p.mayorQue(D(v))) {
            throw malo('El descuento debe ser menor al precio del producto.');
          }
          valor = D(v).redondear(2).toString();
        }
      } else {
        const v = numeroEsCo(e.valor);
        if (v === 'NaN' || (v !== null && (!/^\d+$/.test(v) || Number(v) > 1_000_000))) {
          throw malo('La cantidad debe ser un número entero mayor o igual a cero.');
        }
        const entero = v === null ? 0 : Number(v);
        valor = e.campo === 'cantidadMaximaRegalo' && entero <= 0 ? null : entero;
      }
      await this.repositorio.actualizarPaso4(tx, id, idProducto, columna, valor);
      const despues = await this.repositorio.valorPaso4(tx, id, idProducto, columna);
      if ((antes ?? '') !== (despues ?? '')) {
        auditoria.push([idProducto, 'Modificado', etiqueta, antes, despues ?? null]);
      }
      return { cambios: (antes ?? '') !== (despues ?? '') ? 1 : 0, avisos: [] };
    });
  }

  /** Regalos de un producto del paso 4 (procesarRegalosProducto add / remove / updateCantidad). */
  async regalo(
    actor: UsuarioAutenticado,
    id: number,
    idProducto: number,
    entrada: unknown,
  ): Promise<ResultadoProductos> {
    const e = validar(esquemaRegalo, entrada);
    return this.editar(actor, id, true, async (tx, _p, auditoria) => {
      const fkPp = await this.repositorio.filaPaso4(tx, id, idProducto);
      if (fkPp === null) {
        throw new NotFoundException({ error: 'El producto no está en la promoción.' });
      }
      const regalo = (await this.repositorio.productos(tx, [e.idRegalo])).get(e.idRegalo);
      if (!regalo) throw new NotFoundException({ error: 'El producto de regalo no existe.' });
      const texto = `${regalo.ref} - ${regalo.nombre}`;
      const cantidad = Math.max(1, e.cantidad ?? 1);
      const actual = await this.repositorio.regalo(tx, fkPp, e.idRegalo);
      if (e.accion === 'agregar') {
        await this.repositorio.ponerRegalo(tx, fkPp, e.idRegalo, cantidad);
        auditoria.push([
          idProducto,
          'Modificado',
          'Regalo agregado',
          null,
          `${texto} (x${cantidad})`,
        ]);
      } else if (e.accion === 'quitar') {
        if (actual === null) return { cambios: 0, avisos: [] };
        await this.repositorio.quitarRegalo(tx, fkPp, e.idRegalo);
        auditoria.push([idProducto, 'Modificado', 'Regalo retirado', texto, null]);
      } else {
        if (actual === null) {
          throw new NotFoundException({ error: 'Ese producto no es regalo de esta línea.' });
        }
        if (actual === cantidad) return { cambios: 0, avisos: [] };
        await this.repositorio.cantidadRegalo(tx, fkPp, e.idRegalo, cantidad);
        auditoria.push([
          idProducto,
          'Modificado',
          `Cantidad regalo: ${texto}`,
          String(actual),
          String(cantidad),
        ]);
      }
      return { cambios: 1, avisos: [] };
    });
  }

  /** Productos con descuento de la "Compra X lleva Y con descuento" (guardarDescuentoProductosPromo). */
  async paso5(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<ResultadoProductos> {
    const e = validar(esquemaPaso5, entrada);
    const pedidos = [...new Set(e.ids)];
    return this.editar(actor, id, false, async (tx, p, auditoria) => {
      if (p.tipo !== 4) {
        throw malo('Los productos con descuento solo aplican a "Compra X lleva Y con descuento".');
      }
      const actual = await this.repositorio.filasPaso5(tx, id, pedidos);
      if (!actual.length) throw malo('No hay productos para actualizar.');
      const enPaso4 = await this.repositorio.enPaso4(tx, id);
      let ok = 0;
      let sinPrecio = 0;
      let omitidosPaso4 = 0;

      if (e.accion === 'quitar') {
        for (const o of actual) {
          if (o.idFila === null) continue;
          await this.repositorio.quitarPaso5(tx, o.idFila);
          auditoria.push([
            o.idProducto,
            'Retirado',
            'Producto con descuento',
            textoDescuentoPaso5(o.tipoDescuento, o.descuento),
            null,
          ]);
          ok++;
        }
      } else if (e.accion === 'seleccionar') {
        for (const o of actual) {
          if (enPaso4.has(o.idProducto)) {
            omitidosPaso4++;
            continue;
          }
          if (o.idFila !== null) continue;
          await this.repositorio.insertarPaso5(tx, id, o.idProducto, {
            tipo: null,
            descuento: null,
            maxima: null,
            minima: null,
            pack: 0,
          });
          auditoria.push([o.idProducto, 'Agregado', 'Producto con descuento', null, null]);
          ok++;
        }
      } else if (e.accion === 'limpiarDescuento') {
        for (const o of actual) {
          if (o.idFila === null || o.descuento === null) continue;
          await this.repositorio.actualizarPaso5(tx, o.idFila, { tipo: null, descuento: null });
          auditoria.push([
            o.idProducto,
            'Modificado',
            'Descuento',
            textoDescuentoPaso5(o.tipoDescuento, o.descuento),
            null,
          ]);
          ok++;
        }
      } else {
        const descuento = numeroEsCo(e.descuento);
        const txtMax = numeroEsCo(e.cantidadMaxima);
        const txtMin = numeroEsCo(e.cantidadMinima);
        const cambiaMax = txtMax !== null;
        const cambiaMin = txtMin !== null;
        const cambiaPack = e.aplicaPack !== null && e.aplicaPack !== undefined;
        if (cambiaMin && (txtMin === 'NaN' || CERO.mayorQue(D(txtMin)))) {
          throw malo('La cantidad mínima no es válida (0 = sin mínimo).');
        }
        if (descuento === null && !cambiaMax && !cambiaMin && !cambiaPack) {
          throw malo(
            'Escribe el descuento, la cantidad máxima, la cantidad mínima o el pack a aplicar.',
          );
        }
        if (descuento !== null && (descuento === 'NaN' || !D(descuento).mayorQue(CERO))) {
          throw malo('El descuento debe ser mayor a cero.');
        }
        if (cambiaMax && (txtMax === 'NaN' || CERO.mayorQue(D(txtMax)))) {
          throw malo('La cantidad máxima no es válida (0 = sin límite).');
        }
        // Tipo del paso 1 (1 % → 1, 3 monto → 2); promociones viejas sin tipo: > 100 es monto.
        const tipo =
          descuento === null
            ? null
            : p.tipoDescuento !== null
              ? p.tipoDescuento === 3
                ? 2
                : 1
              : D(descuento).mayorQue(D('100'))
                ? 2
                : 1;
        if (tipo === 1 && descuento !== null && D(descuento).mayorQue(D('100'))) {
          throw malo('El porcentaje no puede ser mayor a 100.');
        }
        const maxima = cambiaMax && D(txtMax).mayorQue(CERO) ? D(txtMax).toString() : null;
        const minima = cambiaMin && D(txtMin).mayorQue(CERO) ? D(txtMin).toString() : null;
        const pack = e.aplicaPack ? 1 : 0;
        const valor = descuento === null ? null : D(descuento).redondear(8).toString();

        for (const o of actual) {
          if (enPaso4.has(o.idProducto)) {
            omitidosPaso4++;
            continue;
          }
          if (valor !== null && tipo === 2 && !D(o.precio).mayorQue(D(valor))) {
            sinPrecio++;
            continue;
          }
          if (o.idFila === null) {
            await this.repositorio.insertarPaso5(tx, id, o.idProducto, {
              tipo: valor !== null ? tipo : null,
              descuento: valor,
              maxima: cambiaMax ? maxima : null,
              minima: cambiaMin ? minima : null,
              pack: cambiaPack ? pack : 0,
            });
            auditoria.push([o.idProducto, 'Agregado', 'Producto con descuento', null, null]);
          } else {
            await this.repositorio.actualizarPaso5(tx, o.idFila, {
              ...(valor !== null ? { tipo, descuento: valor } : {}),
              ...(cambiaMax ? { maxima } : {}),
              ...(cambiaMin ? { minima } : {}),
              ...(cambiaPack ? { pack } : {}),
            });
          }
          if (valor !== null) {
            const a = textoDescuentoPaso5(o.tipoDescuento, o.descuento);
            const d = textoDescuentoPaso5(tipo, valor);
            if (a !== d) auditoria.push([o.idProducto, 'Modificado', 'Descuento', a, d]);
          }
          if (cambiaMax) {
            const a =
              o.idFila !== null && o.cantidadMaxima !== null
                ? numeroAuditoria(o.cantidadMaxima)
                : 'Sin límite';
            const d = maxima === null ? 'Sin límite' : numeroAuditoria(maxima);
            if (a !== d) {
              auditoria.push([o.idProducto, 'Modificado', 'Cantidad máxima con descuento', a, d]);
            }
          }
          if (cambiaMin) {
            const a =
              o.idFila !== null && o.cantidadMinima !== null
                ? numeroAuditoria(o.cantidadMinima)
                : 'Sin mínimo';
            const d = minima === null ? 'Sin mínimo' : numeroAuditoria(minima);
            if (a !== d) {
              auditoria.push([o.idProducto, 'Modificado', 'Cantidad mínima de compra', a, d]);
            }
          }
          if (cambiaPack) {
            const a = o.idFila !== null && o.aplicaPack ? 'Sí' : 'No';
            const d = pack === 1 ? 'Sí' : 'No';
            if (a !== d) auditoria.push([o.idProducto, 'Modificado', 'Aplica en pack', a, d]);
          }
          ok++;
        }
      }
      const avisos: string[] = [];
      if (sinPrecio) {
        avisos.push(
          `${sinPrecio} producto(s) no se actualizaron porque el monto de descuento es igual o mayor a su precio.`,
        );
      }
      if (omitidosPaso4) {
        avisos.push(`${omitidosPaso4} producto(s) se omitieron porque ya están en el paso 4.`);
      }
      return { cambios: ok, avisos };
    });
  }
}
