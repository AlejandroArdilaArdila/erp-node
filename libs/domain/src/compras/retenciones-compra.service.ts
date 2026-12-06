import { ConflictException, Injectable } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal } from '@erp/shared';
import {
  calcularRetenciones,
  type EntradaReteica,
  type Grupo,
  type Resultado,
  type TarifaRetefuente,
} from './retenciones-compra.js';
import { RetencionesCompraRepositorio } from './retenciones-compra.repositorio.js';

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
const GRUPOS: number[] = [9, 10, 11];

/** Constantes de la empresa que usa el cálculo (se leen fuera de la transacción). */
export const CONSTANTES_RETENCIONES = [
  'MAIN_INFO_CLAS_TRIBUTARIA',
  'MAIN_INFO_SOCIETE_TOWN_ID',
  'INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD',
  'INTEGROS_MODO_RETENCION',
  'PRECIOS_SIN_DECIMALES',
] as const;

/**
 * calcularRetencionesFactura de integros para una factura de proveedor: lee lo que necesita,
 * calcula (retenciones-compra.ts) y lo deja en la factura. Corre dentro de la transacción de quien
 * cambia la factura: si falla, no se guarda nada (integros, al agregar una línea, la dejaba
 * agregada con las retenciones a medio calcular).
 */
@Injectable()
export class RetencionesCompraService {
  constructor(
    private readonly repositorio: RetencionesCompraRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  async constantesEmpresa(): Promise<Map<string, string>> {
    return this.constantes.valores([...CONSTANTES_RETENCIONES]);
  }

  async recalcular(
    tx: LegacyTx,
    id: number,
    entidad: number,
    cfg: Map<string, string>,
  ): Promise<void> {
    const fallar = (mensaje: string): never => {
      throw new ConflictException({ error: mensaje });
    };
    const f = await this.repositorio.factura(tx, id);
    if (!f) return fallar('La factura de proveedor no existe.');
    const clasifEmpresa = Math.trunc(Number(cfg.get('MAIN_INFO_CLAS_TRIBUTARIA') ?? 0)) || 0;
    if (!clasifEmpresa) fallar('La empresa no cuenta con una clasificación tributaria asignada.');
    const p = await this.repositorio.proveedor(tx, f.idProveedor);
    if (!p?.clasificacion)
      fallar('El tercero no cuenta con una clasificación tributaria asignada.');
    const proveedor = p!;
    // getTipoFactura: compra (1), cuenta de cobro (3) o nota crédito (5).
    if (f.tipo !== 0 && f.tipo !== 2) fallar('No esta asociado el tipo de documento de factura.');
    const tipoDoc = f.tipo === 2 ? 5 : f.cuentaCobro ? 3 : 1;

    const productos = [...new Set(f.lineas.map((l) => l.idProducto).filter((x) => x !== null))];
    const excluidos = await this.repositorio.gruposExcluidos(
      tx,
      entidad,
      clasifEmpresa,
      proveedor.clasificacion,
    );
    const filasGrupo = await this.repositorio.gruposPorProducto(
      tx,
      productos,
      tipoDoc,
      proveedor.clasificacion,
    );
    // Orden de aparición: por línea, y en cada una las filas de su plantilla.
    const grupos = new Map<Grupo, Set<number>>();
    for (const l of f.lineas) {
      if (!l.idProducto) continue;
      for (const g of filasGrupo) {
        if (g.producto !== l.idProducto || excluidos.has(g.grupo) || !GRUPOS.includes(g.grupo)) {
          continue;
        }
        const grupo = g.grupo as Grupo;
        if (!grupos.has(grupo)) grupos.set(grupo, new Set());
        grupos.get(grupo)!.add(l.idProducto);
      }
    }

    const uvt = await this.repositorio.uvt(tx);
    const sinUvt = { ok: false as const, mensaje: 'No se ha definido un valor para el UVT.' };
    const porUvt = (base: string) => Decimal.desdeTexto(base).multiplicar(Decimal.desdeTexto(uvt!));

    const retefuente = new Map<number, TarifaRetefuente>();
    if (grupos.has(11) && proveedor.aplica.retefuente) {
      const general = (cfg.get('INTEGROS_MODO_RETENCION') ?? '').trim() || 'general';
      for (const producto of grupos.get(11)!) {
        retefuente.set(
          producto,
          await this.tarifaRetefuente(tx, producto, tipoDoc, proveedor.clasificacion, general, uvt),
        );
      }
    }

    let reteiva: Resultado<{ id: number; porcentaje: string; base: string }> | null = null;
    if (proveedor.conceptoReteiva !== null) {
      const c = await this.repositorio.conceptoReteiva(tx, proveedor.conceptoReteiva);
      reteiva = !c
        ? { ok: false, mensaje: 'No se encontro el concepto de rete-iva definido en el tercero.' }
        : uvt === null
          ? sinUvt
          : {
              ok: true,
              valor: {
                id: proveedor.conceptoReteiva,
                porcentaje: c.porcentaje,
                base: porUvt(String(Math.trunc(Number(c.baseUvt)))).toString(),
              },
            };
    }

    const reteica: EntradaReteica = {
      ciudadEmpresa: Math.trunc(Number(cfg.get('MAIN_INFO_SOCIETE_TOWN_ID') ?? -1)) || -1,
      ciudadTercero: proveedor.ciudad,
      omitirMismaCiudad: (cfg.get('INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD') ?? '').trim() === '1',
      actividad: { ok: false, mensaje: '' },
      ciudad: null,
    };
    if (grupos.has(9) && proveedor.aplica.reteica) {
      // getRetencionIcaTercero con el CIIU aplicado o, si no hay, el principal del proveedor.
      let ciiu = f.ciiu;
      if (ciiu === '' || ciiu === '-1') ciiu = proveedor.ciiuPrincipal;
      const actividad =
        ciiu === '' || ciiu === '0' || Number(ciiu) < 0
          ? null
          : await this.repositorio.actividadIca(tx, ciiu);
      reteica.actividad =
        ciiu === '' || ciiu === '0' || Number(ciiu) < 0
          ? { ok: false, mensaje: 'El tercero no tiene una actividad económica asignada.' }
          : !actividad
            ? { ok: false, mensaje: 'Ocurrió un error al obtener la reteica del tercero.' }
            : !actividad.cuentaVenta || Number(actividad.cuentaVenta) < 0
              ? {
                  ok: false,
                  mensaje:
                    'La agrupación del código CIIU del tercero no tiene una cuenta contable de venta asignada.',
                }
              : uvt === null
                ? sinUvt
                : {
                    ok: true,
                    valor: {
                      id: actividad.id,
                      tarifa: actividad.tarifa,
                      base: porUvt(String(Math.trunc(Number(actividad.base)))).toString(),
                    },
                  };
      if (proveedor.reteicaCiudad && proveedor.ciudad > 0 && reteica.actividad.ok && actividad) {
        const c = await this.repositorio.tarifaIcaCiudad(
          tx,
          proveedor.ciudad,
          actividad.agrupacion,
        );
        if (c) {
          reteica.ciudad =
            c.base !== null && uvt === null
              ? sinUvt
              : {
                  ok: true,
                  valor: {
                    id: c.id,
                    tarifa: c.tarifa,
                    base: c.base === null ? null : porUvt(c.base).toString(),
                  },
                };
        }
      }
    }

    const r = calcularRetenciones({
      sinDecimales: activa(cfg.get('PRECIOS_SIN_DECIMALES')),
      totalSinIva: f.totalSinIva,
      totalIva: f.totalIva,
      lineas: f.lineas,
      grupos: [...grupos].map(([grupo, productos]) => ({ grupo, productos })),
      aplica: proveedor.aplica,
      retefuente,
      reteiva,
      reteica,
      notaCredito:
        f.tipo === 2
          ? {
              origen:
                f.idOrigen === null
                  ? null
                  : await this.repositorio.retencionesOrigen(tx, f.idOrigen),
            }
          : undefined,
    });
    if (!r.ok) fallar(r.mensaje || 'Ocurrió un error al calcular las retenciones.');
    if (r.ok) await this.repositorio.guardar(tx, id, r.valor);
  }

  /** getRetencionProducto de compra en el modo de INTEGROS_MODO_RETENCION. */
  private async tarifaRetefuente(
    tx: LegacyTx,
    producto: number,
    tipoDoc: number,
    clasificacion: number,
    modo: string,
    uvt: string | null,
  ): Promise<TarifaRetefuente> {
    const cuenta = await this.repositorio.cuentaRetefuente(tx, producto, tipoDoc, clasificacion);
    if (modo === 'general') {
      if (!cuenta) {
        return {
          tipo: 'error',
          mensaje: 'No se encontró una tarifa de retención en la fuente para el producto.',
        };
      }
      if (uvt === null)
        return { tipo: 'error', mensaje: 'No se ha definido un valor para el UVT.' };
      return {
        tipo: 'ok',
        cuenta: cuenta.codigo,
        porcentaje: cuenta.porcentaje,
        base: Decimal.desdeTexto(cuenta.base).multiplicar(Decimal.desdeTexto(uvt)).toString(),
      };
    }
    if (!cuenta) {
      return {
        tipo: 'error',
        mensaje: 'No se encontró una cuenta contable de retención en la fuente para el producto.',
      };
    }
    const p = await this.repositorio.retencionDeProducto(tx, producto);
    if (!p.base || Number(p.base) === 0 || !p.tarifa || Number(p.tarifa) === 0) {
      return { tipo: 'no-aplica' };
    }
    if (uvt === null) return { tipo: 'error', mensaje: 'No se ha definido un valor para el UVT.' };
    return {
      tipo: 'ok',
      cuenta: cuenta.codigo,
      porcentaje: Decimal.desdeTexto(p.tarifa).dividir(Decimal.desdeTexto('100')).toString(),
      base: Decimal.desdeTexto(p.base).multiplicar(Decimal.desdeTexto(uvt)).toString(),
    };
  }
}
