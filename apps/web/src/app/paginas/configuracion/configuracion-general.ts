import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';

type Seccion = 'empresa' | 'representante' | 'contador' | 'revisor';
interface Pantalla {
  valores: Record<string, string>;
  catalogos: {
    paises: Array<{ id: number; code: string; label: string }>;
    departamentos: Array<{ id: number; code: string; nombre: string; idPais: number }>;
    ciudades: Array<{ id: number; ciudad: string; depto: string }>;
    ciiu: Array<{ codigo: string; descripcion: string }>;
    clasificaciones: Array<{ code: string; label: string }>;
    autorretenciones: Array<{ id: number; porcentaje: string }>;
    autorretencionesIca: Array<{ id: number; label: string }>;
  };
}
type Ciudad = Pantalla['catalogos']['ciudades'][number];

const BASE = '/api/web/configuracion/general';
const TIPOS_DOC = ['CC', 'NIT', 'CE'];
/** "id:código:nombre" → id. */
const idDe = (v: string | undefined) => (v ? (Number(v.split(':')[0]) || null) : null);
const sinTildes = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Configuración general (reemplaza custom/integros/src/configuracion/integros_global_conf.php): datos de
 * la compañía, representante legal, contador y revisor fiscal. Cada formulario se guarda por separado.
 */
@Component({
  selector: 'erp-configuracion-general',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (p(); as p) {
      <form class="tarjeta" (ngSubmit)="guardar('empresa')">
        <h3><mat-icon>apartment</mat-icon> Información de la compañía</h3>
        <div class="rejilla">
          <mat-form-field class="doble">
            <mat-label>Nombre de la empresa</mat-label>
            <input matInput name="nom" [(ngModel)]="v['MAIN_INFO_SOCIETE_NOM']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Tipo de identificación</mat-label>
            <mat-select name="siret" [(ngModel)]="v['MAIN_INFO_SIRET']">
              <mat-option value="">—</mat-option>
              @for (t of tipos; track t) {
                <mat-option [value]="t">{{ t }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Documento</mat-label>
            <input matInput name="siren" [(ngModel)]="v['MAIN_INFO_SIREN']" />
          </mat-form-field>
          <mat-form-field class="doble">
            <mat-label>Dirección</mat-label>
            <input matInput name="direccion" [(ngModel)]="v['MAIN_INFO_SOCIETE_ADDRESS']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>País</mat-label>
            <mat-select name="paisE" [(ngModel)]="pais.empresa" (ngModelChange)="depto.empresa = null">
              @for (x of p.catalogos.paises; track x.id) {
                <mat-option [value]="x.id">{{ x.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Departamento</mat-label>
            <mat-select name="deptoE" [(ngModel)]="depto.empresa">
              <mat-option [value]="null">—</mat-option>
              @for (d of departamentosDe(pais.empresa); track d.id) {
                <mat-option [value]="d.id">{{ d.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field class="doble">
            <mat-label>Ciudad (DIAN)</mat-label>
            <input
              matInput
              name="ciudad"
              [matAutocomplete]="ciudadAuto"
              [ngModel]="textoCiudad()"
              (ngModelChange)="textoCiudad.set($event); idCiudad = null"
            />
            <mat-autocomplete #ciudadAuto (optionSelected)="elegirCiudad($event.option.value)">
              @for (c of ciudadesFiltradas(); track c.id) {
                <mat-option [value]="c">{{ c.ciudad }} ({{ c.depto }})</mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Teléfono</mat-label>
            <input matInput name="tel" [(ngModel)]="v['MAIN_INFO_SOCIETE_TEL']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Fax</mat-label>
            <input matInput name="fax" [(ngModel)]="v['MAIN_INFO_SOCIETE_FAX']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Correo</mat-label>
            <input matInput type="email" name="mail" [(ngModel)]="v['MAIN_INFO_SOCIETE_MAIL']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Sitio web</mat-label>
            <input matInput name="web" [(ngModel)]="v['MAIN_INFO_SOCIETE_WEB']" />
          </mat-form-field>
        </div>

        <h4>Actividad económica y régimen tributario</h4>
        <mat-form-field class="ancho">
          <mat-label>Actividades económicas (CIIU)</mat-label>
          <mat-chip-grid #chips>
            @for (c of ciiu(); track c) {
              <mat-chip-row (removed)="quitarCiiu(c)" [matTooltip]="descripcionCiiu(c)">
                {{ c }}{{ c === principal() ? ' · principal' : '' }}
                <button matChipRemove [attr.aria-label]="'Quitar ' + c"><mat-icon>cancel</mat-icon></button>
              </mat-chip-row>
            }
            <input
              placeholder="Buscar código o actividad…"
              name="buscarCiiu"
              [matChipInputFor]="chips"
              [matAutocomplete]="ciiuAuto"
              [ngModel]="buscaCiiu()"
              (ngModelChange)="buscaCiiu.set($event)"
            />
          </mat-chip-grid>
          <mat-autocomplete #ciiuAuto (optionSelected)="agregarCiiu($event.option.value)">
            @for (c of ciiuFiltrados(); track c.codigo) {
              <mat-option [value]="c.codigo">{{ c.codigo }} - {{ c.descripcion }}</mat-option>
            }
          </mat-autocomplete>
          <mat-hint>El primero es el principal (el que se propone en las facturas).</mat-hint>
        </mat-form-field>
        <div class="rejilla">
          <mat-form-field>
            <mat-label>Clasificación tributaria</mat-label>
            <mat-select name="clas" [(ngModel)]="v['MAIN_INFO_CLAS_TRIBUTARIA']">
              <mat-option value="">—</mat-option>
              @for (c of p.catalogos.clasificaciones; track c.code) {
                <mat-option [value]="c.code">{{ c.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Autorretención (art. 114-1 E.T)</mat-label>
            <mat-select name="autoret" [(ngModel)]="v['MAIN_INFO_AUTORETENCION']">
              <mat-option value="-1">No aplica</mat-option>
              @for (a of p.catalogos.autorretenciones; track a.id) {
                <mat-option [value]="'' + a.id">{{ a.porcentaje }} %</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Base mínima de autorretención (UVT)</mat-label>
            <input matInput class="moneda" name="baseUvt" inputmode="decimal" [(ngModel)]="v['MAIN_INFO_AUTORETENCION_BASE_UVT']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Autorretenedor de ReteFuente</mat-label>
            <mat-select name="autoretefuente" [(ngModel)]="v['MAIN_INFO_AUTORETEFUENTE']">
              <mat-option value="-1">No aplica</mat-option>
              @for (a of p.catalogos.autorretenciones; track a.id) {
                <mat-option [value]="'' + a.id">{{ a.porcentaje }} %</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Autorretenedor de ReteICA</mat-label>
            <mat-select name="autoreteica" [(ngModel)]="v['MAIN_INFO_AUTORETEICA']">
              <mat-option value="-1">No aplica</mat-option>
              @for (a of p.catalogos.autorretencionesIca; track a.id) {
                <mat-option [value]="'' + a.id">{{ a.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <div class="centros">
            <mat-slide-toggle disabled [checked]="v['MAIN_INFO_COSTCENTER'] === '1'">Aplica centros de costos</mat-slide-toggle>
            <span class="nota">Se cambia en el ERP actual (al activarlo crea los centros de costos de los almacenes).</span>
          </div>
        </div>
        <div class="botones">
          <button mat-flat-button type="submit" [disabled]="ocupado()"><mat-icon>save</mat-icon> Guardar compañía</button>
        </div>
      </form>

      <form class="tarjeta" (ngSubmit)="guardar('representante')">
        <h3><mat-icon>badge</mat-icon> Representante legal</h3>
        <div class="rejilla">
          <mat-form-field class="doble">
            <mat-label>Nombre</mat-label>
            <input matInput name="rpNombre" [(ngModel)]="v['MAIN_INFO_NOMBRE_RP']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Tipo de identificación</mat-label>
            <mat-select name="rpTipo" [(ngModel)]="v['MAIN_INFO_TIPO_DOC_RP']">
              <mat-option value="">—</mat-option>
              @for (t of tipos; track t) {
                <mat-option [value]="t">{{ t }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Documento</mat-label>
            <input matInput name="rpDoc" [(ngModel)]="v['MAIN_INFO_DOCUMENTO_RP']" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Teléfono</mat-label>
            <input matInput name="rpTel" [(ngModel)]="v['MAIN_INFO_TELEFONO_RP']" />
          </mat-form-field>
        </div>
        <div class="botones">
          <button mat-flat-button type="submit" [disabled]="ocupado()"><mat-icon>save</mat-icon> Guardar representante</button>
        </div>
      </form>

      @for (pr of personas; track pr.seccion) {
        <form class="tarjeta" (ngSubmit)="guardar(pr.seccion)">
          <h3><mat-icon>{{ pr.icono }}</mat-icon> {{ pr.titulo }}</h3>
          <div class="rejilla">
            <mat-form-field class="doble">
              <mat-label>Nombre</mat-label>
              <input matInput [name]="pr.seccion + 'n'" [(ngModel)]="v[pr.pre + '_NAME']" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Tipo de identificación</mat-label>
              <mat-select [name]="pr.seccion + 't'" [(ngModel)]="v[pr.pre + '_TYPE_DOC']">
                <mat-option value="">—</mat-option>
                @for (t of tipos; track t) {
                  <mat-option [value]="t">{{ t }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Documento</mat-label>
              <input matInput [name]="pr.seccion + 'd'" [(ngModel)]="v[pr.doc]" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Tarjeta profesional</mat-label>
              <input matInput [name]="pr.seccion + 'tp'" [(ngModel)]="v[pr.tarjeta]" />
            </mat-form-field>
            <mat-form-field class="doble">
              <mat-label>Dirección</mat-label>
              <input matInput [name]="pr.seccion + 'a'" [(ngModel)]="v[pr.pre + '_ADDRESS']" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Ciudad</mat-label>
              <input matInput [name]="pr.seccion + 'c'" [(ngModel)]="v[pr.pre + '_TOWN']" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>País</mat-label>
              <mat-select [name]="pr.seccion + 'p'" [(ngModel)]="pais[pr.seccion]" (ngModelChange)="depto[pr.seccion] = null">
                @for (x of p.catalogos.paises; track x.id) {
                  <mat-option [value]="x.id">{{ x.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Departamento</mat-label>
              <mat-select [name]="pr.seccion + 'dp'" [(ngModel)]="depto[pr.seccion]">
                <mat-option [value]="null">—</mat-option>
                @for (d of departamentosDe(pais[pr.seccion]); track d.id) {
                  <mat-option [value]="d.id">{{ d.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Teléfono</mat-label>
              <input matInput [name]="pr.seccion + 'tel'" [(ngModel)]="v[pr.pre + '_PHONE']" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Correo</mat-label>
              <input matInput type="email" [name]="pr.seccion + 'm'" [(ngModel)]="v[pr.pre + '_MAIL']" />
            </mat-form-field>
          </div>
          <div class="botones">
            <button mat-flat-button type="submit" [disabled]="ocupado()"><mat-icon>save</mat-icon> Guardar {{ pr.corto }}</button>
          </div>
        </form>
      }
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
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.9rem 1.1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.75rem;
      font-size: 1rem;
    }
    h4 {
      margin: 0.5rem 0 0.6rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0 1rem;
    }
    .doble {
      grid-column: span 2;
    }
    @media (max-width: 700px) {
      .doble {
        grid-column: auto;
      }
    }
    .ancho {
      width: 100%;
    }
    .centros {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 0.2rem;
    }
    .nota {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .botones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class ConfiguracionGeneral implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);

  protected readonly tipos = TIPOS_DOC;
  protected readonly personas = [
    { seccion: 'contador' as const, titulo: 'Contador', corto: 'contador', icono: 'calculate', pre: 'MAIN_INFO_ACCOUNTANT', doc: 'MMAIN_INFO_ACCOUNTANT_DOC', tarjeta: 'MAIN_INFO_ACCOUNTANT_CODE' },
    { seccion: 'revisor' as const, titulo: 'Revisor fiscal', corto: 'revisor', icono: 'fact_check', pre: 'MAIN_INFO_REVISOR', doc: 'MMAIN_INFO_REVISOR_DOC', tarjeta: 'MAIN_INFO_REVISOR_CARD' },
  ];
  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected v: Record<string, string> = {};
  protected pais: Record<Exclude<Seccion, 'representante'>, number | null> = { empresa: null, contador: null, revisor: null };
  protected depto: Record<Exclude<Seccion, 'representante'>, number | null> = { empresa: null, contador: null, revisor: null };
  protected idCiudad: number | null = null;
  protected readonly textoCiudad = signal('');
  protected readonly ciiu = signal<string[]>([]);
  protected readonly buscaCiiu = signal('');

  protected readonly principal = computed(() => {
    const actual = this.p()?.valores['MAIN_INFO_APE'] ?? '';
    return this.ciiu().includes(actual) ? actual : (this.ciiu()[0] ?? '');
  });
  protected readonly ciudadesFiltradas = computed(() => {
    const q = sinTildes(this.textoCiudad().trim());
    const l = this.p()?.catalogos.ciudades ?? [];
    return (q ? l.filter((c) => sinTildes(`${c.ciudad} ${c.depto}`).includes(q)) : l).slice(0, 50);
  });
  protected readonly ciiuFiltrados = computed(() => {
    const q = sinTildes(this.buscaCiiu().trim());
    const l = (this.p()?.catalogos.ciiu ?? []).filter((c) => !this.ciiu().includes(c.codigo));
    return (q ? l.filter((c) => sinTildes(`${c.codigo} ${c.descripcion}`).includes(q)) : l).slice(0, 50);
  });

  async ngOnInit(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private poner(p: Pantalla): void {
    this.p.set(p);
    this.v = { ...p.valores };
    for (const [s, pre] of [['empresa', 'MAIN_INFO_SOCIETE'], ['contador', 'MAIN_INFO_ACCOUNTANT'], ['revisor', 'MAIN_INFO_REVISOR']] as const) {
      this.pais[s] = idDe(p.valores[`${pre}_COUNTRY`]);
      this.depto[s] = idDe(p.valores[`${pre}_STATE`]);
    }
    this.idCiudad = Number(p.valores['MAIN_INFO_SOCIETE_TOWN_ID']) > 0 ? Number(p.valores['MAIN_INFO_SOCIETE_TOWN_ID']) : null;
    const c = p.catalogos.ciudades.find((x) => x.id === this.idCiudad);
    this.textoCiudad.set(c ? `${c.ciudad} (${c.depto})` : '');
    this.ciiu.set((p.valores['INTEGROS_CIIU_EMPRESA'] ?? '').split(',').map((x) => x.trim()).filter(Boolean));
  }

  protected departamentosDe(idPais: number | null) {
    return (this.p()?.catalogos.departamentos ?? []).filter((d) => d.idPais === idPais);
  }

  protected elegirCiudad(c: Ciudad): void {
    this.idCiudad = c.id;
    this.textoCiudad.set(`${c.ciudad} (${c.depto})`);
  }

  protected descripcionCiiu(codigo: string): string {
    return this.p()?.catalogos.ciiu.find((c) => c.codigo === codigo)?.descripcion ?? '';
  }

  protected agregarCiiu(codigo: string): void {
    this.ciiu.update((l) => (l.includes(codigo) ? l : [...l, codigo]));
    this.buscaCiiu.set('');
  }

  protected quitarCiiu(codigo: string): void {
    this.ciiu.update((l) => l.filter((c) => c !== codigo));
  }

  protected async guardar(seccion: Seccion): Promise<void> {
    const v = this.v;
    let cuerpo: Record<string, unknown>;
    if (seccion === 'empresa') {
      cuerpo = {
        ...Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith('MAIN_INFO_'))),
        MAIN_INFO_SOCIETE_TOWN: this.idCiudad === null ? '' : String(this.idCiudad),
        INTEGROS_CIIU_EMPRESA: this.ciiu(),
        country_id: this.pais.empresa ?? '',
        state_id: this.depto.empresa ?? '',
      };
    } else if (seccion === 'representante') {
      cuerpo = Object.fromEntries(Object.entries(v).filter(([k]) => /_RP$/.test(k)));
    } else {
      const pr = this.personas.find((x) => x.seccion === seccion)!;
      cuerpo = {
        ...Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith(pr.pre) || k === pr.doc)),
        country_id: this.pais[seccion] ?? '',
        state_id: this.depto[seccion] ?? '',
      };
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await firstValueFrom(this.http.put<Pantalla>(`${BASE}/${seccion}`, cuerpo)));
      this.aviso.open('Datos guardados correctamente.', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
