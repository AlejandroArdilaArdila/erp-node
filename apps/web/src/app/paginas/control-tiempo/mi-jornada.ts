import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type EstadoMiJornada, type LineaJornada, MiJornadaApi } from './tiempo-api';

/** Ícono de Material para el ícono de Font Awesome del tipo de marcación. */
function iconoDe(fa: string): string {
  if (fa.includes('sign-in')) return 'login';
  if (fa.includes('sign-out')) return 'logout';
  if (fa.includes('utensils')) return 'restaurant';
  if (fa.includes('undo')) return 'undo';
  if (fa.includes('mug')) return 'free_breakfast';
  if (fa.includes('coffee')) return 'coffee';
  return 'schedule';
}

/** 'Xh YYm' de unos minutos. */
function horasMinutos(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/**
 * Control de tiempo · Mi jornada (reemplaza custom/integrostime/index.php): la siguiente
 * marcación del día con su botón, la línea de tiempo de hoy (hora esperada, hora marcada y
 * alerta), el turno del rotativo y las horas de hoy, la semana y el mes. "¿Emergencia?" en un
 * evento pendiente deja la próxima lectura de ese evento sin restricciones.
 */
@Component({
  selector: 'erp-mi-jornada',
  imports: [
    Atajo,
    DecimalPipe,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>fingerprint</mat-icon> Mi jornada</h1>
      @if (estado(); as e) {
        <span class="fecha">{{ fechaTexto(e.fecha) }}</span>
        <div class="tarjetas" aria-label="Resumen de horas">
          <div class="tarjeta">
            <span>Hoy</span><strong>{{ e.hoy.horasNetas | number: '1.2-2' }} h</strong>
          </div>
          <div class="tarjeta">
            <span>Semana {{ e.semana.numero }}</span>
            <strong>
              {{ e.semana.horasNetas | number: '1.2-2' }}
              @if (e.semana.horasEsperadas > 0) {
                / {{ e.semana.horasEsperadas | number: '1.0-2' }} h ({{ e.semana.porcentaje }} %)
              } @else {
                h
              }
            </strong>
          </div>
          <div class="tarjeta" [class.alerta]="e.mes.alerta">
            <span>Mes · {{ e.mes.dias }} {{ e.mes.dias === 1 ? 'día' : 'días' }}</span>
            <strong>
              {{ e.mes.horasNetas | number: '1.1-1' }}
              @if (e.mes.horasEsperadas > 0) {
                / {{ e.mes.horasEsperadas | number: '1.1-1' }}
              }
              h
            </strong>
          </div>
        </div>
      }
      <button mat-stroked-button erpAtajo="R" (click)="cargar()" [disabled]="cargando()">
        <mat-icon>refresh</mat-icon> Actualizar
      </button>
    </header>

    @if (error(); as err) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ err }}</div>
    }

    @if (estado(); as e) {
      <section class="accion" aria-label="Siguiente marcación">
        @if (e.marcaPorLector) {
          <p class="nota">
            <mat-icon>sensor_door</mat-icon>
            Tu marcación se registra por el lector de asistencia, no en la web. Si necesitas
            marcar un evento fuera de la secuencia, usa "¿Emergencia?" en la línea de tiempo.
          </p>
        } @else if (!e.puedeEscribir) {
          <p class="nota">
            <mat-icon>lock</mat-icon> No tienes permiso para registrar marcaciones.
          </p>
        } @else if (e.jornadaCompleta) {
          <p class="nota"><mat-icon>task_alt</mat-icon> La jornada de hoy está completa.</p>
        } @else if (e.siguiente; as s) {
          @if (e.reservada) {
            <p class="nota">
              <mat-icon>bolt</mat-icon>
              Excepción activa: tu próxima marcación de "{{ e.reservada.descripcion }}" se
              registra sin restricciones.
            </p>
          }
          @if (e.turnoPlanificado; as tp) {
            <p class="turno">
              <span class="muestra" [style.background]="tp.color || '#999'"></span>
              Turno de hoy: <strong>{{ tp.codigo }}</strong> — {{ tp.descripcion }}
              @if (tp.rango) {
                ({{ tp.rango }})
              }
            </p>
          }
          <div class="campos">
            @if (e.conceptosElegibles.length > 0) {
              <mat-form-field class="campo-turno">
                <mat-label>Turno que vas a cumplir hoy</mat-label>
                <mat-select erpAtajo="T" [(ngModel)]="turno">
                  @for (c of e.conceptosElegibles; track c.id) {
                    <mat-option [value]="c.id">{{ c.etiqueta }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field class="campo-texto">
                <mat-label>Comentario del turno (opcional)</mat-label>
                <input matInput erpAtajo="C" [(ngModel)]="comentarioTurno" maxlength="2000" />
              </mat-form-field>
            }
            <mat-form-field class="campo-texto">
              <mat-label>Observaciones (opcional)</mat-label>
              <input
                matInput
                erpAtajo="O"
                [(ngModel)]="observaciones"
                maxlength="2000"
                (keydown.enter)="marcar(s.id)"
              />
            </mat-form-field>
          </div>
          <button
            mat-flat-button
            class="marcar"
            erpAtajo="M"
            [style.background]="s.color"
            [disabled]="marcando()"
            (click)="marcar(s.id)"
          >
            <mat-icon>{{ icono(s.icono) }}</mat-icon> Marcar {{ s.descripcion }}
          </button>
        }
      </section>

      <section class="linea" aria-label="Registro de hoy">
        <h2>Registro de hoy</h2>
        <ol>
          @for (l of e.linea; track l.tipo) {
            <li [class.hecho]="l.hecho" [class.reservado]="l.reservado">
              <span class="circulo" [style.background]="l.hecho ? l.color : 'transparent'" [style.border-color]="l.color">
                <mat-icon [style.color]="l.hecho ? '#fff' : l.color">{{ icono(l.icono) }}</mat-icon>
              </span>
              <div class="detalle">
                <div class="fila">
                  <strong>{{ l.descripcion }}</strong>
                  @if (l.horaEsperada) {
                    <span class="esperada">Pactada {{ l.horaEsperada }}</span>
                  }
                </div>
                @if (l.hecho) {
                  <div class="fila">
                    <span class="hora">{{ l.hora }}</span>
                    @if (l.motivoAlerta) {
                      <span class="motivo" [class.con-alerta]="l.alerta">
                        <mat-icon>{{ l.alerta ? 'warning' : 'check_circle' }}</mat-icon>
                        {{ l.motivoAlerta }}
                      </span>
                    }
                  </div>
                  @if (l.observaciones) {
                    <div class="observaciones">{{ l.observaciones }}</div>
                  }
                } @else if (l.reservado) {
                  <div class="fila pendiente">
                    <mat-icon>bolt</mat-icon> Esperando la lectura (sin restricciones)
                    @if (l.motivoReserva) {
                      · {{ l.motivoReserva }}
                    }
                  </div>
                } @else {
                  <div class="fila pendiente">Pendiente</div>
                }
              </div>
              @if (l.excepcion) {
                <button
                  mat-stroked-button
                  class="emergencia"
                  matTooltip="Marcar este evento fuera de la secuencia normal"
                  (click)="abrirExcepcion(l)"
                >
                  <mat-icon>bolt</mat-icon> ¿Emergencia?
                </button>
              }
            </li>
          }
        </ol>
        <p class="horas-hoy">
          Hoy: {{ brutas(e.hoy.minutosBrutos) }} en la empresa · almuerzo
          {{ brutas(e.hoy.minutosAlmuerzo) }} · <strong>{{ e.hoy.horasNetas | number: '1.2-2' }} h netas</strong>
        </p>
        <p class="nota pie">
          <mat-icon>info</mat-icon>
          Las horas extra, justificar salidas tardías y la programación de tus turnos siguen en el
          ERP actual (Control de tiempo → Mi jornada).
        </p>
      </section>
    }

    @if (excepcion(); as x) {
      <erp-panel-lateral
        [titulo]="'¿Emergencia? · ' + x.descripcion"
        subtitulo="Mi jornada"
        (cerrar)="excepcion.set(null)"
      >
        <form class="panel" (ngSubmit)="guardarExcepcion(x)" (keydown.control.s)="atajoGuardar($event, x)">
          <p>
            La próxima lectura de <strong>{{ x.descripcion }}</strong> (del lector o desde esta
            página) se registrará sin validar la secuencia ni el horario. Escribe el motivo.
          </p>
          <mat-form-field>
            <mat-label>Motivo</mat-label>
            <textarea
              matInput
              erpAtajo="D"
              name="motivo"
              rows="4"
              maxlength="255"
              required
              [(ngModel)]="motivo"
            ></textarea>
            <mat-hint align="end">{{ motivo.length }} / 255</mat-hint>
          </mat-form-field>
          <div class="botones">
            <button mat-button type="button" (click)="excepcion.set(null)">Cancelar</button>
            <button
              mat-flat-button
              type="submit"
              erpAtajo="G"
              [disabled]="guardando() || motivo.trim() === ''"
            >
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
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
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .fecha {
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 7rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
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
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .accion {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .nota,
    .turno {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
    }
    .muestra {
      display: inline-block;
      width: 0.9rem;
      height: 0.9rem;
      border-radius: 50%;
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .campo-turno {
      flex: 1 1 18rem;
    }
    .campo-texto {
      flex: 2 1 20rem;
    }
    .marcar {
      align-self: flex-start;
      color: #fff;
      font-size: 1.05rem;
      padding: 0 1.5rem;
      height: 3rem;
    }
    .linea h2 {
      margin: 0 0 0.5rem;
      font-size: 1.1rem;
    }
    ol {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    li {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    li.reservado {
      border-color: var(--mat-sys-tertiary);
    }
    .circulo {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 2.5rem;
      height: 2.5rem;
      flex: none;
      border: 2px solid;
      border-radius: 50%;
    }
    .detalle {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      min-width: 0;
    }
    .fila {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .esperada,
    .pendiente,
    .observaciones {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .hora {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .motivo {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      font-size: 0.85rem;
      color: var(--mat-sys-primary);
    }
    .motivo.con-alerta {
      color: var(--mat-sys-error);
    }
    .motivo mat-icon,
    .pendiente mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .horas-hoy {
      margin: 0.5rem 0 0;
      font-size: 0.9rem;
    }
    .pie {
      margin-top: 0.75rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .pie mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 1rem;
    }
    .panel mat-form-field {
      width: 100%;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class MiJornada {
  private readonly api = inject(MiJornadaApi);
  private readonly aviso = inject(MatSnackBar);

  protected readonly estado = signal<EstadoMiJornada | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly cargando = signal(false);
  protected readonly marcando = signal(false);
  protected readonly guardando = signal(false);
  protected readonly excepcion = signal<LineaJornada | null>(null);

  protected observaciones = '';
  protected turno: number | null = null;
  protected comentarioTurno = '';
  protected motivo = '';

  protected readonly icono = iconoDe;
  protected readonly brutas = horasMinutos;

  constructor() {
    void this.cargar();
  }

  protected fechaTexto(fecha: string): string {
    const [a, m, d] = fecha.split('-');
    return `${d}/${m}/${a}`;
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      this.estado.set(await this.api.estado());
      this.error.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async marcar(tipo: number): Promise<void> {
    if (this.marcando()) return;
    this.marcando.set(true);
    try {
      const r = await this.api.marcar({
        tipo,
        observaciones: this.observaciones,
        turno: this.turno ?? 0,
        comentarioTurno: this.comentarioTurno,
      });
      this.observaciones = '';
      this.comentarioTurno = '';
      this.turno = null;
      const extra = r.mensaje ? ` ${r.mensaje}` : '';
      this.aviso.open(`Marcación registrada: ${r.descripcion}.${extra}`, 'Cerrar', {
        duration: 6000,
      });
      await this.cargar();
    } catch (e) {
      this.aviso.open(`No se pudo registrar: ${mensajeDeError(e)}`, 'Cerrar', { duration: 8000 });
      await this.cargar();
    } finally {
      this.marcando.set(false);
    }
  }

  protected abrirExcepcion(l: LineaJornada): void {
    this.motivo = '';
    this.excepcion.set(l);
  }

  protected atajoGuardar(evento: Event, l: LineaJornada): void {
    evento.preventDefault();
    void this.guardarExcepcion(l);
  }

  async guardarExcepcion(l: LineaJornada): Promise<void> {
    if (this.guardando() || this.motivo.trim() === '') return;
    this.guardando.set(true);
    try {
      const r = await this.api.excepcion(l.tipo, this.motivo.trim());
      this.excepcion.set(null);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 6000 });
      await this.cargar();
    } catch (e) {
      this.aviso.open(`No se pudo habilitar: ${mensajeDeError(e)}`, 'Cerrar', { duration: 8000 });
    } finally {
      this.guardando.set(false);
    }
  }
}
