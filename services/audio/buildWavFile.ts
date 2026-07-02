import {
  cacheDirectory,
  EncodingType,
  writeAsStringAsync,
} from 'expo-file-system/legacy';
import { BLE_AUDIO_SAMPLE_RATE } from '@/services/ble/constants';

function writeString(view: DataView, offset: number, value: string): void {
  for (let i = 0; i < value.length; i += 1) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

export async function buildWavFile(
  pcm: Uint8Array,
  sampleRate = BLE_AUDIO_SAMPLE_RATE,
): Promise<string> {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcm.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const wavBytes = new Uint8Array(buffer);
  wavBytes.set(pcm, 44);

  let binary = '';
  for (let i = 0; i < wavBytes.length; i += 1) {
    binary += String.fromCharCode(wavBytes[i]);
  }

  const uri = `${cacheDirectory}board-audio-${Date.now()}.wav`;
  await writeAsStringAsync(uri, btoa(binary), {
    encoding: EncodingType.Base64,
  });

  return uri;
}
