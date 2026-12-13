import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { colisiones, type NivelSubconsulta, variablePadre } from './subconsulta-modelo';

/**
 * Un nivel de la pestaña «Subconsulta» (_cdRenderNivelSubconsulta de Dolibarr): columnas de
 * referencia, el SQL con sus variables $_PADRE_ y, debajo, el nivel anidado (recursivo).
 */
@Component({
  selector: 'erp-editor-subconsulta',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let n = nivel();
    <div class="nivel" [style.margin-left.rem]="profundidad() * 1.25">
      @if (!n) {
        @if (editable()) {
          <button mat-stroked-button type="button" (click)="crear()">
            <mat-icon>add</mat-icon>
            {{ profundidad() === 0 ? 'Agregar subconsulta' : 'Agregar subconsulta anidada' }}
          </button>
        } @else if (profundidad() === 0) {
          <p class="nota">Esta consulta no tiene subconsulta.</p>
        }
      } @else {
        <div class="cabecera">
          <strong>
            {{
              profundidad() === 0
                ? 'Subconsulta de cada fila del resultado'
                : 'Nivel ' + (profundidad() + 1)
            }}
          </strong>
          <span class="espacio"></span>
          @if (editable()) {
            <button mat-button type="button" (click)="cambio.emit(null)">
              <mat-icon>delete</mat-icon> Quitar este nivel
            </button>
          }
        </div>
        <mat-form-field subscriptSizing="dynamic" class="ancho">
          <mat-label>Columnas de referencia (parámetros), separadas por coma</mat-label>
          <input
            matInput
            placeholder="columna1, columna2"
            [readonly]="!editable()"
            [value]="n.columnas.join(', ')"
            (change)="cambiarColumnas($any($event.target).value)"
          />
        </mat-form-field>
        @if (columnasDisponibles().length) {
          <div class="disponibles">
            <span>Columnas del resultado de arriba:</span>
            @for (c of columnasDisponibles(); track c) {
              <button
                type="button"
                class="chip"
                [class.usada]="n.columnas.includes(c)"
                [disabled]="!editable()"
                (click)="alternar(c)"
              >
                {{ c }}
              </button>
            }
          </div>
        } @else {
          <p class="nota">
            Escriba los nombres EXACTOS de las columnas que devuelve el SQL de arriba.
          </p>
        }
        @if (profundidad() === 0) {
          <p class="nota">
            En una consulta SQL también puede usar un campo del FROM aunque no esté en el SELECT,
            como <code>tabla.columna</code> (ej. <code>s.rowid</code>): se agrega oculto al SQL
            principal y no se muestra en la grilla ni en el PDF.
          </p>
        }
        <mat-form-field subscriptSizing="dynamic" class="ancho">
          <mat-label>SQL de esta subconsulta</mat-label>
          <textarea
            matInput
            rows="6"
            class="sql"
            spellcheck="false"
            placeholder="SELECT … WHERE columna = $_PADRE_NOMBRECOLUMNA"
            [readonly]="!editable()"
            [ngModel]="n.sql"
            (ngModelChange)="
              cambio.emit({ columnas: n.columnas, sql: $event, subconsulta: n.subconsulta })
            "
          ></textarea>
        </mat-form-field>
        @if (!n.columnas.length) {
          <p class="nota">Escriba al menos una columna para generar sus variables.</p>
        } @else if (choques().length) {
          <p class="nota error">
            <mat-icon>warning</mat-icon>
            @for (g of choques(); track $index) {
              {{ g.join(' / ') }} generan la misma variable ($_PADRE_{{ variable(g[0]) }}).
            }
            Renombre una de las columnas o elija otra combinación.
          </p>
        } @else {
          <p class="nota">
            Variables para el SQL (también valen $_WHERE1, $_WHERE2… de los filtros):
            @for (c of n.columnas; track c) {
              <code>$_PADRE_{{ variable(c) }}</code> → {{ c }}{{ $last ? '' : ' · ' }}
            }
          </p>
        }
        <erp-editor-subconsulta
          [nivel]="n.subconsulta"
          [profundidad]="profundidad() + 1"
          [columnasDisponibles]="[]"
          [editable]="editable()"
          (cambio)="cambio.emit({ columnas: n.columnas, sql: n.sql, subconsulta: $event })"
        />
      }
    </div>
  `,
  styles: `
    .nivel {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      margin-top: 0.5rem;
      padding: 0.5rem 0.75rem;
      border-left: 3px solid var(--mat-sys-primary-container);
      border-radius: 0.4rem;
      background: var(--mat-sys-surface-container-lowest);
    }
    .cabecera {
      display: flex;
      align-items: center;
    }
    .espacio {
      flex: 1;
    }
    .ancho {
      width: 100%;
    }
    .sql {
      font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
      font-size: 0.85rem;
    }
    .nota {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem;
      margin: 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      &.error {
        color: var(--mat-sys-error);
      }
    }
    .disponibles {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .chip {
      padding: 0.05rem 0.45rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 1rem;
      background: transparent;
      color: var(--mat-sys-on-surface);
      font-size: 0.75rem;
      cursor: pointer;
      &.usada {
        border-color: var(--mat-sys-primary);
        background: var(--mat-sys-secondary-container);
      }
    }
  `,
})
export class EditorSubconsulta {
  readonly nivel = input<NivelSubconsulta | null>(null);
  readonly profundidad = input(0);
  readonly columnasDisponibles = input<string[]>([]);
  readonly editable = input(true);
  readonly cambio = output<NivelSubconsulta | null>();

  protected readonly choques = computed(() => colisiones(this.nivel()?.columnas ?? []));

  protected variable(c: string): string {
    return variablePadre(c);
  }

  protected crear(): void {
    this.cambio.emit({ columnas: [], sql: '', subconsulta: null });
  }

  protected cambiarColumnas(texto: string): void {
    const n = this.nivel();
    if (!n) return;
    const columnas = texto
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    this.cambio.emit({ ...n, columnas });
  }

  protected alternar(c: string): void {
    const n = this.nivel();
    if (!n) return;
    const columnas = n.columnas.includes(c)
      ? n.columnas.filter((x) => x !== c)
      : [...n.columnas, c];
    this.cambio.emit({ ...n, columnas });
  }
}
