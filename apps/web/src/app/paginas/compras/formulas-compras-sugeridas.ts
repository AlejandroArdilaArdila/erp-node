import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  ComprasSugeridasApi,
  type FormulaPedido,
  type ProveedorFormula,
} from './compras-sugeridas-api';

/**
 * Fórmulas de pedido por proveedor (pestaña "Fórmulas" de integros): la sugerencia de los productos
 * cuyo mejor precio es de ese proveedor pasa a ser la rotación mensual × el factor, menos lo que hay
 * y lo que viene. Cambiar la de una fila la guarda; "Aplicar a los elegidos" la pone en varios.
 *
 * Teclas: B buscar; T elegir todos; E la fórmula para los elegidos.
 */
@Component({
  selector: 'erp-formulas-compras-sugeridas',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="formulas" aria-label="Fórmulas de pedido por proveedor">
      <p class="ayuda">
        Sin fórmula, la sugerencia usa el stock deseado del producto. Con fórmula: rotación mensual ×
        factor − inventario − lo que viene en órdenes abiertas (aplica a los productos cuyo mejor
        precio es de ese proveedor).
      </p>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <div class="fila">
        <mat-form-field subscriptSizing="dynamic" class="ancho">
          <mat-icon matIconPrefix>search</mat-icon>
          <input
            matInput
            erpAtajo="B"
            erpAtajoEtiqueta="Buscar proveedor"
            placeholder="Proveedor (nombre o código)"
            [ngModel]="q()"
            (ngModelChange)="buscar($event)"
          />
        </mat-form-field>
      </div>
      @if (puedeEditar()) {
        <div class="fila">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Fórmula para los elegidos</mat-label>
            <mat-select
              erpAtajo="E"
              erpAtajoEtiqueta="Fórmula para los elegidos"
              [ngModel]="masiva()"
              (ngModelChange)="masiva.set($event)"
            >
              <mat-option value="">Sin configurar</mat-option>
              @for (f of formulas(); track f.codigo) {
                <mat-option [value]="f.codigo">{{ f.etiqueta }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <button
            mat-flat-button
            (click)="aplicarElegidos()"
            [disabled]="elegidos().size === 0 || masiva() === null || ocupado()"
          >
            Aplicar a {{ elegidos().size }} {{ elegidos().size === 1 ? 'proveedor' : 'proveedores' }}
          </button>
        </div>
      }
      <table class="tabla">
        <thead>
          <tr>
            @if (puedeEditar()) {
              <th>
                <mat-checkbox
                  erpAtajo="T"
                  erpAtajoEtiqueta="Elegir todos"
                  [checked]="todos()"
                  [indeterminate]="elegidos().size > 0 && !todos()"
                  (change)="elegirTodos($event.checked)"
                  aria-label="Elegir todos"
                />
              </th>
            }
            <th>Proveedor</th>
            <th class="num">Productos</th>
            <th>Fórmula de pedido</th>
          </tr>
        </thead>
        <tbody>
          @for (p of filas(); track p.id) {
            <tr>
              @if (puedeEditar()) {
                <td>
                  <mat-checkbox
                    [checked]="elegidos().has(p.id)"
                    (change)="elegir(p.id, $event.checked)"
                    [attr.aria-label]="'Elegir ' + p.nombre"
                  />
                </td>
              }
              <td>
                {{ p.nombre }}
                @if (p.codigo) {
                  <span class="pista">{{ p.codigo }}</span>
                }
              </td>
              <td class="num">{{ p.productos }}</td>
              <td>
                @if (puedeEditar()) {
                  <select
                    class="select"
                    [ngModel]="p.formula"
                    (ngModelChange)="guardar([p.id], $event)"
                    [disabled]="ocupado()"
                    [attr.aria-label]="'Fórmula de ' + p.nombre"
                  >
                    <option value="">Sin configurar</option>
                    @for (f of formulas(); track f.codigo) {
                      <option [value]="f.codigo">{{ f.etiqueta }}</option>
                    }
                  </select>
                } @else {
                  {{ etiqueta(p.formula) }}
                }
              </td>
            </tr>
          } @empty {
            <tr>
              <td [attr.colspan]="puedeEditar() ? 4 : 3" class="vacio">
                Sin proveedores con precios de proveedor.
              </td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
  styles: `
    .formulas {
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      gap: 0.5rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .ancho {
      flex: 1;
      min-width: 18rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .num {
      text-align: right;
    }
    .pista {
      display: block;
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .select {
      font: inherit;
      padding: 0.2rem;
      background: var(--mat-sys-surface);
      color: inherit;
      border: 1px solid var(--mat-sys-outline);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class FormulasComprasSugeridas implements OnInit {
  private readonly api = inject(ComprasSugeridasApi);
  readonly puedeEditar = input(false);
  /** Se guardó alguna fórmula: la grilla se recalcula. */
  readonly cambiado = output<void>();

  protected readonly q = signal('');
  protected readonly filas = signal<ProveedorFormula[]>([]);
  protected readonly formulas = signal<readonly FormulaPedido[]>([]);
  protected readonly elegidos = signal<ReadonlySet<number>>(new Set());
  protected readonly masiva = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly todos = computed(
    () => this.filas().length > 0 && this.filas().every((p) => this.elegidos().has(p.id)),
  );
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected etiqueta(codigo: string): string {
    return this.formulas().find((f) => f.codigo === codigo)?.etiqueta ?? 'Sin configurar';
  }

  protected buscar(q: string): void {
    this.q.set(q);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.cargar(), 300);
  }

  private async cargar(): Promise<void> {
    const n = ++this.peticion;
    try {
      const r = await this.api.formulas(this.q().trim());
      if (n !== this.peticion) return;
      this.formulas.set(r.formulas);
      this.filas.set(r.proveedores);
      const visibles = new Set(r.proveedores.map((p) => p.id));
      this.elegidos.update((s) => new Set([...s].filter((id) => visibles.has(id))));
      this.error.set(null);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected elegir(id: number, si: boolean): void {
    this.elegidos.update((s) => {
      const n = new Set(s);
      if (si) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  protected elegirTodos(si: boolean): void {
    this.elegidos.set(si ? new Set(this.filas().map((p) => p.id)) : new Set());
  }

  protected aplicarElegidos(): void {
    const f = this.masiva();
    if (f === null || this.elegidos().size === 0) return;
    void this.guardar([...this.elegidos()], f);
  }

  protected async guardar(proveedores: number[], formula: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.guardarFormulas(proveedores, formula);
      this.cambiado.emit();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      await this.cargar();
    } finally {
      this.ocupado.set(false);
    }
  }
}
