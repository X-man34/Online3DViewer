import fs from 'fs';
import http from 'http';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { CreateApiHandler } from '../netlify/lib/api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const port = parseInt(process.env.PORT || '8081', 10);

const envFilePath = path.join(rootDir, '.env');
if (fs.existsSync(envFilePath)) {
    process.loadEnvFile(envFilePath);
}
const apiHandler = CreateApiHandler(process.env);

const mimeTypes = new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.css', 'text/css; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.svg', 'image/svg+xml'],
    ['.ico', 'image/x-icon'],
    ['.ttf', 'font/ttf'],
    ['.woff', 'font/woff'],
    ['.glb', 'model/gltf-binary'],
    ['.gltf', 'model/gltf+json'],
    ['.bin', 'application/octet-stream']
]);

function SendText(response, statusCode, text) {
    response.writeHead(statusCode, {
        'Content-Type': 'text/plain; charset=utf-8'
    });
    response.end(text);
}

function GetContentType(filePath) {
    return mimeTypes.get(path.extname(filePath).toLowerCase()) || 'application/octet-stream';
}


async function ServeApi(request, requestUrl, response) {
    let hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    let apiResponse = await apiHandler(new Request(requestUrl, {
        method: request.method,
        headers: Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
        body: hasBody ? Readable.toWeb(request) : undefined,
        duplex: 'half'
    }));
    response.writeHead(apiResponse.status, Object.fromEntries(apiResponse.headers));
    response.end(await apiResponse.text());
}

function ServeFile(request, response, filePath) {
    // Secrets are stored in .env, and the repository in .git.
    if (filePath.split(/[\\/]/).some((part) => part.startsWith('.'))) {
        SendText(response, 403, 'Forbidden');
        return;
    }

    fs.stat(filePath, (statError, stat) => {
        if (statError !== null || !stat.isFile()) {
            SendText(response, 404, 'Not found');
            return;
        }

        response.writeHead(200, {
            'Content-Type': GetContentType(filePath),
            'Content-Length': stat.size
        });
        if (request.method === 'HEAD') {
            response.end();
            return;
        }
        fs.createReadStream(filePath).pipe(response);
    });
}

function ServeStaticFile(request, requestUrl, response) {
    let decodedPath = decodeURIComponent(requestUrl.pathname);
    if (decodedPath === '/') {
        decodedPath = '/website/';
    }
    if (decodedPath.endsWith('/')) {
        decodedPath += 'index.html';
    }

    let filePath = path.resolve(rootDir, '.' + decodedPath);
    if (!filePath.startsWith(rootDir + path.sep) && filePath !== rootDir) {
        SendText(response, 403, 'Forbidden');
        return;
    }

    ServeFile(request, response, filePath);
}

function ServeLocalModel(request, requestUrl, response) {
    let modelPath = requestUrl.searchParams.get('path');
    if (modelPath === null || modelPath.length === 0) {
        SendText(response, 400, 'Missing path parameter');
        return;
    }

    ServeFile(request, response, path.resolve(modelPath));
}

// With HOST=0.0.0.0 other devices on the network can connect, for example a phone.
// They only get the website and the API: no files outside the repo, and no dotfiles like .env.
function IsLoopbackRequest(request) {
    let address = request.socket.remoteAddress || '';
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function IsDotFilePath(pathname) {
    return decodeURIComponent(pathname).split('/').some((part) => part.startsWith('.') && part.length > 0);
}

const server = http.createServer((request, response) => {
    let requestUrl = new URL(request.url, `http://${request.headers.host}`);
    if (!IsLoopbackRequest(request)) {
        if (requestUrl.pathname === '/local-model' || IsDotFilePath(requestUrl.pathname)) {
            SendText(response, 403, 'Forbidden');
            return;
        }
    }
    if (requestUrl.pathname.startsWith('/api/')) {
        ServeApi(request, requestUrl, response).catch((error) => {
            console.error(error);
            SendText(response, 500, 'Internal server error');
        });
        return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
        SendText(response, 405, 'Method not allowed');
        return;
    }

    if (requestUrl.pathname === '/local-model') {
        ServeLocalModel(request, requestUrl, response);
        return;
    }

    ServeStaticFile(request, requestUrl, response);
});

const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => {
    console.log(`Online3DViewer local server running at http://localhost:${port}/website/`);
    if (host !== '127.0.0.1' && host !== 'localhost') {
        console.log(`Listening on ${host}: other devices on the network can connect to port ${port}.`);
    }
});
