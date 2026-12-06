import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { AnticipoForm } from './anticipo-form';
import { EgresoLibreForm } from './egreso-libre-form';
import { type EgresoLibreRegistrado, type EgresoReciente, EgresosApi } from './egresos-api';

const TIPOS: Record<EgresoReciente['tipo'], string> = {
  pago: 'Pago',
  anticipo: 'Anticipo',
  libre: 'Libre',
};
const ESTADOS: Record<EgresoReciente['estado'], string> = {
  borrador: 'Borrador',
  validado: 'Validado',
  anulado: 'Anulado',
};

/**
 * Comprobantes de egreso: los últimos (todos los tipos y orígenes), búsqueda por ref, tercero u
 * observación, "Nuevo egreso libre" en el panel lateral y "Anular" en los libres validados (los que
 * generó Nómina o Gastos y viáticos se anulan desde su módulo; el servidor lo dice). Los pagos de
 * facturas de proveedor se hacen y se anulan desde la factura.
 *
 * "Nuevo anticipo" (a proveedor) y su anulación, mientras no esté aplicado; la lista muestra el saldo
 * de cada anticipo.
 *
 * Teclas: N nuevo egreso libre; T nuevo anticipo; B buscar.
 */
@Component({
  selector: 'erp-egresos',
  imports: [
    AnticipoForm,
    Atajo,
    EgresoLibreForm,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>outbox</mat-icon> Comprobantes de egreso</h1>
      <mat-form-field class="buscar" subscriptSizing="dynamic">
        <mat-icon matIconPrefix>search</mat-icon>
        <input
          matInput
          erpAtajo="B"
          erpAtajoEtiqueta="Buscar"
          placeholder="Ref., tercero u observación"
          [ngModel]="q()"
          (ngModelChange)="buscar($event)"
        />
      </mat-form-field>
      <span class="espacio"></span>
      <button mat-stroked-button erpAtajo="T" erpAtajoEtiqueta="Nuevo anticipo" (click)="abrir('anticipo')">
        <mat-icon>savings</mat-icon> Nuevo anticipo
      </button>
      <button mat-flat-button erpAtajo="N" (click)="abrir('libre')">
        <mat-icon>add</mat-icon> Nuevo egreso libre
      </button>
    </header>
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <table class="tabla">
      <thead>
        <tr>
          <th>Fecha</th>
          <th>Comprobante</th>
          <th>Tipo</th>
          <th>Tercero</th>
          <th>Observación</th>
          <th class="num">Valor</th>
          <th>Estado</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        @for (e of filas(); track e.id) {
          <tr [class.anulado]="e.estado === 'anulado'">
            <td>{{ e.fecha }}</td>
            <td>{{ e.ref }}</td>
            <td>{{ tipos[e.tipo] }}</td>
            <td>{{ e.tercero ?? '—' }}</td>
            <td class="obs">{{ e.observacion }}</td>
            <td class="num">
              {{ pesos(e.valor) }}
              @if (e.saldo !== null) {
                <span class="pista">saldo {{ pesos(e.saldo) }}</span>
              }
            </td>
            <td>{{ estados[e.estado] }}</td>
            <td>
              @if ((e.tipo === 'libre' || e.tipo === 'anticipo') && e.estado === 'validado') {
                <button mat-button (click)="anular(e)" [disabled]="ocupado()">
                  <mat-icon>block</mat-icon> Anular
                </button>
              }
            </td>
          </tr>
        } @empty {
          <tr>
            <td colspan="8" class="vacio">Sin comprobantes de egreso.</td>
          </tr>
        }
      </tbody>
    </table>

    @if (nuevo() === 'libre') {
      <erp-panel-lateral titulo="Nuevo egreso libre" subtitulo="Comprobante de egreso" (cerrar)="nuevo.set(null)">
        <erp-egreso-libre-form (registrado)="alRegistrar($event)" (cancelar)="nuevo.set(null)" />
      </erp-panel-lateral>
    }
    @if (nuevo() === 'anticipo') {
      <erp-panel-lateral titulo="Nuevo anticipo" subtitulo="Anticipo a proveedor" (cerrar)="nuevo.set(null)">
        <erp-anticipo-form (registrado)="alRegistrar($event)" (cancelar)="nuevo.set(null)" />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 1rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.4rem;
    }
    .buscar {
      min-width: 20rem;
    }
    .espacio {
      flex: 1;
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      gap: 0.5rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .obs {
      max-width: 24rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .anulado {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .pista {
      display: block;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.75rem;
    }
  `,
})
export class EgresosPagina implements OnInit {
  private readonly api = inject(EgresosApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly pesos = formatoPesos;
  protected readonly tipos = TIPOS;
  protected readonly estados = ESTADOS;
  protected readonly q = signal('');
  protected readonly filas = signal<EgresoReciente[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly nuevo = signal<'libre' | 'anticipo' | null>(null);

  protected abrir(que: 'libre' | 'anticipo'): void {
    this.nuevo.set(que);
  }
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  ngOnInit(): void {
    void this.cargar();
  }

  protected buscar(q: string): void {
    this.q.set(q);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.cargar(), 300);
  }

  private async cargar(): Promise<void> {
    const n = ++this.peticion;
    this.cargando.set(true);
    try {
      const r = await this.api.recientes(this.q().trim());
      if (n === this.peticion) {
        this.filas.set(r);
        this.error.set(null);
      }
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (n === this.peticion) this.cargando.set(false);
    }
  }

  protected alRegistrar(r: EgresoLibreRegistrado): void {
    this.nuevo.set(null);
    const n = r.pagadas.length;
    this.aviso.open(
      `Comprobante de egreso ${r.ref} registrado.${n > 0 ? ` ${n === 1 ? 'Una factura quedó pagada' : `${n} facturas quedaron pagadas`}.` : ''}`,
      'Cerrar',
      { duration: 8000 },
    );
    void this.cargar();
  }

  /** Anular (api_contabilidad anularPago): quita el banco y el asiento, o registra el contrario. */
  protected async anular(e: EgresoReciente): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular el comprobante de egreso',
      mensaje: `¿Anular ${e.ref} por ${this.pesos(e.valor)}${e.tercero ? ` a ${e.tercero}` : ''}? Se quita el movimiento de los bancos y su asiento contable (si el mes está cerrado, se registra el contrario con fecha de hoy).`,
      aceptar: 'Anular',
      peligro: true,
      icono: 'block',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anular(e.id);
      this.aviso.open(`${r.ref}: ${r.mensaje}`, 'Cerrar', { duration: 8000 });
      await this.cargar();
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }
}
