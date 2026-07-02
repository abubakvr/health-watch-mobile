import { useCallback, useEffect, useRef, useState } from 'react';
import { State } from '@sfourdrinier/react-native-ble-plx';
import { HealthAssistantBle } from '@/services/ble/HealthAssistantBle';
import {
  BleConnectionStatus,
  ScannedDevice,
  SensorReading,
} from '@/types/sensor';

export function useHealthAssistantBle() {
  const bleRef = useRef<HealthAssistantBle | null>(null);
  const [status, setStatus] = useState<BleConnectionStatus>('idle');
  const [bluetoothState, setBluetoothState] = useState<keyof typeof State>(
    State.Unknown,
  );
  const [devices, setDevices] = useState<ScannedDevice[]>([]);
  const [reading, setReading] = useState<SensorReading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [transcriptSupported, setTranscriptSupported] = useState(false);
  const [audioSupported, setAudioSupported] = useState(false);
  const packetCountRef = useRef(0);
  const [packetsPerSecond, setPacketsPerSecond] = useState(0);

  useEffect(() => {
    const ble = new HealthAssistantBle();
    bleRef.current = ble;

    void ble.initialize(setBluetoothState).catch((initError) => {
      const message =
        initError instanceof Error
          ? initError.message
          : 'Failed to initialize Bluetooth';
      setError(message);
    });

    const interval = setInterval(() => {
      setPacketsPerSecond(packetCountRef.current);
      packetCountRef.current = 0;
    }, 1000);

    return () => {
      clearInterval(interval);
      ble.destroy();
      bleRef.current = null;
    };
  }, []);

  const scan = useCallback(async () => {
    const ble = bleRef.current;
    if (!ble) {
      return;
    }

    setError(null);
    setDevices([]);
    setStatus('scanning');

    try {
      await ble.startScan(setDevices);
      setStatus('idle');
    } catch (scanError) {
      const message =
        scanError instanceof Error ? scanError.message : 'Scan failed';
      setError(message);
      setStatus('idle');
    }
  }, []);

  const connect = useCallback(async (deviceId: string) => {
    const ble = bleRef.current;
    if (!ble) {
      return;
    }

    setError(null);
    setReading(null);
    setTranscriptSupported(false);
    setAudioSupported(false);
    packetCountRef.current = 0;
    setPacketsPerSecond(0);
    setStatus('connecting');

    try {
      const capabilities = await ble.connect(
        deviceId,
        (nextReading) => {
          setReading(nextReading);
          packetCountRef.current += 1;
        },
        (message) => setError(message),
      );
      setTranscriptSupported(capabilities.transcriptSupported);
      setAudioSupported(capabilities.audioSupported);
      setStatus('connected');
    } catch (connectError) {
      const message =
        connectError instanceof Error ? connectError.message : 'Connection failed';
      setError(message);
      setStatus('idle');
    }
  }, []);

  const disconnect = useCallback(async () => {
    const ble = bleRef.current;
    if (!ble) {
      return;
    }

    setStatus('disconnecting');

    try {
      await ble.disconnect();
    } catch (disconnectError) {
      const message =
        disconnectError instanceof Error
          ? disconnectError.message
          : 'Disconnect failed';
      setError(message);
    } finally {
      setReading(null);
      setTranscriptSupported(false);
    setAudioSupported(false);
      packetCountRef.current = 0;
      setPacketsPerSecond(0);
      setStatus('idle');
    }
  }, []);

  const sendTranscript = useCallback(async (text: string) => {
    const ble = bleRef.current;
    if (!ble) {
      return;
    }

    await ble.sendTranscript(text);
  }, []);

  const startBoardRecording = useCallback(async () => {
    const ble = bleRef.current;
    if (!ble) {
      return;
    }

    await ble.startBoardRecording();
  }, []);

  const stopBoardRecording = useCallback(async () => {
    const ble = bleRef.current;
    if (!ble) {
      throw new Error('Bluetooth not initialized');
    }

    await ble.stopBoardRecording();
    return ble.getRecordedPcm();
  }, []);

  return {
    status,
    bluetoothState,
    devices,
    reading,
    error,
    transcriptSupported,
    audioSupported,
    packetsPerSecond,
    scan,
    connect,
    disconnect,
    sendTranscript,
    startBoardRecording,
    stopBoardRecording,
  };
}
