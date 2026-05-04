const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const PORT = process.env.PORT || 3000;
const BASE_URL = 'https://asurascans.com';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: BASE_URL,
};

// ─────────────────────────────────────────────
// Health Check
// ─────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ ok: true });
});

// ─────────────────────────────────────────────
// Search (Asura API)
// ─────────────────────────────────────────────
app.get('/api/search', async (req, res) => {
  const { q } = req.query;

  if (!q) {
    return res.json({ results: [] });
  }

  try {
    const { data } = await axios.get(
      `https://api.asurascans.com/api/search?q=${encodeURIComponent(q)}`,
      {
        timeout: 12000,
        headers: {
          'User-Agent': HEADERS['User-Agent'],
          Accept: 'application/json',
        },
      }
    );

    const source = Array.isArray(data)
      ? data
      : data.results || data.data || [];

    const results = source.map((item) => ({
      title: item.title || item.name || 'Untitled',
      slug: item.slug,
      thumbnail:
        item.thumbnail ||
        item.cover ||
        item.image ||
        '',
    }));

    res.json({ results });
  } catch (err) {
    console.error('[search]', err.message);

    res.status(500).json({
      error: err.message,
    });
  }
});

// ─────────────────────────────────────────────
// Title Detail + Chapters
// ─────────────────────────────────────────────
app.get('/api/title/:slug', async (req, res) => {
  try {
    const url = `${BASE_URL}/comics/${req.params.slug}`;

    const { data } = await axios.get(url, {
      headers: HEADERS,
      timeout: 15000,
    });

    const $ = cheerio.load(data);

    const title =
      $('h1').first().text().trim() ||
      $('title').text().trim();

    const cover =
      $('img[src*="covers"]').first().attr('src') || '';

    const description =
      $('meta[name="description"]').attr('content') ||
      '';

    const chapters = [];
    const seen = new Set();

    $('a[href*="/chapter/"]').each((_, el) => {
      const href = $(el).attr('href');

      if (!href) return;

      const fullUrl = href.startsWith('http')
        ? href
        : BASE_URL + href;

      if (seen.has(fullUrl)) return;

      seen.add(fullUrl);

      const chapterNum = href.split('/').pop();

      chapters.push({
        label: `Chapter ${chapterNum}`,
        url: fullUrl,
      });
    });

    chapters.sort((a, b) => {
      const na = parseFloat(a.label.replace('Chapter ', ''));
      const nb = parseFloat(b.label.replace('Chapter ', ''));
      return nb - na;
    });

    res.json({
      title,
      cover,
      description,
      chapters,
    });
  } catch (err) {
    console.error('[title]', err.message);

    res.status(500).json({
      error: err.message,
    });
  }
});

// ─────────────────────────────────────────────
// Chapter Images
// ─────────────────────────────────────────────
app.get('/api/chapter', async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({
      error: 'url required',
    });
  }

  try {
    const { data } = await axios.get(url, {
      headers: HEADERS,
      timeout: 15000,
    });

    const $ = cheerio.load(data);

    const images = [];
    const seen = new Set();

    $('img').each((_, el) => {
      const src = $(el).attr('src');

      if (
        src &&
        src.includes('/asura-images/chapters/') &&
        src.endsWith('.webp') &&
        !seen.has(src)
      ) {
        seen.add(src);
        images.push(src);
      }
    });

    res.json({
      count: images.length,
      images,
    });
  } catch (err) {
    console.error('[chapter]', err.message);

    res.status(500).json({
      error: err.message,
    });
  }
});

// ─────────────────────────────────────────────
// Image Proxy (for OCR / Translation)
// ─────────────────────────────────────────────
app.get('/api/image', async (req, res) => {
  const { url, b64 } = req.query;

  if (!url) {
    return res.status(400).send('url required');
  }

  try {
    const response = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 20000,
      headers: {
        ...HEADERS,
        Accept: 'image/webp,image/*,*/*',
      },
    });

    const mime =
      response.headers['content-type'] || 'image/webp';

    if (b64 === '1') {
      const base64 = Buffer.from(response.data).toString(
        'base64'
      );

      return res.json({
        mime,
        base64,
      });
    }

    res.setHeader('Content-Type', mime);
    res.setHeader(
      'Cache-Control',
      'public, max-age=86400'
    );

    res.send(response.data);
  } catch (err) {
    console.error('[image]', err.message);

    res.status(502).send('image load failed');
  }
});

// ─────────────────────────────────────────────
// Start Server
// ─────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Asura Translator running on ${PORT}`);
});