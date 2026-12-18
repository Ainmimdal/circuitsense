// Circuits the UAT task cards start from (report/drafts/UAT pack/task*-start.json).
// Each new account finds them in Projects, so testers open them there instead
// of from a shared link. properties.uatTask tags the task for the activity log.

export const UAT_STARTER_PROJECTS = [
    {
        task: 'T2',
        name: 'Task 2 circuit',
        data: {
            schemaVersion: 4,
            surfaces: [
                {
                    id: 'breadboard-1',
                    type: 'breadboard',
                    definitionId: 'half-breadboard-400',
                    transform: {
                        x: 30,
                        y: 12,
                        rotation: 0
                    }
                }
            ],
            components: [
                {
                    id: 'uno',
                    definitionId: 'arduino-uno',
                    footprintId: 'free:arduino-uno',
                    properties: {},
                    placement: {
                        type: 'free',
                        position: {
                            x: 42,
                            y: 80
                        },
                        rotation: 0
                    }
                },
                {
                    id: 'r1',
                    definitionId: 'resistor',
                    footprintId: 'axial-4',
                    properties: {
                        value: '220'
                    },
                    placement: {
                        type: 'surface',
                        surfaceId: 'breadboard-1',
                        rotation: 0,
                        bindings: {
                            '1': 'H5',
                            '2': 'H9'
                        }
                    }
                },
                {
                    id: 'led',
                    definitionId: 'led',
                    footprintId: 'led-2.54',
                    properties: {
                        color: 'red'
                    },
                    placement: {
                        type: 'surface',
                        surfaceId: 'breadboard-1',
                        rotation: 180,
                        bindings: {
                            C: 'G10',
                            A: 'G9'
                        }
                    }
                }
            ],
            wires: [
                {
                    id: 'w-gnd',
                    from: {
                        type: 'component-pin',
                        componentId: 'uno',
                        pinId: 'GND.1'
                    },
                    to: {
                        type: 'surface-hole',
                        surfaceId: 'breadboard-1',
                        holeId: 'BN2'
                    },
                    color: '#111111',
                    route: {
                        mode: 'auto',
                        waypoints: []
                    },
                    properties: {}
                },
                {
                    id: 'w-sig',
                    from: {
                        type: 'component-pin',
                        componentId: 'uno',
                        pinId: '13'
                    },
                    to: {
                        type: 'surface-hole',
                        surfaceId: 'breadboard-1',
                        holeId: 'J5'
                    },
                    color: '#22d3ee',
                    route: {
                        mode: 'auto',
                        waypoints: []
                    },
                    properties: {}
                }
            ],
            properties: {
                uatTask: 'T2'
            }
        }
    },
    {
        task: 'T3',
        name: 'Task 3 circuit',
        data: {
            schemaVersion: 4,
            surfaces: [
                {
                    id: 'breadboard-1',
                    type: 'breadboard',
                    definitionId: 'half-breadboard-400',
                    transform: {
                        x: 30,
                        y: 12,
                        rotation: 0
                    }
                }
            ],
            components: [],
            wires: [],
            properties: {
                uatTask: 'T3'
            }
        }
    },
    {
        task: 'T4',
        name: 'Task 4 circuit',
        data: {
            schemaVersion: 4,
            surfaces: [
                {
                    id: 'breadboard-1',
                    type: 'breadboard',
                    definitionId: 'half-breadboard-400',
                    transform: {
                        x: 30,
                        y: 12,
                        rotation: 0
                    }
                }
            ],
            components: [
                {
                    id: 'uno',
                    definitionId: 'arduino-uno',
                    footprintId: 'free:arduino-uno',
                    properties: {},
                    placement: {
                        type: 'free',
                        position: {
                            x: 42,
                            y: 80
                        },
                        rotation: 0
                    }
                }
            ],
            wires: [],
            properties: {
                uatTask: 'T4'
            }
        }
    }
];
