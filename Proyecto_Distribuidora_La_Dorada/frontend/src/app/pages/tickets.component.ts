import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { ModalComponent } from '../shared/modal.component';
import { FechaPipe } from '../shared/pipes';
import { TicketsGraficasComponent } from './tickets-graficas.component';

const ORIGEN: Record<string, string> = { IA: '🤖 IA', REGLAS: '📏 Reglas', MANUAL: '✋ Manual', AUTOMATICO: '⚙ Automático' };
const ESTADOS = ['ABIERTO', 'EN_PROGRESO', 'RESUELTO', 'CERRADO'];
const PRIORIDADES = [['CRITICA', '🔴 Crítica'], ['ALTA', '🟠 Alta'], ['MEDIA', '🔵 Media'], ['BAJA', '⚪ Baja']];

@Component({
  selector: 'app-tickets',
  imports: [FormsModule, ModalComponent, FechaPipe, TicketsGraficasComponent],
  template: `
  <div class="encabezado-pagina"><div><h2>Solicitudes e incidentes</h2>
    <p>Canal formal entre Administrador, Vendedor y Bodega. La IA clasifica y prioriza; el Administrador decide.</p></div>
    <div class="acciones">
      <button class="btn" [class.btn-primario]="vista() === 'tablero'" (click)="ir('tablero')">▦ Tablero</button>
      <button class="btn" [class.btn-primario]="vista() === 'lista'" (click)="ir('lista')">☰ Lista</button>
      @if (auth.puede('gestionarTickets')) { <button class="btn" [class.btn-primario]="vista() === 'graficas'" (click)="ir('graficas')">📊 Estadísticas</button> }
      @if (auth.puede('gestionarTickets')) { <button class="btn" (click)="revisar()" [disabled]="revisando()">{{ revisando() ? 'Revisando…' : '🤖 Revisar prioridades con IA' }}</button> }
      <button class="btn btn-primario" (click)="nuevo()">＋ Nuevo ticket</button></div></div>

  @if (ind(); as i) {
    <div class="kpis cinco">
      <div class="kpi azul"><small>Tickets activos</small><strong>{{ i.activos }}</strong><span>{{ i.vencidos }} vencidos (fuera de SLA)</span></div>
      <div class="kpi verde"><small>Tiempo prom. de resolución</small><strong>{{ i.tiempoPromedioResolucionHoras == null ? '—' : i.tiempoPromedioResolucionHoras + ' h' }}</strong><span>{{ i.resueltos }} resueltos</span></div>
      <div class="kpi verde"><small>Atendidos dentro del SLA</small><strong>{{ i.dentroSlaPct == null ? '—' : i.dentroSlaPct + '%' }}</strong><span>de los resueltos</span></div>
      <div class="kpi"><small>Clasificaciones IA sin corrección</small><strong>{{ i.iaSinCorreccionPct == null ? '—' : i.iaSinCorreccionPct + '%' }}</strong><span>{{ i.clasificacionesIA }} clasificadas por IA</span></div>
      <div class="kpi rojo"><small>Stock: reposiciones del mes</small><strong>{{ i.reposicionesMes }}</strong><span>{{ i.productosAgotados }} agotados · {{ i.productosBajoMinimo }} bajo el mínimo</span></div>
    </div>
  }

  @if (vista() === 'graficas') {
    <app-tickets-graficas />
  } @else {
  <div class="chips">
    @for (p of prioridades; track p[0]) {
      <button class="chip" [class.activo]="prioridad === p[0]" (click)="filtrarPrioridad(p[0])">{{ p[1] }}<b>{{ conteo()[p[0]] }}</b></button>
    }
    <button class="chip" [class.activo]="soloVencidos" (click)="soloVencidos = !soloVencidos; cargar()">⏰ Vencidos<b>{{ vencidosN() }}</b></button>
    <button class="chip" [class.activo]="soloMios" (click)="soloMios = !soloMios; cargar()">👤 Asignados a mí</button>
  </div>
  <div class="filtros">
    <input type="search" placeholder="Buscar por título, descripción o código…" [(ngModel)]="buscar" (ngModelChange)="cargar()">
    @if (vista() === 'lista') {
      <select [(ngModel)]="estado" (ngModelChange)="cargar()"><option value="">Todos los estados</option><option value="ACTIVOS">Activos</option>
        <option>ABIERTO</option><option>EN_PROGRESO</option><option>RESUELTO</option><option>CERRADO</option></select>
    }
    <select [(ngModel)]="tipo" (ngModelChange)="cargar()"><option value="">Todos los tipos</option><option>SOLICITUD</option><option>INCIDENTE</option><option>REPOSICION</option><option>OTRO</option></select>
  </div>

  @if (vista() === 'tablero') {
    <div class="tablero">
      @for (e of estados; track e) {
        <div class="columna" [class.sobre]="sobre() === e" (dragover)="$event.preventDefault(); sobre.set(e)" (dragleave)="sobre.set('')" (drop)="soltar($event, e)">
          <h4><span>{{ e.replace('_', ' ') }}</span><span>{{ porEstado(e).length }}</span></h4>
          @for (t of porEstado(e); track t.id) {
            <div class="tarjeta p-{{t.prioridad}}" draggable="true" (dragstart)="arrastrar($event, t)" (click)="abrir(t.id)">
              <strong>{{ t.codigo }}</strong> · {{ t.titulo }}
              <div class="meta"><span class="insignia {{t.prioridad}}">{{ t.prioridad }}</span><span>{{ t.tipo }}</span></div>
              <div class="meta"><span>{{ t.responsable || 'Sin asignar' }}</span><span [class.sla-venc]="t.vencido">{{ sla(t) }}</span></div>
            </div>
          } @empty { <small class="sub">Sin tickets</small> }
        </div>
      }
    </div>
    <p class="sub">Arrastra una tarjeta a otra columna para cambiar su estado (solo el Administrador o el responsable asignado).</p>
  } @else {
    <div class="tabla-wrap"><table>
      <thead><tr><th>Código</th><th>Ticket</th><th>Tipo</th><th>Prioridad</th><th>Estado</th><th>Responsable</th><th>SLA</th><th></th></tr></thead>
      <tbody>
        @for (t of tickets(); track t.id) {
          <tr>
            <td><strong>{{ t.codigo }}</strong></td>
            <td>{{ t.titulo }}<br><small class="sub">{{ t.creador || 'Sistema' }} · {{ origen(t.origen) }}{{ t.corregido_ia ? ' · corregido' : '' }}</small></td>
            <td>{{ t.tipo }}</td>
            <td><span class="insignia {{t.prioridad}}">{{ t.prioridad }}</span></td>
            <td><span class="insignia {{t.estado}}">{{ t.estado }}</span></td>
            <td>{{ t.responsable || '—' }}</td>
            <td><span [class.sla-venc]="t.vencido">{{ sla(t) }}</span></td>
            <td class="acc"><button class="btn btn-chico" (click)="abrir(t.id)">Ver</button></td>
          </tr>
        } @empty { <tr><td colspan="8" class="vacio">No hay tickets con esos filtros.</td></tr> }
      </tbody></table></div>
  }
  }

  @if (form(); as f) {
    <app-modal titulo="Nuevo ticket" (cerrar)="form.set(null)">
      <p class="sub">Describe el problema o la solicitud con tus palabras. La IA propondrá el tipo y la prioridad (no escribas datos personales de clientes).</p>
      <div class="campo"><label>Título *</label><input [(ngModel)]="f.titulo" maxlength="120" placeholder="Ej.: Se acabó el jabón en barra"></div>
      <div class="campo"><label>Descripción</label><textarea rows="4" [(ngModel)]="f.descripcion" maxlength="2000"></textarea></div>
      <div class="campo"><label>Producto relacionado (opcional)</label><select [(ngModel)]="f.productoId"><option [ngValue]="null">— Ninguno —</option>
        @for (p of productos(); track p.id) { <option [ngValue]="p.id">{{ p.referencia }} · {{ p.nombre }}</option> }</select></div>
      <button class="btn btn-chico" (click)="sugerir()" [disabled]="sugiriendo()">🤖 {{ sugiriendo() ? 'Pensando…' : 'Ver qué sugiere la IA' }}</button>
      @if (sug(); as s) { <div class="sugerencia"><strong>{{ s.tipo }}</strong> · prioridad <span class="insignia {{s.prioridad}}">{{ s.prioridad }}</span> · atención en {{ s.slaHoras }} h<br><small>{{ s.justificacion }}</small></div> }
      <div pie><button class="btn" (click)="form.set(null)">Cancelar</button><button class="btn btn-primario" [disabled]="enviando()" (click)="crear()">{{ enviando() ? 'Creando…' : 'Crear ticket' }}</button></div>
    </app-modal>
  }

  @if (rev(); as r) {
    <app-modal titulo="🤖 Revisión de prioridades por la IA" [ancho]="true" (cerrar)="rev.set(null)">
      <p>La IA revisó {{ r.length }} ticket(s) activo(s) (las alertas automáticas de stock no se tocan) considerando su texto, su antigüedad y si ya venció su tiempo límite. Marca los cambios que quieres aplicar.</p>
      <div class="rev-lista">
        @for (x of r; track x.id) {
          <div class="rev-fila">
            <div class="rev-check">@if (x.cambia) { <input type="checkbox" [checked]="elegidos().has(x.id)" (change)="alternar(x.id)"> }</div>
            <div class="rev-cuerpo"><strong>{{ x.codigo }}</strong> {{ x.titulo }} @if (x.vencido) { <span class="insignia vencido">vencido</span> }
              @if (x.cambia) { <br><small class="sub">{{ x.motivo }}</small> }</div>
            <div class="rev-cambio">
              <div><small class="sub">Ahora:</small> {{ x.actual.tipo }} · <span class="insignia {{x.actual.prioridad}}">{{ x.actual.prioridad }}</span></div>
              @if (x.cambia) { <div><small class="sub">IA sugiere:</small> {{ x.sugerido.tipo }} · <span class="insignia {{x.sugerido.prioridad}}">{{ x.sugerido.prioridad }}</span></div> }
              @else { <div>✅ <small class="sub">La prioridad está bien</small></div> }
            </div>
          </div>
        } @empty { <p class="vacio-graf">No hay tickets activos para revisar.</p> }
      </div>
      <div pie><button class="btn" (click)="rev.set(null)">Cerrar</button>
        <button class="btn btn-primario" [disabled]="!elegidos().size" (click)="aplicar(r)">Aplicar {{ elegidos().size }} cambio(s)</button></div>
    </app-modal>
  }

  @if (det(); as d) {
    <app-modal [titulo]="d.codigo + ' — ' + d.titulo" [ancho]="true" (cerrar)="det.set(null)">
      <p>{{ d.descripcion || 'Sin descripción.' }}</p>
      <ul class="lista-simple">
        <li><span>Creado por</span><strong>{{ d.creador || 'Sistema' }} · {{ d.creado | fecha }}</strong></li>
        <li><span>Clasificación</span><strong>{{ d.tipo }} · {{ d.prioridad }} <small class="sub">({{ origen(d.origen) }}{{ d.corregido_ia ? ', corregida por el Administrador' : '' }})</small></strong></li>
        @if (d.ia_justificacion) { <li><span>Justificación de la IA</span><span class="sub">{{ d.ia_justificacion }}</span></li> }
        @if (d.producto_referencia) { <li><span>Producto</span><strong>{{ d.producto_referencia }} · {{ d.producto_nombre }}</strong></li> }
        <li><span>Estado</span><span class="insignia {{d.estado}}">{{ d.estado }}</span></li>
        <li><span>SLA</span><strong [class.sla-venc]="d.vencido">{{ d.sla_horas }} h · {{ sla(d) }}</strong></li>
        @if (d.resuelto) { <li><span>Resuelto</span><strong>{{ d.resuelto | fecha }}</strong></li> }
        <li><span>Responsable</span><strong>{{ d.responsable || 'Sin asignar' }}</strong></li>
      </ul>

      @if (auth.puede('gestionarTickets')) {
        <div class="form-fila">
          <div class="campo"><label>Tipo</label><select [(ngModel)]="cls.tipo"><option>SOLICITUD</option><option>INCIDENTE</option><option>REPOSICION</option><option>OTRO</option></select></div>
          <div class="campo"><label>Prioridad</label><select [(ngModel)]="cls.prioridad"><option>CRITICA</option><option>ALTA</option><option>MEDIA</option><option>BAJA</option></select></div>
          <div class="campo"><label>&nbsp;</label><button class="btn" (click)="corregir(d)">Corregir clasificación</button></div>
        </div>
        <div class="form-fila">
          <div class="campo"><label>Responsable</label><select [(ngModel)]="resp">
            @for (u of usuarios(); track u.id) { <option [ngValue]="u.id">{{ u.nombre }} ({{ u.rol }})</option> }</select></div>
          <div class="campo"><label>&nbsp;</label><button class="btn" (click)="asignar(d)">Asignar</button></div>
        </div>
      }

      @if (d.transiciones?.length && (auth.puede('gestionarTickets') || d.responsable_id === auth.usuario()?.id)) {
        <div class="campo"><label>Cambiar estado (nota opcional)</label><input [(ngModel)]="nota" placeholder="Qué se hizo / motivo"></div>
        <div class="acciones">@for (e of d.transiciones; track e) { <button class="btn btn-chico" (click)="estadoA(d, e)">→ {{ e }}</button> }</div>
      }

      <h4>Comentarios</h4>
      <div class="hilo">@for (c of d.comentarios; track c.id) { <div><strong>{{ c.usuario || 'Sistema' }}</strong> <small class="sub">{{ c.fecha | fecha }}</small><br>{{ c.texto }}</div> }
        @empty { <span class="sub">Sin comentarios.</span> }</div>
      <div class="campo"><input [(ngModel)]="comentario" placeholder="Escribir un comentario…" (keydown.enter)="comentar(d)"></div>

      @if (d.historial?.length) {
        <h4>Historial</h4>
        <ul class="lista-simple">@for (h of d.historial; track $index) {
          <li><span>{{ h.fecha | fecha }} · {{ h.usuario_nombre || 'Sistema' }}</span><span><strong>{{ h.accion }}</strong>@if (h.valor_anterior || h.valor_nuevo) { : {{ h.valor_anterior ?? '—' }} → {{ h.valor_nuevo ?? '—' }} }</span></li> }</ul>
      }
      <div pie><button class="btn" (click)="det.set(null)">Cerrar</button><button class="btn btn-primario" (click)="comentar(d)">Comentar</button></div>
    </app-modal>
  }`
})
export class TicketsComponent implements OnInit {
  private api = inject(Api);
  auth = inject(Auth);
  estados = ESTADOS; prioridades = PRIORIDADES;
  tickets = signal<any[]>([]); ind = signal<any>(null); productos = signal<any[]>([]); usuarios = signal<any[]>([]);
  form = signal<any>(null); det = signal<any>(null); rev = signal<any[] | null>(null); sug = signal<any>(null);
  enviando = signal(false); sugiriendo = signal(false); revisando = signal(false); sobre = signal(''); vista = signal<'tablero' | 'lista' | 'graficas'>('tablero');
  elegidos = signal<Set<number>>(new Set());
  buscar = ''; estado = 'ACTIVOS'; tipo = ''; prioridad = ''; soloVencidos = false; soloMios = false;
  cls = { tipo: 'OTRO', prioridad: 'MEDIA' }; resp: number | null = null; nota = ''; comentario = '';
  private arrastrado: any = null;

  /** Conteo por prioridad de los tickets activos cargados. */
  conteo = computed(() => {
    const c: Record<string, number> = { CRITICA: 0, ALTA: 0, MEDIA: 0, BAJA: 0 };
    for (const t of this.todos()) if (['ABIERTO', 'EN_PROGRESO'].includes(t.estado)) c[t.prioridad]++;
    return c;
  });
  vencidosN = computed(() => this.todos().filter(t => t.vencido).length);
  private todos = signal<any[]>([]);

  origen(o: string) { return ORIGEN[o] ?? o; }
  porEstado(e: string) { return this.tickets().filter(t => t.estado === e); }
  sla(t: any) {
    if (t.resuelto) return 'resuelto en ' + this.horas(t.horas_abierto);
    const h = t.horas_restantes;
    return h == null ? '' : h < 0 ? 'vencido hace ' + this.horas(-h) : 'vence en ' + this.horas(h);
  }
  private horas(h: number) { return h < 1 ? Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? (Math.round(h * 10) / 10) + ' h' : Math.round(h / 24) + ' días'; }

  async ngOnInit() {
    this.productos.set(await this.api.get('/productos'));
    if (this.auth.puede('gestionarTickets')) this.usuarios.set(await this.api.datos('/tickets/responsables'));
    await this.cargar();
  }
  ir(v: 'tablero' | 'lista' | 'graficas') { this.vista.set(v); if (v !== 'graficas') this.cargar(); }
  filtrarPrioridad(p: string) { this.prioridad = this.prioridad === p ? '' : p; this.cargar(); }
  async cargar() {
    const estado = this.vista() === 'tablero' ? '' : this.estado;
    const lista = await this.api.datos('/tickets', { buscar: this.buscar, estado, tipo: this.tipo, prioridad: this.prioridad, vencidos: this.soloVencidos, responsableId: this.soloMios ? this.auth.usuario()?.id : '' });
    this.tickets.set(lista);
    // Los contadores de prioridad se calculan sin el filtro de prioridad
    this.todos.set(this.prioridad ? await this.api.datos('/tickets', { buscar: this.buscar, tipo: this.tipo, vencidos: this.soloVencidos, responsableId: this.soloMios ? this.auth.usuario()?.id : '' }) : lista);
    if (this.auth.puede('gestionarTickets')) this.ind.set(await this.api.datos('/tickets/indicadores'));
  }

  // ---- Tablero (arrastrar y soltar) ----
  arrastrar(ev: DragEvent, t: any) { this.arrastrado = t; ev.dataTransfer?.setData('text/plain', String(t.id)); }
  async soltar(ev: DragEvent, estado: string) {
    ev.preventDefault(); this.sobre.set('');
    const t = this.arrastrado; this.arrastrado = null;
    if (!t || t.estado === estado) return;
    const r = await this.api.post(`/tickets/${t.id}/estado`, { estado });
    if (r) this.cargar();
  }

  // ---- Crear ----
  nuevo() { this.sug.set(null); this.form.set({ titulo: '', descripcion: '', productoId: null }); }
  async sugerir() {
    const f = this.form(); if (!f) return;
    this.sugiriendo.set(true);
    const r = await this.api.post('/tickets/sugerencia', { titulo: f.titulo, descripcion: f.descripcion }, true);
    this.sugiriendo.set(false);
    this.sug.set(r?.datos ?? null);
  }
  async crear() {
    this.enviando.set(true);
    const r = await this.api.post('/tickets', this.form());
    this.enviando.set(false);
    if (r) { this.form.set(null); this.cargar(); }
  }

  // ---- Revisión de prioridades por la IA ----
  async revisar() {
    this.revisando.set(true);
    const r = await this.api.post('/tickets/revision-ia', {}, true);
    this.revisando.set(false);
    if (!r) return;
    const lista: any[] = r.datos;
    this.elegidos.set(new Set(lista.filter(x => x.cambia).map(x => x.id)));
    this.rev.set(lista);
  }
  alternar(id: number) { this.elegidos.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  async aplicar(lista: any[]) {
    const cambios = lista.filter(x => this.elegidos().has(x.id)).map(x => ({ id: x.id, tipo: x.sugerido.tipo, prioridad: x.sugerido.prioridad, motivo: x.motivo }));
    const r = await this.api.post('/tickets/revision-ia/aplicar', { cambios });
    if (r) { this.rev.set(null); this.cargar(); }
  }

  // ---- Detalle ----
  async abrir(id: number) { this.mostrar(await this.api.datos('/tickets/' + id)); }
  private mostrar(d: any) { this.det.set(d); this.cls = { tipo: d.tipo, prioridad: d.prioridad }; this.resp = d.responsable_id; this.nota = ''; this.comentario = ''; }
  private async refrescar(r: any, id: number) { if (r) { this.mostrar(await this.api.datos('/tickets/' + id)); this.cargar(); } }
  async corregir(d: any) { this.refrescar(await this.api.put(`/tickets/${d.id}/clasificacion`, this.cls), d.id); }
  async asignar(d: any) { this.refrescar(await this.api.post(`/tickets/${d.id}/asignar`, { responsableId: this.resp }), d.id); }
  async estadoA(d: any, estado: string) { this.refrescar(await this.api.post(`/tickets/${d.id}/estado`, { estado, nota: this.nota }), d.id); }
  async comentar(d: any) {
    if (!this.comentario.trim()) return;
    this.refrescar(await this.api.post(`/tickets/${d.id}/comentarios`, { texto: this.comentario }, true), d.id);
  }
}
