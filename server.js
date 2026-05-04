const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const PORT = process.env.PORT || 3000;
const BASE_URL = 'https://comix.to';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://comix.to/',
};

// ─── 헬스체크 (Render 슬립 방지용) ─────────────────
app.get('/health', (req, res) => res.json({ ok: true }));

// ─── 검색 ────────────────────────────────────────────
app.get('/api/search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.json({ results: [] });

  try {
    const searchUrl =
      `${BASE_URL}/browser?keyword=${encodeURIComponent(q)}` +
      `&order=relevance%3Adesc&genres=-87264,-87266,-87268,-87265`;

    console.log('[SEARCH]', searchUrl);

    const { data } = await axios.get(searchUrl, {
      headers: HEADERS,
      timeout: 12000,
    });

    const $ = cheerio.load(data);
    const results = [];
    const seen = new Set();

    $('a[href*="/title/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const slug = href.match(/\/title\/([^\/\?#]+)/)?.[1];
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const img = $(el).find('img');
      const title = img.attr('alt') || $(el).text().trim();
      const thumb = img.attr('src') || img.attr('data-src') || '';

      if (title) {
        results.push({
          title: title.trim(),
          slug,
          thumbnail: thumb.startsWith('http') ? thumb : BASE_URL + thumb
        });
      }
    });

    res.json({ results });
  } catch (err) {
    console.error('[search]', err.response?.status, err.message);
    res.status(500).json({
      error: err.message
    });
  }
});

// ─── 만화 상세 + 챕터 목록 ───────────────────────────
app.get('/api/title/:slug', async (req, res) => {
  try {
    const { data } = await axios.get(`${BASE_URL}/title/${req.params.slug}`, {
      headers: HEADERS, timeout: 12000,
    });
    const $ = cheerio.load(data);

    const title =
      $('h1').first().text().trim() ||
      $('meta[property="og:title"]').attr('content') || '';

    const cover =
      $('meta[property="og:image"]').attr('content') ||
      $('img[src*="cover"], img[src*="thumb"]').first().attr('src') || '';

    const description =
      $('meta[name="description"]').attr('content') ||
      $('[class*="desc"], [class*="synopsis"], [class*="summary"]').first().text().trim() || '';

    const chapters = [];
    const seenChap = new Set();

    $('a[href*="/read/"], a[href*="/chapter"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const label = $(el).text().trim().replace(/\s+/g, ' ');
      const url = href.startsWith('http') ? href : BASE_URL + href;
      if (url && label && !seenChap.has(url)) {
        seenChap.add(url);
        chapters.push({ label: label.substring(0, 80), url });
      }
    });

    res.json({ title, cover, description, chapters });
  } catch (err) {
    console.error('[title]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── 챕터 이미지 목록 ────────────────────────────────
app.get('/api/chapter', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url 파라미터 필요' });

  try {
    const { data } = await axios.get(url, { headers: HEADERS, timeout: 15000 });
    const $ = cheerio.load(data);
    const images = [];
    const seen = new Set();

    const addImg = (src) => {
      if (src && src.startsWith('http') && !seen.has(src)) {
        // 아이콘/로고 등 소형 이미지 제외
        if (!src.match(/logo|icon|avatar|banner|ad\.|ads\./i)) {
          seen.add(src);
          images.push(src);
        }
      }
    };

    // 1순위: 명확한 리더 컨테이너
    const priority = [
      '.reader-content img', '.chapter-content img',
      '.reading-content img', '#chapter-images img',
      '.page-chapter img', '[class*="reader"] img',
      '[class*="chapter"] img', '[id*="reader"] img',
    ];
    for (const sel of priority) {
      $(sel).each((_, el) => {
        addImg($(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src'));
      });
      if (images.length > 0) break;
    }

    // 2순위: URL 패턴으로 필터링
    if (images.length === 0) {
      $('img').each((_, el) => {
        const src = $(el).attr('src') || $(el).attr('data-src') || '';
        if (src.match(/page|chapter|manga|comic|read|\d{2,}/i)) addImg(src);
      });
    }

    // 3순위: 스크립트 내 이미지 URL 파싱
    if (images.length === 0) {
      $('script').each((_, el) => {
        const txt = $(el).html() || '';
        (txt.match(/https?:\/\/[^"'\s\\]+\.(?:jpg|jpeg|png|webp)(\?[^"'\s\\]*)?/gi) || [])
          .forEach(addImg);
      });
    }

    res.json({ images, count: images.length });
  } catch (err) {
    console.error('[chapter]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── 이미지 프록시 (CORS 우회 + base64 옵션) ─────────
app.get('/api/image', async (req, res) => {
  const { url, b64 } = req.query;
  if (!url) return res.status(400).send('url 필요');

  try {
    const response = await axios.get(url, {
      headers: { ...HEADERS, Accept: 'image/*,*/*;q=0.8' },
      responseType: 'arraybuffer',
      timeout: 20000,
    });
    const mime = response.headers['content-type'] || 'image/jpeg';

    // AI 번역용 base64 요청
    if (b64 === '1') {
      const b64str = Buffer.from(response.data).toString('base64');
      return res.json({ base64: b64str, mime });
    }

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(response.data);
  } catch (err) {
    console.error('[image]', err.message);
    res.status(502).send('이미지 로드 실패');
  }
});

app.listen(PORT, () => {
  console.log(`✅ Comix Translator server: http://localhost:${PORT}`);
});