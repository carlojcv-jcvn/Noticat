// Conexión con Gemini (Google), plan gratuito. Una sola clave para todo:
// - gemini-transcribe-1: transcripción en español + quién habla (diarización, hasta 15 min por trozo).
// - gemini-3.8-flash: resumen, puntos clave, ánimo y preguntas sobre tus notas.
const AI = (() => {
  const BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const TRANSCRIBE_MODELS = ['gemini-transcribe-1', 'gemini-3.5-transcribe']; // el segundo es de respaldo, también gratis
  const DEFAULT_MODEL = 'gemini-3.8-flash';
  const CHUNK_SECONDS = 14 * 60; // la diarización admite hasta 15 min por petición
  const MAX_INLINE_BYTES = 70 * 1024 * 1024; // límite de 100 MB por petición, contando base64

  function keys() {
    const s = Settings.get();
    return { gemini: (s.geminiKey || '').trim(), model: s.geminiModel || DEFAULT_MODEL };
  }
  const hasKey = () => !!keys().gemini;

  const sleep = ms => new Promise(res => setTimeout(res, ms));
  const TRANSIENT = [500, 502, 503, 504];
  const WAITS = [3000, 8000, 20000, 45000]; // esperas crecientes entre reintentos

  // Error con un mensaje claro en español para Carlo.
  function friendly(status, raw) {
    const m = String(raw || '');
    let msg;
    if (status === 'net') msg = 'No hay conexión a internet (o se cortó). Revisa la conexión y toca Reintentar.';
    else if (TRANSIENT.includes(status)) msg = 'Gemini está saturado en este momento. Es algo temporal de Google: toca Reintentar en unos minutos.';
    else if (status === 429 && /day|daily|PerDay/i.test(m)) msg = 'Se acabó el cupo gratis de Gemini por hoy. Se renueva cada día: inténtalo mañana.';
    else if (status === 429) msg = 'Demasiadas peticiones seguidas al plan gratis de Gemini. Espera un minuto y toca Reintentar.';
    else if (status === 400 && /api key/i.test(m)) msg = 'La clave de Gemini no es válida. Revísala en Ajustes ⚙︎.';
    else if (status === 401 || status === 403) msg = 'Gemini rechazó la clave. Revísala en Ajustes ⚙︎ (si es nueva, espera un minuto).';
    else msg = `Gemini no pudo con esta petición (${status}).`;
    const e = new Error(msg);
    e.status = status; e.detail = m;
    return e;
  }

  async function gem(path, { method = 'POST', body, onStatus } = {}) {
    const { gemini } = keys();
    if (!gemini) throw new Error('Falta la clave de Gemini (Ajustes ⚙︎).');
    const payload = body ? JSON.stringify(body) : undefined;
    for (let attempt = 0; ; attempt++) {
      let r, data;
      try {
        r = await fetch(`${BASE}/${path}`, {
          method,
          headers: { 'x-goog-api-key': gemini, ...(body ? { 'content-type': 'application/json' } : {}) },
          body: payload,
        });
        data = await r.json().catch(() => ({}));
      } catch (netErr) {
        if (attempt < WAITS.length) { onStatus?.('Sin conexión, reintentando…'); await sleep(WAITS[attempt]); continue; }
        throw friendly('net', netErr.message);
      }
      if (r.ok) return data;
      const raw = data?.error?.message || `HTTP ${r.status}`;
      const perMinute = r.status === 429 && !/day|daily|PerDay/i.test(raw + JSON.stringify(data?.error?.details || ''));
      if ((TRANSIENT.includes(r.status) || perMinute) && attempt < WAITS.length) {
        const wait = perMinute ? 62000 : WAITS[attempt];
        onStatus?.(`Gemini está ocupado, reintento ${attempt + 1} de ${WAITS.length} en ${Math.round(wait / 1000)} s…`);
        await sleep(wait);
        continue;
      }
      throw friendly(r.status, raw + ' ' + JSON.stringify(data?.error?.details || ''));
    }
  }

  // ---------- Utilidades de audio ----------
  function blobToBase64(blob) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(',')[1] || '');
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  function apiMime(mime) {
    const m = (mime || '').toLowerCase().split(';')[0];
    if (m.includes('mp4') || m.includes('m4a')) return 'audio/m4a';
    if (m.includes('aac')) return 'audio/aac';
    if (m.includes('webm')) return 'audio/webm';
    if (m.includes('ogg')) return 'audio/ogg';
    if (m.includes('wav')) return 'audio/wav';
    if (m.includes('mpeg') || m.includes('mp3')) return 'audio/mp3';
    if (m.includes('flac')) return 'audio/flac';
    if (m.includes('aiff')) return 'audio/aiff';
    return 'audio/m4a';
  }

  // Decodifica el audio a 16 kHz mono (poco consumo) para poder partirlo.
  async function decode16k(blob) {
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(1, 16000, 16000);
    const buf = await blob.arrayBuffer();
    const audio = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(buf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
    const len = audio.length, ch = audio.numberOfChannels;
    let mono;
    if (ch === 1) mono = audio.getChannelData(0);
    else {
      mono = new Float32Array(len);
      for (let c = 0; c < ch; c++) {
        const d = audio.getChannelData(c);
        for (let i = 0; i < len; i++) mono[i] += d[i] / ch;
      }
    }
    return { samples: mono, rate: audio.sampleRate };
  }

  function wavBlob(samples, rate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buffer);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
    w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, samples.length * 2, true);
    let o = 44;
    for (let i = 0; i < samples.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  // ---------- Transcripción ----------
  const secs = s => (typeof s === 'string' ? parseFloat(s) : Number(s)) || 0;

  // Convierte la respuesta en turnos de habla {speaker, text, start, end} (ms).
  function parseTranscription(data) {
    const utts = [];
    let fullText = '';
    const enc = new TextEncoder(), dec = new TextDecoder();
    for (const step of data.steps || []) {
      for (const content of step.content || []) {
        if (content.type !== 'text' || !content.text) continue;
        fullText += (fullText ? '\n' : '') + content.text;
        const bytes = enc.encode(content.text);
        const anns = (content.annotations || []).filter(a => a.type === 'word_info');
        let cur = null;
        const flush = () => {
          if (!cur) return;
          let text = (cur.si != null && cur.ei != null) ? dec.decode(bytes.slice(cur.si, cur.ei)) : cur.words.join(' ');
          text = text.trim();
          if (text) utts.push({ speaker: cur.speaker, text, start: cur.start || 0, end: cur.end || 0 });
          cur = null;
        };
        for (const a of anns) {
          const sp = a.speaker || cur?.speaker || 'spk:0';
          const start = a.start_offset != null ? secs(a.start_offset) * 1000 : (cur?.end ?? null);
          const end = a.end_offset != null ? secs(a.end_offset) * 1000 : start;
          if (!cur || cur.speaker !== sp) {
            flush();
            cur = { speaker: sp, words: [], start, end, si: a.start_index ?? null, ei: a.end_index ?? null };
          }
          cur.words.push(a.text || '');
          cur.end = end ?? cur.end;
          if (a.end_index != null) cur.ei = a.end_index;
        }
        flush();
      }
    }
    if (!fullText && data.output_text) fullText = data.output_text;
    if (!utts.length && fullText) utts.push({ speaker: 'spk:0', text: fullText, start: 0, end: 0 });
    return { utts, text: fullText };
  }

  async function transcribeOne(blob, mime, { diarize = true, words = true, onStatus } = {}) {
    if (blob.size > MAX_INLINE_BYTES) throw new Error('El audio es demasiado grande para enviarlo de una vez.');
    const data64 = await blobToBase64(blob);
    const mode = { type: 'verbatim' };
    if (diarize) mode.diarization_mode = 'speaker';
    if (words) mode.timestamp_granularities = ['word'];
    let firstErr;
    for (const model of TRANSCRIBE_MODELS) {
      const body = {
        model,
        input: [{ type: 'audio', data: data64, mime_type: mime }],
        generation_config: { transcription_config: { language_codes: ['es'], mode } },
      };
      try {
        return parseTranscription(await gem('interactions', { body, onStatus }));
      } catch (e) {
        // Si no acepta tiempos por palabra junto con hablantes, se pide sin tiempos.
        if (words && e.status === 400 && !/clave/.test(e.message)) return transcribeOne(blob, mime, { diarize, words: false, onStatus });
        firstErr = firstErr || e;
        if (![...TRANSIENT, 404, 429].includes(e.status)) throw e; // cada modelo tiene su propio cupo gratis
        onStatus?.('El modelo principal sigue saturado, probando con el de respaldo…');
      }
    }
    throw firstErr;
  }

  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  async function transcribe(blob, { duration = 0, mime, onStatus, doneParts = {}, onPart } = {}) {
    const type = apiMime(mime || blob.type);

    // Corta (o duración desconocida y archivo pequeño): una sola petición con hablantes.
    if ((duration && duration <= CHUNK_SECONDS + 45) || (!duration && blob.size < 6e6)) {
      onStatus?.('Transcribiendo en español…');
      const r = await transcribeOne(blob, type, { onStatus });
      const map = {};
      const utterances = r.utts.map(u => {
        if (!map[u.speaker]) map[u.speaker] = LETTERS[Object.keys(map).length % 26];
        return { ...u, speaker: map[u.speaker] };
      });
      return { utterances, text: r.text, multipart: false };
    }

    // Larga: se parte en trozos de 14 min (los hablantes solo se separan hasta 15 min por trozo).
    onStatus?.('Preparando el audio largo…');
    let decoded = null;
    try { decoded = await decode16k(blob); } catch (e) { console.warn('No se pudo decodificar', e); }

    if (!decoded) {
      // No se pudo partir: transcribe todo de una vez, sin separar hablantes.
      onStatus?.('Transcribiendo (sin separar hablantes)…');
      const r = await transcribeOne(blob, type, { diarize: false, onStatus });
      return { utterances: r.utts.map(u => ({ ...u, speaker: 'A' })), text: r.text, multipart: false, noDiarization: true };
    }

    const { samples, rate } = decoded;
    const per = CHUNK_SECONDS * rate;
    const parts = Math.max(1, Math.ceil(samples.length / per));
    const utterances = [];
    let text = '';
    let letterIdx = 0;
    for (let p = 0; p < parts; p++) {
      onStatus?.(`Transcribiendo parte ${p + 1} de ${parts}…`);
      let r = doneParts[p + 1]; // partes ya transcritas en un intento anterior
      if (!r) {
        const chunk = wavBlob(samples.subarray(p * per, Math.min(samples.length, (p + 1) * per)), rate);
        r = await transcribeOne(chunk, 'audio/wav', { onStatus: m => onStatus?.(`Parte ${p + 1} de ${parts}: ${m}`) });
        await onPart?.(p + 1, r);
      }
      const offset = p * CHUNK_SECONDS * 1000;
      const map = {};
      for (const u of r.utts) {
        if (!map[u.speaker]) map[u.speaker] = LETTERS[letterIdx++ % 26];
        utterances.push({ ...u, speaker: map[u.speaker], part: p + 1, start: (u.start || 0) + offset, end: (u.end || 0) + offset });
      }
      text += (text ? '\n' : '') + r.text;
    }
    return { utterances, text, multipart: parts > 1 };
  }

  // ---------- Texto (resumen, preguntas) ----------
  const TEXT_FALLBACKS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']; // todos gratis

  async function generate({ system, contents, json = false, maxTokens = 8192, onStatus }) {
    const { model } = keys();
    const models = [model, ...TEXT_FALLBACKS.filter(m => m !== model)];
    const body = {
      contents,
      generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    let firstErr;
    for (const m of models) {
      try {
        const data = await gem(`models/${m}:generateContent`, { body, onStatus });
        const parts = data.candidates?.[0]?.content?.parts || [];
        const out = parts.filter(p => p.text && !p.thought).map(p => p.text).join('');
        if (!out) throw new Error('Gemini no devolvió texto (' + (data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || 'sin motivo') + ').');
        return out;
      } catch (e) {
        firstErr = firstErr || e;
        // Solo se cambia de modelo si el problema es de saturación o de modelo no disponible.
        if (![...TRANSIENT, 404, 429].includes(e.status)) throw e; // cada modelo tiene su propio cupo gratis
        onStatus?.('Gemini sigue saturado, probando con otro modelo gratis…');
      }
    }
    throw firstErr;
  }

  function fmtTime(ms) {
    const s = Math.floor((ms || 0) / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
  }

  function transcriptText(note, maxChars = 400000, withLetters = false) {
    const names = note.speakerNames || {};
    let lastPart = 0;
    let out = (note.transcript?.utterances || []).map(u => {
      const who = withLetters ? (names[u.speaker] ? `${u.speaker} (${names[u.speaker]})` : u.speaker) : (names[u.speaker] || 'Hablante ' + u.speaker);
      let line = `[${fmtTime(u.start)}] ${who}: ${u.text}`;
      if (note.transcript.multipart && u.part && u.part !== lastPart) { lastPart = u.part; line = `--- Parte ${u.part} ---\n` + line; }
      return line;
    }).join('\n');
    if (out.length > maxChars) out = out.slice(0, maxChars) + '\n[…transcripción recortada…]';
    return out;
  }

  const KIND_HINT = {
    conversacion: 'una conversación',
    clase: 'una clase (prioriza conceptos, definiciones, ejemplos y lo que podría entrar en examen)',
    charla: 'una charla o conferencia (prioriza ideas principales y frases destacadas)',
    reunion: 'una reunión (prioriza decisiones, acuerdos, tareas con responsable y fechas)',
  };

  async function analyze(note, { onStatus, people = [], owner = 'Carlo' } = {}) {
    const multipart = !!note.transcript?.multipart;
    const letters = [...new Set((note.transcript?.utterances || []).map(u => u.speaker))].join(', ');
    const extras = kindExtras(note.kind);
    const known = Object.entries(note.speakerNames || {}).map(([k, v]) => `${k} = ${v}`).join(', ');
    const system = `Eres Noticat, un gato asistente que toma notas para ${owner}. Respondes SIEMPRE en español.
Analizas transcripciones con hablantes etiquetados y devuelves SOLO un objeto JSON válido.`;
    const prompt = `Esta transcripción es de ${KIND_HINT[note.kind] || 'una grabación'}.
Los hablantes están identificados por letra (A, B, C…). Si ${owner} ya puso nombre a alguno, aparece entre paréntesis.
${multipart ? `
IMPORTANTE: la grabación se transcribió en partes de 14 minutos y las letras de cada parte son independientes: la misma persona puede tener letras distintas en partes distintas. Deduce quién es quién por el contenido, los nombres y la forma de hablar, y devuelve "mapa_hablantes" asignando a CADA letra (${letters}) su letra final unificada (A, B, C… empezando por A). En "por_hablante" y "tareas" usa ya las letras unificadas.
` : ''}
DEDUCIR NOMBRES (muy importante para ${owner}):
- ${owner} es quien graba y casi siempre es uno de los hablantes.
- Busca pistas: alguien se presenta ("soy Ana"), otro le habla por su nombre ("Ana, ¿puedes…?" → la persona que responde justo después suele ser Ana), saludos, despedidas, cargos ("profe", "jefe", "doctor").
- Personas que ${owner} ya ha identificado en otras notas: ${people.length ? people.join(', ') : 'ninguna todavía'}. Si encaja, usa exactamente esos nombres.
${known ? `- Nombres que ${owner} ya confirmó en esta nota (no los cambies): ${known}.\n` : ''}- "confianza": "alta" solo si hay una pista directa y clara; "media" si es probable; "baja" si es solo una intuición. Si no hay pistas, nombre_sugerido null.

Devuelve este JSON:
{
  "titulo": "título corto y descriptivo (máx 8 palabras)",
  "resumen": "resumen claro de 1 a 3 párrafos",
  "puntos_clave": ["punto clave", "..."],
  "tareas": [{"quien": "letra del hablante responsable, un nombre, o 'Sin asignar'", "que": "tarea", "cuando": "fecha/plazo si se menciona, si no null"}],
  "por_hablante": [{"hablante": "letra exacta (A, B…)", "nombre_sugerido": "nombre real deducido o null", "confianza": "alta|media|baja", "pista": "por qué crees que es esa persona, en una frase", "aportes": ["lo más importante que dijo esta persona"], "animo": "estado de ánimo en 1-3 palabras", "emoji": "un emoji de gato que represente su ánimo (😺😸😹😻😼😽🙀😿😾🐱)"}],
  "animo_general": {"etiqueta": "1-3 palabras", "emoji": "emoji de gato", "explicacion": "1-2 frases explicando el tono general"},
  "temas": ["etiqueta corta de 1-2 palabras", "..."]${extras.map(e => `,\n  "${e.key}": ${e.schema}`).join('')}${multipart ? ',\n  "mapa_hablantes": {"A": "A", "C": "B"}' : ''}
}

El ánimo se deduce del texto (palabras, tono, interrupciones, risas marcadas). Sé honesto si no hay suficiente información.

TRANSCRIPCIÓN:
${transcriptText(note, 400000, true)}`;
    const raw = await generate({ system, contents: [{ role: 'user', parts: [{ text: prompt }] }], json: true, maxTokens: 16384, onStatus });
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
Responde en español, directo y claro, en texto plano (sin markdown). Basa tus respuestas SOLO en las notas de abajo. Cuando cites algo, indica de qué nota y quién lo dijo.
Si la respuesta no está en las notas, dilo. Puedes añadir un toque gatuno muy ligero, sin exagerar.

NOTAS DE CARLO:
${blocks.join('\n\n')}`;
    const contents = [...history, { role: 'user', content: question }]
      .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    return generate({ system, contents, maxTokens: 4096 });
  }

  async function testKeys() {
    if (!hasKey()) return { gemini: 'falta' };
    try {
      const t = await generate({ contents: [{ role: 'user', parts: [{ text: 'Responde solo: miau' }] }], maxTokens: 1024 });
      return { gemini: t ? 'ok' : 'sin respuesta' };
    } catch (e) { return { gemini: e.message }; }
  }

  const _test = { setWaits: w => WAITS.splice(0, WAITS.length, ...w) };
  return { transcribe, analyze, ask, testKeys, fmtTime, hasKey, DEFAULT_MODEL, _test };
})();
