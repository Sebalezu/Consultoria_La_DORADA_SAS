import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Api } from '../core/api.service';

const C = 2 * Math.PI * 40; // circunferencia del donut (r = 40)
const COL_ESTADO: Record<string, string> = { ABIERTO: '#2563eb', EN_PROGRESO: '#f59e0b', RESUELTO: '#16a34a', CERRADO: '#6b7280' };
const COL_PRIO: Record<string, string> = { CRITICA: '#dc2626', ALTA: '#f59e0b', MEDIA: '#2563eb', BAJA: '#9ca3af' };
const COL_TIPO: Record<string, string> = { SOLICITUD: '#7c3aed', INCIDENTE: '#dc2626', REPOSICION: '#0891b2', OTRO: '#9ca3af' };
const COL_ORIGEN: Record<string, string> = { IA: '#7c3aed', REGLAS: '#0891b2', MANUAL: '#6b7280', AUTOMATICO: '#f59e0b' };
const NOM_ESTADO: Record<string, string> = { ABIERTO: 'Abierto', EN_PROGRESO: 'En progreso', RESUELTO: 'Resuelto', CERRADO: 'Cerrado' };
const NOM_PRIO: Record<string, string> = { CRITICA: 'Crítica', ALTA: 'Alta', MEDIA: 'Media', BAJA: 'Baja' };
const NOM_TIPO: Record<string, string> = { SOLICITUD: 'Solicitud', INCIDENTE: 'Incidente', REPOSICION: 'Reposición', OTRO: 'Otro' };
const NOM_ORIGEN: Record<string, string> = { IA: 'IA', REGLAS: 'Reglas', MANUAL: 'Manual', AUTOMATICO: 'Automático (stock)' };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

interface Item { label: string; valor: number; color: string; }

@Component({
  selector: 'app-tickets-graficas',
  template: `
  <div class="rango">
    <strong>Evolución diaria:</strong>
    @for (d of rangos; track d) { <button class="chip" [class.activo]="dias() === d" (click)="cargar(d)">{{ d }} días</button> }
    <button class="btn btn-chico" (click)="cargar(dias())">↻ Actualizar</button>
  </div>

  @if (d(); as e) {
    @if (e.totales.total === 0) { <div class="grafica"><p class="vacio-graf">Aún no hay tickets para graficar. Crea el primero desde «＋ Nuevo ticket».</p></div> }
    @else {
      <div class="graficas">
        <!-- Estados -->
        <div class="grafica"><h4>Tickets por estado</h4><p class="sub">Dónde están hoy todos los tickets</p>
          <div class="donut-fila">
            <svg viewBox="0 0 120 120" role="img" aria-label="Tickets por estado">
              <circle cx="60" cy="60" r="40" fill="none" stroke="#e5e7eb" stroke-width="18"/>
              @for (a of estados().arcos; track a.label) { <circle cx="60" cy="60" r="40" fill="none" [attr.stroke]="a.color" stroke-width="18" [attr.stroke-dasharray]="a.dash" [attr.stroke-dashoffset]="a.offset" transform="rotate(-90 60 60)"><title>{{ a.label }}: {{ a.valor }} ({{ a.pct }}%)</title></circle> }
              <text x="60" y="58" text-anchor="middle" font-size="20" font-weight="700">{{ estados().total }}</text>
              <text x="60" y="73" text-anchor="middle" font-size="9">tickets</text>
            </svg>
            <div class="leyenda">@for (a of estados().arcos; track a.label) { <div><span class="punto" [style.background]="a.color"></span>{{ a.label }}: <strong>{{ a.valor }}</strong> ({{ a.pct }}%)</div> }</div>
          </div></div>

        <!-- Prioridad -->
        <div class="grafica"><h4>Tickets activos por prioridad</h4><p class="sub">Abiertos y en progreso · el número pequeño es el total histórico</p>
          <svg viewBox="0 0 300 190" role="img" aria-label="Tickets activos por prioridad">
            <line x1="20" y1="150" x2="290" y2="150" stroke="#d1d5db"/>
            @for (b of barrasPrio(); track b.label) {
              <rect [attr.x]="b.x" [attr.y]="b.y" width="46" [attr.height]="b.h" rx="5" [attr.fill]="b.color"><title>{{ b.label }}: {{ b.valor }} activos de {{ b.total }} en total</title></rect>
              <text [attr.x]="b.x + 23" [attr.y]="b.y - 6" text-anchor="middle" font-size="14" font-weight="700">{{ b.valor }}</text>
              <text [attr.x]="b.x + 23" y="167" text-anchor="middle" font-size="12">{{ b.label }}</text>
              <text [attr.x]="b.x + 23" y="181" text-anchor="middle" font-size="10" fill="#6b7280">total {{ b.total }}</text>
            }
          </svg></div>

        <!-- Tipo -->
        <div class="grafica"><h4>Tickets por tipo</h4><p class="sub">Qué se está pidiendo o reportando</p>
          <div class="donut-fila">
            <svg viewBox="0 0 120 120" role="img" aria-label="Tickets por tipo">
              <circle cx="60" cy="60" r="40" fill="none" stroke="#e5e7eb" stroke-width="18"/>
              @for (a of tipos().arcos; track a.label) { <circle cx="60" cy="60" r="40" fill="none" [attr.stroke]="a.color" stroke-width="18" [attr.stroke-dasharray]="a.dash" [attr.stroke-dashoffset]="a.offset" transform="rotate(-90 60 60)"><title>{{ a.label }}: {{ a.valor }} ({{ a.pct }}%)</title></circle> }
              <text x="60" y="64" text-anchor="middle" font-size="20" font-weight="700">{{ tipos().total }}</text>
            </svg>
            <div class="leyenda">@for (a of tipos().arcos; track a.label) { <div><span class="punto" [style.background]="a.color"></span>{{ a.label }}: <strong>{{ a.valor }}</strong> ({{ a.pct }}%)</div> }</div>
          </div></div>

        <!-- Cumplimiento -->
        <div class="grafica"><h4>Cumplimiento y calidad</h4><p class="sub">Qué tan bien atendemos y qué tan bien acierta la IA</p>
          <div class="anillos">
            <div class="anillo"><svg viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="40" fill="none" stroke="#e5e7eb" stroke-width="13"/>
              @if (slaPct() !== null) { <circle cx="60" cy="60" r="40" fill="none" [attr.stroke]="color(slaPct())" stroke-width="13" stroke-linecap="round" [attr.stroke-dasharray]="anillo(slaPct())" transform="rotate(-90 60 60)"/> }
              <text x="60" y="67" text-anchor="middle" font-size="22" font-weight="700">{{ slaPct() === null ? '—' : slaPct() + '%' }}</text></svg>
              Resueltos dentro del SLA<br><small>{{ e.sla.dentro }} a tiempo · {{ e.sla.fuera }} tarde</small></div>
            <div class="anillo"><svg viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="40" fill="none" stroke="#e5e7eb" stroke-width="13"/>
              @if (iaPct() !== null) { <circle cx="60" cy="60" r="40" fill="none" [attr.stroke]="color(iaPct())" stroke-width="13" stroke-linecap="round" [attr.stroke-dasharray]="anillo(iaPct())" transform="rotate(-90 60 60)"/> }
              <text x="60" y="67" text-anchor="middle" font-size="22" font-weight="700">{{ iaPct() === null ? '—' : iaPct() + '%' }}</text></svg>
              Aciertos de la IA (sin corrección)<br><small>{{ e.ia.sinCorreccion }} de {{ e.ia.total }} clasificaciones</small></div>
            <div class="anillo"><svg viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="40" fill="none" stroke="#e5e7eb" stroke-width="13"/>
              @if (vigentesPct() !== null) { <circle cx="60" cy="60" r="40" fill="none" [attr.stroke]="color(vigentesPct())" stroke-width="13" stroke-linecap="round" [attr.stroke-dasharray]="anillo(vigentesPct())" transform="rotate(-90 60 60)"/> }
              <text x="60" y="67" text-anchor="middle" font-size="22" font-weight="700">{{ vigentesPct() === null ? '—' : vigentesPct() + '%' }}</text></svg>
              Activos dentro de su plazo<br><small>{{ e.totales.vencidos }} vencidos de {{ e.totales.activos }} activos</small></div>
          </div></div>

        <!-- Línea diaria -->
        <div class="grafica ancha"><h4>Tickets creados y resueltos por día</h4><p class="sub">Últimos {{ e.dias }} días</p>
          <svg viewBox="0 0 640 230" role="img" aria-label="Tickets creados y resueltos por día">
            @for (t of linea().ticks; track t.y) { <line x1="40" [attr.y1]="t.y" x2="625" [attr.y2]="t.y" stroke="#eef0f3"/><text x="34" [attr.y]="t.y + 4" text-anchor="end" font-size="10" fill="#6b7280">{{ t.v }}</text> }
            <polygon [attr.points]="linea().areaCreados" fill="#2563eb" fill-opacity="0.10"/>
            <polyline [attr.points]="linea().creados" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linejoin="round"/>
            <polyline [attr.points]="linea().resueltos" fill="none" stroke="#16a34a" stroke-width="2.5" stroke-linejoin="round"/>
            @for (p of linea().puntos; track p.x) {
              <circle [attr.cx]="p.x" [attr.cy]="p.yc" r="3.5" fill="#2563eb"><title>{{ p.fecha }}: {{ p.c }} creados</title></circle>
              <circle [attr.cx]="p.x" [attr.cy]="p.yr" r="3.5" fill="#16a34a"><title>{{ p.fecha }}: {{ p.r }} resueltos</title></circle>
            }
            @for (l of linea().etiquetas; track l.x) { <text [attr.x]="l.x" y="205" text-anchor="middle" font-size="10" fill="#6b7280">{{ l.t }}</text> }
            <rect x="40" y="216" width="10" height="10" rx="2" fill="#2563eb"/><text x="55" y="225" font-size="11">Creados</text>
            <rect x="120" y="216" width="10" height="10" rx="2" fill="#16a34a"/><text x="135" y="225" font-size="11">Resueltos</text>
          </svg></div>

        <!-- Tiempo de resolución -->
        <div class="grafica"><h4>Tiempo promedio de resolución</h4><p class="sub">Horas reales vs. la meta (SLA) de cada prioridad</p>
          @if (tiempos().hay) {
            <svg viewBox="0 0 320 190" role="img" aria-label="Tiempo de resolución por prioridad">
              @for (f of tiempos().filas; track f.label) {
                <text x="2" [attr.y]="f.y + 17" font-size="12">{{ f.label }}</text>
                <rect x="56" [attr.y]="f.y + 4" width="190" height="18" rx="4" fill="#f3f4f6"/>
                @if (f.horas !== null) { <rect x="56" [attr.y]="f.y + 4" [attr.width]="f.w" height="18" rx="4" [attr.fill]="f.horas > f.sla ? '#dc2626' : '#16a34a'"><title>{{ f.label }}: {{ f.horas }} h promedio (meta {{ f.sla }} h), {{ f.n }} resueltos</title></rect> }
                <line [attr.x1]="f.meta" [attr.y1]="f.y" [attr.x2]="f.meta" [attr.y2]="f.y + 26" stroke="#111827" stroke-width="2" stroke-dasharray="3 2"><title>Meta {{ f.sla }} h</title></line>
                <text x="316" [attr.y]="f.y + 12" text-anchor="end" font-size="11" font-weight="700" [attr.fill]="f.horas !== null && f.horas > f.sla ? '#dc2626' : '#374151'">{{ f.horas === null ? 'sin datos' : f.horas + ' h' }}</text>
                <text x="316" [attr.y]="f.y + 24" text-anchor="end" font-size="9.5" fill="#6b7280">meta {{ f.sla }} h</text>
              }
              <text x="2" y="172" font-size="10" fill="#6b7280">Línea punteada = meta (SLA).</text>
              <text x="2" y="185" font-size="10" fill="#6b7280">Verde: cumple · Rojo: se pasa de la meta.</text>
            </svg>
          } @else { <p class="vacio-graf">Todavía no hay tickets resueltos para calcular tiempos.</p> }</div>

        <!-- Carga por responsable -->
        <div class="grafica"><h4>Carga de trabajo por responsable</h4><p class="sub">Tickets activos (en rojo, los vencidos)</p>
          @if (carga().length) {
            <svg [attr.viewBox]="'0 0 320 ' + (carga().length * 32 + 8)" role="img" aria-label="Carga por responsable">
              @for (f of carga(); track f.nombre) {
                <text x="2" [attr.y]="f.y + 15" font-size="11.5">{{ f.nombre }}</text>
                <rect x="138" [attr.y]="f.y + 3" [attr.width]="f.w" height="18" rx="4" fill="#2563eb"><title>{{ f.nombre }}: {{ f.activos }} activos, {{ f.vencidos }} vencidos</title></rect>
                @if (f.vencidos > 0) { <rect x="138" [attr.y]="f.y + 3" [attr.width]="f.wv" height="18" rx="4" fill="#dc2626"/> }
                <text [attr.x]="138 + f.w + 6" [attr.y]="f.y + 16" font-size="12" font-weight="700">{{ f.activos }}</text>
              }
            </svg>
          } @else { <p class="vacio-graf">No hay tickets activos.</p> }</div>

        <!-- Origen -->
        <div class="grafica"><h4>¿Quién clasifica los tickets?</h4><p class="sub">IA, reglas, manual o alertas automáticas de stock</p>
          <div class="donut-fila">
            <svg viewBox="0 0 120 120" role="img" aria-label="Origen de la clasificación">
              <circle cx="60" cy="60" r="40" fill="none" stroke="#e5e7eb" stroke-width="18"/>
              @for (a of origenes().arcos; track a.label) { <circle cx="60" cy="60" r="40" fill="none" [attr.stroke]="a.color" stroke-width="18" [attr.stroke-dasharray]="a.dash" [attr.stroke-dashoffset]="a.offset" transform="rotate(-90 60 60)"><title>{{ a.label }}: {{ a.valor }} ({{ a.pct }}%)</title></circle> }
              <text x="60" y="64" text-anchor="middle" font-size="20" font-weight="700">{{ origenes().total }}</text>
            </svg>
            <div class="leyenda">@for (a of origenes().arcos; track a.label) { <div><span class="punto" [style.background]="a.color"></span>{{ a.label }}: <strong>{{ a.valor }}</strong> ({{ a.pct }}%)</div> }</div>
          </div></div>

        <!-- Por mes -->
        <div class="grafica"><h4>Tickets creados por mes</h4><p class="sub">Últimos 6 meses</p>
          <svg viewBox="0 0 320 175" role="img" aria-label="Tickets por mes">
            <line x1="14" y1="140" x2="310" y2="140" stroke="#d1d5db"/>
            @for (b of meses(); track b.label) {
              <rect [attr.x]="b.x" [attr.y]="b.y" width="32" [attr.height]="b.h" rx="4" fill="#7c3aed"><title>{{ b.label }}: {{ b.valor }} tickets</title></rect>
              <text [attr.x]="b.x + 16" [attr.y]="b.y - 5" text-anchor="middle" font-size="12" font-weight="700">{{ b.valor }}</text>
              <text [attr.x]="b.x + 16" y="158" text-anchor="middle" font-size="11">{{ b.label }}</text>
            }
          </svg></div>
      </div>
    }
  } @else { <p class="vacio-graf">Cargando estadísticas…</p> }`
})
export class TicketsGraficasComponent implements OnInit {
  private api = inject(Api);
  rangos = [7, 14, 30, 90];
  dias = signal(14);
  d = signal<any>(null);

  async ngOnInit() { await this.cargar(14); }
  async cargar(dias: number) {
    this.dias.set(dias);
    this.d.set(await this.api.datos('/tickets/estadisticas', { dias }));
  }

  private donut(items: Item[]) {
    const total = items.reduce((a, i) => a + i.valor, 0); let acc = 0;
    const arcos = items.filter(i => i.valor > 0).map(i => {
      const len = (i.valor / total) * C; const a = { ...i, dash: `${len} ${C - len}`, offset: -acc, pct: Math.round((i.valor / total) * 100) };
      acc += len; return a;
    });
    return { total, arcos };
  }
  estados = computed(() => this.donut((this.d()?.porEstado ?? []).map((x: any) => ({ label: NOM_ESTADO[x.estado], valor: x.n, color: COL_ESTADO[x.estado] }))));
  tipos = computed(() => this.donut((this.d()?.porTipo ?? []).map((x: any) => ({ label: NOM_TIPO[x.tipo], valor: x.n, color: COL_TIPO[x.tipo] }))));
  origenes = computed(() => this.donut((this.d()?.porOrigen ?? []).map((x: any) => ({ label: NOM_ORIGEN[x.origen], valor: x.n, color: COL_ORIGEN[x.origen] }))));

  private pct(a: number, b: number) { return b > 0 ? Math.round((a / b) * 100) : null; }
  slaPct = computed(() => { const s = this.d()?.sla; return s ? this.pct(s.dentro, s.dentro + s.fuera) : null; });
  iaPct = computed(() => { const i = this.d()?.ia; return i ? this.pct(i.sinCorreccion, i.total) : null; });
  vigentesPct = computed(() => { const t = this.d()?.totales; return t ? this.pct(t.activos - t.vencidos, t.activos) : null; });
  anillo(p: number | null) { return `${((p ?? 0) / 100) * C} ${C}`; }
  color(p: number | null) { return p === null ? '#e5e7eb' : p >= 80 ? '#16a34a' : p >= 50 ? '#f59e0b' : '#dc2626'; }

  barrasPrio = computed(() => {
    const f: any[] = this.d()?.porPrioridad ?? []; const max = Math.max(1, ...f.map(x => x.activos));
    return f.map((x, i) => { const h = Math.round((x.activos / max) * 110); return { label: NOM_PRIO[x.prioridad], valor: x.activos, total: x.total, color: COL_PRIO[x.prioridad], x: 28 + i * 68, h, y: 150 - h }; });
  });

  linea = computed(() => {
    const f: any[] = this.d()?.porDia ?? []; const n = f.length;
    const max = Math.max(2, ...f.map(x => Math.max(x.creados, x.resueltos))), X0 = 50, X1 = 615, Y0 = 20, Y1 = 180;
    const x = (i: number) => n > 1 ? X0 + (i * (X1 - X0)) / (n - 1) : (X0 + X1) / 2, y = (v: number) => Y1 - (v / max) * (Y1 - Y0);
    const fmt = (s: string) => { const [, m, d] = s.split('-'); return `${Number(d)} ${MESES[Number(m) - 1]}`; };
    const paso = Math.max(1, Math.ceil(n / 8));
    const pts = (k: 'creados' | 'resueltos') => f.map((r, i) => `${x(i)},${y(r[k])}`).join(' ');
    const mitad = Math.ceil(max / 2);
    return {
      creados: pts('creados'), resueltos: pts('resueltos'), areaCreados: n ? `${x(0)},${Y1} ${pts('creados')} ${x(n - 1)},${Y1}` : '',
      puntos: f.map((r, i) => ({ x: x(i), yc: y(r.creados), yr: y(r.resueltos), c: r.creados, r: r.resueltos, fecha: fmt(r.dia) })),
      etiquetas: f.map((r, i) => ({ x: x(i), t: fmt(r.dia), i })).filter(l => l.i % paso === 0 || l.i === n - 1),
      ticks: [0, mitad, max].map(v => ({ v, y: y(v) }))
    };
  });

  tiempos = computed(() => {
    const f: any[] = this.d()?.tiempoPorPrioridad ?? []; const max = Math.max(1, ...f.map(x => Math.max(x.horas ?? 0, x.sla)));
    const px = (h: number) => (h / max) * 190;
    return { hay: f.some(x => x.horas !== null), filas: f.map((x, i) => ({ label: NOM_PRIO[x.prioridad], horas: x.horas, sla: x.sla, n: x.resueltos, y: i * 40 + 2, w: x.horas === null ? 0 : Math.max(3, px(x.horas)), meta: 56 + px(x.sla) })) };
  });

  carga = computed(() => {
    const f: any[] = this.d()?.cargaResponsable ?? []; const max = Math.max(1, ...f.map(x => x.activos));
    return f.map((x, i) => ({ nombre: x.responsable, activos: x.activos, vencidos: x.vencidos, y: i * 32 + 2, w: Math.max(4, (x.activos / max) * 150), wv: Math.max(2, (x.vencidos / max) * 150) }));
  });

  meses = computed(() => {
    const f: any[] = this.d()?.porMes ?? []; const max = Math.max(1, ...f.map(x => x.n));
    return f.map((x, i) => { const h = Math.max(x.n ? 4 : 0, Math.round((x.n / max) * 105)); return { label: MESES[Number(x.mes.split('-')[1]) - 1], valor: x.n, x: 22 + i * 48, h, y: 140 - h }; });
  });
}
