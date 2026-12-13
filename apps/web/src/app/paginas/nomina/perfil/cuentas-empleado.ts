import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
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
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { type BancoAch, type CuentaEmpleado, NominaPerfilApi } from './perfil-api';

interface Fila {
  id: number;
  etiqueta: string;
  banco: string;
  numero: string;
  tipo: string;
  bancoPago: string;
  predeterminada: 'Sí' | 'No';
  original: CuentaEmpleado;
}

const TIPOS = [
  { valor: 'S', texto: 'Ahorros' },
  { valor: 'D', texto: 'Corriente' },
] as const;

/**
 * Cuentas bancarias del empleado: pestaña "RRHH y Banco" de la ficha del usuario (reemplaza
 * user/bank.php con los campos de nómina: banco ACH de pago y tipo de cuenta). La primera que se
 * crea queda como predeterminada; la predeterminada (la cuenta a la que se le paga la nómina) se
 * cambia en el perfil de nómina o en la configuración de nómina. Clic o Enter
 * en una cuenta la edita.
 *
 * Atajos: N nombre de la cuenta, A crear / guardar, X cancelar la edición; Ctrl+S guarda.
 */
@Component({
  selector: 'erp-cuentas-empleado',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (editable()) {
      <form class="tarjeta" (ngSubmit)="guardar()" (keydown.control.s)="atajoGuardar($event)">
        <h3>{{ editando() ? 'Editar cuenta' : 'Nueva cuenta' }}</h3>
        <div class="fila">
          <mat-form-field>
            <mat-label>Nombre de la cuenta</mat-label>
            <input matInput erpAtajo="N" name="label" maxlength="30" [(ngModel)]="datos.label" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Banco de pago (ACH)</mat-label>
            <mat-select name="ach" [(ngModel)]="datos.fk_banco_pago" (selectionChange)="elegirAch()">
              <mat-option [value]="null">Sin banco</mat-option>
              @for (b of bancos(); track b.rowid) {
                <mat-option [value]="b.rowid">{{ b.codigo }} · {{ b.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Banco</mat-label>
            <input matInput name="bank" maxlength="255" [(ngModel)]="datos.bank" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Tipo de cuenta</mat-label>
            <mat-select name="tipo" [(ngModel)]="datos.tipo_cuenta">
              @for (t of tipos; track t.valor) {
                <mat-option [value]="t.valor">{{ t.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Número de cuenta</mat-label>
            <input matInput name="number" maxlength="255" [(ngModel)]="datos.number" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>IBAN</mat-label>
            <input matInput name="iban" maxlength="100" [(ngModel)]="datos.iban" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>BIC / SWIFT</mat-label>
            <input matInput name="bic" maxlength="11" [(ngModel)]="datos.bic" />
          </mat-form-field>
          <div class="botones">
            @if (editando()) {
              <button mat-button type="button" erpAtajo="X" (click)="limpiar()">Cancelar</button>
            }
            <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Crear cuenta' }}
            </button>
          </div>
        </div>
      </form>
    }
    @if (cargado()) {
    <ejs-grid
      erpVistaGrilla="nomina-cuentas-empleado"
      #vista="vistaGrilla"
      [dataSource]="filas()"
      locale="es"
      [allowSorting]="true"
      [allowFiltering]="true"
      [filterSettings]="{
        type: 'FilterBar',
        showFilterBarOperator: false,
        showFilterBarStatus: false,
      }"
      [allowResizing]="true"
      [allowReordering]="true"
      [showColumnChooser]="true"
      gridLines="Both"
      [enableHover]="true"
      [urlFila]="sinVentana"
      (clicFila)="alClicFila($event)"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="filtros.filtros().size"
          [ocupado]="ocupado()"
          (excel)="exportar(vista, 'excel')"
          (csv)="exportar(vista, 'csv')"
          (recargar)="cargar()"
          (quitarFiltros)="filtros.limpiar()"
        />
      </ng-template>
      <ng-template #emptyRecordTemplate>
        <span class="vacio">El empleado no tiene cuentas bancarias.</span>
      </ng-template>
      <e-columns>
        <e-column field="etiqueta" headerText="Cuenta" width="180">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="bancoPago" headerText="Banco de pago" width="220">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="bancoPago" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="banco" headerText="Banco" width="180" [visible]="false">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="banco" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="tipo" headerText="Tipo" width="120">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="tipo" tipo="lista" [filtros]="filtros" [opciones]="opcionesTipo" />
          </ng-template>
        </e-column>
        <e-column field="numero" headerText="Número" width="180">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="numero" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="predeterminada" headerText="Predeterminada" width="140">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="predeterminada" tipo="lista" [filtros]="filtros" [opciones]="siNo" />
          </ng-template>
        </e-column>
          <e-column
            headerText=""
            width="70"
            [visible]="editable()"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              <button mat-icon-button type="button" matTooltip="Eliminar" (click)="eliminar(f.original)">
                <mat-icon>delete</mat-icon>
              </button>
            </ng-template>
          </e-column>
      </e-columns>
    </ejs-grid>
    }
  `,
  styles: `
    :host {
      display: block;
      padding-top: 0.5rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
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
    .fila {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0 1rem;
      align-items: center;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CuentasEmpleado implements OnInit {
  private readonly api = inject(NominaPerfilApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();

  protected readonly tipos = TIPOS;
  protected readonly opcionesTipo: OpcionFiltro[] = TIPOS.map((t) => ({
    valor: t.texto,
    texto: t.texto,
  }));
  protected readonly siNo: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly cuentas = signal<CuentaEmpleado[]>([]);
  protected readonly bancos = signal<BancoAch[]>([]);
  protected readonly editable = signal(false);
  /** La grilla se dibuja con la columna de acciones ya decidida (Syncfusion no reacomoda bien). */
  protected readonly cargado = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected datos = this.vacios();

  protected readonly filtros = new FiltrosGrilla();
  protected readonly filas = computed<Fila[]>(() => {
    const ach = new Map(this.bancos().map((b) => [b.rowid, `${b.codigo} · ${b.nombre}`]));
    return this.cuentas()
      .map((c) => ({
        id: c.rowid,
        etiqueta: c.label ?? '',
        banco: c.bank ?? '',
        numero: c.number ?? '',
        tipo: c.tipo_cuenta === 'D' ? 'Corriente' : 'Ahorros',
        bancoPago: ach.get(c.fk_banco_pago) ?? '',
        predeterminada: c.default_rib ? ('Sí' as const) : ('No' as const),
        original: c,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>));
  });
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private vacios() {
    return {
      label: '',
      bank: '',
      number: '',
      iban: '',
      bic: '',
      fk_banco_pago: null as number | null,
      tipo_cuenta: 'S' as 'S' | 'D',
    };
  }

  protected async cargar(): Promise<void> {
    try {
      const r = await this.api.cuentas(this.idUsuario());
      this.cuentas.set(r.ribs);
      this.bancos.set(r.bancos);
      this.editable.set(r.editable);
      this.cargado.set(true);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Al elegir el banco ACH se propone su nombre como banco (si está vacío). */
  protected elegirAch(): void {
    const b = this.bancos().find((x) => x.rowid === this.datos.fk_banco_pago);
    if (b && !this.datos.bank.trim()) this.datos.bank = b.nombre;
  }

  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f && this.editable()) this.editar(f.original);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map(({ original: _o, ...f }) => f),
      'cuentas-empleado',
    );
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.datos = this.vacios();
    this.error.set(null);
  }

  protected editar(c: CuentaEmpleado): void {
    this.editando.set(c.rowid);
    this.datos = {
      label: c.label ?? '',
      bank: c.bank ?? '',
      number: c.number ?? '',
      iban: c.iban ?? '',
      bic: c.bic ?? '',
      fk_banco_pago: c.fk_banco_pago || null,
      tipo_cuenta: c.tipo_cuenta === 'D' ? 'D' : 'S',
    };
    this.error.set(null);
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado()) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const id = this.editando();
      await this.api.guardarCuenta(this.idUsuario(), id, this.datos);
      this.aviso.open(id === null ? 'Cuenta creada' : 'Cuenta actualizada', 'Cerrar', {
        duration: 3000,
      });
      this.limpiar();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(c: CuentaEmpleado): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar cuenta',
      mensaje: `¿Eliminar la cuenta ${c.label || c.number || ''}?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    try {
      await this.api.eliminarCuenta(this.idUsuario(), c.rowid);
      if (this.editando() === c.rowid) this.limpiar();
      this.aviso.open('Cuenta eliminada', 'Cerrar', { duration: 3000 });
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }
}
