import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

export interface Hallazgo {
  codigo: string;
  titulo: string;
  descripcion: string;
  cantidad: number;
  columnas: Record<string, string>;
  filas: Array<Record<string, unknown>>;
}
export interface Revision {
  puede_cerrar: boolean;
  bloqueantes: Hallazgo[];
  alertas: Hallazgo[];
}

/** Columnas con valores en pesos. */
const DINERO = new Set(['total', 'debito', 'credito', 'diferencia', 'saldo']);
const MONEDA = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Revisión de un periodo antes de cerrarlo: lo que impide el cierre (rojo) y los avisos que
 * quedan en el acta (ámbar), cada uno con su detalle desplegable.
 */
@Component({
  selector: 'erp-revision-cierre',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let r = revision();
    @if (!r.bloqueantes.length && !r.alertas.length) {
      <p class="limpio"><mat-icon>task_alt</mat-icon> No hay pendientes ni avisos.</p>
    }
    @for (grupo of [r.bloqueantes, r.alertas]; track $index; let esAviso = $index) {
      @for (h of grupo; track h.codigo) {
        <section class="hallazgo" [class.aviso]="esAviso" [class.bloqueante]="!esAviso">
          <button
            mat-button
            type="button"
            class="cabeza"
            [attr.aria-expanded]="abierto() === h.codigo"
            (click)="alternar(h.codigo)"
          >
            <mat-icon>{{ esAviso ? 'warning' : 'block' }}</mat-icon>
            <span class="titulo">{{ h.titulo }}</span>
            <span class="cantidad">{{ h.cantidad }}</span>
            <mat-icon class="flecha">{{
              abierto() === h.codigo ? 'expand_less' : 'expand_more'
            }}</mat-icon>
          </button>
          @if (abierto() === h.codigo) {
            <p class="descripcion">{{ h.descripcion }}</p>
            <div class="desplazable">
              <table class="tabla">
                <thead>
                  <tr>
                    @for (c of columnas(h); track c[0]) {
                      <th [class.num]="esDinero(c[0])">{{ c[1] }}</th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (f of h.filas; track $index) {
                    <tr>
                      @for (c of columnas(h); track c[0]) {
                        <td [class.num]="esDinero(c[0])">{{ valor(c[0], f[c[0]]) }}</td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (h.filas.length < h.cantidad) {
              <p class="corte">Se muestran {{ h.filas.length }} de {{ h.cantidad }}.</p>
            }
          }
        </section>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .limpio {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--erp-exito);
    }
    .hallazgo {
      border-left: 4px solid;
      background: var(--mat-sys-surface);
    }
    .hallazgo.bloqueante {
      border-color: var(--mat-sys-error);
    }
    .hallazgo.aviso {
      border-color: #b26a00;
    }
    .cabeza {
      width: 100%;
      justify-content: flex-start;
      border-radius: 0;
    }
    .bloqueante .cabeza mat-icon:first-child {
      color: var(--mat-sys-error);
    }
    .aviso .cabeza mat-icon:first-child {
      color: #8a5300;
    }
    .titulo {
      flex: 1;
      text-align: left;
    }
    .cantidad {
      font-weight: 600;
      margin: 0 0.5rem;
    }
    .descripcion,
    .corte {
      margin: 0.25rem 0.75rem 0.5rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .desplazable {
      max-height: 18rem;
      overflow: auto;
      margin: 0 0.75rem 0.5rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.8rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.2rem 0.4rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla thead th {
      position: sticky;
      top: 0;
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
})
export class RevisionCierre {
  readonly revision = input.required<Revision>();
  protected readonly abierto = signal<string | null>(null);

  protected alternar(codigo: string): void {
    this.abierto.update((a) => (a === codigo ? null : codigo));
  }

  protected columnas(h: Hallazgo): Array<[string, string]> {
    return Object.entries(h.columnas);
  }

  protected esDinero(clave: string): boolean {
    return DINERO.has(clave);
  }

  protected valor(clave: string, v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (DINERO.has(clave)) return MONEDA.format(Number(v)).replace(/ /g, ' ');
    const texto = typeof v === 'string' ? v : String(v as number);
    const f = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
    return f ? `${f[3]}/${f[2]}/${f[1]}` : texto;
  }
}
