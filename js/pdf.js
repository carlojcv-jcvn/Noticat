// Exportación a PDF (y a texto para pegar en Notion).
const Exporter = (() => {
  const ORANGE = [242, 140, 40];
  const INK = [43, 33, 24];
  const MUTED = [122, 106, 92];

  // Las fuentes estándar del PDF no tienen emojis: los quitamos.
  const clean = s => String(s ?? '')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...')
    .trim();

  let catPng;
  async function loadCat() {
    if (catPng) return catPng;
    const blob = await (await fetch('icons/icon-192.png')).blob();
    catPng = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    return catPng;
  }

  const speakerName = (note, sp) => (note.speakerNames || {})[sp] || `Hablante ${sp}`;
  let who = q => q; // se fija por nota

  async function pdf(note) {
    who = q => (/^[A-Z]$/.test(q) ? speakerName(note, q) : q);
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 48;
    let y = 0;

    const newPageIfNeeded = (h) => { if (y + h > H - 50) { doc.addPage(); y = 56; } };
    const text = (str, { size = 11, bold = false, color = INK, indent = 0, gap = 4 } = {}) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      doc.setTextColor(...color);
      const lines = doc.splitTextToSize(clean(str), W - M * 2 - indent);
      const lh = size * 1.35;
      for (const line of lines) { newPageIfNeeded(lh); doc.text(line, M + indent, y); y += lh; }
      y += gap;
    };
    const heading = (str) => {
      newPageIfNeeded(40);
      y += 8;
      doc.setFillColor(...ORANGE);
      doc.roundedRect(M, y - 13, 4, 18, 2, 2, 'F');
      text(str, { size: 14, bold: true, indent: 12, gap: 6 });
    };
    const bullet = (str, indent = 0) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
      const lines = doc.splitTextToSize(clean(str), W - M * 2 - 16 - indent);
      newPageIfNeeded(15);
      doc.setFillColor(...ORANGE); doc.circle(M + indent + 4, y - 4, 2.2, 'F');
      doc.setTextColor(...INK);
      for (const line of lines) { newPageIfNeeded(15); doc.text(line, M + indent + 16, y); y += 15; }
      y += 3;
    };

    // Cabecera
    doc.setFillColor(...ORANGE);
    doc.rect(0, 0, W, 96, 'F');
    try { doc.addImage(await loadCat(), 'PNG', M, 18, 60, 60); } catch {}
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(20);
    doc.text(doc.splitTextToSize(clean(note.title), W - M * 2 - 80)[0], M + 76, 46);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
    const kindLabel = { conversacion: 'Conversación', clase: 'Clase', charla: 'Charla', reunion: 'Reunión' }[note.kind] || 'Nota';
    doc.text(`${kindLabel} · ${new Date(note.createdAt).toLocaleString('es')} · ${AI.fmtTime((note.duration || 0) * 1000)}`, M + 76, 66);
    doc.text('Noticat', W - M, 84, { align: 'right' });
    y = 128;

    const a = note.analysis || {};
    const speakers = [...new Set((note.transcript?.utterances || []).map(u => u.speaker))];
    if (speakers.length) text('Participantes: ' + speakers.map(s => speakerName(note, s)).join(', '), { color: MUTED });
    if (a.animo_general) text(`Ánimo general: ${a.animo_general.etiqueta} - ${a.animo_general.explicacion || ''}`, { color: MUTED });
    if (a.temas?.length) text('Temas: ' + a.temas.join(', '), { color: MUTED });

    if (a.resumen) { heading('Resumen'); for (const p of String(a.resumen).split(/\n+/)) text(p, { gap: 6 }); }
    if (a.puntos_clave?.length) { heading('Puntos clave'); a.puntos_clave.forEach(p => bullet(p)); }
    for (const ex of kindExtras(note.kind)) {
      if (Array.isArray(a[ex.key]) && a[ex.key].length) { heading(ex.title); a[ex.key].forEach(x => bullet(ex.fmt(x, who))); }
    }
    if (a.tareas?.length) {
      heading('Tareas');
      a.tareas.forEach(t => bullet(`${t.que}${t.quien ? ' — ' + (/^[A-Z]$/.test(t.quien) ? speakerName(note, t.quien) : t.quien) : ''}${t.cuando ? ' (' + t.cuando + ')' : ''}`));
    }
    if (a.por_hablante?.length) {
      heading('Quién dijo qué');
      for (const h of a.por_hablante) {
        text(`${speakerName(note, h.hablante)}${h.animo ? '  ·  ánimo: ' + h.animo : ''}`, { bold: true, gap: 2 });
        (h.aportes || []).forEach(p => bullet(p, 8));
        y += 4;
      }
    }

    if (note.transcript?.utterances?.length) {
      heading('Transcripción');
      for (const u of note.transcript.utterances) {
        text(`${speakerName(note, u.speaker)}  [${AI.fmtTime(u.start)}]`, { size: 10, bold: true, color: ORANGE, gap: 0 });
        text(u.text, { size: 10, gap: 6 });
      }
    }

    // Pie de página
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(9); doc.setTextColor(...MUTED);
      doc.text(`Noticat · ${i}/${pages}`, W / 2, H - 24, { align: 'center' });
    }
    return doc.output('blob');
  }

  // Markdown listo para pegar en Notion
  function markdown(note) {
    const a = note.analysis || {};
    const L = [];
    L.push(`# ${note.title}`);
    if (note.folder || (note.tags || []).length) L.push(`${note.folder ? '📁 ' + note.folder + '  ' : ''}${(note.tags || []).map(t => '#' + t).join(' ')}`);
    L.push(`*${new Date(note.createdAt).toLocaleString('es')} · ${AI.fmtTime((note.duration || 0) * 1000)}*`);
    if (a.animo_general) L.push(`**Ánimo general:** ${a.animo_general.emoji || ''} ${a.animo_general.etiqueta} — ${a.animo_general.explicacion || ''}`);
    if (a.resumen) L.push('', '## Resumen', a.resumen);
    if (a.puntos_clave?.length) L.push('', '## Puntos clave', ...a.puntos_clave.map(p => `- ${p}`));
    who = q => (/^[A-Z]$/.test(q) ? speakerName(note, q) : q);
    for (const ex of kindExtras(note.kind)) {
      if (Array.isArray(a[ex.key]) && a[ex.key].length) L.push('', `## ${ex.title}`, ...a[ex.key].map(x => `- ${ex.fmt(x, who)}`));
    }
    if (a.tareas?.length) L.push('', '## Tareas', ...a.tareas.map(t => `- [${t.hecha ? 'x' : ' '}] ${t.que}${t.quien ? ' — ' + (/^[A-Z]$/.test(t.quien) ? speakerName(note, t.quien) : t.quien) : ''}${t.cuando ? ' (' + t.cuando + ')' : ''}`));
    if (a.por_hablante?.length) {
      L.push('', '## Quién dijo qué');
      for (const h of a.por_hablante) {
        L.push(`### ${speakerName(note, h.hablante)} ${h.emoji || ''}`);
        (h.aportes || []).forEach(p => L.push(`- ${p}`));
      }
    }
    if (note.transcript?.utterances?.length) {
      L.push('', '## Transcripción');
      note.transcript.utterances.forEach(u => L.push(`**${speakerName(note, u.speaker)}** [${AI.fmtTime(u.start)}]: ${u.text}`, ''));
    }
    return L.join('\n');
  }

  return { pdf, markdown };
})();
