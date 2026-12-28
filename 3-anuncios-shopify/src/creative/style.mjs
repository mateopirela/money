/** Is this customer sentence fit to be printed as an ad? Deterministic and about form, not truth. */
import { norm } from './text.mjs';

const META = /\breviews?\b|\breviewers?\b|\b(includ\w+|attach\w+|post(ed|ing)|add(ed|ing)|upload\w+|see|shar(ed|ing)|took) [^.!?]{0,20}\b(photos?|pics?|pictures?|videos?|images?)\b|\b(photos?|pics?|pictures?|videos?) (attached|included|below|above|show)|^(just|only|also)? ?(add|updat|writ|comment|edit)ing\b|\bi('m| am) (writing|adding|updating)\b|\b(i'll|i will|will) update\b/i;
const VERB = /\b(am|is|are|was|were|be|been|has|have|had|do|does|did|can|could|will|would|should|must|get(s|ting)?|got|make(s)?|made|making|love[sd]?|loving|like[sd]?|enjoy(s|ed)?|need(s|ed)?|want(s|ed)?|use[sd]?|using|work(s|ed|ing)?|fit(s|ted)?|feel(s)?|felt|look(s|ed)?|smell(s|ed)?|taste[sd]?|keep(s)?|kept|hold(s)?|held|last(s|ed)?|recommend(s|ed)?|buy(ing)?|bought|order(s|ed|ing)?|arrive[sd]?|came|come(s)?|ship(s|ped)?|take(s)?|took|give(s)?|gave|go(es)?|went|eat(s)?|ate|wear(s|ing)?|wore|wash(es|ed)?|clean(s|ed)?|help(s|ed)?|say(s)?|said|know(s)?|see(s|ing)?|saw|find(s)?|found|thank(s)?|try|tried|\w+'(s|re|ve|ll|m|d)|\w{3,}n't|\w{4,}ed|reduces|adds?|(heat|cool|stick|sit|stand|run|turn|sound|seem|stay|brew|pour|mix|dr[iy]e?|glide|slide|open|close|absorb|melt|store|stack)s?|cooks?|sleeps?|chews?|\w+izes?)\b/i;
const PURCHASE = /^(i|we)?('ve| have)? ?(just |recently |already |originally |first )?(bought|purchased|ordered|got|received|placed|have had|had) /i;
const OPINION = /\b(love[sd]?|great|perfect\w*|amazing|excellent|best|favou?rite|happy|quality|beautiful\w*|comfortable|recommend|worth|easy|soft|delicious|quick\w*|fast|still|impressed|gorgeous|sturdy|again)\b/i;

/** Problems that make a quote unusable anywhere in the ad. */
export function styleIssues(raw) {
  const t = norm(raw), out = [], count = (re) => (t.match(re) || []).length;
  const smileys = t.replace(/[:;=]-?[)(DP]/g, ''), n = (c) => smileys.split(c).length - 1;
  if (n('(') !== n(')') || n('[') !== n(']') || count(/"/g) % 2) out.push('style:unbalanced_punctuation');
  if (/^[^\p{L}\p{N}"'(“‘$]/u.test(t)) out.push('style:starts_as_a_fragment');
  if (META.test(t)) out.push('style:talks_about_the_review');
  return out;
}
/** Extra demands on the sentence that leads the ad. */
export function headlineIssues(raw) {
  const t = norm(raw), first = t.split(/(?<=[.!?])\s+/)[0], out = [];
  // "Great chews." is an ad; "The terrific service behind the amazing product!!" is half a sentence
  if (!VERB.test(t) && (/^(the|a|an|such|for|of|with|in|on|to|from|and)\b/i.test(t) || !/\b[a-z]{4,}\b/i.test(t))) out.push('style:fragment');
  if (/^(going|including|giving|being|having|which|than)\b/i.test(t)) out.push('style:fragment');
  if (PURCHASE.test(first) && !OPINION.test(t)) out.push('style:says_nothing');
  return out;
}
