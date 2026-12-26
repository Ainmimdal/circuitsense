import test from 'node:test';
import assert from 'node:assert/strict';

import { DIMMEST_GLOW, ledGlowOpacity, ledGlowScale } from '../src/components/led-glow.js';

test('a dimmed LED shows a clearly smaller, fainter glow than a full one', () => {
    assert.equal(ledGlowOpacity(1), 1);
    assert.equal(ledGlowOpacity(.5), .5);
    // The lowest PWM levels still show a faint glow instead of looking switched off.
    assert.equal(ledGlowOpacity(.01), DIMMEST_GLOW);
    assert.ok(ledGlowScale(1) - ledGlowScale(.1) > .4);
    // Parts outside a simulation keep Wokwi's default of 1.
    assert.equal(ledGlowOpacity(undefined), 1);
});
