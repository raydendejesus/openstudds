// Telling "stop this job" apart from requests that only mention stopping, such as "add a stop sign".
const VERB = /^(stop|stopp|stahp|cancel|abort|halt|quit|end)$/;
const FILLER = /^(this|that|the|it|all|your|my|current|whole|job|build|building|task|run|process|work|working|doing|making|generating|everything|anything|what|you|youre|are|im|claude|claud|ai|please|pls|plz|now|right|already|just|ok|okay|hey|for|me|thanks|can|could|will|would|i|said|need|want|to|no|wait|immediately|there)$/;

/**
 * True when the message tells the AI to stop. With `busy` (a job is running) it also counts
 * "stop, that is wrong" and "stop this job, I changed my mind".
 */
export function isStop(message, busy = false) {
  const plain = String(message).toLowerCase().replace(/['’]/g, '');
  const words = plain.replace(/[^a-z]+/g, ' ').trim().split(' ');
  if (words.length <= 14 && words.some((w) => VERB.test(w)) && words.every((w) => VERB.test(w) || FILLER.test(w))) {
    // "end" on its own could mean anything, so it needs to say what to end.
    return !words.every((w) => w === 'end' || !/^(job|build|building|task|run|it|this|that)$/.test(w)) || words.some((w) => VERB.test(w) && w !== 'end');
  }
  if (!busy) return false;
  if (/^\s*(?:(?:please|ok|okay|no|wait|hey|claude)[\s,!.]+)*(?:stop|cancel|abort)\s*(?:[,.!:;]|-\s)/.test(plain)) return true;
  const named = /\b(?:stop|cancel|abort|end)\s+(?:this|the|that|your|my)\s+(?:job|build|task|run)\b(?!\s+(?:from|of|button|sign))/.exec(plain);
  return Boolean(named) && !/\b(dont|do not|never)\b[^.!?]*$/.test(plain.slice(0, named.index));
}
