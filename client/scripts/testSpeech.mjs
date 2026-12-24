import assert from "node:assert/strict";
import {
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapSpeechRecognitionError,
  mergeTranscript,
} from "../src/services/speech.ts";

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`PASS | ${name}`);
};

check("SSR/Node capability checks return false safely", () => {
  assert.equal(isSpeechRecognitionSupported(), false);
  assert.equal(isSpeechSynthesisSupported(), false);
});

check("mergeTranscript handles empty base, append, whitespace, and maxLength", () => {
  assert.equal(mergeTranscript("", "  how many runs  ", 300), "how many runs");
  assert.equal(mergeTranscript("India", "scored how many", 300), "India scored how many");
  assert.equal(mergeTranscript("abc", "defgh", 6), "abc de");
  assert.equal(mergeTranscript("existing", "   ", 300), "existing");
});

check("mapSpeechRecognitionError covers permission, mic, no-speech, network, aborted, default", () => {
  assert.match(mapSpeechRecognitionError("not-allowed"), /permission was denied/i);
  assert.match(mapSpeechRecognitionError("service-not-allowed"), /permission was denied/i);
  assert.match(mapSpeechRecognitionError("audio-capture"), /microphone/i);
  assert.match(mapSpeechRecognitionError("no-speech"), /no speech/i);
  assert.match(mapSpeechRecognitionError("network"), /network/i);
  assert.equal(mapSpeechRecognitionError("aborted"), "");
  assert.match(mapSpeechRecognitionError("unknown-code"), /voice input/i);
});

console.log(`SPEECH HELPER SUMMARY: ${passed}/${passed} PASSED`);
