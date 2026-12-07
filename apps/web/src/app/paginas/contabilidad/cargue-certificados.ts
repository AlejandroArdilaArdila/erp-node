import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { pesosLibro } from './contabilidad-api';
import {
  ESTADOS_CARGUE,
  type FilaCargue,
  type ResultadoCargue,
  RetencionesGestionApi,
  TIPOS_RETENCION,
} from './retenciones-api';

type FilaVista = Omit<FilaCargue, 'base' | 'valor'> & {
  base: number;
  valor: number;
  estadoTexto: string;
  tipoTexto: string;
  original: FilaCargue;
};

/**
 * Cargue de certificados de retención desde Excel o CSV (postCertificadosExcel de integros): al
 * elegir el archivo se revisa y la grilla muestra cada fila con su estado; «Guardar» registra las
 * filas sin error que no estén repetidas.
 *
 * Teclas: A elegir el archivo, P descargar la plantilla, G o Ctrl+S guardar; en la grilla, las de
 * toda grilla (F filtrar, C columnas, T vista).
 */
@Component({
  selector: 'erp-cargue-certificados',
  imports: [Atajo, BarraGrilla, FiltroColumnaComponente, GridModule, MatButtonModule, MatIconModule, VistaGrilla],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': '$event.preventDefault(); guardar()' },
  template: `
    <p class="tenue">
      Columnas que se reconocen: <b>NIT</b>, Tipo (renta, IVA o ICA), Municipio (para ICA), Desde,
      Hasta, Base, <b>Valor retenido</b>, Número del certificado, Fecha de expedición, Fecha de
      recibido y Nota. Hasta 2.000 certificados por archivo.
    </p>
    <div class="acciones">
      <input
        #archivo
        class="oculto"
        type="file"
        accept=".xlsx,.csv,.txt"
        (change)="elegir(archivo)"
      />
      <button mat-stroked-button erpAtajo="A" type="button" (click)="archivo.click()">
        <mat-icon>upload_file</mat-icon> {{ nombre() || 'Elegir archivo' }}
      </button>
      <a mat-button erpAtajo="P" [href]="api.urlPlantilla" download>
        <mat-icon>download</mat-icon> Descargar plantilla
      </a>
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (resultado(); as r) {
      <div class="resumen">
        <span class="chip ok">{{ r.ok }} se guardan</span>
        <span class="chip error">{{ r.error }} con error</span>
        <span class="chip duplicado">{{ r.duplicado }} repetidos</span>
      </div>
      <div class="grilla">
        <ejs-grid
          erpVistaGrilla="retenciones-cargue-certificados"
          #vista="vistaGrilla"
          [dataSource]="vistaFilas()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
          [allowSorting]="true"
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
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="revisar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fila" headerText="Fila" width="70" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fila" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="120">
              <ng-template #template let-f>
                <span [class]="'chip ' + f.estado">{{ f.estadoTexto }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="estadoTexto"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesEstado"
                />
              </ng-template>
            </e-column>
            <e-column field="mensaje" headerText="Motivo" width="260">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="mensaje" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="nit" headerText="NIT" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tercero" headerText="Agente retenedor" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tipoTexto" headerText="Tipo" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipoTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="municipio" headerText="Municipio" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="municipio" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="fechaDesde" headerText="Desde" width="110">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fechaDesde" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="fechaHasta" headerText="Hasta" width="110">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fechaHasta" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="base" headerText="Base" width="130" textAlign="Right">
              <ng-template #template let-f>{{ pesos(f.original.base) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="valor" headerText="Valor retenido" width="130" textAlign="Right">
              <ng-template #template let-f>{{ pesos(f.original.valor) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="numero" headerText="Número" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="numero" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      <div class="acciones">
        <button
          mat-flat-button
          erpAtajo="G"
          type="button"
          [disabled]="ocupado() || r.ok === 0"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> Guardar {{ r.ok }} certificado{{ r.ok === 1 ? '' : 's' }}
        </button>
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .tenue {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .oculto {
      display: none;
    }
    .acciones,
    .resumen {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .grilla {
      height: 26rem;
    }
    .chip {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.ok {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .chip.duplicado {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
  `,
})
export class CargueCertificados {
  protected readonly api = inject(RetencionesGestionApi);

  /** Cuántos certificados se guardaron. */
  readonly guardado = output<number>();

  protected readonly pesos = pesosLibro;
  protected readonly archivo = signal<File | null>(null);
  protected readonly nombre = computed(() => this.archivo()?.name ?? '');
  protected readonly resultado = signal<ResultadoCargue | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = Object.values(ESTADOS_CARGUE).map((t) => ({
    valor: t,
    texto: t,
  }));

  protected readonly vistaFilas = computed<FilaVista[]>(() =>
    (this.resultado()?.filas ?? [])
      .map((f) => ({
        ...f,
        base: Number(f.base),
        valor: Number(f.valor),
        estadoTexto: ESTADOS_CARGUE[f.estado],
        tipoTexto: f.tipo ? TIPOS_RETENCION[f.tipo] : '',
        original: f,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  protected async elegir(input: HTMLInputElement): Promise<void> {
    const f = input.files?.[0] ?? null;
    input.value = '';
    if (!f) return;
    this.archivo.set(f);
    await this.revisar();
  }

  protected async revisar(): Promise<void> {
    const f = this.archivo();
    if (!f) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.filtros.limpiar();
    try {
      this.resultado.set(await this.api.cargarCertificados(f, false));
    } catch (e) {
      this.resultado.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const f = this.archivo();
    if (!f || this.ocupado() || !this.resultado()?.ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.cargarCertificados(f, true);
      this.resultado.set(r);
      this.guardado.emit(r.guardados);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.vistaFilas().map(({ original: _o, estado: _e, tipo: _t, ...f }) => f),
      'retenciones-cargue-certificados',
    );
  }
}
