// Boards whose code the in-browser simulator can run, and what differs between them.
// Kept free of imports so the parts library can use it without loading the simulator.
// ESP32, RP2040 and the other boards use chips avr8js cannot emulate.

// analogPins: how many of A0, A1 ... the chip can read (the Nano's A6 and A7 are not simulated).
const UNO_BUSES = { sda: 'A4', scl: 'A5', mosi: '11', miso: '12', sck: '13', analogPins: 6 };

export const BOARD_PROFILES = Object.freeze({
    'arduino-uno': { chip: 'atmega328p', compileBoard: 'uno', name: 'Arduino Uno', ...UNO_BUSES, pwm: ['3', '5', '6', '9', '10', '11'] },
    'arduino-nano': { chip: 'atmega328p', compileBoard: 'uno', name: 'Arduino Nano', ...UNO_BUSES, pwm: ['3', '5', '6', '9', '10', '11'] },
    'arduino-mega': {
        chip: 'atmega2560', compileBoard: 'mega', name: 'Arduino Mega',
        sda: '20', scl: '21', mosi: '51', miso: '50', sck: '52', analogPins: 16,
        pwm: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '44', '45', '46'],
    },
});

export const SIMULATED_BOARDS = Object.freeze(Object.keys(BOARD_PROFILES));

/** The simulator's profile for a board id, or null when its code cannot run here. */
export const boardProfile = definitionId => BOARD_PROFILES[definitionId] || null;

/** Whether `name` is a pin the board's code can read or drive (0, 1 ... and A0, A1 ...). */
export function isSimulatedPin(profile, name) {
    const analog = /^A(\d+)$/.exec(name);
    return /^\d+$/.test(name) || Boolean(analog && Number(analog[1]) < profile.analogPins);
}
