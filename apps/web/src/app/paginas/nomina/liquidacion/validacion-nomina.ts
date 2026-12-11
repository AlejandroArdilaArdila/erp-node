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
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { type ErrorAsientoNomina, NominaLiquidacionApi, type ResultadoValidarNomina } from './liquidacion-api';

/** Qué hacer con cada error (el campo solucion de NominaContable::procesar). */
const SOLUCIONES: Record<string, string> = {
  asignar_rol: 'Asignar el rol de nómina en el perfil del empleado',
  asignar_entidad_empleado: 'Asignar la entidad en el perfil del empleado',
  relacionar_tercero_entidad: 'Relacionar el tercero en Configuración › Seguridad social',
  corregir_tipo_entidad: 'Corregir el tipo en Configuración › Seguridad social',
  configurar_conceptos_rol: 'Configurar los conceptos del rol en Configuración › Contabilidad',
  configurar_ss_rol: 'Configurar las entidades del rol en Configuración › Contabilidad',
  configurar_cuentas_ss_rol: 'Configurar las cuentas de la entidad para el rol',
  configurar_concepto_rol: 'Configurar las cuentas del concepto para el rol',
  configurar_cuenta_deduccion: 'Corregir la cuenta de la deducción',
  configurar_cuenta_bono: 'Corregir la cuenta del bono',
  revisar_liquidacion: 'Revisar y volver a guardar la liquidación',
};

interface FilaError {
  empleado: string;
  tipo: string;
  entidad: string;
  detalle: string;
  solucion: string;
}

const pesos = (t: string | number | undefined) =>
  t === undefined ? '—' : '$ ' + Number(t).toLocaleString('es-CO', { maximumFractionDigits: 2 });

/**
 * Validar y contabilizar una liquidación (el botón Validar de liquidador_list.php con
 * generatePayrollAccountingEntries). Primero simula (hace todo y lo deshace en el servidor) y
 * muestra el resumen del asiento, las advertencias o los errores de configuración por empleado; con
 * la simulación limpia se confirma la validación.
 *
 * Atajos: V validar.
 */
@Component({
  selector: 'erp-validacion-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tarjeta">
      <div class="titulo">
        <h3>Validar y contabilizar</h3>
        <button mat-icon-button type="button" matTooltip="Cerrar" (click)="cerrar.emit()">
          <mat-icon>close</mat-icon>
        </button>
      </div>
      @if (ocupado()) {
        <mat-progress-bar mode="indeterminate" />
        <span class="ayuda">{{ validando() ? 'Validando…' : 'Revisando el asiento…' }}</span>
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (simulacion(); as s) {
        @if (s.status === 1) {
          <div class="resumen">
            <div><span>Líneas del asiento</span><strong>{{ s.resumen?.lineas ?? '—' }}</strong></div>
            <div><span>Débitos</span><strong>{{ pesos(s.resumen?.debito) }}</strong></div>
            <div><span>Créditos</span><strong>{{ pesos(s.resumen?.credito) }}</strong></div>
          </div>
          @if (s.fechaContable) {
            <p class="aviso"><mat-icon>event</mat-icon> {{ s.msg }}</p>
          }
          @for (a of s.advertencias ?? []; track $index) {
            <p class="aviso"><mat-icon>warning</mat-icon> {{ a }}</p>
          }
          <div class="acciones">
            <span class="ayuda">
              Queda validada: el asiento pasa al libro contable y la liquidación ya no se puede editar.
            </span>
            <button mat-flat-button type="button" erpAtajo="V" [disabled]="ocupado()" (click)="validar()">
              <mat-icon>task_alt</mat-icon> Validar y contabilizar
            </button>
          </div>
        } @else {
          <p class="error" role="alert"><mat-icon>block</mat-icon> {{ s.msg }}</p>
          @if (filas().length) {
            <ejs-grid
              erpVistaGrilla="nomina-validacion-errores"
              #vista="vistaGrilla"
              [dataSource]="filasFiltradas()"
              locale="es"
              [height]="filas().length > 6 ? 320 : 'auto'"
              [allowSorting]="true"
              [allowFiltering]="true"
              [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
              [allowResizing]="true"
              [allowReordering]="true"
              [showColumnChooser]="true"
              [allowTextWrap]="true"
              gridLines="Both"
              [enableHover]="true"
              [urlFila]="sinVentana"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vista"
                  [filtrosActivos]="filtros.filtros().size"
                  (excel)="exportar(vista, 'excel')"
                  (csv)="exportar(vista, 'csv')"
                  (recargar)="simular()"
                  (quitarFiltros)="filtros.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="empleado" headerText="Empleado" width="180">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="tipo" headerText="Tipo" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tipo" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="entidad" headerText="Entidad o concepto" width="170">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="entidad" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="detalle" headerText="Detalle" width="360">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="solucion" headerText="Qué hacer" width="240">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="solucion" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
          <div class="acciones">
            <span class="ayuda">Corrija lo indicado y vuelva a revisar.</span>
            <button mat-stroked-button type="button" erpAtajo="R" [disabled]="ocupado()" (click)="simular()">
              <mat-icon>refresh</mat-icon> Revisar de nuevo
            </button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .titulo {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .error,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso mat-icon {
      color: var(--erp-nota);
      flex: none;
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(3, minmax(9rem, 1fr));
      gap: 0.5rem;
    }
    .resumen div {
      display: flex;
      flex-direction: column;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen strong {
      text-align: right;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 1rem;
    }
    .acciones button {
      flex: none;
      white-space: nowrap;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class ValidacionNomina implements OnInit {
  private readonly api = inject(NominaLiquidacionApi);

  readonly idNomina = input.required<number>();
  readonly cerrar = output<void>();
  /** La liquidación quedó validada: el resultado (mensaje y advertencias). */
  readonly validada = output<ResultadoValidarNomina>();

  protected readonly simulacion = signal<ResultadoValidarNomina | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly validando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;
  protected readonly pesos = pesos;

  protected readonly filas = computed<FilaError[]>(() =>
    (this.simulacion()?.errores ?? []).map((e: ErrorAsientoNomina) => ({
      empleado: e.empleado,
      tipo: e.tipo,
      entidad: e.entidad,
      detalle: e.detalle,
      solucion: SOLUCIONES[e.solucion] ?? e.solucion,
    })),
  );
  protected readonly filasFiltradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.simular();
  }

  protected async simular(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.simulacion.set(await this.api.validarNomina(this.idNomina(), true));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async validar(): Promise<void> {
    this.ocupado.set(true);
    this.validando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.validarNomina(this.idNomina(), false);
      if (r.status === 1) this.validada.emit(r);
      else this.simulacion.set(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
      this.validando.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.filasFiltradas(), 'nomina-validacion-errores');
  }
}
