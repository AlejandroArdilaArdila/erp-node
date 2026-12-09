import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ArchivoGenerado } from '@erp/domain/contabilidad';
import { crearXlsx, formatearFecha, formatearFechaHora, phpEsFalso, Reloj } from '@erp/shared';
import {
  agrupar,
  catalogosFamilia,
  columnasExcel,
  type FamiliaPorTipo,
  type FilaListado,
  filaListado,
  filtroListado,
  hojaContactos,
  persona,
  validarPersona,
  variablesFamilia,
} from './familia.js';
import { FamiliaRepositorio } from './familia.repositorio.js';

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Mensaje cuando Dolibarr aún no creó la tabla (módulo nómina sin actualizar). */
export const MENSAJE_FAMILIA_SIN_TABLA =
  'La familia del empleado aún no está disponible: falta actualizar el módulo Nómina en Dolibarr.';

const objeto = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const ids = (v: unknown): number[] =>
  [...new Set((Array.isArray(v) ? v : []).map((x) => Math.trunc(Number(x))))].filter(
    (n) => Number.isSafeInteger(n) && n > 0,
  );

/**
 * Familia del empleado: contactos de emergencia, hijos y personas a cargo, y referencias
 * (reemplaza custom/nomina/class/api_familia.class.php y nomina_familia.class.php). Pestaña
 * Familia del Perfil de Nómina y listado Nómina › Contactos de emergencia. El permiso
 * (nomina.liquidador.write, como el PHP) lo revisa el controlador.
 */
@Injectable()
export class FamiliaService {
  constructor(
    private readonly repo: FamiliaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  private async exigirTabla(): Promise<void> {
    if (!(await this.repo.instalada())) {
      throw new ServiceUnavailableException({ error: MENSAJE_FAMILIA_SIN_TABLA });
    }
  }

  private async familia(idUsuario: number, entidad: number): Promise<FamiliaPorTipo> {
    const ej = this.repo.ejecutorLectura();
    return agrupar(await this.repo.deEmpleado(ej, idUsuario, entidad), this.hoy());
  }

  /**
   * GET empleado/{id}: personas del empleado y catálogos del formulario. Corrige Dolibarr: no
   * revisaba que el empleado fuera de la entidad.
   */
  async empleado(actor: UsuarioAutenticado, idUsuario: number) {
    await this.exigirTabla();
    const ej = this.repo.ejecutorLectura();
    if (!(await this.repo.existeEmpleado(ej, idUsuario, actor.entity))) {
      throw new NotFoundException({ error: 'El empleado no existe.' });
    }
    return { familia: await this.familia(idUsuario, actor.entity), ...catalogosFamilia() };
  }

  /**
   * POST guardar: crea o actualiza una persona. Siempre hay un contacto de emergencia principal:
   * el primero queda marcado y marcar otro desmarca el anterior.
   *
   * Corrige Dolibarr: el empleado de una persona nueva no se revisaba (aceptaba un usuario de otra
   * entidad o inexistente), y la regla del principal se leía sin bloquear (dos guardados a la vez
   * podían dejar dos principales o ninguno); ahora la fila del empleado se bloquea en la
   * transacción.
   */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.exigirTabla();
    const d = objeto(cuerpo);
    const rowid = Math.trunc(Number(d.rowid ?? 0)) || 0;
    const ej = this.repo.ejecutorLectura();
    const previa = rowid > 0 ? await this.repo.persona(ej, rowid, actor.entity) : null;
    if (rowid > 0 && !previa) {
      throw new NotFoundException({ error: 'El registro ya no existe. Recarga la pestaña.' });
    }
    const v = validarPersona(d, previa, this.hoy());
    if (!v.ok) throw new BadRequestException({ error: v.error });
    const datos = v.datos;
    const ahora = formatearFechaHora(this.reloj.ahora());

    const id = await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repo.existeEmpleado(tx, datos.fkUser, actor.entity, true))) {
        throw new NotFoundException({ error: 'El empleado no existe.' });
      }
      if (rowid > 0) {
        const actual = await this.repo.persona(tx, rowid, actor.entity, true);
        if (!actual || actual.fkUser !== datos.fkUser) {
          throw new NotFoundException({ error: 'El registro ya no existe. Recarga la pestaña.' });
        }
      }
      let principal = datos.principal;
      if (datos.tipo === 'EMERGENCIA') {
        const hayOtro = await this.repo.hayOtroPrincipal(tx, datos.fkUser, actor.entity, rowid);
        if (!hayOtro) principal = true;
        else if (principal) {
          await this.repo.quitarPrincipal(tx, datos.fkUser, actor.entity, rowid, actor.id);
        }
      }
      if (rowid > 0) {
        await this.repo.actualizar(tx, rowid, datos, principal, actor.id);
        return rowid;
      }
      return this.repo.crear(tx, actor.entity, datos, principal, actor.id, ahora);
    });
    return { status: 1, rowid: id, familia: await this.familia(datos.fkUser, actor.entity) };
  }

  /**
   * POST eliminar: borra una persona; si era el contacto principal, el siguiente contacto de
   * emergencia pasa a serlo (en la misma transacción, con el empleado bloqueado).
   */
  async eliminar(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.exigirTabla();
    const rowid = Math.trunc(Number(objeto(cuerpo).rowid ?? 0)) || 0;
    const noExiste = () =>
      new NotFoundException({ error: 'El registro ya no existe. Recarga la pestaña.' });
    const previa =
      rowid > 0 ? await this.repo.persona(this.repo.ejecutorLectura(), rowid, actor.entity) : null;
    if (!previa) throw noExiste();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.existeEmpleado(tx, previa.fkUser, actor.entity, true);
      const p = await this.repo.persona(tx, rowid, actor.entity, true);
      if (!p) throw noExiste();
      await this.repo.borrar(tx, rowid);
      if (p.tipo === 'EMERGENCIA' && p.principal) {
        await this.repo.promoverPrincipal(tx, p.fkUser, actor.entity);
      }
    });
    return { status: 1, familia: await this.familia(previa.fkUser, actor.entity) };
  }

  private async filas(
    entidad: number,
    tipo: unknown,
    retirados: boolean,
    soloIds: number[] | null,
  ): Promise<FilaListado[]> {
    const ej = this.repo.ejecutorLectura();
    const filtro = filtroListado(tipo);
    if (filtro === 'SIN_EMERGENCIA') {
      return (await this.repo.sinEmergencia(ej, entidad, retirados, soloIds)).map((e) =>
        filaListado(e, null),
      );
    }
    const hoy = this.hoy();
    const r = await this.repo.listado(
      ej,
      entidad,
      filtro === 'TODOS' ? null : filtro,
      retirados,
      soloIds,
    );
    return r.map((x) => filaListado(x.empleado, persona(x.persona, hoy)));
  }

  /**
   * GET listado: Nómina › Contactos de emergencia, por tipo (EMERGENCIA por defecto, CARGO,
   * REFERENCIA, TODOS o SIN_EMERGENCIA) y cuántos empleados no tienen contacto de emergencia.
   */
  async listado(actor: UsuarioAutenticado, query: Record<string, unknown>) {
    await this.exigirTabla();
    const retirados = !phpEsFalso(query.retirados);
    const tipo = query.tipo ?? 'EMERGENCIA';
    const [filas, sin] = await Promise.all([
      this.filas(actor.entity, tipo, retirados, null),
      this.repo.sinEmergencia(this.repo.ejecutorLectura(), actor.entity, retirados, null),
    ]);
    return { filas, sin_emergencia: sin.length };
  }

  /**
   * POST listado/excel: las filas visibles de la grilla (`ids`, en su orden) con sus columnas
   * visibles (`columnas`). En SIN_EMERGENCIA los ids son de empleados.
   */
  async excel(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ArchivoGenerado> {
    await this.exigirTabla();
    const b = objeto(cuerpo);
    const columnas = columnasExcel(b.columnas);
    if (columnas.length === 0) {
      throw new BadRequestException({ error: 'No hay columnas para exportar.' });
    }
    const orden = ids(b.ids);
    const filas =
      orden.length > 0
        ? await this.filas(actor.entity, b.tipo, !phpEsFalso(b.retirados), orden)
        : [];
    const pos = new Map(orden.map((id, i) => [id, i]));
    filas.sort((a, c) => (pos.get(Number(a.rowid)) ?? 0) - (pos.get(Number(c.rowid)) ?? 0));
    return {
      nombre: `Contactos_empleados_${this.hoy()}.xlsx`,
      tipo: TIPO_XLSX,
      contenido: crearXlsx([hojaContactos(columnas, filas)]),
    };
  }

  /**
   * Variables de los documentos del empleado ([CONTACTO_EMERGENCIA], [TELEFONO_EMERGENCIA],
   * [NUMERO_HIJOS], [PERSONAS_A_CARGO]); vacías si la tabla aún no existe.
   */
  async variablesEmpleado(entidad: number, idUsuario: number): Promise<Record<string, string>> {
    const fam = (await this.repo.instalada())
      ? await this.familia(idUsuario, entidad)
      : { EMERGENCIA: [], CARGO: [], REFERENCIA: [] };
    return variablesFamilia(fam);
  }
}
