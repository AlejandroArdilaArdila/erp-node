/**
 * Pruebas de referencia de la venta POS: la misma secuencia de ventas en dos copias
 * idénticas de la base, una con `sp_pos_validar_factura_pos` (COPIA_SP) y otra con
 * el orquestador en TypeScript (COPIA_TS), y comparación de las respuestas y de
 * todas las tablas fila por fila. ESCRIBE: solo contra copias (nombre con "prueba").
 *
 * Cada venta corre con la hora de la sesión fija (SET timestamp), la misma en las
 * dos copias: NOW(), las columnas tms y el CUFE salen iguales.
 *
 *   COPIA_SP=mercaboy_prueba_gsp COPIA_TS=mercaboy_prueba_gts \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/golden-venta-pos.mts /home/opc/carga/plantilla-carga.json
 *
 * Fases (se aplican igual a las dos copias antes de sus casos):
 *   base       — configuración de la copia tal cual;
 *   categorias — cuentas de prueba en las categorías EFECTIVO y CREDITO;
 *   stock      — sin VENTAS_SIN_STOCK (se revisa el stock disponible).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { readFileSync } = await import('node:fs');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { VentaPosNativa } = await import('../../libs/domain/src/facturacion/venta-pos-nativa.js');
const { ColaFacturasService } =
  await import('../../libs/domain/src/facturacion/cola-facturas.service.js');
const { candadoDeVenta } =
  await import('../../libs/domain/src/facturacion/venta-pos.repositorio.js');
const { lineasParaSp, parametrosVentaPos } =
  await import('../../libs/domain/src/facturacion/venta-pos.parametros.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error(
    'COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba" en el nombre).',
  );
}
const plantilla = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {
  customerId: number;
  employeeId: number;
  cashId: number;
  fk_caja_local: string;
  cargaProductos: {
    idProduct: number;
    precioSinIva: number;
    precioConIva: number;
    tva_tx: number;
  }[];
};

const pool = (database: string) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    connectionLimit: 4,
    charset: 'utf8mb4',
    timezone: 'local',
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
const poolSp = pool(copiaSp);
const poolTs = pool(copiaTs);
// USUARIO_TS / CLAVE_TS: la venta nativa y la cola corren con un usuario de permisos mínimos
// (los de los scripts sql/); la preparación y la comparación, con el usuario completo.
const poolNativa =
  env.USUARIO_TS !== undefined
    ? createPool({
        host: env.LEGACY_DB_HOST,
        port: Number(env.LEGACY_DB_PORT ?? 3306),
        user: env.USUARIO_TS,
        password: env.CLAVE_TS,
        database: copiaTs,
        connectionLimit: 4,
        charset: 'utf8mb4',
        timezone: 'local',
        dateStrings: true,
        decimalNumbers: false,
        supportBigNumbers: true,
        bigNumberStrings: true,
      })
    : poolTs;

/** Hora fija de la sesión para cada venta (segundos UNIX). */
let horaFija = Math.floor(new Date(2026, 10, 30, 10, 0, 0).getTime() / 1000);

/** ConsultasPdoLegado que fija la hora de cada sesión antes de trabajar. */
class ConsultasConHora extends ConsultasPdoLegado {
  override sesion<T>(
    trabajo: Parameters<ConsultasPdoLegado['sesion']>[0] extends (s: infer S) => Promise<unknown>
      ? (s: S) => Promise<T>
      : never,
  ): Promise<T> {
    return super.sesion(async (s) => {
      await s.ejecutar('SET timestamp = ?', [horaFija]);
      try {
        return await trabajo(s);
      } finally {
        await s.ejecutar('SET timestamp = DEFAULT');
      }
    });
  }
}
const consultasSp = new ConsultasConHora(poolSp as never);
const nativa = new VentaPosNativa(new ConsultasConHora(poolNativa as never));

/** Procedimiento original, en su propia sesión con la misma hora fija. */
async function ventaSp(parametros: unknown[], refLocal: string) {
  return consultasSp.sesion(async (s) => {
    await s.bloquear(candadoDeVenta(refLocal));
    const conjuntos = (await s.filas(
      `CALL sp_pos_validar_factura_pos(${parametros.map(() => '?').join(', ')})`,
      parametros.map((v) => (typeof v === 'boolean' ? Number(v) : v)),
    )) as unknown[];
    const fila = conjuntos
      .flat()
      .find((x): x is Fila => x !== null && typeof x === 'object' && 'reason' in x);
    return { reason: fila?.reason ?? null, responseJson: fila?.response_json ?? null };
  });
}

// ─── Casos ────────────────────────────────────────────────────────────────
let semilla = 7;
const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
const redondear = (x: number) => Math.round(x * 100) / 100;

function lineas(cuantas: number, cantidadExtra = 0) {
  const productos = [...plantilla.cargaProductos].sort(() => azar() - 0.5).slice(0, cuantas);
  return productos.map((p, i) => {
    const cant = 1 + Math.floor(azar() * 3) + (i === 0 ? cantidadExtra : 0);
    const totalSinIva = redondear(p.precioSinIva * cant);
    const totalConIva = redondear(p.precioConIva * cant);
    return {
      idProduct: p.idProduct,
      cant,
      precio: p.precioConIva,
      tva_tx: p.tva_tx,
      lote: null,
      precioUnitario: p.precioSinIva,
      precioUnitarioConIva: p.precioConIva,
      totalSinIva,
      totalIva: redondear(totalConIva - totalSinIva),
      totalConIva,
    };
  });
}
const total = (ls: { totalConIva: number }[]) =>
  redondear(ls.reduce((s, l) => s + l.totalConIva, 0));

function venta(ref: string, extra: Record<string, unknown> = {}, ls = lineas(4)) {
  const t = total(ls);
  return {
    customerId: plantilla.customerId,
    employeeId: plantilla.employeeId,
    cashId: plantilla.cashId,
    fk_caja_local: plantilla.fk_caja_local,
    tipo_fac: 1,
    refLocal: ref,
    lines: ls,
    lineasCalculadas: 1,
    metodoPago: [{ idMetodo: 3, valor: t }],
    efectivo: t,
    regreso: 0,
    ...extra,
  };
}

/**
 * Numeración local: el servidor local numera a continuación del último número emitido
 * (ultimoConsecutivo). Se resuelve justo antes de correr el caso.
 */
const SIGUIENTE = '<siguiente>';

function casos(fase: string): [string, Record<string, unknown>][] {
  const f = (n: string) => `GOLDEN-${fase}-${n}`;
  const ls = lineas(5);
  const t = total(ls);
  const base: [string, Record<string, unknown>][] = [
    ['efectivo exacto', venta(f('1'), {}, ls)],
    ['reenvío de la misma venta (idempotencia)', venta(f('1'), {}, ls)],
    ['efectivo con cambio', venta(f('2'), { efectivo: 999999, regreso: 1 })],
    [
      'tarjeta + efectivo',
      (() => {
        const l = lineas(3);
        const tt = total(l);
        return venta(
          f('3'),
          {
            metodoPago: [
              { idMetodo: 9, valor: redondear(tt / 2) },
              { idMetodo: 3, valor: tt },
            ],
          },
          l,
        );
      })(),
    ],
    ['solo tarjeta', venta(f('4'), { metodoPago: [{ idMetodo: 7, valor: t }] }, ls)],
    // B32 (diferencia conocida): el procedimiento corta el ciclo de pagos en la cuenta
    // inexistente y no registra los métodos siguientes; TypeScript los registra.
    ...(env.INCLUIR_B32 === '1'
      ? ([
          [
            'método de pago inexistente primero (B32)',
            venta(
              f('5'),
              {
                metodoPago: [
                  { idMetodo: 999, valor: 10 },
                  { idMetodo: 3, valor: t },
                ],
              },
              ls,
            ),
          ],
        ] as [string, Record<string, unknown>][])
      : []),
    [
      'domicilio, coordenadas y notas',
      venta(f('6'), {
        direccionEntrega: 'Calle 1 # 2-3',
        telefonoEntrega: '3001234567',
        detalleEntrega: 'Torre B',
        numeroBolsas: 2,
        tipoEntrega: 1,
        lat: 4.61,
        lng: -74.08,
        notaPrivada: 'privada',
        notaPublica: 'gracias',
        notaFacturacion: 'VISA 1234',
        retefuente: 1000,
        desbloquear: 1,
      }),
    ],
    ['tipo POS sin resolución (error)', venta(f('7'), { tipo_fac: 2 })],
    ['borrador', venta(f('8'), { tipo_fac: 3 })],
    ['cotización provisional', venta(f('9'), { provisional: 1 })],
    ['valida la cotización provisional', venta(f('9'), { fk_facture: 0 })],
    ['apertura inexistente (error)', venta(f('10'), { fk_caja_local: 'NO-EXISTE' })],
    ['sin líneas (error)', venta(f('11'), { lines: [] })],
    [
      'numeración local',
      venta(f('12'), {
        numeracionLocal: 1,
        numFacLocal: SIGUIENTE,
        consecutivoLocal: SIGUIENTE,
        cufeLocal: 'cufe-local',
        qrLocal: 'qr-local',
        fechaFacturaLocal: '2026-11-30',
      }),
    ],
    ['sin refLocal (error)', venta('', {})],
  ];
  if (fase === 'categorias') {
    return [
      [
        'efectivo (categoría EFECTIVO) con cambio',
        venta(f('e1'), { metodoPago: [{ idMetodo: 5, valor: t + 5000 }] }, ls),
      ],
      ['crédito', venta(f('e2'), { metodoPago: [{ idMetodo: 6, valor: t }] }, ls)],
      [
        'crédito + efectivo',
        venta(
          f('e3'),
          {
            metodoPago: [
              { idMetodo: 6, valor: redondear(t / 3) },
              { idMetodo: 5, valor: t },
            ],
          },
          ls,
        ),
      ],
      [
        'crédito en cotización provisional (error)',
        venta(f('e4'), { provisional: 1, metodoPago: [{ idMetodo: 6, valor: t }] }, ls),
      ],
      [
        'tarjeta + efectivo (EFECTIVO)',
        venta(
          f('e5'),
          {
            metodoPago: [
              { idMetodo: 9, valor: 1000 },
              { idMetodo: 5, valor: t },
            ],
          },
          ls,
        ),
      ],
    ];
  }
  if (fase === 'puntos_sin_pariedad') {
    return [
      [
        'cliente con puntos y sin PARIEDAD (error, libera el número)',
        venta(f('p0'), { customerId: 3 }),
      ],
    ];
  }
  if (fase === 'puntos') {
    return [
      ['cliente con puntos: primera compra', venta(f('p1'), { customerId: 3 })],
      ['cliente con puntos: segunda compra (acumula)', venta(f('p2'), { customerId: 3 })],
      ['compra bajo el mínimo (sin puntos)', venta(f('p3'), { customerId: 3 }, lineas(1))],
      [
        'domicilio con dirección de solo espacios (no se crea)',
        venta(f('p4'), { direccionEntrega: '   ', telefonoEntrega: '300', numeroBolsas: 1 }),
      ],
    ];
  }
  if (fase === 'cupo') {
    return [
      [
        'crédito por encima del cupo (hoy no se valida: se vende)',
        venta(f('k1'), { customerId: 3, metodoPago: [{ idMetodo: 6, valor: t }] }, ls),
      ],
    ];
  }
  if (fase === 'vencidas') {
    return [
      [
        'crédito con facturas vencidas (hoy no se valida: se vende)',
        venta(f('k2'), { customerId: 3, metodoPago: [{ idMetodo: 6, valor: t }] }, ls),
      ],
      [
        'crédito con facturas vencidas y autorización',
        venta(
          f('k3'),
          { customerId: 3, autorizacion: 1, metodoPago: [{ idMetodo: 6, valor: t }] },
          ls,
        ),
      ],
    ];
  }
  if (fase === 'sin_clasificacion') {
    return [
      [
        'cliente sin clasificación tributaria (asientos fallan, evento extra)',
        venta(f('c1'), { customerId: 3 }),
      ],
    ];
  }
  if (fase === 'cupones') {
    return [
      ['cupón aplicado (total positivo)', venta(f('k1'), { id_coupon: 9801, total_field: 50000 })],
      // B34 (diferencia deliberada): el procedimiento falla al dividir el cupón
      // (fk_soc = 0 viola la llave foránea); TypeScript lo divide a nombre del cliente.
      ...(env.INCLUIR_B34 === '1'
        ? ([
            [
              'cupón dividido (total negativo, B34)',
              venta(f('k2'), { id_coupon: 9802, total_field: -1500 }),
            ],
            [
              'cupón dividido con descripción vacía (B34)',
              venta(f('k3'), { id_coupon: 9803, total_field: -10 }),
            ],
            [
              'cupón dividido de nota crédito (B34)',
              venta(f('k4'), { id_coupon: 9804, total_field: -10 }),
            ],
          ] as [string, Record<string, unknown>][])
        : []),
      [
        'cupón inexistente (error, libera el número)',
        venta(f('k5'), { id_coupon: 9899, total_field: 10 }),
      ],
    ];
  }
  if (fase === 'lineas') {
    const [a, b, c] = lineas(3);
    const extras = {
      ...a,
      ibua: 120,
      icl: 0,
      adv: 30.5,
      impuestoConsumo: 800,
      retefuente: 25,
      reteica: 4.14,
      ventilation_retefuente: 7,
      tarifa_retencion_aplicada: 2.5,
      base_retencion_aplicada: 1000,
      fk_plantilla: 3,
      observaciones: 'sin cebolla',
      note: 'nota de la línea',
      costoUnitario: 1234.5678,
      lote: 'L-01',
      descuentoPorcentaje: 10,
    };
    const ivaInvalido = { ...b, tva_tx: 7 };
    const malFormada = {
      ...c,
      tva_tx: 'abc',
      precioUnitario: 'x',
      localtax1_tx: 'no',
      descuentoPorcentaje: 'y',
    };
    return [
      [
        'líneas con impuestos extra, retenciones, plantilla, notas y lote',
        venta(f('l1'), {}, [extras, b]),
      ],
      [
        'línea con IVA no válido (se corrige con el del producto)',
        venta(f('l2'), {}, [ivaInvalido, c]),
      ],
      ['línea con campos mal formados (DEFAULT ON ERROR)', venta(f('l3'), {}, [malFormada])],
      [
        'producto inexistente (error, libera el número)',
        venta(f('l4'), {}, [{ ...a, idProduct: 99999999 }]),
      ],
      [
        'línea con idProduct vacío (apipos lo vuelve 0: producto inexistente)',
        venta(f('l5'), {}, [{ ...a, idProduct: null }, b]),
      ],
      [
        'cotización provisional con extras',
        venta(f('l6'), { provisional: 1 }, [extras, ivaInvalido]),
      ],
    ];
  }
  if (fase === 'cotizaciones') {
    const [a, b, c, d] = lineas(4);
    const credito = (ls: { totalConIva: number }[]) => [{ idMetodo: 6, valor: total(ls) }];
    const mixto = (ls: { totalConIva: number }[]) => [
      { idMetodo: 9, valor: redondear(total(ls) / 2) },
      { idMetodo: 3, valor: total(ls) },
    ];
    return [
      ['cotización provisional', venta(f('c1'), { provisional: 1 }, [a, b])],
      [
        'edita la cotización (cambia cantidades y agrega)',
        venta(f('c1'), { provisional: 1 }, [{ ...a, cant: 3 }, c]),
      ],
      [
        'edita con accion eliminar y eliminarItems',
        venta(f('c1'), { provisional: 1, eliminarItems: 1 }, [{ ...c, accion: 'eliminar' }, a, d]),
      ],
      [
        'valida la cotización (tarjeta + efectivo)',
        venta(f('c1'), { fk_facture: 0, metodoPago: mixto([a, d]) }, [a, d]),
      ],
      [
        'vuelve a validar la cotización ya facturada (rechazo)',
        venta(f('c1'), { fk_facture: 1 }, [a]),
      ],
      ['cotización inexistente (error)', venta(f('c6'), { fk_facture: 99999999 }, [a])],
      ['cotización a crédito: provisional', venta(f('c7'), { provisional: 1 }, [b, c])],
      [
        'cotización a crédito: validación',
        venta(f('c7'), { fk_facture: 0, metodoPago: credito([b, c]) }, [b, c]),
      ],
      ['cotización con cupón inexistente: provisional', venta(f('c8'), { provisional: 1 }, [a, b])],
      [
        'valida con cupón inexistente (error: queda en pedido)',
        venta(f('c8'), { fk_facture: 0, id_coupon: 99999999, total_field: 1000 }, [a, b]),
      ],
      ['edita la cotización en pedido (rechazo)', venta(f('c8'), { provisional: 1 }, [a])],
      [
        'valida la cotización en pedido (se libera y factura)',
        venta(f('c8'), { fk_facture: 0 }, [a, b]),
      ],
      ['cotización con numeración local: provisional', venta(f('c11'), { provisional: 1 }, [c])],
      [
        'valida con numeración local',
        venta(
          f('c11'),
          {
            fk_facture: 0,
            numeracionLocal: 1,
            numFacLocal: SIGUIENTE,
            consecutivoLocal: SIGUIENTE,
            cufeLocal: 'cufe-cot',
            qrLocal: 'qr-cot',
            fechaFacturaLocal: '2026-11-30',
          },
          [c],
        ),
      ],
      ['cotización que se queda sin líneas: provisional', venta(f('c12'), { provisional: 1 }, [d])],
      [
        'valida eliminando todas las líneas (error: sin líneas)',
        venta(f('c12'), { fk_facture: 0, eliminarItems: 1 }, [{ ...d, accion: 'eliminar' }]),
      ],
      [
        'cotización POS (tipo 2): provisional',
        venta(f('c13'), { provisional: 1, tipo_fac: 2 }, [a]),
      ],
      [
        'valida la cotización POS sin resolución (error)',
        venta(f('c13'), { fk_facture: 0, tipo_fac: 2 }, [a]),
      ],
    ];
  }
  if (fase === 'stock') {
    return [
      ['stock suficiente', venta(f('s1'), {}, lineas(3))],
      ['stock insuficiente (error)', venta(f('s2'), {}, lineas(3, 100000))],
    ];
  }
  return base;
}

const FASES: Record<string, string[]> = {
  base: [],
  categorias: [
    "INSERT INTO llx_categorie (rowid, entity, fk_parent, label, type, visible) VALUES (9901, 1, 224, 'EFECTIVO', 5, 0)",
    'INSERT INTO llx_categorie_account (fk_categorie, fk_account) VALUES (9901, 5)',
    "INSERT INTO llx_categorie_account (fk_categorie, fk_account) SELECT rowid, 6 FROM llx_categorie WHERE label = 'CREDITO' AND type = 5 LIMIT 1",
  ],
  puntos_sin_pariedad: [
    'UPDATE llx_societe_extrafields SET aplica_puntos = 1 WHERE fk_object = 3',
    "DELETE FROM llx_const WHERE name IN ('PARIEDAD', 'MINIMO_COMPRA')",
  ],
  puntos: [
    "INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('PARIEDAD', 1, '1000', 'chaine', 0), ('MINIMO_COMPRA', 1, '20000', 'chaine', 0)",
  ],
  // Cartera del cliente 3: cupo mínimo; después, una de sus facturas vencida y sin pagar.
  cupo: [
    'UPDATE llx_societe_extrafields SET cupo_actual = 1, vender_con_facturas_vencidas = 0 WHERE fk_object = 3',
  ],
  vencidas: [
    `UPDATE llx_facture f JOIN (SELECT rowid FROM llx_facture WHERE fk_soc = 3 AND fk_statut IN (1, 2) AND type = 0
       ORDER BY rowid LIMIT 2) x ON x.rowid = f.rowid
       SET f.paye = 0, f.fk_statut = 1, f.close_code = NULL, f.date_lim_reglement = '2026-01-15'`,
    `DELETE pf FROM llx_paiement_facture pf JOIN llx_facture f ON f.rowid = pf.fk_facture
      WHERE f.fk_soc = 3 AND f.date_lim_reglement = '2026-01-15'`,
  ],
  sin_clasificacion: [
    'UPDATE llx_societe_extrafields SET clasificacion_tributaria = NULL WHERE fk_object = 3',
  ],
  cupones: [
    `INSERT INTO llx_societe_remise_except (rowid, entity, fk_soc, discount_type, datec, amount_ht, amount_tva, amount_ttc, tva_tx,
       vat_src_code, fk_user, description, multicurrency_code, multicurrency_tx, multicurrency_amount_ht, multicurrency_amount_tva,
       multicurrency_amount_ttc)
     VALUES (9801, 1, 2, 0, '2026-11-01 08:00:00', 8403.36, 1596.64, 10000, 19, '', 1, 'Bono', 'COP', 1, 8403.36, 1596.64, 10000),
            (9802, 1, 2, 0, NULL, 4201.68, 798.32, 5000.333, 19, '', 1, 'Bono 2', 'COP', 1.5, 4201.68, 798.32, 7500.5),
            (9803, 1, 2, 0, '2026-11-02 08:00:00', 100, 19, 119, 19, '', 1, '', 'COP', 1, 100, 19, 119),
            (9804, 1, 2, 0, '2026-11-03 08:00:00', 100, 0, 100, 0, '', 1, '(CREDIT_NOTE)', 'COP', 1, 100, 0, 100)`,
  ],
  lineas: [],
  cotizaciones: [],
  stock: ["DELETE FROM llx_const WHERE name = 'VENTAS_SIN_STOCK'"],
};

// ─── Ejecución ────────────────────────────────────────────────────────────
const [[{ maximo: pagosAntes }]] = (await poolTs.query(
  'SELECT IFNULL(MAX(rowid), 0) AS maximo FROM llx_paiement',
)) as unknown as [Fila[]];
const respuestasDistintas: string[] = [];
let casosCorridos = 0;
for (const [fase, preparacion] of Object.entries(FASES)) {
  for (const sql of preparacion) {
    await poolSp.query(sql);
    await poolTs.query(sql);
  }
  for (const [nombre, entrada] of casos(fase)) {
    horaFija += 7;
    casosCorridos++;
    if (entrada.numFacLocal === SIGUIENTE) {
      const [[m]] = (await poolSp.query(
        `SELECT MAX(CAST(SUBSTRING(ref, 5) AS UNSIGNED)) AS n FROM llx_facture
          WHERE ref LIKE 'MBOY%' AND ref NOT LIKE '%PROV%' AND SUBSTRING(ref, 5, 1) REGEXP '^[0-9]$'`,
      )) as unknown as [Fila[]];
      entrada.consecutivoLocal = Number(m.n) + 1;
      entrada.numFacLocal = `MBOY${Number(m.n) + 1}`;
    }
    const lineasSp = lineasParaSp(entrada.lines);
    const ahora = new Date(horaFija * 1000);
    const parametros = parametrosVentaPos(entrada, lineasSp, ahora);
    const ref = String(entrada.refLocal ?? '');
    const a = await ventaSp(parametros, ref);
    let b: { reason: unknown; responseJson: unknown };
    try {
      b = await nativa.validar(parametros, ref);
    } catch (e) {
      b = { reason: 'EXCEPCION', responseJson: (e as Error).message };
    }
    // Los mensajes de error de MySQL llevan el nombre de la base: se normaliza.
    const sinBase = (v: unknown) =>
      String(v).replaceAll(copiaSp, '<base>').replaceAll(copiaTs, '<base>');
    // H1 (decisión del equipo): en una venta que falla, el procedimiento devuelve el número
    // que liberó; con el contador al final no se consumió ninguno y la referencia es null.
    const h1 = (sp: string, ts: string) =>
      a.reason !== 'OK' && /"ref": null/.test(ts)
        ? sp.replace(/"ref": "[^"]*"/, '"ref": null')
        : sp;
    const igual =
      a.reason === b.reason &&
      h1(sinBase(a.responseJson), sinBase(b.responseJson)) === sinBase(b.responseJson);
    console.log(`${igual ? 'IGUAL   ' : 'DISTINTO'} [${fase}] ${nombre}: ${String(a.reason)}`);
    if (!igual) {
      respuestasDistintas.push(nombre);
      console.log(`   SP: ${String(a.reason)} ${String(a.responseJson)}`);
      console.log(`   TS: ${String(b.reason)} ${String(b.responseJson)}`);
    }
  }
}

// ─── Comparación de tablas ────────────────────────────────────────────────
const IGNORADAS: Record<string, string[]> = { llx_paiement: ['ref'] };
const [pagosRepetidos] = (await poolTs.query(
  `SELECT ref, COUNT(*) AS n FROM llx_paiement WHERE rowid > ? GROUP BY ref HAVING n > 1`,
  [pagosAntes],
)) as unknown as [Fila[]];
console.log(
  `\nB33: ${pagosRepetidos.length === 0 ? 'ninguna referencia de pago repetida' : `${pagosRepetidos.length} referencias repetidas`} entre los pagos nuevos de TypeScript.`,
);
// H3: tareas posteriores a la venta (solo las escribe TypeScript; no se compara).
const TABLA_TAREAS = 'llx_erp_tareas_factura';
const [tareas] = (await poolTs.query(
  `SELECT tipo, estado, COUNT(*) AS n FROM ${TABLA_TAREAS} GROUP BY tipo, estado ORDER BY 1, 2`,
)) as unknown as [Fila[]];
console.log(
  `\nCola H3 (TypeScript): ${tareas.map((f) => `${String(f.tipo)} estado ${String(f.estado)}: ${String(f.n)}`).join('; ') || 'sin tareas'}`,
);
const [noHechas] = (await poolTs.query(
  `SELECT fk_facture, tipo, estado, intentos, ultimo_error FROM ${TABLA_TAREAS} WHERE estado <> 1 ORDER BY rowid`,
)) as unknown as [Fila[]];
for (const f of noHechas) {
  console.log(
    `   pendiente: factura ${String(f.fk_facture)} ${String(f.tipo)} (intentos ${String(f.intentos)}): ${String(f.ultimo_error).slice(0, 160)}`,
  );
}
const [tablas] = (await poolSp.query(
  `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY 1`,
  [copiaSp],
)) as unknown as [Fila[]];
let tablasDistintas = 0;
for (const { t } of tablas) {
  const nombre = String(t);
  if (nombre === TABLA_TAREAS || nombre === 'llx_erp_consecutivos') continue;
  const [[ca]] = (await poolSp.query(`CHECKSUM TABLE \`${nombre}\``)) as unknown as [Fila[]];
  const [[cb]] = (await poolTs.query(`CHECKSUM TABLE \`${nombre}\``)) as unknown as [Fila[]];
  if (String(ca.Checksum) === String(cb.Checksum)) continue;
  tablasDistintas++;
  const [ra] = (await poolSp.query(`SELECT * FROM \`${nombre}\``)) as unknown as [Fila[]];
  const [rb] = (await poolTs.query(`SELECT * FROM \`${nombre}\``)) as unknown as [Fila[]];
  // B33: la venta nativa numera los pagos en orden numérico (diferencia deliberada).
  const ignoradas = IGNORADAS[nombre] ?? [];
  const clave = (f: Fila) =>
    JSON.stringify(Object.fromEntries(Object.entries(f).filter(([k]) => !ignoradas.includes(k))));
  const enA = new Map(ra.map((f) => [clave(f), f]));
  const enB = new Map(rb.map((f) => [clave(f), f]));
  const soloA = [...enA.keys()].filter((k) => !enB.has(k));
  const soloB = [...enB.keys()].filter((k) => !enA.has(k));
  if (soloA.length === 0 && soloB.length === 0 && ra.length === rb.length) {
    console.log(`(${nombre}: igual sin las columnas ignoradas ${ignoradas.join(', ')})`);
    tablasDistintas--;
    continue;
  }
  console.log(
    `\nTABLA DISTINTA ${nombre}: ${ra.length} vs ${rb.length} filas; ${soloA.length} solo SP, ${soloB.length} solo TS`,
  );
  for (const k of soloA.slice(0, 3)) console.log(`   SP: ${k.slice(0, 400)}`);
  for (const k of soloB.slice(0, 3)) console.log(`   TS: ${k.slice(0, 400)}`);
}
console.log(
  `\n${casosCorridos} casos: ${casosCorridos - respuestasDistintas.length} respuestas iguales; ${tablasDistintas} tablas distintas de ${tablas.length}.`,
);

// ─── Cola H3 en la copia de TypeScript (después de comparar: la modifica) ──
// Una tarea ya hecha se reactiva (debe rehacer los asientos sin duplicarlos) y
// las pendientes se adelantan: un reintento cuenta un intento más.
const asientosDe = async (id: unknown) => {
  const [[f]] = (await poolTs.query(
    `SELECT COUNT(*) AS n, IFNULL(SUM(debit), 0) AS d, IFNULL(SUM(credit), 0) AS c
       FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' AND piece_num = ?`,
    [id],
  )) as unknown as [Fila[]];
  return `${String(f.n)} filas, débito ${String(f.d)}, crédito ${String(f.c)}`;
};
const [[hecha]] = (await poolTs.query(
  `SELECT fk_facture FROM ${TABLA_TAREAS} WHERE tipo = 'asientos' AND estado = 1 ORDER BY rowid LIMIT 1`,
)) as unknown as [Fila[]];
const antes = hecha ? await asientosDe(hecha.fk_facture) : '';
await poolTs.query(
  `UPDATE ${TABLA_TAREAS} SET proximo_intento = NOW() - INTERVAL 1 SECOND,
          estado = IF(fk_facture = ? AND tipo = 'asientos', 0, estado)
    WHERE estado = 0 OR (fk_facture = ? AND tipo = 'asientos')`,
  [hecha?.fk_facture ?? 0, hecha?.fk_facture ?? 0],
);
const [[porHacer]] = (await poolTs.query(
  `SELECT COUNT(*) AS n FROM ${TABLA_TAREAS} WHERE estado = 0`,
)) as unknown as [Fila[]];
const cola = new ColaFacturasService(new ConsultasPdoLegado(poolNativa as never), {
  ventaPosNativa: true,
} as never);
const procesadas = await cola.procesarPendientes();
const [[despues]] = (await poolTs.query(
  `SELECT SUM(estado = 0 AND intentos = 2) AS reintentadas, SUM(estado = 0 AND intentos <> 2) AS otras,
          SUM(fk_facture = ? AND tipo = 'asientos' AND estado = 1) AS rehecha
     FROM ${TABLA_TAREAS}`,
  [hecha?.fk_facture ?? 0],
)) as unknown as [Fila[]];
const despuesAsientos = hecha ? await asientosDe(hecha.fk_facture) : '';
console.log(
  `\nCola: ${String(procesadas)} de ${String(porHacer.n)} tareas procesadas; ${String(despues.reintentadas)} pendientes con 2 intentos, ${String(despues.otras)} con otro número.`,
);
console.log(
  `Cola: tarea hecha reactivada (factura ${String(hecha?.fk_facture)}): ${Number(despues.rehecha) === 1 && antes === despuesAsientos ? 'IGUAL' : 'DISTINTO'} (${antes} → ${despuesAsientos}).`,
);
await poolSp.end();
await poolTs.end();
if (poolNativa !== poolTs) await poolNativa.end();
