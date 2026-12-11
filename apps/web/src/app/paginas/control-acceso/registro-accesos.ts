import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  ControlAccesoApi,
  MOTIVOS_ACCESO,
  RESULTADOS_ACCESO,
  type RegistroAcceso,
} from './control-acceso-api';

type Fila = RegistroAcceso & { resultadoTexto: string; motivoTexto: string };

const dia = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Administración · Registro de accesos (reemplaza custom/integrosac/admin/logs.php): los ingresos
 * permitidos, bloqueados y sin restricción entre dos fechas (por defecto, los últimos 7 días), con
 * un resumen por resultado. «Borrar anteriores» quita los registros viejos. Solo administradores.
 *
 * Atajos: D desde, H hasta, B consultar (también Enter en las fechas), X borrar anteriores.
 */
@Component({
  selector: 'erp-registro-accesos',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>manage_search</mat-icon> Registro de accesos</h1>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          erpAtajo="D"
          type="date"
          [ngModel]="desde()"
          (ngModelChange)="desde.set($event)"
          (keydown.enter)="cargar()"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          erpAtajo="H"
          type="date"
          [ngModel]="hasta()"
          (ngModelChange)="hasta.set($event)"
          (keydown.enter)="cargar()"
        />
      </mat-form-field>
      <button mat-flat-button type="button" erpAtajo="B" [disabled]="ocupado()" (click)="cargar()">
        <mat-icon>search</mat-icon> Consultar
      </button>
    </header>

    <div class="tarjetas" aria-label="Resumen por resultado">
      @for (t of tarjetas(); track t.clave) {
        <div class="tarjeta" [class]="'tarjeta ' + t.clase">
          <mat-icon>{{ t.icono }}</mat-icon>
          <div>
            <strong>{{ t.cantidad | number }}</strong>
            <span>{{ t.texto }}</span>
          </div>
          <div class="barra" [style.width.%]="t.porcentaje"></div>
        </div>
      }
    </div>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (truncado()) {
      <div class="aviso" role="status">
        <mat-icon>info</mat-icon> Se muestran los {{ filas().length | number }} más recientes de
        {{ total() | number }}: acorte las fechas para ver el resto.
      </div>
    }

    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        #grilla
        erpVistaGrilla="control-acceso-registro"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="0"
            [exportable]="true"
            [ocupado]="ocupado()"
            (recargar)="cargar()"
            (quitarFiltros)="grilla.clearFiltering()"
          >
            <button mat-stroked-button type="button" erpAtajo="X" [disabled]="ocupado()" (click)="borrar()">
              <mat-icon>delete_sweep</mat-icon> Borrar anteriores al «Desde»
            </button>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="fecha" headerText="Fecha" width="160" />
          <e-column field="login" headerText="Usuario" width="150" />
          <e-column field="ip" headerText="IP" width="150" />
          <e-column field="resultadoTexto" headerText="Resultado" width="150">
            <ng-template #template let-f>
              <span class="resultado" [class]="'resultado ' + f.resultado">{{ f.resultadoTexto }}</span>
            </ng-template>
          </e-column>
          <e-column field="motivoTexto" headerText="Motivo" width="160" />
          <e-column field="navegador" headerText="Navegador" width="360" />
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 28rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 auto 0 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .fecha {
      width: 10.5rem;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
      gap: 0.5rem;
    }
    .tarjeta {
      position: relative;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.55rem 0.8rem 0.7rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      overflow: hidden;
    }
    .tarjeta > div:not(.barra) {
      display: flex;
      flex-direction: column;
    }
    .tarjeta strong {
      font-size: 1.35rem;
      font-variant-numeric: tabular-nums;
    }
    .tarjeta span {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta mat-icon {
      font-size: 1.6rem;
      width: 1.6rem;
      height: 1.6rem;
    }
    .barra {
      position: absolute;
      left: 0;
      bottom: 0;
      height: 4px;
      background: currentColor;
      transition: width 0.3s;
    }
    .total {
      color: var(--mat-sys-primary);
    }
    .bien {
      color: #14662f;
    }
    .mal {
      color: var(--mat-sys-error);
    }
    .libre {
      color: #3c5aa6;
    }
    .cierre {
      color: #8a5200;
    }
    .tarjeta strong {
      color: var(--mat-sys-on-surface);
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .resultado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
    }
    .resultado.ALLOWED {
      background: color-mix(in srgb, #1b7f3b 15%, transparent);
      color: #14662f;
    }
    .resultado.BLOCKED {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .resultado.BYPASS {
      background: color-mix(in srgb, #3c5aa6 15%, transparent);
      color: #2c447f;
    }
    .resultado.WARNING,
    .resultado.FORCED_LOGOUT {
      background: color-mix(in srgb, #b26a00 15%, transparent);
      color: #7a4a00;
    }
  `,
})
export class RegistroAccesos implements OnInit {
  private readonly api = inject(ControlAccesoApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly desde = signal(dia(new Date(Date.now() - 6 * 86_400_000)));
  protected readonly hasta = signal(dia(new Date()));
  protected readonly filas = signal<Fila[]>([]);
  protected readonly total = signal(0);
  private readonly conteos = signal<Record<string, number>>({});

  protected readonly truncado = computed(() => this.total() > this.filas().length);
  protected readonly tarjetas = computed(() => {
    const c = this.conteos();
    const total = this.total();
    const pct = (n: number) => (total ? Math.round((n * 100) / total) : 0);
    const cierres = (c['FORCED_LOGOUT'] ?? 0) + (c['WARNING'] ?? 0);
    return [
      { clave: 'total', texto: 'Intentos', icono: 'login', clase: 'total', cantidad: total, porcentaje: 100 },
      { clave: 'ALLOWED', texto: 'Permitidos', icono: 'check_circle', clase: 'bien', cantidad: c['ALLOWED'] ?? 0, porcentaje: pct(c['ALLOWED'] ?? 0) },
      { clave: 'BLOCKED', texto: 'Bloqueados', icono: 'block', clase: 'mal', cantidad: c['BLOCKED'] ?? 0, porcentaje: pct(c['BLOCKED'] ?? 0) },
      { clave: 'BYPASS', texto: 'Sin restricción', icono: 'shield', clase: 'libre', cantidad: c['BYPASS'] ?? 0, porcentaje: pct(c['BYPASS'] ?? 0) },
      { clave: 'cierres', texto: 'Avisos y cierres', icono: 'timer_off', clase: 'cierre', cantidad: cierres, porcentaje: pct(cierres) },
    ];
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.registros(this.desde(), this.hasta());
      this.filas.set(
        r.filas.map((f) => ({
          ...f,
          resultadoTexto: RESULTADOS_ACCESO[f.resultado] ?? f.resultado,
          motivoTexto: MOTIVOS_ACCESO[f.motivo] ?? f.motivo,
        })),
      );
      this.total.set(r.total);
      this.conteos.set(r.conteos);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async borrar(): Promise<void> {
    const antesDe = this.desde();
    if (!antesDe) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Borrar registros anteriores',
      mensaje: `Se borrarán todos los registros de acceso anteriores al ${antesDe}. Los de ese día en adelante se conservan. No se puede deshacer.`,
      aceptar: 'Borrar',
      icono: 'delete_sweep',
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.borrarRegistros(antesDe);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 6000 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
    await this.cargar();
  }
}
