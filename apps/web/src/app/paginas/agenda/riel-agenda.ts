import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Atajo } from '../../nucleo/atajos/atajo';
import type { CategoriaAgenda } from './agenda-api';
import { semanasMes, tituloPeriodo } from './calendario';
import { colorCategoria } from './colores-agenda';

/** Riel izquierdo de la agenda: mes pequeño, pendientes del usuario y categorías (con su conteo). */
@Component({
  selector: 'erp-riel-agenda',
  imports: [Atajo, DecimalPipe, MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
        <section class="mini" aria-label="Mes">
          <div class="mini-cabecera">
            <button mat-icon-button type="button" aria-label="Mes anterior" (click)="moverMes.emit(-1)">
              <mat-icon>chevron_left</mat-icon>
            </button>
            <strong>{{ titulo() }}</strong>
            <button mat-icon-button type="button" aria-label="Mes siguiente" (click)="moverMes.emit(1)">
              <mat-icon>chevron_right</mat-icon>
            </button>
          </div>
          <div class="mini-grilla">
            @for (n of nombresDias; track n) {
              <span class="mini-nombre">{{ n[0] }}</span>
            }
            @for (semana of semanas(); track semana[0]) {
              @for (d of semana; track d) {
                <button
                  type="button"
                  class="mini-dia"
                  [class.fuera]="d.slice(0, 7) !== mes().slice(0, 7)"
                  [class.hoy]="d === hoy()"
                  [class.elegido]="enPeriodo(d)"
                  [attr.aria-label]="d"
                  (click)="elegirDia.emit(d)"
                >
                  {{ +d.slice(8) }}
                  @if (diasConEventos().has(d)) {
                    <i class="punto"></i>
                  }
                </button>
              }
            }
          </div>
        </section>

        <section class="pendientes" aria-label="Pendientes">
          <h3>Mis pendientes</h3>
          <div class="pendiente vencidos">
            <mat-icon>warning</mat-icon>
            <span>Vencidos</span><strong>{{ pendientes().vencidos | number }}</strong>
          </div>
          <div class="pendiente hoy">
            <mat-icon>today</mat-icon>
            <span>Hoy</span><strong>{{ pendientes().hoy | number }}</strong>
          </div>
          <div class="pendiente proximos">
            <mat-icon>date_range</mat-icon>
            <span>Próximos 7 días</span
            ><strong>{{ pendientes().proximos | number }}</strong>
          </div>
        </section>

        <section class="leyenda" aria-label="Categorías">
          <h3>Eventos</h3>
          @for (c of categoriasManuales(); track c.clave) {
            <button
              type="button"
              class="categoria"
              [class.apagada]="ocultas().has(c.clave)"
              [style.--color]="color(c.clave)"
              (click)="alternar.emit(c.clave)"
            >
              <i class="muestra"></i>
              <span>{{ c.nombre }}</span>
              <small>{{ conteo().get(c.clave) ?? 0 }}</small>
            </button>
          }
          <h3 class="con-interruptor">
            Automáticos
            <button
              mat-button
              type="button"
              erpAtajo="A"
              erpAtajoEtiqueta="Automáticos"
              (click)="alternarAutomaticos.emit()"
            >
              {{ verAutomaticos() ? 'Ocultar' : 'Mostrar' }}
            </button>
          </h3>
          @if (verAutomaticos()) {
            @for (c of categoriasAutomaticas(); track c.clave) {
              <button
                type="button"
                class="categoria"
                [class.apagada]="ocultas().has(c.clave)"
                [style.--color]="color(c.clave)"
                (click)="alternar.emit(c.clave)"
              >
                <i class="muestra"></i>
                <span>{{ c.nombre }}</span>
                <small>{{ conteo().get(c.clave) ?? 0 | number }}</small>
              </button>
            }
          }
        </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      width: 15.5rem;
      flex: 0 0 auto;
      overflow-y: auto;
    }
    h3 {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin: 0 0 0.4rem;
      font-size: 0.75rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    .con-interruptor {
      margin-top: 0.75rem !important;
    }
    .mini-cabecera {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .mini-cabecera strong {
      font-size: 0.95rem;
      white-space: nowrap;
    }
    .mini-grilla {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      gap: 2px;
      text-align: center;
    }
    .mini-nombre {
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
      padding-bottom: 0.2rem;
    }
    .mini-dia {
      position: relative;
      aspect-ratio: 1;
      border: 0;
      border-radius: 50%;
      background: none;
      color: inherit;
      font: inherit;
      font-size: 0.8rem;
      cursor: pointer;
    }
    .mini-dia:hover {
      background: var(--mat-sys-surface-container-high);
    }
    .mini-dia.fuera {
      color: var(--mat-sys-outline);
    }
    .mini-dia.elegido {
      background: color-mix(in srgb, var(--mat-sys-primary) 14%, transparent);
    }
    .mini-dia.hoy {
      background: var(--mat-sys-primary);
      color: var(--mat-sys-on-primary);
      font-weight: 600;
    }
    .punto {
      position: absolute;
      left: 50%;
      bottom: 2px;
      width: 4px;
      height: 4px;
      margin-left: -2px;
      border-radius: 50%;
      background: var(--mat-sys-primary);
    }
    .mini-dia.hoy .punto {
      background: var(--mat-sys-on-primary);
    }
    .pendientes {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .pendiente {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.45rem 0.6rem;
      border-left: 4px solid var(--c);
      background: color-mix(in srgb, var(--c) 9%, var(--mat-sys-surface));
    }
    .pendiente mat-icon {
      color: var(--c);
    }
    .pendiente span {
      flex: 1;
    }
    .pendiente strong {
      font-size: 1.1rem;
    }
    .vencidos {
      --c: var(--mat-sys-error);
    }
    .hoy.pendiente {
      --c: var(--mat-sys-primary);
    }
    .proximos {
      --c: #00897b;
    }
    .leyenda {
      display: flex;
      flex-direction: column;
    }
    .categoria {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.3rem 0.25rem;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      font-size: 0.9rem;
      text-align: left;
      cursor: pointer;
    }
    .categoria:hover {
      background: var(--mat-sys-surface-container);
    }
    .categoria span {
      flex: 1;
    }
    .categoria small {
      color: var(--mat-sys-on-surface-variant);
    }
    .muestra {
      width: 0.85rem;
      height: 0.85rem;
      background: var(--color);
      border: 2px solid var(--color);
    }
    .categoria.apagada {
      opacity: 0.5;
    }
    .categoria.apagada .muestra {
      background: transparent;
    }
  `,
})
export class RielAgenda {
  readonly hoy = input.required<string>();
  /** Un día del mes que se muestra. */
  readonly mes = input.required<string>();
  /** Días resaltados (semana o día elegido); null en mes y lista. */
  readonly rango = input<{ desde: string; hasta: string } | null>(null);
  readonly diasConEventos = input.required<ReadonlySet<string>>();
  readonly pendientes = input.required<{ vencidos: number; hoy: number; proximos: number }>();
  readonly categoriasManuales = input.required<CategoriaAgenda[]>();
  readonly categoriasAutomaticas = input.required<CategoriaAgenda[]>();
  readonly ocultas = input.required<ReadonlySet<string>>();
  readonly conteo = input.required<ReadonlyMap<string, number>>();
  readonly verAutomaticos = input.required<boolean>();

  readonly elegirDia = output<string>();
  readonly moverMes = output<1 | -1>();
  readonly alternar = output<string>();
  readonly alternarAutomaticos = output<void>();

  protected readonly nombresDias = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  protected readonly semanas = computed(() => semanasMes(this.mes()));
  protected readonly titulo = computed(() => tituloPeriodo('mes', this.mes()));

  protected enPeriodo(d: string): boolean {
    const r = this.rango();
    return !!r && r.desde <= d && d <= r.hasta;
  }

  protected color(clave: string): string {
    return colorCategoria(clave);
  }
}
