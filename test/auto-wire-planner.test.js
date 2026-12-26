import test from 'node:test';
import assert from 'node:assert/strict';
import { planAutoWire } from '../src/core/auto-wire-planner.js';

test('auto-wire planning is deterministic, shares supply nets and does not duplicate LED helpers', () => {
    const input = {
        components: [
            { id: 'uno', componentId: 'arduino-uno' },
            { id: 'led', componentId: 'led' },
            { id: 'dht', componentId: 'dht22' },
        ],
        connections: [],
    };
    const first = planAutoWire(input);
    const second = planAutoWire({ components: first.components, connections: first.connections });
    assert.equal(first.status, 'success');
    assert.equal(second.components.filter(component => component.componentId === 'resistor').length, 1);
    assert.equal(second.connections.filter(connection => [connection.from, connection.to].some(end => end.componentId === 'uno' && end.pinId === '5V')).length, 1);
    assert.equal(second.connections.filter(connection => [connection.from, connection.to].some(end => end.componentId === 'uno' && end.pinId === 'GND.1')).length, 2);
    assert.equal(JSON.stringify(input.connections), '[]');
});

test('Auto Wire sizes LED resistors by color and controller voltage', () => {
    const forColor = (color, controller = 'arduino-uno') => planAutoWire({
        components: [
            { id: 'mcu', componentId: controller },
            { id: 'led', componentId: 'led', properties: { color } },
        ],
        connections: [],
    }).components.find(component => component.id === 'generated-resistor:led');

    assert.equal(forColor('red').properties.value, 330);
    assert.equal(forColor('blue').properties.value, 220);
    assert.equal(forColor('green', 'esp32-devkit-v1').properties.value, 120);
});

test('Auto Wire can connect an LED without generating a resistor when the preference is disabled', () => {
    const result = planAutoWire({
        components: [
            { id: 'uno', componentId: 'arduino-uno' },
            { id: 'led', componentId: 'led', properties: { color: 'red' } },
        ],
        connections: [],
        addLedResistors: false,
    });
    assert.equal(result.status, 'success');
    assert.equal(result.components.some(component => component.componentId === 'resistor'), false);
    assert.ok(result.connections.some(connection => connection.to.componentId === 'led' && connection.to.pinId === 'A'));
});

test('auto-wire restores the pushed router rule of choosing the nearest compatible Arduino header', () => {
    const positions = new Map([
        ['button:1.l', { x: 500, y: 40 }],
        ['button:2.l', { x: 500, y: 60 }],
        ['uno:2', { x: 100, y: 200 }],
        ['uno:3', { x: 490, y: 200 }],
        ['uno:GND.1', { x: 100, y: 300 }],
        ['uno:GND.3', { x: 490, y: 200 }],
    ]);
    const result = planAutoWire({
        components: [
            { id: 'uno', componentId: 'arduino-uno' },
            { id: 'button', componentId: 'pushbutton' },
        ],
        connections: [],
        pinPositionFor: (componentId, pinId) => positions.get(`${componentId}:${pinId}`) || null,
    });
    const arduinoPins = result.connections
        .flatMap(connection => [connection.from, connection.to])
        .filter(endpoint => endpoint.componentId === 'uno')
        .map(endpoint => endpoint.pinId);
    assert.deepEqual(arduinoPins.sort(), ['3', 'GND.3']);
});

test('auto-wire uses an Arduino Nano when it is the available MCU', () => {
    const result = planAutoWire({
        components: [
            { id: 'nano', componentId: 'arduino-nano' },
            { id: 'sensor', componentId: 'dht22' },
        ],
        connections: [],
    });
    const nanoPins = result.connections.flatMap(connection => [connection.from, connection.to])
        .filter(endpoint => endpoint.componentId === 'nano')
        .map(endpoint => endpoint.pinId);

    assert.equal(result.status, 'success');
    assert.deepEqual(nanoPins, ['5V', '2', 'GND.1']);
});

test('auto-wire uses each MCU own voltage and pin names', () => {
    const expected = {
        'arduino-mega': ['5V', '2', 'GND.1'],
        // D4 is a boot strapping pin, so the first unconstrained digital pin wins.
        'esp32-devkit-v1': ['3V3', 'D13', 'GND.1'],
        franzininho: ['VCC.1', 'PB0', 'GND.1'],
        'nano-rp2040-connect': ['3.3V', 'D2', 'GND.1'],
    };
    for (const [componentId, pins] of Object.entries(expected)) {
        const result = planAutoWire({
            components: [
                { id: 'mcu', componentId },
                { id: 'sensor', componentId: 'dht22' },
            ],
            connections: [],
        });
        const actual = result.connections.flatMap(connection => [connection.from, connection.to])
            .filter(endpoint => endpoint.componentId === 'mcu')
            .map(endpoint => endpoint.pinId);
        assert.equal(result.status, 'success', componentId);
        assert.deepEqual(actual, pins, componentId);
    }
});

test('MCU profiles reserve shared-function pins when an I2C device is present', () => {
    const result = planAutoWire({
        components: [
            { id: 'mcu', componentId: 'franzininho' },
            { id: 'sensor', componentId: 'dht22' },
            { id: 'imu', componentId: 'mpu6050' },
        ],
        connections: [],
    });
    const pins = result.connections.flatMap(connection => [connection.from, connection.to])
        .filter(endpoint => endpoint.componentId === 'mcu')
        .map(endpoint => endpoint.pinId);
    assert.equal(result.status, 'success');
    assert.equal(pins.filter(pin => pin === 'PB0').length, 1);
    assert.equal(pins.filter(pin => pin === 'PB2').length, 1);
    assert.ok(pins.includes('PB1'));
});

test('multiple controllers receive stable nearest whole-component ownership with independent pin budgets', () => {
    const positions = new Map([
        ['uno', { x: 40, y: 100 }],
        ['mega', { x: 640, y: 100 }],
        ['left-led', { x: 80, y: 30 }],
        ['right-sensor', { x: 600, y: 30 }],
    ]);
    const input = {
        components: [
            { id: 'uno', componentId: 'arduino-uno' },
            { id: 'mega', componentId: 'arduino-mega' },
            { id: 'left-led', componentId: 'led' },
            { id: 'right-sensor', componentId: 'dht22' },
        ],
        connections: [],
        pinPositionFor: componentId => positions.get(componentId) || null,
    };
    const first = planAutoWire(input);
    assert.equal(first.status, 'success');
    assert.equal(first.components.find(component => component.id === 'left-led').controllerId, 'uno');
    assert.equal(first.components.find(component => component.id === 'right-sensor').controllerId, 'mega');
    assert.ok(first.connections.some(connection => [connection.from, connection.to].some(end => end.componentId === 'uno')));
    assert.ok(first.connections.some(connection => [connection.from, connection.to].some(end => end.componentId === 'mega')));

    positions.set('left-led', { x: 620, y: 30 });
    const second = planAutoWire({ ...input, components: first.components, connections: first.connections });
    assert.equal(second.components.find(component => component.id === 'left-led').controllerId, 'uno',
        'moving a component must not silently migrate its controller ownership');
    assert.equal(second.components.find(component => component.id === 'right-sensor').controllerId, 'mega');
});

test('multiple controller supply domains are never joined automatically', () => {
    const result = planAutoWire({
        components: [
            { id: 'uno', componentId: 'arduino-uno' },
            { id: 'esp', componentId: 'esp32-devkit-v1' },
            { id: 'uno-sensor', componentId: 'dht22', controllerId: 'uno' },
            { id: 'esp-sensor', componentId: 'dht22', controllerId: 'esp' },
        ],
        connections: [],
    });
    assert.equal(result.status, 'success');
    const controllerIdsFor = componentId => new Set(result.connections
        .filter(connection => [connection.from, connection.to].some(end => end.componentId === componentId))
        .flatMap(connection => [connection.from.componentId, connection.to.componentId])
        .filter(id => id === 'uno' || id === 'esp'));
    assert.deepEqual([...controllerIdsFor('uno-sensor')], ['uno']);
    assert.deepEqual([...controllerIdsFor('esp-sensor')], ['esp']);
    assert.equal(result.connections.some(connection =>
        new Set([connection.from.componentId, connection.to.componentId]).has('uno') &&
        new Set([connection.from.componentId, connection.to.componentId]).has('esp')), false);
});

test('auto-wire powers output-only 5 V parts from a 5 V rail but keeps sensors at logic level', () => {
    const supplyPin = componentId => planAutoWire({
        components: [{ id: 'mcu', componentId: 'nano-rp2040-connect' }, { id: 'part', componentId }],
        connections: [],
    }).connections.find(connection => [connection.from, connection.to].some(end => end.componentId === 'part' &&
        ['V+', 'VCC'].includes(end.pinId)));
    const mcuEnd = connection => [connection.from, connection.to].find(end => end.componentId === 'mcu').pinId;
    // The servo only receives a PWM signal, so 5 V is safe and in its range.
    assert.equal(mcuEnd(supplyPin('servo')), '5V');
    // The HC-SR04 echo would carry 5 V into a 3.3 V pin, so it stays on 3.3 V.
    assert.equal(mcuEnd(supplyPin('hc-sr04')), '3.3V');
});

test('Auto Wire gives an LED a PWM pin so code can dim it, and a plain pin once those run out', () => {
    const ledPins = count => {
        const result = planAutoWire({
            components: [
                { id: 'uno', componentId: 'arduino-uno' },
                { id: 'pot', componentId: 'potentiometer' },
                ...Array.from({ length: count }, (_, index) => ({ id: `led-${index}`, componentId: 'led' })),
            ],
            connections: [],
        });
        assert.equal(result.status, 'success');
        return Array.from({ length: count }, (_, index) => result.connections
            .find(connection => connection.id === `generated-wire:led-${index}:A:source`).from.pinId);
    };
    const pwm = ['3', '5', '6', '9', '10', '11'];
    assert.ok(pwm.includes(ledPins(1)[0]), `LED on pin ${ledPins(1)[0]}`);
    // The Uno has six PWM pins; the seventh LED still gets wired.
    const seven = ledPins(7);
    assert.equal(seven.filter(pin => pwm.includes(pin)).length, 6);
    assert.equal(new Set(seven).size, 7);
});
