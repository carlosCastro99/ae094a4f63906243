// Exportação do vídeo. 1.ª escolha: H.264 em MP4 com WebCodecs. Alternativa: MediaRecorder (em tempo real).
export const FPS = 24;

const H264 = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f'];

async function pickEncoder(width, height, bitrate, codecs) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const codec of codecs) {
    const config = { codec, width, height, bitrate, framerate: FPS, ...(codec.startsWith('avc1') ? { avc: { format: 'avc' } } : {}) };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return config; } catch { /* tenta o seguinte */ }
  }
  return null;
}

/**
 * draw(i): desenha a foto i no canvas (assíncrono). holds[i]: nº de frames que ela fica no ecrã.
 * Devolve {blob, mime, ext, codec, frames, method}. codecs só é passado nos testes.
 */
export async function exportVideo({ canvas, holds, draw, onProgress = () => {}, signal, codecs = H264, method = 'auto' }) {
  const { width, height } = canvas;
  const bitrate = 8_000_000;
  const stop = () => { if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError'); };
  const config = method === 'recorder' ? null : await pickEncoder(width, height, bitrate, codecs);
  if (config) {
    try { return await withWebCodecs(); } catch (e) {
      if (e.name === 'AbortError' || typeof MediaRecorder === 'undefined') throw e;
      console.warn('WebCodecs falhou, a usar MediaRecorder', e);
    }
  }
  return withRecorder();

  async function withWebCodecs() {
    const { Muxer, ArrayBufferTarget } = await import(new URL('../../../vendor/mp4/mp4-muxer.js', import.meta.url).href);
    const kind = config.codec.startsWith('avc1') ? 'avc' : config.codec.startsWith('vp09') ? 'vp9' : 'av1';
    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: kind, width, height, frameRate: FPS }, fastStart: 'in-memory' });
    let failure = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { failure ??= e; } },
      error: (e) => { failure ??= e; },
    });
    try {
      enc.configure(config);
      let n = 0;
      for (let i = 0; i < holds.length; i++) {
        stop();
        await draw(i);
        for (let k = 0; k < holds[i]; k++, n++) {
          while (enc.encodeQueueSize > 4 && !failure) { await new Promise((r) => setTimeout(r, 4)); stop(); }
          if (failure) throw failure;
          const t = Math.round((n * 1e6) / FPS);
          const frame = new VideoFrame(canvas, { timestamp: t, duration: Math.round(((n + 1) * 1e6) / FPS) - t });
          enc.encode(frame, { keyFrame: n % FPS === 0 });
          frame.close();
        }
        onProgress((i + 1) / holds.length);
      }
      await enc.flush();
      if (failure) throw failure;
      muxer.finalize();
      return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), mime: 'video/mp4', ext: 'mp4', codec: config.codec, frames: n, method: 'webcodecs' };
    } finally { if (enc.state !== 'closed') enc.close(); }
  }

  async function withRecorder() {
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) throw new Error('Este telemóvel não consegue criar o vídeo. É preciso iOS 16.4 ou mais recente.');
    const mime = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const stream = canvas.captureStream(FPS);
    const rec = new MediaRecorder(stream, { ...(mime && { mimeType: mime }), videoBitsPerSecond: bitrate });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const ended = new Promise((res, rej) => { rec.onstop = res; rec.onerror = (e) => rej(e.error || new Error('A gravação falhou.')); });
    ended.catch(() => {});
    const ctx = canvas.getContext('2d');
    let n = 0, flip = false;
    try {
      await draw(0);
      rec.start(500);
      for (let i = 0; i < holds.length; i++) {
        stop();
        if (i) await draw(i);
        const end = performance.now() + (holds[i] * 1000) / FPS;
        while (performance.now() < end) { // o canvas só emite frames quando é tocado
          ctx.fillStyle = (flip = !flip) ? '#101616' : '#111717'; // um pixel no canto, invisível
          ctx.fillRect(0, 0, 1, 1);
          await new Promise((r) => setTimeout(r, 1000 / FPS));
        }
        n += holds[i];
        onProgress((i + 1) / holds.length);
      }
      rec.stop();
      await ended;
    } finally {
      if (rec.state !== 'inactive') rec.stop();
      stream.getTracks().forEach((t) => t.stop());
    }
    const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
    return { blob: new Blob(chunks, { type }), mime: type, ext: type === 'video/mp4' ? 'mp4' : 'webm', codec: rec.mimeType, frames: n, method: 'recorder' };
  }
}
