import {
  BLE_SENSOR_FLAG_IMU,
  BLE_SENSOR_FLAG_MIC,
  BLE_SENSOR_FLAG_PPG,
  SensorReading,
} from '@/types/sensor';
import { SENSOR_PACKET_SIZE } from './constants';

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function decodeBlePayload(value: string | null): Uint8Array | null {
  if (!value) {
    return null;
  }

  return base64ToBytes(value);
}

export function parseSensorPacket(bytes: Uint8Array): SensorReading {
  if (bytes.length !== SENSOR_PACKET_SIZE) {
    throw new Error(`Expected ${SENSOR_PACKET_SIZE} bytes, got ${bytes.length}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = view.getUint8(0);

  return {
    timestamp: Date.now(),
    flags,
    imuValid: (flags & BLE_SENSOR_FLAG_IMU) !== 0,
    ppgValid: (flags & BLE_SENSOR_FLAG_PPG) !== 0,
    micValid: (flags & BLE_SENSOR_FLAG_MIC) !== 0,
    accel: {
      x: view.getFloat32(1, true),
      y: view.getFloat32(5, true),
      z: view.getFloat32(9, true),
    },
    gyro: {
      x: view.getFloat32(13, true),
      y: view.getFloat32(17, true),
      z: view.getFloat32(21, true),
    },
    ppg: {
      red: view.getUint32(25, true),
      ir: view.getUint32(29, true),
      finger: view.getUint8(33) === 1,
    },
    micRms: view.getFloat32(35, true),
  };
}
