// Secciones extra del resumen según el tipo de grabación.
// Se usan en el análisis (qué pedirle a Gemini), en la pantalla, en el PDF y en el Markdown.
const KIND_EXTRAS = {
  clase: [
    { key: 'conceptos', title: 'Conceptos clave', emoji: '📖',
      schema: '[{"termino": "concepto o término", "explicacion": "explicación breve y clara"}]',
      fmt: x => typeof x === 'string' ? x : `${x.termino}: ${x.explicacion}` },
    { key: 'preguntas_repaso', title: 'Preguntas de repaso', emoji: '❓',
      schema: '["pregunta para repasar o que podría entrar en examen"]', fmt: x => String(x) },
  ],
  reunion: [
    { key: 'acuerdos', title: 'Acuerdos y decisiones', emoji: '🤝',
      schema: '["acuerdo o decisión tomada"]', fmt: x => String(x) },
    { key: 'temas_abiertos', title: 'Temas sin cerrar', emoji: '⏳',
      schema: '["tema que quedó pendiente de decidir"]', fmt: x => String(x) },
  ],
  charla: [
    { key: 'ideas_principales', title: 'Ideas principales', emoji: '💡',
      schema: '["idea principal"]', fmt: x => String(x) },
    { key: 'frases_destacadas', title: 'Frases destacadas', emoji: '💬',
      schema: '[{"quien": "letra o nombre", "frase": "cita literal o casi literal"}]',
      fmt: (x, who) => typeof x === 'string' ? x : `"${x.frase}" — ${who ? who(x.quien) : x.quien}` },
  ],
  conversacion: [],
};
const kindExtras = kind => KIND_EXTRAS[kind] || [];
