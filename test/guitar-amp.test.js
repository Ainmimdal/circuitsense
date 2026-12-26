import test from 'node:test';
import assert from 'node:assert/strict';

import { componentLibrary, getComponentDef } from '../src/component-library.js';
import { installProjectParts, withProjectParts } from '../src/core/project-parts.js';
import { buildGuitarAmpProject, GUITAR_AMP_PARTS } from '../src/lessons/guitar-amp.js';
import { defaultFootprintForComponent, getFootprintDefinition } from '../src/physical/footprints.js';
import { componentPinRef, createPhysicalProject, normalizePersistedProject } from '../src/physical/model.js';
import { ConnectivityResolver } from '../src/physical/connectivity.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

const project = buildGuitarAmpProject();
installProjectParts(project);

const pinRef = (componentId, pinId) => componentPinRef(componentId, pinId);

test('opening the amplifier installs its custom parts without adding built-in parts', () => {
    for (const part of Object.values(GUITAR_AMP_PARTS)) {
        assert.equal(getComponentDef(part.id)?.type, 'custom', part.id);
    }
    const builtIn = Object.values(componentLibrary).filter(item => item.type !== 'custom');
    assert.ok(builtIn.every(item => !/lm386|speaker|battery|jack/i.test(item.id)));
});

test('the LM386 custom chip plugs into the breadboard as a DIP-8 package', () => {
    const chip = getComponentDef(GUITAR_AMP_PARTS.lm386.id);
    assert.equal(chip.breadboard.mountable, true);
    assert.equal(chip.chipPackage, 'dip8-300mil');
    assert.equal(defaultFootprintForComponent(chip.id).id, 'dip8-300mil');
    assert.equal(getFootprintDefinition('dip8-300mil').packageType, 'dip');
});

test('the amplifier is wired as in the LM386 datasheet', () => {
    const connectivity = new ConnectivityResolver(project);
    const joined = (a, b) => assert.ok(connectivity.areConnected(pinRef(...a), pinRef(...b)), `${a} to ${b}`);
    const apart = (a, b) => assert.ok(!connectivity.areConnected(pinRef(...a), pinRef(...b)), `${a} apart from ${b}`);
    joined(['jack', 'TIP'], ['volume', 'VCC']);
    joined(['volume', 'SIG'], ['amp', '3']);
    joined(['amp', '2'], ['battery', '-']);
    joined(['amp', '4'], ['battery', '-']);
    joined(['volume', 'GND'], ['battery', '-']);
    joined(['jack', 'SLEEVE'], ['battery', '-']);
    joined(['amp', '6'], ['battery', '+']);
    joined(['c-gain', '+'], ['amp', '1']);
    joined(['c-gain', '-'], ['amp', '8']);
    joined(['c-bypass', '+'], ['amp', '7']);
    joined(['c-bypass', '-'], ['battery', '-']);
    joined(['c-out', '+'], ['amp', '5']);
    joined(['c-out', '-'], ['speaker', '+']);
    joined(['speaker', '-'], ['battery', '-']);
    joined(['r-zobel', '1'], ['amp', '5']);
    joined(['r-zobel', '2'], ['c-zobel', '2']);
    joined(['c-zobel', '1'], ['battery', '-']);
    joined(['c-supply', '+'], ['battery', '+']);
    joined(['c-supply', '-'], ['battery', '-']);
    apart(['battery', '+'], ['battery', '-']);
    apart(['amp', '5'], ['speaker', '+']);
    apart(['amp', '1'], ['amp', '8']);
});

test('the battery-powered amplifier passes validation without an Arduino', () => {
    const result = validatePhysicalProject(project);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings.map(item => item.message), []);
});

test('a battery wired backwards or shorted is reported', () => {
    const swapped = structuredClone(project);
    for (const wire of swapped.wires) {
        if (wire.id === 'w-battery-plus') wire.from.pinId = '-';
        if (wire.id === 'w-battery-gnd') wire.from.pinId = '+';
    }
    assert.ok(validatePhysicalProject(swapped).errors.some(item => item.id.startsWith('reversed-supply:amp:')));

    const shorted = structuredClone(project);
    shorted.wires.push({ id: 'w-short', from: pinRef('battery', '+'), to: pinRef('battery', '-'),
        route: { mode: 'auto', waypoints: [] }, color: '#000', properties: {} });
    assert.ok(validatePhysicalProject(shorted).errors.some(item => item.id.startsWith('source-short:')));
});

test('parts without a battery or board still ask for a controller', () => {
    const alone = createPhysicalProject({ components: [
        { id: 'pot', definitionId: 'potentiometer', footprintId: 'free:potentiometer', properties: {},
            placement: { type: 'free', position: { x: 0, y: 0 }, rotation: 0 } },
    ] });
    assert.ok(validatePhysicalProject(alone).warnings.some(item => item.id === 'no-controller'));
});

test('a project file carries the custom parts it uses and only those', () => {
    const plain = structuredClone(project);
    delete plain.properties.customParts;
    const exported = withProjectParts(plain);
    assert.deepEqual(exported.properties.customParts.map(part => part.id).sort(),
        Object.values(GUITAR_AMP_PARTS).map(part => part.id).sort());
    const reopened = normalizePersistedProject(JSON.parse(JSON.stringify(exported)));
    assert.equal(reopened.properties.customParts.length, 4);
    assert.equal(withProjectParts(createPhysicalProject()).properties.customParts, undefined);
});

test('a battery part never asks Auto Wire for a board supply', () => {
    assert.equal(getComponentDef(GUITAR_AMP_PARTS.battery.id).autoWire, undefined);
});

test('the example project file matches the amplifier build', async () => {
    const { readFile } = await import('node:fs/promises');
    const file = JSON.parse(await readFile(new URL('../public/examples/guitar-amp.json', import.meta.url), 'utf8'));
    assert.deepEqual(file, JSON.parse(JSON.stringify(buildGuitarAmpProject())),
        'Run node scripts/build-guitar-amp.mjs to refresh public/examples/guitar-amp.json.');
});

test('a newer revision of a project part replaces the copy on this device', () => {
    const jack = getComponentDef(GUITAR_AMP_PARTS.jack.id);
    installProjectParts({ properties: { customParts: [{ ...jack, revision: 1, description: 'old' }] } });
    assert.notEqual(getComponentDef(jack.id).description, 'old');
    installProjectParts({ properties: { customParts: [{ ...jack, revision: 99, description: 'newer' }] } });
    assert.equal(getComponentDef(jack.id).description, 'newer');
});
