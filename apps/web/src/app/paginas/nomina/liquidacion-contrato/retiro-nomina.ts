import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { type LiquidacionRetiro, NominaLiquidacionContratoApi, type ParametrosRetiro } from './liquidacion-contrato-api';
import { NominaNovedadesApi } from '../novedades/novedades-api';

interface FilaConcepto {
  orden: number;
  tipo: 'Devengo' | 'Deducción';
  concepto: string;
  detalle: string;
  valor: number;
}

const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const dma = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10).split('-').reverse().join('/') : '';
const dias = (v: string | number) => {
  const x = Number(v);
  return `${Number.isInteger(x) ? x : x.toFixed(2)} día(s)`;
};

/** Devengos y deducciones de la liquidación, con el detalle de cómo salió cada uno. */
function conceptos(l: LiquidacionRetiro): FilaConcepto[] {
  const d = l.resumen_liquidacion.devengos;
  const x = l.resumen_liquidacion.deducciones;
  const p = l.periodo_sin_pagar;
  const sinPagar = p.dias ? `${dias(p.dias)} del ${dma(p.inicio)} al ${dma(p.fin)}` : 'Sin días pendientes';
  const horas = Object.values(l.horas_extras.tipos ?? {}).reduce((s, t) => s + n(t.horas), 0);
  const ind = l.indemnizacion;
  const filas: Array<Omit<FilaConcepto, 'orden'>> = [
    { tipo: 'Devengo', concepto: 'Sueldo pendiente', detalle: sinPagar, valor: n(d['sueldo']) },
    { tipo: 'Devengo', concepto: 'Auxilio de transporte', detalle: sinPagar, valor: n(d['auxilio_transporte']) },
    { tipo: 'Devengo', concepto: 'Horas extra y recargos', detalle: horas ? `${horas} hora(s)` : '', valor: n(d['horas_extras']) },
    { tipo: 'Devengo', concepto: 'Incapacidades', detalle: '', valor: n(d['incapacidades']) },
    { tipo: 'Devengo', concepto: 'Licencias', detalle: '', valor: n(d['licencias']) },
    {
      tipo: 'Devengo',
      concepto: 'Vacaciones',
      detalle: `${dias(l.total_dias_restantes_vacaciones)} pendientes desde el ${dma(l.fecha_ultima_vacaciones)}`,
      valor: n(d['vacaciones']),
    },
    {
      tipo: 'Devengo',
      concepto: 'Prima de servicios',
      detalle: l.prima_ya_pagada
        ? 'Ya pagada en el semestre'
        : `${dias(l.total_dias_restantes_prima)} desde el ${dma(l.fecha_prima)}`,
      valor: n(d['prima']),
    },
    {
      tipo: 'Devengo',
      concepto: 'Cesantías',
      detalle: `${dias(l.dias_trabajados_cesantias)} desde el ${dma(l.inicio_cesantia)}`,
      valor: n(d['cesantias']),
    },
    { tipo: 'Devengo', concepto: 'Intereses de cesantías', detalle: '12 % anual, proporcional', valor: n(d['intereses_cesantias']) },
    {
      tipo: 'Devengo',
      concepto: 'Indemnización',
      detalle: ind?.aplica ? `${dias(ind.dias)} · ${ind.motivo}` : (ind?.motivo ?? ''),
      valor: n(d['indemnizacion']),
    },
    { tipo: 'Devengo', concepto: 'Bono', detalle: '', valor: n(d['bono']) },
    { tipo: 'Deducción', concepto: 'Salud', detalle: `4 % de ${n(l.base_seguridad_social).toLocaleString('es-CO')}`, valor: n(x['salud']) },
    { tipo: 'Deducción', concepto: 'Pensión', detalle: `4 % de ${n(l.base_seguridad_social).toLocaleString('es-CO')}`, valor: n(x['pension']) },
    { tipo: 'Deducción', concepto: 'Fondo de solidaridad', detalle: '', valor: n(x['fondo_solidaridad']) },
    { tipo: 'Deducción', concepto: 'Préstamos y descuentos pendientes', detalle: '', valor: n(x['pendientes']) },
  ];
  return filas.map((f, i) => ({ ...f, orden: i + 1 }));
}

/**
 * Liquidación del contrato al retiro de un empleado (la "Liquidación" del perfil de nómina de
 * custom/nomina): se elige el empleado, se ajustan los parámetros (fecha de terminación, inicio de
 * prestaciones, promedio variable, préstamos, bono, despido sin justa causa, fin pactado) y el
 * servidor calcula todo. Aprobar guarda la liquidación con su razón; reiniciar la deja sin aprobar.
 * El PDF, el egreso y la anulación de una liquidación ya pagada siguen en el ERP actual.
 *
 * Atajos: K calcular, P aprobar (en el panel, A aprobar), Z reiniciar.
 */
@Component({
  selector: 'erp-retiro-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    CampoBuscar,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="parametros">
      <erp-campo-buscar
        class="empleado"
        etiqueta="Empleado"
        [buscar]="buscarEmpleado"
        [(texto)]="textoEmpleado"
        (elegir)="elegirEmpleado($event)"
      />
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Terminación</mat-label>
        <input matInput type="date" name="fin" [(ngModel)]="fin" [disabled]="!idUsuario()" />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Inicio de prestaciones</mat-label>
        <input matInput type="date" name="inicioSociales" [(ngModel)]="inicioSociales" [disabled]="!idUsuario()" />
      </mat-form-field>
      <mat-form-field class="monto" subscriptSizing="dynamic">
        <mat-label>Promedio variable</mat-label>
        <input matInput erpMoneda name="promedio" [(ngModel)]="promedioVariable" [disabled]="!idUsuario()" />
        @if (liquidacion(); as l) {
          <mat-hint>Sugerido: {{ pesos(l.promedio_variable_sugerido) }}</mat-hint>
        }
      </mat-form-field>
      <mat-form-field class="monto" subscriptSizing="dynamic">
        <mat-label>Préstamos pendientes</mat-label>
        <input matInput erpMoneda name="pendientes" [(ngModel)]="pendientes" [disabled]="!idUsuario()" />
      </mat-form-field>
      <mat-form-field class="monto" subscriptSizing="dynamic">
        <mat-label>Bono</mat-label>
        <input matInput erpMoneda name="bono" [(ngModel)]="bono" [disabled]="!idUsuario()" />
      </mat-form-field>
      <mat-checkbox name="sinJustaCausa" [(ngModel)]="sinJustaCausa" [disabled]="!idUsuario()">
        Despido sin justa causa
      </mat-checkbox>
      @if (sinJustaCausa) {
        <mat-form-field class="fecha" subscriptSizing="dynamic">
          <mat-label>Fin pactado</mat-label>
          <input matInput type="date" name="finPactado" [(ngModel)]="finPactado" />
          <mat-hint>Término fijo u obra</mat-hint>
        </mat-form-field>
      }
      <button mat-flat-button type="button" erpAtajo="K" [disabled]="!idUsuario() || ocupado()" (click)="calcular()">
        <mat-icon>calculate</mat-icon> Calcular
      </button>
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (liquidacion(); as l) {
      @if (l.aprobacion?.aprobada) {
        <div class="aviso" role="status">
          <mat-icon>verified</mat-icon>
          <span>
            Liquidación aprobada con terminación el {{ dma(l.aprobacion?.fecha) }}
            @if (l.aprobacion?.razon) {
              ({{ l.aprobacion?.razon }})
            }.
            @if (l.aprobacion?.con_egreso) {
              Ya tiene egreso: para cambiarla hay que anularlo en el ERP actual.
            } @else {
              El PDF y el egreso se hacen en el ERP actual.
            }
          </span>
        </div>
      }
      <div class="cabecera">
        <div class="tarjetas" aria-label="Liquidación">
          <div class="tarjeta"><span>Días trabajados</span><strong>{{ l.total_dias_trabajados.totaldays }}</strong></div>
          <div class="tarjeta"><span>Salario</span><strong>{{ pesos(l.user.salary) }}</strong></div>
          <div class="tarjeta"><span>Base prestaciones</span><strong>{{ pesos(l.base_prestaciones) }}</strong></div>
          <div class="tarjeta"><span>Devengos</span><strong>{{ pesos(l.resumen_liquidacion.total_devengos) }}</strong></div>
          <div class="tarjeta"><span>Deducciones</span><strong>{{ pesos(l.resumen_liquidacion.total_deducciones) }}</strong></div>
          <div class="tarjeta ancha"><span>Neto a pagar</span><strong>{{ pesos(l.resumen_liquidacion.neto) }}</strong></div>
        </div>
        @if (puedeEscribir()) {
          <div class="acciones">
            @if (l.aprobacion?.aprobada) {
              <button
                mat-stroked-button
                type="button"
                erpAtajo="Z"
                [disabled]="ocupado() || l.aprobacion?.con_egreso"
                (click)="reiniciar()"
              >
                <mat-icon>restart_alt</mat-icon> Reiniciar
              </button>
            }
            <button
              mat-flat-button
              type="button"
              erpAtajo="P"
              [disabled]="ocupado() || l.aprobacion?.con_egreso || cambiado()"
              (click)="abrirAprobar()"
            >
              <mat-icon>task_alt</mat-icon> Aprobar
            </button>
          </div>
        }
      </div>
      @if (cambiado()) {
        <p class="ayuda aviso-texto">Cambió los parámetros: calcule de nuevo antes de aprobar.</p>
      }
      @for (a of l.horas_extras.advertencias ?? []; track a) {
        <p class="ayuda aviso-texto">{{ a }}</p>
      }
      @if (l.contrato_civil) {
        <p class="ayuda">Contrato civil: no causa prestaciones sociales ni aportes.</p>
      }
      <div class="contenedor-grilla">
        <ejs-grid
          erpVistaGrilla="nomina-retiro-conceptos"
          #vista="vistaGrilla"
          [dataSource]="filasFiltradas()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="calcular()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="orden" headerText="#" width="60" textAlign="Right" [allowFiltering]="false" />
            <e-column field="tipo" headerText="Tipo" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipo" tipo="lista" [filtros]="filtros" [opciones]="opcionesTipo" />
              </ng-template>
            </e-column>
            <e-column field="concepto" headerText="Concepto" width="230">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="concepto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="detalle" headerText="Detalle" width="360">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="valor" headerText="Valor" width="140" textAlign="Right" format="N0">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    } @else if (!idUsuario()) {
      <p class="ayuda">
        Elija el empleado que se retira. El servidor calcula sueldo pendiente, auxilio, vacaciones, prima,
        cesantías e intereses, indemnización y deducciones. El PDF y el egreso siguen en el ERP actual.
      </p>
    }

    @if (aprobando(); as l) {
      <erp-panel-lateral [titulo]="l.user.name" subtitulo="Aprobar la liquidación" (cerrar)="aprobando.set(null)">
        <form class="formulario" (ngSubmit)="aprobar()">
          <p class="ayuda">
            Terminación el <strong>{{ dma(fin) }}</strong> · neto
            <strong>{{ pesos(l.resumen_liquidacion.neto) }}</strong>. Se guardan los parámetros y la
            liquidación queda lista para el PDF y el egreso en el ERP actual.
          </p>
          <mat-form-field>
            <mat-label>Razón del retiro</mat-label>
            <textarea matInput name="razon" rows="3" maxlength="300" required [(ngModel)]="razon"></textarea>
          </mat-form-field>
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button mat-button type="button" (click)="aprobando.set(null)">Cancelar</button>
            <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado() || !razon.trim()">
              <mat-icon>task_alt</mat-icon> Aprobar
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </form>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .parametros,
    .cabecera,
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
    }
    .cabecera {
      justify-content: space-between;
    }
    .empleado {
      flex: 1 1 18rem;
    }
    .fecha {
      width: 11rem;
    }
    .monto {
      width: 10rem;
    }
    .monto input {
      text-align: right;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.ancha {
      min-width: 10rem;
      border-color: var(--mat-sys-primary);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      padding: 0.4rem 0.75rem;
      border: 1px solid var(--mat-sys-primary);
      background: var(--mat-sys-surface-container-low);
    }
    .aviso-texto {
      color: var(--erp-alerta, #b45309);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .formulario .acciones {
      justify-content: flex-end;
    }
  `,
})
export class RetiroNomina {
  private readonly api = inject(NominaLiquidacionContratoApi);
  private readonly apiNovedades = inject(NominaNovedadesApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly dma = dma;
  protected readonly pesos = (t: string | number | null | undefined) =>
    '$ ' + n(t).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  protected readonly opcionesTipo: OpcionFiltro[] = [
    { valor: 'Devengo', texto: 'Devengo' },
    { valor: 'Deducción', texto: 'Deducción' },
  ];
  protected readonly puedeEscribir = computed(() => this.sesion.tiene('nomina.liquidador.write'));
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly idUsuario = signal(0);
  protected readonly liquidacion = signal<LiquidacionRetiro | null>(null);
  protected readonly aprobando = signal<LiquidacionRetiro | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filas = computed(() => {
    const l = this.liquidacion();
    return l ? conceptos(l) : [];
  });
  protected readonly filasFiltradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  protected textoEmpleado = '';
  protected fin = '';
  protected inicioSociales = '';
  protected promedioVariable = '0';
  protected pendientes = '0';
  protected bono = '0';
  protected sinJustaCausa = false;
  protected finPactado = '';
  protected razon = '';
  /** Los parámetros con que se calculó lo que está en pantalla (aprobar exige recalcular si cambian). */
  private calculados = '';

  protected readonly buscarEmpleado = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.apiNovedades.buscarEmpleadosNovedad(q)).map((u) => ({
      valor: String(u.rowid),
      texto: u.cedula ? `${u.fullname} (${u.cedula})` : u.fullname,
    }));

  constructor() {
    inject(Syncfusion).preparar();
  }

  private parametros(): ParametrosRetiro {
    return {
      finContrato: this.fin,
      inicioSociales: this.inicioSociales,
      promedioVariable: this.promedioVariable || '0',
      pendientes: this.pendientes || '0',
      bono: this.bono || '0',
      sinJustaCausa: this.sinJustaCausa ? '1' : '0',
      finPactado: this.sinJustaCausa ? this.finPactado : '',
    };
  }

  /** true si los parámetros ya no son los del cálculo en pantalla. */
  protected cambiado(): boolean {
    return !!this.liquidacion() && JSON.stringify(this.parametros()) !== this.calculados;
  }

  protected async elegirEmpleado(o: OpcionBusqueda | null): Promise<void> {
    this.liquidacion.set(null);
    this.error.set(null);
    this.idUsuario.set(o ? Number(o.valor) : 0);
    if (!o) return;
    // Sin parámetros: lo aprobado la última vez o, si no hay, con terminación hoy
    await this.cargar({}, true);
  }

  private async cargar(p: ParametrosRetiro, tomarParametros: boolean): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const l = await this.api.liquidacionRetiro(this.idUsuario(), p);
      if (tomarParametros) {
        this.fin = l.fecha_termina_contrato;
        this.inicioSociales = '';
        this.promedioVariable = String(n(l.promedio_variable_manual));
        this.pendientes = String(n(l.pendientes));
        this.bono = String(n(l.bono));
        this.sinJustaCausa = !!l.ajustes?.retiro?.sin_justa_causa;
        this.finPactado = l.ajustes?.retiro?.fin_pactado ?? '';
      }
      this.calculados = JSON.stringify(this.parametros());
      this.liquidacion.set(l);
    } catch (e) {
      this.liquidacion.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected calcular(): void {
    if (this.idUsuario()) void this.cargar(this.parametros(), false);
  }

  protected abrirAprobar(): void {
    const l = this.liquidacion();
    if (!l || this.cambiado()) return;
    this.razon = l.aprobacion?.razon ?? '';
    this.errorPanel.set(null);
    this.aprobando.set(l);
  }

  protected async aprobar(): Promise<void> {
    if (!this.razon.trim() || this.ocupado()) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.aprobarRetiro(this.idUsuario(), {
        ...this.parametros(),
        finContrato: `${this.fin}T00:00`,
        razon: this.razon.trim(),
      });
      this.snack.open(r.message, 'Cerrar', { duration: 8000 });
      this.aprobando.set(null);
      await this.cargar({}, true);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async reiniciar(): Promise<void> {
    const l = this.liquidacion();
    if (!l) return;
    const si = await confirmar(this.dialogo, {
      titulo: 'Reiniciar la liquidación',
      mensaje: `¿Reiniciar la liquidación aprobada de ${l.user.name}? Queda sin aprobar y se borra su PDF.`,
      aceptar: 'Reiniciar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.reiniciarRetiro(this.idUsuario());
      this.snack.open(r.message, 'Cerrar', { duration: 6000 });
      await this.cargar({}, true);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const l = this.liquidacion();
    void vista.exportar(
      formato,
      this.filasFiltradas(),
      `nomina-liquidacion-${(l?.user.name ?? 'empleado').replace(/\s+/g, '-').toLowerCase()}`,
    );
  }
}
