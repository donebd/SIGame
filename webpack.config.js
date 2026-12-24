const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const fs = require('fs');

const os = require('os');

function getLocalExternalIP() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(interfaces)) {
    // Skip virtual/tunnel/VPN adapters when looking for LAN IP
    if (/vethernet|wsl|docker|vbox|vmware|virtual|loopback|tailscale|amnezia|vpn|wireguard|zerotier|radichi|radmin|hamachi|tun|tap/i.test(name)) {
      continue;
    }
    for (const iface of interfaces[name] || []) {
      if ('IPv4' !== iface.family || iface.internal) {
        continue;
      }
      // Skip Windows APIPA link-local (169.254.x.x) and Tailscale/VPN CGNAT (100.x.x.x)
      if (iface.address.startsWith('169.254.') || iface.address.startsWith('100.')) {
        continue;
      }
      candidates.push(iface.address);
    }
  }
  // Prefer standard Wi-Fi / LAN ranges (192.168.x.x or 10.x.x.x)
  const lanIp = candidates.find(ip => ip.startsWith('192.168.') || ip.startsWith('10.'));
  return lanIp || candidates[0] || 'localhost';
}

module.exports = (env, argv) => {
  const isProduction = argv.mode === 'production';
  const localIP = getLocalExternalIP();

  return {
    entry: {
      bundle: './src/app.ts',
      mobile: './src/mobile.ts'
    },
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: '[name].js',
      clean: true,
    },
    resolve: {
      extensions: ['.ts', '.js'],
      alias: {
        '@': path.resolve(__dirname, 'src'),
        '@types': path.resolve(__dirname, 'src/types'),
        '@services': path.resolve(__dirname, 'src/services'),
        '@ui': path.resolve(__dirname, 'src/ui'),
        '@media': path.resolve(__dirname, 'src/media'),
        '@utils': path.resolve(__dirname, 'src/utils'),
        '@state': path.resolve(__dirname, 'src/state'),
        '@sigame/pack-core': path.resolve(__dirname, 'packages/pack-core/src/index.ts'),
      },
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          use: 'ts-loader',
          exclude: /node_modules/,
        },
        {
          test: /\.css$/,
          use: isProduction
            ? [MiniCssExtractPlugin.loader, 'css-loader']
            : ['style-loader', 'css-loader'],
        },
      ],
    },
    plugins: [
      ...(isProduction ? [
        new MiniCssExtractPlugin({
          filename: 'styles.css',
        }),
      ] : []),
      new HtmlWebpackPlugin({
        template: './src/index.template.html',
        filename: 'SIGame.html',
        inject: 'body',
        chunks: ['bundle'],
        minify: isProduction ? {
          collapseWhitespace: true,
          removeComments: true,
          removeRedundantAttributes: true,
          removeScriptTypeAttributes: true,
          removeStyleLinkTypeAttributes: true,
          useShortDoctype: true,
        } : false,
        ...(isProduction ? {
          scriptLoading: 'blocking',
        } : {}),
      }),
      new HtmlWebpackPlugin({
        template: './src/mobile.template.html',
        filename: 'mobile.html',
        inject: 'body',
        chunks: ['mobile'],
        minify: isProduction ? {
          collapseWhitespace: true,
          removeComments: true,
        } : false,
      }),
      // Custom plugin to inline JS (and CSS) into HTML files in production.
      // Both SIGame.html and mobile.html become fully self-contained.
      ...(isProduction ? [{
        apply: (compiler) => {
          compiler.hooks.afterEmit.tap('InlineAssetsPlugin', (compilation) => {
            const outDir = compilation.outputOptions.path;

            /**
             * Reads `htmlFile`, replaces the <script src="jsFile"> tag with an
             * inline <script> block, writes back, then deletes the JS file.
             */
            function inlineJs(htmlFile, jsFile) {
              const htmlPath = path.join(outDir, htmlFile);
              const jsPath = path.join(outDir, jsFile);
              if (!fs.existsSync(htmlPath) || !fs.existsSync(jsPath)) return;

              let html = fs.readFileSync(htmlPath, 'utf8');
              const jsContent = fs.readFileSync(jsPath, 'utf8');
              const escapedName = jsFile.replace(/\./g, '\\.');
              html = html.replace(
                new RegExp(`<script[^>]*src=["'][^"']*${escapedName}["'][^>]*><\\/script>`, 'i'),
                () => `<script>${jsContent}</script>`
              );
              fs.writeFileSync(htmlPath, html, 'utf8');
              fs.unlinkSync(jsPath);
            }

            // --- SIGame.html: inline bundle.js + styles.css ---
            inlineJs('SIGame.html', 'bundle.js');

            const htmlPath = path.join(outDir, 'SIGame.html');
            const cssPath = path.join(outDir, 'styles.css');
            if (fs.existsSync(htmlPath) && fs.existsSync(cssPath)) {
              let html = fs.readFileSync(htmlPath, 'utf8');
              const cssContent = fs.readFileSync(cssPath, 'utf8');
              html = html.replace(/<link\b[^>]*href=["']styles\.css["'][^>]*>/i, () => `<style>${cssContent}</style>`);
              fs.writeFileSync(htmlPath, html, 'utf8');
              fs.unlinkSync(cssPath);
            }

            // --- mobile.html: inline mobile.js (makes it fully self-contained) ---
            inlineJs('mobile.html', 'mobile.js');
          });
        },
      }] : []),
    ],
    devServer: {
      static: {
        directory: path.join(__dirname, 'dist'),
      },
      compress: true,
      port: 9000,
      open: [`http://${localIP}:9000/SIGame.html`],
      host: '0.0.0.0', // Allow access from local network
      allowedHosts: 'all', // Disable host check
      client: {
        overlay: false, // Optional: disable overlay if it gets annoying on mobile
      },
      setupMiddlewares: (middlewares, devServer) => {
        if (!devServer) {
          throw new Error('webpack-dev-server is not defined');
        }

        // Add body parser for JSON requests
        const express = devServer.compiler.webpack.express || require('express');
        devServer.app.use('/api/dev-log', express.json({ limit: '50mb' }));
        devServer.app.use('/api/dev-memory', express.json({ limit: '10mb' }));

        devServer.app.get('/api/local-ip', (_req, res) => {
          res.json({ ip: getLocalExternalIP() });
        });

        devServer.app.post('/api/dev-log', (req, res) => {
          console.log(`[DevLog Middleware] Received POST request to /api/dev-log with body:`, Object.keys(req.body));
          try {
            const { sessionId, logType, content } = req.body;
            if (!sessionId) {
              console.log('[DevLog Middleware] Rejected: sessionId is required');
              return res.status(400).json({ error: 'sessionId is required' });
            }

            const logDir = path.join(__dirname, 'logs');
            if (!fs.existsSync(logDir)) {
              fs.mkdirSync(logDir);
            }

            const safeSessionId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
            const filePath = path.join(logDir, `generation_${safeSessionId}.log`);
            const timestamp = new Date().toISOString();
            
            const logEntry = `\n=========================================\n[${timestamp}] [${logType}]\n=========================================\n${content}\n`;
            fs.appendFileSync(filePath, logEntry);

            res.json({ success: true });
          } catch (e) {
            console.error('Failed to write dev log', e);
            res.status(500).json({ error: e.message });
          }
        });

        devServer.app.get('/api/dev-memory', (req, res) => {
          try {
            const sessionId = req.query.sessionId;
            if (!sessionId) return res.status(400).json({ error: 'sessionId is required' });
            const memDir = path.join(__dirname, 'memory');
            const safeSessionId = sessionId.toString().replace(/[^a-zA-Z0-9_-]/g, '_');
            const filePath = path.join(memDir, `memory_${safeSessionId}.md`);
            
            if (fs.existsSync(filePath)) {
              const content = fs.readFileSync(filePath, 'utf-8');
              res.json({ success: true, content });
            } else {
              res.json({ success: true, content: '' });
            }
          } catch (e) {
            res.status(500).json({ error: e.message });
          }
        });

        devServer.app.post('/api/dev-memory', (req, res) => {
          try {
            const { sessionId, content } = req.body;
            if (!sessionId || !content) return res.status(400).json({ error: 'sessionId and content required' });
            
            const memDir = path.join(__dirname, 'memory');
            if (!fs.existsSync(memDir)) fs.mkdirSync(memDir);
            
            const safeSessionId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
            const filePath = path.join(memDir, `memory_${safeSessionId}.md`);
            
            fs.appendFileSync(filePath, content + '\n\n');
            res.json({ success: true });
          } catch (e) {
            console.error('Failed to write dev memory', e);
            res.status(500).json({ error: e.message });
          }
        });

        // ─── AI Tool Proxy Endpoints (CORS-free search, URL reader, YouTube) ───
        const decodeHtmlEntities = (str) => String(str || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&quot;/gi, '"')
          .replace(/&laquo;/gi, '«')
          .replace(/&raquo;/gi, '»')
          .replace(/&ndash;/gi, '–')
          .replace(/&mdash;/gi, '—')
          .replace(/&#x27;|&#39;|&apos;/gi, "'")
          .replace(/&amp;/gi, '&')
          .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
          .replace(/\s+/g, ' ')
          .trim();

        const htmlToCleanText = (html) => {
          const stripped = String(html || '')
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
            .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
            .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
            .replace(/<header[\s\S]*?<\/header>/gi, ' ')
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(/<\/?(h[1-6]|p|div|li|tr|br|article|section|blockquote)[^>]*>/gi, '\n');
          return stripped
            .split('\n')
            .map(line => decodeHtmlEntities(line))
            .filter(line => line.length >= 4)
            .join('\n');
        };

        // 1. Web Search endpoint: Brave API (if key) -> DuckDuckGo HTML -> Bing HTML
        devServer.app.get('/api/tools/web-search', async (req, res) => {
          const rawQuery = String(req.query.q || '').trim();
          // Strip excessive quotes that cause DuckDuckGo/Bing to return 0 or irrelevant spam results
          const query = rawQuery.replace(/["«»„“”]/g, ' ').replace(/\s+/g, ' ').trim() || rawQuery;
          const count = Math.min(Number(req.query.count) || 6, 10);
          const braveKey = String(req.headers['x-brave-key'] || req.query.braveKey || '').trim();

          if (!query) return res.status(400).json({ error: 'q is required' });

          // Tier 1: Brave Search API (if key is provided)
          if (braveKey) {
            try {
              const params = new URLSearchParams({ q: query, count: String(count), text_decorations: 'false' });
              const braveRes = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
                headers: {
                  'Accept': 'application/json',
                  'X-Subscription-Token': braveKey,
                },
                signal: AbortSignal.timeout(8000),
              });
              if (braveRes.ok) {
                const data = await braveRes.json();
                const webResults = (data.web?.results || []).slice(0, count).map((r) => ({
                  title: r.title || 'Untitled',
                  url: r.url || '',
                  snippet: decodeHtmlEntities(r.description || ''),
                }));
                if (webResults.length > 0) {
                  return res.json({ source: 'brave', results: webResults });
                }
              }
            } catch (e) {
              console.warn('[/api/tools/web-search] Brave failed, falling back to DDG:', e.message);
            }
          }

          // Tier 2: DuckDuckGo HTML search
          try {
            const ddgRes = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
              },
              signal: AbortSignal.timeout(8000),
            });
            if (ddgRes.ok) {
              const html = await ddgRes.text();
              const links = [...html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
              const snippets = [...html.matchAll(/<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi)];
              const results = [];
              for (let i = 0; i < Math.min(links.length, count); i++) {
                let url = links[i][1];
                const uddg = url.match(/uddg=([^&]+)/);
                if (uddg) {
                  try { url = decodeURIComponent(uddg[1]); } catch {}
                }
                const title = decodeHtmlEntities(links[i][2]);
                const snippet = snippets[i] ? decodeHtmlEntities(snippets[i][1]) : '';
                if (title && url.startsWith('http') && !url.includes('duckduckgo.com/y.js')) {
                  results.push({ title, url, snippet });
                }
              }
              if (results.length > 0) {
                return res.json({ source: 'duckduckgo', results });
              }
            }
          } catch (e) {
            console.warn('[/api/tools/web-search] DDG HTML failed:', e.message);
          }

          // Tier 3: Bing HTML fallback
          try {
            const bingRes = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}`, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
              },
              signal: AbortSignal.timeout(8000),
            });
            if (bingRes.ok) {
              const html = await bingRes.text();
              const blocks = [...html.matchAll(/<li class="b_algo"[\s\S]*?<\/li>/gi)];
              const results = [];
              for (const b of blocks.slice(0, count)) {
                const blockHtml = b[0];
                const linkMatch = blockHtml.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
                const snippetMatch = blockHtml.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
                if (linkMatch) {
                  const url = linkMatch[1];
                  const title = decodeHtmlEntities(linkMatch[2]);
                  const snippet = snippetMatch ? decodeHtmlEntities(snippetMatch[1]) : '';
                  if (url.startsWith('http')) {
                    results.push({ title, url, snippet });
                  }
                }
              }
              if (results.length > 0) {
                return res.json({ source: 'bing', results });
              }
            }
          } catch (e) {
            console.warn('[/api/tools/web-search] Bing fallback failed:', e.message);
          }

          return res.json({ source: 'none', results: [] });
        });

        // 2. URL Reader endpoint: MediaWiki API -> Jina (if key) -> Direct HTML parse -> Wayback Machine
        devServer.app.get('/api/tools/read-url', async (req, res) => {
          const targetUrl = String(req.query.url || '').trim();
          const jinaKey = String(req.headers['x-jina-key'] || req.query.jinaKey || '').trim();

          if (!targetUrl || !targetUrl.startsWith('http')) {
            return res.status(400).json({ error: 'Valid http(s) url is required' });
          }

          // Tier 1: MediaWiki API (Wikipedia, Fandom, Cyclowiki, Lurkmore, etc.)
          const wikiMatch = targetUrl.match(/^(https?:\/\/[^/]+)\/wiki\/([^#?]+)/i);
          if (wikiMatch) {
            const originBase = wikiMatch[1];
            const rawTitle = decodeURIComponent(wikiMatch[2]).replace(/_/g, ' ');
            for (const apiPath of ['/w/api.php', '/api.php']) {
              try {
                const params = new URLSearchParams({
                  action: 'query',
                  titles: rawTitle,
                  prop: 'extracts',
                  explaintext: 'true',
                  exsectionformat: 'plain',
                  format: 'json',
                  redirects: '1',
                });
                const apiRes = await fetch(`${originBase}${apiPath}?${params}`, {
                  headers: { 'User-Agent': 'SIGameCreatorStudio/2.2 (https://github.com/sigame)' },
                  signal: AbortSignal.timeout(5000),
                });
                if (apiRes.ok) {
                  const data = await apiRes.json();
                  const pages = data?.query?.pages || {};
                  const page = Object.values(pages)[0];
                  if (page && page.extract && page.extract.length > 80) {
                    return res.json({
                      source: 'mediawiki',
                      content: `=== ${page.title || rawTitle} ===\n${page.extract.slice(0, 6000).trim()}`,
                    });
                  }
                }
              } catch {}
            }
          }

          // Tier 2: Jina Reader if API key is provided
          if (jinaKey) {
            try {
              const jinaRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
                headers: {
                  'Accept': 'text/markdown',
                  'Authorization': `Bearer ${jinaKey}`,
                },
                signal: AbortSignal.timeout(10000),
              });
              if (jinaRes.ok) {
                const text = await jinaRes.text();
                if (text && text.length > 100) {
                  return res.json({ source: 'jina', content: text.slice(0, 6000) });
                }
              }
            } catch {}
          }

          // Tier 3: Direct fetch + clean text extraction
          try {
            const directRes = await fetch(targetUrl, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
              },
              signal: AbortSignal.timeout(6500),
            });
            if (directRes.ok) {
              const html = await directRes.text();
              const clean = htmlToCleanText(html);
              if (clean.length >= 100) {
                return res.json({ source: 'direct', content: clean.slice(0, 6000) });
              }
            }
          } catch (e) {
            console.warn(`[/api/tools/read-url] Direct fetch failed for ${targetUrl}: ${e.message}`);
          }

          // Tier 3.5: Free Jina Reader fallback (when no API key is set and direct HTML fetch failed/blocked)
          if (!jinaKey) {
            try {
              const jinaFreeRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
                headers: { 'Accept': 'text/markdown', 'User-Agent': 'Mozilla/5.0' },
                signal: AbortSignal.timeout(8500),
              });
              if (jinaFreeRes.ok) {
                const text = await jinaFreeRes.text();
                if (text && text.length > 100 && !text.includes('Authentication is required')) {
                  return res.json({ source: 'jina-free', content: text.slice(0, 6000) });
                }
              }
            } catch {}
          }

          // Tier 4: Wayback Machine snapshot fallback (helps when regional sites timeout/block VPN)
          try {
            const wbCheck = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(targetUrl)}`, {
              signal: AbortSignal.timeout(4500),
            });
            if (wbCheck.ok) {
              const wbData = await wbCheck.json();
              const snapshotUrl = wbData?.archived_snapshots?.closest?.url;
              if (snapshotUrl) {
                const snapRes = await fetch(snapshotUrl, { signal: AbortSignal.timeout(6000) });
                if (snapRes.ok) {
                  const snapHtml = await snapRes.text();
                  const clean = htmlToCleanText(snapHtml);
                  if (clean.length >= 100) {
                    return res.json({ source: 'wayback', content: clean.slice(0, 6000) });
                  }
                }
              }
            }
          } catch {}

          return res.status(502).json({
            error: `Site ${targetUrl} timed out or blocked automated access. Use the search snippets already collected or try another URL.`,
          });
        });

        // 3. YouTube Search endpoint: Direct YouTube ytInitialData parser
        devServer.app.get('/api/tools/youtube-search', async (req, res) => {
          const query = String(req.query.q || '').trim();
          const maxResults = Math.min(Number(req.query.max) || 5, 10);
          if (!query) return res.status(400).json({ error: 'q is required' });

          try {
            const ytRes = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
              },
              signal: AbortSignal.timeout(7000),
            });
            if (ytRes.ok) {
              const html = await ytRes.text();
              const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
              if (match) {
                const data = JSON.parse(match[1]);
                const contents = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
                const items = [];
                for (const section of contents) {
                  const renderers = section?.itemSectionRenderer?.contents || [];
                  for (const item of renderers) {
                    const v = item.videoRenderer;
                    if (v && v.videoId) {
                      const title = v.title?.runs?.map(r => r.text).join('') || '';
                      const channel = v.ownerText?.runs?.map(r => r.text).join('') || '';
                      const duration = v.lengthText?.simpleText || '';
                      const description = v.detailedMetadataSnippets?.[0]?.snippetText?.runs?.map(r => r.text).join('') || '';
                      items.push({
                        videoId: v.videoId,
                        url: `https://www.youtube.com/watch?v=${v.videoId}`,
                        title,
                        channel,
                        duration,
                        description,
                      });
                      if (items.length >= maxResults) break;
                    }
                  }
                  if (items.length >= maxResults) break;
                }
                if (items.length > 0) {
                  return res.json({ source: 'youtube-direct', items });
                }
              }
            }
          } catch (e) {
            console.warn('[/api/tools/youtube-search] Direct YouTube search failed:', e.message);
          }

          return res.json({ source: 'none', items: [] });
        });

        // 4. MediaWiki / Fandom Search endpoint: searches any MediaWiki site (fandom.com, cyclowiki.org, neolurk.org)
        devServer.app.get('/api/tools/mediawiki-search', async (req, res) => {
          const rawDomain = String(req.query.domain || 'cyclowiki.org').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
          const query = String(req.query.q || '').trim();
          const limit = Math.min(Number(req.query.limit) || 3, 5);
          if (!query) return res.status(400).json({ error: 'q is required' });

          const apiPaths = ['/api.php', '/w/api.php'];
          for (const apiPath of apiPaths) {
            try {
              const baseUrl = `https://${rawDomain}${apiPath}`;
              const searchParams = new URLSearchParams({
                action: 'query',
                list: 'search',
                srsearch: query,
                srlimit: String(limit),
                format: 'json',
              });
              const sRes = await fetch(`${baseUrl}?${searchParams}`, {
                headers: { 'User-Agent': 'SIGameCreatorStudio/2.3 (https://github.com/sigame)' },
                signal: AbortSignal.timeout(6000),
              });
              if (!sRes.ok) continue;

              const sData = await sRes.json();
              const titles = (sData?.query?.search || []).map(r => r.title).filter(Boolean);
              if (titles.length === 0) continue;

              const extracts = [];
              for (const title of titles.slice(0, limit)) {
                const extParams = new URLSearchParams({
                  action: 'query',
                  titles: title,
                  prop: 'extracts',
                  explaintext: 'true',
                  exsectionformat: 'plain',
                  format: 'json',
                  redirects: '1',
                });
                const extRes = await fetch(`${baseUrl}?${extParams}`, {
                  headers: { 'User-Agent': 'SIGameCreatorStudio/2.3 (https://github.com/sigame)' },
                  signal: AbortSignal.timeout(6000),
                });
                if (!extRes.ok) continue;
                const extData = await extRes.json();
                const pages = extData?.query?.pages || {};
                const page = Object.values(pages)[0];
                if (page && page.extract && page.extract.length > 50) {
                  const articleUrl = `https://${rawDomain}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
                  extracts.push(`=== ${page.title || title} (${rawDomain}) ===\nSource: ${articleUrl}\n${String(page.extract).slice(0, 3500).trim()}`);
                }
              }

              if (extracts.length > 0) {
                return res.json({ source: rawDomain, content: extracts.join('\n\n') });
              }
            } catch {}
          }

          return res.status(404).json({ error: `No MediaWiki results on ${rawDomain}` });
        });

        return middlewares;
      }
    },
  };
};
