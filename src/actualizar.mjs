import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { collectPublic } from './publico.mjs';
import { discoverPublic } from './descubrir.mjs';

const columns = ['fecha_utc', 'plataforma', 'tipo', 'id', 'titulo', 'categoria', 'url', 'publicado', 'metrica', 'valor', 'estado'];
const day = new Date().toISOString().slice(0, 10);
const env = process.env;
const destination = new URL('../data/estadisticas.csv', import.meta.url);

function parseCsv(input, separator = ',') {
  const rows = [];
  let row = [], field = '', quoted = false;
  const content = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (char === '"') {
      if (quoted && content[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && char === separator) {
      row.push(field); field = '';
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && content[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new Error('CSV incompleto');
  if (row.length || field) { row.push(field); rows.push(row); }
  return rows;
}

function csv(rows) {
  return '\uFEFF' + rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join('\n') + '\n';
}

function requireEnv(...names) {
  if (names.some(name => !env[name])) throw new Error('sin_configurar');
  return names.map(name => env[name]);
}

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('http_' + response.status);
  return response;
}
async function json(url, token, options = {}) {
  const headers = { ...options.headers };
  if (token) headers.Authorization = 'Bearer ' + token;
  const body = await (await request(url, { ...options, headers })).json();
  if (body.error && (typeof body.error !== 'object' || body.error.code !== 'ok')) throw new Error('api_error');
  return body;
}
function url(base, params) {
  const result = new URL(base);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) result.searchParams.set(key, value);
  return result;
}
function add(rows, platform, entity, metrics) {
  for (const [metric, value] of Object.entries(metrics)) {
    if (value === undefined || value === null || value === '') continue;
    if (!Number.isFinite(Number(value))) throw new Error('metrica_invalida');
    rows.push([day, platform, entity.type, entity.id, entity.title, entity.category, entity.url, entity.published, metric, String(value), 'ok']);
  }
}
function video(id, title, link, published, category = '') {
  return { type: 'video', id: String(id), title: title ?? '', url: link ?? '', published: published ?? '', category };
}

async function moniverso(rows) {
  const [header, ...books] = parseCsv(await (await request('https://moniverso.com/api/stats.csv')).text(), ';');
  const expected = ['Libro', 'Categoría', 'Descargas completadas', 'Lecturas', 'Valoraciones', 'Media sobre 5', 'Comentarios'];
  if (expected.some((col, i) => header?.[i] !== col) || !books.length) throw new Error('csv_formato');
  for (const [title, category, downloads, reads, ratings, average, comments] of books) {
    if (!title || !category || [downloads, reads, ratings, comments].some(v => !/^\d+$/.test(v ?? ''))) throw new Error('csv_fila');
    const id = createHash('sha256').update(title.normalize('NFC')).digest('hex').slice(0, 24);
    add(rows, 'moniverso', { type: 'libro', id, title, category, url: 'https://moniverso.com', published: '' },
      { descargas: downloads, lecturas: reads, valoraciones: ratings, media_sobre_5: average?.replace(',', '.'), comentarios: comments });
  }
}

async function youtube(rows) {
  const [key, channel] = requireEnv('YOUTUBE_API_KEY', 'YOUTUBE_CHANNEL_ID');
  const get = (resource, params) => json(url('https://www.googleapis.com/youtube/v3/' + resource, { ...params, key }));
  const c = (await get('channels', { part: 'contentDetails', id: channel })).items?.[0];
  if (!c) throw new Error('canal_no_encontrado');
  let pageToken;
  do {
    const page = await get('playlistItems', { part: 'contentDetails', playlistId: c.contentDetails.relatedPlaylists.uploads, maxResults: 50, pageToken });
    const ids = page.items.map(v => v.contentDetails.videoId);
    if (ids.length) {
      const result = await get('videos', { part: 'snippet,statistics', id: ids.join(',') });
      for (const v of result.items) add(rows, 'youtube', video(v.id, v.snippet.title, 'https://www.youtube.com/watch?v=' + v.id, v.snippet.publishedAt),
        { visualizaciones: v.statistics.viewCount, me_gusta: v.statistics.likeCount, comentarios: v.statistics.commentCount });
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
}

async function tiktok(rows) {
  const [token] = requireEnv('TIKTOK_ACCESS_TOKEN');
  let cursor, more;
  do {
    const page = await json(url('https://open.tiktokapis.com/v2/video/list/', { fields: 'id,title,create_time,share_url,view_count,like_count,comment_count,share_count' }), token,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ max_count: 20, cursor }) });
    for (const v of page.data.videos ?? []) add(rows, 'tiktok', video(v.id, v.title, v.share_url, new Date(v.create_time * 1000).toISOString()),
      { visualizaciones: v.view_count, me_gusta: v.like_count, comentarios: v.comment_count, compartidos: v.share_count });
    cursor = page.data.cursor; more = page.data.has_more;
  } while (more);
}

const graph = (path, params, token) => json(url('https://graph.facebook.com/' + (env.META_GRAPH_VERSION || 'v25.0') + '/' + path, params), token);
async function* graphPages(first, token) {
  let page = await first;
  while (true) {
    yield* page.data;
    const next = page.paging?.next;
    if (!next) break;
    page = await json(next, token);
  }
}
function insight(data, name) {
  const metric = data.find(item => item.name === name);
  return metric?.values?.[0]?.value;
}

async function instagram(rows) {
  const [token, account] = requireEnv('INSTAGRAM_ACCESS_TOKEN', 'INSTAGRAM_ACCOUNT_ID');
  for await (const v of graphPages(graph(account + '/media', { fields: 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count', limit: 100 }, token), token)) {
    if (v.media_type !== 'VIDEO') continue;
    const stats = await graph(v.id + '/insights', { metric: 'views,reach,shares,saved' }, token);
    add(rows, 'instagram', video(v.id, v.caption, v.permalink, v.timestamp, v.media_product_type),
      { visualizaciones: insight(stats.data, 'views'), alcance: insight(stats.data, 'reach'), compartidos: insight(stats.data, 'shares'), guardados: insight(stats.data, 'saved'), me_gusta: v.like_count, comentarios: v.comments_count });
  }
}

async function facebook(rows) {
  const [token, account] = requireEnv('FACEBOOK_ACCESS_TOKEN', 'FACEBOOK_PAGE_ID');
  for await (const v of graphPages(graph(account + '/videos', { fields: 'id,title,description,permalink_url,created_time', limit: 100 }, token), token)) {
    const stats = await graph(v.id + '/video_insights', { metric: 'total_video_views,total_video_reactions_by_type_total', period: 'lifetime' }, token);
    const reactions = insight(stats.data, 'total_video_reactions_by_type_total');
    add(rows, 'facebook', video(v.id, v.title || v.description, new URL(v.permalink_url || '/' + v.id, 'https://www.facebook.com').href, v.created_time),
      { visualizaciones: insight(stats.data, 'total_video_views'), reacciones: reactions && Object.values(reactions).reduce((a, b) => a + Number(b), 0) });
  }
}

async function threads(rows) {
  const [token, account] = requireEnv('THREADS_ACCESS_TOKEN', 'THREADS_ACCOUNT_ID');
  const get = (path, params) => json(url('https://graph.threads.net/v1.0/' + path, params), token);
  for await (const v of graphPages(get(account + '/threads', { fields: 'id,text,media_type,permalink,timestamp,children', limit: 50 }), token)) {
    if (v.media_type !== 'VIDEO' && v.media_type !== 'CAROUSEL_ALBUM') continue;
    if (v.media_type === 'CAROUSEL_ALBUM') {
      const children = await get(v.id + '/children', { fields: 'id,media_type' });
      if (!children.data.some(child => child.media_type === 'VIDEO')) continue;
    }
    const stats = await get(v.id + '/insights', { metric: 'views,likes,replies,reposts,quotes,shares' });
    add(rows, 'threads', video(v.id, v.text, v.permalink, v.timestamp, v.media_type),
      { visualizaciones: insight(stats.data, 'views'), me_gusta: insight(stats.data, 'likes'), comentarios: insight(stats.data, 'replies'), republicaciones: insight(stats.data, 'reposts'), citas: insight(stats.data, 'quotes'), compartidos: insight(stats.data, 'shares') });
  }
}

async function x(rows) {
  const [token, account] = requireEnv('X_BEARER_TOKEN', 'X_USER_ID');
  let pagination_token;
  do {
    const page = await json(url('https://api.x.com/2/users/' + account + '/tweets', { max_results: 100, 'tweet.fields': 'created_at,public_metrics,attachments', expansions: 'attachments.media_keys', 'media.fields': 'type,public_metrics', pagination_token }), token);
    const media = new Map((page.includes?.media ?? []).map(item => [item.media_key, item]));
    for (const v of page.data ?? []) {
      const videos = (v.attachments?.media_keys ?? []).map(key => media.get(key)).filter(item => item?.type === 'video' || item?.type === 'animated_gif');
      if (!videos.length) continue;
      const views = videos.map(item => item.public_metrics?.view_count);
      add(rows, 'x', video(v.id, v.text, 'https://x.com/i/status/' + v.id, v.created_at),
        { visualizaciones: views.every(value => value !== undefined) ? views.reduce((sum, value) => sum + value, 0) : undefined, impresiones: v.public_metrics?.impression_count, me_gusta: v.public_metrics?.like_count, comentarios: v.public_metrics?.reply_count, republicaciones: v.public_metrics?.retweet_count, citas: v.public_metrics?.quote_count });
    }
    pagination_token = page.meta?.next_token;
  } while (pagination_token);
}

const sources = { moniverso, youtube, instagram, facebook, x, threads, tiktok };
let history = [];
try {
  const [header, ...existing] = parseCsv(await readFile(destination, 'utf8'));
  if (JSON.stringify(header) !== JSON.stringify(columns)) throw new Error('Cabecera del histórico inesperada');
  history = existing;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

let failed = false;
const browserMode = process.argv[2] === '--browser';
const captures = browserMode ? JSON.parse((await readFile(process.argv[3], 'utf8')).replace(/^\uFEFF/, '')) : {};
const platformFilter = process.argv[2] === '--platforms' ? (process.argv[3] || '').split(',') : null;
if (platformFilter?.some(platform => !Object.hasOwn(sources, platform))) throw new Error('Plataforma no admitida');
const providers = browserMode ? Object.entries(captures) : Object.entries(sources)
  .filter(([platform]) => !platformFilter || platformFilter.includes(platform));
for (const [platform, collect] of providers) {
  if (!Object.hasOwn(sources, platform) || (browserMode && platform === 'moniverso')) throw new Error('Plataforma no admitida');
  const rows = [];
  let state = 'ok';
  try {
    if (browserMode) {
      if (!['ok_navegador', 'parcial_navegador', 'error_navegador'].includes(collect.estado)) throw new Error('estado_invalido');
      state = collect.estado;
      if (state === 'error_navegador') throw new Error(state);
      if (!Array.isArray(collect.videos)) throw new Error('formato_navegador');
      for (const item of collect.videos) {
        if (typeof item.id !== 'string' || !item.id || !item.metricas || typeof item.metricas !== 'object') throw new Error('formato_navegador');
        if (Object.entries(item.metricas).some(([metric, value]) => typeof value !== 'number' ||
          !Number.isFinite(value) || (value < 0 && metric !== 'seguidores_netos'))) throw new Error('metrica_invalida');
        add(rows, platform, video(item.id, item.titulo, item.url, item.publicado, item.categoria), item.metricas);
      }
    } else {
      try {
        await collect(rows);
      } catch (error) {
        if (platform === 'moniverso' || process.env.PUBLIC_STATS !== '1') throw error;
        if ((process.env.PUBLIC_LOCAL_ONLY || '').split(',').includes(platform)) {
          if (platform === 'facebook') {
            try {
              const entries = await discoverPublic(platform);
              const known = new Set(history.filter(row => row[1] === platform && row[2] === 'video').map(row => row[3]));
              const unseen = entries.filter(item => !known.has(item.id));
              for (const item of unseen) {
                add(history, platform, video(item.id, item.titulo, item.url, item.publicado, item.categoria),
                  { registro_publico: 1 });
              }
              console.log(platform + ': perfil público, ' + entries.length + ' vídeos recientes, ' + unseen.length + ' nuevos');
            } catch (discoveryError) {
              console.log(platform + ': no se pudo examinar el perfil público (' + discoveryError.message + ')');
            }
          }
          throw new Error('pendiente_local');
        }
        rows.length = 0;
        const { videos, parcial } = await collectPublic(platform, history);
        if (!videos.length) throw new Error('error_publico');
        state = parcial ? 'parcial_publico' : 'ok_publico';
        for (const item of videos) {
          add(rows, platform, video(item.id, item.titulo, item.url, item.publicado, item.categoria), item.metricas);
        }
      }
    }
    const unique = new Map(rows.map(row => [JSON.stringify([row[2], row[3], row[8]]), row]));
    if (state === 'parcial_navegador' || state.endsWith('_publico')) {
      history = history.filter(row => row[0] !== day || row[1] !== platform ||
        (row[2] !== 'estado' && !unique.has(JSON.stringify([row[2], row[3], row[8]]))));
    } else {
      history = history.filter(row => row[0] !== day || row[1] !== platform);
    }
    history.push(...unique.values());
    console.log(platform + ': ' + unique.size + ' observaciones');
  } catch (error) {
    state = /^(sin_configurar|http_\d+|api_error|csv_formato|csv_fila|metrica_invalida|canal_no_encontrado|error_navegador|formato_navegador|estado_invalido|error_publico|pendiente_local)$/.test(error.message) ? error.message : 'error';
    if (!browserMode && state === 'sin_configurar' && platform !== 'moniverso') {
      const current = history.find(row => row[0] === day && row[1] === platform && row[2] === 'estado');
      if (current?.[10]?.endsWith('_navegador') && current[10] !== 'pendiente_navegador') continue;
      if (history.some(row => row[1] === platform && row[2] === 'estado' && ['ok_navegador', 'parcial_navegador'].includes(row[10]))) state = 'pendiente_navegador';
    } else if (state !== 'pendiente_local') failed = true;
    if (['error_publico', 'pendiente_local'].includes(state) && history.some(row => row[0] === day && row[1] === platform &&
      row[2] === 'estado' && ['ok_publico', 'parcial_publico'].includes(row[10]))) {
      console.log(platform + ': ' + state + ' (se conserva la captura pública anterior del día)');
      continue;
    }
    history = history.filter(row => !(row[0] === day && row[1] === platform && row[2] === 'estado'));
    console.log(platform + ': ' + state);
  }
  history.push([day, platform, 'estado', '', '', '', '', '', 'actualizacion', '', state]);
}
history.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]) || a[3].localeCompare(b[3]) || a[8].localeCompare(b[8]));
const temporary = new URL('../data/estadisticas.csv.tmp', import.meta.url);
await writeFile(temporary, csv([columns, ...history]), 'utf8');
await rename(temporary, destination);
if (failed) process.exitCode = 1;
