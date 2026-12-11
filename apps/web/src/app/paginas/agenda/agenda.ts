import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  AgendaApi,
  type AutomaticosDia,
  type CategoriaAgenda,
  type EventoAgenda,
  type FichaEvento,
  type VistaAgenda,
} from './agenda-api';
import {
  acomodarDia,
  esDeDiaCompleto,
  hora,
  iso,
  moverPeriodo,
  rangoVista,
  semanasMes,
  sumarDias,
  sumarMinutos,
  inicioSemana,
  tituloPeriodo,
  tocaDia,
  type Ubicado,
  type VistaCalendario,
} from './calendario';
import { colorCategoria, iconoCategoria, textoEstado } from './colores-agenda';
import { FichaEventoAgenda } from './ficha-evento';
import { FormEvento, type PrevioEvento } from './form-evento';
import { RielAgenda } from './riel-agenda';

const ALTO_HORA = 44;
const MAX_PASTILLAS = 3;
const NOMBRES_DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

interface FilaLista {
  id: number;
  fecha: string;
  horaTexto: string;
  titulo: string;
  tipo: string;
  categoria: string;
  estado: string;
  tercero: string;
  asignado: string;
  documento: string;
}

/**
 * Agenda (reemplaza comm/action/index.php y list.php del ERP clásico): calendario de mes, semana,
 * día y lista con los eventos que el usuario puede ver. Los eventos automáticos (facturas
 * validadas, productos creados…) se resumen por día y categoría para no tapar los manuales; un clic
 * en el resumen los abre en la lista.
 *
 * Atajos: H hoy, M mes, S semana, D día, L lista, U usuario, A automáticos, R recargar; ← → período.
 */
@Component({
  selector: 'erp-agenda',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FichaEventoAgenda,
    FormEvento,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    RielAgenda,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>calendar_month</mat-icon> Agenda</h1>
      <div class="navegacion">
        <button
          mat-icon-button
          type="button"
          matTooltip="Anterior (←)"
          aria-label="Período anterior"
          (click)="mover(-1)"
        >
          <mat-icon>chevron_left</mat-icon>
        </button>
        <button mat-stroked-button type="button" erpAtajo="H" (click)="irA(hoy())">Hoy</button>
        <button
          mat-icon-button
          type="button"
          matTooltip="Siguiente (→)"
          aria-label="Período siguiente"
          (click)="mover(1)"
        >
          <mat-icon>chevron_right</mat-icon>
        </button>
        <h2 class="periodo">{{ titulo() }}</h2>
      </div>
      <div class="acciones">
        @if (puedeCrear()) {
          <button mat-flat-button type="button" erpAtajo="N" (click)="nuevo()">
            <mat-icon>add</mat-icon> Nuevo evento
          </button>
        }
        @if (datos()?.puedeVerTodos) {
          <mat-form-field class="usuario" subscriptSizing="dynamic">
            <mat-label>Ver</mat-label>
            <mat-select
              erpAtajo="U"
              [value]="usuario()"
              (valueChange)="usuario.set($event); cargar()"
            >
              <mat-option value="mios">Mis eventos</mat-option>
              <mat-option value="todos">Todos</mat-option>
              @for (u of datos()?.usuarios ?? []; track u.id) {
                <mat-option [value]="'' + u.id">{{ u.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <mat-button-toggle-group
          [value]="vista()"
          (change)="cambiarVista($event.value)"
          aria-label="Vista del calendario"
          hideSingleSelectionIndicator
        >
          <mat-button-toggle value="mes" erpAtajo="M">Mes</mat-button-toggle>
          <mat-button-toggle value="semana" erpAtajo="S">Semana</mat-button-toggle>
          <mat-button-toggle value="dia" erpAtajo="D">Día</mat-button-toggle>
          <mat-button-toggle value="lista" erpAtajo="L">Lista</mat-button-toggle>
        </mat-button-toggle-group>
        <button
          mat-icon-button
          type="button"
          erpAtajo="R"
          erpAtajoEtiqueta="Recargar"
          matTooltip="Recargar"
          aria-label="Recargar"
          [disabled]="ocupado()"
          (click)="cargar()"
        >
          <mat-icon>refresh</mat-icon>
        </button>
      </div>
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (datos()?.truncado) {
      <div class="aviso" role="status">
        <mat-icon>info</mat-icon> Hay demasiados eventos en el período: se muestran los primeros.
        Filtre por usuario o cambie a semana o día.
      </div>
    }

    <div class="cuerpo">
      <erp-riel-agenda
        class="riel"
        [hoy]="hoy()"
        [mes]="mesMini()"
        [rango]="vista() === 'semana' || vista() === 'dia' ? rango() : null"
        [diasConEventos]="diasConEventos()"
        [pendientes]="datos()?.pendientes ?? sinPendientes"
        [categoriasManuales]="categoriasManuales()"
        [categoriasAutomaticas]="categoriasAutomaticas()"
        [ocultas]="ocultas()"
        [conteo]="conteo()"
        [verAutomaticos]="verAutomaticos()"
        (elegirDia)="irA($event, 'dia')"
        (moverMes)="moverMini($event)"
        (alternar)="alternar($event)"
        (alternarAutomaticos)="verAutomaticos.set(!verAutomaticos())"
      />

      <main class="principal" [class.cargando]="ocupado()">
        @switch (vista()) {
          @case ('mes') {
            <div class="mes">
              <div class="mes-cabecera">
                @for (n of nombresDias; track n) {
                  <span>{{ n }}</span>
                }
              </div>
              <div
                class="mes-cuerpo"
                [style.grid-template-rows]="'repeat(' + semanas().length + ', 1fr)'"
              >
                @for (semana of semanas(); track semana[0]) {
                  @for (d of semana; track d) {
                    <div
                      class="celda"
                      [class.fuera]="d.slice(0, 7) !== fecha().slice(0, 7)"
                      [class.hoy]="d === hoy()"
                      [class.finde]="esFinde(d)"
                      [class.destino]="destino() === d"
                      (dragover)="sobreDia($event, d)"
                      (dragleave)="destino.set(null)"
                      (drop)="soltarEnDia($event, d)"
                      (dblclick)="nuevoEnDia($event, d)"
                    >
                      <button type="button" class="numero" (click)="irA(d, 'dia')">
                        {{ +d.slice(8) }}
                      </button>
                      @for (e of manualesDia(d).slice(0, maxPastillas); track e.id) {
                        <button
                          type="button"
                          class="pastilla"
                          [class.hecho]="e.estado === 'hecho'"
                          [class.vencido]="e.vencido"
                          [style.--color]="color(e.categoria)"
                          [matTooltip]="descripcion(e)"
                          [draggable]="e.editable"
                          (dragstart)="tomar($event, e)"
                          (dragend)="destino.set(null)"
                          (click)="abrir(e)"
                        >
                          @if (!esDeDiaCompleto(e)) {
                            <b>{{ hora(e.inicio) }}</b>
                          }
                          {{ e.titulo }}
                        </button>
                      }
                      @if (manualesDia(d).length > maxPastillas) {
                        <button type="button" class="mas" (click)="irA(d, 'dia')">
                          +{{ manualesDia(d).length - maxPastillas }} más
                        </button>
                      }
                      @if (automaticosDia(d); as a) {
                        @if (a.length) {
                          <div class="automaticos">
                            @for (x of a; track x.categoria) {
                              <button
                                type="button"
                                class="auto"
                                [style.--color]="color(x.categoria)"
                                [style.flex-grow]="x.cantidad"
                                [matTooltip]="x.nombre + ': ' + x.cantidad"
                                [attr.aria-label]="x.nombre + ': ' + x.cantidad"
                                (click)="verAutomaticosDe(d, x)"
                              >
                                <mat-icon>{{ icono(x.categoria) }}</mat-icon>{{ x.cantidad }}
                              </button>
                            }
                          </div>
                        }
                      }
                    </div>
                  }
                }
              </div>
            </div>
          }
          @case ('lista') {
            <div class="lista">
              @if (listaAutomaticos(); as l) {
                <div class="filtro-lista" [style.--color]="color(l.categoria)">
                  <mat-icon>{{ icono(l.categoria) }}</mat-icon>
                  {{ l.nombre }} · {{ l.dia }}
                  <button mat-button type="button" (click)="quitarFiltroLista()">
                    <mat-icon>close</mat-icon> Ver todos los eventos
                  </button>
                </div>
              }
              <div class="contenedor-grilla">
                <ejs-grid
                  #grilla
                  erpVistaGrilla="agenda-lista"
                  #vistaG="vistaGrilla"
                  [dataSource]="filasLista()"
                  locale="es"
                  height="100%"
                  [allowSorting]="true"
                  [allowFiltering]="true"
                  [filterSettings]="{
                    type: 'FilterBar',
                    showFilterBarOperator: false,
                    showFilterBarStatus: false,
                  }"
                  [allowResizing]="true"
                  [showColumnChooser]="true"
                  gridLines="Both"
                  [enableHover]="true"
                  (recordDoubleClick)="abrirId($event.rowData.id)"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vistaG"
                      [filtrosActivos]="0"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (recargar)="cargar()"
                      (quitarFiltros)="grilla.clearFiltering()"
                    >
                      <span class="cuenta">{{ filasLista().length | number }} eventos</span>
                    </erp-barra-grilla>
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="110" />
                    <e-column field="horaTexto" headerText="Hora" width="110" />
                    <e-column field="titulo" headerText="Evento" width="320" />
                    <e-column field="tipo" headerText="Tipo" width="150" />
                    <e-column field="estado" headerText="Estado" width="130" />
                    <e-column field="tercero" headerText="Tercero" width="200" />
                    <e-column field="asignado" headerText="Asignado a" width="170" />
                    <e-column field="documento" headerText="Documento" width="150" />
                  </e-columns>
                </ejs-grid>
              </div>
            </div>
          }
          @default {
            <div class="tiempo" [class.un-dia]="vista() === 'dia'">
              <div class="tiempo-cabecera">
                <span class="canal"></span>
                @for (d of diasVista(); track d) {
                  <button
                    type="button"
                    class="dia-cabecera"
                    [class.hoy]="d === hoy()"
                    (click)="irA(d, 'dia')"
                  >
                    <small>{{ nombreDia(d) }}</small>
                    <strong>{{ +d.slice(8) }}</strong>
                  </button>
                }
              </div>
              <div class="todo-el-dia">
                <span class="canal">Todo el día</span>
                @for (d of diasVista(); track d) {
                  <div
                    class="franja"
                    [class.destino]="destino() === d"
                    (dragover)="sobreDia($event, d)"
                    (dragleave)="destino.set(null)"
                    (drop)="soltarEnDia($event, d)"
                    (dblclick)="nuevoEnDia($event, d, true)"
                  >
                    @for (e of diaCompleto(d); track e.id) {
                      <button
                        type="button"
                        class="pastilla"
                        [style.--color]="color(e.categoria)"
                        [matTooltip]="descripcion(e)"
                        [draggable]="e.editable"
                        (dragstart)="tomar($event, e)"
                        (dragend)="destino.set(null)"
                        (click)="abrir(e)"
                      >
                        {{ e.titulo }}
                      </button>
                    }
                    @if (automaticosDia(d); as a) {
                      <div class="automaticos">
                        @for (x of a; track x.categoria) {
                          <button
                            type="button"
                            class="auto"
                            [style.--color]="color(x.categoria)"
                            [style.flex-grow]="x.cantidad"
                            [matTooltip]="x.nombre + ': ' + x.cantidad"
                            [attr.aria-label]="x.nombre + ': ' + x.cantidad"
                            (click)="verAutomaticosDe(d, x)"
                          >
                            <mat-icon>{{ icono(x.categoria) }}</mat-icon>{{ x.cantidad }}
                          </button>
                        }
                      </div>
                    }
                  </div>
                }
              </div>
              <div class="horas" #horas>
                <div class="rejilla" [style.height.px]="altoDia">
                  <div class="canal">
                    @for (h of horasDia; track h) {
                      <span class="etiqueta-hora" [style.top.px]="h * altoHora">{{
                        h === 0 ? '' : (h < 10 ? '0' : '') + h + ':00'
                      }}</span>
                    }
                  </div>
                  @for (d of diasVista(); track d) {
                    <div
                      class="columna"
                      [class.hoy]="d === hoy()"
                      [class.finde]="esFinde(d)"
                      (dblclick)="nuevoEnHora($event, d)"
                    >
                      @for (u of conHora(d); track u.evento.id) {
                        <button
                          type="button"
                          class="bloque"
                          [class.corto]="u.hasta - u.desde < 45"
                          [class.hecho]="u.evento.estado === 'hecho'"
                          [class.vencido]="u.evento.vencido"
                          [class.movible]="u.evento.editable"
                          [class.arrastrando]="arrastre()?.evento?.id === u.evento.id"
                          [style.--color]="color(u.evento.categoria)"
                          [style.top.px]="(u.desde / 60) * altoHora + desplazamiento(u, 'arriba')"
                          [style.height.px]="
                            ((u.hasta - u.desde) / 60) * altoHora - 2 + desplazamiento(u, 'alto')
                          "
                          [style.left]="(u.columna / u.columnas) * 100 + '%'"
                          [style.width]="'calc(' + 100 / u.columnas + '% - 4px)'"
                          [style.translate]="desplazamiento(u, 'lado') + 'px 0'"
                          [matTooltip]="descripcion(u.evento)"
                          [matTooltipDisabled]="!!arrastre()"
                          (pointerdown)="empezarArrastre($event, u, 'mover')"
                          (click)="clicBloque(u.evento)"
                        >
                          <b>{{ hora(u.evento.inicio) }}</b>
                          <span>{{ u.evento.titulo }}</span>
                          @if (u.hasta - u.desde >= 50 && u.evento.tercero) {
                            <small>{{ u.evento.tercero.nombre }}</small>
                          }
                          @if (u.evento.editable && u.evento.fin !== u.evento.inicio) {
                            <span
                              class="redim"
                              aria-hidden="true"
                              (pointerdown)="empezarArrastre($event, u, 'fin')"
                            ></span>
                          }
                        </button>
                      }
                      @if (d === hoy()) {
                        <div class="ahora" [style.top.px]="(ahora() / 60) * altoHora">
                          <i></i>
                        </div>
                      }
                    </div>
                  }
                </div>
              </div>
            </div>
          }
        }
      </main>
    </div>

    @if (formulario(); as fm) {
      <erp-panel-lateral
        [titulo]="fm.evento ? 'Editar evento' : 'Nuevo evento'"
        [subtitulo]="fm.evento ? fm.evento.titulo : 'Agenda'"
        (cerrar)="formulario.set(null)"
      >
        <erp-form-evento
          [evento]="fm.evento"
          [previo]="fm.previo"
          (guardado)="guardado($event)"
          (cancelado)="formulario.set(null)"
        />
      </erp-panel-lateral>
    } @else if (abierto(); as a) {
      <erp-panel-lateral [titulo]="a.titulo" subtitulo="Agenda" (cerrar)="abierto.set(null)">
        <erp-ficha-evento
          [id]="a.id"
          (editar)="formulario.set({ evento: $event, previo: null })"
          (cambiado)="cargar()"
          (eliminado)="abierto.set(null); cargar()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 30rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .navegacion {
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
    .periodo {
      margin: 0 0 0 0.5rem;
      font-size: 1.25rem;
      font-weight: 500;
      min-width: 14rem;
    }
    .acciones {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-left: auto;
    }
    .usuario {
      width: 13rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: var(--mat-sys-on-surface-variant);
    }
    .cuerpo {
      display: flex;
      gap: 1rem;
      flex: 1;
      min-height: 0;
    }

    /* Zona principal */
    .principal {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      transition: opacity 0.15s;
    }
    .principal.cargando {
      opacity: 0.6;
    }
    .pastilla {
      display: block;
      width: 100%;
      overflow: hidden;
      padding: 0.1rem 0.35rem;
      border: 0;
      border-left: 3px solid var(--color);
      background: color-mix(in srgb, var(--color) 14%, var(--mat-sys-surface));
      color: var(--mat-sys-on-surface);
      font: inherit;
      font-size: 0.78rem;
      text-align: left;
      white-space: nowrap;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .pastilla:hover,
    .bloque:hover {
      background: color-mix(in srgb, var(--color) 26%, var(--mat-sys-surface));
    }
    .pastilla b {
      font-weight: 600;
      margin-right: 0.2rem;
    }
    .hecho {
      text-decoration: line-through;
      opacity: 0.65;
    }
    .vencido {
      box-shadow: inset -3px 0 0 var(--mat-sys-error);
    }
    .automaticos {
      display: flex;
      gap: 2px;
      margin-top: auto;
    }
    .auto {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.1rem;
      min-width: 1.9rem;
      height: 1.15rem;
      padding: 0 0.2rem;
      border: 0;
      background: var(--color);
      color: #fff;
      font: inherit;
      font-size: 0.68rem;
      font-weight: 600;
      overflow: hidden;
      cursor: pointer;
    }
    .auto mat-icon {
      font-size: 0.8rem;
      width: 0.8rem;
      height: 0.8rem;
    }
    .auto:hover {
      filter: brightness(1.12);
    }

    /* Mes */
    .mes {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .mes-cabecera {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .mes-cabecera span {
      padding: 0.4rem;
      font-size: 0.75rem;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
      text-align: center;
    }
    .mes-cuerpo {
      flex: 1;
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      min-height: 0;
    }
    .celda {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-height: 0;
      overflow: hidden;
      padding: 0.2rem 0.25rem 0.25rem;
      border-right: 1px solid var(--mat-sys-outline-variant);
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .celda:nth-child(7n) {
      border-right: 0;
    }
    .celda.finde {
      background: var(--mat-sys-surface-container-lowest);
    }
    .celda.fuera {
      background: var(--mat-sys-surface-container-low);
    }
    .celda.fuera .numero {
      color: var(--mat-sys-outline);
    }
    .celda.hoy {
      background: color-mix(in srgb, var(--mat-sys-primary) 6%, var(--mat-sys-surface));
    }
    .numero {
      align-self: flex-start;
      display: grid;
      place-items: center;
      width: 1.7rem;
      height: 1.7rem;
      border: 0;
      border-radius: 50%;
      background: none;
      color: inherit;
      font: inherit;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .numero:hover {
      background: var(--mat-sys-surface-container-high);
    }
    .celda.hoy .numero {
      background: var(--mat-sys-primary);
      color: var(--mat-sys-on-primary);
      font-weight: 600;
    }
    .mas {
      border: 0;
      background: none;
      color: var(--mat-sys-primary);
      font: inherit;
      font-size: 0.75rem;
      text-align: left;
      cursor: pointer;
    }

    /* Semana y día */
    .tiempo {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .tiempo-cabecera,
    .todo-el-dia,
    .rejilla {
      display: grid;
      grid-template-columns: 3.5rem repeat(var(--dias, 7), minmax(0, 1fr));
    }
    .un-dia .tiempo-cabecera,
    .un-dia .todo-el-dia,
    .un-dia .rejilla {
      --dias: 1;
    }
    .tiempo-cabecera {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .dia-cabecera {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 0.3rem;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .dia-cabecera small {
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--mat-sys-on-surface-variant);
    }
    .dia-cabecera strong {
      display: grid;
      place-items: center;
      width: 2.2rem;
      height: 2.2rem;
      border-radius: 50%;
      font-size: 1.25rem;
      font-weight: 500;
    }
    .dia-cabecera.hoy small {
      color: var(--mat-sys-primary);
    }
    .dia-cabecera.hoy strong {
      background: var(--mat-sys-primary);
      color: var(--mat-sys-on-primary);
    }
    .todo-el-dia {
      border-bottom: 2px solid var(--mat-sys-outline-variant);
    }
    .todo-el-dia .canal {
      display: flex;
      align-items: center;
      font-size: 0.65rem;
      color: var(--mat-sys-on-surface-variant);
      padding: 0 0.25rem;
    }
    .franja {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-height: 1.6rem;
      padding: 0.2rem;
      border-left: 1px solid var(--mat-sys-outline-variant);
    }
    .horas {
      flex: 1;
      overflow-y: auto;
      min-height: 0;
    }
    .rejilla {
      position: relative;
      background-image: repeating-linear-gradient(
        to bottom,
        var(--mat-sys-outline-variant) 0,
        var(--mat-sys-outline-variant) 1px,
        transparent 1px,
        transparent ${ALTO_HORA}px
      );
    }
    .canal {
      position: relative;
    }
    .etiqueta-hora {
      position: absolute;
      right: 0.4rem;
      transform: translateY(-50%);
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface);
      padding: 0 0.1rem;
    }
    .columna {
      position: relative;
      border-left: 1px solid var(--mat-sys-outline-variant);
    }
    .columna.finde {
      background: color-mix(in srgb, var(--mat-sys-surface-container-low) 70%, transparent);
    }
    .columna.hoy {
      background: color-mix(in srgb, var(--mat-sys-primary) 4%, transparent);
    }
    .bloque {
      position: absolute;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      margin-left: 2px;
      padding: 0.15rem 0.35rem;
      overflow: hidden;
      border: 0;
      border-left: 4px solid var(--color);
      background: color-mix(in srgb, var(--color) 16%, var(--mat-sys-surface));
      box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
      color: var(--mat-sys-on-surface);
      font: inherit;
      font-size: 0.78rem;
      line-height: 1.25;
      text-align: left;
      cursor: pointer;
    }
    .bloque.corto {
      flex-direction: row;
      align-items: center;
      gap: 0.3rem;
      padding-top: 0;
      padding-bottom: 0;
      white-space: nowrap;
    }
    .bloque span {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .bloque b {
      font-size: 0.7rem;
      color: var(--color);
    }
    .bloque span {
      font-weight: 500;
    }
    .bloque small {
      color: var(--mat-sys-on-surface-variant);
    }
    .destino {
      outline: 2px dashed var(--mat-sys-primary);
      outline-offset: -2px;
    }
    .movible {
      cursor: grab;
      touch-action: none;
    }
    .arrastrando {
      z-index: 3;
      opacity: 0.85;
      cursor: grabbing;
      box-shadow: 0 6px 16px rgb(0 0 0 / 25%);
    }
    .redim {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 6px;
      cursor: ns-resize;
    }
    .ahora {
      position: absolute;
      left: 0;
      right: 0;
      height: 2px;
      background: #e53935;
      pointer-events: none;
      z-index: 2;
    }
    .ahora i {
      position: absolute;
      left: -5px;
      top: -4px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #e53935;
    }

    /* Lista */
    .lista {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .filtro-lista {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.35rem 0.75rem;
      border-left: 4px solid var(--color);
      background: color-mix(in srgb, var(--color) 10%, var(--mat-sys-surface));
    }
    .filtro-lista mat-icon {
      color: var(--color);
    }
    .filtro-lista button {
      margin-left: auto;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
    .cuenta {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class Agenda implements OnInit {
  private readonly api = inject(AgendaApi);
  private readonly horas = viewChild<ElementRef<HTMLElement>>('horas');

  protected readonly nombresDias = NOMBRES_DIAS;
  protected readonly maxPastillas = MAX_PASTILLAS;
  protected readonly sinPendientes = { vencidos: 0, hoy: 0, proximos: 0 };
  protected readonly altoHora = ALTO_HORA;
  protected readonly altoDia = ALTO_HORA * 24;
  protected readonly horasDia = Array.from({ length: 24 }, (_, i) => i);
  protected readonly hora = hora;
  protected readonly esDeDiaCompleto = esDeDiaCompleto;

  protected readonly hoy = signal(iso(new Date()));
  protected readonly ahora = signal(minutosAhora());
  protected readonly vista = signal<VistaCalendario>('mes');
  protected readonly fecha = signal(this.hoy());
  protected readonly mesMini = signal(this.hoy());
  protected readonly usuario = signal('mios');
  protected readonly verAutomaticos = signal(true);
  protected readonly ocultas = signal<ReadonlySet<string>>(new Set());

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly datos = signal<VistaAgenda | null>(null);
  protected readonly abierto = signal<{ id: number; titulo: string } | null>(null);
  protected readonly formulario = signal<{
    evento: FichaEvento | null;
    previo: PrevioEvento | null;
  } | null>(null);
  protected readonly puedeCrear = signal(false);
  /** Día sobre el que se arrastra un evento (mes y franja de todo el día). */
  protected readonly destino = signal<string | null>(null);
  /** Evento que se arrastra o se estira en la rejilla de horas. */
  protected readonly arrastre = signal<Arrastre | null>(null);
  private arrastrado: EventoAgenda | null = null;
  private ignorarClic = false;
  /** Lista abierta desde un resumen de automáticos (un día y una categoría). */
  protected readonly listaAutomaticos = signal<
    (AutomaticosDia & { eventos: EventoAgenda[] }) | null
  >(null);

  protected readonly titulo = computed(() => tituloPeriodo(this.vista(), this.fecha()));
  protected readonly semanas = computed(() => semanasMes(this.fecha()));
  protected readonly semanasMini = computed(() => semanasMes(this.mesMini()));
  protected readonly tituloMini = computed(() => tituloPeriodo('mes', this.mesMini()));
  protected readonly rango = computed(() => rangoVista(this.vista(), this.fecha()));
  protected readonly diasVista = computed(() => {
    if (this.vista() === 'dia') return [this.fecha()];
    const lunes = inicioSemana(this.fecha());
    return Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i));
  });

  protected readonly categoriasManuales = computed<CategoriaAgenda[]>(() =>
    (this.datos()?.categorias ?? []).filter((c) => !c.automatica),
  );
  protected readonly categoriasAutomaticas = computed<CategoriaAgenda[]>(() => {
    const presentes = new Set((this.datos()?.automaticos ?? []).map((a) => a.categoria));
    return (this.datos()?.categorias ?? []).filter((c) => c.automatica && presentes.has(c.clave));
  });

  /** Eventos manuales visibles (sin las categorías apagadas). */
  private readonly manuales = computed(() => {
    const ocultas = this.ocultas();
    return (this.datos()?.eventos ?? []).filter((e) => !ocultas.has(e.categoria));
  });

  private readonly automaticosPorDia = computed(() => {
    const mapa = new Map<string, AutomaticosDia[]>();
    if (!this.verAutomaticos()) return mapa;
    const ocultas = this.ocultas();
    for (const a of this.datos()?.automaticos ?? []) {
      if (ocultas.has(a.categoria)) continue;
      const lista = mapa.get(a.dia) ?? [];
      lista.push(a);
      mapa.set(a.dia, lista);
    }
    for (const lista of mapa.values()) lista.sort((x, y) => y.cantidad - x.cantidad);
    return mapa;
  });

  protected readonly conteo = computed(() => {
    const c = new Map<string, number>();
    for (const e of this.datos()?.eventos ?? []) c.set(e.categoria, (c.get(e.categoria) ?? 0) + 1);
    for (const a of this.datos()?.automaticos ?? []) {
      c.set(a.categoria, (c.get(a.categoria) ?? 0) + a.cantidad);
    }
    return c;
  });

  protected readonly diasConEventos = computed(() => {
    const dias = new Set<string>();
    for (const e of this.datos()?.eventos ?? []) {
      let d = e.inicio.slice(0, 10);
      for (let i = 0; i < 62 && tocaDia(e, d); i++) {
        dias.add(d);
        d = sumarDias(d, 1);
      }
    }
    return dias;
  });

  protected readonly filasLista = computed<FilaLista[]>(() => {
    const l = this.listaAutomaticos();
    const eventos = l ? l.eventos : this.manuales();
    return eventos.map((e) => ({
      id: e.id,
      fecha: e.inicio.slice(0, 10),
      horaTexto: e.todoElDia
        ? 'Todo el día'
        : e.fin !== e.inicio && e.fin.slice(0, 10) === e.inicio.slice(0, 10)
          ? `${hora(e.inicio)} – ${hora(e.fin)}`
          : hora(e.inicio),
      titulo: e.titulo,
      tipo: e.tipo,
      categoria: e.categoria,
      estado: e.automatico ? '' : textoEstado(e.estado, e.porcentaje),
      tercero: e.tercero?.nombre ?? '',
      asignado: e.asignado?.nombre ?? '',
      documento: e.elemento?.nombre ?? '',
    }));
  });

  constructor() {
    inject(Syncfusion).preparar();
    const reloj = setInterval(() => {
      this.ahora.set(minutosAhora());
      const hoy = iso(new Date());
      if (hoy !== this.hoy()) this.hoy.set(hoy);
    }, 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(reloj));
  }

  ngOnInit(): void {
    void this.cargar();
    this.api.opciones().then(
      (o) => this.puedeCrear.set(o.puedeCrear),
      () => this.puedeCrear.set(false),
    );
  }

  // ── Crear ────────────────────────────────────────────────────────────────────────────────

  protected nuevo(previo: PrevioEvento | null = null): void {
    if (!this.puedeCrear()) return;
    this.abierto.set(null);
    this.formulario.set({ evento: null, previo });
  }

  /** Doble clic en un día del mes (o en la franja de todo el día). */
  protected nuevoEnDia(ev: MouseEvent, d: string, todoElDia = false): void {
    if ((ev.target as HTMLElement).closest('button')) return;
    this.nuevo(
      todoElDia
        ? { inicio: d, fin: d, todoElDia: true }
        : { inicio: `${d} 09:00`, fin: `${d} 10:00`, todoElDia: false },
    );
  }

  /** Doble clic en la rejilla de horas: un evento de una hora desde la media hora más cercana. */
  protected nuevoEnHora(ev: MouseEvent, d: string): void {
    if ((ev.target as HTMLElement).closest('.bloque')) return;
    const caja = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const minuto = Math.min(
      23 * 60,
      Math.max(0, Math.floor((((ev.clientY - caja.top) / ALTO_HORA) * 60) / 30) * 30),
    );
    const inicio = `${d} ${horaTexto(minuto)}`;
    this.nuevo({
      inicio,
      fin: `${d} ${horaTexto(Math.min(minuto + 60, 23 * 60 + 59))}`,
      todoElDia: false,
    });
  }

  protected async guardado(id: number): Promise<void> {
    this.formulario.set(null);
    await this.cargar();
    const e = this.datos()?.eventos.find((x) => x.id === id);
    this.abierto.set({ id, titulo: e ? (e.ref ? `${e.ref} · ${e.titulo}` : e.titulo) : 'Evento' });
  }

  // ── Arrastrar en el mes y en la franja de todo el día (arrastrar y soltar del navegador) ──

  protected tomar(ev: DragEvent, e: EventoAgenda): void {
    if (!e.editable) {
      ev.preventDefault();
      return;
    }
    this.arrastrado = e;
    ev.dataTransfer?.setData('text/plain', String(e.id));
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
  }

  protected sobreDia(ev: DragEvent, d: string): void {
    if (!this.arrastrado) return;
    ev.preventDefault();
    if (this.destino() !== d) this.destino.set(d);
  }

  protected soltarEnDia(ev: DragEvent, d: string): void {
    ev.preventDefault();
    const e = this.arrastrado;
    this.arrastrado = null;
    this.destino.set(null);
    if (!e) return;
    const dias = Math.round(
      (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${e.inicio.slice(0, 10)}T00:00:00Z`)) /
        86_400_000,
    );
    if (dias !== 0) void this.guardarFechas(e, dias * 1440, dias * 1440);
  }

  // ── Arrastrar y estirar en la rejilla de horas (semana y día) ────────────────────────────

  protected empezarArrastre(
    ev: PointerEvent,
    u: Ubicado<EventoAgenda>,
    modo: 'mover' | 'fin',
  ): void {
    if (!u.evento.editable || ev.button !== 0 || this.arrastre()) return;
    if (modo === 'fin') ev.stopPropagation();
    ev.preventDefault();
    const columna = (ev.currentTarget as HTMLElement).closest('.columna');
    const dia = this.diasVista().findIndex((d) => tocaDia(u.evento, d));
    const a: Arrastre = {
      evento: u.evento,
      modo,
      x0: ev.clientX,
      y0: ev.clientY,
      ancho: columna?.getBoundingClientRect().width ?? 1,
      dia: Math.max(0, dia),
      duracion: u.hasta - u.desde,
      minutos: 0,
      dias: 0,
      movido: false,
    };
    this.arrastre.set(a);
    const mover = (m: PointerEvent) => this.moverArrastre(m);
    const soltar = () => {
      removeEventListener('pointermove', mover);
      removeEventListener('pointerup', soltar);
      removeEventListener('pointercancel', soltar);
      void this.soltarArrastre();
    };
    addEventListener('pointermove', mover);
    addEventListener('pointerup', soltar);
    addEventListener('pointercancel', soltar);
  }

  private moverArrastre(m: PointerEvent): void {
    const a = this.arrastre();
    if (!a) return;
    const dx = m.clientX - a.x0;
    const dy = m.clientY - a.y0;
    if (!a.movido && Math.abs(dx) + Math.abs(dy) < 5) return;
    let minutos = Math.round(((dy / ALTO_HORA) * 60) / 15) * 15;
    let dias = 0;
    if (a.modo === 'fin') {
      minutos = Math.max(minutos, 15 - a.duracion);
    } else if (this.vista() === 'semana') {
      dias = Math.min(6 - a.dia, Math.max(-a.dia, Math.round(dx / a.ancho)));
    }
    if (a.movido && minutos === a.minutos && dias === a.dias) return;
    this.arrastre.set({ ...a, minutos, dias, movido: true });
  }

  private async soltarArrastre(): Promise<void> {
    const a = this.arrastre();
    if (!a) return;
    if (!a.movido || (a.minutos === 0 && a.dias === 0)) {
      this.arrastre.set(null);
      return;
    }
    this.ignorarClic = true;
    setTimeout(() => (this.ignorarClic = false));
    const delta = a.minutos + a.dias * 1440;
    await (a.modo === 'fin'
      ? this.guardarFechas(a.evento, 0, a.minutos)
      : this.guardarFechas(a.evento, delta, delta));
    this.arrastre.set(null);
  }

  /** Corrimiento visual del bloque que se arrastra: px hacia abajo, de alto o al costado. */
  protected desplazamiento(u: Ubicado<EventoAgenda>, que: 'arriba' | 'alto' | 'lado'): number {
    const a = this.arrastre();
    if (!a || a.evento.id !== u.evento.id || !a.movido) return 0;
    const px = (a.minutos / 60) * ALTO_HORA;
    if (que === 'lado') return a.modo === 'mover' ? a.dias * a.ancho : 0;
    if (que === 'arriba') return a.modo === 'mover' ? px : 0;
    return a.modo === 'fin' ? px : 0;
  }

  protected clicBloque(e: EventoAgenda): void {
    if (this.ignorarClic) return;
    this.abrir(e);
  }

  /** Corre el inicio y el fin (en minutos) y guarda; un evento sin fin conserva su fin vacío. */
  private async guardarFechas(e: EventoAgenda, alInicio: number, alFin: number): Promise<void> {
    const sinFin = e.fin === e.inicio;
    const inicio = sumarMinutos(e.inicio, alInicio);
    const fin = sinFin ? null : sumarMinutos(e.fin, alFin);
    this.error.set(null);
    try {
      await this.api.mover(e.id, inicio, fin);
      await this.cargar();
    } catch (err) {
      this.error.set(mensajeDeError(err));
    }
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    const { desde, hasta } = this.rango();
    try {
      this.datos.set(await this.api.vista(desde, hasta, this.usuario()));
      this.usuario.set(this.datos()?.filtroUsuario ?? this.usuario());
      if (this.listaAutomaticos()) await this.recargarListaAutomaticos();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
      this.desplazarAlInicio();
    }
  }

  protected cambiarVista(v: VistaCalendario): void {
    if (v === this.vista()) return;
    if (v !== 'lista') this.listaAutomaticos.set(null);
    this.vista.set(v);
    void this.cargar();
  }

  protected mover(paso: 1 | -1): void {
    this.irA(moverPeriodo(this.vista(), this.fecha(), paso));
  }

  protected irA(dia: string, vista?: VistaCalendario): void {
    this.listaAutomaticos.set(null);
    this.fecha.set(dia);
    this.mesMini.set(dia);
    if (vista) this.vista.set(vista);
    void this.cargar();
  }

  protected moverMini(paso: 1 | -1): void {
    this.mesMini.set(moverPeriodo('mes', this.mesMini(), paso));
  }

  protected alternar(clave: string): void {
    const s = new Set(this.ocultas());
    if (s.has(clave)) s.delete(clave);
    else s.add(clave);
    this.ocultas.set(s);
  }

  protected manualesDia(d: string): EventoAgenda[] {
    return this.manuales()
      .filter((e) => tocaDia(e, d))
      .sort(
        (a, b) =>
          Number(!esDeDiaCompleto(a)) - Number(!esDeDiaCompleto(b)) ||
          a.inicio.localeCompare(b.inicio),
      );
  }

  protected diaCompleto(d: string): EventoAgenda[] {
    return this.manuales().filter((e) => esDeDiaCompleto(e) && tocaDia(e, d));
  }

  protected conHora(d: string): Ubicado<EventoAgenda>[] {
    return acomodarDia(
      this.manuales().filter((e) => !esDeDiaCompleto(e) && tocaDia(e, d)),
      d,
    );
  }

  protected automaticosDia(d: string): AutomaticosDia[] {
    return this.automaticosPorDia().get(d) ?? [];
  }

  protected async verAutomaticosDe(dia: string, a: AutomaticosDia): Promise<void> {
    this.vista.set('lista');
    this.listaAutomaticos.set({ ...a, dia, eventos: [] });
    await this.cargar();
  }

  private async recargarListaAutomaticos(): Promise<void> {
    const l = this.listaAutomaticos();
    if (!l) return;
    const r = await this.api.automaticos(l.dia, l.dia, this.usuario(), l.categoria);
    this.listaAutomaticos.set({ ...l, eventos: r.eventos });
  }

  protected quitarFiltroLista(): void {
    this.listaAutomaticos.set(null);
  }

  protected abrir(e: EventoAgenda): void {
    this.abierto.set({ id: e.id, titulo: e.ref ? `${e.ref} · ${e.titulo}` : e.titulo });
  }

  protected abrirId(id: number): void {
    const e =
      this.listaAutomaticos()?.eventos.find((x) => x.id === id) ??
      this.datos()?.eventos.find((x) => x.id === id);
    if (e) this.abrir(e);
  }

  protected descripcion(e: EventoAgenda): string {
    const partes = [e.tipo];
    if (!esDeDiaCompleto(e))
      partes.push(`${hora(e.inicio)}${e.fin !== e.inicio ? ' – ' + hora(e.fin) : ''}`);
    if (e.tercero) partes.push(e.tercero.nombre);
    if (e.asignado) partes.push(e.asignado.nombre);
    if (!e.automatico) partes.push(textoEstado(e.estado, e.porcentaje));
    return `${e.titulo}\n${partes.join(' · ')}`;
  }

  protected color(clave: string): string {
    return colorCategoria(clave);
  }

  protected icono(clave: string): string {
    return iconoCategoria(clave);
  }

  protected esFinde(d: string): boolean {
    const dia = new Date(`${d}T12:00:00`).getDay();
    return dia === 0 || dia === 6;
  }

  protected nombreDia(d: string): string {
    return NOMBRES_DIAS[(new Date(`${d}T12:00:00`).getDay() + 6) % 7] ?? '';
  }

  /** ← y → cambian de período (fuera de campos y de la grilla). */
  protected teclado(e: KeyboardEvent): void {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const t = e.target as HTMLElement | null;
    if (
      t?.closest(
        'input, textarea, select, [contenteditable], .e-grid, erp-panel-lateral, mat-select',
      )
    ) {
      return;
    }
    e.preventDefault();
    this.mover(e.key === 'ArrowLeft' ? -1 : 1);
  }

  /** En semana y día, abre la rejilla en las 7:00 (o una hora antes del primer evento). */
  private desplazarAlInicio(): void {
    if (this.vista() !== 'semana' && this.vista() !== 'dia') return;
    setTimeout(() => {
      const caja = this.horas()?.nativeElement;
      if (!caja) return;
      const primeros = this.diasVista()
        .flatMap((d) => this.conHora(d))
        .map((u) => u.desde);
      const minuto = Math.min(7 * 60, ...primeros.map((m) => Math.max(0, m - 60)));
      caja.scrollTop = (minuto / 60) * ALTO_HORA;
    });
  }
}

interface Arrastre {
  evento: EventoAgenda;
  modo: 'mover' | 'fin';
  x0: number;
  y0: number;
  /** Ancho de una columna de día, en px. */
  ancho: number;
  /** Columna del día donde empieza (0 = lunes en la semana). */
  dia: number;
  /** Minutos que dura (como se pinta). */
  duracion: number;
  minutos: number;
  dias: number;
  movido: boolean;
}

function horaTexto(minuto: number): string {
  return `${String(Math.floor(minuto / 60)).padStart(2, '0')}:${String(minuto % 60).padStart(2, '0')}`;
}

function minutosAhora(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}
