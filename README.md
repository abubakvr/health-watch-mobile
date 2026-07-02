# Health Assistant Mobile

Cross-platform Expo dev-client app for scanning, connecting, and receiving sensor data from the [Health-Assistant](../health-assistant) ESP32-C3 BLE firmware.

## Stack

Matches the knarda project toolchain:

- Expo SDK 54 (`~54.0.32`)
- React Native `0.81.5`
- New Architecture + Hermes enabled
- Android: compileSdk/targetSdk 36, minSdk 24, Gradle 8.14.3, AGP 8.11.0
- iOS deployment target 15.1

**Expo Go is not supported.** BLE requires a development build with `expo-dev-client`.

## BLE Protocol

| Item | Value |
|------|-------|
| Device name | `Health-Assistant` |
| Service UUID | `0000FE10-0000-1000-8000-00805F9B34FB` |
| Sensor characteristic | `0000FE11-0000-1000-8000-00805F9B34FB` (read + notify) |
| Transcript characteristic | `0000FE12-0000-1000-8000-00805F9B34FB` (write) |
| Audio characteristic | `0000FE13-0000-1000-8000-00805F9B34FB` (notify) |
| Record control characteristic | `0000FE14-0000-1000-8000-00805F9B34FB` (write) |
| Sensor payload | 39 bytes, little-endian, ~1 Hz notifications |
| Transcript payload | UTF-8 text, up to 240 bytes per write |
| Audio payload | `[seq:u16][flags:u8][len:u8][pcm:int16 LE]` chunks after STOP |

### Record control (`0xFE14`)

- `0x01` — start recording from INMP441 (max 3 seconds on board)
- `0x02` — stop recording and flush PCM over `0xFE13`

## BLE security (pairing PIN)

Connections require **BLE pairing** with a shared 6-digit PIN before any sensor, audio, or transcript data is accessible. The phone shows the **system Bluetooth pairing dialog** — enter the PIN when prompted (not an in-app form).

| Item | Value |
|------|-------|
| Default pairing PIN | `123456` (change before real use) |
| Firmware define | `BLE_PAIRING_PIN` in [`health-assistant/main/pin_config.h`](../health-assistant/main/pin_config.h) |
| App constant | `BLE_PAIRING_PIN` in [`services/ble/constants.ts`](services/ble/constants.ts) |

**Both values must match.** After changing the PIN, reflash the ESP32 and rebuild the app.

### What pairing protects

- Random nearby users cannot subscribe to sensors or trigger board recording without the PIN.
- The BLE link is encrypted after successful pairing; bonded phones reconnect with stored keys.

### What pairing does not protect

- Anyone who knows the PIN can pair (by design — shared family access).
- Physical access to firmware source or a guessed default PIN.

### First connect / after firmware update

1. Flash updated firmware to the board.
2. **Forget** “Health-Assistant” in phone **Settings → Bluetooth** (clears old unencrypted GATT cache and bonds).
3. Open the app, scan, and connect.
4. When Android or iOS shows the pairing prompt, enter the PIN (default `123456`).
5. Accept the pairing request on Android if asked separately from the PIN dialog.

If connect fails with a pairing error, forget the device in Settings and try again.

## Board microphone speech-to-text

Audio is captured by the **INMP441 on the ESP32**, buffered on the board (up to 3 seconds), then sent to the phone over BLE when you tap **Stop**. The phone builds a 16 kHz WAV and transcribes it with `expo-speech-recognition` file mode (internet may be used by the OS speech engine).

**No phone microphone is used** for this flow.

After transcription, tap **Send to board** to write the text to `0xFE12` (logged on the ESP32 serial monitor).

**Firmware:** flash updated Health-Assistant firmware with `0xFE13` and `0xFE14` before connecting.

**GATT cache:** after reflashing, forget the device in Bluetooth settings and reconnect.

## Setup

```bash
cd /Users/sadeeqdev/Documents/Hardware/health-assistant-mobile
npm install
npx expo prebuild
```

## Run on a physical device

BLE scanning and connections require real hardware (not simulators).

### Android

```bash
npx expo run:android
npx expo start --dev-client
```

### iOS

```bash
npx expo run:ios
npx expo start --dev-client
```

Grant Bluetooth (and location on Android 11 and below) when prompted. Grant speech recognition when transcribing board audio.

## Usage

1. Flash updated firmware to the Health-Assistant board (`pio run -t upload` in `health-assistant/`).
2. Forget “Health-Assistant” in phone Bluetooth settings if you previously connected (required after security firmware updates).
3. Open the app and tap **Scan for Device**.
4. Select **Health-Assistant** from the list — enter PIN **123456** when the OS pairing dialog appears (unless you changed `BLE_PAIRING_PIN`).
5. Tap **Record**, speak into the board INMP441 mic (within ~3 seconds), tap **Stop**.
6. Wait for **Receiving audio** then **Transcribing** — transcript appears on screen.
7. Optionally tap **Send to board** to push text to the ESP32 over `0xFE12`.
8. View live IMU, PPG, and microphone RMS on the sensor dashboard.
9. Tap **Disconnect** when finished.

## Manual test plan

1. Reflash ESP32 firmware and rebuild the app (`npx expo prebuild` + `run:android` or `run:ios`).
2. Forget Health-Assistant in phone Bluetooth settings, then reconnect in the app.
3. Confirm OS pairing dialog appears; enter PIN `123456` (or your custom PIN).
4. Connect BLE — confirm no warning about `0xFE13/0xFE14` unavailable.
5. Record 2–3 seconds of speech near the board mic — verify transcript appears.
6. Tap **Send to board** — verify serial monitor shows `Transcript: ...`.
7. Confirm sensor dashboard (`0xFE11`) still works unchanged.
8. Try a very short recording (&lt;1 s) — app should show “Recording too short”.
9. Reboot ESP32 — bonded phone should reconnect without re-entering PIN.
10. Second phone with wrong PIN — pairing should fail; no sensor data.

## EAS development build (optional)

```bash
npm run build:dev:android
# or
npm run build:dev:ios
```

Install the resulting APK/IPA on your device, then run `npx expo start --dev-client`.
