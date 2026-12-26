/**
 * Component Library — Defines available components for the sidebar,
 * plus rich metadata for validation, auto-wiring, and code generation.
 *
 * pinMeta maps *logical* pin names → types used by the engines.
 * Types: VCC | GND | DIGITAL | ANALOG | PWM | I2C_SDA | I2C_SCL | SIGNAL
 * (actual wokwi pin names are matched at runtime via store.pinInfoMap)
 */

import { normalizeContentBounds } from './core/image-content-bounds.js';
import { deriveAutoWirePins, derivePinExitOverride, getBoardPinTable } from './core/board-pins.js';
import { PART_GUIDE } from './part-guide.js';

// ─── Pin-type constants ────────────────────────────────
export const PIN = {
    VCC: 'VCC',
    GND: 'GND',
    DIGITAL: 'DIGITAL',
    ANALOG: 'ANALOG',
    PWM: 'PWM',
    I2C_SDA: 'I2C_SDA',
    I2C_SCL: 'I2C_SCL',
    SIGNAL: 'SIGNAL',
    TRIGGER: 'TRIGGER',
    ECHO: 'ECHO',
    DATA: 'DATA',
};

/**
 * PIN_ALIASES — maps alternative pin names to canonical names.
 * Used by store.resolvePinName() so auto-wire and wiring work
 * regardless of whether a wokwi element uses VDD vs VCC, etc.
 */
export const PIN_ALIASES = {
    'VDD':  'VCC',
    'VIN':  'VCC',
    'V+':   'VCC',
    'PWR':  'VCC',
    'VSS':  'GND',
    'GND2': 'GND',
    'DGND': 'GND',
    'AGND': 'GND',
};

// ─── Controller pin inventories (used by auto-wire) ────
// Authored per pin in src/boards/<id>.json; see src/core/board-pins.js.
const boardPins = id => deriveAutoWirePins(getBoardPinTable(id));

export const ARDUINO_PINS = boardPins('arduino-uno');
export const ARDUINO_NANO_PINS = boardPins('arduino-nano');
export const ARDUINO_MEGA_PINS = boardPins('arduino-mega');
export const NANO_RP2040_PINS = boardPins('nano-rp2040-connect');
export const ESP32_DEVKIT_PINS = boardPins('esp32-devkit-v1');
export const FRANZININHO_PINS = boardPins('franzininho');

// ─── Component definitions ─────────────────────────────
export const componentLibrary = {
    'test-ic': {
        id: 'test-ic',
        name: 'DIP-8 Test IC',
        tag: 'div',
        category: 'passive',
        description: 'Simple test IC using the reusable standard 300-mil DIP-8 physical package',
        icon: 'microchip',
        attrs: {},
        size: { width: 56, height: 36 },
        currentDraw_mA: 0,
        pinMeta: Object.fromEntries(Array.from({ length: 8 }, (_, index) => [String(index + 1), PIN.SIGNAL])),
        isPassive: true,
        connectorType: 'male',
        physicalOnly: true,
        physicalSupported: true,
        visualKind: 'dip8',
        breadboard: { mountable: true, required: true, footprintId: 'dip8-300mil' },
    },
    // Backward-compatible electrical definition only. Physical geometry lives
    // in the reusable dip8-300mil package, never in this component record.
    'dip8': {
        id: 'dip8', name: 'DIP-8 Test IC (legacy)', tag: 'div', category: 'internal',
        description: 'Compatibility alias for saved projects', icon: 'microchip', attrs: {},
        size: { width: 56, height: 36 }, currentDraw_mA: 0,
        pinMeta: Object.fromEntries(Array.from({ length: 8 }, (_, index) => [String(index + 1), PIN.SIGNAL])),
        isPassive: true, connectorType: 'male', physicalOnly: true, physicalSupported: true,
        visualKind: 'dip8', breadboard: { mountable: true, required: true, footprintId: 'dip8-300mil' },
    },
    'arduino-uno': {
        id: 'arduino-uno',
        name: 'Arduino Uno',
        tag: 'wokwi-arduino-uno',
        category: 'board',
        description: 'ATmega328P microcontroller board',
        icon: 'microchip',
        attrs: {},
        size: { width: 275, height: 200 },
        snapAnchor: { x: 0, y: 0 },
        currentDraw_mA: 0,
        pinMeta: {},
        isBoard: true,
        isControllerBoard: true,
        autoWireTarget: true,
        physicalSupported: true,
        autoWirePins: ARDUINO_PINS,
        connectorType: 'female',
        breadboard: { mountable: false, reason: 'The Uno exposes female sockets and connects to a breadboard with male jumpers.' },
        pinExitOverride: derivePinExitOverride(getBoardPinTable('arduino-uno')),
    },

    'led': {
        id: 'led',
        name: 'LED',
        tag: 'wokwi-led',
        category: 'output',
        description: 'Light Emitting Diode',
        beginnerNote: 'An LED only lights one way round. The long leg is +, the short leg goes toward ground.',
        icon: 'lightbulb',
        attrs: { color: 'red' },
        size: { width: 40, height: 50 },
        snapAnchor: { x: 15, y: 42 },
        currentDraw_mA: 20,
        pinMeta: {
            'A': PIN.SIGNAL,
            'C': PIN.GND,
        },
        // A PWM pin lets analogWrite dim it; a plain pin can only switch it on and off.
        autoWire: { A: PIN.PWM, C: PIN.GND },
        pwmOptional: true,
        needsResistor: true,
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprint: { pinSpan: 1 } },
        physicalSupported: true,
        // How the part behaves while code runs; read by src/simulation/circuit-io.js.
        simulation: { kind: 'led', anode: 'A', cathode: 'C' },
        codeTemplate: 'digitalWrite(${pin}, HIGH);',
    },

    'resistor': {
        id: 'resistor',
        name: 'Resistor',
        tag: 'wokwi-resistor',
        category: 'passive',
        description: 'Axial resistor with an editable resistance value',
        beginnerNote: 'A resistor limits the current so the part after it is not damaged. It works either way round.',
        keywords: ['220 ohm', 'resistance', 'ohm'],
        icon: 'wave-square',
        attrs: { value: '220' },
        size: { width: 60, height: 10 },
        snapAnchor: { x: 0, y: 5.65 },
        currentDraw_mA: 0,
        pinMeta: {
            '1': PIN.SIGNAL,
            '2': PIN.SIGNAL,
        },
        // Pin 1 exits left, pin 2 exits right — match the wokwi resistor leg endpoints
        pinExitOverride: {
            '1': 'left',
            '2': 'right',
        },
        isPassive: true,
        simulation: { kind: 'resistor', pins: ['1', '2'] },
        connectorType: 'male',
        breadboard: { mountable: true, required: false, footprint: { pinSpan: 4 } },
    },

    'pushbutton': {
        id: 'pushbutton',
        name: 'Push Button',
        tag: 'wokwi-pushbutton-6mm',
        category: 'input',
        description: 'Momentary push button',
        beginnerNote: 'A push button joins its two sides only while you hold it down.',
        icon: 'circle-dot',
        attrs: {},
        size: { width: 28.02, height: 22.68 },
        snapAnchor: { x: 0, y: 2.2 },
        currentDraw_mA: 0,
        pinMeta: {
            '1.l': PIN.SIGNAL,
            '2.l': PIN.SIGNAL,
            '1.r': PIN.SIGNAL,
            '2.r': PIN.SIGNAL,
        },
        pinGroups: [
            ['1.l', '1.r'],
            ['2.l', '2.r'],
        ],
        autoWire: { '1.l': PIN.DIGITAL, '2.l': PIN.GND },
        needsPullup: true,
        // Terminal pairs the switch connects when operated (validation: switch-short).
        switchContacts: [['1.l', '2.l']],
        simulation: { kind: 'button' },
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprintId: 'tactile-3x2' },
        codeTemplate: 'digitalRead(${pin})',
    },

    'buzzer': {
        id: 'buzzer',
        name: 'Buzzer',
        tag: 'wokwi-buzzer',
        category: 'output',
        description: 'Piezo buzzer',
        beginnerNote: 'A buzzer turns a fast on and off signal into sound.',
        icon: 'volume-high',
        attrs: {},
        size: { width: 60, height: 70 },
        snapAnchor: { x: 30, y: 60 },
        currentDraw_mA: 30,
        pinMeta: {
            '1': PIN.SIGNAL,
            '2': PIN.GND,
        },
        autoWire: { '1': PIN.PWM, '2': PIN.GND },
        pwmOptional: true,
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprintId: 'buzzer-2.54' },
        simulation: { kind: 'buzzer', pins: ['1', '2'] },
        codeTemplate: 'tone(${pin}, 1000);',
    },

    'hc-sr04': {
        id: 'hc-sr04',
        name: 'HC-SR04',
        tag: 'wokwi-hc-sr04',
        category: 'sensor',
        description: 'Ultrasonic distance sensor',
        icon: 'satellite-dish',
        attrs: {},
        size: { width: 170, height: 90 },
        snapAnchor: { x: 65, y: 30 },
        currentDraw_mA: 15,
        // Operating supply range in volts (validation: under-voltage, signal-over-voltage).
        supplyVoltage: { min: 4.5, max: 5.5 },
        pinMeta: {
            'VCC': PIN.VCC,
            'TRIG': PIN.TRIGGER,
            'ECHO': PIN.ECHO,
            'GND': PIN.GND,
        },
        autoWire: { VCC: PIN.VCC, GND: PIN.GND, TRIG: PIN.DIGITAL, ECHO: PIN.DIGITAL },
        codeTemplate: [
            'digitalWrite(trigPin, LOW); delayMicroseconds(2);',
            'digitalWrite(trigPin, HIGH); delayMicroseconds(10);',
            'digitalWrite(trigPin, LOW);',
            'long duration = pulseIn(echoPin, HIGH);',
            'float distance = duration * 0.034 / 2;',
        ].join('\n'),
    },

    'servo': {
        id: 'servo',
        name: 'Servo Motor',
        tag: 'wokwi-servo',
        category: 'actuator',
        description: 'SG90 Micro Servo',
        beginnerNote: 'A servo is a small motor that turns to the angle your code asks for.',
        icon: 'gear',
        attrs: {},
        size: { width: 170, height: 80 },
        snapAnchor: { x: 50, y: 70 },
        currentDraw_mA: 200,
        supplyVoltage: { min: 4.8, max: 6 },
        pinMeta: {
            'PWM': PIN.PWM,
            'V+': PIN.VCC,
            'GND': PIN.GND,
        },
        autoWire: { 'PWM': PIN.PWM, 'V+': PIN.VCC, 'GND': PIN.GND },
        avoidPins: ['0', '1'],
        simulation: { kind: 'servo', signal: 'PWM', power: 'V+', ground: 'GND' },
        codeTemplate: 'myServo.write(90);',
    },

    'potentiometer': {
        id: 'potentiometer',
        name: 'Potentiometer',
        tag: 'wokwi-potentiometer',
        category: 'input',
        description: 'Variable resistor / knob',
        beginnerNote: 'A knob that gives out a voltage between 0 and 5 V as you turn it.',
        icon: 'sliders',
        attrs: {},
        size: { width: 75, height: 80 },
        snapAnchor: { x: 30, y: 50 },
        currentDraw_mA: 1,
        pinMeta: {
            'GND': PIN.GND,
            'SIG': PIN.ANALOG,
            'VCC': PIN.VCC,
        },
        autoWire: { GND: PIN.GND, SIG: PIN.ANALOG, VCC: PIN.VCC },
        simulation: { kind: 'dial', label: 'Knob', output: 'SIG', power: 'VCC', ground: 'GND', visual: { prop: 'value', scale: 1023 } },
        codeTemplate: 'int val = analogRead(${pin});',
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprintId: 'pot-linear-3' },
    },

    // ─── New components ────────────────────────────────

    'dht22': {
        id: 'dht22',
        name: 'DHT22',
        tag: 'wokwi-dht22',
        category: 'sensor',
        description: 'Temperature & humidity sensor',
        icon: 'temperature-half',
        attrs: {},
        size: { width: 60, height: 120 }, // Adjusted to prevent text overlap
        snapAnchor: { x: 30, y: 110 },
        currentDraw_mA: 2,
        pinMeta: {
            'VCC': PIN.VCC,
            'SDA': PIN.DATA,
            'NC': PIN.SIGNAL,
            'GND': PIN.GND,
        },
        autoWire: { VCC: PIN.VCC, SDA: PIN.DIGITAL, GND: PIN.GND },
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprintId: 'dht22-linear-4' },
        codeTemplate: 'float temp = dht.readTemperature();',
    },

    'lcd1602': {
        id: 'lcd1602', readsUpright: true,
        name: 'LCD 16\u00D72 (I2C)',
        tag: 'wokwi-lcd1602',
        category: 'output',
        description: '16\u00D72 character LCD with I2C backpack',
        icon: 'display',
        attrs: { pins: 'i2c' },
        size: { width: 302, height: 136 },
        snapAnchor: { x: 151, y: 68 },
        currentDraw_mA: 25,
        supplyVoltage: { min: 4.5, max: 5.5 },
        // Default I2C address of the PCF8574 backpack (validation: i2c-address-conflict).
        i2cAddress: 0x27,
        pinMeta: {
            'VCC': PIN.VCC,
            'GND': PIN.GND,
            'SDA': PIN.I2C_SDA,
            'SCL': PIN.I2C_SCL,
        },
        autoWire: { VCC: PIN.VCC, GND: PIN.GND, SDA: PIN.I2C_SDA, SCL: PIN.I2C_SCL },
        codeTemplate: 'lcd.setCursor(0, 0); lcd.print("Hello!");',
    },

    'pir-motion': {
        id: 'pir-motion',
        name: 'PIR Motion',
        tag: 'wokwi-pir-motion-sensor',
        category: 'sensor',
        description: 'Passive infrared motion sensor',
        icon: 'eye',
        attrs: {},
        size: { width: 90, height: 90 }, // Adjusted to prevent bounding box cutoff
        snapAnchor: { x: 60, y: 130 },
        currentDraw_mA: 5,
        supplyVoltage: { min: 4.5, max: 20 },
        pinMeta: {
            'VCC': PIN.VCC,
            'OUT': PIN.SIGNAL,
            'GND': PIN.GND,
        },
        autoWire: { VCC: PIN.VCC, OUT: PIN.DIGITAL, GND: PIN.GND },
        codeTemplate: 'int motion = digitalRead(${pin});',
    },

    'ir-receiver': {
        id: 'ir-receiver',
        name: 'IR Receiver',
        tag: 'wokwi-ir-receiver',
        category: 'sensor',
        description: 'Infrared remote receiver (TSOP38238)',
        icon: 'mobile-screen',
        attrs: {},
        size: { width: 60, height: 90 },
        snapAnchor: { x: 25, y: 40 },
        currentDraw_mA: 5,
        pinMeta: {
            'GND': PIN.GND,
            'VCC': PIN.VCC,
            'DAT': PIN.SIGNAL,
        },
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, DAT: PIN.DIGITAL },
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprintId: 'ir-linear-3' },
        codeTemplate: 'if (irrecv.decode(&results)) { /* ... */ }',
    },

    'neopixel': {
        id: 'neopixel',
        name: 'NeoPixel (single)',
        tag: 'wokwi-neopixel',
        category: 'output',
        description: 'WS2812B addressable RGB LED',
        icon: 'rainbow',
        attrs: {},
        size: { width: 40, height: 40 },
        snapAnchor: { x: 20, y: 20 },
        currentDraw_mA: 60,
        supplyVoltage: { min: 3.5, max: 5.3 },
        pinMeta: {
            // wokwi-neopixel reports its power pin as 'VDD' — kept here as canonical
            'VDD': PIN.VCC,
            'GND': PIN.GND,
            'DIN': PIN.SIGNAL,
            'DOUT': PIN.SIGNAL,
        },
        // autoWire keys must match actual wokwi pinInfo names (VDD, not VCC)
        autoWire: { VDD: PIN.VCC, GND: PIN.GND, DIN: PIN.DIGITAL },
        codeTemplate: 'strip.setPixelColor(0, strip.Color(255, 0, 0)); strip.show();',
    },

    'slide-switch': {
        id: 'slide-switch',
        name: 'Slide Switch',
        tag: 'wokwi-slide-switch',
        category: 'input',
        description: 'SPDT slide switch',
        icon: 'shuffle',
        attrs: {},
        size: { width: 60, height: 30 },
        snapAnchor: { x: 30, y: 15 },
        currentDraw_mA: 0,
        pinMeta: {
            '1': PIN.SIGNAL,
            '2': PIN.SIGNAL,
            '3': PIN.SIGNAL,
        },
        autoWire: { '1': PIN.VCC, '2': PIN.DIGITAL, '3': PIN.GND },
        switchContacts: [['1', '2'], ['2', '3']],
        simulation: { kind: 'switch' },
        codeTemplate: 'int state = digitalRead(${pin});',
        connectorType: 'male',
        breadboard: { mountable: true, required: true, footprintId: 'spdt-linear-3' },
    },

    'breadboard-half': {
        id: 'breadboard-half',
        name: 'Breadboard 400',
        tag: 'elera-breadboard',
        category: 'board',
        description: 'Half-size 400-point solderless breadboard',
        icon: 'table-cells',
        attrs: {},
        size: { width: 330, height: 214 },
        currentDraw_mA: 0,
        pinMeta: {},
        isBreadboard: true,
        connectorType: 'female',
        snapAnchor: { x: 20, y: 60 },
    },
    'breadboard-full': {
        id: 'breadboard-full',
        name: 'Breadboard 830',
        tag: 'elera-full-breadboard',
        category: 'board',
        description: 'Full-size 830-point solderless breadboard',
        icon: 'table-cells',
        attrs: {},
        size: { width: 650, height: 214 },
        currentDraw_mA: 0,
        pinMeta: {},
        isBreadboard: true,
        connectorType: 'female',
        snapAnchor: { x: 15, y: 60 },
    },
};

const defineWokwiComponent = definition => {
    componentLibrary[definition.id] = {
        description: definition.name,
        icon: 'microchip',
        attrs: {},
        currentDraw_mA: 0,
        pinMeta: definition.autoWire || {},
        connectorType: definition.isBoard ? 'female' : 'male',
        ...definition,
    };
};

// Every public custom element exported by @wokwi/elements 1.9.2 that is not
// already defined above. Wokwi supplies runtime pinInfo, so every entry is
// draggable, renderable, and manually wireable without duplicating SVG data.
[
    {
        id: 'seven-segment', name: '7-Segment Display', tag: 'wokwi-7segment', category: 'output',
        size: { width: 48, height: 84 }, attrs: { digits: '1' },
        breadboard: { mountable: true, required: true, footprintId: 'seven-segment-dip-10' },
    },
    {
        id: 'analog-joystick', name: 'Analog Joystick', tag: 'wokwi-analog-joystick', category: 'input',
        size: { width: 103, height: 120 }, currentDraw_mA: 1,
        autoWire: { VCC: PIN.VCC, VERT: PIN.ANALOG, HORZ: PIN.ANALOG, SEL: PIN.DIGITAL, GND: PIN.GND },
    },
    {
        id: 'arduino-mega', name: 'Arduino Mega', tag: 'wokwi-arduino-mega', category: 'board',
        size: { width: 388, height: 192 }, isBoard: true, isControllerBoard: true, autoWireTarget: true,
        autoWirePins: ARDUINO_MEGA_PINS,
        // The SDA and SCL header pins are the same wires as pins 20 and 21.
        pinGroups: [['20', 'SDA'], ['21', 'SCL']],
        breadboard: { mountable: false, reason: 'The Mega exposes female sockets and connects to a breadboard with male jumpers.' },
        description: 'Arduino Mega 2560 controller board with female headers',
    },
    {
        id: 'arduino-nano', name: 'Arduino Nano', tag: 'wokwi-arduino-nano', category: 'board',
        size: { width: 170, height: 68 }, isBoard: true, isControllerBoard: true, autoWireTarget: true,
        autoWirePins: ARDUINO_NANO_PINS, connectorType: 'male',
        breadboard: { mountable: true, required: false, footprintId: 'nano-30', snapTolerance: 30 },
        description: 'Compact breadboard-mountable Arduino Nano controller board',
    },
    {
        id: 'biaxial-stepper', name: 'Biaxial Stepper', tag: 'wokwi-biaxial-stepper', category: 'actuator',
        size: { width: 212, height: 255 },
        pinMeta: Object.fromEntries(['A1-', 'A1+', 'B1+', 'B1-', 'A2-', 'A2+', 'B2+', 'B2-'].map(pin => [pin, PIN.SIGNAL])),
        // Coil pins a controller pin must never drive directly (validation: needs-driver).
        needsDriver: { kind: 'stepper', pins: ['A1-', 'A1+', 'B1+', 'B1-', 'A2-', 'A2+', 'B2+', 'B2-'] },
    },
    {
        id: 'big-sound-sensor', name: 'Big Sound Sensor', tag: 'wokwi-big-sound-sensor', category: 'sensor',
        size: { width: 140, height: 51 }, currentDraw_mA: 5,
        autoWire: { AOUT: PIN.ANALOG, GND: PIN.GND, VCC: PIN.VCC, DOUT: PIN.DIGITAL },
    },
    {
        id: 'dip-switch-8', name: '8-Way DIP Switch', tag: 'wokwi-dip-switch-8', category: 'input',
        size: { width: 83, height: 56 },
        breadboard: { mountable: true, required: true, footprintId: 'dip-switch-16' },
    },
    {
        id: 'ds1307', name: 'DS1307 RTC', tag: 'wokwi-ds1307', category: 'sensor',
        size: { width: 98, height: 84 }, currentDraw_mA: 2,
        supplyVoltage: { min: 4.5, max: 5.5 }, i2cAddress: 0x68,
        autoWire: { GND: PIN.GND, '5V': PIN.VCC, SDA: PIN.I2C_SDA, SCL: PIN.I2C_SCL },
    },
    {
        id: 'esp32-devkit-v1', name: 'ESP32 DevKit v1', tag: 'wokwi-esp32-devkit-v1', category: 'board',
        size: { width: 107, height: 205 }, isBoard: true, isControllerBoard: true, autoWireTarget: true,
        autoWirePins: ESP32_DEVKIT_PINS, connectorType: 'male',
        breadboard: { mountable: false, reason: 'The 30-pin board covers the accessible strips on one standard breadboard; use jumper leads or a dual-board adapter.' },
        description: '3.3V ESP32 controller; use external jumpers with a standard breadboard',
    },
    {
        id: 'flame-sensor', name: 'Flame Sensor', tag: 'wokwi-flame-sensor', category: 'sensor',
        size: { width: 200, height: 62 }, currentDraw_mA: 5,
        autoWire: { VCC: PIN.VCC, GND: PIN.GND, DOUT: PIN.DIGITAL, AOUT: PIN.ANALOG },
    },
    {
        id: 'franzininho', name: 'Franzininho', tag: 'wokwi-franzininho', category: 'board',
        size: { width: 242, height: 114 }, isBoard: true, isControllerBoard: true, autoWireTarget: true,
        autoWirePins: FRANZININHO_PINS,
        breadboard: { mountable: false, reason: 'The Wokwi element exposes female sockets, so it connects with male jumpers instead of plugging into breadboard holes.' },
        description: '5V ATtiny85 controller with female headers',
    },
    {
        id: 'gas-sensor', name: 'Gas Sensor', tag: 'wokwi-gas-sensor', category: 'sensor',
        size: { width: 137, height: 63 }, currentDraw_mA: 150,
        autoWire: { AOUT: PIN.ANALOG, DOUT: PIN.DIGITAL, GND: PIN.GND, VCC: PIN.VCC },
    },
    {
        id: 'heart-beat-sensor', name: 'Heart Beat Sensor', tag: 'wokwi-heart-beat-sensor', category: 'sensor',
        size: { width: 89, height: 80 }, currentDraw_mA: 4,
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, OUT: PIN.ANALOG },
    },
    {
        id: 'hx711', name: 'HX711 Load Cell', tag: 'wokwi-hx711', category: 'sensor',
        size: { width: 580, height: 430 }, currentDraw_mA: 2,
        autoWire: { VCC: PIN.VCC, DT: PIN.DIGITAL, SCK: PIN.DIGITAL, GND: PIN.GND },
    },
    {
        id: 'ili9341', readsUpright: true, name: 'ILI9341 TFT', tag: 'wokwi-ili9341', category: 'output',
        size: { width: 176, height: 294 }, currentDraw_mA: 50,
    },
    {
        id: 'ir-remote', name: 'IR Remote', tag: 'wokwi-ir-remote', category: 'input',
        size: { width: 151, height: 316 }, isPassive: true, pinless: true,
    },
    {
        id: 'relay-dpdt', name: 'DPDT Relay', tag: 'wokwi-ks2e-m-dc5', category: 'actuator',
        size: { width: 80, height: 38 },
        breadboard: { mountable: true, required: true, footprintId: 'relay-dpdt-8' },
        needsDriver: { kind: 'relay', pins: ['COIL1', 'COIL2'] },
    },
    {
        id: 'rotary-encoder', name: 'KY-040 Encoder', tag: 'wokwi-ky-040', category: 'input',
        size: { width: 116, height: 71 }, currentDraw_mA: 10,
        autoWire: { CLK: PIN.DIGITAL, DT: PIN.DIGITAL, SW: PIN.DIGITAL, VCC: PIN.VCC, GND: PIN.GND },
    },
    {
        id: 'lcd2004', readsUpright: true, name: 'LCD 20x4 (I2C)', tag: 'wokwi-lcd2004', category: 'output',
        size: { width: 356, height: 180 }, attrs: { pins: 'i2c' }, currentDraw_mA: 30,
        supplyVoltage: { min: 4.5, max: 5.5 }, i2cAddress: 0x27,
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, SDA: PIN.I2C_SDA, SCL: PIN.I2C_SCL },
    },
    {
        id: 'led-bar-graph', name: 'LED Bar Graph', tag: 'wokwi-led-bar-graph', category: 'output',
        size: { width: 39, height: 97 }, currentDraw_mA: 200,
        breadboard: { mountable: true, required: true, footprintId: 'led-bar-dip-20' },
    },
    {
        id: 'led-ring', name: 'NeoPixel Ring 16', tag: 'wokwi-led-ring', category: 'output',
        size: { width: 142, height: 154 }, attrs: { pixels: '16' }, currentDraw_mA: 960,
        supplyVoltage: { min: 3.5, max: 5.3 },
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, DIN: PIN.DIGITAL },
    },
    {
        id: 'membrane-keypad', name: 'Membrane Keypad', tag: 'wokwi-membrane-keypad', category: 'input',
        size: { width: 266, height: 338 }, attrs: { connector: 'true' },
    },
    {
        id: 'microsd-card', name: 'MicroSD Card', tag: 'wokwi-microsd-card', category: 'output',
        size: { width: 82, height: 78 }, currentDraw_mA: 50,
    },
    {
        id: 'mpu6050', name: 'MPU6050 IMU', tag: 'wokwi-mpu6050', category: 'sensor',
        size: { width: 82, height: 62 }, currentDraw_mA: 4, i2cAddress: 0x68,
        autoWire: { SDA: PIN.I2C_SDA, SCL: PIN.I2C_SCL, GND: PIN.GND, VCC: PIN.VCC },
    },
    {
        id: 'nano-rp2040-connect', name: 'Nano RP2040 Connect', tag: 'wokwi-nano-rp2040-connect', category: 'board',
        size: { width: 168, height: 68 }, isBoard: true, isControllerBoard: true, autoWireTarget: true,
        autoWirePins: NANO_RP2040_PINS, connectorType: 'male',
        breadboard: { mountable: true, required: false, footprintId: 'nano-rp2040-30', snapTolerance: 30 },
        description: '3.3V Nano-form-factor RP2040 controller, breadboard mountable',
    },
    {
        id: 'neopixel-matrix', name: 'NeoPixel Matrix 8x8', tag: 'wokwi-neopixel-matrix', category: 'output',
        size: { width: 198, height: 178 }, attrs: { rows: '8', cols: '8' }, currentDraw_mA: 3840,
        supplyVoltage: { min: 3.5, max: 5.3 },
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, DIN: PIN.DIGITAL },
    },
    {
        id: 'ntc-temperature-sensor', name: 'NTC Temperature Sensor', tag: 'wokwi-ntc-temperature-sensor', category: 'sensor',
        size: { width: 136, height: 72 }, currentDraw_mA: 1,
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, OUT: PIN.ANALOG },
        simulation: { kind: 'dial', label: 'Temperature', output: 'OUT', power: 'VCC', ground: 'GND', inverted: true },
    },
    {
        id: 'photoresistor-sensor', name: 'Photoresistor Sensor', tag: 'wokwi-photoresistor-sensor', category: 'sensor',
        size: { width: 174, height: 62 }, currentDraw_mA: 1,
        autoWire: { VCC: PIN.VCC, GND: PIN.GND, DO: PIN.DIGITAL, AO: PIN.ANALOG },
        // The module's output voltage falls as the light gets brighter.
        simulation: { kind: 'dial', label: 'Light', output: 'AO', digitalOutput: 'DO', power: 'VCC', ground: 'GND', inverted: true },
    },
    {
        id: 'pushbutton-large', name: 'Large Push Button', tag: 'wokwi-pushbutton', category: 'input',
        size: { width: 68, height: 46 },
        pinMeta: { '1.l': PIN.SIGNAL, '2.l': PIN.SIGNAL, '1.r': PIN.SIGNAL, '2.r': PIN.SIGNAL },
        pinGroups: [['1.l', '1.r'], ['2.l', '2.r']],
        autoWire: { '1.l': PIN.DIGITAL, '2.l': PIN.GND }, needsPullup: true,
        switchContacts: [['1.l', '2.l']], simulation: { kind: 'button' },
    },
    {
        id: 'rgb-led', name: 'RGB LED', tag: 'wokwi-rgb-led', category: 'output',
        size: { width: 43, height: 73 }, currentDraw_mA: 60,
        pinMeta: { R: PIN.SIGNAL, COM: PIN.GND, G: PIN.SIGNAL, B: PIN.SIGNAL }, needsResistor: true,
        autoWire: { R: PIN.PWM, G: PIN.PWM, B: PIN.PWM, COM: PIN.GND },
        simulation: { kind: 'rgb-led', channels: { ledRed: 'R', ledGreen: 'G', ledBlue: 'B' }, common: 'COM' },
        breadboard: { mountable: true, required: true, footprintId: 'rgb-led-bent-4' },
    },
    {
        id: 'rotary-dialer', name: 'Rotary Dialer', tag: 'wokwi-rotary-dialer', category: 'input',
        size: { width: 266, height: 286 },
        autoWire: { GND: PIN.GND, DIAL: PIN.DIGITAL, PULSE: PIN.DIGITAL },
    },
    {
        id: 'slide-potentiometer', name: 'Slide Potentiometer', tag: 'wokwi-slide-potentiometer', category: 'input',
        size: { width: 208, height: 110 }, currentDraw_mA: 1,
        autoWire: { VCC: PIN.VCC, SIG: PIN.ANALOG, GND: PIN.GND },
        simulation: { kind: 'dial', label: 'Slider', output: 'SIG', power: 'VCC', ground: 'GND', visual: { prop: 'value', scale: 100 } },
    },
    {
        id: 'small-sound-sensor', name: 'Small Sound Sensor', tag: 'wokwi-small-sound-sensor', category: 'sensor',
        size: { width: 133, height: 51 }, currentDraw_mA: 5,
        autoWire: { AOUT: PIN.ANALOG, GND: PIN.GND, VCC: PIN.VCC, DOUT: PIN.DIGITAL },
    },
    {
        id: 'ssd1306', readsUpright: true, name: 'SSD1306 OLED', tag: 'wokwi-ssd1306', category: 'output',
        size: { width: 150, height: 116 }, currentDraw_mA: 20, i2cAddress: 0x3c,
        autoWire: { DATA: PIN.I2C_SDA, CLK: PIN.I2C_SCL, VIN: PIN.VCC, GND: PIN.GND },
    },
    {
        id: 'stepper-motor', name: 'Stepper Motor', tag: 'wokwi-stepper-motor', category: 'actuator',
        size: { width: 221, height: 236 },
        pinMeta: { 'A-': PIN.SIGNAL, 'A+': PIN.SIGNAL, 'B+': PIN.SIGNAL, 'B-': PIN.SIGNAL },
        needsDriver: { kind: 'stepper', pins: ['A-', 'A+', 'B+', 'B-'] },
    },
    {
        id: 'tilt-switch', name: 'Tilt Switch', tag: 'wokwi-tilt-switch', category: 'sensor',
        size: { width: 89, height: 56 }, currentDraw_mA: 1,
        autoWire: { GND: PIN.GND, VCC: PIN.VCC, OUT: PIN.DIGITAL },
    },
    // Basic parts drawn by Elera (src/components/basic-part-elements.js).
    {
        id: 'photoresistor', name: 'Photoresistor (LDR)', tag: 'elera-photoresistor', category: 'sensor',
        size: { width: 28.8, height: 48 }, isPassive: true, keywords: ['ldr', 'light sensor', 'light dependent resistor'],
        pinMeta: { '1': PIN.SIGNAL, '2': PIN.SIGNAL },
        simulation: { kind: 'light-resistor', label: 'Light', pins: ['1', '2'] },
        breadboard: { mountable: true, required: true, footprintId: 'photoresistor-2.54' },
        codeTemplate: 'int light = analogRead(${pin});',
    },
    {
        id: 'capacitor-ceramic', name: 'Ceramic Capacitor', tag: 'elera-ceramic-capacitor', category: 'passive',
        size: { width: 28.8, height: 44 }, isPassive: true, keywords: ['100nF', '104', 'cap'],
        pinMeta: { '1': PIN.SIGNAL, '2': PIN.SIGNAL },
        breadboard: { mountable: true, required: true, footprintId: 'ceramic-capacitor-2.54' },
    },
    {
        id: 'capacitor-electrolytic', name: 'Electrolytic Capacitor', tag: 'elera-electrolytic-capacitor', category: 'passive',
        size: { width: 28.8, height: 52 }, isPassive: true, keywords: ['100uF', 'cap', 'polarised', 'polarized'],
        pinMeta: { '+': PIN.SIGNAL, '-': PIN.SIGNAL },
        breadboard: { mountable: true, required: true, footprintId: 'electrolytic-capacitor-2.54' },
    },
    {
        id: 'diode', name: 'Diode', tag: 'elera-diode', category: 'passive',
        size: { width: 38.4, height: 11.52 }, isPassive: true, keywords: ['1N4007', '1N4148', 'rectifier', 'flyback'],
        pinMeta: { A: PIN.SIGNAL, C: PIN.SIGNAL },
        simulation: { kind: 'diode', anode: 'A', cathode: 'C' },
        breadboard: { mountable: true, required: true, footprintId: 'diode-axial-4' },
    },
    {
        id: 'transistor-npn', name: 'NPN Transistor', tag: 'elera-transistor', category: 'passive',
        size: { width: 28.8, height: 48 }, keywords: ['2N2222', 'BC547', 'switch', 'bjt'],
        pinMeta: { E: PIN.SIGNAL, B: PIN.SIGNAL, C: PIN.SIGNAL },
        simulation: { kind: 'transistor', base: 'B', collector: 'C', emitter: 'E' },
        breadboard: { mountable: true, required: true, footprintId: 'to92-3' },
    },
    {
        id: 'a4988', name: 'Stepper Driver (A4988)', tag: 'elera-a4988', category: 'actuator',
        size: { width: 86.4, height: 67.2 }, currentDraw_mA: 8, keywords: ['stepper driver', 'pololu', 'nema 17', 'step', 'dir'],
        // The other pins (ENABLE, MS1 to MS3, RESET, SLEEP, VMOT) are optional, so they stay undeclared.
        pinMeta: { STEP: PIN.DIGITAL, DIR: PIN.DIGITAL, VDD: PIN.VCC, 'GND.1': PIN.GND, '1A': PIN.SIGNAL, '1B': PIN.SIGNAL, '2A': PIN.SIGNAL, '2B': PIN.SIGNAL },
        simulation: { kind: 'pin-device', device: 'stepper-driver', pins: { step: 'STEP', direction: 'DIR' }, optional: ['direction'], outputs: ['1A', '1B', '2A', '2B'] },
        description: 'Driver board that turns STEP and DIR signals into stepper motor movement',
        beginnerNote: 'Sits between the Arduino and a stepper motor. Each pulse on STEP moves the motor one step; DIR chooses the direction. Join RESET to SLEEP, and give VMOT the motor\'s own power supply.',
        breadboard: { mountable: true, required: true, footprintId: 'a4988-16' },
    },
    {
        id: 'dc-motor', name: 'DC Motor', tag: 'elera-dc-motor', category: 'actuator',
        size: { width: 116, height: 60 }, currentDraw_mA: 200, keywords: ['hobby motor', 'fan'],
        pinMeta: { '+': PIN.SIGNAL, '-': PIN.SIGNAL },
        needsDriver: { kind: 'motor', pins: ['+', '-'] },
        simulation: { kind: 'motor', pins: ['+', '-'] },
    },
].forEach(defineWokwiComponent);

// Breakout modules with one straight 2.54 mm header row plug into the
// breadboard like any other part (geometry in core/component-geometry.js).
const HEADER_MODULE_FOOTPRINTS = {
    'hc-sr04': 'header-row-4-hc-sr04',
    'pir-motion': 'header-row-3-pir',
    mpu6050: 'header-row-8-mpu6050',
    ssd1306: 'header-row-8-ssd1306',
    ds1307: 'header-column-5-ds1307',
    'microsd-card': 'header-column-7-microsd',
    'small-sound-sensor': 'header-column-4-small-sound',
    'big-sound-sensor': 'header-column-4-big-sound',
    'flame-sensor': 'header-column-4-flame',
    'gas-sensor': 'header-column-4-gas',
    'ntc-temperature-sensor': 'header-column-3-ntc',
    'photoresistor-sensor': 'header-column-4-photoresistor',
    'tilt-switch': 'header-column-3-tilt',
};

// Why each remaining part sits beside the breadboard, in words a student can act on.
const CABLE_REASON = 'connect it with jumper wires.';
const OFF_BOARD_REASONS = {
    'dc-motor': `A motor has two wire leads, so it sits beside the board; ${CABLE_REASON}`,
    servo: `A servo has a 3-wire cable, so it sits beside the board; ${CABLE_REASON}`,
    'stepper-motor': `A stepper motor has a cable and needs a driver board; ${CABLE_REASON}`,
    'biaxial-stepper': `A stepper motor has a cable and needs a driver board; ${CABLE_REASON}`,
    lcd1602: `This display is too large to sit on the breadboard; ${CABLE_REASON}`,
    lcd2004: `This display is too large to sit on the breadboard; ${CABLE_REASON}`,
    ili9341: `This screen would cover the whole breadboard; ${CABLE_REASON}`,
    neopixel: `NeoPixels have solder pads, not pins; ${CABLE_REASON}`,
    'led-ring': `NeoPixels have solder pads, not pins; ${CABLE_REASON}`,
    'neopixel-matrix': `NeoPixels have solder pads, not pins; ${CABLE_REASON}`,
    'membrane-keypad': `The keypad plugs in through its ribbon cable; ${CABLE_REASON}`,
    'analog-joystick': `The joystick's pins point sideways, so it sits beside the board; ${CABLE_REASON}`,
    'rotary-encoder': `The KY-040's pins point sideways, so it sits beside the board; ${CABLE_REASON}`,
    'rotary-dialer': `The dialer is a panel part with wire leads; ${CABLE_REASON}`,
    'heart-beat-sensor': `The pulse sensor comes on a 3-wire cable; ${CABLE_REASON}`,
    hx711: `This part is drawn with its load cell attached, so it sits beside the board; ${CABLE_REASON}`,
    'slide-potentiometer': `The slide pot has pins at both ends, so it sits beside the board; ${CABLE_REASON}`,
    'pushbutton-large': `The 12 mm button's legs don't fit the 2.54 mm holes here; use the small Push Button or ${CABLE_REASON}`,
};

// Beginner text and the pin roles the definitions above leave out.
for (const [id, guide] of Object.entries(PART_GUIDE)) {
    const component = componentLibrary[id];
    Object.assign(component, guide, { pinMeta: { ...guide.pinMeta, ...component.pinMeta } });
}

for (const component of Object.values(componentLibrary)) {
    if (component.isBreadboard || component.breadboard) continue;
    const footprintId = HEADER_MODULE_FOOTPRINTS[component.id];
    component.breadboard = footprintId
        ? { mountable: true, required: false, footprintId, defaultPlacement: 'free' }
        : {
            mountable: false,
            reason: component.pinless
                ? 'This visual has no electrical pins.'
                : OFF_BOARD_REASONS[component.id] ||
                    `This part has no 2.54 mm pins that fit the breadboard; ${CABLE_REASON}`,
        };
}

export const categories = [
    { id: 'board', name: 'Boards' },
    { id: 'sensor', name: 'Sensors' },
    { id: 'input', name: 'Input' },
    { id: 'output', name: 'Output' },
    { id: 'actuator', name: 'Actuators' },
    { id: 'passive', name: 'Passive' },
    { id: 'custom', name: 'Custom' },
];

/**
 * Helper — get component definition for an instance
 */
const CUSTOM_COMPONENTS_KEY = 'elera_custom_components';
const COMPONENT_VISUAL_OVERRIDES_KEY = 'elera_component_visual_overrides_v1';
const baseVisualAdapters = new Map();

function _pinSignalsForType(type) {
    if (type === PIN.VCC) return [{ signal: 'VCC' }];
    if (type === PIN.GND) return [{ signal: 'GND' }];
    return [{ signal: 'SIGNAL' }];
}

// Chip packages a custom part may use instead of an image: the part then
// plugs into the breadboard like the built-in DIP IC, pins named 1 to N.
const CUSTOM_CHIP_PACKAGES = Object.freeze({
    'dip8-300mil': { pinCount: 8, visualKind: 'dip8' },
});

/** The chip package of a custom part ('dip8-300mil'), or null for an image part. */
export function customChipPackage(component) {
    const id = component?.chipPackage;
    return id && CUSTOM_CHIP_PACKAGES[id] ? id : null;
}

/** Volts a part supplies when it is a power source (a battery), or null. */
export function powerSourceVoltage(component) {
    const volts = Number(component?.powerSource?.voltage);
    return Number.isFinite(volts) && volts > 0 ? volts : null;
}

function _normalizeCustomComponent(raw) {
    const chipPackage = customChipPackage(raw);
    if (!raw || !raw.id || (!raw.imageUrl && !chipPackage) || !raw.size) return null;
    const size = {
        width: Math.max(20, Number(raw.size.width) || 120),
        height: Math.max(20, Number(raw.size.height) || 80),
    };
    const pinMeta = raw.pinMeta || {};
    const customPins = (raw.customPins || []).map(pin => {
        const type = pin.type || pinMeta[pin.name] || PIN.SIGNAL;
        return {
            name: pin.name,
            x: Number(pin.x) || 0,
            y: Number(pin.y) || 0,
            type,
            signals: pin.signals || _pinSignalsForType(type),
        };
    }).filter(pin => pin.name);

    if (chipPackage) {
        const { pinCount } = CUSTOM_CHIP_PACKAGES[chipPackage];
        const names = new Set(customPins.map(pin => pin.name));
        for (let index = 1; index <= pinCount; index++) {
            if (!names.has(String(index))) return null;
        }
    }

    const sourceVolts = powerSourceVoltage(raw);
    const normalizedPinMeta = {};
    const autoWire = {};
    for (const pin of customPins) {
        normalizedPinMeta[pin.name] = pin.type || PIN.SIGNAL;
        // A battery is a supply itself: Auto Wire must not run it to the board's 5V.
        if (pin.type && pin.type !== PIN.SIGNAL && !sourceVolts) {
            autoWire[pin.name] = pin.type;
        }
    }

    return {
        ...raw,
        type: 'custom',
        category: 'custom',
        library: {
            family: raw.library?.family || raw.id,
            ...(raw.library || {}),
            source: 'custom',
            tags: [...new Set([...(raw.library?.tags || []), ...(raw.keywords || [])].filter(Boolean).map(String))],
        },
        icon: raw.icon || 'image',
        attrs: {},
        currentDraw_mA: Number(raw.currentDraw_mA) || 0,
        size,
        contentBounds: raw.contentBounds ? normalizeContentBounds(raw.contentBounds, size) : null,
        customPins,
        pinMeta: normalizedPinMeta,
        autoWire: Object.keys(autoWire).length > 0 ? autoWire : undefined,
        powerSource: sourceVolts ? { voltage: sourceVolts } : undefined,
        isPassive: raw.isPassive === true || undefined,
        chipPackage: chipPackage || undefined,
        visualKind: chipPackage ? CUSTOM_CHIP_PACKAGES[chipPackage].visualKind : undefined,
        breadboard: chipPackage
            ? { mountable: true, required: true, footprintId: chipPackage }
            : {
                mountable: false,
                reason: 'Custom visuals use jumper wires until a calibrated rigid footprint is registered.',
            },
    };
}

export function getStoredCustomComponents() {
    if (typeof localStorage === 'undefined') return [];
    try {
        const raw = localStorage.getItem(CUSTOM_COMPONENTS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.map(_normalizeCustomComponent).filter(Boolean) : [];
    } catch (e) {
        console.warn('[Elera] Failed to load custom components:', e);
        return [];
    }
}

export function registerCustomComponent(componentDef, { persist = true } = {}) {
    const normalized = _normalizeCustomComponent(componentDef);
    if (!normalized) return null;

    // Store first: a full browser storage must not leave a part that vanishes on reload.
    if (persist && typeof localStorage !== 'undefined') {
        const existing = getStoredCustomComponents().filter(comp => comp.id !== normalized.id);
        existing.push(normalized);
        try {
            localStorage.setItem(CUSTOM_COMPONENTS_KEY, JSON.stringify(existing));
        } catch (error) {
            console.warn('[Elera] Could not store custom component:', error);
            return null;
        }
    }

    registerComponentDefinition(normalized);

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('elera-custom-components-change', {
            detail: { component: normalized },
        }));
    }

    return normalized;
}

/**
 * Take a part the student made out of "My parts" (removed = true), or put it back (removed = false).
 * The drawing itself stays on this device, so a saved project or share link that uses the part,
 * even one saved before projects carried their parts, still opens with it.
 * Only parts made in the builder can be removed. Returns true when the part was found.
 */
export function setCustomComponentRemoved(componentId, removed = true) {
    const component = componentLibrary[componentId];
    if (component?.type !== 'custom') return false;
    if (Boolean(component.removedFromLibrary) === Boolean(removed)) return true;
    if (typeof localStorage !== 'undefined') {
        const stored = getStoredCustomComponents();
        const record = stored.find(item => item.id === componentId);
        if (record) {
            if (removed) record.removedFromLibrary = true;
            else delete record.removedFromLibrary;
            try {
                localStorage.setItem(CUSTOM_COMPONENTS_KEY, JSON.stringify(stored));
            } catch (error) {
                console.warn('[Elera] Could not store custom component:', error);
            }
        }
    }
    if (removed) component.removedFromLibrary = true;
    else delete component.removedFromLibrary;
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('elera-custom-components-change', {
            detail: { component, removed: Boolean(removed) },
        }));
    }
    return true;
}

/** Register a normalized catalog definition from a trusted importer. */
export function registerComponentDefinition(componentDef, { notify = true } = {}) {
    if (!componentDef?.id || !componentDef?.name || !componentDef?.size) {
        throw new TypeError('A component definition requires id, name, and size.');
    }
    const width = Number(componentDef.size.width);
    const height = Number(componentDef.size.height);
    if (!(width > 0) || !(height > 0)) {
        throw new TypeError('A component definition needs positive visual dimensions.');
    }
    const normalized = {
        attrs: {},
        currentDraw_mA: 0,
        pinMeta: {},
        connectorType: 'male',
        ...componentDef,
        id: String(componentDef.id),
        size: { width, height },
    };
    componentLibrary[normalized.id] = normalized;
    if (notify && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('elera-component-library-change', {
            detail: { component: normalized },
        }));
    }
    return normalized;
}

function _normalizeVisualOverride(componentId, raw) {
    const nativePins = Object.fromEntries(Object.entries(raw?.nativePins || {})
        .map(([pinId, point]) => [String(pinId), { x: Number(point?.x), y: Number(point?.y) }])
        .filter(([pinId, point]) => pinId && Number.isFinite(point.x) && Number.isFinite(point.y)));
    return Object.keys(nativePins).length ? { componentId: String(componentId), nativePins } : null;
}

function _readVisualOverrides() {
    if (typeof localStorage === 'undefined') return {};
    try {
        const parsed = JSON.parse(localStorage.getItem(COMPONENT_VISUAL_OVERRIDES_KEY) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
        console.warn('[Elera] Failed to load component visual overrides:', error);
        return {};
    }
}

function _applyVisualOverride(componentId, override, { notify = true } = {}) {
    const current = componentLibrary[componentId];
    const normalized = _normalizeVisualOverride(componentId, override);
    if (!current || !normalized) return null;
    if (!baseVisualAdapters.has(componentId)) baseVisualAdapters.set(componentId, current.visualAdapter || null);
    componentLibrary[componentId] = {
        ...current,
        visualAdapter: {
            ...(baseVisualAdapters.get(componentId) || {}),
            nativePins: normalized.nativePins,
        },
        visualOverride: normalized,
    };
    if (notify && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('elera-component-library-change', {
            detail: { component: componentLibrary[componentId], visualOverride: normalized },
        }));
    }
    return normalized;
}

export function getComponentVisualOverride(componentId) {
    const override = componentLibrary[componentId]?.visualOverride;
    return override ? structuredClone(override) : null;
}

export function registerComponentVisualOverride(componentId, override, { persist = true } = {}) {
    const normalized = _applyVisualOverride(componentId, override, { notify: false });
    if (!normalized) return null;
    if (persist && typeof localStorage !== 'undefined') {
        const stored = _readVisualOverrides();
        stored[componentId] = normalized;
        localStorage.setItem(COMPONENT_VISUAL_OVERRIDES_KEY, JSON.stringify(stored));
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('elera-component-library-change', {
            detail: { component: componentLibrary[componentId], visualOverride: normalized },
        }));
    }
    return normalized;
}

export function resetComponentVisualOverride(componentId, { persist = true } = {}) {
    const current = componentLibrary[componentId];
    if (!current || !baseVisualAdapters.has(componentId)) return false;
    const baseVisualAdapter = baseVisualAdapters.get(componentId);
    const restored = { ...current };
    delete restored.visualOverride;
    if (baseVisualAdapter) restored.visualAdapter = baseVisualAdapter;
    else delete restored.visualAdapter;
    componentLibrary[componentId] = restored;
    if (persist && typeof localStorage !== 'undefined') {
        const stored = _readVisualOverrides();
        delete stored[componentId];
        localStorage.setItem(COMPONENT_VISUAL_OVERRIDES_KEY, JSON.stringify(stored));
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('elera-component-library-change', {
            detail: { component: restored, visualOverride: null },
        }));
    }
    return true;
}

for (const customComponent of getStoredCustomComponents()) {
    componentLibrary[customComponent.id] = customComponent;
}

for (const [componentId, override] of Object.entries(_readVisualOverrides())) {
    _applyVisualOverride(componentId, override, { notify: false });
}

export function getComponentDef(componentId) {
    return componentLibrary[componentId] || null;
}
