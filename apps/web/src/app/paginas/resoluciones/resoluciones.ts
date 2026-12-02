import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type DatosResolucion,
  type GrupoResoluciones,
  type Resolucion,
  ResolucionesApi,
  type TipoResolucion,
} from './resoluciones-api';

const VACIA = (): DatosResolucion => ({
  prefijo: '',
  resolucion: '',
  claveTecnica: '',
  tipoFactura: 1,
  desde: null,
  hasta: null,
  fechaDesde: '',
  fechaHasta: '',
  infoQr: '',
});

/**
 * Resoluciones de facturación (solo administradores; reemplaza custom/integros/admin/
 * setupFacturacion.php y la copia de integrospos): por grupo (facturación electrónica, documento
 * equivalente POS, borrador, documento soporte) y tipo de documento, crear, editar, activar,
 * desactivar y eliminar (si no tiene documentos ni cajas). En los grupos del POS, el interruptor que
 * lo habilita en las cajas y su color.
 */
@Component({
  selector: 'erp-resoluciones',
  imports: [
    NgTemplateOutlet,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>verified</mat-icon> Resoluciones de facturación</h1>
    </header>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @for (g of grupos(); track g.grupo) {
      <section class="grupo">
        <div class="titulo-grupo">
          <h2>{{ g.grupo }}</h2>
          @if (g.constante; as c) {
            @if (pos()[c]; as p) {
              <mat-slide-toggle
                [checked]="p.activo"
                (change)="guardarPos(c, $event.checked, p.color)"
                [disabled]="ocupado()"
                >Habilitado en el POS</mat-slide-toggle
              >
              @if (p.activo) {
                <label class="color" matTooltip="Color con que el POS muestra este tipo">
                  Color
                  <input
                    type="color"
                    [value]="p.color.slice(0, 7)"
                    (change)="guardarPos(c, true, $any($event.target).value + p.color.slice(7, 9))"
                  />
                  <code>{{ p.color.toUpperCase() }}</code>
                </label>
              }
            }
          }
        </div>
        @for (t of g.tipos; track t.id) {
          <div class="tipo">
            <div class="titulo-tipo">
              <h3>{{ t.nombre }}</h3>
              <button mat-stroked-button (click)="nueva(t)" [disabled]="ocupado()">
                <mat-icon>add</mat-icon> Nueva
              </button>
            </div>
            @if (editando()?.tipo === t.id && editando()?.id === null) {
              <ng-container
                *ngTemplateOutlet="formulario; context: { $implicit: t }"
              ></ng-container>
            }
            <table class="tabla">
              <thead>
                <tr>
                  <th>Prefijo</th>
                  <th>Resolución</th>
                  <th class="num">Desde</th>
                  <th class="num">Hasta</th>
                  @if (t.fechas) {
                    <th>Vigencia</th>
                  }
                  <th>Uso</th>
                  @if (t.claveTecnica) {
                    <th>Clave técnica</th>
                  }
                  <th>Estado</th>
                  <th class="acciones"></th>
                </tr>
              </thead>
              <tbody>
                @for (r of t.resoluciones; track r.id) {
                  <tr [class.inactiva]="!r.activa">
                    <td>
                      <strong>{{ r.prefijo }}</strong>
                    </td>
                    <td>{{ r.resolucion }}</td>
                    <td class="num">{{ numero(r.desde) }}</td>
                    <td class="num">{{ numero(r.hasta) }}</td>
                    @if (t.fechas) {
                      <td [class.vencida]="vencida(r)">
                        {{ fecha(r.fechaDesde) }} – {{ fecha(r.fechaHasta) }}
                        @if (vencida(r)) {
                          <small>vencida</small>
                        }
                      </td>
                    }
                    <td>{{ r.tipoFactura === 2 ? 'POS' : 'ERP' }}</td>
                    @if (t.claveTecnica) {
                      <td>{{ r.tieneClaveTecnica ? 'Registrada' : '—' }}</td>
                    }
                    <td>
                      <span class="chip" [class.activa]="r.activa">{{
                        r.activa ? 'Activa' : 'Inactiva'
                      }}</span>
                    </td>
                    <td class="acciones">
                      <button
                        mat-icon-button
                        matTooltip="Editar"
                        (click)="editar(t, r)"
                        [disabled]="ocupado()"
                      >
                        <mat-icon>edit</mat-icon>
                      </button>
                      <button
                        mat-icon-button
                        [matTooltip]="r.activa ? 'Desactivar' : 'Activar'"
                        (click)="activar(t, r)"
                        [disabled]="ocupado()"
                      >
                        <mat-icon>{{ r.activa ? 'toggle_on' : 'toggle_off' }}</mat-icon>
                      </button>
                      <button
                        mat-icon-button
                        matTooltip="Eliminar"
                        (click)="eliminar(t, r)"
                        [disabled]="ocupado()"
                      >
                        <mat-icon>delete</mat-icon>
                      </button>
                    </td>
                  </tr>
                  @if (editando()?.tipo === t.id && editando()?.id === r.id) {
                    <tr>
                      <td [attr.colspan]="9" class="en-edicion">
                        <ng-container
                          *ngTemplateOutlet="formulario; context: { $implicit: t }"
                        ></ng-container>
                      </td>
                    </tr>
                  }
                } @empty {
                  <tr>
                    <td colspan="9" class="vacio">Sin resoluciones.</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
    }

    <ng-template #formulario let-t>
      <form class="formulario" (ngSubmit)="guardar(t)">
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Prefijo</mat-label>
            <input matInput name="prefijo" [(ngModel)]="d.prefijo" maxlength="10" required />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Número de resolución</mat-label>
            <input
              matInput
              name="resolucion"
              [(ngModel)]="d.resolucion"
              inputmode="numeric"
              required
            />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Desde</mat-label>
            <input
              matInput
              class="numero"
              type="number"
              name="desde"
              [(ngModel)]="d.desde"
              min="0"
              required
            />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Hasta</mat-label>
            <input
              matInput
              class="numero"
              type="number"
              name="hasta"
              [(ngModel)]="d.hasta"
              min="0"
              required
            />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Uso</mat-label>
            <mat-select name="tipoFactura" [(ngModel)]="d.tipoFactura">
              <mat-option [value]="1">ERP</mat-option>
              <mat-option [value]="2">POS</mat-option>
            </mat-select>
          </mat-form-field>
        </div>
        <div class="fila">
          @if (t.fechas) {
            <mat-form-field>
              <mat-label>Vigente desde</mat-label>
              <input
                matInput
                type="date"
                name="fechaDesde"
                [(ngModel)]="d.fechaDesde"
                [required]="!t.fechasOpcionales"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Vigente hasta</mat-label>
              <input
                matInput
                type="date"
                name="fechaHasta"
                [(ngModel)]="d.fechaHasta"
                [required]="!t.fechasOpcionales"
              />
            </mat-form-field>
          }
          @if (t.claveTecnica) {
            <mat-form-field class="largo">
              <mat-label>Clave técnica</mat-label>
              <input
                matInput
                type="password"
                autocomplete="off"
                name="claveTecnica"
                [(ngModel)]="d.claveTecnica"
                [placeholder]="editando()?.id ? 'Guardada: escriba otra para cambiarla' : ''"
              />
            </mat-form-field>
          }
          @if (t.infoQr) {
            <mat-form-field class="largo">
              <mat-label>Información del QR</mat-label>
              <input matInput name="infoQr" [(ngModel)]="d.infoQr" maxlength="255" />
            </mat-form-field>
          }
        </div>
        <div class="botones">
          <button mat-button type="button" (click)="editando.set(null)">Cancelar</button>
          <button mat-flat-button type="submit" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> Guardar
          </button>
        </div>
      </form>
    </ng-template>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .grupo {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .titulo-grupo,
    .titulo-tipo {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1.25rem;
    }
    h2 {
      margin: 0;
      font-size: 1.05rem;
      color: var(--mat-sys-primary);
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .titulo-tipo {
      justify-content: space-between;
      margin: 1rem 0 0.4rem;
    }
    .color {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 0.85rem;
    }
    .color input {
      width: 2.5rem;
      height: 1.8rem;
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      cursor: pointer;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      background: var(--mat-sys-surface);
    }
    .tabla th,
    .tabla td {
      padding: 0.35rem 0.6rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
    }
    .acciones {
      width: 1%;
      white-space: nowrap;
    }
    .inactiva td {
      color: var(--mat-sys-on-surface-variant);
    }
    .vencida {
      color: var(--mat-sys-error);
    }
    .vencida small {
      margin-left: 0.3rem;
      font-weight: 600;
    }
    .chip {
      padding: 0.1rem 0.5rem;
      font-size: 0.78rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.activa {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .formulario {
      padding: 0.75rem;
      margin: 0.4rem 0;
      background: color-mix(in srgb, var(--mat-sys-tertiary) 6%, var(--mat-sys-surface));
      border-left: 3px solid var(--mat-sys-tertiary);
    }
    .en-edicion {
      padding: 0 !important;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 10rem;
    }
    .fila .corto {
      flex: 0 1 8rem;
      min-width: 7rem;
    }
    .fila .largo {
      flex: 2;
      min-width: 16rem;
    }
    .numero {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class ResolucionesPagina implements OnInit {
  private readonly api = inject(ResolucionesApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  protected readonly grupos = signal<GrupoResoluciones[]>([]);
  protected readonly pos = signal<Record<string, { activo: boolean; color: string }>>({});
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Resolución en edición (id null = nueva) del tipo. */
  protected readonly editando = signal<{ tipo: number; id: number | null } | null>(null);
  protected d: DatosResolucion = VACIA();
  private readonly hoy = new Date().toLocaleDateString('sv-SE');

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const [g, p] = await Promise.all([this.api.listar(), this.api.facturacion()]);
      this.grupos.set(g);
      this.pos.set(p);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nueva(t: TipoResolucion): void {
    this.d = VACIA();
    this.editando.set({ tipo: t.id, id: null });
  }

  protected editar(t: TipoResolucion, r: Resolucion): void {
    this.d = {
      prefijo: r.prefijo,
      resolucion: r.resolucion,
      claveTecnica: '',
      tipoFactura: r.tipoFactura,
      desde: r.desde,
      hasta: r.hasta,
      fechaDesde: r.fechaDesde ?? '',
      fechaHasta: r.fechaHasta ?? '',
      infoQr: r.infoQr ?? '',
    };
    this.editando.set({ tipo: t.id, id: r.id });
  }

  private async hacer(accion: () => Promise<unknown>, mensaje: string): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await accion();
      this.aviso.open(mensaje, 'Cerrar', { duration: 3000 });
      await this.cargar();
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(t: TipoResolucion): Promise<void> {
    const e = this.editando();
    if (!e) return;
    const ok = await this.hacer(
      () => (e.id ? this.api.editar(t.id, e.id, this.d) : this.api.crear(t.id, this.d)),
      e.id ? 'Resolución actualizada.' : 'Resolución creada.',
    );
    if (ok) this.editando.set(null);
  }

  protected activar(t: TipoResolucion, r: Resolucion): Promise<boolean> {
    return this.hacer(
      () => this.api.activar(t.id, r.id, !r.activa),
      r.activa ? 'Resolución desactivada.' : 'Resolución activada.',
    );
  }

  protected async eliminar(t: TipoResolucion, r: Resolucion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar resolución',
      mensaje: `¿Eliminar la resolución ${r.prefijo} ${r.resolucion}? Si ya tiene documentos o cajas que la usan no se elimina: desactívela.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (si) await this.hacer(() => this.api.eliminar(t.id, r.id), 'Resolución eliminada.');
  }

  protected guardarPos(constante: string, activo: boolean, color: string): Promise<boolean> {
    return this.hacer(
      () => this.api.guardarFacturacion(constante, activo, color),
      'Guardado. Las cajas lo reciben en tiempo real.',
    );
  }

  protected vencida(r: Resolucion): boolean {
    return !!r.fechaHasta && r.fechaHasta < this.hoy;
  }

  protected numero(n: number): string {
    return n.toLocaleString('es-CO');
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [a, m, d] = t.split('-');
    return `${d}/${m}/${a}`;
  }
}
