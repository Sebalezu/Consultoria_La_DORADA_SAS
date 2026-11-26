// CAPA 3: LÓGICA DE NEGOCIO - Configuración de la IA desde la aplicación (solo Administrador)
// Guarda el proveedor y las claves en la tabla `configuracion`. Las claves NUNCA se devuelven completas (solo los últimos 4 caracteres).
import { ResultadoOperacion } from '../capa1_dominio/ResultadoOperacion.js';

const R = ResultadoOperacion;
const PROVEEDORES = ['auto', 'local', 'gemini', 'openai', 'ollama', 'anthropic', 'none'];
const CLAVES = { gemini: 'GEMINI_API_KEY', groq: 'GROQ_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const MODELO = { gemini: 'GEMINI_MODEL', openai: 'GROQ_MODEL', ollama: 'OLLAMA_MODEL', anthropic: 'AI_MODEL' };
const PERMITIDAS = ['AI_PROVIDER', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'OLLAMA_URL', 'GEMINI_MODEL', 'GROQ_MODEL', 'OLLAMA_MODEL', 'AI_MODEL'];
const oculta = k => (k ? '••••••' + String(k).slice(-4) : '');

export class IAConfigService {
  constructor({ configRepo, clasificador, seguridad, auditoria }) { Object.assign(this, { configRepo, clasificador, seguridad, auditoria }); }

  /** Carga la configuración guardada (se llama al iniciar el servidor). */
  async cargar() {
    const todo = await this.configRepo.todos();
    this.clasificador.extra = Object.fromEntries(Object.entries(todo).filter(([k]) => PERMITIDAS.includes(k)));
  }

  #vista() {
    const e = this.clasificador.env, prov = this.clasificador.proveedor();
    return {
      activo: prov, seleccionado: e.AI_PROVIDER || 'auto',
      descripcion: prov === 'local' ? 'IA local gratuita (sin clave ni internet)' : prov === 'none' ? 'IA desactivada (solo reglas)' : `Modelo de lenguaje: ${prov}`,
      conversacionLibre: this.clasificador.hayLLM(),
      gemini: { clave: oculta(e.GEMINI_API_KEY), modelo: e.GEMINI_MODEL || 'gemini-2.5-flash' },
      groq: { clave: oculta(e.GROQ_API_KEY || e.OPENAI_API_KEY), modelo: e.GROQ_MODEL || e.OPENAI_MODEL || 'llama-3.3-70b-versatile' },
      anthropic: { clave: oculta(e.ANTHROPIC_API_KEY), modelo: e.AI_MODEL || 'claude-haiku-5-5' },
      ollama: { url: e.OLLAMA_URL || '', modelo: e.OLLAMA_MODEL || 'llama3.2' }
    };
  }

  async ver(ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'configurarIA'); if (!p.exito) return p;
    return R.ok('Configuración de IA.', this.#vista(), 'IAConfigService');
  }

  /** body: { proveedor, geminiKey, groqKey, anthropicKey, ollamaUrl, modelo, quitar: 'gemini'|'groq'|'anthropic'|'ollama' } */
  async guardar(body, ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'configurarIA'); if (!p.exito) return p;
    const cambios = {}, borrar = [];
    const clave = (campo, nombre, valor) => {
      valor = String(valor ?? '').trim(); if (!valor) return null;
      if (/\s/.test(valor) || valor.length < 20 || valor.length > 400) return `La clave de ${nombre} no parece válida (sin espacios, entre 20 y 400 caracteres).`;
      cambios[campo] = valor; return null;
    };
    let err = clave('GEMINI_API_KEY', 'Gemini', body.geminiKey) || clave('GROQ_API_KEY', 'Groq', body.groqKey) || clave('ANTHROPIC_API_KEY', 'Claude', body.anthropicKey);
    if (err) return R.fallo(err, null, 'IAConfigService');
    if (body.ollamaUrl !== undefined && String(body.ollamaUrl).trim()) {
      const u = String(body.ollamaUrl).trim();
      if (!/^https?:\/\/[\w.\-:]+(\/)?$/.test(u)) return R.fallo('La dirección de Ollama debe ser como http://localhost:11434', null, 'IAConfigService');
      cambios.OLLAMA_URL = u;
    }
    if (body.proveedor !== undefined) {
      if (!PROVEEDORES.includes(body.proveedor)) return R.fallo(`Proveedor inválido. Use: ${PROVEEDORES.join(', ')}.`, null, 'IAConfigService');
      cambios.AI_PROVIDER = body.proveedor;
    }
    if (body.modelo && MODELO[body.proveedor] && /^[\w.\-:\/]{2,80}$/.test(String(body.modelo).trim())) cambios[MODELO[body.proveedor]] = String(body.modelo).trim();
    if (body.quitar) {
      const k = body.quitar === 'ollama' ? 'OLLAMA_URL' : CLAVES[body.quitar];
      if (!k) return R.fallo('Nada que quitar.', null, 'IAConfigService'); borrar.push(k);
    }
    if (!Object.keys(cambios).length && !borrar.length) return R.fallo('No hay cambios para guardar.', null, 'IAConfigService');
    for (const [k, v] of Object.entries(cambios)) await this.configRepo.guardar(k, v);
    for (const k of borrar) await this.configRepo.borrar(k);
    await this.cargar();
    // Si se pegó una clave y no se eligió proveedor, se usa automáticamente (modo auto)
    await this.auditoria.registrar(ctx, 'CONFIGURAR_IA', 'sistema', 'ia', `Cambios en: ${[...Object.keys(cambios), ...borrar.map(k => 'quitar ' + k)].map(k => k.replace(/KEY/, 'clave')).join(', ')}`);
    return R.ok('Configuración de IA guardada.', this.#vista(), 'IAConfigService');
  }

  /** Prueba real de conexión con el proveedor activo. Nunca lanza. */
  async probar(ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'configurarIA'); if (!p.exito) return p;
    const prov = this.clasificador.proveedor();
    if (!this.clasificador.hayLLM()) return R.ok('La IA activa es local y no necesita conexión.', { ok: true, proveedor: prov, respuesta: 'IA local operativa (sin internet).', conversacionLibre: false }, 'IAConfigService');
    const t0 = Date.now();
    try {
      const r = await this.clasificador.completar('Eres un verificador de conexión.', 'Responde únicamente con la palabra OK.', 30);
      return R.ok(`Conexión con ${prov} correcta.`, { ok: true, proveedor: prov, respuesta: r.trim().slice(0, 80), ms: Date.now() - t0, conversacionLibre: true }, 'IAConfigService');
    } catch (e) {
      return R.ok(`No se pudo conectar con ${prov}.`, { ok: false, proveedor: prov, error: e.message, conversacionLibre: false }, 'IAConfigService');
    }
  }
}
