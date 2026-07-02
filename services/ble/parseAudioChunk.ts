import {
  BLE_AUDIO_CHUNK_HEADER_SIZE,
  BLE_AUDIO_FLAG_LAST,
} from './constants';

export type ParsedAudioChunk = {
  seq: number;
  isLast: boolean;
  pcm: Uint8Array;
};

export function parseAudioChunk(bytes: Uint8Array): ParsedAudioChunk {
  if (bytes.length < BLE_AUDIO_CHUNK_HEADER_SIZE) {
    throw new Error(`Audio chunk too short: ${bytes.length} bytes`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const seq = view.getUint16(0, true);
  const flags = view.getUint8(2);
  const len = view.getUint8(3);

  if (bytes.length < BLE_AUDIO_CHUNK_HEADER_SIZE + len) {
    throw new Error(
      `Audio chunk length mismatch: header says ${len}, got ${bytes.length - BLE_AUDIO_CHUNK_HEADER_SIZE}`,
    );
  }

  return {
    seq,
    isLast: (flags & BLE_AUDIO_FLAG_LAST) !== 0,
    pcm: bytes.slice(BLE_AUDIO_CHUNK_HEADER_SIZE, BLE_AUDIO_CHUNK_HEADER_SIZE + len),
  };
}
