import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../../../nucleo/sesion.service';
import { ConfiguracionIa } from '../configuracion-ia/configuracion-ia';
import {
  type ConsultaIa as Generada,
  GeneradorApi,
  type HistorialIa,
  type InfoIa,
  type ResultadoConsulta,
} from '../generador-api';

/** Lo que devuelve el diálogo: el SQL para abrir en el editor (solo administradores). */
export interface SqlDeIa {
  sql: string;
  explicacion: string;
}

/** Lo que está en pantalla (generado, del historial o editado). */
interface Actual {
  pedido: string;
  sql: string;
  /** El SQL como llegó (para saber si se editó). */
  original: string;
  explicacion: string;
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
  reintento: boolean;
  desdeCache: boolean;
  /** Ya está en el historial (no se vuelve a guardar al usarlo). */
  enHistorial: boolean;
}

/** Web Speech API (Chrome y Edge la exponen con prefijo). */
interface Reconocimiento {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
type ConstructorReconocimiento = new () => Reconocimiento;

const EJEMPLO =
  'Mostrame las facturas impagas de los últimos 3 meses, con el total y el nombre del cliente, de mayor a menor';

/**
 * Consulta Inteligente (F7), como la de Dolibarr: el pedido en español (escrito o dictado) → un
 * SELECT con su explicación y vista previa; el SQL se puede corregir y probar (administradores),
 * copiar, guardar como ejemplo o abrir en el editor. A la derecha, historial, reglas, ejemplos y
 * relaciones que usa la IA.
 */
@Component({
  selector: 'erp-consulta-ia',
  imports: [
    ConfiguracionIa,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './consulta-ia.html',
  styleUrl: './consulta-ia.scss',
})
export class ConsultaIa implements OnInit {
  private readonly api = inject(GeneradorApi);
  private readonly ref = inject<MatDialogRef<ConsultaIa, SqlDeIa>>(MatDialogRef);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly ejemplo = EJEMPLO;
  protected readonly admin = computed(() => !!this.sesion.usuario()?.admin);
  protected readonly gestor = computed(() =>
    this.sesion.tiene('informes.informes.actualizar_todas_consultas'),
  );
  protected readonly info = signal<InfoIa | null>(null);
  protected readonly errorInfo = signal<string | null>(null);
  protected readonly generando = signal(false);
  protected readonly probando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly actual = signal<Actual | null>(null);
  protected readonly resultado = signal<ResultadoConsulta | null>(null);
  protected readonly errorPrevia = signal<string | null>(null);
  protected readonly versionEjemplos = signal(0);
  protected readonly pedido = signal('');
  protected sinCache = false;

  protected readonly disponible = computed(() => {
    const i = this.info();
    return !!i && i.configurado && (!i.soloAdmins || this.admin());
  });
  protected readonly editado = computed(() => {
    const a = this.actual();
    return !!a && a.sql.trim() !== a.original.trim();
  });
  protected readonly columnas = computed(() =>
    (this.resultado()?.columnas ?? []).map((c) => c.nombre),
  );

  // ── Historial ──
  protected readonly historial = signal<HistorialIa[]>([]);
  protected readonly cargandoHistorial = signal(false);
  protected readonly filtroHistorial = signal('');
  protected readonly soloMias = signal(false);
  protected readonly historialVisible = computed(() => {
    const f = this.filtroHistorial().trim().toLowerCase();
    return this.historial().filter(
      (h) =>
        (!this.soloMias() || h.propia) &&
        (!f || `${h.pedido} ${h.sql} ${h.autor}`.toLowerCase().includes(f)),
    );
  });

  // ── Dictado por voz ──
  private readonly Reco = (() => {
    const w = window as unknown as {
      SpeechRecognition?: ConstructorReconocimiento;
      webkitSpeechRecognition?: ConstructorReconocimiento;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  })();
  protected readonly vozDisponible = this.Reco !== null;
  protected readonly escuchando = signal(false);
  private reco: Reconocimiento | null = null;
  private textoAntesDeDictar = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reco?.stop());
  }

  async ngOnInit(): Promise<void> {
    void this.cargarHistorial();
    try {
      this.info.set(await this.api.infoIa());
    } catch (e) {
      this.errorInfo.set(mensajeDeError(e));
    }
  }

  // ── Generar ──

  protected async generar(): Promise<void> {
    const pedido = this.pedido().trim();
    if (!pedido || this.generando()) return;
    this.reco?.stop();
    this.generando.set(true);
    this.error.set(null);
    this.actual.set(null);
    this.resultado.set(null);
    this.errorPrevia.set(null);
    try {
      const g: Generada = await this.api.generarIa(pedido, this.sinCache);
      this.actual.set({
        pedido,
        sql: g.sql,
        original: g.sql,
        explicacion: g.explicacion,
        modelo: g.modelo,
        tokensEntrada: g.tokensEntrada,
        tokensSalida: g.tokensSalida,
        reintento: g.reintento,
        desdeCache: g.desdeCache,
        enHistorial: false,
      });
      this.resultado.set(g.resultado);
      this.errorPrevia.set(g.errorVistaPrevia);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.generando.set(false);
    }
  }

  protected teclas(e: KeyboardEvent): void {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void this.generar();
    }
  }

  protected editarSql(sql: string): void {
    this.actual.update((a) => (a ? { ...a, sql } : a));
  }

  /** Probar SQL: ejecuta el SQL editado (solo administradores, es SQL libre). */
  protected async probar(): Promise<void> {
    const a = this.actual();
    if (!a || !this.admin()) return;
    this.probando.set(true);
    try {
      const r = await this.api.probarIa(a.sql);
      this.resultado.set(r.resultado);
      this.errorPrevia.set(r.errorVistaPrevia);
      if (r.resultado) {
        this.aviso.open('El SQL funciona.', 'Cerrar', { duration: 2500 });
      }
    } catch (e) {
      this.errorPrevia.set(mensajeDeError(e));
      this.resultado.set(null);
    } finally {
      this.probando.set(false);
    }
  }

  protected async copiar(sql = this.actual()?.sql ?? ''): Promise<void> {
    if (!sql) return;
    try {
      await navigator.clipboard.writeText(sql);
      this.aviso.open('SQL copiado.', 'Cerrar', { duration: 2000 });
    } catch {
      this.aviso.open('No se pudo copiar.', 'Cerrar', { duration: 3000 });
    }
  }

  /** Guarda lo de pantalla en el historial (si todavía no está). */
  protected async guardarEnHistorial(avisar = true): Promise<void> {
    const a = this.actual();
    if (!a || a.enHistorial) return;
    try {
      await this.api.guardarHistorialIa({
        pedido: a.pedido,
        sql: a.sql,
        explicacion: a.explicacion,
        modelo: a.modelo,
        tokensEntrada: a.tokensEntrada,
        tokensSalida: a.tokensSalida,
      });
      this.actual.update((x) => (x ? { ...x, enHistorial: true } : x));
      void this.cargarHistorial();
      if (avisar) this.aviso.open('Guardado en el historial.', 'Cerrar', { duration: 2500 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  /** «Usar»: lo guarda en el historial y abre el SQL en el editor (administradores). */
  protected async abrirEnEditor(): Promise<void> {
    const a = this.actual();
    if (!a || !this.admin()) return;
    await this.guardarEnHistorial(false);
    this.ref.close({ sql: a.sql, explicacion: a.explicacion });
  }

  /** Marcar como ejemplo: entra a la biblioteca que la IA usa de referencia. */
  protected async marcarComoEjemplo(
    d: { pedido: string; sql: string; explicacion: string } | null = this.actual(),
  ): Promise<void> {
    if (!d || !this.gestor()) return;
    try {
      await this.api.guardarEjemploIa(null, {
        pedido: d.pedido,
        sql: d.sql,
        descripcion: d.explicacion.slice(0, 500),
        etiquetas: '',
        activo: true,
        orden: 0,
      });
      this.versionEjemplos.update((v) => v + 1);
      this.aviso.open('Agregado a los ejemplos de la IA.', 'Cerrar', { duration: 2500 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  // ── Historial ──

  protected async cargarHistorial(): Promise<void> {
    this.cargandoHistorial.set(true);
    try {
      this.historial.set(await this.api.historialIa());
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.cargandoHistorial.set(false);
    }
  }

  /** Usar una entrada del historial: la pone en pantalla (sin vista previa hasta probarla). */
  protected usarDelHistorial(h: HistorialIa): void {
    this.pedido.set(h.pedido);
    this.error.set(null);
    this.actual.set({
      pedido: h.pedido,
      sql: h.sql,
      original: h.sql,
      explicacion: h.explicacion,
      modelo: h.modelo,
      tokensEntrada: h.tokensEntrada,
      tokensSalida: h.tokensSalida,
      reintento: false,
      desdeCache: false,
      enHistorial: true,
    });
    this.resultado.set(null);
    this.errorPrevia.set(null);
  }

  protected async eliminarDelHistorial(h: HistorialIa): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar del historial',
      mensaje: `Se eliminará «${h.pedido.slice(0, 80)}» del historial.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    try {
      await this.api.eliminarHistorialIa(h.id);
      this.historial.update((l) => l.filter((x) => x.id !== h.id));
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  // ── Dictado por voz ──

  protected dictar(): void {
    if (!this.Reco) return;
    if (this.escuchando()) {
      this.reco?.stop();
      return;
    }
    const reco = new this.Reco();
    reco.lang = 'es-CO';
    reco.continuous = true;
    reco.interimResults = true;
    this.textoAntesDeDictar = this.pedido().trim();
    reco.onresult = (e) => {
      let texto = '';
      for (let i = 0; i < e.results.length; i++) texto += e.results[i]?.[0]?.transcript ?? '';
      this.pedido.set([this.textoAntesDeDictar, texto.trim()].filter(Boolean).join(' '));
      this.escuchando.set(true);
    };
    reco.onerror = (e) => {
      if (e.error === 'not-allowed') {
        this.aviso.open('El navegador no dio permiso para usar el micrófono.', 'Cerrar', {
          duration: 5000,
        });
      }
    };
    reco.onend = () => {
      this.escuchando.set(false);
      this.reco = null;
    };
    this.reco = reco;
    reco.start();
    this.escuchando.set(true);
  }

  protected valor(v: unknown): string {
    if (v === null || v === undefined) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v as string);
  }
}
