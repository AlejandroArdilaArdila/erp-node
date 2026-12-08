import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Separa la lista de códigos de barras ("a, b, c") en códigos sin vacíos ni repetidos. */
export function codigosDeBarras(lista: string | null | undefined): string[] {
  const vistos = new Set<string>();
  for (const c of (lista ?? '').split(/[,|]/)) {
    const limpio = c.trim();
    if (limpio) vistos.add(limpio);
  }
  return [...vistos];
}

/**
 * Celda de producto de las grillas: el nombre en la primera línea y, en la segunda, la referencia
 * (enlace a la ficha del producto) y el código de barras. Si hay varios códigos muestra el primero
 * y "+N"; la lista completa queda en el tooltip. Lo que se proyecte (chips como "Regalo",
 * pistas) va al final de la segunda línea. El clic en la referencia no llega a la fila (que en
 * varias grillas abre el panel del producto).
 */
@Component({
  selector: 'erp-celda-producto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="nombre">{{ nombre() || ref() || '—' }}</span>
    <span class="detalle">
      @if (ref()) {
        @if (idProducto()) {
          <a
            class="erp-enlace"
            [href]="'/v/productos/' + idProducto()"
            target="_blank"
            rel="noopener"
            [title]="'Abrir la ficha de ' + ref()"
            (click)="$event.stopPropagation()"
            >{{ ref() }}</a
          >
        } @else {
          <span>{{ ref() }}</span>
        }
      }
      @if (codigos().length) {
        <span class="codigo" [title]="codigos().join(', ')"
          ><span class="sr">Código de barras </span>{{ codigos()[0] }}@if (codigos().length > 1) {
            <span class="mas">+{{ codigos().length - 1 }}</span>
          }</span
        >
      }
      <ng-content />
    </span>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-width: 0;
      line-height: 1.3;
      padding: 2px 0;
    }
    .nombre {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .detalle {
      display: flex;
      flex-wrap: wrap;
      gap: 0 10px;
      align-items: baseline;
      font-size: 0.85em;
      color: var(--mat-sys-on-surface-variant);
    }
    .codigo {
      font-variant-numeric: tabular-nums;
    }
    .mas {
      margin-left: 4px;
      font-weight: 600;
    }
    .sr {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
  `,
})
export class CeldaProducto {
  readonly nombre = input<string | null | undefined>(null);
  readonly ref = input<string | null | undefined>(null);
  readonly idProducto = input<number | null | undefined>(null);
  /** Códigos de barras separados por coma (o por "|"). */
  readonly codigoBarras = input<string | null | undefined>(null);
  /** También acepta la lista ya separada. */
  readonly codigosBarras = input<readonly string[] | null | undefined>(null);

  protected readonly codigos = computed(() => {
    const lista = this.codigosBarras();
    return lista?.length ? codigosDeBarras(lista.join(',')) : codigosDeBarras(this.codigoBarras());
  });
}
