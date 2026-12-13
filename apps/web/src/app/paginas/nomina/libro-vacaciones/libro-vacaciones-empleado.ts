import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import {
  AccionSolicitud,
  type BotonSolicitud,
  botonesSolicitud,
  type ModoSolicitud,
} from './accion-solicitud';
import {
  type CalculoLibro,
  type ContextoLibro,
  fechaCorta,
  LibroVacacionesApi,
  type SolicitudVacaciones,
} from './libro-vacaciones-api';

const hoy = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Libro de vacaciones de un empleado (libro_vacaciones.js «mias» y vacaciones_perfil.js): saldo,
 * pedir fechas con el cálculo en vivo del último día y el regreso (el mismo de Crear vacaciones),
 * sus solicitudes con las acciones de cada estado y el historial. `idUsuario` 0 es el propio
 * usuario (Mis vacaciones); con `puedeAprobar` también se aprueba, sugiere y rechaza aquí.
 */
@Component({
  selector: 'erp-libro-vacaciones-empleado',
  imports: [
    AccionSolicitud,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (contexto(); as c) {
      @if (!c.empleado) {
        <p class="vacio">
          <mat-icon>info</mat-icon>
          {{
            propio()
              ? 'Su usuario no está activo en nómina o no tiene fecha de ingreso: pídale a recursos humanos que lo configure.'
              : 'El empleado no está activo en nómina o no tiene fecha de ingreso.'
          }}
        </p>
      } @else {
        <div class="tarjetas">
          @if (c.saldo; as s) {
            <section class="tarjeta" [class.negativo]="s.disponibles < 0">
              <strong>{{ s.disponibles }}</strong><span>días disponibles</span>
            </section>
            <section class="tarjeta"><strong>{{ s.causados }}</strong><span>causados</span></section>
            <section class="tarjeta"><strong>{{ s.tomados }}</strong><span>tomados</span></section>
            <section class="tarjeta">
              <strong>{{ s.comprometidos }}</strong><span>en solicitudes abiertas</span>
            </section>
          }
          <section class="tarjeta dato">
            <strong>{{ c.empleado.centro_costo || '—' }}</strong>
            <span>ingresó el {{ fecha(c.empleado.fecha_ingreso) }}</span>
          </section>
        </div>

        <section class="bloque">
          <h3>Pedir vacaciones</h3>
          <div class="pedido">
            <mat-form-field>
              <mat-label>Inicio</mat-label>
              <input
                matInput
                type="date"
                name="inicio"
                [min]="puedeAprobar() ? null : minimo"
                [(ngModel)]="inicio"
                (ngModelChange)="calcular()"
              />
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>Días hábiles</mat-label>
              <input
                matInput
                type="number"
                min="1"
                max="120"
                name="dias"
                [(ngModel)]="dias"
                (ngModelChange)="calcular()"
              />
            </mat-form-field>
            <mat-form-field class="largo">
              <mat-label>Comentario (opcional)</mat-label>
              <input matInput name="comentario" [(ngModel)]="comentario" />
            </mat-form-field>
            <button
              mat-flat-button
              type="button"
              [disabled]="ocupado() || !calculo() || !(dias > 0)"
              (click)="crear()"
            >
              <mat-icon>send</mat-icon> Enviar solicitud
            </button>
          </div>
          @if (calculo(); as k) {
            <p class="ayuda">
              Último día: <strong>{{ fecha(k.fin) }}</strong> · regresa el
              <strong>{{ fecha(k.regreso) }}</strong>. El último día sale de la jornada, los
              festivos, los turnos y las licencias, igual que al registrar las vacaciones.
            </p>
            @for (a of k.avisos; track $index) {
              <p class="aviso" role="status"><mat-icon>warning</mat-icon> {{ a }}</p>
            }
          }
          @if (errorPedido(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
        </section>

        <section class="bloque">
          <h3>Solicitudes</h3>
          @if (c.solicitudes.length === 0) {
            <p class="vacio">Todavía no hay solicitudes.</p>
          } @else {
            <div class="tabla">
              <table>
                <thead>
                  <tr>
                    <th>Solicitud</th>
                    <th>Fechas</th>
                    <th class="num">Días</th>
                    <th>Estado</th>
                    <th>Respuesta</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (s of c.solicitudes; track s.id) {
                    <tr>
                      <td>
                        {{ s.ref }}
                        @if (s.por_otro) {
                          <span class="detalle">registró {{ s.creador }}</span>
                        }
                      </td>
                      <td>
                        {{ fecha(s.fecha_inicio) }} – {{ fecha(s.fecha_fin) }}
                        @if (s.estado === 'sugerida' && s.sugerida_inicio) {
                          <span class="detalle sugerida">
                            Sugerida: {{ fecha(s.sugerida_inicio) }} – {{ fecha(s.sugerida_fin) }}
                            ({{ s.sugerida_dias }} días)
                          </span>
                        }
                      </td>
                      <td class="num">{{ s.dias }}</td>
                      <td>
                        <span class="estado" [class]="'estado ' + s.estado">{{ s.estado_label }}</span>
                      </td>
                      <td>
                        @if (s.aprobador) {
                          {{ s.aprobador }}
                        }
                        @if (s.comentario_aprobador) {
                          <span class="detalle">«{{ s.comentario_aprobador }}»</span>
                        }
                      </td>
                      <td class="botones">
                        @for (b of botones(s); track b.modo) {
                          <button
                            mat-icon-button
                            type="button"
                            [matTooltip]="b.texto"
                            [attr.aria-label]="b.texto + ' ' + s.ref"
                            (click)="abrir(s, b)"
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
        </section>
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
          [puedeAprobar]="puedeAprobar()"
          (hecho)="hecho($event)"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      min-width: 8rem;
      padding: 0.5rem 0.75rem;
      border-radius: 8px;
      background: var(--mat-sys-surface-container);
    }
    .tarjeta strong {
      font-size: 1.35rem;
    }
    .tarjeta.dato strong {
      font-size: 1rem;
    }
    .tarjeta span,
    .detalle,
    .ayuda,
    .vacio {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .tarjeta.negativo strong {
      color: var(--mat-sys-error);
    }
    .bloque h3 {
      margin: 0 0 0.5rem;
      font-size: 1rem;
    }
    .pedido {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 0.75rem;
    }
    .corto {
      width: 8rem;
    }
    .largo {
      flex: 1;
      min-width: 12rem;
    }
    .ayuda,
    .aviso,
    .error,
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      margin: 0.25rem 0;
    }
    .aviso {
      color: var(--mat-sys-tertiary);
    }
    .error {
      color: var(--mat-sys-error);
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
    .detalle {
      display: block;
    }
    .detalle.sugerida {
      color: var(--mat-sys-tertiary);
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
    .estado.pendiente {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .estado.sugerida {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .estado.aprobada,
    .estado.liquidada {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .estado.rechazada {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class LibroVacacionesEmpleado {
  private readonly api = inject(LibroVacacionesApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);

  /** 0: el propio usuario. */
  readonly idUsuario = input(0);
  readonly puedeAprobar = input(false);

  protected readonly fecha = fechaCorta;
  protected readonly minimo = hoy();
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPedido = signal<string | null>(null);
  protected readonly contexto = signal<ContextoLibro | null>(null);
  protected readonly calculo = signal<CalculoLibro | null>(null);
  protected readonly abierta = signal<{
    solicitud: SolicitudVacaciones;
    boton: BotonSolicitud;
  } | null>(null);
  protected inicio = hoy();
  protected dias = 15;
  protected comentario = '';
  private turno = 0;

  protected readonly propio = computed(() => {
    const id = this.idUsuario();
    return id === 0 || id === this.sesion.usuario()?.id;
  });

  constructor() {
    effect(() => {
      this.idUsuario();
      untracked(() => void this.cargar());
    });
  }

  protected botones(s: SolicitudVacaciones): BotonSolicitud[] {
    return botonesSolicitud(s, this.propio(), this.puedeAprobar());
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const c = await this.api.contexto(this.idUsuario());
      this.contexto.set(c);
      if (c.empleado) await this.calcular();
    } catch (e) {
      this.contexto.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** Último día, regreso y avisos de las fechas digitadas (el último pedido gana). */
  protected async calcular(): Promise<void> {
    const turno = ++this.turno;
    this.calculo.set(null);
    this.errorPedido.set(null);
    if (!this.inicio || !(this.dias > 0)) return;
    try {
      const c = await this.api.calcular({
        fk_user: this.idUsuario(),
        inicio: this.inicio,
        dias: Number(this.dias),
      });
      if (turno === this.turno) this.calculo.set(c);
    } catch (e) {
      if (turno === this.turno) this.errorPedido.set(mensajeDeError(e));
    }
  }

  protected async crear(): Promise<void> {
    this.ocupado.set(true);
    this.errorPedido.set(null);
    try {
      const r = await this.api.crear({
        fk_user: this.idUsuario(),
        inicio: this.inicio,
        dias: Number(this.dias),
        comentario: this.comentario.trim(),
      });
      this.avisar('Solicitud enviada.', r.avisos);
      this.comentario = '';
      await this.cargar();
    } catch (e) {
      this.errorPedido.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected abrir(solicitud: SolicitudVacaciones, boton: BotonSolicitud): void {
    this.abierta.set({ solicitud, boton });
  }

  protected async hecho(avisos: string[]): Promise<void> {
    const modo: ModoSolicitud | undefined = this.abierta()?.boton.modo;
    this.abierta.set(null);
    this.avisar(modo === 'cancelar' ? 'Solicitud cancelada.' : 'Listo.', avisos);
    await this.cargar();
  }

  private avisar(texto: string, avisos: string[]): void {
    this.snack.open([texto, ...avisos].join(' '), 'Cerrar', {
      duration: avisos.length ? 10000 : 4000,
    });
  }
}
