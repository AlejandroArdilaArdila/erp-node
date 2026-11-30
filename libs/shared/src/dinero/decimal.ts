import { PhpDecimal } from '../php/json.js';

/** Escala de los montos de Dolibarr (DECIMAL/DOUBLE(24,8)). */
const ESCALA = 8;
const FACTOR = 10n ** BigInt(ESCALA);

/** Número decimal en texto: signo, enteros, decimales y exponente opcionales. */
const NUMERO = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
/** Prefijo numérico que `(float)` de PHP 8 toma de un texto. */
const PREFIJO_FLOAT_PHP = /^[ \t\n\r\v\f]*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/;

/**
 * Monto con 8 decimales exactos (BigInt en unidades de 10⁻⁸). Para sumar y
 * restar dinero sin los errores de `float` (ADR 0008). Al pasar de 8
 * decimales redondea "la mitad hacia afuera", como MySQL con DECIMAL.
 */
export class Decimal {
  static readonly CERO = new Decimal(0n);

  private constructor(private readonly unidades: bigint) {}

  /** Texto decimal exacto ('1234.5', '-0.00000001', '1e3'). Error si no es un número. */
  static desdeTexto(texto: string): Decimal {
    const m = NUMERO.exec(texto.trim());
    if (!m || (m[2] === '' && (m[3] ?? '') === '')) {
      throw new Error(`Decimal: "${texto}" no es un número`);
    }
    const [, signo, enteros, decimales = '', exponente = '0'] = m;
    const digitos = BigInt(`${enteros}${decimales}` || '0');
    // valor = digitos × 10^(exp − decimales); en unidades: × 10^(exp − decimales + ESCALA)
    const potencia = Number(exponente) - decimales.length + ESCALA;
    let unidades: bigint;
    if (potencia >= 0) {
      unidades = digitos * 10n ** BigInt(potencia);
    } else {
      const divisor = 10n ** BigInt(-potencia);
      unidades = digitos / divisor;
      if ((digitos % divisor) * 2n >= divisor) unidades += 1n;
    }
    return new Decimal(signo === '-' ? -unidades : unidades);
  }

  /**
   * `(float) $valor` de PHP llevado a decimal exacto: números (por su
   * representación más corta), textos con prefijo numérico ('12abc' → 12),
   * booleanos, y arrays (1 si tienen elementos, como PHP); lo demás vale 0.
   */
  static desdeValorPhp(valor: unknown): Decimal {
    if (valor instanceof PhpDecimal) return Decimal.desdeValorPhp(valor.valor);
    if (typeof valor === 'number') {
      return Number.isFinite(valor) ? Decimal.desdeTexto(String(valor)) : Decimal.CERO;
    }
    if (typeof valor === 'bigint') return new Decimal(valor * FACTOR);
    if (valor === true) return new Decimal(FACTOR);
    if (typeof valor === 'string') {
      const m = PREFIJO_FLOAT_PHP.exec(valor);
      return m ? Decimal.desdeTexto(m[1]) : Decimal.CERO;
    }
    if (valor instanceof Map) return valor.size > 0 ? new Decimal(FACTOR) : Decimal.CERO;
    if (Array.isArray(valor)) return valor.length > 0 ? new Decimal(FACTOR) : Decimal.CERO;
    return Decimal.CERO;
  }

  /** `round($valor, $decimales)` de PHP: la mitad se aleja de cero. */
  redondear(decimales: number): Decimal {
    const divisor = 10n ** BigInt(ESCALA - decimales);
    const abs = this.unidades < 0n ? -this.unidades : this.unidades;
    let cociente = abs / divisor;
    if ((abs % divisor) * 2n >= divisor) cociente += 1n;
    const unidades = cociente * divisor;
    return new Decimal(this.unidades < 0n ? -unidades : unidades);
  }

  /** Valor absoluto. */
  absoluto(): Decimal {
    return this.unidades < 0n ? new Decimal(-this.unidades) : this;
  }

  /** true si es mayor que `otro`. */
  mayorQue(otro: Decimal): boolean {
    return this.unidades > otro.unidades;
  }

  sumar(otro: Decimal): Decimal {
    return new Decimal(this.unidades + otro.unidades);
  }

  restar(otro: Decimal): Decimal {
    return new Decimal(this.unidades - otro.unidades);
  }

  /** Producto exacto, redondeado a 8 decimales (la mitad se aleja de cero). */
  multiplicar(otro: Decimal): Decimal {
    return new Decimal(dividirRedondeando(this.unidades * otro.unidades, FACTOR));
  }

  /** Cociente redondeado a 8 decimales (la mitad se aleja de cero). Error si `otro` es cero. */
  dividir(otro: Decimal): Decimal {
    if (otro.unidades === 0n) throw new Error('Decimal: división por cero');
    return new Decimal(dividirRedondeando(this.unidades * FACTOR, otro.unidades));
  }

  /** Texto sin ceros de sobra: '1234.5', '-3', '0'. */
  toString(): string {
    const negativo = this.unidades < 0n;
    const abs = negativo ? -this.unidades : this.unidades;
    const enteros = (abs / FACTOR).toString();
    const decimales = (abs % FACTOR).toString().padStart(ESCALA, '0').replace(/0+$/, '');
    const texto = decimales === '' ? enteros : `${enteros}.${decimales}`;
    return negativo && texto !== '0' ? `-${texto}` : texto;
  }

  /**
   * Número para la respuesta JSON. Con 8 decimales y montos menores a 10⁷
   * el double conserva el valor exacto; más allá, el más cercano.
   */
  aNumero(): number {
    return Number(this.toString());
  }
}

/** a / b en enteros, con la mitad alejándose de cero. */
function dividirRedondeando(a: bigint, b: bigint): bigint {
  const negativo = a < 0n !== b < 0n;
  const absA = a < 0n ? -a : a;
  const absB = b < 0n ? -b : b;
  let cociente = absA / absB;
  if ((absA % absB) * 2n >= absB) cociente += 1n;
  return negativo ? -cociente : cociente;
}
