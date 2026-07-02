import { parseSensorPacket } from '../services/ble/parseSensorPacket';
import { SENSOR_PACKET_SIZE } from '../services/ble/constants';
import {
  BLE_SENSOR_FLAG_IMU,
  BLE_SENSOR_FLAG_PPG,
  BLE_SENSOR_FLAG_MIC,
} from '../types/sensor';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

const buffer = new ArrayBuffer(SENSOR_PACKET_SIZE);
const view = new DataView(buffer);

const flags = BLE_SENSOR_FLAG_IMU | BLE_SENSOR_FLAG_PPG | BLE_SENSOR_FLAG_MIC;
view.setUint8(0, flags);
view.setFloat32(1, 1.1, true);
view.setFloat32(5, 2.2, true);
view.setFloat32(9, 3.3, true);
view.setFloat32(13, 4.4, true);
view.setFloat32(17, 5.5, true);
view.setFloat32(21, 6.6, true);
view.setUint32(25, 12345, true);
view.setUint32(29, 67890, true);
view.setUint8(33, 1);
view.setUint8(34, 0);
view.setFloat32(35, 7.7, true);

const reading = parseSensorPacket(new Uint8Array(buffer));

assert(reading.imuValid, 'IMU flag should be set');
assert(reading.ppgValid, 'PPG flag should be set');
assert(reading.micValid, 'MIC flag should be set');
assert(Math.abs(reading.accel.x - 1.1) < 0.001, 'accel.x mismatch');
assert(reading.ppg.red === 12345, 'ppg.red mismatch');
assert(reading.ppg.finger === true, 'finger should be true');
assert(Math.abs(reading.micRms - 7.7) < 0.001, 'micRms mismatch');

console.log('parseSensorPacket tests passed');

// Simulate two 20-byte + 19-byte BLE chunks (default MTU fragmentation).
const chunkA = new Uint8Array(20);
const chunkB = new Uint8Array(19);
for (let i = 0; i < 39; i += 1) {
  const target = i < 20 ? chunkA : chunkB;
  const offset = i < 20 ? i : i - 20;
  target[offset] = i;
}

const reassembled = new Uint8Array([...chunkA, ...chunkB]);
const reassembledReading = parseSensorPacket(reassembled);
assert(reassembledReading.flags === 0, 'reassembled flags should be 0');

console.log('packet reassembly tests passed');
