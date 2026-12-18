# Arduino code, simulation and the compile server

Elera can run Arduino code on the circuit on the canvas. The **Code** button opens an editor under the canvas; **Run** builds the sketch and executes it on a simulated ATmega328P, which lights LEDs, turns servos, sounds buzzers and reads buttons and knobs.

## How the pieces fit

| Piece | Where | Runs |
|---|---|---|
| Code panel (editor, Run/Stop, problems, Serial Monitor, inputs) | `src/components/code-panel.js` | Browser |
| CPU simulation ([avr8js](https://github.com/wokwi/avr8js)) | `src/simulation/avr-runner.js` | Browser |
| Circuit behaviour (which part reacts to which pin) | `src/simulation/circuit-io.js`, `simulation` metadata in `src/component-library.js` | Browser |
| Compile client and beginner error messages | `src/simulation/compile.js` | Browser |
| Prebuilt programs for the lesson starter sketches | `src/simulation/prebuilt-sketches.json` (generated) | Browser |
| Compile server (sketch text in, `.hex` out) | `server/compile-server/` | Its own host |

The site itself stays static. The only thing that needs a server is turning *edited* code into a `.hex` file, because that requires the real Arduino compiler (avr-gcc), which cannot run in a browser tab at a reasonable size.

**Unchanged lesson code never touches the server.** Every lesson's starter sketch is compiled ahead of time into `prebuilt-sketches.json`, so Run works instantly, offline and with no server configured. A test fails if a lesson's code changes without regenerating that file.

## What is simulated

Arduino Uno, Nano and Mega (ATmega328P and ATmega2560 on avr8js; `src/simulation/chips.js`) and the Arduino Nano RP2040 Connect (rp2040js; `src/simulation/rp2040-runner.js`, built with the arduino-pico core, so its pins are D2 ... D13 in code) and the Franzininho (ATtiny85 on avr8js, built with ATTinyCore 1.5.2 at 16 MHz; pins 0 ... 5 in code, `A0` ... `A3` for `analogRead`, Serial in software on PB0). ESP32 boards are not simulated yet. LED, RGB LED, resistor, push button, slide switch, potentiometer, slide potentiometer, buzzer (with sound), servo, photoresistor module, NTC module and the Serial Monitor. PWM (`analogWrite`), `tone()`, `analogRead`, `INPUT_PULLUP` and the Servo library work because the real compiled program runs.

Voltages and LED currents come from a small DC solver (`src/simulation/dc-solver.js`, nodal analysis with LEDs as diodes), so resistor values change brightness, dividers read correctly on analog pins and too many LEDs in series stay dark. Capacitors charge and discharge one time step per frame. Limits: Arduino pins are ideal sources with no current limit, and buzzers and servos draw no current. A PWM pin that reaches a capacitor is held at its average voltage, so an RC filter settles at the duty cycle.

I2C parts on A4 (SDA) and A5 (SCL) receive the bytes the program sends (`src/simulation/i2c-devices.js`): the 16x2 and 20x4 LCD, the SSD1306 OLED, the DS1307 clock (answers with the computer's time) and the MPU6050 (tilt slider). SPI parts on pins 11, 12 and 13 work the same way (`src/simulation/spi-devices.js`): the ILI9341 colour screen and a MicroSD card (an empty FAT16 card the SD library can write to and read back; its files are kept in the browser's storage, one card shared by all projects). NeoPixels, rings and matrices decode the WS2812 signal on their data pin and can be chained. The 7-segment display (common cathode) and LED bar graph are LEDs in the DC solver; the keypad has a 4x4 grid of keys in the code panel.

The compile server installs Servo, SD, LiquidCrystal I2C, Adafruit SSD1306, Adafruit ILI9341, Adafruit NeoPixel, RTClib, Adafruit MPU6050, DHT sensor library, IRremote, HX711 and Stepper; `Wire.h` and `SPI.h` are built in.

Parts that work by timing on plain pins live in `src/simulation/pin-devices.js`: the DHT22 answers with the temperature and humidity on its sliders, the IR receiver gets a NEC frame for each key of the remote in the code panel, the HX711 clocks out the weight on its slider, and stepper motors turn 1.8 degrees for each change of their four coil pins (wired straight to the Arduino), or 1.8 degrees for each STEP pulse when they are on the outputs of an A4988 driver (full steps only; ENABLE, SLEEP and RESET are not checked). The relay pulls in above 3.5 V across its coil and moves both poles; the rotary encoder steps its two signals one click at a time. Still without `simulation` metadata: the 8-way DIP switch, the rotary dialer, the bare chips, and the ESP32 and Franzininho boards.

To make a new part react, add a `simulation` entry to its definition in `src/component-library.js` using one of the existing kinds (`led`, `rgb-led`, `button`, `switch`, `signal`, `dial`, `buzzer`, `servo`, `resistor`, `light-resistor`, `capacitor`, `diode`, `transistor`, `motor`, `distance`, `led-array`, `keypad`, `pixels`, `i2c`, `spi`, `pin-device`, `relay`, `encoder`). The beginner text and the simulation entries of the compact parts live in `src/part-guide.js`.

## The compile server

`server/compile-server/server.mjs` is one Node file with no dependencies. It shells out to `arduino-cli`.

- `POST /compile` with `{"sketch": "...", "board": "uno"}` (`board` is `uno`, the default, `mega`, `nano_rp2040` or `franzininho`; an RP2040 program comes back as Intel HEX of its flash at 0x10000000) returns `{"hex": "..."}`, or `{"errors": "..."}` with the compiler output when the code has mistakes.
- `GET /health` returns `{"ok": true}`. The code panel calls it when it opens so a sleeping server starts waking up before the student presses Run.
- Limits: 64 KB per sketch, one compile at a time, 20 requests a minute per address, 60 s per compile, the last 200 results cached in memory.
- `ALLOWED_ORIGINS`: comma-separated sites allowed to call it (for example `https://circuitsense.example.workers.dev`). Default `*`.

It only compiles; it never runs student code. The container holds no secrets. A sketch can `#include` files that exist inside the container, so keep it that way: do not add credentials or mount volumes.

### Hosting choice: Azure Container Apps

Cloudflare (where the site lives) cannot run `arduino-cli`, so the compiler needs a container host. It runs on **Azure Container Apps** (consumption plan) from an Azure for Students subscription. The app scales to zero when nobody compiles, and each month the first 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests are free, which is about 50 hours of compiling at 1 vCPU; a demo and a small user study stay inside that, and anything above it comes out of the student credit. The trade-off of scaling to zero is a cold start of up to a minute or so on the first request; starter code is unaffected (it is prebuilt), and the health ping when the Code panel opens starts the wake-up early.

How the pieces connect:

- `.github/workflows/compile-server.yml` builds the image and compiles real sketches through it on every pull request. On `main` it also publishes the tested image as `ghcr.io/ainmimdal/elera-compile:latest` (and a tag with the commit's short hash).
- Azure pulls that public image; no Azure container registry is needed.
- `server/compile-server/azure-deploy.sh` creates everything in Azure (resource group `elera-rg`, environment `elera-env`, app `elera-compile`: 1 vCPU, 2 GiB, 0 to 1 replicas, port 8787, `ALLOWED_ORIGINS` set), or updates the app to the newest image when it exists already. The environment has no Log Analytics workspace, so logs cost nothing.

Deploy (once):

1. **Make the image public.** After the workflow has run on `main`, open GitHub > your profile > **Packages** > `elera-compile` > **Package settings**, and under **Danger Zone** change the visibility to **Public**. Azure can only pull it without a password when it is public. It holds no secrets.
2. **Open Cloud Shell.** Sign in at [portal.azure.com](https://portal.azure.com) with the student account and click the `>_` icon in the top bar. Choose **Bash**. If it asks about storage, pick **No storage account required** and the Azure for Students subscription.
3. **Run the script** with the site's address (no slash at the end; add `,http://localhost:5173` to also allow local development):

   ```bash
   curl -fsSL https://raw.githubusercontent.com/Ainmimdal/circuitsense/main/server/compile-server/azure-deploy.sh | bash -s -- https://circuitsense.example.workers.dev
   ```

   It takes about five minutes and ends by printing the app's address, like `https://elera-compile.<random>.southeastasia.azurecontainerapps.io`. If it stops with `RequestDisallowedByPolicy`, the student subscription does not allow that region: run it again with a region as the second argument, for example `... | bash -s -- https://... eastasia` (others to try: `centralindia`, `japaneast`, `koreacentral`). If it stops halfway for another reason, delete the resource group (`az group delete -n elera-rg --yes`) and run it again.
4. **Check it.** Open the address followed by `/health`. The first visit can take a minute; then it shows `{"ok":true}`.
5. **Point the site at it.** Add `VITE_COMPILE_URL=<the address>` to `.env.production`, commit and push. Cloudflare rebuilds the site with it. Do not set it in the Cloudflare dashboard; `.env.production` is the one place.

After the server changes (a merged pull request that touches `server/compile-server/`), wait for the workflow on `main` to finish, then run the same command in Cloud Shell again: it moves the app to the new image.

To watch the spending, open **Cost Management** in the portal, or the Azure for Students page, which shows the credit left. To stop all charges, delete the resource group `elera-rg`.

### Run it locally

```bash
docker build -t elera-compile server/compile-server
docker run --rm -p 8787:8787 elera-compile
VITE_COMPILE_URL=http://localhost:8787 npm run dev
```

Without Docker, install [arduino-cli](https://arduino.github.io/arduino-cli/), run `arduino-cli core install arduino:avr`, `arduino-cli lib install Servo "LiquidCrystal I2C" "Adafruit SSD1306" RTClib "Adafruit MPU6050" "Adafruit NeoPixel" "Adafruit ILI9341" SD "DHT sensor library" IRremote "HX711 Arduino Library" Stepper`, then `node server/compile-server/server.mjs`.

### After editing a lesson's code

```bash
node scripts/compile-lesson-sketches.mjs http://localhost:8787
```

This rewrites `src/simulation/prebuilt-sketches.json`. `test/simulation.test.js` then runs every lesson's program on its finished circuit and checks that the parts behave as the lesson says.

## Compile errors for beginners

`explainCompileErrors()` in `src/simulation/compile.js` rewrites the compiler's output: one message per line of code (the first error on a line is the useful one), a plain explanation, the line number as a button that jumps to it, and the compiler's own wording underneath for the curious. Add a rule to the `EXPLANATIONS` table when a common mistake falls through to the generic message.
