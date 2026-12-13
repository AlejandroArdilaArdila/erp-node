import { Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { Decimal } from '@erp/shared';
import { TurnosRepositorio } from './turnos.repositorio.js';
import {
  conceptosDelRol,
  type Cuerpo,
  datosConcepto,
  duplicado,
  entero,
  esDuplicado,
  lleno,
  malo,
} from './turnos.reglas.js';

/**
 * Catálogo de conceptos de turnos (NominaTurnos): conceptos generales y por rol.
 */
@Injectable()
export class TurnosCatalogoService {
  constructor(
    private readonly repo: TurnosRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  // ── Catálogo de conceptos ───────────────────────────────────────────────────────────────

  async roles() {
    return (await this.repo.roles(this.repo.ejecutorLectura())).map((r) => ({
      id: r.id,
      codigo: r.codigo,
      descripcion: r.descripcion,
    }));
  }

  /** Conceptos visibles para un rol, con los otros roles que usan el mismo código (listConceptos). */
  async conceptos(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const rol = lleno(c.fk_rol) ? entero(c.fk_rol) || null : null;
    const ej = this.repo.ejecutorLectura();
    const lista = conceptosDelRol(
      await this.repo.conceptos(ej, null),
      rol === null ? [] : await this.repo.conceptos(ej, rol),
    );
    const otros = await this.repo.conceptosDeRolesConCodigos(ej, [
      ...new Set(lista.map((x) => x.codigo)),
    ]);
    return lista.map((x) => {
      const actual = x.fkRol ?? rol;
      return {
        id: x.id,
        fk_rol: x.fkRol,
        codigo: x.codigo,
        horas: Decimal.desdeTexto(x.horas).toString(),
        hora_inicio: x.horaInicio,
        hora_fin: x.horaFin,
        aplica_almuerzo: x.aplicaAlmuerzo,
        hora_inicio_almuerzo: x.horaInicioAlmuerzo,
        duracion_almuerzo_min: x.duracionAlmuerzoMin,
        aplica_break: x.aplicaBreak,
        hora_inicio_break: x.horaInicioBreak,
        duracion_break_min: x.duracionBreakMin,
        es_laborable: x.esLaborable,
        descripcion: x.descripcion,
        color: x.color,
        tambien_en: otros
          .filter((o) => o.codigo === x.codigo && (actual === null || o.fkRol !== actual))
          .map((o) => ({
            rol_descripcion: o.rolDescripcion,
            horas: Decimal.desdeTexto(o.horas).toString(),
          })),
      };
    });
  }

  async crearConcepto(cuerpo: unknown): Promise<{ id: number }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const rol = lleno(c.fk_rol) ? entero(c.fk_rol) || null : null;
    const datos = datosConcepto(c);
    return this.transacciones.ejecutar(async (tx) => {
      if (rol !== null && !(await this.repo.existeRol(tx, rol))) {
        throw new NotFoundException({ error: 'El rol no existe' });
      }
      if (await this.repo.codigoExiste(tx, rol, datos.codigo, 0)) throw duplicado();
      try {
        return { id: await this.repo.crearConcepto(tx, rol, datos) };
      } catch (e) {
        throw esDuplicado(e) ? duplicado() : e;
      }
    });
  }

  async actualizarConcepto(cuerpo: unknown): Promise<{ success: true }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const id = entero(c.id);
    if (id <= 0) throw malo('id requerido');
    const datos = datosConcepto(c);
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repo.concepto(tx, id, true);
      if (!actual) throw new NotFoundException({ error: 'No existe ese concepto de turno' });
      if (await this.repo.codigoExiste(tx, actual.fkRol, datos.codigo, id)) throw duplicado();
      try {
        await this.repo.actualizarConcepto(tx, id, datos);
      } catch (e) {
        throw esDuplicado(e) ? duplicado() : e;
      }
      return { success: true as const };
    });
  }

  /** Baja lógica: nunca se borra, por las asignaciones que ya lo usan. */
  async eliminarConcepto(cuerpo: unknown): Promise<{ success: true }> {
    const id = entero(((cuerpo ?? {}) as Cuerpo).id);
    if (id <= 0) throw malo('id requerido');
    return this.transacciones.ejecutar(async (tx) => {
      // Corrige Dolibarr: un id que no existe respondía éxito sin hacer nada
      if ((await this.repo.bajaConcepto(tx, id)) === 0) {
        throw new NotFoundException({ error: 'No existe ese concepto de turno' });
      }
      return { success: true as const };
    });
  }
}
