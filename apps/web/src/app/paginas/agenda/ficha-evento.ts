import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { AgendaApi, type FichaEvento } from './agenda-api';
import { colorCategoria, iconoCategoria, textoEstado } from './colores-agenda';

/** Contenido del panel lateral con la ficha de un evento de la agenda (solo consulta). */
@Component({
  selector: 'erp-ficha-evento',
  imports: [Atajo, MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (ficha(); as f) {
      <section class="banda" [style.--color]="color()">
        <div class="icono">
          <mat-icon>{{ icono() }}</mat-icon>
        </div>
        <div class="titulo">
          <h2>{{ f.titulo }}</h2>
          <div class="chips">
            <span class="chip tipo">{{ f.tipo }}</span>
            @if (!f.automatico) {
              <span class="chip" [class.hecho]="f.estado === 'hecho'">{{ estado() }}</span>
            }
            @if (f.vencido) {
              <span class="chip vencido"><mat-icon>schedule</mat-icon> Vencido</span>
            }
            @if (f.ref) {
              <span class="chip ref">{{ f.ref }}</span>
            }
          </div>
        </div>
      </section>
      @if (f.editable || f.puedeEliminar) {
        <div class="acciones">
          @if (f.editable) {
            <button
              mat-stroked-button
              type="button"
              erpAtajo="M"
              [disabled]="ocupado()"
              (click)="editar.emit(f)"
            >
              <mat-icon>edit</mat-icon> Editar
            </button>
            @if (f.estado !== 'hecho') {
              <button
                mat-flat-button
                type="button"
                erpAtajo="C"
                erpAtajoEtiqueta="Marcar hecho"
                [disabled]="ocupado()"
                (click)="marcar(f, true)"
              >
                <mat-icon>task_alt</mat-icon> Marcar hecho
              </button>
            } @else {
              <button
                mat-stroked-button
                type="button"
                erpAtajo="C"
                erpAtajoEtiqueta="Volver a por hacer"
                [disabled]="ocupado()"
                (click)="marcar(f, false)"
              >
                <mat-icon>undo</mat-icon> Volver a por hacer
              </button>
            }
          }
          @if (f.puedeEliminar) {
            <button
              mat-button
              type="button"
              class="peligro"
              erpAtajo="X"
              erpAtajoEtiqueta="Eliminar"
              [disabled]="ocupado()"
              (click)="eliminar(f)"
            >
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          }
        </div>
      }
      @if (!f.automatico && f.porcentaje >= 0) {
        <div class="progreso" [attr.aria-label]="'Avance ' + f.porcentaje + ' %'">
          <div class="barra" [style.width.%]="f.porcentaje" [style.background]="color()"></div>
        </div>
      }

      <dl class="datos">
        <dt><mat-icon>event</mat-icon> Cuándo</dt>
        <dd>{{ cuando() }}</dd>
        @if (f.lugar) {
          <dt><mat-icon>place</mat-icon> Lugar</dt>
          <dd>{{ f.lugar }}</dd>
        }
        @if (f.tercero; as t) {
          <dt><mat-icon>business</mat-icon> Tercero</dt>
          <dd>
            <a [href]="'/v/terceros/' + t.id" target="_blank">{{ t.nombre }}</a>
          </dd>
        }
        @if (f.contacto; as c) {
          <dt><mat-icon>person</mat-icon> Contacto</dt>
          <dd>{{ c.nombre }}</dd>
        }
        @if (f.elemento; as el) {
          <dt><mat-icon>description</mat-icon> Documento</dt>
          <dd>
            @if (el.ruta) {
              <a mat-stroked-button [href]="el.ruta" target="_blank">
                <mat-icon>open_in_new</mat-icon> {{ el.nombre }}
              </a>
            } @else {
              {{ el.nombre }}
            }
          </dd>
        }
        @if (f.prioridad > 0) {
          <dt><mat-icon>flag</mat-icon> Prioridad</dt>
          <dd>{{ f.prioridad }}</dd>
        }
      </dl>

      @if (f.asignados.length) {
        <h3>Asignado a</h3>
        <ul class="personas">
          @for (p of f.asignados; track p.id) {
            <li>
              <span class="avatar" [style.background]="colorPersona(p.id)">{{
                iniciales(p.nombre)
              }}</span>
              {{ p.nombre }}
            </li>
          }
        </ul>
      }

      @if (f.nota) {
        <h3>Nota</h3>
        <p class="nota">{{ f.nota }}</p>
      }

      @if (f.correo; as m) {
        <h3>Correo</h3>
        <dl class="datos">
          @if (m.asunto) {
            <dt>Asunto</dt>
            <dd>{{ m.asunto }}</dd>
          }
          @if (m.de) {
            <dt>De</dt>
            <dd>{{ m.de }}</dd>
          }
          @if (m.para) {
            <dt>Para</dt>
            <dd>{{ m.para }}</dd>
          }
        </dl>
      }

      <h3>Auditoría</h3>
      <dl class="datos tenue">
        <dt>Creó</dt>
        <dd>{{ f.autor || '—' }}{{ f.creado ? ' · ' + f.creado.slice(0, 16) : '' }}</dd>
        @if (f.modifico || f.modificado) {
          <dt>Modificó</dt>
          <dd>
            {{ f.modifico || '—' }}{{ f.modificado ? ' · ' + f.modificado.slice(0, 16) : '' }}
          </dd>
        }
      </dl>
    } @else if (!error()) {
      <p class="cargando">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .banda {
      display: flex;
      gap: 0.75rem;
      padding: 1rem;
      background: color-mix(in srgb, var(--color) 14%, var(--mat-sys-surface));
      border-left: 6px solid var(--color);
    }
    .icono {
      display: grid;
      place-items: center;
      flex: 0 0 auto;
      width: 2.75rem;
      height: 2.75rem;
      border-radius: 50%;
      background: var(--color);
      color: #fff;
    }
    h2 {
      margin: 0 0 0.4rem;
      font-size: 1.15rem;
      line-height: 1.3;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      padding: 0.1rem 0.5rem;
      font-size: 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
    }
    .chip mat-icon {
      font-size: 0.95rem;
      width: 0.95rem;
      height: 0.95rem;
    }
    .chip.tipo {
      border-color: var(--color);
      color: var(--color);
      font-weight: 600;
    }
    .chip.hecho {
      color: #2e7d32;
      border-color: #2e7d32;
    }
    .chip.vencido {
      color: var(--mat-sys-error);
      border-color: var(--mat-sys-error);
    }
    .chip.ref {
      font-family: monospace;
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      padding: 0.75rem 0 0.25rem;
    }
    .peligro {
      color: var(--mat-sys-error);
      margin-left: auto;
    }
    .progreso {
      height: 4px;
      background: var(--mat-sys-surface-container-high);
    }
    .barra {
      height: 100%;
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.8rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos {
      display: grid;
      grid-template-columns: 8.5rem 1fr;
      gap: 0.55rem 0.75rem;
      margin: 1rem 0 0;
    }
    dt {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    dt mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    dd {
      margin: 0;
      word-break: break-word;
    }
    .tenue dd {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    .personas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .personas li {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .avatar {
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border-radius: 50%;
      color: #fff;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .nota {
      margin: 0;
      white-space: pre-wrap;
      padding: 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border-left: 3px solid var(--mat-sys-outline-variant);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-error);
    }
    .cargando {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class FichaEventoAgenda {
  private readonly api = inject(AgendaApi);

  private readonly dialogo = inject(MatDialog);

  readonly id = input.required<number>();
  readonly editar = output<FichaEvento>();
  /** Cambió (hecho / por hacer): el calendario se recarga. */
  readonly cambiado = output<void>();
  readonly eliminado = output<void>();

  protected readonly ocupado = signal(false);

  protected readonly ficha = signal<FichaEvento | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly color = computed(() => colorCategoria(this.ficha()?.categoria ?? ''));
  protected readonly icono = computed(() => iconoCategoria(this.ficha()?.categoria ?? ''));
  protected readonly estado = computed(() => {
    const f = this.ficha();
    return f ? textoEstado(f.estado, f.porcentaje) : '';
  });
  protected readonly cuando = computed(() => {
    const f = this.ficha();
    if (!f) return '';
    const dia = (t: string) =>
      new Date(`${t.slice(0, 10)}T12:00:00`).toLocaleDateString('es-CO', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    const mismoDia = f.inicio.slice(0, 10) === f.fin.slice(0, 10);
    if (f.todoElDia) {
      return mismoDia ? `${dia(f.inicio)} · todo el día` : `${dia(f.inicio)} → ${dia(f.fin)}`;
    }
    if (mismoDia) {
      const fin = f.fin !== f.inicio ? ` – ${f.fin.slice(11, 16)}` : '';
      return `${dia(f.inicio)} · ${f.inicio.slice(11, 16)}${fin}`;
    }
    return `${dia(f.inicio)} ${f.inicio.slice(11, 16)} → ${dia(f.fin)} ${f.fin.slice(11, 16)}`;
  });

  constructor() {
    effect(() => {
      const id = this.id();
      this.ficha.set(null);
      this.error.set(null);
      this.api.ficha(id).then(
        (f) => this.ficha.set(f),
        (e: unknown) => this.error.set(mensajeDeError(e)),
      );
    });
  }

  protected async marcar(f: FichaEvento, hecho: boolean): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.hecho(f.id, hecho);
      this.ficha.set(await this.api.ficha(f.id));
      this.cambiado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(f: FichaEvento): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el evento',
      mensaje: `Se elimina «${f.titulo}» de la agenda. No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.eliminar(f.id);
      this.eliminado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected iniciales(nombre: string): string {
    return nombre
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('');
  }

  protected colorPersona(id: number): string {
    return `hsl(${(id * 47) % 360} 45% 42%)`;
  }
}
