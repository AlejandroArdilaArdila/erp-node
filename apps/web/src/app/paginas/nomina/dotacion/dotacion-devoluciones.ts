import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { fechaCorta } from './dotacion';
import { type DevolucionDotacion, type EntregaCompletaDotacion, type InfoPeriodosDotacion, NominaDotacionApi } from './dotacion-api';

interface FilaDevolucion {
  fk_det: number;
  label: string;
  medida: string;
  conMedida: boolean;
  tipo_medida_label: string;
  quedan: number;
  marcado: boolean;
  cantidad: number;
  talla: string;
}

interface Formulario {
  fecha: string;
  motivo: string;
  reingresa: boolean;
  bodega: number | null;
  filas: FilaDevolucion[];
  observaciones: string;
}

/**
 * Devoluciones de una entrega física: cambio de talla (entra la anterior, sale la nueva y la ficha
 * queda con la nueva), retiro, defecto u otro; "vuelve a la bodega" opcional. Se anulan
 * revirtiendo su inventario. No exigen el periodo abierto; registrar y anular piden
 * nomina.dotacion.write.
 *
 * Atajo: G registrar la devolución.
 */
@Component({
  selector: 'erp-dotacion-devoluciones',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <erp-panel-lateral
      titulo="Devoluciones de dotación"
      [subtitulo]="entrega()?.nombre ?? ''"
      (cerrar)="cerrar.emit()"
    >
      @if (ocupado()) {
        <mat-progress-bar mode="indeterminate" />
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (entrega(); as en) {
        <div class="formulario">
          <p class="empleado">
            <strong>{{ en.nombre }}</strong> · C.C. {{ en.cedula || '—' }}<br />
            Entregado el {{ fecha(en.fecha_entrega) }}: {{ en.elementos }}
          </p>
          @if (devoluciones().length) {
            <h3>Devoluciones registradas</h3>
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Elemento</th>
                  <th>Motivo</th>
                  <th>Inventario</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (d of devoluciones(); track d.rowid) {
                  <tr [class.anulada]="d.estado !== 'ACTIVA'">
                    <td>{{ fecha(d.fecha) }}</td>
                    <td>
                      {{ d.cantidad }} {{ d.label }}
                      @if (d.medida) {
                        ({{ d.medida }}{{ d.medida_nueva ? ' → ' + d.medida_nueva : '' }})
                      }
                    </td>
                    <td>
                      {{ d.motivo_label }}
                      @if (d.observaciones) {
                        <br /><span class="tenue">{{ d.observaciones }}</span>
                      }
                    </td>
                    <td>{{ textoInventario(d) }}</td>
                    <td>
                      @if (d.estado === 'ACTIVA') {
                        @if (puede()) {
                          <button
                            mat-icon-button
                            type="button"
                            matTooltip="Anular devolución"
                            aria-label="Anular devolución"
                            [disabled]="ocupado()"
                            (click)="anular(d)"
                          >
                            <mat-icon>block</mat-icon>
                          </button>
                        }
                      } @else {
                        Anulada
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (formulario(); as f) {
            <h3>Nueva devolución</h3>
            <div class="fila">
              <mat-form-field>
                <mat-label>Fecha</mat-label>
                <input
                  matInput
                  type="date"
                  name="fecha"
                  [min]="(en.fecha_entrega ?? '').slice(0, 10)"
                  [max]="hoy"
                  [(ngModel)]="f.fecha"
                />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Motivo</mat-label>
                <mat-select
                  name="motivo"
                  [ngModel]="f.motivo"
                  (ngModelChange)="f.motivo = $event; f.reingresa = $event !== 'DEFECTO'"
                >
                  @for (o of info().motivos_devolucion; track o.id) {
                    <mat-option [value]="o.id">{{ o.label }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            </div>
            <div class="fila">
              <mat-checkbox name="reingresa" [(ngModel)]="f.reingresa"
                >Vuelve a la bodega (si está en buen estado)</mat-checkbox
              >
              @if (info().inventario; as inv) {
                <mat-form-field>
                  <mat-label>Bodega</mat-label>
                  <mat-select name="bodega" [(ngModel)]="f.bodega">
                    @for (b of inv.bodegas; track b.id) {
                      <mat-option [value]="b.id">{{ b.label }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              }
            </div>
            <table>
              <thead>
                <tr>
                  <th>Elemento</th>
                  <th>Quedan</th>
                  <th>Devuelve</th>
                  @if (f.motivo === 'TALLA') {
                    <th>Talla nueva</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (x of f.filas; track x.fk_det) {
                  <tr>
                    <td>
                      <mat-checkbox [name]="'dev-' + x.fk_det" [(ngModel)]="x.marcado">{{
                        x.label
                      }}</mat-checkbox>
                    </td>
                    <td>{{ x.quedan }}{{ x.medida ? ' (' + x.medida + ')' : '' }}</td>
                    <td>
                      <input
                        class="numero"
                        type="number"
                        min="1"
                        [max]="x.quedan"
                        [attr.aria-label]="'Cantidad que devuelve de ' + x.label"
                        [name]="'cant-' + x.fk_det"
                        [disabled]="!x.marcado"
                        [(ngModel)]="x.cantidad"
                      />
                    </td>
                    @if (f.motivo === 'TALLA') {
                      <td>
                        @if (x.conMedida) {
                          <input
                            class="talla"
                            maxlength="20"
                            [placeholder]="x.tipo_medida_label"
                            [attr.aria-label]="'Talla nueva de ' + x.label"
                            [name]="'talla-' + x.fk_det"
                            [disabled]="!x.marcado"
                            [(ngModel)]="x.talla"
                          />
                        } @else {
                          <span class="tenue">Talla única</span>
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
            <mat-form-field>
              <mat-label>Observaciones</mat-label>
              <textarea
                matInput
                name="observaciones"
                rows="2"
                maxlength="255"
                placeholder="Ej.: le quedó grande, se retiró el 30/11"
                [(ngModel)]="f.observaciones"
              ></textarea>
            </mat-form-field>
            @if (errorPanel(); as e) {
              <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
            }
            <div class="acciones">
              <button
                mat-flat-button
                type="button"
                erpAtajo="G"
                [disabled]="ocupado()"
                (click)="registrar(en, f)"
              >
                <mat-icon>undo</mat-icon> Registrar devolución
              </button>
            </div>
          } @else if (puede() && devoluciones().length) {
            <p class="tenue">Ya se devolvió todo lo entregado.</p>
          }
        </div>
      }
    </erp-panel-lateral>
  `,
  styles: `
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.5rem 0;
    }
    .formulario h3 {
      margin: 0.5rem 0 0;
    }
    .empleado {
      margin: 0;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    th,
    td {
      text-align: left;
      padding: 0.25rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .anulada {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .numero {
      width: 4rem;
    }
    .talla {
      width: 8rem;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DotacionDevoluciones implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly idEntrega = input.required<number>();
  readonly info = input.required<InfoPeriodosDotacion>();
  /** Permiso de registrar (nomina.dotacion.write). */
  readonly puede = input(false);
  readonly cerrar = output();
  /** Se registró o anuló una devolución (la lista del periodo cambia). */
  readonly cambio = output();

  protected readonly entrega = signal<EntregaCompletaDotacion | null>(null);
  protected readonly devoluciones = signal<DevolucionDotacion[]>([]);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly hoy = new Date().toLocaleDateString('sv-SE');
  protected readonly fecha = fechaCorta;
  private readonly conInventario = computed(() => !!this.info().inventario);

  async ngOnInit(): Promise<void> {
    this.ocupado.set(true);
    try {
      const [en, devs] = await Promise.all([
        this.api.entregaDotacion(this.idEntrega()),
        this.api.devolucionesDotacion(this.idEntrega()),
      ]);
      this.mostrar(en, devs);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private mostrar(en: EntregaCompletaDotacion, devs: DevolucionDotacion[]): void {
    this.entrega.set(en);
    this.devoluciones.set(devs);
    const disponibles = en.detalle.filter((d) => d.entregado && d.cantidad - d.devuelto > 0);
    this.formulario.set(
      this.puede() && disponibles.length
        ? {
            fecha: this.hoy,
            motivo: 'TALLA',
            reingresa: true,
            bodega: en.fk_entrepot ?? this.info().inventario?.fk_entrepot ?? null,
            observaciones: '',
            filas: disponibles.map((d) => ({
              fk_det: d.rowid,
              label: d.label,
              medida: d.medida,
              conMedida: d.tipo_medida !== 'NINGUNA',
              tipo_medida_label: d.tipo_medida_label,
              quedan: d.cantidad - d.devuelto,
              marcado: disponibles.length === 1,
              cantidad: d.cantidad - d.devuelto,
              talla: '',
            })),
          }
        : null,
    );
  }

  protected textoInventario(d: DevolucionDotacion): string {
    const partes: string[] = [];
    if (d.producto) partes.push(`Entró ${d.producto}`);
    else if (!d.reingresa) partes.push('No vuelve a bodega');
    else if (!d.producto_nuevo) partes.push('No mueve inventario');
    if (d.producto_nuevo) partes.push(`Salió ${d.producto_nuevo}`);
    if (d.bodega) partes.push(d.bodega);
    return partes.join(' · ');
  }

  protected async registrar(en: EntregaCompletaDotacion, f: Formulario): Promise<void> {
    const filas = f.filas
      .filter((x) => x.marcado)
      .map((x) => ({
        fk_det: x.fk_det,
        cantidad: x.cantidad || 0,
        medida_nueva: f.motivo === 'TALLA' && x.conMedida ? x.talla : '',
      }));
    if (!filas.length) {
      this.errorPanel.set('Marque al menos un elemento.');
      return;
    }
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.registrarDevolucionDotacion({
        fk_entrega: en.rowid,
        fecha: f.fecha,
        motivo: f.motivo,
        reingresa: f.reingresa ? 1 : 0,
        fk_entrepot: this.conInventario() ? (f.bodega ?? 0) : 0,
        observaciones: f.observaciones.trim(),
        filas,
      });
      this.mostrar(r.entrega, r.devoluciones);
      this.cambio.emit();
      this.snack.open('Devolución registrada', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async anular(d: DevolucionDotacion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Anular la devolución',
      mensaje: this.conInventario()
        ? 'Se revierte su movimiento de inventario. La talla de la ficha del empleado no cambia.'
        : 'La talla de la ficha del empleado no cambia.',
      aceptar: 'Anular',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularDevolucionDotacion(d.rowid);
      this.mostrar(r.entrega, r.devoluciones);
      this.cambio.emit();
      this.snack.open('Devolución anulada', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
