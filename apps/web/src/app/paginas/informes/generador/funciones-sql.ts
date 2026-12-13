/**
 * Catálogo de funciones SQL del editor (CATALOGO_FUNCIONES de consulta_dinamica.js, con
 * getEntity del modo SQL de Dolibarr). Cada plantilla se inserta donde está el cursor.
 */
export interface FuncionSql {
  nombre: string;
  descripcion: string;
  plantilla: string;
}

export interface GrupoFuncionesSql {
  categoria: string;
  icono: string;
  funciones: FuncionSql[];
}

const f = (nombre: string, descripcion: string, plantilla: string): FuncionSql => ({
  nombre,
  descripcion,
  plantilla,
});

export const FUNCIONES_SQL: GrupoFuncionesSql[] = [
  {
    categoria: 'Especiales',
    icono: 'auto_awesome',
    funciones: [
      f('getEntity', 'Entidades del objeto (se resuelve al ejecutar)', "getEntity('product')"),
      f('FORMAT', 'Número con separadores', 'FORMAT(total_ttc, 2)'),
      f('DATE_FORMAT', 'Fecha como texto', "DATE_FORMAT(datef, '%d/%m/%Y')"),
    ],
  },
  {
    categoria: 'Fechas',
    icono: 'calendar_month',
    funciones: [
      f('YEAR', 'Año de la fecha', 'YEAR(date_creation)'),
      f('MONTH', 'Mes (1-12)', 'MONTH(date_creation)'),
      f('DAY', 'Día del mes', 'DAY(date_creation)'),
      f('DATE_ADD', 'Sumar intervalo', 'DATE_ADD(date_creation, INTERVAL 1 DAY)'),
      f('DATE_SUB', 'Restar intervalo', 'DATE_SUB(date_creation, INTERVAL 7 DAY)'),
      f('DATEDIFF', 'Diferencia en días', 'DATEDIFF(fecha_fin, fecha_inicio)'),
      f('NOW', 'Fecha y hora actual', 'NOW()'),
      f('CURDATE', 'Fecha de hoy', 'CURDATE()'),
      f('DATE_FORMAT', 'Formatear', "DATE_FORMAT(date_creation, '%d/%m/%Y')"),
      f('WEEK', 'Semana del año', 'WEEK(date_creation)'),
      f('HOUR', 'Hora', 'HOUR(tms)'),
    ],
  },
  {
    categoria: 'Texto',
    icono: 'text_fields',
    funciones: [
      f('CONCAT', 'Unir textos', "CONCAT(ref, ' - ', nom)"),
      f('CONCAT_WS', 'Unir con separador', "CONCAT_WS(', ', firstname, lastname)"),
      f('UPPER', 'MAYÚSCULAS', 'UPPER(nom)'),
      f('LOWER', 'minúsculas', 'LOWER(nom)'),
      f('SUBSTRING', 'Cortar texto', 'SUBSTRING(nom, 1, 10)'),
      f('LEFT', 'N caracteres desde la izquierda', 'LEFT(nom, 3)'),
      f('RIGHT', 'N caracteres desde la derecha', 'RIGHT(nom, 3)'),
      f('LENGTH', 'Largo del texto', 'LENGTH(nom)'),
      f('TRIM', 'Quitar espacios', 'TRIM(nom)'),
      f('REPLACE', 'Reemplazar', "REPLACE(nom, 'SA', 'S.A.')"),
    ],
  },
  {
    categoria: 'Condicional',
    icono: 'call_split',
    funciones: [
      f('IF', 'Si-entonces-si no', "IF(status=1, 'Activo', 'Inactivo')"),
      f('IFNULL', 'Valor si es NULL', "IFNULL(nom, 'sin nombre')"),
      f('COALESCE', 'Primer valor no NULL', 'COALESCE(alias, nom, ref)'),
      f(
        'CASE',
        'Varias condiciones',
        "CASE WHEN status=0 THEN 'Borrador' WHEN status=1 THEN 'Validado' ELSE 'Otro' END",
      ),
      f('NULLIF', 'NULL si son iguales', 'NULLIF(valor, 0)'),
    ],
  },
  {
    categoria: 'Números',
    icono: 'calculate',
    funciones: [
      f('ROUND', 'Redondear', 'ROUND(total, 2)'),
      f('ABS', 'Valor absoluto', 'ABS(total)'),
      f('CEIL', 'Redondear hacia arriba', 'CEIL(total)'),
      f('FLOOR', 'Redondear hacia abajo', 'FLOOR(total)'),
      f('MOD', 'Resto de la división', 'MOD(cantidad, 2)'),
      f('POW', 'Potencia', 'POW(base, 2)'),
    ],
  },
  {
    categoria: 'Agregados',
    icono: 'functions',
    funciones: [
      f('SUM', 'Suma', 'SUM(total)'),
      f('AVG', 'Promedio', 'AVG(total)'),
      f('COUNT', 'Cantidad', 'COUNT(*)'),
      f('COUNT DISTINCT', 'Cantidad de distintos', 'COUNT(DISTINCT fk_soc)'),
      f('MIN', 'Mínimo', 'MIN(total)'),
      f('MAX', 'Máximo', 'MAX(total)'),
      f('GROUP_CONCAT', 'Unir el grupo', "GROUP_CONCAT(nom SEPARATOR ', ')"),
    ],
  },
  {
    categoria: 'Ejemplos útiles',
    icono: 'star',
    funciones: [
      f('Días desde', 'Antigüedad en días', 'DATEDIFF(NOW(), date_creation)'),
      f('Nombre completo', 'Concatenar nombre', "CONCAT(firstname, ' ', lastname)"),
      f(
        'Estado texto',
        'Traducir estado',
        "CASE WHEN status=0 THEN 'Borrador' WHEN status=1 THEN 'Validado' ELSE 'Cerrado' END",
      ),
      f('Total con IVA', 'Sumar 19 %', 'ROUND(total_neto * 1.19, 2)'),
      f('Mes-Año', 'Formato mes/año', "DATE_FORMAT(date_creation, '%m-%Y')"),
    ],
  },
];
