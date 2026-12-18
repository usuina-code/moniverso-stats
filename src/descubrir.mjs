const facebookProfile = 'https://www.facebook.com/moniverso.2026/reels/';
const xProfile = 'https://x.com/Moniverso7';
const facebookOwner = '61597102745683';
const facebookPage = '1475075099027382';
const publicAgent = 'Mozilla/5.0 (compatible; MoniversoStats/1.0; +https://moniverso.com)';

async function publicHtml(url, agent) {
  const response = await fetch(url, {
    headers: { 'User-Agent': agent, Accept: 'text/html' },
    signal: AbortSignal.timeout(25000),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('perfil_http_' + response.status);
  return response.text();
}

function visitObjects(root, visitor) {
  if (!root || typeof root !== 'object') return;
  visitor(root);
  for (const value of Object.values(root)) visitObjects(value, visitor);
}

export function extractFacebookReels(html) {
  const videos = new Map();
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(script[1]); }
    catch { continue; }
    visitObjects(data, object => {
      const story = object.profile_reel_node?.node;
      if (!story || story.unpublished_content_type !== 'PUBLISHED') return;
      let tracking;
      try { tracking = JSON.parse(story.tracking); }
      catch { return; }
      if (String(story.video?.owner?.id) !== facebookOwner ||
          String(tracking.page_id) !== facebookPage) return;
      const id = String(story.post_id ?? '');
      const reelId = String(story.video?.id ?? '');
      if (!/^\d+$/.test(id) || !/^\d+$/.test(reelId)) return;
      const published = story.creation_time;
      videos.set(id, {
        id,
        titulo: story.message?.text?.split('\n')[0] || '',
        categoria: 'Reel',
        url: 'https://www.facebook.com/reel/' + reelId + '/',
        publicado: Number.isFinite(published) ? new Date(published * 1000).toISOString() : '',
      });
    });
  }
  return [...videos.values()];
}

export function extractXVideos(html) {
  const videos = new Map();
  const links = [...html.matchAll(/data-href=["']\/Moniverso7\/status\/(\d{16,22})["']/gi)];
  for (const [index, link] of links.entries()) {
    const end = links[index + 1]?.index ?? html.length;
    const entry = html.slice(link.index, end);
    const article = entry.match(/<article\b[\s\S]*?<\/article>/i)?.[0];
    if (!article || !/<video\b|aria-label=["']Video["']/i.test(article)) continue;
    const id = link[1];
    videos.set(id, {
      id,
      url: 'https://x.com/Moniverso7/status/' + id,
      categoria: 'VIDEO',
    });
  }
  return [...videos.values()];
}

export async function discoverPublic(platform) {
  let videos;
  if (platform === 'facebook') {
    // The public search-indexed page exposes the server-rendered reel objects.
    videos = extractFacebookReels(await publicHtml(facebookProfile, 'Googlebot'));
  } else if (platform === 'x') {
    try { videos = extractXVideos(await publicHtml(xProfile, publicAgent)); }
    catch (error) {
      if (error.message === 'perfil_http_429') throw error;
      videos = [];
    }
    if (!videos.length) {
      const desktopAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36';
      videos = extractXVideos(await publicHtml(xProfile, desktopAgent));
    }
  } else throw new Error('plataforma_no_admitida');
  if (!videos.length) throw new Error('perfil_sin_videos_visibles');
  return videos;
}
