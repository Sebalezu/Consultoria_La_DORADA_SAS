import { ModeloLocalIA } from './ModeloLocalIA.js';
// CAPA 3: LÓGICA DE NEGOCIO - Clasificación y priorización de tickets asistida por IA (Documentos 01 y 02, Estrategia 1)
//
//  · IA GRATUITA POR DEFECTO: modelo local propio (ModeloLocalIA, Naive Bayes). No requiere clave ni internet
//    y aprende de las correcciones del Administrador.
//  · Opcional, un modelo de lenguaje (LLM) si hay clave en backend/.env (AI_PROVIDER=auto elige el primero disponible):
//      ANTHROPIC_API_KEY | GEMINI_API_KEY (gratis con límites) | OPENAI_API_KEY o GROQ_API_KEY (Groq tiene capa gratis) | OLLAMA_URL (local, gratis)
//      AI_PROVIDER = auto | local | anthropic | gemini | openai | ollama | none
//  · PRIVACIDAD: antes de enviar el texto a la IA se enmascaran datos personales (correos, teléfonos,
//    NIT/cédulas y nombres de clientes registrados). Nunca se envían datos personales de clientes.
//  · Si la IA no está configurada o falla (red, tiempo, respuesta inválida), NO se bloquea el ticket:
//    se clasifica con reglas de palabras clave (origen 'REGLAS') o con valores por defecto (origen 'MANUAL').
export const TIPOS = ['SOLICITUD', 'INCIDENTE', 'REPOSICION', 'OTRO'];
export const PRIORIDADES = ['BAJA', 'MEDIA', 'ALTA', 'CRITICA'];
/** Tiempos objetivo de atención (SLA) en horas, por prioridad. */
export const SLA_HORAS = { CRITICA: 4, ALTA: 8, MEDIA: 24, BAJA: 72 };

const PROMPT_SISTEMA = `Eres un asistente de soporte interno de una distribuidora de productos de aseo (La Dorada S.A.S.).
Clasifica el mensaje de un empleado (Administrador, Vendedor o Bodega) en UN tipo y UNA prioridad.
Tipos: SOLICITUD (pide algo: un cambio, un dato, una gestión), INCIDENTE (algo falla o está mal: error del sistema, producto dañado, diferencia de inventario), REPOSICION (falta o se agota mercancía y hay que comprar), OTRO.
Prioridades: CRITICA (impide vender o despachar ahora), ALTA (afecta la operación hoy), MEDIA (importante pero puede esperar), BAJA (mejora o consulta menor).
Responde SOLO con JSON válido, sin texto adicional ni markdown: {"tipo":"...","prioridad":"...","justificacion":"una frase corta en español"}`;

export class ClasificadorIAService {
  constructor({ ticketRepo, env = process.env, fetchFn = (...a) => fetch(...a) } = {}) {
    Object.assign(this, { ticketRepo, fetchFn });
    this.envBase = env;
    this.extra = {}; // configuración guardada desde la pantalla "Configurar IA" (tiene prioridad sobre .env)
  }
  get env() { return { ...this.envBase, ...this.extra }; }

  /** Proveedor activo: local (gratis, por defecto) | anthropic | gemini | openai | ollama | none (solo reglas). */
  proveedor() {
    const e = this.env, p = String(e.AI_PROVIDER || 'auto').toLowerCase();
    const tiene = { anthropic: !!e.ANTHROPIC_API_KEY, gemini: !!e.GEMINI_API_KEY, openai: !!(e.OPENAI_API_KEY || e.GROQ_API_KEY), ollama: !!e.OLLAMA_URL };
    if (p === 'none') return 'none';
    if (p === 'local') return 'local';
    if (tiene[p]) return p;
    if (p !== 'auto') return 'local';
    return ['anthropic', 'gemini', 'openai', 'ollama'].find(k => tiene[k]) || 'local';
  }
  /** ¿Hay un modelo de lenguaje (LLM) disponible además del modelo local? */
  hayLLM() { return ['anthropic', 'gemini', 'openai', 'ollama'].includes(this.proveedor()); }

  /** Enmascara datos personales antes de enviar texto a un modelo externo. */
  async enmascarar(texto) {
    let t = String(texto || '').slice(0, 1500);
    try {
      const nombres = (await this.ticketRepo.nombresClientes()).map(c => c.nombre).filter(n => n && n.length >= 3).sort((a, b) => b.length - a.length);
      for (const n of nombres) t = t.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[CLIENTE]');
    } catch { /* si falla la consulta, igual se aplican las demás máscaras */ }
    return t
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[CORREO]')
      .replace(/\b\d{1,3}(\.\d{3}){2}(-\d)?\b/g, '[DOCUMENTO]')
      .replace(/(\+?\d[\d\s().-]{6,}\d)/g, '[NUMERO]');
  }

  /** Modelo local entrenado con los ejemplos base + correcciones del Administrador. */
  async clasificarLocal(texto) {
    let extra = [];
    try { extra = (await this.ticketRepo.ejemplosCorregidos()).map(r => ({ texto: `${r.titulo}. ${r.descripcion || ''}`, tipo: r.tipo, prioridad: r.prioridad })); } catch { /* sin aprendizaje */ }
    const r = new ModeloLocalIA(extra).clasificar(texto);
    const reglas = this.clasificarPorReglas(texto);
    // Si el modelo tiene poca confianza o no reconoce palabras, se apoya en las reglas de palabras clave.
    const seguroT = r.conocido > 0 && r.confTipo >= 0.45, seguroP = r.conocido > 0 && r.confPrioridad >= 0.45;
    const tipo = seguroT ? r.tipo : reglas.tipo, prioridad = seguroP ? r.prioridad : reglas.prioridad;
    const pct = x => Math.round(x * 100) + '%';
    return { tipo, prioridad, origen: 'IA',
      justificacion: `IA local gratuita: tipo ${tipo} (${seguroT ? pct(r.confTipo) : 'reglas'}), prioridad ${prioridad} (${seguroP ? pct(r.confPrioridad) : 'reglas'})${extra.length ? ` · aprendió de ${extra.length} corrección(es)` : ''}.` };
  }

  /** Devuelve { tipo, prioridad, justificacion, origen: 'IA' | 'REGLAS' | 'MANUAL' }. Nunca lanza. */
  async clasificar(titulo, descripcion) {
    const texto = `${titulo || ''}. ${descripcion || ''}`.trim();
    const prov = this.proveedor();
    if (this.hayLLM()) {
      try {
        const limpio = await this.enmascarar(texto);
        const v = this.#validar(this.#extraerJSON(await this.completar(PROMPT_SISTEMA, limpio, 200)));
        if (v) return { ...v, origen: 'IA' };
      } catch (e) { console.warn('[IA] Modelo externo no disponible, se usa la IA local:', e.message); }
    }
    if (prov !== 'none') { try { return await this.clasificarLocal(texto); } catch (e) { console.warn('[IA] Modelo local falló:', e.message); } }
    try { return { ...this.clasificarPorReglas(texto), origen: 'REGLAS' }; }
    catch { return { tipo: 'OTRO', prioridad: 'MEDIA', justificacion: 'Sin clasificación automática.', origen: 'MANUAL' }; }
  }

  #validar(r) {
    const tipo = String(r?.tipo || '').toUpperCase(), prioridad = String(r?.prioridad || '').toUpperCase().replace('CRÍTICA', 'CRITICA');
    if (!TIPOS.includes(tipo) || !PRIORIDADES.includes(prioridad)) return null;
    return { tipo, prioridad, justificacion: String(r.justificacion || '').slice(0, 300) };
  }

  #extraerJSON(texto) {
    const m = String(texto || '').match(/\{[\s\S]*\}/);
    if (!m) throw new Error('La IA no devolvió JSON');
    return JSON.parse(m[0]);
  }

  /** Llamada al modelo de lenguaje configurado. `mensajes` = texto o historial [{role:'user'|'assistant', content}]. Devuelve texto; lanza si falla. */
  async completar(sistema, mensajes, maxTokens = 600) {
    const e = this.env, prov = this.proveedor(), ms = Number(e.AI_TIMEOUT_MS) || (prov === 'ollama' ? 30000 : 15000), signal = AbortSignal.timeout(ms);
    // Normaliza: empieza con el usuario, alterna roles y une mensajes consecutivos del mismo rol.
    const lista = (typeof mensajes === 'string' ? [{ role: 'user', content: mensajes }] : mensajes)
      .filter(m => m && m.content && (m.role === 'user' || m.role === 'assistant')).map(m => ({ role: m.role, content: String(m.content) }));
    const msgs = [];
    for (const m of lista) { if (!msgs.length && m.role !== 'user') continue; if (msgs.at(-1)?.role === m.role) msgs.at(-1).content += '\n' + m.content; else msgs.push({ ...m }); }
    if (!msgs.length) throw new Error('Mensaje vacío');
    const post = async (url, headers, body) => {
      const res = await this.fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
      if (!res.ok) {
        let det = ''; try { det = (await res.json())?.error?.message || ''; } catch { /* sin detalle */ }
        throw new Error(`${prov} respondió ${res.status}${det ? ': ' + String(det).slice(0, 200) : ''}`);
      }
      return res.json();
    };
    if (prov === 'anthropic') {
      const d = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': e.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        { model: e.AI_MODEL || 'claude-haiku-5-5', max_tokens: maxTokens, system: sistema, messages: msgs });
      return (d.content || []).map(c => c.text || '').join('');
    }
    if (prov === 'gemini') {
      const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${e.GEMINI_MODEL || 'gemini-2.5-flash'}:generateContent`, { 'x-goog-api-key': e.GEMINI_API_KEY },
        { systemInstruction: { parts: [{ text: sistema }] }, contents: msgs.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { maxOutputTokens: maxTokens, temperature: 0.4 } });
      return (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    }
    if (prov === 'openai') { // Groq y cualquier API compatible con OpenAI
      const base = String(e.OPENAI_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, '');
      const d = await post(base + '/chat/completions', { authorization: 'Bearer ' + (e.OPENAI_API_KEY || e.GROQ_API_KEY) },
        { model: e.OPENAI_MODEL || e.GROQ_MODEL || 'llama-3.3-70b-versatile', max_tokens: maxTokens, temperature: 0.4, messages: [{ role: 'system', content: sistema }, ...msgs] });
      return d.choices?.[0]?.message?.content || '';
    }
    if (prov === 'ollama') {
      const d = await post(String(e.OLLAMA_URL).replace(/\/$/, '') + '/api/chat', {},
        { model: e.OLLAMA_MODEL || 'llama3.2', stream: false, messages: [{ role: 'system', content: sistema }, ...msgs] });
      return d.message?.content || '';
    }
    throw new Error('No hay modelo de lenguaje configurado');
  }

  /**
   * Revisión de un ticket existente: vuelve a clasificar su texto y, si ya venció su SLA, sube una prioridad.
   * ticket: { titulo, descripcion, tipo, prioridad, vencido, horas_abierto }.  No lanza.
   */
  async revisarTicket(ticket) {
    const c = await this.clasificar(ticket.titulo, ticket.descripcion);
    let prioridad = c.prioridad, motivo = c.justificacion;
    if (ticket.vencido && PRIORIDADES.indexOf(prioridad) < PRIORIDADES.length - 1) {
      prioridad = PRIORIDADES[PRIORIDADES.indexOf(prioridad) + 1];
      motivo += ` Se sube a ${prioridad} porque el ticket ya superó su tiempo límite (SLA).`;
    }
    return { tipo: c.tipo, prioridad, motivo, origen: c.origen };
  }

  /** Respaldo sin IA: palabras clave. Se marca como origen 'REGLAS' (no cuenta como clasificación de la IA). */
  clasificarPorReglas(texto) {
    const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const tiene = re => re.test(t);
    let tipo = 'OTRO';
    if (tiene(/agot|sin stock|se acab|no quedan|quedan pocas|reponer|reposicion|falta(n)? (producto|mercancia|stock)|hace falta|escasea/)) tipo = 'REPOSICION';
    else if (tiene(/error|falla|fallo|no funciona|no carga|no abre|danad|roto|derram|diferencia|no cuadra|equivoc|problema|caid[oa]|bloquead/)) tipo = 'INCIDENTE';
    else if (tiene(/solicit|necesito|necesitamos|quisiera|por favor|pedir|cambiar|cambio de|agregar|habilitar|crear/)) tipo = 'SOLICITUD';
    let prioridad = 'MEDIA';
    if (tiene(/no es urgente|sin urgencia|sin prisa|sin afan|cuando (pueda|puedan|tengan tiempo)|mas adelante|opcional|solo una idea/)) prioridad = 'BAJA';
    else if (tiene(/no (puedo|podemos) (vender|despachar|facturar)|sistema caid|todo parado|bloquead|critico|emergencia/)) prioridad = 'CRITICA';
    else if (tiene(/urgente|inmediat|hoy|ya mismo|cuanto antes|agot|sin stock|cliente esperando/)) prioridad = 'ALTA';
    else if (tiene(/sugerencia|mejora|consulta|duda|pregunta|cosmetic|felicit|gracias/)) prioridad = 'BAJA';
    return { tipo, prioridad, justificacion: 'Clasificación por palabras clave (IA no disponible).' };
  }
}
