import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from './formato-tercero';
import {
  type CatalogosCliente,
  type DatosProveedor,
  type DocumentoCliente,
  TercerosApi,
  type VistaProveedor,
} from './terceros-api';

/** Estados de Dolibarr de pedidos y facturas de proveedor. */
const ESTADOS: Record<'pedido' | 'factura', Record<number, string>> = {
  pedido: {
    0: 'Borrador',
    1: 'Validado',
    2: 'Aprobado',
    3: 'Pedido',
    4: 'Recibido parcial',
    5: 'Recibido',
    6: 'Cancelado',
    7: 'Cancelado',
    9: 'Rechazado',
  },
  factura: { 0: 'Borrador', 1: 'Pendiente', 2: 'Pagada', 3: 'Abandonada' },
};

/**
 * Pestaña Proveedor del tercero (fourn/card.php): resumen de compras (lo que se le debe, pedidos y
 * facturas), condiciones de compra y descuento de proveedor con historial. Cambiar exige
 * societe.creer.
 */
@Component({
  selector: 'erp-proveedor-tercero',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (vista(); as v) {
      <section class="tarjetas" aria-label="Resumen">
        <div class="tarjeta">
          <span class="etiqueta">Le debemos</span>
          <strong class="moneda">{{ pesos(v.resumen.saldoPendiente) }}</strong>
        </div>
        <div class="tarjeta" [class.mala]="v.resumen.saldoVencido !== '0.00'">
          <span class="etiqueta">Vencido</span>
          <strong class="moneda">{{ pesos(v.resumen.saldoVencido) }}</strong>
        </div>
        <div class="tarjeta">
          <span class="etiqueta">Descuentos disponibles</span>
          <strong class="moneda">{{ pesos(v.resumen.descuentosDisponibles) }}</strong>
        </div>
        <div class="tarjeta">
          <span class="etiqueta">Descuento de proveedor</span>
          <strong>{{ porcentaje(v.datos.descuentoRelativo) }}</strong>
        </div>
      </section>

      <form [formGroup]="form" (ngSubmit)="guardar()">
        <h3>Condiciones de compra</h3>
        <div class="fila">
          <mat-form-field>
            <mat-label>Condiciones de pago</mat-label>
            <mat-select formControlName="idCondicionPago">
              <mat-option [value]="null">—</mat-option>
              @for (o of catalogos()?.condicionesPago ?? []; track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Forma de pago</mat-label>
            <mat-select formControlName="idModoPago">
              <mat-option [value]="null">—</mat-option>
              @for (o of catalogos()?.modosPago ?? []; track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Cuenta bancaria de pago</mat-label>
            <mat-select formControlName="idCuentaBancaria">
              <mat-option [value]="null">—</mat-option>
              @for (o of catalogos()?.cuentasBancarias ?? []; track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
            <mat-hint>Es la misma de la pestaña Cliente.</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Código contable proveedor</mat-label>
            <input matInput formControlName="codigoContable" maxlength="32" autocomplete="off" />
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>ID tributario extranjero</mat-label>
            <input
              matInput
              formControlName="idTributarioExterior"
              maxlength="20"
              autocomplete="off"
            />
            <mat-hint>Solo proveedores del exterior (VAT, EIN…).</mat-hint>
          </mat-form-field>
        </div>
        @if (puedeEditar()) {
          <div class="acciones-form">
            <button
              mat-button
              type="button"
              (click)="llenar(v)"
              [disabled]="!form.dirty || ocupado()"
            >
              Descartar
            </button>
            <button
              mat-flat-button
              type="submit"
              [disabled]="form.invalid || !form.dirty || ocupado()"
            >
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        }
      </form>

      <h3>Descuento de proveedor</h3>
      @if (puedeEditar()) {
        <form class="descuento" [formGroup]="formDescuento" (ngSubmit)="cambiarDescuento()">
          <mat-form-field class="corto">
            <mat-label>Nuevo descuento</mat-label>
            <input matInput formControlName="porcentaje" inputmode="decimal" autocomplete="off" />
            <span matTextSuffix>%</span>
            @if (formDescuento.controls.porcentaje.invalid) {
              <mat-error>De 0 a 100</mat-error>
            }
          </mat-form-field>
          <mat-form-field class="motivo">
            <mat-label>Motivo</mat-label>
            <input matInput formControlName="nota" maxlength="1000" autocomplete="off" />
          </mat-form-field>
          <button mat-stroked-button type="submit" [disabled]="formDescuento.invalid || ocupado()">
            Cambiar
          </button>
        </form>
      }
      @if (v.historialDescuento.length) {
        <ul class="historial">
          @for (h of v.historialDescuento; track $index) {
            <li>
              <strong>{{ porcentaje(h.porcentaje) }}</strong>
              <span>{{ h.nota }}</span>
              <span class="tenue">{{ fecha(h.fecha) }}{{ h.autor ? ' · ' + h.autor : '' }}</span>
            </li>
          }
        </ul>
      } @else {
        <p class="tenue">Sin cambios registrados.</p>
      }

      <h3>Últimos documentos</h3>
      <div class="documentos">
        @for (b of bloques(); track b.titulo) {
          <section>
            <header>
              <span>{{ b.titulo }}</span>
              <span class="tenue"
                >{{ b.cantidad }} en total{{ b.extra ? ' · ' + b.extra : '' }}</span
              >
            </header>
            @if (b.ultimos.length === 0) {
              <p class="tenue">Ninguno.</p>
            }
            @for (d of b.ultimos; track d.id) {
              <div class="documento">
                <span class="ref">{{ d.ref }}</span>
                <span class="tenue">{{ fecha(d.fecha) }}</span>
                <span class="estado">{{ estado(b.tipo, d) }}</span>
                <span class="monto">{{ pesos(d.totalSinIva) }}</span>
              </div>
            }
          </section>
        }
      </div>
      <p class="tenue nota">Montos de documentos sin IVA. Los saldos incluyen IVA.</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
      gap: 0.75rem;
      margin-bottom: 0.5rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      padding: 0.75rem 1rem;
      border-radius: 0;
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .tarjeta.mala strong {
      color: var(--mat-sys-error);
    }
    .etiqueta,
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.82rem;
    }
    .alerta {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      color: var(--mat-sys-error);
      font-size: 0.78rem;
    }
    .alerta mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .acciones-form {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .descuento {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 1rem;
    }
    .descuento .corto {
      flex: 0 1 9rem;
    }
    .descuento .motivo {
      flex: 1;
      min-width: 12rem;
    }
    .historial {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .historial li {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.75rem;
      align-items: baseline;
      padding: 0.4rem 0;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .historial li:last-child {
      border-bottom: 0;
    }
    .historial .tenue {
      margin-left: auto;
    }
    .documentos {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: 0.75rem;
    }
    .documentos section {
      padding: 0.6rem 0.9rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0;
    }
    .documentos header {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      font-weight: 600;
      margin-bottom: 0.35rem;
    }
    .documento {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0 0.5rem;
      padding: 0.35rem 0;
      border-top: 1px solid var(--mat-sys-outline-variant);
      font-size: 0.88rem;
    }
    .documento .ref {
      font-weight: 600;
    }
    .documento .monto {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .estado {
      justify-self: start;
      padding: 0 0.45rem;
      border-radius: 0;
      font-size: 0.72rem;
      background: var(--mat-sys-surface-container-high);
    }
    .nota {
      margin-top: 0.75rem;
    }
  `,
})
export class ProveedorTercero {
  private readonly api = inject(TercerosApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);

  readonly idTercero = input.required<number>();

  protected readonly vista = signal<VistaProveedor | null>(null);
  protected readonly catalogos = signal<CatalogosCliente | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly puedeEditar = computed(() => this.sesion.tiene('societe.creer'));
  protected readonly bloques = computed(() => {
    const r = this.vista()?.resumen;
    if (!r) return [];
    return [
      {
        tipo: 'pedido' as const,
        titulo: 'Pedidos a proveedor',
        cantidad: r.pedidos.cantidad,
        extra: r.pedidos.porFacturar
          ? `${r.pedidos.porFacturar} recibidos sin facturar`
          : `abiertos ${formatoPesos(r.pedidos.totalAbiertos)}`,
        ultimos: r.pedidos.ultimos,
      },
      {
        tipo: 'factura' as const,
        titulo: 'Facturas de proveedor',
        cantidad: r.facturas.cantidad,
        extra: '',
        ultimos: r.facturas.ultimos,
      },
    ];
  });

  protected readonly form = new FormGroup({
    idCondicionPago: new FormControl<number | null>(null),
    idModoPago: new FormControl<number | null>(null),
    idCuentaBancaria: new FormControl<number | null>(null),
    codigoContable: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(32)],
    }),
    idTributarioExterior: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(20)],
    }),
  });
  protected readonly formDescuento = new FormGroup({
    porcentaje: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(/^\d{1,3}([.,]\d{1,2})?$/),
        Validators.max(100),
      ],
    }),
    nota: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  protected readonly pesos = formatoPesos;

  constructor() {
    effect(() => {
      const id = this.idTercero();
      untracked(() => void this.cargar(id));
    });
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.form.dirty || this.formDescuento.dirty;
  }

  protected porcentaje(v: string): string {
    return `${Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}`;
  }

  protected estado(tipo: 'pedido' | 'factura', d: DocumentoCliente): string {
    if (tipo === 'factura' && d.estado === 1 && d.pagado && d.pagado !== '0.00') {
      return 'Pago parcial';
    }
    return ESTADOS[tipo][d.estado] ?? String(d.estado);
  }

  protected llenar(v: VistaProveedor): void {
    this.form.reset({
      idCondicionPago: v.datos.idCondicionPago,
      idModoPago: v.datos.idModoPago,
      idCuentaBancaria: v.datos.idCuentaBancaria,
      codigoContable: v.datos.codigoContable ?? '',
      idTributarioExterior: v.datos.idTributarioExterior ?? '',
    });
    this.formDescuento.reset({ porcentaje: '', nota: '' });
    if (this.puedeEditar()) this.form.enable();
    else this.form.disable();
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    const datos: DatosProveedor = {
      ...v,
      codigoContable: v.codigoContable.trim() || null,
      idTributarioExterior: v.idTributarioExterior.trim() || null,
    };
    await this.ejecutar(async () => {
      const nueva = await this.api.actualizarProveedor(this.idTercero(), datos);
      this.vista.set(nueva);
      this.llenar(nueva);
      this.aviso.open('Cambios guardados.', 'Cerrar', { duration: 3000 });
    });
  }

  protected async cambiarDescuento(): Promise<void> {
    if (this.formDescuento.invalid) return;
    const { porcentaje, nota } = this.formDescuento.getRawValue();
    await this.ejecutar(async () => {
      const nueva = await this.api.cambiarDescuentoProveedor(
        this.idTercero(),
        porcentaje.replace(',', '.'),
        nota.trim(),
      );
      this.vista.set(nueva);
      this.formDescuento.reset({ porcentaje: '', nota: '' });
      this.aviso.open('Descuento cambiado.', 'Cerrar', { duration: 3000 });
    });
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [catalogos, vista] = await Promise.all([
        this.api.catalogosCliente(),
        this.api.proveedor(id),
      ]);
      this.catalogos.set(catalogos);
      this.vista.set(vista);
      this.llenar(vista);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
