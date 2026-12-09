import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type Asignacion, type EmpleadoNomina, NominaApi, type Opcion } from './nomina-api';

/** Fila editable de un bono o una deducción (concepto del catálogo o uno nuevo por nombre). */
interface FilaAsignacion extends Asignacion {
  /** Clave local para el @for (las nuevas no tienen id). */
  clave: number;
}

let siguienteClave = 1;
const aFila = (a: Asignacion): FilaAsignacion => ({ ...a, clave: siguienteClave++ });
const nueva = (): FilaAsignacion => ({
  id: 0,
  idConcepto: 0,
  concepto: '',
  valor: '',
  desde: null,
  hasta: null,
  clave: siguienteClave++,
});

/**
 * Configuración de nómina de un empleado (pestañas "Bonos y Deducciones" e "Información bancaria
 * básica" de custom/nomina/configuracion.php): cuenta de nómina, bonos recurrentes y deducciones
 * con su vigencia. Se muestra en el panel lateral del listado de empleados.
 *
 * Atajos: B banco, A agregar bono, D agregar deducción; Ctrl+S guarda todo lo cambiado.
 */
@Component({
  selector: 'erp-editor-empleado-nomina',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <section class="tarjeta">
      <h3>Información bancaria</h3>
      <div class="fila">
        <mat-form-field class="largo">
          <mat-label>Banco</mat-label>
          <mat-select erpAtajo="B" [(ngModel)]="idBanco" name="banco" (selectionChange)="tocarBanco()">
            <mat-option [value]="null">Sin banco</mat-option>
            @for (b of bancos(); track b.id) {
              <mat-option [value]="b.id">{{ b.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Tipo de cuenta</mat-label>
          <mat-select [(ngModel)]="tipoCuenta" name="tipo" (selectionChange)="tocarBanco()">
            <mat-option [value]="null">Sin tipo</mat-option>
            @for (t of tiposCuenta(); track t) {
              <mat-option [value]="t">{{ t }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>N° de cuenta</mat-label>
          <input
            matInput
            name="numero"
            maxlength="100"
            [(ngModel)]="numeroCuenta"
            (ngModelChange)="tocarBanco()"
          />
        </mat-form-field>
      </div>
    </section>

    <section class="tarjeta">
      <div class="titulo-seccion">
        <h3>Bonos recurrentes</h3>
        <button mat-stroked-button type="button" erpAtajo="A" (click)="agregar('bonos')">
          <mat-icon>add</mat-icon> Agregar bono
        </button>
      </div>
      @for (b of bonos(); track b.clave) {
        <div class="fila asignacion">
          <mat-form-field class="largo">
            <mat-label>Concepto</mat-label>
            <mat-select
              [ngModel]="b.idConcepto"
              (ngModelChange)="b.idConcepto = $event; tocar('bonos')"
              [name]="'bc' + b.clave"
            >
              <mat-option [value]="0">Nuevo concepto…</mat-option>
              @for (c of catalogoBonos(); track c.id) {
                <mat-option [value]="c.id">{{ c.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (b.idConcepto === 0) {
            <mat-form-field class="largo">
              <mat-label>Nombre del concepto nuevo</mat-label>
              <input
                matInput
                maxlength="300"
                [name]="'bn' + b.clave"
                [ngModel]="b.concepto"
                (ngModelChange)="b.concepto = $event; tocar('bonos')"
              />
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Valor</mat-label>
            <input
              matInput
              erpMoneda
              [name]="'bv' + b.clave"
              [ngModel]="b.valor"
              (ngModelChange)="b.valor = $event; tocar('bonos')"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Desde</mat-label>
            <input
              matInput
              type="date"
              [name]="'bd' + b.clave"
              [ngModel]="b.desde"
              (ngModelChange)="b.desde = $event || null; tocar('bonos')"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Hasta</mat-label>
            <input
              matInput
              type="date"
              [name]="'bh' + b.clave"
              [ngModel]="b.hasta"
              (ngModelChange)="b.hasta = $event || null; tocar('bonos')"
            />
          </mat-form-field>
          <button mat-icon-button type="button" matTooltip="Quitar" (click)="quitar('bonos', b)">
            <mat-icon>delete</mat-icon>
          </button>
        </div>
      } @empty {
        <p class="vacio">Sin bonos recurrentes.</p>
      }
    </section>

    <section class="tarjeta">
      <div class="titulo-seccion">
        <h3>Deducciones</h3>
        <button mat-stroked-button type="button" erpAtajo="D" (click)="agregar('deducciones')">
          <mat-icon>add</mat-icon> Agregar deducción
        </button>
      </div>
      @for (d of deducciones(); track d.clave) {
        <div class="fila asignacion" [class.bloqueada]="!!d.bloqueo">
          <mat-form-field class="largo">
            <mat-label>Concepto</mat-label>
            <mat-select
              [ngModel]="d.idConcepto"
              (ngModelChange)="elegirDeduccion(d, $event)"
              [name]="'dc' + d.clave"
              [disabled]="!!d.bloqueo"
            >
              <mat-option [value]="0">Nuevo concepto…</mat-option>
              @for (c of catalogoDeducciones(); track c.id) {
                <mat-option [value]="c.id">{{ c.label }}</mat-option>
              }
            </mat-select>
            @if (d.bloqueo) {
              <mat-hint>{{ d.bloqueo }}</mat-hint>
            }
          </mat-form-field>
          @if (d.idConcepto === 0) {
            <mat-form-field class="largo">
              <mat-label>Nombre del concepto nuevo</mat-label>
              <input
                matInput
                maxlength="300"
                [name]="'dn' + d.clave"
                [ngModel]="d.concepto"
                (ngModelChange)="d.concepto = $event; tocar('deducciones')"
              />
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Valor</mat-label>
            <input
              matInput
              erpMoneda
              [name]="'dv' + d.clave"
              [disabled]="!!d.bloqueo"
              [ngModel]="d.valor"
              (ngModelChange)="d.valor = $event; tocar('deducciones')"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Desde</mat-label>
            <input
              matInput
              type="date"
              [name]="'dd' + d.clave"
              [disabled]="!!d.bloqueo"
              [ngModel]="d.desde"
              (ngModelChange)="d.desde = $event || null; tocar('deducciones')"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Hasta</mat-label>
            <input
              matInput
              type="date"
              [name]="'dh' + d.clave"
              [disabled]="!!d.bloqueo"
              [ngModel]="d.hasta"
              (ngModelChange)="d.hasta = $event || null; tocar('deducciones')"
            />
          </mat-form-field>
          @if (!d.bloqueo) {
            <button
              mat-icon-button
              type="button"
              matTooltip="Quitar"
              (click)="quitar('deducciones', d)"
            >
              <mat-icon>delete</mat-icon>
            </button>
          }
        </div>
      } @empty {
        <p class="vacio">Sin deducciones.</p>
      }
    </section>

    <div class="acciones">
      <span class="ayuda">Ctrl+S guarda los cambios.</span>
      <button mat-flat-button type="button" [disabled]="ocupado() || !hayCambios()" (click)="guardar()">
        <mat-icon>save</mat-icon> Guardar cambios
      </button>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
      margin: 0;
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .titulo-seccion {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 0.75rem;
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .titulo-seccion h3 {
      margin: 0;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 0.75rem;
      align-items: center;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 9rem;
    }
    .fila .largo {
      flex: 2;
      min-width: 13rem;
    }
    .bloqueada {
      opacity: 0.75;
    }
    .vacio,
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      margin: 0;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 1rem;
    }
  `,
})
export class EditorEmpleadoNomina implements OnInit {
  private readonly api = inject(NominaApi);
  private readonly aviso = inject(MatSnackBar);

  readonly empleado = input.required<EmpleadoNomina>();
  readonly bancos = input.required<Opcion[]>();
  readonly tiposCuenta = input.required<string[]>();
  /** Se guardó algo: el listado se recarga. */
  readonly guardado = output<void>();

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly bonos = signal<FilaAsignacion[]>([]);
  protected readonly deducciones = signal<FilaAsignacion[]>([]);
  protected readonly catalogoBonos = signal<Opcion[]>([]);
  protected readonly catalogoDeducciones = signal<Array<Opcion & { valor: string }>>([]);
  private readonly cambiados = signal(new Set<'banco' | 'bonos' | 'deducciones'>());
  protected readonly hayCambios = () => this.cambiados().size > 0;
  private eliminados = { bonos: [] as number[], deducciones: [] as number[] };

  protected idBanco: number | null = null;
  protected tipoCuenta: string | null = null;
  protected numeroCuenta = '';

  async ngOnInit(): Promise<void> {
    const e = this.empleado();
    this.idBanco = e.idBanco ? Number(e.idBanco) : null;
    this.tipoCuenta = e.tipoCuenta || null;
    this.numeroCuenta = e.numeroCuenta ?? '';
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const id = this.empleado().id;
      const [b, d] = await Promise.all([this.api.bonos(id), this.api.deducciones(id)]);
      this.bonos.set(b.asignados.map(aFila));
      this.catalogoBonos.set(b.catalogo);
      this.deducciones.set(d.asignados.map(aFila));
      this.catalogoDeducciones.set(d.catalogo);
      this.eliminados = { bonos: [], deducciones: [] };
      this.cambiados.set(new Set());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected tocarBanco(): void {
    this.tocar('banco');
  }

  protected tocar(que: 'banco' | 'bonos' | 'deducciones'): void {
    this.cambiados.update((s) => new Set(s).add(que));
  }

  protected agregar(que: 'bonos' | 'deducciones'): void {
    this[que].update((l) => [...l, nueva()]);
    this.tocar(que);
  }

  protected quitar(que: 'bonos' | 'deducciones', f: FilaAsignacion): void {
    if (f.id > 0) this.eliminados[que].push(f.id);
    this[que].update((l) => l.filter((x) => x.clave !== f.clave));
    this.tocar(que);
  }

  /** Al elegir una deducción del catálogo se propone su valor (como configuracion.js). */
  protected elegirDeduccion(d: FilaAsignacion, idConcepto: number): void {
    d.idConcepto = idConcepto;
    const c = this.catalogoDeducciones().find((x) => x.id === idConcepto);
    if (c && !d.valor) d.valor = c.valor;
    this.deducciones.update((l) => [...l]);
    this.tocar('deducciones');
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.hayCambios()) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const id = this.empleado().id;
    const cambiados = this.cambiados();
    this.ocupado.set(true);
    this.error.set(null);
    try {
      if (cambiados.has('banco')) {
        await this.api.guardarBanco(id, {
          idBanco: this.idBanco,
          tipoCuenta: this.tipoCuenta,
          numeroCuenta: this.numeroCuenta.trim() || null,
        });
      }
      if (cambiados.has('bonos')) {
        await this.api.guardarBonos(id, this.bonos(), this.eliminados.bonos);
      }
      if (cambiados.has('deducciones')) {
        const editables = this.deducciones().filter((d) => !d.bloqueo);
        await this.api.guardarDeducciones(id, editables, this.eliminados.deducciones);
      }
      this.aviso.open('Configuración del empleado guardada', 'Cerrar', { duration: 4000 });
      this.guardado.emit();
      this.ocupado.set(false);
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      this.ocupado.set(false);
    }
  }
}
