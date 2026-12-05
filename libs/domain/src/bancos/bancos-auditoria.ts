import type { CuentaGuardada } from './bancos-edicion.repositorio.js';

/** Foto de la ficha: campo → { etiqueta, valor } en el orden de integrosBancoTabsFoto. */
export type FotoCuenta = Map<string, { etiqueta: string; valor: string }>;

export interface CambioCuenta {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

const TIPOS: Record<string, string> = {
  '0': 'Cuenta de ahorros',
  '1': 'Cuenta corriente / tarjeta',
  '2': 'Caja / efectivo',
};
const ESTADOS: Record<string, string> = { '0': 'Abierta', '1': 'Cerrada', '-1': 'Deshabilitada' };
const USOS: Record<string, string> = { '1': 'Ingreso', '2': 'Egreso', '3': 'Ambos' };
/** Opciones del campo adicional "Medio de pago DIAN" (llx_extrafields, bank_account). */
export const MEDIOS_PAGO_DIAN: Record<string, string> = {
  '-1': '-1 - Calculable',
  '0': '0 - Otros',
  '1': '1 - Instrumento no definido',
  '10': '10 - Efectivo',
  '20': '20 - Cheque',
  '42': '42 - Consignación bancaria',
  '45': '45 - Transferencia crédito bancario',
  '46': '46 - Transferencia débito interbancario',
  '47': '47 - Transferencia débito bancaria',
  '48': '48 - Tarjeta crédito',
  '49': '49 - Tarjeta débito',
  '71': '71 - Bonos',
  '72': '72 - Vales',
  ZZZ: 'ZZZ - Acuerdo mutuo (otro)',
};

/** integrosAuditoriaDinero (price con es_CO): 1.500.000,00 ('' si no hay). */
export function dineroAuditoria(v: string | null): string {
  if (v === null || v === '') return '';
  const x = Number(v);
  if (!Number.isFinite(x)) return v;
  const [e = '0', d = ''] = Math.abs(x).toFixed(8).split('.');
  const dec = d.replace(/0+$/, '').padEnd(2, '0');
  return `${x < 0 ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

/** dol_string_nohtmltag aproximado: sin etiquetas y con los espacios recortados. */
const sinHtml = (v: string | null) =>
  (v ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();

/** integrosBancoTabsFoto: la foto de la ficha de la cuenta (null = no existe). */
export function fotoCuenta(d: { fila: CuentaGuardada; categorias: string[] } | null): FotoCuenta {
  const f: FotoCuenta = new Map();
  if (!d) return f;
  const b = d.fila;
  const poner = (campo: string, etiqueta: string, valor: string | null | undefined) =>
    f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
  const siNo = (v: string | null) => (Number(v ?? 0) ? 'Sí' : 'No');
  poner('ref', 'Referencia', b.ref);
  poner('label', 'Etiqueta', b.label);
  poner('courant', 'Tipo de cuenta bancaria', TIPOS[b.courant ?? ''] ?? b.courant);
  poner('currency_code', 'Moneda', b.currency_code);
  poner('clos', 'Estado', ESTADOS[b.clos ?? ''] ?? b.clos);
  poner('fk_pays', 'País de la cuenta', Number(b.fk_pays ?? 0) > 0 ? b.pais : '');
  poner('state_id', 'Departamento', Number(b.state_id ?? 0) > 0 ? b.departamento : '');
  poner('url', 'Sitio web', b.url);
  poner('comment', 'Comentario', sinHtml(b.comment));
  poner('rappro', 'Conciliable', siNo(b.rappro));
  poner('min_allowed', 'Saldo mínimo permitido', dineroAuditoria(b.min_allowed));
  poner('min_desired', 'Saldo mínimo deseado', dineroAuditoria(b.min_desired));
  poner(
    'account_number',
    'Cuenta contable',
    b.account_number ? `${b.account_number} ${b.nombre_cuenta ?? ''}`.trim() : '',
  );
  poner(
    'fk_accountancy_journal',
    'Diario contable',
    Number(b.fk_accountancy_journal ?? 0) > 0 ? b.diario : '',
  );
  poner('bank', 'Banco', b.bank);
  poner('code_banque', 'Código del banco', b.code_banque);
  poner('code_guichet', 'Código de sucursal', b.code_guichet);
  poner('number', 'Número de cuenta', b.number);
  poner('cle_rib', 'Clave RIB', b.cle_rib);
  poner('bic', 'BIC / SWIFT', b.bic);
  poner('iban_prefix', 'IBAN', b.iban_prefix);
  poner('pti_in_ctti', 'PTI en CTTI', siNo(b.pti_in_ctti));
  poner('domiciliation', 'Dirección del banco', b.domiciliation);
  poner('proprio', 'Titular', b.proprio);
  poner('owner_address', 'Dirección del titular', b.owner_address);
  poner('owner_zip', 'Código postal del titular', b.owner_zip);
  poner('owner_town', 'Ciudad del titular', b.owner_town);
  poner(
    'owner_country_id',
    'País del titular',
    Number(b.owner_country_id ?? 0) > 0 ? b.pais_titular : '',
  );
  poner('ics', 'ICS (débitos directos)', b.ics);
  poner('ics_transfer', 'ICS (transferencias)', b.ics_transfer);
  // Campos adicionales (integrosAuditoriaFotoExtras, en el orden de llx_extrafields.pos).
  poner(
    'options_tipo_cuenta',
    'Tipo de cuenta',
    b.tipo_cuenta ? (USOS[b.tipo_cuenta] ?? b.tipo_cuenta) : '',
  );
  poner(
    'options_medio_pago_dian',
    'Medio de pago DIAN',
    b.medio_pago_dian ? (MEDIOS_PAGO_DIAN[b.medio_pago_dian] ?? b.medio_pago_dian) : '',
  );
  poner(
    'options_tercero_banco',
    'Tercero del banco (notas de conciliación)',
    b.tercero_banco ? (b.tercero_nombre ?? b.tercero_banco) : '',
  );
  const cats = [...d.categorias].sort((x, y) =>
    x.localeCompare(y, 'es', { numeric: true, sensitivity: 'base' }),
  );
  poner('categorias', 'Etiquetas / categorías', cats.join(', '));
  return f;
}

/** integrosAuditoriaDiff: los campos con valor distinto, en el orden de la foto. */
export function diferenciasCuenta(antes: FotoCuenta, despues: FotoCuenta): CambioCuenta[] {
  const cambios: CambioCuenta[] = [];
  for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
    const a = antes.get(campo)?.valor ?? '';
    const d = despues.get(campo)?.valor ?? '';
    if (a === d) continue;
    cambios.push({
      campo,
      etiqueta: despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo,
      antes: a,
      despues: d,
    });
  }
  return cambios;
}
