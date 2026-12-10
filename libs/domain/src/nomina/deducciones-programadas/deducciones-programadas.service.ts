import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal } from '@erp/shared';
import { tipoNomina } from '../comun/calendario.js';
import { DeduccionesProgramadasRepositorio } from './deducciones-programadas.repositorio.js';

export interface CuotaProgramada {
  id: number;
  desde: string;
  hasta: string;
  valor: string;
  /** aplicada (nómina validada), en_borrador o pendiente, según la nómina que cruza su período. */
  estado: 'aplicada' | 'en_borrador' | 'pendiente';
}

export interface EstadoDeduccion {
  id: number;
  activa: boolean;
  /** Descontado en nóminas validadas. */
  aplicado: Decimal;
  /** Incluido en nóminas aún en borrador. */
  programado: Decimal;
  cuotas: CuotaProgramada[];
  /** Suma de las cuotas que ninguna nómina validada ha descontado. */
  porDescontar: Decimal;
}

const dos = (x: number) => String(x).padStart(2, '0');
const fecha = (d: Date) =>
  `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}`;
const ultimoDia = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/**
 * `cantidad` períodos de nómina [inicio, fin] desde el que contiene `desde` (YYYY-MM-DD), según
 * TIPO_NOMINA: 1 semanal (de lunes a domingo), 2 quincenal (1–15 y 16–fin de mes) o 3 mensual.
 */
export function periodosDeNomina(
  tipo: number,
  desde: string,
  cantidad: number,
): Array<{ inicio: string; fin: string }> {
  const [a, m, d] = desde.split('-').map(Number) as [number, number, number];
  const out: Array<{ inicio: string; fin: string }> = [];
  if (tipo === 1) {
    const base = new Date(Date.UTC(a, m - 1, d));
    base.setUTCDate(base.getUTCDate() - ((base.getUTCDay() + 6) % 7));
    for (let i = 0; i < cantidad; i++) {
      const ini = new Date(base);
      ini.setUTCDate(base.getUTCDate() + 7 * i);
      const fin = new Date(ini);
      fin.setUTCDate(ini.getUTCDate() + 6);
      out.push({ inicio: fecha(ini), fin: fecha(fin) });
    }
    return out;
  }
  let anio = a;
  let mes = m;
  const avanzar = () => {
    mes++;
    if (mes > 12) {
      mes = 1;
      anio++;
    }
  };
  if (tipo === 2) {
    let primera = d <= 15;
    for (let i = 0; i < cantidad; i++) {
      const b = `${anio}-${dos(mes)}`;
      out.push(
        primera
          ? { inicio: `${b}-01`, fin: `${b}-15` }
          : { inicio: `${b}-16`, fin: `${b}-${dos(ultimoDia(anio, mes))}` },
      );
      if (!primera) avanzar();
      primera = !primera;
    }
    return out;
  }
  for (let i = 0; i < cantidad; i++) {
    const b = `${anio}-${dos(mes)}`;
    out.push({ inicio: `${b}-01`, fin: `${b}-${dos(ultimoDia(anio, mes))}` });
    avanzar();
  }
  return out;
}

/**
 * Deducciones de nómina que otro proceso programa en cuotas (p. ej. el cobro del saldo de un
 * viático): crearlas o reutilizarlas, programar sus cuotas por período, quitar las que faltan y
 * anularlas, siempre dentro de la transacción de quien las usa. La nómina las descuenta al
 * liquidar como cualquier deducción recurrente del empleado.
 */
@Injectable()
export class DeduccionesProgramadasService {
  constructor(
    private readonly repo: DeduccionesProgramadasRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /** Tipo de nómina configurado (mensual si no lo está, como la liquidación). */
  async tipoNomina(): Promise<number> {
    return tipoNomina((await this.constantes.valores(['TIPO_NOMINA'])).get('TIPO_NOMINA'));
  }

  /** Estado de la deducción (bloqueada); null si no existe. */
  async estado(tx: LegacyEjecutor, id: number): Promise<EstadoDeduccion | null> {
    const d = await this.repo.deduccion(tx, id);
    if (!d) return null;
    let aplicado = Decimal.CERO;
    let programado = Decimal.CERO;
    for (const x of d.nominas) {
      if (x.validada) aplicado = aplicado.sumar(Decimal.desdeTexto(x.valor));
      else programado = programado.sumar(Decimal.desdeTexto(x.valor));
    }
    let porDescontar = Decimal.CERO;
    const cuotas = d.cuotas.map((q): CuotaProgramada => {
      let estado: CuotaProgramada['estado'] = 'pendiente';
      for (const x of d.nominas) {
        if (x.inicio && x.fin && x.inicio <= q.hasta && x.fin >= q.desde) {
          estado = x.validada ? 'aplicada' : 'en_borrador';
          if (x.validada) break;
        }
      }
      if (estado !== 'aplicada') porDescontar = porDescontar.sumar(Decimal.desdeTexto(q.valor));
      return { ...q, estado };
    });
    return { id, activa: d.activa, aplicado, programado, cuotas, porDescontar };
  }

  /**
   * Programa `total` en cuotas, una por período (la última se lleva lo que no divide exacto): crea
   * la deducción o reutiliza `idExistente` para no perder lo ya descontado. Devuelve su id.
   */
  async programar(
    tx: LegacyEjecutor,
    p: {
      idExistente: number | null;
      etiqueta: string;
      cuenta: string;
      idUsuario: number;
      total: Decimal;
      periodos: Array<{ inicio: string; fin: string }>;
      ahora: string;
    },
  ): Promise<number> {
    const k = p.periodos.length;
    // floor(total / cuotas) en pesos, como el PHP.
    const centavos = BigInt(
      p.total.redondear(2).multiplicar(Decimal.desdeTexto('100')).redondear(0).toString(),
    );
    const cuota = Decimal.desdeTexto((centavos / (100n * BigInt(k))).toString());
    let id = p.idExistente;
    if (id !== null) {
      await this.repo.reactivar(tx, id, { etiqueta: p.etiqueta, valor: cuota.toString() });
    } else {
      id = await this.repo.crear(tx, {
        etiqueta: p.etiqueta,
        valor: cuota.toString(),
        cuenta: p.cuenta,
      });
    }
    for (const [i, per] of p.periodos.entries()) {
      const valor =
        i === k - 1 ? p.total.restar(cuota.multiplicar(Decimal.desdeTexto(String(k - 1)))) : cuota;
      await this.repo.cuota(tx, {
        idDeduccion: id,
        idUsuario: p.idUsuario,
        desde: per.inicio,
        hasta: per.fin,
        valor: valor.redondear(2).toString(),
        ahora: p.ahora,
      });
    }
    return id;
  }

  /** Quita de nómina las cuotas que ninguna nómina validada descontó; devuelve cuántas. */
  async quitarPendientes(tx: LegacyEjecutor, e: EstadoDeduccion): Promise<number> {
    const ids = e.cuotas.filter((q) => q.estado !== 'aplicada').map((q) => q.id);
    await this.repo.quitarCuotas(tx, ids);
    return ids.length;
  }

  /** Quita todas las cuotas y desactiva la deducción. */
  async anular(tx: LegacyEjecutor, id: number): Promise<void> {
    await this.repo.anular(tx, id);
  }
}
