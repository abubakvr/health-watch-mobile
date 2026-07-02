import { PermissionsAndroid, Platform } from 'react-native';
import {
  BleManager,
  Characteristic,
  Device,
  State,
  Subscription,
} from '@sfourdrinier/react-native-ble-plx';
import { ScannedDevice, SensorReading } from '@/types/sensor';
import {
  BLE_AUDIO_CHARACTERISTIC_UUID,
  BLE_AUDIO_RECEIVE_TIMEOUT_MS,
  BLE_DEVICE_NAME,
  BLE_HEALTH_SERVICE_UUID,
  BLE_MIN_MTU_FOR_PACKET,
  BLE_PAIRING_PIN,
  BLE_RECORD_CMD_START,
  BLE_RECORD_CMD_STOP,
  BLE_RECORD_CONTROL_CHARACTERISTIC_UUID,
  BLE_REQUEST_MTU,
  BLE_SENSOR_CHARACTERISTIC_UUID,
  BLE_TRANSCRIPT_CHARACTERISTIC_UUID,
  BLE_TRANSCRIPT_MAX_BYTES,
  SCAN_TIMEOUT_MS,
  SENSOR_PACKET_SIZE,
} from './constants';
import { splitUtf8Bytes, utf8ToBase64 } from './encodeBlePayload';
import { bleUuidsMatch } from './bleUuid';
import { parseAudioChunk } from './parseAudioChunk';
import { decodeBlePayload, parseSensorPacket } from './parseSensorPacket';

export type BleConnectCapabilities = {
  transcriptSupported: boolean;
  audioSupported: boolean;
};

type BluetoothState = keyof typeof State;
type ScanListener = (devices: ScannedDevice[]) => void;
type ReadingListener = (reading: SensorReading) => void;
type ErrorListener = (message: string) => void;
type StateListener = (state: BluetoothState) => void;

function formatPairingPin(pin: number): string {
  return String(pin).padStart(6, '0');
}

function isPairingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /InsufficientEncryption|InsufficientAuthentication|Auth/i.test(message);
}

function pairingRequiredMessage(): string {
  return `Pairing required. When Bluetooth asks for a PIN, enter ${formatPairingPin(BLE_PAIRING_PIN)}. Forget the device in Settings and try again if stuck.`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HealthAssistantBle {
  private manager = new BleManager();
  private connectedDevice: Device | null = null;
  private transcriptCharacteristic: Characteristic | null = null;
  private audioCharacteristic: Characteristic | null = null;
  private recordControlCharacteristic: Characteristic | null = null;
  private monitorSubscription: Subscription | null = null;
  private audioMonitorSubscription: Subscription | null = null;
  private scanTimeout: ReturnType<typeof setTimeout> | null = null;
  private discovered = new Map<string, ScannedDevice>();
  private bluetoothState: BluetoothState = State.Unknown;
  private packetBuffer: number[] = [];
  private audioPcmChunks: number[] = [];
  private audioReceiveResolver: ((received: boolean) => void) | null = null;
  private audioReceiveTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastAudioSeq = -1;
  private awaitingAudioFlush = false;
  private transcriptSupported = false;
  private audioSupported = false;
  private errorListener: ErrorListener | null = null;

  isTranscriptSupported(): boolean {
    return this.transcriptSupported;
  }

  isAudioSupported(): boolean {
    return this.audioSupported;
  }

  async initialize(onStateChange?: StateListener): Promise<BluetoothState> {
    this.bluetoothState = await this.manager.state();
    onStateChange?.(this.bluetoothState);

    this.manager.onStateChange((state) => {
      this.bluetoothState = state;
      onStateChange?.(state);
    }, true);

    return this.bluetoothState;
  }

  getBluetoothState(): BluetoothState {
    return this.bluetoothState;
  }

  async requestPermissions(): Promise<boolean> {
    if (Platform.OS !== 'android') {
      return true;
    }

    const apiLevel = Platform.Version;

    if (typeof apiLevel === 'number' && apiLevel >= 31) {
      const results = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ]);

      return (
        results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] ===
          PermissionsAndroid.RESULTS.GRANTED &&
        results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] ===
          PermissionsAndroid.RESULTS.GRANTED
      );
    }

    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  }

  async startScan(onDevices: ScanListener): Promise<void> {
    if (this.bluetoothState !== State.PoweredOn) {
      throw new Error('Bluetooth is not powered on');
    }

    const granted = await this.requestPermissions();
    if (!granted) {
      throw new Error('Bluetooth permissions were denied');
    }

    this.discovered.clear();
    onDevices([]);

    await this.manager.startDeviceScan(
      [BLE_HEALTH_SERVICE_UUID],
      { allowDuplicates: false },
      (error, device) => {
        if (error) {
          return;
        }

        if (!device) {
          return;
        }

        const entry: ScannedDevice = {
          id: device.id,
          name: device.name ?? device.localName ?? BLE_DEVICE_NAME,
          rssi: device.rssi,
        };

        this.discovered.set(device.id, entry);
        onDevices(Array.from(this.discovered.values()));
      },
    );

    if (this.scanTimeout) {
      clearTimeout(this.scanTimeout);
    }

    this.scanTimeout = setTimeout(() => {
      void this.stopScan();
    }, SCAN_TIMEOUT_MS);
  }

  async stopScan(): Promise<void> {
    if (this.scanTimeout) {
      clearTimeout(this.scanTimeout);
      this.scanTimeout = null;
    }

    try {
      await this.manager.stopDeviceScan();
    } catch {
      // Scan may already be stopped.
    }
  }

  async connect(
    deviceId: string,
    onReading: ReadingListener,
    onError: ErrorListener,
  ): Promise<BleConnectCapabilities> {
    await this.stopScan();
    this.monitorSubscription?.remove();
    this.monitorSubscription = null;
    this.audioMonitorSubscription?.remove();
    this.audioMonitorSubscription = null;
    this.transcriptSupported = false;
    this.audioSupported = false;
    this.transcriptCharacteristic = null;
    this.audioCharacteristic = null;
    this.recordControlCharacteristic = null;
    this.resetAudioCaptureState();

    if (this.connectedDevice) {
      try {
        await this.connectedDevice.cancelConnection();
      } catch {
        // Ignore stale disconnect errors.
      }
      this.connectedDevice = null;
    }

    const device = await this.manager.connectToDevice(deviceId, {
      autoConnect: false,
      requestMTU: BLE_REQUEST_MTU,
      ...(Platform.OS === 'android' ? { refreshGatt: 'OnConnected' as const } : {}),
    });

    await device.discoverAllServicesAndCharacteristics();

    try {
      const mtuDevice = await device.requestMTU(BLE_REQUEST_MTU);
      if (mtuDevice.mtu < BLE_MIN_MTU_FOR_PACKET) {
        console.warn(
          `BLE MTU ${mtuDevice.mtu} is below ${BLE_MIN_MTU_FOR_PACKET}; sensor packets may be truncated`,
        );
      }
    } catch (mtuError) {
      console.warn('BLE MTU negotiation failed:', mtuError);
    }

    this.connectedDevice = device;
    this.packetBuffer = [];
    this.errorListener = onError;

    let healthService = await this.findHealthService(device);
    if (!healthService) {
      throw new Error('Health service 0xFE10 not found on device');
    }

    let characteristics = await healthService.characteristics();
    let sensorCharacteristic = characteristics.find((characteristic) =>
      bleUuidsMatch(characteristic.uuid, BLE_SENSOR_CHARACTERISTIC_UUID),
    );

    if (!sensorCharacteristic) {
      throw new Error('Sensor characteristic 0xFE11 not found on device');
    }

    let transcriptCharacteristic = characteristics.find((characteristic) =>
      bleUuidsMatch(characteristic.uuid, BLE_TRANSCRIPT_CHARACTERISTIC_UUID),
    );

    if (!transcriptCharacteristic) {
      await device.discoverAllServicesAndCharacteristics();
      healthService = await this.findHealthService(device);
      if (healthService) {
        characteristics = await healthService.characteristics();
        transcriptCharacteristic = characteristics.find((characteristic) =>
          bleUuidsMatch(characteristic.uuid, BLE_TRANSCRIPT_CHARACTERISTIC_UUID),
        );
      }
    }

    if (transcriptCharacteristic) {
      this.transcriptCharacteristic = transcriptCharacteristic;
      this.transcriptSupported = true;
    } else {
      const discovered = characteristics.map((characteristic) => characteristic.uuid);
      console.warn(
        'Transcript characteristic 0xFE12 not found. Discovered:',
        discovered.join(', '),
      );
    }

    const audioCharacteristic = characteristics.find((characteristic) =>
      bleUuidsMatch(characteristic.uuid, BLE_AUDIO_CHARACTERISTIC_UUID),
    );
    const recordControlCharacteristic = characteristics.find((characteristic) =>
      bleUuidsMatch(characteristic.uuid, BLE_RECORD_CONTROL_CHARACTERISTIC_UUID),
    );

    if (!audioCharacteristic || !recordControlCharacteristic) {
      await device.discoverAllServicesAndCharacteristics();
      healthService = await this.findHealthService(device);
      if (healthService) {
        characteristics = await healthService.characteristics();
      }
    }

    await this.refreshAudioCharacteristics(device, characteristics);

    await this.enableSensorStream(device, sensorCharacteristic, onReading, onError);

    return {
      transcriptSupported: this.transcriptSupported,
      audioSupported: this.audioSupported,
    };
  }

  private async enableSensorStream(
    device: Device,
    sensorCharacteristic: Characteristic,
    onReading: ReadingListener,
    onError: ErrorListener,
    attempt = 0,
  ): Promise<void> {
    try {
      try {
        const initial = await sensorCharacteristic.read();
        this.handleSensorPayload(initial.value ?? null, onReading, onError);
      } catch (readError) {
        if (isPairingError(readError)) {
          throw readError;
        }
        // Read is optional; notifications are the primary stream.
      }

      await this.subscribeToNotifications(sensorCharacteristic, onReading, onError);
    } catch (setupError) {
      if (isPairingError(setupError) && attempt < 1) {
        await sleep(2000);
        await device.discoverAllServicesAndCharacteristics();
        const healthService = await this.findHealthService(device);
        if (!healthService) {
          throw new Error(pairingRequiredMessage());
        }
        const characteristics = await healthService.characteristics();
        const refreshedSensor = characteristics.find((characteristic) =>
          bleUuidsMatch(characteristic.uuid, BLE_SENSOR_CHARACTERISTIC_UUID),
        );
        if (!refreshedSensor) {
          throw new Error('Sensor characteristic 0xFE11 not found on device');
        }
        await this.enableSensorStream(
          device,
          refreshedSensor,
          onReading,
          onError,
          attempt + 1,
        );
        return;
      }

      if (isPairingError(setupError)) {
        throw new Error(pairingRequiredMessage());
      }

      throw setupError;
    }
  }

  private refreshAudioCharacteristics(
    device: Device,
    characteristics?: Characteristic[],
  ): Promise<boolean> {
    return (async () => {
      const healthService = await this.findHealthService(device);
      if (!healthService) {
        this.audioSupported = false;
        this.audioCharacteristic = null;
        this.recordControlCharacteristic = null;
        return false;
      }

      const chars =
        characteristics ?? (await healthService.characteristics());
      const audioCharacteristic = chars.find((characteristic) =>
        bleUuidsMatch(characteristic.uuid, BLE_AUDIO_CHARACTERISTIC_UUID),
      );
      const recordControlCharacteristic = chars.find((characteristic) =>
        bleUuidsMatch(characteristic.uuid, BLE_RECORD_CONTROL_CHARACTERISTIC_UUID),
      );

      if (audioCharacteristic && recordControlCharacteristic) {
        this.audioCharacteristic = audioCharacteristic;
        this.recordControlCharacteristic = recordControlCharacteristic;
        this.audioSupported = true;
        return true;
      }

      this.audioCharacteristic = null;
      this.recordControlCharacteristic = null;
      this.audioSupported = false;
      console.warn(
        'Audio characteristics 0xFE13/0xFE14 not found. Discovered:',
        chars.map((characteristic) => characteristic.uuid).join(', '),
      );
      return false;
    })();
  }

  private async writeRecordCommand(command: number): Promise<void> {
    if (!this.connectedDevice) {
      throw new Error('Not connected to a device');
    }

    await this.connectedDevice.writeCharacteristicWithResponseForService(
      BLE_HEALTH_SERVICE_UUID,
      BLE_RECORD_CONTROL_CHARACTERISTIC_UUID,
      utf8ToBase64(String.fromCharCode(command)),
    );
  }

  private resetAudioCaptureState(): void {
    this.audioPcmChunks = [];
    this.lastAudioSeq = -1;
    this.awaitingAudioFlush = false;
    if (this.audioReceiveTimeout) {
      clearTimeout(this.audioReceiveTimeout);
      this.audioReceiveTimeout = null;
    }
    this.audioReceiveResolver = null;
  }

  private resolveAudioReceive(received: boolean): void {
    if (this.audioReceiveTimeout) {
      clearTimeout(this.audioReceiveTimeout);
      this.audioReceiveTimeout = null;
    }
    const resolver = this.audioReceiveResolver;
    this.audioReceiveResolver = null;
    resolver?.(received);
  }

  private handleAudioPayload(value: string | null): void {
    if (!this.awaitingAudioFlush) {
      return;
    }

    const bytes = decodeBlePayload(value);
    if (!bytes || bytes.length === 0) {
      return;
    }

    const chunk = parseAudioChunk(bytes);
    if (this.lastAudioSeq >= 0 && chunk.seq !== this.lastAudioSeq + 1) {
      console.warn(
        `Audio sequence gap: expected ${this.lastAudioSeq + 1}, got ${chunk.seq}`,
      );
    }
    this.lastAudioSeq = chunk.seq;
    this.audioPcmChunks.push(...chunk.pcm);

    if (chunk.isLast) {
      this.awaitingAudioFlush = false;
      this.resolveAudioReceive(true);
    }
  }

  private async subscribeToAudioNotifications(
    onError: ErrorListener,
  ): Promise<void> {
    if (!this.connectedDevice || !this.audioCharacteristic) {
      return;
    }

    this.audioMonitorSubscription?.remove();
    this.audioMonitorSubscription = this.manager.monitorCharacteristicForDevice(
      this.connectedDevice.id,
      BLE_HEALTH_SERVICE_UUID,
      BLE_AUDIO_CHARACTERISTIC_UUID,
      (error, updatedCharacteristic) => {
        if (error) {
          onError(error.message);
          return;
        }

        try {
          this.handleAudioPayload(updatedCharacteristic?.value ?? null);
        } catch (parseError) {
          const message =
            parseError instanceof Error
              ? parseError.message
              : 'Failed to parse audio chunk';
          onError(message);
        }
      },
    );
  }

  async startBoardRecording(): Promise<void> {
    if (!this.connectedDevice) {
      throw new Error('Connect to Health-Assistant over Bluetooth first.');
    }

    const audioReady = await this.refreshAudioCharacteristics(this.connectedDevice);
    if (!audioReady) {
      throw new Error(
        'Board audio (0xFE13/0xFE14) not found. Reflash ESP32 firmware, forget the device in Bluetooth settings, then reconnect.',
      );
    }

    if (this.errorListener) {
      await this.subscribeToAudioNotifications(this.errorListener);
    }

    this.resetAudioCaptureState();
    await this.writeRecordCommand(BLE_RECORD_CMD_START);
  }

  async stopBoardRecording(): Promise<void> {
    if (!this.connectedDevice || !this.audioSupported) {
      throw new Error('Board audio recording is not available.');
    }

    const receivePromise = new Promise<boolean>((resolve) => {
      this.audioReceiveResolver = resolve;
      this.audioReceiveTimeout = setTimeout(() => {
        this.awaitingAudioFlush = false;
        this.resolveAudioReceive(false);
      }, BLE_AUDIO_RECEIVE_TIMEOUT_MS);
    });

    this.awaitingAudioFlush = true;
    await this.writeRecordCommand(BLE_RECORD_CMD_STOP);

    const received = await receivePromise;
    if (!received) {
      throw new Error('Timed out waiting for audio from the board.');
    }
  }

  getRecordedPcm(): Uint8Array {
    return Uint8Array.from(this.audioPcmChunks);
  }

  private async findHealthService(device: Device) {
    const services = await device.services();
    return services.find((service) =>
      bleUuidsMatch(service.uuid, BLE_HEALTH_SERVICE_UUID),
    );
  }

  private handleSensorPayload(
    value: string | null,
    onReading: ReadingListener,
    onError: ErrorListener,
  ): void {
    try {
      const bytes = decodeBlePayload(value);
      if (!bytes || bytes.length === 0) {
        return;
      }

      if (bytes.length === SENSOR_PACKET_SIZE) {
        this.packetBuffer = [];
        onReading(parseSensorPacket(bytes));
        return;
      }

      if (bytes.length > SENSOR_PACKET_SIZE) {
        onReading(parseSensorPacket(bytes.slice(0, SENSOR_PACKET_SIZE)));
        const remainder = bytes.slice(SENSOR_PACKET_SIZE);
        if (remainder.length > 0) {
          this.packetBuffer.push(...remainder);
        }
        return;
      }

      // Reassemble when notifications arrive in multiple ATT chunks.
      this.packetBuffer.push(...bytes);
      if (this.packetBuffer.length >= SENSOR_PACKET_SIZE) {
        const packet = Uint8Array.from(
          this.packetBuffer.slice(0, SENSOR_PACKET_SIZE),
        );
        this.packetBuffer = this.packetBuffer.slice(SENSOR_PACKET_SIZE);
        onReading(parseSensorPacket(packet));
      }
    } catch (parseError) {
      const message =
        parseError instanceof Error
          ? parseError.message
          : 'Failed to parse sensor packet';
      onError(message);
    }
  }

  private async subscribeToNotifications(
    characteristic: Characteristic,
    onReading: ReadingListener,
    onError: ErrorListener,
  ): Promise<void> {
    if (!this.connectedDevice) {
      throw new Error('No connected device');
    }

    this.monitorSubscription = this.manager.monitorCharacteristicForDevice(
      this.connectedDevice.id,
      characteristic.serviceUUID,
      characteristic.uuid,
      (error, updatedCharacteristic) => {
        if (error) {
          onError(error.message);
          return;
        }

        try {
          this.handleSensorPayload(
            updatedCharacteristic?.value ?? null,
            onReading,
            onError,
          );
        } catch (parseError) {
          const message =
            parseError instanceof Error
              ? parseError.message
              : 'Failed to parse sensor packet';
          onError(message);
        }
      },
    );
  }

  async sendTranscript(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || !this.connectedDevice) {
      return;
    }

    if (!this.transcriptCharacteristic || !this.transcriptSupported) {
      throw new Error(
        'Transcript characteristic 0xFE12 not available. Reflash ESP32 firmware, then forget and reconnect the device.',
      );
    }

    const chunks = splitUtf8Bytes(trimmed, BLE_TRANSCRIPT_MAX_BYTES);

    for (let i = 0; i < chunks.length; i += 1) {
      await this.connectedDevice.writeCharacteristicWithResponseForService(
        BLE_HEALTH_SERVICE_UUID,
        BLE_TRANSCRIPT_CHARACTERISTIC_UUID,
        utf8ToBase64(chunks[i]),
      );

      if (i < chunks.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  }

  async disconnect(): Promise<void> {
    this.monitorSubscription?.remove();
    this.monitorSubscription = null;
    this.audioMonitorSubscription?.remove();
    this.audioMonitorSubscription = null;
    this.packetBuffer = [];
    this.transcriptCharacteristic = null;
    this.audioCharacteristic = null;
    this.recordControlCharacteristic = null;
    this.transcriptSupported = false;
    this.audioSupported = false;
    this.errorListener = null;
    this.resetAudioCaptureState();

    if (this.connectedDevice) {
      try {
        await this.connectedDevice.cancelConnection();
      } catch {
        // Ignore disconnect errors.
      }
      this.connectedDevice = null;
    }
  }

  destroy(): void {
    void this.stopScan();
    void this.disconnect();
    this.manager.destroy();
  }
}
