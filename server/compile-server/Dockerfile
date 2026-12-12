# Elera compile server: Node plus arduino-cli with the Uno, Mega, RP2040 and ATtiny85 toolchains baked in.
FROM node:22-slim

# python3: the arduino-pico core's build scripts need it.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl python3 \
    && rm -rf /var/lib/apt/lists/*

# Pinned so a rebuild always produces the same compiler.
ARG ARDUINO_CLI_VERSION=1.1.1
RUN curl -fsSL "https://downloads.arduino.cc/arduino-cli/arduino-cli_${ARDUINO_CLI_VERSION}_Linux_64bit.tar.gz" \
    | tar -xz -C /usr/local/bin arduino-cli

# Runs as the image's "node" user, which is user ID 1000: the ID Hugging Face Spaces runs containers as.
# arduino-cli keeps its cores, libraries and downloads under that user's home, set here so they do not
# depend on what HOME the host passes in. Compiles write to /tmp, which every host leaves writable.
USER node
ENV HOME=/home/node \
    ARDUINO_DIRECTORIES_DATA=/home/node/.arduino15 \
    ARDUINO_DIRECTORIES_DOWNLOADS=/home/node/.arduino15/staging \
    ARDUINO_DIRECTORIES_USER=/home/node/Arduino
# The Arduino Nano RP2040 Connect builds with the arduino-pico core (rp2040:rp2040),
# the Franzininho (ATtiny85) with ATTinyCore.
RUN arduino-cli config init \
    && arduino-cli config add board_manager.additional_urls https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json \
    && arduino-cli config add board_manager.additional_urls http://drazzy.com/package_drazzy.com_index.json \
    && arduino-cli core update-index \
    && arduino-cli core install arduino:avr@1.8.6 rp2040:rp2040@6.5.0 ATTinyCore:avr@1.5.2 \
    && arduino-cli lib install Servo "LiquidCrystal I2C" "Adafruit SSD1306" RTClib "Adafruit MPU6050" "Adafruit NeoPixel" "Adafruit ILI9341" SD "DHT sensor library" IRremote "HX711 Arduino Library" Stepper

WORKDIR /app
COPY --chown=node:node server.mjs .

# Hosts that set PORT (Render, Cloud Run) override this; a Hugging Face Space reads app_port from README.md.
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server.mjs"]
