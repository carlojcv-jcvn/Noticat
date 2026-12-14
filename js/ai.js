// Conexión con los servicios de IA.
// - AssemblyAI: transcripción en español + quién habla (diarización).
// - Claude (Anthropic): resumen, puntos clave, ánimo y preguntas sobre tus notas.
const AI = (() => {
  const AAI = 'https://api.assemblyai.com/v2';
  const CLAUDE = 'https://api.anthropic.com/v1/messages';
  const DEFAULT_MODEL = 'claude-sonnet-5-5';

  function keys() {
    const s = Settings.get();
    return { aai: (s.aaiKey || '').trim(), claude: (s.claudeKey || '').trim(), model: s.model || DEFAULT_MODEL };
  }

  // ---------- Transcripción ----------
  async function transcribe(blob, { speakers, onStatus } = {}) {
    const { aai } = keys();
    if (!aai) throw new Error('Falta la clave de AssemblyAI (Ajustes ⚙︎).');

    onStatus?.('Subiendo audio…');
    const up = await fetch(`${AAI}/upload`, {
      method: 'POST',
      headers: { authorization: aai, 'content-type': 'application/octet-stream' },
      body: blob,
    });
    if (!up.ok) throw new Error(`Error al subir audio (${up.status}): ${await up.text()}`);
    const { upload_url } = await up.json();

    onStatus?.('Transcribiendo en español…');
    const body = {
      audio_url: upload_url,
      language_code: 'es',
      speaker_labels: true,
      punctuate: true,
      format_text: true,
    };
    if (speakers && speakers > 1) body.speakers_expected = speakers;
    const sub = await fetch(`${AAI}/transcript`, {
      method: 'POST',
      headers: { authorization: aai, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!sub.ok) throw new Error(`Error al pedir transcripción (${sub.status}): ${await sub.text()}`);
    const { id } = await sub.json();

    // Esperar a que termine
    const started = Date.now();
    while (true) {
      await new Promise(r => setTimeout(r, 3000));
      const r = await fetch(`${AAI}/transcript/${id}`, { headers: { authorization: aai } });
      const t = await r.json();
      if (t.status === 'completed') {
        const utterances = (t.utterances || []).map(u => ({
          speaker: u.speaker, text: u.text, start: u.start, end: u.end,
        }));
        if (!utterances.length && t.text) utterances.push({ speaker: 'A', text: t.text, start: 0, end: t.audio_duration * 1000 });
        return { id, text: t.text || '', utterances, duration: t.audio_duration };
      }
      if (t.status === 'error') throw new Error('AssemblyAI: ' + t.error);
      const secs = Math.round((Date.now() - started) / 1000);
      onStatus?.(`Transcribiendo en español… (${secs}s)`);
    }
  }

  // ---------- Claude ----------
  async function claude({ system, messages, maxTokens = 4000 }) {
    const { claude: key, model } = keys();
    if (!key) throw new Error('Falta la clave de Claude (Ajustes ⚙︎).');
    const r = await fetch(CLAUDE, {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(`Claude (${r.status}): ${data?.error?.message || JSON.stringify(data)}`);
    return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  }

  function fmtTime(ms) {
    const s = Math.floor((ms || 0) / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
  }

  function transcriptText(note, maxChars = 400000) {
    const names = note.speakerNames || {};
    let out = (note.transcript?.utterances || [])
      .map(u => `[${fmtTime(u.start)}] ${names[u.speaker] || 'Hablante ' + u.speaker}: ${u.text}`)
      .join('\n');
    if (out.length > maxChars) out = out.slice(0, maxChars) + '\n[…transcripción recortada…]';
    return out;
  }

  const KIND_HINT = {
    conversacion: 'una conversación',
    clase: 'una clase (prioriza conceptos, definiciones, ejemplos y lo que podría entrar en examen)',
    charla: 'una charla o conferencia (prioriza ideas principales y frases destacadas)',
    reunion: 'una reunión (prioriza decisiones, acuerdos, tareas con responsable y fechas)',
  };

  async function analyze(note) {
    const system = `Eres Noticat, un gato asistente que toma notas para Carlo. Respondes SIEMPRE en español.
Analizas transcripciones con hablantes etiquetados y devuelves SOLO un objeto JSON válido, sin texto extra ni bloques de código.`;
    const prompt = `Esta transcripción es de ${KIND_HINT[note.kind] || 'una grabación'}.
Los hablantes están identificados por letra (A, B, C…) o por nombre si Carlo ya los renombró.

Devuelve este JSON:
{
  "titulo": "título corto y descriptivo (máx 8 palabras)",
  "resumen": "resumen claro de 1 a 3 párrafos",
  "puntos_clave": ["punto clave", "..."],
  "tareas": [{"quien": "nombre o letra del hablante, o 'Sin asignar'", "que": "tarea o acuerdo", "cuando": "fecha/plazo si se menciona, si no null"}],
  "por_hablante": [{"hablante": "letra exacta (A, B…)", "nombre_sugerido": "nombre real si se deduce de la conversación, si no null", "aportes": ["lo más importante que dijo esta persona"], "animo": "estado de ánimo en 1-3 palabras", "emoji": "un emoji de gato que represente su ánimo (😺😸😹😻😼😽🙀😿😾🐱)"}],
  "animo_general": {"etiqueta": "1-3 palabras", "emoji": "emoji de gato", "explicacion": "1-2 frases explicando el tono general"},
  "temas": ["etiqueta corta", "..."]
}

El ánimo se deduce del texto (palabras, tono, interrupciones, risas marcadas). Sé honesto si no hay suficiente información.

TRANSCRIPCIÓN:
${transcriptText(note)}`;
    const raw = await claude({ system, messages: [{ role: 'user', content: prompt }], maxTokens: 6000 });
    return parseJSON(raw);
  }

  function parseJSON(raw) {
    const cleaned = raw.replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(cleaned); } catch {}
    const a = cleaned.indexOf('{'), b = cleaned.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(cleaned.slice(a, b + 1));
    throw new Error('No pude leer la respuesta del análisis.');
  }

  // Preguntas sobre notas anteriores. Envía resúmenes de todas y transcripciones hasta un límite.
  async function ask(question, notes, history = []) {
    const budget = 500000; // caracteres aprox. de contexto
    let used = 0;
    const blocks = [];
    for (const n of notes) {
      if (!n.transcript) continue;
      const head = `### Nota: "${n.title}" — ${new Date(n.createdAt).toLocaleString('es')} — tipo: ${n.kind}\n` +
        (n.analysis ? `Resumen: ${n.analysis.resumen}\nPuntos clave: ${(n.analysis.puntos_clave || []).join(' | ')}\n` : '');
      let body = transcriptText(n, 120000);
      if (used + head.length + body.length > budget) body = '[transcripción omitida por espacio]';
      used += head.length + body.length;
      blocks.push(head + 'Transcripción:\n' + body);
    }
    if (!blocks.length) throw new Error('Todavía no hay notas transcritas para consultar.');

    const system = `Eres Noticat, un gato asistente (naranja con blanco) que ayuda a Carlo a recordar lo que se dijo en sus grabaciones.
Responde en español, directo y claro. Basa tus respuestas SOLO en las notas de abajo. Cuando cites algo, indica de qué nota y quién lo dijo.
Si la respuesta no está en las notas, dilo. Puedes añadir un toque gatuno muy ligero, sin exagerar.

NOTAS DE CARLO:
${blocks.join('\n\n')}`;
    const messages = [...history, { role: 'user', content: question }];
    return claude({ system, messages, maxTokens: 2000 });
  }

  async function testKeys() {
    const { aai, claude: ck } = keys();
    const res = {};
    if (aai) {
      const r = await fetch(`${AAI}/transcript?limit=1`, { headers: { authorization: aai } });
      res.aai = r.ok ? 'ok' : `error ${r.status}`;
    } else res.aai = 'falta';
    if (ck) {
      try { await claude({ messages: [{ role: 'user', content: 'Responde solo: miau' }], maxTokens: 10 }); res.claude = 'ok'; }
      catch (e) { res.claude = e.message; }
    } else res.claude = 'falta';
    return res;
  }

  return { transcribe, analyze, ask, testKeys, fmtTime, DEFAULT_MODEL };
})();
