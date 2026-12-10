import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { TercerosService } from '@erp/domain/terceros';
import { armarConsecutivo } from '@erp/dolibarr';
import { formatearFecha, Reloj } from '@erp/shared';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import { RemisionesRepositorio, type TipoRemision } from './remisiones.repositorio.js';

/** Máscara de numeración de cada tipo (Configuración de remisiones del ERP clásico). */
export const MASCARA_REMISION: Record<TipoRemision, string> = {
  salida: 'INTEGROSEWM_REMISIONES_SALIDA_MASCARA',
  entrada: 'INTEGROSEWM_REMISIONES_ENTRADA_MASCARA',
};
const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';
const conflicto = (error: string) => new ConflictException({ error });

/**
 * Bodega (EWM) · acciones de la ficha de remisión: validar (borrador con líneas) y eliminar
 * (borrador), lo único que ofrece la ficha del ERP clásico además de crear y facturar.
 * Exige «Crear remisiones de salida/entrada».
 */
@Injectable()
export class RemisionesAccionesService {
  constructor(
    private readonly repositorio: RemisionesRepositorio,
    private readonly terceros: TercerosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoBodega, tipo: TipoRemision) {
    if (!actor.admin && !tiene(permisoBodega(`create_remisiones_${tipo}`))) {
      throw new ForbiddenException({
        error: `No tiene permiso para crear ni cambiar remisiones de ${tipo}.`,
      });
    }
  }

  /**
   * Toma el número definitivo con la máscara y la deja validada; la remisión de salida marca al
   * tercero como cliente (Societe::setAsCustomer). No mueve stock: en el ERP clásico solo lo hace
   * con STOCK_CALCULATE_ON_BILL, que no se usa (el stock sale al facturar).
   *
   * Corrige integros: el ERP clásico disparaba el evento de validación de **facturas**
   * (BILL_VALIDATE) con la remisión: la rutina de integros tomaba el número de la remisión como el
   * de una factura (le quitaba el bloqueo de usuario y la marca de pedido a la factura con ese
   * número y podía ajustar sus regalos), dejaba al prospecto solo como cliente y aplicaba el
   * bloqueo de períodos contables. También validaba sin líneas o ya validada, y la remisión de
   * entrada marcaba al proveedor como cliente.
   */
  async validar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    id: number,
  ): Promise<{ id: number; ref: string; mensaje: string }> {
    this.exigir(actor, tiene, tipo);
    const nombre = MASCARA_REMISION[tipo];
    const cfg = await this.constantes.valores([nombre, 'SOCIETE_DISABLE_PROSPECTSCUSTOMERS']);
    const mascara = (cfg.get(nombre) ?? '').trim();
    const hoy = formatearFecha(this.reloj.ahora());
    const prueba = mascara ? armarConsecutivo(mascara, hoy, []) : null;

    return this.transacciones.ejecutarConBloqueo(`remisiones-${tipo}-consecutivo`, async (tx) => {
      const r = await this.repositorio.paraCambiar(tx, tipo, actor.entity, id);
      if (!r) throw new NotFoundException({ error: 'La remisión no existe.' });
      if (r.fkStatut !== 0) throw conflicto(`La remisión ${r.ref} ya está validada.`);
      if (r.lineas === 0) throw conflicto('Agregue al menos una línea antes de validar.');
      let ref = r.ref;
      if (!ref || /^\(?PROV/i.test(ref)) {
        if (!mascara) {
          throw conflicto(
            `Configure la numeración de las remisiones de ${tipo} (${nombre}) en la configuración de remisiones.`,
          );
        }
        if (!prueba) {
          throw conflicto(
            `La máscara de numeración ${mascara} no la maneja aún la aplicación web: valide la remisión en el ERP clásico.`,
          );
        }
        const existentes = await this.repositorio.refs(tx, tipo, actor.entity, prueba.like);
        ref = (armarConsecutivo(mascara, hoy, existentes) ?? prueba).ref;
      }
      if (tipo === 'salida') {
        await this.terceros.marcarComoCliente(
          tx,
          r.idTercero,
          !activa(cfg.get('SOCIETE_DISABLE_PROSPECTSCUSTOMERS')),
        );
      }
      if (!(await this.repositorio.validar(tx, tipo, id, ref, actor.id, hoy))) {
        throw conflicto(`La remisión ${r.ref} ya no está en borrador.`);
      }
      return { id, ref, mensaje: `Remisión ${ref} validada.` };
    });
  }

  /** Elimina el borrador con sus líneas. */
  async eliminar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    id: number,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, tipo);
    return this.transacciones.ejecutar(async (tx) => {
      const r = await this.repositorio.paraCambiar(tx, tipo, actor.entity, id);
      if (!r) throw new NotFoundException({ error: 'La remisión no existe.' });
      if (r.fkStatut !== 0 || !(await this.repositorio.eliminar(tx, tipo, id))) {
        throw conflicto(`Solo se elimina una remisión en borrador; ${r.ref} ya está validada.`);
      }
      return { mensaje: `Remisión ${r.ref} eliminada.` };
    });
  }
}
