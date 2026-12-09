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
    // RP2040 at 3.3 V, run by rp2040js. Code names its pins D2 ... D13 and A0 ... A3: a bare 13
    // is the chip's GPIO 13 (pin A5), not D13 (see pinNumberHint).
    'nano-rp2040-connect': {
        chip: 'rp2040', compileBoard: 'nano_rp2040', name: 'Arduino Nano RP2040 Connect', logicVolts: 3.3,
        sda: 'A4', scl: 'A5', mosi: 'D11', miso: 'D12', sck: 'D13',
        ioPins: ['TX', 'RX', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
        pwm: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    },
});

export const SIMULATED_BOARDS = Object.freeze(Object.keys(BOARD_PROFILES));

/** The simulator's profile for a board id, or null when its code cannot run here. */
export const boardProfile = definitionId => BOARD_PROFILES[definitionId] || null;

/** Whether `name` is a pin the board's code can read or drive (0, 1 ... and A0, A1 ...). */
export function isSimulatedPin(profile, name) {
    if (profile.ioPins) return profile.ioPins.includes(name);
    const analog = /^A(\d+)$/.exec(name);
    return /^\d+$/.test(name) || Boolean(analog && Number(analog[1]) < profile.analogPins);
}

/**
 * On boards whose code names pins D2, D13 ..., a plain number such as 13 means a pin of the chip
 * instead, which beginners never mean. Returns advice in plain words when the code does that, else null.
 */
export function pinNumberHint(profile, code) {
    if (!profile?.ioPins) return null;
    const numbered = /\b(?:pinMode|digitalWrite|digitalRead|analogWrite|tone|attach)\s*\(\s*(\d+)\s*[,)]/.exec(code)
        || /\b(?:const\s+)?(?:int|byte|uint8_t)\s+\w*(?:PIN|Pin|pin|LED|Led|led|BUTTON|Button|button)\w*\s*=\s*(\d+)\s*;/.exec(code);
    if (!numbered) return null;
    return `On the ${profile.name} write pins with their D in front: D${numbered[1]} instead of ${numbered[1]}. A plain ${numbered[1]} is a different pin on this board's chip.`;
}
