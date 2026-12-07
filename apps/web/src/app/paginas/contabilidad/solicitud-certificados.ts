import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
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
  type AgenteSolicitud,
  type Agrupar,
  ESTADOS_CONCILIACION,
  type FilaConciliacion,
  RetencionesGestionApi,
  TIPOS_RETENCION,
} from './retenciones-api';

type FilaVista = Omit<FilaConciliacion, 'registrado'> & {
  registrado: number;
  tipoTexto: string;
  estadoTexto: string;
  original: FilaConciliacion;
};
type AgenteVista = Omit<AgenteSolicitud, 'total'> & { total: number; original: AgenteSolicitud };

const CORREO = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/**
 * Solicitud de certificados de retención por correo (postSolicitarCertificados de integros), en dos
 * pasos: 1) las filas de la conciliación que se piden (por defecto las que no tienen certificado);
 * 2) remitente, asunto, mensaje y el correo de cada agente (se puede cambiar), y enviar.
 *
 * Teclas, paso 1: T marcar todas, L ninguna, V revisar los correos; en «Pedir», ↑/↓ y espacio.
 * Paso 2: R remitente, U asunto, M mensaje, B volver, E o Ctrl+S enviar; en «Correo», ↑/↓ y Enter.
 */
@Component({
  selector: 'erp-solicitud-certificados',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (paso() === 1) {
      <p class="tenue">
        Marque las retenciones cuyo certificado va a pedir. Se envía un correo por agente con el
        detalle de lo que se le pide.
      </p>
      <div class="grilla" (keydown)="navegar($event, 'pedir')">
        <ejs-grid
          erpVistaGrilla="retenciones-solicitud-filas"
          #vistaF="vistaGrilla"
          [dataSource]="filasVista()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 500] }"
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
              [vista]="vistaF"
              [filtrosActivos]="filtrosF.filtros().size"
              [exportable]="true"
              (excel)="exportarFilas(vistaF, 'excel')"
              (csv)="exportarFilas(vistaF, 'csv')"
              (quitarFiltros)="filtrosF.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column headerText="Pedir" width="80" textAlign="Center" [allowSorting]="false" [allowFiltering]="false">
              <ng-template #template let-f>
                <input
                  class="celda pedir"
                  type="checkbox"
                  [attr.aria-label]="'Pedir ' + f.tercero + ' ' + f.periodoTexto"
                  [checked]="marcadas().has(f.clave)"
                  (change)="alternar(f.clave)"
                />
              </ng-template>
            </e-column>
            <e-column field="tercero" headerText="Agente retenedor" width="220">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosF" />
              </ng-template>
            </e-column>
            <e-column field="nit" headerText="NIT" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosF" />
              </ng-template>
            </e-column>
            <e-column field="tipoTexto" headerText="Tipo" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipoTexto" tipo="texto" [filtros]="filtrosF" />
              </ng-template>
            </e-column>
            <e-column field="periodoTexto" headerText="Periodo" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="periodoTexto" tipo="texto" [filtros]="filtrosF" />
              </ng-template>
            </e-column>
            <e-column field="registrado" headerText="Registrado" width="130" textAlign="Right">
              <ng-template #template let-f>{{ pesos(f.original.registrado) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="registrado" tipo="numero" [filtros]="filtrosF" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="160">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="estadoTexto"
                  tipo="lista"
                  [filtros]="filtrosF"
                  [opciones]="opcionesEstado"
                />
              </ng-template>
            </e-column>
            <e-column field="solicitado" headerText="Pedido antes" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="solicitado" tipo="fecha" [filtros]="filtrosF" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      <div class="acciones">
        <button mat-button erpAtajo="T" type="button" (click)="marcarTodas()">Marcar todas</button>
        <button mat-button erpAtajo="L" type="button" (click)="ninguna()">Ninguna</button>
        <span class="espacio"></span>
        <span class="tenue">{{ marcadas().size }} marcadas</span>
        <button
          mat-flat-button
          erpAtajo="V"
          type="button"
          [disabled]="ocupado() || marcadas().size === 0"
          (click)="revisarCorreos()"
        >
          <mat-icon>forward_to_inbox</mat-icon> Revisar correos
        </button>
      </div>
    } @else {
      <form
        class="formulario"
        (keydown.control.s)="$event.preventDefault(); enviar()"
        (submit)="$event.preventDefault()"
      >
        <div class="fila">
          <mat-form-field>
            <mat-label>Enviar desde</mat-label>
            <mat-select erpAtajo="R" name="remitente" [(ngModel)]="remitente">
              <mat-option value="empresa">Correo de la empresa</mat-option>
              <mat-option value="usuario">Mi correo</mat-option>
            </mat-select>
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Asunto</mat-label>
            <input matInput erpAtajo="U" name="asunto" maxlength="255" [(ngModel)]="asunto" />
          </mat-form-field>
        </div>
        <mat-form-field>
          <mat-label>Mensaje</mat-label>
          <textarea matInput erpAtajo="M" name="mensaje" rows="7" maxlength="10000" [(ngModel)]="mensaje"></textarea>
          <mat-hint>__DETALLE__ se reemplaza por la tabla de retenciones de cada agente.</mat-hint>
        </mat-form-field>
      </form>
      <div class="grilla corta" (keydown)="navegar($event, 'correo')">
        <ejs-grid
          erpVistaGrilla="retenciones-solicitud-agentes"
          #vistaA="vistaGrilla"
          [dataSource]="agentesVista()"
          locale="es"
          height="100%"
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
              [vista]="vistaA"
              [filtrosActivos]="filtrosA.filtros().size"
              [exportable]="true"
              (excel)="exportarAgentes(vistaA, 'excel')"
              (csv)="exportarAgentes(vistaA, 'csv')"
              (quitarFiltros)="filtrosA.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="tercero" headerText="Agente retenedor" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="nit" headerText="NIT" width="110">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="email" headerText="Correo" width="240" [allowSorting]="false">
              <ng-template #template let-a>
                <input
                  class="celda correo"
                  type="email"
                  maxlength="255"
                  [class.invalido]="!correoValido(correos()[a.idTercero] ?? '')"
                  [attr.aria-label]="'Correo de ' + a.tercero"
                  placeholder="Sin correo: escríbalo"
                  [value]="correos()[a.idTercero] ?? ''"
                  (input)="ponerCorreo(a.idTercero, $any($event.target).value)"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="email" tipo="texto" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="detalle" headerText="Se le pide" width="300">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="total" headerText="Valor registrado" width="130" textAlign="Right">
              <ng-template #template let-a>{{ pesos(a.original.total) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="total" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      <div class="acciones">
        <button mat-button erpAtajo="B" type="button" (click)="paso.set(1)">
          <mat-icon>arrow_back</mat-icon> Volver
        </button>
        <span class="espacio"></span>
        <span class="tenue">
          {{ conCorreo() }} correo{{ conCorreo() === 1 ? '' : 's' }}
          @if (sinCorreo() > 0) {
            · {{ sinCorreo() }} sin correo válido (no se les envía)
          }
        </span>
        <button
          mat-flat-button
          erpAtajo="E"
          type="button"
          [disabled]="ocupado() || conCorreo() === 0"
          (click)="enviar()"
        >
          <mat-icon>send</mat-icon> Enviar correos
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
    .grilla.corta {
      height: 20rem;
    }
    .acciones,
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .espacio {
      flex: 1;
    }
    .ancho {
      flex: 1;
      min-width: 16rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
    }
    input.celda.correo {
      width: 100%;
      box-sizing: border-box;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
    }
    input.celda.correo.invalido {
      border-color: var(--mat-sys-error);
    }
    input.celda.pedir {
      width: 1.1rem;
      height: 1.1rem;
    }
  `,
})
export class SolicitudCertificados implements OnInit {
  private readonly api = inject(RetencionesGestionApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Filas de la conciliación que se pueden pedir (con agente). */
  readonly filas = input.required<FilaConciliacion[]>();
  readonly anio = input.required<number>();
  readonly agrupar = input.required<Agrupar>();
  readonly enviado = output<{ enviados: number; errores: string[] }>();

  protected readonly pesos = pesosLibro;
  protected readonly paso = signal<1 | 2>(1);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly marcadas = signal(new Set<string>());
  protected readonly agentes = signal<AgenteSolicitud[]>([]);
  protected readonly correos = signal<Record<number, string>>({});
  protected readonly filtrosF = new FiltrosGrilla();
  protected readonly filtrosA = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = Object.values(ESTADOS_CONCILIACION).map(
    (t) => ({ valor: t, texto: t }),
  );
  protected remitente: 'empresa' | 'usuario' = 'empresa';
  protected asunto = '';
  protected mensaje = '';
  protected readonly correoValido = (c: string) => c.length <= 255 && CORREO.test(c.trim());

  protected readonly filasVista = computed<FilaVista[]>(() =>
    this.filas()
      .filter((f) => f.idTercero > 0)
      .map((f) => ({
        ...f,
        registrado: Number(f.registrado),
        tipoTexto: TIPOS_RETENCION[f.tipo],
        estadoTexto: ESTADOS_CONCILIACION[f.estado] ?? f.estado,
        original: f,
      }))
      .filter((f) => this.filtrosF.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly agentesVista = computed<AgenteVista[]>(() => {
    const c = this.correos();
    return this.agentes()
      .map((a) => ({ ...a, email: c[a.idTercero] ?? '', total: Number(a.total), original: a }))
      .filter((a) => this.filtrosA.cumple(a as unknown as Record<string, unknown>));
  });

  protected readonly conCorreo = computed(
    () => this.agentes().filter((a) => this.correoValido(this.correos()[a.idTercero] ?? '')).length,
  );
  protected readonly sinCorreo = computed(() => this.agentes().length - this.conCorreo());

  ngOnInit(): void {
    this.marcadas.set(
      new Set(
        this.filas()
          .filter((f) => f.idTercero > 0 && f.estado === 'sin_certificado')
          .map((f) => f.clave),
      ),
    );
  }

  protected alternar(clave: string): void {
    const s = new Set(this.marcadas());
    if (s.has(clave)) s.delete(clave);
    else s.add(clave);
    this.marcadas.set(s);
  }

  protected ninguna(): void {
    this.marcadas.set(new Set());
  }

  /** Marca las filas visibles (con los filtros de la grilla). */
  protected marcarTodas(): void {
    const s = new Set(this.marcadas());
    for (const f of this.filasVista()) s.add(f.clave);
    this.marcadas.set(s);
  }

  protected ponerCorreo(id: number, v: string): void {
    this.correos.update((c) => ({ ...c, [id]: v.trim() }));
  }

  private pedido() {
    return { anio: this.anio(), agrupar: this.agrupar(), claves: [...this.marcadas()] };
  }

  protected async revisarCorreos(): Promise<void> {
    if (this.ocupado() || this.marcadas().size === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.vistaPreviaSolicitud(this.pedido());
      this.agentes.set(r.agentes);
      this.correos.set(Object.fromEntries(r.agentes.map((a) => [a.idTercero, a.email])));
      if (!this.asunto) this.asunto = r.asunto;
      if (!this.mensaje) this.mensaje = r.mensaje;
      this.filtrosA.limpiar();
      this.paso.set(2);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async enviar(): Promise<void> {
    if (this.ocupado() || this.conCorreo() === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const c = this.correos();
      const r = await this.api.enviarSolicitud({
        ...this.pedido(),
        asunto: this.asunto.trim(),
        mensaje: this.mensaje.trim(),
        remitente: this.remitente,
        correos: Object.fromEntries(this.agentes().map((a) => [String(a.idTercero), c[a.idTercero] ?? ''])),
      });
      this.enviado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** ↑/↓ (y Enter en los correos) recorren la columna editable como en una hoja de cálculo. */
  protected navegar(e: KeyboardEvent, clase: 'pedir' | 'correo'): void {
    const t = e.target as HTMLElement;
    if (!(t instanceof HTMLInputElement) || !t.classList.contains(clase)) return;
    const enter = clase === 'correo' && e.key === 'Enter';
    const paso =
      e.key === 'ArrowDown' || (enter && !e.shiftKey)
        ? 1
        : e.key === 'ArrowUp' || (enter && e.shiftKey)
          ? -1
          : 0;
    if (paso === 0) return;
    const todas = [...this.host.querySelectorAll<HTMLInputElement>(`input.celda.${clase}`)];
    const sig = todas[todas.indexOf(t) + paso];
    e.preventDefault();
    e.stopPropagation();
    if (sig) {
      sig.focus();
      if (clase === 'correo') sig.select();
    }
  }

  protected exportarFilas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const m = this.marcadas();
    void vista.exportar(
      formato,
      this.filasVista().map(({ original: o, tipo: _t, estado: _e, ...f }) => ({
        pedir: m.has(o.clave) ? 'Sí' : 'No',
        ...f,
      })),
      'retenciones-solicitud-filas',
    );
  }

  protected exportarAgentes(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.agentesVista().map(({ original: _o, ...a }) => a),
      'retenciones-solicitud-agentes',
    );
  }
}
