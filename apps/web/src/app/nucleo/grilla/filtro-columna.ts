import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DateRangePicker, type RangeEventArgs } from '@syncfusion/ej2-calendars';
import {
  type FiltroColumna,
  type FiltrosGrilla,
  OPERADORES,
  type OperadorFiltro,
  type TipoFiltro,
} from './filtros';

/** Opción de un filtro de lista. */
export interface OpcionFiltro {
  valor: string;
  texto: string;
}

const dos = (n: number) => String(n).padStart(2, '0');
const aIso = (d: Date | null | undefined) =>
  d ? `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}` : null;
const deIso = (s: string | null | undefined) => {
  if (!s) return null;
  const [a, m, d] = s.split('-').map(Number);
  return new Date(a ?? 0, (m ?? 1) - 1, d ?? 1);
};
const corta = (s: string | null) =>
  s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';

/**
 * Filtro de una columna, para la fila de filtros de una grilla (`#filterTemplate` de Syncfusion):
 *  - texto y números: caja subrayada con el operador a la derecha (lupa = contiene, "=", ">"…);
 *    el operador se elige en un menú;
 *  - fechas: selector de rango de Syncfusion (dos meses, inicio → fin, Cancelar / Aplicar), con
 *    la fecha de inicio y la de fin en dos líneas;
 *  - listas: elegir uno o varios valores.
 * Una "x" quita el filtro. Escribe en `filtros` (no usa el filtrado propio de Syncfusion).
 *
 *   <ng-template #filterTemplate>
 *     <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
 *   </ng-template>
 */
@Component({
  selector: 'erp-filtro-columna',
  imports: [MatCheckboxModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // La fila de filtros de Syncfusion escucha el teclado para filtrar por su cuenta: no le llega.
  host: {
    '(keydown)': '$event.stopPropagation()',
    '(keyup)': '$event.stopPropagation()',
    '(keypress)': '$event.stopPropagation()',
    '(input)': '$event.stopPropagation()',
    '[class.activo]': 'activo()',
    '[class.es-fecha]': "tipo() === 'fecha'",
  },
  template: `
    <div class="contenido">
      @switch (tipo()) {
        @case ('fecha') {
          <div class="fecha">
            <input #rango [attr.aria-label]="'Filtrar ' + campo() + ' por fechas'" />
            @if (filtroFecha(); as f) {
              <span class="lineas" aria-hidden="true" (click)="abrirCalendario()">
                <span
                  ><b>De</b> <em class="desde">{{ f.desde ? corta(f.desde) : '—' }}</em></span
                >
                <span
                  ><b>A</b> <em class="hasta">{{ f.hasta ? corta(f.hasta) : '—' }}</em></span
                >
              </span>
            }
          </div>
        }
        @case ('lista') {
          <button type="button" class="lista" [matMenuTriggerFor]="menuLista">
            <span [class.vacio]="!filtroLista()">{{ resumenLista() }}</span>
            <mat-icon>arrow_drop_down</mat-icon>
          </button>
          <mat-menu #menuLista="matMenu" class="menu-filtro">
            @for (o of opciones(); track o.valor) {
              <div
                mat-menu-item
                role="menuitemcheckbox"
                [attr.aria-checked]="marcado(o.valor)"
                (click)="$event.stopPropagation(); alternar(o.valor)"
              >
                <mat-checkbox [checked]="marcado(o.valor)" (click)="$event.preventDefault()">
                  {{ o.texto }}
                </mat-checkbox>
              </div>
            }
          </mat-menu>
        }
        @default {
          <input
            #caja
            class="caja"
            [type]="tipo() === 'numero' ? 'number' : 'text'"
            [value]="entrada()"
            (input)="entrada.set(caja.value); escribir()"
            [attr.aria-label]="'Filtrar ' + campo()"
          />
          @if (operador() === 'entre') {
            <span class="y">y</span>
            <input
              #hastaCaja
              class="caja"
              type="number"
              [value]="entradaHasta()"
              (input)="entradaHasta.set(hastaCaja.value); escribir()"
              aria-label="Hasta"
            />
          }
        }
      }
    </div>
    <div class="iconos">
      @if (tipo() === 'texto' || tipo() === 'numero') {
        <button
          type="button"
          class="icono operador"
          [matMenuTriggerFor]="menuOperador"
          [matTooltip]="operadorActual().texto"
          [attr.aria-label]="'Condición: ' + operadorActual().texto"
        >
          @if (operadorActual().icono; as i) {
            <mat-icon>{{ i }}</mat-icon>
          } @else {
            <span class="simbolo">{{ operadorActual().simbolo }}</span>
          }
        </button>
        <mat-menu #menuOperador="matMenu" class="menu-filtro menu-operador">
          @for (o of operadores(); track o.id) {
            <button
              mat-menu-item
              type="button"
              [class.elegido]="o.id === operador()"
              [attr.aria-current]="o.id === operador()"
              (click)="elegirOperador(o.id)"
            >
              @if (o.icono) {
                <mat-icon>{{ o.icono }}</mat-icon>
              } @else {
                <span class="simbolo-menu">{{ o.simbolo }}</span>
              }
              <span>{{ o.texto }}</span>
            </button>
          }
        </mat-menu>
      } @else if (tipo() === 'fecha') {
        <button
          type="button"
          class="icono"
          matTooltip="Elegir fechas"
          [attr.aria-label]="'Elegir fechas de ' + campo()"
          (click)="abrirCalendario()"
        >
          <mat-icon>calendar_month</mat-icon>
        </button>
      }
      @if (activo()) {
        <button
          type="button"
          class="icono quitar"
          (click)="quitar()"
          matTooltip="Quitar filtro"
          [attr.aria-label]="'Quitar filtro de ' + campo()"
        >
          <mat-icon>close</mat-icon>
        </button>
      }
    </div>
  `,
  styles: `
    /* Contenido subrayado a la izquierda; a la derecha, en columna, el icono de la condición o el
       calendario y debajo la X para quitar el filtro (igual en todas las grillas). */
    :host {
      display: flex;
      align-items: center;
      gap: 4px;
      width: 100%;
      min-height: 38px;
      box-sizing: border-box;
    }
    .contenido {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      align-self: stretch;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    :host(:focus-within) .contenido,
    :host(.activo) .contenido {
      border-bottom: 1px solid var(--mat-sys-primary);
    }
    .iconos {
      flex: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      width: 18px;
    }
    button {
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
      padding: 0;
    }
    .caja {
      flex: 1;
      min-width: 0;
      width: 100%;
      height: 28px;
      border: 0;
      outline: none;
      background: transparent;
      color: var(--mat-sys-on-surface);
      font: inherit;
      font-size: 0.875rem;
    }
    .caja[type='number'] {
      text-align: right;
      -moz-appearance: textfield;
    }
    .caja[type='number']::-webkit-inner-spin-button {
      display: none;
    }
    .y {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .icono {
      flex: none;
      display: grid;
      place-items: center;
      width: 18px;
      height: 18px;
      border-radius: 0;
      color: var(--mat-sys-on-surface-variant);
      opacity: 0.7;
    }
    .icono:hover {
      opacity: 1;
    }
    .icono:hover {
      background: var(--mat-sys-surface-container-high);
    }
    .icono mat-icon {
      font-size: 17px;
      width: 17px;
      height: 17px;
    }
    .quitar mat-icon {
      font-size: 15px;
      width: 15px;
      height: 15px;
    }
    :host(.activo) .operador {
      color: var(--mat-sys-primary);
    }
    .simbolo {
      font-size: 0.9rem;
      font-weight: 600;
      line-height: 1;
    }
    .lista {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 28px;
      text-align: left;
      font-size: 0.875rem;
    }
    .lista > span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lista mat-icon {
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .fecha {
      position: relative;
      flex: 1;
      min-width: 0;
    }
    .lineas {
      position: absolute;
      inset: 1px 0 2px 0;
      display: flex;
      flex-direction: column;
      justify-content: center;
      line-height: 1.2;
      font-size: 0.75rem;
      background: var(--mat-sys-surface);
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
    }
    .lineas b {
      display: inline-block;
      min-width: 1.4rem;
      font-weight: 500;
      color: var(--mat-sys-on-surface-variant);
    }
    .lineas em {
      font-style: normal;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .lineas .desde {
      color: #2e7d32;
    }
    .lineas .hasta {
      color: #e65100;
    }
    /* El calendario de Syncfusion se abre con el icono propio de la columna de iconos. */
    .fecha ::ng-deep .e-input-group-icon.e-range-icon {
      display: none !important;
    }
    .fecha ::ng-deep .e-input-group,
    .fecha ::ng-deep .e-input-group.e-control-wrapper {
      border: 0 !important;
      margin: 0 !important;
    }
    .fecha ::ng-deep .e-input-group::before,
    .fecha ::ng-deep .e-input-group::after {
      display: none !important;
    }
    .fecha ::ng-deep .e-input-group .e-input {
      font-size: 0.75rem;
      padding-left: 0 !important;
    }
    /* Menús (en la capa superpuesta: fuera del componente). */
    ::ng-deep .menu-filtro.mat-mdc-menu-panel {
      border: 2px solid var(--mat-sys-on-surface);
      border-radius: 0;
      min-width: 13rem;
    }
    ::ng-deep .menu-operador .mat-mdc-menu-item {
      color: var(--mat-sys-on-surface-variant);
    }
    ::ng-deep .menu-operador .mat-mdc-menu-item.elegido {
      color: var(--mat-sys-on-surface);
      font-weight: 700;
    }
    ::ng-deep .menu-operador .mat-mdc-menu-item.elegido .mat-icon,
    ::ng-deep .menu-operador .mat-mdc-menu-item.elegido .simbolo-menu {
      color: var(--mat-sys-on-surface);
    }
    ::ng-deep .menu-operador .simbolo-menu {
      display: inline-grid;
      place-items: center;
      width: 24px;
      margin-right: 16px;
      font-size: 1.25rem;
      font-weight: 600;
    }
  `,
})
export class FiltroColumnaComponente implements AfterViewInit {
  private readonly destruir = inject(DestroyRef);

  readonly campo = input.required<string>();
  readonly tipo = input<TipoFiltro>('texto');
  readonly filtros = input.required<FiltrosGrilla>();
  /** Opciones de los filtros de lista. */
  readonly opciones = input<OpcionFiltro[]>([]);
  /** Operador al empezar a escribir (texto: contiene; números: igual). */
  readonly operadorInicial = input<OperadorFiltro | null>(null);

  private readonly rango = viewChild<ElementRef<HTMLInputElement>>('rango');
  private readonly caja = viewChild<ElementRef<HTMLInputElement>>('caja');
  private calendario: DateRangePicker | null = null;

  protected readonly corta = corta;
  private espera: ReturnType<typeof setTimeout> | undefined;
  /** Operador elegido aunque todavía no haya valor. */
  private readonly operadorElegido = signal<OperadorFiltro | null>(null);
  /** Lo escrito en las cajas (texto/número y "hasta" de "entre"). */
  protected readonly entrada = signal('');
  protected readonly entradaHasta = signal('');

  protected readonly filtro = computed(() => this.filtros().filtros().get(this.campo()));
  protected readonly activo = computed(() => this.filtro() !== undefined);
  protected readonly operadores = computed(() =>
    this.tipo() === 'numero' ? OPERADORES.numero : OPERADORES.texto,
  );
  protected readonly operador = computed<OperadorFiltro>(() => {
    const f = this.filtro();
    if (f && (f.tipo === 'texto' || f.tipo === 'numero')) return f.operador;
    return (
      this.operadorElegido() ??
      this.operadorInicial() ??
      (this.tipo() === 'numero' ? 'igual' : 'contiene')
    );
  });
  protected readonly operadorActual = computed(
    () => this.operadores().find((o) => o.id === this.operador()) ?? this.operadores()[0]!,
  );
  protected readonly filtroFecha = computed(() => {
    const f = this.filtro();
    return f?.tipo === 'fecha' ? f : null;
  });
  protected readonly filtroLista = computed(() => {
    const f = this.filtro();
    return f?.tipo === 'lista' ? f : null;
  });
  protected readonly resumenLista = computed(() => {
    const valores = this.filtroLista()?.valores ?? [];
    if (valores.length === 0) return 'Todos';
    if (valores.length === 1) {
      return this.opciones().find((o) => o.valor === valores[0])?.texto ?? valores[0] ?? '';
    }
    return `${valores.length} seleccionados`;
  });

  constructor() {
    // Filtro cambiado desde afuera ("Quitar filtros"): las cajas y el calendario lo reflejan.
    effect(() => {
      const f = this.filtro();
      untracked(() => {
        if (f === undefined) {
          this.entrada.set('');
          this.entradaHasta.set('');
        } else if (f.tipo === 'texto' || f.tipo === 'numero') {
          this.entrada.set(String(f.valor));
          if (f.tipo === 'numero') {
            this.entradaHasta.set(f.hasta === undefined ? '' : String(f.hasta));
          }
        }
        if (this.calendario && f?.tipo !== 'fecha' && this.calendario.startDate) {
          this.calendario.value = null as unknown as Date[];
        }
      });
    });
  }

  ngAfterViewInit(): void {
    const elemento = this.rango()?.nativeElement;
    if (!elemento) return;
    const f = this.filtroFecha();
    this.calendario = new DateRangePicker({
      locale: 'es',
      placeholder: 'Selecciona rango',
      format: 'dd/MM/yyyy',
      separator: ' - ',
      firstDayOfWeek: 0,
      showClearButton: false,
      startDate: deIso(f?.desde) ?? undefined,
      endDate: deIso(f?.hasta) ?? undefined,
      change: (e: RangeEventArgs) => {
        // Al vaciar el valor desde afuera también llega un change: no es un filtro nuevo.
        if (!e.startDate && !e.endDate && !this.filtroFecha()) return;
        this.filtros().poner(this.campo(), {
          tipo: 'fecha',
          desde: aIso(e.startDate),
          hasta: aIso(e.endDate),
        });
      },
    });
    this.calendario.appendTo(elemento);
    this.destruir.onDestroy(() => this.calendario?.destroy());
  }

  protected abrirCalendario(): void {
    this.calendario?.show();
  }

  protected elegirOperador(op: OperadorFiltro): void {
    this.operadorElegido.set(op);
    if (this.entrada().trim()) this.aplicar();
  }

  /** Espera a que se deje de escribir para filtrar. */
  protected escribir(): void {
    clearTimeout(this.espera);
    this.espera = setTimeout(() => this.aplicar(), 350);
  }

  private aplicar(): void {
    const caja = this.caja()?.nativeElement;
    if (caja && document.activeElement === caja) this.mantenerFoco(caja);
    const op = this.operador();
    const valor = this.entrada();
    if (this.tipo() === 'numero') {
      const n = valor.trim() === '' ? Number.NaN : Number(valor);
      const hasta = this.entradaHasta();
      const h = op === 'entre' && hasta.trim() !== '' ? Number(hasta) : undefined;
      this.poner(Number.isFinite(n) ? { tipo: 'numero', operador: op, valor: n, hasta: h } : null);
    } else {
      this.poner(valor.trim() ? { tipo: 'texto', operador: op, valor } : null);
    }
  }

  /**
   * Al filtrar, la grilla se vuelve a dibujar y a veces se lleva el foco (p. ej. dentro de un
   * diálogo). Si se lo llevó a ella misma o al vacío, vuelve a la caja con el cursor donde estaba,
   * para seguir escribiendo. Si el usuario fue a otro control, no se toca.
   */
  private mantenerFoco(caja: HTMLInputElement): void {
    const inicio = caja.selectionStart;
    const fin = caja.selectionEnd;
    const grilla = caja.closest('.e-grid');
    const robado = (a: Element | null) =>
      !a ||
      a === document.body ||
      (!!grilla && grilla.contains(a) && !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(a.tagName));
    for (const ms of [0, 60, 200]) {
      setTimeout(() => {
        if (!caja.isConnected || document.activeElement === caja) return;
        if (!robado(document.activeElement)) return;
        caja.focus({ preventScroll: true });
        if (inicio !== null && fin !== null) caja.setSelectionRange(inicio, fin);
      }, ms);
    }
  }

  protected marcado(valor: string): boolean {
    return this.filtroLista()?.valores.includes(valor) ?? false;
  }

  protected alternar(valor: string): void {
    const actuales = this.filtroLista()?.valores ?? [];
    const nuevos = actuales.includes(valor)
      ? actuales.filter((v) => v !== valor)
      : [...actuales, valor];
    this.poner({ tipo: 'lista', valores: nuevos });
  }

  protected quitar(): void {
    clearTimeout(this.espera);
    this.operadorElegido.set(null);
    this.entrada.set('');
    this.entradaHasta.set('');
    this.poner(null);
  }

  private poner(f: FiltroColumna | null): void {
    this.filtros().poner(this.campo(), f);
  }
}
