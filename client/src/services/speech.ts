export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((this: SpeechRecognitionLike, ev: Event) => unknown) | null;
  onresult: ((this: SpeechRecognitionLike, ev: SpeechRecognitionEventLike) => unknown) | null;
  onerror: ((this: SpeechRecognitionLike, ev: SpeechRecognitionErrorEventLike) => unknown) | null;
  onend: ((this: SpeechRecognitionLike, ev: Event) => unknown) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export const getSpeechRecognitionConstructor = (): SpeechRecognitionConstructor | null => {
  if (typeof window === "undefined") {
    return null;
  }
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
};

export const isSpeechRecognitionSupported = (): boolean =>
  getSpeechRecognitionConstructor() !== null;

export const isSpeechSynthesisSupported = (): boolean =>
  typeof window !== "undefined" &&
  "speechSynthesis" in window &&
  typeof window.SpeechSynthesisUtterance === "function";

export const mapSpeechRecognitionError = (code: string): string => {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied. Please allow microphone access in your browser settings or type your question.";
    case "audio-capture":
      return "No microphone was found or it is unavailable. Please connect a microphone or type your question.";
    case "no-speech":
      return "No speech was detected. Please try again and speak clearly.";
    case "network":
      return "A network error occurred during speech recognition. Please try again or type your question.";
    case "aborted":
      return "";
    default:
      return "Voice input encountered an error. You can continue typing your question.";
  }
};

/**
 * Combines existing draft text with a speech transcript safely within maxLength.
 */
export const mergeTranscript = (
  baseText: string,
  transcript: string,
  maxLength: number
): string => {
  const cleanTranscript = transcript.replace(/\s+/g, " ").trim();
  const cleanBase = baseText.trimEnd();

  if (!cleanTranscript) {
    return cleanBase.slice(0, maxLength);
  }
  if (!cleanBase) {
    return cleanTranscript.slice(0, maxLength);
  }
  return `${cleanBase} ${cleanTranscript}`.slice(0, maxLength);
};
