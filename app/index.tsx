import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { State } from '@sfourdrinier/react-native-ble-plx';
import { useBoardAudioTranscription } from '@/hooks/useBoardAudioTranscription';
import { useHealthAssistantBle } from '@/hooks/useHealthAssistantBle';
import { BLE_DEVICE_NAME, BLE_PAIRING_PIN } from '@/services/ble/constants';
import { colors } from '@/constants/theme';
import { ScannedDevice } from '@/types/sensor';

function formatValue(value: number, digits = 2): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metricRow}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function DeviceRow({
  device,
  onPress,
}: {
  device: ScannedDevice;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.deviceRow} onPress={onPress}>
      <View>
        <Text style={styles.deviceName}>
          {device.name ?? BLE_DEVICE_NAME}
        </Text>
        <Text style={styles.deviceMeta}>{device.id}</Text>
      </View>
      <Text style={styles.deviceRssi}>
        {device.rssi != null ? `${device.rssi} dBm` : '—'}
      </Text>
    </Pressable>
  );
}

function boardStatusLabel(
  boardStatus: 'idle' | 'recording' | 'receiving' | 'transcribing',
): string | null {
  switch (boardStatus) {
    case 'recording':
      return 'Recording from board mic…';
    case 'receiving':
      return 'Receiving audio over BLE…';
    case 'transcribing':
      return 'Transcribing…';
    default:
      return null;
  }
}

export default function HomeScreen() {
  const ble = useHealthAssistantBle();
  const {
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
  } = ble;

  const {
    boardStatus,
    transcript,
    error: boardError,
    isRecording,
    startRecording,
    stopRecording,
    clearTranscript,
  } = useBoardAudioTranscription({
    status,
    audioSupported,
    startBoardRecording,
    stopBoardRecording,
  });

  const [transcriptSendStatus, setTranscriptSendStatus] = useState<string | null>(
    null,
  );

  const bluetoothReady = bluetoothState === State.PoweredOn;
  const isBusy =
    status === 'scanning' ||
    status === 'connecting' ||
    status === 'disconnecting' ||
    boardStatus === 'receiving' ||
    boardStatus === 'transcribing';

  const statusLabel = useMemo(() => {
    switch (status) {
      case 'scanning':
        return 'Scanning for devices…';
      case 'connecting':
        return 'Connecting…';
      case 'connected':
        return 'Connected';
      case 'disconnecting':
        return 'Disconnecting…';
      default:
        return 'Ready to scan';
    }
  }, [status]);

  const boardActionLabel = boardStatusLabel(boardStatus);
  const canRecord =
    status === 'connected' && audioSupported && boardStatus === 'idle';
  const pairingPinLabel = String(BLE_PAIRING_PIN).padStart(6, '0');

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Bluetooth</Text>
          <Text style={styles.statusText}>{statusLabel}</Text>
          <Text style={styles.metaText}>
            State: {bluetoothState}
          </Text>
          {!bluetoothReady ? (
            <Text style={styles.warningText}>
              Enable Bluetooth on this device to scan and connect.
            </Text>
          ) : null}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          {status !== 'connected' ? (
            <Text style={styles.metaText}>
              First connect: your phone will show a Bluetooth pairing prompt.
              Enter PIN {pairingPinLabel}.
            </Text>
          ) : null}
          {status === 'connected' && !audioSupported ? (
            <Text style={styles.warningText}>
              Board audio BLE (0xFE13/0xFE14) unavailable. Reflash the ESP32
              firmware, then forget this device in Bluetooth settings and
              reconnect.
            </Text>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Board microphone</Text>
          <Text style={styles.metaText}>
            Speak into the INMP441 on your Health-Assistant board. Audio is
            buffered on the board, sent over BLE, then transcribed on your
            phone. Up to 3 seconds per recording.
          </Text>

          <Pressable
            style={[
              styles.button,
              isRecording ? styles.dangerButton : styles.primaryButton,
              (!canRecord && !isRecording) && styles.buttonDisabled,
            ]}
            onPress={() =>
              void (isRecording ? stopRecording() : startRecording())
            }
            disabled={!canRecord && !isRecording}
          >
            <Text style={styles.buttonText}>
              {isRecording ? 'Stop' : 'Record'}
            </Text>
          </Pressable>

          {boardActionLabel ? (
            <Text style={styles.mutedText}>{boardActionLabel}</Text>
          ) : status !== 'connected' ? (
            <Text style={styles.mutedText}>
              Connect to Health-Assistant to record from the board mic.
            </Text>
          ) : null}

          {transcript ? (
            <Text style={styles.transcriptText}>{transcript}</Text>
          ) : (
            <Text style={styles.mutedText}>
              Tap Record, speak near the board microphone, then tap Stop.
            </Text>
          )}

          {boardError ? <Text style={styles.errorText}>{boardError}</Text> : null}
          {transcriptSendStatus ? (
            <Text style={styles.metaText}>{transcriptSendStatus}</Text>
          ) : null}

          {transcript ? (
            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.button, styles.secondaryButton, styles.flexButton]}
                onPress={() => {
                  clearTranscript();
                  setTranscriptSendStatus(null);
                }}
              >
                <Text style={styles.buttonText}>Clear</Text>
              </Pressable>
              {transcriptSupported ? (
                <Pressable
                  style={[styles.button, styles.primaryButton, styles.flexButton]}
                  onPress={() => {
                    void sendTranscript(transcript)
                      .then(() => setTranscriptSendStatus('Sent to device'))
                      .catch((sendError) => {
                        const message =
                          sendError instanceof Error
                            ? sendError.message
                            : 'Failed to send transcript';
                        setTranscriptSendStatus(message);
                      });
                  }}
                >
                  <Text style={styles.buttonText}>Send to board</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>

        {status === 'connected' && reading ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Live Sensors</Text>
              <Text style={styles.metaText}>
                {packetsPerSecond} pkt/s ·{' '}
                {new Date(reading.timestamp).toLocaleTimeString()}
              </Text>
            </View>

            <Text style={styles.sectionTitle}>IMU</Text>
            {reading.imuValid ? (
              <>
                <MetricRow
                  label="Accel X/Y/Z (m/s²)"
                  value={`${formatValue(reading.accel.x)} / ${formatValue(reading.accel.y)} / ${formatValue(reading.accel.z)}`}
                />
                <MetricRow
                  label="Gyro X/Y/Z (°/s)"
                  value={`${formatValue(reading.gyro.x)} / ${formatValue(reading.gyro.y)} / ${formatValue(reading.gyro.z)}`}
                />
              </>
            ) : (
              <Text style={styles.mutedText}>No IMU data</Text>
            )}

            <Text style={styles.sectionTitle}>PPG</Text>
            {reading.ppgValid ? (
              <>
                <MetricRow
                  label="Red / IR"
                  value={`${reading.ppg.red} / ${reading.ppg.ir}`}
                />
                <MetricRow
                  label="Finger detected"
                  value={reading.ppg.finger ? 'Yes' : 'No'}
                />
              </>
            ) : (
              <Text style={styles.mutedText}>No PPG data</Text>
            )}

            <Text style={styles.sectionTitle}>Microphone</Text>
            {reading.micValid ? (
              <MetricRow
                label="RMS"
                value={formatValue(reading.micRms, 1)}
              />
            ) : (
              <Text style={styles.mutedText}>No microphone data</Text>
            )}

            <Pressable
              style={[styles.button, styles.dangerButton]}
              onPress={() => void disconnect()}
              disabled={isBusy}
            >
              <Text style={styles.buttonText}>Disconnect</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Nearby Devices</Text>
              <Pressable
                style={[
                  styles.button,
                  styles.primaryButton,
                  (!bluetoothReady || isBusy) && styles.buttonDisabled,
                ]}
                onPress={() => void scan()}
                disabled={!bluetoothReady || isBusy}
              >
                {status === 'scanning' ? (
                  <ActivityIndicator color={colors.text} />
                ) : (
                  <Text style={styles.buttonText}>Scan for Device</Text>
                )}
              </Pressable>
            </View>

            {devices.length === 0 ? (
              <Text style={styles.mutedText}>
                No devices found yet. Tap scan and stay near your{' '}
                {BLE_DEVICE_NAME} board.
              </Text>
            ) : (
              <FlatList
                data={devices}
                keyExtractor={(item) => item.id}
                scrollEnabled={false}
                renderItem={({ item }) => (
                  <DeviceRow
                    device={item}
                    onPress={() => void connect(item.id)}
                  />
                )}
              />
            )}
          </View>
        )}

        {(status === 'connecting' || status === 'disconnecting') && (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: 16,
    gap: 16,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  cardHeader: {
    gap: 12,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  sectionTitle: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 4,
  },
  statusText: {
    color: colors.text,
    fontSize: 16,
  },
  metaText: {
    color: colors.textMuted,
    fontSize: 13,
  },
  mutedText: {
    color: colors.textMuted,
    fontSize: 14,
  },
  warningText: {
    color: colors.warning,
    fontSize: 14,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  metricLabel: {
    color: colors.textMuted,
    fontSize: 14,
    flex: 1,
  },
  metricValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  deviceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  deviceName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  deviceMeta: {
    color: colors.textMuted,
    fontSize: 12,
    marginTop: 4,
  },
  deviceRssi: {
    color: colors.textMuted,
    fontSize: 13,
  },
  button: {
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
  },
  flexButton: {
    flex: 1,
  },
  primaryButton: {
    backgroundColor: colors.primary,
  },
  dangerButton: {
    backgroundColor: colors.danger,
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryButton: {
    backgroundColor: colors.border,
  },
  transcriptText: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 24,
  },
  loadingOverlay: {
    alignItems: 'center',
    paddingVertical: 24,
  },
});
