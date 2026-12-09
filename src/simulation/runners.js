import { AvrRunner } from './avr-runner.js';

/**
 * The simulator for a chip from circuit-io's `chip`: AvrRunner for the Uno, Nano,
 * Mega and Franzininho, Rp2040Runner for the Nano RP2040 Connect. The RP2040 one is loaded on
 * first use, as most circuits never need it.
 */
export async function createRunner(chip, hex, options = {}) {
    if (chip === 'rp2040') {
        const { Rp2040Runner } = await import('./rp2040-runner.js');
        return new Rp2040Runner(hex, options);
    }
    return new AvrRunner(hex, { ...options, chip });
}
