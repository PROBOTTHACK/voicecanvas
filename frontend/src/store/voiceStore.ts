import { create } from "zustand";
import { IDLE, type VoiceState } from "../features/voice/voiceState";

/**
 * Voice bar state. Editor UI state only: never part of the document or the undo history.
 * Written by `features/voice/voiceController.ts`.
 */
export interface VoiceStoreState {
  voice: VoiceState;
  /** Whether the configured speech service can listen in this browser. */
  supported: boolean;
  /** Whether the configured speech output can speak in this browser. */
  canSpeak: boolean;
  /** The person's choice: speak replies aloud (remembered in localStorage). */
  speakReplies: boolean;
}

export const createInitialVoiceState = (): VoiceStoreState => ({ voice: IDLE, supported: false, canSpeak: false, speakReplies: true });

export const useVoiceStore = create<VoiceStoreState>()(() => createInitialVoiceState());

export const selectVoice = (state: VoiceStoreState) => state.voice;
export const selectSpeechSupported = (state: VoiceStoreState) => state.supported;
export const selectCanSpeak = (state: VoiceStoreState) => state.canSpeak;
export const selectSpeakReplies = (state: VoiceStoreState) => state.speakReplies;
