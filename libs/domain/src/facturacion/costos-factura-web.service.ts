import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CostoGuardado,
  CostosFacturaWebRepositorio,
  type DatosCosto,
  type TipoCosto,
} from './costos-factura-web.repositorio.js';
import type { TienePermisoFactura } from './facturas-web.service.js';

/** integrosTiposHora: tipo de hora → nombre y constante de nómina con su recargo. */
const TIPOS_HORA: ReadonlyArray<{ codigo: string; nombre: string; constante: string | null }> = [
  { codigo: 'ORDINARIA', nombre: 'Ordinaria diurna', constante: null },
  { codigo: 'NOCTURNA', nombre: 'Ordinaria nocturna', constante: 'HENOCTURNA' },
  { codigo: 'DOMINICAL', nombre: 'Dominical/festiva diurna', constante: 'HEDFREGULAR' },
  { codigo: 'DOMINICAL_NOCTURNA', nombre: 'Dominical/festiva nocturna', constante: 'HEDFNOCTURNA' },
  { codigo: 'EXTRA_DIURNA', nombre: 'Extra diurna', constante: 'HEREGULAR' },
  { codigo: 'EXTRA_NOCTURNA', nombre: 'Extra nocturna', constante: 'HENEXOCTURNA' },
  {
    codigo: 'EXTRA_DOMINICAL',
    nombre: 'Extra dominical/festiva diurna',
    constante: 'HEDFEXREGULAR',
  },
  {
    codigo: 'EXTRA_DOMINICAL_NOCTURNA',
    nombre: 'Extra dominical/festiva nocturna',
    constante: 'HEDFEXNOCTURNA',
  },
];

export interface CatalogosCostos {
  tipos: Array<Omit<TipoCosto, 'usos' | 'codigo' | 'posicion'>>;
  empleados: Array<{ id: number; nombre: string }>;
  centros: Array<{ id: number; nombre: string }>;
  lineas: Array<{ id: number; texto: string }>;
  /** MANUAL y, si nómina tiene HORAS_MES, cada tipo con su recargo. */
  tiposHora: Array<{ codigo: string; texto: string }>;
  permisos: { escribir: boolean; verSalario: boolean };
}

export interface CalculoHoras {
  total: string;
  recargo: string;
  /** Solo con integros.costosfactura.ver_salario. */
  salario?: string;
  horasMes?: string;
  valorHora?: string;
}

const d = (v: string | number) => Decimal.desdeTexto(String(v));
const r2 = (v: Decimal) => v.redondear(2).toString();
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const numero = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const s = String(v).trim().replace(',', '.');
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) {
    ctx.addIssue({ code: 'custom', message: 'Número inválido.' });
    return z.NEVER;
  }
  return s;
});
const esquemaCosto = z.object({
  idTipo: z.number().int().positive('Seleccione un tipo de costo válido.'),
  idLinea: z.number().int().positive().nullable().default(null),
  idEmpleado: z.number().int().positive().nullable().default(null),
  idCentro: z.number().int().positive().nullable().default(null),
  tipoHora: z.string().max(40).nullable().default(null),
  fecha: z.string().regex(FECHA, 'Fecha inválida.'),
  descripcion: z.string().max(2000).nullable().default(null),
  cantidad: numero.default('0'),
  valorUnitario: numero.default('0'),
  /** Valor total (mano de obra con "Valor manual"). */
  valorTotal: numero.default('0'),
});

/** integrosPosVariosDinero: "$ 1.500" o "$ 1.500,50". */
function dinero(v: string | null): string {
  if (v === null || v === '') return '';
  const x = d(v);
  const dec = x.restar(x.redondear(0)).absoluto().mayorQue(d('0.0001')) ? 2 : 0;
  const [e = '0', f = ''] = x.redondear(dec).absoluto().toString().split('.');
  const miles = e.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${x.mayorQue(Decimal.CERO) || x.toString() === '0' ? '' : '-'}${miles}${dec ? `,${f.padEnd(2, '0')}` : ''}`;
}
/** integrosAuditoriaNumero: (string)(float). */
const num = (v: string) => String(Number(v));
/** dol_trunc($s, n): más de n+1 caracteres → n y "…". */
const truncar = (s: string, n: number) => {
  const c = Array.from(s);
  return c.length > n + 1 ? `${c.slice(0, n).join('')}…` : s;
};

type Foto = Map<string, { etiqueta: string; valor: string }>;
type Cambio = { campo: string; etiqueta: string; antes: string; despues: string };

/**
 * Edición de la pestaña Costos y utilidad de la factura (custom/integros/class/api_costosfactura.class.php):
 * costos vinculados (envíos, horas, administrativos…) y sus tipos. Permisos de integros:
 * integros.costosfactura.write (costos), ver_salario, tipos_crear / editar / estado / eliminar.
 * Auditoría global como integros: costos_factura con el evento AC_BILL_MODIFY de la factura;
 * costos_tipos sin evento.
 *
 * Corrige integros: los montos se calculan con decimal exacto (integros usaba float).
 */
@Injectable()
export class CostosFacturaWebService {
  constructor(
    private readonly repositorio: CostosFacturaWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoFactura, p: string): boolean {
    return actor.admin || tiene(`integros.costosfactura.${p}`);
  }

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoFactura, p: string, m: string) {
    if (!this.puede(actor, tiene, p)) throw new ForbiddenException({ error: m });
  }

  /** HORAS_MES y el recargo de cada tipo de hora (integrosTiposHora / integrosHorasMes). */
  private async nomina(): Promise<{
    horasMes: string | null;
    tipos: Array<{ codigo: string; nombre: string; recargo: string; configurado: boolean }>;
  }> {
    const v = await this.constantes.valores([
      'HORAS_MES',
      ...TIPOS_HORA.flatMap((t) => (t.constante ? [t.constante] : [])),
    ]);
    const esNumero = (x: string | undefined) => x !== undefined && /^-?\d+(\.\d+)?$/.test(x.trim());
    const hm = v.get('HORAS_MES');
    return {
      horasMes: esNumero(hm) && Number(hm) > 0 ? hm!.trim() : null,
      tipos: TIPOS_HORA.map((t) => {
        const x = t.constante === null ? '0' : v.get(t.constante);
        const ok = esNumero(x);
        return {
          codigo: t.codigo,
          nombre: t.nombre,
          recargo: ok ? x!.trim() : '0',
          configurado: ok,
        };
      }),
    };
  }

  async catalogos(
    actor: UsuarioAutenticado,
    idFactura: number,
    tiene: TienePermisoFactura,
  ): Promise<CatalogosCostos> {
    this.exigir(actor, tiene, 'read', 'Sin permiso para ver costos de facturas.');
    const [tipos, empleados, centros, lineas, nomina] = await Promise.all([
      this.repositorio.tipos(actor.entity),
      this.repositorio.empleados(actor.entity),
      this.repositorio.centros(),
      this.repositorio.lineas(idFactura),
      this.nomina(),
    ]);
    const tiposHora = [{ codigo: 'MANUAL', texto: 'Valor manual' }];
    if (nomina.horasMes) {
      for (const t of nomina.tipos) {
        tiposHora.push({
          codigo: t.codigo,
          texto: `${t.nombre} (${t.configurado ? `${num(t.recargo)} %` : '0 %, sin configurar en Nómina'})`,
        });
      }
    }
    return {
      tipos: tipos.map(({ id, nombre, porHoras, activo }) => ({ id, nombre, porHoras, activo })),
      empleados,
      centros,
      lineas: lineas.map((l) => ({
        id: l.id,
        texto: `${`${l.ref} ${l.nombre}`.trim()} (${dinero(l.total)})`,
      })),
      tiposHora,
      permisos: {
        escribir: this.puede(actor, tiene, 'write'),
        verSalario: this.puede(actor, tiene, 'ver_salario'),
      },
    };
  }

  /**
   * integrosCalcularCostoHoras: valor hora = salario / HORAS_MES × (1 + recargo / 100). Con un
   * cálculo previo del mismo empleado y tipo de hora se reutiliza (editar no cambia el valor).
   */
  private async calcular(
    idEmpleado: number,
    tipoHora: string,
    horas: string,
    previo: CostoGuardado | null,
  ) {
    let salario: string;
    let horasMes: string;
    let recargo: string;
    if (
      previo &&
      previo.idEmpleado === idEmpleado &&
      previo.tipoHora === tipoHora &&
      previo.salarioBase !== null &&
      d(previo.salarioBase).mayorQue(Decimal.CERO) &&
      previo.horasMes !== null &&
      d(previo.horasMes).mayorQue(Decimal.CERO)
    ) {
      salario = previo.salarioBase;
      horasMes = previo.horasMes;
      recargo = previo.recargo ?? '0';
    } else {
      const n = await this.nomina();
      const tipo = n.tipos.find((t) => t.codigo === tipoHora);
      if (!tipo)
        throw new BadRequestException({ error: 'El tipo de hora no está configurado en Nómina.' });
      if (!n.horasMes) {
        throw new BadRequestException({
          error: 'Configura las horas al mes (HORAS_MES) en Nómina.',
        });
      }
      horasMes = n.horasMes;
      const s = await this.repositorio.salario(idEmpleado);
      if (s === null || !d(s).mayorQue(Decimal.CERO)) {
        throw new BadRequestException({
          error: 'El empleado no tiene salario registrado en su ficha: usa "Valor manual".',
        });
      }
      salario = s;
      recargo = tipo.recargo;
    }
    const valorHora = d(salario)
      .dividir(d(horasMes))
      .multiplicar(Decimal.desdeTexto('1').sumar(d(recargo).dividir(d('100'))));
    return {
      salario: d(salario).toString(),
      horasMes: d(horasMes).toString(),
      recargo: d(recargo).toString(),
      valorHora: r2(valorHora),
      total: r2(d(horas).multiplicar(valorHora)),
    };
  }

  async calcularHoras(
    actor: UsuarioAutenticado,
    idFactura: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<CalculoHoras> {
    this.exigir(actor, tiene, 'write', 'Sin permiso para registrar costos de facturas.');
    const e = z
      .object({
        idCosto: z.number().int().positive().nullable().default(null),
        idEmpleado: z.number().int().positive(),
        tipoHora: z.string().max(40),
        horas: numero,
      })
      .safeParse(entrada ?? {});
    if (!e.success) throw new BadRequestException({ error: 'Datos inválidos.' });
    const previo = e.data.idCosto
      ? ((await this.repositorio.costos(idFactura)).find((c) => c.id === e.data.idCosto) ?? null)
      : null;
    const c = await this.calcular(e.data.idEmpleado, e.data.tipoHora, e.data.horas, previo);
    return {
      total: c.total,
      recargo: c.recargo,
      ...(this.puede(actor, tiene, 'ver_salario')
        ? { salario: c.salario, horasMes: c.horasMes, valorHora: c.valorHora }
        : {}),
    };
  }

  // ── Costos ─────────────────────────────────────────────────────────────────────────────

  /** integrosPosVariosFotoCostosFactura. */
  private fotoCostos(costos: CostoGuardado[]): Foto {
    const f: Foto = new Map();
    let total = Decimal.CERO;
    const nombres = new Map(TIPOS_HORA.map((t) => [t.codigo, t.nombre]));
    for (const c of costos) {
      total = total.sumar(d(c.total));
      const partes = [c.tipo || `#${c.idTipo}`, c.fecha];
      if ((c.descripcion ?? '') !== '') partes.push(c.descripcion!);
      if (c.tipoHora !== null && c.tipoHora !== '') {
        partes.push(
          `${num(c.cantidad)} h ${c.tipoHora === 'MANUAL' ? 'valor manual' : (nombres.get(c.tipoHora) ?? c.tipoHora)}`,
        );
      } else {
        partes.push(`${num(c.cantidad)} x ${dinero(c.valorUnitario)}`);
      }
      partes.push(`Total ${dinero(c.total)}`);
      if (c.empleado) partes.push(`Empleado: ${c.empleado}`);
      if ((c.centro ?? '') !== '') partes.push(`Centro de costos: ${c.centro}`);
      if (c.idLinea) {
        partes.push(
          `Línea: ${c.lineaRef || truncar((c.lineaDescripcion ?? '').replace(/<[^>]*>/g, '').trim(), 60)}`,
        );
      }
      f.set(`costo_${c.id}`, { etiqueta: `Costo #${c.id}`, valor: partes.join(' | ').trim() });
    }
    f.set('total_costos', {
      etiqueta: 'Total costos',
      valor: f.size > 0 ? dinero(total.toString()) : '',
    });
    return f;
  }

  private diferencias(antes: Foto, despues: Foto): Cambio[] {
    const cambios: Cambio[] = [];
    for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
      const a = antes.get(campo)?.valor ?? '';
      const b = despues.get(campo)?.valor ?? '';
      if (a === b) continue;
      const etiqueta = despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo;
      cambios.push({ campo, etiqueta, antes: a, despues: b });
    }
    return cambios;
  }

  /** Cambia los costos de la factura dentro de una transacción y audita (con su evento). */
  private async conCostos(
    actor: UsuarioAutenticado,
    idFactura: number,
    trabajo: (
      tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
      costos: CostoGuardado[],
    ) => Promise<void>,
  ): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.constantes.valores([
      'MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY',
      'MAIN_MODULE_AGENDA',
    ]);
    const conEvento =
      !['', '0'].includes(agenda.get('MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY') ?? '') &&
      !['', '0'].includes(agenda.get('MAIN_MODULE_AGENDA') ?? '');
    await this.transacciones.ejecutarConBloqueo(`erp_costos_factura_${idFactura}`, async (tx) => {
      const factura = await this.repositorio.factura(tx, idFactura);
      if (!factura) throw new NotFoundException({ error: 'Factura no encontrada.' });
      if (factura.tipo === 2) {
        throw new BadRequestException({
          error: 'Los costos se vinculan a la factura original, no a la nota crédito.',
        });
      }
      const antes = await this.repositorio.costos(idFactura, tx);
      await trabajo(tx, antes);
      const cambios = this.diferencias(
        this.fotoCostos(antes),
        this.fotoCostos(await this.repositorio.costos(idFactura, tx)),
      );
      if (cambios.length === 0) return;
      let idEvento: number | null = null;
      if (conEvento) {
        const pestana = 'Costos y Utilidad';
        const detalle = [
          `Factura ${factura.ref}${factura.refCliente ? ` - ${factura.refCliente}` : ''}`,
          `Pestaña: ${pestana}`,
          ...cambios.map(
            (c) =>
              `${c.etiqueta}: ${truncar(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${truncar(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
          ),
        ];
        idEvento = await this.repositorio.registrarEvento(tx, {
          titulo: truncar(`Factura ${factura.ref} modificada (${pestana})`, 250),
          nota: detalle.join('\n'),
          idFactura,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
      await this.repositorio.registrarAuditoria(tx, {
        modulo: 'costos_factura',
        elementtype: 'invoice',
        card: '/custom/integros/facture/costos.php',
        idElemento: idFactura,
        idEvento,
        idUsuario: actor.id,
        ahora,
        cambios,
      });
    });
  }

  async guardar(
    actor: UsuarioAutenticado,
    idFactura: number,
    idCosto: number | null,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<{ id: number }> {
    this.exigir(actor, tiene, 'write', 'Sin permiso para registrar costos de facturas.');
    const e = esquemaCosto.safeParse(entrada ?? {});
    if (!e.success) {
      throw new BadRequestException({ error: e.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const x = e.data;
    const ahora = formatearFechaHora(this.reloj.ahora());
    let id = idCosto ?? 0;
    await this.conCostos(actor, idFactura, async (tx, costos) => {
      const actual = idCosto ? costos.find((c) => c.id === idCosto) : null;
      if (idCosto && !actual) throw new NotFoundException({ error: 'Costo no encontrado.' });
      const tipo = (await this.repositorio.tipos(actor.entity, tx)).find((t) => t.id === x.idTipo);
      if (!tipo) throw new BadRequestException({ error: 'Seleccione un tipo de costo válido.' });
      // Un tipo inactivo solo se acepta si el costo que se edita ya lo tenía.
      if (!tipo.activo && actual?.idTipo !== tipo.id) {
        throw new BadRequestException({ error: 'El tipo de costo seleccionado está inactivo.' });
      }
      let tipoHora: string | null = null;
      let calculo: Awaited<ReturnType<CostosFacturaWebService['calcular']>> | null = null;
      let idEmpleado = x.idEmpleado;
      const cantidad = d(x.cantidad);
      let valorUnitario = d(x.valorUnitario);
      let total: Decimal;
      if (tipo.porHoras) {
        tipoHora = x.tipoHora && idEmpleado ? x.tipoHora : 'MANUAL';
        if (d('0').mayorQue(cantidad)) {
          throw new BadRequestException({ error: 'Las horas no pueden ser negativas.' });
        }
        if (tipoHora === 'MANUAL') {
          const vt = d(x.valorTotal);
          if (!vt.mayorQue(Decimal.CERO)) {
            throw new BadRequestException({ error: 'Escribe el valor total del costo.' });
          }
          valorUnitario = Decimal.CERO;
          total = vt.redondear(2);
        } else {
          if (!cantidad.mayorQue(Decimal.CERO)) {
            throw new BadRequestException({ error: 'Escribe las horas trabajadas.' });
          }
          calculo = await this.calcular(idEmpleado!, tipoHora, cantidad.toString(), actual ?? null);
          valorUnitario = d(calculo.valorHora);
          total = d(calculo.total);
        }
      } else {
        if (!cantidad.mayorQue(Decimal.CERO)) {
          throw new BadRequestException({ error: 'La cantidad debe ser mayor a cero.' });
        }
        if (d('0').mayorQue(valorUnitario)) {
          throw new BadRequestException({ error: 'El valor no puede ser negativo.' });
        }
        idEmpleado = null;
        total = cantidad.multiplicar(valorUnitario).redondear(2);
      }
      if (x.idLinea && !(await this.repositorio.lineaDeFactura(tx, x.idLinea, idFactura))) {
        throw new BadRequestException({
          error: 'La línea seleccionada no pertenece a esta factura.',
        });
      }
      const descripcion = (x.descripcion ?? '').trim();
      const datos: DatosCosto = {
        idTipo: tipo.id,
        idLinea: x.idLinea,
        idEmpleado,
        tipoHora,
        recargo: calculo?.recargo ?? null,
        salarioBase: calculo?.salario ?? null,
        horasMes: calculo?.horasMes ?? null,
        idCentro: x.idCentro,
        fecha: x.fecha,
        descripcion: descripcion !== '' ? truncar(descripcion, 255) : null,
        cantidad: cantidad.toString(),
        valorUnitario: valorUnitario.toString(),
        total: total.toString(),
      };
      const origen = tipo.porHoras ? 'horas' : 'manual';
      if (actual) {
        // Los costos importados de otro documento conservan su origen.
        await this.repositorio.actualizar(tx, {
          id: actual.id,
          origen: ['manual', 'horas'].includes(actual.origen) ? origen : null,
          idUsuario: actor.id,
          datos,
        });
      } else {
        id = await this.repositorio.insertar(tx, {
          idFactura,
          origen,
          ahora,
          idUsuario: actor.id,
          datos,
        });
      }
    });
    return { id };
  }

  async eliminar(
    actor: UsuarioAutenticado,
    idFactura: number,
    idCosto: number,
    tiene: TienePermisoFactura,
  ): Promise<void> {
    this.exigir(actor, tiene, 'write', 'Sin permiso para eliminar costos de facturas.');
    await this.conCostos(actor, idFactura, async (tx) => {
      if ((await this.repositorio.eliminar(tx, idCosto, idFactura)) < 1) {
        throw new NotFoundException({ error: 'Costo no encontrado.' });
      }
    });
  }

  // ── Tipos de costo ─────────────────────────────────────────────────────────────────────

  async tipos(actor: UsuarioAutenticado, tiene: TienePermisoFactura) {
    const permisos = {
      crear: this.puede(actor, tiene, 'tipos_crear'),
      editar: this.puede(actor, tiene, 'tipos_editar'),
      estado: this.puede(actor, tiene, 'tipos_estado'),
      eliminar: this.puede(actor, tiene, 'tipos_eliminar'),
    };
    if (!Object.values(permisos).some(Boolean)) {
      throw new ForbiddenException({ error: 'Sin permiso para configurar tipos de costo.' });
    }
    return { tipos: await this.repositorio.tipos(actor.entity), permisos };
  }

  /** integrosPosVariosFotoTiposCosto. */
  private fotoTipos(tipos: TipoCosto[]): Foto {
    const f: Foto = new Map();
    for (const t of [...tipos].sort((a, b) => a.id - b.id)) {
      const k = `tipo_${t.id}`;
      f.set(`${k}_label`, { etiqueta: `Tipo #${t.id}: Nombre`, valor: t.nombre.trim() });
      f.set(`${k}_horas`, {
        etiqueta: `${t.nombre}: Se registra por horas`,
        valor: t.porHoras ? 'Sí' : 'No',
      });
      f.set(`${k}_orden`, { etiqueta: `${t.nombre}: Orden`, valor: String(t.posicion) });
      f.set(`${k}_activo`, { etiqueta: `${t.nombre}: Activo`, valor: t.activo ? 'Sí' : 'No' });
    }
    return f;
  }

  private async conTipos(
    actor: UsuarioAutenticado,
    trabajo: (
      tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
      tipos: TipoCosto[],
    ) => Promise<number>,
  ): Promise<{ id: number }> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo('erp_tipos_costo', async (tx) => {
      const antes = await this.repositorio.tipos(actor.entity, tx);
      const id = await trabajo(tx, antes);
      const cambios = this.diferencias(
        this.fotoTipos(antes),
        this.fotoTipos(await this.repositorio.tipos(actor.entity, tx)),
      );
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          modulo: 'costos_tipos',
          elementtype: 'costos_tipos',
          card: '/custom/integros/facture/costos.php#tipos',
          idElemento: actor.entity,
          idEvento: null,
          idUsuario: actor.id,
          ahora,
          cambios,
        });
      }
      return { id };
    });
  }

  private datosTipo(entrada: unknown) {
    const r = z
      .object({
        nombre: z
          .string()
          .trim()
          .min(1, 'El nombre es obligatorio.')
          .max(128, 'El nombre no puede superar 128 caracteres.'),
        porHoras: z.boolean().default(false),
        posicion: z.number().int().min(-99999).max(99999).default(0),
      })
      .safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    return r.data;
  }

  crearTipo(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoFactura) {
    this.exigir(actor, tiene, 'tipos_crear', 'Sin permiso para crear tipos de costo.');
    const t = this.datosTipo(entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.conTipos(actor, async (tx) => {
      if (await this.repositorio.nombreRepetido(tx, actor.entity, t.nombre, 0)) {
        throw new ConflictException({ error: 'Ya existe un tipo con ese nombre.' });
      }
      // Código interno único derivado del nombre (sin tildes, mayúsculas, guion bajo).
      let base = t.nombre
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toUpperCase();
      base = (base !== '' ? base : 'TIPO').slice(0, 25);
      let codigo = base;
      for (
        let i = 2;
        i < 100 && (await this.repositorio.codigoUsado(tx, actor.entity, codigo));
        i++
      ) {
        codigo = `${base}_${i}`;
      }
      return this.repositorio.crearTipo(tx, {
        entity: actor.entity,
        codigo,
        nombre: t.nombre,
        porHoras: t.porHoras,
        posicion: t.posicion,
        ahora,
        idUsuario: actor.id,
      });
    });
  }

  editarTipo(actor: UsuarioAutenticado, id: number, entrada: unknown, tiene: TienePermisoFactura) {
    this.exigir(actor, tiene, 'tipos_editar', 'Sin permiso para editar tipos de costo.');
    const t = this.datosTipo(entrada);
    return this.conTipos(actor, async (tx, tipos) => {
      const actual = tipos.find((x) => x.id === id);
      if (!actual) throw new NotFoundException({ error: 'Tipo no encontrado.' });
      if (await this.repositorio.nombreRepetido(tx, actor.entity, t.nombre, id)) {
        throw new ConflictException({ error: 'Ya existe un tipo con ese nombre.' });
      }
      // En un tipo ya usado no se cambia "por horas": cantidad y valor significan otra cosa.
      if (actual.usos > 0 && actual.porHoras !== t.porHoras) {
        throw new ConflictException({
          error: `Este tipo ya se usó en ${actual.usos} costo(s): no se puede cambiar "Se registra por horas".`,
        });
      }
      await this.repositorio.editarTipo(tx, { id, entity: actor.entity, ...t });
      return id;
    });
  }

  estadoTipo(actor: UsuarioAutenticado, id: number, activo: boolean, tiene: TienePermisoFactura) {
    this.exigir(
      actor,
      tiene,
      'tipos_estado',
      'Sin permiso para activar/desactivar tipos de costo.',
    );
    return this.conTipos(actor, async (tx, tipos) => {
      if (!tipos.some((x) => x.id === id))
        throw new NotFoundException({ error: 'Tipo no encontrado.' });
      await this.repositorio.estadoTipo(tx, id, actor.entity, activo);
      return id;
    });
  }

  eliminarTipo(actor: UsuarioAutenticado, id: number, tiene: TienePermisoFactura) {
    this.exigir(actor, tiene, 'tipos_eliminar', 'Sin permiso para eliminar tipos de costo.');
    return this.conTipos(actor, async (tx, tipos) => {
      const actual = tipos.find((x) => x.id === id);
      if (!actual) throw new NotFoundException({ error: 'Tipo no encontrado.' });
      if (actual.usos > 0) {
        throw new ConflictException({
          error: `Este tipo ya se usó en ${actual.usos} costo(s): desactívalo en vez de eliminarlo.`,
        });
      }
      await this.repositorio.eliminarTipo(tx, id, actor.entity);
      return id;
    });
  }
}
