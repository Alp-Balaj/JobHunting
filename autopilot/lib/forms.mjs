// Generic application-form engine: read the fields, answer only what answers.yml covers, fill, report what is missing.
// Labels and options come from the posting's own page, so they are untrusted: they are matched, logged and typed
// against, never executed or followed.

/** Runs in the page: tag every control with data-ap and describe the fields inside `root`. */
function scanFields(root, flags) {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && (r.width > 0 || r.height > 0); };
  const clean = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
  const byIds = (ids) => clean(String(ids ?? '').split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? '').join(' '));
  const REQ = /(\*|✱)\s*$|\(required\)|\brequired\b/i;
  const strip = (t) => clean(String(t).replace(/[*✱]/g, ' ').replace(/\(required\)/ig, ' '));
  let n = 0;
  const tag = (el) => { if (!el.dataset.ap) el.dataset.ap = String(++n + (flags.base ?? 0)); return el.dataset.ap; };
  const ownText = (lab, ctl) => { const c = lab.cloneNode(true); c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); return clean(c.textContent); };
  const labelOf = (el) => {
    let t = byIds(el.getAttribute('aria-labelledby'));
    if (!t && el.id) { const l = root.querySelector(`label[for="${CSS.escape(el.id)}"]`) ?? document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) t = ownText(l, el); }
    if (!t) { const l = el.closest('label'); if (l) t = ownText(l, el); }
    if (!t) t = clean(el.getAttribute('aria-label'));
    if (!t) { // nearest ancestor (up to 4 levels) holding a label-ish element
      let p = el.parentElement;
      for (let i = 0; i < 4 && p && !t; i++, p = p.parentElement) {
        const l = p.querySelector('label, legend, [class*="label" i]');
        if (l && !l.contains(el) && !l.querySelector('input,select,textarea')) t = clean(l.textContent);
        else if (l && l.contains(el)) t = ownText(l, el);
      }
    }
    return t || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name'));
  };
  const groupLabel = (el) => {
    const g = el.closest('fieldset, [role=radiogroup], [role=group]');
    if (g) { const lg = g.querySelector('legend'); return byIds(g.getAttribute('aria-labelledby')) || clean(lg?.textContent) || clean(g.getAttribute('aria-label')) || labelOf(g.querySelector('label') ?? el); }
    let p = el.parentElement?.parentElement;
    for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
      const l = [...p.querySelectorAll('label, legend, [class*="label" i]')].find((x) => !x.querySelector('input') && !x.contains(el) && !x.closest('[class*="option" i]') && clean(x.textContent).length > 3);
      if (l) return clean(l.textContent);
    }
    return labelOf(el);
  };
  const isReq = (el, label, container) => el.required || el.getAttribute('aria-required') === 'true' || REQ.test(label) || Boolean(container?.querySelector('[class*="required" i]'));

  const fields = [];
  const groups = new Map();
  for (const el of root.querySelectorAll('input, textarea, select')) {
    const type = (el.getAttribute('type') ?? (el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
    if (['hidden', 'submit', 'button', 'image', 'reset'].includes(type)) continue;
    if (type !== 'file' && !vis(el)) continue;
    if (el.closest('[aria-hidden="true"]') && type !== 'file') continue;
    if (type === 'radio' || type === 'checkbox') {
      const key = `${type}:${el.name || ''}`;
      const same = el.name ? [...root.querySelectorAll(`input[type=${type}]`)].filter((x) => x.name === el.name) : [el];
      if (same.length > 1) {
        if (groups.has(key)) continue;
        const f = { ap: null, type: type === 'radio' ? 'radio' : 'checkgroup', label: '', required: false, options: same.map((x) => ({ ap: tag(x), label: labelOf(x) })) };
        const raw = groupLabel(el); f.label = strip(raw); f.required = same.some((x) => x.required) || isReq(el, raw, el.closest('fieldset, [role=group], [role=radiogroup]'));
        groups.set(key, f); fields.push(f); continue;
      }
      const raw = labelOf(el);
      fields.push({ ap: tag(el), type: 'checkbox', label: strip(raw), required: isReq(el, raw), options: [] });
      continue;
    }
    const raw = labelOf(el);
    const f = { ap: tag(el), type: el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox' ? 'combobox' : type === 'file' ? 'file' : el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text', label: strip(raw), required: isReq(el, raw, el.closest('[class*="field" i], .application-question')), options: [], name: `${el.name ?? ''} ${el.id ?? ''}`.trim(), inputType: type };
    if (f.type === 'select') f.options = [...el.options].filter((o) => o.value !== '' || clean(o.textContent)).map((o) => ({ label: clean(o.textContent), value: o.value }));
    fields.push(f);
  }
  // Yes/No rendered as two buttons (Ashby).
  for (const b of root.querySelectorAll('button')) {
    if (!/^(yes|no)$/i.test(clean(b.textContent)) || b.dataset.apGroup) continue;
    const parent = b.parentElement; const bs = [...parent.querySelectorAll(':scope > button')];
    if (bs.length !== 2 || !bs.every((x) => /^(yes|no)$/i.test(clean(x.textContent)))) continue;
    bs.forEach((x) => { x.dataset.apGroup = '1'; });
    const field = parent.closest('[class*="field" i], [class*="entry" i]') ?? parent.parentElement;
    const l = field?.querySelector('label, legend');
    const raw = clean(l?.textContent) || groupLabel(b);
    fields.push({ ap: null, type: 'yesno', label: strip(raw), required: REQ.test(raw) || Boolean(field?.querySelector('[class*="required" i]')), options: bs.map((x) => ({ ap: tag(x), label: clean(x.textContent) })) });
  }
  return fields;
}

export const extractFields = (page, root) => root.evaluate(scanFields, { base: 0 });

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const RULES = [
  [/\b(first|given|preferred) name\b/, 'first_name'], [/\b(last|family) name\b|\bsurname\b/, 'last_name'],
  [/e ?mail/, 'email'], [/phone|mobile|telephone|whatsapp/, 'phone'],
  [/linkedin/, 'linkedin'], [/github/, 'github'], [/portfolio|personal (web ?)?site|\bwebsite\b|\bweb ?page\b/, 'website'],
  [/current (company|employer)|present employer/, 'current_company'], [/current (job )?(title|role|position)/, 'current_title'],
  [/^(full |legal )?name$|^your name$|^name \b/, 'full_name'],
  [/sponsor/, 'requires_sponsorship'],
  [/authori[sz]ed to work|authori[sz]ation to work|legally (eligible|allowed|entitled|able)|right to work|eligible to work|work permit/, 'authorized_to_work'],
  [/relocat/, 'open_to_relocation'], [/\bremote\b.*\b(ok|comfortable|open)\b|\b(comfortable|open to) working remotely/, 'open_to_remote'],
  [/salary|compensation|pay expectation|expected pay/, 'salary_expectation'],
  [/notice period/, 'notice_period'], [/start date|when can you start|earliest .*start|available to start|availability to start/, 'start_date'],
  [/years? of (professional |relevant |work )?experience|how many years/, 'years_of_experience'],
  [/how did you (hear|find|learn)|where did you (hear|find)|\bhear about\b/, 'how_did_you_hear'], [/pronoun/, 'pronouns'],
  [/cover letter|motivation letter/, 'cover_letter'],
  [/gender|\brace\b|ethnic|veteran|disabilit|hispanic|latino|sexual orientation|transgender|lgbtq|demographic/, 'demographic'],
  [/\b(city|town)\b|where are you (based|located)|current location|^location\b/, 'location'], [/\bcountry\b|country of residence/, 'country'],
  [/privacy|data (processing|protection)|gdpr|consent|i agree|i accept|terms|acknowledge|i have read/, 'consent'],
];
const DECLINE = /decline|prefer not|do not wish|don.?t wish|not to (answer|say|disclose|identify)|choose not|rather not/i;

function fromKey(key, a, field) {
  const id = a.identity ?? {}; const st = a.standard ?? {};
  const full = [id.first_name, id.last_name].filter(Boolean).join(' ');
  const v = {
    first_name: id.first_name, last_name: id.last_name, full_name: full, email: id.email, phone: id.phone,
    linkedin: id.linkedin, github: id.github, website: id.website || id.github, current_company: id.current_company, current_title: id.current_title,
    location: [id.city, id.country].filter(Boolean).join(', ') || undefined, country: id.country,
  }[key] ?? st[key];
  if (key === 'consent') return st.consent_privacy === true ? true : undefined;
  if (key === 'demographic') return st.decline_demographics === true ? { decline: true } : undefined;
  if (key === 'city') return id.city;
  if (key === 'location' && field.type === 'text' && /city|town/i.test(field.label)) return id.city;
  return v === '' || v == null ? undefined : v;
}

/** @returns {{value:any}|null} null: no answer on file */
export function answerFor(field, a) {
  const label = norm(field.label);
  for (const c of a.custom ?? []) {
    try { if (c?.match && c.answer !== '' && c.answer != null && new RegExp(c.match, 'i').test(field.label)) return { value: String(c.answer) }; } catch { /* bad regex in answers.yml: ignored */ }
  }
  for (const [re, key] of RULES) {
    if (!re.test(label)) continue;
    const v = fromKey(key, a, field);
    return v === undefined ? null : { value: v };
  }
  return null;
}

/** Pick the option an answer means. yes/no answers match an option starting with it; others by equality, then containment. */
export function pickOption(options, value) {
  if (value && typeof value === 'object' && value.decline) return options.find((o) => DECLINE.test(o.label)) ?? null;
  const v = norm(value);
  if (!v) return null;
  const yn = /^(yes|true)$/.test(v) ? 'yes' : /^(no|false)$/.test(v) ? 'no' : null;
  if (yn) return options.find((o) => norm(o.label).split(' ')[0] === yn) ?? null;
  return options.find((o) => norm(o.label) === v) ?? options.find((o) => v.length > 2 && norm(o.label).length > 2 && (norm(o.label).includes(v) || v.includes(norm(o.label)))) ?? null;
}

const ap = (root, id) => root.locator(`[data-ap="${id}"]`);

/**
 * Fill every field it has an answer for. Returns { missing: [{label, why}], filled: n }.
 * `missing` lists REQUIRED fields left empty: the caller must not submit when it is not empty.
 */
export async function fillForm(page, root, answers, cvPath) {
  const fields = await extractFields(page, root);
  const missing = []; let filled = 0; let email = false;
  const fileFields = fields.filter((f) => f.type === 'file');
  for (const f of fields) {
    const miss = (why) => { if (f.required) missing.push({ label: f.label || f.name || f.type, why }); };
    try {
      if (f.type === 'file') {
        const isCv = /resume|\bcv\b|curriculum/i.test(`${f.label} ${f.name}`) || (fileFields.length === 1 && !/cover|letter|transcript|portfolio/i.test(`${f.label} ${f.name}`));
        if (isCv) { await ap(root, f.ap).setInputFiles(cvPath); filled++; } else miss('file upload other than the CV');
        continue;
      }
      const ans = answerFor(f, answers);
      if (!ans) { miss('no answer in answers.yml'); continue; }
      const { value } = ans;
      if (f.type === 'text' || f.type === 'textarea') {
        if (typeof value !== 'string' && typeof value !== 'number') { miss('answer does not fit a text field'); continue; }
        await ap(root, f.ap).fill(String(value)); filled++;
        if (/e ?mail/i.test(f.label) || f.inputType === 'email') email = true;
      } else if (f.type === 'select') {
        const o = pickOption(f.options, value);
        if (!o) { miss(`no option matches "${typeof value === 'object' ? 'decline' : value}"`); continue; }
        await ap(root, f.ap).selectOption({ value: o.value }); filled++;
      } else if (f.type === 'radio' || f.type === 'yesno') {
        const o = pickOption(f.options, value);
        if (!o) { miss(`no option matches "${typeof value === 'object' ? 'decline' : value}"`); continue; }
        await ap(root, o.ap).click(); filled++;
      } else if (f.type === 'checkbox') {
        if (value === true) { await ap(root, f.ap).check(); filled++; } else miss('checkbox needs an explicit yes (consent_privacy)');
      } else if (f.type === 'combobox') {
        const box = ap(root, f.ap);
        const opts = page.locator('[role=option]');
        const read = async () => (await opts.allInnerTexts()).map((t, i) => ({ label: t.trim(), i }));
        await box.click(); await opts.first().waitFor({ timeout: 2000 }).catch(() => {});
        let labels = await read(); let o = pickOption(labels, value);
        if (!o && typeof value === 'string') { // searchable list: type the answer and look again
          await box.fill(value.slice(0, 40)).catch(() => {}); await opts.first().waitFor({ timeout: 2500 }).catch(() => {});
          labels = await read(); o = pickOption(labels, value);
        }
        if (!o) { await page.keyboard.press('Escape').catch(() => {}); miss(`no dropdown option matches "${typeof value === 'object' ? 'decline' : value}"`); continue; }
        await opts.nth(o.i).click(); filled++;
      } else miss(`unsupported field type ${f.type}`);
    } catch (e) { miss(`could not fill: ${String(e.message).split('\n')[0].slice(0, 80)}`); }
  }
  return { missing, filled, fields: fields.length, email };
}

/** A challenge a person has to solve. Invisible reCAPTCHA (badge, and a challenge frame that is still hidden) does not count. */
export const hasCaptcha = (page) => page.evaluate(() => {
  const shown = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false; } const r = el.getBoundingClientRect(); return r.width > 30 && r.height > 30; };
  for (const el of document.querySelectorAll('.h-captcha, [data-hcaptcha-widget-id], .cf-turnstile, iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"]')) if (el.getAttribute('data-size') !== 'invisible' && !/size=invisible/.test(el.src ?? '')) return true;
  for (const el of document.querySelectorAll('iframe[src*="recaptcha"], .g-recaptcha')) {
    if (el.closest('.grecaptcha-badge') || el.getAttribute('data-size') === 'invisible' || /size=invisible/.test(el.src ?? '')) continue;
    if (shown(el)) return true;
  }
  return false;
});
export const hasLogin = (page) => page.evaluate(() => [...document.querySelectorAll('input[type=password]')].some((e) => e.getBoundingClientRect().width > 0));
