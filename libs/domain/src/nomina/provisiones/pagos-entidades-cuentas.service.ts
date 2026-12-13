import { type LegacyEjecutor } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal } from '@erp/shared';
import { HttpException, Injectable } from '@nestjs/common';
import { entero, texto } from '../comun/valores.js';
import { ENTIDAD, inicioDeMes, mesLabel, UMBRAL } from './pagos-entidades-peticion.reglas.js';
import {
  CONCEPTOS_PAGO,
  CONSTANTE_MARGEN,
  CONSTANTES_CUENTA,
  type CuentaConcepto,
  type EntidadMes,
  margenAjuste,
  saldoPendiente,
} from './pagos-entidades.js';
import { PagosEntidadesRepositorio } from './pagos-entidades.repositorio.js';
import { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { ProvisionesService } from './provisiones.service.js';
import { TABLAS_PROVISIONES } from './provisiones.sql.js';
import { MesPendiente } from './provisiones.tipos.js';

/**
 * Lo que comparten pagar, cerrar la diferencia y la propuesta PILA: margen y cuentas de los
 * ajustes, la entidad y sus meses pendientes, lo ya pagado y las cuentas usadas.
 */
@Injectable()
export class PagosEntidadesCuentasService {
  constructor(
    private readonly provisiones: ProvisionesService,
    private readonly repo: ProvisionesRepositorio,
    private readonly pagos: PagosEntidadesRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  async disponible(): Promise<boolean> {
    return (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
  }

  /** Margen del ajuste al peso (constante o $1.000). */
  async margen(): Promise<Decimal> {
    return margenAjuste((await this.constantes.valores([CONSTANTE_MARGEN])).get(CONSTANTE_MARGEN));
  }

  /**
   * Cuenta de cada concepto de ajuste (cuentaConcepto): la elegida en la pantalla o, si no, la
   * última usada (su constante); '' si no hay o no existe activa en el plan de cuentas.
   */
  async cuentasConceptos(
    elegidas: Readonly<Record<string, string>>,
    conceptos: readonly string[] = Object.keys(CONSTANTES_CUENTA),
  ): Promise<Record<string, CuentaConcepto & { nombre: string | null }>> {
    const v = await this.constantes.valores(Object.values(CONSTANTES_CUENTA));
    const out: Record<string, CuentaConcepto & { nombre: string | null }> = {};
    for (const c of conceptos) {
      const elegida = (elegidas[c] ?? '').trim();
      const cta = elegida !== '' ? elegida : (v.get(CONSTANTES_CUENTA[c] ?? '') ?? '').trim();
      const nombre = cta !== '' ? await this.pagos.nombreCuenta(cta) : null;
      const label = (CONCEPTOS_PAGO[c] ?? c).toLowerCase();
      out[c] = {
        cuenta: nombre !== null ? cta : '',
        nombre,
        msgFalta:
          cta !== ''
            ? `La cuenta ${cta} (${label}) no existe o está inactiva en el plan de cuentas. Elige otra.`
            : `Elige la cuenta contable de ${label}.`,
      };
    }
    return out;
  }

  /** Margen y cuentas de los ajustes, para la pantalla (configAjustes). */
  async configAjustes(): Promise<Record<string, unknown>> {
    const cuentas = await this.cuentasConceptos({});
    return {
      margen: (await this.margen()).toString(),
      ajustes: (await this.pagos.conAjustes()) ? 1 : 0,
      cuentas: Object.fromEntries(
        Object.entries(cuentas).map(([c, x]) => [
          c,
          {
            label: CONCEPTOS_PAGO[c],
            cuenta: x.cuenta,
            nombre: x.cuenta !== '' ? x.nombre : '',
            texto: x.cuenta !== '' ? `${x.cuenta} - ${x.nombre ?? ''}` : '',
            ok: x.cuenta !== '' ? 1 : 0,
          },
        ]),
      ),
    };
  }

  /** Cuentas del plan de cuentas para los selectores (buscarCuentas). */
  async buscarCuentas(
    filtro: unknown,
  ): Promise<Array<{ codigo: string; nombre: string; texto: string }>> {
    const f = typeof filtro === 'string' ? filtro.slice(0, 60) : '';
    return (await this.pagos.buscarCuentas(f)).map((o) => {
      const codigo = texto(o.codigo) ?? '';
      const nombre = texto(o.nombre) ?? '';
      return { codigo, nombre, texto: `${codigo} - ${nombre}` };
    });
  }

  /** La entidad en el mes (entidadesMes con fk_soc). */
  async entidad(anio: number, mes: number, idTercero: number): Promise<EntidadMes | null> {
    return (
      (await this.provisiones.entidadesDelMes(anio, mes)).find((e) => e.fk_soc === idTercero) ??
      null
    );
  }

  /**
   * Meses (distintos del indicado) en los que la entidad aún tiene saldo pendiente: destinos de una
   * corrección (mesesPendientesEntidad).
   */
  async mesesPendientesEntidad(
    idTercero: number,
    anioExcluir: number,
    mesExcluir: number,
  ): Promise<MesPendiente[]> {
    const out: MesPendiente[] = [];
    for (const [y, m] of await this.pagos.mesesConMovimiento(null)) {
      if (y === anioExcluir && m === mesExcluir) continue;
      const ent = await this.entidad(y, m, idTercero);
      if (!ent) continue;
      const pend = saldoPendiente(ent);
      if (pend.mayorQue(UMBRAL)) {
        out.push({
          anio: y,
          mes: m,
          clave: inicioDeMes(y, m).slice(0, 7),
          label: mesLabel(y, m),
          pendiente: pend.toString(),
        });
      }
    }
    return out;
  }

  /** Conceptos que se pueden elegir para un excedente mayor al margen (opcionesExcedente). */
  async opcionesExcedente(meses: readonly MesPendiente[]): Promise<Array<Record<string, unknown>>> {
    const cuentas = await this.cuentasConceptos({}, ['MORA', 'MAYOR_VALOR']);
    const out: Array<Record<string, unknown>> = ['MORA', 'MAYOR_VALOR'].map((c) => {
      const x = cuentas[c];
      return {
        id: c,
        label: CONCEPTOS_PAGO[c],
        disponible: 1,
        motivo: '',
        cuenta: x?.cuenta ?? '',
        cuenta_texto: x && x.cuenta !== '' ? `${x.cuenta} - ${x.nombre ?? ''}` : '',
      };
    });
    out.push({
      id: 'CORRECCION',
      label: CONCEPTOS_PAGO.CORRECCION,
      disponible: meses.length > 0 ? 1 : 0,
      motivo: meses.length > 0 ? '' : 'Esta entidad no tiene saldo pendiente en otros meses.',
    });
    return out;
  }

  /** Lo pagado de la entidad por mes, cuenta y centro de costo (para ver si otro entró). */
  async pagadoEntidad(ej: LegacyEjecutor, idTercero: number): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const f of await this.pagos.pagadoEntidad(ej, idTercero)) {
      const cc = f.fk_centro_costos === null ? 0 : entero(f.fk_centro_costos);
      out.set(
        `${entero(f.anio)}-${entero(f.mes)}|${texto(f.cuenta) ?? ''}|${cc}`,
        Decimal.desdeValorPhp(f.valor).redondear(2).toString(),
      );
    }
    return out;
  }

  static mismoPagado(a: Map<string, string>, b: Map<string, string>): boolean {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (b.get(k) !== v) return false;
    return true;
  }

  async exigirSinCambios(
    tx: LegacyEjecutor,
    antes: Map<string, string>,
    ent: EntidadMes,
  ): Promise<void> {
    if (
      !PagosEntidadesCuentasService.mismoPagado(antes, await this.pagadoEntidad(tx, ent.fk_soc))
    ) {
      throw new HttpException(
        { error: `Otro pago a ${ent.nombre} se registró mientras tanto: vuelve a cargar el mes.` },
        409,
      );
    }
  }

  /** Guarda como sugeridas (su constante) las cuentas de ajuste usadas (recordarCuentas). */
  async recordarCuentas(tx: LegacyEjecutor, usadas: Record<string, string>): Promise<void> {
    const actuales = await this.constantes.valores(Object.values(CONSTANTES_CUENTA));
    for (const [c, cta] of Object.entries(usadas)) {
      const nombre = CONSTANTES_CUENTA[c] ?? '';
      if (nombre !== '' && cta !== '' && cta !== (actuales.get(nombre) ?? '')) {
        await this.constantes.guardar(tx, nombre, cta, ENTIDAD);
      }
    }
  }
}
