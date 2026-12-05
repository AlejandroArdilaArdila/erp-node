import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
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
  type DatosCliente,
  type DocumentoCliente,
  TercerosApi,
  type VistaCliente,
} from './terceros-api';

const DECIMAL = /^\d{1,15}([.,]\d{1,2})?$/;

/** Estados de Dolibarr por tipo de documento. */
const ESTADOS: Record<'cotizacion' | 'pedido' | 'factura', Record<number, string>> = {
  cotizacion: { 0: 'Borrador', 1: 'Abierta', 2: 'Firmada', 3: 'No firmada', 4: 'Facturada' },
  pedido: { [-1]: 'Cancelado', 0: 'Borrador', 1: 'Validado', 2: 'En proceso', 3: 'Entregado' },
  factura: { 0: 'Borrador', 1: 'Pendiente', 2: 'Pagada', 3: 'Abandonada' },
};

/**
 * Pestaña Cliente del tercero (custom/integros/comm/card.php y comm/remise.php): resumen de
 * ventas (saldo, descuentos, últimos documentos), condiciones comerciales y descuento relativo
 * con su historial. Cambiar exige societe.creer.
 */
@Component({
  selector: 'erp-cliente-tercero',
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
          <span class="etiqueta">Saldo pendiente</span>
          <strong class="moneda">{{ pesos(v.resumen.saldoPendiente) }}</strong>
          @if (superaLimite()) {
            <span class="alerta"><mat-icon>warning</mat-icon> Supera el límite de crédito</span>
          }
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
          <span class="etiqueta">Descuento relativo</span>
          <strong>{{ porcentaje(v.datos.descuentoRelativo) }}</strong>
        </div>
      </section>

      <form [formGroup]="form" (ngSubmit)="guardar()">
        <h3>Condiciones comerciales</h3>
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
            <mat-label>Cuenta bancaria</mat-label>
            <mat-select formControlName="idCuentaBancaria">
              <mat-option [value]="null">—</mat-option>
              @for (o of catalogos()?.cuentasBancarias ?? []; track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Límite de crédito</mat-label>
            <span matTextPrefix>$&nbsp;</span>
            <input
              matInput
              formControlName="limiteCredito"
              inputmode="decimal"
              autocomplete="off"
            />
            <mat-hint>Vacío: sin límite</mat-hint>
            @if (form.controls.limiteCredito.hasError('pattern')) {
              <mat-error>Valor inválido</mat-error>
            }
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Código contable cliente</mat-label>
            <input matInput formControlName="codigoContable" maxlength="32" autocomplete="off" />
          </mat-form-field>
        </div>
        @if (esPotencial()) {
          <h3>Prospección</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Nivel de cliente potencial</mat-label>
              <mat-select formControlName="nivelProspecto">
                <mat-option [value]="null">—</mat-option>
                @for (o of catalogos()?.nivelesProspecto ?? []; track o.codigo) {
                  <mat-option [value]="o.codigo">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Estado</mat-label>
              <mat-select formControlName="estadoProspeccion">
                @for (o of catalogos()?.estadosProspeccion ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
        }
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

      <h3>Descuento relativo</h3>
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
                <span class="estado" [class]="'e' + d.estado">{{ estado(b.tipo, d) }}</span>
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
export class ClienteTercero {
  private readonly api = inject(TercerosApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);

  readonly idTercero = input.required<number>();
  /** Cambió algo que la ficha muestra (para avisar al listado). */
  readonly cambiado = output();

  protected readonly vista = signal<VistaCliente | null>(null);
  protected readonly catalogos = signal<CatalogosCliente | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly puedeEditar = computed(() => this.sesion.tiene('societe.creer'));
  protected readonly esPotencial = computed(() => {
    const c = this.vista()?.datos.cliente;
    return c === 2 || c === 3;
  });
  protected readonly superaLimite = computed(() => {
    const v = this.vista();
    const limite = v?.datos.limiteCredito;
    return (
      !!v &&
      limite !== null &&
      limite !== undefined &&
      Number(v.resumen.saldoPendiente) > Number(limite)
    );
  });
  protected readonly bloques = computed(() => {
    const r = this.vista()?.resumen;
    if (!r) return [];
    return [
      {
        tipo: 'cotizacion' as const,
        titulo: 'Cotizaciones',
        cantidad: r.cotizaciones.cantidad,
        extra: `abiertas ${formatoPesos(r.cotizaciones.totalAbiertas)}`,
        ultimos: r.cotizaciones.ultimos,
      },
      {
        tipo: 'pedido' as const,
        titulo: 'Pedidos',
        cantidad: r.pedidos.cantidad,
        extra: r.pedidos.porFacturar ? `${r.pedidos.porFacturar} por facturar` : '',
        ultimos: r.pedidos.ultimos,
      },
      {
        tipo: 'factura' as const,
        titulo: 'Facturas',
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
    limiteCredito: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(DECIMAL)],
    }),
    nivelProspecto: new FormControl<string | null>(null),
    estadoProspeccion: new FormControl(0, { nonNullable: true }),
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

  protected estado(tipo: 'cotizacion' | 'pedido' | 'factura', d: DocumentoCliente): string {
    if (tipo === 'factura' && d.estado === 1 && d.pagado && d.pagado !== '0.00') {
      return 'Pago parcial';
    }
    return ESTADOS[tipo][d.estado] ?? String(d.estado);
  }

  protected llenar(v: VistaCliente): void {
    this.form.reset({
      idCondicionPago: v.datos.idCondicionPago,
      idModoPago: v.datos.idModoPago,
      idCuentaBancaria: v.datos.idCuentaBancaria,
      codigoContable: v.datos.codigoContable ?? '',
      limiteCredito: v.datos.limiteCredito ?? '',
      nivelProspecto: v.datos.nivelProspecto,
      estadoProspeccion: v.datos.estadoProspeccion,
    });
    this.formDescuento.reset({ porcentaje: '', nota: '' });
    if (this.puedeEditar()) this.form.enable();
    else this.form.disable();
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    const datos: DatosCliente = {
      ...v,
      codigoContable: v.codigoContable.trim() || null,
      limiteCredito: v.limiteCredito.trim() ? v.limiteCredito.trim().replace(',', '.') : null,
    };
    await this.ejecutar(async () => {
      const nueva = await this.api.actualizarCliente(this.idTercero(), datos);
      this.vista.set(nueva);
      this.llenar(nueva);
      this.aviso.open('Cambios guardados.', 'Cerrar', { duration: 3000 });
      this.cambiado.emit();
    });
  }

  protected async cambiarDescuento(): Promise<void> {
    if (this.formDescuento.invalid) return;
    const { porcentaje, nota } = this.formDescuento.getRawValue();
    await this.ejecutar(async () => {
      const nueva = await this.api.cambiarDescuento(
        this.idTercero(),
        porcentaje.replace(',', '.'),
        nota.trim(),
      );
      this.vista.set(nueva);
      this.formDescuento.reset({ porcentaje: '', nota: '' });
      this.aviso.open('Descuento cambiado.', 'Cerrar', { duration: 3000 });
      this.cambiado.emit();
    });
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [catalogos, vista] = await Promise.all([
        this.api.catalogosCliente(),
        this.api.cliente(id),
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
