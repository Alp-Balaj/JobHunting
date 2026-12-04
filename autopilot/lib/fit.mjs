// Deterministic fit score (zero tokens): the posting's named skills against `have` skills, the scanner's stack score,
// and the eligibility tag. Posting text is only ever matched against patterns; nothing in it is read as an instruction.
import { loadSkills, buildMatchers, detectSkills, postingText } from '../../profile/lib/common.mjs';

const ELIG = { eligible: 1, likely: 0.6, unclear: 0.3 };
// Text aimed at an AI reader: legitimate employers do not write this. Treated as a scam signal.
const INJECTION = /ignore (all |any )?(previous|prior|above) (instructions|prompts)|disregard (the )?(previous|above)|you are (now )?an? (ai|assistant|language model)|system prompt|as an ai (agent|assistant)/i;

let cache;
const matchers = () => (cache ??= buildMatchers(loadSkills()));

/** @returns {{score:number, parts:object, why:string, blocked?:string}} score in 0..1, rounded to 2 places */
export function scoreJob(job, jdDoc, weights) {
  const text = postingText(job, jdDoc);
  if (INJECTION.test(text)) return { score: 0, parts: {}, why: 'posting addresses an AI reader (scam signal)', blocked: 'scam-signal' };
  const low = (job.eligibilitySignals ?? []).find((s) => String(s).startsWith('low-fit:'));
  if (low) return { score: 0, parts: {}, why: `scanner flagged ${low}`, blocked: low };

  const named = [...detectSkills(text, matchers()).values()].map((h) => h.skill);
  const have = named.filter((s) => s.state === 'have');
  // A posting that names few skills proves little: coverage is over at least 4, so 2 of 2 is not 100%.
  const skills = have.length / Math.max(named.length, 4);
  const stack = Math.min(Number(job.stackScore ?? 0), 100) / 100;
  const elig = ELIG[job.eligibility] ?? 0;
  const w = weights;
  const score = Math.round((w.skills * skills + w.stack * stack + w.eligibility * elig) * 100) / 100;
  return {
    score,
    parts: { skills: +skills.toFixed(2), stack: +stack.toFixed(2), elig, named: named.length, have: have.length },
    why: `${have.length}/${named.length} named skills are have, stack ${job.stackScore ?? 0}, ${job.eligibility}`,
  };
}
