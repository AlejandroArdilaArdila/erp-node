import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import {
  DetailRowService,
  GridModule,
  PageService,
  ResizeService,
  SortService,
} from '@syncfusion/ej2-angular-grids';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { GeneradorApi, type ResultadoConsulta } from '../generador-api';
import type { PayloadConsulta, ValorEntrada } from '../generador-modelo';
import { type NivelSubconsulta, valoresPadre } from './subconsulta-modelo';

/**
 * Detalle «Subconsulta» de una fila (_cdSubcCargarNivel de Dolibarr): pide al servidor el SQL de
 * este nivel con los valores de la fila de arriba y lo muestra en una grilla; si el nivel tiene a
 * su vez una subconsulta, cada fila de esta grilla también se expande (un nivel más adentro).
 */
@Component({
  selector: 'erp-detalle-subconsulta',
  imports: [GridModule, MatIconModule, MatProgressBarModule],
  providers: [PageService, SortService, ResizeService, DetailRowService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="detalle" [class.impar]="profundidad() % 2 === 1">
      @if (cargando()) {
        <mat-progress-bar mode="indeterminate" />
      } @else if (error(); as e) {
        <p class="mensaje error"><mat-icon>error</mat-icon> {{ e }}</p>
      } @else if (resultado(); as r) {
        @if (!r.filas.length) {
          <p class="mensaje">Sin resultados para esta fila.</p>
        } @else {
          <ejs-grid
            [dataSource]="filas()"
            [allowPaging]="r.filas.length > 10"
            [pageSettings]="{ pageSize: 10 }"
            [allowSorting]="true"
            [allowResizing]="true"
            [height]="r.filas.length > 10 ? 340 : 'auto'"
            gridLines="Both"
            locale="es"
          >
            <e-columns>
              @for (c of r.columnas; track c.nombre; let j = $index) {
                <e-column
                  [field]="'c' + j"
                  [headerText]="c.nombre"
                  [textAlign]="numerica(c.tipo) ? 'Right' : 'Left'"
                  [width]="140"
                  clipMode="EllipsisWithTooltip"
                />
              }
            </e-columns>
            @if (siguiente(); as n) {
              <ng-template #detailTemplate let-fila>
                <erp-detalle-subconsulta
                  [nivel]="n"
                  [indiceNivel]="indiceNivel() + 1"
                  [profundidad]="profundidad() + 1"
                  [fila]="original(fila)"
                  [payload]="payload()"
                  [idConsulta]="idConsulta()"
                  [entradas]="entradas()"
                />
              </ng-template>
            }
          </ejs-grid>
          @if (r.truncado) {
            <p class="mensaje">Se muestran las primeras {{ r.limite }} filas.</p>
          }
        }
      }
    </div>
  `,
  styles: `
    .detalle {
      padding: 0.4rem 0.75rem 0.6rem 1.5rem;
      background: var(--mat-sys-surface-container-low);
      &.impar {
        background: var(--mat-sys-surface-container);
      }
    }
    .mensaje {
      display: flex;
      align-items: center;
      gap: 0.3rem;
      margin: 0.25rem 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
      &.error {
        color: var(--mat-sys-error);
      }
    }
  `,
})
export class DetalleSubconsulta implements OnInit {
  readonly nivel = input.required<NivelSubconsulta>();
  /** 0 = la subconsulta del resultado principal. */
  readonly indiceNivel = input(0);
  readonly profundidad = input(0);
  /** La fila de arriba, con los nombres de las columnas como claves. */
  readonly fila = input.required<Record<string, unknown>>();
  readonly payload = input.required<PayloadConsulta>();
  readonly idConsulta = input<number | null>(null);
  readonly entradas = input<Record<number, ValorEntrada>>({});

  private readonly api = inject(GeneradorApi);
  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly resultado = signal<ResultadoConsulta | null>(null);
  protected readonly siguiente = computed(() => {
    const n = this.nivel().subconsulta;
    return n && n.sql.trim() && n.columnas.length ? n : null;
  });

  /** Claves c0, c1… (un nombre con punto o espacio confunde a la grilla), con la original. */
  protected readonly filas = computed(() => {
    const r = this.resultado();
    if (!r) return [];
    return r.filas.map((f) => {
      const o: Record<string, unknown> = { __original: f };
      r.columnas.forEach((c, j) => (o[`c${j}`] = f[c.nombre]));
      return o;
    });
  });

  async ngOnInit(): Promise<void> {
    const n = this.nivel();
    if (!n.sql.trim() || !n.columnas.length) {
      this.error.set('Esta subconsulta todavía no está configurada (sección Subconsulta).');
      this.cargando.set(false);
      return;
    }
    try {
      this.resultado.set(
        await this.api.subconsulta({
          payload: this.payload(),
          id: this.idConsulta(),
          nivel: this.indiceNivel(),
          padre: valoresPadre(n.columnas, this.fila()),
          entradas: this.entradas(),
        }),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected original(fila: Record<string, unknown>): Record<string, unknown> {
    return (fila['__original'] as Record<string, unknown>) ?? fila;
  }

  protected numerica(tipo: string | undefined): boolean {
    return tipo === 'int' || tipo === 'decimal';
  }
}
