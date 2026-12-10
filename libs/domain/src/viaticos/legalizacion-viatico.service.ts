import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  CANDADO_NOTAS,
  type LineaNota,
  NotasContablesService,
  NotasGeneradasService,
} from '@erp/domain/contabilidad';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  PAGO_ANULADO,
  PagosViaticoRepositorio,
  type ViaticoParaPago,
} from './pagos-viatico.repositorio.js';
import { truncarComoDolibarr } from './pagos-viatico.service.js';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import {
  permisoViatico,
  pesosViatico,
  type TienePermisoViatico,
  ViaticosService,
} from './viaticos.service.js';

const DESEMBOLSADO = 3;
const LEGALIZADO = 4;
const CUENTA_ANTICIPO = 'GASTOSVIATICOS_CUENTA_ANTICIPO';
const CUENTA_EXCESO = 'GASTOSVIATICOS_CUENTA_EXCESO';
const CUENTA_CXC = 'GASTOSVIATICOS_CUENTA_CXC';
/** Cuentas de anticipos de clientes y proveedores de Integros › Contabilidad. */
const ANTICIPOS_INTEGROS = [
  'INTEGROS_CUENTA_ANTICIPO_RECIBOCAJA',
  'INTEGROS_CUENTA_ANTICIPO_EGRESO',
];
/** Origen para el registro de periodos cerrados. */
const ORIGEN = 'gastosviaticos';
/** Estado de una nota contable anulada. */
const NOTA_ANULADA = 20;

/**
 * Los viáticos legalizados antes de la nota contable tienen su asiento a nombre del viático
 * (doc_type gastos_viaticos); revertirlos sigue en el ERP clásico.
 */
export const MSG_REVERTIR_SIN_NOTA =
  'Este viático se legalizó antes de la nota contable: revierte la legalización desde el ERP clásico.';

/**
 * Legalización del viático con una nota contable y su reversa (ViaticosContabilidad::legalizar y
 * revertirLegalizacion). La nota la crea, numera, contabiliza y anula el motor de notas generadas
 * de contabilidad dentro de la misma transacción que cierra o reabre el viático.
 *
 * Corrige gastosviaticos:
 *  - la fecha de la nota y del cierre era la UTC del servidor: ahora es la de Colombia;
 *  - la revisión iba fuera de la transacción: dos clics o un gasto nuevo a la vez podían legalizar
 *    dos veces o con otro total; ahora el viático se bloquea y se revisa dentro;
 *  - guardarNotaContable no revisaba que la cuenta de cada gasto existiera ni fuera de movimiento
 *    (lo hacía solo la revisión de la pantalla): ahora también al crear la nota;
 *  - el viático de otra entidad se podía legalizar o revertir.
 */
@Injectable()
export class LegalizacionViaticoService {
  constructor(
    private readonly repo: PagosViaticoRepositorio,
    private readonly viaticos: ViaticosRepositorio,
    private readonly ficha: ViaticosService,
    private readonly generadas: NotasGeneradasService,
    private readonly notas: NotasContablesService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoViatico, texto: string): void {
    if (!actor.admin && !tiene(permisoViatico('save_viatico'))) {
      throw new ForbiddenException({ error: `No tienes permiso para ${texto}.` });
    }
  }

  /** El viático de la entidad, bloqueado, y que el actor pueda trabajar con él. */
  private async viatico(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    id: number,
    cols: Set<string>,
    tx: LegacyTx,
  ): Promise<ViaticoParaPago> {
    const v = await this.repo.viatico(id, actor.entity, cols, tx);
    if (!v) throw new NotFoundException({ error: 'El viático no existe.' });
    if (
      !actor.admin &&
      !tiene(permisoViatico('ver_todos_viaticos')) &&
      v.idSolicitante !== actor.id
    ) {
      throw new ForbiddenException({ error: 'Solo puedes trabajar con tus propios viáticos.' });
    }
    return v;
  }

  /** Cuenta del plan de cuentas existente, activa y de movimiento, con su nombre. */
  private async cuentaPuc(
    codigo: string,
    donde: string,
  ): Promise<{ codigo: string; nombre: string }> {
    const c = codigo ? await this.viaticos.cuenta(codigo) : null;
    if (!c || !c.activa || c.hijas > 0) {
      throw new ConflictException({
        error: `${donde}: la cuenta ${codigo || '(vacía)'} no existe en el plan de cuentas, está inactiva o tiene subcuentas.`,
      });
    }
    return { codigo: c.codigo, nombre: c.nombre };
  }

  /**
   * Legaliza con UNA nota contable (débito a cada gasto, crédito a anticipos por lo girado y la
   * diferencia contra la cuenta por cobrar o por pagar del empleado), la valida y cierra el viático.
   * Todo o nada.
   */
  async legalizar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string; idNota: number; ref: string }> {
    this.exigir(actor, tiene, 'legalizar viáticos');
    const f = await this.ficha.ficha(actor, id, tiene);
    if (f.viatico.estado !== DESEMBOLSADO) {
      throw new ConflictException({
        error: 'No se puede legalizar: Solo se legaliza un viático desembolsado.',
      });
    }
    const errores = f.validaciones.filter((x) => x.nivel === 'error').map((x) => x.texto);
    if (errores.length > 0) {
      throw new ConflictException({ error: `No se puede legalizar: ${errores.join(' ')}` });
    }
    const cfg = await this.constantes.valores([
      CUENTA_ANTICIPO,
      CUENTA_CXC,
      CUENTA_EXCESO,
      ...ANTICIPOS_INTEGROS,
    ]);
    const cuentaCfg = (c: string) => (cfg.get(c) ?? '').trim();
    const anticiposIntegros = ANTICIPOS_INTEGROS.map((c) =>
      cuentaCfg(c).replaceAll('.', ''),
    ).filter((c) => c !== '' && c !== '-1');
    const numeracion = await this.generadas.numeracion('legalice el viático desde el ERP clásico');
    const empresa = await this.notas.empresa();
    const cols = await this.viaticos.columnas();

    return this.transacciones.ejecutarConBloqueos([CANDADO_NOTAS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      if (v.estado !== DESEMBOLSADO) {
        throw new ConflictException({
          error: 'No se puede legalizar: Solo se legaliza un viático desembolsado.',
        });
      }
      const igual = (a: string, b: string) =>
        Decimal.desdeTexto(a).toString() === Decimal.desdeTexto(b).toString();
      if (
        !igual(v.gastado, f.totales.gastado) ||
        !igual(v.montoAprobado, f.viatico.montoAprobado)
      ) {
        throw new ConflictException({
          error: `Los gastos de ${v.ref} cambiaron: vuelve a abrir el viático.`,
        });
      }
      const aprobado = Decimal.desdeTexto(v.montoAprobado);
      const gastado = Decimal.desdeTexto(v.gastado);
      const saldo = aprobado.restar(gastado);
      const emp = v.idSolicitante;
      const lineas: LineaNota[] = [];
      const linea = (
        c: { codigo: string; nombre: string },
        debito: Decimal,
        credito: Decimal,
        detalle: string,
        descripcion: string,
        tercero: { tipo: 2 | 3; id: number },
        base = '0',
        idCentroCostos: number | null = null,
      ) =>
        lineas.push({
          cuenta: c.codigo,
          nombreCuenta: c.nombre,
          tipoTercero: tercero.tipo,
          idTercero: tercero.id,
          tercero: null,
          idCentroCostos,
          centroCostos: null,
          base,
          detalle: truncarComoDolibarr(detalle, 250),
          descripcion: truncarComoDolibarr(descripcion, 250),
          debito: debito.toString(),
          credito: credito.toString(),
        });

      const gastos = await this.repo.gastosLegalizacion(tx, v.id);
      for (const [i, g] of gastos.entries()) {
        // Tercero del gasto: proveedor (tipo 2) o usuario (tipo 3 en las notas contables).
        linea(
          await this.cuentaPuc(g.cuenta, `Gasto ${i + 1}`),
          Decimal.desdeTexto(g.valor),
          Decimal.CERO,
          g.concepto,
          `${g.concepto} - viático ${v.ref}`,
          { tipo: g.tipoTercero === 2 ? 2 : 3, id: g.idTercero ?? emp },
          g.base,
          g.idCentroCostos,
        );
      }
      linea(
        await this.cuentaPuc(cuentaCfg(CUENTA_ANTICIPO), 'Anticipos de viáticos'),
        Decimal.CERO,
        aprobado,
        `Anticipo viático ${v.ref}`,
        `Legaliza el anticipo del viático ${v.ref} - ${v.solicitante}`,
        { tipo: 3, id: emp },
      );
      if (saldo.mayorQue(Decimal.CERO)) {
        linea(
          await this.cuentaPuc(cuentaCfg(CUENTA_CXC), 'Cuenta por cobrar al empleado'),
          saldo,
          Decimal.CERO,
          `Saldo por cobrar viático ${v.ref}`,
          `Saldo no gastado del viático ${v.ref} - ${v.solicitante}`,
          { tipo: 3, id: emp },
        );
      } else if (Decimal.CERO.mayorQue(saldo)) {
        linea(
          await this.cuentaPuc(cuentaCfg(CUENTA_EXCESO), 'Cuenta por pagar al empleado'),
          Decimal.CERO,
          Decimal.CERO.restar(saldo),
          `Exceso por pagar viático ${v.ref}`,
          `Gastos por encima de lo aprobado del viático ${v.ref} - ${v.solicitante}`,
          { tipo: 3, id: emp },
        );
      }
      // Corrige gastosviaticos: una línea en la cuenta de anticipos de clientes o proveedores de
      // Contabilidad hace que la validación de la nota exija un proveedor y cree o cruce anticipos;
      // el PHP fallaba con «elige el proveedor del anticipo». Aquí se avisa qué cuenta cambiar.
      for (const [i, l] of lineas.entries()) {
        if (anticiposIntegros.some((a) => l.cuenta.replaceAll('.', '').startsWith(a))) {
          const que = i < gastos.length ? `El gasto ${i + 1}` : 'La legalización';
          throw new ConflictException({
            error: `${que} usa la cuenta ${l.cuenta}, que es la de anticipos de clientes o proveedores de Contabilidad: la nota de legalización no puede usarla. Elige otra cuenta en la configuración de Gastos y viáticos (o en el gasto).`,
          });
        }
      }
      const deb = lineas.reduce((s, l) => s.sumar(Decimal.desdeTexto(l.debito)), Decimal.CERO);
      const cre = lineas.reduce((s, l) => s.sumar(Decimal.desdeTexto(l.credito)), Decimal.CERO);
      if (deb.toString() !== cre.toString()) {
        throw new ConflictException({
          error: `El asiento no cuadra (débitos ${pesosViatico(deb.toString())}, créditos ${pesosViatico(cre.toString())}).`,
        });
      }

      const ahora = formatearFechaHora(this.reloj.ahora());
      const nota = await this.generadas.crearValidada(tx, actor, {
        numeracion,
        fecha: ahora.slice(0, 10),
        observacion:
          `Legalización del viático ${v.ref}` +
          (v.descripcion ? ` - ${truncarComoDolibarr(v.descripcion, 180)}` : ''),
        lineas,
        // Sin máscara por tipo (la única que maneja la web) la nota queda sin tipo, como
        // tipoNotaLegalizacion del PHP.
        tipoNota: null,
        origen: ORIGEN,
        accion: 'legalizar el viático',
        empresa,
      });
      const ok = await this.repo.legalizar(tx, v.id, {
        idNota: nota.idNota,
        fechaCierre: ahora,
        gastado: gastado.toString(),
        extendido: Decimal.CERO.mayorQue(saldo) ? Decimal.CERO.restar(saldo).toString() : '0',
      });
      if (!ok) {
        throw new ConflictException({
          error: 'No se puede legalizar: Solo se legaliza un viático desembolsado.',
        });
      }
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: ahora,
        idUsuario: actor.id,
        accion: 'legaliza',
        detalle: `Legalizó ${pesosViatico(gastado.toString())} en gastos con la nota contable ${nota.ref}`,
        tipoDoc: 'nota',
        idDoc: nota.idNota,
      });
      const extra = saldo.mayorQue(Decimal.CERO)
        ? ` Quedan ${pesosViatico(saldo.toString())} por cobrar al empleado.`
        : Decimal.CERO.mayorQue(saldo)
          ? ` Quedan ${pesosViatico(Decimal.CERO.restar(saldo).toString())} por pagar al empleado.`
          : '';
      return {
        mensaje: `Viático ${v.ref} legalizado con la nota contable ${nota.ref}.${extra}`,
        idNota: nota.idNota,
        ref: nota.ref,
      };
    });
  }

  /**
   * Devuelve un viático legalizado a Desembolsado: anula la nota de legalización (su asiento se
   * borra o, con el periodo cerrado, se reversa). No si la diferencia ya se cobró o se pagó.
   */
  async revertir(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, 'revertir legalizaciones');
    const cols = await this.viaticos.columnas();
    return this.transacciones.ejecutarConBloqueos([CANDADO_NOTAS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const c = (e: string) => new ConflictException({ error: e });
      if (v.estado !== LEGALIZADO) throw c(`${v.ref} no está legalizado.`);
      const vigente = async (tipo: 0 | 1, idPago: number | null) => {
        if (idPago === null) return false;
        const p = await this.repo.pago(tipo, idPago, tx);
        return !!p && p.estado !== PAGO_ANULADO;
      };
      if (await vigente(1, v.idEgresoComplemento)) {
        throw c('El exceso ya se le pagó al empleado: anula primero ese egreso.');
      }
      if (await vigente(0, v.idReciboReintegro)) {
        throw c('El saldo ya tiene recibo de reintegro: anúlalo primero.');
      }
      if (v.idDeduccionNomina !== null && (await this.repo.cobroActivo(tx, v.idDeduccionNomina))) {
        throw c('El saldo se está cobrando por nómina: anula primero ese cobro.');
      }
      if (v.idNotaLegalizacion === null) throw c(MSG_REVERTIR_SIN_NOTA);
      const nota = await this.repo.nota(tx, v.idNotaLegalizacion);
      if (nota && nota.estado !== NOTA_ANULADA) {
        await this.notas.anularGenerada(tx, actor, v.idNotaLegalizacion, ORIGEN);
      }
      if (!(await this.repo.revertirLegalizacion(tx, v.id))) {
        throw c(`${v.ref} no está legalizado.`);
      }
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'revierte_legalizacion',
        detalle: `Revirtió la legalización: anuló la nota contable ${nota?.ref ?? ''}`,
        tipoDoc: 'nota',
        idDoc: v.idNotaLegalizacion,
      });
      return { mensaje: `Legalización revertida: ${v.ref} volvió a Desembolsado.` };
    });
  }
}
