// Elera compile server: turns an Arduino sketch into a .hex file for the
// in-browser simulator. One file, no dependencies; it shells out to arduino-cli.
// See docs/COMPILE_SERVER.md for hosting.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.PORT || 8787);
const ARDUINO_CLI = process.env.ARDUINO_CLI || 'arduino-cli';
// The boards the in-browser simulator runs (src/simulation/simulated-boards.js).
const BOARDS = {
    uno: 'arduino:avr:uno',
    mega: 'arduino:avr:mega:cpu=atmega2560',
    nano_rp2040: 'rp2040:rp2040:arduino_nano_connect',
    // Franzininho: an ATtiny85 at 16 MHz, built with ATTinyCore (no bootloader, as the simulator starts at address 0).
    franzininho: 'ATTinyCore:avr:attinyx5:chip=85,clock=16pll',
};

// Flash image (at 0x10000000 on the RP2040) to Intel HEX, so every board's program travels the same way.
function binToHex(bytes, base) {
    const record = (type, address, data) => {
        const fields = [data.length, (address >> 8) & 0xff, address & 0xff, type, ...data];
        const checksum = -fields.reduce((sum, value) => sum + value, 0) & 0xff;
        return `:${[...fields, checksum].map(value => value.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
    };
    const lines = [];
    let upper = -1;
    for (let offset = 0; offset < bytes.length; offset += 16) {
        const address = base + offset;
        if (address >>> 16 !== upper) {
            upper = address >>> 16;
            lines.push(record(4, 0, [upper >> 8, upper & 0xff]));
        }
        lines.push(record(0, address & 0xffff, [...bytes.subarray(offset, offset + 16)]));
    }
    lines.push(':00000001FF');
    return `${lines.join('\n')}\n`;
}
// Comma-separated list of sites allowed to call this server, or * for any.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map(item => item.trim()).filter(Boolean);
const MAX_SKETCH_BYTES = 64 * 1024;
const COMPILE_TIMEOUT_MS = 60_000;
const MAX_QUEUE = 20;
const CACHE_SIZE = 200;
const REQUESTS_PER_MINUTE = 20;

const cache = new Map();
const recentByAddress = new Map();
let queue = Promise.resolve();
let waiting = 0;

function run(command, args) {
    return new Promise(resolve => {
        execFile(command, args, { timeout: COMPILE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
            resolve({ ok: !error, stdout, stderr, timedOut: Boolean(error?.killed) });
        });
    });
}

async function compile(sketch, board) {
    const directory = await mkdtemp(join(tmpdir(), 'elera-'));
    try {
        const sketchDirectory = join(directory, 'sketch');
        await mkdir(sketchDirectory);
        await writeFile(join(sketchDirectory, 'sketch.ino'), sketch);
        const result = await run(ARDUINO_CLI, ['compile', '--fqbn', BOARDS[board], '--output-dir', join(directory, 'out'), sketchDirectory]);
        if (result.timedOut) return { status: 504, body: { error: 'The compiler took too long. Try again.' } };
        if (!result.ok) {
            // Students should see "sketch.ino:5:3", not the server's temporary folder.
            const errors = result.stderr.split(sketchDirectory).join('').replace(/[\\/]sketch\.ino/g, 'sketch.ino');
            return { status: 200, body: { errors } };
        }
        const hex = board === 'nano_rp2040'
            ? binToHex(await readFile(join(directory, 'out', 'sketch.ino.bin')), 0x10000000)
            : await readFile(join(directory, 'out', 'sketch.ino.hex'), 'utf8');
        return { status: 200, body: { hex } };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// One compile at a time: the free hosting tier has a fraction of a CPU.
function enqueue(sketch, board) {
    if (waiting >= MAX_QUEUE) return Promise.resolve({ status: 503, body: { error: 'The compile server is busy. Try again in a moment.' } });
    waiting++;
    const job = queue.then(() => compile(sketch, board)).finally(() => { waiting--; });
    queue = job.catch(() => {});
    return job;
}

function rateLimited(address) {
    const now = Date.now();
    const recent = (recentByAddress.get(address) || []).filter(time => now - time < 60_000);
    recent.push(now);
    recentByAddress.set(address, recent);
    if (recentByAddress.size > 5000) recentByAddress.clear();
    return recent.length > REQUESTS_PER_MINUTE;
}

function readBody(request) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        request.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_SKETCH_BYTES * 2) {
                reject(new Error('too large'));
                request.destroy();
            } else chunks.push(chunk);
        });
        request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        request.on('error', reject);
    });
}

const server = createServer(async (request, response) => {
    const origin = request.headers.origin;
    const allowed = ALLOWED_ORIGINS.includes('*') ? '*' : ALLOWED_ORIGINS.includes(origin) ? origin : null;
    const send = (status, body) => {
        response.writeHead(status, {
            'Content-Type': 'application/json',
            ...(allowed ? { 'Access-Control-Allow-Origin': allowed, 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' } : {}),
        });
        response.end(JSON.stringify(body));
    };
    try {
        if (request.method === 'OPTIONS') return send(204, {});
        if (request.method === 'GET' && request.url === '/health') return send(200, { ok: true });
        if (request.method !== 'POST' || request.url !== '/compile') return send(404, { error: 'Not found.' });
        if (origin && !allowed) return send(403, { error: 'This site is not allowed to use the compile server.' });
        // The hosting proxy appends the real client address last; earlier entries can be forged.
        const address = String(request.headers['x-forwarded-for'] || request.socket.remoteAddress).split(',').pop().trim();
        if (rateLimited(address)) return send(429, { error: 'Too many compiles in a minute. Wait a little and try again.' });

        let sketch;
        let board;
        try {
            ({ sketch, board = 'uno' } = JSON.parse(await readBody(request)));
        } catch {
            return send(400, { error: 'Send JSON like {"sketch": "..."} up to 64 KB.' });
        }
        if (typeof sketch !== 'string' || !sketch.trim() || Buffer.byteLength(sketch) > MAX_SKETCH_BYTES) {
            return send(400, { error: 'Send JSON like {"sketch": "..."} up to 64 KB.' });
        }

        if (!Object.hasOwn(BOARDS, board)) return send(400, { error: `Elera can build code for ${Object.keys(BOARDS).join(' and ')} boards.` });

        const key = createHash('sha256').update(`${board}\n${sketch}`).digest('hex');
        let result = cache.get(key);
        if (!result) {
            result = await enqueue(sketch, board);
            if (result.status === 200) {
                cache.set(key, result);
                if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
            }
        }
        send(result.status, result.body);
    } catch (error) {
        console.error(error);
        send(500, { error: 'The compile server hit a problem. Try again.' });
    }
});

server.listen(PORT, () => console.log(`Elera compile server listening on ${PORT}`));
