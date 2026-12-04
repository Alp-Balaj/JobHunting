// One entry point for all submitters: open the form, fill it from answers.yml, and either stop (dry-run, anything missing)
// or submit and confirm. Outcomes: submitted | dry-run | needs-you | unconfirmed | gone | error.
import path from 'node:path';
import greenhouse from './greenhouse.mjs';
import lever from './lever.mjs';
import ashby from './ashby.mjs';
import { fillForm, hasCaptcha, hasLogin } from '../lib/forms.mjs';
import { MASTER_CV, SCREENS, checkStop, sleep } from '../lib/common.mjs';

const ATS = [greenhouse, lever, ashby];
/** The submitter for a posting, or null. Only the posting's own URL host decides. */
export function submitterFor(job) {
  try { return ATS.find((a) => a.matches(job)) ?? null; } catch { return null; }
}

export async function applyTo(browser, ats, job, { config, answers, key }) {
  const shot = (tag) => path.join(SCREENS, `${key}-${tag}.png`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1600 }, locale: 'en-US' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  let clicked = false;
  const deadline = setTimeout(() => ctx.close().catch(() => {}), (config.form_timeout_seconds ?? 60) * 1000);
  const stop = async (outcome, reason, extra = {}) => { await page.screenshot({ path: shot(outcome), fullPage: true }).catch(() => {}); return { outcome, reason, screenshot: path.relative(path.dirname(SCREENS), shot(outcome)), ...extra }; };
  try {
    checkStop();
    const res = await page.goto(ats.applyUrl(job), { waitUntil: 'domcontentloaded' });
    if (res && res.status() >= 400) return await stop('gone', `page answered ${res.status()}`);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.locator(ats.form[0]).or(page.locator(ats.form[1])).or(page.locator(ats.form[2] ?? ats.form[1])).first().waitFor({ timeout: 10_000 }).catch(() => {});
    let form = null;
    for (const sel of ats.form) { const l = page.locator(sel).first(); if (await l.count()) { form = l; break; } }
    if (!form) {
      const closed = await page.locator('text=/no longer (available|accepting)|position (has been )?filled|job (is )?not found|page not found/i').first().isVisible().catch(() => false);
      return closed ? await stop('gone', 'posting is closed') : await stop('needs-you', `no application form found on ${ats.name} page`);
    }
    if (await hasLogin(page)) return await stop('needs-you', 'login required');
    checkStop();
    const r = await fillForm(page, form, answers, MASTER_CV);
    if (!r.fields) return await stop('needs-you', 'form has no fields I recognise');
    if (await hasCaptcha(page)) return await stop('needs-you', 'CAPTCHA on the form', { missing: r.missing });
    if (r.missing.length) return await stop('needs-you', `required, no answer: ${r.missing.map((m) => `${m.label} (${m.why})`).join('; ').slice(0, 400)}`, { missing: r.missing });
    if (!r.email) return await stop('needs-you', 'could not fill an email field: unknown form');
    checkStop();
    if (config.dry_run) return await stop('dry-run', `filled ${r.filled} of ${r.fields} fields; stopped before submit`);

    const btn = page.locator(ats.submit).last();
    if (!(await btn.count())) return await stop('needs-you', 'no submit button found');
    await btn.scrollIntoViewIfNeeded();
    checkStop(); // last look before the click
    clicked = true;
    await btn.click();
    for (let i = 0; i < 25; i++) {
      await sleep(1000);
      if (await ats.confirmed(page)) return await stop('submitted', 'confirmation page detected');
      if (await hasCaptcha(page)) break;
    }
    // Clicked, but no confirmation: it may or may not have gone through. Never retried automatically.
    return await stop('unconfirmed', 'clicked submit but saw no confirmation page: check your inbox or the posting before applying again');
  } catch (e) {
    if (e.name === 'StopError' && !clicked) throw e;
    if (clicked) return await stop('unconfirmed', `error after clicking submit (${String(e.message).split('\n')[0].slice(0, 100)}): check your inbox or the posting before applying again`);
    return await stop('error', String(e.message).split('\n')[0].slice(0, 200));
  } finally {
    clearTimeout(deadline);
    await ctx.close().catch(() => {});
  }
}
