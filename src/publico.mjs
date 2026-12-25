import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { discoverPublic } from './descubrir.mjs';

const execute = promisify(execFile);
const ytDlp = process.env.YT_DLP || 'yt-dlp';
const threadsCli = process.env.THREADS_CLI || 'th';
const series = /\b(?:Kra|Juan\s+de\s+la\s+tinaja)\b/iu;
const profiles = {
  youtube: [
    'https://www.youtube.com/channel/UCIE-aF9_C67u0kYdiw2uQ-Q/videos',
    'https://www.youtube.com/channel/UCIE-aF9_C67u0kYdiw2uQ-Q/shorts',
  ],
  tiktok: ['https://www.tiktok.com/@moniverso5', 'https://www.tiktok.com/@moniverso2', 'https://www.tiktok.com/@usuinaflor'],
};

async function run(binary, args) {
  const { stdout } = await execute(binary, args, {
    encoding: 'utf8', timeout: 90000, maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

async function metadata(target, flat = false) {
  const flags = ['--ignore-config', '--skip-download', '--no-warnings', '--socket-timeout', '15',
    '--retries', '1', '--extractor-retries', '1', '--dump-json'];
  flags.push(flat ? '--flat-playlist' : '--no-playlist');
  const output = await run(ytDlp, [...flags, target]);
  return output.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}

function counters(fields) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0));
}

function published(item, previous) {
  if (typeof item.upload_date === 'string' && /^\d{8}$/.test(item.upload_date)) {
    return item.upload_date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  }
  return previous?.publicado || '';
}

function historicVideos(history, platform) {
  const items = new Map();
  for (const row of history) {
    if (row[1] === platform && row[2] === 'video' && row[3] && row[6]) {
      items.set(row[3], { id: row[3], titulo: row[4], categoria: row[5], url: row[6], publicado: row[7] });
    }
  }
  return items;
}

async function threadVideos(previous) {
  const accounts = ['moniverso7', 'moniversoeditorial'];
  const results = await Promise.allSettled(accounts.map(async account => {
    const output = await run(threadsCli, ['profile', account, '--posts', '--no-cache', '-o', 'json']);
    return JSON.parse(output);
  }));
  const posts = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const videos = posts.filter(post => post.media_type === 'VIDEO').map(post => ({
    id: post.shortcode, titulo: post.text, url: post.permalink, publicado: post.timestamp,
    categoria: 'VIDEO',
    metricas: counters({
      me_gusta: post.like_count, comentarios: post.reply_count,
      republicaciones: post.repost_count, citas: post.quote_count,
      visualizaciones: post.view_count,
    }),
  })).filter(post => post.id && Object.keys(post.metricas).length);
  return { videos, parcial: results.some(result => result.status === 'rejected') ||
    [...previous.keys()].some(id => !videos.some(post => post.id === id)) };
}

export async function collectPublic(platform, history) {
  const previous = historicVideos(history, platform);
  if (platform === 'threads') return threadVideos(previous);

  const candidates = new Map(previous);
  const newlyDiscovered = new Set();
  const playlistMetrics = new Map();
  let parcial = false;
  if (platform === 'facebook' || platform === 'x') {
    try {
      const entries = await discoverPublic(platform);
      let discovered = 0;
      for (const item of entries) {
        const existing = candidates.get(item.id);
        if (!existing) {
          discovered++;
          newlyDiscovered.add(item.id);
        }
        candidates.set(item.id, { ...existing, ...item, titulo: existing?.titulo || item.titulo || '',
          publicado: existing?.publicado || item.publicado || '' });
      }
      console.log(platform + ': perfil público, ' + entries.length + ' vídeos recientes, ' + discovered + ' nuevos');
    } catch (error) {
      parcial = true;
      console.log(platform + ': no se pudo examinar el perfil público (' + error.message + ')');
    }
  }
  if (platform === 'instagram') {
    const script = fileURLToPath(new URL('./instagram_publico.py', import.meta.url));
    const python = process.env.PYTHON || 'python';
    const accounts = ['moniverso7', 'usuinaflor'];
    const results = await Promise.allSettled(accounts.map(async account =>
      JSON.parse(await run(python, [script, account]))));
    for (const [index, result] of results.entries()) {
      const account = accounts[index];
      if (result.status === 'fulfilled') {
        const entries = result.value.filter(item => account !== 'usuinaflor' || series.test(item.titulo || ''));
        for (const item of entries) {
          if (!candidates.has(item.id)) newlyDiscovered.add(item.id);
          const known = candidates.get(item.id);
          candidates.set(item.id, { ...known, ...item, titulo: known?.titulo || item.titulo || '',
            publicado: known?.publicado || item.publicado || '' });
        }
        console.log('instagram @' + account + ': ' + entries.length + ' vídeos seleccionados');
      } else {
        parcial = true;
        console.log('instagram @' + account + ': no se pudo enumerar los vídeos públicos');
      }
    }
  }
  for (const profile of profiles[platform] || []) {
    try {
      const entries = await metadata(profile, true);
      const selected = entries.filter(item => !profile.endsWith("/@usuinaflor") ||
        series.test(item.title || "") || series.test(item.description || "") || series.test(previous.get(item.id)?.titulo || ""));
      for (const item of selected) {
        if (!item.id) continue;
        const target = platform === 'youtube' ? 'https://www.youtube.com/watch?v=' + item.id : item.url;
        if (!target || !/^https:\/\//.test(target)) continue;
        const known = candidates.get(item.id);
        if (!known) newlyDiscovered.add(item.id);
        candidates.set(item.id, { ...known, id: item.id, titulo: known?.titulo || item.title || '',
          url: target, publicado: published(item, known) });
        if (platform === 'tiktok') {
          const metricas = counters({ visualizaciones: item.view_count, me_gusta: item.like_count,
            comentarios: item.comment_count, compartidos: item.repost_count });
          if (Object.keys(metricas).length === 4) playlistMetrics.set(item.id, metricas);
        }
      }
      console.log(platform + ' ' + profile + ': ' + selected.length + ' vídeos seleccionados');
    } catch { parcial = true; }
  }
  const videos = [];
  const items = [...candidates.values()];
  for (let offset = 0; offset < items.length; offset += 4) {
    await Promise.all(items.slice(offset, offset + 4).map(async previousItem => {
      try {
        if (playlistMetrics.has(previousItem.id)) {
          videos.push({ ...previousItem, metricas: playlistMetrics.get(previousItem.id) });
          return;
        }
        const [item] = await metadata(previousItem.url);
        if (!item) throw new Error('sin_datos');
        if (platform === 'x' && String(item.uploader_id).toLowerCase() !== 'moniverso7') throw new Error('cuenta_distinta');
        const metricas = counters({
          visualizaciones: platform === 'facebook' || platform === 'x' ? undefined : item.view_count,
          reproducciones_publicas: platform === 'facebook' ? item.view_count : undefined,
          impresiones: platform === 'x' ? item.view_count : undefined,
          me_gusta: item.like_count, comentarios: item.comment_count,
          compartidos: platform === 'tiktok' ? item.repost_count : undefined,
          republicaciones: platform === 'x' ? item.repost_count : undefined,
        });
        if (!Object.keys(metricas).length) throw new Error('sin_metricas');
        videos.push({
          ...previousItem, titulo: previousItem.titulo || item.title || '',
          publicado: published(item, previousItem), metricas,
        });
      } catch (error) {
        parcial = true;
        if (error.message !== 'cuenta_distinta' && newlyDiscovered.has(previousItem.id)) {
          // Retain a confirmed public permalink even when its metrics are temporarily unavailable.
          videos.push({ ...previousItem, metricas: { registro_publico: 1 } });
        }
      }
    }));
  }
  return { videos, parcial };
}
