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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CatalogosCostos,
  type CostosUtilidadFactura,
  type DatosCosto,
  FacturasApi,
} from './facturas-api';

type Costo = CostosUtilidadFactura['costos'][number];

/**
 * Agregar o editar un costo vinculado a la factura (formulario de integros
 * facture/costos.php): por cantidad × valor unitario o, en tipos "por horas", horas de un empleado
 * calculadas con su salario y el recargo de nómina, o un valor manual.
 */
@Component({
  selector: 'erp-formulario-costo',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="formulario" (ngSubmit)="guardar()">
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <div class="fila">
        <mat-form-field>
          <mat-label>Tipo de costo</mat-label>
          <mat-select
            name="tipo"
            [ngModel]="d().idTipo"
            (ngModelChange)="poner({ idTipo: $event })"
            required
          >
            @for (t of tiposDisponibles(); track t.id) {
              <mat-option [value]="t.id"
                >{{ t.nombre }}{{ t.activo ? '' : ' (inactivo)' }}</mat-option
              >
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="corto">
          <mat-label>Fecha</mat-label>
          <input
            matInput
            type="date"
            name="fecha"
            [ngModel]="d().fecha"
            (ngModelChange)="poner({ fecha: $event })"
            required
          />
        </mat-form-field>
        <mat-form-field class="largo">
          <mat-label>Descripción</mat-label>
          <input
            matInput
            name="descripcion"
            maxlength="255"
            [ngModel]="d().descripcion"
            (ngModelChange)="poner({ descripcion: $event })"
          />
        </mat-form-field>
      </div>

      @if (porHoras()) {
        <div class="fila">
          <mat-form-field>
            <mat-label>Empleado</mat-label>
            <mat-select
              name="empleado"
              [ngModel]="d().idEmpleado"
              (ngModelChange)="poner({ idEmpleado: $event })"
            >
              <mat-option [value]="null">(sin empleado)</mat-option>
              @for (e of catalogos().empleados; track e.id) {
                <mat-option [value]="e.id">{{ e.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Tipo de hora</mat-label>
            <mat-select
              name="tipoHora"
              [ngModel]="d().tipoHora ?? 'MANUAL'"
              (ngModelChange)="poner({ tipoHora: $event })"
              [disabled]="!d().idEmpleado"
            >
              @for (h of catalogos().tiposHora; track h.codigo) {
                <mat-option [value]="h.codigo">{{ h.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Horas</mat-label>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="horas"
              [ngModel]="d().cantidad"
              (ngModelChange)="poner({ cantidad: $event })"
            />
          </mat-form-field>
          @if (manual()) {
            <mat-form-field class="corto">
              <mat-label>Valor total</mat-label>
              <input
                matInput
                class="moneda"
                inputmode="decimal"
                name="valorTotal"
                [ngModel]="d().valorTotal"
                (ngModelChange)="poner({ valorTotal: $event })"
                required
              />
            </mat-form-field>
          } @else {
            <button mat-stroked-button type="button" (click)="calcular()" [disabled]="ocupado()">
              <mat-icon>calculate</mat-icon> Calcular
            </button>
          }
        </div>
        @if (!manual() && calculo(); as c) {
          <p class="calculo">
            Total <strong class="moneda-inline">{{ pesos(c.total) }}</strong> · recargo
            {{ c.recargo }} %
            @if (c.valorHora) {
              · valor hora {{ pesos(c.valorHora) }} (salario {{ pesos(c.salario ?? '0') }} /
              {{ c.horasMes }} h)
            }
          </p>
        }
      } @else {
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Cantidad</mat-label>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="cantidad"
              [ngModel]="d().cantidad"
              (ngModelChange)="poner({ cantidad: $event })"
              required
            />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Valor unitario</mat-label>
            <input
              matInput
              class="moneda"
              inputmode="decimal"
              name="valorUnitario"
              [ngModel]="d().valorUnitario"
              (ngModelChange)="poner({ valorUnitario: $event })"
              required
            />
          </mat-form-field>
          <p class="calculo">
            Total <strong>{{ pesos(totalSimple()) }}</strong>
          </p>
        </div>
      }

      <div class="fila">
        <mat-form-field class="largo">
          <mat-label>Línea de la factura (opcional)</mat-label>
          <mat-select
            name="linea"
            [ngModel]="d().idLinea"
            (ngModelChange)="poner({ idLinea: $event })"
          >
            <mat-option [value]="null">(toda la factura)</mat-option>
            @for (l of catalogos().lineas; track l.id) {
              <mat-option [value]="l.id">{{ l.texto }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (catalogos().centros.length > 0) {
          <mat-form-field>
            <mat-label>Centro de costos</mat-label>
            <mat-select
              name="centro"
              [ngModel]="d().idCentro"
              (ngModelChange)="poner({ idCentro: $event })"
            >
              <mat-option [value]="null">(ninguno)</mat-option>
              @for (c of catalogos().centros; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
      </div>
      <div class="botones">
        <button mat-button type="button" (click)="cancelar.emit()">Cancelar</button>
        <button mat-flat-button type="submit" [disabled]="ocupado()">
          <mat-icon>save</mat-icon> {{ costo() ? 'Guardar cambios' : 'Agregar costo' }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .formulario {
      padding: 0.75rem;
      margin: 0.5rem 0;
      background: color-mix(in srgb, var(--mat-sys-tertiary) 6%, var(--mat-sys-surface));
      border-left: 3px solid var(--mat-sys-tertiary);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 11rem;
    }
    .fila .corto {
      flex: 0 1 9rem;
      min-width: 8rem;
    }
    .fila .largo {
      flex: 2;
      min-width: 16rem;
    }
    .calculo {
      margin: 0 0 1rem;
      font-variant-numeric: tabular-nums;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class FormularioCosto implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  readonly catalogos = input.required<CatalogosCostos>();
  /** null = costo nuevo. */
  readonly costo = input<Costo | null>(null);
  readonly guardado = output<void>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly d = signal<DatosCosto>({
    idTipo: null,
    idLinea: null,
    idEmpleado: null,
    idCentro: null,
    tipoHora: 'MANUAL',
    fecha: new Date().toLocaleDateString('sv-SE'),
    descripcion: '',
    cantidad: '1',
    valorUnitario: '',
    valorTotal: '',
  });
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly calculo = signal<{
    total: string;
    recargo: string;
    salario?: string;
    horasMes?: string;
    valorHora?: string;
  } | null>(null);

  /** Activos y, al editar, el tipo del costo aunque esté inactivo. */
  protected readonly tiposDisponibles = computed(() =>
    this.catalogos().tipos.filter((t) => t.activo || t.id === this.costo()?.idTipo),
  );
  protected readonly porHoras = computed(
    () => this.catalogos().tipos.find((t) => t.id === this.d().idTipo)?.porHoras ?? false,
  );
  protected readonly manual = computed(
    () => !this.d().idEmpleado || (this.d().tipoHora ?? 'MANUAL') === 'MANUAL',
  );
  protected readonly totalSimple = computed(() => {
    const c = Number(this.d().cantidad.replace(',', '.'));
    const v = Number(this.d().valorUnitario.replace(',', '.'));
    return Number.isFinite(c * v) ? String(Math.round(c * v * 100) / 100) : '0';
  });

  ngOnInit(): void {
    const c = this.costo();
    if (c) {
      const manual = c.tipoHora === 'MANUAL';
      this.d.set({
        idTipo: c.idTipo,
        idLinea: c.idLinea,
        idEmpleado: c.idEmpleado,
        idCentro: c.idCentro,
        tipoHora: c.tipoHora ?? 'MANUAL',
        fecha: (c.fecha ?? '').slice(0, 10),
        descripcion: c.descripcion ?? '',
        cantidad: String(Number(c.cantidad)),
        valorUnitario: c.valorUnitario === null ? '' : String(Number(c.valorUnitario)),
        valorTotal: manual ? String(Number(c.total)) : '',
      });
    } else {
      this.d.update((d) => ({ ...d, idTipo: this.tiposDisponibles()[0]?.id ?? null }));
    }
  }

  protected poner(cambio: Partial<DatosCosto>): void {
    this.d.update((d) => ({ ...d, ...cambio }));
    this.calculo.set(null);
  }

  protected async calcular(): Promise<void> {
    const d = this.d();
    if (!d.idEmpleado || !d.tipoHora) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.calculo.set(
        await this.api.calcularHoras(this.idFactura(), {
          idCosto: this.costo()?.id ?? null,
          idEmpleado: d.idEmpleado,
          tipoHora: d.tipoHora,
          horas: d.cantidad,
        }),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const d = this.d();
      await this.api.guardarCosto(this.idFactura(), this.costo()?.id ?? null, {
        ...d,
        cantidad: d.cantidad.replace(',', '.') || '0',
        valorUnitario: d.valorUnitario.replace(',', '.') || '0',
        valorTotal: d.valorTotal.replace(',', '.') || '0',
      });
      this.guardado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
