// Noticat: app principal
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
const KINDS = [
  { id: 'conversacion', label: 'Conversación', emoji: '💬' },
  { id: 'clase', label: 'Clase', emoji: '📚' },
  { id: 'charla', label: 'Charla', emoji: '🎤' },
  { id: 'reunion', label: 'Reunión', emoji: '🤝' },
];
const kindOf = id => KINDS.find(k => k.id === id) || KINDS[0];
const SPEAKER_COLORS = ['#F28C28', '#3A7BD5', '#3A9B5C', '#9B59B6', '#D64545', '#16A2B8', '#B8860B', '#E67E9F'];
const speakerColor = sp => SPEAKER_COLORS[(sp.charCodeAt(0) - 65 + SPEAKER_COLORS.length) % SPEAKER_COLORS.length];
const speakerName = (note, sp) => (note.speakerNames || {})[sp] || `Hablante ${sp}`;
const whoLabel = (note, q) => /^[A-Z]$/.test(q) ? speakerName(note, q) : q;

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function fmtDate(ts) {
  return new Date(ts).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------------- Router ----------------
let current = { route: 'home' };
function go(route, params = {}) {
  if (Recorder.active && route !== 'record') {
    if (!confirm('Hay una grabación en curso. ¿Salir de la grabadora? (La grabación sigue respaldada)')) return;
  }
  current = { route, ...params };
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.route === route));
  $('#btn-back').hidden = !['note', 'settings'].includes(route);
  document.body.classList.toggle('on-record', route === 'record');
  window.scrollTo(0, 0);
  render();
}
function render() {
  const r = current.route;
  if (r === 'home') return renderHome();
  if (r === 'record') return renderRecord();
  if (r === 'note') return renderNote(current.id);
  if (r === 'ask') return renderAsk();
  if (r === 'tasks') return renderTasks();
  if (r === 'settings') return renderSettings();
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => go(b.dataset.route)));
$('#btn-settings').addEventListener('click', () => go('settings'));
$('#btn-back').addEventListener('click', () => go('home'));
$('#brand').addEventListener('click', () => go('home'));

// ---------------- Inicio ----------------
const homeFilter = { q: '', folder: '*', tag: '' };
async function renderHome() {
  const notes = await DB.allNotes();
  const s = Settings.get();
  const needsKeys = !s.geminiKey;
  const pending = await DB.getChunks();

  let html = '';
  if (needsKeys) {
    html += `<div class="notice" style="margin-bottom:12px">🐱 Miau. Para transcribir y resumir necesito tu clave gratuita de Gemini.
      <div style="margin-top:8px"><button class="btn secondary" id="go-settings">Abrir ajustes</button></div></div>`;
  }
  if (pending.length && !Recorder.active) {
    html += `<div class="notice" style="margin-bottom:12px">🙀 Encontré una grabación que no se guardó (la app se cerró mientras grababa).
      <div class="row" style="margin-top:8px"><button class="btn" id="recover">Recuperarla</button><button class="btn ghost" id="discard">Descartar</button></div></div>`;
  }

  const lastBackup = Settings.get().lastBackup || 0;
  if (notes.length && Date.now() - lastBackup > 7 * 864e5) {
    html += `<div class="notice" style="margin-bottom:12px">💾 ${lastBackup ? 'Hace más de una semana que no guardas' : 'Aún no has guardado'} una copia de tus notas fuera del iPhone.
      <div style="margin-top:8px"><button class="btn secondary" id="go-backup">Guardar copia</button></div></div>`;
  }

  html += `<div class="row"><div class="section-title" style="margin-top:4px">Tus notas</div><div class="spacer"></div>
    <label class="btn ghost" style="padding:8px 12px;font-size:14px">📂 Importar audio
      <input type="file" id="import" accept="audio/*,video/*,.m4a,.mp3,.wav,.aac" hidden></label></div>`;

  if (!notes.length) {
    html += `<div class="empty"><img src="icons/cat.svg" alt=""><h3>Aún no hay notas</h3>
      <p>Toca la pata naranja 🎙️ para grabar una conversación, clase, charla o reunión.</p></div>`;
  } else {
    const f = homeFilter;
    const folders = [...new Set(notes.map(n => n.folder).filter(Boolean))].sort();
    html += `<input type="text" class="search" id="search" placeholder="🔎 Buscar por título, persona, etiqueta…" value="${esc(f.q)}">`;
    if (folders.length || f.tag) {
      html += `<div class="chips">
        <button class="chip ${f.folder === '*' && !f.tag ? 'active' : ''}" data-folder="*">Todas</button>
        ${folders.map(x => `<button class="chip ${f.folder === x ? 'active' : ''}" data-folder="${esc(x)}">📁 ${esc(x)}</button>`).join('')}
        ${folders.length ? `<button class="chip ${f.folder === '' ? 'active' : ''}" data-folder="">Sin carpeta</button>` : ''}
        ${f.tag ? `<button class="chip active" id="clear-tag">#${esc(f.tag)} ✕</button>` : ''}
      </div>`;
    }
    const q = f.q.trim().toLowerCase();
    const shown = notes.filter(n => {
      if (f.folder !== '*' && (n.folder || '') !== f.folder) return false;
      if (f.tag && !(n.tags || []).includes(f.tag)) return false;
      if (!q) return true;
      const hay = [n.title, n.folder, ...(n.tags || []), ...Object.values(n.speakerNames || {}), n.analysis?.resumen].join(' ').toLowerCase();
      return hay.includes(q);
    });
    if (!shown.length) html += `<p class="muted" style="text-align:center">No hay notas con ese filtro.</p>`;
    for (const n of shown) {
      const mood = n.analysis?.animo_general?.emoji;
      html += `<div class="card note-item" data-id="${n.id}">
        <div class="note-emoji">${mood || kindOf(n.kind).emoji}</div>
        <div class="note-main">
          <div class="note-title">${esc(n.title)}</div>
          <div class="note-meta">${n.folder ? '📁 ' + esc(n.folder) + ' · ' : ''}${kindOf(n.kind).label} · ${fmtDate(n.createdAt)} · ${AI.fmtTime((n.duration || 0) * 1000)}</div>
          ${(n.tags || []).length ? `<div>${n.tags.map(t => `<span class="tag" data-tag="${esc(t)}">#${esc(t)}</span>`).join('')}</div>` : ''}
        </div>
        ${statusBadge(n)}
      </div>`;
    }
  }
  view.innerHTML = html;
  view.querySelectorAll('.note-item').forEach(el => el.addEventListener('click', () => go('note', { id: el.dataset.id })));
  $('#go-settings')?.addEventListener('click', () => go('settings'));
  $('#go-backup')?.addEventListener('click', () => go('settings', { anchor: 'backup' }));
  $('#search')?.addEventListener('input', e => {
    homeFilter.q = e.target.value; clearTimeout(renderHome._t);
    renderHome._t = setTimeout(async () => { await renderHome(); const i = $('#search'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250);
  });
  view.querySelectorAll('[data-folder]').forEach(b => b.addEventListener('click', () => { homeFilter.folder = b.dataset.folder; homeFilter.tag = ''; renderHome(); }));
  view.querySelectorAll('.tag[data-tag]').forEach(t => t.addEventListener('click', e => { e.stopPropagation(); homeFilter.tag = t.dataset.tag; renderHome(); }));
  $('#clear-tag')?.addEventListener('click', () => { homeFilter.tag = ''; renderHome(); });
  $('#recover')?.addEventListener('click', recoverDraft);
  $('#discard')?.addEventListener('click', async () => { if (confirm('¿Descartar la grabación perdida?')) { await DB.clearChunks(); renderHome(); } });
  $('#import').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    const dur = await audioDuration(f);
    const note = await createNote(f, { kind: 'conversacion', duration: dur, title: f.name.replace(/\.[^.]+$/, '') });
    go('note', { id: note.id });
    process(note.id);
  });
}
function statusBadge(n) {
  const map = {
    grabada: ['Sin procesar', ''], transcribiendo: ['Transcribiendo…', ''], analizando: ['Analizando…', ''],
    lista: ['Lista', 'ok'], error: ['Error', 'err'],
  };
  const [txt, cls] = map[n.status] || ['', ''];
  return `<span class="badge ${cls}">${txt}</span>`;
}

function audioDuration(blob) {
  return new Promise(res => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      if (a.duration === Infinity) { a.currentTime = 1e9; a.ontimeupdate = () => { a.ontimeupdate = null; res(a.duration); }; }
      else res(a.duration || 0);
    };
    a.onerror = () => res(0);
    a.src = URL.createObjectURL(blob);
  });
}

async function createNote(blob, { kind, duration, title, speakers }) {
  const note = {
    id: uid(), createdAt: Date.now(), kind, duration, speakers,
    title: title || `${kindOf(kind).label} del ${new Date().toLocaleDateString('es', { day: 'numeric', month: 'long' })}`,
    status: 'grabada', mime: blob.type, speakerNames: {},
  };
  await DB.saveAudio(note.id, blob);
  await DB.saveNote(note);
  return note;
}

async function recoverDraft() {
  const chunks = await DB.getChunks();
  const meta = JSON.parse(localStorage.getItem('noticat.draftMeta') || '{}');
  const blob = new Blob(chunks, { type: meta.mime || chunks[0]?.type || 'audio/mp4' });
  const note = await createNote(blob, { kind: meta.kind || 'conversacion', duration: meta.elapsed || await audioDuration(blob), speakers: meta.speakers });
  await DB.clearChunks();
  toast('Grabación recuperada 😺');
  go('note', { id: note.id });
}

// ---------------- Grabadora ----------------
const Recorder = {
  active: false, paused: false, media: null, stream: null, chunks: [], startedAt: 0, elapsedBefore: 0,
  kind: 'conversacion', speakers: 0, wakeLock: null, raf: 0, analyser: null, ctx: null,

  elapsed() { return this.elapsedBefore + (this.paused || !this.active ? 0 : (Date.now() - this.startedAt) / 1000); },

  async start() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      alert('No tengo permiso para el micrófono. En el iPhone: Ajustes › Safari › Micrófono › Permitir.\n\n' + e.message);
      return false;
    }
    const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(m => window.MediaRecorder?.isTypeSupported?.(m)) || '';
    this.media = new MediaRecorder(this.stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
    this.chunks = [];
    await DB.clearChunks();
    localStorage.setItem('noticat.draftMeta', JSON.stringify({ kind: this.kind, speakers: this.speakers, mime: this.media.mimeType, startedAt: Date.now() }));
    this.media.ondataavailable = e => {
      if (e.data && e.data.size) {
        this.chunks.push(e.data);
        DB.addChunk(e.data).catch(() => {});
        const m = JSON.parse(localStorage.getItem('noticat.draftMeta') || '{}');
        m.elapsed = this.elapsed(); localStorage.setItem('noticat.draftMeta', JSON.stringify(m));
      }
    };
    this.media.start(5000); // respaldo cada 5 s
    this.active = true; this.paused = false; this.startedAt = Date.now(); this.elapsedBefore = 0;
    this.keepAwake();
    this.visualize();
    return true;
  },
  pause() {
    if (!this.active) return;
    if (!this.paused) { this.media.pause(); this.elapsedBefore = this.elapsed(); this.paused = true; }
    else { this.media.resume(); this.startedAt = Date.now(); this.paused = false; }
  },
  async stop() {
    if (!this.active) return null;
    const done = new Promise(r => (this.media.onstop = r));
    const elapsed = this.elapsed();
    this.media.stop();
    await done;
    this.stream.getTracks().forEach(t => t.stop());
    this.active = false; this.paused = false;
    cancelAnimationFrame(this.raf);
    try { this.ctx?.close(); } catch {}
    try { this.wakeLock?.release(); } catch {}
    const blob = new Blob(this.chunks, { type: this.media.mimeType || 'audio/mp4' });
    return { blob, elapsed };
  },
  async keepAwake() {
    try { this.wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
  },
  visualize() {
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      src.connect(this.analyser);
    } catch { this.analyser = null; }
    const data = new Uint8Array(256);
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const canvas = $('canvas.wave');
      const timer = $('.timer');
      if (timer) timer.textContent = AI.fmtTime(this.elapsed() * 1000);
      if (!canvas || !this.analyser) return;
      const dpr = devicePixelRatio || 1;
      const w = canvas.clientWidth * dpr, h = canvas.clientHeight * dpr;
      if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, w, h);
      this.analyser.getByteTimeDomainData(data);
      const bars = 40, bw = w / bars;
      g.fillStyle = this.paused ? '#E8C9A9' : '#F28C28';
      for (let i = 0; i < bars; i++) {
        let peak = 0;
        for (let j = 0; j < 6; j++) peak = Math.max(peak, Math.abs(data[(i * 6 + j) % 256] - 128));
        const bh = Math.max(4 * dpr, (peak / 128) * h * 1.6);
        g.beginPath();
        g.roundRect ? g.roundRect(i * bw + bw * .2, (h - bh) / 2, bw * .6, Math.min(bh, h), 3 * dpr) : g.rect(i * bw + bw * .2, (h - bh) / 2, bw * .6, Math.min(bh, h));
        g.fill();
      }
    };
    loop();
  },
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && Recorder.active) Recorder.keepAwake(); });

function renderRecord() {
  const R = Recorder;
  const pills = KINDS.map(k => `<button class="pill ${R.kind === k.id ? 'active' : ''}" data-kind="${k.id}" ${R.active ? 'disabled' : ''}>${k.emoji} ${k.label}</button>`).join('');
  view.innerHTML = `<div class="recorder ${R.active && !R.paused ? 'recording' : ''}">
    <div class="rec-cat"><img src="icons/cat.svg" alt=""></div>
    <div class="timer">${AI.fmtTime(R.elapsed() * 1000)}</div>
    <div class="muted">${R.active ? (R.paused ? '⏸ En pausa' : '<span class="rec-dot"></span>Grabando… el gato escucha') : '¿Qué vas a grabar?'}</div>
    <canvas class="wave"></canvas>
    <div class="type-pills">${pills}</div>
    <div class="rec-controls">
      ${R.active ? `<button class="small-round" id="pause">${R.paused ? '▶︎' : '⏸'}</button>` : ''}
      <button class="big-rec ${R.active ? 'stop' : ''}" id="rec">${R.active ? '■' : '🎙️'}</button>
      ${R.active ? `<button class="small-round" id="cancel">✕</button>` : ''}
    </div>
    <p class="muted" style="margin-top:22px;font-size:13px">Consejo: deja la pantalla encendida y Noticat abierta mientras grabas. iPhone pausa el micrófono si cambias de app o bloqueas el teléfono.</p>
  </div>`;
  view.querySelectorAll('.pill').forEach(p => p.addEventListener('click', () => { R.kind = p.dataset.kind; renderRecord(); }));
  $('#rec').addEventListener('click', async () => {
    if (!R.active) { if (await R.start()) renderRecord(); return; }
    const res = await R.stop();
    if (!res) return;
    if (res.blob.size < 2000) { toast('La grabación quedó vacía 😿'); await DB.clearChunks(); renderRecord(); return; }
    const note = await createNote(res.blob, { kind: R.kind, duration: res.elapsed, speakers: R.speakers });
    await DB.clearChunks();
    toast('Guardada 😺 Procesando…');
    go('note', { id: note.id });
    process(note.id);
  });
  $('#pause')?.addEventListener('click', () => { R.pause(); renderRecord(); });
  $('#cancel')?.addEventListener('click', async () => {
    if (!confirm('¿Descartar esta grabación?')) return;
    await R.stop(); await DB.clearChunks(); renderRecord();
  });
}

// ---------------- Procesamiento ----------------
const jobs = {};
async function process(id, { onlyAnalysis = false } = {}) {
  if (jobs[id]) return;
  jobs[id] = 'Preparando…';
  const refresh = () => { if (current.route === 'note' && current.id === id) renderNote(id); else if (current.route === 'home') renderHome(); };
  let note = await DB.getNote(id);
  try {
    if (!onlyAnalysis || !note.transcript) {
      note.status = 'transcribiendo'; note.error = null; await DB.saveNote(note); refresh();
      const blob = await DB.getAudio(id);
      const status = s => { jobs[id] = s; updateJobStatus(id); };
      const tr = await AI.transcribe(blob, {
        duration: note.duration, mime: note.mime || blob.type, onStatus: status,
        doneParts: note.partialParts || {},
        onPart: async (n, r) => { const cur = await DB.getNote(id); cur.partialParts = { ...(cur.partialParts || {}), [n]: r }; await DB.saveNote(cur); },
      });
      note = await DB.getNote(id);
      note.transcript = { utterances: tr.utterances, text: tr.text, multipart: tr.multipart, noDiarization: tr.noDiarization };
      delete note.partialParts;
      note.speakerNames = {}; note.suggestedNames = {};
      await DB.saveNote(note);
    }
    note.status = 'analizando'; await DB.saveNote(note);
    jobs[id] = 'Resumiendo y leyendo el ánimo…'; refresh();
    const analysis = await AI.analyze(note, { onStatus: s => { jobs[id] = s; updateJobStatus(id); }, people: People.all(), owner: People.owner() });
    note = await DB.getNote(id);
    // Audios largos: unificar las letras de hablantes de cada parte.
    const mapa = analysis.mapa_hablantes;
    if (note.transcript?.multipart && mapa && typeof mapa === 'object') {
      note.transcript.utterances = note.transcript.utterances.map(u => ({ ...u, speaker: String(mapa[u.speaker] || u.speaker).toUpperCase().slice(0, 1) }));
      note.transcript.multipart = false;
      delete analysis.mapa_hablantes;
    }
    // Conservar las tareas que ya marcaste como hechas.
    const doneBefore = new Set((note.analysis?.tareas || []).filter(t => t.hecha).map(t => normTask(t.que)));
    for (const t of analysis.tareas || []) if (doneBefore.has(normTask(t.que))) t.hecha = true;
    note.analysis = analysis;
    if (analysis.titulo && !note.titleEdited) note.title = analysis.titulo;
    if (!(note.tags || []).length && analysis.temas?.length) note.tags = analysis.temas.slice(0, 5).map(t => String(t).toLowerCase());
    // Nombres deducidos por Gemini: con confianza alta se ponen solos (puedes cambiarlos); si no, quedan como sugerencia.
    note.speakerNames = note.speakerNames || {};
    note.suggestedNames = {}; note.nameHints = {}; note.autoNames = note.autoNames || {};
    const autoAdded = [];
    for (const h of analysis.por_hablante || []) {
      const sp = h.hablante, name = (h.nombre_sugerido || '').trim();
      if (!sp || !name || /^null$/i.test(name)) continue;
      note.nameHints[sp] = { nombre: name, confianza: h.confianza || 'media', pista: h.pista || '' };
      if (note.speakerNames[sp] && !note.autoNames[sp]) continue; // lo pusiste tú: no se toca
      if (h.confianza === 'alta') { note.speakerNames[sp] = name; note.autoNames[sp] = true; autoAdded.push(name); }
      else note.suggestedNames[sp] = name;
    }
    if (autoAdded.length) People.add(autoAdded);
    note.status = 'lista';
    await DB.saveNote(note);
    toast('¡Nota lista! 😸');
  } catch (e) {
    console.error(e);
    note = await DB.getNote(id);
    note.status = 'error'; note.error = e.message;
    note.errorStep = note.transcript ? 'resumen' : 'transcripción';
    // Errores temporales: se reintenta solo la próxima vez que abras Noticat.
    note.retryLater = [500, 502, 503, 504, 'net'].includes(e.status) || (e.status === 429 && !/hoy/.test(e.message));
    await DB.saveNote(note);
    toast('😿 ' + e.message, 6000);
  } finally {
    delete jobs[id];
    refresh();
  }
}
const normTask = t => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
function updateJobStatus(id) {
  const el = $('#job-status');
  if (el && current.id === id) el.textContent = jobs[id];
}

// ---------------- Detalle de nota ----------------
async function renderNote(id) {
  const note = await DB.getNote(id);
  if (!note) return go('home');
  const tab = current.tab || 'resumen';
  const a = note.analysis;
  const speakers = [...new Set((note.transcript?.utterances || []).map(u => u.speaker))].sort();
  const allFolders = [...new Set((await DB.allNotes()).map(n => n.folder).filter(Boolean))].sort();

  let body = '';
  if (jobs[id]) {
    body += `<div class="card"><b>🐾 Trabajando…</b><div class="progress"><div></div></div><div class="muted" id="job-status">${esc(jobs[id])}</div>
      <div class="muted" style="font-size:12px;margin-top:6px">Puedes salir de esta pantalla, pero deja Noticat abierta.</div></div>`;
  } else if (note.status === 'error') {
    body += `<div class="card"><b>😿 Falló ${note.transcript ? 'el resumen' : 'la transcripción'}</b><p class="muted">${esc(note.error)}</p>
      <p class="muted" style="font-size:13px">La grabación está guardada${note.transcript ? ' y la transcripción también: solo se rehará el resumen' : ''}${note.partialParts ? ` (ya hay ${Object.keys(note.partialParts).length} parte(s) transcritas que no se repiten)` : ''}.</p>
      <button class="btn" id="retry">🐾 Reintentar</button></div>`;
  } else if (note.status === 'grabada' || (note.status !== 'lista' && !jobs[id])) {
    body += `<div class="card"><b>Grabación sin procesar</b><p class="muted">Transcribe, identifica quién habla y resume.</p>
      <button class="btn" id="retry">🐾 Procesar ahora</button></div>`;
  }

  if (note.transcript) {
    body += `<div class="segmented">
      ${[['resumen', 'Resumen'], ['hablantes', 'Personas'], ['transcripcion', 'Texto'], ['animo', 'Ánimo']]
        .map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'active' : ''}">${l}</button>`).join('')}
    </div>`;

    if (tab === 'resumen') {
      if (a) {
        body += `<div class="card"><h3>📝 Resumen</h3>${String(a.resumen || '').split(/\n+/).map(p => `<p>${esc(p)}</p>`).join('')}</div>`;
        if (a.puntos_clave?.length) body += `<div class="card"><h3>⭐ Puntos clave</h3><ul class="points">${a.puntos_clave.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>`;
        for (const ex of kindExtras(note.kind)) {
          const items = a[ex.key];
          if (Array.isArray(items) && items.length) body += `<div class="card"><h3>${ex.emoji} ${ex.title}</h3><ul class="points">${items.map(x => `<li>${esc(ex.fmt(x, q => whoLabel(note, q)))}</li>`).join('')}</ul></div>`;
        }
        if (a.tareas?.length) body += `<div class="card"><h3>✅ Tareas</h3>${a.tareas.map((t, i) => taskRow(note, t, i)).join('')}</div>`;
        if ((note.tags || []).length) body += `<div class="row wrap">${note.tags.map(t => `<span class="badge">#${esc(t)}</span>`).join('')}</div>`;
      } else body += `<p class="muted">Aún no hay resumen.</p>`;
    }

    if (tab === 'hablantes') {
      const people = People.all();
      body += `<div class="card"><h3>🏷️ Quién es quién</h3><p class="muted">Noticat deduce los nombres por lo que se dice. Los marcados con 🐾 los puso solo: revísalos y corrige si hace falta.</p>
        <datalist id="people-list">${people.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
        ${speakers.map(sp => {
          const hint = note.nameHints?.[sp];
          const auto = note.autoNames?.[sp] && note.speakerNames?.[sp];
          return `<div class="speaker-edit">
          <div class="avatar" style="background:${speakerColor(sp)}">${sp}</div>
          <input type="text" list="people-list" data-sp="${sp}" value="${esc(note.speakerNames?.[sp] || '')}" placeholder="${esc(note.suggestedNames?.[sp] ? '¿' + note.suggestedNames[sp] + '?' : 'Hablante ' + sp)}">
          ${note.suggestedNames?.[sp] && !note.speakerNames?.[sp] ? `<button class="btn secondary" data-suggest="${sp}" style="padding:8px 10px">Usar</button>` : ''}
        </div>
        ${hint ? `<div class="hint">${auto ? '🐾 Deducido' : '💡 Posible'}: ${esc(hint.nombre)} (${esc(hint.confianza)})${hint.pista ? ' — ' + esc(hint.pista) : ''}</div>` : ''}`;
        }).join('')}
        <button class="btn block" id="save-names" style="margin-top:8px">Guardar nombres</button></div>`;
      for (const h of a?.por_hablante || []) {
        body += `<div class="card"><div class="row"><div class="avatar" style="background:${speakerColor(h.hablante)}">${esc(h.hablante)}</div>
          <h3 style="margin:0">${esc(speakerName(note, h.hablante))}</h3><div class="spacer"></div><span title="${esc(h.animo)}" style="font-size:24px">${esc(h.emoji || '')}</span></div>
          <ul class="points" style="margin-top:8px">${(h.aportes || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>`;
      }
    }

    if (tab === 'transcripcion') {
      body += `<div class="card">${note.transcript.utterances.map(u => `<div class="utt">
        <div class="avatar" style="background:${speakerColor(u.speaker)}">${esc(u.speaker)}</div>
        <div class="utt-body"><div class="utt-who" style="color:${speakerColor(u.speaker)}">${esc(speakerName(note, u.speaker))}<span class="utt-time" data-seek="${u.start}">▶︎ ${AI.fmtTime(u.start)}</span></div>
        <div class="utt-text">${esc(u.text)}</div></div></div>`).join('')}</div>`;
    }

    if (tab === 'animo') {
      if (a?.animo_general) {
        body += `<div class="card" style="text-align:center"><div class="mood-big">${esc(a.animo_general.emoji || '🐱')}</div>
          <h3>${esc(a.animo_general.etiqueta)}</h3><p class="muted">${esc(a.animo_general.explicacion || '')}</p></div>`;
        for (const h of a.por_hablante || []) {
          body += `<div class="card row"><div class="avatar" style="background:${speakerColor(h.hablante)}">${esc(h.hablante)}</div>
            <b>${esc(speakerName(note, h.hablante))}</b><div class="spacer"></div><span>${esc(h.animo || '')}</span><span style="font-size:26px">${esc(h.emoji || '')}</span></div>`;
        }
        body += `<p class="muted" style="font-size:12px">El ánimo se deduce de lo que se dice (palabras y tono del texto), no de la voz. Es orientativo.</p>`;
      } else body += `<p class="muted">Aún no hay análisis de ánimo.</p>`;
    }
  }

  view.innerHTML = `<div class="note-head">
      <h2 id="title" contenteditable="true" spellcheck="false">${esc(note.title)}</h2>
      <div class="muted">${kindOf(note.kind).emoji} ${kindOf(note.kind).label} · ${fmtDate(note.createdAt)} · ${AI.fmtTime((note.duration || 0) * 1000)}</div>
      <audio id="player" controls preload="metadata"></audio>
    </div>
    ${body}
    ${note.status === 'lista' ? `<div class="section-title">Exportar</div>
      <div class="row"><button class="btn block" id="pdf">📄 PDF</button><button class="btn secondary block" id="md">📋 Copiar para Notion</button></div>` : ''}
    <div class="section-title">Más</div>
    <div class="card">
      <label class="field" style="margin-top:0"><span>Carpeta</span>
        <input type="text" id="folder" list="folder-list" value="${esc(note.folder || '')}" placeholder="Ej.: Universidad, Trabajo">
        <datalist id="folder-list">${allFolders.map(f => `<option value="${esc(f)}">`).join('')}</datalist></label>
      <label class="field"><span>Etiquetas (separadas por comas)</span>
        <input type="text" id="tags" value="${esc((note.tags || []).join(', '))}" placeholder="ej.: examen, presupuesto"></label>
      <label class="field"><span>Tipo de grabación</span>
        <select id="kind">${KINDS.map(k => `<option value="${k.id}" ${k.id === note.kind ? 'selected' : ''}>${k.emoji} ${k.label}</option>`).join('')}</select></label>
      <div class="row wrap">
        ${note.transcript ? `<button class="btn ghost" id="reanalyze">🔁 Rehacer resumen</button>` : ''}
        <button class="btn ghost" id="retranscribe">🎧 Volver a transcribir</button>
        <button class="btn danger" id="delete">🗑 Eliminar</button>
      </div>
    </div>`;

  DB.getAudio(id).then(b => { if (b) $('#player').src = URL.createObjectURL(b); });

  view.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { current.tab = b.dataset.tab; renderNote(id); }));
  view.querySelectorAll('[data-seek]').forEach(el => el.addEventListener('click', () => { const p = $('#player'); p.currentTime = +el.dataset.seek / 1000; p.play(); }));
  $('#retry')?.addEventListener('click', () => process(id, { onlyAnalysis: !!note.transcript }));
  $('#reanalyze')?.addEventListener('click', () => process(id, { onlyAnalysis: true }));
  $('#retranscribe').addEventListener('click', () => { if (confirm('¿Volver a transcribir desde el audio?')) process(id); });
  $('#delete').addEventListener('click', async () => { if (confirm('¿Eliminar esta nota y su audio?')) { await DB.deleteNote(id); go('home'); } });
  $('#kind').addEventListener('change', async e => { const n = await DB.getNote(id); n.kind = e.target.value; await DB.saveNote(n); toast('Tipo cambiado. Usa "Rehacer resumen" para aplicarlo.'); });
  $('#folder').addEventListener('change', async e => { const n = await DB.getNote(id); n.folder = e.target.value.trim(); await DB.saveNote(n); toast(n.folder ? `Guardada en 📁 ${n.folder}` : 'Sin carpeta'); });
  $('#tags').addEventListener('change', async e => {
    const n = await DB.getNote(id);
    n.tags = [...new Set(e.target.value.split(',').map(t => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))];
    await DB.saveNote(n); toast('Etiquetas guardadas');
  });
  bindTaskChecks(() => renderNote(id));
  $('#title').addEventListener('blur', async e => {
    const n = await DB.getNote(id); const t = e.target.textContent.trim();
    if (t && t !== n.title) { n.title = t; n.titleEdited = true; await DB.saveNote(n); toast('Título guardado'); }
  });
  view.querySelectorAll('[data-suggest]').forEach(b => b.addEventListener('click', () => {
    const sp = b.dataset.suggest; $(`input[data-sp="${sp}"]`).value = note.suggestedNames[sp];
  }));
  $('#save-names')?.addEventListener('click', async () => {
    const n = await DB.getNote(id);
    const before = n.speakerNames || {};
    n.speakerNames = {}; n.autoNames = n.autoNames || {};
    view.querySelectorAll('input[data-sp]').forEach(i => {
      const sp = i.dataset.sp, v = i.value.trim();
      if (v) n.speakerNames[sp] = v;
      if (v !== before[sp]) delete n.autoNames[sp]; // cambiado por ti: ya no es deducido
    });
    People.add(Object.values(n.speakerNames));
    await DB.saveNote(n); toast('Nombres guardados 😺 Los recordaré'); renderNote(id);
  });
  $('#pdf')?.addEventListener('click', async () => {
    const btn = $('#pdf'); btn.disabled = true; btn.textContent = 'Creando…';
    try {
      const n = await DB.getNote(id);
      const blob = await Exporter.pdf(n);
      const name = (n.title || 'Noticat').replace(/[\\/:*?"<>|]/g, '').slice(0, 60) + '.pdf';
      const file = new File([blob], name, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: n.title });
      else { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); }
    } catch (e) { if (e.name !== 'AbortError') toast('No pude crear el PDF: ' + e.message, 5000); }
    btn.disabled = false; btn.textContent = '📄 PDF';
  });
  $('#md')?.addEventListener('click', async () => {
    const n = await DB.getNote(id);
    try { await navigator.clipboard.writeText(Exporter.markdown(n)); toast('Copiado. Pégalo en Notion 📋'); }
    catch { toast('No pude copiar al portapapeles 😿'); }
  });
}

// ---------------- Tareas ----------------
function taskRow(note, t, i, showNote = false) {
  const who = t.quien && !/sin asignar/i.test(t.quien) ? whoLabel(note, t.quien) : '';
  return `<label class="task ${t.hecha ? 'done' : ''}">
    <input type="checkbox" data-task="${note.id}|${i}" ${t.hecha ? 'checked' : ''}>
    <div><div class="task-text">${esc(t.que)}</div>
      <div class="task-meta">${who ? '👤 ' + esc(who) : ''}${t.cuando ? ' · 📅 ' + esc(t.cuando) : ''}${showNote ? ` · <a href="#" data-open="${note.id}">${esc(note.title)}</a>` : ''}</div></div>
  </label>`;
}
function bindTaskChecks(rerender) {
  view.querySelectorAll('input[data-task]').forEach(cb => cb.addEventListener('change', async () => {
    const [nid, i] = cb.dataset.task.split('|');
    const n = await DB.getNote(nid);
    if (!n?.analysis?.tareas?.[i]) return;
    n.analysis.tareas[i].hecha = cb.checked;
    n.analysis.tareas[i].hechaEn = cb.checked ? Date.now() : null;
    await DB.saveNote(n);
    if (cb.checked) toast('¡Hecha! 😸');
    setTimeout(rerender, 350);
  }));
  view.querySelectorAll('[data-open]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); go('note', { id: a.dataset.open, tab: 'resumen' }); }));
}
const tasksState = { showDone: false };
async function renderTasks() {
  const notes = (await DB.allNotes()).filter(n => n.analysis?.tareas?.length);
  const pending = [], done = [];
  for (const n of notes) n.analysis.tareas.forEach((t, i) => (t.hecha ? done : pending).push({ n, t, i }));
  let html = `<h2 style="margin-top:0">✅ Tareas</h2>`;
  if (!pending.length && !done.length) {
    html += `<div class="empty"><img src="icons/cat.svg" alt=""><p>Aquí aparecerán las tareas que salgan de tus grabaciones.</p></div>`;
  } else {
    html += pending.length ? `<div class="card">${pending.map(x => taskRow(x.n, x.t, x.i, true)).join('')}</div>`
      : `<div class="card" style="text-align:center">😻 No tienes tareas pendientes.</div>`;
    if (done.length) {
      html += `<button class="btn ghost block" id="toggle-done">${tasksState.showDone ? 'Ocultar' : 'Ver'} hechas (${done.length})</button>`;
      if (tasksState.showDone) html += `<div class="card" style="margin-top:10px">${done.sort((a, b) => (b.t.hechaEn || 0) - (a.t.hechaEn || 0)).map(x => taskRow(x.n, x.t, x.i, true)).join('')}</div>`;
    }
  }
  view.innerHTML = html;
  bindTaskChecks(renderTasks);
  $('#toggle-done')?.addEventListener('click', () => { tasksState.showDone = !tasksState.showDone; renderTasks(); });
}

// ---------------- Copia de seguridad ----------------
async function shareOrDownload(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(file); const a = document.createElement('a');
  a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
const stamp = () => new Date().toISOString().slice(0, 10);
async function exportBackup(withAudio) {
  const notes = await DB.allNotes();
  const audio = {};
  if (withAudio) {
    for (const n of notes) {
      const b = await DB.getAudio(n.id);
      if (b) audio[n.id] = { mime: b.type, data: await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(b); }) };
    }
  }
  const s = Settings.get();
  const data = { app: 'noticat', version: 1, exportedAt: new Date().toISOString(), people: s.people || {}, notes, audio };
  const file = new File([JSON.stringify(data)], `noticat-copia-${stamp()}${withAudio ? '-con-audio' : ''}.json`, { type: 'application/json' });
  if (await shareOrDownload(file)) { Settings.set({ lastBackup: Date.now() }); toast('Copia lista 💾'); }
}
async function exportMarkdownAll() {
  const notes = await DB.allNotes();
  const md = notes.map(n => Exporter.markdown(n)).join('\n\n---\n\n');
  await shareOrDownload(new File([md], `noticat-notas-${stamp()}.md`, { type: 'text/markdown' }));
}
async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('Ese archivo no es una copia de Noticat 😿', 4000); }
  if (data.app !== 'noticat' || !Array.isArray(data.notes)) return toast('Ese archivo no es una copia de Noticat 😿', 4000);
  let added = 0, updated = 0;
  for (const n of data.notes) {
    const cur = await DB.getNote(n.id);
    if (cur && (cur.updatedAt || 0) >= (n.updatedAt || 0)) continue; // la del iPhone es igual o más nueva
    await DB.putNoteRaw(n); cur ? updated++ : added++;
    const a = data.audio?.[n.id];
    if (a && !(await DB.getAudio(n.id))) {
      const bytes = Uint8Array.from(atob(a.data), c => c.charCodeAt(0));
      await DB.saveAudio(n.id, new Blob([bytes], { type: a.mime }));
    }
  }
  const p = { ...(data.people || {}), ...(Settings.get().people || {}) };
  Settings.set({ people: p });
  toast(`Restauradas ${added} nota(s) nuevas y ${updated} actualizada(s) 😺`, 4000);
}

// ---------------- Preguntar ----------------
const chat = { history: [], scope: 'all', busy: false };
async function renderAsk() {
  const notes = (await DB.allNotes()).filter(n => n.transcript);
  const bubbles = chat.history.map(m => `<div class="bubble ${m.role === 'user' ? 'me' : 'cat'}">${esc(m.content)}</div>`).join('');
  view.innerHTML = `
    <label class="field" style="margin-top:0"><span>Preguntar sobre</span>
      <select id="scope"><option value="all">🐾 Todas mis notas (${notes.length})</option>
      ${notes.map(n => `<option value="${n.id}" ${chat.scope === n.id ? 'selected' : ''}>${esc(n.title)} · ${fmtDate(n.createdAt)}</option>`).join('')}</select></label>
    <div class="chat">
      ${chat.history.length ? bubbles : `<div class="empty" style="padding:20px"><img src="icons/cat.svg" style="width:90px" alt="">
        <p>Pregúntame lo que quieras sobre tus grabaciones.<br><i>"¿Qué tarea me dejó el profe el martes?"</i><br><i>"¿Qué opinaba Ana del presupuesto?"</i></p></div>`}
      ${chat.busy ? `<div class="bubble cat">🐾 Pensando…</div>` : ''}
    </div>
    <div style="height:70px"></div>
    <div class="chat-input"><div class="row">
      <textarea id="q" placeholder="Escribe tu pregunta…" ${chat.busy ? 'disabled' : ''}></textarea>
      <button class="btn" id="send" ${chat.busy ? 'disabled' : ''}>➤</button>
    </div></div>
    ${chat.history.length ? `<div style="text-align:center"><button class="btn ghost" id="clear" style="font-size:13px;padding:6px 12px">Nueva conversación</button></div>` : ''}`;
  $('#scope').value = chat.scope;
  $('#scope').addEventListener('change', e => { chat.scope = e.target.value; chat.history = []; renderAsk(); });
  $('#clear')?.addEventListener('click', () => { chat.history = []; renderAsk(); });
  const send = async () => {
    const q = $('#q').value.trim();
    if (!q || chat.busy) return;
    const scoped = chat.scope === 'all' ? notes : notes.filter(n => n.id === chat.scope);
    const prior = chat.history.slice();
    chat.history.push({ role: 'user', content: q });
    chat.busy = true; renderAsk(); window.scrollTo(0, document.body.scrollHeight);
    try {
      const ans = await AI.ask(q, scoped, prior);
      chat.history.push({ role: 'assistant', content: ans });
    } catch (e) {
      chat.history.pop();
      toast('😿 ' + e.message, 5000);
    }
    chat.busy = false;
    if (current.route === 'ask') { renderAsk(); window.scrollTo(0, document.body.scrollHeight); }
  };
  $('#send').addEventListener('click', send);
  $('#q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
}

// ---------------- Ajustes ----------------
function renderSettings() {
  const s = Settings.get();
  view.innerHTML = `<h2 style="margin-top:0">Ajustes</h2>
    <div class="card">
      <h3>✨ Gemini (gratis): transcribe, separa quién habla, resume y responde</h3>
      <ol class="points muted" style="font-size:14px">
        <li>Abre <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> e inicia sesión con tu cuenta de Google.</li>
        <li>Acepta los términos y toca <b>Create API key</b> (o copia la que ya aparece).</li>
        <li>No actives la facturación ("billing"): así se queda en el plan gratuito y nunca cobra.</li>
        <li>Pega la clave aquí abajo y toca <b>Probar clave</b>.</li>
      </ol>
      <label class="field"><span>Clave de Gemini</span><input type="password" id="gemini" value="${esc(s.geminiKey || '')}" autocomplete="off"></label>
      <label class="field"><span>Modelo para resúmenes y preguntas</span><select id="model">
        <option value="gemini-3.8-flash">Gemini 3.8 Flash (recomendado)</option>
        <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite (más rápido)</option>
      </select></label>
    </div>
    <div class="card">
      <h3>🙋 Tu nombre</h3>
      <label class="field"><span>Ayuda a Noticat a saber cuál de los hablantes eres tú</span><input type="text" id="owner" value="${esc(s.ownerName || 'Carlo')}"></label>
    </div>
    <div class="row"><button class="btn block" id="save">Guardar</button><button class="btn secondary block" id="test">Probar clave</button></div>
    <p class="muted" id="test-res"></p>
    <div class="card" id="backup">
      <h3>💾 Copia de seguridad (para tu laptop)</h3>
      <p class="muted">Tus notas viven en este iPhone. Para tenerlas en tu laptop: toca un botón, elige <b>Guardar en Archivos</b>, luego <b>Google Drive › Mi unidad › NOTAS CAT</b>. En la laptop aparecen solas en la carpeta Noticat › NOTAS CAT. (Necesitas la app gratis de Google Drive en el iPhone.)</p>
      <p class="muted" style="font-size:13px">${s.lastBackup ? 'Última copia: ' + fmtDate(s.lastBackup) : 'Aún no has hecho ninguna copia.'}</p>
      <div class="row wrap">
        <button class="btn" id="bk-full">💾 Copia completa (con audio)</button>
        <button class="btn secondary" id="bk-light">Copia sin audio</button>
        <button class="btn ghost" id="bk-md">📝 Notas legibles (.md)</button>
      </div>
      <label class="btn ghost block" style="margin-top:10px">♻️ Restaurar desde una copia
        <input type="file" id="bk-restore" accept="application/json,.json" hidden></label>
    </div>
    <div class="notice" style="margin-top:12px">🔒 Tu clave y tus notas se guardan solo en este iPhone. Para transcribir y resumir, el audio y el texto se envían a Gemini. En el plan gratuito Google puede usar ese contenido para mejorar sus productos: evita grabar información confidencial.<br><br>Límite gratuito: unas 300 transcripciones al día (cada trozo de 14 min cuenta como una).</div>
    <p class="muted" style="text-align:center;margin-top:20px">Noticat 0.1 · prototipo 🐾</p>`;
  $('#model').value = s.geminiModel || AI.DEFAULT_MODEL;
  const save = () => Settings.set({ geminiKey: $('#gemini').value.trim(), geminiModel: $('#model').value, ownerName: $('#owner').value.trim() || 'Carlo' });
  const busy = async (btn, fn) => { const t = btn.textContent; btn.disabled = true; btn.textContent = 'Preparando…'; try { await fn(); } catch (e) { toast('😿 ' + e.message, 5000); } btn.disabled = false; btn.textContent = t; renderSettings(); };
  $('#bk-full').addEventListener('click', e => busy(e.target, () => exportBackup(true)));
  $('#bk-light').addEventListener('click', e => busy(e.target, () => exportBackup(false)));
  $('#bk-md').addEventListener('click', e => busy(e.target, exportMarkdownAll));
  $('#bk-restore').addEventListener('change', async e => { const f = e.target.files[0]; if (f) { await importBackup(f); renderSettings(); } });
  if (current.anchor === 'backup') setTimeout(() => $('#backup').scrollIntoView({ behavior: 'smooth' }), 100);
  $('#save').addEventListener('click', () => { save(); toast('Guardado 😺'); });
  $('#test').addEventListener('click', async () => {
    save(); $('#test-res').textContent = 'Probando…';
    const r = await AI.testKeys();
    const fmt = v => v === 'ok' ? '✅' : v === 'falta' ? '— falta' : '❌ ' + v;
    $('#test-res').textContent = `Gemini: ${fmt(r.gemini)}`;
  });
}

// ---------------- Inicio ----------------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.();
go('home');
// Reintento automático de notas que fallaron por saturación o sin conexión.
setTimeout(async () => {
  for (const n of await DB.allNotes()) {
    if (n.status === 'error' && n.retryLater && AI.hasKey()) {
      const fresh = await DB.getNote(n.id); fresh.retryLater = false; await DB.saveNote(fresh);
      process(n.id, { onlyAnalysis: !!n.transcript });
    }
  }
}, 1500);
