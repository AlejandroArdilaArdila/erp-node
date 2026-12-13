import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { AccionSolicitud, type BotonSolicitud, botonesSolicitud } from './accion-solicitud';
import {
  type EmpleadoLibro,
  type EventoCalendario,
  fechaCorta,
  fechasVigentes,
  LibroVacacionesApi,
  type SolicitudVacaciones,
} from './libro-vacaciones-api';
import { LibroVacacionesEmpleado } from './libro-vacaciones-empleado';

type Vista = 'bandeja' | 'calendario' | 'historial' | 'registrar';

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const DIAS_SEMANA = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
/** Si un día tiene varios eventos, se pinta el más firme. */
const PRIORIDAD: Record<string, number> = { registrada: 4, aprobada: 3, sugerida: 2, pendiente: 1 };
const LEYENDA = [
  { tipo: 'pendiente', texto: 'Pendiente' },
  { tipo: 'sugerida', texto: 'Fecha sugerida' },
  { tipo: 'aprobada', texto: 'Aprobada' },
  { tipo: 'registrada', texto: 'Registradas' },
];

const dosCifras = (n: number) => String(n).padStart(2, '0');

interface FilaCalendario {
  empleado: EmpleadoLibro;
  dias: Array<EventoCalendario | null>;
}

/**
 * Libro de vacaciones de RR. HH. (libro_vacaciones.php, permiso nomina.vacaciones.aprobar):
 * bandeja de aprobación con los cruces del centro de costo, calendario del equipo por mes y centro
 * de costo, historial de las cerradas y registrar a nombre de un empleado. El nombre abre su perfil
 * de nómina en la pestaña Vacaciones (ERP clásico ccb7658). Aprobar no crea la vacación: queda
 * precargada en Vacaciones › Programar.
 */
@Component({
  selector: 'erp-libro-vacaciones-nomina',
  imports: [
    AccionSolicitud,
    FormsModule,
    LibroVacacionesEmpleado,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <mat-button-toggle-group
        hideSingleSelectionIndicator
        [value]="vista()"
        (change)="vista.set($event.value)"
        aria-label="Vista del libro de vacaciones"
      >
        <mat-button-toggle value="bandeja">
          Por aprobar
          @if (porRevisar(); as n) {
            ({{ n }})
          }
        </mat-button-toggle>
        <mat-button-toggle value="calendario">Calendario del equipo</mat-button-toggle>
        <mat-button-toggle value="historial">Historial</mat-button-toggle>
        <mat-button-toggle value="registrar">Registrar por un empleado</mat-button-toggle>
      </mat-button-toggle-group>
      @if (vista() === 'bandeja' || vista() === 'historial') {
        <button mat-stroked-button type="button" [disabled]="cargando()" (click)="cargarBandeja()">
          <mat-icon>refresh</mat-icon> Recargar
        </button>
      }
    </div>
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @switch (vista()) {
      @case ('bandeja') {
        <div class="contadores">
          <span class="estado pendiente">Pendientes: {{ conteo()['pendiente'] ?? 0 }}</span>
          <span class="estado sugerida">Con fecha sugerida: {{ conteo()['sugerida'] ?? 0 }}</span>
          <span class="estado aprobada">
            Aprobadas sin registrar: {{ conteo()['por_liquidar'] ?? 0 }}
          </span>
        </div>
        <p class="ayuda">
          Lo aprobado no crea la vacación: queda precargado en Vacaciones › Programar, donde se
          registra y la solicitud pasa a liquidada.
        </p>
      }
    }
    @if (vista() === 'bandeja' || vista() === 'historial') {
      @let cruces = vista() === 'bandeja';
      @let lista = filas();
      @if (lista.length === 0) {
        @if (!cargando()) {
          <p class="vacio">{{ cruces ? 'No hay solicitudes por revisar.' : 'Sin solicitudes cerradas.' }}</p>
        }
      } @else {
        <div class="tabla">
          <table>
            <thead>
              <tr>
                <th>Solicitud</th>
                <th>Empleado</th>
                <th>Centro de costo</th>
                <th>Fechas</th>
                <th class="num">Días</th>
                <th>Estado</th>
                <th>Comentarios</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (s of lista; track s.id) {
                @let v = vigentes(s);
                <tr>
                  <td>{{ s.ref }}</td>
                  <td>
                    <a [href]="enlacePerfil(s.fk_user)" target="_blank" rel="noopener">{{ s.empleado }}</a>
                    @if (s.por_otro) {
                      <span class="detalle">registró {{ s.creador }}</span>
                    }
                  </td>
                  <td>{{ s.centro_costo || '—' }}</td>
                  <td>
                    {{ fecha(v.inicio) }} – {{ fecha(v.fin) }}
                    @if (s.estado === 'sugerida') {
                      <span class="detalle">pidió {{ fecha(s.fecha_inicio) }} ({{ s.dias }} días)</span>
                    }
                    @if (cruces && s.cruces?.length) {
                      <span class="detalle cruce">
                        <mat-icon inline>group</mat-icon>
                        También salen:
                        @for (c of s.cruces; track $index) {
                          {{ c.nombre }} ({{ c.estado }}, {{ fecha(c.inicio) }} – {{ fecha(c.fin) }}){{ $last ? '' : '; ' }}
                        }
                      </span>
                    }
                  </td>
                  <td class="num">{{ v.dias }}</td>
                  <td><span [class]="'estado ' + s.estado">{{ s.estado_label }}</span></td>
                  <td>
                    @if (s.comentario) {
                      <span class="detalle">«{{ s.comentario }}»</span>
                    }
                    @if (s.comentario_aprobador) {
                      <span class="detalle">{{ s.aprobador }}: «{{ s.comentario_aprobador }}»</span>
                    }
                  </td>
                  <td class="botones">
                    @for (b of botones(s); track b.modo) {
                      <button
                        mat-icon-button
                        type="button"
                        [matTooltip]="b.texto"
                        [attr.aria-label]="b.texto + ' ' + s.ref"
                        (click)="abierta.set({ solicitud: s, boton: b })"
                      >
                        <mat-icon>{{ b.icono }}</mat-icon>
                      </button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    }
    @switch (vista()) {
      @case ('calendario') {
        <div class="filtros">
          <button mat-icon-button type="button" aria-label="Mes anterior" (click)="mover(-1)">
            <mat-icon>chevron_left</mat-icon>
          </button>
          <strong class="mes">{{ tituloMes() }}</strong>
          <button mat-icon-button type="button" aria-label="Mes siguiente" (click)="mover(1)">
            <mat-icon>chevron_right</mat-icon>
          </button>
          <mat-form-field class="centro">
            <mat-label>Centro de costo</mat-label>
            <mat-select [ngModel]="centro()" (ngModelChange)="centro.set($event)" name="centro">
              <mat-option [value]="0">Todos (solo quienes salen en el mes)</mat-option>
              @for (c of centros(); track c.id) {
                <mat-option [value]="c.id">{{ c.titulo }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <div class="leyenda">
            @for (l of leyenda; track l.tipo) {
              <span><i [class]="'marca ' + l.tipo"></i> {{ l.texto }}</span>
            }
          </div>
        </div>
        @if (calendario().length === 0) {
          <p class="vacio">Nadie sale de vacaciones en este mes.</p>
        } @else {
          <div class="tabla">
            <table class="calendario">
              <thead>
                <tr>
                  <th class="nombre">Empleado</th>
                  @for (d of diasMes(); track d.dia) {
                    <th [class.fin]="d.finSemana">
                      <span class="sem">{{ d.letra }}</span>{{ d.dia }}
                    </th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (f of calendario(); track f.empleado.id) {
                  <tr>
                    <td class="nombre">
                      <a [href]="enlacePerfil(f.empleado.id)" target="_blank" rel="noopener">{{
                        f.empleado.nombre
                      }}</a>
                    </td>
                    @for (e of f.dias; track $index) {
                      <td
                        [class]="e ? 'dia ' + e.tipo : 'dia'"
                        [matTooltip]="e ? e.titulo + ' · ' + fecha(e.inicio) + ' – ' + fecha(e.fin) : ''"
                      ></td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
      @case ('registrar') {
        <mat-form-field class="empleado">
          <mat-label>Empleado</mat-label>
          <mat-select [ngModel]="elegido()" (ngModelChange)="elegido.set($event)" name="empleado">
            @for (e of empleados(); track e.id) {
              <mat-option [value]="e.id">{{ e.nombre }} · {{ e.centro_costo || 'sin centro' }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (elegido(); as id) {
          <erp-libro-vacaciones-empleado [idUsuario]="id" [puedeAprobar]="true" />
        }
      }
    }


    @if (abierta(); as a) {
      <erp-panel-lateral
        [titulo]="a.solicitud.ref + ' · ' + a.solicitud.empleado"
        [subtitulo]="a.boton.texto"
        (cerrar)="abierta.set(null)"
      >
        <erp-accion-solicitud
          [solicitud]="a.solicitud"
          [modo]="a.boton.modo"
          [puedeAprobar]="true"
          (hecho)="hecho($event)"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      overflow: auto;
    }
    .barra,
    .filtros,
    .contadores,
    .leyenda {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
    }
    .mes {
      min-width: 9rem;
      text-align: center;
      text-transform: capitalize;
    }
    .centro,
    .empleado {
      min-width: 18rem;
    }
    .ayuda,
    .vacio,
    .detalle {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
      margin: 0;
    }
    .detalle {
      display: block;
    }
    .detalle.cruce {
      color: var(--mat-sys-tertiary);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      color: var(--mat-sys-error);
      margin: 0;
    }
    .tabla {
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9rem;
    }
    th,
    td {
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: middle;
    }
    .num {
      text-align: right;
    }
    .botones {
      white-space: nowrap;
      text-align: right;
    }
    .estado {
      display: inline-block;
      padding: 0.1rem 0.5rem;
      border-radius: 999px;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-container-high);
    }
    .estado.pendiente,
    .dia.pendiente,
    .marca.pendiente {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .estado.sugerida,
    .dia.sugerida,
    .marca.sugerida {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .estado.aprobada,
    .estado.liquidada,
    .dia.aprobada,
    .marca.aprobada {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .dia.registrada,
    .marca.registrada {
      background: var(--mat-sys-primary);
    }
    .estado.rechazada {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .marca {
      display: inline-block;
      width: 0.9rem;
      height: 0.9rem;
      border-radius: 3px;
      vertical-align: middle;
    }
    .calendario th,
    .calendario td {
      padding: 0.2rem;
      text-align: center;
      min-width: 1.4rem;
    }
    .calendario .nombre {
      text-align: left;
      white-space: nowrap;
      min-width: 12rem;
      position: sticky;
      left: 0;
      background: var(--mat-sys-surface);
    }
    .calendario th.fin {
      color: var(--mat-sys-on-surface-variant);
    }
    .sem {
      display: block;
      font-size: 0.7rem;
      font-weight: normal;
    }
    .dia {
      border-left: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class LibroVacacionesNomina {
  private readonly api = inject(LibroVacacionesApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);

  protected readonly fecha = fechaCorta;
  protected readonly vigentes = fechasVigentes;
  protected readonly leyenda = LEYENDA;
  protected readonly vista = signal<Vista>('bandeja');
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filas = signal<SolicitudVacaciones[]>([]);
  protected readonly conteo = signal<Record<string, number>>({});
  protected readonly empleados = signal<EmpleadoLibro[]>([]);
  protected readonly elegido = signal<number | null>(null);
  protected readonly abierta = signal<{
    solicitud: SolicitudVacaciones;
    boton: BotonSolicitud;
  } | null>(null);

  // Calendario
  private readonly hoy = new Date();
  protected readonly anio = signal(this.hoy.getFullYear());
  protected readonly mes = signal(this.hoy.getMonth());
  protected readonly centro = signal(0);
  private readonly eventos = signal<{ empleados: EmpleadoLibro[]; eventos: EventoCalendario[] }>({
    empleados: [],
    eventos: [],
  });

  protected readonly porRevisar = computed(
    () => (this.conteo()['pendiente'] ?? 0) + (this.conteo()['sugerida'] ?? 0),
  );
  protected readonly tituloMes = computed(() => `${MESES[this.mes()]} ${this.anio()}`);
  protected readonly diasMes = computed(() => {
    const n = new Date(this.anio(), this.mes() + 1, 0).getDate();
    return Array.from({ length: n }, (_, i) => {
      const dow = new Date(this.anio(), this.mes(), i + 1).getDay();
      return { dia: i + 1, letra: DIAS_SEMANA[dow], finSemana: dow === 0 || dow === 6 };
    });
  });
  private readonly rango = computed(() => {
    const ym = `${this.anio()}-${dosCifras(this.mes() + 1)}`;
    return { desde: `${ym}-01`, hasta: `${ym}-${dosCifras(this.diasMes().length)}` };
  });
  protected readonly centros = computed(() => {
    const m = new Map<number, string>();
    for (const e of this.empleados()) {
      if (e.fk_centro_costo) m.set(e.fk_centro_costo, e.centro_costo);
    }
    return [...m].map(([id, titulo]) => ({ id, titulo })).sort((a, b) => a.titulo.localeCompare(b.titulo));
  });
  protected readonly calendario = computed<FilaCalendario[]>(() => {
    const { empleados, eventos } = this.eventos();
    const ym = `${this.anio()}-${dosCifras(this.mes() + 1)}`;
    const dias = this.diasMes().map((d) => `${ym}-${dosCifras(d.dia)}`);
    return empleados.map((empleado) => {
      const propios = eventos.filter((e) => e.fk_user === empleado.id);
      return {
        empleado,
        dias: dias.map((f) =>
          propios
            .filter((e) => e.inicio <= f && e.fin >= f)
            .reduce<EventoCalendario | null>(
              (m, e) => (!m || (PRIORIDAD[e.tipo] ?? 0) > (PRIORIDAD[m.tipo] ?? 0) ? e : m),
              null,
            ),
        ),
      };
    });
  });

  constructor() {
    effect(() => {
      const v = this.vista();
      untracked(() => {
        if (v === 'bandeja' || v === 'historial') void this.cargarBandeja();
        if ((v === 'calendario' || v === 'registrar') && this.empleados().length === 0) {
          void this.cargarEmpleados();
        }
      });
    });
    effect(() => {
      if (this.vista() !== 'calendario') return;
      const { desde, hasta } = this.rango();
      const centro = this.centro();
      untracked(() => void this.cargarCalendario(desde, hasta, centro));
    });
  }

  protected botones(s: SolicitudVacaciones): BotonSolicitud[] {
    return botonesSolicitud(s, s.fk_user === this.sesion.usuario()?.id, true);
  }

  /** Perfil de nómina del empleado en la pestaña Vacaciones (ventana nueva). */
  protected enlacePerfil(id: number): string {
    return `/v/usuarios/${id}?pestana=vacaciones`;
  }

  protected mover(delta: number): void {
    const d = new Date(this.anio(), this.mes() + delta, 1);
    this.anio.set(d.getFullYear());
    this.mes.set(d.getMonth());
  }

  async cargarBandeja(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.bandeja(this.vista() === 'historial');
      this.filas.set(r.filas);
      this.conteo.set(r.conteo);
    } catch (e) {
      this.filas.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private async cargarEmpleados(): Promise<void> {
    try {
      this.empleados.set(await this.api.empleados());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async cargarCalendario(desde: string, hasta: string, centro: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.eventos.set(await this.api.calendario(desde, hasta, centro));
    } catch (e) {
      this.eventos.set({ empleados: [], eventos: [] });
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async hecho(avisos: string[]): Promise<void> {
    this.abierta.set(null);
    this.snack.open(['Listo.', ...avisos].join(' '), 'Cerrar', {
      duration: avisos.length ? 10000 : 4000,
    });
    await this.cargarBandeja();
  }
}
