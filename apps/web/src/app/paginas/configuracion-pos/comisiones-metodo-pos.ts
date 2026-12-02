import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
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
import { type MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';

interface Comision {
  id: number;
  idMetodo: number;
  codeMetodo: string;
  metodo: string;
  idServicio: number;
  servicio: string;
  porcentaje: string;
  montoFijo: string;
  agregarAutomatico: boolean;
  pedirPin: boolean;
  activo: boolean;
}
interface Pantalla {
  comisiones: Comision[];
  metodos: Array<{ id: number; code: string; metodo: string }>;
  servicios: Array<{ id: number; label: string }>;
  mensaje?: string;
}
type CampoSiNo = 'activo' | 'agregarAutomatico' | 'pedirPin';

const BASE = '/api/web/configuracion-pos/comisiones-metodo';
const VENTA_EJEMPLO = 100000;

/**
 * Comisión por método de pago (reemplaza integrospos/admin/comisionMetodo.php): cuando el cliente paga
 * con el método elegido, el POS agrega a la venta el servicio con total × porcentaje + monto fijo.
 * Formulario a la izquierda y lista a la derecha; los cambios llegan a las cajas al instante.
 */
@Component({
  selector: 'erp-comisiones-metodo-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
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
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    <p class="ayuda">
      <mat-icon>info</mat-icon>
      <span>
        Cuando el cliente paga con el método elegido, el POS agrega a la venta el
        <strong>servicio</strong> con el valor de la comisión:
        <code>total de la venta × porcentaje + monto fijo</code>. Con
        <strong>Agregar automáticamente</strong> se agrega sin preguntar; si no, el cajero decide.
        Con <strong>Pedir PIN</strong> el POS pide el PIN antes de aplicarla. Solo aparecen los
        métodos de pago con la etiqueta <strong>POS</strong>.
      </span>
    </p>
    @if (cargado() && metodos().length === 0) {
      <p class="error" role="alert">
        <mat-icon>warning</mat-icon> No hay métodos de pago con la etiqueta POS. Asigne la
        categoría POS a las cuentas bancarias que se usan como método de pago en el POS.
      </p>
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="columnas">
      <form class="tarjeta formulario" (ngSubmit)="guardar()">
        <h3>{{ editando() ? 'Editar comisión' : 'Agregar comisión' }}</h3>
        <mat-form-field>
          <mat-label>Método de pago</mat-label>
          <mat-select name="metodo" [(ngModel)]="fkAccount" required>
            @for (m of metodos(); track m.id) {
              <mat-option [value]="m.id"
                >{{ m.metodo }}{{ m.code && m.code !== m.metodo ? ' (' + m.code + ')' : '' }}</mat-option
              >
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Servicio que se agrega a la venta</mat-label>
          <mat-select name="servicio" [(ngModel)]="fkProduct" required>
            @for (s of servicios(); track s.id) {
              <mat-option [value]="s.id">{{ s.label }}</mat-option>
            }
          </mat-select>
          @if (cargado() && servicios().length === 0) {
            <mat-hint>No hay servicios a la venta.</mat-hint>
          }
        </mat-form-field>
        <div class="fila">
          <mat-form-field>
            <mat-label>Porcentaje</mat-label>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="porcentaje"
              [ngModel]="porcentaje()"
              (ngModelChange)="porcentaje.set($event)"
            />
            <span matTextSuffix>&nbsp;%</span>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Monto fijo</mat-label>
            <span matTextPrefix>$&nbsp;</span>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="montoFijo"
              [ngModel]="montoFijo()"
              (ngModelChange)="montoFijo.set($event)"
            />
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-checkbox name="auto" [(ngModel)]="agregarAutomatico"
            >Agregar automáticamente</mat-checkbox
          >
          <mat-checkbox
            name="pin"
            [(ngModel)]="pedirPin"
            matTooltip="El POS pide el PIN de un supervisor antes de aplicar la comisión"
            >Pedir PIN</mat-checkbox
          >
        </div>
        @if (ejemplo(); as ej) {
          <p class="ejemplo">
            Venta de {{ pesos(ventaEjemplo) }} → comisión
            <strong class="moneda-inline">{{ pesos(ej) }}</strong>
          </p>
        }
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Agregar' }}
          </button>
        </div>
      </form>

      <div class="tarjeta lista">
        <h3>Comisiones configuradas</h3>
        <table class="tabla">
          <thead>
            <tr>
              <th>Método de pago</th>
              <th>Servicio</th>
              <th class="moneda">Porcentaje</th>
              <th class="moneda">Monto fijo</th>
              <th>Automática</th>
              <th>Pedir PIN</th>
              <th>Activa</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (c of comisiones(); track c.id) {
              <tr [class.inactiva]="!c.activo" [class.seleccionada]="editando() === c.id">
                <td>{{ c.metodo || '#' + c.idMetodo }}</td>
                <td>{{ c.servicio }}</td>
                <td class="moneda">{{ c.porcentaje }} %</td>
                <td class="moneda">{{ pesos(c.montoFijo) }}</td>
                <td>
                  <mat-slide-toggle
                    [checked]="c.agregarAutomatico"
                    (change)="cambiar(c, 'agregarAutomatico', $event)"
                    aria-label="Agregar automáticamente"
                  />
                </td>
                <td>
                  <mat-slide-toggle
                    [checked]="c.pedirPin"
                    (change)="cambiar(c, 'pedirPin', $event)"
                    aria-label="Pedir PIN"
                  />
                </td>
                <td>
                  <mat-slide-toggle
                    [checked]="c.activo"
                    (change)="cambiar(c, 'activo', $event)"
                    aria-label="Activa"
                  />
                </td>
                <td class="acciones">
                  <button mat-icon-button matTooltip="Editar" (click)="editar(c)">
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button mat-icon-button matTooltip="Eliminar" (click)="eliminar(c)">
                    <mat-icon>delete</mat-icon>
                  </button>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="8" class="vacio">No hay comisiones configuradas.</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .ayuda,
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      margin: 0 0 0.75rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .columnas {
      display: grid;
      grid-template-columns: minmax(18rem, 26rem) 1fr;
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 960px) {
      .columnas {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .formulario {
      display: flex;
      flex-direction: column;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 8rem;
    }
    .ejemplo {
      margin: 0.75rem 0;
      font-variant-numeric: tabular-nums;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .lista {
      overflow-x: auto;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      background: var(--mat-sys-surface);
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.5rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla .moneda {
      text-align: right;
    }
    .acciones {
      width: 1%;
      white-space: nowrap;
    }
    .inactiva td {
      color: var(--mat-sys-on-surface-variant);
    }
    .seleccionada td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .vacio {
      text-align: center !important;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ComisionesMetodoPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  protected readonly pesos = formatoPesos;
  protected readonly ventaEjemplo = String(VENTA_EJEMPLO);

  protected readonly comisiones = signal<Comision[]>([]);
  protected readonly metodos = signal<Pantalla['metodos']>([]);
  protected readonly servicios = signal<Pantalla['servicios']>([]);
  protected readonly cargado = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  /** id de la comisión en edición; null = nueva. */
  protected readonly editando = signal<number | null>(null);

  protected fkAccount: number | null = null;
  protected fkProduct: number | null = null;
  protected readonly porcentaje = signal('0');
  protected readonly montoFijo = signal('0');
  protected agregarAutomatico = false;
  protected pedirPin = false;

  /** Comisión de una venta de ejemplo (solo informativa; el POS la calcula). */
  protected readonly ejemplo = computed(() => {
    const p = Number(this.porcentaje().replace(',', '.')) || 0;
    const m = Number(this.montoFijo().replace(',', '.')) || 0;
    if (p <= 0 && m <= 0) return null;
    return String(Math.round(((VENTA_EJEMPLO * p) / 100 + m) * 100) / 100);
  });

  async ngOnInit(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
    this.cargado.set(true);
  }

  private poner(p: Pantalla): void {
    this.comisiones.set(p.comisiones);
    this.metodos.set(p.metodos);
    this.servicios.set(p.servicios);
    if (p.mensaje) this.aviso.open(p.mensaje, 'Cerrar', { duration: 4000 });
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.fkAccount = null;
    this.fkProduct = null;
    this.porcentaje.set('0');
    this.montoFijo.set('0');
    this.agregarAutomatico = false;
    this.pedirPin = false;
    this.error.set(null);
  }

  protected editar(c: Comision): void {
    this.editando.set(c.id);
    this.fkAccount = c.idMetodo;
    this.fkProduct = c.idServicio;
    this.porcentaje.set(c.porcentaje);
    this.montoFijo.set(c.montoFijo);
    this.agregarAutomatico = c.agregarAutomatico;
    this.pedirPin = c.pedirPin;
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<Pantalla>): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const cuerpo = {
      fkAccount: this.fkAccount ?? 0,
      fkProduct: this.fkProduct ?? 0,
      porcentaje: this.porcentaje(),
      montoFijo: this.montoFijo(),
      agregarAutomatico: this.agregarAutomatico,
      pedirPin: this.pedirPin,
    };
    const id = this.editando();
    const ok = await this.hacer(() =>
      firstValueFrom(
        id === null
          ? this.http.post<Pantalla>(BASE, cuerpo)
          : this.http.put<Pantalla>(`${BASE}/${id}`, cuerpo),
      ),
    );
    if (ok) this.limpiar();
  }

  protected async cambiar(c: Comision, campo: CampoSiNo, e: MatSlideToggleChange): Promise<void> {
    const valor = e.checked;
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.put<Pantalla>(`${BASE}/${c.id}/${campo}`, { valor })),
    );
    // Si falló, el interruptor vuelve al valor guardado.
    if (!ok) e.source.checked = !valor;
  }

  protected async eliminar(c: Comision): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar comisión',
      mensaje: `¿Eliminar la comisión de ${c.metodo || 'este método de pago'}? Las cajas dejarán de aplicarla.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() => firstValueFrom(this.http.delete<Pantalla>(`${BASE}/${c.id}`)));
    if (ok && this.editando() === c.id) this.limpiar();
  }
}
