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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { descargarArchivo, ListadoDian, SimulacionCierre, TardiosCierre } from './informes-cierre';
import { NuevoBloqueo } from './nuevo-bloqueo';

interface Periodo {
  id: number;
  modo: string;
  desde: string;
  hasta: string;
  periodo: string;
  alcance: string;
  grupos: string[];
  alcanceTexto: string;
  estado: number;
  motivo: string;
  bloqueadoPor: string;
  fechaBloqueo: string;
  reabiertoPor: string;
  fechaReapertura: string | null;
  motivoReapertura: string | null;
  reaperturaVence: string | null;
  fechaProgramada: string | null;
  totalDebito: string;
  totalCredito: string;
  movimientos: number;
  documentos: number;
  huella: string;
  verificacion: number | null;
  fechaVerificacion: string | null;
}
interface CierreAutomatico {
  activo: boolean;
  dia: number;
  diasAviso: number;
  usuarios: number[];
}
interface Reglas {
  sinContabilizar: 'rechazar' | 'mover';
  maxHorasReapertura: number;
  volteadas: 'avisar' | 'bloquear';
  cuentasTercero: string;
}
interface Excepcion {
  id: number;
  prefijo: string;
  naturaleza: string;
  descripcion: string;
}
interface Pantalla {
  periodos: Periodo[];
  grupos: Array<{ clave: string; etiqueta: string }>;
  proteccion: { controles: number; activa: boolean; error: string };
  cierreAutomatico: CierreAutomatico;
  reglas: Reglas;
  excepciones: Excepcion[];
  usuarios: Array<{ id: number; nombre: string }>;
}
interface SaldoCuenta {
  cuenta: string;
  debitoFoto: string;
  creditoFoto: string;
  debitoActual: string;
  creditoActual: string;
  diferencia: string;
}
interface DocumentoCambiado {
  docType: string;
  tipo: string;
  numero: number;
  ref: string | null;
  debitoAntes: string | null;
  creditoAntes: string | null;
  debitoDespues: string | null;
  creditoDespues: string | null;
  cambio: string;
}
type Pestana = 'resumen' | 'saldos' | 'documentos' | 'historial';
interface EntradaHistorial {
  fecha: string;
  accion: string;
  codigo: string;
  usuario: string;
  documento: string;
  detalle: string;
}

/** Fila de la grilla de periodos: montos como número para ordenar y filtrar (se muestran del texto). */
type FilaPeriodo = Omit<Periodo, 'totalDebito' | 'totalCredito'> & {
  totalDebito: number;
  totalCredito: number;
  estadoTexto: string;
  integridadTexto: string;
  original: Periodo;
};
type FilaExcepcion = Excepcion & { naturalezaTexto: string; original: Excepcion };
type CampoSaldo = 'debitoFoto' | 'creditoFoto' | 'debitoActual' | 'creditoActual' | 'diferencia';
type FilaSaldo = Record<CampoSaldo, number> & { cuenta: string; original: SaldoCuenta };
type CampoDocumento = 'debitoAntes' | 'debitoDespues' | 'creditoAntes' | 'creditoDespues';
type FilaDocumento = Record<CampoDocumento, number | null> & {
  cambio: string;
  tipo: string;
  documento: string;
  original: DocumentoCambiado;
};
const aNumero = (v: string | null): number | null => (v === null ? null : Number(v));
const INTEGRIDAD = ['Sin verificar', 'Igual a la foto', 'Con diferencias'];

const BASE = '/api/web/contabilidad/bloqueos';
const NATURALEZAS = [
  { valor: 'debito', texto: 'Débito' },
  { valor: 'credito', texto: 'Crédito' },
  { valor: 'ambas', texto: 'Débito o crédito' },
];
const MONEDA = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const NUMERO = new Intl.NumberFormat('es-CO');
const sinTildes = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** 'YYYY-MM-DD HH:mm:ss' → '30/09/2026 14:05' (o solo la fecha si no trae hora). */
function fechaHora(texto: string | null): string {
  if (!texto) return '—';
  const [d = '', h = ''] = texto.split(' ');
  const [a, m, dia] = d.split('-');
  return `${dia}/${m}/${a}${h ? ` ${h.slice(0, 5)}` : ''}`;
}

/**
 * Bloqueos de periodos contables (reemplaza custom/integros/src/configuracion/bloqueos_conf.php):
 * la lista de periodos con su resumen, saldos, documentos e historial; bloquear (con la revisión
 * del periodo), programar, reabrir, volver a bloquear y verificar; la protección del libro contable
 * y la configuración (cierre automático, reglas del cierre y cuentas con saldo contrario
 * permitido); el acta del cierre en PDF y su anexo en Excel, la simulación del cierre, los
 * documentos tardíos y la comparación con el listado de la DIAN.
 *
 * Grillas (periodos, excepciones y, en el panel, saldos, documentos e historial) con los atajos de
 * VistaGrilla y BarraGrilla (F filtrar, G ir a la grilla, C columnas, T vista); Enter o clic en un
 * periodo lo abre en el panel.
 */
@Component({
  selector: 'erp-bloqueos-periodos',
  imports: [
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    ListadoDian,
    NuevoBloqueo,
    PanelLateral,
    SimulacionCierre,
    TardiosCierre,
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
    @if (p(); as p) {
      <p class="intro">
        Cierra un mes para que no se pueda contabilizar, modificar ni borrar nada con fecha dentro
        de él. Si necesitas un cambio, reábrelo y vuelve a bloquearlo.
      </p>

      <div class="banner" [class.ok]="p.proteccion.activa" [class.mal]="!p.proteccion.activa">
        <mat-icon>{{ p.proteccion.activa ? 'verified_user' : 'warning' }}</mat-icon>
        <div>
          @if (p.proteccion.activa) {
            <strong>Protección en base de datos activa</strong>
            <span>Los tres controles (insertar, modificar y borrar) están instalados.</span>
          } @else {
            <strong>Protección en base de datos no instalada</strong>
            <span>{{
              p.proteccion.error ||
                'La validación en el servidor sigue funcionando, pero conviene reinstalar los controles de la base de datos.'
            }}</span>
          }
        </div>
      </div>

      @if (puedeBloquear()) {
        @if (nuevo()) {
          <erp-nuevo-bloqueo
            [grupos]="p.grupos"
            (creado)="alCrear()"
            (cancelar)="nuevo.set(false)"
          />
        } @else {
          <div class="botones arriba">
            <button mat-flat-button type="button" (click)="nuevo.set(true)">
              <mat-icon>add</mat-icon> Nuevo bloqueo
            </button>
          </div>
        }
      }

      <ejs-grid
        erpVistaGrilla="bloqueos-periodos"
        #vista="vistaGrilla"
        [dataSource]="periodosVista()"
        locale="es"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
        (clicFila)="abrirFila($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtrosPeriodos.filtros().size"
            [exportable]="true"
            [ocupado]="ocupado()"
            (excel)="exportarPeriodos(vista, 'excel')"
            (csv)="exportarPeriodos(vista, 'csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtrosPeriodos.limpiar()"
          />
        </ng-template>
        <ng-template #emptyRecordTemplate>
          <span class="vacio">Todavía no hay periodos bloqueados.</span>
        </ng-template>
        <e-columns>
          <e-column field="periodo" headerText="Periodo" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="periodo" tipo="texto" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="alcanceTexto" headerText="Alcance" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="alcanceTexto" tipo="texto" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="230">
            <ng-template #template let-f>
              <span [class]="'chip ' + claseEstado(f.original)">
                <mat-icon>{{ iconoEstado(f.original) }}</mat-icon> {{ f.estadoTexto }}
              </span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="estadoTexto" tipo="texto" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="bloqueadoPor" headerText="Bloqueado por" width="170">
            <ng-template #template let-f>{{ f.bloqueadoPor || '—' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="bloqueadoPor" tipo="texto" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="fechaBloqueo" headerText="Fecha de bloqueo" width="150">
            <ng-template #template let-f>{{ fechaHora(f.fechaBloqueo) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaBloqueo" tipo="fecha" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="documentos" headerText="Documentos" width="120" textAlign="Right">
            <ng-template #template let-f>{{ numero(f.documentos) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="documentos" tipo="numero" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="totalDebito" headerText="Débito" width="160" textAlign="Right">
            <ng-template #template let-f>{{ moneda(f.original.totalDebito) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="totalDebito" tipo="numero" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="totalCredito" headerText="Crédito" width="160" textAlign="Right">
            <ng-template #template let-f>{{ moneda(f.original.totalCredito) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="totalCredito" tipo="numero" [filtros]="filtrosPeriodos" />
            </ng-template>
          </e-column>
          <e-column field="integridadTexto" headerText="Integridad" width="150">
            <ng-template #template let-f>
              <span [class]="'chip ' + claseIntegridad(f.original)">{{ f.integridadTexto }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="integridadTexto"
                tipo="lista"
                [filtros]="filtrosPeriodos"
                [opciones]="opcionesIntegridad"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>

      <erp-simulacion-cierre />
      <erp-tardios-cierre [puedeEditar]="puedeBloquear()" [usuarios]="p.usuarios" />
      <erp-listado-dian [puedeEditar]="puedeBloquear()" />

      @if (puedeBloquear()) {
        <form class="tarjeta" (ngSubmit)="guardarCierre()">
          <h3><mat-icon>schedule</mat-icon> Cierre automático</h3>
          <p class="ayuda">
            Cierra solo el mes anterior el día que elijas (las áreas tienen hasta ese día para dejar
            el mes listo) y avisa por la campana del inicio. Si ese día hay pendientes no cierra:
            avisa qué falta y lo intenta de nuevo cada día.
          </p>
          <mat-slide-toggle name="activo" [(ngModel)]="cierre.activo">
            Cerrar automáticamente el mes anterior
          </mat-slide-toggle>
          <div class="fila-campos">
            <mat-form-field>
              <mat-label>Día del mes (1 a 28)</mat-label>
              <input
                matInput
                type="number"
                name="dia"
                min="1"
                max="28"
                [disabled]="!cierre.activo"
                [(ngModel)]="cierre.dia"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Avisar con N días de anticipación (0 a 10)</mat-label>
              <input
                matInput
                type="number"
                name="aviso"
                min="0"
                max="10"
                [disabled]="!cierre.activo"
                [(ngModel)]="cierre.diasAviso"
              />
            </mat-form-field>
          </div>
          <mat-form-field class="ancho">
            <mat-label>Quiénes reciben los avisos del cierre</mat-label>
            <mat-chip-grid #chips>
              @for (id of avisar(); track id) {
                <mat-chip-row (removed)="quitarUsuario(id)">
                  {{ nombreUsuario(id) }}
                  <button
                    matChipRemove
                    type="button"
                    [attr.aria-label]="'Quitar ' + nombreUsuario(id)"
                  >
                    <mat-icon>cancel</mat-icon>
                  </button>
                </mat-chip-row>
              }
              <input
                placeholder="Buscar usuario…"
                name="buscarUsuario"
                [matChipInputFor]="chips"
                [matAutocomplete]="usuariosAuto"
                [ngModel]="buscaUsuario()"
                (ngModelChange)="buscaUsuario.set($event)"
              />
            </mat-chip-grid>
            <mat-autocomplete #usuariosAuto (optionSelected)="agregarUsuario($event.option.value)">
              @for (u of usuariosFiltrados(); track u.id) {
                <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
              }
            </mat-autocomplete>
            <mat-hint>Vacío: quienes pueden ver los bloqueos.</mat-hint>
          </mat-form-field>
          <div class="botones">
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>

        <form class="tarjeta" (ngSubmit)="guardarReglas()">
          <h3><mat-icon>balance</mat-icon> Reglas del cierre</h3>
          <p class="ayuda">
            Qué pasa cuando alguien valida o contabiliza un documento con fecha de un mes ya cerrado
            (un borrador viejo, una factura de proveedor que llegó tarde, un documento pendiente de
            contabilizar) y cuánto puede durar una reapertura. Lo ya contabilizado en un mes cerrado
            nunca se modifica.
          </p>
          <div class="fila-campos">
            <mat-form-field>
              <mat-label>Documentos sin contabilizar de un mes cerrado</mat-label>
              <mat-select name="sinContabilizar" [(ngModel)]="reglas.sinContabilizar">
                <mat-option value="rechazar"
                  >Rechazar: hay que reabrir el mes (recomendado)</mat-option
                >
                <mat-option value="mover">Contabilizar en el primer mes abierto</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Una reapertura dura máximo (horas)</mat-label>
              <input
                matInput
                type="number"
                name="maxHoras"
                min="1"
                max="24"
                [(ngModel)]="reglas.maxHorasReapertura"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cuenta con saldo contrario a su naturaleza</mat-label>
              <mat-select name="volteadas" [(ngModel)]="reglas.volteadas">
                <mat-option value="avisar">
                  Avisar: se puede cerrar y queda en el acta (recomendado)
                </mat-option>
                <mat-option value="bloquear">Impedir el cierre hasta corregirla</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cuentas que se revisan por tercero</mat-label>
              <input
                matInput
                name="cuentasTercero"
                placeholder="13,22,23,2805"
                [(ngModel)]="reglas.cuentasTercero"
              />
              <mat-hint>Prefijos separados por coma. Vacío: ninguna.</mat-hint>
            </mat-form-field>
          </div>
          <div class="botones">
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>

        <section class="tarjeta">
          <h3><mat-icon>swap_horiz</mat-icon> Cuentas con saldo contrario permitido</h3>
          <p class="ayuda">
            Al cerrar se revisa que cada cuenta tenga el saldo de su naturaleza (clases 1, 5, 6 y 7
            débito; 2, 3 y 4 crédito). Aquí van las excepciones: cuentas que por su naturaleza o por
            política de la empresa pueden tener otro saldo. Un prefijo aplica a todas sus subcuentas
            (1592 cubre 159205, 15920501…).
          </p>
          <form class="fila-campos" (ngSubmit)="guardarExcepcion()">
            <mat-form-field>
              <mat-label>Cuenta o prefijo</mat-label>
              <input
                matInput
                name="prefijo"
                maxlength="10"
                required
                [(ngModel)]="excepcion.prefijo"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Saldo permitido</mat-label>
              <mat-select name="naturaleza" [(ngModel)]="excepcion.naturaleza">
                @for (n of naturalezas; track n.valor) {
                  <mat-option [value]="n.valor">{{ n.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field class="largo">
              <mat-label>Descripción</mat-label>
              <input
                matInput
                name="descripcion"
                maxlength="255"
                [(ngModel)]="excepcion.descripcion"
              />
            </mat-form-field>
            <div class="botones">
              @if (editandoExcepcion() !== null) {
                <button mat-button type="button" (click)="limpiarExcepcion()">Cancelar</button>
              }
              <button mat-flat-button type="submit" [disabled]="ocupado()">
                <mat-icon>{{ editandoExcepcion() === null ? 'add' : 'save' }}</mat-icon>
                {{ editandoExcepcion() === null ? 'Agregar' : 'Guardar cambios' }}
              </button>
            </div>
          </form>
          <ejs-grid
            erpVistaGrilla="bloqueos-periodos-excepciones"
            #vistaE="vistaGrilla"
            [dataSource]="excepcionesVista()"
            locale="es"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaE"
                [filtrosActivos]="filtrosExcepciones.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarExcepciones(vistaE, 'excel')"
                (csv)="exportarExcepciones(vistaE, 'csv')"
                (recargar)="cargar()"
                (quitarFiltros)="filtrosExcepciones.limpiar()"
              />
            </ng-template>
            <ng-template #emptyRecordTemplate>
              <span class="vacio">No hay excepciones.</span>
            </ng-template>
            <e-columns>
              <e-column field="prefijo" headerText="Cuenta o prefijo" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="prefijo" tipo="texto" [filtros]="filtrosExcepciones" />
                </ng-template>
              </e-column>
              <e-column field="naturalezaTexto" headerText="Saldo permitido" width="180">
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="naturaleza"
                    tipo="lista"
                    [filtros]="filtrosExcepciones"
                    [opciones]="opcionesNaturaleza"
                  />
                </ng-template>
              </e-column>
              <e-column field="descripcion" headerText="Descripción" width="360">
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="descripcion"
                    tipo="texto"
                    [filtros]="filtrosExcepciones"
                  />
                </ng-template>
              </e-column>
              <e-column
                headerText="Acciones"
                width="110"
                textAlign="Center"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-f>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Editar"
                    [class.activo]="editandoExcepcion() === f.id"
                    [attr.aria-label]="'Editar la excepción ' + f.prefijo"
                    (click)="editarExcepcion(f.original)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Eliminar"
                    [attr.aria-label]="'Eliminar la excepción ' + f.prefijo"
                    (click)="eliminarExcepcion(f.original)"
                  >
                    <mat-icon>delete</mat-icon>
                  </button>
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </section>
      }
    }

    @if (abierto(); as b) {
      <erp-panel-lateral [titulo]="b.periodo" subtitulo="Bloqueo de periodo" (cerrar)="cerrar()">
        <div class="acciones-panel">
          @if (b.estado === 0 || b.estado === 1) {
            <button
              mat-stroked-button
              type="button"
              (click)="descargar(b, 'acta')"
              [disabled]="ocupado()"
            >
              <mat-icon>picture_as_pdf</mat-icon> Acta PDF
            </button>
            @if (b.huella) {
              <button
                mat-stroked-button
                type="button"
                (click)="descargar(b, 'anexo')"
                [disabled]="ocupado()"
              >
                <mat-icon>table_view</mat-icon> Anexo Excel
              </button>
            }
          }
          @if (b.estado === 1 && puedeReabrir()) {
            <button
              mat-stroked-button
              type="button"
              (click)="reabriendo.set(true)"
              [disabled]="ocupado()"
            >
              <mat-icon>lock_open</mat-icon> Reabrir
            </button>
          }
          @if (b.estado === 0 && puedeBloquear()) {
            <button mat-flat-button type="button" (click)="rebloquear(b)" [disabled]="ocupado()">
              <mat-icon>lock</mat-icon> Volver a bloquear
            </button>
          }
          @if ((b.estado === 0 || b.estado === 1) && puedeBloquear()) {
            <button mat-stroked-button type="button" (click)="verificar(b)" [disabled]="ocupado()">
              <mat-icon>fact_check</mat-icon> Verificar ahora
            </button>
          }
          @if (b.estado === 2 && puedeBloquear()) {
            <button
              mat-stroked-button
              type="button"
              (click)="cancelarProgramado(b)"
              [disabled]="ocupado()"
            >
              <mat-icon>event_busy</mat-icon> Cancelar programación
            </button>
          }
        </div>
        @if (reabriendo() && b.estado === 1) {
          <form class="tarjeta reabrir" (ngSubmit)="reabrir(b)">
            <h3><mat-icon>lock_open</mat-icon> Reabrir {{ b.periodo }}</h3>
            <p class="ayuda">
              Mientras esté abierto se puede contabilizar, modificar y borrar con fechas del
              periodo. Al vencer se vuelve a bloquear solo, con una foto nueva comparada con la
              anterior.
            </p>
            <div class="fila-campos">
              <mat-form-field class="largo">
                <mat-label>Por qué lo reabres</mat-label>
                <input matInput name="motivoReapertura" required [(ngModel)]="reapertura.motivo" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Se vuelve a bloquear</mat-label>
                <mat-select name="horas" [(ngModel)]="reapertura.horas">
                  @for (h of opcionesHoras(); track h.valor) {
                    <mat-option [value]="h.valor">{{ h.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            </div>
            <div class="botones">
              <button mat-button type="button" (click)="reabriendo.set(false)">Cancelar</button>
              <button mat-flat-button type="submit" [disabled]="ocupado()">
                <mat-icon>lock_open</mat-icon> Reabrir
              </button>
            </div>
          </form>
        }
        <mat-button-toggle-group
          class="pestanas"
          aria-label="Vista del bloqueo"
          [value]="pestana()"
          (change)="verPestana(b, $event.value)"
        >
          <mat-button-toggle value="resumen">Resumen</mat-button-toggle>
          <mat-button-toggle value="saldos">Saldos por cuenta</mat-button-toggle>
          <mat-button-toggle value="documentos">Documentos</mat-button-toggle>
          <mat-button-toggle value="historial">Historial</mat-button-toggle>
        </mat-button-toggle-group>
        @switch (pestana()) {
          @case ('saldos') {
            <p class="ayuda">
              Saldo de cada cuenta en la foto del bloqueo contra el libro de hoy. Una diferencia
              indica que algo cambió en el periodo desde la foto.
            </p>
            <mat-checkbox
              name="soloDif"
              [ngModel]="soloDiferencias()"
              (ngModelChange)="soloDiferencias.set($event)"
            >
              Solo cuentas con diferencia
            </mat-checkbox>
            <ejs-grid
              erpVistaGrilla="bloqueos-periodos-saldos"
              #vistaS="vistaGrilla"
              [dataSource]="saldosVista()"
              locale="es"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
              (rowDataBound)="marcarSaldo($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaS"
                  [filtrosActivos]="filtrosSaldos.filtros().size"
                  [exportable]="true"
                  [ocupado]="saldos() === null"
                  (excel)="exportarSaldos(vistaS, 'excel')"
                  (csv)="exportarSaldos(vistaS, 'csv')"
                  (recargar)="verPestana(b, 'saldos')"
                  (quitarFiltros)="filtrosSaldos.limpiar()"
                />
              </ng-template>
              <ng-template #emptyRecordTemplate>
                <span class="vacio">{{
                  saldos() === null ? 'Cargando…' : 'Sin cuentas que mostrar.'
                }}</span>
              </ng-template>
              <e-columns>
                <e-column field="cuenta" headerText="Cuenta" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosSaldos" />
                  </ng-template>
                </e-column>
                @for (c of columnasSaldo; track c[0]) {
                  <e-column [field]="c[0]" [headerText]="c[1]" width="150" textAlign="Right">
                    <ng-template #template let-f>{{ moneda(f.original[c[0]]) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna [campo]="c[0]" tipo="numero" [filtros]="filtrosSaldos" />
                    </ng-template>
                  </e-column>
                }
              </e-columns>
            </ejs-grid>
          }
          @case ('documentos') {
            <p class="ayuda">
              Documentos del periodo que cambiaron, aparecieron o desaparecieron desde la foto del
              bloqueo.
            </p>
            <ejs-grid
              erpVistaGrilla="bloqueos-periodos-documentos"
              #vistaD="vistaGrilla"
              [dataSource]="documentosVista()"
              locale="es"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaD"
                  [filtrosActivos]="filtrosDocumentos.filtros().size"
                  [exportable]="true"
                  [ocupado]="documentos() === null"
                  (excel)="exportarDocumentos(vistaD, 'excel')"
                  (csv)="exportarDocumentos(vistaD, 'csv')"
                  (recargar)="verPestana(b, 'documentos')"
                  (quitarFiltros)="filtrosDocumentos.limpiar()"
                />
              </ng-template>
              <ng-template #emptyRecordTemplate>
                <span class="vacio">{{
                  documentos() === null ? 'Cargando…' : 'Ningún documento cambió desde la foto.'
                }}</span>
              </ng-template>
              <e-columns>
                <e-column field="cambio" headerText="Cambio" width="140">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cambio" tipo="texto" [filtros]="filtrosDocumentos" />
                  </ng-template>
                </e-column>
                <e-column field="tipo" headerText="Tipo" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tipo" tipo="texto" [filtros]="filtrosDocumentos" />
                  </ng-template>
                </e-column>
                <e-column field="documento" headerText="Documento" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="documento"
                      tipo="texto"
                      [filtros]="filtrosDocumentos"
                    />
                  </ng-template>
                </e-column>
                @for (c of columnasDocumento; track c[0]) {
                  <e-column [field]="c[0]" [headerText]="c[1]" width="150" textAlign="Right">
                    <ng-template #template let-f>{{
                      f.original[c[0]] === null ? '—' : moneda(f.original[c[0]])
                    }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        [campo]="c[0]"
                        tipo="numero"
                        [filtros]="filtrosDocumentos"
                      />
                    </ng-template>
                  </e-column>
                }
              </e-columns>
            </ejs-grid>
          }
          @case ('historial') {
            <ejs-grid
              erpVistaGrilla="bloqueos-periodos-historial"
              #vistaH="vistaGrilla"
              [dataSource]="historialVista()"
              locale="es"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
              [allowTextWrap]="true"
              gridLines="Both"
              [enableHover]="true"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaH"
                  [filtrosActivos]="filtrosHistorial.filtros().size"
                  [exportable]="true"
                  [ocupado]="ocupado()"
                  (excel)="exportarHistorial(vistaH, 'excel')"
                  (csv)="exportarHistorial(vistaH, 'csv')"
                  (recargar)="verPestana(b, 'historial')"
                  (quitarFiltros)="filtrosHistorial.limpiar()"
                />
              </ng-template>
              <ng-template #emptyRecordTemplate>
                <span class="vacio">Sin movimientos en el historial.</span>
              </ng-template>
              <e-columns>
                <e-column field="fecha" headerText="Fecha" width="140">
                  <ng-template #template let-f>{{ fechaHora(f.fecha) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosHistorial" />
                  </ng-template>
                </e-column>
                <e-column field="accion" headerText="Acción" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="accion" tipo="texto" [filtros]="filtrosHistorial" />
                  </ng-template>
                </e-column>
                <e-column field="usuario" headerText="Usuario" width="160">
                  <ng-template #template let-f>{{ f.usuario || '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosHistorial" />
                  </ng-template>
                </e-column>
                <e-column field="documento" headerText="Documento" width="150">
                  <ng-template #template let-f>{{ f.documento || '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="documento"
                      tipo="texto"
                      [filtros]="filtrosHistorial"
                    />
                  </ng-template>
                </e-column>
                <e-column field="detalle" headerText="Detalle" width="360">
                  <ng-template #template let-f
                    ><span class="saltos">{{ f.detalle }}</span></ng-template
                  >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtrosHistorial" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
          @default {
            <div class="resumen">
              <div class="bloque">
                <h4>Bloqueo</h4>
                <dl>
                  <dt>Periodo</dt>
                  <dd>{{ b.periodo }}</dd>
                  <dt>Alcance</dt>
                  <dd>{{ b.alcanceTexto }}</dd>
                  <dt>Estado</dt>
                  <dd>
                    <span [class]="'chip ' + claseEstado(b)">
                      <mat-icon>{{ iconoEstado(b) }}</mat-icon> {{ textoEstado(b) }}
                    </span>
                  </dd>
                  <dt>Bloqueado por</dt>
                  <dd>{{ b.bloqueadoPor || '—' }}</dd>
                  <dt>Fecha de bloqueo</dt>
                  <dd>{{ fechaHora(b.fechaBloqueo) }}</dd>
                  <dt>Motivo</dt>
                  <dd class="saltos">{{ b.motivo || '—' }}</dd>
                </dl>
              </div>
              <div class="bloque">
                <h4>Totales de la foto</h4>
                <dl>
                  <dt>Movimientos</dt>
                  <dd class="num">{{ numero(b.movimientos) }}</dd>
                  <dt>Documentos</dt>
                  <dd class="num">{{ numero(b.documentos) }}</dd>
                  <dt>Débito</dt>
                  <dd class="num">{{ moneda(b.totalDebito) }}</dd>
                  <dt>Crédito</dt>
                  <dd class="num">{{ moneda(b.totalCredito) }}</dd>
                </dl>
              </div>
              <div class="bloque">
                <h4>Integridad</h4>
                <dl>
                  <dt>Comparación</dt>
                  <dd>
                    <span [class]="'chip ' + claseIntegridad(b)">{{ textoIntegridad(b) }}</span>
                  </dd>
                  <dt>Última verificación</dt>
                  <dd>{{ fechaHora(b.fechaVerificacion) }}</dd>
                  <dt>Huella</dt>
                  <dd class="huella">{{ b.huella || '—' }}</dd>
                </dl>
              </div>
              <div class="bloque">
                <h4>Reapertura</h4>
                <dl>
                  @if (b.estado === 0) {
                    <dt>Reabierto por</dt>
                    <dd>{{ b.reabiertoPor || '—' }}</dd>
                    <dt>Fecha de reapertura</dt>
                    <dd>{{ fechaHora(b.fechaReapertura) }}</dd>
                    <dt>Se rebloquea</dt>
                    <dd>
                      {{ b.reaperturaVence ? fechaHora(b.reaperturaVence) : 'Sin vencimiento' }}
                    </dd>
                    <dt>Motivo</dt>
                    <dd class="saltos">{{ b.motivoReapertura || '—' }}</dd>
                  } @else {
                    <dt>Reapertura</dt>
                    <dd>Sin reapertura</dd>
                  }
                </dl>
              </div>
            </div>
          }
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .intro,
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .ayuda {
      font-size: 0.875rem;
      margin-bottom: 0.75rem;
    }
    .banner {
      display: flex;
      gap: 0.75rem;
      align-items: center;
      padding: 0.6rem 1rem;
      margin: 0;
    }
    .banner div {
      display: flex;
      flex-direction: column;
    }
    .banner.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .banner.mal {
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent);
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila-campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
      margin-top: 0.75rem;
    }
    .fila-campos mat-form-field {
      flex: 1;
      min-width: 14rem;
    }
    .fila-campos .largo {
      flex: 2;
    }
    .ancho {
      width: 100%;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      justify-content: flex-end;
      margin-bottom: 1.25rem;
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
    }
    .activo {
      color: var(--mat-sys-primary);
    }
    .vacio {
      display: block;
      text-align: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 500;
      white-space: nowrap;
    }
    .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .chip.exito {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .chip.info {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
    }
    .chip.alerta {
      background: color-mix(in srgb, #b26a00 14%, transparent);
      color: #8a5300;
    }
    .chip.error {
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent);
      color: var(--mat-sys-error);
    }
    .chip.neutro {
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: 1rem;
    }
    .bloque {
      padding: 0.5rem 0.75rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h4 {
      margin: 0 0 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0;
      font-size: 0.875rem;
    }
    dt {
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 0;
    }
    .saltos {
      white-space: pre-line;
    }
    .huella {
      font-family: monospace;
      font-size: 0.75rem;
      word-break: break-all;
    }
    .arriba {
      margin: 0;
    }
    .acciones-panel {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
    .acciones-panel:empty {
      display: none;
    }
    .reabrir {
      margin-bottom: 0.75rem;
    }
    .pestanas {
      margin-bottom: 0.75rem;
    }
    ejs-grid {
      width: 100%;
    }
    ejs-grid[erpVistaGrilla='bloqueos-periodos'] ::ng-deep .e-row {
      cursor: pointer;
    }
    ejs-grid ::ng-deep .e-row.cambio td.e-rowcell {
      background: color-mix(in srgb, var(--mat-sys-error) 8%, transparent);
    }
  `,
})
export class BloqueosPeriodos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly abierto = signal<Periodo | null>(null);
  protected readonly historial = signal<EntradaHistorial[]>([]);
  protected readonly puedeBloquear = computed(() =>
    this.sesion.tiene('integros.bloqueoperiodos.bloquear'),
  );
  protected readonly puedeReabrir = computed(() =>
    this.sesion.tiene('integros.bloqueoperiodos.reabrir'),
  );
  protected readonly nuevo = signal(false);
  protected readonly reabriendo = signal(false);
  protected reapertura = { motivo: '', horas: 1 };
  /** 'En 30 minutos' y de 1 hora al máximo configurado (opciones de integros). */
  protected readonly opcionesHoras = computed(() => {
    const max = this.p()?.reglas.maxHorasReapertura ?? 5;
    return [
      { valor: 0.5, texto: 'En 30 minutos' },
      ...Array.from({ length: max }, (_, i) => ({
        valor: i + 1,
        texto: i === 0 ? 'En 1 hora' : `En ${i + 1} horas`,
      })),
    ];
  });
  protected readonly pestana = signal<Pestana>('resumen');
  protected readonly saldos = signal<SaldoCuenta[] | null>(null);
  protected readonly documentos = signal<DocumentoCambiado[] | null>(null);
  protected readonly soloDiferencias = signal(false);
  protected readonly saldosVisibles = computed(() => {
    const l = this.saldos() ?? [];
    return this.soloDiferencias() ? l.filter((s) => Number(s.diferencia) !== 0) : l;
  });
  protected readonly naturalezas = NATURALEZAS;

  protected readonly filtrosPeriodos = new FiltrosGrilla();
  protected readonly filtrosExcepciones = new FiltrosGrilla();
  protected readonly filtrosSaldos = new FiltrosGrilla();
  protected readonly filtrosDocumentos = new FiltrosGrilla();
  protected readonly filtrosHistorial = new FiltrosGrilla();
  protected readonly opcionesIntegridad: OpcionFiltro[] = INTEGRIDAD.map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesNaturaleza: OpcionFiltro[] = NATURALEZAS;
  protected readonly columnasSaldo: Array<[CampoSaldo, string]> = [
    ['debitoFoto', 'Débito foto'],
    ['creditoFoto', 'Crédito foto'],
    ['debitoActual', 'Débito hoy'],
    ['creditoActual', 'Crédito hoy'],
    ['diferencia', 'Diferencia'],
  ];
  protected readonly columnasDocumento: Array<[CampoDocumento, string]> = [
    ['debitoAntes', 'Débito antes'],
    ['debitoDespues', 'Débito hoy'],
    ['creditoAntes', 'Crédito antes'],
    ['creditoDespues', 'Crédito hoy'],
  ];
  /** Los periodos no tienen ventana propia: el doble clic (o Ctrl+Enter) abre el panel. */
  protected readonly sinVentana = (): string | null => null;

  protected readonly periodosVista = computed<FilaPeriodo[]>(() =>
    (this.p()?.periodos ?? [])
      .map((b) => ({
        ...b,
        totalDebito: Number(b.totalDebito),
        totalCredito: Number(b.totalCredito),
        estadoTexto: this.textoEstado(b),
        integridadTexto: this.textoIntegridad(b),
        original: b,
      }))
      .filter((f) => this.filtrosPeriodos.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly excepcionesVista = computed<FilaExcepcion[]>(() =>
    (this.p()?.excepciones ?? [])
      .map((e) => ({ ...e, naturalezaTexto: this.textoNaturaleza(e.naturaleza), original: e }))
      .filter((f) => this.filtrosExcepciones.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly saldosVista = computed<FilaSaldo[]>(() =>
    this.saldosVisibles()
      .map((s) => ({
        cuenta: s.cuenta,
        debitoFoto: Number(s.debitoFoto),
        creditoFoto: Number(s.creditoFoto),
        debitoActual: Number(s.debitoActual),
        creditoActual: Number(s.creditoActual),
        diferencia: Number(s.diferencia),
        original: s,
      }))
      .filter((f) => this.filtrosSaldos.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly documentosVista = computed<FilaDocumento[]>(() =>
    (this.documentos() ?? [])
      .map((d) => ({
        cambio: d.cambio,
        tipo: d.tipo,
        documento: d.ref || `#${d.numero}`,
        debitoAntes: aNumero(d.debitoAntes),
        debitoDespues: aNumero(d.debitoDespues),
        creditoAntes: aNumero(d.creditoAntes),
        creditoDespues: aNumero(d.creditoDespues),
        original: d,
      }))
      .filter((f) => this.filtrosDocumentos.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly historialVista = computed<EntradaHistorial[]>(() =>
    this.historial().filter((h) =>
      this.filtrosHistorial.cumple(h as unknown as Record<string, unknown>),
    ),
  );

  protected cierre: CierreAutomatico = { activo: false, dia: 8, diasAviso: 3, usuarios: [] };
  protected readonly avisar = signal<number[]>([]);
  protected readonly buscaUsuario = signal('');
  protected readonly usuariosFiltrados = computed(() => {
    const q = sinTildes(String(this.buscaUsuario() ?? '').trim());
    const l = (this.p()?.usuarios ?? []).filter((u) => !this.avisar().includes(u.id));
    return (q ? l.filter((u) => sinTildes(u.nombre).includes(q)) : l).slice(0, 50);
  });
  protected reglas: Reglas = {
    sinContabilizar: 'rechazar',
    maxHorasReapertura: 5,
    volteadas: 'avisar',
    cuentasTercero: '',
  };
  protected excepcion = { prefijo: '', naturaleza: 'ambas', descripcion: '' };
  protected readonly editandoExcepcion = signal<number | null>(null);

  protected readonly fechaHora = fechaHora;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const p = await firstValueFrom(this.http.get<Pantalla>(BASE));
      this.p.set(p);
      this.cierre = { ...p.cierreAutomatico };
      this.avisar.set([...p.cierreAutomatico.usuarios]);
      this.reglas = { ...p.reglas };
      this.error.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Hace la petición y avisa con `mensaje` o, si es null, con el mensaje de la respuesta. */
  private async hacer<T>(peticion: () => Promise<T>, mensaje: string | null): Promise<T | null> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await peticion();
      const texto = mensaje ?? (r as { mensaje?: string } | null)?.mensaje ?? 'Listo.';
      this.aviso.open(texto, 'Cerrar', { duration: 6000 });
      return r;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return null;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected moneda(v: string): string {
    return MONEDA.format(Number(v || 0)).replace(/ /g, ' ');
  }

  protected numero(v: number): string {
    return NUMERO.format(v);
  }

  protected textoEstado(b: Periodo): string {
    if (b.estado === 1) return 'Bloqueado';
    if (b.estado === 2) return `Programado para ${fechaHora(b.fechaProgramada)}`;
    if (b.estado === 3) return 'Programación cancelada';
    return b.reaperturaVence ? `Reabierto hasta ${fechaHora(b.reaperturaVence)}` : 'Reabierto';
  }

  protected iconoEstado(b: Periodo): string {
    return (['lock_open', 'lock', 'schedule', 'block'] as const)[b.estado] ?? 'help';
  }

  protected claseEstado(b: Periodo): string {
    return (['alerta', 'exito', 'info', 'neutro'] as const)[b.estado] ?? 'neutro';
  }

  protected textoIntegridad(b: Periodo): string {
    return INTEGRIDAD[b.verificacion === 1 || b.verificacion === 2 ? b.verificacion : 0]!;
  }

  protected claseIntegridad(b: Periodo): string {
    return b.verificacion === 1 ? 'exito' : b.verificacion === 2 ? 'error' : 'neutro';
  }

  protected abrirFila(e: RecordClickEventArgs): void {
    const b = (e.rowData as FilaPeriodo | undefined)?.original;
    if (b) void this.abrir(b);
  }

  /** Saldo con diferencia entre la foto y hoy: la fila se resalta. */
  protected marcarSaldo(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaSaldo | undefined;
    if (f && f.original.diferencia !== '0') a.row?.classList.add('cambio');
  }

  protected exportarPeriodos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.periodosVista().map(({ original: _o, ...f }) => ({
        ...f,
        bloqueadoPor: f.bloqueadoPor || '—',
        fechaBloqueo: fechaHora(f.fechaBloqueo),
      })),
      'bloqueos-periodos',
    );
  }

  protected exportarExcepciones(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.excepcionesVista().map(({ original: _o, ...f }) => f),
      'bloqueos-periodos-excepciones',
    );
  }

  protected exportarSaldos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.saldosVista().map(({ original: _o, ...f }) => f),
      `bloqueos-periodos-saldos-${this.abierto()?.periodo ?? ''}`,
    );
  }

  protected exportarDocumentos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.documentosVista().map(({ original: _o, ...f }) => f),
      `bloqueos-periodos-documentos-${this.abierto()?.periodo ?? ''}`,
    );
  }

  protected exportarHistorial(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.historialVista().map((h) => ({ ...h, fecha: fechaHora(h.fecha) })),
      `bloqueos-periodos-historial-${this.abierto()?.periodo ?? ''}`,
    );
  }

  protected async abrir(b: Periodo): Promise<void> {
    this.abierto.set(b);
    this.reabriendo.set(false);
    this.reapertura = { motivo: '', horas: 1 };
    this.historial.set([]);
    this.saldos.set(null);
    this.documentos.set(null);
    await this.verPestana(b, this.pestana());
  }

  protected cerrar(): void {
    this.abierto.set(null);
  }

  /** Acta del cierre en PDF o su anexo en Excel. */
  protected async descargar(b: Periodo, que: 'acta' | 'anexo'): Promise<void> {
    await this.hacer(
      () => descargarArchivo(this.http, `${BASE}/${b.id}/${que}`),
      que === 'acta' ? 'Acta descargada.' : 'Anexo descargado.',
    );
  }

  /** Carga lo que muestra la pestaña elegida. */
  protected async verPestana(b: Periodo, pestana: Pestana): Promise<void> {
    this.pestana.set(pestana);
    try {
      if (pestana === 'historial') {
        this.historial.set(
          await firstValueFrom(this.http.get<EntradaHistorial[]>(`${BASE}/${b.id}/historial`)),
        );
      } else if (pestana === 'saldos') {
        this.saldos.set(null);
        this.saldos.set(
          await firstValueFrom(this.http.get<SaldoCuenta[]>(`${BASE}/${b.id}/saldos`)),
        );
      } else if (pestana === 'documentos') {
        this.documentos.set(null);
        this.documentos.set(
          await firstValueFrom(this.http.get<DocumentoCambiado[]>(`${BASE}/${b.id}/documentos`)),
        );
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async alCrear(): Promise<void> {
    this.nuevo.set(false);
    await this.cargar();
  }

  /** Recarga la lista y el bloqueo abierto después de una acción. */
  private async refrescar(id: number): Promise<void> {
    await this.cargar();
    const b = this.p()?.periodos.find((x) => x.id === id) ?? null;
    if (b) await this.abrir(b);
    else this.abierto.set(null);
  }

  protected async reabrir(b: Periodo): Promise<void> {
    const r = await this.hacer(
      () =>
        firstValueFrom(
          this.http.post<{ mensaje: string }>(`${BASE}/${b.id}/reabrir`, this.reapertura),
        ),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected async rebloquear(b: Periodo): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Volver a bloquear',
      mensaje: `Se toma una foto nueva de ${b.periodo} y se compara con la anterior. Nadie podrá volver a contabilizar en el periodo.`,
      aceptar: 'Bloquear',
    });
    if (!si) return;
    const r = await this.hacer(
      () => firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${b.id}/rebloquear`, {})),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected async verificar(b: Periodo): Promise<void> {
    const r = await this.hacer(
      () =>
        firstValueFrom(
          this.http.post<{ igual: boolean; mensaje: string }>(`${BASE}/${b.id}/verificar`, {}),
        ),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected async cancelarProgramado(b: Periodo): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Cancelar programación',
      mensaje: `¿Cancelar el bloqueo de ${b.periodo} programado para ${fechaHora(b.fechaProgramada)}? Queda en el historial.`,
      aceptar: 'Cancelar programación',
      cancelar: 'Volver',
      peligro: true,
    });
    if (!si) return;
    const r = await this.hacer(
      () => firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${b.id}/cancelar`, {})),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected nombreUsuario(id: number): string {
    return this.p()?.usuarios.find((u) => u.id === id)?.nombre ?? `Usuario #${id}`;
  }

  protected agregarUsuario(id: number): void {
    this.avisar.update((l) => (l.includes(id) ? l : [...l, id]));
    this.buscaUsuario.set('');
  }

  protected quitarUsuario(id: number): void {
    this.avisar.update((l) => l.filter((x) => x !== id));
  }

  protected async guardarCierre(): Promise<void> {
    const r = await this.hacer(
      () =>
        firstValueFrom(
          this.http.put<CierreAutomatico>(`${BASE}/cierre-automatico`, {
            ...this.cierre,
            usuarios: this.avisar(),
          }),
        ),
      'Configuración del cierre automático guardada.',
    );
    if (r) {
      this.cierre = { ...r };
      this.avisar.set([...r.usuarios]);
    }
  }

  protected async guardarReglas(): Promise<void> {
    const r = await this.hacer(
      () => firstValueFrom(this.http.put<Reglas>(`${BASE}/reglas`, this.reglas)),
      'Regla guardada.',
    );
    if (r) this.reglas = { ...r };
  }

  protected textoNaturaleza(v: string): string {
    return NATURALEZAS.find((n) => n.valor === v)?.texto ?? v;
  }

  protected editarExcepcion(e: Excepcion): void {
    this.editandoExcepcion.set(e.id);
    this.excepcion = { prefijo: e.prefijo, naturaleza: e.naturaleza, descripcion: e.descripcion };
  }

  protected limpiarExcepcion(): void {
    this.editandoExcepcion.set(null);
    this.excepcion = { prefijo: '', naturaleza: 'ambas', descripcion: '' };
  }

  private ponerExcepciones(l: Excepcion[]): void {
    this.p.update((p) => (p ? { ...p, excepciones: l } : p));
  }

  protected async guardarExcepcion(): Promise<void> {
    const id = this.editandoExcepcion();
    const r = await this.hacer(
      () =>
        firstValueFrom(
          id === null
            ? this.http.post<Excepcion[]>(`${BASE}/excepciones`, this.excepcion)
            : this.http.put<Excepcion[]>(`${BASE}/excepciones/${id}`, this.excepcion),
        ),
      'Excepción guardada.',
    );
    if (r) {
      this.ponerExcepciones(r);
      this.limpiarExcepcion();
    }
  }

  protected async eliminarExcepcion(e: Excepcion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar excepción',
      mensaje: `¿Eliminar la excepción del prefijo ${e.prefijo}? Al cerrar se volverá a revisar su saldo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const r = await this.hacer(
      () => firstValueFrom(this.http.delete<Excepcion[]>(`${BASE}/excepciones/${e.id}`)),
      'Excepción eliminada.',
    );
    if (r) {
      this.ponerExcepciones(r);
      if (this.editandoExcepcion() === e.id) this.limpiarExcepcion();
    }
  }
}
