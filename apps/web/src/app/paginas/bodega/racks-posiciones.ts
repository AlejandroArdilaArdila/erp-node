import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { CeldaRack, RackConPosiciones } from './bodega-api';

/** Lo que se va a poner (o sacar) en una posición, para pintarlo sobre lo que ya hay. */
export interface MarcaPosicion {
  idRack: number;
  nivel: number;
  estiba: number;
  cantidad: number;
}

export interface PosicionElegida {
  rack: RackConPosiciones;
  nivel: number;
  estiba: number;
  celda: CeldaRack | null;
}

interface Casilla {
  nivel: number;
  estiba: number;
  celda: CeldaRack | null;
  marca: number;
  titulo: string;
}

/**
 * Los racks de un pasillo como cuadrículas de niveles × estibas (el nivel 1 abajo, como en el
 * estante). Cada casilla muestra lo ubicado y, en verde, lo marcado; un clic la elige.
 */
@Component({
  selector: 'erp-racks-posiciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (racks().length === 0) {
      <p class="vacio">El pasillo no tiene racks configurados.</p>
    }
    <div class="racks">
      @for (r of vista(); track r.rack.id) {
        <section class="rack" [attr.aria-label]="'Rack ' + r.rack.lado">
          <h3>Rack {{ r.rack.lado }} · {{ r.rack.niveles }} × {{ r.rack.estibas }}</h3>
          <div
            class="cuadricula"
            [style.grid-template-columns]="'2rem repeat(' + r.rack.estibas + ', minmax(2.6rem, 1fr))'"
          >
            @for (fila of r.filas; track fila.nivel) {
              <span class="nivel">N{{ fila.nivel }}</span>
              @for (c of fila.casillas; track c.estiba) {
                <button
                  type="button"
                  class="casilla"
                  [class.ocupada]="!!c.celda"
                  [class.marcada]="c.marca !== 0"
                  [class.salida]="c.marca < 0"
                  [title]="c.titulo"
                  (click)="elegir.emit({ rack: r.rack, nivel: c.nivel, estiba: c.estiba, celda: c.celda })"
                >
                  @if (c.marca !== 0) {
                    <strong>{{ c.marca > 0 ? '+' : '' }}{{ c.marca }}</strong>
                  }
                  @if (c.celda) {
                    <small>{{ c.celda.unidades }}</small>
                  }
                </button>
              }
            }
            <span></span>
            @for (e of r.estibas; track e) {
              <span class="estiba">E{{ e }}</span>
            }
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      overflow: auto;
      min-height: 0;
    }
    .vacio {
      margin: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .racks {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      padding: 0.5rem;
    }
    .rack {
      flex: 1 1 20rem;
      min-width: 0;
    }
    h3 {
      margin: 0 0 0.35rem;
      font-size: 0.9rem;
      font-weight: 500;
      text-transform: capitalize;
    }
    .cuadricula {
      display: grid;
      gap: 3px;
      align-items: stretch;
    }
    .nivel,
    .estiba {
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .casilla {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 2.4rem;
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container);
      color: var(--mat-sys-on-surface);
      font: inherit;
      cursor: pointer;
    }
    .casilla:hover,
    .casilla:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -2px;
    }
    .casilla.ocupada {
      background: #cfe2ff;
    }
    .casilla.marcada {
      background: #2e9d4f;
      color: #fff;
    }
    .casilla.salida {
      background: #d32f2f;
    }
    .casilla small {
      font-size: 0.7rem;
    }
  `,
})
export class RacksPosiciones {
  readonly racks = input.required<RackConPosiciones[]>();
  readonly marcas = input<MarcaPosicion[]>([]);
  readonly elegir = output<PosicionElegida>();

  protected readonly vista = computed(() => {
    const marcas = new Map<string, number>();
    for (const m of this.marcas()) {
      const k = `${m.idRack}-${m.nivel}-${m.estiba}`;
      marcas.set(k, (marcas.get(k) ?? 0) + m.cantidad);
    }
    return this.racks().map((rack) => {
      const celdas = new Map(rack.celdas.map((c) => [`${c.nivel}-${c.estiba}`, c]));
      const estibas = Array.from({ length: rack.estibas }, (_, i) => i + 1);
      const filas = Array.from({ length: rack.niveles }, (_, i) => rack.niveles - i).map(
        (nivel) => ({
          nivel,
          casillas: estibas.map((estiba): Casilla => {
            const celda = celdas.get(`${nivel}-${estiba}`) ?? null;
            const marca = marcas.get(`${rack.id}-${nivel}-${estiba}`) ?? 0;
            const contenido = celda
              ? celda.productos
                  .map(
                    (p) =>
                      `${p.cantidad} × ${p.ref} ${p.etiqueta}${p.lote ? ` (lote ${p.lote})` : ''}`,
                  )
                  .join('\n')
              : 'Vacía';
            return {
              nivel,
              estiba,
              celda,
              marca,
              titulo: `Nivel ${nivel}, estiba ${estiba}\n${contenido}${
                marca ? `\n${marca > 0 ? 'Por ubicar' : 'Por sacar'}: ${Math.abs(marca)}` : ''
              }`,
            };
          }),
        }),
      );
      return { rack, filas, estibas };
    });
  });
}
