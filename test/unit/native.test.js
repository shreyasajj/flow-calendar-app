import { describe, it, expect } from 'vitest';
import { explainSpeechError } from '../../src/native.js';

describe('explainSpeechError', () => {
  it('turns Android recognizer errors into actionable messages', () => {
    // Seen on a real Pixel whose only RecognitionService was Home Assistant's.
    expect(explainSpeechError('Client side error')).toMatch(/no working speech-recognition service.*Whisper/);
    expect(explainSpeechError('Network error')).toMatch(/network connection/);
    expect(explainSpeechError('Insufficient permissions')).toMatch(/Microphone permission/);
    expect(explainSpeechError('Something new')).toBe('Something new');
    expect(explainSpeechError()).toBe('Speech recognition failed');
  });
});
