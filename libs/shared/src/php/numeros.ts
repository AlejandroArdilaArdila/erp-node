/**
 * `round($valor, $decimales)` de PHP 8.4: redondea la representación decimal
 * más corta del número (la que imprime PHP), con la mitad alejándose de cero.
 * Así 0.285 → 0.29 y 1.955 → 1.96, donde la aritmética binaria daría 0.28 y 1.95.
 */
export function phpRound(valor: number, decimales = 0): number {
  if (!Number.isFinite(valor) || valor === 0) return valor;
  const negativo = valor < 0;
  const [mantisa, exponenteTexto] = Math.abs(valor).toExponential().split('e');
  const exponente = Number(exponenteTexto);
  const digitos = mantisa.replace('.', '');
  // valor = 0.digitos × 10^(exponente + 1)
  const puntoDecimal = exponente + 1;
  // Cuántos dígitos de `digitos` quedan a la izquierda del corte.
  const corte = puntoDecimal + decimales;
  if (corte < 0) return negativo ? -0 : 0;
  if (corte >= digitos.length) return valor;
  let conservados = corte === 0 ? 0n : BigInt(digitos.slice(0, corte));
  if (Number(digitos[corte]) >= 5) conservados += 1n;
  const resultado = Number(`${conservados}e${puntoDecimal - corte}`);
  return negativo ? -resultado : resultado;
}

/**
 * `number_format($valor, $decimales, $separadorDecimal, $separadorMiles)` de
 * PHP: redondea como `round()` y agrupa los miles.
 */
export function phpNumberFormat(
  valor: number,
  decimales = 0,
  separadorDecimal = '.',
  separadorMiles = ',',
): string {
  const redondeado = phpRound(valor, decimales);
  const texto = Math.abs(redondeado).toFixed(decimales);
  const [entera, fraccion] = texto.split('.');
  const conMiles = entera.replace(/\B(?=(\d{3})+(?!\d))/g, separadorMiles);
  const signo = redondeado < 0 && Number(texto) !== 0 ? '-' : '';
  return signo + conMiles + (fraccion !== undefined ? separadorDecimal + fraccion : '');
}
