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
import { type Asignacion, type CuentasEmpleadoNomina, type EmpleadoNomina, NominaConfiguracionApi } from './configuracion/configuracion-api';
import { type Opcion } from './comun/api-comun';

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
 * básica" de custom/nomina/configuracion.php): cuenta a la que se le paga, cuenta de la empresa
 * para pagar, bonos recurrentes y deducciones con su vigencia. Se muestra en el panel lateral del
 * listado de empleados.
 *
 * La cuenta del empleado es la predeterminada de RRHH y Banco (fuente única): aquí solo se ve y se
 * elige cuál de sus cuentas es la predeterminada; agregarlas o editarlas es en RRHH y Banco.
 *
 * Atajos: P cuenta predeterminada, R abrir RRHH y Banco, B cuenta de la empresa, A agregar bono,
 * D agregar deducción; Ctrl+S guarda todo lo cambiado.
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
      <div class="titulo-seccion">
        <h3>Información bancaria</h3>
        <span class="botones">
          <button
            mat-icon-button
            type="button"
            matTooltip="Volver a leer las cuentas"
            [disabled]="ocupado()"
            (click)="recargarCuentas()"
          >
            <mat-icon>refresh</mat-icon>
          </button>
          <a
            mat-stroked-button
            erpAtajo="R"
            [href]="'/v/usuarios/' + empleado().id + '?pestana=banco'"
            target="_blank"
            rel="noopener"
          >
            <mat-icon>open_in_new</mat-icon> Abrir RRHH y Banco
          </a>
        </span>
      </div>
      @if (cuentas(); as k) {
        @if (k.cuentaPago.aviso; as aviso) {
          <p class="aviso" role="status"><mat-icon>warning</mat-icon> {{ aviso }}</p>
        }
        <dl class="cuenta">
          <div>
            <dt>Banco</dt>
            <dd>{{ k.cuentaPago.banco || '—' }}</dd>
          </div>
          <div>
            <dt>Código ACH</dt>
            <dd>{{ k.cuentaPago.codigoBanco || '—' }}</dd>
          </div>
          <div>
            <dt>Tipo de cuenta</dt>
            <dd>{{ k.cuentaPago.tipoCuentaTexto || '—' }}</dd>
          </div>
          <div>
            <dt>N° de cuenta</dt>
            <dd>{{ k.cuentaPago.numero || '—' }}</dd>
          </div>
        </dl>
        @if (k.cuentas.length > 0) {
          <div class="fila">
            <mat-form-field class="largo">
              <mat-label>Cuenta a la que se le paga (predeterminada)</mat-label>
              <mat-select
                erpAtajo="P"
                name="predeterminada"
                [value]="idPredeterminada()"
                [disabled]="ocupado()"
                (selectionChange)="elegirPredeterminada($event.value)"
              >
                @for (c of k.cuentas; track c.id) {
                  <mat-option [value]="c.id">{{ c.etiqueta }}</mat-option>
                }
              </mat-select>
              <mat-hint>Se guarda al elegirla. Las cuentas se agregan y editan en RRHH y Banco.</mat-hint>
            </mat-form-field>
          </div>
        }
      }
      <div class="fila">
        <mat-form-field class="largo">
          <mat-label>Cuenta de la empresa para pagar</mat-label>
          <mat-select
            erpAtajo="B"
            [(ngModel)]="idCuentaEmpresa"
            name="cuentaEmpresa"
            (selectionChange)="tocar('cuentaEmpresa')"
          >
            <mat-option [value]="null">Sin cuenta</mat-option>
            @for (b of cuentasEmpresa(); track b.id) {
              <mat-option [value]="b.id">{{ b.label }}</mat-option>
            }
          </mat-select>
          <mat-hint>La cuenta bancaria de la empresa desde la que sale el pago.</mat-hint>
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
    .botones {
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
      margin: 0 0 0.75rem;
    }
    .cuenta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.5rem;
      margin: 0 0 0.75rem;
    }
    .cuenta dt {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cuenta dd {
      margin: 0;
      font-weight: 500;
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
  private readonly api = inject(NominaConfiguracionApi);
  private readonly aviso = inject(MatSnackBar);

  readonly empleado = input.required<EmpleadoNomina>();
  /** Cuentas abiertas de la empresa (desde cuál se le paga). */
  readonly cuentasEmpresa = input.required<Opcion[]>();
  /** Se guardó algo: el listado se recarga. */
  readonly guardado = output<void>();

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly bonos = signal<FilaAsignacion[]>([]);
  protected readonly deducciones = signal<FilaAsignacion[]>([]);
  protected readonly catalogoBonos = signal<Opcion[]>([]);
  protected readonly catalogoDeducciones = signal<Array<Opcion & { valor: string }>>([]);
  /** Cuenta de pago del empleado y sus cuentas de RRHH y Banco. */
  protected readonly cuentas = signal<CuentasEmpleadoNomina | null>(null);
  protected readonly idPredeterminada = () =>
    this.cuentas()?.cuentas.find((c) => c.predeterminada)?.id ?? null;
  private readonly cambiados = signal(new Set<'cuentaEmpresa' | 'bonos' | 'deducciones'>());
  protected readonly hayCambios = () => this.cambiados().size > 0;
  private eliminados = { bonos: [] as number[], deducciones: [] as number[] };

  protected idCuentaEmpresa: number | null = null;

  async ngOnInit(): Promise<void> {
    const e = this.empleado();
    this.idCuentaEmpresa = e.idCuentaEmpresa ? Number(e.idCuentaEmpresa) : null;
    this.cuentas.set({ cuentaPago: e.cuentaPago, cuentas: [] });
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const id = this.empleado().id;
      const [b, d, k] = await Promise.all([
        this.api.bonos(id),
        this.api.deducciones(id),
        this.api.cuentasEmpleado(id),
      ]);
      this.cuentas.set(k);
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

  /** Después de agregar o editar cuentas en RRHH y Banco (otra ventana). */
  protected async recargarCuentas(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.cuentas.set(await this.api.cuentasEmpleado(this.empleado().id));
      this.guardado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Cambia la predeterminada al momento (transacción en el servidor, como en RRHH y Banco). */
  protected async elegirPredeterminada(idCuenta: number): Promise<void> {
    if (idCuenta === this.idPredeterminada()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.cuentas.set(await this.api.elegirCuentaPredeterminada(this.empleado().id, idCuenta));
      this.aviso.open('Cuenta predeterminada actualizada', 'Cerrar', { duration: 4000 });
      this.guardado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      // El select vuelve a mostrar la que sigue siendo la predeterminada.
      this.cuentas.update((k) => (k ? { ...k } : k));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected tocar(que: 'cuentaEmpresa' | 'bonos' | 'deducciones'): void {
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
      if (cambiados.has('cuentaEmpresa')) {
        await this.api.guardarCuentaEmpresa(id, this.idCuentaEmpresa);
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
