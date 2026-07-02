import { useCallback, useState } from 'react';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { BLE_AUDIO_MIN_PCM_BYTES } from '@/services/ble/constants';
import { buildWavFile } from '@/services/audio/buildWavFile';
import { BleConnectionStatus } from '@/types/sensor';

export type BoardAudioStatus =
  | 'idle'
  | 'recording'
  | 'receiving'
  | 'transcribing';

type BoardAudioBle = {
  status: BleConnectionStatus;
  audioSupported: boolean;
  startBoardRecording: () => Promise<void>;
  stopBoardRecording: () => Promise<Uint8Array>;
};

export function useBoardAudioTranscription(ble: BoardAudioBle) {
  const [boardStatus, setBoardStatus] = useState<BoardAudioStatus>('idle');
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);

  useSpeechRecognitionEvent('result', (event) => {
    const text = event.results[0]?.transcript?.trim() ?? '';
    if (!text) {
      return;
    }

    if (event.isFinal) {
      setTranscript(text);
      setBoardStatus('idle');
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    setBoardStatus('idle');
    setError(event.message || event.error);
  });

  useSpeechRecognitionEvent('end', () => {
    if (boardStatus === 'transcribing') {
      setBoardStatus('idle');
    }
  });

  const startRecording = useCallback(async () => {
    if (ble.status !== 'connected') {
      setError('Connect to Health-Assistant over Bluetooth first.');
      return;
    }

    if (!ble.audioSupported) {
      setError(
        'Board audio is unavailable. Reflash ESP32 firmware, then forget and reconnect the device.',
      );
      return;
    }

    setError(null);
    setTranscript('');
    setBoardStatus('recording');

    try {
      await ble.startBoardRecording();
    } catch (recordError) {
      const message =
        recordError instanceof Error
          ? recordError.message
          : 'Failed to start board recording';
      setError(message);
      setBoardStatus('idle');
    }
  }, [ble]);

  const stopRecording = useCallback(async () => {
    if (boardStatus !== 'recording') {
      return;
    }

    setBoardStatus('receiving');

    try {
      const pcm = await ble.stopBoardRecording();
      if (pcm.byteLength < BLE_AUDIO_MIN_PCM_BYTES) {
        throw new Error('Recording too short. Speak for at least one second.');
      }

      setBoardStatus('transcribing');
      const wavUri = await buildWavFile(pcm);

      const permissions =
        await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permissions.granted) {
        throw new Error('Speech recognition permission is required.');
      }

      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: false,
        audioSource: {
          uri: wavUri,
        },
      });
    } catch (stopError) {
      const message =
        stopError instanceof Error
          ? stopError.message
          : 'Failed to process board audio';
      setError(message);
      setBoardStatus('idle');
    }
  }, [ble, boardStatus]);

  const clearTranscript = useCallback(() => {
    setTranscript('');
    setError(null);
    setBoardStatus('idle');
  }, []);

  const isRecording = boardStatus === 'recording';

  return {
    boardStatus,
    transcript,
    error,
    isRecording,
    startRecording,
    stopRecording,
    clearTranscript,
  };
}
