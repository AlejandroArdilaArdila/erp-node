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
import { FormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  AgendaApi,
  type EntradaEvento,
  type FichaEvento,
  type OpcionesEvento,
  type TerceroAgenda,
} from './agenda-api';
import { sumarDias } from './calendario';

/** Datos con los que abre un evento nuevo (el día o la hora donde se hizo clic). */
export interface PrevioEvento {
  inicio: string;
  fin: string | null;
  todoElDia: boolean;
}

type Estado = 'no_aplica' | 'por_hacer' | 'en_curso' | 'hecho';

/**
 * Crear o modificar un evento de la agenda (comm/action/card.php action=create / edit). El primer
 * asignado es el propietario. Atajos: T tipo, B tercero, U propietario, G (o Ctrl+S) guarda.
 */
@Component({
  selector: 'erp-form-evento',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (opciones(); as o) {
      <div class="tipos" role="radiogroup" aria-label="Tipo de evento">
        @for (t of o.tipos; track t.codigo) {
          <button
            type="button"
            class="tipo"
            role="radio"
            [attr.aria-checked]="tipo() === t.codigo"
            [class.activo]="tipo() === t.codigo"
            (click)="tipo.set(t.codigo)"
          >
            {{ t.nombre }}
          </button>
        }
      </div>

      <mat-form-field class="ancho">
        <mat-label>Título</mat-label>
        <input
          matInput
          required
          maxlength="128"
          [ngModel]="titulo()"
          (ngModelChange)="titulo.set($event)"
          autofocus
        />
      </mat-form-field>

      <mat-checkbox [ngModel]="todoElDia()" (ngModelChange)="todoElDia.set($event)">
        Todo el día
      </mat-checkbox>

      <div class="fechas">
        <mat-form-field>
          <mat-label>Desde</mat-label>
          <input
            matInput
            type="date"
            required
            [ngModel]="diaInicio()"
            (ngModelChange)="cambiarDiaInicio($event)"
          />
        </mat-form-field>
        @if (!todoElDia()) {
          <mat-form-field class="hora">
            <mat-label>Hora</mat-label>
            <input
              matInput
              type="time"
              required
              [ngModel]="horaInicio()"
              (ngModelChange)="cambiarHoraInicio($event)"
            />
          </mat-form-field>
        }
        <mat-icon class="flecha">arrow_forward</mat-icon>
        <mat-form-field>
          <mat-label>Hasta</mat-label>
          <input matInput type="date" [ngModel]="diaFin()" (ngModelChange)="diaFin.set($event)" />
        </mat-form-field>
        @if (!todoElDia()) {
          <mat-form-field class="hora">
            <mat-label>Hora</mat-label>
            <input
              matInput
              type="time"
              [ngModel]="horaFin()"
              (ngModelChange)="horaFin.set($event)"
            />
          </mat-form-field>
        }
      </div>

      <div class="fila">
        <mat-form-field>
          <mat-label>Estado</mat-label>
          <mat-select [ngModel]="estado()" (ngModelChange)="cambiarEstado($event)">
            <mat-option value="no_aplica">Sin seguimiento</mat-option>
            <mat-option value="por_hacer">Por hacer</mat-option>
            <mat-option value="en_curso">En curso</mat-option>
            <mat-option value="hecho">Hecho</mat-option>
          </mat-select>
        </mat-form-field>
        @if (estado() === 'en_curso') {
          <mat-form-field class="avance">
            <mat-label>Avance</mat-label>
            <input
              matInput
              type="number"
              min="1"
              max="99"
              [ngModel]="avance()"
              (ngModelChange)="avance.set(+$event)"
            />
            <span matTextSuffix>%</span>
          </mat-form-field>
        }
        <mat-form-field class="crece">
          <mat-label>Lugar</mat-label>
          <mat-icon matIconPrefix>place</mat-icon>
          <input matInput maxlength="128" [ngModel]="lugar()" (ngModelChange)="lugar.set($event)" />
        </mat-form-field>
      </div>

      <div class="fila">
        <mat-form-field class="crece">
          <mat-label>Tercero</mat-label>
          <mat-icon matIconPrefix>business</mat-icon>
          <input
            matInput
            erpAtajo="B"
            erpAtajoEtiqueta="Buscar el tercero"
            [ngModel]="textoTercero()"
            (ngModelChange)="buscarTercero($event)"
            [matAutocomplete]="autoTercero"
            placeholder="Nombre, alias o NIT"
            autocomplete="off"
          />
          @if (tercero()) {
            <button
              mat-icon-button
              matIconSuffix
              type="button"
              aria-label="Quitar el tercero"
              (click)="quitarTercero()"
            >
              <mat-icon>close</mat-icon>
            </button>
          }
          <mat-autocomplete
            #autoTercero="matAutocomplete"
            [displayWith]="nombreTercero"
            (optionSelected)="elegirTercero($event)"
          >
            @for (t of terceros(); track t.id) {
              <mat-option [value]="t">
                {{ t.nombre }}
                @if (t.documento) {
                  <small class="tenue">· NIT {{ t.documento }}</small>
                }
              </mat-option>
            }
          </mat-autocomplete>
        </mat-form-field>
        <mat-form-field class="crece">
          <mat-label>Contacto</mat-label>
          <mat-select
            [ngModel]="contacto()"
            (ngModelChange)="contacto.set($event)"
            [disabled]="!tercero()"
          >
            <mat-option [value]="null">—</mat-option>
            @for (c of contactos(); track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>

      <div class="fila">
        <mat-form-field class="crece">
          <mat-label>Propietario</mat-label>
          <mat-icon matIconPrefix>person</mat-icon>
          <mat-select
            erpAtajo="U"
            [ngModel]="propietario()"
            (ngModelChange)="propietario.set($event)"
          >
            @for (u of o.usuarios; track u.id) {
              <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="crece">
          <mat-label>También asignado a</mat-label>
          <mat-icon matIconPrefix>group</mat-icon>
          <mat-select multiple [ngModel]="otros()" (ngModelChange)="otros.set($event)">
            @for (u of o.usuarios; track u.id) {
              @if (u.id !== propietario()) {
                <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
              }
            }
          </mat-select>
        </mat-form-field>
      </div>

      <mat-form-field class="ancho">
        <mat-label>Nota</mat-label>
        <textarea
          matInput
          rows="4"
          [ngModel]="nota()"
          (ngModelChange)="nota.set($event)"
        ></textarea>
      </mat-form-field>

      <div class="acciones">
        <button
          mat-flat-button
          type="button"
          erpAtajo="G"
          erpAtajoEtiqueta="Guardar"
          [disabled]="ocupado() || !valido()"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> {{ evento() ? 'Guardar cambios' : 'Crear evento' }}
        </button>
        <button mat-button type="button" (click)="cancelado.emit()">Cancelar</button>
      </div>
    } @else if (!error()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .tipos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin-bottom: 0.75rem;
    }
    .tipo {
      padding: 0.35rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .tipo:hover {
      background: var(--mat-sys-surface-container);
    }
    .tipo.activo {
      border-color: var(--mat-sys-primary);
      background: color-mix(in srgb, var(--mat-sys-primary) 14%, var(--mat-sys-surface));
      color: var(--mat-sys-primary);
      font-weight: 600;
    }
    .ancho {
      width: 100%;
    }
    .fechas,
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 0.75rem;
    }
    .fechas {
      margin-top: 0.5rem;
    }
    .hora {
      width: 8rem;
    }
    .avance {
      width: 7rem;
    }
    .crece {
      flex: 1 1 14rem;
    }
    .flecha {
      color: var(--mat-sys-on-surface-variant);
      margin-bottom: 1.25rem;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin-bottom: 0.5rem;
      color: var(--mat-sys-error);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class FormEvento implements OnInit {
  private readonly api = inject(AgendaApi);
  private readonly sesion = inject(SesionService);

  /** El evento a modificar; sin él, uno nuevo. */
  readonly evento = input<FichaEvento | null>(null);
  readonly previo = input<PrevioEvento | null>(null);
  readonly guardado = output<number>();
  readonly cancelado = output<void>();

  protected readonly opciones = signal<OpcionesEvento | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  protected readonly tipo = signal('AC_RDV');
  protected readonly titulo = signal('');
  protected readonly todoElDia = signal(false);
  protected readonly diaInicio = signal('');
  protected readonly horaInicio = signal('09:00');
  protected readonly diaFin = signal('');
  protected readonly horaFin = signal('10:00');
  protected readonly estado = signal<Estado>('por_hacer');
  protected readonly avance = signal(50);
  protected readonly lugar = signal('');
  protected readonly tercero = signal<TerceroAgenda | null>(null);
  protected readonly textoTercero = signal('');
  protected readonly terceros = signal<TerceroAgenda[]>([]);
  protected readonly contactos = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly contacto = signal<number | null>(null);
  protected readonly propietario = signal<number | null>(null);
  protected readonly otros = signal<number[]>([]);
  protected readonly nota = signal('');

  protected readonly valido = computed(
    () =>
      this.titulo().trim() !== '' &&
      this.diaInicio() !== '' &&
      (this.todoElDia() || this.horaInicio() !== '') &&
      this.propietario() !== null,
  );

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  async ngOnInit(): Promise<void> {
    this.cargarValores();
    try {
      const o = await this.api.opciones();
      this.opciones.set(o);
      if (!o.tipos.some((t) => t.codigo === this.tipo())) this.tipo.set(o.tipos[0]?.codigo ?? '');
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private cargarValores(): void {
    const e = this.evento();
    if (e) {
      this.tipo.set(e.codigoTipo ?? 'AC_OTH');
      this.titulo.set(e.titulo);
      this.todoElDia.set(e.todoElDia);
      this.diaInicio.set(e.inicio.slice(0, 10));
      this.horaInicio.set(e.inicio.slice(11, 16));
      this.diaFin.set(e.sinFin ? '' : e.fin.slice(0, 10));
      this.horaFin.set(e.sinFin ? '' : e.fin.slice(11, 16));
      this.estado.set(e.estado);
      if (e.estado === 'en_curso') this.avance.set(e.porcentaje);
      this.lugar.set(e.lugar ?? '');
      if (e.tercero) {
        this.tercero.set({ id: e.tercero.id, nombre: e.tercero.nombre, documento: null });
        this.textoTercero.set(e.tercero.nombre);
        void this.cargarContactos(e.tercero.id);
      }
      this.contacto.set(e.contacto?.id ?? null);
      const [prop, ...resto] = e.idsAsignados;
      this.propietario.set(prop ?? e.asignado?.id ?? null);
      this.otros.set(resto);
      this.nota.set(e.nota ?? '');
      return;
    }
    const p = this.previo();
    const hoy = new Date();
    const dia =
      p?.inicio.slice(0, 10) ??
      `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    this.todoElDia.set(p?.todoElDia ?? false);
    this.diaInicio.set(dia);
    this.diaFin.set(p?.fin?.slice(0, 10) ?? dia);
    if (p && !p.todoElDia && p.inicio.length > 10) {
      this.horaInicio.set(p.inicio.slice(11, 16));
      this.horaFin.set(p.fin?.slice(11, 16) ?? sumarHora(p.inicio.slice(11, 16)));
    }
    this.propietario.set(this.sesion.usuario()?.id ?? null);
  }

  protected cambiarDiaInicio(d: string): void {
    // Mueve el fin con el inicio para conservar la duración.
    const antes = this.diaInicio();
    this.diaInicio.set(d);
    if (antes && d && this.diaFin()) {
      const dias = Math.round(
        (Date.parse(`${d}T12:00:00`) - Date.parse(`${antes}T12:00:00`)) / 86_400_000,
      );
      this.diaFin.set(sumarDias(this.diaFin(), dias));
    }
  }

  protected cambiarHoraInicio(h: string): void {
    const antes = this.horaInicio();
    this.horaInicio.set(h);
    if (antes && h && this.horaFin() && this.diaFin() === this.diaInicio()) {
      const dif = aMinutos(this.horaFin()) - aMinutos(antes);
      const fin = aMinutos(h) + Math.max(dif, 0);
      if (fin < 24 * 60) this.horaFin.set(deMinutos(fin));
    }
  }

  protected cambiarEstado(e: Estado): void {
    this.estado.set(e);
    if (e === 'en_curso' && (this.avance() <= 0 || this.avance() >= 100)) this.avance.set(50);
  }

  protected buscarTercero(texto: string | TerceroAgenda): void {
    if (typeof texto !== 'string') return;
    this.textoTercero.set(texto);
    if (this.tercero()) {
      this.tercero.set(null);
      this.contactos.set([]);
      this.contacto.set(null);
    }
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirTerceros(texto.trim()), 250);
  }

  private async pedirTerceros(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.terceros.set([]);
      return;
    }
    try {
      const r = await this.api.terceros(texto);
      if (n === this.peticion) this.terceros.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected nombreTercero = (t: TerceroAgenda | string | null): string =>
    typeof t === 'string' ? t : (t?.nombre ?? '');

  protected elegirTercero(e: MatAutocompleteSelectedEvent): void {
    const t = e.option.value as TerceroAgenda;
    this.tercero.set(t);
    this.textoTercero.set(t.nombre);
    this.contacto.set(null);
    void this.cargarContactos(t.id);
  }

  protected quitarTercero(): void {
    this.tercero.set(null);
    this.textoTercero.set('');
    this.contactos.set([]);
    this.contacto.set(null);
  }

  private async cargarContactos(id: number): Promise<void> {
    try {
      this.contactos.set(await this.api.contactos(id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async guardar(ev?: Event): Promise<void> {
    ev?.preventDefault();
    if (this.ocupado() || !this.valido()) return;
    const porcentaje = { no_aplica: -1, por_hacer: 0, en_curso: this.avance(), hecho: 100 }[
      this.estado()
    ];
    const prop = this.propietario() ?? 0;
    const todo = this.todoElDia();
    const entrada: EntradaEvento = {
      tipo: this.tipo(),
      titulo: this.titulo().trim(),
      todoElDia: todo,
      inicio: todo ? this.diaInicio() : `${this.diaInicio()} ${this.horaInicio()}`,
      fin: todo
        ? this.diaFin() || null
        : this.diaFin() && this.horaFin()
          ? `${this.diaFin()} ${this.horaFin()}`
          : null,
      porcentaje,
      prioridad: 0,
      lugar: this.lugar().trim(),
      idTercero: this.tercero()?.id ?? null,
      idContacto: this.tercero() ? this.contacto() : null,
      asignados: [prop, ...this.otros().filter((u) => u !== prop)],
      nota: this.nota(),
    };
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const e = this.evento();
      const r = e
        ? await this.api.editar(e.id, { ...entrada, prioridad: e.prioridad })
        : await this.api.crear(entrada);
      this.guardado.emit(r.id);
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }
}

function aMinutos(h: string): number {
  const [hh = 0, mm = 0] = h.split(':').map(Number);
  return hh * 60 + mm;
}

function deMinutos(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function sumarHora(h: string): string {
  return deMinutos(Math.min(aMinutos(h) + 60, 23 * 60 + 59));
}
