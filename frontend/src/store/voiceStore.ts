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
}

export const createInitialVoiceState = (): VoiceStoreState => ({ voice: IDLE, supported: false });

export const useVoiceStore = create<VoiceStoreState>()(() => createInitialVoiceState());

export const selectVoice = (state: VoiceStoreState) => state.voice;
export const selectSpeechSupported = (state: VoiceStoreState) => state.supported;
