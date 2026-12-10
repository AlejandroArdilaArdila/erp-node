import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { AuditoriaUsuarioNominaService } from './auditoria-usuario-nomina.service.js';
import { CAMPOS_PERFIL, esColumnaUsuario, valorCampo } from './campos-perfil.js';
import { CuentaPagoEmpleadoService } from './cuenta-pago-empleado.service.js';
import { CuentasUsuarioRepositorio } from './cuentas-usuario.repositorio.js';
import {
  CAMPOS_LIQUIDACIONES,
  type LibranzaPerfil,
  type LiquidacionPerfil,
  type OpcionLista,
  PerfilNominaRepositorio,
} from './perfil-nomina.repositorio.js';

/** Verdad de PHP para un texto: ni null, ni '', ni '0'. */
const lleno = (v: string | null | undefined): v is string => !!v && v !== '0';

/**
 * Valor de un campo adicional en `options`. Las fechas van AAAA-MM-DD (Dolibarr las daba como
 * marca de tiempo de fetch_optionals; esta es una API nueva para la aplicación web).
 */
function valorOpcion(tipo: string, v: string | null): string | null {
  if (v === null) return null;
  if (tipo === 'date' || tipo === 'datetime')
    return v.startsWith('0000') ? null : v.slice(0, tipo === 'date' ? 10 : 19);
  return v;
}

/** Campos adicionales que nunca se devuelven (credenciales: el PIN de autorización del POS). */
const EXTRAS_OCULTOS = new Set(['pin_admin']);

const TIPOS_CUENTA: OpcionLista[] = [
  { id: 'S', label: 'S — Ahorros' },
  { id: 'D', label: 'D — Corriente' },
];
const METODOS_RETENCION: OpcionLista[] = [
  { id: '1', label: 'Mensual' },
  { id: '2', label: 'Semestral' },
];
const SEMANA_HABIL: OpcionLista[] = [
  { id: '1', label: 'Lunes a Sábados' },
  { id: '2', label: 'Lunes a Viernes' },
  { id: '3', label: 'Lunes a Domingos (1 día descanso)' },
  { id: '4', label: 'Jornada Completa sin Festivos' },
  { id: '5', label: 'Jornada Completa con Festivos' },
];
const DIAS_SEMANA: OpcionLista[] = [
  { id: '0', label: 'Domingo' },
  { id: '1', label: 'Lunes' },
  { id: '2', label: 'Martes' },
  { id: '3', label: 'Miércoles' },
  { id: '4', label: 'Jueves' },
  { id: '5', label: 'Viernes' },
  { id: '6', label: 'Sábado' },
];

/** Deducciones de retención en la fuente (api_perfil::guardarDeducciones): contenedor → columna. */
const DEDUCCIONES: Record<string, string> = {
  dependents: 'dependents',
  housingInterest: 'housingInterest',
  prepaidHealth: 'prepaidHealth',
};

export interface CiudadIca {
  ciudad: string;
  actividades: Array<{
    nombre: string;
    opciones: Array<{ id: string; label: string; value: string }>;
  }>;
}

export interface PerfilNomina {
  id: number;
  /** Salario redondeado a pesos (texto decimal). */
  salary: string;
  /** Campos adicionales del usuario (`options_<campo>`), fechas AAAA-MM-DD (null si vacías). */
  options: Record<string, string | null>;
  rib_default: number;
  fk_soc: string | null;
  tercero_asignado: { id: number; label: string } | null;
  bancos: Array<{
    id: number;
    label: string;
    number: string;
    tipo_cuenta: string;
    codigo_banco: string;
  }>;
  tipos_cuenta: OpcionLista[];
  metodos_retencion: OpcionLista[];
  tipos_contrato: OpcionLista[];
  servicios_list: Array<{ id: string; label: string; value: string }>;
  ica_list: CiudadIca[];
  semana_habil: OpcionLista[];
  dias_semana: OpcionLista[];
  tipos_arl: OpcionLista[];
  riesgos_arl: OpcionLista[];
  tipos_eps: OpcionLista[];
  tipos_caja: OpcionLista[];
  tipos_afp: OpcionLista[];
  tipos_cesantias: OpcionLista[];
  libranzas_list: LibranzaPerfil[];
  roles_nomina: OpcionLista[];
  centros_costos: OpcionLista[];
}

/** PerfilApi::formatIcaData: tarifas por ciudad y actividad. */
export function agruparIca(
  filas: Array<{ id: string; label: string; concept: string; value: string; city: string }>,
): CiudadIca[] {
  const ciudades = new Map<string, Map<string, CiudadIca['actividades'][number]>>();
  for (const f of filas) {
    let actividades = ciudades.get(f.city);
    if (!actividades) {
      actividades = new Map<string, CiudadIca['actividades'][number]>();
      ciudades.set(f.city, actividades);
    }
    let actividad = actividades.get(f.concept);
    if (!actividad) actividades.set(f.concept, (actividad = { nombre: f.concept, opciones: [] }));
    actividad.opciones.push({ id: f.id, label: `${f.label} (${f.value}%)`, value: f.value });
  }
  return [...ciudades].map(([ciudad, a]) => ({ ciudad, actividades: [...a.values()] }));
}

/**
 * Perfil de nómina del usuario: pestaña "Perfil de Nómina" de la ficha (reemplaza
 * custom/nomina/admin/perfil_nomina.php y PerfilApi de api_perfil.class.php: configuracion-nomina,
 * actualizar, agregar-libranza, eliminar-libranza, liquidaciones y guardar-deduccion sin soporte).
 * Los permisos los exige el controlador (nomina.liquidador.write, el de la pestaña en Dolibarr).
 */
@Injectable()
export class PerfilNominaService {
  constructor(
    private readonly repositorio: PerfilNominaRepositorio,
    private readonly cuentas: CuentasUsuarioRepositorio,
    private readonly auditoria: AuditoriaUsuarioNominaService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly cuentaPago: CuentaPagoEmpleadoService,
  ) {}

  private noExiste(): never {
    throw new NotFoundException({ error: 'Usuario no encontrado' });
  }

  private async exigirUsuario(actor: UsuarioAutenticado, id: number) {
    const u = await this.repositorio.usuario(this.repositorio.ejecutorLectura(), id, actor.entity);
    return u ?? this.noExiste();
  }

  /** configuracion-nomina, más el log "consultó Perfil de Nómina" que escribe la página. */
  async perfil(actor: UsuarioAutenticado, id: number): Promise<PerfilNomina> {
    const u = await this.exigirUsuario(actor, id);
    const ej = this.repositorio.ejecutorLectura();
    // Liquidador::addUserAction(user->id, …) de perfil_nomina.php: fk_user es quien consulta.
    // Corrige Dolibarr: guardaba la hora en formato de 12 horas (y tms con minutos y segundos
    // cambiados); aquí, hora local de 24 horas.
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.repositorio.registrarHistorial(ej, {
      idAutor: actor.id,
      idUsuario: actor.id,
      descripcion: `El usuario ${actor.id} consultó Perfil de Nómina de ID: ${id}`,
      ahora,
    });
    const ss = (codigo: string) => this.repositorio.seguridadSocial(ej, codigo);
    const [
      campos,
      extras,
      cuentas,
      libranzas,
      contratos,
      arl,
      riesgos,
      eps,
      caja,
      afp,
      cesantias,
      servicios,
      ica,
      roles,
      centros,
    ] = await Promise.all([
      this.repositorio.camposAdicionales(ej, actor.entity),
      this.repositorio.extras(ej, id),
      this.repositorio.cuentas(ej, id),
      this.repositorio.libranzas(ej, id),
      ss('CONTRATO'),
      ss('ARL'),
      ss('RIESGO_ARL'),
      ss('EPS'),
      ss('CAJA'),
      ss('AFP'),
      ss('cesantias'),
      this.repositorio.conceptosContratos(ej),
      this.repositorio.ica(ej),
      this.repositorio.roles(ej),
      this.repositorio.centrosCostos(ej),
    ]);
    const options: Record<string, string | null> = {};
    // Como fetch_optionals: todos los campos registrados (null si el usuario no tiene la fila).
    for (const c of campos) {
      if (EXTRAS_OCULTOS.has(c.nombre)) continue;
      options[`options_${c.nombre}`] = valorOpcion(c.tipo, extras?.[c.nombre] ?? null);
    }
    // Como el ciclo de configuracion(): la última predeterminada del orden (la de mayor id).
    let ribDefault = 0;
    for (const c of cuentas) if (c.default_rib) ribDefault = c.id;
    const fkSoc = extras?.fk_societe ?? null;
    const tercero = lleno(fkSoc)
      ? await this.repositorio.tercero(ej, Math.trunc(Number(fkSoc)) || 0)
      : null;
    return {
      id: u.id,
      salary: Decimal.desdeTexto(u.salario ?? '0')
        .redondear(0)
        .toString(),
      options,
      rib_default: ribDefault,
      fk_soc: fkSoc,
      tercero_asignado: tercero,
      bancos: cuentas.map((c) => ({
        id: c.id,
        label:
          `${lleno(c.bank) ? c.bank : ''} — ${lleno(c.number) ? c.number : ''} (${c.tipo_cuenta === 'D' ? 'Cta. Corriente' : 'Cta. Ahorros'})`.trim(),
        number: c.number ?? '',
        tipo_cuenta: c.tipo_cuenta,
        codigo_banco: c.codigo_banco,
      })),
      tipos_cuenta: TIPOS_CUENTA,
      metodos_retencion: METODOS_RETENCION,
      tipos_contrato: contratos,
      servicios_list: servicios,
      ica_list: agruparIca(ica),
      semana_habil: SEMANA_HABIL,
      dias_semana: DIAS_SEMANA,
      tipos_arl: arl,
      riesgos_arl: riesgos,
      tipos_eps: eps,
      tipos_caja: caja,
      tipos_afp: afp,
      tipos_cesantias: cesantias,
      libranzas_list: libranzas,
      roles_nomina: roles,
      centros_costos: centros,
    };
  }

  /**
   * Cambio de la pestaña con su auditoría: bloquea al usuario, toma la foto de antes, aplica el
   * cambio y registra lo que cambió, todo en una transacción corta.
   */
  private async conAuditoria<T>(
    actor: UsuarioAutenticado,
    id: number,
    cambio: (tx: LegacyTx) => Promise<T>,
  ): Promise<T> {
    const agenda = await this.auditoria.agendaActiva();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repositorio.bloquearUsuario(tx, id, actor.entity))) this.noExiste();
      const antes = await this.auditoria.foto(tx, id, 'nomina', actor.entity);
      const r = await cambio(tx);
      await this.auditoria.registrar(tx, {
        pestana: 'nomina',
        idUsuario: id,
        antes,
        idAutor: actor.id,
        entidad: actor.entity,
        ahora,
        agenda,
      });
      return r;
    });
  }

  /** api_perfil::actualizar: un campo del perfil (o la cuenta predeterminada, selectfk_bank). */
  async actualizarCampo(
    actor: UsuarioAutenticado,
    id: number,
    campo: string,
    entrada: unknown,
  ): Promise<{ msg: string }> {
    const valor = (entrada as { valor?: unknown } | null)?.valor;
    if (campo === 'selectfk_bank') return this.elegirCuentaPredeterminada(actor, id, valor);
    const def = Object.hasOwn(CAMPOS_PERFIL, campo) ? CAMPOS_PERFIL[campo] : undefined;
    if (!def) throw new BadRequestException({ error: `Campo no válido: ${campo}.` });
    const nuevo = valorCampo(campo, def, valor);
    await this.conAuditoria(actor, id, async (tx) => {
      // Corrige Dolibarr: el valor anterior del historial lo mandaba el navegador (previousValue);
      // aquí se lee de la base.
      const anterior =
        def.operacion === undefined
          ? ''
          : esColumnaUsuario(def.columna)
            ? await this.repositorio.valorUsuario(tx, id, def.columna)
            : await this.repositorio.valorExtra(tx, id, def.columna);
      if (def.tabla === 'user' && esColumnaUsuario(def.columna)) {
        await this.repositorio.actualizarUsuario(tx, id, def.columna, nuevo);
      } else {
        await this.repositorio.guardarExtra(tx, id, def.columna, nuevo);
      }
      if (def.operacion !== undefined) {
        await this.repositorio.registrarOperacion(tx, {
          idUsuario: id,
          idAutor: actor.id,
          anterior,
          // Como api_perfil: el valor tal como llegó ('3500000.50', no '3500000.5').
          nuevo:
            typeof valor === 'string' || typeof valor === 'number' ? String(valor) : (nuevo ?? ''),
          tipo: def.operacion,
        });
      }
    });
    return { msg: `Campo ${campo} actualizado correctamente` };
  }

  /**
   * saveUserRibField('selectfk_bank'): la cuenta bancaria predeterminada del empleado (la cuenta de
   * pago de la nómina). También la usa la configuración de nómina. Quien llama revisa el permiso.
   */
  async elegirCuentaPredeterminada(
    actor: UsuarioAutenticado,
    id: number,
    valor: unknown,
  ): Promise<{ msg: string }> {
    const idCuenta = typeof valor === 'number' || typeof valor === 'string' ? Number(valor) : 0;
    if (!Number.isSafeInteger(idCuenta) || idCuenta <= 0) {
      throw new BadRequestException({ error: 'ID de cuenta bancaria inválido' });
    }
    await this.conAuditoria(actor, id, async (tx) => {
      // Corrige Dolibarr: con una cuenta de otro usuario quitaba la predeterminada a todas las
      // del empleado y no marcaba ninguna.
      if (!(await this.cuentas.bloquearCuenta(tx, idCuenta, id))) {
        throw new NotFoundException({ error: 'La cuenta bancaria no existe.' });
      }
      await this.cuentas.marcarPredeterminada(tx, idCuenta, id);
      // Mientras conviva el ERP clásico: la nueva predeterminada, copiada a los campos del PHP.
      await this.cuentaPago.sincronizarClasico(tx, id);
    });
    return { msg: 'Cuenta predeterminada actualizada' };
  }

  /** api_perfil::agregarLibranza. */
  async agregarLibranza(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ msg: string; libranzas_list: LibranzaPerfil[] }> {
    const e = (entrada ?? {}) as Record<string, unknown>;
    // Corrige Dolibarr: aceptaba cualquier cosa ((int)/(float) de PHP dejaban 0 sin avisar).
    const descripcion = e.descripcion === null || e.descripcion === undefined ? '' : e.descripcion;
    if (typeof descripcion !== 'string' || descripcion.length > 65000) {
      throw new BadRequestException({ error: 'Descripción inválida.' });
    }
    let valor: Decimal;
    try {
      if (typeof e.valor !== 'string' && typeof e.valor !== 'number') throw new Error('tipo');
      valor = Decimal.desdeTexto(String(e.valor));
    } catch {
      throw new BadRequestException({ error: 'Valor de la cuota inválido.' });
    }
    // La columna es INT: MySQL redondea la mitad hacia afuera (igual que Decimal).
    valor = valor.redondear(0);
    if (!valor.mayorQue(Decimal.CERO)) {
      throw new BadRequestException({ error: 'Valor de la cuota inválido.' });
    }
    const entero = (v: unknown, min: number) => {
      const n = v === null || v === undefined || v === '' ? 0 : Number(v);
      return Number.isSafeInteger(n) && n >= min && n < 1_000_000_000 ? n : null;
    };
    const cuotas = entero(e.cuotas, 1);
    const pagadas = entero(e.pagadas, 0);
    const idTercero = entero(e.fk_tercero, 0);
    if (cuotas === null || pagadas === null || pagadas > cuotas) {
      throw new BadRequestException({ error: 'Cuotas inválidas.' });
    }
    if (idTercero === null) throw new BadRequestException({ error: 'Tercero inválido.' });
    if (
      idTercero > 0 &&
      !(await this.repositorio.tercero(this.repositorio.ejecutorLectura(), idTercero))
    ) {
      throw new BadRequestException({ error: 'El tercero no existe.' });
    }
    await this.conAuditoria(actor, id, (tx) =>
      this.repositorio.agregarLibranza(tx, {
        idUsuario: id,
        idAutor: actor.id,
        valor: valor.toString(),
        cuotas,
        pagadas,
        descripcion,
        idTercero,
      }),
    );
    return {
      msg: 'Libranza agregada',
      libranzas_list: await this.repositorio.libranzas(this.repositorio.ejecutorLectura(), id),
    };
  }

  /** api_perfil::eliminarLibranza: la anula (status 0), no la borra. */
  async eliminarLibranza(
    actor: UsuarioAutenticado,
    id: number,
    idLibranza: number,
  ): Promise<{ msg: string; libranzas_list: LibranzaPerfil[] }> {
    await this.conAuditoria(actor, id, async (tx) => {
      // Corrige Dolibarr: anulaba la libranza con ese id aunque fuera de otro empleado.
      if (!(await this.repositorio.existeLibranza(tx, idLibranza, id))) {
        throw new NotFoundException({ error: 'La libranza no existe.' });
      }
      await this.repositorio.anularLibranza(tx, idLibranza, id);
    });
    return {
      msg: 'Libranza eliminada',
      libranzas_list: await this.repositorio.libranzas(this.repositorio.ejecutorLectura(), id),
    };
  }

  /**
   * api_perfil::guardarDeducciones sin soporte ('Sin archivo'): el valor de la deducción.
   * Los soportes (archivos) quedan pendientes (docs/pendientes-equipo.md).
   */
  async guardarDeduccion(
    actor: UsuarioAutenticado,
    id: number,
    concepto: string,
    entrada: unknown,
  ): Promise<{ msg: string }> {
    const columna = Object.hasOwn(DEDUCCIONES, concepto) ? DEDUCCIONES[concepto] : undefined;
    if (!columna) throw new BadRequestException({ error: 'Contenedor no válido' });
    const v = (entrada as { valor?: unknown } | null)?.valor;
    // (float) de PHP: vacío es 0.
    let valor = Decimal.CERO;
    if (v !== null && v !== undefined && v !== '') {
      try {
        if (typeof v !== 'string' && typeof v !== 'number') throw new Error('tipo');
        valor = Decimal.desdeTexto(String(v));
      } catch {
        throw new BadRequestException({ error: 'Valor de la deducción inválido.' });
      }
    }
    if (Decimal.CERO.mayorQue(valor)) {
      throw new BadRequestException({ error: 'Valor de la deducción inválido.' });
    }
    // La columna es DOUBLE(24,2).
    const guardar = valor.redondear(2).toString();
    await this.conAuditoria(actor, id, (tx) =>
      this.repositorio.guardarExtra(tx, id, columna, guardar),
    );
    return { msg: 'Deducción actualizada correctamente' };
  }

  /**
   * api_perfil::liquidaciones: liquidaciones de nómina del usuario para la grilla.
   * Corrige Dolibarr: sin `usuario` devolvía las de todos los empleados, y `count` era el número
   * de filas de la página (no el total), con lo que la grilla no paginaba.
   */
  async liquidaciones(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ filas: LiquidacionPerfil[]; total: number }> {
    await this.exigirUsuario(actor, id);
    return this.repositorio.liquidaciones(id, validarConsulta(CAMPOS_LIQUIDACIONES, entrada));
  }
}
