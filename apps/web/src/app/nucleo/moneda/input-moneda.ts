import { Directive, ElementRef, forwardRef, inject } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { aModelo, desdeModelo, enmascarar, posicionTras, significativosAntes } from './mascara-moneda';

/**
 * Caja de dinero con máscara: muestra "1.234.567,89" mientras se escribe (miles con punto, decimales
 * con coma) y entrega al modelo el texto decimal de la API ("1234567.89"; vacío: sin valor).
 * Alineada a la derecha. El punto del teclado numérico escribe la coma decimal.
 *
 * Uso: `<input erpMoneda [ngModel]="valor" (ngModelChange)="valor.set($event)" />` (también con
 * matInput o formControl).
 */
@Directive({
  selector: 'input[erpMoneda]',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => InputMoneda), multi: true }],
  host: {
    inputmode: 'decimal',
    autocomplete: 'off',
    style: 'text-align: right; font-variant-numeric: tabular-nums',
    '(input)': 'alEscribir()',
    '(keydown)': 'tecla($event)',
    '(blur)': 'tocado()',
  },
})
export class InputMoneda implements ControlValueAccessor {
  private readonly input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private cambio: (v: string) => void = () => undefined;
  protected tocado: () => void = () => undefined;

  writeValue(valor: string | number | null | undefined): void {
    this.input.value = desdeModelo(valor);
  }

  registerOnChange(fn: (v: string) => void): void {
    this.cambio = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.tocado = fn;
  }

  setDisabledState(deshabilitada: boolean): void {
    this.input.disabled = deshabilitada;
  }

  /** El punto (teclado numérico) escribe la coma decimal; una segunda coma no se escribe. */
  protected tecla(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== '.' && e.key !== ',')) return;
    e.preventDefault();
    const { value, selectionStart: ini, selectionEnd: fin } = this.input;
    const a = ini ?? value.length;
    const b = fin ?? a;
    if (value.slice(0, a).concat(value.slice(b)).includes(',')) return;
    this.input.setRangeText(',', a, b, 'end');
    this.alEscribir();
  }

  /** Reaplica la máscara dejando el cursor tras los mismos dígitos. */
  protected alEscribir(): void {
    const escrito = this.input.value;
    const n = significativosAntes(escrito, this.input.selectionStart ?? escrito.length);
    const mascara = enmascarar(escrito);
    if (mascara !== escrito) {
      this.input.value = mascara;
      const pos = posicionTras(mascara, n);
      this.input.setSelectionRange(pos, pos);
    }
    this.cambio(aModelo(mascara));
  }
}
