import { ChangeDetectionStrategy, Component, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

export interface OpcionBusqueda {
  valor: string;
  texto: string;
}

/**
 * Campo con sugerencias del servidor (terceros, cuentas del PUC). `texto` es lo escrito; al elegir
 * una sugerencia queda su `valor` (cuentas: el código) o su `texto` (terceros: el nombre) según
 * `mostrar`, y se emite `elegir`. Borrar el campo emite `elegir(null)`.
 */
@Component({
  selector: 'erp-campo-buscar',
  imports: [FormsModule, MatAutocompleteModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-form-field class="ancho">
      <mat-label>{{ etiqueta() }}</mat-label>
      <input
        matInput
        [name]="etiqueta()"
        [ngModel]="texto()"
        (ngModelChange)="escribir($event)"
        [matAutocomplete]="lista"
        [disabled]="deshabilitado()"
        autocomplete="off"
      />
      <mat-autocomplete
        #lista="matAutocomplete"
        [displayWith]="mostrarOpcion"
        (optionSelected)="seleccionar($event.option.value)">
        @for (o of opciones(); track o.valor) {
          <mat-option [value]="o">{{ o.texto }}</mat-option>
        }
      </mat-autocomplete>
      @if (ayuda()) {
        <mat-hint>{{ ayuda() }}</mat-hint>
      }
    </mat-form-field>
  `,
  styles: `
    :host {
      display: block;
    }
    .ancho {
      width: 100%;
    }
  `,
})
export class CampoBuscar {
  readonly etiqueta = input.required<string>();
  readonly buscar = input.required<(q: string) => Promise<OpcionBusqueda[]>>();
  readonly mostrar = input<'valor' | 'texto'>('texto');
  readonly ayuda = input<string | null>(null);
  readonly deshabilitado = input(false);
  readonly texto = model('');
  readonly elegir = output<OpcionBusqueda | null>();

  protected readonly opciones = signal<OpcionBusqueda[]>([]);
  protected readonly mostrarOpcion = (o: string | OpcionBusqueda | null): string =>
    o === null ? '' : typeof o === 'string' ? o : this.mostrar() === 'valor' ? o.valor : o.texto;
  private peticion = 0;

  protected async escribir(v: string | OpcionBusqueda): Promise<void> {
    if (typeof v !== 'string') return;
    this.texto.set(v);
    if (v.trim() === '') {
      this.opciones.set([]);
      this.elegir.emit(null);
      return;
    }
    if (v.trim().length < 2) return;
    const n = ++this.peticion;
    try {
      const r = await this.buscar()(v.trim());
      if (n === this.peticion) this.opciones.set(r);
    } catch {
      if (n === this.peticion) this.opciones.set([]);
    }
  }

  protected seleccionar(o: OpcionBusqueda): void {
    this.texto.set(this.mostrar() === 'valor' ? o.valor : o.texto);
    this.elegir.emit(o);
  }
}
