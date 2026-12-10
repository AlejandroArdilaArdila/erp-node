/**
 * Cuenta bancaria a la que se le paga al empleado: UNA sola fuente, sus cuentas de "RRHH y Banco"
 * (llx_user_rib + llx_user_rib_extrafields). Regla (de mayor a menor prioridad):
 *
 *  1. La predeterminada (default_rib = 1). Si quedaron varias marcadas (Dolibarr lo permitía), la
 *     de mayor id, como la mostraba la pantalla de Dolibarr y el perfil de nómina.
 *  2. Sin predeterminada pero con una sola cuenta: esa.
 *  3. Sin cuentas (o con varias y ninguna predeterminada): los campos viejos de la configuración de
 *     nómina (llx_user_extrafields.account_number / account_type), para no romper datos
 *     existentes, marcada `sinCuentaRrhh` para que la web lo avise.
 *  4. Nada: origen 'ninguna', también `sinCuentaRrhh`.
 *
 * La cuenta de la EMPRESA desde la que se paga (llx_user_extrafields.fk_bank → llx_bank_account) es
 * otro dato y no sale de aquí.
 */

/** Tipo de cuenta para ACH, como lo guarda RRHH y Banco: S ahorros, D corriente. */
export type TipoCuentaAch = 'S' | 'D';

/** Una cuenta de RRHH y Banco del empleado. */
export interface CuentaRrhh {
  id: number;
  /** Nombre del banco escrito en la cuenta (llx_user_rib.bank). */
  banco: string | null;
  numero: string | null;
  predeterminada: boolean;
  /** Banco de pago ACH (llx_c_bancos_ach). */
  idBancoAch: number | null;
  nombreBancoAch: string | null;
  /** Código ACH: el del catálogo o, si no, el escrito en codigo_banco_pago. */
  codigoBanco: string | null;
  /** tipo_cuenta de los campos adicionales (null si la cuenta no los tiene: ahorros). */
  tipoCuenta: string | null;
}

/** Campos viejos de la configuración de nómina (llx_user_extrafields). */
export interface CuentaClasica {
  numero: string | null;
  tipo: string | null;
}

export type OrigenCuentaPago = 'predeterminada' | 'unica' | 'clasico' | 'ninguna';

export interface CuentaPagoEmpleado {
  origen: OrigenCuentaPago;
  /** No salió de RRHH y Banco (origen 'clasico' o 'ninguna'): la web lo avisa. */
  sinCuentaRrhh: boolean;
  /** Qué falta, en palabras para el usuario (null si la cuenta salió de RRHH y Banco). */
  aviso: string | null;
  /** Id de la cuenta en RRHH y Banco (llx_user_rib), null si no salió de ahí. */
  idCuenta: number | null;
  /** Entidad bancaria: el banco ACH o, si no tiene, el nombre escrito en la cuenta. */
  banco: string;
  idBancoAch: number | null;
  codigoBanco: string;
  /** S / D (null si no se sabe: cuenta clásica con un tipo que no es ahorro ni corriente). */
  tipoCuenta: TipoCuentaAch | null;
  /** El tipo con los textos del ERP clásico ("Cuenta de ahorro", "Cuenta corriente"…). */
  tipoCuentaTexto: string;
  numero: string;
}

const TEXTO_AHORRO = 'Cuenta de ahorro';
const TEXTO_CORRIENTE = 'Cuenta corriente';

/** Como api_perfil: lo que no sea D es ahorros. */
export const tipoAch = (tipo: string | null | undefined): TipoCuentaAch =>
  tipo === 'D' ? 'D' : 'S';

/** Tipo ACH → el texto que guarda y lee el ERP clásico en llx_user_extrafields.account_type. */
export const tipoCuentaClasico = (tipo: TipoCuentaAch): string =>
  tipo === 'D' ? TEXTO_CORRIENTE : TEXTO_AHORRO;

/** Texto clásico → tipo ACH (solo ahorro, nómina y exprés son ahorros; corriente es D). */
export function tipoAchDesdeClasico(texto: string | null | undefined): TipoCuentaAch | null {
  const t = (texto ?? '').trim().toLowerCase();
  if (t === 'cuenta corriente') return 'D';
  if (['cuenta de ahorro', 'cuenta de nómina', 'cuenta exprés'].includes(t)) return 'S';
  return null;
}

const limpio = (v: string | null | undefined) => (v ?? '').trim();

/** La cuenta de RRHH y Banco que manda (reglas 1 y 2), o null. */
export function elegirCuentaRrhh(
  cuentas: readonly CuentaRrhh[],
): { cuenta: CuentaRrhh; origen: 'predeterminada' | 'unica' } | null {
  let predeterminada: CuentaRrhh | null = null;
  for (const c of cuentas) {
    if (c.predeterminada && (!predeterminada || c.id > predeterminada.id)) predeterminada = c;
  }
  if (predeterminada) return { cuenta: predeterminada, origen: 'predeterminada' };
  const [unica] = cuentas;
  return cuentas.length === 1 && unica ? { cuenta: unica, origen: 'unica' } : null;
}

export function resolverCuentaPago(
  cuentas: readonly CuentaRrhh[],
  clasica: CuentaClasica | null,
): CuentaPagoEmpleado {
  const elegida = elegirCuentaRrhh(cuentas);
  if (elegida) {
    const c = elegida.cuenta;
    const tipo = tipoAch(c.tipoCuenta);
    return {
      origen: elegida.origen,
      sinCuentaRrhh: false,
      aviso: null,
      idCuenta: c.id,
      banco: limpio(c.nombreBancoAch) || limpio(c.banco),
      idBancoAch: c.idBancoAch,
      codigoBanco: limpio(c.codigoBanco),
      tipoCuenta: tipo,
      tipoCuentaTexto: tipoCuentaClasico(tipo),
      numero: limpio(c.numero),
    };
  }
  const varias = cuentas.length > 1;
  const numero = limpio(clasica?.numero);
  const tipoTexto = limpio(clasica?.tipo);
  const origen: OrigenCuentaPago = numero !== '' ? 'clasico' : 'ninguna';
  const aviso = varias
    ? 'Tiene varias cuentas en RRHH y Banco y ninguna es la predeterminada.'
    : origen === 'clasico'
      ? 'Sin cuenta en RRHH y Banco: se usa la de la configuración anterior.'
      : 'Sin cuenta bancaria: agréguela en RRHH y Banco.';
  return {
    origen,
    sinCuentaRrhh: true,
    aviso,
    idCuenta: null,
    banco: '',
    idBancoAch: null,
    codigoBanco: '',
    tipoCuenta: origen === 'clasico' ? tipoAchDesdeClasico(tipoTexto) : null,
    tipoCuentaTexto: origen === 'clasico' ? tipoTexto : '',
    numero,
  };
}

/**
 * Lo que se copia a llx_user_extrafields para que el ERP clásico (liquidador PHP) vea la misma
 * cuenta: solo si la cuenta salió de RRHH y Banco (si no, los campos viejos se dejan como están).
 * account_number es varchar(100).
 */
export function copiaParaClasico(c: CuentaPagoEmpleado): CuentaClasica | null {
  if (c.sinCuentaRrhh || c.tipoCuenta === null) return null;
  return {
    numero: c.numero === '' ? null : c.numero.slice(0, 100),
    tipo: tipoCuentaClasico(c.tipoCuenta),
  };
}
