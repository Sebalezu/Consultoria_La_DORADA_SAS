// CAPA 3: LÓGICA DE NEGOCIO - Modelo de IA LOCAL, gratuito y sin conexión (Naive Bayes multinomial)
// Clasifica el texto de un ticket en TIPO y PRIORIDAD. No usa claves, internet ni servicios de pago.
// Se entrena al vuelo con ejemplos incluidos + las correcciones que hace el Administrador (aprende con el uso).
const PARES = {
  tipo: {
    REPOSICION: ['se agotó el jabón en barra', 'no quedan unidades de detergente en bodega', 'hace falta reponer el cloro', 'sin stock de desinfectante',
      'quedan pocas cajas de esponjas', 'necesitamos comprar más suavizante al proveedor', 'stock bajo de limpiavidrios', 'se acabó el papel higiénico',
      'faltan productos para despachar el pedido', 'reponer inventario de bolsas de basura', 'agotado el ambientador', 'solicitar compra de mercancía al proveedor',
      'el producto está por debajo del mínimo', 'urgente se agotó el detergente', 'no hay existencias de jabón líquido', 'hay que pedir más mercancía'],
    INCIDENTE: ['el sistema no carga la página de pedidos', 'error al confirmar el pedido', 'la factura salió con valor equivocado', 'el producto llegó dañado y roto',
      'se derramó el líquido en la bodega', 'las existencias no cuadran con el conteo físico', 'no puedo iniciar sesión en el sistema', 'falla al registrar el pago',
      'diferencia de inventario entre sistema y bodega', 'el sistema se cayó', 'pedido despachado al cliente equivocado', 'el reporte muestra datos incorrectos',
      'no abre la aplicación', 'cobro duplicado en un pago', 'el sistema no funciona error al facturar', 'problema con la impresión de la factura'],
    SOLICITUD: ['necesito que cambien el precio del producto', 'por favor crear un nuevo cliente', 'solicito habilitar un usuario para bodega', 'quisiera un reporte de ventas del mes',
      'pido agregar una categoría nueva', 'necesito acceso al módulo de compras', 'solicito cambiar mi contraseña', 'por favor actualizar el teléfono del proveedor',
      'me pueden ayudar a modificar un pedido', 'solicitud de descuento para un cliente', 'necesito un informe de inventario', 'quiero que me asignen un permiso'],
    OTRO: ['sugerencia para mejorar la pantalla', 'una pregunta cualquiera', 'información general', 'duda sobre cómo funciona el kardex', 'comentario general sobre el sistema', 'felicitaciones por el nuevo sistema',
      'consulta sobre horarios de entrega', 'quiero dar una opinión', 'gracias por la ayuda', 'pregunta sobre el manual de uso']
  },
  prioridad: {
    CRITICA: ['no podemos vender el sistema está caído', 'no puedo facturar ningún pedido', 'todo está parado no se puede despachar', 'sistema caído emergencia',
      'nadie del equipo puede iniciar sesión', 'error grave perdimos datos', 'bloqueado no podemos despachar pedidos', 'falla total del sistema urgente', 'no podemos registrar pedidos'],
    ALTA: ['urgente se agotó el detergente', 'cliente esperando su pedido hoy', 'necesitamos reponer cuanto antes', 'producto agotado afecta las ventas de hoy',
      'importante resolver hoy', 'pedido retrasado cliente molesto', 'el pago no se registra y el cliente reclama', 'stock en cero de un producto muy vendido', 'urgente revisar hoy'],
    MEDIA: ['necesito cambiar el precio de un producto', 'revisar una diferencia pequeña en el inventario esta semana', 'el reporte tarda en cargar', 'agregar un proveedor nuevo esta semana',
      'un cliente pide una factura corregida', 'actualizar los precios de la categoría', 'falta registrar una compra de la semana pasada', 'crear un nuevo cliente por favor', 'reponer cloro la próxima semana', 'las existencias no cuadran hay que revisar',
      'error en un reporte', 'solicito un reporte de ventas', 'habilitar un usuario nuevo', 'producto con empaque dañado', 'actualizar datos de un proveedor'],
    BAJA: ['no es urgente cuando tengan tiempo', 'sin afán revisar el texto de la pantalla', 'consulta sobre cómo se usa un reporte', 'duda sobre una función del sistema',
      'sugerencia de mejora para la próxima versión', 'cambiar el color del botón no es urgente', 'quisiera saber si se puede exportar a excel algún día', 'pregunta general sin prisa',
      'corregir una tilde en un nombre cuando se pueda', 'ordenar mejor el menú es solo una idea', 'comentario menor sobre el diseño', 'mejora opcional para más adelante',
      'consulta sobre el manual no es importante', 'ajuste cosmético de una etiqueta', 'agradecimiento y una pequeña sugerencia', 'cambio menor sin urgencia',
      'sugerencia para mejorar el color', 'duda sobre el manual', 'cuando pueda revisar el texto', 'mejora estética sin afán', 'consulta general',
      'comentario sobre la pantalla', 'agradecimiento por la ayuda', 'cambio menor de nombre de un producto cuando pueda', 'felicitaciones']
  }
};
const PARADAS = new Set('de la el los las un una unos unas en y o a al del que por para con sin se es son fue hay muy mas pero como mi mis su sus lo le les me nos esto esta este eso ese'.split(' '));

export function tokenizar(texto) {
  return String(texto || '').toLowerCase()
    .replace(/\b(no es|no|sin|nada)\s+(muy |tan |tanto )?(urgente|urgencia|prisa|afan|afán|apuro|importante)\b/g, ' nourgente ') // negaciones: «no es urgente» ≠ «urgente».normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9ñ]+/).filter(t => t.length >= 3 && !PARADAS.has(t)).map(t => t.slice(0, 6)); // raíz aproximada
}

class NaiveBayes {
  constructor() { this.clases = {}; this.vocab = new Set(); this.total = 0; }
  entrenar(clase, texto, peso = 1) {
    const c = (this.clases[clase] ??= { docs: 0, tokens: {}, n: 0 });
    c.docs += peso; this.total += peso;
    for (const t of tokenizar(texto)) { c.tokens[t] = (c.tokens[t] || 0) + peso; c.n += peso; this.vocab.add(t); }
  }
  predecir(texto) {
    const toks = tokenizar(texto), V = this.vocab.size || 1;
    const logs = Object.entries(this.clases).map(([k, c]) => {
      let lp = Math.log(c.docs / this.total);
      for (const t of toks) lp += Math.log(((c.tokens[t] || 0) + 1) / (c.n + V));
      return [k, lp];
    });
    const max = Math.max(...logs.map(l => l[1]));
    const exp = logs.map(([k, l]) => [k, Math.exp(l - max)]); const suma = exp.reduce((a, e) => a + e[1], 0);
    const orden = exp.map(([k, v]) => ({ clase: k, prob: v / suma })).sort((a, b) => b.prob - a.prob);
    return { clase: orden[0].clase, confianza: orden[0].prob, tokensConocidos: toks.filter(t => this.vocab.has(t)).length };
  }
}

export class ModeloLocalIA {
  /** @param ejemplosExtra [{texto, tipo, prioridad}] correcciones confirmadas por el Administrador (peso x3) */
  constructor(ejemplosExtra = []) {
    this.tipo = new NaiveBayes(); this.prioridad = new NaiveBayes();
    for (const [c, l] of Object.entries(PARES.tipo)) l.forEach(t => this.tipo.entrenar(c, t));
    for (const [c, l] of Object.entries(PARES.prioridad)) l.forEach(t => this.prioridad.entrenar(c, t));
    for (const e of ejemplosExtra) { this.tipo.entrenar(e.tipo, e.texto, 3); this.prioridad.entrenar(e.prioridad, e.texto, 3); }
    this.ejemplosAprendidos = ejemplosExtra.length;
  }
  clasificar(texto) {
    const t = this.tipo.predecir(texto), p = this.prioridad.predecir(texto);
    return { tipo: t.clase, prioridad: p.clase, confTipo: t.confianza, confPrioridad: p.confianza, conocido: Math.max(t.tokensConocidos, p.tokensConocidos) };
  }
}
