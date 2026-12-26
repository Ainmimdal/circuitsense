// Parts a student made in the component builder live in this browser's
// storage. A project file, share link or saved project carries copies of the
// ones it uses (project.properties.customParts), so the circuit opens on any
// device. Opening it adds the missing parts to "My parts"; a part already on
// the device is kept as the student last edited it, unless the project's copy
// has a higher revision number (a redrawn example part).

import { componentLibrary, registerCustomComponent, setCustomComponentRemoved } from '../component-library.js';

/** Definitions of the custom parts a project uses. */
export function customPartsUsedBy(project) {
    const ids = new Set((project?.components || []).map(component => component.definitionId));
    return [...ids]
        .map(id => componentLibrary[id])
        .filter(definition => definition?.type === 'custom')
        .map(definition => structuredClone(definition));
}

/** A copy of the project that carries the custom parts it uses. */
export function withProjectParts(project) {
    const copy = structuredClone(project);
    const parts = customPartsUsedBy(copy);
    copy.properties ||= {};
    if (parts.length) copy.properties.customParts = parts;
    else delete copy.properties.customParts;
    return copy;
}

/** Register the custom parts a project carries that this device does not have yet. Returns how many. */
export function installProjectParts(project) {
    let added = 0;
    for (const definition of project?.properties?.customParts || []) {
        const local = componentLibrary[definition?.id];
        // A part on this device wins, unless the project carries a newer drawing of it (revision).
        if (!definition?.id || (local && !(Number(definition.revision) > Number(local.revision || 0)))) continue;
        // A full browser storage still opens the circuit; the part is then kept for this visit only.
        const saved = registerCustomComponent(definition) || registerCustomComponent(definition, { persist: false });
        if (saved) added++;
    }
    // A part the student deleted from My parts comes back when they open a circuit that uses it.
    for (const component of project?.components || []) {
        if (componentLibrary[component?.definitionId]?.removedFromLibrary) {
            setCustomComponentRemoved(component.definitionId, false);
            added++;
        }
    }
    return added;
}
