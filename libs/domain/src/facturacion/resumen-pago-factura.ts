/**
 * Resumen del método de pago de una factura para el listado (integros ApiFactura::listFacturas:
 * metodosPagoVenta, pagosRealizados, medioPagoPrincipal y creditoInfo).
 */

/** PaymentType<código> de es_CO (langs/es_CO/bills.lang). */
const TIPOS_PAGO: Record<string, string> = {
  CB: 'Tarjeta de crédito',
  CHQ: 'Cheque',
  DC: 'Tarjeta de débito',
  FAC: 'Factor',
  LIQ: 'Efectivo',
  PP: 'PayPal',
  PRE: 'Orden de pago de domiciliación bancaria',
  TIP: 'TIP (Documentos contra pago)',
  TRA: 'Giro bancario',
  VAD: 'Pago en línea',
  VIR: 'Transferencia bancaria',
};

export interface CuentaBancaria {
  label: string;
  ref: string;
}

/** Pago registrado (paiement_facture + paiement + cuenta). */
export interface PagoRegistrado {
  valor: string;
  fecha: string | null;
  codigo: string | null;
  libelle: string | null;
  cuentaRef: string | null;
  cuentaLabel: string | null;
}

export interface ResumenPagoFactura {
  /** Cómo empezó la venta (p. ej. "CRÉDITO", "Efectivo, Nequi"). */
  principal: string | null;
  venta: Array<{ metodo: string; valor: string }>;
  pagos: Array<{ metodo: string; valor: string; fecha: string | null }>;
  /** Efectivo recibido y cambio entregado (si hubo cambio). */
  efectivo: { recibido: string; cambio: string } | null;
  /** Parte de la venta a crédito: solicitado, pagado y pendiente. */
  credito: { solicitado: string; pagado: string; pendiente: string } | null;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const txt = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Corrige integros: el pago sin cuenta bancaria mostraba la ref de la cuenta (p. ej. "LIQ") antes
 * que su nombre; aquí va el nombre y, si no hay, la ref.
 */
export function resumenPagoFactura(a: {
  metodoPagoJson: string | null;
  pagos: PagoRegistrado[];
  cuentas: Map<number, CuentaBancaria>;
  modoPagoCodigo: string | null;
  modoPagoLibelle: string | null;
  efectivo: unknown;
  regreso: unknown;
}): ResumenPagoFactura {
  let lista: unknown;
  try {
    lista = JSON.parse(a.metodoPagoJson ?? '[]');
  } catch {
    lista = [];
  }
  const venta: ResumenPagoFactura['venta'] = [];
  let creditoSolicitado = 0;
  let totalVenta = 0;
  if (Array.isArray(lista)) {
    for (const m of lista as Array<Record<string, unknown>>) {
      const cuenta = a.cuentas.get(num(m?.idMetodo));
      if (!cuenta) continue;
      const valor = num(m.valor);
      venta.push({ metodo: cuenta.label, valor: txt(valor) });
      totalVenta += valor;
      if (cuenta.ref.toUpperCase() === 'CREDITO') creditoSolicitado += valor;
    }
  }
  // Con un solo método declarado, un pago sin cuenta bancaria (común en el POS) es ese método.
  const unico = venta.length === 1 ? venta[0].metodo : null;
  const pagos = a.pagos.map((p) => ({
    metodo:
      p.cuentaLabel ||
      p.cuentaRef ||
      unico ||
      (p.codigo ? TIPOS_PAGO[p.codigo] : undefined) ||
      p.libelle ||
      'Otro',
    valor: txt(num(p.valor)),
    fecha: p.fecha,
  }));
  const modo = a.modoPagoCodigo ? (TIPOS_PAGO[a.modoPagoCodigo] ?? a.modoPagoLibelle) : null;
  const principal =
    venta.length > 0
      ? [...new Set(venta.map((v) => v.metodo))].join(', ')
      : modo || (pagos.length > 0 ? [...new Set(pagos.map((p) => p.metodo))].join(', ') : null);
  const pagado = pagos.reduce((t, p) => t + num(p.valor), 0);
  const cambio = num(a.regreso);
  const recibido = num(a.efectivo) > 0 ? num(a.efectivo) : totalVenta;
  return {
    principal,
    venta,
    pagos,
    efectivo: cambio > 0 ? { recibido: txt(recibido), cambio: txt(cambio) } : null,
    credito:
      creditoSolicitado > 0
        ? {
            solicitado: txt(creditoSolicitado),
            pagado: txt(pagado),
            pendiente: txt(Math.max(0, creditoSolicitado - pagado)),
          }
        : null,
  };
}
