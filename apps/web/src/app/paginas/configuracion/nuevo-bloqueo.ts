import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type Revision, RevisionCierre } from './revision-cierre';

type Modo = 'mes' | 'rango' | 'hasta_fecha' | 'periodo13';
interface VistaPrevia {
  desde: string;
  hasta: string;
  periodo: string;
  totales: { movimientos: number; documentos: number; debito: string; credito: string };
  revision: Revision;
  resumen: string;
}

const BASE = '/api/web/contabilidad/bloqueos';
const MONEDA = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const NUMERO = new Intl.NumberFormat('es-CO');

/** Mes anterior al de hoy, 'YYYY-MM'. */
function mesAnterior(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Nuevo bloqueo de periodo: por mes (uno por cada mes), por rango, todo hasta una fecha o el
 * periodo 13 (cierre anual). Antes de bloquear se revisa el periodo: los pendientes impiden el
 * cierre y los avisos quedan en el acta. Un bloqueo programado se revisa cuando se ejecuta.
 */
@Component({
  selector: 'erp-nuevo-bloqueo',
  imports: [
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    RevisionCierre,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="tarjeta" (ngSubmit)="revisar()">
      <h3><mat-icon>lock</mat-icon> Nuevo bloqueo</h3>
      <div class="fila-campos">
        <mat-form-field>
          <mat-label>Qué vas a bloquear</mat-label>
          <mat-select name="modo" [(ngModel)]="modo" (ngModelChange)="cambio()">
            <mat-option value="mes">Uno o varios meses (uno por mes)</mat-option>
            <mat-option value="rango">Un rango de fechas</mat-option>
            <mat-option value="hasta_fecha">Todo hasta una fecha</mat-option>
            <mat-option value="periodo13">Periodo 13 (cierre anual)</mat-option>
          </mat-select>
        </mat-form-field>
        @switch (modo) {
          @case ('mes') {
            <mat-form-field>
              <mat-label>Desde el mes</mat-label>
              <input
                matInput
                type="month"
                name="mesDesde"
                required
                [(ngModel)]="mesDesde"
                (ngModelChange)="cambio()"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Hasta el mes</mat-label>
              <input
                matInput
                type="month"
                name="mesHasta"
                required
                [(ngModel)]="mesHasta"
                (ngModelChange)="cambio()"
              />
            </mat-form-field>
          }
          @case ('rango') {
            <mat-form-field>
              <mat-label>Desde</mat-label>
              <input
                matInput
                type="date"
                name="desde"
                required
                [(ngModel)]="desde"
                (ngModelChange)="cambio()"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Hasta</mat-label>
              <input
                matInput
                type="date"
                name="hasta"
                required
                [(ngModel)]="hasta"
                (ngModelChange)="cambio()"
              />
            </mat-form-field>
          }
          @case ('hasta_fecha') {
            <mat-form-field>
              <mat-label>Todo hasta el día (inclusive)</mat-label>
              <input
                matInput
                type="date"
                name="hastaFecha"
                required
                [(ngModel)]="hasta"
                (ngModelChange)="cambio()"
              />
            </mat-form-field>
          }
          @case ('periodo13') {
            <mat-form-field>
              <mat-label>Año</mat-label>
              <input
                matInput
                type="number"
                name="anio"
                min="2000"
                max="2100"
                required
                [(ngModel)]="anio"
                (ngModelChange)="cambio()"
              />
              <mat-hint>Exige los 12 meses cerrados y la nota de cierre fiscal.</mat-hint>
            </mat-form-field>
          }
        }
      </div>

      @if (modo !== 'periodo13') {
        <div class="alcance">
          <mat-button-toggle-group
            name="alcance"
            aria-label="Alcance"
            [(ngModel)]="alcance"
            (ngModelChange)="cambio()"
          >
            <mat-button-toggle value="todo">Libro completo</mat-button-toggle>
            <mat-button-toggle value="grupos">Solo unos documentos</mat-button-toggle>
          </mat-button-toggle-group>
          @if (alcance === 'grupos') {
            <div class="grupos">
              @for (g of grupos(); track g.clave) {
                <mat-checkbox
                  [name]="'g-' + g.clave"
                  [ngModel]="elegidos.includes(g.clave)"
                  (ngModelChange)="alternarGrupo(g.clave, $event)"
                >
                  {{ g.etiqueta }}
                </mat-checkbox>
              }
            </div>
          }
        </div>
      }

      <mat-form-field class="ancho">
        <mat-label>Motivo</mat-label>
        <textarea
          matInput
          name="motivo"
          rows="2"
          [placeholder]="
            modo === 'periodo13' ? 'Cierre anual de ' + anio : 'Cierre contable de septiembre'
          "
          [(ngModel)]="motivo"
        ></textarea>
      </mat-form-field>

      @if (modo !== 'periodo13') {
        <div class="fila-campos">
          <mat-slide-toggle name="programar" [(ngModel)]="programar">
            Programar: bloquear más tarde, a una hora
          </mat-slide-toggle>
          @if (programar) {
            <mat-form-field>
              <mat-label>Bloquear el</mat-label>
              <input
                matInput
                type="datetime-local"
                name="programada"
                required
                [(ngModel)]="programada"
              />
              <mat-hint
                >La revisión se hace a esa hora; con pendientes lo intenta de nuevo.</mat-hint
              >
            </mat-form-field>
          }
        </div>
      }

      <div class="botones">
        <button mat-button type="button" (click)="cancelar.emit()">Cancelar</button>
        @if (!programando()) {
          <button mat-stroked-button type="submit" [disabled]="ocupado()">
            <mat-icon>fact_check</mat-icon> Revisar el periodo
          </button>
        }
        <button
          mat-flat-button
          type="button"
          [disabled]="ocupado() || !puedeCrear()"
          (click)="crear()"
        >
          <mat-icon>{{ programando() ? 'schedule' : 'lock' }}</mat-icon>
          {{
            programando()
              ? 'Programar bloqueo'
              : modo === 'periodo13'
                ? 'Cerrar el año'
                : 'Bloquear'
          }}
        </button>
      </div>

      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (previa(); as v) {
        <div class="previa">
          <h4>{{ v.periodo }}</h4>
          <dl class="totales">
            <dt>Movimientos</dt>
            <dd>{{ numero(v.totales.movimientos) }}</dd>
            <dt>Documentos</dt>
            <dd>{{ numero(v.totales.documentos) }}</dd>
            <dt>Débito</dt>
            <dd>{{ moneda(v.totales.debito) }}</dd>
            <dt>Crédito</dt>
            <dd>{{ moneda(v.totales.credito) }}</dd>
          </dl>
          <p [class.mal]="!v.revision.puede_cerrar" class="resumen">{{ v.resumen }}</p>
        </div>
      }
      @if (revision(); as r) {
        <erp-revision-cierre [revision]="r" (recargar)="revisar()" />
      }
    </form>
  `,
  styles: `
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila-campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .fila-campos mat-form-field {
      flex: 1;
      min-width: 14rem;
    }
    .alcance {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      align-items: center;
      margin-bottom: 1rem;
    }
    .grupos {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .ancho {
      width: 100%;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      justify-content: flex-end;
      margin: 0.5rem 0 0.75rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .previa {
      margin-bottom: 0.75rem;
    }
    h4 {
      margin: 0 0 0.5rem;
      font-size: 0.9rem;
      font-weight: 600;
    }
    .totales {
      display: grid;
      grid-template-columns: repeat(4, max-content 1fr);
      gap: 0.25rem 0.75rem;
      margin: 0;
      font-size: 0.875rem;
    }
    dt {
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 0;
      font-variant-numeric: tabular-nums;
    }
    .resumen {
      margin: 0.5rem 0 0;
      color: var(--erp-exito);
    }
    .resumen.mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class NuevoBloqueo {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);

  readonly grupos = input.required<Array<{ clave: string; etiqueta: string }>>();
  readonly creado = output<void>();
  readonly cancelar = output<void>();

  protected modo: Modo = 'mes';
  protected mesDesde = mesAnterior();
  protected mesHasta = mesAnterior();
  protected desde = '';
  protected hasta = '';
  protected anio = new Date().getFullYear() - 1;
  protected alcance: 'todo' | 'grupos' = 'todo';
  protected elegidos: string[] = [];
  protected motivo = '';
  protected programar = false;
  protected programada = '';

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly previa = signal<VistaPrevia | null>(null);
  /** Revisión que se muestra: la de la vista previa o la que devolvió el intento de bloquear. */
  protected readonly revision = signal<Revision | null>(null);

  protected programando(): boolean {
    return this.programar && this.modo !== 'periodo13';
  }

  /** Bloquear de una vez exige revisar antes y que no haya pendientes; programar, no. */
  protected puedeCrear(): boolean {
    if (this.programando()) return this.programada !== '';
    return this.previa()?.revision.puede_cerrar === true;
  }

  /** Cambió el periodo o el alcance: la revisión anterior ya no vale. */
  protected cambio(): void {
    this.previa.set(null);
    this.revision.set(null);
    this.error.set(null);
  }

  protected alternarGrupo(clave: string, si: boolean): void {
    this.elegidos = si ? [...this.elegidos, clave] : this.elegidos.filter((g) => g !== clave);
    this.cambio();
  }

  private pedido(): Record<string, unknown> {
    const p: Record<string, unknown> = { modo: this.modo };
    if (this.modo === 'mes') Object.assign(p, { desde: this.mesDesde, hasta: this.mesHasta });
    if (this.modo === 'rango') Object.assign(p, { desde: this.desde, hasta: this.hasta });
    if (this.modo === 'hasta_fecha') p['hasta'] = this.hasta;
    if (this.modo === 'periodo13') p['hasta'] = `${this.anio}-12-31`;
    if (this.modo !== 'periodo13') {
      Object.assign(p, {
        alcance: this.alcance,
        grupos: this.alcance === 'grupos' ? this.elegidos : [],
      });
    }
    return p;
  }

  protected async revisar(): Promise<void> {
    if (this.programando()) return;
    this.ocupado.set(true);
    this.cambio();
    try {
      const v = await firstValueFrom(
        this.http.post<VistaPrevia>(`${BASE}/vista-previa`, this.pedido()),
      );
      this.previa.set(v);
      this.revision.set(v.revision);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async crear(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(
        this.http.post<{ mensaje: string }>(BASE, {
          ...this.pedido(),
          motivo: this.motivo,
          programada: this.programando() ? this.programada : '',
        }),
      );
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
      this.motivo = '';
      this.programar = false;
      this.programada = '';
      this.cambio();
      this.creado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      // Pendientes que aparecieron después de revisar: se muestran
      const r = (e instanceof HttpErrorResponse ? e.error : null) as { revision?: Revision } | null;
      if (r?.revision) this.revision.set(r.revision);
    } finally {
      this.ocupado.set(false);
    }
  }

  protected moneda(v: string): string {
    return MONEDA.format(Number(v || 0)).replace(/ /g, ' ');
  }

  protected numero(v: number): string {
    return NUMERO.format(v);
  }
}
