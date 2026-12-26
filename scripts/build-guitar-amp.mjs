// Writes public/examples/guitar-amp.json, the LM386 guitar amplifier project
// built in src/lessons/guitar-amp.js. Open it in Elera with Import.
import { writeFileSync } from 'node:fs';
import { buildGuitarAmpProject } from '../src/lessons/guitar-amp.js';

const target = new URL('../public/examples/guitar-amp.json', import.meta.url);
writeFileSync(target, `${JSON.stringify(buildGuitarAmpProject(), null, 2)}\n`);
console.log(`Wrote ${target.pathname}`);
