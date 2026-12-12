import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

interface NodeReadStreamLike {
  pipe(destination: unknown): void;
  on(event: 'error', listener: (err: unknown) => void): void;
}

interface NodeFsLike {
  existsSync(path: URL): boolean;
  createReadStream(path: URL): NodeReadStreamLike;
}

interface DevReqLike {
  method?: string;
  url?: string;
}

interface DevResLike {
  statusCode: number;
  headersSent?: boolean;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

const CATALOG_FILE_URL = new URL('../../re/generated/effects-catalog.json', import.meta.url);
const SAMPLE_FILE_URL = new URL('../../samples/prstdap-1182.xml', import.meta.url);
const SAMPLE_DISPLAY_NAME = 'prstdap-1182.xml';

let fsModulePromise: Promise<NodeFsLike> | null = null;

function loadNodeFs(): Promise<NodeFsLike> {
  if (!fsModulePromise) {
    const specifier: string = 'node:fs';
    fsModulePromise = import(/* @vite-ignore */ specifier) as Promise<NodeFsLike>;
  }
  return fsModulePromise;
}

function streamLocalFile(fs: NodeFsLike, fileUrl: URL, contentType: string, res: DevResLike): void {
  if (!fs.existsSync(fileUrl)) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'Local asset not found' }));
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');

  const stream = fs.createReadStream(fileUrl);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify({ error: 'Failed to read local asset' }));
  });
  stream.pipe(res);
}

function webMotionLocalAssetsPlugin(): Plugin {
  return {
    name: 'web-motion-local-assets',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((rawReq: unknown, rawRes: unknown, next: () => void) => {
        const req = rawReq as DevReqLike;
        const res = rawRes as DevResLike;

        if (req.method !== 'GET' || !req.url) {
          next();
          return;
        }

        const pathname = req.url.split('?')[0] ?? '';

        if (
          pathname !== '/__local/status' &&
          pathname !== '/__local/effects-catalog.json' &&
          pathname !== '/__local/sample.xml'
        ) {
          next();
          return;
        }

        void loadNodeFs()
          .then((fs) => {
            if (pathname === '/__local/status') {
              const hasCatalog = fs.existsSync(CATALOG_FILE_URL);
              const hasSample = fs.existsSync(SAMPLE_FILE_URL);
              const payload = hasSample
                ? { hasCatalog, hasSample, sampleName: SAMPLE_DISPLAY_NAME }
                : { hasCatalog, hasSample };
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(JSON.stringify(payload));
              return;
            }

            if (pathname === '/__local/effects-catalog.json') {
              streamLocalFile(fs, CATALOG_FILE_URL, 'application/json; charset=utf-8', res);
              return;
            }

            if (pathname === '/__local/sample.xml') {
              streamLocalFile(fs, SAMPLE_FILE_URL, 'application/xml; charset=utf-8', res);
              return;
            }

            next();
          })
          .catch(() => {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'Local asset middleware error' }));
          });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), webMotionLocalAssetsPlugin()],
});
