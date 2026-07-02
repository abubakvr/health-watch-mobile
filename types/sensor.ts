export const BLE_SENSOR_FLAG_IMU = 0x01;
export const BLE_SENSOR_FLAG_PPG = 0x02;
export const BLE_SENSOR_FLAG_MIC = 0x04;

export type BleConnectionStatus =
  | 'idle'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'disconnecting';

export type ScannedDevice = {
  id: string;
  name: string | null;
  rssi: number | null;
};

export type SensorReading = {
  timestamp: number;
  flags: number;
  imuValid: boolean;
  ppgValid: boolean;
  micValid: boolean;
  accel: { x: number; y: number; z: number };
  gyro: { x: number; y: number; z: number };
  ppg: { red: number; ir: number; finger: boolean };
  micRms: number;
};
