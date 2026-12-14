# 🐱 Noticat

App personal de notas por voz para iPhone (prototipo 0.1). Graba conversaciones, clases, charlas y reuniones; las transcribe en español, identifica quién habla, detecta el ánimo, resume, exporta a PDF y responde preguntas sobre tus notas.

Es una **PWA** (app web instalable): no necesita Mac ni App Store. Se abre en Safari y se añade a la pantalla de inicio.

## Qué hace

- 🎙️ Grabar (con pausa, respaldo cada 5 s por si la app se cierra) o importar un audio.
- 📝 Transcripción en español con hablantes separados (AssemblyAI).
- 🧠 Resumen, puntos clave, tareas, "quién dijo qué" y ánimo (Claude).
- 🏷️ Renombrar "Hablante A/B" por nombres reales.
- 📄 PDF con resumen, puntos clave, quién dijo qué y transcripción completa.
- 📋 "Copiar para Notion": copia la nota en Markdown para pegarla en Notion.
- 💬 Preguntar sobre todas tus notas o una en concreto.

## Claves necesarias

Se introducen en la app (⚙︎ Ajustes) y se guardan solo en el iPhone.

1. **AssemblyAI** → https://www.assemblyai.com (cuenta gratuita con crédito inicial). Copia la API key del panel.
2. **Claude** → https://console.anthropic.com → API Keys. Requiere añadir saldo.

## Instalar en el iPhone

1. Publicar esta carpeta en un hosting HTTPS (GitHub Pages, Netlify o Cloudflare Pages). El micrófono solo funciona con HTTPS.
2. Abrir la URL en **Safari** del iPhone.
3. Botón Compartir → **Añadir a pantalla de inicio**.
4. Abrir Noticat desde el icono, ir a ⚙︎ y pegar las claves.

## Limitaciones del prototipo

- iOS pausa el micrófono si bloqueas el teléfono o cambias de app: deja Noticat abierta mientras grabas.
- El ánimo se deduce del texto, no del tono de voz.
- La cámara para ayudar a identificar hablantes queda para una versión siguiente.

## Estructura

```
index.html            pantalla principal
styles.css            tema gatuno naranja y blanco
js/db.js              almacenamiento local (IndexedDB)
js/ai.js              AssemblyAI + Claude
js/pdf.js             PDF y Markdown
js/app.js             pantallas y grabadora
sw.js                 funcionamiento sin conexión
manifest.webmanifest  datos de instalación
icons/                icono del gato
vendor/               jsPDF
```

Para probar en el ordenador: `python -m http.server 8765` y abrir http://localhost:8765
