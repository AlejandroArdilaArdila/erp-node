import { Decimal } from '@erp/shared';
import { dias360 } from '../prestaciones/dias.js';
import { CERO } from '../prestaciones/redondeo.js';
import {
  type ClaveHora,
  type Concepto,
  type DocumentoNe,
  type EntradaDocumento,
  type LiquidacionNe,
  type NominaNe,
  type PagosEgresoNe,
  type VacacionesEgresoNe,
} from './nomina-electronica.tipos.js';
import {
  suma,
  concepto,
  dosDecimales,
  positivo,
  cantidadTexto,
  incapacidades,
  licencias,
  comoTexto,
  CIEN,
  porcentajeFsp,
} from './nomina-electronica-conceptos.reglas.js';

/** Tipos de hora en el orden del esquema, con su porcentaje legal. */
export const HORAS_NE: ReadonlyArray<{ clave: ClaveHora; porcentaje: string; nombre: string }> = [
  { clave: 'HED', porcentaje: '25.00', nombre: 'Hora extra diurna' },
  { clave: 'HEN', porcentaje: '75.00', nombre: 'Hora extra nocturna' },
  { clave: 'HRN', porcentaje: '35.00', nombre: 'Recargo nocturno' },
  { clave: 'HEDDF', porcentaje: '100.00', nombre: 'Hora extra diurna dominical o festiva' },
  { clave: 'HRDDF', porcentaje: '75.00', nombre: 'Recargo diurno dominical o festivo' },
  { clave: 'HENDF', porcentaje: '150.00', nombre: 'Hora extra nocturna dominical o festiva' },
  { clave: 'HRNDF', porcentaje: '110.00', nombre: 'Recargo nocturno dominical o festivo' },
];

/** Contrato del ERP → tipo de contrato de la DIAN; null si no lleva nómina electrónica. */
export const TIPO_CONTRATO_DIAN: Readonly<Record<number, string>> = {
  103: '1',
  104: '2',
  105: '3',
  107: '4',
  108: '3',
};
/** Prestación de servicios y honorarios: no son relaciones laborales. */
export const CONTRATOS_SIN_NOMINA = [106, 109] as const;

export const SIN_PAGOS: PagosEgresoNe = {
  vacaciones: [],
  primaAnticipos: [],
  primas: [],
  cesantias: [],
  liquidacion: null,
};

/** Número provisional del documento de quien no tuvo nómina en el mes (como el PHP). */
export const CONSECUTIVO_SIN_NOMINA = 900000000;

/**
 * Documento del empleado en el mes con sus conceptos, totales y avisos: las nóminas validadas que
 * terminan en el mes y lo pagado por egreso en el mes (anticipos de vacaciones y de prima, prima y
 * cesantías del período y la liquidación de contrato).
 *
 * Corrige Dolibarr: la prima y las cesantías pagadas con egreso salían en el XML (si se marcaban a
 * mano) pero no sumaban al total devengado ni al neto; ahora entran solas, en el mes del egreso. Los
 * anticipos de quien no tuvo nómina en el mes se dejaban por fuera con un aviso; ahora llevan su
 * documento.
 */
export function armarDocumento(e: EntradaDocumento): DocumentoNe {
  const { empleado: emp, emisor } = e;
  const p = e.pagos ?? SIN_PAGOS;
  const liq = p.liquidacion;
  const nominas = [...e.nominas].sort(
    (a, b) => a.periodoInicio.localeCompare(b.periodoInicio) || a.id - b.id,
  );
  const avisos: string[] = [];
  const s = (f: (n: NominaNe) => Decimal) => suma(nominas.map(f));
  const mm = String(e.mes).padStart(2, '0');
  const inicioMes = `${e.anio}-${mm}-01`;
  const finMes = `${e.anio}-${mm}-${String(new Date(Date.UTC(e.anio, e.mes, 0)).getUTCDate()).padStart(2, '0')}`;
  const ultima = nominas.at(-1);
  let desde: string;
  let hasta: string;
  if (ultima) {
    desde = nominas[0].periodoInicio;
    hasta = nominas.reduce((m, n) => (n.periodoFin > m ? n.periodoFin : m), '');
  } else {
    desde = emp.fechaIngreso && emp.fechaIngreso > inicioMes ? emp.fechaIngreso : inicioMes;
    hasta = liq?.fechaRetiro || finMes;
  }
  if (liq?.fechaRetiro && liq.fechaRetiro > hasta) hasta = liq.fechaRetiro;
  const sueldo = ultima?.basico ?? e.salario ?? CERO;
  const salarioDia = sueldo.dividir(Decimal.desdeTexto('30'));
  const conceptos: Concepto[] = [];
  const dev = (c: Concepto) => conceptos.push(c);
  const sv = (f: (v: VacacionesEgresoNe) => Decimal) => suma(p.vacaciones.map(f));
  const liqV = (f: (l: LiquidacionNe) => Decimal) => (liq ? f(liq) : CERO);

  // Básico: el salario del período sin las incapacidades (que van en su grupo), el sueldo
  // pendiente de la liquidación y los domingos y festivos de los anticipos de vacaciones
  const incComun = s((n) => n.incapacidadComun);
  const incLaboral = s((n) => n.incapacidadLaboral);
  const basico = s((n) => n.salarioDevengado)
    .restar(incComun)
    .restar(incLaboral)
    .sumar(liqV((l) => l.sueldo))
    .sumar(sv((v) => v.descanso));
  const dias =
    nominas.reduce((a, n) => a + n.diasTrabajados + n.diasDescansoVacaciones, 0) +
    (liq?.diasSueldo ?? 0);
  dev(
    concepto('Basico', 'Salario', String(dias), basico, [
      ['DiasTrabajados', String(dias)],
      ['SueldoTrabajado', dosDecimales(basico)],
    ]),
  );

  const aux = s((n) => n.auxilioTransporte).sumar(liqV((l) => l.auxilio));
  const viat = s((n) => n.viaticos);
  const viatNs = s((n) => n.viaticosNs);
  if (positivo(aux) || positivo(viat) || positivo(viatNs)) {
    const atributos: Array<[string, string]> = [];
    if (positivo(aux)) atributos.push(['AuxilioTransporte', dosDecimales(aux)]);
    if (positivo(viat)) atributos.push(['ViaticoManuAlojS', dosDecimales(viat)]);
    if (positivo(viatNs)) atributos.push(['ViaticoManuAlojNS', dosDecimales(viatNs)]);
    const nombre = positivo(aux) ? 'Auxilio de transporte' : 'Viáticos';
    dev(concepto('Transporte', nombre, '', aux.sumar(viat).sumar(viatNs), atributos));
  }

  for (const h of HORAS_NE) {
    const pago = s((n) => n.horas[h.clave].pago);
    if (!positivo(pago)) continue;
    const cant = s((n) => n.horas[h.clave].cantidad);
    dev({
      ...concepto(h.clave, h.nombre, cantidadTexto(cant), pago, [
        ['Cantidad', cantidadTexto(cant)],
        ['Porcentaje', h.porcentaje],
        ['Pago', dosDecimales(pago)],
      ]),
      contenedor: `${h.clave}s`,
    });
  }

  // Vacaciones: las de la nómina, los anticipos (con sus fechas) y las de la liquidación
  const vacacion = (
    comun: boolean,
    cantidad: string,
    valor: Decimal,
    fechas?: [string, string],
  ) => {
    const atributos: Array<[string, string]> = fechas
      ? [
          ['FechaInicio', fechas[0]],
          ['FechaFin', fechas[1]],
        ]
      : [];
    atributos.push(['Cantidad', cantidad], ['Pago', dosDecimales(valor)]);
    return {
      ...concepto(
        comun ? 'VacacionesComunes' : 'VacacionesCompensadas',
        comun ? 'Vacaciones disfrutadas' : 'Vacaciones compensadas',
        cantidad,
        valor,
        atributos,
      ),
      contenedor: 'Vacaciones',
    };
  };
  const diasPorValor = (v: Decimal) =>
    positivo(salarioDia) ? v.dividir(salarioDia).redondear(0).toString() : '1';
  const vacaciones = s((n) => n.vacaciones);
  const vacComp = s((n) => n.vacacionesCompensadas);
  const vacComunes = vacaciones.restar(vacComp);
  const comunes: Concepto[] = [];
  const compensadas: Concepto[] = [];
  if (positivo(vacComunes)) {
    const diasVac = nominas.reduce((a, n) => a + n.diasVacaciones, 0);
    comunes.push(vacacion(true, String(diasVac), vacComunes));
  }
  if (positivo(vacComp)) compensadas.push(vacacion(false, diasPorValor(vacComp), vacComp));
  for (const v of p.vacaciones) {
    if (!positivo(v.valor)) continue;
    const cantidad = String(Math.round(v.dias));
    if (v.compensada) compensadas.push(vacacion(false, cantidad, v.valor));
    else comunes.push(vacacion(true, cantidad, v.valor, [v.desde, v.hasta]));
  }
  if (liq && positivo(liq.vacaciones)) {
    const cantidad =
      liq.diasVacaciones > 0 ? String(liq.diasVacaciones) : diasPorValor(liq.vacaciones);
    compensadas.push(vacacion(false, cantidad, liq.vacaciones));
  }
  conceptos.push(...comunes, ...compensadas);

  // Prima: la de la nómina, los anticipos, la del semestre pagada con egreso y la de la liquidación
  const prima = s((n) => n.prima)
    .sumar(suma(p.primaAnticipos.map((a) => a.valor)))
    .sumar(suma(p.primas.map((a) => a.valor)))
    .sumar(liqV((l) => l.prima));
  if (positivo(prima)) {
    const diasPrima = Math.max(
      0,
      ...nominas.filter((n) => positivo(n.prima)).map((n) => n.diasPrima),
      ...p.primaAnticipos.map((a) => a.dias),
      ...p.primas.map((a) => a.dias),
      liq && positivo(liq.prima) ? liq.diasPrima : 0,
    );
    dev(
      concepto('Primas', 'Prima de servicios', String(diasPrima), prima, [
        ['Cantidad', String(diasPrima)],
        ['Pago', dosDecimales(prima)],
      ]),
    );
  }
  const cesantias = suma(p.cesantias.map((c) => c.valor)).sumar(liqV((l) => l.cesantias));
  const intereses = s((n) => n.interesesCesantias)
    .sumar(suma(p.cesantias.map((c) => c.intereses)))
    .sumar(liqV((l) => l.intereses));
  if (positivo(cesantias) || positivo(intereses)) {
    dev(
      concepto(
        'Cesantias',
        positivo(cesantias) ? 'Cesantías e intereses' : 'Intereses de cesantías',
        '',
        cesantias.sumar(intereses),
        [
          ['Pago', dosDecimales(cesantias)],
          ['Porcentaje', '12.00'],
          ['PagoIntereses', dosDecimales(intereses)],
        ],
      ),
    );
  }

  conceptos.push(
    ...incapacidades(
      incComun.sumar(liqV((l) => l.incapacidades)),
      incLaboral,
      e.novedades,
      desde,
      hasta,
      salarioDia,
      avisos,
    ),
  );
  conceptos.push(
    ...licencias(
      s((n) => n.licencias).sumar(liqV((l) => l.licencias)),
      e.novedades,
      desde,
      hasta,
      salarioDia,
      avisos,
    ),
  );

  const bono = s((n) => n.bono);
  // El bono de la liquidación no es base de seguridad social: no salarial
  const bonoNs = s((n) => n.bonoOcasional).sumar(liqV((l) => l.bono));
  if (positivo(bono) || positivo(bonoNs)) {
    const atributos: Array<[string, string]> = [];
    if (positivo(bono)) atributos.push(['BonificacionS', dosDecimales(bono)]);
    if (positivo(bonoNs)) atributos.push(['BonificacionNS', dosDecimales(bonoNs)]);
    dev({
      ...concepto('Bonificacion', 'Bonificaciones', '', bono.sumar(bonoNs), atributos),
      contenedor: 'Bonificaciones',
    });
  }
  const auxS = s((n) => n.auxiliosS);
  const auxNs = s((n) => n.auxiliosNs);
  if (positivo(auxS) || positivo(auxNs)) {
    const atributos: Array<[string, string]> = [];
    if (positivo(auxS)) atributos.push(['AuxilioS', dosDecimales(auxS)]);
    if (positivo(auxNs)) atributos.push(['AuxilioNS', dosDecimales(auxNs)]);
    dev({
      ...concepto('Auxilio', 'Auxilios', '', auxS.sumar(auxNs), atributos),
      contenedor: 'Auxilios',
    });
  }
  // La liquidación no guarda el detalle por tipo de hora: sus horas extras van como otro concepto
  const heLiq = liqV((l) => l.horasExtras);
  if (positivo(heLiq)) {
    dev({
      ...concepto('OtroConcepto', 'Horas extras de la liquidación de contrato', '', heLiq, [
        ['DescripcionConcepto', 'Horas extras liquidación de contrato'],
        ['ConceptoS', dosDecimales(heLiq)],
      ]),
      contenedor: 'OtrosConceptos',
    });
  }
  const comision = s((n) => n.comision);
  if (positivo(comision)) {
    dev({ ...comoTexto('Comision', 'Comisiones', comision), contenedor: 'Comisiones' });
  }
  const anticipos = s((n) => n.anticipos);
  if (positivo(anticipos)) {
    dev({ ...comoTexto('Anticipo', 'Anticipos', anticipos), contenedor: 'Anticipos' });
  }
  for (const [el, nombre, valor] of [
    ['Dotacion', 'Dotación', s((n) => n.dotacion)],
    ['ApoyoSost', 'Apoyo de sostenimiento', s((n) => n.apoyoSostenimiento)],
    ['Teletrabajo', 'Auxilio de teletrabajo', s((n) => n.teletrabajo)],
    ['BonifRetiro', 'Bonificación por retiro', s((n) => n.bonifRetiro)],
    [
      'Indemnizacion',
      'Indemnización',
      s((n) => n.indemnizacion).sumar(liqV((l) => l.indemnizacion)),
    ],
    ['Reintegro', 'Reintegro', s((n) => n.reintegro)],
  ] as const) {
    if (positivo(valor)) dev(comoTexto(el, nombre, valor));
  }

  // Deducciones
  const ded = (c: Concepto) => conceptos.push(c);
  const salud = s((n) => n.salud)
    .sumar(sv((v) => v.salud))
    .sumar(liqV((l) => l.salud));
  const pension = s((n) => n.pension)
    .sumar(sv((v) => v.pension))
    .sumar(liqV((l) => l.pension));
  ded(
    concepto(
      'Salud',
      'Salud',
      '',
      salud,
      [
        ['Porcentaje', positivo(salud) ? dosDecimales(emisor.tasaSalud.multiplicar(CIEN)) : '0.00'],
        ['Deduccion', dosDecimales(salud)],
      ],
      'deduccion',
    ),
  );
  ded(
    concepto(
      'FondoPension',
      'Pensión',
      '',
      pension,
      [
        [
          'Porcentaje',
          positivo(pension) ? dosDecimales(emisor.tasaPension.multiplicar(CIEN)) : '0.00',
        ],
        ['Deduccion', dosDecimales(pension)],
      ],
      'deduccion',
    ),
  );
  const fsp = s((n) => n.fondoSolidaridad).sumar(sv((v) => v.fondoSolidaridad));
  if (positivo(fsp)) {
    ded(
      concepto(
        'FondoSP',
        'Fondo de solidaridad pensional',
        '',
        fsp,
        [
          ['Porcentaje', porcentajeFsp(sueldo, emisor.smmlv)],
          ['DeduccionSP', dosDecimales(fsp)],
        ],
        'deduccion',
      ),
    );
  }
  const sPub = s((n) => n.sancionPublica);
  const sPriv = s((n) => n.sancionPrivada);
  if (positivo(sPub) || positivo(sPriv)) {
    ded({
      ...concepto(
        'Sancion',
        'Sanciones',
        '',
        sPub.sumar(sPriv),
        [
          ['SancionPublic', dosDecimales(sPub)],
          ['SancionPriv', dosDecimales(sPriv)],
        ],
        'deduccion',
      ),
      contenedor: 'Sanciones',
    });
  }
  const porLibranza = new Map<string, Decimal>();
  for (const n of nominas) {
    for (const l of n.libranzas) {
      porLibranza.set(l.descripcion, (porLibranza.get(l.descripcion) ?? CERO).sumar(l.valor));
    }
  }
  for (const [descripcion, valor] of porLibranza) {
    if (!positivo(valor)) continue;
    ded({
      ...concepto(
        'Libranza',
        `Libranza ${descripcion}`.trim(),
        '',
        valor,
        [
          ['Descripcion', descripcion || 'Libranza'],
          ['Deduccion', dosDecimales(valor)],
        ],
        'deduccion',
      ),
      contenedor: 'Libranzas',
    });
  }
  const antDesc = s((n) => n.anticiposDescontados);
  if (positivo(antDesc)) {
    ded({
      ...comoTexto('Anticipo', 'Anticipos descontados', antDesc, 'deduccion'),
      contenedor: 'Anticipos',
    });
  }
  for (const [nombre, valor] of [
    ['Deducciones recurrentes', s((n) => n.otrasDeducciones)],
    ['Deducción ocasional', s((n) => n.deduccionOcasional)],
    ['Retención de ICA', s((n) => n.retencionIca)],
    ['Préstamos descontados en la liquidación de contrato', liqV((l) => l.prestamos)],
  ] as const) {
    if (positivo(valor)) {
      ded({
        ...comoTexto('OtraDeduccion', nombre, valor, 'deduccion'),
        contenedor: 'OtrasDeducciones',
      });
    }
  }
  const retencion = s((n) => n.retencion)
    .sumar(sv((v) => v.retencion))
    .sumar(suma(p.primaAnticipos.map((a) => a.retencion)));
  if (positivo(retencion)) {
    ded(comoTexto('RetencionFuente', 'Retención en la fuente', retencion, 'deduccion'));
  }

  const devengados = suma(conceptos.filter((c) => c.grupo === 'devengado').map((c) => c.valor));
  const deducciones = suma(conceptos.filter((c) => c.grupo === 'deduccion').map((c) => c.valor));
  const comprobante = devengados.restar(deducciones);

  // Lo que se pagó: las nóminas (su neto suma el bono ocasional y los intereses), los anticipos
  // con su neto guardado, la prima y las cesantías del egreso completas y la liquidación
  const liqDev = liq
    ? suma([
        liq.sueldo,
        liq.auxilio,
        liq.horasExtras,
        liq.incapacidades,
        liq.licencias,
        liq.prima,
        liq.cesantias,
        liq.intereses,
        liq.vacaciones,
        liq.indemnizacion,
        liq.bono,
      ])
    : CERO;
  const liqDed = liq ? liq.salud.sumar(liq.pension).sumar(liq.prestamos) : CERO;
  const egresoDev = sv((v) => v.valor.sumar(v.descanso))
    .sumar(suma(p.primaAnticipos.map((a) => a.valor)))
    .sumar(suma(p.primas.map((a) => a.valor)))
    .sumar(suma(p.cesantias.map((c) => c.valor.sumar(c.intereses))));
  const egresoDed = sv((v) =>
    v.salud.sumar(v.pension).sumar(v.fondoSolidaridad).sumar(v.retencion),
  ).sumar(suma(p.primaAnticipos.map((a) => a.retencion)));
  const egresoNeto = sv((v) => v.neto)
    .sumar(suma(p.primaAnticipos.map((a) => a.neto)))
    .sumar(suma(p.primas.map((a) => a.valor)))
    .sumar(suma(p.cesantias.map((c) => c.valor.sumar(c.intereses))));
  const esperadoDev = s((n) => n.totalDevengado)
    .sumar(s((n) => n.bonoOcasional))
    .sumar(s((n) => n.interesesCesantias))
    .sumar(egresoDev)
    .sumar(liqDev);
  const esperadoDed = s((n) => n.totalDeducido)
    .sumar(egresoDed)
    .sumar(liqDed);
  const esperadoNeto = s((n) => n.totalNeto)
    .sumar(egresoNeto)
    .sumar(liqDev.restar(liqDed));
  const difiere = (a: Decimal, b: Decimal) =>
    a.restar(b).absoluto().mayorQue(Decimal.desdeTexto('0.005'));
  const bloqueantes: string[] = [];
  if (difiere(devengados, esperadoDev)) {
    bloqueantes.push(
      `Los devengados suman ${dosDecimales(devengados)} y se pagaron ${dosDecimales(esperadoDev)}.`,
    );
  }
  if (difiere(deducciones, esperadoDed)) {
    bloqueantes.push(
      `Las deducciones suman ${dosDecimales(deducciones)} y se descontaron ${dosDecimales(esperadoDed)}.`,
    );
  }
  if (!difiere(devengados, esperadoDev) && !difiere(deducciones, esperadoDed)) {
    if (difiere(comprobante, esperadoNeto)) {
      bloqueantes.push(
        `El neto da ${dosDecimales(comprobante)} y se pagaron ${dosDecimales(esperadoNeto)}.`,
      );
    }
  }
  if (!emp.fechaIngreso) bloqueantes.push('Falta la fecha de ingreso del empleado.');
  else if (emp.fechaIngreso > hasta) {
    bloqueantes.push('La fecha de ingreso del empleado es posterior al período liquidado.');
  }
  if (!emp.cedula) bloqueantes.push('Falta el número de documento del empleado.');
  if (!emp.tipoDocumento) bloqueantes.push('Falta el tipo de documento del empleado.');
  if (!TIPO_CONTRATO_DIAN[emp.idContrato]) {
    bloqueantes.push('El tipo de contrato del empleado no tiene equivalente en la DIAN.');
  }
  if (!emp.departamento || !emp.ciudad) {
    bloqueantes.push('Falta el departamento o la ciudad donde trabaja el empleado.');
  }
  if (emp.idContrato === 107) {
    avisos.push('Aprendiz: revisa que el tipo de trabajador (12 etapa lectiva) sea el correcto.');
  }
  if (!ultima) avisos.push('Sin nómina en el mes: el documento lleva solo lo pagado por egreso.');

  const fechas = [
    ...nominas.map((n) => n.fechaLiquidacion),
    ...p.vacaciones.map((v) => v.fecha),
    ...p.primaAnticipos.map((a) => a.fecha),
    ...p.primas.map((a) => a.fecha),
    ...p.cesantias.map((c) => c.fecha),
    liq?.fecha ?? '',
  ];
  const fechasPago = [...new Set(fechas.filter(Boolean))].sort();
  return {
    idUsuario: emp.id,
    nombre: `${emp.nombres} ${emp.apellidos}`.trim(),
    cedula: emp.cedula,
    consecutivo: ultima ? ultima.id : CONSECUTIVO_SIN_NOMINA + (liq?.id ?? emp.id),
    periodoInicio: desde,
    periodoFin: hasta,
    fechaIngreso: emp.fechaIngreso,
    fechaRetiro:
      liq?.fechaRetiro || (emp.fechaRetiro && emp.fechaRetiro <= hasta ? emp.fechaRetiro : ''),
    tiempoLaborado: emp.fechaIngreso ? dias360(emp.fechaIngreso, hasta) : 0,
    fechasPago,
    diasTrabajados: dias,
    sueldo,
    conceptos,
    devengados,
    deducciones,
    comprobante,
    avisos: [...bloqueantes, ...avisos],
    listo: bloqueantes.length === 0,
    empleado: emp,
  };
}

// ─── Resumen ────────────────────────────────────────────────────────────────

/** Nómina electrónica como la muestra la pantalla (montos en texto). */
export function filaDocumento(d: DocumentoNe) {
  return {
    fk_user: d.idUsuario,
    nombre: d.nombre,
    cedula: d.cedula,
    consecutivo: d.consecutivo,
    periodo_inicio: d.periodoInicio,
    periodo_fin: d.periodoFin,
    fecha_ingreso: d.fechaIngreso,
    dias: d.diasTrabajados,
    devengados: dosDecimales(d.devengados),
    deducciones: dosDecimales(d.deducciones),
    neto: dosDecimales(d.comprobante),
    listo: d.listo,
    avisos: d.avisos,
    conceptos: d.conceptos.map((c) => ({
      grupo: c.grupo,
      concepto: c.nombre,
      cantidad: c.cantidad,
      valor: dosDecimales(c.valor),
    })),
  };
}
export type FilaDocumentoNe = ReturnType<typeof filaDocumento>;
