// Compiles every lesson's starter sketch and stores the result in
// src/simulation/prebuilt-sketches.json, so starter code runs instantly and
// without the compile server. Run after editing a lesson's code:
//
//   node scripts/compile-lesson-sketches.mjs http://localhost:8787
//
// The argument is a running compile server (see docs/COMPILE_SERVER.md).

import { writeFileSync } from 'node:fs';
import { listLessons } from '../src/lessons/catalog.js';
import { DEFAULT_SKETCH, starterSketch } from '../src/simulation/compile.js';

const server = (process.argv[2] || process.env.VITE_COMPILE_URL || '').replace(/\/$/, '');
if (!server) {
    console.error('Usage: node scripts/compile-lesson-sketches.mjs <compile server URL>');
    process.exit(1);
}

// Uno builds also serve the Nano; the Mega gets its own so a swapped board still runs instantly.
const prebuilt = [];
// Lesson code numbers its pins the Uno way, which means other pins on the RP2040 and pins the
// Franzininho does not have, so those boards get only their own starter code.
const builds = [
    ...['uno', 'mega'].flatMap(board => [DEFAULT_SKETCH, ...listLessons().map(lesson => lesson.code)].map(code => [board, code])),
    ['nano_rp2040', starterSketch('nano_rp2040')],
    ['franzininho', starterSketch('franzininho')],
];
for (const [board, code] of builds) {
    const response = await fetch(`${server}/compile`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sketch: code, board }),
    });
    const result = await response.json();
    if (!result.hex) {
        console.error(`Could not compile:\n${code}\n\n${result.errors || result.error}`);
        process.exit(1);
    }
    prebuilt.push({ ...(board === 'uno' ? {} : { board }), code, hex: result.hex.replace(/\r\n/g, '\n') });
}
writeFileSync(new URL('../src/simulation/prebuilt-sketches.json', import.meta.url), `${JSON.stringify(prebuilt, null, 1)}\n`);
console.log(`Wrote ${prebuilt.length} prebuilt sketches.`);
