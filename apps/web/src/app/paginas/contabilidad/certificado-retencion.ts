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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type Certificado,
  type EntradaCertificado,
  RetencionesApi,
  TIPOS_RETENCION,
  type TipoRetencion,
} from './retenciones-api';

/** Datos con que se abre un certificado nuevo desde una fila de la conciliación. */
export interface SugerenciaCertificado {
  idTercero: number;
  tercero: string;
  tipo: TipoRetencion;
  idCiudad: number;
  municipio: string;
  fechaDesde: string;
  fechaHasta: string;
  valor: string;
  base: string;
}

/**
 * Formulario de un certificado de retención recibido (nuevo o existente), con su soporte (PDF o
 * imagen). Guardar con G o Ctrl+S; eliminar con X.
 */
@Component({
  selector: 'erp-certificado-retencion',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <form class="formulario" (keydown.control.s)="atajoGuardar($event)" (submit)="$event.preventDefault()">
      <mat-form-field class="ancho">
        <mat-label>Agente retenedor (cliente, banco o red)</mat-label>
        <input
          matInput
          erpAtajo="E"
          name="tercero"
          [disabled]="!editable()"
          [ngModel]="textoTercero()"
          (ngModelChange)="buscarTercero($event)"
          (focus)="$any($event.target).select()"
          [matAutocomplete]="acT"
        />
        <mat-autocomplete
          #acT="matAutocomplete"
          (optionSelected)="elegirTercero($event.option.value)"
        >
          @for (t of terceros(); track t.id) {
            <mat-option [value]="t">{{ t.nombre }}{{ t.nit ? ' · ' + t.nit : '' }}</mat-option>
          }
        </mat-autocomplete>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Tipo</mat-label>
        <mat-select erpAtajo="T" name="tipo" [disabled]="!editable()" [(ngModel)]="tipo">
          @for (t of tipos; track t[0]) {
            <mat-option [value]="t[0]">{{ t[1] }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (tipo === 'ica') {
        <mat-form-field>
          <mat-label>Municipio</mat-label>
          <input
            matInput
            erpAtajo="U"
            name="municipio"
            [disabled]="!editable()"
            [ngModel]="textoCiudad()"
            (ngModelChange)="buscarCiudad($event)"
            (focus)="$any($event.target).select()"
            [matAutocomplete]="acC"
          />
          <mat-autocomplete
            #acC="matAutocomplete"
            (optionSelected)="elegirCiudad($event.option.value)"
          >
            @for (c of ciudades(); track c.id) {
              <mat-option [value]="c">{{ c.nombre }}</mat-option>
            }
          </mat-autocomplete>
        </mat-form-field>
      }
      <mat-form-field>
        <mat-label>Periodo desde</mat-label>
        <input matInput type="date" erpAtajo="D" name="desde" [disabled]="!editable()" [(ngModel)]="fechaDesde" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Periodo hasta</mat-label>
        <input matInput type="date" erpAtajo="H" name="hasta" [disabled]="!editable()" [(ngModel)]="fechaHasta" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Base</mat-label>
        <input matInput erpMoneda name="base" [disabled]="!editable()" [(ngModel)]="base" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Valor retenido</mat-label>
        <input matInput erpMoneda erpAtajo="V" name="valor" [disabled]="!editable()" [(ngModel)]="valor" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Número del certificado</mat-label>
        <input matInput erpAtajo="M" name="numero" maxlength="64" [disabled]="!editable()" [(ngModel)]="numero" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Fecha de expedición</mat-label>
        <input matInput type="date" name="expedicion" [disabled]="!editable()" [(ngModel)]="fechaExpedicion" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Fecha de recibido</mat-label>
        <input matInput type="date" name="recibido" [disabled]="!editable()" [(ngModel)]="fechaRecibido" />
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota</mat-label>
        <textarea matInput name="nota" rows="2" maxlength="5000" [disabled]="!editable()" [(ngModel)]="nota"></textarea>
      </mat-form-field>
      <div class="ancho soporte">
        <span class="etiqueta">Soporte (PDF o imagen)</span>
        @if (certificado()?.archivo; as a) {
          <a [href]="urlSoporte()" target="_blank" rel="noopener" erpAtajo="S">
            <mat-icon>attach_file</mat-icon> {{ a }}
          </a>
        } @else {
          <span class="tenue">Sin soporte</span>
        }
        @if (editable()) {
          <input
            #archivo
            type="file"
            accept=".pdf,.png,.jpg,.jpeg"
            hidden
            (change)="elegirArchivo($any($event.target).files?.[0] ?? null)"
          />
          <button mat-stroked-button type="button" erpAtajo="A" (click)="archivo.click()">
            <mat-icon>upload_file</mat-icon> {{ certificado()?.archivo ? 'Reemplazar' : 'Adjuntar' }}
          </button>
          @if (nuevoArchivo(); as f) {
            <span>{{ f.name }}</span>
          }
        }
      </div>
    </form>
    @if (editable()) {
      <div class="acciones">
        <button mat-flat-button erpAtajo="G" [disabled]="ocupado()" (click)="guardar()">
          <mat-icon>save</mat-icon> Guardar
        </button>
        @if (certificado(); as c) {
          <button
            mat-stroked-button
            class="peligro"
            erpAtajo="X"
            [disabled]="ocupado()"
            (click)="eliminar(c)"
          >
            <mat-icon>delete</mat-icon> Eliminar
          </button>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .formulario {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0 0.75rem;
    }
    .ancho {
      grid-column: 1 / -1;
    }
    .soporte {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-bottom: 0.75rem;
    }
    .soporte a {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
    }
    .etiqueta {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class CertificadoRetencion implements OnInit {
  private readonly api = inject(RetencionesApi);
  private readonly dialogo = inject(MatDialog);

  readonly certificado = input<Certificado | null>(null);
  readonly sugerencia = input<SugerenciaCertificado | null>(null);
  readonly editable = input(false);
  readonly guardado = output<Certificado>();
  readonly eliminado = output<number>();

  protected readonly tipos = Object.entries(TIPOS_RETENCION);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly terceros = signal<Array<{ id: number; nombre: string; nit: string }>>([]);
  protected readonly ciudades = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly textoTercero = signal('');
  protected readonly textoCiudad = signal('');
  protected readonly nuevoArchivo = signal<File | null>(null);
  protected readonly urlSoporte = computed(() => {
    const c = this.certificado();
    return c ? this.api.urlSoporte(c.id) : '';
  });

  private idTercero = 0;
  private idCiudad = 0;
  protected tipo: TipoRetencion = 'renta';
  protected fechaDesde = '';
  protected fechaHasta = '';
  protected base = '';
  protected valor = '';
  protected numero = '';
  protected fechaExpedicion = '';
  protected fechaRecibido = '';
  protected nota = '';
  private busqueda = 0;

  ngOnInit(): void {
    const c = this.certificado();
    const s = this.sugerencia();
    if (c) {
      this.idTercero = c.idTercero;
      this.textoTercero.set(c.tercero);
      this.tipo = c.tipo;
      this.idCiudad = c.idCiudad;
      this.textoCiudad.set(c.municipio);
      this.fechaDesde = c.fechaDesde;
      this.fechaHasta = c.fechaHasta;
      this.base = c.base;
      this.valor = c.valor;
      this.numero = c.numero ?? '';
      this.fechaExpedicion = c.fechaExpedicion ?? '';
      this.fechaRecibido = c.fechaRecibido ?? '';
      this.nota = c.nota ?? '';
    } else if (s) {
      this.idTercero = s.idTercero;
      this.textoTercero.set(s.tercero);
      this.tipo = s.tipo;
      this.idCiudad = s.idCiudad;
      this.textoCiudad.set(s.municipio);
      this.fechaDesde = s.fechaDesde;
      this.fechaHasta = s.fechaHasta;
      this.base = s.base;
      this.valor = s.valor;
    }
  }

  protected async buscarTercero(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.textoTercero.set(v);
    this.idTercero = 0;
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.terceros.set([]);
    const r = await this.api.terceros(v.trim()).catch(() => []);
    if (n === this.busqueda) this.terceros.set(r);
  }

  protected elegirTercero(t: { id: number; nombre: string }): void {
    this.idTercero = t.id;
    this.textoTercero.set(t.nombre);
  }

  protected async buscarCiudad(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.textoCiudad.set(v);
    this.idCiudad = 0;
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.ciudades.set([]);
    const r = await this.api.ciudades(v.trim()).catch(() => []);
    if (n === this.busqueda) this.ciudades.set(r);
  }

  protected elegirCiudad(c: { id: number; nombre: string }): void {
    this.idCiudad = c.id;
    this.textoCiudad.set(c.nombre);
  }

  protected elegirArchivo(f: File | null): void {
    this.nuevoArchivo.set(f);
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (this.editable()) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    if (this.idTercero <= 0) {
      this.error.set('Elija el agente retenedor de la lista.');
      return;
    }
    if (this.tipo === 'ica' && this.idCiudad <= 0) {
      this.error.set('Elija el municipio de la ReteICA de la lista.');
      return;
    }
    const d: EntradaCertificado = {
      idTercero: this.idTercero,
      tipo: this.tipo,
      idCiudad: this.tipo === 'ica' ? this.idCiudad : null,
      fechaDesde: this.fechaDesde,
      fechaHasta: this.fechaHasta,
      base: this.base || '0',
      valor: this.valor || '0',
      numero: this.numero,
      fechaExpedicion: this.fechaExpedicion,
      fechaRecibido: this.fechaRecibido,
      nota: this.nota,
    };
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const c = await this.api.guardarCertificado(
        this.certificado()?.id ?? null,
        d,
        this.nuevoArchivo(),
      );
      this.nuevoArchivo.set(null);
      this.guardado.emit(c);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(c: Certificado): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar certificado',
      mensaje: `¿Eliminar el certificado de ${c.tercero} (${c.fechaDesde} a ${c.fechaHasta}) y su soporte?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      await this.api.eliminarCertificado(c.id);
      this.eliminado.emit(c.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
